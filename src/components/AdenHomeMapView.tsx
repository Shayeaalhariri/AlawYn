import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Building2,
  Bus,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  HardDrive,
  Landmark,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  Radio,
  Route,
  Search,
  Sparkles,
  Star,
  WifiOff,
  X,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import type { OfflineMapPackMeta } from '../lib/offlineDb';
import { sanitizeTelHref, sanitizeWhatsAppHref } from '../lib/sanitize';
import {
  auth,
  formatFirebaseAuthErrorAr,
  formatFirestoreErrorMessageAr,
  googleProvider,
} from '../lib/firebase';
import { usePriceVisibility } from '../contexts/PriceVisibilityContext';
import { useDeviceLocation } from '../hooks/useDeviceLocation';
import { useFirebaseAuthUser } from '../hooks/useFirebaseAuthUser';
import {
  DEFAULT_ADEN_AREAS_CATALOG,
  findMatchingArea,
  getEffectivePlacesForArea,
  haversineDistanceKm,
  seedDefaultAdenAreas,
} from '../services/areaLocationService';
import {
  formatRelativeAgeArabic,
  rankDriversForPassenger,
  subscribeSharedDriverLocations,
} from '../services/busLocationService';
import { fetchDrivers } from '../services/driverService';
import { resolveOfficialFare } from '../services/pricingService';
import {
  APP_CURRENCY_LABEL_AR,
  HIDDEN_PRICE_LABEL_AR,
  type AdenArea,
  AREA_PLACE_CATEGORY_LABELS,
  type AreaPlace,
  type AreaPlaceCategory,
  DRIVER_AVAILABILITY_LABELS,
  type DriverLocationRecord,
  type DriverRecord,
  type LatLngPoint,
  type PricingRule,
  type RankedDriverMatch,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
} from '../types';
import { AdenInteractiveMap } from './AdenInteractiveMap';
import { DriverDetailsModal } from './DriverDetailsModal';

interface AdenHomeMapViewProps {
  profile: UserProfile;
  myDriverRecord?: DriverRecord | null;
  areas: AdenArea[];
  areaPlaces: AreaPlace[];
  pricingRules?: PricingRule[];
  isOnline: boolean;
  loadingAreas: boolean;
  offlinePackMeta?: OfflineMapPackMeta | null;
  downloadingPack?: boolean;
  packProgress?: { completed: number; total: number } | null;
  onDownloadOfflinePack?: () => void;
  onManageAreas?: (initialAreaId?: string) => void;
  onAreasSeeded?: (areas: AdenArea[]) => void;
  onOpenBusMap?: () => void;
  onOpenTripsCenter?: () => void;
  onOpenInternalChat?: (driver: DriverRecord) => Promise<void> | void;
  onScheduleWithDriver?: (driver: DriverRecord) => void;
}

