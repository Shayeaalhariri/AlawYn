import React, { useState } from 'react';
import { FileCheck2, Loader2, LogOut } from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';
import type { PolicyDocument } from '../types';
import { BrandLogo } from './BrandLogo';

interface PolicyGateModalProps {
  policy: PolicyDocument;
  onAccept: () => Promise<void>;
  onSignOut?: () => Promise<void> | void;
}

export const PolicyGateModal: React.FC<PolicyGateModalProps> = ({
  policy,
  onAccept,
  onSignOut,
}) => {
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSignOutClick = async () => {
    setSigningOut(true);
    try {
      if (onSignOut) {
        await onSignOut();
      } else {
        await signOut(auth);
      }
    } catch {
      // Never block sign-out if a remote call fails
    } finally {
      setSigningOut(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agreed) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await onAccept();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الموافقة.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
              الإصدار v{policy.version}
            </span>
            <button
              type="button"
              disabled={signingOut || loading}
              onClick={handleSignOutClick}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] cursor-pointer disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {policy.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يرجى قراءة سياسة الاستخدام والشروط والموافقة عليها قبل استخدام خدمات التطبيق.
            </p>
          </div>
        </div>

        <div className="mt-4 max-h-72 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
          {policy.content}
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <label className="flex items-start gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
              قرأت سياسة الاستخدام والشروط المحددة من إدارة «على وين» وأوافق على الالتزام بها.
            </span>
          </label>

          <button
            type="submit"
            disabled={!agreed || loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-3.5 px-5 text-sm font-bold transition-colors disabled:opacity-50 min-h-[48px] cursor-pointer"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>أوافق على الشروط وابدأ استخدام التطبيق</span>
          </button>
        </form>
      </div>
    </div>
  );
};
