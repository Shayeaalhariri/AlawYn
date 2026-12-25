import React, { useState } from 'react';
import { Check, Copy, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, platform, isIOS, install } = usePWAInstall();
  const [showInlineHint, setShowInlineHint] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isStandaloneNow =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  if (isInstalled || isStandaloneNow) return null;

  const appUrl = typeof window !== 'undefined' ? window.location.href : '/';

  const handleAction = async () => {
    if (isInstallable) {
      setShowInlineHint(false);
      await install();
      return;
    }
    setShowInlineHint((prev) => !prev);
  };

  const handleCopyUrl = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(appUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = appUrl;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const compactLabel = isInstallable
    ? platform === 'android'
      ? 'تثبيت تطبيق أندرويد'
      : 'تثبيت التطبيق'
    : 'تثبيت أندرويد (PWA)';

  const hintContent = (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-700/25 dark:border-teal-400/25 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 shadow-lg"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {isIOS ? (
          <Share className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
        ) : (
          <Smartphone className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
        )}
        <span className="font-semibold leading-snug">
          {isIOS
            ? 'مشاركة ← إضافة إلى الشاشة الرئيسية'
            : 'للتثبيت افتح في Chrome (⋮ ← فتح في المتصفح)'}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {!isIOS && (
          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1 rounded-lg border border-teal-700/30 dark:border-teal-400/30 bg-teal-50/70 dark:bg-teal-950/50 px-2.5 py-1 text-[11px] font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors cursor-pointer"
          >
            {copiedUrl ? (
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copiedUrl ? 'تم النسخ' : 'نسخ الرابط'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowInlineHint(false)}
          aria-label="إغلاق"
          className="flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className={variant === 'card' ? 'space-y-2' : 'inline-flex items-center'}>
      {variant === 'compact' ? (
        <button
          type="button"
          onClick={handleAction}
          className="inline-flex items-center gap-2 rounded-xl border border-teal-800/20 dark:border-teal-400/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-semibold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>{compactLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleAction}
          className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors min-h-[48px] cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-900/10 dark:bg-teal-400/10 text-teal-800 dark:text-teal-300 shrink-0">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {isInstallable
                  ? 'تثبيت تطبيق «على وين» كتطبيق أندرويد مستقل'
                  : 'تثبيت أندرويد (PWA)'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                تثبيت سريع كتطبيق مستقل على الشاشة الرئيسية
              </div>
            </div>
          </div>
          <span className="text-xs font-semibold text-teal-800 dark:text-teal-400 shrink-0">
            {isInstallable ? 'تثبيت الآن' : 'تثبيت'}
          </span>
        </button>
      )}

      {showInlineHint &&
        !isInstallable &&
        (variant === 'compact' ? (
          <div className="fixed top-[4.5rem] left-4 right-4 sm:left-4 sm:right-auto sm:max-w-md z-[55]">
            {hintContent}
          </div>
        ) : (
          <div>{hintContent}</div>
        ))}
    </div>
  );
};
