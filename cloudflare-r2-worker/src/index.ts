/// <reference types="@cloudflare/workers-types" />

export interface Env {
  ALA_WAYN_MEDIA: R2Bucket;
  FIREBASE_PROJECT_ID: string;
  FIRESTORE_DATABASE_ID: string;
  SUPER_ADMIN_EMAIL: string;
  ALLOWED_ORIGINS: string;
}

type MediaCategory = 'avatar' | 'vehicle' | 'kyc' | 'chat-image';

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface JwksCache {
  keys: JwkKey[];
  expiresAtMs: number;
}

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const CATEGORY_PREFIX: Record<MediaCategory, string> = {
  avatar: 'avatars',
  vehicle: 'vehicles',
  kyc: 'kyc',
  'chat-image': 'chat-images',
};

const MAX_BYTES_BY_CATEGORY: Record<MediaCategory, number> = {
  avatar: 1 * 1024 * 1024, // 1 MB
  vehicle: 1.5 * 1024 * 1024, // 1.5 MB
  'chat-image': 1.5 * 1024 * 1024, // 1.5 MB
  kyc: 2.5 * 1024 * 1024, // 2.5 MB
};

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const VALID_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const VALID_OBJECT_KEY_RE =
  /^(avatars|vehicles|kyc|chat-images)\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|png|webp)$/;

let jwksCache: JwksCache | null = null;

function parseAllowedOrigins(raw: string): Set<string> {
  return new Set(
    (raw || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Origin',
  };

  if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, If-None-Match';
    headers['Access-Control-Expose-Headers'] = 'ETag, Content-Type, X-Media-Key';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

function jsonResponse(
  data: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const bin = atob(padded);
  const buffer = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeBase64UrlJson<T>(input: string): T {
  const bytes = base64UrlToUint8Array(input);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function fetchGoogleJwks(): Promise<JwkKey[]> {
  if (jwksCache && Date.now() < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }

  const res = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('JWKS_FETCH_FAILED');
  }

  const body = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  const cacheControl = res.headers.get('Cache-Control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;

  jwksCache = {
    keys,
    expiresAtMs: Date.now() + maxAgeSec * 1000,
  };
  return keys;
}

async function verifyFirebaseIdToken(request: Request, env: Env): Promise<VerifiedUser | null> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    return null;
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return null;
  }

  try {
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
    const payload = decodeBase64UrlJson<{
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    }>(parts[1]);

    if (header.alg !== 'RS256' || !header.kid) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIss = `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`;
    if (
      payload.iss !== expectedIss ||
      payload.aud !== env.FIREBASE_PROJECT_ID ||
      typeof payload.sub !== 'string' ||
      !VALID_ID_RE.test(payload.sub) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec - 30 ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 120
    ) {
      return null;
    }

    const keys = await fetchGoogleJwks();
    const jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk || !jwk.n || !jwk.e) {
      // Force refresh once in case Google rotated keys
      jwksCache = null;
      const refreshedKeys = await fetchGoogleJwks();
      const refreshed = refreshedKeys.find((k) => k.kid === header.kid && k.kty === 'RSA');
      if (!refreshed || !refreshed.n || !refreshed.e) {
        return null;
      }
      const validRefreshed = await verifyRs256Signature(refreshed, parts[0], parts[1], parts[2]);
      if (!validRefreshed) return null;
    } else {
      const valid = await verifyRs256Signature(jwk, parts[0], parts[1], parts[2]);
      if (!valid) return null;
    }

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: Boolean(payload.email_verified),
      idToken,
    };
  } catch {
    return null;
  }
}

async function verifyRs256Signature(
  jwk: JwkKey,
  encodedHeader: string,
  encodedPayload: string,
  encodedSignature: string
): Promise<boolean> {
  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: jwk.kty,
      n: jwk.n,
      e: jwk.e,
      alg: 'RS256',
      ext: true,
    },
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
    },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
  const signature = base64UrlToUint8Array(encodedSignature);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput);
}

/**
 * Inspects actual file header bytes (Magic Bytes) so renamed non-image files are rejected.
 */
