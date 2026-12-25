import { auth } from '../lib/firebase';

export type R2MediaCategory = 'avatar' | 'vehicle' | 'kyc' | 'chat-image';

export interface R2UploadResult {
  key: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'r2';
}

export interface R2UploadProgressState {
  phase: 'idle' | 'compressing' | 'uploading' | 'done' | 'error';
  progress: number;
  message: string;
}

const VALID_R2_KEY_RE =
  /^(avatars|vehicles|kyc|chat-images)\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|png|webp)$/;

const COMPRESSION_PRESETS: Record<
  R2MediaCategory,
  { maxDim: number; maxBytes: number; initialQuality: number }
> = {
  avatar: { maxDim: 512, maxBytes: 400 * 1024, initialQuality: 0.84 },
  vehicle: { maxDim: 1280, maxBytes: 900 * 1024, initialQuality: 0.82 },
  'chat-image': { maxDim: 1280, maxBytes: 900 * 1024, initialQuality: 0.8 },
  kyc: { maxDim: 1400, maxBytes: 1.4 * 1024 * 1024, initialQuality: 0.86 },
};

const MAX_CACHE_ENTRIES = 60;
const objectUrlCache = new Map<string, string>();
const inflightFetches = new Map<string, Promise<string>>();

export function getR2WorkerBaseUrl(): string {
  const raw = (import.meta.env.VITE_R2_WORKER_URL as string | undefined) || '';
  return raw.trim().replace(/\/+$/, '');
}

