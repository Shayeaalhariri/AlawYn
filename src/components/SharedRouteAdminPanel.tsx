import React, { useMemo, useState } from 'react';
import { Ban, CheckCircle2, Eye, Loader2, ShieldAlert } from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import {
  cancelRouteWithReason,
  formatRoadEstimateAr,
} from '../services/sharedRouteService';
import type { UserProfile } from '../types';
import {
  SHARED_ROUTE_STATUS_LABELS,
  SHARED_ROUTE_STATUS_ORDER,
  type SharedRouteRecord,
  type SharedRouteStatus,
  TERMINAL_SHARED_ROUTE_STATUSES,
} from '../types/sharedRoute';

interface SharedRouteAdminPanelProps {
  routes: SharedRouteRecord[];
  currentUser: UserProfile;
  onInspectRoute: (route: SharedRouteRecord) => void;
}

export const SharedRouteAdminPanel: React.FC<SharedRouteAdminPanelProps> = ({
  routes,
  currentUser,
  onInspectRoute,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | SharedRouteStatus>('all');
  const [cancelTarget, setCancelTarget] = useState<SharedRouteRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stats = useMemo(() => {
    const active = routes.filter((r) => !TERMINAL_SHARED_ROUTE_STATUSES.includes(r.status)).length;
    const completed = routes.filter((r) => r.status === 'completed').length;
    const cancelled = routes.filter((r) => r.status === 'cancelled').length;
    const totalSeatsBooked = routes.reduce((acc, r) => acc + (r.bookedSeatsCount || 0), 0);
    return { total: routes.length, active, completed, cancelled, totalSeatsBooked };
  }, [routes]);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return routes;
    return routes.filter((r) => r.status === statusFilter);
  }, [routes, statusFilter]);

  const handleConfirmAdminCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await cancelRouteWithReason({
        route: cancelTarget,
        actor: currentUser,
        reason: cancelReason,
      });
      setFeedback(`تم إلغاء الرحلة "${cancelTarget.title}" وإشعار جميع المشاركين.`);
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إلغاء الرحلة.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'إجمالي الخطوط', value: stats.total },
          { label: 'نشطة الآن', value: stats.active },
          { label: 'مكتملة', value: stats.completed },
          { label: 'ملغاة', value: stats.cancelled },
          { label: 'إجمالي المقاعد المحجوزة', value: stats.totalSeatsBooked },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
          >
            <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</div>
            <div className="mt-1 text-lg font-extrabold font-mono-tabular text-slate-900 dark:text-white">
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | SharedRouteStatus)}
          className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-white"
        >
          <option value="all">جميع الحالات ({routes.length})</option>
          {SHARED_ROUTE_STATUS_ORDER.map((st) => (
            <option key={st} value={st}>
              {SHARED_ROUTE_STATUS_LABELS[st]}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-right text-xs min-w-[760px]">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-4 py-3 font-bold">الخط</th>
              <th className="px-3 py-3 font-bold">النوع</th>
              <th className="px-3 py-3 font-bold">السائق</th>
              <th className="px-3 py-3 font-bold">المقاعد</th>
              <th className="px-3 py-3 font-bold">المسافة بالطرق</th>
              <th className="px-3 py-3 font-bold">الحالة</th>
              <th className="px-4 py-3 font-bold text-left">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  لا توجد خطوط سير مطابقة.
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const canAdminCancel = !TERMINAL_SHARED_ROUTE_STATUSES.includes(r.status);
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                      {r.title}
                      {r.cancelReason && (
                        <div className="text-[11px] font-normal text-rose-600 dark:text-rose-400 mt-0.5">
                          سبب الإلغاء: {r.cancelReason}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {r.originMode === 'passenger_request' ? 'طلب راكب' : 'نشر سائق'}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {r.driverName || 'لم يُعيّن بعد'}
                    </td>
                    <td className="px-3 py-3 font-mono-tabular whitespace-nowrap">
                      {r.bookedSeatsCount} / {r.bookableSeatsCount}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatRoadEstimateAr(r.roadDistanceKm, r.estimatedDurationMin)}
                    </td>
                    <td className="px-3 py-3 font-semibold whitespace-nowrap text-teal-800 dark:text-teal-300">
                      {SHARED_ROUTE_STATUS_LABELS[r.status]}
                    </td>
                    <td className="px-4 py-3 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectRoute(r)}
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>عرض</span>
                        </button>
                        {canAdminCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelTarget(r);
                              setCancelReason('');
                            }}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>إلغاء</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {cancelTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !busy && setCancelTarget(null)}
        >
          <form
            onSubmit={handleConfirmAdminCancel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              إلغاء الرحلة إدارياً: {cancelTarget.title}
            </h3>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                سبب الإلغاء (إلزامي ويُرسل لجميع المشاركين)
              </span>
              <textarea
                required
                minLength={3}
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="اكتب سبب الإلغاء بوضوح..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-xs text-slate-900 dark:text-white"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setCancelTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={busy || cancelReason.trim().length < 3}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>تأكيد الإلغاء والإشعار</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
