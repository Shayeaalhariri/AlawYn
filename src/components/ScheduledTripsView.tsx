import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  Navigation,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { usePriceVisibility } from '../contexts/PriceVisibilityContext';
import {
  cancelTripSchedule,
  convertScheduleToTrip,
  createTripSchedule,
  driverAcceptSchedule,
  fetchAllSchedulesForStaff,
} from '../services/scheduleService';
import {
  DEFAULT_ADEN_AREAS_CATALOG,
  haversineDistanceKm,
} from '../services/areaLocationService';
import {
  updateDriverDefaultPrice,
  validateDriverDefaultPrice,
} from '../services/driverService';
import { resolveOfficialFare } from '../services/pricingService';
import {
  APP_CURRENCY_LABEL_AR,
  HIDDEN_PRICE_LABEL_AR,
  TRIP_SCHEDULE_STATUS_LABELS,
  VEHICLE_TYPE_LABELS,
  type AdenArea,
  type DriverRecord,
  type PricingRule,
  type TripScheduleRecord,
  type UserProfile,
  type VehicleType,
} from '../types';

interface ScheduledTripsViewProps {
  user: UserProfile;
  areas: AdenArea[];
  drivers: DriverRecord[];
  pricingRules: PricingRule[];
  mySchedules: TripScheduleRecord[];
  driverAssignedSchedules: TripScheduleRecord[];
  openSchedules: TripScheduleRecord[];
  myDriverProfile: DriverRecord | null;
  preselectedDriver?: DriverRecord | null;
  onClearPreselectedDriver?: () => void;
  onConvertedToTrip: () => void;
  onDriverUpdated?: (driver: DriverRecord) => void;
  onOpenChatWithDriver: (target: {
    driverUid: string;
    driverName: string;
    driverId: string;
    driverCode: string;
  }) => void;
}

function defaultFutureDatetimeLocal(): string {
  const dt = new Date(Date.now() + 2 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}

function formatRemainingTime(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(ms)) return '—';
  if (ms <= 0) return 'حان الموعد الآن';
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 60) return `متبقي ${totalMin} دقيقة`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return `متبقي ${hours} س ${mins} د`;
  const days = Math.floor(hours / 24);
  return `متبقي ${days} يوم`;
}

