import React, { useEffect, useMemo, useState } from 'react';
import {
  Bus,
  Check,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Radio,
  RefreshCw,
  Route,
  Search,
  Star,
  WifiOff,
  X,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { useDeviceLocation } from '../hooks/useDeviceLocation';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import { sanitizeTelHref, sanitizeWhatsAppHref } from '../lib/sanitize';
import {
  auth,
  formatFirebaseAuthErrorAr,
  formatFirestoreErrorMessageAr,
  googleProvider,
} from '../lib/firebase';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  fetchRoutes,
  formatRelativeAgeArabic,
  rankDriversForPassenger,
  subscribeSharedDriverLocations,
} from '../services/busLocationService';
import { fetchDrivers } from '../services/driverService';
import {
  type AdenArea,
  DRIVER_AVAILABILITY_LABELS,
  type DriverAvailabilityStatus,
  type DriverLocationRecord,
  type DriverRecord,
  type PricingRule,
  type RankedDriverMatch,
  type TransitRoute,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
  type VehicleType,
} from '../types';
import { AdenInteractiveMap } from './AdenInteractiveMap';
import { DriverDetailsModal } from './DriverDetailsModal';

interface BusMapViewProps {
  profile: UserProfile;
  areas: AdenArea[];
  pricingRules?: PricingRule[];
  myDriverRecord?: DriverRecord | null;
  isOnline: boolean;
  onOpenTripsCenter?: () => void;
  onOpenInternalChat?: (driver: DriverRecord) => Promise<void> | void;
  onScheduleWithDriver?: (driver: DriverRecord) => void;
}

