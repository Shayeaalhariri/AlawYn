import React, { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import {
  Camera,
  CheckCircle2,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Phone,
  Save,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useMediaPolicy } from '../contexts/MediaPolicyContext';
import { auth, formatFirebaseAuthErrorAr, formatFirestoreErrorMessageAr } from '../lib/firebase';
import {
  deleteImageFromStorage,
  resolveActiveStorageKind,
  uploadImageToActiveStorage,
  type ActiveStorageKind,
} from '../services/mediaStorage';
import { type R2UploadProgressState } from '../services/r2MediaService';
import { extractPhoneFromAuthEmail, updateOwnAvatar, updateOwnProfile } from '../services/userService';
import {
  MEDIA_UPLOAD_DISABLED_MSG_AR,
  type DriverRecord,
  type PolicyDocument,
  ROLE_LABELS,
  STATUS_LABELS,
  type UserProfile,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { SecureMediaImage } from './SecureMediaImage';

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
  const { policy: mediaPolicy } = useMediaPolicy();
  const [fullName, setFullName] = useState(profile.fullName);
  const [phone, setPhone] = useState(profile.phone);
  const [address, setAddress] = useState(profile.address);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPolicy, setShowPolicy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [avatarStatus, setAvatarStatus] = useState<R2UploadProgressState>({
    phase: 'idle',
    progress: 0,
    message: '',
  });
  const [lastAvatarFile, setLastAvatarFile] = useState<File | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [storageKind, setStorageKind] = useState<ActiveStorageKind>('none');

  useEffect(() => {
    void resolveActiveStorageKind().then(setStorageKind);
  }, []);

  const isPhoneLocked =
    profile.authProvider === 'phone' || Boolean(extractPhoneFromAuthEmail(auth.currentUser?.email));

  // Sync form inputs whenever background hydration updates profile
  useEffect(() => {
    setFullName(profile.fullName);
    setPhone(profile.phone);
    setAddress(profile.address);
  }, [profile.uid, profile.fullName, profile.phone, profile.address]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const result = await updateOwnProfile(profile, {
        fullName,
        phone: isPhoneLocked ? profile.phone : phone,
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

  const handleAvatarSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setFeedback(null);
    if (!mediaPolicy.allowUpload) {
      setAvatarStatus({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      return;
    }
    setLastAvatarFile(file);

    const activeKind = await resolveActiveStorageKind();
    setStorageKind(activeKind);
    if (activeKind === 'none') {
      setAvatarStatus({
        phase: 'error',
        progress: 0,
        message:
          'لم يُفعّل مزوّد تخزين الصور السحابي بعد (Backblaze B2 أو Cloudflare R2). أضف الإعدادات المطلوبة واختبر الاتصال أولاً.',
      });
      return;
    }

    const oldAvatarKey = profile.avatarKey;
    try {
      const uploaded = await uploadImageToActiveStorage({
        file,
        category: 'avatar',
        ownerId: profile.uid,
        oldKey: oldAvatarKey,
        uploadContext: 'profile_avatar',
        onStatus: setAvatarStatus,
      });

      const nextProfile = await updateOwnAvatar(profile, {
        avatarKey: uploaded.key,
        avatarMimeType: uploaded.mimeType,
        storageProvider: uploaded.storageProvider,
      });
      onProfileUpdated(nextProfile);
      setAvatarStatus({
        phase: 'done',
        progress: 100,
        message: 'تم تحديث صورتك الشخصية وحفظها بأمان.',
      });
      setFeedback(
        uploaded.storageProvider === 'b2'
          ? 'تم تحديث صورتك الشخصية وحفظها بأمان في Backblaze B2.'
          : 'تم تحديث صورتك الشخصية وحفظها بأمان في Cloudflare R2.'
      );
      if (oldAvatarKey && oldAvatarKey !== uploaded.key) {
        void deleteImageFromStorage(oldAvatarKey, profile.storageProvider || (storageKind === 'none' ? undefined : storageKind));
      }
      setLastAvatarFile(null);
    } catch (err) {
      const msg = formatFirestoreErrorMessageAr(err, 'تعذر تحديث الصورة الشخصية.');
      setAvatarStatus({ phase: 'error', progress: 0, message: msg });
    }
  };

  const handleRemoveAvatar = async () => {
    if (!profile.avatarKey) return;
    const oldKey = profile.avatarKey;
    setErrorMsg(null);
    setFeedback(null);
    setAvatarStatus({ phase: 'uploading', progress: 40, message: 'جارٍ إزالة الصورة الشخصية…' });
    try {
      const nextProfile = await updateOwnAvatar(profile, {
        avatarKey: '',
        avatarMimeType: '',
      });
      onProfileUpdated(nextProfile);
      void deleteImageFromStorage(oldKey, profile.storageProvider);
      setAvatarStatus({ phase: 'idle', progress: 0, message: '' });
      setFeedback('تمت إزالة الصورة الشخصية.');
    } catch (err) {
      const msg = formatFirestoreErrorMessageAr(err, 'تعذر إزالة الصورة الشخصية.');
      setAvatarStatus({ phase: 'error', progress: 0, message: msg });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    setPasswordError(null);

    if (!isOnline || !auth.currentUser || !auth.currentUser.email) {
      setPasswordError('تغيير كلمة المرور يتطلب اتصالاً بالإنترنت وجلسة دخول نشطة.');
      return;
    }
    if (currentPassword.length < 6) {
      setPasswordError('أدخل كلمة المرور الحالية (6 أحرف أو أرقام على الأقل).');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('يجب أن تتكون كلمة المرور الجديدة من 6 أحرف أو أرقام على الأقل.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }

    setUpdatingPassword(true);
    try {
      const cred = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await updatePassword(auth.currentUser, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback('تم تحديث كلمة المرور بنجاح وحمايتها في Firebase Authentication.');
    } catch (err: unknown) {
      setPasswordError(formatFirebaseAuthErrorAr(err, 'phone_password').message);
    } finally {
      setUpdatingPassword(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3.5">
            <div className="relative h-16 w-16 shrink-0 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-teal-50 dark:bg-teal-950/40 flex items-center justify-center">
              <SecureMediaImage
                r2Key={profile.avatarKey}
                alt={`صورة ${profile.fullName}`}
                className="h-full w-full object-cover"
                fallback={
                  <UserIcon className="h-7 w-7 text-teal-700 dark:text-teal-400" />
                }
              />
              {(avatarStatus.phase === 'compressing' || avatarStatus.phase === 'uploading') && (
                <div className="absolute inset-0 bg-slate-950/60 flex items-center justify-center text-white">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              )}
            </div>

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
                    <span className="font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                      كود السائق: {myDriverRecord.driverCode}
                    </span>
                  </>
                )}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    void handleAvatarSelected(f);
                  }}
                />
                <button
                  type="button"
                  disabled={
                    !mediaPolicy.allowUpload ||
                    avatarStatus.phase === 'compressing' ||
                    avatarStatus.phase === 'uploading'
                  }
                  onClick={() => avatarInputRef.current?.click()}
                  title={!mediaPolicy.allowUpload ? MEDIA_UPLOAD_DISABLED_MSG_AR : undefined}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{profile.avatarKey ? 'تغيير الصورة' : 'إضافة صورة شخصية'}</span>
                </button>
                {profile.avatarKey && (
                  <button
                    type="button"
                    disabled={avatarStatus.phase === 'uploading'}
                    onClick={() => void handleRemoveAvatar()}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>إزالة</span>
                  </button>
                )}
              </div>
              {!mediaPolicy.allowUpload && (
                <p className="mt-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                  {MEDIA_UPLOAD_DISABLED_MSG_AR}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/50 px-4 py-2 text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 min-h-[44px] cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>

        {(avatarStatus.phase === 'compressing' || avatarStatus.phase === 'uploading') && (
          <div className="mt-4 space-y-1.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 p-3 text-xs text-teal-900 dark:text-teal-200">
            <div className="flex items-center justify-between gap-2 font-bold">
              <span>{avatarStatus.message}</span>
              <span className="font-mono-tabular">{avatarStatus.progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-teal-200/70 dark:bg-teal-900">
              <div
                className="h-full bg-teal-700 dark:bg-teal-400 transition-all duration-200"
                style={{ width: `${avatarStatus.progress}%` }}
              />
            </div>
          </div>
        )}

        {avatarStatus.phase === 'error' && avatarStatus.message && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
            <span>{avatarStatus.message}</span>
            {lastAvatarFile && storageKind !== 'none' && (
              <button
                type="button"
                onClick={() => void handleAvatarSelected(lastAvatarFile)}
                className="rounded-lg border border-rose-300 dark:border-rose-700 px-2.5 py-1 text-[11px] font-bold hover:bg-rose-100 dark:hover:bg-rose-900/40"
              >
                إعادة المحاولة
              </button>
            )}
          </div>
        )}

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
                <UserIcon className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[44px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                رقم الهاتف
              </label>
              <div className="relative">
                <Phone className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                <input
                  type="tel"
                  dir="ltr"
                  required
                  disabled={isPhoneLocked}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-4 py-2.5 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-70 min-h-[44px]"
                />
              </div>
              {isPhoneLocked && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  رقم الهاتف مرتبط بحساب الدخول المحمي ولا يمكن استبداله برقم آخر.
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              عنوان السكن (اختياري)
            </label>
            <div className="relative">
              <MapPin className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="مثال: عدن - التواهي"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[44px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>{profile.phoneVerified ? 'رقم الهاتف موثّق' : 'رقم الهاتف مسجّل في الحساب'}</span>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 text-sm font-bold disabled:opacity-50 min-h-[44px] cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>حفظ التغييرات</span>
            </button>
          </div>
        </form>
      </div>

      <PWAInstallButton variant="card" />

      {isPhoneLocked && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-2.5 pb-4 border-b border-slate-100 dark:border-slate-800">
            <KeyRound className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                تغيير كلمة المرور بأمان
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يتم التحقق من كلمة المرور الحالية عبر Firebase Authentication دون حفظ كلمات مرور في قاعدة البيانات.
              </p>
            </div>
          </div>

          {passwordFeedback && (
            <div className="mt-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              {passwordFeedback}
            </div>
          )}
          {passwordError && (
            <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
              {passwordError}
            </div>
          )}

          <form onSubmit={handleChangePassword} className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                كلمة المرور الحالية
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                <input
                  type="password"
                  dir="ltr"
                  required
                  minLength={6}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-3 py-2.5 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[44px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                كلمة المرور الجديدة
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                <input
                  type="password"
                  dir="ltr"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-3 py-2.5 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[44px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                تأكيد كلمة المرور الجديدة
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                <input
                  type="password"
                  dir="ltr"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-10 pl-3 py-2.5 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[44px]"
                />
              </div>
            </div>

            <div className="sm:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={updatingPassword || !isOnline}
                className="inline-flex items-center gap-2 rounded-xl border border-teal-700 dark:border-teal-500 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 px-5 py-2.5 text-xs font-bold disabled:opacity-50 min-h-[44px] cursor-pointer"
              >
                {updatingPassword ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                <span>تحديث كلمة المرور</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileText className="h-4 w-4 text-teal-700 dark:text-teal-400" />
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
            className="text-xs font-bold text-teal-700 dark:text-teal-400 hover:underline min-h-[40px] px-2 cursor-pointer"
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