export function isR2Configured(): boolean {
  const base = getR2WorkerBaseUrl();
  if (!base) return false;
  try {
    const parsed = new URL(base);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function isValidR2Key(value: unknown): value is string {
  return typeof value === 'string' && VALID_R2_KEY_RE.test(value.trim());
}

export function clearR2MediaCache(): void {
  for (const url of objectUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke failures
    }
  }
  objectUrlCache.clear();
  inflightFetches.clear();
}

function evictLruIfNeeded(): void {
  while (objectUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = objectUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldUrl = objectUrlCache.get(oldestKey);
    objectUrlCache.delete(oldestKey);
    if (oldUrl) {
      try {
        URL.revokeObjectURL(oldUrl);
      } catch {
        // Ignore
      }
    }
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match) {
    throw new Error('صيغة الصورة غير صالحة.');
  }
  const mimeType = match[1];
  const binary = atob(match[2].replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة المضغوطة.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/**
 * Compresses an image file in the browser before upload to preserve the
 * Cloudflare R2 free-tier allowance (10 GB storage, fast loads on mobile).
 */
export async function compressImageForR2(
  input: File | Blob,
  category: R2MediaCategory
): Promise<{ blob: Blob; mimeType: string; sizeBytes: number }> {
  if (!input || input.size === 0) {
    throw new Error('ملف الصورة فارغ.');
  }

  const preset = COMPRESSION_PRESETS[category];
  const objectUrl = URL.createObjectURL(input);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر تحميل الصورة للمعالجة. اختر صورة JPEG أو PNG أو WebP صالحة.'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width || 800;
    let height = img.naturalHeight || img.height || 600;
    if (width > preset.maxDim || height > preset.maxDim) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * preset.maxDim) / width));
        width = preset.maxDim;
      } else {
        width = Math.max(1, Math.round((width * preset.maxDim) / height));
        height = preset.maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('المتصفح لا يدعم ضغط الصور تلقائياً.');
    }

    let currentW = Math.max(160, width);
    let currentH = Math.max(120, height);
    let quality = preset.initialQuality;
    let bestBlob: Blob | null = null;
    let chosenMime = 'image/webp';

    for (let attempt = 0; attempt < 6; attempt++) {
      canvas.width = currentW;
      canvas.height = currentH;
      ctx.clearRect(0, 0, currentW, currentH);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, currentW, currentH);
      ctx.drawImage(img, 0, 0, currentW, currentH);

      let blob = await canvasToBlob(canvas, 'image/webp', quality);
      if (!blob || blob.type !== 'image/webp') {
        chosenMime = 'image/jpeg';
        blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      } else {
        chosenMime = 'image/webp';
      }

      if (blob) {
        bestBlob = blob;
        if (blob.size <= preset.maxBytes) {
          break;
        }
      }

      quality = Math.max(0.45, quality - 0.12);
      currentW = Math.max(240, Math.round(currentW * 0.82));
      currentH = Math.max(180, Math.round(currentH * 0.82));
    }

    if (!bestBlob || bestBlob.size === 0) {
      throw new Error('تعذر ضغط الصورة المختارة.');
    }
    if (bestBlob.size > preset.maxBytes * 1.4) {
      throw new Error('حجم الصورة لا يزال كبيراً بعد الضغط. يرجى اختيار صورة أصغر.');
    }

    const actualMime =
      bestBlob.type && ['image/webp', 'image/jpeg', 'image/png'].includes(bestBlob.type.toLowerCase())
        ? bestBlob.type.toLowerCase()
        : chosenMime;

    return {
      blob: bestBlob,
      mimeType: actualMime,
      sizeBytes: bestBlob.size,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Uploads an image directly to the authenticated Cloudflare R2 Worker with
 * live progress updates. Uses Firebase ID Token only — zero R2 keys on client.
 */
export async function uploadImageToR2(params: {
  file: File | Blob;
  category: R2MediaCategory;
  ownerId: string;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<R2UploadResult> {
  const baseUrl = getR2WorkerBaseUrl();
  if (!isR2Configured()) {
    throw new Error('خدمة التخزين Cloudflare R2 غير مضبوطة بعد (VITE_R2_WORKER_URL).');
  }
  if (!navigator.onLine) {
    throw new Error('يتطلب رفع الصورة إلى التخزين الآمن اتصالاً بالإنترنت.');
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('يرجى تسجيل الدخول أولاً لرفع الصورة.');
  }

  params.onStatus?.({
    phase: 'compressing',
    progress: 10,
    message: 'جارٍ ضغط الصورة وتجهيزها…',
  });

  const compressed = await compressImageForR2(params.file, params.category);
  const idToken = await currentUser.getIdToken();

  const ext = compressed.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const formData = new FormData();
  formData.append('category', params.category);
  formData.append('ownerId', params.ownerId);
  formData.append('file', compressed.blob, `upload.${ext}`);

  params.onStatus?.({
    phase: 'uploading',
    progress: 20,
    message: 'جارٍ الرفع إلى التخزين الآمن (R2)…',
  });

  return new Promise<R2UploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${baseUrl}/media/upload`, true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.timeout = 45_000;

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(98, Math.max(20, Math.round((evt.loaded / evt.total) * 100)));
        params.onProgress?.(pct);
        params.onStatus?.({
          phase: 'uploading',
          progress: pct,
          message: `جارٍ رفع الصورة… ${pct}%`,
        });
      }
    };

    xhr.ontimeout = () => {
      const msg = 'انتهت مهلة رفع الصورة. تحقق من سرعة الإنترنت وأعد المحاولة.';
      params.onStatus?.({ phase: 'error', progress: 0, message: msg });
      reject(new Error(msg));
    };

    xhr.onerror = () => {
      const msg = 'تعذر الاتصال بخادم التخزين الآمن (Cloudflare R2). تحقق من الرابط أو الشبكة.';
      params.onStatus?.({ phase: 'error', progress: 0, message: msg });
      reject(new Error(msg));
    };

    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        body = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && typeof body.key === 'string' && isValidR2Key(body.key)) {
        // Pre-warm local Blob cache for instant zero-read preview
        try {
          evictLruIfNeeded();
          objectUrlCache.set(body.key, URL.createObjectURL(compressed.blob));
        } catch {
          // Ignore cache error
        }
        params.onProgress?.(100);
        params.onStatus?.({
          phase: 'done',
          progress: 100,
          message: 'تم رفع الصورة بأمان إلى Cloudflare R2.',
        });
        resolve({
          key: body.key,
          mimeType: String(body.mimeType || compressed.mimeType),
          sizeBytes: Number(body.sizeBytes || compressed.sizeBytes),
          storageProvider: 'r2',
        });
        return;
      }

      const serverErr =
        typeof body.error === 'string' && body.error.trim()
          ? body.error.trim()
          : `فشل رفع الصورة (رمز ${xhr.status}). يرجى المحاولة مجدداً.`;
      params.onStatus?.({ phase: 'error', progress: 0, message: serverErr });
      reject(new Error(serverErr));
    };

    xhr.send(formData);
  });
}

/**
 * Fetches an authenticated R2 object using Bearer Firebase ID Token and caches
 * its temporary Blob ObjectURL in memory (cleared on logout).
 */
export async function fetchAuthenticatedR2ImageUrl(objectKey: string): Promise<string> {
  const cleanKey = objectKey.trim();
  if (!isValidR2Key(cleanKey)) {
    throw new Error('مرجع الصورة غير صالح.');
  }

  const cached = objectUrlCache.get(cleanKey);
  if (cached) {
    // Refresh LRU order
    objectUrlCache.delete(cleanKey);
    objectUrlCache.set(cleanKey, cached);
    return cached;
  }

  const existingPromise = inflightFetches.get(cleanKey);
  if (existingPromise) {
    return existingPromise;
  }

  const baseUrl = getR2WorkerBaseUrl();
  if (!isR2Configured()) {
    throw new Error('لم يُضبط رابط Cloudflare R2 Worker بعد.');
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('يجب تسجيل الدخول لعرض هذه الصورة.');
  }

  const task = (async () => {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${baseUrl}/media/file/${encodeURIComponent(cleanKey)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });

    if (!res.ok) {
      let message = `تعذر تحميل الصورة (${res.status}).`;
      try {
        const json = (await res.json()) as { error?: string };
        if (typeof json.error === 'string' && json.error.trim()) {
          message = json.error.trim();
        }
      } catch {
        // Keep fallback message
      }
      throw new Error(message);
    }

    const blob = await res.blob();
    evictLruIfNeeded();
    const objectUrl = URL.createObjectURL(blob);
    objectUrlCache.set(cleanKey, objectUrl);
    return objectUrl;
  })();

  inflightFetches.set(cleanKey, task);
  try {
    return await task;
  } finally {
    inflightFetches.delete(cleanKey);
  }
}

export function evictR2MediaCacheKey(objectKey?: string): void {
  if (!objectKey) return;
  const oldUrl = objectUrlCache.get(objectKey);
  if (oldUrl) {
    objectUrlCache.delete(objectKey);
    try {
      URL.revokeObjectURL(oldUrl);
    } catch {
      // Ignore
    }
  }
  inflightFetches.delete(objectKey);
}

/**
 * Best-effort authenticated delete for replaced or removed R2 objects.
 */
export async function deleteImageFromR2(
  objectKey?: string,
  options?: { messageId?: string; strict?: boolean }
): Promise<boolean> {
  if (!objectKey || !isValidR2Key(objectKey) || !isR2Configured() || !navigator.onLine) {
    return false;
  }
  const currentUser = auth.currentUser;
  if (!currentUser) return false;

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${getR2WorkerBaseUrl()}/media/file/${encodeURIComponent(objectKey)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (res.ok || res.status === 404) {
      evictR2MediaCacheKey(objectKey);
      return true;
    }
    if (res.status === 403 && options?.strict) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || 'لا تملك صلاحية حذف هذا الملف.');
    }
    return false;
  } catch (err) {
    if (options?.strict) {
      throw err instanceof Error ? err : new Error('تعذر حذف الملف من التخزين السحابي.');
    }
    return false;
  }
}