export const ScheduledTripsView: React.FC<ScheduledTripsViewProps> = ({
  user,
  areas,
  drivers,
  pricingRules,
  mySchedules,
  driverAssignedSchedules,
  openSchedules,
  myDriverProfile,
  preselectedDriver,
  onClearPreselectedDriver,
  onConvertedToTrip,
  onDriverUpdated,
  onOpenChatWithDriver,
}) => {
  const { canViewAllPrices } = usePriceVisibility();
  const isApprovedDriver =
    Boolean(myDriverProfile) &&
    myDriverProfile?.approvalStatus === 'approved' &&
    myDriverProfile?.isActive === true;
  const isStaff = user.role === 'super_admin' || user.role === 'moderator';

  const activeAreas = useMemo<AdenArea[]>(() => {
    const filtered = areas.filter((a) => a.isActive);
    if (filtered.length > 0) return filtered;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);
  const approvedDrivers = useMemo(
    () =>
      drivers.filter(
        (d) => d.approvalStatus === 'approved' && d.isActive && d.uid !== user.uid
      ),
    [drivers, user.uid]
  );

  const userSwitchedTabRef = useRef(false);
  const [tab, setTab] = useState<'passenger' | 'driver' | 'staff'>(() =>
    isApprovedDriver ? 'driver' : 'passenger'
  );
  const [showCreateForm, setShowCreateForm] = useState(Boolean(preselectedDriver));

  useEffect(() => {
    if (isApprovedDriver && !preselectedDriver && !userSwitchedTabRef.current) {
      setTab('driver');
    }
  }, [isApprovedDriver, preselectedDriver]);

  const [originAreaId, setOriginAreaId] = useState(activeAreas[0]?.id || 'crater');
  const [destAreaId, setDestAreaId] = useState(
    activeAreas[1]?.id || activeAreas[0]?.id || 'mansoura'
  );
  const [originLabel, setOriginLabel] = useState('');
  const [destLabel, setDestLabel] = useState('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>(
    preselectedDriver?.id || 'open'
  );
  const [vehicleType, setVehicleType] = useState<VehicleType | 'all'>(
    preselectedDriver?.vehicleType || 'bus_micro'
  );
  const [passengersCount, setPassengersCount] = useState(1);
  const [scheduledAtLocal, setScheduledAtLocal] = useState(defaultFutureDatetimeLocal);
  const [reminderMinutesBefore, setReminderMinutesBefore] = useState(30);
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [driverProposedFares, setDriverProposedFares] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [staffSchedules, setStaffSchedules] = useState<TripScheduleRecord[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);

  useEffect(() => {
    if (preselectedDriver) {
      setSelectedDriverId(preselectedDriver.id);
      setVehicleType(preselectedDriver.vehicleType);
      setShowCreateForm(true);
      setTab('passenger');
    }
  }, [preselectedDriver]);

  useEffect(() => {
    if (activeAreas.length > 0 && !activeAreas.some((a) => a.id === originAreaId)) {
      setOriginAreaId(activeAreas[0].id);
    }
    if (activeAreas.length > 1 && !activeAreas.some((a) => a.id === destAreaId)) {
      setDestAreaId(activeAreas[1].id);
    }
  }, [activeAreas, originAreaId, destAreaId]);

  const originArea = useMemo(
    () => activeAreas.find((a) => a.id === originAreaId) || activeAreas[0],
    [activeAreas, originAreaId]
  );
  const destArea = useMemo(
    () => activeAreas.find((a) => a.id === destAreaId) || activeAreas[1] || activeAreas[0],
    [activeAreas, destAreaId]
  );
  const preferredDriver = useMemo(
    () =>
      selectedDriverId === 'open'
        ? null
        : approvedDrivers.find((d) => d.id === selectedDriverId) || preselectedDriver || null,
    [approvedDrivers, preselectedDriver, selectedDriverId]
  );

  const fareEstimate = useMemo(() => {
    const distanceKm =
      originArea && destArea
        ? haversineDistanceKm(
            originArea.centerLat,
            originArea.centerLng,
            destArea.centerLat,
            destArea.centerLng
          )
        : 5;
    const effectiveVehicle: VehicleType =
      preferredDriver?.vehicleType || (vehicleType === 'all' ? 'bus_micro' : vehicleType);
    const resolved = resolveOfficialFare({
      pricingRules,
      originAreaId: originArea?.id || originAreaId,
      destinationAreaId: destArea?.id || destAreaId,
      vehicleType: effectiveVehicle,
      distanceKm,
      passengersCount,
    });
    return { distanceKm, ...resolved };
  }, [destArea, destAreaId, originArea, originAreaId, passengersCount, preferredDriver, pricingRules, vehicleType]);

  const dueReminders = useMemo(() => {
    const now = Date.now();
    return [...mySchedules, ...driverAssignedSchedules].filter((s) => {
      if (s.status === 'converted_to_trip' || s.status === 'cancelled' || s.status === 'expired') {
        return false;
      }
      const schedMs = new Date(s.scheduledAt).getTime();
      if (Number.isNaN(schedMs)) return false;
      const remindMs = schedMs - s.reminderMinutesBefore * 60_000;
      return now >= remindMs && now <= schedMs + 60 * 60_000;
    });
  }, [driverAssignedSchedules, mySchedules]);

  const handleLoadStaffSchedules = async () => {
    setLoadingStaff(true);
    try {
      const list = await fetchAllSchedulesForStaff();
      setStaffSchedules(list);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل كافة المشاوير المجدولة.',
      });
    } finally {
      setLoadingStaff(false);
    }
  };

  useEffect(() => {
    if (tab === 'staff' && isStaff) {
      void handleLoadStaffSchedules();
    }
  }, [tab, isStaff]);

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originArea || !destArea) {
      setFeedback({ type: 'error', text: 'يرجى التأكد من تحميل مناطق عدن أولاً.' });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await createTripSchedule(user, {
        preferredDriver,
        vehicleType: preferredDriver ? preferredDriver.vehicleType : vehicleType,
        originAreaId: originArea.id,
        originAreaName: originArea.name,
        originLabel: originLabel.trim() || originArea.name,
        originLat: originArea.centerLat,
        originLng: originArea.centerLng,
        destinationAreaId: destArea.id,
        destinationAreaName: destArea.name,
        destinationLabel: destLabel.trim() || destArea.name,
        destinationLat: destArea.centerLat,
        destinationLng: destArea.centerLng,
        distanceKm: fareEstimate.distanceKm,
        passengersCount,
        estimatedFareYer: fareEstimate.fareYer,
        pricingRuleId: fareEstimate.pricingRuleId,
        scheduledAt: new Date(scheduledAtLocal).toISOString(),
        reminderMinutesBefore,
        notes,
      });
      setFeedback({
        type: 'success',
        text: `تمت جدولة المشوار بنجاح (${created.scheduleCode}) وتفعيل التذكير قبل الموعد بـ ${reminderMinutesBefore} دقيقة.`,
      });
      setShowCreateForm(false);
      setOriginLabel('');
      setDestLabel('');
      setNotes('');
      onClearPreselectedDriver?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ جدولة المشوار.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDriverAccept = async (sched: TripScheduleRecord) => {
    if (!myDriverProfile) return;
    setBusyId(sched.id);
    setFeedback(null);
    try {
      const defaultOrEst =
        myDriverProfile.defaultPrice && myDriverProfile.defaultPrice > 0
          ? myDriverProfile.defaultPrice
          : sched.estimatedFareYer;
      const rawFare = driverProposedFares[sched.id] ?? String(defaultOrEst);
      const check = validateDriverDefaultPrice(rawFare);
      if (!check.valid) {
        setFeedback({
          type: 'error',
          text: check.error || 'يرجى إدخال سعر صحيح وموجب.',
        });
        return;
      }
      const customFare = check.value;
      await driverAcceptSchedule(user, myDriverProfile, sched, customFare);

      if (customFare !== myDriverProfile.defaultPrice) {
        try {
          const updatedDriver = await updateDriverDefaultPrice(user, myDriverProfile, customFare);
          onDriverUpdated?.(updatedDriver);
        } catch {
          // Non-blocking
        }
      }

      setFeedback({
        type: 'success',
        text: `تم قبول المشوار المجدول ${sched.scheduleCode} وحفظ السعر (${customFare.toLocaleString('en-US')} ${APP_CURRENCY_LABEL_AR}) كسعر افتراضي. سيصلك والراكب تذكير قبل الموعد.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر قبول المشوار المجدول.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConvertToTrip = async (sched: TripScheduleRecord) => {
    setBusyId(sched.id);
    setFeedback(null);
    try {
      const trip = await convertScheduleToTrip(user, sched);
      setFeedback({
        type: 'success',
        text: `تم تحويل الموعد المجدول إلى مشوار نشط برقم ${trip.tripCode}.`,
      });
      onConvertedToTrip();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحويل الموعد إلى مشوار نشط.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelSchedule = async (sched: TripScheduleRecord) => {
    setBusyId(sched.id);
    setFeedback(null);
    try {
      await cancelTripSchedule(user, sched, cancelReason || 'إلغاء من قِبل المستخدم');
      setCancelTargetId(null);
      setCancelReason('');
      setFeedback({
        type: 'success',
        text: `تم إلغاء الموعد المجدول ${sched.scheduleCode}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر إلغاء الموعد.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              المشاوير المجدولة والتنبيهات المسبقة
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
              احجز مشوارك لموعد لاحق داخل عدن مع تذكير تلقائي من الخادم وتحويل فوري لمشوار نشط عند حلول الوقت.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showCreateForm ? 'إخفاء نموذج الجدولة' : 'جدولة مشوار جديد'}</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-sm font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold underline shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Due Reminder Alert Banner */}
      {dueReminders.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-3xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold text-sm">
            <BellRing className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>تنبيه موعد قريب ({dueReminders.length} مشوار مجدول حان وقته أو اقترب)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {dueReminders.map((rem) => (
              <div
                key={`due_${rem.id}`}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-200 dark:border-amber-800/70 p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-mono-tabular font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <span>{rem.scheduleCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRemainingTime(rem.scheduledAt)}</span>
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                    {rem.originLabel} ← {rem.destinationLabel}
                  </p>
                </div>
                {rem.passengerUid === user.uid &&
                  (rem.status === 'driver_accepted' || rem.status === 'reminder_sent') &&
                  rem.driverUid !== 'open' && (
                    <button
                      type="button"
                      disabled={busyId === rem.id}
                      onClick={() => handleConvertToTrip(rem)}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold shrink-0 whitespace-nowrap"
                    >
                      ابدأ المشوار الآن
                    </button>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Schedule Form */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateSchedule}
          className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              تفاصيل حجز مشوار مستقبلي
            </h3>
            {preselectedDriver && (
              <span className="text-xs font-bold text-teal-700 dark:text-teal-300">
                سائق مختار: {preselectedDriver.fullName} ({preselectedDriver.driverCode})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                منطقة الانطلاق
              </label>
              <select
                value={originAreaId}
                onChange={(e) => setOriginAreaId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {activeAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={originLabel}
                onChange={(e) => setOriginLabel(e.target.value)}
                placeholder="تفصيل نقطة الانطلاق (مثال: أمام سوق القات / جولة كالتكس)"
                maxLength={140}
                className="mt-2 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                منطقة الوجهة
              </label>
              <select
                value={destAreaId}
                onChange={(e) => setDestAreaId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                {activeAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={destLabel}
                onChange={(e) => setDestLabel(e.target.value)}
                placeholder="تفصيل الوجهة (مثال: جامعة عدن / مستشفى الجمهورية)"
                maxLength={140}
                className="mt-2 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                التاريخ والوقت المطلوب
              </label>
              <input
                type="datetime-local"
                required
                value={scheduledAtLocal}
                onChange={(e) => setScheduledAtLocal(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                وقت التذكير التلقائي قبل الموعد
              </label>
              <select
                value={reminderMinutesBefore}
                onChange={(e) => setReminderMinutesBefore(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                <option value={15}>قبل الموعد بـ 15 دقيقة</option>
                <option value={30}>قبل الموعد بـ 30 دقيقة</option>
                <option value={60}>قبل الموعد بساعة كاملة</option>
                <option value={120}>قبل الموعد بساعتين</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                توجيه الطلب إلى سائق
              </label>
              <select
                value={selectedDriverId}
                onChange={(e) => setSelectedDriverId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
              >
                <option value="open">طلب مفتوح — متاح لجميع السائقين المعتمدين</option>
                {approvedDrivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.driverCode}) — {VEHICLE_TYPE_LABELS[d.vehicleType]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  نوع المركبة المفضل
                </label>
                <select
                  value={preferredDriver ? preferredDriver.vehicleType : vehicleType}
                  disabled={Boolean(preferredDriver)}
                  onChange={(e) => setVehicleType(e.target.value as VehicleType | 'all')}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="all">أي مركبة مناسبة</option>
                  <option value="bus_micro">باص صغير (دباب)</option>
                  <option value="bus_coaster">باص كوستر</option>
                  <option value="van">فوكسي / عائلية</option>
                  <option value="taxi">سيارة أجرة</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  عدد الركاب
                </label>
                <input
                  type="number"
                  min={1}
                  max={40}
                  value={passengersCount}
                  onChange={(e) => setPassengersCount(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              ملاحظات إضافية للسائق (اختياري)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={300}
              placeholder="مثال: رحلة عائلية مع أمتعة بسيطة، أرجو التواصل قبل التحرك"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
              {canViewAllPrices ? (
                <p>
                  التسعيرة التقديرية للمسار ({fareEstimate.distanceKm.toFixed(1)} كم):{' '}
                  <strong className="text-base font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                    {fareEstimate.fareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
                  </strong>{' '}
                  ({fareEstimate.pricingSource === 'official' ? 'تعرفة رسمية معتمدة' : 'تقدير المسافة'})
                </p>
              ) : (
                <p>
                  المسافة التقديرية للمسار ({fareEstimate.distanceKm.toFixed(1)} كم) ·{' '}
                  <strong className="font-bold text-slate-800 dark:text-slate-200">
                    {HIDDEN_PRICE_LABEL_AR}
                  </strong>
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-60 text-white font-bold text-sm whitespace-nowrap"
            >
              {submitting ? 'جاري حفظ الجدولة...' : 'تأكيد جدولة المشوار'}
            </button>
          </div>
        </form>
      )}

      {/* Role Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <button
          type="button"
          onClick={() => {
            userSwitchedTabRef.current = true;
            setTab('passenger');
          }}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
            tab === 'passenger'
              ? 'bg-teal-700 dark:bg-teal-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          مواعيدي المجدولة ({mySchedules.length})
        </button>
        {isApprovedDriver && (
          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setTab('driver');
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-bold transition-colors whitespace-nowrap shrink-0 ${
              tab === 'driver'
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            طلبات الجدولة للسائق ({driverAssignedSchedules.length + openSchedules.length})
          </button>
        )}
        {isStaff && (
          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setTab('staff');
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              tab === 'staff'
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>سجل الإدارة للمجدولة</span>
          </button>
        )}
      </div>

      {/* Passenger List */}
      {tab === 'passenger' && (
        <div className="space-y-3">
          {mySchedules.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
              <CalendarClock className="w-10 h-10 mx-auto text-slate-400" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                لا توجد مشاوير مجدولة حتى الآن
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يمكنك جدولة مشوار مستقبلي ليتم تنبيهك وتثبيت السائق قبل حلول الموعد.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold"
              >
                جدولة أول مشوار
              </button>
            </div>
          ) : (
            mySchedules.map((sched) => {
              const canConvert =
                (sched.status === 'driver_accepted' || sched.status === 'reminder_sent') &&
                sched.driverUid !== 'open';
              const isTerminal =
                sched.status === 'converted_to_trip' ||
                sched.status === 'cancelled' ||
                sched.status === 'expired';

              return (
                <div
                  key={sched.id}
                  className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono-tabular font-bold text-slate-500 dark:text-slate-400">
                        {sched.scheduleCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={`font-bold ${
                          sched.status === 'driver_accepted'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : sched.status === 'converted_to_trip'
                            ? 'text-teal-700 dark:text-teal-300'
                            : sched.status === 'cancelled'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {TRIP_SCHEDULE_STATUS_LABELS[sched.status]}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                      <Clock className="w-3.5 h-3.5" />
                      <span>{new Date(sched.scheduledAt).toLocaleString('ar-YE')}</span>
                      <span className="font-bold text-amber-700 dark:text-amber-300">
                        ({formatRemainingTime(sched.scheduledAt)})
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                    <div className="flex items-start gap-2">
                      <MapPin className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">من الانطلاق</p>
                        <p className="font-bold text-slate-900 dark:text-white">{sched.originLabel}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <Navigation className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">إلى الوجهة</p>
                        <p className="font-bold text-slate-900 dark:text-white">
                          {sched.destinationLabel}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <Users className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {canViewAllPrices ? 'السائق والتكلفة' : 'السائق'}
                        </p>
                        <p className="font-bold text-slate-900 dark:text-white">
                          {sched.driverName} ({sched.driverCode})
                          {canViewAllPrices ? (
                            <>
                              {' '}·{' '}
                              <span className="font-mono-tabular">
                                {(sched.proposedFareYer || sched.estimatedFareYer).toLocaleString('en-US')}{' '}
                                {APP_CURRENCY_LABEL_AR}
                              </span>
                            </>
                          ) : (
                            <>
                              {' '}·{' '}
                              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                {HIDDEN_PRICE_LABEL_AR}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>

                  {sched.reminderSentAt && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300">
                      تم إرسال تنبيه التذكير المسبق بنجاح.
                    </p>
                  )}

                  {!isTerminal && (
                    <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                      {canConvert && (
                        <button
                          type="button"
                          disabled={busyId === sched.id}
                          onClick={() => handleConvertToTrip(sched)}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Play className="w-4 h-4" />
                          <span>تثبيت وبدء المشوار الآن</span>
                        </button>
                      )}
                      {sched.driverUid !== 'open' && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenChatWithDriver({
                              driverUid: sched.driverUid,
                              driverName: sched.driverName,
                              driverId: sched.driverId,
                              driverCode: sched.driverCode,
                            })
                          }
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <MessageCircle className="w-4 h-4" />
                          <span>مراسلة السائق</span>
                        </button>
                      )}
                      {cancelTargetId === sched.id ? (
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                          <input
                            type="text"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="سبب الإلغاء..."
                            className="min-h-[44px] rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white px-3 text-xs flex-1"
                          />
                          <button
                            type="button"
                            disabled={busyId === sched.id}
                            onClick={() => handleCancelSchedule(sched)}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold whitespace-nowrap"
                          >
                            تأكيد الإلغاء
                          </button>
                          <button
                            type="button"
                            onClick={() => setCancelTargetId(null)}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold whitespace-nowrap"
                          >
                            تراجع
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCancelTargetId(sched.id)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>إلغاء الموعد</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Driver Assigned & Open Pool List */}
      {tab === 'driver' && isApprovedDriver && (
        <div className="space-y-4">
          <div className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              المشاوير المجدولة الموجهة لك ({driverAssignedSchedules.length})
            </h3>
            {driverAssignedSchedules.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800">
                لا توجد طلبات جدولة موجهة لك حالياً.
              </p>
            ) : (
              driverAssignedSchedules.map((sched) => (
                <div
                  key={sched.id}
                  className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                      {sched.scheduleCode} · {sched.passengerName}
                    </span>
                    <span className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                      {new Date(sched.scheduledAt).toLocaleString('ar-YE')} ({formatRemainingTime(sched.scheduledAt)})
                    </span>
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {sched.originLabel} ← {sched.destinationLabel}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      الحالة: {TRIP_SCHEDULE_STATUS_LABELS[sched.status]}
                    </span>
                    {(sched.status === 'scheduled' || sched.status === 'reminder_sent') && (
                      <>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={1000000}
                          step={1}
                          value={
                            driverProposedFares[sched.id] ??
                            String(
                              myDriverProfile?.defaultPrice && myDriverProfile.defaultPrice > 0
                                ? myDriverProfile.defaultPrice
                                : sched.estimatedFareYer
                            )
                          }
                          onChange={(e) =>
                            setDriverProposedFares((prev) => ({
                              ...prev,
                              [sched.id]: e.target.value,
                            }))
                          }
                          className="w-28 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white px-2.5 text-xs font-mono-tabular font-bold"
                          placeholder={`السعر ${APP_CURRENCY_LABEL_AR}`}
                        />
                        <button
                          type="button"
                          disabled={busyId === sched.id}
                          onClick={() => handleDriverAccept(sched)}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>قبول وتأكيد الموعد</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              طلبات جدولة مفتوحة من الركاب ({openSchedules.length})
            </h3>
            {openSchedules.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800">
                لا توجد طلبات جدولة مفتوحة حالياً.
              </p>
            ) : (
              openSchedules.map((sched) => (
                <div
                  key={sched.id}
                  className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-mono-tabular text-amber-700 dark:text-amber-300 font-bold">
                      {sched.scheduleCode} · {new Date(sched.scheduledAt).toLocaleString('ar-YE')}
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {sched.originLabel} ← {sched.destinationLabel}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      الراكب: {sched.passengerName} · عدد الركاب: {sched.passengersCount} · التقدير:{' '}
                      {sched.estimatedFareYer.toLocaleString('en-US')} ر.ي
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={1000000}
                      step={1}
                      value={
                        driverProposedFares[sched.id] ??
                        String(
                          myDriverProfile?.defaultPrice && myDriverProfile.defaultPrice > 0
                            ? myDriverProfile.defaultPrice
                            : sched.estimatedFareYer
                        )
                      }
                      onChange={(e) =>
                        setDriverProposedFares((prev) => ({
                          ...prev,
                          [sched.id]: e.target.value,
                        }))
                      }
                      className="w-28 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white px-2.5 text-xs font-mono-tabular font-bold"
                    />
                    <button
                      type="button"
                      disabled={busyId === sched.id}
                      onClick={() => handleDriverAccept(sched)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold whitespace-nowrap"
                    >
                      التقاط الموعد المجدول
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Staff Oversight Tab */}
      {tab === 'staff' && isStaff && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              سجل كافة المشاوير المجدولة في المنصة ({staffSchedules.length})
            </h3>
            <button
              type="button"
              onClick={handleLoadStaffSchedules}
              disabled={loadingStaff}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStaff ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-2">الرمز</th>
                  <th className="py-2.5 px-2">الراكب</th>
                  <th className="py-2.5 px-2">السائق</th>
                  <th className="py-2.5 px-2">المسار</th>
                  <th className="py-2.5 px-2">الموعد</th>
                  <th className="py-2.5 px-2">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                {staffSchedules.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-2 font-mono-tabular font-bold">{s.scheduleCode}</td>
                    <td className="py-2.5 px-2">{s.passengerName}</td>
                    <td className="py-2.5 px-2">{s.driverName}</td>
                    <td className="py-2.5 px-2">
                      {s.originAreaName} ← {s.destinationAreaName}
                    </td>
                    <td className="py-2.5 px-2 font-mono-tabular">
                      {new Date(s.scheduledAt).toLocaleString('ar-YE')}
                    </td>
                    <td className="py-2.5 px-2">{TRIP_SCHEDULE_STATUS_LABELS[s.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
