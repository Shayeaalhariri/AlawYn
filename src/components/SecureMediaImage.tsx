import React, { useEffect, useState } from 'react';
import { ImageOff, Loader2, RefreshCw } from 'lucide-react';
import { useMediaPolicy } from '../contexts/MediaPolicyContext';
import { fetchAuthenticatedMediaUrl, isValidMediaKey } from '../services/mediaStorage';

interface SecureMediaImageProps {
  /** Legacy Base64 DataURL or safe blob:/https: URL stored in Firestore */
  legacySrc?: string;
  /** Cloud object key (Backblaze B2 or Cloudflare R2, fetched strictly via authenticated endpoint) */
  r2Key?: string;
  /** Explicit storage provider when known ('b2' | 'r2' | 'firestore') */
  storageProvider?: 'firestore' | 'r2' | 'b2';
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  onResolvedUrl?: (url: string) => void;
}

/**
 * Triple-mode image viewer preserving 100% compatibility with legacy Base64
 * Firestore images while loading Cloudflare R2 and Backblaze B2 private images
 * strictly via authenticated endpoints / 5-minute presigned URLs.
 */
export const SecureMediaImage: React.FC<SecureMediaImageProps> = ({
  legacySrc,
  r2Key,
  storageProvider,
  alt,
  className = '',
  fallback = null,
  onResolvedUrl,
}) => {
  const { policy } = useMediaPolicy();
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const normalizedKey = (r2Key || '').trim();
  const normalizedLegacy = (legacySrc || '').trim();
  const isSafeLegacy =
    normalizedLegacy.startsWith('data:image/') ||
    normalizedLegacy.startsWith('blob:') ||
    normalizedLegacy.startsWith('https://');

  useEffect(() => {
    let active = true;
    setErrorMsg(null);

    if (normalizedKey && isValidMediaKey(normalizedKey)) {
      setLoading(true);
      fetchAuthenticatedMediaUrl(normalizedKey, storageProvider)
        .then((url) => {
          if (!active) return;
          setResolvedUrl(url);
          onResolvedUrl?.(url);
        })
        .catch((err) => {
          if (!active) return;
          if (isSafeLegacy) {
            setResolvedUrl(normalizedLegacy);
            onResolvedUrl?.(normalizedLegacy);
          } else {
            setResolvedUrl('');
            setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل الصورة.');
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    if (isSafeLegacy) {
      setResolvedUrl(normalizedLegacy);
      onResolvedUrl?.(normalizedLegacy);
      setLoading(false);
      return;
    }

    setResolvedUrl('');
    setLoading(false);
    return () => {
      active = false;
    };
  }, [normalizedKey, normalizedLegacy, isSafeLegacy, storageProvider, retryCount]);

  if (loading && !resolvedUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400 ${className}`}
        aria-label="جارٍ تحميل الصورة"
      >
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (errorMsg && !resolvedUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-3 text-center text-[11px] text-slate-500 dark:text-slate-400 ${className}`}
      >
        <ImageOff className="h-4 w-4 text-rose-500" />
        <span className="leading-snug">{errorMsg}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setRetryCount((c) => c + 1);
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-[10px] font-bold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700"
        >
          <RefreshCw className="h-3 w-3" />
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!resolvedUrl) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      draggable={policy.allowDownload}
      onContextMenu={!policy.allowDownload ? (e) => e.preventDefault() : undefined}
      className={`${className} ${!policy.allowDownload ? 'select-none' : ''}`}
    />
  );
};
