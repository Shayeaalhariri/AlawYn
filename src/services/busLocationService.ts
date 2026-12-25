import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isDriverPubliclyVisible } from './subscriptionService';
import { shouldDriverBeVisibleToPassengers } from '../utils/driverAvailability';
import {
  cacheDriverLocationsList,
  cacheRoutesList,
  enqueueOfflineOperation,
  getCachedDriverLocationsList,
  getCachedRoutesList,
  setLastSyncTime,
  upsertCachedDriverLocation,
} from '../lib/offlineDb';
import type {
  DriverLocationRecord,
  DriverRecord,
  LatLngPoint,
  LocationFreshnessStatus,
  LocationSource,
  RankedDriverMatch,
  TransitRoute,
  UserProfile,
} from '../types';
import { haversineDistanceKm } from './areaLocationService';
import { sanitizeString, writeAuditLog } from './userService';

export const DRIVER_LIVE_THRESHOLD_MS = 120_000; // 2 minutes max to consider driver GPS live

export const DEFAULT_ADEN_ROUTES_CATALOG: Omit<
  TransitRoute,
  'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>[] = [
  {
    id: 'route-tawahi-crater',
    name: 'خط التواهي ← المعلا ← كريتر',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'crater',
    destinationAreaName: 'كريتر',
    stopAreaIds: ['al-tawahi', 'al-mualla', 'crater'],
    stopNamesSummary: 'جولد مور ← البنجسار ← الدكة (المعلا) ← العقبة ← السوق المركزي (كريتر)',
    estimatedMinutes: 25,
    distanceKm: 7.4,
    baseFareHint: 500,
    isActive: true,
  },
  {
    id: 'route-crater-sheikh',
    name: 'خط كريتر ← خور مكسر ← المنصورة ← الشيخ عثمان',
    originAreaId: 'crater',
    originAreaName: 'كريتر',
    destinationAreaId: 'sheikh-othman',
    destinationAreaName: 'الشيخ عثمان',
    stopAreaIds: ['crater', 'khormaksar', 'al-mansoura', 'sheikh-othman'],
    stopNamesSummary: 'كريتر ← ساحة العروض ← جولة كالتكس ← المنصورة ← الفرزة المركزية',
    estimatedMinutes: 35,
    distanceKm: 13.8,
    baseFareHint: 700,
    isActive: true,
  },
  {
    id: 'route-khor-buraiqeh',
    name: 'خط خور مكسر ← المنصورة ← إنماء ← البريقة',
    originAreaId: 'khormaksar',
    originAreaName: 'خور مكسر',
    destinationAreaId: 'al-buraiqeh',
    destinationAreaName: 'البريقة',
    stopAreaIds: ['khormaksar', 'al-mansoura', 'al-buraiqeh'],
    stopNamesSummary: 'خور مكسر ← كالتكس ← مدينة الشعب ← مدينة إنماء ← مصافي البريقة',
    estimatedMinutes: 40,
    distanceKm: 18.5,
    baseFareHint: 1000,
    isActive: true,
  },
  {
    id: 'route-sheikh-darsaad',
    name: 'خط الشيخ عثمان ← دار سعد ← البساتين',
    originAreaId: 'sheikh-othman',
    originAreaName: 'الشيخ عثمان',
    destinationAreaId: 'dar-saad',
    destinationAreaName: 'دار سعد',
    stopAreaIds: ['sheikh-othman', 'dar-saad'],
    stopNamesSummary: 'فرزة الشيخ عثمان ← جولة السفينة ← البساتين ← الكراع',
    estimatedMinutes: 20,
    distanceKm: 5.2,
    baseFareHint: 400,
    isActive: true,
  },
  {
    id: 'route-tawahi-mansoura',
    name: 'خط التواهي ← المعلا ← خور مكسر ← المنصورة',
    originAreaId: 'al-tawahi',
    originAreaName: 'التواهي',
    destinationAreaId: 'al-mansoura',
    destinationAreaName: 'المنصورة',
    stopAreaIds: ['al-tawahi', 'al-mualla', 'khormaksar', 'al-mansoura'],
    stopNamesSummary: 'التواهي ← الشارع الرئيسي المعلا ← المطار ← جولة كالتكس ← شارع التسعين',
    estimatedMinutes: 35,
    distanceKm: 12.6,
    baseFareHint: 700,
    isActive: true,
  },
];

