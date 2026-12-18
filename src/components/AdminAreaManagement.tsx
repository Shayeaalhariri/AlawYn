import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  buildPolygonAroundCenter,
  DEFAULT_ADEN_AREAS_CATALOG,
  deleteArea,
  deleteAreaPlace,
  getEffectivePlacesForArea,
  haversineDistanceKm,
  saveArea,
  saveAreaPlace,
  seedDefaultAdenAreas,
  seedDefaultAdenPlaces,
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

interface AdminAreaManagementProps {
  currentUser: UserProfile;
  areas: AdenArea[];
  areaPlaces: AreaPlace[];
  isOnline: boolean;
  initialAreaId?: string | null;
  onAreasChanged: (next: AdenArea[]) => void;
  onAreaPlacesChanged: (next: AreaPlace[]) => void;
  onRefresh: () => Promise<void>;
}

const AREA_COLORS = [
  '#0B4F4A',
  '#0F766E',
  '#B45309',
  '#0369A1',
  '#1D4ED8',
  '#6D28D9',
  '#047857',
  '#BE123C',
];

const ADEN_EXTRA_SUGGESTIONS: {
  name: string;
  nameEn: string;
  lat: number;
  lng: number;
  desc: string;
}[] = [
  { name: 'العريش', nameEn: 'Al-Areesh', lat: 12.8385, lng: 45.0392, desc: 'منطقة العريش شرق خور مكسر وساحل أبين.' },
  { name: 'إنماء', nameEn: 'Enma City', lat: 12.8315, lng: 44.9185, desc: 'مدينة إنماء السكنية والخط البحري.' },
  { name: 'الشعب', nameEn: 'Al-Shaab', lat: 12.8112, lng: 44.9065, desc: 'مدينة الشعب غرب البريقة.' },
  { name: 'الممدارة', nameEn: 'Al-Memdarah', lat: 12.8885, lng: 45.0085, desc: 'حي الممدارة شمال شرق الشيخ عثمان.' },
  { name: 'كابوتا', nameEn: 'Kabota', lat: 12.8455, lng: 44.9482, desc: 'منطقة كابوتا بين المنصورة والشعب.' },
  { name: 'جولد مور', nameEn: 'Gold Mohur', lat: 12.7712, lng: 44.9785, desc: 'ساحل جولد مور غرب التواهي.' },
  { name: 'القلوعة', nameEn: 'Al-Qaloua', lat: 12.7892, lng: 45.0055, desc: 'منطقة القلوعة بين التواهي والمعلا.' },
  { name: 'صلاح الدين', nameEn: 'Salah Al-Din', lat: 12.7585, lng: 44.8285, desc: 'منطقة صلاح الدين غرب البريقة.' },
];

const ADEN_BOUNDS = {
  minLat: 12.6,
  maxLat: 13.15,
  minLng: 44.65,
  maxLng: 45.35,
};

