import {
  clearB2MediaCache,
  deleteImageFromB2,
  evictB2MediaCacheKey,
  fetchMediaStorageStatus,
  fetchPresignedB2DownloadUrl,
  fetchPresignedB2ImageUrl,
  replaceImageInB2,
  uploadImageToB2,
} from './b2MediaService';
import {
  fetchServerEffectiveMediaPolicy,
  isDriverPersonalPhotoUploadExempt,
} from './mediaPolicyService';
import {
  clearR2MediaCache,
  deleteImageFromR2,
  evictR2MediaCacheKey,
  fetchAuthenticatedR2ImageUrl,
  isR2Configured,
  isValidR2Key,
  uploadImageToR2,
  type R2MediaCategory,
  type R2UploadProgressState,
} from './r2MediaService';
import {
  MEDIA_DOWNLOAD_DISABLED_MSG_AR,
  MEDIA_UPLOAD_DISABLED_MSG_AR,
  type MediaUploadContext,
} from '../types';

export type ActiveStorageKind = 'b2' | 'r2' | 'none';

export interface UnifiedUploadResult {
  key: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'b2' | 'r2';
}

export { isValidR2Key as isValidMediaKey };

export async function resolveActiveStorageKind(): Promise<ActiveStorageKind> {
  const status = await fetchMediaStorageStatus();
  if (status.b2Configured && status.b2Enabled) {
    return 'b2';
  }
  if (isR2Configured()) {
    return 'r2';
  }
  return 'none';
}

export async function uploadImageToActiveStorage(params: {
  file: File | Blob;
  category: R2MediaCategory;
  ownerId: string;
  oldKey?: string;
  uploadContext?: MediaUploadContext;
  onProgress?: (percent: number) => void;
  onStatus?: (state: R2UploadProgressState) => void;
}): Promise<UnifiedUploadResult> {
  // Client-side policy fast-fail (server also enforces authoritatively).
  // Strict permanent exemption for driver personal/ID photo in Add New Driver / Registration.
  if (!isDriverPersonalPhotoUploadExempt(params.category, params.uploadContext)) {
    const serverPolicy = await fetchServerEffectiveMediaPolicy();
    if (serverPolicy && !serverPolicy.allowUpload) {
      params.onStatus?.({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      throw new Error(MEDIA_UPLOAD_DISABLED_MSG_AR);
    }
  }

  const kind = await resolveActiveStorageKind();
  if (kind === 'b2') {
    if (params.oldKey && isValidR2Key(params.oldKey)) {
      return replaceImageInB2(params);
    }
    return uploadImageToB2(params);
  }
  if (kind === 'r2') {
    return uploadImageToR2(params);
  }
  throw new Error('لا يوجد مزوّد تخزين سحابي خارجي مفعّل حالياً (Backblaze B2 أو Cloudflare R2).');
}

export async function fetchAuthenticatedMediaUrl(
  objectKey: string,
  storageProvider?: 'firestore' | 'r2' | 'b2'
): Promise<string> {
  if (storageProvider === 'r2') {
    return fetchAuthenticatedR2ImageUrl(objectKey);
  }
  if (storageProvider === 'b2') {
    return fetchPresignedB2ImageUrl(objectKey);
  }

  // Auto-select based on active provider; fall back across configured providers
  const status = await fetchMediaStorageStatus();
  if (status.b2Configured) {
    try {
      return await fetchPresignedB2ImageUrl(objectKey);
    } catch (b2Err) {
      if (isR2Configured()) {
        return fetchAuthenticatedR2ImageUrl(objectKey);
      }
      throw b2Err;
    }
  }
  if (isR2Configured()) {
    return fetchAuthenticatedR2ImageUrl(objectKey);
  }
  throw new Error('لم يُفعّل مزوّد التخزين السحابي (Backblaze B2 أو Cloudflare R2) بعد.');
}

function triggerAnchorDownload(href: string, filename: string): void {
  const safeName = (filename || 'image.webp').replace(/[^a-zA-Z0-9._\-\u0600-\u06FF]/g, '_');
  const link = document.createElement('a');
  link.href = href;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Protected download helper that enforces server-side media policy
 * (intent: 'download' for B2, plus /api/media/policy check for legacy/R2).
 */
export async function triggerProtectedMediaDownload(params: {
  r2Key?: string;
  legacySrc?: string;
  filename?: string;
  storageProvider?: 'firestore' | 'r2' | 'b2';
}): Promise<void> {
  const safeFilename = params.filename || 'ala-wayn-image.webp';

  if (params.r2Key && isValidR2Key(params.r2Key)) {
    if (params.storageProvider === 'r2') {
      const serverPolicy = await fetchServerEffectiveMediaPolicy();
      if (serverPolicy && !serverPolicy.allowDownload) {
        throw new Error(MEDIA_DOWNLOAD_DISABLED_MSG_AR);
      }
      const url = await fetchAuthenticatedR2ImageUrl(params.r2Key);
      triggerAnchorDownload(url, safeFilename);
      return;
    }

    // Backblaze B2 enforces allowDownload server-side on intent: 'download'
    const downloadUrl = await fetchPresignedB2DownloadUrl(params.r2Key);
    triggerAnchorDownload(downloadUrl, safeFilename);
    return;
  }

  if (params.legacySrc) {
    const serverPolicy = await fetchServerEffectiveMediaPolicy();
    if (serverPolicy && !serverPolicy.allowDownload) {
      throw new Error(MEDIA_DOWNLOAD_DISABLED_MSG_AR);
    }
    triggerAnchorDownload(params.legacySrc, safeFilename);
    return;
  }

  throw new Error('لا توجد صورة صالحة للتنزيل.');
}

export async function deleteImageFromStorage(
  objectKey?: string,
  storageProvider?: 'firestore' | 'r2' | 'b2',
  options?: { messageId?: string; strict?: boolean }
): Promise<boolean> {
  if (!objectKey || !isValidR2Key(objectKey)) return false;
  if (storageProvider === 'r2') {
    const ok = await deleteImageFromR2(objectKey, options);
    await evictMediaCacheKey(objectKey);
    return ok;
  }
  if (storageProvider === 'b2') {
    const ok = await deleteImageFromB2(objectKey, options);
    await evictMediaCacheKey(objectKey);
    return ok;
  }

  const status = await fetchMediaStorageStatus();
  if (status.b2Configured) {
    const ok = await deleteImageFromB2(objectKey, options);
    if (ok) {
      await evictMediaCacheKey(objectKey);
      return true;
    }
  }
  if (isR2Configured()) {
    const ok = await deleteImageFromR2(objectKey, options);
    if (ok) {
      await evictMediaCacheKey(objectKey);
      return true;
    }
  }
  return false;
}

export async function evictMediaCacheKey(objectKey?: string): Promise<void> {
  if (!objectKey) return;
  evictR2MediaCacheKey(objectKey);
  evictB2MediaCacheKey(objectKey);

  // Also evict any matching entries in browser Cache Storage if present
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames.map(async (name) => {
          const cache = await window.caches.open(name);
          const keys = await cache.keys();
          await Promise.all(
            keys
              .filter((req) => req.url.includes(encodeURIComponent(objectKey)) || req.url.includes(objectKey))
              .map((req) => cache.delete(req))
          );
        })
      );
    } catch {
      // Ignore Cache Storage errors in restricted browsing contexts
    }
  }
}

export function clearAllMediaCaches(): void {
  clearR2MediaCache();
  clearB2MediaCache();
}
