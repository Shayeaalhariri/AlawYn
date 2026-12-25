import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Bell,
  Bus,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Loader2,
  MapPin,
  Plus,
  Route,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  bookSeatAtomically,
  cancelPassengerBookingAtomically,
  cancelRouteWithReason,
  claimPassengerRequestAsDriver,
  createDriverSharedRoute,
  createPassengerRouteRequest,
  estimateRoadDistance,
  formatRoadEstimateAr,
  markSharedRouteNotificationRead,
  ROAD_ESTIMATE_UNAVAILABLE_AR,
  subscribeMyRouteBooking,
  subscribeMySharedRouteNotifications,
  subscribeRouteBookings,
  subscribeSharedRoutes,
  toggleSeatDisabledByDriver,
  updateSharedRouteStatus,
} from '../services/sharedRouteService';
import type { AdenArea, DriverRecord, UserProfile } from '../types';
import {
  BOOKABLE_SHARED_ROUTE_STATUSES,
  SHARED_ROUTE_STATUS_DESCRIPTIONS,
  SHARED_ROUTE_STATUS_LABELS,
  SHARED_ROUTE_STATUS_ORDER,
  type SharedRouteBookingRecord,
  type SharedRouteNotificationRecord,
  type SharedRouteRecord,
  type SharedRouteStatus,
  TERMINAL_SHARED_ROUTE_STATUSES,
} from '../types/sharedRoute';
import { SharedRouteAdminPanel } from './SharedRouteAdminPanel';
import { SharedRouteChat } from './SharedRouteChat';
import { SharedRouteSeatGrid } from './SharedRouteSeatGrid';
import { SharedRouteTrackerMap } from './SharedRouteTrackerMap';

interface SharedRoutePageProps {
  currentUser: UserProfile;
  myDriverRecord: DriverRecord | null;
  areas: AdenArea[];
  isOnline: boolean;
  onBackHome: () => void;
}

type PageTab = 'browse' | 'passenger_request' | 'driver_publish' | 'notifications' | 'admin';

function statusBadgeTone(status: SharedRouteStatus): string {
  if (status === 'cancelled') {
    return 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800';
  }
  if (status === 'completed') {
    return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700';
  }
  if (status === 'full') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800';
  }
  if (
    status === 'minimum_reached' ||
    status === 'ready_to_depart' ||
    status === 'approaching_pickup' ||
    status === 'boarding' ||
    status === 'in_transit'
  ) {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800';
  }
  if (status === 'request_open' || status === 'awaiting_driver') {
    return 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800';
  }
  return 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-200 dark:border-teal-800';
}

function parseDisabledSeatNumbers(raw: string, maxSeats: number): number[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,،]+/)
        .map((part) => Math.floor(Number(part.trim())))
        .filter((n) => Number.isFinite(n) && n >= 1 && n <= maxSeats)
    )
  ).sort((a, b) => a - b);
}

