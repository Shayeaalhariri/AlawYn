import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bus,
  CalendarClock,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  Navigation,
  Phone,
  Radio,
  Route,
  Send,
  Star,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { usePriceVisibility } from '../contexts/PriceVisibilityContext';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import { sanitizeTelHref, sanitizeWhatsAppHref } from '../lib/sanitize';
import { DEFAULT_ADEN_AREAS_CATALOG, haversineDistanceKm } from '../services/areaLocationService';
import { SecureMediaImage } from './SecureMediaImage';
import { formatRelativeAgeArabic } from '../services/busLocationService';
import { resolveOfficialFare } from '../services/pricingService';
import { createTripRequest } from '../services/tripService';
import {
  APP_CURRENCY_LABEL_AR,
  HIDDEN_PRICE_LABEL_AR,
  type AdenArea,
  DRIVER_AVAILABILITY_LABELS,
  type DriverRecord,
  type LatLngPoint,
  type PricingRule,
  type RankedDriverMatch,
  type TripRequestRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';

interface DriverDetailsModalProps {
  profile: UserProfile;
  match: RankedDriverMatch;
  areas: AdenArea[];
  pricingRules: PricingRule[];
  isOnline: boolean;
  originAreaId?: string;
  originLabel?: string;
  originPoint?: LatLngPoint | null;
  destinationAreaId?: string;
  destinationLabel?: string;
  destinationPoint?: LatLngPoint | null;
  routeDistanceKm?: number | null;
  onClose: () => void;
  onRequestCreated?: (req: TripRequestRecord) => void;
  onOpenTripsCenter?: () => void;
  onOpenInternalChat?: (driver: DriverRecord) => Promise<void> | void;
  onScheduleWithDriver?: (driver: DriverRecord) => void;
}

export const DriverDetailsModal: React.FC<DriverDetailsModalProps> = ({
  profile,
  match,
  areas,
  pricingRules,
  isOnline,
  originAreaId: initialOriginAreaId,
  originLabel: initialOriginLabel,
  originPoint: initialOriginPoint,
  destinationAreaId: initialDestAreaId,
  destinationLabel: initialDestLabel,
  destinationPoint: initialDestPoint,
  onClose,
  onRequestCreated,
  onOpenTripsCenter,
  onOpenInternalChat,
  onScheduleWithDriver,
}) => {
  const { canViewAllPrices } = usePriceVisibility();
  const { driver, location, freshness, distanceKm } = match;
  const activeAreas = useMemo(
    () =>
      areas.length > 0
        ? areas.filter((a) => a.isActive)
        : DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
            ...a,
            createdBy: 'system',
            updatedBy: 'system',
          })),
    [areas]
  );

  const [actionMode, setActionMode] = useState<'none' | 'trip_request'>('none');
  const [reqOriginAreaId, setReqOriginAreaId] = useState(
    initialOriginAreaId || driver.areaId || activeAreas[0]?.id || 'al-tawahi'
  );
  const [reqDestAreaId, setReqDestAreaId] = useState(
    initialDestAreaId ||
      driver.routeAreaIds.find((id) => id !== (initialOriginAreaId || driver.areaId)) ||
      activeAreas[1]?.id ||
      'crater'
  );
  const [reqOriginText, setReqOriginText] = useState(initialOriginLabel || '');
  const [reqDestText, setReqDestText] = useState(initialDestLabel || '');
  const [passengersCount, setPassengersCount] = useState(1);
  const [passengerNote, setPassengerNote] = useState('');

  const [submittingReq, setSubmittingReq] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<TripRequestRecord | null>(null);

  const originAreaObj = useMemo(
    () => activeAreas.find((a) => a.id === reqOriginAreaId) ?? activeAreas[0],
    [activeAreas, reqOriginAreaId]
  );
  const destAreaObj = useMemo(
    () => activeAreas.find((a) => a.id === reqDestAreaId) ?? activeAreas[1] ?? activeAreas[0],
    [activeAreas, reqDestAreaId]
  );

  const effectiveOriginPoint = useMemo(
    () =>
      initialOriginPoint && reqOriginAreaId === initialOriginAreaId
        ? initialOriginPoint
        : originAreaObj
        ? { lat: originAreaObj.centerLat, lng: originAreaObj.centerLng }
        : { lat: 12.7855, lng: 45.0187 },
    [initialOriginPoint, initialOriginAreaId, reqOriginAreaId, originAreaObj]
  );

  const effectiveDestPoint = useMemo(
    () =>
      initialDestPoint && reqDestAreaId === initialDestAreaId
        ? initialDestPoint
        : destAreaObj
        ? { lat: destAreaObj.centerLat, lng: destAreaObj.centerLng }
        : { lat: 12.7797, lng: 45.0365 },
    [initialDestPoint, initialDestAreaId, reqDestAreaId, destAreaObj]
  );

  const computedRouteDistanceKm = useMemo(
    () =>
      haversineDistanceKm(
        effectiveOriginPoint.lat,
        effectiveOriginPoint.lng,
        effectiveDestPoint.lat,
        effectiveDestPoint.lng
      ),
    [effectiveOriginPoint, effectiveDestPoint]
  );

  const fareInfo = useMemo(
    () =>
      resolveOfficialFare({
        pricingRules,
        originAreaId: originAreaObj?.id,
        destinationAreaId: destAreaObj?.id,
        vehicleType: driver.vehicleType,
        distanceKm: computedRouteDistanceKm,
        passengersCount,
      }),
    [pricingRules, originAreaObj?.id, destAreaObj?.id, driver.vehicleType, computedRouteDistanceKm, passengersCount]
  );

  const initials = driver.fullName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('');

  const whatsappPrefillText =
    initialOriginLabel && initialDestLabel
      ? `السلام عليكم كابتن ${driver.fullName} (${driver.driverCode})، أرغب في التنقل عبر تطبيق على وين من ${initialOriginLabel} إلى ${initialDestLabel}.`
      : `السلام عليكم كابتن ${driver.fullName} (${driver.driverCode})، أتواصل معك عبر منصة على وين في عدن.`;
  const whatsappHref = sanitizeWhatsAppHref(driver.whatsappPhone || driver.phone, whatsappPrefillText);

  const availStyle =
    driver.availabilityStatus === 'available'
      ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800'
      : driver.availabilityStatus === 'busy'
      ? 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800'
      : 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700';

  const freshnessText =
    freshness === 'live'
      ? 'موقع مباشر الآن'
      : freshness === 'last_known'
      ? `آخر موقع معروف (${formatRelativeAgeArabic(location?.updatedAt)})`
      : 'الموقع غير متاح حالياً';

  const firebaseUser = useFirebaseAuthUser();
  const willQueueOffline = !isOnline || !firebaseUser;

  const handleSubmitTripRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqError(null);

    const originLabelFinal = (reqOriginText.trim() || originAreaObj?.name || 'نقطة الانطلاق').slice(0, 140);
    const destLabelFinal = (reqDestText.trim() || destAreaObj?.name || 'الوجهة').slice(0, 140);

    setSubmittingReq(true);
    try {
      const created = await createTripRequest(profile, {
        driver,
        originAreaId: originAreaObj?.id || 'aden',
        originAreaName: originAreaObj?.name || 'عدن',
        originLabel: originLabelFinal,
        originLat: effectiveOriginPoint.lat,
        originLng: effectiveOriginPoint.lng,
        destinationAreaId: destAreaObj?.id || 'aden',
        destinationAreaName: destAreaObj?.name || 'عدن',
        destinationLabel: destLabelFinal,
        destinationLat: effectiveDestPoint.lat,
        destinationLng: effectiveDestPoint.lng,
        distanceKm: computedRouteDistanceKm,
        passengersCount,
        estimatedFareYer: fareInfo.fareYer,
        pricingRuleId: fareInfo.pricingRuleId,
        pricingSource: fareInfo.pricingSource,
        passengerNote,
      });
      setSubmittedRequest(created);
      onRequestCreated?.(created);
    } catch (err) {
      setReqError(formatFirestoreErrorMessageAr(err, 'تعذر إرسال طلب المشوار.'));
    } finally {
      setSubmittingReq(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile bottom-sheet handle */}
        <div className="sm:hidden bg-slate-900 pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-600" />
        </div>
        {/* Top Vehicle Showcase Banner */}
        <div className="relative h-40 sm:h-44 w-full bg-slate-900 overflow-hidden">
          {driver.vehiclePhotoData || driver.vehiclePhotoKey ? (
            <SecureMediaImage
              legacySrc={driver.vehiclePhotoData}
              r2Key={driver.vehiclePhotoKey}
              alt={`${VEHICLE_TYPE_LABELS[driver.vehicleType]} — ${driver.vehicleModel}`}
              className="h-full w-full object-cover"
              fallback={
                <div className="h-full w-full bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 flex flex-col items-center justify-center text-white/90 gap-2 p-4">
                  <Bus className="h-12 w-12 text-amber-300" />
                  <div className="text-xs font-bold tracking-wide text-teal-100">
                    {VEHICLE_TYPE_LABELS[driver.vehicleType]} · {driver.vehicleModel}
                  </div>
                </div>
              }
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 flex flex-col items-center justify-center text-white/90 gap-2 p-4">
              <Bus className="h-12 w-12 text-amber-300" />
              <div className="text-xs font-bold tracking-wide text-teal-100">
                {VEHICLE_TYPE_LABELS[driver.vehicleType]} · {driver.vehicleModel}
              </div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent" />

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق تفاصيل السائق"
            className="absolute top-3 left-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-950/70 text-white hover:bg-slate-900 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="absolute bottom-3 right-4 left-4 flex items-end justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white dark:bg-slate-800 text-teal-900 dark:text-teal-300 text-lg font-extrabold shadow-md border-2 border-white dark:border-slate-700 shrink-0">
                {initials || 'س'}
              </div>
              <div className="min-w-0 text-white">
                <h2 className="text-base sm:text-lg font-extrabold truncate">{driver.fullName}</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-200 font-mono-tabular">
                  <span>{driver.driverCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>لوحة: {driver.plateNumber}</span>
                </div>
              </div>
            </div>

            <div className={`rounded-xl border px-3 py-1.5 text-xs font-bold shrink-0 ${availStyle}`}>
              {DRIVER_AVAILABILITY_LABELS[driver.availabilityStatus]}
            </div>
          </div>
        </div>

        {/* Details Body */}
        <div className="p-5 sm:p-6 space-y-5">
          {/* Quick Operational Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">التقييم العام</div>
              <div className="mt-1 flex items-center gap-1 font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                <Star className="h-3.5 w-3.5 text-amber-500 fill-amber-500" />
                <span>{driver.ratingCount > 0 ? driver.ratingAvg.toFixed(1) : 'جديد'}</span>
                {driver.ratingCount > 0 && (
                  <span className="text-[11px] font-normal text-slate-500">({driver.ratingCount})</span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">المشاوير المنجزة</div>
              <div className="mt-1 font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                {driver.tripsCount} مشوار
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">البُعد عنك</div>
              <div className="mt-1 font-extrabold text-slate-900 dark:text-white font-mono-tabular">
                {distanceKm !== null ? `${distanceKm} كم` : 'غير متاح'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500 dark:text-slate-400">
                {canViewAllPrices
                  ? fareInfo.pricingSource === 'official'
                    ? 'التسعيرة الرسمية'
                    : 'التسعيرة التقديرية'
                  : 'التسعيرة'}
              </div>
              {canViewAllPrices ? (
                <div className="mt-1 font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                  {fareInfo.fareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
                </div>
              ) : (
                <div className="mt-1 font-bold text-slate-700 dark:text-slate-300 leading-snug">
                  {HIDDEN_PRICE_LABEL_AR}
                </div>
              )}
            </div>
          </div>

          {/* Vehicle & Route Details */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 px-4">
            <div className="py-3 flex items-start justify-between gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Bus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>المركبة والسعة</span>
              </span>
              <span className="font-bold text-slate-900 dark:text-white text-left">
                {VEHICLE_TYPE_LABELS[driver.vehicleType]} — {driver.vehicleModel}
                {driver.vehicleColor ? ` (${driver.vehicleColor})` : ''} · {driver.seatCapacity} مقعداً
              </span>
            </div>

            <div className="py-3 flex items-start justify-between gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Route className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>خط السير المعتاد</span>
              </span>
              <span className="font-bold text-slate-900 dark:text-white text-left">
                {driver.routeSummary}
              </span>
            </div>

            <div className="py-3 flex items-start justify-between gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>نطاق التمركز والعمل</span>
              </span>
              <span className="font-bold text-slate-900 dark:text-white text-left">
                {driver.areaName} (عدن)
              </span>
            </div>

            <div className="py-3 flex items-start justify-between gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                {freshness === 'live' ? (
                  <Radio className="h-4 w-4 text-emerald-600" />
                ) : freshness === 'last_known' ? (
                  <Compass className="h-4 w-4 text-amber-600" />
                ) : (
                  <WifiOff className="h-4 w-4 text-slate-400" />
                )}
                <span>حالة الموقع الجغرافي</span>
              </span>
              <span
                className={`font-bold text-left ${
                  freshness === 'live'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : freshness === 'last_known'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {freshnessText}
                {location?.areaName ? ` · قرب ${location.areaName}` : ''}
              </span>
            </div>

            <div className="py-3 flex items-start justify-between gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>المقاعد ورقم اللوحة</span>
              </span>
              <span className="font-bold text-slate-900 dark:text-white font-mono-tabular">
                {driver.seatCapacity} مقعد · {driver.plateNumber}
              </span>
            </div>
          </div>

          {/* Official Trip Request Drawer */}
          {actionMode === 'trip_request' && (
            <div className="rounded-2xl border border-teal-700/30 bg-teal-50/70 dark:bg-teal-950/40 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-teal-950 dark:text-teal-200 flex items-center gap-1.5 text-sm">
                  <Navigation className="h-4 w-4" />
                  <span>طلب مشوار رسمي (بالموافقة المتبادلة)</span>
                </strong>
                <button
                  type="button"
                  onClick={() => setActionMode('none')}
                  className="text-slate-500 hover:text-slate-800 dark:hover:text-white"
                >
                  إغلاق
                </button>
              </div>

              {submittedRequest ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-extrabold text-sm">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>
                      {willQueueOffline
                        ? 'تم حفظ طلب المشوار بنجاح!'
                        : 'تم إرسال طلب المشوار إلى السائق بنجاح!'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {willQueueOffline
                      ? `سيُرسل طلبك تلقائياً إلى الكابتن ${driver.fullName} فور عودة الاتصال بالإنترنت، ويمكنك متابعته من قسم «مشاويري».`
                      : (
                        <>
                          بمجرد أن يوافق الكابتن <strong>{driver.fullName}</strong> على الطلب، سيصلك إشعار داخل قسم «مشاويري وطلباتي» لإجراء <strong>التأكيد النهائي</strong> وتثبيت المشوار.
                        </>
                      )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                      {onOpenTripsCenter && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenTripsCenter();
                        }}
                        className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 font-bold"
                      >
                        متابعة الطلب في «مشاويري»
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 px-4 py-2 font-bold"
                    >
                      إغلاق
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitTripRequest} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        منطقة الانطلاق
                      </label>
                      <select
                        value={reqOriginAreaId}
                        onChange={(e) => {
                          setReqOriginAreaId(e.target.value);
                          setReqOriginText('');
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2 font-semibold"
                      >
                        {activeAreas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={reqOriginText}
                        onChange={(e) => setReqOriginText(e.target.value)}
                        placeholder={`نقطة دقيقة (افتراضي: ${originAreaObj?.name || ''})`}
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        منطقة الوصول
                      </label>
                      <select
                        value={reqDestAreaId}
                        onChange={(e) => {
                          setReqDestAreaId(e.target.value);
                          setReqDestText('');
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2 font-semibold"
                      >
                        {activeAreas.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={reqDestText}
                        onChange={(e) => setReqDestText(e.target.value)}
                        placeholder={`وجهة دقيقة (افتراضي: ${destAreaObj?.name || ''})`}
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-4">
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        عدد الركاب
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={driver.seatCapacity}
                        value={passengersCount}
                        onChange={(e) => setPassengersCount(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2 font-mono-tabular"
                      />
                    </div>

                    <div className="sm:col-span-8">
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        ملاحظة للسائق (اختياري)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={passengerNote}
                        onChange={(e) => setPassengerNote(e.target.value)}
                        placeholder="مثال: أقف بجانب الصيدلية / معي أغراض خفيفة"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 py-2"
                      />
                    </div>
                  </div>

                  {/* Fare Breakdown Box */}
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-teal-800/20 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {canViewAllPrices
                          ? fareInfo.pricingSource === 'official'
                            ? 'تسعيرة الإدارة الرسمية لهذا المسار'
                            : 'تسعيرة تقديرية حسب المسافة ونوع المركبة'
                          : 'ملخص المسار والزمن التقريبي'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                        المسافة: {computedRouteDistanceKm} كم · الزمن التقريبي: ~{fareInfo.estimatedMinutes} دقيقة
                      </div>
                    </div>
                    {canViewAllPrices ? (
                      <div className="text-base font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
                        {fareInfo.fareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
                      </div>
                    ) : (
                      <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        {HIDDEN_PRICE_LABEL_AR}
                      </div>
                    )}
                  </div>

                  {reqError && (
                    <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-rose-800 dark:text-rose-200 flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{reqError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      موافقة السائق لا تثبت المشوار إلا بعد تأكيدك النهائي.
                    </span>
                    <button
                      type="submit"
                      disabled={submittingReq || profile.uid === driver.uid}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2 font-bold disabled:opacity-50 shrink-0 whitespace-nowrap"
                    >
                      {submittingReq ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      <span>إرسال طلب المشوار</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {reqError && actionMode === 'none' && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{reqError}</span>
            </div>
          )}

          {/* Direct Action Bar (Thumb-friendly >=44px touch targets) */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
            <a
              href={sanitizeTelHref(driver.phone)}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-white px-3 py-2.5 text-xs font-bold transition-colors whitespace-nowrap"
            >
              <Phone className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <span>اتصال</span>
            </a>

            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-700/30 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 px-3 py-2.5 text-xs font-bold transition-colors whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4" />
              <span>واتساب</span>
            </a>

            <button
              type="button"
              disabled={openingChat || profile.uid === driver.uid || !onOpenInternalChat}
              onClick={async () => {
                if (!onOpenInternalChat) return;
                setReqError(null);
                setOpeningChat(true);
                try {
                  await onOpenInternalChat(driver);
                  onClose();
                } catch (err) {
                  setReqError(formatFirestoreErrorMessageAr(err, 'تعذر فتح المحادثة الداخلية.'));
                } finally {
                  setOpeningChat(false);
                }
              }}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {openingChat ? (
                <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-400" />
              ) : (
                <MessageSquare className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              )}
              <span>محادثة داخلية</span>
            </button>

            <button
              type="button"
              disabled={profile.uid === driver.uid || !onScheduleWithDriver}
              onClick={() => {
                onScheduleWithDriver?.(driver);
                onClose();
              }}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-600/40 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-900 dark:text-amber-200 px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <CalendarClock className="h-4 w-4 text-amber-700 dark:text-amber-400" />
              <span>جدولة لاحقاً</span>
            </button>

            <button
              type="button"
              onClick={() => setActionMode((m) => (m === 'trip_request' ? 'none' : 'trip_request'))}
              className="col-span-2 sm:col-span-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-2.5 text-xs font-bold transition-colors whitespace-nowrap"
            >
              <Navigation className="h-4 w-4" />
              <span>طلب مشوار</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
