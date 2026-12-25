import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read Firebase projectId & firestoreDatabaseId from firebase-applet-config.json (pure runtime JSON read, Node-22 compatible)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
};
const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';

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

// --- Backblaze B2 (S3-Compatible) Private Storage Configuration ---
type MediaCategory = 'avatar' | 'vehicle' | 'kyc' | 'chat-image';

const MEDIA_CATEGORY_DIR: Record<MediaCategory, string> = {
  avatar: 'avatars',
  vehicle: 'vehicles',
  kyc: 'kyc',
  'chat-image': 'chat-images',
};

const MEDIA_MAX_BYTES: Record<MediaCategory, number> = {
  avatar: 600 * 1024,
  vehicle: 1.5 * 1024 * 1024,
  'chat-image': 1.5 * 1024 * 1024,
  kyc: 2.2 * 1024 * 1024,
};

const MEDIA_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const VALID_MEDIA_KEY_RE =
  /^(avatars|vehicles|kyc|chat-images)\/([a-zA-Z0-9_\-]{1,128})\/([a-zA-Z0-9_\-]{1,80})\.(jpg|jpeg|png|webp)$/;
const VALID_OWNER_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const SUPER_ADMIN_EMAIL = 'eng.shayea@gmail.com';

interface B2Config {
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  keyId: string;
  applicationKey: string;
  presignTtlSeconds: number;
}

function getB2Config(): B2Config {
  const rawEndpoint = (process.env.B2_ENDPOINT || '').trim().replace(/\/+$/, '');
  const region = (process.env.B2_REGION || '').trim();
  const bucket = (process.env.B2_BUCKET_NAME || '').trim();
  const keyId = (process.env.B2_KEY_ID || '').trim();
  const applicationKey = (process.env.B2_APPLICATION_KEY || '').trim();
  const rawTtl = Number(process.env.B2_PRESIGN_TTL_SECONDS || 300);
  const presignTtlSeconds =
    Number.isFinite(rawTtl) && rawTtl >= 60 && rawTtl <= 900 ? Math.trunc(rawTtl) : 300;
  const enabled = String(process.env.B2_ENABLED || '').trim().toLowerCase() === 'true';

  let endpointValid = false;
  if (rawEndpoint) {
    try {
      const parsed = new URL(rawEndpoint);
      endpointValid =
        parsed.protocol === 'https:' &&
        (parsed.hostname === 'backblazeb2.com' || parsed.hostname.endsWith('.backblazeb2.com'));
    } catch {
      endpointValid = false;
    }
  }

  const configured = Boolean(endpointValid && region && bucket && keyId && applicationKey);
  return {
    enabled,
    configured,
    endpoint: endpointValid ? rawEndpoint : '',
    region,
    bucket,
    keyId,
    applicationKey,
    presignTtlSeconds,
  };
}

let cachedS3Client: { signature: string; client: S3Client } | null = null;

function getB2S3Client(cfg: B2Config): S3Client {
  const signature = `${cfg.endpoint}|${cfg.region}|${cfg.keyId}|${cfg.bucket}`;
  if (cachedS3Client && cachedS3Client.signature === signature) {
    return cachedS3Client.client;
  }
  const client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: cfg.keyId,
      secretAccessKey: cfg.applicationKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  cachedS3Client = { signature, client };
  return client;
}

function getBearerIdToken(req: Request): string {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}

function parseFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })?.values || [];
    return arr.map(parseFirestoreValue);
  }
  if ('mapValue' in val) {
    const fields =
      (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = parseFirestoreValue(v);
    }
    return obj;
  }
  return undefined;
}

async function firestoreGetDocAsUser(
  docPath: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  if (!idToken) return null;
  const safePath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/${safePath}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const fields = json.fields || {};
    const parsed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      parsed[k] = parseFirestoreValue(v);
    }
    return parsed;
  } catch {
    return null;
  }
}

function isTokenSuperAdmin(decoded?: DecodedIdToken): boolean {
  return Boolean(
    decoded?.email &&
      decoded.email.toLowerCase() === SUPER_ADMIN_EMAIL &&
      decoded.email_verified === true
  );
}

async function getCallerStaffPermissions(
  decoded: DecodedIdToken,
  idToken: string
): Promise<{ isSuperAdmin: boolean; isActiveModerator: boolean; permissions: Set<string> }> {
  if (isTokenSuperAdmin(decoded)) {
    return { isSuperAdmin: true, isActiveModerator: false, permissions: new Set(['*']) };
  }
  const userDoc = await firestoreGetDocAsUser(`users/${decoded.uid}`, idToken);
  if (userDoc?.role === 'super_admin' && userDoc?.status === 'active') {
    return { isSuperAdmin: true, isActiveModerator: false, permissions: new Set(['*']) };
  }
  if (userDoc?.role === 'moderator' && userDoc?.status === 'active') {
    const modDoc = await firestoreGetDocAsUser(`moderators/${decoded.uid}`, idToken);
    const permsRaw = Array.isArray(modDoc?.permissions) ? modDoc.permissions : [];
    const active = modDoc?.status === 'active' || modDoc?.isActive === true;
    if (active) {
      return {
        isSuperAdmin: false,
        isActiveModerator: true,
        permissions: new Set(permsRaw.map(String)),
      };
    }
  }
  return { isSuperAdmin: false, isActiveModerator: false, permissions: new Set() };
}

function dirToCategory(dir: string): MediaCategory | null {
  if (dir === 'avatars') return 'avatar';
  if (dir === 'vehicles') return 'vehicle';
  if (dir === 'kyc') return 'kyc';
  if (dir === 'chat-images') return 'chat-image';
  return null;
}

function parseMediaKey(key: string): { category: MediaCategory; ownerId: string; filename: string } | null {
  const clean = key.trim();
  if (clean.includes('..') || clean.includes('//')) return null;
  const m = VALID_MEDIA_KEY_RE.exec(clean);
  if (!m) return null;
  const category = dirToCategory(m[1]);
  if (!category) return null;
  return { category, ownerId: m[2], filename: `${m[3]}.${m[4]}` };
}

