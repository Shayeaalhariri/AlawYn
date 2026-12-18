import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  adminUpdateUser,
  deleteUserAccount,
  fetchAllUsers,
  fetchModerators,
  removeModerator,
  upsertModerator,
} from '../services/userService';
import {
  MODERATOR_PERMISSIONS_CATALOG,
  type ModeratorPermission,
  type ModeratorRecord,
  ROLE_LABELS,
  STATUS_LABELS,
  type UserProfile,
  type UserRole,
  type UserStatus,
} from '../types';

interface AdminUserManagementProps {
  currentUser: UserProfile;
  isOnline: boolean;
  initialTab?: 'users' | 'moderators';
}

export const AdminUserManagement: React.FC<AdminUserManagementProps> = ({
  currentUser,
  isOnline,
  initialTab = 'users',
}) => {
  const isSuperAdmin = currentUser.role === 'super_admin';
  const [activeTab, setActiveTab] = useState<'users' | 'moderators'>(initialTab);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [moderators, setModerators] = useState<ModeratorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');

  // Edit / Suspend Modal state
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editForm, setEditForm] = useState({
    fullName: '',
    phone: '',
    address: '',
    role: 'passenger' as UserRole,
    status: 'active' as UserStatus,
    suspendedUntil: '',
    suspensionReason: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Moderator Permission Modal state
  const [modModalUser, setModModalUser] = useState<UserProfile | null>(null);
  const [modPermissions, setModPermissions] = useState<ModeratorPermission[]>([]);
  const [modStatus, setModStatus] = useState<'active' | 'suspended_temp' | 'suspended_perm'>('active');
  const [modSuspendedUntil, setModSuspendedUntil] = useState('');
  const [savingMod, setSavingMod] = useState(false);

  // Delete confirmation state
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserProfile | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [usersList, modsList] = await Promise.all([
        fetchAllUsers(),
        isSuperAdmin && isOnline ? fetchModerators() : Promise.resolve([]),
      ]);
      setUsers(usersList);
      setModerators(modsList);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل قائمة المستخدمين.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, isOnline]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const q = searchTerm.trim().toLowerCase();
      const matchesQuery =
        !q ||
        u.fullName.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q);
      const matchesRole = roleFilter === 'all' || u.role === roleFilter;
      const matchesStatus = statusFilter === 'all' || u.status === statusFilter;
      return matchesQuery && matchesRole && matchesStatus;
    });
  }, [users, searchTerm, roleFilter, statusFilter]);

  const stats = useMemo(() => {
    return {
      total: users.length,
      active: users.filter((u) => u.status === 'active').length,
      moderators: users.filter((u) => u.role === 'moderator').length,
      suspended: users.filter(
        (u) => u.status === 'suspended_temp' || u.status === 'suspended_perm'
      ).length,
    };
  }, [users]);

  const openEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditForm({
      fullName: u.fullName,
      phone: u.phone,
      address: u.address,
      role: u.role,
      status: u.status,
      suspendedUntil: u.suspendedUntil || '',
      suspensionReason: u.suspensionReason || '',
    });
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !isOnline) return;
    setSavingEdit(true);
    setErrorMsg(null);
    try {
      const updated = await adminUpdateUser(currentUser, editingUser, editForm);
      setUsers((prev) => prev.map((u) => (u.uid === updated.uid ? updated : u)));
      setEditingUser(null);
      setSuccessMsg(`تم تحديث بيانات ${updated.fullName} وتسجيل العملية في سجل التدقيق.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setSavingEdit(false);
    }
  };

  const openModeratorModal = (u: UserProfile) => {
    const existingMod = moderators.find((m) => m.uid === u.uid);
    setModModalUser(u);
    setModPermissions(existingMod?.permissions ?? ['manage_users', 'review_complaints']);
    setModStatus(existingMod?.status ?? 'active');
    setModSuspendedUntil(existingMod?.suspendedUntil ?? '');
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const togglePermission = (perm: ModeratorPermission) => {
    setModPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleSaveModerator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modModalUser || !isOnline) return;
    setSavingMod(true);
    setErrorMsg(null);
    try {
      const saved = await upsertModerator(
        currentUser,
        modModalUser,
        modPermissions,
        modStatus,
        modSuspendedUntil
      );
      setModerators((prev) => {
        const idx = prev.findIndex((m) => m.uid === saved.uid);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [saved, ...prev];
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === saved.uid ? { ...u, role: 'moderator', status: saved.status } : u
        )
      );
      setModModalUser(null);
      setSuccessMsg(`تم حفظ صلاحيات المشرف ${saved.fullName} بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ صلاحيات المشرف.');
    } finally {
      setSavingMod(false);
    }
  };

  const handleRemoveModerator = async (mod: ModeratorRecord) => {
    if (!isOnline) return;
    setErrorMsg(null);
    try {
      await removeModerator(currentUser, mod);
      setModerators((prev) => prev.filter((m) => m.uid !== mod.uid));
      setUsers((prev) =>
        prev.map((u) => (u.uid === mod.uid ? { ...u, role: 'passenger', status: 'active' } : u))
      );
      setSuccessMsg(`تم إزالة صلاحيات الإشراف عن ${mod.fullName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف المشرف.');
    }
  };

  const handleDeleteUser = async () => {
    if (!confirmDeleteUser || !isOnline) return;
    try {
      await deleteUserAccount(currentUser, confirmDeleteUser);
      setUsers((prev) => prev.filter((u) => u.uid !== confirmDeleteUser.uid));
      setModerators((prev) => prev.filter((m) => m.uid !== confirmDeleteUser.uid));
      setSuccessMsg(`تم حذف حساب ${confirmDeleteUser.fullName} نهائياً.`);
      setConfirmDeleteUser(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الحساب.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي المستخدمين</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white font-mono-tabular">
            {stats.total.toLocaleString('en-US')}
          </div>
        </div>
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">الحسابات النشطة</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-tabular">
            {stats.active.toLocaleString('en-US')}
          </div>
        </div>
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">المشرفون المعينون</div>
          <div className="mt-1 text-2xl font-extrabold text-teal-800 dark:text-teal-400 font-mono-tabular">
            {stats.moderators.toLocaleString('en-US')}
          </div>
        </div>
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">الحسابات الموقوفة</div>
          <div className="mt-1 text-2xl font-extrabold text-rose-700 dark:text-rose-400 font-mono-tabular">
            {stats.suspended.toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {isSuperAdmin ? (
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-2xl">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              جميع المستخدمين ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('moderators')}
              className={`min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                activeTab === 'moderators'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              المشرفون والصلاحيات ({moderators.length})
            </button>
          </div>
        ) : (
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            سجل المستخدمين المسجلين
          </h2>
        )}

        <button
          type="button"
          onClick={loadData}
          disabled={loading || !isOnline}
          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث القائمة</span>
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {successMsg}
        </div>
      )}

      {activeTab === 'users' ? (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Filters */}
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="ابحث بالاسم أو رقم الهاتف أو البريد..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-700"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="all">جميع الأدوار</option>
              <option value="passenger">راكب</option>
              <option value="driver">سائق</option>
              <option value="moderator">مشرف</option>
              <option value="super_admin">مسؤول رئيسي</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | UserStatus)}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="all">جميع الحالات</option>
              <option value="active">نشط</option>
              <option value="suspended_temp">موقوف مؤقتاً</option>
              <option value="suspended_perm">موقوف نهائياً</option>
            </select>
          </div>

          {/* Table */}
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">جاري تحميل المستخدمين...</div>
          ) : filteredUsers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              لا توجد نتائج مطابقة لمعايير البحث.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-bold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">المستخدم</th>
                    <th className="py-3 px-4">الهاتف</th>
                    <th className="py-3 px-4">الدور</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredUsers.map((u) => {
                    const canManageTarget =
                      isSuperAdmin || (u.role !== 'super_admin' && u.role !== 'moderator');
                    return (
                      <tr
                        key={u.uid}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 dark:text-white">{u.fullName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                            {u.email && <span dir="ltr">{u.email}</span>}
                            {u.address && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{u.address}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-tabular text-xs" dir="ltr">
                          {u.phone}
                        </td>
                        <td className="py-3.5 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {ROLE_LABELS[u.role]}
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          <span
                            className={`font-bold ${
                              u.status === 'active'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : u.status === 'suspended_temp'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {STATUS_LABELS[u.status]}
                          </span>
                          {u.status === 'suspended_temp' && u.suspendedUntil && (
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              حتى {u.suspendedUntil}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5">
                            {canManageTarget && (
                              <button
                                type="button"
                                disabled={!isOnline}
                                onClick={() => openEditUser(u)}
                                title="تعديل أو إيقاف"
                                className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap transition-colors"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>تعديل / إيقاف</span>
                              </button>
                            )}
                            {isSuperAdmin && u.uid !== currentUser.uid && u.role !== 'super_admin' && (
                              <>
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={() => openModeratorModal(u)}
                                  title="تعيين كمشرف أو تعديل صلاحياته"
                                  className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-teal-700/25 bg-teal-50/70 dark:bg-teal-950/50 px-3 py-1.5 text-xs font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/60 disabled:opacity-40 whitespace-nowrap transition-colors"
                                >
                                  <Shield className="h-3.5 w-3.5" />
                                  <span>{u.role === 'moderator' ? 'الصلاحيات' : 'ترقية لمشرف'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!isOnline}
                                  onClick={() => setConfirmDeleteUser(u)}
                                  title="حذف الحساب"
                                  aria-label="حذف الحساب"
                                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-900/50 p-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-40 transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Moderators & Granular Permissions Tab */
        <div className="space-y-4">
          {moderators.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
              <Shield className="h-8 w-8 mx-auto text-slate-400" />
              <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-white">
                لا يوجد مشرفون معينون بعد
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                من تبويب «جميع المستخدمين»، اختر أي مستخدم مسجل واضغط «ترقية لمشرف» لتحديد صلاحياته المستقلة.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {moderators.map((mod) => (
                <div
                  key={mod.uid}
                  className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {mod.fullName}
                        </h3>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                          {mod.phone} {mod.email ? `· ${mod.email}` : ''}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold ${
                          mod.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {STATUS_LABELS[mod.status]}
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                        الصلاحيات الممنوحة ({mod.permissions.length}):
                      </div>
                      <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        {mod.permissions.length > 0
                          ? mod.permissions
                              .map(
                                (p) =>
                                  MODERATOR_PERMISSIONS_CATALOG.find((c) => c.code === p)?.label || p
                              )
                              .join(' · ')
                          : 'لا توجد صلاحيات مفعّلة'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => {
                        const userObj = users.find((u) => u.uid === mod.uid) || {
                          uid: mod.uid,
                          fullName: mod.fullName,
                          phone: mod.phone,
                          email: mod.email,
                          address: '',
                          role: 'moderator',
                          status: mod.status,
                          suspendedUntil: mod.suspendedUntil,
                          suspensionReason: '',
                          phoneVerified: true,
                          authProvider: 'google',
                          policyAcceptedVersion: 1,
                          policyAcceptedAt: '',
                        };
                        openModeratorModal(userObj);
                      }}
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
                    >
                      تعديل الصلاحيات / الإيقاف
                    </button>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => handleRemoveModerator(mod)}
                      className="min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-900/50 px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 whitespace-nowrap transition-colors"
                    >
                      إلغاء الإشراف
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Edit / Suspend User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto pb-safe">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3 sm:hidden" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                تعديل بيانات وحالة: {editingUser.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="إغلاق"
                className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUserEdit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الاسم الكامل
                </label>
                <input
                  type="text"
                  required
                  value={editForm.fullName}
                  onChange={(e) => setEditForm((f) => ({ ...f, fullName: e.target.value }))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    required
                    value={editForm.phone}
                    onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الدور
                  </label>
                  <select
                    value={editForm.role}
                    disabled={editingUser.role === 'super_admin'}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, role: e.target.value as UserRole }))
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-white disabled:opacity-60"
                  >
                    <option value="passenger">راكب</option>
                    <option value="driver">سائق</option>
                    {isSuperAdmin && <option value="moderator">مشرف</option>}
                    {editingUser.role === 'super_admin' && (
                      <option value="super_admin">مسؤول النظام الرئيسي</option>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  العنوان
                </label>
                <input
                  type="text"
                  value={editForm.address}
                  onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  حالة الحساب
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { val: 'active', label: 'نشط', icon: UserCheck },
                      { val: 'suspended_temp', label: 'إيقاف مؤقت', icon: UserX },
                      { val: 'suspended_perm', label: 'إيقاف نهائي', icon: UserX },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.val}
                        type="button"
                        disabled={editingUser.role === 'super_admin'}
                        onClick={() => setEditForm((f) => ({ ...f, status: item.val }))}
                        className={`min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-bold transition-colors whitespace-nowrap ${
                          editForm.status === item.val
                            ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {editForm.status === 'suspended_temp' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    تاريخ انتهاء الإيقاف المؤقت
                  </label>
                  <input
                    type="date"
                    required
                    value={editForm.suspendedUntil}
                    onChange={(e) => setEditForm((f) => ({ ...f, suspendedUntil: e.target.value }))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white font-mono-tabular"
                  />
                </div>
              )}

              {(editForm.status === 'suspended_temp' || editForm.status === 'suspended_perm') && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    سبب الإيقاف (يُحفظ في سجل التدقيق)
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={editForm.suspensionReason}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, suspensionReason: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[48px] flex-1 flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 text-sm font-bold disabled:opacity-50 transition-colors"
                >
                  {savingEdit && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>حفظ التعديلات</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Moderator Permissions Modal (Super Admin Only) */}
      {modModalUser && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto pb-safe">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3 sm:hidden" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  تخصيص صلاحيات المشرف: {modModalUser.fullName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  يُمنع المشرف برمجياً وعلى مستوى الخادم من تنفيذ أي عملية غير محددة هنا.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModModalUser(null)}
                aria-label="إغلاق"
                className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModerator} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {MODERATOR_PERMISSIONS_CATALOG.map((perm) => {
                  const checked = modPermissions.includes(perm.code);
                  return (
                    <label
                      key={perm.code}
                      className={`flex items-start gap-2.5 rounded-2xl border p-3 cursor-pointer transition-colors ${
                        checked
                          ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/50'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePermission(perm.code)}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700"
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {perm.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {perm.description}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    حالة المشرف
                  </label>
                  <select
                    value={modStatus}
                    onChange={(e) =>
                      setModStatus(e.target.value as 'active' | 'suspended_temp' | 'suspended_perm')
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="active">نشط</option>
                    <option value="suspended_temp">موقوف مؤقتاً</option>
                    <option value="suspended_perm">موقوف نهائياً</option>
                  </select>
                </div>
                {modStatus === 'suspended_temp' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      تاريخ انتهاء الإيقاف
                    </label>
                    <input
                      type="date"
                      required
                      value={modSuspendedUntil}
                      onChange={(e) => setModSuspendedUntil(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingMod}
                  className="min-h-[48px] flex-1 flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 text-sm font-bold disabled:opacity-50 transition-colors"
                >
                  {savingMod ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  <span>اعتماد الصلاحيات</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModModalUser(null)}
                  className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {confirmDeleteUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl pb-safe">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3 sm:hidden" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              تأكيد حذف الحساب
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              هل أنت متأكد من حذف حساب <strong>{confirmDeleteUser.fullName}</strong> نهائياً؟ سيتم تسجيل هذه العملية في سجل التدقيق.
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={handleDeleteUser}
                className="min-h-[48px] flex-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white py-2.5 text-sm font-bold transition-colors"
              >
                نعم، احذف الحساب
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteUser(null)}
                className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
