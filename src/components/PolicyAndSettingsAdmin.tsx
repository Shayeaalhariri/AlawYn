import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cloud, FileText, FlaskConical, Loader2, Save, Settings, XCircle } from 'lucide-react';
import {
  fetchMediaStorageStatus,
  runB2SelfTest,
  type B2SelfTestResult,
  type MediaStorageStatus,
} from '../services/b2MediaService';
import { isR2Configured } from '../services/r2MediaService';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_USAGE_POLICY,
  fetchAppSettings,
  fetchPolicy,
  saveAppSettings,
  savePolicy,
} from '../services/userService';
import type { AppSettings, PolicyDocument, UserProfile } from '../types';
import { DatabaseStorageMonitorPanel } from './DatabaseStorageMonitorPanel';
import { MediaPermissionsAdminPanel } from './MediaPermissionsAdminPanel';
import { SyncStatusBar } from './SyncStatusBar';

interface PolicyAndSettingsAdminProps {
  currentUser: UserProfile;
  isOnline: boolean;
  pendingCount?: number;
  lastSyncAt?: string | null;
  isSyncing?: boolean;
  onManualSync?: () => void;
  onPolicyUpdated: (policy: PolicyDocument) => void;
  onSettingsUpdated?: (settings: AppSettings) => void;
}