async function isAuthorizedForMediaAction(params: {
  action: 'read' | 'write' | 'delete';
  category: MediaCategory;
  ownerId: string;
  decoded: DecodedIdToken;
  idToken: string;
  messageId?: string;
  mediaKey?: string;
}): Promise<boolean> {
  const { action, category, ownerId, decoded, idToken, messageId, mediaKey } = params;
  const uid = decoded.uid;

  if (category === 'avatar') {
    if (action === 'read') return true;
    if (uid === ownerId) return true;
    const staff = await getCallerStaffPermissions(decoded, idToken);
    return staff.isSuperAdmin || staff.permissions.has('manage_users');
  }

  if (category === 'vehicle') {
    if (action === 'read') return true;
    if (uid === ownerId) return true;
    const driverDoc = await firestoreGetDocAsUser(`drivers/${ownerId}`, idToken);
    if (driverDoc?.uid === uid) return true;
    const staff = await getCallerStaffPermissions(decoded, idToken);
    return staff.isSuperAdmin || staff.permissions.has('manage_drivers');
  }

  if (category === 'kyc') {
    if (uid === ownerId) return true;
    const driverDoc = await firestoreGetDocAsUser(`drivers/${ownerId}`, idToken);
    if (driverDoc?.uid === uid) return true;
    const staff = await getCallerStaffPermissions(decoded, idToken);
    return staff.isSuperAdmin || staff.permissions.has('manage_drivers');
  }

  if (category === 'chat-image') {
    if (action === 'delete') {
      const staff = await getCallerStaffPermissions(decoded, idToken);
      if (staff.isSuperAdmin) return true;
      const cleanMessageId = String(messageId || '').trim();
      const cleanMediaKey = String(mediaKey || '').trim();
      if (!cleanMessageId || !VALID_OWNER_ID_RE.test(cleanMessageId) || !cleanMediaKey) {
        return false;
      }
      const msgDoc = await firestoreGetDocAsUser(
        `conversations/${ownerId}/messages/${cleanMessageId}`,
        idToken
      );
      if (!msgDoc) return false;
      if (String(msgDoc.senderUid || '') !== uid) return false;
      if (String(msgDoc.mediaKey || '') === cleanMediaKey) return true;
      if (Array.isArray(msgDoc.attachments)) {
        return msgDoc.attachments.some(
          (att) =>
            att &&
            typeof att === 'object' &&
            String((att as Record<string, unknown>).mediaKey || '') === cleanMediaKey
        );
      }
      return false;
    }

    const convDoc = await firestoreGetDocAsUser(`conversations/${ownerId}`, idToken);
    if (convDoc) {
      const participants = Array.isArray(convDoc.participantUids)
        ? convDoc.participantUids.map(String)
        : [];
      const isParticipant =
        convDoc.passengerUid === uid ||
        convDoc.driverUid === uid ||
        participants.includes(uid);
      if (isParticipant) return true;
    }
    if (action === 'read') {
      const staff = await getCallerStaffPermissions(decoded, idToken);
      return staff.isSuperAdmin || staff.permissions.has('review_chat_reports');
    }
    return false;
  }

  return false;
}

// --- Centralized Media Upload / Download Policy Enforcement (Server-Side) ---
type ServerMediaOverrideMode = 'inherit' | 'allow' | 'deny';
type ServerUserRole = 'super_admin' | 'moderator' | 'driver' | 'passenger';

interface ServerRoleMediaPolicy {
  uploadMode: ServerMediaOverrideMode;
  downloadMode: ServerMediaOverrideMode;
}

interface ServerMediaPolicyGlobal {
  globalAllowUpload: boolean;
  globalAllowDownload: boolean;
  rolePolicies: Record<ServerUserRole, ServerRoleMediaPolicy>;
  exemptDriverPersonalPhotoUpload: true;
}

interface ServerMediaUserOverride {
  uploadMode: ServerMediaOverrideMode;
  downloadMode: ServerMediaOverrideMode;
}

interface ServerEffectiveMediaPolicy {
  role: ServerUserRole;
  allowUpload: boolean;
  allowDownload: boolean;
  uploadSource: 'user_override' | 'role' | 'global';
  downloadSource: 'user_override' | 'role' | 'global';
  exemptDriverPersonalPhotoUpload: true;
}

const DEFAULT_ROLE_MEDIA_POLICY: ServerRoleMediaPolicy = {
  uploadMode: 'inherit',
  downloadMode: 'inherit',
};

const DEFAULT_SERVER_MEDIA_POLICY: ServerMediaPolicyGlobal = {
  globalAllowUpload: true,
  globalAllowDownload: true,
  rolePolicies: {
    super_admin: { ...DEFAULT_ROLE_MEDIA_POLICY },
    moderator: { ...DEFAULT_ROLE_MEDIA_POLICY },
    driver: { ...DEFAULT_ROLE_MEDIA_POLICY },
    passenger: { ...DEFAULT_ROLE_MEDIA_POLICY },
  },
  exemptDriverPersonalPhotoUpload: true,
};

const MEDIA_POLICY_CACHE_TTL_MS = 5_000;
let cachedGlobalMediaPolicy: { fetchedAt: number; data: ServerMediaPolicyGlobal } | null = null;
const cachedUserMediaOverrides = new Map<
  string,
  { fetchedAt: number; data: ServerMediaUserOverride | null }
>();

function clearServerMediaPolicyCache(uid?: string): void {
  cachedGlobalMediaPolicy = null;
  if (uid) {
    cachedUserMediaOverrides.delete(uid);
  } else {
    cachedUserMediaOverrides.clear();
  }
}

function normalizeOverrideMode(raw: unknown): ServerMediaOverrideMode {
  return raw === 'allow' || raw === 'deny' ? raw : 'inherit';
}

function normalizeRolePolicy(raw: unknown): ServerRoleMediaPolicy {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ROLE_MEDIA_POLICY };
  const rec = raw as Record<string, unknown>;
  return {
    uploadMode: normalizeOverrideMode(rec.uploadMode),
    downloadMode: normalizeOverrideMode(rec.downloadMode),
  };
}

function normalizeServerRole(raw: unknown, decoded: DecodedIdToken): ServerUserRole {
  if (isTokenSuperAdmin(decoded)) return 'super_admin';
  if (raw === 'super_admin' || raw === 'moderator' || raw === 'driver' || raw === 'passenger') {
    return raw;
  }
  return 'passenger';
}

function isDriverPersonalPhotoExemption(params: {
  category: MediaCategory;
  uploadContext?: string;
}): boolean {
  // STRICT PERMANENT EXEMPTION:
  // Driver personal/identity photo in Add New Driver / Driver Registration flow
  // MUST remain allowed regardless of global, role, or user upload bans.
  // Profile avatars, chat images, and vehicle photos are NEVER exempt.
  const ctx = (params.uploadContext || '').trim();
  return params.category === 'kyc' && (!ctx || ctx === 'driver_personal_photo');
}

async function getGlobalServerMediaPolicy(idToken: string): Promise<ServerMediaPolicyGlobal> {
  if (
    cachedGlobalMediaPolicy &&
    Date.now() - cachedGlobalMediaPolicy.fetchedAt < MEDIA_POLICY_CACHE_TTL_MS
  ) {
    return cachedGlobalMediaPolicy.data;
  }

  const docData = await firestoreGetDocAsUser('media_policies/global', idToken);
  if (!docData) {
    cachedGlobalMediaPolicy = { fetchedAt: Date.now(), data: DEFAULT_SERVER_MEDIA_POLICY };
    return DEFAULT_SERVER_MEDIA_POLICY;
  }

  const rawRoles = (docData.rolePolicies || {}) as Record<string, unknown>;
  const policy: ServerMediaPolicyGlobal = {
    globalAllowUpload: docData.globalAllowUpload !== false,
    globalAllowDownload: docData.globalAllowDownload !== false,
    rolePolicies: {
      super_admin: normalizeRolePolicy(rawRoles.super_admin),
      moderator: normalizeRolePolicy(rawRoles.moderator),
      driver: normalizeRolePolicy(rawRoles.driver),
      passenger: normalizeRolePolicy(rawRoles.passenger),
    },
    exemptDriverPersonalPhotoUpload: true,
  };
  cachedGlobalMediaPolicy = { fetchedAt: Date.now(), data: policy };
  return policy;
}

