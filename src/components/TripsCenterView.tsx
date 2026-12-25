import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  History,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  MessageSquareWarning,
  Navigation,
  Phone,
  Play,
  RefreshCw,
  ShieldCheck,
  Star,
  XCircle,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import {
  auth,
  formatFirebaseAuthErrorAr,
  formatFirestoreErrorMessageAr,
  googleProvider,
} from '../lib/firebase';
import { usePriceVisibility } from '../contexts/PriceVisibilityContext';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import { sanitizeTelHref, sanitizeWhatsAppHref } from '../lib/sanitize';
import { formatRelativeAgeArabic } from '../services/busLocationService';
import {
  toggleDriverAvailability,
  updateDriverDefaultPrice,
  validateDriverDefaultPrice,
} from '../services/driverService';
import {
  driverAcceptTripRequest,
  driverRejectTripRequest,
  fetchAllTripRequestsForStaff,
  fetchAllTripsForStaff,
  passengerCancelTripRequest,
  passengerConfirmTripAndCreate,
  subscribeDriverTripRequests,
  subscribeDriverTrips,
  subscribePassengerTripRequests,
  subscribePassengerTrips,
  updateTripLifecycle,
} from '../services/tripService';
import {
  subscribeDriverRatings,
  subscribeMySubmittedRatings,
} from '../services/ratingService';
import {
  APP_CURRENCY_LABEL_AR,
  DRIVER_AVAILABILITY_LABELS,
  HIDDEN_PRICE_LABEL_AR,
  type DriverAvailabilityStatus,
  type DriverRecord,
  TRIP_REQUEST_STATUS_LABELS,
  TRIP_STATUS_LABELS,
  type TripRatingRecord,
  type TripRecord,
  type TripRequestRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';
import { DriverAvailabilityControl } from './DriverAvailabilityControl';
import { DriverDefaultPriceCard } from './DriverDefaultPriceCard';
import { TripRatingModal } from './TripRatingModal';
import {
  type DriverAvailabilitySchedule,
  saveLocalDriverSchedule,
} from '../utils/driverAvailability';

interface TripsCenterViewProps {
  profile: UserProfile;
  myDriverRecord: DriverRecord | null;
  isOnline: boolean;
  isStaffViewer: boolean;
  onDriverUpdated?: (next: DriverRecord) => void;
  onNavigateToMap?: () => void;
  onOpenChatWithParticipant?: (target: {
    passengerUid: string;
    passengerName: string;
    driverUid: string;
    driverName: string;
    driverId: string;
    driverCode: string;
    tripId?: string;
  }) => Promise<void> | void;
  onOpenComplaintWithTrip?: (trip: TripRecord) => void;
}

export const TripsCenterView: React.FC<TripsCenterViewProps> = ({
  profile,
  myDriverRecord,
  isOnline,
  isStaffViewer,
  onDriverUpdated,
  onNavigateToMap,
  onOpenChatWithParticipant,
  onOpenComplaintWithTrip,
}) => {
  const isApprovedDriver = myDriverRecord?.approvalStatus === 'approved';
  const userSwitchedTabRef = useRef(false);
  const [activeTab, setActiveTab] = useState<'passenger' | 'driver' | 'history' | 'staff'>(
    isApprovedDriver ? 'driver' : 'passenger'
  );

  useEffect(() => {
    if (isApprovedDriver && !userSwitchedTabRef.current) {
      setActiveTab('driver');
    }
  }, [isApprovedDriver]);

  const [passengerRequests, setPassengerRequests] = useState<TripRequestRecord[]>([]);
  const [passengerTrips, setPassengerTrips] = useState<TripRecord[]>([]);
  const [driverRequests, setDriverRequests] = useState<TripRequestRecord[]>([]);
  const [driverTrips, setDriverTrips] = useState<TripRecord[]>([]);

  const [staffRequests, setStaffRequests] = useState<TripRequestRecord[]>([]);
  const [staffTrips, setStaffTrips] = useState<TripRecord[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [togglingAvail, setTogglingAvail] = useState(false);

  const { canViewAllPrices } = usePriceVisibility();

  // Driver inline response controls keyed by requestId
  const [fareDrafts, setFareDrafts] = useState<Record<string, string>>({});
  const [saveAsDefaultByReq, setSaveAsDefaultByReq] = useState<Record<string, boolean>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [rejectDrafts, setRejectDrafts] = useState<Record<string, string>>({});
  const [rejectOpenId, setRejectOpenId] = useState<string | null>(null);

  const [cancelTripOpenId, setCancelTripOpenId] = useState<string | null>(null);
  const [cancelReasonDraft, setCancelReasonDraft] = useState('');

  // Stage 7: Post-trip ratings
  const [mySubmittedRatings, setMySubmittedRatings] = useState<TripRatingRecord[]>([]);
  const [driverReceivedRatings, setDriverReceivedRatings] = useState<TripRatingRecord[]>([]);
  const [ratingTargetTrip, setRatingTargetTrip] = useState<TripRecord | null>(null);

  // Quick Google sign-in helper for local phone sessions
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [authUnauthorizedDomain, setAuthUnauthorizedDomain] = useState<string | null>(null);
  const [authPopupBlocked, setAuthPopupBlocked] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const firebaseUser = useFirebaseAuthUser();
  const isFirebaseAuthenticated = Boolean(firebaseUser);

  useEffect(() => {
    const unsubPassReq = subscribePassengerTripRequests(
      profile.uid,
      setPassengerRequests,
      (err) =>
        setErrorMsg((prev) =>
          prev || formatFirestoreErrorMessageAr(err, 'تعذر مزامنة طلبات المشاوير.')
        )
    );
    const unsubPassTrips = subscribePassengerTrips(
      profile.uid,
      setPassengerTrips,
      (err) =>
        setErrorMsg((prev) =>
          prev || formatFirestoreErrorMessageAr(err, 'تعذر مزامنة المشاوير النشطة.')
        )
    );

    const unsubMyRatings = subscribeMySubmittedRatings(profile.uid, setMySubmittedRatings);

    let unsubDrvReq = () => {};
    let unsubDrvTrips = () => {};
    let unsubDrvRatings = () => {};
    if (isApprovedDriver) {
      unsubDrvReq = subscribeDriverTripRequests(profile.uid, setDriverRequests);
      unsubDrvTrips = subscribeDriverTrips(profile.uid, setDriverTrips);
      unsubDrvRatings = subscribeDriverRatings(profile.uid, setDriverReceivedRatings);
    }

    return () => {
      unsubPassReq();
      unsubPassTrips();
      unsubMyRatings();
      unsubDrvReq();
      unsubDrvTrips();
      unsubDrvRatings();
    };
  }, [profile.uid, isApprovedDriver, isFirebaseAuthenticated]);

  const loadStaffOverview = async () => {
    if (!isStaffViewer || !isOnline || !isFirebaseAuthenticated) return;
    setLoadingStaff(true);
    try {
      const [reqs, trps] = await Promise.all([
        fetchAllTripRequestsForStaff(),
        fetchAllTripsForStaff(),
      ]);
      setStaffRequests(reqs);
      setStaffTrips(trps);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل سجل المشاوير الإداري.'));
    } finally {
      setLoadingStaff(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'staff' && isStaffViewer) {
      loadStaffOverview();
    }
  }, [activeTab, isStaffViewer, isFirebaseAuthenticated]);

  const handleAvailabilityChange = async (
    status: DriverAvailabilityStatus,
    schedule?: DriverAvailabilitySchedule
  ) => {
    if (!myDriverRecord) return;
    setTogglingAvail(true);
    setErrorMsg(null);
    if (schedule) {
      saveLocalDriverSchedule(myDriverRecord.id, schedule);
    }
    try {
      const updated = await toggleDriverAvailability(myDriverRecord, status);
      const enriched: DriverRecord = schedule
        ? {
            ...updated,
            is24Hours: schedule.is24Hours,
            availabilityMode: schedule.availabilityMode,
            availableFrom: schedule.availableFrom,
            availableTo: schedule.availableTo,
          }
        : updated;
      onDriverUpdated?.(enriched);
      const statusLabel = status === 'offline' ? 'غير متاح' : DRIVER_AVAILABILITY_LABELS[status];
      setSuccessMsg(
        !isOnline || !isFirebaseAuthenticated
          ? `تم حفظ حالتك (${statusLabel}) محلياً وستُزامَن تلقائياً عند عودة الاتصال.`
          : `تم تحديث حالتك التشغيلية إلى: ${statusLabel}`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحديث حالة التوفر.'));
    } finally {
      setTogglingAvail(false);
    }
  };

  const handleDriverAccept = async (req: TripRequestRecord) => {
    setBusyId(req.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const defaultOrEst =
        myDriverRecord?.defaultPrice && myDriverRecord.defaultPrice > 0
          ? myDriverRecord.defaultPrice
          : req.estimatedFareYer;
      const rawFare = fareDrafts[req.id] ?? String(defaultOrEst);
      const check = validateDriverDefaultPrice(rawFare);
      if (!check.valid) {
        setErrorMsg(check.error || 'يرجى إدخال سعر صحيح وموجب.');
        return;
      }
      const proposed = check.value;
      const note = noteDrafts[req.id] || '';
      await driverAcceptTripRequest(profile, req, proposed, note);

      // Persist as driver's default price when checked (enabled by default)
      const shouldSaveDefault = saveAsDefaultByReq[req.id] !== false;
      if (shouldSaveDefault && myDriverRecord && proposed !== myDriverRecord.defaultPrice) {
        try {
          const updatedDriver = await updateDriverDefaultPrice(profile, myDriverRecord, proposed);
          onDriverUpdated?.(updatedDriver);
        } catch {
          // Non-blocking if default price save fails after request acceptance
        }
      }

      setSuccessMsg(
        `تم إرسال موافقتك على طلب ${req.passengerName} بسعر ${proposed.toLocaleString('en-US')} ${APP_CURRENCY_LABEL_AR}. بانتظار التأكيد النهائي من الراكب.`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر قبول الطلب.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDriverReject = async (req: TripRequestRecord) => {
    setBusyId(req.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await driverRejectTripRequest(profile, req, rejectDrafts[req.id] || '');
      setRejectOpenId(null);
      setSuccessMsg('تم رفض الطلب وإبلاغ الراكب.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر رفض الطلب.'));
    } finally {
      setBusyId(null);
    }
  };

  const handlePassengerConfirm = async (req: TripRequestRecord) => {
    setBusyId(req.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const trip = await passengerConfirmTripAndCreate(profile, req);
      setSuccessMsg(
        `تم التأكيد النهائي بنجاح! رقم المشوار: ${trip.tripCode} — يمكنك المتابعة الآن.`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إتمام التأكيد النهائي للمشوار.'));
    } finally {
      setBusyId(null);
    }
  };

  const handlePassengerCancelReq = async (req: TripRequestRecord) => {
    setBusyId(req.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await passengerCancelTripRequest(profile, req, 'تم الإلغاء من الراكب');
      setSuccessMsg('تم إلغاء طلب المشوار.');
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر إلغاء الطلب.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleTripLifecycle = async (
    trip: TripRecord,
    nextStatus: 'driver_en_route' | 'in_progress' | 'completed' | 'cancelled',
    reason = ''
  ) => {
    setBusyId(trip.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateTripLifecycle(profile, trip, nextStatus, reason);
      setCancelTripOpenId(null);
      setCancelReasonDraft('');
      if (nextStatus === 'completed' && myDriverRecord && trip.driverUid === profile.uid) {
        onDriverUpdated?.({
          ...myDriverRecord,
          availabilityStatus: 'available',
          tripsCount: myDriverRecord.tripsCount + 1,
        });
      } else if (
        (nextStatus === 'driver_en_route' || nextStatus === 'in_progress') &&
        myDriverRecord &&
        trip.driverUid === profile.uid
      ) {
        onDriverUpdated?.({ ...myDriverRecord, availabilityStatus: 'busy' });
      } else if (nextStatus === 'cancelled' && myDriverRecord && trip.driverUid === profile.uid) {
        onDriverUpdated?.({ ...myDriverRecord, availabilityStatus: 'available' });
      }
      setSuccessMsg(
        nextStatus === 'completed'
          ? `تم إتمام المشوار ${trip.tripCode} بنجاح!`
          : `تم تحديث حالة المشوار ${trip.tripCode} إلى: ${TRIP_STATUS_LABELS[nextStatus]}`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحديث حالة المشوار.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickGoogleSignIn = async () => {
    if (!isOnline) return;
    setSigningInGoogle(true);
    setErrorMsg(null);
    setAuthUnauthorizedDomain(null);
    setAuthPopupBlocked(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const details = formatFirebaseAuthErrorAr(err);
      setErrorMsg(details.message);
      if (details.unauthorizedDomain) setAuthUnauthorizedDomain(details.unauthorizedDomain);
      if (details.popupBlocked) setAuthPopupBlocked(true);
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // ignore
    }
  };

  const activePassengerReqs = useMemo(
    () =>
      passengerRequests.filter(
        (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
      ),
    [passengerRequests]
  );

  const activePassengerTrips = useMemo(
    () =>
      passengerTrips.filter(
        (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
      ),
    [passengerTrips]
  );

  const activeDriverReqs = useMemo(
    () =>
      driverRequests.filter(
        (r) => r.status === 'pending_driver' || r.status === 'accepted_by_driver'
      ),
    [driverRequests]
  );

  const activeDriverTrips = useMemo(
    () =>
      driverTrips.filter(
        (t) => t.status === 'confirmed' || t.status === 'driver_en_route' || t.status === 'in_progress'
      ),
    [driverTrips]
  );

  const historyTrips = useMemo(() => {
    const map = new Map<string, TripRecord>();
    [...passengerTrips, ...driverTrips]
      .filter((t) => t.status === 'completed' || t.status === 'cancelled')
      .forEach((t) => map.set(t.id, t));
    return Array.from(map.values());
  }, [passengerTrips, driverTrips]);

  const historyRequests = useMemo(() => {
    const map = new Map<string, TripRequestRecord>();
    [...passengerRequests, ...driverRequests]
      .filter(
        (r) =>
          r.status === 'rejected_by_driver' ||
          r.status === 'cancelled_by_passenger' ||
          r.status === 'expired'
      )
      .forEach((r) => map.set(r.id, r));
    return Array.from(map.values());
  }, [passengerRequests, driverRequests]);

  const ratingsByTripId = useMemo(() => {
    const map = new Map<string, TripRatingRecord>();
    [...mySubmittedRatings, ...driverReceivedRatings].forEach((r) => map.set(r.tripId, r));
    return map;
  }, [mySubmittedRatings, driverReceivedRatings]);

  const renderTripCard = (trip: TripRecord, rolePerspective: 'passenger' | 'driver') => {
    const existingRating = ratingsByTripId.get(trip.id);
    const otherPhone = rolePerspective === 'driver' ? trip.passengerPhone : trip.driverPhone;
    const otherName = rolePerspective === 'driver' ? trip.passengerName : trip.driverName;
    const isTerminal = trip.status === 'completed' || trip.status === 'cancelled';

    const statusTextColor =
      trip.status === 'completed'
        ? 'text-emerald-700 dark:text-emerald-400'
        : trip.status === 'cancelled'
        ? 'text-rose-700 dark:text-rose-400'
        : trip.status === 'in_progress'
        ? 'text-teal-700 dark:text-teal-300'
        : 'text-amber-700 dark:text-amber-300';

    return (
      <div
        key={trip.id}
        className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono-tabular">
              <strong className="text-teal-800 dark:text-teal-300">{trip.tripCode}</strong>
              <span aria-hidden="true">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                {formatRelativeAgeArabic(String(trip.createdAt || ''))}
              </span>
            </div>
            <h3 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
              {trip.originLabel} ← {trip.destinationLabel}
            </h3>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {rolePerspective === 'driver' ? (
                <span>الراكب: <strong>{trip.passengerName}</strong></span>
              ) : (
                <span>
                  الكابتن: <strong>{trip.driverName}</strong> ({trip.driverCode} · {trip.plateNumber})
                </span>
              )}
              <span aria-hidden="true"> · </span>
              <span className="font-mono-tabular">{trip.passengersCount} راكب</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono-tabular">{trip.distanceKm} كم</span>
            </div>
          </div>

          <div className="text-left shrink-0 space-y-0.5">
            <div className={`text-xs font-extrabold ${statusTextColor}`}>
              {TRIP_STATUS_LABELS[trip.status]}
            </div>
            {rolePerspective === 'driver' || canViewAllPrices ? (
              <div className="text-sm font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                {trip.fareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
              </div>
            ) : (
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {HIDDEN_PRICE_LABEL_AR}
              </div>
            )}
          </div>
        </div>

        {/* Contact Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-2">
            <a
              href={sanitizeTelHref(otherPhone)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Phone className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              <span>اتصال بـ {otherName.split(' ')[0]}</span>
            </a>
            <a
              href={sanitizeWhatsAppHref(
                otherPhone,
                `السلام عليكم، بخصوص المشوار رقم ${trip.tripCode} (${trip.originLabel} ← ${trip.destinationLabel}) عبر تطبيق على وين.`
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-700/30 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1.5 font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>واتساب</span>
            </a>
            {onOpenChatWithParticipant && (
              <button
                type="button"
                onClick={() =>
                  onOpenChatWithParticipant({
                    passengerUid: trip.passengerUid,
                    passengerName: trip.passengerName,
                    driverUid: trip.driverUid,
                    driverName: trip.driverName,
                    driverId: trip.driverId,
                    driverCode: trip.driverCode,
                    tripId: trip.id,
                  })
                }
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-teal-700/30 bg-teal-50/70 dark:bg-teal-950/50 px-3 py-1.5 font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-100"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>محادثة داخلية</span>
              </button>
            )}
          </div>

          {/* Active Lifecycle Controls */}
          {!isTerminal && (
            <div className="flex flex-wrap items-center gap-2">
              {rolePerspective === 'driver' && trip.status === 'confirmed' && (
                <button
                  type="button"
                  disabled={busyId === trip.id}
                  onClick={() => handleTripLifecycle(trip, 'driver_en_route')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-1.5 font-bold disabled:opacity-50"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  <span>أنا في طريقي للراكب</span>
                </button>
              )}

              {rolePerspective === 'driver' &&
                (trip.status === 'confirmed' || trip.status === 'driver_en_route') && (
                  <button
                    type="button"
                    disabled={busyId === trip.id}
                    onClick={() => handleTripLifecycle(trip, 'in_progress')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-teal-800 hover:bg-teal-900 text-white px-3.5 py-1.5 font-bold disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>بدء المشوار</span>
                  </button>
                )}

              {rolePerspective === 'driver' && trip.status === 'in_progress' && (
                <button
                  type="button"
                  disabled={busyId === trip.id}
                  onClick={() => handleTripLifecycle(trip, 'completed')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-1.5 font-bold disabled:opacity-50"
                >
                  {busyId === trip.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>إنهاء وإتمام المشوار</span>
                </button>
              )}

              {(trip.status === 'confirmed' || trip.status === 'driver_en_route') && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelTripOpenId((prev) => (prev === trip.id ? null : trip.id));
                    setCancelReasonDraft('');
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3 py-1.5 font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>إلغاء</span>
                </button>
              )}
            </div>
          )}

          {/* Post-trip Rating & Complaint Actions (Stage 7) */}
          <div className="flex flex-wrap items-center gap-2">
            {trip.status === 'completed' && existingRating && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300 font-mono-tabular">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                <span>تقييم الكابتن: {existingRating.driverStars}/5</span>
              </span>
            )}

            {trip.status === 'completed' &&
              rolePerspective === 'passenger' &&
              !existingRating &&
              (isFirebaseAuthenticated || !isOnline) && (
                <button
                  type="button"
                  onClick={() => setRatingTargetTrip(trip)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2 font-bold whitespace-nowrap"
                >
                  <Star className="h-3.5 w-3.5 fill-current" />
                  <span>تقييم المشوار والسائق</span>
                </button>
              )}

            {onOpenComplaintWithTrip && (isFirebaseAuthenticated || !isOnline) && (
              <button
                type="button"
                onClick={() => onOpenComplaintWithTrip(trip)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 font-bold text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 hover:border-rose-200 dark:hover:border-rose-800 whitespace-nowrap"
              >
                <MessageSquareWarning className="h-3.5 w-3.5" />
                <span>شكوى</span>
              </button>
            )}
          </div>
        </div>

        {cancelTripOpenId === trip.id && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3 space-y-2 text-xs">
            <label className="block font-bold text-rose-900 dark:text-rose-200">
              سبب إلغاء المشوار
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={cancelReasonDraft}
                onChange={(e) => setCancelReasonDraft(e.target.value)}
                placeholder="مثال: طارئ مفاجئ / تأخر الموعد"
                className="flex-1 min-w-[180px] min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
              />
              <button
                type="button"
                disabled={busyId === trip.id}
                onClick={() => handleTripLifecycle(trip, 'cancelled', cancelReasonDraft)}
                className="min-h-[44px] rounded-xl bg-rose-700 hover:bg-rose-800 text-white px-4 py-2 font-bold disabled:opacity-50 whitespace-nowrap"
              >
                {busyId === trip.id ? 'جاري الإلغاء...' : 'تأكيد الإلغاء'}
              </button>
            </div>
          </div>
        )}

        {trip.status === 'cancelled' && trip.cancellationReason && (
          <div className="text-[11px] text-rose-700 dark:text-rose-300">
            سبب الإلغاء: {trip.cancellationReason}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Role Tabs */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Navigation className="h-5 w-5 text-teal-700 dark:text-teal-400" />
              <span>مركز المشاوير والطلبات (الموافقة المتبادلة)</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              متابعة الطلبات، الموافقة المزدوجة (الراكب ← السائق ← تأكيد الراكب النهائي)، وتشغيل مراحل المشوار.
            </p>
          </div>

          {onNavigateToMap && (
            <button
              type="button"
              onClick={onNavigateToMap}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold whitespace-nowrap"
            >
              <MapPin className="h-4 w-4" />
              <span>طلب مشوار جديد من الخريطة</span>
            </button>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          {isApprovedDriver && (
            <button
              type="button"
              onClick={() => {
                userSwitchedTabRef.current = true;
                setActiveTab('driver');
              }}
              className={`min-h-[44px] rounded-xl px-4 py-2 font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                activeTab === 'driver'
                  ? 'bg-teal-700 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Bus className="h-4 w-4" />
              <span>لوحة السائق التشغيلية</span>
              {(activeDriverReqs.length > 0 || activeDriverTrips.length > 0) && (
                <span className="font-mono-tabular bg-amber-400 text-slate-950 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold">
                  {activeDriverReqs.length + activeDriverTrips.length}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setActiveTab('passenger');
            }}
            className={`min-h-[44px] rounded-xl px-4 py-2 font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'passenger'
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Navigation className="h-4 w-4" />
            <span>طلباتي ومشاويري كراكب</span>
            {(activePassengerReqs.length > 0 || activePassengerTrips.length > 0) && (
              <span className="font-mono-tabular bg-amber-400 text-slate-950 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold">
                {activePassengerReqs.length + activePassengerTrips.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              userSwitchedTabRef.current = true;
              setActiveTab('history');
            }}
            className={`min-h-[44px] rounded-xl px-4 py-2 font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeTab === 'history'
                ? 'bg-teal-700 dark:bg-teal-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <History className="h-4 w-4" />
            <span>السجل ({historyTrips.length + historyRequests.length})</span>
          </button>

          {isStaffViewer && (
            <button
              type="button"
              onClick={() => {
                userSwitchedTabRef.current = true;
                setActiveTab('staff');
              }}
              className={`min-h-[44px] rounded-xl px-4 py-2 font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                activeTab === 'staff'
                  ? 'bg-teal-700 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              <span>رقابة الإدارة</span>
            </button>
          )}
        </div>
      </div>

      {/* Local Session Warning */}
      {!isFirebaseAuthenticated && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <strong>وضع الجلسة المحلية:</strong> لعرض وتأكيد المشاوير المباشرة مع السائقين أو الركاب، يلزم ربط جلسة مصادقة سحابية (Google).
          </div>
          {isOnline && (
            <button
              type="button"
              onClick={handleQuickGoogleSignIn}
              disabled={signingInGoogle}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3.5 py-2 font-bold disabled:opacity-50 shrink-0 whitespace-nowrap"
            >
              {signingInGoogle && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>ربط بحساب Google الآن</span>
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          {authUnauthorizedDomain && (
            <div className="rounded-lg bg-white/80 dark:bg-slate-900/80 border border-rose-200 dark:border-rose-800 p-2.5 flex items-center justify-between gap-2 text-[11px]">
              <code dir="ltr" className="font-mono-tabular break-all">
                {authUnauthorizedDomain}
              </code>
              <button
                type="button"
                onClick={() => handleCopyDomain(authUnauthorizedDomain)}
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-bold"
              >
                {copiedDomain ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                <span>{copiedDomain ? 'تم النسخ' : 'نسخ'}</span>
              </button>
            </div>
          )}
          {authPopupBlocked && typeof window !== 'undefined' && (
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-800 text-white px-3 py-1.5 text-[11px] font-bold"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>فتح التطبيق في تبويب مستقل لتسجيل الدخول</span>
            </a>
          )}
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TAB 1: DRIVER OPERATIONAL PANEL */}
      {activeTab === 'driver' && isApprovedDriver && myDriverRecord && (
        <div className="space-y-4">
          {/* Quick Availability Schedule & Stats Strip */}
          <DriverAvailabilityControl
            driver={myDriverRecord}
            busy={togglingAvail}
            onStatusChange={handleAvailabilityChange}
            onScheduleSaved={(nextDrv, msg) => {
              onDriverUpdated?.(nextDrv);
              setSuccessMsg(msg);
            }}
            onError={(msg) => setErrorMsg(msg)}
          />

          <DriverDefaultPriceCard
            actor={profile}
            driver={myDriverRecord}
            isOnline={isOnline}
            onDriverUpdated={(drv) => onDriverUpdated?.(drv)}
            compact
          />

          {/* Driver Active Trips */}
          {activeDriverTrips.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                المشاوير المؤكدة والجارية ({activeDriverTrips.length})
              </h2>
              {activeDriverTrips.map((t) => renderTripCard(t, 'driver'))}
            </div>
          )}

          {/* Incoming Trip Requests Queue */}
          <div className="space-y-3">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              طلبات المشاوير الواردة إليك ({activeDriverReqs.length})
            </h2>

            {activeDriverReqs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center text-xs text-slate-500">
                لا توجد طلبات واردة جديدة حالياً. تأكد من أن حالتك «متاح الآن» وأن مشاركة الموقع مفعّلة في خريطة عدن.
              </div>
            ) : (
              activeDriverReqs.map((req) => (
                <div
                  key={req.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold text-teal-800 dark:text-teal-300">
                        {TRIP_REQUEST_STATUS_LABELS[req.status]} · {formatRelativeAgeArabic(String(req.createdAt || ''))}
                      </div>
                      <h3 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
                        {req.originLabel} ← {req.destinationLabel}
                      </h3>
                      <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        الراكب: <strong>{req.passengerName}</strong> ·{' '}
                        <span className="font-mono-tabular">{req.passengersCount} راكب</span> ·{' '}
                        <span className="font-mono-tabular">{req.distanceKm} كم</span>
                      </div>
                      {req.passengerNote && (
                        <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 rounded-lg px-2.5 py-1.5">
                          ملاحظة الراكب: {req.passengerNote}
                        </p>
                      )}
                    </div>

                    <div className="text-left shrink-0">
                      <div className="text-[11px] text-slate-500">
                        {req.pricingSource === 'official' ? 'التسعيرة الرسمية' : 'السعر المقدر'}
                      </div>
                      <div className="text-base font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                        {req.estimatedFareYer.toLocaleString('en-US')} ر.ي
                      </div>
                    </div>
                  </div>

                  {req.status === 'pending_driver' ? (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-4">
                          <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                            سعر الرحلة المقترح ({APP_CURRENCY_LABEL_AR})
                          </label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={1000000}
                            step={1}
                            value={
                              fareDrafts[req.id] ??
                              String(
                                myDriverRecord?.defaultPrice && myDriverRecord.defaultPrice > 0
                                  ? myDriverRecord.defaultPrice
                                  : req.estimatedFareYer
                              )
                            }
                            onChange={(e) =>
                              setFareDrafts((p) => ({ ...p, [req.id]: e.target.value }))
                            }
                            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 font-mono-tabular font-bold"
                          />
                          <label className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={saveAsDefaultByReq[req.id] !== false}
                              onChange={(e) =>
                                setSaveAsDefaultByReq((p) => ({
                                  ...p,
                                  [req.id]: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                            />
                            <span>حفظ كسعر افتراضي للباص</span>
                          </label>
                        </div>
                        <div className="sm:col-span-8">
                          <label className="block font-bold text-slate-600 dark:text-slate-400 mb-1">
                            ملاحظة للراكب (مثال: سأصل خلال 5 دقائق)
                          </label>
                          <input
                            type="text"
                            maxLength={300}
                            value={noteDrafts[req.id] ?? ''}
                            onChange={(e) =>
                              setNoteDrafts((p) => ({ ...p, [req.id]: e.target.value }))
                            }
                            placeholder="اختياري..."
                            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={sanitizeTelHref(req.passengerPhone)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Phone className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                            <span>اتصال بالراكب</span>
                          </a>
                          {onOpenChatWithParticipant && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenChatWithParticipant({
                                  passengerUid: req.passengerUid,
                                  passengerName: req.passengerName,
                                  driverUid: req.driverUid,
                                  driverName: req.driverName,
                                  driverId: req.driverId,
                                  driverCode: req.driverCode,
                                })
                              }
                              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-teal-700/30 bg-teal-50/70 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 px-3 py-2 font-bold whitespace-nowrap"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              <span>محادثة داخلية</span>
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setRejectOpenId((prev) => (prev === req.id ? null : req.id))
                            }
                            className="min-h-[44px] rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3.5 py-2 font-bold whitespace-nowrap"
                          >
                            رفض
                          </button>
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => handleDriverAccept(req)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 font-bold disabled:opacity-50 whitespace-nowrap"
                          >
                            {busyId === req.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>موافقة وإرسال للتأكيد النهائي</span>
                          </button>
                        </div>
                      </div>

                      {rejectOpenId === req.id && (
                        <div className="flex flex-wrap gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/30 p-2.5 border border-rose-200 dark:border-rose-800">
                          <input
                            type="text"
                            value={rejectDrafts[req.id] ?? ''}
                            onChange={(e) =>
                              setRejectDrafts((p) => ({ ...p, [req.id]: e.target.value }))
                            }
                            placeholder="سبب الرفض (مثال: المركبة ممتلئة / خارج الخط)..."
                            className="flex-1 min-w-[180px] min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
                          />
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => handleDriverReject(req)}
                            className="min-h-[44px] rounded-xl bg-rose-700 hover:bg-rose-800 text-white px-4 py-2 font-bold whitespace-nowrap"
                          >
                            تأكيد الرفض
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                      <span>
                        أرسلت موافقتك بسعر <strong>{req.proposedFareYer} ر.ي</strong> — بانتظار الضغط على «التأكيد النهائي» من الراكب.
                      </span>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => handleDriverReject(req)}
                        className="rounded-lg border border-rose-300 text-rose-700 px-2.5 py-1 font-bold hover:bg-rose-50"
                      >
                        تراجع / إلغاء
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PASSENGER REQUESTS & ACTIVE TRIPS */}
      {activeTab === 'passenger' && (
        <div className="space-y-5">
          {/* Active Confirmed Trips */}
          {activePassengerTrips.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                مشاويرك المؤكدة والجارية ({activePassengerTrips.length})
              </h2>
              {activePassengerTrips.map((t) => renderTripCard(t, 'passenger'))}
            </div>
          )}

          {/* Active Mutual-Confirmation Requests */}
          <div className="space-y-3">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              طلبات المشاوير المفتوحة ({activePassengerReqs.length})
            </h2>

            {activePassengerReqs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center space-y-2 text-xs">
                <Clock className="h-7 w-7 text-slate-400 mx-auto" />
                <div className="font-bold text-slate-700 dark:text-slate-300">
                  لا توجد طلبات مفتوحة حالياً
                </div>
                <p className="text-slate-500">
                  اختر أي باص أو سائق من خريطة عدن أو خريطة الباصات واضغط «طلب مشوار».
                </p>
              </div>
            ) : (
              activePassengerReqs.map((req) => {
                const isAccepted = req.status === 'accepted_by_driver';
                return (
                  <div
                    key={req.id}
                    className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
                      isAccepted
                        ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div
                          className={`text-xs font-extrabold ${
                            isAccepted
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {TRIP_REQUEST_STATUS_LABELS[req.status]}
                        </div>
                        <h3 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
                          {req.originLabel} ← {req.destinationLabel}
                        </h3>
                        <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                          السائق: <strong>{req.driverName}</strong> ({req.driverCode} · {req.plateNumber})
                        </div>
                        {req.driverResponseNote && (
                          <p className="mt-1.5 text-xs text-emerald-900 dark:text-emerald-200 bg-white/80 dark:bg-slate-900/70 rounded-lg px-2.5 py-1.5 border border-emerald-200 dark:border-emerald-800">
                            رد السائق: {req.driverResponseNote}
                          </p>
                        )}
                      </div>

                      <div className="text-left shrink-0">
                        {canViewAllPrices ? (
                          <>
                            <div className="text-[11px] text-slate-500">
                              {isAccepted ? 'السعر المتفق عليه من السائق' : 'التسعيرة المبدئية'}
                            </div>
                            <div className="text-base font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                              {(isAccepted && req.proposedFareYer > 0
                                ? req.proposedFareYer
                                : req.estimatedFareYer
                              ).toLocaleString('en-US')}{' '}
                              {APP_CURRENCY_LABEL_AR}
                            </div>
                          </>
                        ) : (
                          <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                            {HIDDEN_PRICE_LABEL_AR}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                      <div className="flex items-center gap-2">
                        <a
                          href={sanitizeTelHref(req.driverPhone)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-bold"
                        >
                          <Phone className="h-3.5 w-3.5 text-teal-700" />
                          <span>اتصال</span>
                        </a>
                        <a
                          href={sanitizeWhatsAppHref(
                            req.driverPhone,
                            `السلام عليكم كابتن ${req.driverName}، بخصوص طلب المشوار من ${req.originLabel} إلى ${req.destinationLabel}.`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-700/30 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 px-3 py-1.5 font-bold"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>واتساب</span>
                        </a>
                        {onOpenChatWithParticipant && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenChatWithParticipant({
                                passengerUid: req.passengerUid,
                                passengerName: req.passengerName,
                                driverUid: req.driverUid,
                                driverName: req.driverName,
                                driverId: req.driverId,
                                driverCode: req.driverCode,
                              })
                            }
                            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-teal-700/30 bg-teal-50/70 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 px-3 py-1.5 font-bold"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>محادثة داخلية</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => handlePassengerCancelReq(req)}
                          className="min-h-[40px] rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 px-3.5 py-2 font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          إلغاء الطلب
                        </button>

                        {isAccepted && (
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => handlePassengerConfirm(req)}
                            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-5 py-2 font-extrabold shadow-sm disabled:opacity-50"
                          >
                            {busyId === req.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" />
                            )}
                            <span>تأكيد المشوار النهائي والانطلاق</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {historyTrips.length === 0 && historyRequests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center text-xs text-slate-500">
              لا يوجد سجل مشاوير مكتملة أو ملغاة حتى الآن.
            </div>
          ) : (
            <>
              {historyTrips.map((t) =>
                renderTripCard(t, t.driverUid === profile.uid ? 'driver' : 'passenger')
              )}
              {historyRequests.map((req) => (
                <div
                  key={req.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {req.originLabel} ← {req.destinationLabel}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {req.driverName} ({req.driverCode}) ·{' '}
                      {TRIP_REQUEST_STATUS_LABELS[req.status]}
                      {req.rejectedReason ? ` — ${req.rejectedReason}` : ''}
                      {req.cancelledReason ? ` — ${req.cancelledReason}` : ''}
                    </div>
                  </div>
                  {req.driverUid === profile.uid || canViewAllPrices ? (
                    <div className="font-mono-tabular font-bold text-slate-700 dark:text-slate-300">
                      {req.estimatedFareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
                    </div>
                  ) : (
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {HIDDEN_PRICE_LABEL_AR}
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {/* TAB 4: STAFF OVERSIGHT */}
      {activeTab === 'staff' && isStaffViewer && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              متابعة المشاوير والطلبات عبر مدينة عدن ({staffTrips.length} مشوار · {staffRequests.length} طلب)
            </h2>
            <button
              type="button"
              onClick={loadStaffOverview}
              disabled={loadingStaff}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-bold"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStaff ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>

          {loadingStaff ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-teal-700" />
            </div>
          ) : staffTrips.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center text-xs text-slate-500">
              لا توجد مشاوير مسجلة في النظام بعد.
            </div>
          ) : (
            <div className="space-y-3">
              {staffTrips.map((t) => (
                <div
                  key={t.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                      {t.tripCode} · {TRIP_STATUS_LABELS[t.status]}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {t.originLabel} ← {t.destinationLabel}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      الراكب: {t.passengerName} · السائق: {t.driverName} ({t.driverCode})
                    </div>
                  </div>
                  <div className="text-left font-mono-tabular">
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {t.fareYer.toLocaleString('en-US')} ر.ي
                    </div>
                    <div className="text-[11px] text-slate-500">{t.distanceKm} كم</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {ratingTargetTrip && (
        <TripRatingModal
          profile={profile}
          trip={ratingTargetTrip}
          onClose={() => setRatingTargetTrip(null)}
          onSubmitted={(saved) => {
            setMySubmittedRatings((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
            setRatingTargetTrip(null);
            setSuccessMsg(
              `شكراً لتقييمك! تم حفظ تقييم المشوار ${saved.tripCode} (${saved.driverStars}/5 للسائق).`
            );
          }}
        />
      )}
    </div>
  );
};