export function evaluateDriverLocationFreshness(
  loc: DriverLocationRecord | null
): LocationFreshnessStatus {
  if (!loc || !loc.sharingEnabled) return 'unavailable';
  if (!loc.updatedAt) return 'last_known';
  const ageMs = Date.now() - new Date(loc.updatedAt).getTime();
  if (!Number.isFinite(ageMs)) return 'last_known';
  if (ageMs <= DRIVER_LIVE_THRESHOLD_MS && loc.source !== 'manual') {
    return 'live';
  }
  return 'last_known';
}

export function formatRelativeAgeArabic(iso?: string): string {
  if (!iso) return 'غير محدد';
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'الآن';
  const sec = Math.floor(ms / 1000);
  if (sec < 45) return 'الآن';
  const min = Math.floor(sec / 60);
  if (min < 60) return `منذ ${min} دقيقة`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `منذ ${hr} ساعة`;
  const days = Math.floor(hr / 24);
  return `منذ ${days} يوم`;
}

function parseTimestampToIso(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export async function syncDriverOperationalLocation(params: {
  driver: DriverRecord;
  lat: number;
  lng: number;
  accuracy: number;
  source: LocationSource;
  sharingEnabled: boolean;
  areaId: string;
  areaName: string;
}): Promise<DriverLocationRecord | null> {
  const { driver } = params;
  if (driver.approvalStatus !== 'approved') {
    return null;
  }

  const record: DriverLocationRecord = {
    driverId: driver.id,
    uid: driver.uid,
    driverCode: driver.driverCode,
    lat: Number(params.lat.toFixed(6)),
    lng: Number(params.lng.toFixed(6)),
    accuracy: Math.max(0, Math.min(50000, Math.round(params.accuracy))),
    source: params.source,
    sharingEnabled: params.sharingEnabled,
    areaId: sanitizeString(params.areaId, 64),
    areaName: sanitizeString(params.areaName, 80),
    availabilityStatus: driver.availabilityStatus,
    updatedAt: new Date().toISOString(),
  };

  await upsertCachedDriverLocation(record).catch(() => {});

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation(
      {
        clientRequestId: `drvloc_${driver.id}`,
        type: 'sync_driver_location',
        uid: driver.uid,
        titleAr: `تحديث موقع السائق (${record.areaName || driver.driverCode})`,
        payload: {
          driverId: record.driverId,
          uid: record.uid,
          driverCode: record.driverCode,
          lat: record.lat,
          lng: record.lng,
          accuracy: record.accuracy,
          source: record.source,
          sharingEnabled: record.sharingEnabled,
          areaId: record.areaId,
          areaName: record.areaName,
          availabilityStatus: record.availabilityStatus,
        },
      },
      { replaceExisting: true }
    ).catch(() => {});
    return record;
  }

  const path = `driver_locations/${driver.id}`;
  try {
    await setDoc(doc(db, 'driver_locations', driver.id), {
      driverId: record.driverId,
      uid: record.uid,
      driverCode: record.driverCode,
      lat: record.lat,
      lng: record.lng,
      accuracy: record.accuracy,
      source: record.source,
      sharingEnabled: record.sharingEnabled,
      areaId: record.areaId,
      areaName: record.areaName,
      availabilityStatus: record.availabilityStatus,
      updatedAt: serverTimestamp(),
    });
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateDriverLocationAvailability(
  driverId: string,
  availabilityStatus: DriverRecord['availabilityStatus']
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  const ref = doc(db, 'driver_locations', driverId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        availabilityStatus,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking sync if driver has not published a location yet
  }
}

export async function fetchSharedDriverLocations(): Promise<DriverLocationRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return getCachedDriverLocationsList();
  }

  const path = 'driver_locations';
  try {
    const q = query(
      collection(db, path),
      where('sharingEnabled', '==', true),
      limit(150)
    );
    const snap = await getDocs(q);
    const list: DriverLocationRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        driverId: String(data.driverId ?? d.id),
        uid: String(data.uid ?? ''),
        driverCode: String(data.driverCode ?? ''),
        lat: Number(data.lat),
        lng: Number(data.lng),
        accuracy: Number(data.accuracy ?? 0),
        source: (data.source as LocationSource) ?? 'gps',
        sharingEnabled: Boolean(data.sharingEnabled),
        areaId: String(data.areaId ?? ''),
        areaName: String(data.areaName ?? ''),
        availabilityStatus:
          (data.availabilityStatus as DriverLocationRecord['availabilityStatus']) ?? 'available',
        updatedAt: parseTimestampToIso(data.updatedAt),
      };
    });
    await cacheDriverLocationsList(list);
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (error) {
    const cached = await getCachedDriverLocationsList();
    if (cached.length > 0) return cached;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeSharedDriverLocations(
  onData: (locations: DriverLocationRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedDriverLocationsList().then(onData).catch(() => {});
    return () => {};
  }

  const path = 'driver_locations';
  const q = query(collection(db, path), where('sharingEnabled', '==', true), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list: DriverLocationRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          driverId: String(data.driverId ?? d.id),
          uid: String(data.uid ?? ''),
          driverCode: String(data.driverCode ?? ''),
          lat: Number(data.lat),
          lng: Number(data.lng),
          accuracy: Number(data.accuracy ?? 0),
          source: (data.source as LocationSource) ?? 'gps',
          sharingEnabled: Boolean(data.sharingEnabled),
          areaId: String(data.areaId ?? ''),
          areaName: String(data.areaName ?? ''),
          availabilityStatus:
            (data.availabilityStatus as DriverLocationRecord['availabilityStatus']) ?? 'available',
          updatedAt: parseTimestampToIso(data.updatedAt),
        };
      });
      cacheDriverLocationsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedDriverLocationsList().then(onData).catch(() => {});
      if (onError) {
        onError(error);
      } else {
        console.warn('Firestore driver_locations listener warning:', error);
      }
    }
  );
}

