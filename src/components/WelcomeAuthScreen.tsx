import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  CloudOff,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LifeBuoy,
  Loader2,
  Lock,
  Mail,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import adenHeroImg from '../assets/images/aden_transit_hero_1797395134091.jpg';
import {
  auth,
  firebaseConfig,
  formatFirebaseAuthErrorAr,
  googleProvider,
} from '../lib/firebase';
import { getRememberedLoginHint } from '../lib/offlineDb';
import {
  createUserProfile,
  normalizePhoneNumber,
  phoneToAuthEmail,
  sanitizeString,
} from '../services/userService';
import { VALIDATION_LIMITS, type UserProfile } from '../types';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface WelcomeAuthScreenProps {
  isOnline: boolean;
  offlineSessionProfile: UserProfile | null;
  offlineSavedAt: string | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onEnterOfflineSession: () => void;
  onPhoneRegistrationPendingChange?: (pending: boolean) => void;
  onDirectLoginSuccess: (profile: UserProfile) => void;
}

type AuthMethodTab = 'google' | 'phone';
type PhoneModeTab = 'login' | 'register' | 'recovery';

export const WelcomeAuthScreen: React.FC<WelcomeAuthScreenProps> = ({
  isOnline,
  offlineSessionProfile,
  offlineSavedAt,
  theme,
  onToggleTheme,
  onEnterOfflineSession,
  onPhoneRegistrationPendingChange,
  onDirectLoginSuccess,
}) => {
  const [activeMethod, setActiveMethod] = useState<AuthMethodTab>('google');
  const [phoneMode, setPhoneMode] = useState<PhoneModeTab>('login');

  const [phoneInput, setPhoneInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [recoveryEmailInput, setRecoveryEmailInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [providerSetupNeeded, setProviderSetupNeeded] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);

  useEffect(() => {
    let active = true;
    if (offlineSessionProfile) {
      setPhoneInput((prev) => prev || offlineSessionProfile.phone || '');
      setNameInput((prev) => prev || offlineSessionProfile.fullName || '');
      return;
    }
    getRememberedLoginHint().then((hint) => {
      if (!active || !hint) return;
      if (hint.phone) setPhoneInput((prev) => prev || hint.phone);
      if (hint.fullName) setNameInput((prev) => prev || hint.fullName);
    });
    return () => {
      active = false;
    };
  }, [offlineSessionProfile]);

  const clearAlerts = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setUnauthorizedDomain(null);
    setPopupBlocked(false);
    setProviderSetupNeeded(false);
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isOnline) {
      setErrorMsg(
        offlineSessionProfile
          ? 'لا يتوفر اتصال بالإنترنت حالياً. استخدم زر «متابعة الدخول بحسابك المحفوظ» أعلاه.'
          : 'تسجيل الدخول لأول مرة عبر Google يتطلب اتصالاً بالإنترنت.'
      );
      return;
    }
    clearAlerts();
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const details = formatFirebaseAuthErrorAr(err, 'google');
      setErrorMsg(details.message);
      if (details.unauthorizedDomain) setUnauthorizedDomain(details.unauthorizedDomain);
      if (details.popupBlocked) setPopupBlocked(true);
      if (details.providerNotEnabled) setProviderSetupNeeded(true);
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();

    if (!isOnline) {
      setErrorMsg(
        offlineSessionProfile
          ? 'لا يتوفر اتصال بالإنترنت حالياً. استخدم زر «متابعة الدخول بحسابك المحفوظ» أعلاه.'
          : 'تسجيل الدخول أو إنشاء حساب برقم الهاتف يتطلب اتصالاً بالإنترنت للتحقق من كلمة المرور ومنع تكرار الرقم.'
      );
      return;
    }

    const rawPhone = phoneInput.trim();
    if (!rawPhone) {
      setErrorMsg('يرجى إدخال رقم هاتفك.');
      return;
    }

    const normalizedPhone = normalizePhoneNumber(rawPhone);
    if (!/^\+[0-9]{7,15}$/.test(normalizedPhone)) {
      setErrorMsg('أدخل رقم هاتف صحيح (مثال: 771234567 أو +967771234567).');
      return;
    }

    if (passwordInput.length < 6) {
      setErrorMsg('يجب أن تتكون كلمة المرور من 6 أحرف أو أرقام على الأقل.');
      return;
    }

    if (phoneMode === 'register') {
      const cleanName = sanitizeString(nameInput, VALIDATION_LIMITS.NAME_MAX);
      if (cleanName.length < VALIDATION_LIMITS.NAME_MIN) {
        setErrorMsg(`يرجى إدخال الاسم الكامل (${VALIDATION_LIMITS.NAME_MIN} أحرف على الأقل).`);
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setErrorMsg('كلمتا المرور غير متطابقتين. تأكد من إدخال نفس كلمة المرور.');
        return;
      }
    }

    const syntheticEmail = phoneToAuthEmail(normalizedPhone);
    setLoading(true);

    try {
      if (phoneMode === 'register') {
        const cleanName = sanitizeString(nameInput, VALIDATION_LIMITS.NAME_MAX);
        onPhoneRegistrationPendingChange?.(true);
        try {
          const cred = await createUserWithEmailAndPassword(auth, syntheticEmail, passwordInput);
          await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});

          try {
            const createdProfile = await createUserProfile({
              uid: cred.user.uid,
              fullName: cleanName,
              phone: normalizedPhone,
              email: '',
              address: '',
              authProvider: 'phone',
              phoneVerified: false,
            });
            onDirectLoginSuccess(createdProfile);
          } catch (profileErr: unknown) {
            // Roll back newly created Auth user if phone number is already bound to another account (e.g., Google)
            await cred.user.delete().catch(() => {});
            await signOut(auth).catch(() => {});
            throw profileErr;
          }
        } finally {
          onPhoneRegistrationPendingChange?.(false);
        }
      } else {
        await signInWithEmailAndPassword(auth, syntheticEmail, passwordInput);
      }
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        err.message.includes('لكل رقم هاتف حساب واحد فقط')
      ) {
        setErrorMsg(err.message);
        return;
      }
      const details = formatFirebaseAuthErrorAr(err, 'phone_password');
      setErrorMsg(details.message);
      if (details.providerNotEnabled) {
        setProviderSetupNeeded(true);
      }
      if (details.code === 'auth/email-already-in-use') {
        setPhoneMode('login');
        setConfirmPasswordInput('');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();

    if (!isOnline) {
      setErrorMsg('إرسال رابط استعادة كلمة المرور يتطلب اتصالاً بالإنترنت.');
      return;
    }

    const cleanEmail = recoveryEmailInput.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('يرجى إدخال بريد إلكتروني حقيقي صالح لاستقبال رابط الاستعادة الآمن.');
      return;
    }
    if (cleanEmail.toLowerCase().endsWith('@phone.alawayn.app')) {
      setErrorMsg(
        'المعرّف الداخلي للهاتف لا يملك صندوق بريد لاستقبال الرسائل. لتغيير كلمة المرور بأمان استخدم حسابك المفتوح (الملف الشخصي ← تغيير كلمة المرور) أو أدخل بريداً حقيقياً مرتبطاً بحسابك.'
      );
      return;
    }

    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setSuccessMsg(
        'إذا كان هناك حساب مسجّل بهذا البريد الإلكتروني، فقد تم إرسال رابط آمن لإعادة تعيين كلمة المرور إليه.'
      );
    } catch (err: unknown) {
      const details = formatFirebaseAuthErrorAr(err, 'phone_password');
      setErrorMsg(details.message);
      if (details.providerNotEnabled) setProviderSetupNeeded(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <PWAInstallButton variant="compact" />
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
        {/* Dual-Method Auth Column */}
        <section className="lg:col-span-5 flex flex-col justify-center">
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
            <div className="mb-5">
              <BrandLogo size="lg" showSubtitle />
              <h1 className="mt-4 text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white leading-snug">
                مرحباً بك في على وين
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                اختر طريقة الدخول المناسبة لك. رقم هاتف واحد مرتبط بحساب واحد فقط في كامل التطبيق.
              </p>
            </div>

            {/* Offline saved session entry */}
            {offlineSessionProfile && (
              <div className="mb-5 rounded-2xl border border-teal-500/30 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-950/40 p-4">
                <div className="flex items-start gap-3">
                  <UserIcon className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      متابعة بحسابك المحفوظ على هذا الجهاز
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {offlineSessionProfile.fullName}
                      <span aria-hidden="true"> · </span>
                      <span dir="ltr" className="font-mono-tabular">
                        {offlineSessionProfile.phone}
                      </span>
                      {offlineSavedAt && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{new Date(offlineSavedAt).toLocaleDateString('ar-YE')}</span>
                        </>
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={onEnterOfflineSession}
                      className="mt-3 w-full rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 px-4 text-xs font-bold transition-colors min-h-[44px] cursor-pointer"
                    >
                      متابعة الدخول ({offlineSessionProfile.fullName})
                    </button>
                  </div>
                </div>
              </div>
            )}

            {!isOnline && !offlineSessionProfile && (
              <div className="mb-5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5 leading-relaxed">
                <CloudOff className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  أنت غير متصل بالإنترنت حالياً. يتطلب تسجيل الدخول الأول اتصالاً بالإنترنت للتحقق من الهوية ومنع تكرار رقم الهاتف، وبعدها يُحفظ الحساب للعمل دون إنترنت.
                </span>
              </div>
            )}

            {/* Primary Method Switcher: Google vs Phone+Password */}
            <div
              role="tablist"
              aria-label="طرق تسجيل الدخول"
              className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 dark:bg-slate-800/90 p-1.5 mb-5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeMethod === 'google'}
                onClick={() => {
                  setActiveMethod('google');
                  clearAlerts();
                }}
                className={`flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-bold transition-all min-h-[44px] cursor-pointer ${
                  activeMethod === 'google'
                    ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white shrink-0">
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M21.35 11.1H12v3.2h5.35c-.25 1.35-1.02 2.5-2.18 3.25v2.7h3.52c2.06-1.9 3.25-4.7 3.25-8.05 0-.7-.07-1.4-.19-2.1z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 22c2.95 0 5.43-.98 7.24-2.65l-3.52-2.7c-.98.66-2.23 1.05-3.72 1.05-2.86 0-5.28-1.93-6.15-4.53H2.22v2.84C4.02 19.58 7.72 22 12 22z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.85 13.17A6.23 6.23 0 015.5 11c0-.75.13-1.48.35-2.17V6H2.22A9.97 9.97 0 001 11c0 1.61.39 3.14 1.22 5l3.63-2.83z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.3c1.61 0 3.05.55 4.18 1.64l3.14-3.14C17.42 1.03 14.95 0 12 0 7.72 0 4.02 2.42 2.22 6l3.63 2.83C6.72 6.23 9.14 4.3 12 4.3z"
                    />
                  </svg>
                </span>
                <span>عبر Google</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeMethod === 'phone'}
                onClick={() => {
                  setActiveMethod('phone');
                  clearAlerts();
                }}
                className={`flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-bold transition-all min-h-[44px] cursor-pointer ${
                  activeMethod === 'phone'
                    ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Phone className="h-3.5 w-3.5" />
                <span>الهاتف وكلمة المرور</span>
              </button>
            </div>

            {successMsg && (
              <div className="mb-5 rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
                {successMsg}
              </div>
            )}

            {errorMsg && (
              <div className="mb-5 rounded-2xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 leading-relaxed space-y-2.5">
                <div>{errorMsg}</div>
                {providerSetupNeeded && (
                  <div className="rounded-xl bg-white/95 dark:bg-slate-900/95 border border-rose-200 dark:border-rose-800 p-3 space-y-2.5 text-[11px] text-slate-700 dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMethod('google');
                        void handleGoogleSignIn();
                      }}
                      disabled={loading || !isOnline}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white py-2.5 px-3 text-xs font-bold transition-colors min-h-[44px] cursor-pointer"
                    >
                      <span>الدخول الآن عبر Google (مفعّل ويعمل فوراً)</span>
                    </button>
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white">
                        لتفعيل الدخول برقم الهاتف وكلمة المرور في مشروع{' '}
                        <code dir="ltr" className="font-mono-tabular">
                          {firebaseConfig.projectId}
                        </code>
                        :
                      </div>
                      <p>
                        افتح <strong dir="ltr">Authentication → Sign-in method</strong> وفعّل{' '}
                        <strong dir="ltr">Email/Password</strong> ثم احفظ.
                      </p>
                      <a
                        href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 mt-1"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>فتح إعدادات Authentication في Firebase Console</span>
                      </a>
                    </div>
                  </div>
                )}
                {unauthorizedDomain && (
                  <div className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-rose-200 dark:border-rose-800 p-2.5 space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
                    <div>
                      أضف هذا النطاق في{' '}
                      <strong>Firebase Console ← Authentication ← Settings ← Authorized domains</strong>:
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <code
                        dir="ltr"
                        className="font-mono-tabular text-[11px] text-slate-900 dark:text-white break-all"
                      >
                        {unauthorizedDomain}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyDomain(unauthorizedDomain)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                      >
                        {copiedDomain ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedDomain ? 'تم النسخ' : 'نسخ'}</span>
                      </button>
                    </div>
                  </div>
                )}
                {popupBlocked && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-[11px] font-bold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>فتح التطبيق في تبويب مستقل لتسجيل الدخول</span>
                  </a>
                )}
              </div>
            )}

            {/* METHOD 1: GOOGLE SIGN-IN */}
            {activeMethod === 'google' && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-teal-200/70 dark:border-teal-900/60 bg-teal-50/50 dark:bg-teal-950/20 p-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed space-y-1.5">
                  <div className="font-bold text-teal-900 dark:text-teal-200">
                    الطريقة الأولى: الدخول الموثّق عبر Google
                  </div>
                  <p>
                    عند التسجيل لأول مرة سيُطلب منك الاسم الكامل ورقم الهاتف لربطهما بحساب Google الخاص بك، وعند عودتك يفتح حسابك وبياناتك مباشرة.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading || !isOnline}
                  className="w-full flex items-center justify-center gap-3 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 active:scale-[0.99] text-white py-3.5 px-4 text-sm font-bold shadow-sm transition-all disabled:opacity-50 min-h-[50px] cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white shrink-0">
                      <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M21.35 11.1H12v3.2h5.35c-.25 1.35-1.02 2.5-2.18 3.25v2.7h3.52c2.06-1.9 3.25-4.7 3.25-8.05 0-.7-.07-1.4-.19-2.1z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 22c2.95 0 5.43-.98 7.24-2.65l-3.52-2.7c-.98.66-2.23 1.05-3.72 1.05-2.86 0-5.28-1.93-6.15-4.53H2.22v2.84C4.02 19.58 7.72 22 12 22z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.85 13.17A6.23 6.23 0 015.5 11c0-.75.13-1.48.35-2.17V6H2.22A9.97 9.97 0 001 11c0 1.61.39 3.14 1.22 5l3.63-2.83z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.3c1.61 0 3.05.55 4.18 1.64l3.14-3.14C17.42 1.03 14.95 0 12 0 7.72 0 4.02 2.42 2.22 6l3.63 2.83C6.72 6.23 9.14 4.3 12 4.3z"
                        />
                      </svg>
                    </span>
                  )}
                  <span>متابعة الدخول عبر Google</span>
                </button>
              </div>
            )}

            {/* METHOD 2: PHONE + PASSWORD */}
            {activeMethod === 'phone' && (
              <div className="space-y-4">
                <div
                  role="tablist"
                  aria-label="خيارات الدخول بالهاتف وكلمة المرور"
                  className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={phoneMode === 'login'}
                    onClick={() => {
                      setPhoneMode('login');
                      clearAlerts();
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg py-2 px-2 text-[11px] font-bold transition-colors min-h-[40px] cursor-pointer ${
                      phoneMode === 'login'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span>تسجيل الدخول</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={phoneMode === 'register'}
                    onClick={() => {
                      setPhoneMode('register');
                      clearAlerts();
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg py-2 px-2 text-[11px] font-bold transition-colors min-h-[40px] cursor-pointer ${
                      phoneMode === 'register'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" />
                    <span>حساب جديد</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={phoneMode === 'recovery'}
                    onClick={() => {
                      setPhoneMode('recovery');
                      clearAlerts();
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg py-2 px-2 text-[11px] font-bold transition-colors min-h-[40px] cursor-pointer ${
                      phoneMode === 'recovery'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <LifeBuoy className="h-3.5 w-3.5 shrink-0" />
                    <span>استعادة كلمة المرور</span>
                  </button>
                </div>

                {phoneMode !== 'recovery' ? (
                  <form onSubmit={handlePhoneAuthSubmit} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        رقم الهاتف * (اليمن +967 أو دولي)
                      </label>
                      <div className="relative">
                        <Phone className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                        <input
                          type="tel"
                          dir="ltr"
                          required
                          autoComplete="tel"
                          placeholder="771234567"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
                        />
                      </div>
                    </div>

                    {phoneMode === 'register' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          الاسم الكامل *
                        </label>
                        <div className="relative">
                          <UserIcon className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                          <input
                            type="text"
                            required
                            minLength={VALIDATION_LIMITS.NAME_MIN}
                            maxLength={VALIDATION_LIMITS.NAME_MAX}
                            autoComplete="name"
                            placeholder="مثال: أحمد محمد علي"
                            value={nameInput}
                            onChange={(e) => setNameInput(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        كلمة المرور * (6 أحرف أو أرقام على الأقل)
                      </label>
                      <div className="relative">
                        <Lock className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          dir="ltr"
                          required
                          minLength={6}
                          autoComplete={
                            phoneMode === 'register' ? 'new-password' : 'current-password'
                          }
                          placeholder="••••••"
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pr-10 pl-11 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                          className="absolute left-2 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {phoneMode === 'register' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          تأكيد كلمة المرور *
                        </label>
                        <div className="relative">
                          <Lock className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                          <input
                            type={showPassword ? 'text' : 'password'}
                            dir="ltr"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            placeholder="••••••"
                            value={confirmPasswordInput}
                            onChange={(e) => setConfirmPasswordInput(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading || !isOnline}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-3.5 px-4 text-xs font-bold shadow-sm transition-colors disabled:opacity-50 min-h-[48px] cursor-pointer"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : phoneMode === 'register' ? (
                        <UserPlus className="h-4 w-4" />
                      ) : (
                        <Lock className="h-4 w-4" />
                      )}
                      <span>
                        {phoneMode === 'register'
                          ? 'إنشاء حساب برقم الهاتف وكلمة المرور'
                          : 'دخول برقم الهاتف وكلمة المرور'}
                      </span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handlePasswordRecoverySubmit} className="space-y-3.5">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        الاستعادة الآمنة لكلمة المرور (بدون رسائل SMS):
                      </div>
                      <p>
                        حمايةً لحسابك، لا نسمح بتغيير كلمة المرور بمجرد كتابة الاسم ورقم الهاتف. إذا كان حسابك مفتوحاً على جهازك يمكنك تغيير كلمة المرور من{' '}
                        <strong>الملف الشخصي</strong>، أو أدخل بريداً إلكترونياً حقيقياً مسجلاً لإرسال رابط إعادة التعيين عبر Firebase:
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        البريد الإلكتروني للاستعادة
                      </label>
                      <div className="relative">
                        <Mail className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                        <input
                          type="email"
                          dir="ltr"
                          required
                          placeholder="name@example.com"
                          value={recoveryEmailInput}
                          onChange={(e) => setRecoveryEmailInput(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={loading || !isOnline}
                      className="w-full flex items-center justify-center gap-2 rounded-xl border border-teal-700 dark:border-teal-500 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 py-3 px-4 text-xs font-bold transition-colors disabled:opacity-50 min-h-[46px] cursor-pointer"
                    >
                      {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <LifeBuoy className="h-4 w-4" />
                      )}
                      <span>إرسال رابط الاستعادة الآمن</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <span>
                  رقم هاتف واحد = حساب واحد فقط في كامل التطبيق؛ يمنع النظام تكرار الرقم بين حساب Google وحساب الهاتف وكلمة المرور.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <span>
                  بعد دخولك الأول يُحفظ حسابك على الجهاز لتواصل العمل حتى عند انقطاع الإنترنت.
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Visual Aden Transit Showcase Column */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="relative flex-1 min-h-[320px] lg:min-h-[540px] rounded-3xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-teal-950">
            {!heroImgError ? (
              <img
                src={adenHeroImg}
                alt="حركة النقل والمواصلات على ساحل مدينة عدن"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="w-full h-full lg:h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-teal-900 via-teal-950 to-slate-900" />
            )}

            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/45 to-slate-950/10 flex flex-col justify-end p-6 sm:p-8">
              <div className="max-w-xl">
                <div className="text-xs font-semibold text-amber-300">
                  التواهي · المعلا · كريتر · الشيخ عثمان · المنصورة · خور مكسر
                </div>
                <h2 className="mt-2.5 text-xl sm:text-3xl font-extrabold text-white leading-snug">
                  تنقل أسرع وأكثر أماناً في جميع مديريات عدن
                </h2>
                <p className="mt-2.5 text-sm text-slate-200 leading-relaxed">
                  منصة موحدة تربط الركاب بسائقي الباصات والمركبات المعتمدين بتسعيرة واضحة، محادثة فورية، تتبع مباشر، وعمل متواصل دون إنترنت.
                </p>
              </div>
            </div>
          </div>

          <PWAInstallButton variant="card" />
        </section>
      </main>
    </div>
  );
};