export const AdminAreaManagement: React.FC<AdminAreaManagementProps> = ({
  currentUser,
  areas,
  areaPlaces,
  isOnline,
  initialAreaId,
  onAreasChanged,
  onAreaPlacesChanged,
  onRefresh,
}) => {
  const [sectionTab, setSectionTab] = useState<'areas' | 'places'>(
    initialAreaId ? 'places' : 'areas'
  );

  // --- Area Editor State ---
  const [editingArea, setEditingArea] = useState<AdenArea | null>(null);
  const [isNew, setIsNew] = useState(false);

  const [name, setName] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [city, setCity] = useState('عدن');
  const [description, setDescription] = useState('');
  const [centerLat, setCenterLat] = useState(12.825);
  const [centerLng, setCenterLng] = useState(44.975);
  const [centerPicked, setCenterPicked] = useState(false);
  const [radiusMeters, setRadiusMeters] = useState(1500);
  const [color, setColor] = useState('#0B4F4A');
  const [isActive, setIsActive] = useState(true);
  const [boundaryPoints, setBoundaryPoints] = useState<LatLngPoint[]>([]);
  const [includeCoreAdenOnFirstSave, setIncludeCoreAdenOnFirstSave] = useState(true);
  const [allowOutsideAden, setAllowOutsideAden] = useState(false);
  const [mapClickTarget, setMapClickTarget] = useState<'center' | 'polygon'>('center');

  // --- Sub-Place Editor State ---
  const displayAreasOnMap = useMemo(() => {
    if (areas.length > 0) return areas;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const [selectedParentAreaId, setSelectedParentAreaId] = useState<string>(
    initialAreaId || displayAreasOnMap[0]?.id || 'al-tawahi'
  );

  useEffect(() => {
    if (initialAreaId) {
      setSelectedParentAreaId(initialAreaId);
      setSectionTab('places');
    }
  }, [initialAreaId]);

  const selectedParentArea = useMemo(
    () =>
      displayAreasOnMap.find((a) => a.id === selectedParentAreaId) ??
      displayAreasOnMap[0] ??
      null,
    [displayAreasOnMap, selectedParentAreaId]
  );

  const storedPlacesForParent = useMemo(
    () => areaPlaces.filter((p) => p.areaId === selectedParentAreaId),
    [areaPlaces, selectedParentAreaId]
  );

  const effectivePlacesForParent = useMemo(
    () =>
      selectedParentAreaId ? getEffectivePlacesForArea(selectedParentAreaId, areaPlaces) : [],
    [selectedParentAreaId, areaPlaces]
  );

  const [editingPlace, setEditingPlace] = useState<AreaPlace | null>(null);
  const [isNewPlace, setIsNewPlace] = useState(false);
  const [placeName, setPlaceName] = useState('');
  const [placeCategory, setPlaceCategory] = useState<AreaPlaceCategory>('branch');
  const [placeDesc, setPlaceDesc] = useState('');
  const [placeLat, setPlaceLat] = useState(12.7855);
  const [placeLng, setPlaceLng] = useState(44.9912);
  const [placePointPicked, setPlacePointPicked] = useState(false);
  const [placeIsActive, setPlaceIsActive] = useState(true);
  const [includeDefaultPlacesOnFirstSave, setIncludeDefaultPlacesOnFirstSave] = useState(true);
  const [allowFarFromParent, setAllowFarFromParent] = useState(false);

  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdenArea | null>(null);
  const [confirmDeletePlace, setConfirmDeletePlace] = useState<AreaPlace | null>(null);

  // --- Area Actions ---
  const startNewArea = () => {
    setSectionTab('areas');
    setIsNew(true);
    setEditingArea({
      id: '',
      name: '',
      nameEn: '',
      city: 'عدن',
      description: '',
      centerLat: 12.825,
      centerLng: 44.975,
      boundaryPoints: [],
      radiusMeters: 1500,
      color: '#0B4F4A',
      isActive: true,
      createdBy: currentUser.uid,
      updatedBy: currentUser.uid,
    });
    setName('');
    setNameEn('');
    setCity('عدن');
    setDescription('');
    setCenterLat(12.825);
    setCenterLng(44.975);
    setCenterPicked(false);
    setRadiusMeters(1500);
    setColor('#0B4F4A');
    setIsActive(true);
    setBoundaryPoints([]);
    setAllowOutsideAden(false);
    setIncludeCoreAdenOnFirstSave(areas.length === 0);
    setMapClickTarget('center');
    setFeedback(null);
    setErrorMsg(null);
  };

  const startEditArea = (area: AdenArea) => {
    setSectionTab('areas');
    setIsNew(false);
    setEditingArea(area);
    setName(area.name);
    setNameEn(area.nameEn);
    setCity(area.city);
    setDescription(area.description);
    setCenterLat(area.centerLat);
    setCenterLng(area.centerLng);
    setCenterPicked(true);
    setRadiusMeters(area.radiusMeters);
    setColor(area.color || '#0B4F4A');
    setIsActive(area.isActive);
    setBoundaryPoints(area.boundaryPoints || []);
    setAllowOutsideAden(false);
    setMapClickTarget('center');
    setFeedback(null);
    setErrorMsg(null);
  };

  const applySuggestion = (sug: (typeof ADEN_EXTRA_SUGGESTIONS)[number]) => {
    setName(sug.name);
    setNameEn(sug.nameEn);
    setDescription(sug.desc);
    setCenterLat(sug.lat);
    setCenterLng(sug.lng);
    setCenterPicked(true);
    setBoundaryPoints(buildPolygonAroundCenter(sug.lat, sug.lng, radiusMeters));
    setMapClickTarget('polygon');
  };

  const validationState = useMemo(() => {
    const trimmedName = name.trim();
    const nameValid = trimmedName.length >= 2;
    const duplicateArea = displayAreasOnMap.find(
      (a) =>
        a.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
        (!editingArea || a.id !== editingArea.id)
    );

    const validFiniteCoords =
      Number.isFinite(centerLat) &&
      Number.isFinite(centerLng) &&
      centerLat >= -90 &&
      centerLat <= 90 &&
      centerLng >= -180 &&
      centerLng <= 180;

    const swappedCoords =
      centerLat > 40 && centerLat < 50 && centerLng > 10 && centerLng < 20;

    const withinAdenBounds =
      validFiniteCoords &&
      centerLat >= ADEN_BOUNDS.minLat &&
      centerLat <= ADEN_BOUNDS.maxLat &&
      centerLng >= ADEN_BOUNDS.minLng &&
      centerLng <= ADEN_BOUNDS.maxLng;

    const tooCloseArea = validFiniteCoords
      ? displayAreasOnMap.find(
          (a) =>
            (!editingArea || a.id !== editingArea.id) &&
            haversineDistanceKm(centerLat, centerLng, a.centerLat, a.centerLng) < 0.25
        )
      : undefined;

    const hasValidBoundary = boundaryPoints.length >= 3;

    const canSubmit =
      nameValid &&
      !duplicateArea &&
      centerPicked &&
      validFiniteCoords &&
      !swappedCoords &&
      (withinAdenBounds || allowOutsideAden) &&
      hasValidBoundary;

    return {
      nameValid,
      duplicateArea,
      validFiniteCoords,
      swappedCoords,
      withinAdenBounds,
      tooCloseArea,
      hasValidBoundary,
      canSubmit,
    };
  }, [
    name,
    displayAreasOnMap,
    editingArea,
    centerLat,
    centerLng,
    centerPicked,
    allowOutsideAden,
    boundaryPoints.length,
  ]);

  // --- Place Actions ---
  const startNewPlace = () => {
    if (!selectedParentArea) return;
    setIsNewPlace(true);
    setEditingPlace({
      id: '',
      areaId: selectedParentArea.id,
      areaName: selectedParentArea.name,
      name: '',
      category: 'branch',
      description: '',
      lat: selectedParentArea.centerLat,
      lng: selectedParentArea.centerLng,
      isActive: true,
      createdBy: currentUser.uid,
      updatedBy: currentUser.uid,
    });
    setPlaceName('');
    setPlaceCategory('branch');
    setPlaceDesc('');
    setPlaceLat(selectedParentArea.centerLat);
    setPlaceLng(selectedParentArea.centerLng);
    setPlacePointPicked(false);
    setPlaceIsActive(true);
    setAllowFarFromParent(false);
    setIncludeDefaultPlacesOnFirstSave(storedPlacesForParent.length === 0);
    setFeedback(null);
    setErrorMsg(null);
  };

  const startEditPlace = (place: AreaPlace) => {
    const isBaselineOnly = !storedPlacesForParent.some((p) => p.id === place.id);
    setIsNewPlace(isBaselineOnly);
    setEditingPlace(place);
    setPlaceName(place.name);
    setPlaceCategory(place.category);
    setPlaceDesc(place.description);
    setPlaceLat(place.lat);
    setPlaceLng(place.lng);
    setPlacePointPicked(true);
    setPlaceIsActive(place.isActive);
    setAllowFarFromParent(false);
    setIncludeDefaultPlacesOnFirstSave(storedPlacesForParent.length === 0);
    setFeedback(null);
    setErrorMsg(null);
  };

  const placeValidation = useMemo(() => {
    const clean = placeName.trim();
    const nameValid = clean.length >= 2;
    const dupPlace = effectivePlacesForParent.find(
      (p) =>
        p.name.trim().toLowerCase() === clean.toLowerCase() &&
        (!editingPlace || p.id !== editingPlace.id)
    );
    const validFiniteCoords =
      Number.isFinite(placeLat) &&
      Number.isFinite(placeLng) &&
      placeLat >= -90 &&
      placeLat <= 90 &&
      placeLng >= -180 &&
      placeLng <= 180;
    const swappedCoords =
      placeLat > 40 && placeLat < 50 && placeLng > 10 && placeLng < 20;
    const distToParentKm =
      selectedParentArea && validFiniteCoords
        ? haversineDistanceKm(
            placeLat,
            placeLng,
            selectedParentArea.centerLat,
            selectedParentArea.centerLng
          )
        : 0;
    const withinParentRange = distToParentKm <= 10;

    const canSubmit =
      nameValid &&
      !dupPlace &&
      placePointPicked &&
      validFiniteCoords &&
      !swappedCoords &&
      (withinParentRange || allowFarFromParent);

    return {
      nameValid,
      dupPlace,
      validFiniteCoords,
      swappedCoords,
      distToParentKm,
      withinParentRange,
      canSubmit,
    };
  }, [
    placeName,
    effectivePlacesForParent,
    editingPlace,
    placeLat,
    placeLng,
    selectedParentArea,
    placePointPicked,
    allowFarFromParent,
  ]);

  const handleMapClick = (lat: number, lng: number) => {
    if (sectionTab === 'places' && editingPlace) {
      setPlaceLat(lat);
      setPlaceLng(lng);
      setPlacePointPicked(true);
      return;
    }

    if (sectionTab === 'areas' && editingArea) {
      if (mapClickTarget === 'center') {
        setCenterLat(lat);
        setCenterLng(lng);
        setCenterPicked(true);
        if (boundaryPoints.length < 3) {
          setBoundaryPoints(buildPolygonAroundCenter(lat, lng, radiusMeters));
        }
        setMapClickTarget('polygon');
      } else {
        setBoundaryPoints((prev) => (prev.length < 30 ? [...prev, { lat, lng }] : prev));
      }
    }
  };

  const handleSeedAden = async () => {
    if (!isOnline) return;
    setSeeding(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const [nextAreas, nextPlaces] = await Promise.all([
        seedDefaultAdenAreas(currentUser),
        seedDefaultAdenPlaces(currentUser),
      ]);
      onAreasChanged(nextAreas);
      onAreaPlacesChanged(nextPlaces);
      setFeedback('تمت إضافة مناطق عدن الأساسية الـ 8 وجميع فروعها ومعالمها في قاعدة البيانات.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تهيئة مناطق عدن.');
    } finally {
      setSeeding(false);
    }
  };

  const handleSeedAreaPlacesOnly = async (areaId?: string) => {
    if (!isOnline) return;
    setSeeding(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const next = await seedDefaultAdenPlaces(currentUser, areaId);
      onAreaPlacesChanged(next);
      setFeedback('تم تثبيت الفروع والشوارع والمعالم الافتراضية بنجاح.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تثبيت الفروع.');
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingArea || !isOnline || !validationState.canSubmit) return;
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      let baseList = areas;
      if (isNew && areas.length === 0 && includeCoreAdenOnFirstSave) {
        baseList = await seedDefaultAdenAreas(currentUser);
      }

      const saved = await saveArea(
        currentUser,
        {
          id: editingArea.id,
          name,
          nameEn,
          city,
          description,
          centerLat,
          centerLng,
          boundaryPoints,
          radiusMeters,
          color,
          isActive,
        },
        isNew
      );

      const existsInBase = baseList.some((a) => a.id === saved.id);
      const updatedList = existsInBase
        ? baseList.map((a) => (a.id === saved.id ? saved : a))
        : [...baseList, saved].sort((a, b) => a.name.localeCompare(b.name, 'ar'));

      onAreasChanged(updatedList);
      setEditingArea(null);
      setSelectedParentAreaId(saved.id);
      setFeedback(`تم حفظ منطقة «${saved.name}» بنجاح وأصبحت ظاهرة على خريطة عدن.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ المنطقة.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlace || !selectedParentArea || !isOnline || !placeValidation.canSubmit) return;
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      let baseList = areaPlaces;
      if (storedPlacesForParent.length === 0 && includeDefaultPlacesOnFirstSave) {
        baseList = await seedDefaultAdenPlaces(currentUser, selectedParentArea.id);
      }

      const saved = await saveAreaPlace(
        currentUser,
        {
          id: editingPlace.id,
          areaId: selectedParentArea.id,
          areaName: selectedParentArea.name,
          name: placeName,
          category: placeCategory,
          description: placeDesc,
          lat: placeLat,
          lng: placeLng,
          isActive: placeIsActive,
        },
        isNewPlace
      );

      const existsInBase = baseList.some((p) => p.id === saved.id);
      const updatedList = existsInBase
        ? baseList.map((p) => (p.id === saved.id ? saved : p))
        : [...baseList, saved].sort((a, b) => a.name.localeCompare(b.name, 'ar'));

      onAreaPlacesChanged(updatedList);
      setEditingPlace(null);
      setFeedback(`تم حفظ «${saved.name}» داخل منطقة ${selectedParentArea.name} بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الفرع أو المعلم.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteArea = async () => {
    if (!confirmDelete || !isOnline) return;
    try {
      await deleteArea(currentUser, confirmDelete);
      onAreasChanged(areas.filter((a) => a.id !== confirmDelete.id));
      setFeedback(`تم حذف منطقة «${confirmDelete.name}».`);
      if (editingArea?.id === confirmDelete.id) setEditingArea(null);
      setConfirmDelete(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف المنطقة.');
    }
  };

  const handleConfirmDeletePlace = async () => {
    if (!confirmDeletePlace || !isOnline) return;
    try {
      await deleteAreaPlace(currentUser, confirmDeletePlace);
      onAreaPlacesChanged(areaPlaces.filter((p) => p.id !== confirmDeletePlace.id));
      setFeedback(`تم حذف «${confirmDeletePlace.name}».`);
      if (editingPlace?.id === confirmDeletePlace.id) setEditingPlace(null);
      setConfirmDeletePlace(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الفرع.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
            إدارة مناطق عدن وفروعها ومعالمها
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            أضف المناطق وحدودها أو عرّف الفروع والشوارع والمعالم داخل كل منطقة ليصل الراكب لوجهته بدقة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSeedAden}
            disabled={seeding || !isOnline}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-teal-700/25 bg-teal-50/70 dark:bg-teal-950/50 px-3.5 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/60 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>تثبيت مناطق وفروع عدن الأساسية</span>
          </button>

          {sectionTab === 'areas' ? (
            <button
              type="button"
              onClick={startNewArea}
              disabled={!isOnline}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة منطقة جديدة</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={startNewPlace}
              disabled={!isOnline || !selectedParentArea}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة فرع / شارع / معلم</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={!isOnline}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="تحديث"
            aria-label="تحديث"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="inline-flex rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
        <button
          type="button"
          onClick={() => {
            setSectionTab('areas');
            setEditingPlace(null);
          }}
          className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
            sectionTab === 'areas'
              ? 'bg-teal-700 dark:bg-teal-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          1. المناطق والحدود ({areas.length || displayAreasOnMap.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setSectionTab('places');
            setEditingArea(null);
          }}
          className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
            sectionTab === 'places'
              ? 'bg-teal-700 dark:bg-teal-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          2. الفروع والشوارع والمعالم داخل المناطق
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Split Map + Guided Form / Lists */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-3">
          {sectionTab === 'areas' && editingArea && (
            <div className="rounded-xl border border-teal-700/30 bg-teal-50/80 dark:bg-teal-950/40 px-4 py-3 text-xs text-teal-950 dark:text-teal-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>إرشاد الخريطة:</strong>{' '}
                {mapClickTarget === 'center'
                  ? 'الخطوة 1: انقر على موقع المنطقة في الخريطة لتحديد المركز (سيتم رسم حدود أولية تلقائياً).'
                  : 'الخطوة 2: انقر على الخريطة لرسم نقاط حدود مخصصة أو اضغط «توليد حدود حول المركز».'}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMapClickTarget('center')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                    mapClickTarget === 'center'
                      ? 'bg-teal-800 text-white'
                      : 'bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  تحديد المركز
                </button>
                <button
                  type="button"
                  onClick={() => setMapClickTarget('polygon')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                    mapClickTarget === 'polygon'
                      ? 'bg-amber-600 text-white'
                      : 'bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  رسم الحدود ({boundaryPoints.length})
                </button>
              </div>
            </div>
          )}

          {sectionTab === 'places' && editingPlace && (
            <div className="rounded-xl border border-amber-600/30 bg-amber-50/80 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-950 dark:text-amber-100">
              <strong>إرشاد الخريطة:</strong> انقر مباشرة على موقع الفرع أو الشارع أو المعلم داخل منطقة{' '}
              <strong>{selectedParentArea?.name}</strong> لالتقاط إحداثياته بدقة.
            </div>
          )}

          <AdenInteractiveMap
            areas={displayAreasOnMap}
            areaPlaces={sectionTab === 'places' ? effectivePlacesForParent : []}
            focusedAreaId={sectionTab === 'places' ? selectedParentAreaId : null}
            isOnline={isOnline}
            editingCenter={
              sectionTab === 'areas' && editingArea && centerPicked
                ? { lat: centerLat, lng: centerLng }
                : null
            }
            editingPolygon={sectionTab === 'areas' && editingArea ? boundaryPoints : undefined}
            editingPlacePoint={
              sectionTab === 'places' && editingPlace && placePointPicked
                ? { lat: placeLat, lng: placeLng }
                : null
            }
            editingColor={color}
            heightClass="h-[440px] sm:h-[540px]"
            interactionHint={
              sectionTab === 'places'
                ? editingPlace
                  ? `انقر على الخريطة لتحديد موقع الفرع داخل «${selectedParentArea?.name}»`
                  : `تعرض الآن فروع ومعالم «${selectedParentArea?.name}» — انقر أي منطقة للتبديل إليها`
                : editingArea
                ? mapClickTarget === 'center'
                  ? 'انقر الآن على مكان المنطقة في الخريطة لوضع المركز'
                  : `انقر لإضافة زوايا الحدود (${boundaryPoints.length} نقاط محددة)`
                : 'انقر على أي منطقة على الخريطة لتعديلها أو انتقل لتبويب الفروع لإضافة معالمها'
            }
            onMapClick={handleMapClick}
            onAreaSelect={(area) => {
              if (sectionTab === 'places') {
                setSelectedParentAreaId(area.id);
              } else if (!editingArea && areas.some((a) => a.id === area.id)) {
                startEditArea(area);
              }
            }}
            onPlaceSelect={(place) => {
              if (sectionTab === 'places' && !editingPlace) {
                startEditPlace(place);
              }
            }}
          />
        </div>

        <div className="xl:col-span-5">
          {sectionTab === 'areas' ? (
            editingArea ? (
              <form
                onSubmit={handleSaveArea}
                className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                      {isNew ? 'معالج إضافة منطقة جديدة' : `تعديل منطقة: ${editingArea.name}`}
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      نتحقق معك خطوة بخطوة لضمان عدم تكرار الاسم أو خطأ الإحداثيات
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingArea(null)}
                    aria-label="إغلاق"
                    className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {isNew && (
                  <div>
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">
                      اقتراحات جاهزة لأحياء ومناطق عدن (اضغط للتعبئة التلقائية):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ADEN_EXTRA_SUGGESTIONS.filter(
                        (s) => !displayAreasOnMap.some((a) => a.name === s.name)
                      ).map((sug) => (
                        <button
                          key={sug.nameEn}
                          type="button"
                          onClick={() => applySuggestion(sug)}
                          className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-teal-700 hover:text-teal-800 dark:hover:text-teal-300 transition-colors"
                        >
                          + {sug.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      اسم المنطقة (عربي) *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      placeholder="مثال: العريش"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      الاسم بالإنجليزية
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      maxLength={80}
                      placeholder="Al-Areesh"
                      value={nameEn}
                      onChange={(e) => setNameEn(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                {validationState.duplicateArea && (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>
                      توجد منطقة مسجلة بنفس الاسم («{validationState.duplicateArea.name}»). يرجى اختيار اسم مختلف لتجنب التكرار.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      المدينة
                    </label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      نصف القطر التلقائي (متر)
                    </label>
                    <input
                      type="number"
                      min={200}
                      max={25000}
                      step={100}
                      value={radiusMeters}
                      onChange={(e) => setRadiusMeters(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    وصف مختصر
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    placeholder="معالم المنطقة أو الشارع الرئيسي"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      إحداثيات المركز والحدود:
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setCenterPicked(true);
                          const safeRadius = Math.max(200, Math.min(25000, radiusMeters || 1500));
                          setBoundaryPoints(
                            buildPolygonAroundCenter(centerLat, centerLng, safeRadius)
                          );
                        }}
                        className="text-teal-800 dark:text-teal-400 font-bold hover:underline"
                      >
                        توليد حدود حول المركز
                      </button>
                      {boundaryPoints.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setBoundaryPoints((pts) => pts.slice(0, -1))}
                          className="inline-flex items-center gap-1 text-rose-600 font-semibold hover:underline"
                        >
                          <Undo2 className="h-3 w-3" />
                          <span>تراجع</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">خط العرض (Lat)</label>
                      <input
                        type="number"
                        step="0.0001"
                        dir="ltr"
                        value={centerLat}
                        onChange={(e) => {
                          setCenterLat(Number(e.target.value));
                          setCenterPicked(true);
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">خط الطول (Lng)</label>
                      <input
                        type="number"
                        step="0.0001"
                        dir="ltr"
                        value={centerLng}
                        onChange={(e) => {
                          setCenterLng(Number(e.target.value));
                          setCenterPicked(true);
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-mono-tabular"
                      />
                    </div>
                  </div>

                  {validationState.swappedCoords && (
                    <div className="rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-2.5 text-[11px] text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
                      <span>يبدو أن خط العرض وخط الطول معكوسان!</span>
                      <button
                        type="button"
                        onClick={() => {
                          const tmp = centerLat;
                          setCenterLat(centerLng);
                          setCenterLng(tmp);
                        }}
                        className="font-bold underline shrink-0"
                      >
                        تصحيح وعكس الإحداثيات
                      </button>
                    </div>
                  )}

                  {!validationState.swappedCoords && centerPicked && !validationState.withinAdenBounds && (
                    <div className="rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                      <div className="flex items-center gap-1.5 font-bold">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>تنبيه: هذه الإحداثيات تقع خارج النطاق المعتاد لمدينة عدن!</span>
                      </div>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowOutsideAden}
                          onChange={(e) => setAllowOutsideAden(e.target.checked)}
                          className="h-3.5 w-3.5 rounded"
                        />
                        <span>نعم، متأكد وأريد إضافة هذه المنطقة خارج النطاق المعتاد</span>
                      </label>
                    </div>
                  )}

                  {validationState.tooCloseArea && centerPicked && (
                    <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2 text-[11px] text-amber-800 dark:text-amber-200">
                      ملاحظة: هذه النقطة قريبة جداً (أقل من 250م) من مركز «{validationState.tooCloseArea.name}».
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-slate-700 dark:text-slate-300 mb-1">
                    قائمة التحقق قبل الحفظ:
                  </div>
                  <div className={`flex items-center gap-2 ${validationState.nameValid && !validationState.duplicateArea ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>اسم المنطقة صحيح وغير مكرر</span>
                  </div>
                  <div className={`flex items-center gap-2 ${centerPicked && validationState.validFiniteCoords && (validationState.withinAdenBounds || allowOutsideAden) ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>تحديد مركز المنطقة على الخريطة ضمن النطاق الصحيح</span>
                  </div>
                  <div className={`flex items-center gap-2 ${validationState.hasValidBoundary ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>تحديد 3 نقاط حدود على الأقل ({boundaryPoints.length} نقاط حالياً)</span>
                  </div>
                </div>

                {isNew && areas.length === 0 && (
                  <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeCoreAdenOnFirstSave}
                      onChange={(e) => setIncludeCoreAdenOnFirstSave(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded text-teal-700"
                    />
                    <span>تثبيت مديريات عدن الـ 8 الأساسية مع هذه المنطقة حتى تظل كلها ظاهرة على الخريطة.</span>
                  </label>
                )}

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    {AREA_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        aria-label={`لون ${c}`}
                        className={`h-7 w-7 rounded-lg border-2 ${
                          color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[44px]">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="h-4 w-4 rounded text-teal-700"
                    />
                    <span>منطقة نشطة</span>
                  </label>
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={saving || !validationState.canSubmit}
                    className="min-h-[48px] flex-1 flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 text-sm font-bold disabled:opacity-40 transition-colors"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    <span>حفظ المنطقة على الخريطة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingArea(null)}
                    className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                    المناطق المحفوظة ({areas.length})
                  </span>
                  <button
                    type="button"
                    onClick={startNewArea}
                    disabled={!isOnline}
                    className="min-h-[40px] text-xs font-bold text-teal-800 dark:text-teal-400 hover:underline disabled:opacity-40"
                  >
                    + إضافة منطقة
                  </button>
                </div>
                {areas.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      تظهر المديريات الـ 8 الأساسية على الخريطة الآن. يمكنك تثبيتها بضغطة زر أو إضافة مناطق أخرى مخصصة.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[460px] overflow-y-auto">
                    {areas.map((area) => {
                      const subCount = getEffectivePlacesForArea(area.id, areaPlaces).length;
                      return (
                        <div
                          key={area.id}
                          className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3 w-3 rounded-sm shrink-0"
                                style={{ backgroundColor: area.color || '#0B4F4A' }}
                              />
                              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {area.name}
                              </span>
                              {!area.isActive && (
                                <span className="text-[11px] text-rose-600 font-semibold">معطّلة</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                              <span>{subCount} فروع ومعالم</span>
                              <span>·</span>
                              <span className="font-mono-tabular">
                                {area.centerLat.toFixed(4)}, {area.centerLng.toFixed(4)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedParentAreaId(area.id);
                                setSectionTab('places');
                              }}
                              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-teal-700/25 bg-teal-50/70 dark:bg-teal-950/40 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 whitespace-nowrap transition-colors"
                            >
                              الفروع
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => startEditArea(area)}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                              title="تعديل"
                              aria-label="تعديل المنطقة"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => setConfirmDelete(area)}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40 transition-colors"
                              title="حذف"
                              aria-label="حذف المنطقة"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : editingPlace ? (
            /* Guided Place (Branch/Street/Landmark) Form */
            <form
              onSubmit={handleSavePlace}
              className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {isNewPlace
                      ? `إضافة فرع أو معلم في «${selectedParentArea?.name}»`
                      : `تعديل: ${editingPlace.name}`}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    انقر على الخريطة لتحديد الموقع الدقيق لهذا الفرع أو الشارع
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingPlace(null)}
                  aria-label="إغلاق"
                  className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    اسم الفرع / الشارع / المعلم *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    placeholder="مثال: شارع الفنادق أو البنجسار"
                    value={placeName}
                    onChange={(e) => setPlaceName(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    التصنيف
                  </label>
                  <select
                    value={placeCategory}
                    onChange={(e) => setPlaceCategory(e.target.value as AreaPlaceCategory)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="branch">حي / فرع</option>
                    <option value="street">شارع</option>
                    <option value="landmark">معلم / مرفق</option>
                    <option value="station">جولة / محطة</option>
                  </select>
                </div>
              </div>

              {placeValidation.dupPlace && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>يوجد فرع مسجل بنفس الاسم داخل هذه المنطقة. يرجى اختيار اسم مختلف.</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  وصف مختصر (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={250}
                  placeholder="وصف واضح يساعد الراكب والسائق"
                  value={placeDesc}
                  onChange={(e) => setPlaceDesc(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  إحداثيات الموقع على الخريطة (انقر على الخريطة للتعيين):
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">خط العرض (Lat)</label>
                    <input
                      type="number"
                      step="0.0001"
                      dir="ltr"
                      value={placeLat}
                      onChange={(e) => {
                        setPlaceLat(Number(e.target.value));
                        setPlacePointPicked(true);
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">خط الطول (Lng)</label>
                    <input
                      type="number"
                      step="0.0001"
                      dir="ltr"
                      value={placeLng}
                      onChange={(e) => {
                        setPlaceLng(Number(e.target.value));
                        setPlacePointPicked(true);
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                </div>

                {placeValidation.swappedCoords && (
                  <div className="rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-2 text-[11px] text-rose-800 dark:text-rose-200 flex items-center justify-between">
                    <span>يبدو أن الإحداثيات معكوسة!</span>
                    <button
                      type="button"
                      onClick={() => {
                        const t = placeLat;
                        setPlaceLat(placeLng);
                        setPlaceLng(t);
                      }}
                      className="font-bold underline"
                    >
                      تصحيح وعكس
                    </button>
                  </div>
                )}

                {!placeValidation.swappedCoords && placePointPicked && !placeValidation.withinParentRange && (
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        تنبيه: الموقع يبعد {placeValidation.distToParentKm} كم عن مركز «{selectedParentArea?.name}»!
                      </span>
                    </div>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowFarFromParent}
                        onChange={(e) => setAllowFarFromParent(e.target.checked)}
                        className="h-3.5 w-3.5 rounded"
                      />
                      <span>نعم، الموقع صحيح رغم بعده عن مركز المنطقة</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 text-xs">
                <div className="font-bold text-slate-700 dark:text-slate-300 mb-1">
                  قائمة التحقق قبل الحفظ:
                </div>
                <div className={`flex items-center gap-2 ${placeValidation.nameValid && !placeValidation.dupPlace ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>اسم الفرع أو المعلم صحيح وغير مكرر</span>
                </div>
                <div className={`flex items-center gap-2 ${placePointPicked && placeValidation.validFiniteCoords && (placeValidation.withinParentRange || allowFarFromParent) ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>تم تحديد موقع الفرع بدقة على الخريطة</span>
                </div>
              </div>

              {storedPlacesForParent.length === 0 && (
                <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDefaultPlacesOnFirstSave}
                    onChange={(e) => setIncludeDefaultPlacesOnFirstSave(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded text-teal-700"
                  />
                  <span>تثبيت الفروع الافتراضية لمنطقة «{selectedParentArea?.name}» مع هذا الفرع حتى تبقى ظاهرة.</span>
                </label>
              )}

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={placeIsActive}
                  onChange={(e) => setPlaceIsActive(e.target.checked)}
                  className="h-4 w-4 rounded text-teal-700"
                />
                <span>مفعّل للركاب</span>
              </label>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving || !placeValidation.canSubmit}
                  className="min-h-[48px] flex-1 flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 text-sm font-bold disabled:opacity-40 transition-colors"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span>حفظ الفرع / المعلم</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPlace(null)}
                  className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </form>
          ) : (
            /* Parent Area Selector + Places List */
            <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Building2 className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                    <span>فروع ومعالم المنطقة</span>
                  </span>
                  <button
                    type="button"
                    onClick={startNewPlace}
                    disabled={!isOnline || !selectedParentArea}
                    className="min-h-[40px] text-xs font-bold text-teal-800 dark:text-teal-400 hover:underline disabled:opacity-40"
                  >
                    + إضافة فرع جديد
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    اختر المنطقة المراد عرض أو إضافة فروعها:
                  </label>
                  <select
                    value={selectedParentAreaId}
                    onChange={(e) => setSelectedParentAreaId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {displayAreasOnMap.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({getEffectivePlacesForArea(a.id, areaPlaces).length} فروع ومعالم)
                      </option>
                    ))}
                  </select>
                </div>

                {storedPlacesForParent.length === 0 && effectivePlacesForParent.length > 0 && (
                  <button
                    type="button"
                    disabled={seeding || !isOnline}
                    onClick={() => handleSeedAreaPlacesOnly(selectedParentAreaId)}
                    className="min-h-[44px] w-full rounded-xl border border-teal-700/25 bg-teal-50/70 dark:bg-teal-950/40 py-2 text-xs font-bold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors"
                  >
                    تثبيت الفروع الافتراضية لـ «{selectedParentArea?.name}» في قاعدة البيانات
                  </button>
                )}
              </div>

              {effectivePlacesForParent.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد فروع مضافة داخل «{selectedParentArea?.name}» بعد. اضغط «+ إضافة فرع جديد» لتعريف شوارعها ومعالمها.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[430px] overflow-y-auto">
                  {effectivePlacesForParent.map((place) => {
                    const isPersisted = storedPlacesForParent.some((p) => p.id === place.id);
                    return (
                      <div
                        key={place.id}
                        className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {place.name}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              · {AREA_PLACE_CATEGORY_LABELS[place.category]}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5 flex items-center gap-2">
                            <MapPin className="h-3 w-3 shrink-0" />
                            <span>
                              {place.lat.toFixed(4)}, {place.lng.toFixed(4)}
                            </span>
                            {!isPersisted && (
                              <span className="text-[10px] text-amber-700 dark:text-amber-400">
                                (افتراضي)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => startEditPlace(place)}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                            title="تعديل"
                            aria-label="تعديل الفرع"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {isPersisted && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => setConfirmDeletePlace(place)}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40 transition-colors"
                              title="حذف"
                              aria-label="حذف الفرع"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Confirm Delete Area Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl pb-safe">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3 sm:hidden" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">تأكيد حذف المنطقة</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              هل تريد حذف منطقة <strong>{confirmDelete.name}</strong> من خريطة عدن؟
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={handleConfirmDeleteArea}
                className="min-h-[48px] flex-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white py-2.5 text-sm font-bold transition-colors"
              >
                نعم، احذف
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Place Modal */}
      {confirmDeletePlace && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl pb-safe">
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-3 sm:hidden" />
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              تأكيد حذف الفرع / المعلم
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              هل تريد حذف <strong>{confirmDeletePlace.name}</strong> من منطقة {confirmDeletePlace.areaName}؟
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={handleConfirmDeletePlace}
                className="min-h-[48px] flex-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white py-2.5 text-sm font-bold transition-colors"
              >
                نعم، احذف
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeletePlace(null)}
                className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