function detectImageMimeFromBytes(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF????WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

interface FirestoreRestDoc {
  fields?: Record<string, { stringValue?: string; arrayValue?: { values?: Array<{ stringValue?: string }> } }>;
}

async function fetchFirestoreDocAsCaller(
  env: Env,
  user: VerifiedUser,
  docPath: string
): Promise<{ status: number; data: FirestoreRestDoc | null }> {
  const safePath = docPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    env.FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(env.FIRESTORE_DATABASE_ID)}/documents/${safePath}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${user.idToken}`,
      Accept: 'application/json',
    },
  });

  if (res.ok) {
    const json = (await res.json()) as FirestoreRestDoc;
    return { status: res.status, data: json };
  }
  return { status: res.status, data: null };
}

function getStringField(doc: FirestoreRestDoc | null, field: string): string {
  return doc?.fields?.[field]?.stringValue || '';
}

function getStringArrayField(doc: FirestoreRestDoc | null, field: string): string[] {
  const values = doc?.fields?.[field]?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values.map((v) => v.stringValue || '').filter(Boolean);
}

function isSuperAdminUser(user: VerifiedUser, env: Env): boolean {
  return Boolean(
    user.emailVerified &&
      env.SUPER_ADMIN_EMAIL &&
      user.email.toLowerCase() === env.SUPER_ADMIN_EMAIL.toLowerCase()
  );
}

async function isStaffDriverManager(user: VerifiedUser, env: Env): Promise<boolean> {
  if (isSuperAdminUser(user, env)) return true;

  const userRes = await fetchFirestoreDocAsCaller(env, user, `users/${user.uid}`);
  if (
    userRes.status === 200 &&
    getStringField(userRes.data, 'role') === 'super_admin' &&
    getStringField(userRes.data, 'status') === 'active'
  ) {
    return true;
  }

  const modRes = await fetchFirestoreDocAsCaller(env, user, `moderators/${user.uid}`);
  if (modRes.status === 200 && getStringField(modRes.data, 'status') === 'active') {
    const perms = getStringArrayField(modRes.data, 'permissions');
    return perms.includes('manage_drivers') || perms.includes('approve_drivers');
  }
  return false;
}

async function canAccessConversation(
  user: VerifiedUser,
  env: Env,
  conversationId: string
): Promise<boolean> {
  if (!VALID_ID_RE.test(conversationId)) return false;

  const convRes = await fetchFirestoreDocAsCaller(env, user, `conversations/${conversationId}`);
  if (convRes.status === 200 && convRes.data) {
    const participants = getStringArrayField(convRes.data, 'participantUids');
    return participants.includes(user.uid);
  }
  // If conversation doc has not been committed yet, allow deterministic uidA__uidB format match only
  if (convRes.status === 404 && /^[a-zA-Z0-9_\-]+__[a-zA-Z0-9_\-]+$/.test(conversationId)) {
    const parts = conversationId.split('__');
    return parts.length === 2 && parts.includes(user.uid);
  }
  return false;
}

async function authorizeUpload(
  user: VerifiedUser,
  env: Env,
  category: MediaCategory,
  ownerId: string
): Promise<boolean> {
  if (!VALID_ID_RE.test(ownerId)) return false;

  if (category === 'avatar') {
    return ownerId === user.uid;
  }

  if (category === 'kyc' || category === 'vehicle') {
    if (ownerId === user.uid) return true;
    const isStaff = await isStaffDriverManager(user, env);
    if (isStaff) return true;
    // Allow linked driver UID if driver doc ID differs from UID
    const drvRes = await fetchFirestoreDocAsCaller(env, user, `drivers/${ownerId}`);
    if (drvRes.status === 200 && getStringField(drvRes.data, 'uid') === user.uid) {
      return true;
    }
    return false;
  }

  if (category === 'chat-image') {
    return canAccessConversation(user, env, ownerId);
  }

  return false;
}

async function authorizeRead(
  user: VerifiedUser,
  env: Env,
  objectKey: string
): Promise<boolean> {
  const [prefix, ownerId] = objectKey.split('/');
  if (!ownerId) return false;

  if (prefix === 'avatars' || prefix === 'vehicles') {
    return true;
  }

  if (prefix === 'kyc') {
    if (ownerId === user.uid) return true;
    // Reuse Firestore security rule on restricted driver_documents/{ownerId}
    const kycRes = await fetchFirestoreDocAsCaller(env, user, `driver_documents/${ownerId}`);
    if (kycRes.status === 200) return true;
    return isStaffDriverManager(user, env);
  }

  if (prefix === 'chat-images') {
    return canAccessConversation(user, env, ownerId);
  }

  return false;
}

async function authorizeDelete(
  user: VerifiedUser,
  env: Env,
  objectKey: string,
  meta: Record<string, string> | undefined
): Promise<boolean> {
  const [prefix, ownerId] = objectKey.split('/');
  if (!ownerId) return false;

  if (isSuperAdminUser(user, env)) return true;

  if (prefix === 'avatars') {
    return ownerId === user.uid;
  }

  if (prefix === 'vehicles') {
    if (ownerId === user.uid) return true;
    if (meta?.uploadedBy === user.uid) return true;
    return isStaffDriverManager(user, env);
  }

  if (prefix === 'kyc') {
    if (await isStaffDriverManager(user, env)) return true;
    if (ownerId === user.uid) {
      const drvRes = await fetchFirestoreDocAsCaller(env, user, `drivers/${ownerId}`);
      if (drvRes.status === 404) return true;
      if (drvRes.status === 200) {
        const st = getStringField(drvRes.data, 'approvalStatus');
        return st === 'pending_review' || st === 'needs_completion';
      }
    }
    return false;
  }

  if (prefix === 'chat-images') {
    return meta?.uploadedBy === user.uid;
  }

  return false;
}

function generateObjectKey(category: MediaCategory, ownerId: string, mimeType: string): string {
  const ext = MIME_TO_EXT[mimeType] || 'jpg';
  const randBytes = new Uint8Array(6);
  crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const ts = Date.now().toString(36);
  return `${CATEGORY_PREFIX[category]}/${ownerId}/${ts}-${randHex}.${ext}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsHeaders = buildCorsHeaders(request, env);
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // Handle CORS preflight cleanly
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Reject requests from disallowed browser origins on authenticated endpoints
    const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    if (origin && !allowedOrigins.has(origin) && pathname !== '/media/health') {
      return jsonResponse({ error: 'النطاق غير مصرح له بالوصول إلى خدمة التخزين.' }, 403, corsHeaders);
    }

    // 1. Health Check (does not expose secrets or bucket metadata)
    if (request.method === 'GET' && pathname === '/media/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'alawayn-r2-worker',
          r2Bound: Boolean(env.ALA_WAYN_MEDIA),
        },
        200,
        corsHeaders
      );
    }

    // Require valid Firebase ID token for all media routes
    const user = await verifyFirebaseIdToken(request, env);
    if (!user) {
      return jsonResponse(
        { error: 'جلسة الدخول غير صالحة أو منتهية. يرجى تسجيل الدخول مجدداً.' },
        401,
        corsHeaders
      );
    }

    // 2. Upload Image -> POST /media/upload
    if (request.method === 'POST' && pathname === '/media/upload') {
      const contentType = request.headers.get('Content-Type') || '';
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        return jsonResponse(
          { error: 'يجب إرسال الصورة بصيغة multipart/form-data.' },
          400,
          corsHeaders
        );
      }

      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return jsonResponse({ error: 'تعذر قراءة بيانات الملف المرفوع.' }, 400, corsHeaders);
      }

      const rawCategory = String(formData.get('category') || '').trim() as MediaCategory;
      const ownerId = String(formData.get('ownerId') || '').trim();
      const file = formData.get('file');

      if (!(rawCategory in CATEGORY_PREFIX)) {
        return jsonResponse({ error: 'فئة الملف غير مدعومة.' }, 400, corsHeaders);
      }
      if (!VALID_ID_RE.test(ownerId)) {
        return jsonResponse({ error: 'معرّف المالك غير صالح.' }, 400, corsHeaders);
      }
      if (!(file instanceof File) || file.size === 0) {
        return jsonResponse({ error: 'يرجى اختيار ملف صورة صالح.' }, 400, corsHeaders);
      }

      const maxBytes = MAX_BYTES_BY_CATEGORY[rawCategory];
      if (file.size > maxBytes) {
        const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
        return jsonResponse(
          { error: `حجم الصورة يتجاوز الحد المسموح (${maxMb} ميجابايت). يرجى ضغط الصورة والمحاولة مجدداً.` },
          413,
          corsHeaders
        );
      }

      const allowed = await authorizeUpload(user, env, rawCategory, ownerId);
      if (!allowed) {
        return jsonResponse(
          { error: 'لا تملك صلاحية رفع ملف في هذا المسار.' },
          403,
          corsHeaders
        );
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const detectedMime = detectImageMimeFromBytes(bytes);
      if (!detectedMime) {
        return jsonResponse(
          { error: 'صيغة الملف غير مدعومة. المسموح فقط: صور JPEG أو PNG أو WebP.' },
          415,
          corsHeaders
        );
      }

      const objectKey = generateObjectKey(rawCategory, ownerId, detectedMime);
      try {
        await env.ALA_WAYN_MEDIA.put(objectKey, bytes, {
          httpMetadata: {
            contentType: detectedMime,
            cacheControl: 'private, max-age=86400',
          },
          customMetadata: {
            category: rawCategory,
            ownerId,
            uploadedBy: user.uid,
            uploadedAt: new Date().toISOString(),
          },
        });
      } catch {
        return jsonResponse(
          { error: 'تعذر حفظ الصورة في التخزين السحابي حالياً. يرجى المحاولة لاحقاً.' },
          500,
          corsHeaders
        );
      }

      return jsonResponse(
        {
          ok: true,
          key: objectKey,
          mimeType: detectedMime,
          sizeBytes: bytes.byteLength,
          storageProvider: 'r2',
        },
        201,
        corsHeaders
      );
    }

    // 3. Retrieve or Delete Image -> GET / DELETE /media/file/{objectKey}
    if (pathname.startsWith('/media/file/')) {
      const encodedKey = pathname.slice('/media/file/'.length);
      let objectKey: string;
      try {
        objectKey = decodeURIComponent(encodedKey);
      } catch {
        return jsonResponse({ error: 'معرّف الملف غير صالح.' }, 400, corsHeaders);
      }

      if (!VALID_OBJECT_KEY_RE.test(objectKey) || objectKey.includes('..')) {
        return jsonResponse({ error: 'مسار الملف غير صالح.' }, 400, corsHeaders);
      }

      if (request.method === 'GET') {
        const allowed = await authorizeRead(user, env, objectKey);
        if (!allowed) {
          return jsonResponse(
            { error: 'لا تملك صلاحية عرض هذه الصورة.' },
            403,
            corsHeaders
          );
        }

        const ifNoneMatch = request.headers.get('If-None-Match');
        const obj = await env.ALA_WAYN_MEDIA.get(objectKey);
        if (!obj) {
          return jsonResponse({ error: 'الملف المطلوب غير موجود.' }, 404, corsHeaders);
        }

        if (ifNoneMatch && obj.httpEtag && ifNoneMatch === obj.httpEtag) {
          return new Response(null, {
            status: 304,
            headers: {
              ...corsHeaders,
              ETag: obj.httpEtag,
              'Cache-Control': 'private, max-age=86400',
            },
          });
        }

        const headers = new Headers(corsHeaders);
        headers.set('Content-Type', obj.httpMetadata?.contentType || 'application/octet-stream');
        headers.set('Cache-Control', 'private, max-age=86400');
        headers.set('X-Media-Key', objectKey);
        if (obj.httpEtag) {
          headers.set('ETag', obj.httpEtag);
        }
        return new Response(obj.body, { status: 200, headers });
      }

      if (request.method === 'DELETE') {
        const existing = await env.ALA_WAYN_MEDIA.head(objectKey);
        if (!existing) {
          return jsonResponse({ ok: true, deleted: false, message: 'الملف غير موجود مسبقاً.' }, 200, corsHeaders);
        }

        const allowed = await authorizeDelete(user, env, objectKey, existing.customMetadata);
        if (!allowed) {
          return jsonResponse(
            { error: 'لا تملك صلاحية حذف هذا الملف.' },
            403,
            corsHeaders
          );
        }

        await env.ALA_WAYN_MEDIA.delete(objectKey);
        return jsonResponse({ ok: true, deleted: true, key: objectKey }, 200, corsHeaders);
      }

      return jsonResponse({ error: 'طريقة الطلب غير مدعومة.' }, 405, corsHeaders);
    }

    return jsonResponse({ error: 'المسار غير موجود.' }, 404, corsHeaders);
  },
};
