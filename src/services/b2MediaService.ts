import { auth } from '../lib/firebase';
import type { MediaUploadContext } from '../types';
import {
  compressImageForR2,
  isValidR2Key,
  type R2MediaCategory,
  type R2UploadProgressState,
} from './r2MediaService';

export type MediaStorageProvider = 'b2' | 'r2' | 'firestore';

export interface MediaStorageStatus {
  activeProvider: 'b2' | 'none';
  b2Configured: boolean;
  b2Enabled: boolean;
  presignTtlSeconds: number;
  maxBytesByCategory: Record<R2MediaCategory, number>;
}

export interface B2UploadResult {
  key: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'b2';
}

export interface B2SelfTestResult {
  ok: boolean;
  b2Enabled?: boolean;
  presignTtlSeconds?: number;
  error?: string;
  steps: Array<{ name: string; ok: boolean; detail: string }>;
}

const DEFAULT_STATUS: MediaStorageStatus = {
  activeProvider: 'none',
  b2Configured: false,
  b2Enabled: false,
  presignTtlSeconds: 300,
  maxBytesByCategory: {
    avatar: 600 * 1024,
    vehicle: 1.5 * 1024 * 1024,
    'chat-image': 1.5 * 1024 * 1024,
    kyc: 2.2 * 1024 * 1024,
  },
};

let cachedStatus: { fetchedAt: number; value: MediaStorageStatus } | null = null;
const STATUS_CACHE_MS = 30_000;

interface CachedPresignedEntry {
  url: string;
  expiresAtMs: number;
  isBlob: boolean;
}

const MAX_CACHE_ENTRIES = 60;
const presignedUrlCache = new Map<string, CachedPresignedEntry>();
const inflightDownloads = new Map<string, Promise<string>>();

function evictOldestIfNeeded(): void {
  while (presignedUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = presignedUrlCache.keys().next().value;
    if (!oldestKey) break;
    const entry = presignedUrlCache.get(oldestKey);
    presignedUrlCache.delete(oldestKey);
    if (entry?.isBlob) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Ignore revoke failure
      }
    }
  }
}

export function evictB2MediaCacheKey(objectKey?: string): void {
  if (!objectKey) return;
  const cached = presignedUrlCache.get(objectKey);
  if (cached) {
    presignedUrlCache.delete(objectKey);
    if (cached.isBlob) {
      try {
        URL.revokeObjectURL(cached.url);
      } catch {
        // Ignore revoke failure
      }
    }
  }
  inflightDownloads.delete(objectKey);
}

export function clearB2MediaCache(): void {
  for (const entry of presignedUrlCache.values()) {
    if (entry.isBlob) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Ignore revoke failure
      }
    }
  }
  presignedUrlCache.clear();
  inflightDownloads.clear();
  cachedStatus = null;
}

export async function fetchMediaStorageStatus(force = false): Promise<MediaStorageStatus> {
  if (!force && cachedStatus && Date.now() - cachedStatus.fetchedAt < STATUS_CACHE_MS) {
    return cachedStatus.value;
  }
  try {
    const res = await fetch('/api/media/status', { method: 'GET' });
    if (!res.ok) {
      cachedStatus = { fetchedAt: Date.now(), value: DEFAULT_STATUS };
      return DEFAULT_STATUS;
    }
    const json = (await res.json()) as Partial<MediaStorageStatus>;
    const normalized: MediaStorageStatus = {
      activeProvider: json.b2Configured && json.b2Enabled ? 'b2' : 'none',
      b2Configured: Boolean(json.b2Configured),
      b2Enabled: Boolean(json.b2Enabled),
      presignTtlSeconds: Number(json.presignTtlSeconds) || 300,
      maxBytesByCategory: json.maxBytesByCategory || DEFAULT_STATUS.maxBytesByCategory,
    };
    cachedStatus = { fetchedAt: Date.now(), value: normalized };
    return normalized;
  } catch {
    return cachedStatus?.value || DEFAULT_STATUS;
  }
}

export function isB2ActiveCached(): boolean {
  return Boolean(cachedStatus?.value.b2Configured && cachedStatus?.value.b2Enabled);
}

async function getRequiredIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('يرجى تسجيل الدخول أولاً لاستخدام خدمة التخزين.');
  }
  return user.getIdToken();
}

class B2DirectUploadCorsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'B2DirectUploadCorsError';
  }
}

