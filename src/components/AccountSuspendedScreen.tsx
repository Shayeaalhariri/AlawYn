import React from 'react';
import { Ban, LogOut, PhoneCall } from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { clearOfflineSession } from '../lib/offlineDb';
import { STATUS_LABELS, type UserProfile } from '../types';

interface AccountSuspendedScreenProps {
  profile: UserProfile;
  supportPhone?: string;
  onSignedOut: () => void;
}

export const AccountSuspendedScreen: React.FC<AccountSuspendedScreenProps> = ({
  profile,
  supportPhone,
  onSignedOut,
}) => {
  const handleLogout = async () => {
    await clearOfflineSession();
    await signOut(auth).catch(() => {});
    onSignedOut();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
          <Ban className="h-7 w-7" />
        </div>
        <h1 className="mt-4 text-xl font-extrabold text-slate-900 dark:text-white">
          حسابك {STATUS_LABELS[profile.status]}
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {profile.status === 'suspended_temp'
            ? `تم إيقاف الحساب مؤقتاً${profile.suspendedUntil ? ` حتى تاريخ ${profile.suspendedUntil}` : ''}.`
            : 'تم تعليق هذا الحساب من قبل إدارة منصة على وين.'}
        </p>

        {profile.suspensionReason && (
          <div className="mt-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 text-xs text-slate-700 dark:text-slate-300 text-right">
            <span className="font-bold">سبب القرار: </span>
            {profile.suspensionReason}
          </div>
        )}

        {supportPhone && (
          <div className="mt-4 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <PhoneCall className="h-3.5 w-3.5" />
            <span>للاستفسار والدعم: </span>
            <span className="font-mono-tabular font-semibold" dir="ltr">
              {supportPhone}
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={handleLogout}
          className="mt-6 w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white py-3 px-4 text-sm font-bold transition-colors"
        >
          <LogOut className="h-4 w-4" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </div>
  );
};