async function getUserServerMediaOverride(
  uid: string,
  idToken: string
): Promise<ServerMediaUserOverride | null> {
  const cached = cachedUserMediaOverrides.get(uid);
  if (cached && Date.now() - cached.fetchedAt < MEDIA_POLICY_CACHE_TTL_MS) {
    return cached.data;
  }

  const docData = await firestoreGetDocAsUser(`media_user_overrides/${uid}`, idToken);
  const override: ServerMediaUserOverride | null = docData
    ? {
        uploadMode: normalizeOverrideMode(docData.uploadMode),
        downloadMode: normalizeOverrideMode(docData.downloadMode),
      }
    : null;

  if (cachedUserMediaOverrides.size > 500) {
    cachedUserMediaOverrides.clear();
  }
  cachedUserMediaOverrides.set(uid, { fetchedAt: Date.now(), data: override });
  return override;
}

async function getCallerEffectiveMediaPolicy(
  decoded: DecodedIdToken,
  idToken: string
): Promise<ServerEffectiveMediaPolicy> {
  const [userDoc, globalPolicy, userOverride] = await Promise.all([
    isTokenSuperAdmin(decoded)
      ? Promise.resolve({ role: 'super_admin' } as Record<string, unknown>)
      : firestoreGetDocAsUser(`users/${decoded.uid}`, idToken),
    getGlobalServerMediaPolicy(idToken),
    getUserServerMediaOverride(decoded.uid, idToken),
  ]);

  const role = normalizeServerRole(userDoc?.role, decoded);
  const rolePolicy = globalPolicy.rolePolicies[role] || DEFAULT_ROLE_MEDIA_POLICY;

  let allowUpload = globalPolicy.globalAllowUpload;
  let uploadSource: 'user_override' | 'role' | 'global' = 'global';
  if (rolePolicy.uploadMode === 'allow') {
    allowUpload = true;
    uploadSource = 'role';
  } else if (rolePolicy.uploadMode === 'deny') {
    allowUpload = false;
    uploadSource = 'role';
  }
  if (userOverride?.uploadMode === 'allow') {
    allowUpload = true;
    uploadSource = 'user_override';
  } else if (userOverride?.uploadMode === 'deny') {
    allowUpload = false;
    uploadSource = 'user_override';
  }

  let allowDownload = globalPolicy.globalAllowDownload;
  let downloadSource: 'user_override' | 'role' | 'global' = 'global';
  if (rolePolicy.downloadMode === 'allow') {
    allowDownload = true;
    downloadSource = 'role';
  } else if (rolePolicy.downloadMode === 'deny') {
    allowDownload = false;
    downloadSource = 'role';
  }
  if (userOverride?.downloadMode === 'allow') {
    allowDownload = true;
    downloadSource = 'user_override';
  } else if (userOverride?.downloadMode === 'deny') {
    allowDownload = false;
    downloadSource = 'user_override';
  }

  return {
    role,
    allowUpload,
    allowDownload,
    uploadSource,
    downloadSource,
    exemptDriverPersonalPhotoUpload: true,
  };
}

