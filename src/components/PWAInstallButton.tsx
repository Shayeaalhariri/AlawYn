import React, { useState } from 'react';
import { Check, Copy, Download, ExternalLink, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, platform, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) return null;

  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '/';

  const handleAction = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowGuide(true);
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard?.writeText(appOrigin);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Clipboard may be restricted in some environments; user still has the direct link below
    }
  };

  const compactLabel = isInstallable
    ? platform === 'android'
      ? 'تثبيت تطبيق أندرويد'
      : 'تثبيت التطبيق'
    : platform === 'android'
    ? 'تثبيت أندرويد (PWA)'
    : 'تثبيت التطبيق';

  return (
    <>
      {variant === 'compact' ? (
        <button
          type="button"
          onClick={handleAction}
          className="inline-flex items-center gap-2 rounded-xl border border-teal-800/20 dark:border-teal-400/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-semibold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>{compactLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleAction}
          className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors min-h-[48px]"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-900/10 dark:bg-teal-400/10 text-teal-800 dark:text-teal-300 shrink-0">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {isInstallable
                  ? 'تثبيت تطبيق «على وين» كتطبيق أندرويد مستقل'
                  : 'تنزيل وتثبيت التطبيق على أندرويد (PWA)'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                يُثبّت كأيقونة تطبيق أندرويد حقيقية مع العمل دون إنترنت على Android و iPhone والكمبيوتر
              </div>
            </div>
          </div>
          <span className="text-xs font-semibold text-teal-800 dark:text-teal-400 shrink-0">
            {isInstallable ? 'تثبيت الآن' : 'خطوات التثبيت'}
          </span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4 sm:hidden" />
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                تثبيت تطبيق «على وين» على أندرويد والأجهزة (PWA)
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="إغلاق"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm text-slate-700 dark:text-slate-300">
              <div
                className={`rounded-xl border p-4 ${
                  platform === 'android'
                    ? 'border-teal-600/50 bg-teal-50/70 dark:bg-teal-950/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <Smartphone className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>تثبيت كتطبيق أندرويد (Google Chrome WebAPK)</span>
                </div>
                <ol className="mt-2 list-decimal list-inside space-y-1 text-xs leading-relaxed">
                  <li>افتح رابط التطبيق المنشور مباشرةً في متصفح Google Chrome (خارج نافذة المعاينة).</li>
                  <li>سيظهر إشعار «تثبيت التطبيق» أو افتح قائمة الثلاث نقاط (⋮) واختر «تثبيت التطبيق».</li>
                  <li>يتم إنشاء حزمة تطبيق أندرويد تلقائياً وإضافة الأيقونة في قائمة التطبيقات والشاشة الرئيسية.</li>
                </ol>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/30 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-50 dark:hover:bg-slate-800"
                  >
                    {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedUrl ? 'تم نسخ رابط التطبيق' : 'نسخ رابط التطبيق لفتحه في Chrome'}</span>
                  </button>

                  <a
                    href={appOrigin}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-800 hover:bg-teal-900 px-3 py-2 text-xs font-bold text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>فتح في تبويب مستقل</span>
                  </a>
                </div>
              </div>

              <div
                className={`rounded-xl border p-4 ${
                  platform === 'ios'
                    ? 'border-teal-600/40 bg-teal-50/60 dark:bg-teal-950/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <Share className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>أجهزة iPhone و iPad (متصفح Safari)</span>
                </div>
                <ol className="mt-2 list-decimal list-inside space-y-1 text-xs leading-relaxed">
                  <li>افتح الرابط باستخدام متصفح Safari حصراً.</li>
                  <li>اضغط على زر المشاركة (مربع يخرج منه سهم) أسفل الشاشة.</li>
                  <li>مرّر للأسفل واختر «إضافة إلى الشاشة الرئيسية» ثم اضغط «إضافة».</li>
                </ol>
              </div>

              <div
                className={`rounded-xl border p-4 ${
                  platform === 'desktop'
                    ? 'border-teal-600/40 bg-teal-50/60 dark:bg-teal-950/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <Monitor className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>الكمبيوتر (Windows / macOS / Linux)</span>
                </div>
                <ol className="mt-2 list-decimal list-inside space-y-1 text-xs leading-relaxed">
                  <li>افتح التطبيق عبر Chrome أو Microsoft Edge.</li>
                  <li>اضغط على أيقونة التثبيت (+) في شريط العنوان أعلى المتصفح.</li>
                  <li>أكد التثبيت ليُفتح «على وين» في نافذة مستقلة على سطح المكتب.</li>
                </ol>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-xl bg-teal-800 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 transition-colors"
            >
              فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
};