function formatDateTimeAr(val: string): string {
  if (!val) return 'غير محدد';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('ar-YE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatNotifTimestamp(createdAt: unknown): string {
  const ts = createdAt as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toLocaleString('ar-YE', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }
  return '';
}

export const SharedRoutePage: React.FC<SharedRoutePageProps> = ({
  currentUser,
  myDriverRecord,
  areas,
  isOnline,
  onBackHome,
}) => {
  const isAdmin = currentUser.role === 'super_admin';
  const isApprovedDriver = myDriverRecord?.approvalStatus === 'approved';

  const areaOptions = useMemo(() => {
    const source = areas.length > 0 ? areas : DEFAULT_ADEN_AREAS_CATALOG;
    return source.filter((a) => a.isActive !== false);
  }, [areas]);

  const [activeTab, setActiveTab] = useState<PageTab>('browse');
  const [routes, setRoutes] = useState<SharedRouteRecord[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(true);
  const [routesError, setRoutesError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<SharedRouteNotificationRecord[]>([]);

  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [bookings, setBookings] = useState<SharedRouteBookingRecord[]>([]);
  const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
  const [pickupNote, setPickupNote] = useState('');

  // Search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'driver_route' | 'passenger_request'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | SharedRouteStatus>('active');

  // Action feedback
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modals
  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [claimCapacity, setClaimCapacity] = useState(myDriverRecord?.seatCapacity || 10);
  const [claimMinSeats, setClaimMinSeats] = useState(2);
  const [claimDisabledRaw, setClaimDisabledRaw] = useState('');
  const [claimPriceHint, setClaimPriceHint] = useState('');

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [passengerCancelOpen, setPassengerCancelOpen] = useState(false);
  const [passengerCancelReason, setPassengerCancelReason] = useState('');

  // Passenger request form state
  const [reqTitle, setReqTitle] = useState('');
  const [reqOriginId, setReqOriginId] = useState('');
  const [reqDestId, setReqDestId] = useState('');
  const [reqPickupPoint, setReqPickupPoint] = useState('');
  const [reqWaypoints, setReqWaypoints] = useState('');
  const [reqDeparture, setReqDeparture] = useState('');
  const [reqMinSeats, setReqMinSeats] = useState(3);
  const [reqNotes, setReqNotes] = useState('');
  const [reqEstimate, setReqEstimate] = useState<string | null>(null);

  // Driver publish form state
  const [drvTitle, setDrvTitle] = useState('');
  const [drvOriginId, setDrvOriginId] = useState('');
  const [drvDestId, setDrvDestId] = useState('');
  const [drvPickupPoint, setDrvPickupPoint] = useState('');
  const [drvWaypoints, setDrvWaypoints] = useState('');
  const [drvDeparture, setDrvDeparture] = useState('');
  const [drvCapacity, setDrvCapacity] = useState(myDriverRecord?.seatCapacity || 10);
  const [drvMinSeats, setDrvMinSeats] = useState(3);
  const [drvDisabledRaw, setDrvDisabledRaw] = useState('');
  const [drvPriceHint, setDrvPriceHint] = useState('');
  const [drvNotes, setDrvNotes] = useState('');
  const [drvEstimate, setDrvEstimate] = useState<string | null>(null);

  useEffect(() => {
    if (myDriverRecord?.seatCapacity && myDriverRecord.seatCapacity > 0) {
      setDrvCapacity(myDriverRecord.seatCapacity);
      setClaimCapacity(myDriverRecord.seatCapacity);
    }
  }, [myDriverRecord?.seatCapacity]);

  // Subscribe to routes list
  useEffect(() => {
    setLoadingRoutes(true);
    const unsub = subscribeSharedRoutes(
      (list) => {
        setRoutes(list);
        setRoutesError(null);
        setLoadingRoutes(false);
      },
      (err) => {
        setRoutesError(formatFirestoreErrorMessageAr(err, 'تعذر تحميل خطوط السير المشتركة.'));
        setLoadingRoutes(false);
      }
    );
    return unsub;
  }, [currentUser.uid]);

  // Subscribe to notifications for current user
  useEffect(() => {
    const unsub = subscribeMySharedRouteNotifications(currentUser.uid, isAdmin, (list) => {
      setNotifications(list);
    });
    return unsub;
  }, [currentUser.uid, isAdmin]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? null,
    [routes, selectedRouteId]
  );

  // Subscribe to bookings of currently inspected route (full list for driver/admin, own doc for passenger)
  useEffect(() => {
    if (!selectedRouteId) {
      setBookings([]);
      setSelectedSeat(null);
      return;
    }
    const routeDoc = routes.find((r) => r.id === selectedRouteId);
    const isRouteDriver = Boolean(routeDoc?.driverUid && routeDoc.driverUid === currentUser.uid);
    if (isAdmin || isRouteDriver) {
      const unsub = subscribeRouteBookings(selectedRouteId, (items) => setBookings(items));
      return unsub;
    }
    const unsub = subscribeMyRouteBooking(selectedRouteId, currentUser.uid, (mine) => {
      setBookings(mine ? [mine] : []);
    });
    return unsub;
  }, [selectedRouteId, routes, isAdmin, currentUser.uid]);

  // Estimate OSRM road distance preview for passenger request form
  useEffect(() => {
    if (activeTab !== 'passenger_request') return;
    const origin = areaOptions.find((a) => a.id === reqOriginId);
    const dest = areaOptions.find((a) => a.id === reqDestId);
    if (!origin || !dest || origin.id === dest.id) {
      setReqEstimate(null);
      return;
    }
    let cancelled = false;
    setReqEstimate('جارٍ حساب المسافة الفعلية بالطرق...');
    void estimateRoadDistance(
      { lat: origin.centerLat, lng: origin.centerLng },
      { lat: dest.centerLat, lng: dest.centerLng }
    ).then((res) => {
      if (!cancelled) setReqEstimate(res.labelAr);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, reqOriginId, reqDestId, areaOptions]);

  // Estimate OSRM road distance preview for driver publish form
  useEffect(() => {
    if (activeTab !== 'driver_publish') return;
    const origin = areaOptions.find((a) => a.id === drvOriginId);
    const dest = areaOptions.find((a) => a.id === drvDestId);
    if (!origin || !dest || origin.id === dest.id) {
      setDrvEstimate(null);
      return;
    }
    let cancelled = false;
    setDrvEstimate('جارٍ حساب المسافة الفعلية بالطرق...');
    void estimateRoadDistance(
      { lat: origin.centerLat, lng: origin.centerLng },
      { lat: dest.centerLat, lng: dest.centerLng }
    ).then((res) => {
      if (!cancelled) setDrvEstimate(res.labelAr);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, drvOriginId, drvDestId, areaOptions]);

  const filteredRoutes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return routes.filter((r) => {
      if (modeFilter !== 'all' && r.originMode !== modeFilter) return false;
      if (statusFilter === 'active' && TERMINAL_SHARED_ROUTE_STATUSES.includes(r.status)) {
        return false;
      }
      if (statusFilter !== 'all' && statusFilter !== 'active' && r.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        r.title,
        r.originAreaName,
        r.destinationAreaName,
        r.pickupPointName,
        r.waypointsSummary,
        r.driverName,
        r.plateNumber,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [routes, modeFilter, statusFilter, searchQuery]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !(n.readByUids || []).includes(currentUser.uid)).length,
    [notifications, currentUser.uid]
  );

  const clearAlerts = () => {
    setFeedback(null);
    setErrorMsg(null);
  };

  const handleSubmitPassengerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    const origin = areaOptions.find((a) => a.id === reqOriginId);
    const dest = areaOptions.find((a) => a.id === reqDestId);
    if (!origin || !dest) {
      setErrorMsg('يرجى اختيار منطقة الانطلاق والوجهة.');
      return;
    }
    if (origin.id === dest.id) {
      setErrorMsg('يجب أن تختلف الوجهة عن نقطة الانطلاق.');
      return;
    }
    setBusy(true);
    try {
      const created = await createPassengerRouteRequest(currentUser, {
        title: reqTitle || `${origin.name} ← ${dest.name}`,
        originAreaId: origin.id,
        originAreaName: origin.name,
        destinationAreaId: dest.id,
        destinationAreaName: dest.name,
        pickupPointName: reqPickupPoint || origin.name,
        pickupLat: origin.centerLat,
        pickupLng: origin.centerLng,
        destLat: dest.centerLat,
        destLng: dest.centerLng,
        waypointsSummary: reqWaypoints,
        departureTime: reqDeparture,
        requestedMinSeats: reqMinSeats,
        notes: reqNotes,
      });
      setReqTitle('');
      setReqPickupPoint('');
      setReqWaypoints('');
      setReqDeparture('');
      setReqNotes('');
      setFeedback('تم نشر طلب الراكب المرجعي بنجاح، وبانتظار تبنّيه من سائق معتمد.');
      setSelectedRouteId(created.id);
      setActiveTab('browse');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إنشاء طلب على خط السير.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitDriverRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    if (!myDriverRecord || !isApprovedDriver) {
      setErrorMsg('نشر خط السير متاح فقط لأصحاب المركبات المعتمدة.');
      return;
    }
    const origin = areaOptions.find((a) => a.id === drvOriginId);
    const dest = areaOptions.find((a) => a.id === drvDestId);
    if (!origin || !dest) {
      setErrorMsg('يرجى اختيار منطقة الانطلاق والوجهة.');
      return;
    }
    if (origin.id === dest.id) {
      setErrorMsg('يجب أن تختلف الوجهة عن نقطة الانطلاق.');
      return;
    }
    const disabledSeatNumbers = parseDisabledSeatNumbers(drvDisabledRaw, drvCapacity);
    setBusy(true);
    try {
      const created = await createDriverSharedRoute(currentUser, myDriverRecord, {
        title: drvTitle || `${origin.name} ← ${dest.name}`,
        originAreaId: origin.id,
        originAreaName: origin.name,
        destinationAreaId: dest.id,
        destinationAreaName: dest.name,
        pickupPointName: drvPickupPoint || origin.name,
        pickupLat: origin.centerLat,
        pickupLng: origin.centerLng,
        destLat: dest.centerLat,
        destLng: dest.centerLng,
        waypointsSummary: drvWaypoints,
        departureTime: drvDeparture,
        seatCapacity: drvCapacity,
        minSeatsToDepart: drvMinSeats,
        disabledSeatNumbers,
        pricePerSeatHint: drvPriceHint.trim() ? Number(drvPriceHint) : null,
        currency: 'YER',
        notes: drvNotes,
      });
      setDrvTitle('');
      setDrvPickupPoint('');
      setDrvWaypoints('');
      setDrvDeparture('');
      setDrvDisabledRaw('');
      setDrvPriceHint('');
      setDrvNotes('');
      setFeedback('تم نشر خط السير بنجاح وأصبح متاحاً لحجز المقاعد.');
      setSelectedRouteId(created.id);
      setActiveTab('browse');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر نشر خط السير.'));
    } finally {
      setBusy(false);
    }
  };

  const handleBookSeat = async () => {
    if (!selectedRoute || selectedSeat === null) return;
    clearAlerts();
    setBusy(true);
    try {
      const res = await bookSeatAtomically({
        routeId: selectedRoute.id,
        seatNumber: selectedSeat,
        user: currentUser,
        pickupNote,
      });
      setSelectedSeat(null);
      setPickupNote('');
      setFeedback(
        res.reachedMinimum
          ? `تم تأكيد حجز المقعد #${res.seatNumber} واكتمل الحد الأدنى للانطلاق!`
          : `تم تأكيد حجز المقعد #${res.seatNumber} بنجاح.`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حجز المقعد.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePassengerCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute) return;
    clearAlerts();
    setBusy(true);
    try {
      await cancelPassengerBookingAtomically({
        routeId: selectedRoute.id,
        user: currentUser,
        reason: passengerCancelReason,
      });
      setPassengerCancelOpen(false);
      setPassengerCancelReason('');
      setFeedback('تم إلغاء حجز مقعدك وتحريره فوراً وإشعار السائق.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إلغاء الحجز.'));
    } finally {
      setBusy(false);
    }
  };

  const handleClaimRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute || !myDriverRecord || !isApprovedDriver) return;
    clearAlerts();
    setBusy(true);
    try {
      await claimPassengerRequestAsDriver(currentUser, myDriverRecord, selectedRoute, {
        seatCapacity: claimCapacity,
        minSeatsToDepart: claimMinSeats,
        disabledSeatNumbers: parseDisabledSeatNumbers(claimDisabledRaw, claimCapacity),
        pricePerSeatHint: claimPriceHint.trim() ? Number(claimPriceHint) : null,
        currency: 'YER',
      });
      setClaimModalOpen(false);
      setClaimDisabledRaw('');
      setClaimPriceHint('');
      setFeedback('تم تبنّي الطلب بنجاح وتحويله إلى خط سير مفتوح لحجز المقاعد.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تبنّي الطلب.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoute) return;
    clearAlerts();
    setBusy(true);
    try {
      await cancelRouteWithReason({
        route: selectedRoute,
        actor: currentUser,
        reason: cancelReason,
      });
      setCancelModalOpen(false);
      setCancelReason('');
      setFeedback('تم إلغاء الرحلة وتوثيق السبب وإرسال إشعار جماعي وفردي لكل مشارك.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إلغاء الرحلة.'));
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: SharedRouteStatus) => {
    if (!selectedRoute || nextStatus === selectedRoute.status) return;
    if (nextStatus === 'cancelled') {
      setCancelReason('');
      setCancelModalOpen(true);
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      await updateSharedRouteStatus({
        route: selectedRoute,
        nextStatus,
        actor: currentUser,
      });
      setFeedback(`تم تحديث حالة الرحلة إلى: ${SHARED_ROUTE_STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحديث حالة الرحلة.'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDisableSeat = async (seatNum: number) => {
    if (!selectedRoute) return;
    clearAlerts();
    setBusy(true);
    try {
      await toggleSeatDisabledByDriver(selectedRoute, seatNum);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تعديل حالة المقعد.'));
    } finally {
      setBusy(false);
    }
  };

  const renderRouteDetail = (route: SharedRouteRecord) => {
    const isRouteDriver = Boolean(route.driverUid && route.driverUid === currentUser.uid);
    const isParticipant = Boolean(
      (route.participantUids || []).includes(currentUser.uid) ||
        isRouteDriver ||
        route.createdByUid === currentUser.uid ||
        isAdmin
    );
    const myBooking = bookings.find(
      (b) => b.passengerUid === currentUser.uid && b.status === 'confirmed'
    );
    const hasMySeat =
      Boolean(myBooking) || Object.values(route.seatHolders || {}).includes(currentUser.uid);
    const canBook =
      !isRouteDriver &&
      !hasMySeat &&
      BOOKABLE_SHARED_ROUTE_STATUSES.includes(route.status) &&
      route.bookedSeatsCount < route.bookableSeatsCount;
    const isOpenRequest =
      route.status === 'request_open' || route.status === 'awaiting_driver';
    const isTerminal = TERMINAL_SHARED_ROUTE_STATUSES.includes(route.status);
    const confirmedBookings = bookings.filter((b) => b.status === 'confirmed');

    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => {
            setSelectedRouteId(null);
            clearAlerts();
          }}
          className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة إلى قائمة خطوط السير</span>
        </button>

        {/* Summary card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
                {route.originMode === 'passenger_request' ? 'طلب راكب مرجعي' : 'خط سير منشور من سائق معتمد'}
              </div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                {route.title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {SHARED_ROUTE_STATUS_DESCRIPTIONS[route.status]}
              </p>
            </div>
            <div
              className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold whitespace-nowrap ${statusBadgeTone(
                route.status
              )}`}
            >
              {SHARED_ROUTE_STATUS_LABELS[route.status]}
            </div>
          </div>

          {route.status === 'cancelled' && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
              <span className="font-extrabold">سبب الإلغاء: </span>
              <span>{route.cancelReason || 'غير محدد'}</span>
              <span className="block mt-1 text-[11px]">
                لا يتم نقل الحجوزات تلقائياً إلى أي رحلة أخرى؛ يمكنك حجز مقعد في خط آخر متاح.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">الانطلاق ← الوجهة</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {route.originAreaName} ← {route.destinationAreaName}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">نقطة التجمع</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {route.pickupPointName || route.originAreaName}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">المسافة الفعلية بالطرق</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {formatRoadEstimateAr(route.roadDistanceKm, route.estimatedDurationMin)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 space-y-0.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">موعد الانطلاق</div>
              <div className="font-bold text-slate-900 dark:text-white">
                {formatDateTimeAr(route.departureTime)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <strong className="text-slate-800 dark:text-slate-100">السائق: </strong>
                {route.driverName || 'بانتظار قبول سائق معتمد'}
              </span>
              {route.plateNumber && (
                <span>
                  <strong className="text-slate-800 dark:text-slate-100">المركبة: </strong>
                  {route.vehicleLabel} ({route.plateNumber})
                </span>
              )}
              {route.pricePerSeatHint && (
                <span>
                  <strong className="text-slate-800 dark:text-slate-100">إشارة الأجرة للمقعد: </strong>
                  {route.pricePerSeatHint} {route.currency || 'YER'}
                </span>
              )}
            </div>

            {route.waypointsSummary && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                المحطات على الخط: {route.waypointsSummary}
              </div>
            )}
          </div>

          {route.notes && (
            <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3">
              {route.notes}
            </p>
          )}

          {/* Action bar for Driver / Admin */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {isOpenRequest && isApprovedDriver && !isRouteDriver && (
              <button
                type="button"
                onClick={() => {
                  setClaimMinSeats(Math.max(1, route.minSeatsToDepart || 2));
                  setClaimModalOpen(true);
                }}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-extrabold cursor-pointer"
              >
                <UserPlus className="h-4 w-4" />
                <span>تبنّي هذا الطلب وتخصيص المقاعد</span>
              </button>
            )}

            {(isRouteDriver || isAdmin) && !isTerminal && (
              <>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                  <span>تحديث الحالة:</span>
                  <select
                    value={route.status}
                    disabled={busy}
                    onChange={(e) => void handleStatusChange(e.target.value as SharedRouteStatus)}
                    className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {SHARED_ROUTE_STATUS_ORDER.map((st) => (
                      <option key={st} value={st}>
                        {SHARED_ROUTE_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCancelReason('');
                    setCancelModalOpen(true);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-3.5 py-2 text-xs font-bold cursor-pointer"
                >
                  <Ban className="h-4 w-4" />
                  <span>إلغاء الرحلة بالكامل</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Seat Grid & Atomic Booking */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <span>مخطط المقاعد والحجز الذري</span>
            </h3>
            {hasMySeat && myBooking && (
              <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                لديك حجز مؤكّد للمقعد رقم #{myBooking.seatNumber}
              </span>
            )}
          </div>

          <SharedRouteSeatGrid
            route={route}
            currentUid={currentUser.uid}
            isDriver={isRouteDriver}
            canBook={canBook}
            selectedSeat={selectedSeat}
            onSelectSeat={(seat) => setSelectedSeat(seat)}
            onToggleDisableSeat={isRouteDriver && !isTerminal ? handleToggleDisableSeat : undefined}
            busy={busy}
          />

          {canBook && selectedSeat !== null && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 p-4 flex flex-col sm:flex-row sm:items-end gap-3">
              <label className="flex-1 space-y-1">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  ملاحظة نقطة الركوب (اختيارية)
                </span>
                <input
                  type="text"
                  value={pickupNote}
                  onChange={(e) => setPickupNote(e.target.value)}
                  maxLength={200}
                  placeholder="مثال: بجانب جولة الكهرباء"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </label>
              <button
                type="button"
                disabled={busy || !isOnline}
                onClick={() => void handleBookSeat()}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-5 py-2 text-xs font-extrabold disabled:opacity-50 cursor-pointer"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>تأكيد حجز المقعد #{selectedSeat}</span>
              </button>
            </div>
          )}

          {hasMySeat && !isRouteDriver && !isTerminal && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPassengerCancelOpen(true)}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-4 py-2 text-xs font-bold cursor-pointer"
              >
                <Ban className="h-4 w-4" />
                <span>إلغاء حجز مقعدي وتحريره</span>
              </button>
            </div>
          )}

          {(isRouteDriver || isAdmin) && confirmedBookings.length > 0 && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                قائمة الركاب المؤكدين ({confirmedBookings.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {confirmedBookings.map((bk) => (
                  <div
                    key={bk.id}
                    className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-extrabold text-slate-900 dark:text-white">
                        #{bk.seatNumber} — {bk.passengerName}
                      </span>
                      {bk.pickupNote && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {bk.pickupNote}
                        </div>
                      )}
                    </div>
                    {bk.passengerPhone && (
                      <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                        {bk.passengerPhone}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Live GPS Tracker & Group Chat */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <SharedRouteTrackerMap
            route={route}
            isDriver={isRouteDriver}
            isParticipant={isParticipant}
          />
          <SharedRouteChat
            route={route}
            currentUser={currentUser}
            isParticipant={isParticipant}
          />
        </div>
      </div>
    );
  };

  return (
    <div dir="rtl" className="max-w-6xl mx-auto p-3 sm:p-5 space-y-4">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Bus className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              على خط السير
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              تنسيق الرحلات المشتركة على خطوط السير، حجز المقاعد الذري، التتبع المباشر والمحادثة للمشاركين فقط.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBackHome}
          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowRight className="h-4 w-4" />
          <span>العودة للرئيسية</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'browse' as PageTab, label: 'استعراض الخطوط', icon: Route },
          { id: 'passenger_request' as PageTab, label: 'طلب راكب مرجعي', icon: Plus },
          ...(isApprovedDriver
            ? [{ id: 'driver_publish' as PageTab, label: 'نشر خط سير', icon: Bus }]
            : []),
          {
            id: 'notifications' as PageTab,
            label: unreadNotifCount > 0 ? `إشعاراتي (${unreadNotifCount})` : 'إشعاراتي',
            icon: Bell,
          },
          ...(isAdmin
            ? [{ id: 'admin' as PageTab, label: 'إدارة على خط السير', icon: ShieldCheck }]
            : []),
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setSelectedRouteId(null);
                clearAlerts();
              }}
              className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-700 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Alerts */}
      {!isOnline && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>أنت غير متصل بالإنترنت حالياً؛ حجز المقاعد وتقدير المسافة بالطرق يتطلبان اتصالاً نشطاً.</span>
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selected Route Detail View */}
      {selectedRoute && activeTab === 'browse' && renderRouteDetail(selectedRoute)}

      {/* Browse Tab */}
      {!selectedRoute && activeTab === 'browse' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث بالمنطقة أو نقطة التجمع أو السائق..."
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <select
              value={modeFilter}
              onChange={(e) =>
                setModeFilter(e.target.value as 'all' | 'driver_route' | 'passenger_request')
              }
              className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
            >
              <option value="all">الكل (خطوط السائقين وطلبات الركاب)</option>
              <option value="driver_route">خطوط منشورة من سائقين معتمدين</option>
              <option value="passenger_request">طلبات ركاب مرجعية</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | 'active' | SharedRouteStatus)
              }
              className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
            >
              <option value="active">الخطوط النشطة فقط</option>
              <option value="all">جميع الحالات (بما فيها المكتملة والملغاة)</option>
              {SHARED_ROUTE_STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {SHARED_ROUTE_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>

          {routesError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-200">
              {routesError}
            </div>
          )}

          {loadingRoutes ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-teal-700" />
              <span>جارٍ تحميل خطوط السير المشتركة...</span>
            </div>
          ) : filteredRoutes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <ClipboardList className="h-6 w-6 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                لا توجد خطوط سير مطابقة حالياً
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يمكنك إنشاء طلب راكب مرجعي ليقوم سائق معتمد بتبنّيه
                {isApprovedDriver ? ' أو نشر خط سير جديد مباشرة.' : '.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredRoutes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRouteId(r.id);
                    clearAlerts();
                  }}
                  className="text-right rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-teal-500 dark:hover:border-teal-600 p-4 space-y-3 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
                        {r.originMode === 'passenger_request' ? 'طلب راكب مرجعي' : 'خط سائق معتمد'}
                      </div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                        {r.title}
                      </h3>
                    </div>
                    <span
                      className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-extrabold ${statusBadgeTone(
                        r.status
                      )}`}
                    >
                      {SHARED_ROUTE_STATUS_LABELS[r.status]}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                      <span>{r.pickupPointName || r.originAreaName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                      <span>{formatDateTimeAr(r.departureTime)}</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                    <span>
                      المسافة: {formatRoadEstimateAr(r.roadDistanceKm, r.estimatedDurationMin)}
                    </span>
                    <span className="font-mono-tabular font-bold text-slate-800 dark:text-slate-100">
                      {r.seatCapacity > 0 && r.bookableSeatsCount > 0
                        ? `المقاعد: ${r.bookedSeatsCount}/${r.bookableSeatsCount}`
                        : `حد أدنى مطلوب: ${r.minSeatsToDepart}`}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Passenger Reference Request Form */}
      {activeTab === 'passenger_request' && (
        <form
          onSubmit={handleSubmitPassengerRequest}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 max-w-2xl"
        >
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              إنشاء طلب راكب مرجعي على خط السير
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              يمكن لأي راكب نشر طلب لخط سير يبحث عنه؛ يظهر الطلب للسائقين المعتمدين لتبنّيه وتحويله إلى خط مفتوح لحجز المقاعد.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">منطقة الانطلاق *</span>
              <select
                required
                value={reqOriginId}
                onChange={(e) => setReqOriginId(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="">اختر منطقة الانطلاق</option>
                {areaOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">منطقة الوجهة *</span>
              <select
                required
                value={reqDestId}
                onChange={(e) => setReqDestId(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="">اختر منطقة الوجهة</option>
                {areaOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {reqEstimate && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
              <span className="font-bold">تقدير المسافة الفعلية بالطرق: </span>
              <span>{reqEstimate || ROAD_ESTIMATE_UNAVAILABLE_AR}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">عنوان مختصر (اختياري)</span>
              <input
                type="text"
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                maxLength={120}
                placeholder="مثال: صباحي من المنصورة إلى كريتر"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">نقطة التجمع المقترحة</span>
              <input
                type="text"
                value={reqPickupPoint}
                onChange={(e) => setReqPickupPoint(e.target.value)}
                maxLength={140}
                placeholder="مثال: جولة كالتكس"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">موعد الانطلاق المفضّل *</span>
              <input
                required
                type="datetime-local"
                value={reqDeparture}
                onChange={(e) => setReqDeparture(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">الحد الأدنى المقترح للانطلاق</span>
              <input
                type="number"
                min={1}
                max={30}
                value={reqMinSeats}
                onChange={(e) => setReqMinSeats(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-bold text-slate-700 dark:text-slate-200">المحطات أو المسار المقترح</span>
            <input
              type="text"
              value={reqWaypoints}
              onChange={(e) => setReqWaypoints(e.target.value)}
              maxLength={250}
              placeholder="مثال: جولة كالتكس، الخط البحري، خور مكسر"
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1 text-xs">
            <span className="font-bold text-slate-700 dark:text-slate-200">ملاحظات إضافية</span>
            <textarea
              rows={2}
              value={reqNotes}
              onChange={(e) => setReqNotes(e.target.value)}
              maxLength={400}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-slate-900 dark:text-white"
            />
          </label>

          <button
            type="submit"
            disabled={busy || !isOnline}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-5 py-2.5 text-xs font-extrabold disabled:opacity-50 cursor-pointer"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>نشر طلب الراكب المرجعي</span>
          </button>
        </form>
      )}

      {/* Driver Publish Form */}
      {activeTab === 'driver_publish' && isApprovedDriver && (
        <form
          onSubmit={handleSubmitDriverRoute}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 max-w-2xl"
        >
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              نشر خط سير جديد (مركبة معتمدة)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              المركبة: {myDriverRecord?.vehicleModel || 'مركبة معتمدة'} ({myDriverRecord?.plateNumber})
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">منطقة الانطلاق *</span>
              <select
                required
                value={drvOriginId}
                onChange={(e) => setDrvOriginId(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="">اختر منطقة الانطلاق</option>
                {areaOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">منطقة الوجهة *</span>
              <select
                required
                value={drvDestId}
                onChange={(e) => setDrvDestId(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="">اختر منطقة الوجهة</option>
                {areaOptions.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {drvEstimate && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
              <span className="font-bold">تقدير المسافة الفعلية بالطرق: </span>
              <span>{drvEstimate}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">عنوان الخط</span>
              <input
                type="text"
                value={drvTitle}
                onChange={(e) => setDrvTitle(e.target.value)}
                maxLength={120}
                placeholder="مثال: خط الجامعة الصباحي"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">نقطة التجمع *</span>
              <input
                required
                type="text"
                value={drvPickupPoint}
                onChange={(e) => setDrvPickupPoint(e.target.value)}
                maxLength={140}
                placeholder="مثال: أمام مول عدن"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">عدد المقاعد الكلي *</span>
              <input
                required
                type="number"
                min={1}
                max={40}
                value={drvCapacity}
                onChange={(e) => setDrvCapacity(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">الحد الأدنى للانطلاق *</span>
              <input
                required
                type="number"
                min={1}
                max={drvCapacity}
                value={drvMinSeats}
                onChange={(e) => setDrvMinSeats(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">إشارة أجرة المقعد (YER)</span>
              <input
                type="number"
                min={0}
                value={drvPriceHint}
                onChange={(e) => setDrvPriceHint(e.target.value)}
                placeholder="اختياري"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">موعد الانطلاق *</span>
              <input
                required
                type="datetime-local"
                value={drvDeparture}
                onChange={(e) => setDrvDeparture(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-200">مقاعد معطّلة مبدئياً (أرقام مفصولة بفاصلة)</span>
              <input
                type="text"
                value={drvDisabledRaw}
                onChange={(e) => setDrvDisabledRaw(e.target.value)}
                placeholder="مثال: 1, 2"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-bold text-slate-700 dark:text-slate-200">المحطات على خط السير</span>
            <input
              type="text"
              value={drvWaypoints}
              onChange={(e) => setDrvWaypoints(e.target.value)}
              maxLength={250}
              placeholder="مثال: المنصورة، جولة سفينة، خور مكسر، كريتر"
              className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1 text-xs">
            <span className="font-bold text-slate-700 dark:text-slate-200">ملاحظات للركاب</span>
            <textarea
              rows={2}
              value={drvNotes}
              onChange={(e) => setDrvNotes(e.target.value)}
              maxLength={400}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-slate-900 dark:text-white"
            />
          </label>

          <button
            type="submit"
            disabled={busy || !isOnline}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-5 py-2.5 text-xs font-extrabold disabled:opacity-50 cursor-pointer"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>نشر خط السير</span>
          </button>
        </form>
      )}

      {/* Notifications Tab */}
      {activeTab === 'notifications' && (
        <div className="space-y-3">
          {notifications.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500">
              لا توجد إشعارات لخدمة «على خط السير» حالياً.
            </div>
          ) : (
            notifications.map((n) => {
              const isRead = (n.readByUids || []).includes(currentUser.uid);
              return (
                <div
                  key={n.id}
                  className={`rounded-2xl border p-4 flex flex-wrap items-start justify-between gap-3 ${
                    isRead
                      ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      : 'border-teal-300 dark:border-teal-700 bg-teal-50/50 dark:bg-teal-950/30'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-bold text-teal-700 dark:text-teal-400">
                        {n.scope === 'group' ? 'إشعار جماعي' : 'إشعار فردي'}
                      </span>
                      <span className="text-slate-400">{formatNotifTimestamp(n.createdAt)}</span>
                    </div>
                    <h3 className="text-xs font-extrabold text-slate-900 dark:text-white">
                      {n.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRouteId(n.routeId);
                        setActiveTab('browse');
                      }}
                      className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      فتح الرحلة
                    </button>
                    {!isRead && (
                      <button
                        type="button"
                        onClick={() => void markSharedRouteNotificationRead(n.id)}
                        className="min-h-[34px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-1 text-[11px] font-bold cursor-pointer"
                      >
                        تحديد كمقروء
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Admin Panel Tab */}
      {activeTab === 'admin' && isAdmin && (
        <SharedRouteAdminPanel
          routes={routes}
          currentUser={currentUser}
          onInspectRoute={(r) => {
            setSelectedRouteId(r.id);
            setActiveTab('browse');
          }}
        />
      )}

      {/* Claim Passenger Request Modal */}
      {claimModalOpen && selectedRoute && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !busy && setClaimModalOpen(false)}
        >
          <form
            onSubmit={handleClaimRequest}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              تبنّي طلب خط السير: {selectedRoute.title}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-bold text-slate-700 dark:text-slate-300">عدد المقاعد الكلي</span>
                <input
                  required
                  type="number"
                  min={1}
                  max={40}
                  value={claimCapacity}
                  onChange={(e) => setClaimCapacity(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-900 dark:text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700 dark:text-slate-300">الحد الأدنى للانطلاق</span>
                <input
                  required
                  type="number"
                  min={1}
                  max={claimCapacity}
                  value={claimMinSeats}
                  onChange={(e) => setClaimMinSeats(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-900 dark:text-white"
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">مقاعد معطّلة مبدئياً (اختياري)</span>
              <input
                type="text"
                value={claimDisabledRaw}
                onChange={(e) => setClaimDisabledRaw(e.target.value)}
                placeholder="مثال: 1, 2"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-900 dark:text-white"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">إشارة أجرة المقعد (YER - اختياري)</span>
              <input
                type="number"
                min={0}
                value={claimPriceHint}
                onChange={(e) => setClaimPriceHint(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-900 dark:text-white"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setClaimModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 text-xs font-bold cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>تأكيد التبنّي ونشر الخط</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Driver / Admin Route Cancel Modal */}
      {cancelModalOpen && selectedRoute && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !busy && setCancelModalOpen(false)}
        >
          <form
            onSubmit={handleCancelRoute}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              إلغاء الرحلة بالكامل: {selectedRoute.title}
            </h3>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">
                سبب الإلغاء (إلزامي ويُرسل كإشعار جماعي وفردي لكل راكب)
              </span>
              <textarea
                required
                minLength={3}
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="مثال: عطل مفاجئ في المركبة"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-slate-900 dark:text-white"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setCancelModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={busy || cancelReason.trim().length < 3}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>تأكيد الإلغاء وإشعار الجميع</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Passenger Cancel Booking Modal */}
      {passengerCancelOpen && selectedRoute && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => !busy && setPassengerCancelOpen(false)}
        >
          <form
            onSubmit={handlePassengerCancel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              إلغاء حجز مقعدك
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              سيُحرَّر مقعدك فوراً ليصبح متاحاً للركاب الآخرين وسيصل إشعار للسائق.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">السبب (اختياري)</span>
              <input
                type="text"
                value={passengerCancelReason}
                onChange={(e) => setPassengerCancelReason(e.target.value)}
                maxLength={250}
                placeholder="مثال: تغيّر موعدي"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-slate-900 dark:text-white"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPassengerCancelOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 text-xs font-bold cursor-pointer"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>تأكيد إلغاء المقعد</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