function generateMediaKey(category: MediaCategory, ownerId: string, mimeType: string): string {
  const dir = MEDIA_CATEGORY_DIR[category];
  const ext = MEDIA_MIME_EXT[mimeType] || 'webp';
  const rand = crypto.randomBytes(6).toString('hex');
  return `${dir}/${ownerId}/${Date.now().toString(36)}_${rand}.${ext}`;
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const KNOWN_B2_CORS_ORIGINS = new Set([
  'https://ais-dev-zqkeux57nkyfxc2aj2xxao-95580268701.europe-west3.run.app',
  'https://ais-pre-zqkeux57nkyfxc2aj2xxao-95580268701.europe-west3.run.app',
]);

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
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    next();
  });
  app.use(express.json({ limit: '6mb' }));

  const sweepTimer = setInterval(sweepScheduledReminders, SCHEDULE_SWEEP_INTERVAL_MS);
  sweepTimer.unref();

  app.get('/api/health', (_req: Request, res: Response) => {
    const b2 = getB2Config();
    res.json({
      ok: true,
      service: 'ala-wayn-server',
      whatsappConfigured: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      ),
      b2Configured: b2.configured,
      b2Enabled: b2.enabled,
      activeScheduleReminders: scheduledReminders.size,
    });
  });

  // --- Backblaze B2 Private Media Storage API (5-minute Presigned URLs) ---
  app.get('/api/media/status', (_req: Request, res: Response) => {
    const b2 = getB2Config();
    res.json({
      ok: true,
      activeProvider: b2.configured && b2.enabled ? 'b2' : 'none',
      b2Configured: b2.configured,
      b2Enabled: b2.enabled,
      presignTtlSeconds: b2.presignTtlSeconds,
      maxBytesByCategory: MEDIA_MAX_BYTES,
    });
  });

  app.get(
    '/api/media/policy',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const effective = await getCallerEffectiveMediaPolicy(decoded, idToken);
      res.json({ ok: true, ...effective });
    }
  );

  app.post(
    '/api/admin/media-policy/invalidate',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const staff = await getCallerStaffPermissions(decoded, idToken);
      if (!staff.isSuperAdmin) {
        res.status(403).json({ error: 'تحديث ذاكرة صلاحيات الصور متاح للمسؤول الرئيسي فقط.' });
        return;
      }
      const targetUid =
        typeof (req.body as Record<string, unknown>)?.targetUid === 'string'
          ? String((req.body as Record<string, unknown>).targetUid).trim()
          : undefined;
      clearServerMediaPolicyCache(targetUid && VALID_OWNER_ID_RE.test(targetUid) ? targetUid : undefined);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/media/presign-upload',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const b2 = getB2Config();
      if (!b2.configured) {
        res.status(503).json({
          error: 'خدمة Backblaze B2 غير مضبوطة بعد على الخادم.',
        });
        return;
      }
      if (!b2.enabled) {
        res.status(503).json({
          error: 'لم يتم تفعيل Backblaze B2 للإنتاج بعد (B2_ENABLED=false).',
        });
        return;
      }

      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const body = req.body as Record<string, unknown>;
      const category = String(body?.category || '').trim() as MediaCategory;
      const ownerId = String(body?.ownerId || '').trim();
      const mimeType = String(body?.mimeType || '').trim().toLowerCase();
      const sizeBytes = Number(body?.sizeBytes || 0);

      if (!Object.prototype.hasOwnProperty.call(MEDIA_CATEGORY_DIR, category)) {
        res.status(400).json({ error: 'تصنيف الملف غير صالح.' });
        return;
      }
      if (!VALID_OWNER_ID_RE.test(ownerId)) {
        res.status(400).json({ error: 'معرّف المالك أو المحادثة غير صالح.' });
        return;
      }
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        res.status(400).json({ error: 'صيغة الصورة غير مدعومة. المسموح: JPEG أو PNG أو WebP.' });
        return;
      }
      const maxBytes = MEDIA_MAX_BYTES[category];
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
        res.status(400).json({
          error: `حجم الصورة يتجاوز الحد المسموح (${Math.round(maxBytes / 1024)} كيلوبايت).`,
        });
        return;
      }

      const allowed = await isAuthorizedForMediaAction({
        action: 'write',
        category,
        ownerId,
        decoded,
        idToken,
      });
      if (!allowed) {
        res.status(403).json({ error: 'لا تملك صلاحية رفع هذا الملف.' });
        return;
      }

      const uploadContext = typeof body?.uploadContext === 'string' ? body.uploadContext.trim() : '';
      const isExempt = isDriverPersonalPhotoExemption({ category, uploadContext });
      if (!isExempt) {
        const policy = await getCallerEffectiveMediaPolicy(decoded, idToken);
        if (!policy.allowUpload) {
          res.status(403).json({
            ok: false,
            code: 'MEDIA_UPLOAD_DISABLED',
            error: 'تم إيقاف رفع الصور من قبل المسؤول.',
          });
          return;
        }
      }

      try {
        const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
        if (reqOrigin && !KNOWN_B2_CORS_ORIGINS.has(reqOrigin)) {
          console.warn('B2 presign-upload from unlisted origin:', reqOrigin);
        }
        const key = generateMediaKey(category, ownerId, mimeType);
        const client = getB2S3Client(b2);
        // Omit ContentLength & CacheControl from presigned PUT so browser XHR only needs
        // to send Content-Type and cannot trigger a silent 403 SignatureDoesNotMatch (no ACAO).
        const cmd = new PutObjectCommand({
          Bucket: b2.bucket,
          Key: key,
          ContentType: mimeType,
        });
        const uploadUrl = await getSignedUrl(client, cmd, {
          expiresIn: b2.presignTtlSeconds,
        });
        res.json({
          ok: true,
          key,
          uploadUrl,
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          expiresInSeconds: b2.presignTtlSeconds,
          storageProvider: 'b2',
        });
      } catch (err) {
        console.error('B2 presign upload failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'تعذر تجهيز رابط الرفع الآمن من Backblaze B2.' });
      }
    }
  );

  app.post(
    '/api/media/presign-download',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const b2 = getB2Config();
      if (!b2.configured) {
        res.status(503).json({ error: 'خدمة Backblaze B2 غير مضبوطة بعد على الخادم.' });
        return;
      }

      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const body = req.body as Record<string, unknown>;
      const rawKey = String(body?.key || '').trim();
      const parsed = parseMediaKey(rawKey);
      if (!parsed) {
        res.status(400).json({ error: 'مرجع الملف غير صالح.' });
        return;
      }

      const allowed = await isAuthorizedForMediaAction({
        action: 'read',
        category: parsed.category,
        ownerId: parsed.ownerId,
        decoded,
        idToken,
      });
      if (!allowed) {
        res.status(403).json({ error: 'لا تملك صلاحية عرض هذا الملف.' });
        return;
      }

      const intent = body?.intent === 'download' ? 'download' : 'view';
      if (intent === 'download') {
        const policy = await getCallerEffectiveMediaPolicy(decoded, idToken);
        if (!policy.allowDownload) {
          res.status(403).json({
            ok: false,
            code: 'MEDIA_DOWNLOAD_DISABLED',
            error: 'تم إيقاف تنزيل وحفظ الصور من قبل المسؤول.',
          });
          return;
        }
      }

      try {
        const client = getB2S3Client(b2);
        const safeFilename = parsed.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        const cmd = new GetObjectCommand({
          Bucket: b2.bucket,
          Key: rawKey,
          ResponseCacheControl: 'private, max-age=300',
          ResponseContentDisposition:
            intent === 'download' ? `attachment; filename="${safeFilename}"` : 'inline',
        });
        const url = await getSignedUrl(client, cmd, {
          expiresIn: b2.presignTtlSeconds,
        });
        res.json({
          ok: true,
          key: rawKey,
          url,
          intent,
          expiresInSeconds: b2.presignTtlSeconds,
        });
      } catch (err) {
        console.error('B2 presign download failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'تعذر إنشاء رابط العرض المؤقت للملف.' });
      }
    }
  );

  app.post(
    '/api/media/replace',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const b2 = getB2Config();
      if (!b2.configured || !b2.enabled) {
        res.status(503).json({
          error: !b2.configured
            ? 'خدمة Backblaze B2 غير مضبوطة بعد على الخادم.'
            : 'لم يتم تفعيل Backblaze B2 للإنتاج بعد (B2_ENABLED=false).',
        });
        return;
      }

      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const body = req.body as Record<string, unknown>;
      const category = String(body?.category || '').trim() as MediaCategory;
      const ownerId = String(body?.ownerId || '').trim();
      const oldKey = String(body?.oldKey || '').trim();
      const mimeType = String(body?.mimeType || '').trim().toLowerCase();
      const sizeBytes = Number(body?.sizeBytes || 0);

      if (!Object.prototype.hasOwnProperty.call(MEDIA_CATEGORY_DIR, category)) {
        res.status(400).json({ error: 'تصنيف الملف غير صالح.' });
        return;
      }
      if (!VALID_OWNER_ID_RE.test(ownerId)) {
        res.status(400).json({ error: 'معرّف المالك غير صالح.' });
        return;
      }
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        res.status(400).json({ error: 'صيغة الصورة غير مدعومة.' });
        return;
      }
      const maxBytes = MEDIA_MAX_BYTES[category];
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
        res.status(400).json({ error: 'حجم الصورة يتجاوز الحد المسموح.' });
        return;
      }

      const canWriteNew = await isAuthorizedForMediaAction({
        action: 'write',
        category,
        ownerId,
        decoded,
        idToken,
      });
      if (!canWriteNew) {
        res.status(403).json({ error: 'لا تملك صلاحية استبدال هذا الملف.' });
        return;
      }

      const uploadContext = typeof body?.uploadContext === 'string' ? body.uploadContext.trim() : '';
      const isExempt = isDriverPersonalPhotoExemption({ category, uploadContext });
      if (!isExempt) {
        const policy = await getCallerEffectiveMediaPolicy(decoded, idToken);
        if (!policy.allowUpload) {
          res.status(403).json({
            ok: false,
            code: 'MEDIA_UPLOAD_DISABLED',
            error: 'تم إيقاف رفع الصور من قبل المسؤول.',
          });
          return;
        }
      }

      if (oldKey) {
        const parsedOld = parseMediaKey(oldKey);
        if (!parsedOld) {
          res.status(400).json({ error: 'مرجع الملف القديم غير صالح.' });
          return;
        }
        const canDeleteOld = await isAuthorizedForMediaAction({
          action: 'delete',
          category: parsedOld.category,
          ownerId: parsedOld.ownerId,
          decoded,
          idToken,
        });
        if (!canDeleteOld) {
          res.status(403).json({ error: 'لا تملك صلاحية حذف الملف القديم.' });
          return;
        }
      }

      try {
        const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
        if (reqOrigin && !KNOWN_B2_CORS_ORIGINS.has(reqOrigin)) {
          console.warn('B2 replace from unlisted origin:', reqOrigin);
        }
        const key = generateMediaKey(category, ownerId, mimeType);
        const client = getB2S3Client(b2);
        const cmd = new PutObjectCommand({
          Bucket: b2.bucket,
          Key: key,
          ContentType: mimeType,
        });
        const uploadUrl = await getSignedUrl(client, cmd, {
          expiresIn: b2.presignTtlSeconds,
        });
        res.json({
          ok: true,
          key,
          oldKey,
          uploadUrl,
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          expiresInSeconds: b2.presignTtlSeconds,
          storageProvider: 'b2',
        });
      } catch (err) {
        console.error('B2 presign replace failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'تعذر تجهيز رابط الاستبدال الآمن من Backblaze B2.' });
      }
    }
  );

  // Authenticated same-origin fallback upload to Backblaze B2 (used only when direct browser PUT
  // is blocked by CORS/proxy/unlisted preview origin or network filtering).
  app.post(
    '/api/media/upload',
    requireFirebaseUser,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '3mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      const b2 = getB2Config();
      if (!b2.configured || !b2.enabled) {
        res.status(503).json({
          error: !b2.configured
            ? 'خدمة Backblaze B2 غير مضبوطة بعد على الخادم.'
            : 'لم يتم تفعيل Backblaze B2 للإنتاج بعد (B2_ENABLED=false).',
        });
        return;
      }

      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const category = String(req.headers['x-media-category'] || '').trim() as MediaCategory;
      const ownerId = String(req.headers['x-media-owner-id'] || '').trim();
      const oldKey = String(req.headers['x-media-old-key'] || '').trim();
      const declaredMime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (!Object.prototype.hasOwnProperty.call(MEDIA_CATEGORY_DIR, category)) {
        res.status(400).json({ error: 'تصنيف الملف غير صالح.' });
        return;
      }
      if (!VALID_OWNER_ID_RE.test(ownerId)) {
        res.status(400).json({ error: 'معرّف المالك أو المحادثة غير صالح.' });
        return;
      }
      if (!ALLOWED_IMAGE_MIMES.has(declaredMime)) {
        res.status(400).json({ error: 'صيغة الصورة غير مدعومة. المسموح: JPEG أو PNG أو WebP.' });
        return;
      }

      const fileBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const maxBytes = MEDIA_MAX_BYTES[category];
      if (fileBuf.length === 0 || fileBuf.length > maxBytes) {
        res.status(400).json({
          error: `حجم الصورة غير صالح أو يتجاوز الحد المسموح (${Math.round(maxBytes / 1024)} كيلوبايت).`,
        });
        return;
      }

      const detectedMime = detectImageMimeFromMagicBytes(fileBuf);
      if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
        res.status(400).json({ error: 'محتوى الملف لا يطابق صورة صالحة (JPEG / PNG / WebP).' });
        return;
      }

      const canWrite = await isAuthorizedForMediaAction({
        action: 'write',
        category,
        ownerId,
        decoded,
        idToken,
      });
      if (!canWrite) {
        res.status(403).json({ error: 'لا تملك صلاحية رفع هذا الملف.' });
        return;
      }

      const uploadContext = String(req.headers['x-media-context'] || '').trim();
      const isExempt = isDriverPersonalPhotoExemption({ category, uploadContext });
      if (!isExempt) {
        const policy = await getCallerEffectiveMediaPolicy(decoded, idToken);
        if (!policy.allowUpload) {
          res.status(403).json({
            ok: false,
            code: 'MEDIA_UPLOAD_DISABLED',
            error: 'تم إيقاف رفع الصور من قبل المسؤول.',
          });
          return;
        }
      }

      if (oldKey) {
        const parsedOld = parseMediaKey(oldKey);
        if (!parsedOld) {
          res.status(400).json({ error: 'مرجع الملف القديم غير صالح.' });
          return;
        }
        const canDeleteOld = await isAuthorizedForMediaAction({
          action: 'delete',
          category: parsedOld.category,
          ownerId: parsedOld.ownerId,
          decoded,
          idToken,
        });
        if (!canDeleteOld) {
          res.status(403).json({ error: 'لا تملك صلاحية استبدال الملف القديم.' });
          return;
        }
      }

      try {
        const key = generateMediaKey(category, ownerId, detectedMime);
        const client = getB2S3Client(b2);
        await client.send(
          new PutObjectCommand({
            Bucket: b2.bucket,
            Key: key,
            Body: fileBuf,
            ContentType: detectedMime,
            ContentLength: fileBuf.length,
          })
        );
        res.json({
          ok: true,
          key,
          mimeType: detectedMime,
          sizeBytes: fileBuf.length,
          storageProvider: 'b2',
        });
      } catch (err) {
        console.error('B2 server fallback upload failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'تعذر رفع الصورة إلى Backblaze B2 عبر الخادم.' });
      }
    }
  );

  app.delete(
    '/api/media/object',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const b2 = getB2Config();
      if (!b2.configured) {
        res.status(503).json({ error: 'خدمة Backblaze B2 غير مضبوطة بعد على الخادم.' });
        return;
      }

      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const body = (req.body || {}) as Record<string, unknown>;
      const rawKey = String(body?.key || req.query?.key || '').trim();
      const rawMessageId = String(body?.messageId || req.query?.messageId || '').trim();
      const parsed = parseMediaKey(rawKey);
      if (!parsed) {
        res.status(400).json({ error: 'مرجع الملف غير صالح.' });
        return;
      }

      const allowed = await isAuthorizedForMediaAction({
        action: 'delete',
        category: parsed.category,
        ownerId: parsed.ownerId,
        decoded,
        idToken,
        messageId: rawMessageId || undefined,
        mediaKey: rawKey,
      });
      if (!allowed) {
        res.status(403).json({ error: 'لا تملك صلاحية حذف هذا الملف.' });
        return;
      }

      try {
        const client = getB2S3Client(b2);
        await client.send(
          new DeleteObjectCommand({
            Bucket: b2.bucket,
            Key: rawKey,
          })
        );
        res.json({ ok: true, deletedKey: rawKey });
      } catch (err) {
        console.error('B2 delete failed:', err instanceof Error ? err.message : err);
        res.status(502).json({ error: 'تعذر حذف الملف من Backblaze B2.' });
      }
    }
  );

  // Admin-only real end-to-end Backblaze B2 verification (works even while B2_ENABLED=false)
  app.post(
    '/api/media/self-test',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const staff = await getCallerStaffPermissions(decoded, idToken);
      if (!staff.isSuperAdmin) {
        res.status(403).json({ error: 'اختبار اتصال التخزين متاح للمدير الأعلى فقط.' });
        return;
      }

      const b2 = getB2Config();
      if (!b2.configured) {
        res.status(503).json({
          ok: false,
          error:
            'متغيرات Backblaze B2 غير مكتملة أو غير صالحة على الخادم (B2_ENDPOINT, B2_REGION, B2_BUCKET_NAME, B2_KEY_ID, B2_APPLICATION_KEY).',
          steps: [
            { name: 'config', ok: false, detail: 'إعدادات B2 غير مكتملة في بيئة الخادم.' },
          ],
        });
        return;
      }

      const steps: Array<{ name: string; ok: boolean; detail: string }> = [];
      const createdKeys: string[] = [];
      const client = getB2S3Client(b2);
      const suffix = crypto.randomBytes(4).toString('hex');
      const key1 = `avatars/${decoded.uid}/selftest_${suffix}_1.webp`;
      const key2 = `avatars/${decoded.uid}/selftest_${suffix}_2.webp`;
      const payload1 = Buffer.from(`alawayn-b2-test-1-${Date.now()}`);
      const payload2 = Buffer.from(`alawayn-b2-test-2-${Date.now()}`);

      try {
        // 1. Presign Upload + PUT
        const putUrl1 = await getSignedUrl(
          client,
          new PutObjectCommand({
            Bucket: b2.bucket,
            Key: key1,
            ContentType: 'image/webp',
            ContentLength: payload1.length,
          }),
          { expiresIn: b2.presignTtlSeconds }
        );
        const putRes1 = await fetch(putUrl1, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/webp' },
          body: payload1,
        });
        if (!putRes1.ok) throw new Error(`UPLOAD_FAILED_${putRes1.status}`);
        createdKeys.push(key1);
        steps.push({ name: 'upload', ok: true, detail: 'تم رفع الملف عبر رابط Presigned PUT بنجاح.' });

        // 2. Presign Download + GET verify
        const getUrl1 = await getSignedUrl(
          client,
          new GetObjectCommand({ Bucket: b2.bucket, Key: key1 }),
          { expiresIn: b2.presignTtlSeconds }
        );
        const getRes1 = await fetch(getUrl1);
        if (!getRes1.ok) throw new Error(`DOWNLOAD_FAILED_${getRes1.status}`);
        const gotBytes1 = Buffer.from(await getRes1.arrayBuffer());
        if (!gotBytes1.equals(payload1)) throw new Error('DOWNLOAD_MISMATCH');
        steps.push({ name: 'download', ok: true, detail: 'تم جلب الملف والتحقق من تطابقه عبر رابط مؤقت (5 دقائق).' });

        // 3. Replace (upload new + verify)
        const putUrl2 = await getSignedUrl(
          client,
          new PutObjectCommand({
            Bucket: b2.bucket,
            Key: key2,
            ContentType: 'image/webp',
            ContentLength: payload2.length,
          }),
          { expiresIn: b2.presignTtlSeconds }
        );
        const putRes2 = await fetch(putUrl2, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/webp' },
          body: payload2,
        });
        if (!putRes2.ok) throw new Error(`REPLACE_UPLOAD_FAILED_${putRes2.status}`);
        createdKeys.push(key2);
        const getUrl2 = await getSignedUrl(
          client,
          new GetObjectCommand({ Bucket: b2.bucket, Key: key2 }),
          { expiresIn: b2.presignTtlSeconds }
        );
        const getRes2 = await fetch(getUrl2);
        if (!getRes2.ok) throw new Error(`REPLACE_VERIFY_FAILED_${getRes2.status}`);
        const gotBytes2 = Buffer.from(await getRes2.arrayBuffer());
        if (!gotBytes2.equals(payload2)) throw new Error('REPLACE_MISMATCH');
        steps.push({ name: 'replace', ok: true, detail: 'تم اختبار الاستبدال والتحقق من النسخة الجديدة بنجاح.' });

        // 4. Delete both test files
        for (const k of createdKeys) {
          await client.send(new DeleteObjectCommand({ Bucket: b2.bucket, Key: k }));
        }
        createdKeys.length = 0;
        steps.push({ name: 'delete', ok: true, detail: 'تم حذف ملفات الاختبار المؤقتة بنجاح.' });

        res.json({
          ok: true,
          b2Enabled: b2.enabled,
          presignTtlSeconds: b2.presignTtlSeconds,
          steps,
        });
      } catch (err) {
        for (const k of createdKeys) {
          await client.send(new DeleteObjectCommand({ Bucket: b2.bucket, Key: k })).catch(() => {});
        }
        const detail = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
        steps.push({ name: 'error', ok: false, detail });
        res.status(502).json({
          ok: false,
          error: `فشل اختبار Backblaze B2: ${detail}`,
          steps,
        });
      }
    }
  );

  // --- Unified Super Admin Monitoring: All Databases & Storage Overview (Zero Secrets) ---
  interface B2OverviewSnapshot {
    configured: boolean;
    enabled: boolean;
    activeProvider: 'b2' | 'none';
    totalFiles: number;
    totalBytes: number;
    usedMB: number;
    usedGB: number;
    freeTierLimitGB: number;
    remainingGB: number;
    usagePercent: number;
    byCategory: Record<string, { files: number; bytes: number }>;
    truncated: boolean;
    error?: string;
    scannedAt: string;
  }

  interface FirestoreCollectionStat {
    collection: string;
    labelAr: string;
    accessible: boolean;
    docCount: number;
    sampledDocs: number;
    estimatedBytes: number;
    estimatedMB: number;
    maxDocBytes: number;
    nearLimitDocs: number;
    legacyBase64Count: number;
    b2ImageCount: number;
    note?: string;
  }

  interface DatabasesOverviewPayload {
    ok: true;
    checkedAt: string;
    cached: boolean;
    cacheTtlSeconds: number;
    b2: B2OverviewSnapshot;
    firestore: {
      databaseId: string;
      region: string;
      totalDocs: number;
      estimatedTotalBytes: number;
      estimatedTotalMB: number;
      legacyBase64Total: number;
      b2ImageTotal: number;
      nearLimitTotal: number;
      collections: FirestoreCollectionStat[];
      checkedAt: string;
    };
    r2Standby: {
      enabled: boolean;
      standbyPresent: boolean;
      labelAr: string;
    };
    alerts: Array<{
      level: 'info' | 'warning' | 'critical';
      source: 'b2' | 'firestore' | 'r2';
      message: string;
    }>;
  }

  const B2_FREE_TIER_GB = 10;
  const B2_FREE_TIER_BYTES = B2_FREE_TIER_GB * 1024 * 1024 * 1024;
  const OVERVIEW_CACHE_TTL_MS = 60_000;
  const OVERVIEW_MIN_REFRESH_COOLDOWN_MS = 15_000;
  const FIRESTORE_DOC_WARN_BYTES = 750 * 1024;
  const FIRESTORE_DOC_CRIT_BYTES = 900 * 1024;

  let cachedB2Overview: { fetchedAt: number; data: B2OverviewSnapshot } | null = null;
  let cachedFullOverview: { fetchedAt: number; data: DatabasesOverviewPayload } | null = null;

  const MONITORED_FIRESTORE_COLLECTIONS: Array<{
    id: string;
    labelAr: string;
    checkImages?: boolean;
  }> = [
    { id: 'users', labelAr: 'المستخدمون', checkImages: true },
    { id: 'drivers', labelAr: 'السائقون', checkImages: true },
    { id: 'driver_documents', labelAr: 'وثائق السائقين (KYC)', checkImages: true },
    { id: 'trips', labelAr: 'المشاوير المؤكدة' },
    { id: 'trip_requests', labelAr: 'طلبات المشاوير' },
    { id: 'trip_schedules', labelAr: 'المشاوير المجدولة' },
    { id: 'areas', labelAr: 'المناطق والمديريات' },
    { id: 'area_places', labelAr: 'المعالم والفرعيات' },
    { id: 'routes', labelAr: 'الخطوط والمسارات' },
    { id: 'pricing', labelAr: 'التسعير الرسمي' },
    { id: 'notifications', labelAr: 'الإشعارات' },
    { id: 'complaints', labelAr: 'الشكاوى والبلاغات' },
    { id: 'ratings', labelAr: 'التقييمات' },
    { id: 'chat_reports', labelAr: 'بلاغات المحادثات' },
    { id: 'audit_logs', labelAr: 'سجل التدقيق' },
    { id: 'moderators', labelAr: 'المشرفون' },
    { id: 'policies', labelAr: 'السياسات والشروط' },
    { id: 'app_settings', labelAr: 'إعدادات التطبيق' },
    { id: 'media_policies', labelAr: 'صلاحيات رفع وتنزيل الصور' },
    { id: 'media_user_overrides', labelAr: 'استثناءات صور المستخدمين' },
    { id: 'conversations', labelAr: 'المحادثات الخاصة (معزولة)', checkImages: true },
  ];

  async function scanB2Overview(cfg: B2Config, forceRefresh: boolean): Promise<B2OverviewSnapshot> {
    if (
      cachedB2Overview &&
      (!forceRefresh && Date.now() - cachedB2Overview.fetchedAt < OVERVIEW_CACHE_TTL_MS)
    ) {
      return cachedB2Overview.data;
    }
    if (
      cachedB2Overview &&
      forceRefresh &&
      Date.now() - cachedB2Overview.fetchedAt < OVERVIEW_MIN_REFRESH_COOLDOWN_MS
    ) {
      return cachedB2Overview.data;
    }

    const base: B2OverviewSnapshot = {
      configured: cfg.configured,
      enabled: cfg.enabled,
      activeProvider: cfg.configured && cfg.enabled ? 'b2' : 'none',
      totalFiles: 0,
      totalBytes: 0,
      usedMB: 0,
      usedGB: 0,
      freeTierLimitGB: B2_FREE_TIER_GB,
      remainingGB: B2_FREE_TIER_GB,
      usagePercent: 0,
      byCategory: {},
      truncated: false,
      scannedAt: new Date().toISOString(),
    };

    if (!cfg.configured) {
      base.error = 'Backblaze B2 غير مضبوط بعد على الخادم.';
      return base;
    }

    try {
      const client = getB2S3Client(cfg);
      let continuationToken: string | undefined;
      let pages = 0;
      const MAX_PAGES = 50; // Caps Class C ListObjectsV2 operations per scan
      const byCategory: Record<string, { files: number; bytes: number }> = {
        avatars: { files: 0, bytes: 0 },
        vehicles: { files: 0, bytes: 0 },
        kyc: { files: 0, bytes: 0 },
        'chat-images': { files: 0, bytes: 0 },
        other: { files: 0, bytes: 0 },
      };

      let totalFiles = 0;
      let totalBytes = 0;
      let truncated = false;

      do {
        pages += 1;
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: cfg.bucket,
            MaxKeys: 1000,
            ContinuationToken: continuationToken,
          })
        );
        const contents = page.Contents || [];
        for (const obj of contents) {
          const size = Number(obj.Size || 0);
          totalFiles += 1;
          totalBytes += size;
          const prefix = String(obj.Key || '').split('/')[0];
          const bucketCat =
            prefix === 'avatars' || prefix === 'vehicles' || prefix === 'kyc' || prefix === 'chat-images'
              ? prefix
              : 'other';
          byCategory[bucketCat].files += 1;
          byCategory[bucketCat].bytes += size;
        }
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
        if (continuationToken && pages >= MAX_PAGES) {
          truncated = true;
          break;
        }
      } while (continuationToken);

      const usedMB = Number((totalBytes / (1024 * 1024)).toFixed(2));
      const usedGB = Number((totalBytes / (1024 * 1024 * 1024)).toFixed(4));
      const remainingGB = Number(Math.max(0, B2_FREE_TIER_GB - usedGB).toFixed(4));
      const usagePercent = Number(
        Math.min(100, (totalBytes / B2_FREE_TIER_BYTES) * 100).toFixed(2)
      );

      const snapshot: B2OverviewSnapshot = {
        configured: cfg.configured,
        enabled: cfg.enabled,
        activeProvider: cfg.configured && cfg.enabled ? 'b2' : 'none',
        totalFiles,
        totalBytes,
        usedMB,
        usedGB,
        freeTierLimitGB: B2_FREE_TIER_GB,
        remainingGB,
        usagePercent,
        byCategory,
        truncated,
        scannedAt: new Date().toISOString(),
      };
      cachedB2Overview = { fetchedAt: Date.now(), data: snapshot };
      return snapshot;
    } catch (err) {
      console.error('B2 overview scan failed:', err instanceof Error ? err.message : err);
      base.error = 'تعذر قراءة إحصاءات حاوية Backblaze B2 حالياً.';
      return base;
    }
  }

  function inspectFirestoreDocFields(fields: Record<string, unknown> | undefined): {
    approxBytes: number;
    hasLegacyBase64: boolean;
    hasB2Ref: boolean;
  } {
    if (!fields) return { approxBytes: 0, hasLegacyBase64: false, hasB2Ref: false };
    const serialized = JSON.stringify(fields);
    const approxBytes = Buffer.byteLength(serialized, 'utf8');

    let hasLegacyBase64 = false;
    let hasB2Ref = false;

    const strVal = (name: string): string => {
      const f = fields[name] as { stringValue?: unknown } | undefined;
      return typeof f?.stringValue === 'string' ? f.stringValue : '';
    };

    const legacyFields = ['vehiclePhotoData', 'idCardFrontData', 'mediaDataUrl', 'avatarDataUrl'];
    for (const lf of legacyFields) {
      if (strVal(lf).startsWith('data:image/')) {
        hasLegacyBase64 = true;
        break;
      }
    }

    const storageProvider = strVal('storageProvider');
    const keyFields = ['avatarKey', 'vehiclePhotoKey', 'idCardFrontKey', 'mediaKey'];
    const hasCloudKey = keyFields.some((kf) => VALID_MEDIA_KEY_RE.test(strVal(kf)));
    if (storageProvider === 'b2' || (hasCloudKey && storageProvider !== 'r2')) {
      hasB2Ref = true;
    }

    return { approxBytes, hasLegacyBase64, hasB2Ref };
  }

  async function inspectFirestoreCollection(
    collectionId: string,
    labelAr: string,
    idToken: string
  ): Promise<FirestoreCollectionStat> {
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents`;

    const result: FirestoreCollectionStat = {
      collection: collectionId,
      labelAr,
      accessible: false,
      docCount: 0,
      sampledDocs: 0,
      estimatedBytes: 0,
      estimatedMB: 0,
      maxDocBytes: 0,
      nearLimitDocs: 0,
      legacyBase64Count: 0,
      b2ImageCount: 0,
    };

    try {
      // 1. Exact count via runAggregationQuery (quota-efficient: 1 read per 1,000 docs)
      const aggRes = await fetch(`${baseUrl}:runAggregationQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredAggregationQuery: {
            structuredQuery: {
              from: [{ collectionId }],
            },
            aggregations: [{ alias: 'total', count: {} }],
          },
        }),
      });

      if (aggRes.status === 403) {
        result.note = 'محمية بقواعد الخصوصية (قراءة مقيدة).';
        return result;
      }

      if (aggRes.ok) {
        const aggJson = (await aggRes.json()) as Array<{
          result?: { aggregateFields?: { total?: { integerValue?: string | number } } };
        }>;
        const rawCount = aggJson?.[0]?.result?.aggregateFields?.total?.integerValue;
        result.docCount = Number(rawCount || 0);
        result.accessible = true;
      }

      // 2. Sample up to 50 documents to estimate size and detect legacy Base64 vs B2 refs
      const listRes = await fetch(
        `${baseUrl}/${encodeURIComponent(collectionId)}?pageSize=50`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${idToken}` },
        }
      );

      if (listRes.status === 403) {
        result.accessible = false;
        result.note = 'محمية بقواعد الخصوصية (قراءة مقيدة).';
        return result;
      }
      if (!listRes.ok) {
        result.note = `تعذر القراءة (HTTP ${listRes.status}).`;
        return result;
      }

      const listJson = (await listRes.json()) as {
        documents?: Array<{ fields?: Record<string, unknown> }>;
      };
      const docs = Array.isArray(listJson.documents) ? listJson.documents : [];
      result.accessible = true;
      result.sampledDocs = docs.length;
      if (!aggRes.ok) {
        result.docCount = docs.length;
      }

      let sampleBytes = 0;
      for (const docItem of docs) {
        const info = inspectFirestoreDocFields(docItem.fields);
        sampleBytes += info.approxBytes;
        if (info.approxBytes > result.maxDocBytes) {
          result.maxDocBytes = info.approxBytes;
        }
        if (info.approxBytes >= FIRESTORE_DOC_WARN_BYTES) {
          result.nearLimitDocs += 1;
        }
        if (info.hasLegacyBase64) result.legacyBase64Count += 1;
        if (info.hasB2Ref) result.b2ImageCount += 1;
      }

      if (docs.length > 0 && result.docCount > 0) {
        const avgBytes = sampleBytes / docs.length;
        result.estimatedBytes = Math.round(avgBytes * result.docCount);
      } else {
        result.estimatedBytes = sampleBytes;
      }
      result.estimatedMB = Number((result.estimatedBytes / (1024 * 1024)).toFixed(3));
      return result;
    } catch {
      result.note = 'تعذر الاتصال بقراءة هذه المجموعة مؤقتاً.';
      return result;
    }
  }

  app.get(
    '/api/admin/databases-overview',
    requireFirebaseUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const decoded = req.decodedUser!;
      const idToken = getBearerIdToken(req);
      const staff = await getCallerStaffPermissions(decoded, idToken);
      if (!staff.isSuperAdmin) {
        res.status(403).json({ error: 'لوحة مراقبة قواعد البيانات والتخزين متاحة للمدير الأعلى فقط.' });
        return;
      }

      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      if (
        cachedFullOverview &&
        ((!forceRefresh && Date.now() - cachedFullOverview.fetchedAt < OVERVIEW_CACHE_TTL_MS) ||
          (forceRefresh && Date.now() - cachedFullOverview.fetchedAt < OVERVIEW_MIN_REFRESH_COOLDOWN_MS))
      ) {
        res.json({
          ...cachedFullOverview.data,
          cached: true,
        });
        return;
      }

      const b2Cfg = getB2Config();
      const [b2Overview, collections] = await Promise.all([
        scanB2Overview(b2Cfg, forceRefresh),
        Promise.all(
          MONITORED_FIRESTORE_COLLECTIONS.map((col) =>
            inspectFirestoreCollection(col.id, col.labelAr, idToken)
          )
        ),
      ]);

      let totalDocs = 0;
      let estimatedTotalBytes = 0;
      let legacyBase64Total = 0;
      let b2ImageTotal = 0;
      let nearLimitTotal = 0;
      let critLimitDocs = 0;

      for (const c of collections) {
        if (!c.accessible) continue;
        totalDocs += c.docCount;
        estimatedTotalBytes += c.estimatedBytes;
        legacyBase64Total += c.legacyBase64Count;
        b2ImageTotal += c.b2ImageCount;
        nearLimitTotal += c.nearLimitDocs;
        if (c.maxDocBytes >= FIRESTORE_DOC_CRIT_BYTES) {
          critLimitDocs += 1;
        }
      }

      const r2StandbyPresent = fs.existsSync(path.resolve(__dirname, 'cloudflare-r2-worker'));
      const alerts: DatabasesOverviewPayload['alerts'] = [];

      if (b2Overview.usagePercent >= 85) {
        alerts.push({
          level: 'critical',
          source: 'b2',
          message: `استهلاك Backblaze B2 وصل إلى ${b2Overview.usagePercent}% من الحد المجاني (10 GB). يُنصح بمراجعة الملفات أو ترقية الخطة.`,
        });
      } else if (b2Overview.usagePercent >= 70) {
        alerts.push({
          level: 'warning',
          source: 'b2',
          message: `استهلاك Backblaze B2 تجاوز ${b2Overview.usagePercent}% من الحد المجاني (10 GB).`,
        });
      }

      if (b2Overview.truncated) {
        alerts.push({
          level: 'info',
          source: 'b2',
          message: 'تم إيقاف الفحص عند حد 50,000 ملف لتقليل عمليات القراءة (Class C). الأرقام تقريبية جزئياً.',
        });
      }

      if (critLimitDocs > 0) {
        alerts.push({
          level: 'critical',
          source: 'firestore',
          message: `وُجدت مستندات في Firestore بحجم يقترب جداً من حد 1 MiB (أكثر من 900 KiB). يُنصح بنقل صورها إلى B2.`,
        });
      } else if (nearLimitTotal > 0) {
        alerts.push({
          level: 'warning',
          source: 'firestore',
          message: `وُجدت ${nearLimitTotal} مستندات في العينة بحجم مرتفع (750 KiB أو أكثر) قرب حد 1 MiB.`,
        });
      }

      if (legacyBase64Total > 0) {
        alerts.push({
          level: 'info',
          source: 'firestore',
          message: `لا تزال هناك ${legacyBase64Total} سجلات تحتوي على صور Base64 قديمة ضمن العينة المفحوصة، وتعمل بأمان دون تعديل.`,
        });
      }

      const nowIso = new Date().toISOString();
      const payload: DatabasesOverviewPayload = {
        ok: true,
        checkedAt: nowIso,
        cached: false,
        cacheTtlSeconds: Math.round(OVERVIEW_CACHE_TTL_MS / 1000),
        b2: b2Overview,
        firestore: {
          databaseId: FIRESTORE_DATABASE_ID,
          region: 'europe-west2',
          totalDocs,
          estimatedTotalBytes,
          estimatedTotalMB: Number((estimatedTotalBytes / (1024 * 1024)).toFixed(3)),
          legacyBase64Total,
          b2ImageTotal,
          nearLimitTotal,
          collections,
          checkedAt: nowIso,
        },
        r2Standby: {
          enabled: false,
          standbyPresent: r2StandbyPresent,
          labelAr: r2StandbyPresent
            ? 'كود Cloudflare R2 محفوظ كخيار احتياطي (معطّل حالياً)'
            : 'ملفات Cloudflare R2 الاحتياطية غير متوفرة',
        },
        alerts,
      };

      cachedFullOverview = { fetchedAt: Date.now(), data: payload };
      res.json(payload);
    }
  );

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

      const ocrModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;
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