function putBlobViaPresignedUrl(params: {
  uploadUrl: string;
  blob: Blob;
  mimeType: string;
  headers: Record<string, string>;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanMime = params.mimeType.trim().toLowerCase();
    const payloadBlob =
      params.blob.type && params.blob.type.trim().toLowerCase() === cleanMime
        ? params.blob
        : new Blob([params.blob], { type: cleanMime });

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.uploadUrl, true);
    xhr.timeout = 45_000;

    // Only forward Content-Type so CORS preflight strictly matches bucket rules
    const contentTypeHeader = params.headers['Content-Type'] || params.headers['content-type'] || cleanMime;
    xhr.setRequestHeader('Content-Type', contentTypeHeader);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(98, Math.max(20, Math.round((evt.loaded / evt.total) * 100)));
        params.onProgress?.(pct);
        params.onStatus?.({
          phase: 'uploading',
          progress: pct,
          message: `جارٍ رفع الصورة إلى Backblaze B2… ${pct}%`,
        });
      }
    };

    xhr.ontimeout = () => {
      reject(
        new B2DirectUploadCorsError(
          'انتهت مهلة الرفع المباشر إلى Backblaze B2. جارٍ التحويل إلى الرفع الآمن عبر الخادم…'
        )
      );
    };

    xhr.onerror = () => {
      reject(
        new B2DirectUploadCorsError(
          'تعذر رفع الصورة مباشرة إلى Backblaze B2. تحقق من إعدادات CORS أو الاتصال.'
        )
      );
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      reject(
        new B2DirectUploadCorsError(
          `فشل الرفع المباشر إلى Backblaze B2 (رمز ${xhr.status}). جارٍ التحويل إلى الرفع الآمن عبر الخادم…`
        )
      );
    };

    xhr.send(payloadBlob);
  });
}