export const PolicyAndSettingsAdmin: React.FC<PolicyAndSettingsAdminProps> = ({
  currentUser,
  isOnline,
  pendingCount = 0,
  lastSyncAt = null,
  isSyncing = false,
  onManualSync,
  onPolicyUpdated,
  onSettingsUpdated,
}) => {
  const isSuperAdmin = currentUser.role === 'super_admin';
  const [policy, setPolicy] = useState<PolicyDocument>(DEFAULT_USAGE_POLICY);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [bumpVersion, setBumpVersion] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mediaStatus, setMediaStatus] = useState<MediaStorageStatus | null>(null);
  const [testingB2, setTestingB2] = useState(false);
  const [b2TestResult, setB2TestResult] = useState<B2SelfTestResult | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [p, s, m] = await Promise.all([
          fetchPolicy('usage_policy'),
          isSuperAdmin ? fetchAppSettings() : Promise.resolve(DEFAULT_APP_SETTINGS),
          isSuperAdmin ? fetchMediaStorageStatus(true) : Promise.resolve(null),
        ]);
        if (mounted) {
          setPolicy(p);
          setSettings(s);
          setMediaStatus(m);
        }
      } catch (err) {
        if (mounted) {
          setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل الإعدادات.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [isSuperAdmin]);

  const handleRunB2Test = async () => {
    setTestingB2(true);
    setB2TestResult(null);
    setErrorMsg(null);
    try {
      const result = await runB2SelfTest();
      setB2TestResult(result);
      const refreshed = await fetchMediaStorageStatus(true);
      setMediaStatus(refreshed);
    } catch (err) {
      setB2TestResult({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ اختبار Backblaze B2.',
        steps: [],
      });
    } finally {
      setTestingB2(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setSavingPolicy(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const nextVersion = bumpVersion ? policy.version + 1 : policy.version;
      const saved = await savePolicy(currentUser, {
        id: 'usage_policy',
        title: policy.title,
        content: policy.content,
        version: nextVersion,
      });
      setPolicy(saved);
      onPolicyUpdated(saved);
      setFeedback(`تم حفظ سياسة الاستخدام (الإصدار v${saved.version}) بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ السياسة.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !isSuperAdmin) return;
    setSavingSettings(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const saved = await saveAppSettings(currentUser, {
        cityDefault: settings.cityDefault,
        allowDriverSelfRegister: settings.allowDriverSelfRegister,
        maintenanceMode: settings.maintenanceMode,
        showPricesPublicly: Boolean(settings.showPricesPublicly),
        supportPhone: settings.supportPhone,
      });
      setSettings(saved);
      onSettingsUpdated?.(saved);
      setFeedback('تم حفظ إعدادات التطبيق العامة وتحديث سجل التدقيق.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.');
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">جاري تحميل السياسة والإعدادات...</div>
    );
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Policy Editor */}
      <form
        onSubmit={handleSavePolicy}
        className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              سياسة الاستخدام والشروط
            </h2>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            الإصدار الحالي: v{policy.version}
          </span>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
            عنوان السياسة
          </label>
          <input
            type="text"
            required
            value={policy.title}
            onChange={(e) => setPolicy((p) => ({ ...p, title: e.target.value }))}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
            نص الشروط والأحكام
          </label>
          <textarea
            rows={10}
            required
            value={policy.content}
            onChange={(e) => setPolicy((p) => ({ ...p, content: e.target.value }))}
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white leading-relaxed"
          />
        </div>

        <label className="flex items-center gap-2.5 min-h-[44px] text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={bumpVersion}
            onChange={(e) => setBumpVersion(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
          <span>إصدار نسخة جديدة (v{policy.version + 1}) وإلزام المستخدمين بالموافقة المحدثة</span>
        </label>

        <button
          type="submit"
          disabled={savingPolicy || !isOnline}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 text-sm font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
        >
          {savingPolicy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>حفظ سياسة الاستخدام</span>
        </button>
      </form>

      {/* Global App Settings (Super Admin Only) */}
      {isSuperAdmin && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <Settings className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              إعدادات التطبيق العامة
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                المدينة الافتراضية التشغيلية
              </label>
              <input
                type="text"
                required
                value={settings.cityDefault}
                onChange={(e) => setSettings((s) => ({ ...s, cityDefault: e.target.value }))}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                هاتف الدعم الفني والشكاوى
              </label>
              <input
                type="tel"
                dir="ltr"
                value={settings.supportPhone}
                onChange={(e) => setSettings((s) => ({ ...s, supportPhone: e.target.value }))}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white font-mono-tabular"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-2">
            <label className="flex items-center gap-2.5 min-h-[44px] text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.allowDriverSelfRegister}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, allowDriverSelfRegister: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>السماح بالتسجيل الذاتي للسائقين («انضم إلينا كسائق باص»)</span>
            </label>

            <label className="flex items-center gap-2.5 min-h-[44px] text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.maintenanceMode}
                onChange={(e) => setSettings((s) => ({ ...s, maintenanceMode: e.target.checked }))}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>تفعيل وضع الصيانة المؤقت</span>
            </label>

            <label className="flex items-center gap-2.5 min-h-[44px] text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.showPricesPublicly)}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, showPricesPublicly: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>
                إظهار الأسعار للركاب وفي العرض العام (موقوف مؤقتاً: يظهر «يُحدد السعر عبر السائق»)
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={savingSettings || !isOnline}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 text-sm font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            {savingSettings ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>حفظ الإعدادات العامة</span>
          </button>
        </form>
      )}

      {isSuperAdmin && <MediaPermissionsAdminPanel currentUser={currentUser} isOnline={isOnline} />}

      {isSuperAdmin && <DatabaseStorageMonitorPanel isOnline={isOnline} />}

      {isSuperAdmin && onManualSync && (
        <SyncStatusBar
          isOnline={isOnline}
          pendingCount={pendingCount}
          lastSyncAt={lastSyncAt}
          isSyncing={isSyncing}
          onManualSync={onManualSync}
        />
      )}

      {isSuperAdmin && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  تخزين الصور والمرفقات (Backblaze B2 / Cloudflare R2)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  الروابط المؤقتة صالحة لمدة 5 دقائق وتُصدر فقط بعد التحقق من صلاحيات Firebase.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={testingB2 || !isOnline}
              onClick={handleRunB2Test}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/40 px-4 py-2 text-xs font-bold text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap"
            >
              {testingB2 ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FlaskConical className="h-4 w-4" />
              )}
              <span>{testingB2 ? 'جارٍ الاختبار...' : 'اختبار Backblaze B2'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-1">
              <p className="text-slate-500 dark:text-slate-400">Backblaze B2 (الإعدادات)</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {mediaStatus?.b2Configured ? 'مضبوطة على الخادم' : 'غير مضبوطة بعد'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-1">
              <p className="text-slate-500 dark:text-slate-400">تفعيل الإنتاج (B2_ENABLED)</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {mediaStatus?.b2Enabled ? 'مفعّل للإنتاج' : 'معطّل (قيد الاختبار)'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-1">
              <p className="text-slate-500 dark:text-slate-400">Cloudflare R2 (الربط السابق)</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {isR2Configured() ? 'مضبوط ومتاح' : 'محفوظ كخيار احتياطي'}
              </p>
            </div>
          </div>

          {b2TestResult && (
            <div
              className={`rounded-2xl border p-4 space-y-2 text-xs ${
                b2TestResult.ok
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                  : 'border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
              }`}
            >
              <p className="font-bold">
                {b2TestResult.ok
                  ? 'نجح اختبار التخزين والاسترجاع والاستبدال والحذف في Backblaze B2.'
                  : b2TestResult.error || 'تعذر إتمام اختبار Backblaze B2.'}
              </p>
              {b2TestResult.steps.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {b2TestResult.steps.map((step, i) => (
                    <li key={`${step.name}-${i}`} className="flex items-start gap-2">
                      {step.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <span>{step.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
