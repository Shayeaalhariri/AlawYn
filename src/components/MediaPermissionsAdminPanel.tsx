import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  DEFAULT_MEDIA_POLICY,
  deleteMediaUserOverride,
  fetchAllMediaUserOverrides,
  fetchGlobalMediaPolicy,
  resolveEffectiveMediaPolicyClient,
  saveGlobalMediaPolicy,
  saveMediaUserOverride,
} from '../services/mediaPolicyService';
import { fetchAllUsers } from '../services/userService';
import {
  DRIVER_PERSONAL_PHOTO_EXEMPTION_NOTE_AR,
  MEDIA_OVERRIDE_MODE_LABELS,
  ROLE_LABELS,
  type MediaOverrideMode,
  type MediaPolicySettings,
  type MediaUserOverride,
  type UserProfile,
  type UserRole,
} from '../types';

interface MediaPermissionsAdminPanelProps {
  currentUser: UserProfile;
  isOnline: boolean;
}

const ORDERED_ROLES: UserRole[] = ['super_admin', 'moderator', 'driver', 'passenger'];
const OVERRIDE_MODES: MediaOverrideMode[] = ['inherit', 'allow', 'deny'];

function getEffectiveBadgeClass(allowed: boolean): string {
  return allowed
    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
    : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800';
}

