import React, { useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Loader2,
  LogOut,
  MapPin,
  Phone,
  Save,
  User as UserIcon,
} from 'lucide-react';
import { updateOwnProfile } from '../services/userService';
import {
  type DriverRecord,
  type PolicyDocument,
  ROLE_LABELS,
  STATUS_LABELS,
  type UserProfile,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { SyncStatusBar } from './SyncStatusBar';

interface UserProfileViewProps {
  profile: UserProfile;
  myDriverRecord?: DriverRecord | null;
  policy: PolicyDocument;
  isOnline: boolean;
  pendingCount: number;
  lastSyncAt: string | null;
  isSyncing: boolean;
  onProfileUpdated: (next: UserProfile) => void;
  onManualSync: () => void;
  onSignOut: () => void;
}

export const UserProfileView: React.FC<UserProfileViewProps> = ({
  profile,
  myDriverRecord,
  policy,
  isOnline,
  pendingCount,
  lastSyncAt,
  isSyncing,
  onProfileUpdated,
  onManualSync,
  onSignOut,
}) => {
  const [fullName, setFullName] = useState(profile.fullName);
  const [phone, setPhone] = useState(profile.phone);
  const [address, setAddress] = useState(profile.address);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPolicy, setShowPolicy] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const result = await updateOwnProfile(profile, {
        fullName,
        phone,
        address,
      });
      onProfileUpdated(result.profile);
      setFeedback(
        result.synced
          ? 'تم حفظ تعديلات الملف الشخصي ومزامنتها مع الخادم.'
          : 'تم حفظ التعديلات محلياً في قائمة الانتظار، وستتم مزامنتها تلقائياً عند عودة الإنترنت.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث البيانات.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <SyncStatusBar
        isOnline={isOnline}
        pendingCount={pendingCount}
        lastSyncAt={lastSyncAt}
        isSyncing={isSyncing}
        onManualSync={onManualSync}
      />

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {profile.fullName}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{ROLE_LABELS[profile.role]}</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                {STATUS_LABELS[profile.status]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular" dir="ltr">
                {profile.uid.slice(0, 10)}
              </span>
              {myDriverRecord && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular font-bold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2 py-0.5 rounded">
                    كود السائق: {myDriverRecord.driverCode}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/50 px-4 py-2 text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
          >
            <LogOut className="h-4 w-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>

        {feedback && (
          <div className="mt-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                الاسم الكامل
              </label>
              <div className="relative">
                <UserIcon className="h-4 w-4 text-slate-400 absolute right-3.5 top-3" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                رقم الهاتف
              </label>
              <div className="relative">
                <Phone className="h-4 w-4 text-slate-400 absolute right-3.5 top-3" />
                <input
                  type="tel"
                  dir="ltr"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-2.5 text-sm font-mono-tabular"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              عنوان السكن (اختياري)
            </label>
            <div className="relative">
              <MapPin className="h-4 w-4 text-slate-400 absolute right-3.5 top-3" />
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="مثال: عدن - التواهي"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>{profile.phoneVerified ? 'رقم الهاتف موثّق' : 'رقم الهاتف مسجّل في الحساب'}</span>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-800 hover:bg-teal-900 text-white px-5 py-2.5 text-sm font-bold disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>حفظ التغييرات</span>
            </button>
          </div>
        </form>
      </div>

      <PWAInstallButton variant="card" />

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileText className="h-4 w-4 text-teal-800 dark:text-teal-400" />
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                سياسة الاستخدام والشروط
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                وافقت على الإصدار v{profile.policyAcceptedVersion}
                {profile.policyAcceptedAt
                  ? ` بتاريخ ${new Date(profile.policyAcceptedAt).toLocaleDateString('ar-YE')}`
                  : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowPolicy((s) => !s)}
            className="text-xs font-bold text-teal-800 dark:text-teal-400 hover:underline"
          >
            {showPolicy ? 'إخفاء النص' : 'عرض الشروط'}
          </button>
        </div>

        {showPolicy && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
            {policy.content}
          </div>
        )}
      </div>
    </div>
  );
};
