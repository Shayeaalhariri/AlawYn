import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read Firebase projectId from firebase-applet-config.json (pure runtime JSON read, Node-22 compatible)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });
const adminAuth = getAuth(adminApp);

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface AuthenticatedRequest extends Request {
  decodedUser?: DecodedIdToken;
}

async function requireFirebaseUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'مطلوب تسجيل الدخول أولاً لاستخدام هذه الخدمة.' });
    return;
  }

  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'رمز التحقق غير صالح.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.decodedUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة أو تعذر التحقق من الهوية.' });
  }
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// --- WhatsApp OTP Verification Store (HMAC-hashed, never plaintext) ---
interface OtpChallenge {
  digestHex: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
}

const otpChallenges = new Map<string, OtpChallenge>();
const OTP_SECRET = process.env.OTP_HMAC_SECRET
  ? Buffer.from(process.env.OTP_HMAC_SECRET, 'utf-8')
  : crypto.randomBytes(32);
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function normalizePhoneE164(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  if (/^7[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned}`;
  }
  if (/^07[0-9]{8}$/.test(cleaned)) {
    return `+967${cleaned.slice(1)}`;
  }
  if (/^9677[0-9]{8}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return cleaned;
}

function hashOtp(phone: string, code: string): string {
  return crypto.createHmac('sha256', OTP_SECRET).update(`${phone}:${code}`).digest('hex');
}

function verifyStoredOtp(phone: string, code: string): { ok: true } | { ok: false; status: number; error: string } {
  const cleanCode = code.trim();
  if (!/^[0-9]{6}$/.test(cleanCode)) {
    return { ok: false, status: 400, error: 'أدخل رمز التحقق المكوّن من 6 أرقام.' };
  }

  const entry = otpChallenges.get(phone);
  if (!entry) {
    return { ok: false, status: 400, error: 'لا يوجد طلب تحقق نشط لهذا الرقم. أعد إرسال الرمز عبر واتساب.' };
  }

  if (Date.now() > entry.expiresAt) {
    otpChallenges.delete(phone);
    return { ok: false, status: 400, error: 'انتهت صلاحية رمز التحقق. يرجى طلب رمز جديد.' };
  }

  if (entry.attempts >= OTP_MAX_ATTEMPTS) {
    otpChallenges.delete(phone);
    return { ok: false, status: 429, error: 'تم تجاوز عدد المحاولات المسموح به. يرجى طلب رمز جديد.' };
  }

  const candidateBuf = Buffer.from(hashOtp(phone, cleanCode), 'hex');
  const expectedBuf = Buffer.from(entry.digestHex, 'hex');
  const matched =
    candidateBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(candidateBuf, expectedBuf);

  if (!matched) {
    entry.attempts += 1;
    if (entry.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(phone);
      return { ok: false, status: 429, error: 'رمز التحقق غير صحيح وتم إيقاف المحاولات. اطلب رمزاً جديداً.' };
    }
    return { ok: false, status: 400, error: 'رمز التحقق غير صحيح. يرجى التأكد من الرسالة في واتساب.' };
  }

  otpChallenges.delete(phone);
  return { ok: true };
}

async function sendWhatsAppOtpMessage(phoneE164: string, otpCode: string): Promise<void> {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const templateName = process.env.WHATSAPP_OTP_TEMPLATE_NAME?.trim();

  if (!accessToken || !phoneNumberId) {
    const err = new Error('WHATSAPP_NOT_CONFIGURED');
    err.name = 'WhatsAppConfigError';
    throw err;
  }

  // Strictly validate phoneNumberId is digits only before constructing fixed Meta Graph endpoint
  if (!/^[0-9]{5,30}$/.test(phoneNumberId)) {
    throw new Error('WHATSAPP_INVALID_SENDER_ID');
  }

  const recipientDigits = phoneE164.replace(/^\+/, '');
  const endpoint = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;

  const bodyPayload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: recipientDigits,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'ar' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: otpCode }],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientDigits,
        type: 'text',
        text: {
          preview_url: false,
          body: `رمز التحقق الخاص بك في تطبيق «على وين» هو: ${otpCode}\nصالح لمدة 5 دقائق. يرجى عدم مشاركته مع أي شخص.`,
        },
      };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`WHATSAPP_API_ERROR:${resp.status}:${detail.slice(0, 200)}`);
  }
}

interface ScheduledReminderEntry {
  scheduleId: string;
  scheduleCode: string;
  passengerUid: string;
  passengerName: string;
  driverUid: string;
  driverName: string;
  originLabel: string;
  destinationLabel: string;
  scheduledAt: string;
  remindAtMs: number;
  triggered: boolean;
  acknowledgedBy: Set<string>;
}

const scheduledReminders = new Map<string, ScheduledReminderEntry>();
const SCHEDULE_SWEEP_INTERVAL_MS = 15_000;

function sweepScheduledReminders(): void {
  const now = Date.now();
  for (const [id, entry] of scheduledReminders.entries()) {
    const schedMs = new Date(entry.scheduledAt).getTime();
    if (Number.isNaN(schedMs) || now > schedMs + 6 * 3600_000) {
      scheduledReminders.delete(id);
      continue;
    }
    if (!entry.triggered && now >= entry.remindAtMs) {
      entry.triggered = true;
    }
  }
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
    next();
  });
  app.use(express.json({ limit: '6mb' }));

  const sweepTimer = setInterval(sweepScheduledReminders, SCHEDULE_SWEEP_INTERVAL_MS);
  sweepTimer.unref();

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'ala-wayn-server',
      whatsappConfigured: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      ),
      activeScheduleReminders: scheduledReminders.size,
    });
  });

  app.get(
    '/api/notifications/capabilities',
    requireFirebaseUser,
    (_req: AuthenticatedRequest, res: Response) => {
      res.json({
        ok: true,
        inAppRealtime: true,
        webNotificationsSupported: true,
        scheduleSweeperActive: true,
        sweepIntervalSeconds: Math.floor(SCHEDULE_SWEEP_INTERVAL_MS / 1000),
      });
    }
  );

  app.post(
    '/api/schedules/register-reminder',
    requireFirebaseUser,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.decodedUser?.uid || '';
      const body = req.body as Record<string, unknown>;
      const scheduleId = typeof body?.scheduleId === 'string' ? body.scheduleId.trim().slice(0, 128) : '';
      const scheduleCode = typeof body?.scheduleCode === 'string' ? body.scheduleCode.trim().slice(0, 32) : '';
      const passengerUid = typeof body?.passengerUid === 'string' ? body.passengerUid.trim().slice(0, 128) : '';
      const passengerName = typeof body?.passengerName === 'string' ? body.passengerName.trim().slice(0, 100) : '';
      const driverUid = typeof body?.driverUid === 'string' ? body.driverUid.trim().slice(0, 128) : 'open';
      const driverName = typeof body?.driverName === 'string' ? body.driverName.trim().slice(0, 100) : '';
      const originLabel = typeof body?.originLabel === 'string' ? body.originLabel.trim().slice(0, 140) : '';
      const destinationLabel = typeof body?.destinationLabel === 'string' ? body.destinationLabel.trim().slice(0, 140) : '';
      const scheduledAt = typeof body?.scheduledAt === 'string' ? body.scheduledAt.trim().slice(0, 40) : '';
      const reminderMinutesBefore = Math.max(
        5,
        Math.min(1440, Math.trunc(Number(body?.reminderMinutesBefore) || 30))
      );
      const alreadySent = Boolean(body?.alreadySent);

      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(scheduleId) || !passengerUid || !scheduledAt) {
        res.status(400).json({ error: 'بيانات جدولة التذكير غير مكتملة.' });
        return;
      }

      if (actorUid !== passengerUid && actorUid !== driverUid) {
        res.status(403).json({ error: 'لا تملك صلاحية تسجيل تذكير لهذا الموعد.' });
        return;
      }

      const schedMs = new Date(scheduledAt).getTime();
      if (Number.isNaN(schedMs)) {
        res.status(400).json({ error: 'صيغة موعد الرحلة غير صالحة.' });
        return;
      }

      const remindAtMs = schedMs - reminderMinutesBefore * 60_000;
      const now = Date.now();
      const entry: ScheduledReminderEntry = {
        scheduleId,
        scheduleCode,
        passengerUid,
        passengerName,
        driverUid,
        driverName,
        originLabel,
        destinationLabel,
        scheduledAt,
        remindAtMs,
        triggered: alreadySent || now >= remindAtMs,
        acknowledgedBy: alreadySent ? new Set([passengerUid, driverUid]) : new Set(),
      };
      if (scheduledReminders.size > 2000) {
        sweepScheduledReminders();
      }
      scheduledReminders.set(scheduleId, entry);

      res.json({
        ok: true,
        scheduleId,
        triggerAt: new Date(remindAtMs).toISOString(),
        dueNow: entry.triggered && !alreadySent,
      });
    }
  );

  app.get(
    '/api/schedules/due-reminders',
    requireFirebaseUser,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.decodedUser?.uid || '';
      sweepScheduledReminders();
      const due: Array<{
        scheduleId: string;
        scheduleCode: string;
        originLabel: string;
        destinationLabel: string;
        scheduledAt: string;
      }> = [];

      for (const entry of scheduledReminders.values()) {
        if (!entry.triggered) continue;
        if (entry.passengerUid !== uid && entry.driverUid !== uid) continue;
        if (entry.acknowledgedBy.has(uid)) continue;
        due.push({
          scheduleId: entry.scheduleId,
          scheduleCode: entry.scheduleCode,
          originLabel: entry.originLabel,
          destinationLabel: entry.destinationLabel,
          scheduledAt: entry.scheduledAt,
        });
      }

      res.json({ ok: true, due });
    }
  );

  app.post(
    '/api/schedules/ack-reminder',
    requireFirebaseUser,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.decodedUser?.uid || '';
      const body = req.body as Record<string, unknown>;
      const scheduleId = typeof body?.scheduleId === 'string' ? body.scheduleId.trim().slice(0, 128) : '';
      const entry = scheduledReminders.get(scheduleId);
      if (entry && (entry.passengerUid === uid || entry.driverUid === uid)) {
        entry.acknowledgedBy.add(uid);
      }
      res.json({ ok: true });
    }
  );

  // Send 6-digit OTP via WhatsApp Business Cloud API
  app.post('/api/auth/whatsapp/send-otp', async (req: Request, res: Response) => {
    const body = req.body as { phone?: unknown };
    const rawPhone = typeof body?.phone === 'string' ? body.phone : '';
    const phone = normalizePhoneE164(rawPhone);

    if (!/^\+[0-9]{8,15}$/.test(phone)) {
      res.status(400).json({
        error: 'يرجى إدخال رقم هاتف صحيح (مثال: 771234567 أو رقم دولي يبدأ بـ +).',
      });
      return;
    }

    const existing = otpChallenges.get(phone);
    if (existing && Date.now() - existing.sentAt < OTP_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_COOLDOWN_MS - (Date.now() - existing.sentAt)) / 1000);
      res.status(429).json({
        error: `يرجى الانتظار ${waitSeconds} ثانية قبل إعادة إرسال رمز واتساب.`,
      });
      return;
    }

    // Evict expired or excess entries to bound memory
    if (otpChallenges.size > 1000) {
      const now = Date.now();
      for (const [k, v] of otpChallenges.entries()) {
        if (now > v.expiresAt) otpChallenges.delete(k);
      }
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    try {
      await sendWhatsAppOtpMessage(phone, otpCode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'WHATSAPP_NOT_CONFIGURED' || msg === 'WHATSAPP_INVALID_SENDER_ID') {
        res.status(503).json({
          code: 'WHATSAPP_NOT_CONFIGURED',
          error:
            'خدمة إرسال رمز التحقق عبر واتساب غير مضبوطة بعد على الخادم (WHATSAPP_ACCESS_TOKEN و WHATSAPP_PHONE_NUMBER_ID).',
        });
        return;
      }
      res.status(502).json({
        error: 'تعذر إرسال رسالة واتساب إلى هذا الرقم حالياً. تأكد من أن الرقم يمتلك واتساب فعالاً وحاول مجدداً.',
      });
      return;
    }

    otpChallenges.set(phone, {
      digestHex: hashOtp(phone, otpCode),
      expiresAt: Date.now() + OTP_TTL_MS,
      sentAt: Date.now(),
      attempts: 0,
    });

    res.json({ ok: true, phone, expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) });
  });

  // Direct Phone Custom Token Login / Registration (No Email/Password provider required in console)
  app.post('/api/auth/phone/direct-login', async (_req: Request, res: Response) => {
    res.status(503).json({
      error: 'تسجيل الدخول برقم الهاتف يتطلب تفعيل مزودات المصادقة في لوحة تحكم Firebase. يرجى استخدام زر «تسجيل الدخول بواسطة Google Gmail» المتاح فوراً.',
    });
  });

  // Verify WhatsApp OTP for an already authenticated user (Onboarding / Profile)
  app.post(
    '/api/auth/whatsapp/verify-phone',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as { phone?: unknown; code?: unknown };
      const phone = normalizePhoneE164(typeof body?.phone === 'string' ? body.phone : '');
      const code = typeof body?.code === 'string' ? body.code : '';

      if (!/^\+[0-9]{8,15}$/.test(phone)) {
        res.status(400).json({ error: 'رقم الهاتف غير صالح.' });
        return;
      }

      const verified = verifyStoredOtp(phone, code);
      if (!verified.ok) {
        res.status(verified.status).json({ error: verified.error });
        return;
      }

      res.json({ ok: true, verified: true, phone });
    }
  );

  // Server-side ID Card / Driver License OCR via Gemini Interactions API
  app.post(
    '/api/drivers/ocr-id',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!ai) {
        res.status(503).json({
          error:
            'خدمة قراءة البطاقة الشخصية غير مفعّلة على الخادم حالياً (مفتاح الذكاء الاصطناعي غير مضبوط). يمكنك إدخال البيانات يدوياً ومراجعتها.',
        });
        return;
      }

      const body = req.body as { imageDataUrl?: unknown };
      const imageDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';

      const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(imageDataUrl);
      if (!match) {
        res.status(400).json({
          error: 'صيغة الصورة غير مدعومة. يرجى رفع صورة JPEG أو PNG أو WebP واضحة للبطاقة.',
        });
        return;
      }

      const rawMime = match[1].toLowerCase();
      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      const base64Data = match[2].replace(/\s+/g, '');
      if (!ALLOWED_IMAGE_MIMES.has(mimeType) || base64Data.length > 5 * 1024 * 1024) {
        res.status(400).json({
          error: 'حجم الصورة يتجاوز الحد المسموح (5 ميجابايت). يرجى ضغط الصورة أو التقاط صورة أوضح.',
        });
        return;
      }

      const ocrModels = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
      let lastErr: unknown = null;

      for (const modelName of ocrModels) {
        try {
          const interaction = await ai.interactions.create({
            model: modelName,
            store: false,
            system_instruction:
              'أنت نظام دقيق لقراءة واستخراج بيانات الهويات والوثائق الرسمية اليمنية والعربية (البطاقة الشخصية، رخصة القيادة، جواز السفر). اقرأ النص الظاهر في الصورة بدقة دون تخمين أي أرقام غير واضحة. إذا كان الحقل غير ظاهر أو غير واضح اتركه نصاً فارغاً "" واذكر ذلك في notes.',
            input: [
              {
                type: 'image',
                mime_type: mimeType,
                data: base64Data,
              },
              {
                type: 'text',
                text: 'استخرج من صورة البطاقة أو الوثيقة: الاسم الكامل، الرقم الوطني أو رقم الوثيقة، تاريخ الميلاد، مكان الإصدار أو المحافظة، تاريخ الانتهاء، نوع الوثيقة، ومستوى الوضوح.',
              },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  fullName: {
                    type: 'string',
                    description: 'Full Arabic name printed on the ID card, or empty string if unreadable.',
                  },
                  idNumber: {
                    type: 'string',
                    description: 'National ID, passport, or license number digits only, or empty string.',
                  },
                  birthDate: {
                    type: 'string',
                    description: 'Date of birth as shown (YYYY-MM-DD or DD/MM/YYYY), or empty string.',
                  },
                  issuePlace: {
                    type: 'string',
                    description: 'Issuing governorate/office in Arabic (e.g. عدن), or empty string.',
                  },
                  expiryDate: {
                    type: 'string',
                    description: 'Expiry date if printed, or empty string.',
                  },
                  documentType: {
                    type: 'string',
                    enum: ['national_id', 'passport', 'driver_license'],
                    description: 'Detected official document type.',
                  },
                  confidence: {
                    type: 'string',
                    enum: ['high', 'medium', 'low'],
                    description: 'Image legibility and extraction confidence.',
                  },
                  notes: {
                    type: 'string',
                    description: 'Short Arabic note about image clarity or fields needing user review.',
                  },
                },
                required: [
                  'fullName',
                  'idNumber',
                  'birthDate',
                  'issuePlace',
                  'expiryDate',
                  'documentType',
                  'confidence',
                  'notes',
                ],
              },
            },
          });

          const rawText = (interaction.output_text ?? '').trim();
          const cleanedJson = rawText
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();

          if (!cleanedJson) {
            lastErr = new Error('Empty OCR output');
            continue;
          }

          const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
          res.json({
            fullName: String(parsed.fullName ?? '').slice(0, 120),
            idNumber: String(parsed.idNumber ?? '').slice(0, 40),
            birthDate: String(parsed.birthDate ?? '').slice(0, 30),
            issuePlace: String(parsed.issuePlace ?? '').slice(0, 80),
            expiryDate: String(parsed.expiryDate ?? '').slice(0, 30),
            documentType:
              parsed.documentType === 'passport' || parsed.documentType === 'driver_license'
                ? parsed.documentType
                : 'national_id',
            confidence:
              parsed.confidence === 'high' || parsed.confidence === 'low'
                ? parsed.confidence
                : 'medium',
            notes: String(parsed.notes ?? '').slice(0, 300),
          });
          return;
        } catch (err) {
          lastErr = err;
          console.warn(`OCR model ${modelName} failed:`, err instanceof Error ? err.message : err);
        }
      }

      const msg = lastErr instanceof Error ? lastErr.message : 'Upstream OCR error';
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'تم تجاوز حد الطلبات المؤقت لقراءة البطاقة. يمكنك المحاولة بعد قليل أو إدخال البيانات يدوياً.',
        });
        return;
      }
      if (msg.includes('503') || msg.includes('service_unavailable')) {
        res.status(503).json({
          error: 'الخدمة تشهد ضغطاً مؤقتاً الآن. يرجى المحاولة بعد لحظات أو إدخال البيانات يدوياً.',
        });
        return;
      }
      res.status(500).json({
        error: 'حدث خطأ أثناء معالجة صورة البطاقة. يمكنك مراجعة الصورة أو إدخال البيانات يدوياً.',
      });
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Ala Wayn server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Ala Wayn server:', err);
  process.exit(1);
});