export async function fetchRoutes(): Promise<TransitRoute[]> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedRoutesList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_ROUTES_CATALOG.map((r) => ({
      ...r,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }

  const path = 'routes';
  try {
    const q = query(collection(db, path), orderBy('name', 'asc'), limit(100));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as TransitRoute);
    if (list.length > 0) {
      await cacheRoutesList(list);
      return list;
    }
    return DEFAULT_ADEN_ROUTES_CATALOG.map((r) => ({
      ...r,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  } catch {
    const cached = await getCachedRoutesList();
    if (cached.length > 0) return cached;
    return DEFAULT_ADEN_ROUTES_CATALOG.map((r) => ({
      ...r,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }
}

export async function seedDefaultRoutes(actor: UserProfile): Promise<TransitRoute[]> {
  const batch = writeBatch(db);
  for (const r of DEFAULT_ADEN_ROUTES_CATALOG) {
    batch.set(doc(db, 'routes', r.id), {
      ...r,
      createdBy: actor.uid,
      updatedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'routes');
  }
  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'routes_seeded',
    targetType: 'route',
    targetId: 'aden_routes',
    previousValue: '',
    newValue: `تمت إضافة ${DEFAULT_ADEN_ROUTES_CATALOG.length} خطوط سير قياسية`,
  });
  return fetchRoutes();
}

export function estimateIndicativeFareYer(
  distanceKm: number | null,
  vehicleType: DriverRecord['vehicleType']
): number {
  const baseMap: Record<DriverRecord['vehicleType'], number> = {
    bus_micro: 400,
    bus_coaster: 400,
    van: 700,
    taxi: 1200,
  };
  const perKmMap: Record<DriverRecord['vehicleType'], number> = {
    bus_micro: 60,
    bus_coaster: 55,
    van: 120,
    taxi: 250,
  };
  const d = distanceKm && distanceKm > 0 ? distanceKm : 4;
  const raw = baseMap[vehicleType] + d * perKmMap[vehicleType];
  return Math.round(raw / 100) * 100;
}

export function rankDriversForPassenger(params: {
  drivers: DriverRecord[];
  locations: DriverLocationRecord[];
  passengerOriginPoint: LatLngPoint | null;
  originAreaId?: string;
  destAreaId?: string;
  routeDistanceKm: number | null;
}): RankedDriverMatch[] {
  const {
    drivers,
    locations,
    passengerOriginPoint,
    originAreaId,
    destAreaId,
    routeDistanceKm,
  } = params;

  const locMap = new Map<string, DriverLocationRecord>();
  locations.forEach((loc) => {
    locMap.set(loc.driverId, loc);
    if (loc.uid) locMap.set(loc.uid, loc);
  });

  const approvedActive = drivers.filter(
    (d) => isDriverPubliclyVisible(d) && shouldDriverBeVisibleToPassengers(d)
  );

  const ranked: RankedDriverMatch[] = approvedActive.map((driver) => {
    const rawLoc = locMap.get(driver.id) || locMap.get(driver.uid) || null;
    const validSharedLoc = rawLoc && rawLoc.sharingEnabled ? rawLoc : null;
    const freshness = evaluateDriverLocationFreshness(validSharedLoc);

    // Operational GPS distance ONLY — never compute from driver.address
    const distanceKm =
      validSharedLoc && passengerOriginPoint
        ? haversineDistanceKm(
            passengerOriginPoint.lat,
            passengerOriginPoint.lng,
            validSharedLoc.lat,
            validSharedLoc.lng
          )
        : null;

    const coversOrigin = Boolean(
      originAreaId &&
        (driver.areaId === originAreaId || driver.routeAreaIds.includes(originAreaId))
    );
    const coversDestination = Boolean(
      destAreaId &&
        (driver.areaId === destAreaId || driver.routeAreaIds.includes(destAreaId))
    );

    let score = 0;
    const reasons: string[] = [];

    // 1. Availability priority
    if (driver.availabilityStatus === 'available') {
      score += 45;
      reasons.push('متاح الآن');
    } else if (driver.availabilityStatus === 'busy') {
      score += 10;
      reasons.push('مشغول حالياً');
    } else {
      score -= 35;
    }

    // 2. Live / last-known GPS freshness
    if (freshness === 'live') {
      score += 25;
      reasons.push('موقع مباشر');
    } else if (freshness === 'last_known') {
      score += 10;
      reasons.push(`آخر موقع ${formatRelativeAgeArabic(validSharedLoc?.updatedAt)}`);
    }

    // 3. Route coverage for passenger request
    if (coversOrigin && coversDestination) {
      score += 40;
      reasons.push('يغطي الانطلاق والوجهة');
    } else if (coversDestination) {
      score += 28;
      reasons.push('يغطي وجهتك المطلوبة');
    } else if (coversOrigin) {
      score += 18;
      reasons.push('يعمل في منطقة انطلاقك');
    }

    // 4. Proximity score (0..30)
    if (distanceKm !== null) {
      const proximityBonus = Math.max(0, 30 - distanceKm * 3);
      score += proximityBonus;
      reasons.unshift(`يبعد ${distanceKm} كم`);
    }

    // 5. Rating bonus
    if (driver.ratingCount > 0) {
      score += driver.ratingAvg * 2;
    }

    return {
      driver,
      location: validSharedLoc,
      freshness,
      distanceKm,
      routeDistanceKm,
      coversOrigin,
      coversDestination,
      estimatedFareYer: estimateIndicativeFareYer(routeDistanceKm, driver.vehicleType),
      matchScore: Number(score.toFixed(1)),
      matchReasons: reasons,
    };
  });

  return ranked.sort((a, b) => b.matchScore - a.matchScore);
}