export const MediaPermissionsAdminPanel: React.FC<MediaPermissionsAdminPanelProps> = ({
  currentUser,
  isOnline,
}) => {
  const [savedPolicy, setSavedPolicy] = useState<MediaPolicySettings>(DEFAULT_MEDIA_POLICY);
  const [draftPolicy, setDraftPolicy] = useState<MediaPolicySettings>(DEFAULT_MEDIA_POLICY);
  const [overrides, setOverrides] = useState<MediaUserOverride[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Per-user override form state
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserUid, setSelectedUserUid] = useState('');
  const [overrideUploadMode, setOverrideUploadMode] = useState<MediaOverrideMode>('inherit');
  const [overrideDownloadMode, setOverrideDownloadMode] = useState<MediaOverrideMode>('inherit');
  const [overrideNote, setOverrideNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [policyData, overridesData, usersData] = await Promise.all([
        fetchGlobalMediaPolicy(),
        fetchAllMediaUserOverrides(),
        fetchAllUsers(),
      ]);
      setSavedPolicy(policyData);
      setDraftPolicy(policyData);
      setOverrides(overridesData);
      setAllUsers(usersData);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل إعدادات صلاحيات الصور.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return allUsers.slice(0, 30);
    return allUsers
      .filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [allUsers, userSearch]);

  const selectedUser = useMemo(
    () => allUsers.find((u) => u.uid === selectedUserUid) || null,
    [allUsers, selectedUserUid]
  );

  const handleSelectUser = (uid: string) => {
    setSelectedUserUid(uid);
    const existing = overrides.find((o) => o.uid === uid);
    if (existing) {
      setOverrideUploadMode(existing.uploadMode);
      setOverrideDownloadMode(existing.downloadMode);
      setOverrideNote(existing.note || '');
    } else {
      setOverrideUploadMode('inherit');
      setOverrideDownloadMode('inherit');
      setOverrideNote('');
    }
  };

  const handleRoleModeChange = (
    role: UserRole,
    field: 'uploadMode' | 'downloadMode',
    mode: MediaOverrideMode
  ) => {
    setDraftPolicy((prev) => ({
      ...prev,
      rolePolicies: {
        ...prev.rolePolicies,
        [role]: {
          ...prev.rolePolicies[role],
          [field]: mode,
        },
      },
    }));
  };

  const handleSaveGlobalAndRoles = async () => {
    if (!isOnline) return;
    setSavingPolicy(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const saved = await saveGlobalMediaPolicy({
        actor: currentUser,
        next: {
          globalAllowUpload: draftPolicy.globalAllowUpload,
          globalAllowDownload: draftPolicy.globalAllowDownload,
          rolePolicies: draftPolicy.rolePolicies,
        },
        previous: savedPolicy,
      });
      setSavedPolicy(saved);
      setDraftPolicy(saved);
      setFeedback('تم حفظ صلاحيات رفع وتنزيل الصور على الخادم وقاعدة البيانات وتوثيق التغيير في سجل التدقيق.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ صلاحيات الصور.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !selectedUser) return;
    setSavingOverride(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const previous = overrides.find((o) => o.uid === selectedUser.uid) || null;
      const saved = await saveMediaUserOverride({
        actor: currentUser,
        target: {
          uid: selectedUser.uid,
          fullName: selectedUser.fullName,
          role: selectedUser.role,
        },
        uploadMode: overrideUploadMode,
        downloadMode: overrideDownloadMode,
        note: overrideNote,
        previous,
      });
      setOverrides((prev) => {
        const filtered = prev.filter((o) => o.uid !== saved.uid);
        return [...filtered, saved].sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
      });
      setFeedback(`تم حفظ الاستثناء الخاص بالمستخدم «${saved.fullName}» وتوثيقه في سجل التدقيق.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ استثناء المستخدم.');
    } finally {
      setSavingOverride(false);
    }
  };

  const handleDeleteOverride = async (item: MediaUserOverride) => {
    if (!isOnline) return;
    setDeletingUid(item.uid);
    setFeedback(null);
    setErrorMsg(null);
    try {
      await deleteMediaUserOverride({ actor: currentUser, existing: item });
      setOverrides((prev) => prev.filter((o) => o.uid !== item.uid));
      if (selectedUserUid === item.uid) {
        setOverrideUploadMode('inherit');
        setOverrideDownloadMode('inherit');
        setOverrideNote('');
      }
      setFeedback(`تم حذف الاستثناء الخاص بالمستخدم «${item.fullName}» وعاد لسياسة دوره الافتراضية.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الاستثناء.');
    } finally {
      setDeletingUid(null);
    }
  };

  if (currentUser.role !== 'super_admin') {
    return null;
  }

  return (
    <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              التحكم المركزي في رفع وتنزيل الصور
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              صلاحيات إدارية مُنفَّذة على الخادم وقاعدة البيانات مع توثيق فوري في سجل التدقيق.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading || !isOnline}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث السياسة</span>
        </button>
      </div>

      {/* Mandatory Permanent Exemption Notice */}
      <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 flex items-start gap-3 text-xs text-emerald-900 dark:text-emerald-200">
        <ShieldAlert className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-extrabold">استثناء دائم وإلزامي (محمي على الخادم وقواعد Firestore)</p>
          <p className="leading-relaxed">{DRIVER_PERSONAL_PHOTO_EXEMPTION_NOTE_AR}</p>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>جارٍ تحميل صلاحيات الصور...</span>
        </div>
      ) : (
        <>
          {/* Global ON/OFF Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              className={`rounded-2xl border p-4 flex items-center justify-between gap-4 transition-colors ${
                draftPolicy.globalAllowUpload
                  ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/40 dark:bg-emerald-950/20'
                  : 'border-rose-200 dark:border-rose-800/80 bg-rose-50/40 dark:bg-rose-950/20'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                  <Upload className="w-5 h-5 text-slate-700 dark:text-slate-200" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                    رفع الصور على مستوى النظام
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {draftPolicy.globalAllowUpload
                      ? 'مسموح حالياً برفع الصور الجديدة.'
                      : 'متوقف حالياً (باستثناء الصورة الشخصية للسائق الجديد).'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftPolicy.globalAllowUpload}
                onClick={() =>
                  setDraftPolicy((p) => ({ ...p, globalAllowUpload: !p.globalAllowUpload }))
                }
                className={`min-h-[44px] min-w-[78px] px-3 rounded-xl text-xs font-extrabold transition-colors shrink-0 ${
                  draftPolicy.globalAllowUpload
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                {draftPolicy.globalAllowUpload ? 'مفعّل' : 'موقوف'}
              </button>
            </div>

            <div
              className={`rounded-2xl border p-4 flex items-center justify-between gap-4 transition-colors ${
                draftPolicy.globalAllowDownload
                  ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/40 dark:bg-emerald-950/20'
                  : 'border-rose-200 dark:border-rose-800/80 bg-rose-50/40 dark:bg-rose-950/20'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                  <Download className="w-5 h-5 text-slate-700 dark:text-slate-200" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                    تنزيل وحفظ الصور إلى الجهاز
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {draftPolicy.globalAllowDownload
                      ? 'مسموح حالياً بتنزيل الصور وحفظها.'
                      : 'ممنوع حالياً مع استمرار عرض الصور داخل التطبيق.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftPolicy.globalAllowDownload}
                onClick={() =>
                  setDraftPolicy((p) => ({ ...p, globalAllowDownload: !p.globalAllowDownload }))
                }
                className={`min-h-[44px] min-w-[78px] px-3 rounded-xl text-xs font-extrabold transition-colors shrink-0 ${
                  draftPolicy.globalAllowDownload
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                {draftPolicy.globalAllowDownload ? 'مفعّل' : 'موقوف'}
              </button>
            </div>
          </div>

          {/* Per-Role Policy Table */}
          <div className="space-y-3">
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                تخصيص الصلاحيات حسب الأدوار
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                اختر «افتراضي (وراثة)» لتطبيق المفتاح العام، أو حدّد «مسموح / ممنوع» لكل دور بشكل مستقل.
              </p>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4 font-bold">الدور</th>
                    <th className="py-3 px-4 font-bold">رفع الصور</th>
                    <th className="py-3 px-4 font-bold">تنزيل/حفظ الصور</th>
                    <th className="py-3 px-4 font-bold">النتيجة الفعلية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ORDERED_ROLES.map((role) => {
                    const rp = draftPolicy.rolePolicies[role];
                    const eff = resolveEffectiveMediaPolicyClient({
                      role,
                      globalPolicy: draftPolicy,
                      userOverride: null,
                    });
                    return (
                      <tr key={role} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {ROLE_LABELS[role]}
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={rp.uploadMode}
                            onChange={(e) =>
                              handleRoleModeChange(role, 'uploadMode', e.target.value as MediaOverrideMode)
                            }
                            className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                          >
                            {OVERRIDE_MODES.map((m) => (
                              <option key={m} value={m}>
                                {MEDIA_OVERRIDE_MODE_LABELS[m]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={rp.downloadMode}
                            onChange={(e) =>
                              handleRoleModeChange(role, 'downloadMode', e.target.value as MediaOverrideMode)
                            }
                            className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
                          >
                            {OVERRIDE_MODES.map((m) => (
                              <option key={m} value={m}>
                                {MEDIA_OVERRIDE_MODE_LABELS[m]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1.5">
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-lg border font-bold ${getEffectiveBadgeClass(
                                eff.allowUpload
                              )}`}
                            >
                              الرفع: {eff.allowUpload ? 'مسموح' : 'موقوف'}
                            </span>
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-lg border font-bold ${getEffectiveBadgeClass(
                                eff.allowDownload
                              )}`}
                            >
                              التنزيل: {eff.allowDownload ? 'مسموح' : 'موقوف'}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={handleSaveGlobalAndRoles}
              disabled={savingPolicy || !isOnline}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 text-sm font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              {savingPolicy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>حفظ السياسة العامة والأدوار</span>
            </button>
          </div>

          {/* Per-User Overrides */}
          <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex items-center gap-2.5">
              <UserCheck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  استثناءات مخصّصة حسب المستخدم
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تتجاوز صلاحية المستخدم الفردي إعدادات الدور والنظام العام (عدا استثناء صورة السائق الشخصية الإلزامي).
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSaveOverride}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    بحث عن مستخدم (الاسم أو الهاتف)
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="ابحث بالاسم أو الرقم..."
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    اختر المستخدم
                  </label>
                  <select
                    value={selectedUserUid}
                    onChange={(e) => handleSelectUser(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- اختر حساباً --</option>
                    {filteredUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.fullName} — {ROLE_LABELS[u.role]} ({u.phone})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    صلاحية رفع الصور للمستخدم
                  </label>
                  <select
                    value={overrideUploadMode}
                    onChange={(e) => setOverrideUploadMode(e.target.value as MediaOverrideMode)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  >
                    {OVERRIDE_MODES.map((m) => (
                      <option key={m} value={m}>
                        {MEDIA_OVERRIDE_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    صلاحية تنزيل الصور للمستخدم
                  </label>
                  <select
                    value={overrideDownloadMode}
                    onChange={(e) => setOverrideDownloadMode(e.target.value as MediaOverrideMode)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  >
                    {OVERRIDE_MODES.map((m) => (
                      <option key={m} value={m}>
                        {MEDIA_OVERRIDE_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    ملاحظة إدارية (اختياري)
                  </label>
                  <input
                    type="text"
                    maxLength={250}
                    value={overrideNote}
                    onChange={(e) => setOverrideNote(e.target.value)}
                    placeholder="سبب الاستثناء..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingOverride || !selectedUserUid || !isOnline}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
              >
                {savingOverride ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>حفظ استثناء المستخدم</span>
              </button>
            </form>

            {overrides.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                لا توجد استثناءات فردية حالياً؛ تُطبّق إعدادات النظام العام والأدوار على الجميع.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2.5 px-4 font-bold">المستخدم</th>
                      <th className="py-2.5 px-4 font-bold">الدور</th>
                      <th className="py-2.5 px-4 font-bold">الرفع</th>
                      <th className="py-2.5 px-4 font-bold">التنزيل</th>
                      <th className="py-2.5 px-4 font-bold">ملاحظة</th>
                      <th className="py-2.5 px-4 font-bold">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {overrides.map((item) => (
                      <tr key={item.uid}>
                        <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {item.fullName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {ROLE_LABELS[item.role]}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {MEDIA_OVERRIDE_MODE_LABELS[item.uploadMode]}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {MEDIA_OVERRIDE_MODE_LABELS[item.downloadMode]}
                        </td>
                        <td className="py-2.5 px-4 max-w-[200px] truncate text-slate-500 dark:text-slate-400">
                          {item.note || '—'}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSelectUser(item.uid)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              تعديل
                            </button>
                            <button
                              type="button"
                              disabled={deletingUid === item.uid || !isOnline}
                              onClick={() => handleDeleteOverride(item)}
                              className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              {deletingUid === item.uid ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              <span>حذف</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