async function uploadBlobViaServerFallback(params: {
  idToken: string;
  blob: Blob;
  mimeType: string;
  category: R2MediaCategory;
  ownerId: string;
  oldKey?: string;
  uploadContext?: MediaUploadContext;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<B2UploadResult> {
  params.onProgress?.(55);
  params.onStatus?.({
    phase: 'uploading',
    progress: 55,
    message: 'جارٍ إكمال الرفع الآمن إلى Backblaze B2 عبر الخادم…',
  });

  const cleanMime = params.mimeType.trim().toLowerCase();
  const payloadBlob =
    params.blob.type && params.blob.type.trim().toLowerCase() === cleanMime
      ? params.blob
      : new Blob([params.blob], { type: cleanMime });

  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.idToken}`,
    'Content-Type': cleanMime,
    'x-media-category': params.category,
    'x-media-owner-id': params.ownerId,
  };
  if (params.oldKey && isValidR2Key(params.oldKey)) {
    headers['x-media-old-key'] = params.oldKey;
  }
  if (params.uploadContext) {
    headers['x-media-context'] = params.uploadContext;
  }

  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers,
    body: payloadBlob,
  });

  const json = (await res.json().catch(() => ({}))) as {
    key?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (!res.ok || !json.key || !isValidR2Key(json.key)) {
    const msg = json.error || `تعذر رفع الصورة إلى Backblaze B2 عبر الخادم (${res.status}).`;
    params.onStatus?.({ phase: 'error', progress: 0, message: msg });
    throw new Error(msg);
  }

  return {
    key: json.key,
    mimeType: json.mimeType || cleanMime,
    sizeBytes: Number(json.sizeBytes) || payloadBlob.size,
    storageProvider: 'b2',
  };
}

export async function uploadImageToB2(params: {
  file: File | Blob;
  category: R2MediaCategory;
  ownerId: string;
  uploadContext?: MediaUploadContext;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<B2UploadResult> {
  if (!navigator.onLine) {
    throw new Error('يتطلب رفع الصورة إلى Backblaze B2 اتصالاً بالإنترنت.');
  }

  params.onStatus?.({
    phase: 'compressing',
    progress: 10,
    message: 'جارٍ ضغط الصورة وتجهيزها…',
  });

  const compressed = await compressImageForR2(params.file, params.category);
  const idToken = await getRequiredIdToken();

  params.onStatus?.({
    phase: 'uploading',
    progress: 18,
    message: 'جارٍ طلب رابط رفع مؤقت (5 دقائق)…',
  });

  const presignRes = await fetch('/api/media/presign-upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      category: params.category,
      ownerId: params.ownerId,
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      uploadContext: params.uploadContext,
    }),
  });

  const presignJson = (await presignRes.json().catch(() => ({}))) as {
    key?: string;
    uploadUrl?: string;
    headers?: Record<string, string>;
    error?: string;
  };

  if (!presignRes.ok || !presignJson.key || !presignJson.uploadUrl || !isValidR2Key(presignJson.key)) {
    const msg = presignJson.error || 'تعذر تجهيز رابط الرفع الآمن من Backblaze B2.';
    params.onStatus?.({ phase: 'error', progress: 0, message: msg });
    throw new Error(msg);
  }

  let finalResult: B2UploadResult = {
    key: presignJson.key,
    mimeType: compressed.mimeType,
    sizeBytes: compressed.sizeBytes,
    storageProvider: 'b2',
  };

  try {
    await putBlobViaPresignedUrl({
      uploadUrl: presignJson.uploadUrl,
      blob: compressed.blob,
      mimeType: compressed.mimeType,
      headers: presignJson.headers || { 'Content-Type': compressed.mimeType },
      onProgress: params.onProgress,
      onStatus: params.onStatus,
    });
  } catch (err) {
    if (err instanceof B2DirectUploadCorsError) {
      finalResult = await uploadBlobViaServerFallback({
        idToken,
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        category: params.category,
        ownerId: params.ownerId,
        uploadContext: params.uploadContext,
        onProgress: params.onProgress,
        onStatus: params.onStatus,
      });
    } else {
      throw err;
    }
  }

  try {
    evictOldestIfNeeded();
    presignedUrlCache.set(finalResult.key, {
      url: URL.createObjectURL(compressed.blob),
      expiresAtMs: Date.now() + 270_000,
      isBlob: true,
    });
  } catch {
    // Ignore local preview cache failure
  }

  params.onProgress?.(100);
  params.onStatus?.({
    phase: 'done',
    progress: 100,
    message: 'تم رفع الصورة بأمان إلى Backblaze B2.',
  });

  return finalResult;
}

export async function replaceImageInB2(params: {
  file: File | Blob;
  category: R2MediaCategory;
  ownerId: string;
  oldKey?: string;
  uploadContext?: MediaUploadContext;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<B2UploadResult> {
  if (!navigator.onLine) {
    throw new Error('يتطلب استبدال الصورة اتصالاً بالإنترنت.');
  }

  params.onStatus?.({
    phase: 'compressing',
    progress: 10,
    message: 'جارٍ ضغط الصورة الجديدة…',
  });

  const compressed = await compressImageForR2(params.file, params.category);
  const idToken = await getRequiredIdToken();

  const presignRes = await fetch('/api/media/replace', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      category: params.category,
      ownerId: params.ownerId,
      oldKey: params.oldKey || '',
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      uploadContext: params.uploadContext,
    }),
  });

  const presignJson = (await presignRes.json().catch(() => ({}))) as {
    key?: string;
    uploadUrl?: string;
    headers?: Record<string, string>;
    error?: string;
  };

  if (!presignRes.ok || !presignJson.key || !presignJson.uploadUrl || !isValidR2Key(presignJson.key)) {
    const msg = presignJson.error || 'تعذر تجهيز رابط استبدال الصورة.';
    params.onStatus?.({ phase: 'error', progress: 0, message: msg });
    throw new Error(msg);
  }

  let finalResult: B2UploadResult = {
    key: presignJson.key,
    mimeType: compressed.mimeType,
    sizeBytes: compressed.sizeBytes,
    storageProvider: 'b2',
  };

  try {
    await putBlobViaPresignedUrl({
      uploadUrl: presignJson.uploadUrl,
      blob: compressed.blob,
      mimeType: compressed.mimeType,
      headers: presignJson.headers || { 'Content-Type': compressed.mimeType },
      onProgress: params.onProgress,
      onStatus: params.onStatus,
    });
  } catch (err) {
    if (err instanceof B2DirectUploadCorsError) {
      finalResult = await uploadBlobViaServerFallback({
        idToken,
        blob: compressed.blob,
        mimeType: compressed.mimeType,
        category: params.category,
        ownerId: params.ownerId,
        oldKey: params.oldKey,
        uploadContext: params.uploadContext,
        onProgress: params.onProgress,
        onStatus: params.onStatus,
      });
    } else {
      throw err;
    }
  }

  try {
    evictOldestIfNeeded();
    presignedUrlCache.set(finalResult.key, {
      url: URL.createObjectURL(compressed.blob),
      expiresAtMs: Date.now() + 270_000,
      isBlob: true,
    });
  } catch {
    // Ignore preview cache failure
  }

  params.onProgress?.(100);
  params.onStatus?.({
    phase: 'done',
    progress: 100,
    message: 'تم رفع الصورة الجديدة بأمان إلى Backblaze B2.',
  });

  return finalResult;
}

export async function fetchPresignedB2ImageUrl(objectKey: string): Promise<string> {
  const cleanKey = objectKey.trim();
  if (!isValidR2Key(cleanKey)) {
    throw new Error('مرجع الصورة غير صالح.');
  }

  const cached = presignedUrlCache.get(cleanKey);
  if (cached && Date.now() < cached.expiresAtMs) {
    presignedUrlCache.delete(cleanKey);
    presignedUrlCache.set(cleanKey, cached);
    return cached.url;
  }
  if (cached) {
    presignedUrlCache.delete(cleanKey);
    if (cached.isBlob) {
      try {
        URL.revokeObjectURL(cached.url);
      } catch {
        // Ignore
      }
    }
  }

  const inflight = inflightDownloads.get(cleanKey);
  if (inflight) return inflight;

  const task = (async () => {
    const idToken = await getRequiredIdToken();
    const res = await fetch('/api/media/presign-download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: cleanKey, intent: 'view' }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      url?: string;
      expiresInSeconds?: number;
      error?: string;
    };

    if (!res.ok || !json.url) {
      throw new Error(json.error || `تعذر الحصول على رابط عرض الصورة (${res.status}).`);
    }

    const ttlMs = Math.max(30_000, ((Number(json.expiresInSeconds) || 300) - 30) * 1000);
    evictOldestIfNeeded();
    presignedUrlCache.set(cleanKey, {
      url: json.url,
      expiresAtMs: Date.now() + ttlMs,
      isBlob: false,
    });
    return json.url;
  })();

  inflightDownloads.set(cleanKey, task);
  try {
    return await task;
  } finally {
    inflightDownloads.delete(cleanKey);
  }
}

export async function fetchPresignedB2DownloadUrl(objectKey: string): Promise<string> {
  const cleanKey = objectKey.trim();
  if (!isValidR2Key(cleanKey)) {
    throw new Error('مرجع الصورة غير صالح.');
  }

  const idToken = await getRequiredIdToken();
  const res = await fetch('/api/media/presign-download', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key: cleanKey, intent: 'download' }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
    code?: string;
  };

  if (!res.ok || !json.url) {
    throw new Error(json.error || `تعذر تجهيز رابط تنزيل الصورة (${res.status}).`);
  }

  return json.url;
}

export async function deleteImageFromB2(
  objectKey?: string,
  options?: { messageId?: string; strict?: boolean }
): Promise<boolean> {
  if (!objectKey || !isValidR2Key(objectKey) || !navigator.onLine) return false;
  const user = auth.currentUser;
  if (!user) return false;

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/media/object', {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        key: objectKey,
        ...(options?.messageId ? { messageId: options.messageId } : {}),
      }),
    });

    if (res.ok) {
      evictB2MediaCacheKey(objectKey);
      return true;
    }

    if (res.status === 403 && options?.strict) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || 'لا تملك صلاحية حذف هذا الملف.');
    }

    // Evict local cache only if deleted or confirmed missing
    if (res.status === 404) {
      evictB2MediaCacheKey(objectKey);
      return true;
    }

    if (options?.strict && res.status !== 503) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || 'تعذر حذف الملف من التخزين السحابي.');
    }

    return false;
  } catch (err) {
    if (options?.strict) {
      throw err instanceof Error ? err : new Error('تعذر حذف الملف من التخزين السحابي.');
    }
    return false;
  }
}

export async function runB2SelfTest(): Promise<B2SelfTestResult> {
  const idToken = await getRequiredIdToken();
  const res = await fetch('/api/media/self-test', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
  });
  const json = (await res.json().catch(() => ({}))) as Partial<B2SelfTestResult>;
  return {
    ok: Boolean(json.ok),
    b2Enabled: json.b2Enabled,
    presignTtlSeconds: json.presignTtlSeconds,
    error: json.error,
    steps: Array.isArray(json.steps) ? json.steps : [],
  };
}
