import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  HardDrive,
  Landmark,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  Radio,
  Route,
  Search,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type { OfflineMapPackMeta } from '../lib/offlineDb';
import { useDeviceLocation } from '../hooks/useDeviceLocation';
import {
  DEFAULT_ADEN_AREAS_CATALOG,
  findMatchingArea,
  getEffectivePlacesForArea,
  haversineDistanceKm,
  seedDefaultAdenAreas,
} from '../services/areaLocationService';
import type {
  AdenArea,
  AreaPlace,
  AreaPlaceCategory,
  LatLngPoint,
  UserProfile,
} from '../types';
import { AREA_PLACE_CATEGORY_LABELS } from '../types';
import { AdenInteractiveMap } from './AdenInteractiveMap';

interface AdenHomeMapViewProps {
  profile: UserProfile;
  areas: AdenArea[];
  areaPlaces: AreaPlace[];
  isOnline: boolean;
  loadingAreas: boolean;
  offlinePackMeta?: OfflineMapPackMeta | null;
  downloadingPack?: boolean;
  packProgress?: { completed: number; total: number } | null;
  onDownloadOfflinePack?: () => void;
  onManageAreas?: (initialAreaId?: string) => void;
  onAreasSeeded?: (areas: AdenArea[]) => void;
}

export const AdenHomeMapView: React.FC<AdenHomeMapViewProps> = ({
  profile,
  areas,
  areaPlaces,
  isOnline,
  loadingAreas,
  offlinePackMeta,
  downloadingPack = false,
  packProgress = null,
  onDownloadOfflinePack,
  onManageAreas,
  onAreasSeeded,
}) => {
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
    useDeviceLocation(profile, activeAreas);

  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState<'none' | 'origin' | 'destination'>('none');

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
        <div className="rounded-2xl border border-teal-700/30 bg-teal-50/80 dark:bg-teal-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-teal-900 dark:text-teal-200">
            <strong>مناطق عدن جاهزة للاعتماد:</strong> تظهر حالياً المديريات الـ 8 الأساسية وفروعها بشكل افتراضي. اضغط لحفظها في قاعدة البيانات وإتاحتها للتعديل.
            {seedError && <span className="block text-rose-600 mt-1">{seedError}</span>}
          </div>
          <button
            type="button"
            onClick={handleQuickSeed}
            disabled={seeding || !isOnline}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-800 hover:bg-teal-900 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 shrink-0"
          >
            {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>اعتماد وحفظ مناطق عدن في القاعدة</span>
          </button>
        </div>
      )}

      {/* Top Route & GPS Bar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Origin & Destination Card */}
        <div className="xl:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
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
              <span className="text-[11px] text-teal-700 dark:text-teal-300">
                عرض الباصات والأسعار والطلب سيُفعّل في المراحل 4–5
              </span>
            </div>
          )}
        </div>

        {/* GPS & Location Freshness Card */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col justify-between gap-3">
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
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-800 hover:bg-teal-900 text-white px-3.5 py-2 text-xs font-bold transition-colors disabled:opacity-50 shrink-0 min-h-[40px]"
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
            interactionHint={
              pickMode === 'origin'
                ? 'انقر على الخريطة أو على أي فرع لتعيينه نقطة انطلاق'
                : pickMode === 'destination'
                ? 'انقر على الخريطة أو على أي فرع لتعيينه وجهة دقيقة'
                : inspectedArea
                ? `تستعرض الآن فروع وشوارع ومعالم «${inspectedArea.name}» — انقر أي منطقة أخرى للتبديل`
                : 'انقر على أي منطقة في عدن لعرض فروعها ومعالمها'
            }
            onMapClick={handleMapClick}
            onAreaSelect={handleAreaClickOnMap}
            onPlaceSelect={handlePlaceClickOnMap}
          />
        </div>

        {/* Sub-locations (Branches, Streets, Landmarks, Stations) Panel */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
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
                className="inline-flex items-center gap-1 rounded-lg border border-teal-800/25 bg-teal-50/70 dark:bg-teal-950/40 px-2.5 py-1.5 text-[11px] font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100"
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
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-8 pl-8 py-2 text-xs"
            />
            {placeSearchQuery && (
              <button
                type="button"
                onClick={() => setPlaceSearchQuery('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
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

      {/* Active Aden Areas Directory Strip */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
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
    </div>
  );
};