export const AdenHomeMapView: React.FC<AdenHomeMapViewProps> = ({
  profile,
  myDriverRecord,
  areas,
  areaPlaces,
  pricingRules = [],
  isOnline,
  loadingAreas,
  offlinePackMeta,
  downloadingPack = false,
  packProgress = null,
  onDownloadOfflinePack,
  onManageAreas,
  onAreasSeeded,
  onOpenBusMap,
  onOpenTripsCenter,
  onOpenInternalChat,
  onScheduleWithDriver,
}) => {
  const { canViewAllPrices } = usePriceVisibility();
  const isUsingBaselineFallback = !loadingAreas && areas.length === 0;
  const activeAreas = useMemo<AdenArea[]>(() => {
    if (areas.length > 0) {
      return areas.filter((a) => a.isActive);
    }
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const { location, locateNow, toggleDriverSharing, setManualCoordinates } =
    useDeviceLocation(profile, activeAreas, myDriverRecord);

  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocationRecord[]>([]);
  const [loadingDrivers, setLoadingDrivers] = useState(true);
  const [driverSyncWarning, setDriverSyncWarning] = useState<string | null>(null);
  const [driverFilterMode, setDriverFilterMode] = useState<'all' | 'available' | 'route'>('all');
  const [focusedDriverId, setFocusedDriverId] = useState<string | null>(null);
  const [selectedDriverMatch, setSelectedDriverMatch] = useState<RankedDriverMatch | null>(null);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [authUnauthorizedDomain, setAuthUnauthorizedDomain] = useState<string | null>(null);
  const [authPopupBlocked, setAuthPopupBlocked] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const firebaseUser = useFirebaseAuthUser();
  const isFirebaseAuthenticated = Boolean(firebaseUser);

  useEffect(() => {
    let mounted = true;
    setLoadingDrivers(true);
    setDriverSyncWarning(null);
    fetchDrivers(false)
      .then((list) => {
        if (mounted) setDrivers(list);
      })
      .catch((err) => {
        if (mounted) {
          setDriverSyncWarning(
            formatFirestoreErrorMessageAr(err, 'تعذر تحميل قائمة السائقين من الخادم حالياً.')
          );
        }
      })
      .finally(() => {
        if (mounted) setLoadingDrivers(false);
      });
    const unsub = subscribeSharedDriverLocations(
      (locs) => {
        if (mounted) setDriverLocations(locs);
      },
      (err) => {
        if (mounted) {
          setDriverSyncWarning((prev) =>
            prev || formatFirestoreErrorMessageAr(err, 'تعذر مزامنة مواقع الباصات الحية.')
          );
        }
      }
    );
    return () => {
      mounted = false;
      unsub();
    };
  }, [isFirebaseAuthenticated]);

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
    setDriverSyncWarning(null);
    setAuthUnauthorizedDomain(null);
    setAuthPopupBlocked(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const details = formatFirebaseAuthErrorAr(err);
      setDriverSyncWarning(details.message);
      if (details.unauthorizedDomain) setAuthUnauthorizedDomain(details.unauthorizedDomain);
      if (details.popupBlocked) setAuthPopupBlocked(true);
    } finally {
      setSigningInGoogle(false);
    }
  };

  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState<'none' | 'origin' | 'destination'>('none');
  const [scheduleTick, setScheduleTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setScheduleTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const [selectedOriginAreaId, setSelectedOriginAreaId] = useState<string>('');
  const [selectedOriginPlaceId, setSelectedOriginPlaceId] = useState<string>('');
  const [selectedDestAreaId, setSelectedDestAreaId] = useState<string>('');
  const [selectedDestPlaceId, setSelectedDestPlaceId] = useState<string>('');

  const [manualOrigin, setManualOrigin] = useState<{ point: LatLngPoint; label: string } | null>(
    null
  );
  const [manualDest, setManualDest] = useState<{ point: LatLngPoint; label: string } | null>(null);

  // Inspected area to show its branches/streets/landmarks on the map and in the panel
  const [inspectedAreaId, setInspectedAreaId] = useState<string>('al-tawahi');
  const [placeCategoryFilter, setPlaceCategoryFilter] = useState<AreaPlaceCategory | 'all'>('all');
  const [placeSearchQuery, setPlaceSearchQuery] = useState('');

  const inspectedArea = useMemo(
    () => activeAreas.find((a) => a.id === inspectedAreaId) ?? activeAreas[0] ?? null,
    [activeAreas, inspectedAreaId]
  );

  const inspectedPlaces = useMemo(() => {
    if (!inspectedArea) return [];
    return getEffectivePlacesForArea(inspectedArea.id, areaPlaces);
  }, [inspectedArea, areaPlaces]);

  const filteredInspectedPlaces = useMemo(() => {
    const q = placeSearchQuery.trim().toLowerCase();
    return inspectedPlaces.filter((p) => {
      if (placeCategoryFilter !== 'all' && p.category !== placeCategoryFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [inspectedPlaces, placeCategoryFilter, placeSearchQuery]);

  const originAreaPlaces = useMemo(
    () => (selectedOriginAreaId ? getEffectivePlacesForArea(selectedOriginAreaId, areaPlaces) : []),
    [selectedOriginAreaId, areaPlaces]
  );

  const destAreaPlaces = useMemo(
    () => (selectedDestAreaId ? getEffectivePlacesForArea(selectedDestAreaId, areaPlaces) : []),
    [selectedDestAreaId, areaPlaces]
  );

  const handleQuickSeed = async () => {
    if (!isOnline || !onAreasSeeded) return;
    setSeeding(true);
    setSeedError(null);
    try {
      const seeded = await seedDefaultAdenAreas(profile);
      onAreasSeeded(seeded);
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'تعذر حفظ المناطق.');
    } finally {
      setSeeding(false);
    }
  };

  // Resolve effective Origin (manual map pin -> selected place -> selected area -> detected GPS area)
  const effectiveOrigin = useMemo(() => {
    if (manualOrigin) return manualOrigin;
    if (selectedOriginAreaId) {
      const area = activeAreas.find((a) => a.id === selectedOriginAreaId);
      if (area) {
        if (selectedOriginPlaceId) {
          const place = originAreaPlaces.find((p) => p.id === selectedOriginPlaceId);
          if (place) {
            return {
              point: { lat: place.lat, lng: place.lng },
              label: `${area.name} — ${place.name}`,
            };
          }
        }
        return { point: { lat: area.centerLat, lng: area.centerLng }, label: area.name };
      }
    }
    if (location.lat !== null && location.lng !== null) {
      return {
        point: { lat: location.lat, lng: location.lng },
        label: location.matchedArea ? `${location.matchedArea.name} (موقعك)` : 'موقعك الحالي',
      };
    }
    return null;
  }, [
    manualOrigin,
    selectedOriginAreaId,
    selectedOriginPlaceId,
    originAreaPlaces,
    activeAreas,
    location,
  ]);

  // Resolve effective Destination (manual map pin -> selected place -> selected area)
  const effectiveDest = useMemo(() => {
    if (manualDest) return manualDest;
    if (selectedDestAreaId) {
      const area = activeAreas.find((a) => a.id === selectedDestAreaId);
      if (area) {
        if (selectedDestPlaceId) {
          const place = destAreaPlaces.find((p) => p.id === selectedDestPlaceId);
          if (place) {
            return {
              point: { lat: place.lat, lng: place.lng },
              label: `${area.name} — ${place.name}`,
            };
          }
        }
        return { point: { lat: area.centerLat, lng: area.centerLng }, label: area.name };
      }
    }
    return null;
  }, [manualDest, selectedDestAreaId, selectedDestPlaceId, destAreaPlaces, activeAreas]);

  const routeDistanceKm = useMemo(() => {
    if (!effectiveOrigin || !effectiveDest) return null;
    return haversineDistanceKm(
      effectiveOrigin.point.lat,
      effectiveOrigin.point.lng,
      effectiveDest.point.lat,
      effectiveDest.point.lng
    );
  }, [effectiveOrigin, effectiveDest]);

  const rankedDrivers = useMemo(() => {
    const referencePoint =
      effectiveOrigin?.point ??
      (location.lat !== null && location.lng !== null
        ? { lat: location.lat, lng: location.lng }
        : null);
    void scheduleTick;
    return rankDriversForPassenger({
      drivers,
      locations: driverLocations,
      passengerOriginPoint: referencePoint,
      originAreaId: selectedOriginAreaId || location.matchedArea?.id,
      destAreaId: selectedDestAreaId || undefined,
      routeDistanceKm,
    });
  }, [
    drivers,
    driverLocations,
    effectiveOrigin,
    location.lat,
    location.lng,
    location.matchedArea?.id,
    selectedOriginAreaId,
    selectedDestAreaId,
    routeDistanceKm,
    scheduleTick,
  ]);

  const displayedDrivers = useMemo(() => {
    if (driverFilterMode === 'available') {
      return rankedDrivers.filter((m) => m.driver.availabilityStatus === 'available');
    }
    if (driverFilterMode === 'route') {
      return rankedDrivers.filter((m) => m.coversDestination || m.coversOrigin);
    }
    return rankedDrivers;
  }, [rankedDrivers, driverFilterMode]);

  const sharedMapBuses = useMemo(
    () => displayedDrivers.filter((m) => Boolean(m.location && m.location.sharingEnabled)),
    [displayedDrivers]
  );

  const handleMapClick = (lat: number, lng: number) => {
    const matched = findMatchingArea(lat, lng, activeAreas);
    if (matched.area) {
      setInspectedAreaId(matched.area.id);
    }
    const label = matched.area
      ? `${matched.area.name} (نقطة محددة)`
      : `نقطة على الخريطة (${lat.toFixed(3)}, ${lng.toFixed(3)})`;

    if (pickMode === 'origin') {
      setManualOrigin({ point: { lat, lng }, label });
      setSelectedOriginAreaId(matched.area?.id || '');
      setSelectedOriginPlaceId('');
      setManualCoordinates(lat, lng);
      setPickMode('none');
    } else if (pickMode === 'destination') {
      setManualDest({ point: { lat, lng }, label });
      setSelectedDestAreaId(matched.area?.id || '');
      setSelectedDestPlaceId('');
      setPickMode('none');
    }
  };

  const handleAreaClickOnMap = (area: AdenArea) => {
    setInspectedAreaId(area.id);
    setPlaceCategoryFilter('all');
    setPlaceSearchQuery('');

    if (pickMode === 'origin') {
      setManualOrigin(null);
      setSelectedOriginAreaId(area.id);
      setSelectedOriginPlaceId('');
      setPickMode('none');
    } else if (pickMode === 'destination') {
      setManualDest(null);
      setSelectedDestAreaId(area.id);
      setSelectedDestPlaceId('');
      setPickMode('none');
    }
  };

  const setPlaceAsOrigin = (place: AreaPlace) => {
    setManualOrigin(null);
    setSelectedOriginAreaId(place.areaId);
    setSelectedOriginPlaceId(place.id);
    setInspectedAreaId(place.areaId);
    setPickMode('none');
  };

  const setPlaceAsDestination = (place: AreaPlace) => {
    setManualDest(null);
    setSelectedDestAreaId(place.areaId);
    setSelectedDestPlaceId(place.id);
    setInspectedAreaId(place.areaId);
    setPickMode('none');
  };

  const handlePlaceClickOnMap = (place: AreaPlace) => {
    if (pickMode === 'origin') {
      setPlaceAsOrigin(place);
    } else {
      setPlaceAsDestination(place);
    }
  };

  const swapLocations = () => {
    const prevOriginId = selectedOriginAreaId;
    const prevOriginPlaceId = selectedOriginPlaceId;
    const prevManualOrigin = manualOrigin;
    setSelectedOriginAreaId(selectedDestAreaId);
    setSelectedOriginPlaceId(selectedDestPlaceId);
    setManualOrigin(manualDest);
    setSelectedDestAreaId(prevOriginId);
    setSelectedDestPlaceId(prevOriginPlaceId);
    setManualDest(prevManualOrigin);
  };

  const formattedLocationTime = location.lastUpdatedAt
    ? new Date(location.lastUpdatedAt).toLocaleString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        day: 'numeric',
        month: 'short',
      })
    : 'غير متوفر';

  const statusMeta =
    location.freshness === 'live'
      ? {
          label: 'موقع مباشر',
          colorClass: 'text-emerald-700 dark:text-emerald-400',
          bgClass: 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800',
        }
      : location.freshness === 'last_known'
      ? {
          label: 'آخر موقع معروف',
          colorClass: 'text-amber-700 dark:text-amber-400',
          bgClass: 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800',
        }
      : {
          label: 'الموقع غير متاح',
          colorClass: 'text-slate-600 dark:text-slate-400',
          bgClass: 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
        };

  return (
    <div className="space-y-5">
      {/* Quick Admin Seed Banner if Firestore areas collection is still empty */}
      {isUsingBaselineFallback && onAreasSeeded && (
        <div className="rounded-3xl border border-teal-700/30 bg-teal-50/80 dark:bg-teal-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-teal-900 dark:text-teal-200">
            <strong>مناطق عدن جاهزة للاعتماد:</strong> تظهر حالياً المديريات الـ 8 الأساسية وفروعها بشكل افتراضي. اضغط لحفظها في قاعدة البيانات وإتاحتها للتعديل.
            {seedError && <span className="block text-rose-600 mt-1">{seedError}</span>}
          </div>
          <button
            type="button"
            onClick={handleQuickSeed}
            disabled={seeding || !isOnline}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 shrink-0 whitespace-nowrap"
          >
            {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>اعتماد وحفظ مناطق عدن في القاعدة</span>
          </button>
        </div>
      )}

      {/* Top Route & GPS Bar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Origin & Destination Card */}
        <div className="xl:col-span-7 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                خريطة عدن وتحديد المسار الدقيق
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                اختر المديرية ثم حدد الفرع أو الشارع أو المعلم بدقة، أو اضغط على المنطقة في الخريطة لعرض فروعها.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {routeDistanceKm !== null && (
                <div className="text-xs font-bold text-teal-800 dark:text-teal-300 font-mono-tabular">
                  المسافة التقريبية: {routeDistanceKm} كم
                </div>
              )}
              {onManageAreas && (
                <button
                  type="button"
                  onClick={() => onManageAreas(inspectedArea?.id)}
                  className="inline-flex items-center gap-1 rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/50 px-3 py-1.5 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>إضافة / تعديل المناطق والفروع</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-11 gap-2.5 items-start">
            {/* Origin Selector + Sub-Place Selector */}
            <div className="sm:col-span-5 space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                نقطة الانطلاق
              </label>
              <div className="flex gap-1.5">
                <select
                  value={selectedOriginAreaId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setManualOrigin(null);
                    setSelectedOriginAreaId(id);
                    setSelectedOriginPlaceId('');
                    if (id) setInspectedAreaId(id);
                  }}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="">
                    {location.matchedArea
                      ? `موقعي الحالي (${location.matchedArea.name})`
                      : 'اختر منطقة الانطلاق...'}
                  </option>
                  {activeAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setPickMode((m) => (m === 'origin' ? 'none' : 'origin'))}
                  title="تحديد من الخريطة"
                  className={`px-2.5 rounded-xl border text-xs font-bold transition-colors ${
                    pickMode === 'origin'
                      ? 'border-teal-700 bg-teal-800 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <MapPin className="h-4 w-4" />
                </button>
              </div>

              {selectedOriginAreaId && originAreaPlaces.length > 0 && (
                <select
                  value={selectedOriginPlaceId}
                  onChange={(e) => {
                    setManualOrigin(null);
                    setSelectedOriginPlaceId(e.target.value);
                  }}
                  className="w-full rounded-xl border border-teal-700/30 bg-teal-50/40 dark:bg-teal-950/30 px-3 py-2 text-xs font-semibold text-teal-950 dark:text-teal-200"
                >
                  <option value="">كل المنطقة (مركز المديرية)</option>
                  {originAreaPlaces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({AREA_PLACE_CATEGORY_LABELS[p.category]})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="sm:col-span-1 flex justify-center sm:pt-6">
              <button
                type="button"
                onClick={swapLocations}
                title="تبديل الانطلاق والوجهة"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowUpDown className="h-4 w-4" />
              </button>
            </div>

            {/* Destination Selector + Sub-Place Selector */}
            <div className="sm:col-span-5 space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                الوجهة المطلوبة
              </label>
              <div className="flex gap-1.5">
                <select
                  value={selectedDestAreaId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setManualDest(null);
                    setSelectedDestAreaId(id);
                    setSelectedDestPlaceId('');
                    if (id) setInspectedAreaId(id);
                  }}
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="">اختر الوجهة (مثلاً: التواهي)...</option>
                  {activeAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setPickMode((m) => (m === 'destination' ? 'none' : 'destination'))
                  }
                  title="تحديد الوجهة من الخريطة"
                  className={`px-2.5 rounded-xl border text-xs font-bold transition-colors ${
                    pickMode === 'destination'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Navigation className="h-4 w-4" />
                </button>
              </div>

              {selectedDestAreaId && destAreaPlaces.length > 0 && (
                <select
                  value={selectedDestPlaceId}
                  onChange={(e) => {
                    setManualDest(null);
                    setSelectedDestPlaceId(e.target.value);
                  }}
                  className="w-full rounded-xl border border-amber-600/30 bg-amber-50/50 dark:bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-950 dark:text-amber-200"
                >
                  <option value="">كل المنطقة — أو حدد الفرع / المعلم بدقة...</option>
                  {destAreaPlaces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({AREA_PLACE_CATEGORY_LABELS[p.category]})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {effectiveOrigin && effectiveDest && (
            <div className="rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-800/15 dark:border-teal-500/20 px-3.5 py-2.5 text-xs text-teal-900 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                المسار المحدد: <strong>{effectiveOrigin.label}</strong> ←{' '}
                <strong>{effectiveDest.label}</strong>
              </span>
              <a
                href="#nearby-drivers-section"
                className="inline-flex items-center gap-1 font-bold text-teal-800 dark:text-teal-300 hover:underline"
              >
                <span>عرض أقرب السائقين ({rankedDrivers.length})</span>
                <ArrowLeft className="h-3.5 w-3.5" />
              </a>
            </div>
          )}
        </div>

        {/* GPS & Location Freshness Card */}
        <div className="xl:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-xl border ${statusMeta.bgClass} ${statusMeta.colorClass}`}
              >
                {location.freshness === 'live' ? (
                  <Radio className="h-4 w-4" />
                ) : location.freshness === 'last_known' ? (
                  <Compass className="h-4 w-4" />
                ) : (
                  <WifiOff className="h-4 w-4" />
                )}
              </div>
              <div>
                <div className={`text-sm font-bold ${statusMeta.colorClass}`}>
                  {statusMeta.label}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  آخر تحديث: <span className="font-mono-tabular">{formattedLocationTime}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => locateNow()}
              disabled={location.locating}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold transition-colors disabled:opacity-50 shrink-0 whitespace-nowrap"
            >
              {location.locating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Crosshair className="h-3.5 w-3.5" />
              )}
              <span>تحديد موقعي</span>
            </button>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-2">
            {location.lat !== null && location.lng !== null ? (
              <>
                <span>
                  المنطقة: <strong>{location.matchedArea?.name || 'خارج حدود المناطق المعرّفة'}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  المصدر:{' '}
                  {location.source === 'gps'
                    ? 'GPS'
                    : location.source === 'network'
                    ? 'Wi-Fi / شبكة الهاتف'
                    : 'يدوي'}
                </span>
                {location.accuracy !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">الدقة ±{location.accuracy}م</span>
                  </>
                )}
              </>
            ) : (
              <span>اضغط «تحديد موقعي» لاستخدام GPS أو انقر أيقونة الدبوس للتحديد على الخريطة.</span>
            )}
          </div>

          {location.permissionError && (
            <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
              {location.permissionError}
            </div>
          )}

          {profile.role === 'driver' && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  مشاركة موقعي كسائق
                </div>
                <div className="text-[11px] text-slate-500">
                  {location.sharingEnabled
                    ? 'مفعّلة — يتم التحديث عند الاتصال بالإنترنت'
                    : 'متوقفة — يُحتفظ بآخر موقع معروف دون بث'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleDriverSharing(!location.sharingEnabled)}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                  location.sharingEnabled
                    ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                {location.sharingEnabled ? 'إيقاف المشاركة' : 'تشغيل المشاركة'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Offline Maps, Places & GPS Readiness Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl shrink-0 ${
              offlinePackMeta && offlinePackMeta.cachedTiles > 0
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
            }`}
          >
            {downloadingPack ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : offlinePackMeta && offlinePackMeta.cachedTiles > 0 ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <HardDrive className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
              <span>
                {downloadingPack
                  ? 'جاري تنزيل حزمة خرائط وأماكن عدن للعمل بدون إنترنت...'
                  : offlinePackMeta && offlinePackMeta.cachedTiles > 0
                  ? 'خرائط عدن والأماكن محفوظة وجاهزة للعمل بدون إنترنت مع GPS'
                  : 'حفظ خرائط الشوارع والأماكن للعمل بدون إنترنت'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 font-mono-tabular">
              {downloadingPack && packProgress ? (
                <span>
                  تم تنزيل {packProgress.completed} من {packProgress.total} بلاطة خريطة
                </span>
              ) : offlinePackMeta ? (
                <>
                  <span>
                    {offlinePackMeta.cachedTiles}/{offlinePackMeta.totalTiles} بلاطة خريطة
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {offlinePackMeta.areasCount} منطقة و{offlinePackMeta.placesCount} فرعاً ومعلم
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    آخر تحديث:{' '}
                    {new Date(offlinePackMeta.downloadedAt).toLocaleString('ar-YE', {
                      hour: '2-digit',
                      minute: '2-digit',
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                </>
              ) : (
                <span>
                  الخريطة المحلية والمناطق والفروع جاهزة؛ اضغط لتنزيل بلاطات الشوارع التفصيلية.
                </span>
              )}
            </div>
          </div>
        </div>

        {onDownloadOfflinePack && (
          <button
            type="button"
            onClick={onDownloadOfflinePack}
            disabled={!isOnline || downloadingPack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 disabled:opacity-50 shrink-0"
          >
            {downloadingPack ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>
              {!isOnline
                ? 'يعمل حالياً بدون إنترنت (GPS محلي)'
                : offlinePackMeta && offlinePackMeta.cachedTiles >= offlinePackMeta.totalTiles
                ? 'تحديث حزمة الخرائط والأماكن'
                : 'تنزيل كل خرائط وأماكن عدن'}
            </span>
          </button>
        )}
      </div>

      {/* Main Map + Area Branches Explorer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7">
          <AdenInteractiveMap
            areas={activeAreas}
            areaPlaces={inspectedPlaces}
            focusedAreaId={inspectedArea?.id ?? null}
            isOnline={isOnline}
            userPoint={
              location.lat !== null && location.lng !== null
                ? { lat: location.lat, lng: location.lng }
                : null
            }
            userFreshness={location.freshness}
            originPoint={effectiveOrigin?.point ?? null}
            originLabel={effectiveOrigin?.label}
            destinationPoint={effectiveDest?.point ?? null}
            destinationLabel={effectiveDest?.label}
            busMarkers={sharedMapBuses}
            focusedDriverId={focusedDriverId}
            interactionHint={
              pickMode === 'origin'
                ? 'انقر على الخريطة أو على أي فرع لتعيينه نقطة انطلاق'
                : pickMode === 'destination'
                ? 'انقر على الخريطة أو على أي فرع لتعيينه وجهة دقيقة'
                : inspectedArea
                ? `تستعرض «${inspectedArea.name}» · ${sharedMapBuses.length} باص بموقع مباشر على الخريطة`
                : 'انقر على أي منطقة في عدن لعرض فروعها ومعالمها'
            }
            onMapClick={handleMapClick}
            onAreaSelect={handleAreaClickOnMap}
            onPlaceSelect={handlePlaceClickOnMap}
            onBusSelect={(match) => {
              setFocusedDriverId(match.driver.id);
              setSelectedDriverMatch(match);
            }}
          />
        </div>

        {/* Sub-locations (Branches, Streets, Landmarks, Stations) Panel */}
        <div className="xl:col-span-5 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-teal-800 dark:text-teal-400">
                فروع وشوارع ومعالم المنطقة
              </div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                {inspectedArea ? `${inspectedArea.name} (${inspectedPlaces.length})` : 'اختر منطقة'}
              </h2>
              {inspectedArea?.description && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {inspectedArea.description}
                </p>
              )}
            </div>
            {onManageAreas && inspectedArea && (
              <button
                type="button"
                onClick={() => onManageAreas(inspectedArea.id)}
                className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/40 px-3 py-1.5 text-[11px] font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                <span>إضافة فرع</span>
              </button>
            )}
          </div>

          {/* Search & Category Tabs */}
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={placeSearchQuery}
              onChange={(e) => setPlaceSearchQuery(e.target.value)}
              placeholder={`ابحث داخل ${inspectedArea?.name || 'المنطقة'} (شارع، حي، معلم...)`}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white pr-8 pl-8 py-2 text-xs"
            />
            {placeSearchQuery && (
              <button
                type="button"
                onClick={() => setPlaceSearchQuery('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(
              [
                ['all', 'الكل'],
                ['branch', 'أحياء وفروع'],
                ['street', 'شوارع'],
                ['landmark', 'معالم ومرافق'],
                ['station', 'جولات ومحطات'],
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setPlaceCategoryFilter(cat)}
                className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
                  placeCategoryFilter === cat
                    ? 'bg-teal-800 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Places List */}
          <div className="space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
            {filteredInspectedPlaces.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-5 text-center text-xs text-slate-500">
                لا توجد فروع أو معالم مطابقة في هذه المنطقة حالياً.
              </div>
            ) : (
              filteredInspectedPlaces.map((place) => {
                const distKm =
                  location.lat !== null && location.lng !== null
                    ? haversineDistanceKm(location.lat, location.lng, place.lat, place.lng)
                    : null;
                const isSelectedOrigin = selectedOriginPlaceId === place.id;
                const isSelectedDest = selectedDestPlaceId === place.id;
                const CategoryIcon =
                  place.category === 'street'
                    ? Route
                    : place.category === 'landmark'
                    ? Landmark
                    : place.category === 'station'
                    ? Compass
                    : Building2;

                return (
                  <div
                    key={place.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isSelectedDest
                        ? 'border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                        : isSelectedOrigin
                        ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:border-teal-700/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <CategoryIcon className="h-3.5 w-3.5 text-teal-800 dark:text-teal-400 shrink-0" />
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {place.name}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                          <span>{AREA_PLACE_CATEGORY_LABELS[place.category]}</span>
                          {distKm !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">يبعد {distKm} كم</span>
                            </>
                          )}
                        </div>
                        {place.description && (
                          <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                            {place.description}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPlaceAsOrigin(place)}
                        className={`flex-1 rounded-lg py-1.5 px-2 text-[11px] font-bold transition-colors ${
                          isSelectedOrigin
                            ? 'bg-teal-800 text-white'
                            : 'border border-teal-800/30 text-teal-900 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50'
                        }`}
                      >
                        {isSelectedOrigin ? 'نقطة الانطلاق المحددة' : 'تعيين كـ انطلاق'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaceAsDestination(place)}
                        className={`flex-1 rounded-lg py-1.5 px-2 text-[11px] font-bold transition-colors ${
                          isSelectedDest
                            ? 'bg-amber-600 text-white'
                            : 'border border-amber-600/30 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                        }`}
                      >
                        {isSelectedDest ? 'الوجهة المحددة' : 'تعيين كـ وجهة'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Nearest & Matching Approved Drivers (Phase 4) */}
      <div
        id="nearby-drivers-section"
        className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Bus className="h-4 w-4 text-teal-800 dark:text-teal-400" />
              <span>أقرب الباصات والسائقين المعتمدين ({displayedDrivers.length})</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              مرتبون حسب القرب الجغرافي، التوفر المباشر، وتغطية خط السير المطلوب.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setDriverFilterMode('all')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  driverFilterMode === 'all'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                الكل
              </button>
              <button
                type="button"
                onClick={() => setDriverFilterMode('available')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  driverFilterMode === 'available'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                المتاحون الآن
              </button>
              <button
                type="button"
                onClick={() => setDriverFilterMode('route')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  driverFilterMode === 'route'
                    ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                المطابقون للمسار
              </button>
            </div>

            {onOpenBusMap && (
              <button
                type="button"
                onClick={onOpenBusMap}
                className="inline-flex items-center gap-1.5 rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100"
              >
                <Search className="h-3.5 w-3.5" />
                <span>خريطة الباصات والبحث بالكود</span>
              </button>
            )}
          </div>
        </div>

        {!isFirebaseAuthenticated && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2.5">
            <span>
              أنت تستخدم الجلسة المحلية برقم الهاتف. لعرض الباصات والمواقع الحية من السحابة، اربط جلستك بحساب Google أو فعّل الدخول المجهول في لوحة Firebase.
            </span>
            {isOnline && (
              <button
                type="button"
                onClick={handleQuickGoogleSignIn}
                disabled={signingInGoogle}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3.5 py-2 text-xs font-bold disabled:opacity-50 shrink-0 whitespace-nowrap"
              >
                {signingInGoogle && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>ربط بحساب Google</span>
              </button>
            )}
          </div>
        )}

        {driverSyncWarning && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 leading-relaxed space-y-2">
            <div>{driverSyncWarning}</div>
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

        {loadingDrivers ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
            <span>جاري البحث عن أقرب الباصات المتاحة...</span>
          </div>
        ) : displayedDrivers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            لا يوجد سائقون مطابقون لهذا الفلتر حالياً. جرّب اختيار «الكل» أو تصفح خريطة الباصات.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {displayedDrivers.slice(0, 9).map((match) => {
              const { driver, location: dLoc, freshness, distanceKm, matchReasons } = match;
              const farePreview = resolveOfficialFare({
                pricingRules,
                originAreaId: selectedOriginAreaId || location.matchedArea?.id,
                destinationAreaId: selectedDestAreaId || undefined,
                vehicleType: driver.vehicleType,
                distanceKm: routeDistanceKm,
              });
              const availColor =
                driver.availabilityStatus === 'available'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : driver.availabilityStatus === 'busy'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400';

              return (
                <div
                  key={driver.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 hover:border-teal-700/40 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                          {driver.fullName}
                        </h3>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-mono-tabular">
                          <span className="font-bold text-teal-800 dark:text-teal-300">
                            {driver.driverCode}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{driver.plateNumber}</span>
                        </div>
                      </div>

                      <div className="text-left shrink-0">
                        <div className={`text-xs font-extrabold ${availColor}`}>
                          {DRIVER_AVAILABILITY_LABELS[driver.availabilityStatus]}
                        </div>
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-xs font-mono-tabular text-slate-700 dark:text-slate-300">
                          <Star className="h-3 w-3 text-amber-500 fill-amber-500" />
                          <span>{driver.ratingCount > 0 ? driver.ratingAvg.toFixed(1) : 'جديد'}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-700 dark:text-slate-300">
                      <div className="font-semibold">
                        {VEHICLE_TYPE_LABELS[driver.vehicleType]} — {driver.vehicleModel}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                        {driver.routeSummary}
                      </div>
                    </div>

                    {/* Clean Unboxed Metadata */}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        {freshness === 'live'
                          ? 'موقع مباشر'
                          : freshness === 'last_known'
                          ? `آخر موقع ${formatRelativeAgeArabic(dLoc?.updatedAt)}`
                          : 'الموقع غير متاح'}
                      </span>
                      {distanceKm !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                            يبعد {distanceKm} كم
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      {canViewAllPrices ? (
                        <span className="font-mono-tabular font-bold text-slate-800 dark:text-slate-200">
                          {farePreview.pricingSource === 'official' ? 'تسعيرة رسمية: ' : '~'}
                          {farePreview.fareYer.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
                        </span>
                      ) : (
                        <span className="font-semibold text-slate-600 dark:text-slate-400">
                          {HIDDEN_PRICE_LABEL_AR}
                        </span>
                      )}
                    </div>

                    {matchReasons.length > 0 && (
                      <div className="text-[11px] text-teal-800 dark:text-teal-300 font-semibold truncate">
                        {matchReasons.slice(0, 3).join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setSelectedDriverMatch(match)}
                      className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-2 text-xs font-bold transition-colors whitespace-nowrap"
                    >
                      التفاصيل والطلب
                    </button>
                    {dLoc && (
                      <button
                        type="button"
                        onClick={() => setFocusedDriverId(driver.id)}
                        title="تحديد على الخريطة"
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-teal-800 dark:text-teal-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <MapPin className="h-4 w-4" />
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

      {/* Active Aden Areas Directory Strip */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              مناطق مدينة عدن المفعّلة ({activeAreas.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              اضغط على أي منطقة لاستعراض جميع فروعها وشوارعها ومعالمها على الخريطة وتحديد وجهتك بدقة
            </p>
          </div>
          {onManageAreas && (
            <button
              type="button"
              onClick={() => onManageAreas(inspectedArea?.id)}
              className="rounded-xl border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100"
            >
              إدارة المناطق والفروع
            </button>
          )}
        </div>

        {loadingAreas ? (
          <div className="text-xs text-slate-500 py-4">جاري تحميل مناطق عدن...</div>
        ) : activeAreas.length === 0 ? (
          <div className="text-xs text-slate-500 py-4">
            لم تُضف مناطق بعد. {onManageAreas ? 'اضغط «إدارة المناطق والفروع» لإضافة مناطق عدن.' : 'يرجى مراجعة مسؤول النظام.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {activeAreas.map((area) => {
              const dist =
                location.lat !== null && location.lng !== null
                  ? haversineDistanceKm(location.lat, location.lng, area.centerLat, area.centerLng)
                  : null;
              const isInspected = inspectedArea?.id === area.id;
              const placesCount = getEffectivePlacesForArea(area.id, areaPlaces).length;
              return (
                <button
                  key={area.id}
                  type="button"
                  onClick={() => {
                    setInspectedAreaId(area.id);
                    setPlaceCategoryFilter('all');
                    setPlaceSearchQuery('');
                  }}
                  className={`text-right rounded-xl border p-3 transition-colors ${
                    isInspected
                      ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-teal-700/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {area.name}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: area.color || '#0B4F4A' }}
                    />
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                    <span>{placesCount} فروع ومعالم</span>
                    {dist !== null && <span className="font-mono-tabular">{dist} كم</span>}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedDriverMatch && (
        <DriverDetailsModal
          profile={profile}
          match={selectedDriverMatch}
          areas={activeAreas}
          pricingRules={pricingRules}
          isOnline={isOnline}
          originAreaId={selectedOriginAreaId || location.matchedArea?.id}
          originLabel={effectiveOrigin?.label}
          originPoint={effectiveOrigin?.point ?? null}
          destinationAreaId={selectedDestAreaId || undefined}
          destinationLabel={effectiveDest?.label}
          destinationPoint={effectiveDest?.point ?? null}
          routeDistanceKm={routeDistanceKm}
          onClose={() => setSelectedDriverMatch(null)}
          onOpenTripsCenter={onOpenTripsCenter}
          onOpenInternalChat={onOpenInternalChat}
          onScheduleWithDriver={onScheduleWithDriver}
        />
      )}
    </div>
  );
};

