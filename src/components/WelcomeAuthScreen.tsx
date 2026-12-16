import React, { useState } from 'react';
import { signInAnonymously, signInWithPopup } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  CloudOff,
  Copy,
  ExternalLink,
  Loader2,
  Moon,
  Phone,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { auth, formatFirebaseAuthErrorAr, googleProvider } from '../lib/firebase';
import { createUserProfile, normalizePhoneNumber } from '../services/userService';
import { saveOfflineSession } from '../lib/offlineDb';
import type { UserProfile } from '../types';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface WelcomeAuthScreenProps {
  isOnline: boolean;
  offlineSessionProfile: UserProfile | null;
  offlineSavedAt: string | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onEnterOfflineSession: () => void;
  onDirectLoginSuccess: (profile: UserProfile) => void;
}

export const WelcomeAuthScreen: React.FC<WelcomeAuthScreenProps> = ({
  isOnline,
  offlineSessionProfile,
  offlineSavedAt,
  theme,
  onToggleTheme,
  onEnterOfflineSession,
  onDirectLoginSuccess,
}) => {
  const [phoneInput, setPhoneInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);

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
      setErrorMsg('تسجيل الدخول الأول عبر Google يتطلب اتصالاً بالإنترنت.');
      return;
    }
    setErrorMsg(null);
    setUnauthorizedDomain(null);
    setPopupBlocked(false);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const details = formatFirebaseAuthErrorAr(err);
      setErrorMsg(details.message);
      if (details.unauthorizedDomain) {
        setUnauthorizedDomain(details.unauthorizedDomain);
      }
      if (details.popupBlocked) {
        setPopupBlocked(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneDirectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = phoneInput.trim();
    if (!raw) {
      setErrorMsg('يرجى إدخال رقم هاتفك.');
      return;
    }

    const normalizedPhone = normalizePhoneNumber(raw);
    if (!/^\+[0-9]{8,15}$/.test(normalizedPhone)) {
      setErrorMsg('أدخل رقم هاتف صحيح (مثال: 771234567 أو +967771234567).');
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const fullName = nameInput.trim() || `مستخدم (${raw})`;
    const digitsOnly = normalizedPhone.replace(/^\+/, '');

    let uid = `phone_${digitsOnly}`;

    try {
      // Attempt anonymous Firebase sign in in background
      try {
        const cred = await signInAnonymously(auth);
        if (cred?.user?.uid) {
          uid = cred.user.uid;
        }
      } catch (authErr) {
        console.warn('Anonymous auth unavailable in this project, using direct phone identity:', authErr);
      }

      // Build complete user profile
      const userProfile: UserProfile = {
        uid,
        fullName,
        phone: normalizedPhone,
        email: '',
        address: '',
        role: 'passenger',
        status: 'active',
        suspendedUntil: '',
        suspensionReason: '',
        phoneVerified: true,
        authProvider: 'phone',
        policyAcceptedVersion: 1,
        policyAcceptedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Persist locally in IndexedDB only (avoid plaintext PII in localStorage)
      await saveOfflineSession(userProfile, null).catch(() => {});
      try {
        localStorage.removeItem('alawayn_user_session');
      } catch {
        // Ignore private browsing errors
      }

      // Attempt background Firestore sync
      createUserProfile({
        uid,
        fullName,
        phone: normalizedPhone,
        email: '',
        address: '',
        authProvider: 'phone',
        phoneVerified: true,
      }).catch((err) => {
        console.warn('Background Firestore registration deferred:', err);
      });

      // Immediately log the user in and enter the app!
      onDirectLoginSuccess(userProfile);
    } catch (err: unknown) {
      console.error('Error during phone direct sign in:', err);
      setErrorMsg(
        err instanceof Error ? err.message : 'تعذر تسجيل الدخول برقم الهاتف. حاول مرة أخرى.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <PWAInstallButton variant="compact" />
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Right/Primary Auth Column */}
        <section className="lg:col-span-5 flex flex-col justify-center">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
            <div className="mb-6">
              <BrandLogo size="lg" showSubtitle />
              <h1 className="mt-5 text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white leading-snug">
                مرحباً بك في برنامج على وين
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                سجّل دخولك للوصول إلى شبكة الباصات والمركبات داخل مدينة عدن، متابعة خطوط السير، وحجز المشاوير بسهولة.
              </p>
            </div>

            {/* Offline saved session entry */}
            {offlineSessionProfile && (
              <div className="mb-5 rounded-xl border border-teal-300/60 dark:border-teal-700/60 bg-teal-50/80 dark:bg-teal-950/40 p-4">
                <div className="flex items-start gap-3">
                  <UserIcon className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      متابعة بحسابك السابق
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      حساب: <strong>{offlineSessionProfile.fullName}</strong> ({offlineSessionProfile.phone})
                    </p>
                    <button
                      type="button"
                      onClick={onEnterOfflineSession}
                      className="mt-3 w-full rounded-xl bg-teal-700 hover:bg-teal-800 text-white py-2.5 px-4 text-xs font-bold transition-colors min-h-[42px]"
                    >
                      متابعة الدخول ({offlineSessionProfile.fullName})
                    </button>
                  </div>
                </div>
              </div>
            )}

            {!isOnline && !offlineSessionProfile && (
              <div className="mb-5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
                <CloudOff className="h-4 w-4 shrink-0" />
                <span>أنت تعمل دون اتصال بالإنترنت حالياً. يمكنك إدخال رقم هاتفك والدخول مباشرة.</span>
              </div>
            )}

            {errorMsg && (
              <div className="mb-5 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 leading-relaxed space-y-2.5">
                <div>{errorMsg}</div>
                {unauthorizedDomain && (
                  <div className="rounded-lg bg-white/80 dark:bg-slate-900/80 border border-rose-200 dark:border-rose-800 p-2.5 space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
                    <div>
                      أضف هذا النطاق في <strong>Firebase Console ← Authentication ← Settings ← Authorized domains</strong>:
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <code dir="ltr" className="font-mono-tabular text-[11px] text-slate-900 dark:text-white break-all">
                        {unauthorizedDomain}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyDomain(unauthorizedDomain)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      >
                        {copiedDomain ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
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
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-800 hover:bg-teal-900 text-white px-3 py-1.5 text-[11px] font-bold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>فتح التطبيق في تبويب مستقل لتسجيل الدخول</span>
                  </a>
                )}
              </div>
            )}

            {/* Primary Direct Phone Login Form */}
            <form onSubmit={handlePhoneDirectSubmit} className="space-y-4">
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
                    placeholder="771234567"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  الاسم الكامل (اختياري)
                </label>
                <div className="relative">
                  <UserIcon className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
                  <input
                    type="text"
                    placeholder="مثال: أحمد محمد"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-700"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-800 hover:bg-teal-900 active:scale-[0.99] text-white py-3.5 px-4 text-sm font-bold shadow-sm transition-all disabled:opacity-50 min-h-[48px] cursor-pointer"
              >
                {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Phone className="h-4 w-4" />}
                <span>دخول مباشر إلى التطبيق</span>
              </button>
            </form>

            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200 dark:border-slate-800" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-white dark:bg-slate-900 px-3 text-slate-400">أو</span>
              </div>
            </div>

            {/* Alternative Google Sign In */}
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading || !isOnline}
              className="w-full flex items-center justify-center gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-white py-3 px-4 text-xs font-bold transition-colors disabled:opacity-50 min-h-[44px]"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
              <span>تسجيل الدخول بواسطة Google</span>
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>دخول فوري ومباشر دون الحاجة لرموز تحقق أو رسائل SMS أو واتساب.</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>يتم حفظ رقم هاتفك مباشرة والانتقال بك إلى الصفحة الرئيسية فوراً.</span>
              </div>
            </div>
          </div>
        </section>

        {/* Left/Visual Aden Transit Showcase Column */}
        <section className="lg:col-span-7 flex flex-col">
          <div className="relative flex-1 min-h-[320px] lg:min-h-[520px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-teal-950">
            {!heroImgError ? (
              <img
                src="/src/assets/images/aden_transit_hero_1797395134091.jpg"
                alt="حركة النقل والمواصلات على ساحل مدينة عدن"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-teal-900 via-teal-950 to-slate-900" />
            )}

            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent flex flex-col justify-end p-6 sm:p-8">
              <div className="max-w-xl">
                <div className="text-xs font-semibold text-amber-300">
                  عدن · التواهي · المعلا · كريتر · الشيخ عثمان · المنصورة · خور مكسر
                </div>
                <h2 className="mt-2 text-xl sm:text-2xl font-extrabold text-white leading-snug">
                  تنقل أسرع وأكثر أماناً في جميع مديريات عدن
                </h2>
                <p className="mt-2 text-sm text-slate-200 leading-relaxed">
                  منصة موحدة تربط الركاب بسائقي الباصات والمركبات المعتمدين بتسعيرة واضحة، تتبع مباشر عند الاتصال، ودعم للعمل دون إنترنت.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <PWAInstallButton variant="card" />
          </div>
        </section>
      </main>
    </div>
  );
};
