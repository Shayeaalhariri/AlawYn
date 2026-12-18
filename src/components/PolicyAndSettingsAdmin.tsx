import React, { useEffect, useState } from 'react';
import { FileText, Loader2, Save, Settings } from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_USAGE_POLICY,
  fetchAppSettings,
  fetchPolicy,
  saveAppSettings,
  savePolicy,
} from '../services/userService';
import type { AppSettings, PolicyDocument, UserProfile } from '../types';

interface PolicyAndSettingsAdminProps {
  currentUser: UserProfile;
  isOnline: boolean;
  onPolicyUpdated: (policy: PolicyDocument) => void;
}

export const PolicyAndSettingsAdmin: React.FC<PolicyAndSettingsAdminProps> = ({
  currentUser,
  isOnline,
  onPolicyUpdated,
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

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [p, s] = await Promise.all([
          fetchPolicy('usage_policy'),
          isSuperAdmin ? fetchAppSettings() : Promise.resolve(DEFAULT_APP_SETTINGS),
        ]);
        if (mounted) {
          setPolicy(p);
          setSettings(s);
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
        supportPhone: settings.supportPhone,
      });
      setSettings(saved);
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
    </div>
  );
};