export const BusMapView: React.FC<BusMapViewProps> = ({
  profile,
  areas,
  pricingRules = [],
  myDriverRecord,
  isOnline,
  onOpenTripsCenter,
  onOpenInternalChat,
  onScheduleWithDriver,
}) => {
  const activeAreas = useMemo<AdenArea[]>(() => {
    if (areas.length > 0) return areas.filter((a) => a.isActive);
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const { location, locateNow } = useDeviceLocation(profile, activeAreas, myDriverRecord);

  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocationRecord[]>([]);
  const [routes, setRoutes] = useState<TransitRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [vehicleFilter, setVehicleFilter] = useState<'all' | VehicleType>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | DriverAvailabilityStatus>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [onlySharedLocations, setOnlySharedLocations] = useState(false);

  const [focusedDriverId, setFocusedDriverId] = useState<string | null>(null);
  const [selectedDetailsMatch, setSelectedDetailsMatch] = useState<RankedDriverMatch | null>(null);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [authUnauthorizedDomain, setAuthUnauthorizedDomain] = useState<string | null>(null);
  const [authPopupBlocked, setAuthPopupBlocked] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [scheduleTick, setScheduleTick] = useState(0);

  const firebaseUser = useFirebaseAuthUser();
  const isFirebaseAuthenticated = Boolean(firebaseUser);

  const loadInitialData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [drvList, routeList] = await Promise.all([
        fetchDrivers(false),
        fetchRoutes(),
      ]);
      setDrivers(drvList);
      setRoutes(routeList);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل قائمة الباصات والسائقين.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
    const unsubscribe = subscribeSharedDriverLocations(
      (locs) => {
        setDriverLocations(locs);
      },
      (err) => {
        setErrorMsg((prev) =>
          prev || formatFirestoreErrorMessageAr(err, 'تعذر مزامنة مواقع الباصات الحية.')
        );
      }
    );
    return unsubscribe;
  }, [isFirebaseAuthenticated]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setScheduleTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // ignore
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

  const userPoint = useMemo(
    () =>
      location.lat !== null && location.lng !== null
        ? { lat: location.lat, lng: location.lng }
        : null,
    [location.lat, location.lng]
  );

  const rankedMatches = useMemo(() => {
    void scheduleTick;
    return rankDriversForPassenger({
      drivers,
      locations: driverLocations,
      passengerOriginPoint: userPoint,
      originAreaId: areaFilter !== 'all' ? areaFilter : location.matchedArea?.id,
      destAreaId: undefined,
      routeDistanceKm: null,
    });
  }, [drivers, driverLocations, userPoint, areaFilter, location.matchedArea?.id, scheduleTick]);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rankedMatches.filter((m) => {
      const d = m.driver;
      if (vehicleFilter !== 'all' && d.vehicleType !== vehicleFilter) return false;
      if (availabilityFilter !== 'all' && d.availabilityStatus !== availabilityFilter) return false;
      if (
        areaFilter !== 'all' &&
        d.areaId !== areaFilter &&
        !d.routeAreaIds.includes(areaFilter)
      ) {
        return false;
      }
      if (onlySharedLocations && !m.location) return false;
      if (!q) return true;
      return (
        d.driverCode.toLowerCase().includes(q) ||
        d.plateNumber.toLowerCase().includes(q) ||
        d.fullName.toLowerCase().includes(q) ||
        d.routeSummary.toLowerCase().includes(q) ||
        d.areaName.toLowerCase().includes(q)
      );
    });
  }, [
    rankedMatches,
    searchQuery,
    vehicleFilter,
    availabilityFilter,
    areaFilter,
    onlySharedLocations,
  ]);

  const mapMarkers = useMemo(
    () => filteredMatches.filter((m) => Boolean(m.location && m.location.sharingEnabled)),
    [filteredMatches]
  );

  const liveSharedCount = useMemo(
    () => rankedMatches.filter((m) => m.freshness === 'live').length,
    [rankedMatches]
  );
  const availableCount = useMemo(
    () => rankedMatches.filter((m) => m.driver.availabilityStatus === 'available').length,
    [rankedMatches]
  );

  return (
    <div className="space-y-5">
      {/* Header & Quick Operational Stats */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Bus className="h-5 w-5 text-teal-700 dark:text-teal-400" />
              <span>خريطة الباصات والمركبات في عدن</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              تتبع الباصات المتاحة، ابحث برقم اللوحة أو كود السائق، واطلع على خط السير والتفاصيل الكاملة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => locateNow()}
              disabled={location.locating}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap"
            >
              {location.locating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Crosshair className="h-3.5 w-3.5" />
              )}
              <span>ترتيب حسب الأقرب لموقعي</span>
            </button>
            <button
              type="button"
              onClick={loadInitialData}
              disabled={loading}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {/* Clean Tabular Summary Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular border-t border-slate-100 dark:border-slate-800 pt-3">
          <span>
            إجمالي المعتمدين: <strong className="text-slate-900 dark:text-white">{rankedMatches.length}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            متاح الآن: <strong className="text-emerald-700 dark:text-emerald-400">{availableCount}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            موقع مباشر على الخريطة: <strong className="text-teal-800 dark:text-teal-300">{liveSharedCount}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            بإشارة GPS مفعّلة: <strong className="text-slate-900 dark:text-white">{mapMarkers.length}</strong>
          </span>
        </div>

        {/* Search by Driver Code / Plate Number & Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-5 relative">
            <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بكود السائق (AW-...) أو رقم اللوحة أو خط السير"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-9 pl-8 py-2.5 text-xs font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="md:col-span-3">
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5 text-xs font-semibold"
            >
              <option value="all">كل مناطق عدن</option>
              {activeAreas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={vehicleFilter}
              onChange={(e) => setVehicleFilter(e.target.value as 'all' | VehicleType)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5 text-xs font-semibold"
            >
              <option value="all">كل المركبات</option>
              {(Object.keys(VEHICLE_TYPE_LABELS) as VehicleType[]).map((vt) => (
                <option key={vt} value={vt}>
                  {VEHICLE_TYPE_LABELS[vt]}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={availabilityFilter}
              onChange={(e) =>
                setAvailabilityFilter(e.target.value as 'all' | DriverAvailabilityStatus)
              }
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2.5 text-xs font-semibold"
            >
              <option value="all">كل الحالات</option>
              <option value="available">متاح الآن</option>
              <option value="busy">مشغول</option>
              <option value="offline">غير متصل</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={onlySharedLocations}
              onChange={(e) => setOnlySharedLocations(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-800"
            />
            <span>إظهار الباصات التي تبث موقعها المباشر فقط</span>
          </label>

          {routes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500">خطوط شائعة:</span>
              {routes.slice(0, 3).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setAreaFilter(r.originAreaId)}
                  className="rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 transition-colors"
                >
                  {r.originAreaName} ← {r.destinationAreaName}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {!isFirebaseAuthenticated && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="leading-relaxed">
            <strong>وضع الجلسة المحلية:</strong> مسجّل برقم الهاتف محلياً بدون جلسة مصادقة سحابية (Firebase Auth). لعرض الباصات والمواقع الحية من السحابة، سجّل الدخول عبر Google أو فعّل الدخول المجهول في لوحة Firebase.
          </div>
          {isOnline && (
            <button
              type="button"
              onClick={handleQuickGoogleSignIn}
              disabled={signingInGoogle}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3.5 py-2 text-xs font-bold disabled:opacity-50 shrink-0 whitespace-nowrap"
            >
              {signingInGoogle && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>ربط بحساب Google الآن</span>
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 leading-relaxed space-y-2">
          <div>{errorMsg}</div>
          {authUnauthorizedDomain && (
            <div className="rounded-lg bg-white/80 dark:bg-slate-900/80 border border-rose-200 dark:border-rose-800 p-2.5 space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
              <div>
                أضف هذا النطاق في <strong>Firebase Console ← Authentication ← Settings ← Authorized domains</strong>:
              </div>
              <div className="flex items-center justify-between gap-2">
                <code dir="ltr" className="font-mono-tabular text-[11px] text-slate-900 dark:text-white break-all">
                  {authUnauthorizedDomain}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopyDomain(authUnauthorizedDomain)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                >
                  {copiedDomain ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedDomain ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              </div>
            </div>
          )}
          {authPopupBlocked && typeof window !== 'undefined' && (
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

      {/* Map + Live Bus Cards Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7">
          <AdenInteractiveMap
            areas={activeAreas}
            focusedAreaId={areaFilter !== 'all' ? areaFilter : null}
            isOnline={isOnline}
            userPoint={userPoint}
            userFreshness={location.freshness}
            busMarkers={mapMarkers}
            focusedDriverId={focusedDriverId}
            interactionHint={`يعرض ${mapMarkers.length} مركبة بموقع جغرافي مفعّل · انقر على أي باص لعرض بياناته`}
            onBusSelect={(match) => {
              setFocusedDriverId(match.driver.id);
              setSelectedDetailsMatch(match);
            }}
          />
        </div>

        <div className="xl:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              الباصات والسائقون المطابقون ({filteredMatches.length})
            </h2>
            {areaFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setAreaFilter('all')}
                className="text-xs font-bold text-teal-800 dark:text-teal-400 hover:underline"
              >
                عرض كل المناطق
              </button>
            )}
          </div>

          {loading ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 flex flex-col items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-teal-700" />
              <span>جاري تحميل الباصات المعتمدة ومواقعها...</span>
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center space-y-2">
              <Bus className="h-8 w-8 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
                لا توجد مركبات مطابقة للبحث الحالي
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                جرّب مسح نص البحث أو تغيير الفلاتر، أو اعتماد سائقين جدد من لوحة إدارة السائقين.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[560px] overflow-y-auto pr-0.5">
              {filteredMatches.map((match) => {
                const { driver, location: dLoc, freshness, distanceKm } = match;
                const isFocused = focusedDriverId === driver.id;
                const availColor =
                  driver.availabilityStatus === 'available'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : driver.availabilityStatus === 'busy'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400';

                return (
                  <div
                    key={driver.id}
                    className={`rounded-3xl border bg-white dark:bg-slate-900 p-4 transition-colors space-y-3 ${
                      isFocused
                        ? 'border-teal-700 ring-1 ring-teal-700/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-teal-700/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                            {driver.fullName}
                          </h3>
                          <span className="text-[11px] font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                            {driver.driverCode}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{VEHICLE_TYPE_LABELS[driver.vehicleType]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{driver.plateNumber}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{driver.seatCapacity} مقعد</span>
                        </div>
                      </div>

                      <div className="text-left shrink-0">
                        <div className={`text-xs font-extrabold ${availColor}`}>
                          {DRIVER_AVAILABILITY_LABELS[driver.availabilityStatus]}
                        </div>
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-xs font-mono-tabular text-slate-700 dark:text-slate-300">
                          <Star className="h-3.5 w-3.5 text-amber-500 fill-amber-500" />
                          <span>{driver.ratingCount > 0 ? driver.ratingAvg.toFixed(1) : 'جديد'}</span>
                        </div>
                      </div>
                    </div>

                    {/* Route & Location Metadata (Zero-Pill unboxed inline text) */}
                    <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                      <div className="flex items-start gap-1.5">
                        <Route className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                        <span className="font-semibold">{driver.routeSummary}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          {freshness === 'live' ? (
                            <Radio className="h-3 w-3 text-emerald-600" />
                          ) : freshness === 'last_known' ? (
                            <Compass className="h-3 w-3 text-amber-600" />
                          ) : (
                            <WifiOff className="h-3 w-3 text-slate-400" />
                          )}
                          <span>
                            {freshness === 'live'
                              ? 'موقع مباشر'
                              : freshness === 'last_known'
                              ? `آخر موقع ${formatRelativeAgeArabic(dLoc?.updatedAt)}`
                              : 'الموقع غير متاح'}
                          </span>
                        </span>
                        {dLoc?.areaName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>قرب {dLoc.areaName}</span>
                          </>
                        )}
                        {distanceKm !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                              يبعد {distanceKm} كم
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setSelectedDetailsMatch(match)}
                        className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        عرض التفاصيل والطلب
                      </button>

                      {dLoc && (
                        <button
                          type="button"
                          onClick={() => setFocusedDriverId(driver.id)}
                          title="إظهار على الخريطة"
                          className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <MapPin className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                          <span>تتبع</span>
                        </button>
                      )}

                      <a
                        href={sanitizeTelHref(driver.phone)}
                        aria-label={`اتصال بـ ${driver.fullName}`}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Phone className="h-4 w-4" />
                      </a>

                      <a
                        href={sanitizeWhatsAppHref(driver.whatsappPhone || driver.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`واتساب ${driver.fullName}`}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-emerald-700/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                      >
                        <MessageCircle className="h-4 w-4" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {selectedDetailsMatch && (
        <DriverDetailsModal
          profile={profile}
          match={selectedDetailsMatch}
          areas={activeAreas}
          pricingRules={pricingRules}
          isOnline={isOnline}
          originAreaId={areaFilter !== 'all' ? areaFilter : location.matchedArea?.id}
          originLabel={location.matchedArea?.name}
          originPoint={userPoint}
          onClose={() => setSelectedDetailsMatch(null)}
          onOpenTripsCenter={onOpenTripsCenter}
          onOpenInternalChat={onOpenInternalChat}
          onScheduleWithDriver={onScheduleWithDriver}
        />
      )}
    </div>
  );
};
