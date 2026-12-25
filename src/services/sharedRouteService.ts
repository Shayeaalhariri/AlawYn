import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { DriverRecord, UserProfile } from '../types';
import {
  ACTIVE_TRACKING_STATUSES,
  BOOKABLE_SHARED_ROUTE_STATUSES,
  type ClaimPassengerRequestInput,
  type CreateDriverRouteInput,
  type CreatePassengerRequestInput,
  type SharedRouteBookingRecord,
  type SharedRouteLatLng,
  type SharedRouteMessageRecord,
  type SharedRouteNotificationRecord,
  type SharedRouteRecord,
  type SharedRouteRoadEstimate,
  type SharedRouteSeatState,
  type SharedRouteStatus,
  type SharedRouteTrackingRecord,
  TERMINAL_SHARED_ROUTE_STATUSES,
} from '../types/sharedRoute';

const ROUTES_COLLECTION = 'shared_routes';
const NOTIFS_COLLECTION = 'shared_route_notifications';

export const ROAD_ESTIMATE_UNAVAILABLE_AR = 'التقدير غير متاح';

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .replace(/[<>]/g, '')
    .slice(0, maxLen);
}

function makeRouteId(prefix: 'req' | 'rte'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `sr_${prefix}_${Date.now()}_${rand}`;
}

function buildSeatMaps(
  seatCapacity: number,
  disabledSeatNumbers: number[]
): {
  seatStates: Record<string, SharedRouteSeatState>;
  bookableSeatsCount: number;
} {
  const disabledSet = new Set(
    disabledSeatNumbers
      .map((n) => Math.floor(Number(n)))
      .filter((n) => n >= 1 && n <= seatCapacity)
  );
  const seatStates: Record<string, SharedRouteSeatState> = {};
  let bookableSeatsCount = 0;

  for (let i = 1; i <= seatCapacity; i++) {
    const key = String(i);
    if (disabledSet.has(i)) {
      seatStates[key] = 'disabled';
    } else {
      seatStates[key] = 'available';
      bookableSeatsCount++;
    }
  }
  return { seatStates, bookableSeatsCount };
}

/**
 * Computes actual road distance & duration via OSRM public routing service.
 * Never fabricates fallback distances: if coordinates are absent, offline,
 * or routing fails, explicitly returns "التقدير غير متاح".
 */
export async function estimateRoadDistance(
  origin: SharedRouteLatLng | null,
  destination: SharedRouteLatLng | null
): Promise<SharedRouteRoadEstimate> {
  if (
    !origin ||
    !destination ||
    !Number.isFinite(origin.lat) ||
    !Number.isFinite(origin.lng) ||
    !Number.isFinite(destination.lat) ||
    !Number.isFinite(destination.lng) ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return {
      available: false,
      distanceKm: null,
      durationMin: null,
      labelAr: ROAD_ESTIMATE_UNAVAILABLE_AR,
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5500);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=false`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return {
        available: false,
        distanceKm: null,
        durationMin: null,
        labelAr: ROAD_ESTIMATE_UNAVAILABLE_AR,
      };
    }
    const json = (await res.json()) as {
      code?: string;
      routes?: { distance?: number; duration?: number }[];
    };
    const first = json.routes?.[0];
    if (
      json.code !== 'Ok' ||
      !first ||
      typeof first.distance !== 'number' ||
      !Number.isFinite(first.distance) ||
      typeof first.duration !== 'number' ||
      !Number.isFinite(first.duration)
    ) {
      return {
        available: false,
        distanceKm: null,
        durationMin: null,
        labelAr: ROAD_ESTIMATE_UNAVAILABLE_AR,
      };
    }

    const distanceKm = Math.max(0.1, Math.round((first.distance / 1000) * 10) / 10);
    const durationMin = Math.max(1, Math.round(first.duration / 60));
    return {
      available: true,
      distanceKm,
      durationMin,
      labelAr: `${distanceKm} كم · قرابة ${durationMin} دقيقة`,
    };
  } catch {
    return {
      available: false,
      distanceKm: null,
      durationMin: null,
      labelAr: ROAD_ESTIMATE_UNAVAILABLE_AR,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function haversineMeters(a: SharedRouteLatLng, b: SharedRouteLatLng): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatRoadEstimateAr(
  distanceKm: number | null | undefined,
  durationMin: number | null | undefined
): string {
  if (
    typeof distanceKm !== 'number' ||
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0
  ) {
    return ROAD_ESTIMATE_UNAVAILABLE_AR;
  }
  if (
    typeof durationMin === 'number' &&
    Number.isFinite(durationMin) &&
    durationMin > 0
  ) {
    return `${distanceKm} كم · قرابة ${durationMin} دقيقة`;
  }
  return `${distanceKm} كم`;
}

export function subscribeSharedRoutes(
  onData: (routes: SharedRouteRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, ROUTES_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        ...(d.data() as SharedRouteRecord),
        id: d.id,
      }));
      onData(items);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeRouteBookings(
  routeId: string,
  onData: (bookings: SharedRouteBookingRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!routeId || !auth.currentUser) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, ROUTES_COLLECTION, routeId, 'bookings'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as SharedRouteBookingRecord), id: d.id }))
        .sort((a, b) => a.seatNumber - b.seatNumber);
      onData(items);
    },
    (err) => onError?.(err)
  );
}

export function subscribeMyRouteBooking(
  routeId: string,
  passengerUid: string,
  onData: (booking: SharedRouteBookingRecord | null) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!routeId || !passengerUid || !auth.currentUser) {
    onData(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, ROUTES_COLLECTION, routeId, 'bookings', passengerUid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ ...(snap.data() as SharedRouteBookingRecord), id: snap.id });
    },
    (err) => onError?.(err)
  );
}

export function subscribeRouteMessages(
  routeId: string,
  canRead: boolean,
  onData: (messages: SharedRouteMessageRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!routeId || !canRead || !auth.currentUser) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, ROUTES_COLLECTION, routeId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(120)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          ...(d.data() as SharedRouteMessageRecord),
          id: d.id,
        }))
      );
    },
    (err) => onError?.(err)
  );
}

export function subscribeRouteTracking(
  routeId: string,
  onData: (tracking: SharedRouteTrackingRecord | null) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!routeId || !auth.currentUser) {
    onData(null);
    return () => {};
  }
  const q = query(collection(db, ROUTES_COLLECTION, routeId, 'tracking'), limit(1));
  return onSnapshot(
    q,
    (snap) => {
      const first = snap.docs[0];
      if (!first) {
        onData(null);
        return;
      }
      onData(first.data() as SharedRouteTrackingRecord);
    },
    (err) => onError?.(err)
  );
}

export function subscribeMySharedRouteNotifications(
  userUid: string,
  isAdmin: boolean,
  onData: (items: SharedRouteNotificationRecord[]) => void
): () => void {
  if (!userUid || !auth.currentUser) {
    onData([]);
    return () => {};
  }
  const q = isAdmin
    ? query(collection(db, NOTIFS_COLLECTION), orderBy('createdAt', 'desc'), limit(60))
    : query(
        collection(db, NOTIFS_COLLECTION),
        where('participantUids', 'array-contains', userUid),
        limit(60)
      );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          ...(d.data() as SharedRouteNotificationRecord),
          id: d.id,
        }))
        .sort((a, b) => {
          const ta =
            typeof (a.createdAt as { toMillis?: () => number })?.toMillis === 'function'
              ? (a.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          const tb =
            typeof (b.createdAt as { toMillis?: () => number })?.toMillis === 'function'
              ? (b.createdAt as { toMillis: () => number }).toMillis()
              : 0;
          return tb - ta;
        });
      onData(list);
    },
    () => {
      onData([]);
    }
  );
}

async function emitNotification(
  payload: Omit<SharedRouteNotificationRecord, 'id' | 'createdAt' | 'readByUids'>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    await addDoc(collection(db, NOTIFS_COLLECTION), {
      ...payload,
      readByUids: [],
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking notification log
  }
}

export async function createPassengerRouteRequest(
  user: UserProfile,
  input: CreatePassengerRequestInput
): Promise<SharedRouteRecord> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) {
    throw new Error('يرجى تسجيل الدخول سحابياً لإنشاء طلب على خط السير.');
  }
  const pickupPt =
    input.pickupLat !== null && input.pickupLng !== null
      ? { lat: input.pickupLat, lng: input.pickupLng }
      : null;
  const destPt =
    input.destLat !== null && input.destLng !== null
      ? { lat: input.destLat, lng: input.destLng }
      : null;
  const estimate = await estimateRoadDistance(pickupPt, destPt);

  const id = makeRouteId('req');
  const title =
    cleanStr(input.title, 120) ||
    `${cleanStr(input.originAreaName, 60)} ← ${cleanStr(input.destinationAreaName, 60)}`;
  const minSeats = Math.max(1, Math.min(30, Math.floor(Number(input.requestedMinSeats) || 2)));

  const record: Record<string, unknown> = {
    id,
    originMode: 'passenger_request',
    title,
    originAreaId: cleanStr(input.originAreaId, 64),
    originAreaName: cleanStr(input.originAreaName, 80),
    destinationAreaId: cleanStr(input.destinationAreaId, 64),
    destinationAreaName: cleanStr(input.destinationAreaName, 80),
    pickupPointName: cleanStr(input.pickupPointName, 140),
    pickupLat: pickupPt ? pickupPt.lat : null,
    pickupLng: pickupPt ? pickupPt.lng : null,
    destLat: destPt ? destPt.lat : null,
    destLng: destPt ? destPt.lng : null,
    waypointsSummary: cleanStr(input.waypointsSummary, 250),
    departureTime: cleanStr(input.departureTime, 40),
    roadDistanceKm: estimate.distanceKm,
    estimatedDurationMin: estimate.durationMin,
    pricePerSeatHint: null,
    currency: 'YER',
    notes: cleanStr(input.notes, 400),
    createdByUid: liveUid,
    createdByName: cleanStr(user.fullName || 'راكب', 100),
    driverId: '',
    driverUid: '',
    driverName: '',
    driverCode: '',
    vehicleLabel: '',
    plateNumber: '',
    seatCapacity: minSeats,
    minSeatsToDepart: minSeats,
    bookableSeatsCount: 0,
    bookedSeatsCount: 0,
    seatStates: {},
    seatHolders: {},
    seatHolderNames: {},
    participantUids: [liveUid],
    status: 'request_open',
    cancelReason: '',
    cancelledByUid: '',
    cancelledByRole: '',
    trackingEnabled: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, ROUTES_COLLECTION, id), record);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${ROUTES_COLLECTION}/${id}`);
  }

  return record as unknown as SharedRouteRecord;
}

export async function createDriverSharedRoute(
  user: UserProfile,
  driver: DriverRecord,
  input: CreateDriverRouteInput
): Promise<SharedRouteRecord> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) {
    throw new Error('يرجى تسجيل الدخول سحابياً لنشر خط السير.');
  }
  if (driver.approvalStatus !== 'approved') {
    throw new Error('نشر خط السير متاح فقط لأصحاب المركبات المعتمدة.');
  }

  const capacity = Math.max(1, Math.min(40, Math.floor(Number(input.seatCapacity) || driver.seatCapacity || 10)));
  const { seatStates, bookableSeatsCount } = buildSeatMaps(
    capacity,
    input.disabledSeatNumbers
  );
  if (bookableSeatsCount < 1) {
    throw new Error('يجب أن يتبقى مقعد واحد متاح للحجز على الأقل.');
  }
  const minSeats = Math.max(
    1,
    Math.min(bookableSeatsCount, Math.floor(Number(input.minSeatsToDepart) || 1))
  );

  const pickupPt =
    input.pickupLat !== null && input.pickupLng !== null
      ? { lat: input.pickupLat, lng: input.pickupLng }
      : null;
  const destPt =
    input.destLat !== null && input.destLng !== null
      ? { lat: input.destLat, lng: input.destLng }
      : null;
  const estimate = await estimateRoadDistance(pickupPt, destPt);

  const id = makeRouteId('rte');
  const title =
    cleanStr(input.title, 120) ||
    `${cleanStr(input.originAreaName, 60)} ← ${cleanStr(input.destinationAreaName, 60)}`;
  const priceHint =
    typeof input.pricePerSeatHint === 'number' &&
    Number.isFinite(input.pricePerSeatHint) &&
    input.pricePerSeatHint > 0
      ? Math.round(input.pricePerSeatHint)
      : null;

  const record: Record<string, unknown> = {
    id,
    originMode: 'driver_route',
    title,
    originAreaId: cleanStr(input.originAreaId, 64),
    originAreaName: cleanStr(input.originAreaName, 80),
    destinationAreaId: cleanStr(input.destinationAreaId, 64),
    destinationAreaName: cleanStr(input.destinationAreaName, 80),
    pickupPointName: cleanStr(input.pickupPointName, 140),
    pickupLat: pickupPt ? pickupPt.lat : null,
    pickupLng: pickupPt ? pickupPt.lng : null,
    destLat: destPt ? destPt.lat : null,
    destLng: destPt ? destPt.lng : null,
    waypointsSummary: cleanStr(input.waypointsSummary, 250),
    departureTime: cleanStr(input.departureTime, 40),
    roadDistanceKm: estimate.distanceKm,
    estimatedDurationMin: estimate.durationMin,
    pricePerSeatHint: priceHint,
    currency: cleanStr(input.currency || 'YER', 10),
    notes: cleanStr(input.notes, 400),
    createdByUid: liveUid,
    createdByName: cleanStr(driver.fullName || user.fullName || 'سائق', 100),
    driverId: driver.id,
    driverUid: liveUid,
    driverName: cleanStr(driver.fullName || user.fullName, 100),
    driverCode: cleanStr(driver.driverCode, 24),
    vehicleLabel: cleanStr(driver.vehicleModel || 'مركبة معتمدة', 80),
    plateNumber: cleanStr(driver.plateNumber, 30),
    seatCapacity: capacity,
    minSeatsToDepart: minSeats,
    bookableSeatsCount,
    bookedSeatsCount: 0,
    seatStates,
    seatHolders: {},
    seatHolderNames: {},
    participantUids: [liveUid],
    status: 'published',
    cancelReason: '',
    cancelledByUid: '',
    cancelledByRole: '',
    trackingEnabled: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, ROUTES_COLLECTION, id), record);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${ROUTES_COLLECTION}/${id}`);
  }

  return record as unknown as SharedRouteRecord;
}

export async function claimPassengerRequestAsDriver(
  user: UserProfile,
  driver: DriverRecord,
  route: SharedRouteRecord,
  input: ClaimPassengerRequestInput
): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً.');
  if (driver.approvalStatus !== 'approved') {
    throw new Error('تبنّي طلبات الخط متاح لأصحاب المركبات المعتمدة فقط.');
  }

  const capacity = Math.max(1, Math.min(40, Math.floor(Number(input.seatCapacity) || driver.seatCapacity || 10)));
  const { seatStates, bookableSeatsCount } = buildSeatMaps(
    capacity,
    input.disabledSeatNumbers
  );
  if (bookableSeatsCount < 1) {
    throw new Error('يجب أن يتبقى مقعد واحد متاح على الأقل.');
  }
  const minSeats = Math.max(
    1,
    Math.min(bookableSeatsCount, Math.floor(Number(input.minSeatsToDepart) || route.minSeatsToDepart || 1))
  );
  const priceHint =
    typeof input.pricePerSeatHint === 'number' &&
    Number.isFinite(input.pricePerSeatHint) &&
    input.pricePerSeatHint > 0
      ? Math.round(input.pricePerSeatHint)
      : null;

  const ref = doc(db, ROUTES_COLLECTION, route.id);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('الطلب غير موجود.');
      const cur = snap.data() as SharedRouteRecord;
      if (cur.status !== 'request_open' && cur.status !== 'awaiting_driver') {
        throw new Error('تم تبنّي هذا الطلب مسبقاً من سائق آخر.');
      }
      const nextParticipants = Array.from(
        new Set([...(cur.participantUids || []), liveUid])
      );
      tx.update(ref, {
        driverId: driver.id,
        driverUid: liveUid,
        driverName: cleanStr(driver.fullName || user.fullName, 100),
        driverCode: cleanStr(driver.driverCode, 24),
        vehicleLabel: cleanStr(driver.vehicleModel || 'مركبة معتمدة', 80),
        plateNumber: cleanStr(driver.plateNumber, 30),
        seatCapacity: capacity,
        minSeatsToDepart: minSeats,
        bookableSeatsCount,
        bookedSeatsCount: 0,
        seatStates,
        seatHolders: {},
        seatHolderNames: {},
        pricePerSeatHint: priceHint,
        currency: cleanStr(input.currency || 'YER', 10),
        participantUids: nextParticipants,
        status: 'published',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `${ROUTES_COLLECTION}/${route.id}`);
  }

  await emitNotification({
    routeId: route.id,
    routeTitle: route.title,
    scope: 'individual',
    recipientUid: route.createdByUid,
    participantUids: [route.createdByUid, liveUid],
    type: 'driver_claimed_request',
    title: 'تم قبول طلبك على خط السير',
    body: `قبل السائق ${driver.fullName} (${driver.plateNumber}) طلبك "${route.title}". يمكنك الآن اختيار مقعدك وحجزه.`,
    createdByUid: liveUid,
  });
}

function computeStatusAfterSeatCount(
  currentStatus: SharedRouteStatus,
  bookedCount: number,
  bookableCount: number,
  minSeats: number
): SharedRouteStatus {
  if (
    currentStatus === 'ready_to_depart' ||
    currentStatus === 'approaching_pickup' ||
    currentStatus === 'boarding' ||
    currentStatus === 'in_transit' ||
    currentStatus === 'completed' ||
    currentStatus === 'cancelled'
  ) {
    return currentStatus;
  }
  if (bookedCount <= 0) return 'published';
  if (bookedCount >= bookableCount) return 'full';
  if (bookedCount >= minSeats) return 'minimum_reached';
  return 'collecting_passengers';
}

/**
 * Atomic seat booking via Firestore runTransaction.
 * Guarantees:
 * - No double-booking of the same seat under concurrent clicks
 * - No duplicate active booking by the same passenger on the same route
 * - Never exceeds bookable seat capacity
 */
export async function bookSeatAtomically(params: {
  routeId: string;
  seatNumber: number;
  user: UserProfile;
  pickupNote?: string;
}): Promise<{ seatNumber: number; newStatus: SharedRouteStatus; reachedMinimum: boolean }> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) {
    throw new Error('يرجى تسجيل الدخول سحابياً لحجز المقعد.');
  }

  const routeRef = doc(db, ROUTES_COLLECTION, params.routeId);
  const bookingRef = doc(db, ROUTES_COLLECTION, params.routeId, 'bookings', liveUid);
  const seatKey = String(Math.floor(params.seatNumber));

  let result: {
    seatNumber: number;
    newStatus: SharedRouteStatus;
    reachedMinimum: boolean;
    driverUid: string;
    routeTitle: string;
    participants: string[];
  } | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const routeSnap = await tx.get(routeRef);
      if (!routeSnap.exists()) {
        throw new Error('الرحلة غير موجودة أو تم حذفها.');
      }
      const route = routeSnap.data() as SharedRouteRecord;
      const existingBookingSnap = await tx.get(bookingRef);

      if (!BOOKABLE_SHARED_ROUTE_STATUSES.includes(route.status)) {
        throw new Error('الحجز غير متاح لهذه الرحلة في حالتها الحالية.');
      }

      if (route.driverUid && route.driverUid === liveUid) {
        throw new Error('لا يمكن لسائق الرحلة حجز مقعد ركاب في مركبته.');
      }

      const seatNum = Math.floor(params.seatNumber);
      if (seatNum < 1 || seatNum > route.seatCapacity) {
        throw new Error('رقم المقعد غير صالح.');
      }

      const seatStates = { ...(route.seatStates || {}) };
      const seatHolders = { ...(route.seatHolders || {}) };
      const seatHolderNames = { ...(route.seatHolderNames || {}) };

      if (seatStates[seatKey] === 'disabled') {
        throw new Error('هذا المقعد معطّل من قِبل السائق ولا يمكن حجزه.');
      }
      if (seatStates[seatKey] === 'booked') {
        throw new Error('تم حجز هذا المقعد للتو من راكب آخر. اختر مقعداً أخضر متاحاً.');
      }

      if (
        existingBookingSnap.exists() &&
        (existingBookingSnap.data() as SharedRouteBookingRecord).status === 'confirmed'
      ) {
        throw new Error('لديك حجز مقعد مؤكّد مسبقاً في هذه الرحلة.');
      }
      if (Object.values(seatHolders).includes(liveUid)) {
        throw new Error('لديك مقعد محجوز بالفعل في هذه الرحلة.');
      }

      const currentBooked = Number(route.bookedSeatsCount || 0);
      if (currentBooked >= route.bookableSeatsCount) {
        throw new Error('اكتملت جميع المقاعد المتاحة في هذه الرحلة.');
      }

      seatStates[seatKey] = 'booked';
      seatHolders[seatKey] = liveUid;
      seatHolderNames[seatKey] = cleanStr(params.user.fullName || 'راكب', 100);

      const nextBooked = currentBooked + 1;
      const nextStatus = computeStatusAfterSeatCount(
        route.status,
        nextBooked,
        route.bookableSeatsCount,
        route.minSeatsToDepart
      );
      const nextParticipants = Array.from(
        new Set([...(route.participantUids || []), liveUid])
      );

      tx.update(routeRef, {
        seatStates,
        seatHolders,
        seatHolderNames,
        bookedSeatsCount: nextBooked,
        participantUids: nextParticipants,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      tx.set(bookingRef, {
        id: liveUid,
        routeId: params.routeId,
        passengerUid: liveUid,
        passengerName: cleanStr(params.user.fullName || 'راكب', 100),
        passengerPhone: cleanStr(params.user.phone || '', 20),
        seatNumber: seatNum,
        pickupNote: cleanStr(params.pickupNote || '', 200),
        status: 'confirmed',
        cancelReason: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      result = {
        seatNumber: seatNum,
        newStatus: nextStatus,
        reachedMinimum:
          route.status !== 'minimum_reached' && nextStatus === 'minimum_reached',
        driverUid: route.driverUid,
        routeTitle: route.title,
        participants: nextParticipants,
      };
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `${ROUTES_COLLECTION}/${params.routeId}`
      );
    }
    throw error;
  }

  if (result) {
    const finalRes = result as {
      seatNumber: number;
      newStatus: SharedRouteStatus;
      reachedMinimum: boolean;
      driverUid: string;
      routeTitle: string;
      participants: string[];
    };
    if (finalRes.driverUid) {
      await emitNotification({
        routeId: params.routeId,
        routeTitle: finalRes.routeTitle,
        scope: 'individual',
        recipientUid: finalRes.driverUid,
        participantUids: [finalRes.driverUid, liveUid],
        type: 'booking_confirmed',
        title: `حجز مقعد جديد (#${finalRes.seatNumber})`,
        body: `حجز ${params.user.fullName || 'راكب'} المقعد رقم ${finalRes.seatNumber} في رحلة "${finalRes.routeTitle}".`,
        createdByUid: liveUid,
      });
    }
    if (finalRes.reachedMinimum) {
      await emitNotification({
        routeId: params.routeId,
        routeTitle: finalRes.routeTitle,
        scope: 'group',
        recipientUid: 'all_participants',
        participantUids: finalRes.participants,
        type: 'minimum_reached',
        title: 'اكتمل الحد الأدنى للانطلاق',
        body: `وصل عدد الحجوزات في "${finalRes.routeTitle}" إلى الحد الأدنى المطلوب للانطلاق.`,
        createdByUid: liveUid,
      });
    }
    return {
      seatNumber: finalRes.seatNumber,
      newStatus: finalRes.newStatus,
      reachedMinimum: finalRes.reachedMinimum,
    };
  }

  throw new Error('تعذر إتمام حجز المقعد.');
}

/**
 * Passenger cancels their own seat: frees seat immediately inside a transaction
 * and notifies the driver.
 */
export async function cancelPassengerBookingAtomically(params: {
  routeId: string;
  user: UserProfile;
  reason?: string;
}): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً.');

  const routeRef = doc(db, ROUTES_COLLECTION, params.routeId);
  const bookingRef = doc(db, ROUTES_COLLECTION, params.routeId, 'bookings', liveUid);

  let driverUid = '';
  let routeTitle = '';
  let freedSeat = 0;

  try {
    await runTransaction(db, async (tx) => {
      const routeSnap = await tx.get(routeRef);
      const bookingSnap = await tx.get(bookingRef);
      if (!routeSnap.exists() || !bookingSnap.exists()) {
        throw new Error('لم يتم العثور على حجز نشط لإلغائه.');
      }
      const route = routeSnap.data() as SharedRouteRecord;
      const booking = bookingSnap.data() as SharedRouteBookingRecord;

      if (TERMINAL_SHARED_ROUTE_STATUSES.includes(route.status)) {
        throw new Error('الرحلة منتهية أو ملغاة بالفعل.');
      }
      if (booking.status !== 'confirmed') {
        throw new Error('هذا الحجز ملغى مسبقاً.');
      }

      const seatKey = String(booking.seatNumber);
      const seatStates = { ...(route.seatStates || {}) };
      const seatHolders = { ...(route.seatHolders || {}) };
      const seatHolderNames = { ...(route.seatHolderNames || {}) };

      if (seatHolders[seatKey] === liveUid) {
        seatStates[seatKey] = 'available';
        delete seatHolders[seatKey];
        delete seatHolderNames[seatKey];
      }

      const nextBooked = Math.max(0, Number(route.bookedSeatsCount || 0) - 1);
      const nextStatus = computeStatusAfterSeatCount(
        route.status,
        nextBooked,
        route.bookableSeatsCount,
        route.minSeatsToDepart
      );
      const nextParticipants = (route.participantUids || []).filter(
        (uid) => uid !== liveUid || uid === route.driverUid
      );

      tx.update(routeRef, {
        seatStates,
        seatHolders,
        seatHolderNames,
        bookedSeatsCount: nextBooked,
        participantUids: nextParticipants,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      tx.update(bookingRef, {
        status: 'cancelled_by_passenger',
        cancelReason: cleanStr(params.reason || 'إلغاء من الراكب', 250),
        updatedAt: serverTimestamp(),
      });

      driverUid = route.driverUid;
      routeTitle = route.title;
      freedSeat = booking.seatNumber;
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `${ROUTES_COLLECTION}/${params.routeId}`
      );
    }
    throw error;
  }

  if (driverUid) {
    await emitNotification({
      routeId: params.routeId,
      routeTitle,
      scope: 'individual',
      recipientUid: driverUid,
      participantUids: [driverUid, liveUid],
      type: 'booking_cancelled_by_passenger',
      title: `إلغاء حجز المقعد (#${freedSeat})`,
      body: `ألغى ${params.user.fullName || 'راكب'} حجزه للمقعد ${freedSeat} وأصبح متاحاً الآن${params.reason ? ` (${params.reason})` : ''}.`,
      createdByUid: liveUid,
    });
  }
}

/**
 * Driver or super_admin cancels the entire route:
 * - Requires a non-empty cancellation reason
 * - Cancels all confirmed passenger bookings
 * - Disables live location sharing
 * - Sends BOTH a group notification and individual notifications for each booked passenger
 */
export async function cancelRouteWithReason(params: {
  route: SharedRouteRecord;
  actor: UserProfile;
  reason: string;
}): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً.');

  const cleanReason = cleanStr(params.reason, 300);
  if (cleanReason.length < 3) {
    throw new Error('يرجى كتابة سبب واضح لإلغاء الرحلة (3 أحرف على الأقل).');
  }

  const isAdmin = params.actor.role === 'super_admin';
  const bookingsSnap = await getDocs(
    collection(db, ROUTES_COLLECTION, params.route.id, 'bookings')
  );
  const confirmedBookings = bookingsSnap.docs
    .map((d) => ({ ...(d.data() as SharedRouteBookingRecord), id: d.id }))
    .filter((b) => b.status === 'confirmed');

  const batch = writeBatch(db);
  const routeRef = doc(db, ROUTES_COLLECTION, params.route.id);

  batch.update(routeRef, {
    status: 'cancelled',
    cancelReason: cleanReason,
    cancelledByUid: liveUid,
    cancelledByRole: isAdmin ? 'super_admin' : 'driver',
    trackingEnabled: false,
    updatedAt: serverTimestamp(),
  });

  const bookingStatus = isAdmin ? 'cancelled_by_admin' : 'cancelled_by_driver';
  for (const bk of confirmedBookings) {
    batch.update(
      doc(db, ROUTES_COLLECTION, params.route.id, 'bookings', bk.id),
      {
        status: bookingStatus,
        cancelReason: cleanReason,
        updatedAt: serverTimestamp(),
      }
    );
  }

  if (params.route.driverUid) {
    batch.set(
      doc(db, ROUTES_COLLECTION, params.route.id, 'tracking', params.route.driverUid),
      {
        driverUid: params.route.driverUid,
        routeId: params.route.id,
        lat: params.route.pickupLat ?? 12.7855,
        lng: params.route.pickupLng ?? 45.0187,
        accuracy: 0,
        sharingEnabled: false,
        phase: 'stopped',
        distanceToTargetMeters: null,
        updatedAt: serverTimestamp(),
      }
    );
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${ROUTES_COLLECTION}/${params.route.id}`
    );
  }

  const participants = Array.from(
    new Set([
      ...(params.route.participantUids || []),
      ...confirmedBookings.map((b) => b.passengerUid),
    ])
  );
  const notifType = isAdmin ? 'route_cancelled_by_admin' : 'route_cancelled_by_driver';

  // 1) Group notification
  await emitNotification({
    routeId: params.route.id,
    routeTitle: params.route.title,
    scope: 'group',
    recipientUid: 'all_participants',
    participantUids: participants,
    type: notifType,
    title: `إلغاء جماعي للرحلة: ${params.route.title}`,
    body: `تم إلغاء الرحلة بواسطة ${isAdmin ? 'الإدارة' : 'السائق'}. السبب: ${cleanReason}`,
    createdByUid: liveUid,
  });

  // 2) Individual notifications for every booked passenger
  for (const bk of confirmedBookings) {
    await emitNotification({
      routeId: params.route.id,
      routeTitle: params.route.title,
      scope: 'individual',
      recipientUid: bk.passengerUid,
      participantUids: [bk.passengerUid, liveUid],
      type: notifType,
      title: `تم إلغاء حجز مقعدك (#${bk.seatNumber})`,
      body: `أُلغيت رحلة "${params.route.title}". السبب: ${cleanReason}. لم يتم نقل حجزك تلقائياً إلى أي رحلة أخرى.`,
      createdByUid: liveUid,
    });
  }
}

export async function updateSharedRouteStatus(params: {
  route: SharedRouteRecord;
  nextStatus: SharedRouteStatus;
  actor: UserProfile;
}): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً.');

  const isTerminal = TERMINAL_SHARED_ROUTE_STATUSES.includes(params.nextStatus);
  const routeRef = doc(db, ROUTES_COLLECTION, params.route.id);

  try {
    await updateDoc(routeRef, {
      status: params.nextStatus,
      ...(isTerminal ? { trackingEnabled: false } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `${ROUTES_COLLECTION}/${params.route.id}`
    );
  }

  // Auto-stop live GPS sharing when completed
  if (isTerminal && params.route.driverUid) {
    await updateDoc(
      doc(db, ROUTES_COLLECTION, params.route.id, 'tracking', params.route.driverUid),
      {
        sharingEnabled: false,
        phase: 'stopped',
        updatedAt: serverTimestamp(),
      }
    ).catch(() => {});
  }

  if (
    params.nextStatus === 'approaching_pickup' ||
    params.nextStatus === 'boarding' ||
    params.nextStatus === 'in_transit' ||
    params.nextStatus === 'completed'
  ) {
    await emitNotification({
      routeId: params.route.id,
      routeTitle: params.route.title,
      scope: 'group',
      recipientUid: 'all_participants',
      participantUids: params.route.participantUids || [liveUid],
      type:
        params.nextStatus === 'approaching_pickup'
          ? 'approaching_pickup'
          : 'status_updated',
      title: `تحديث حالة الرحلة: ${params.route.title}`,
      body:
        params.nextStatus === 'approaching_pickup'
          ? 'السائق في طريقه الآن إلى نقطة التجمع.'
          : params.nextStatus === 'boarding'
          ? 'وصل السائق إلى نقطة التجمع — جارٍ صعود الركاب.'
          : params.nextStatus === 'in_transit'
          ? 'بدأت الرحلة الآن على خط السير.'
          : 'انتهت الرحلة بنجاح وتم إيقاف مشاركة الموقع تلقائياً.',
      createdByUid: liveUid,
    });
  }
}

export async function toggleSeatDisabledByDriver(
  route: SharedRouteRecord,
  seatNumber: number
): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً.');
  const key = String(Math.floor(seatNumber));
  const routeRef = doc(db, ROUTES_COLLECTION, route.id);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(routeRef);
    if (!snap.exists()) throw new Error('الرحلة غير موجودة.');
    const cur = snap.data() as SharedRouteRecord;
    const seatStates = { ...(cur.seatStates || {}) };
    if (seatStates[key] === 'booked') {
      throw new Error('لا يمكن تعطيل مقعد محجوز بالفعل.');
    }
    const nextState: SharedRouteSeatState =
      seatStates[key] === 'disabled' ? 'available' : 'disabled';
    seatStates[key] = nextState;

    const bookableSeatsCount = Object.values(seatStates).filter(
      (s) => s !== 'disabled'
    ).length;
    if (bookableSeatsCount < 1) {
      throw new Error('يجب أن يتبقى مقعد واحد قابل للحجز على الأقل.');
    }

    const nextMin = Math.min(cur.minSeatsToDepart, bookableSeatsCount);
    tx.update(routeRef, {
      seatStates,
      bookableSeatsCount,
      minSeatsToDepart: nextMin,
      status: computeStatusAfterSeatCount(
        cur.status,
        cur.bookedSeatsCount,
        bookableSeatsCount,
        nextMin
      ),
      updatedAt: serverTimestamp(),
    });
  });
}

export async function sendSharedRouteMessage(params: {
  route: SharedRouteRecord;
  sender: UserProfile;
  text: string;
}): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid) throw new Error('يرجى تسجيل الدخول سحابياً لإرسال رسالة.');

  const cleanText = cleanStr(params.text, 600);
  if (!cleanText) return;

  const senderRole =
    params.sender.role === 'super_admin'
      ? 'admin'
      : params.route.driverUid === liveUid
      ? 'driver'
      : 'passenger';

  try {
    await addDoc(collection(db, ROUTES_COLLECTION, params.route.id, 'messages'), {
      routeId: params.route.id,
      senderUid: liveUid,
      senderName: cleanStr(params.sender.fullName || 'مستخدم', 100),
      senderRole,
      text: cleanText,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `${ROUTES_COLLECTION}/${params.route.id}/messages`
    );
  }
}

export async function publishDriverRouteLocation(params: {
  route: SharedRouteRecord;
  lat: number;
  lng: number;
  accuracy: number;
  sharingEnabled: boolean;
}): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid || params.route.driverUid !== liveUid) return;

  const isTerminal = TERMINAL_SHARED_ROUTE_STATUSES.includes(params.route.status);
  const safeSharing = !isTerminal && params.sharingEnabled;

  let distanceToTargetMeters: number | null = null;
  if (
    params.route.pickupLat !== null &&
    params.route.pickupLng !== null &&
    (params.route.status === 'approaching_pickup' ||
      params.route.status === 'boarding' ||
      params.route.status === 'ready_to_depart')
  ) {
    distanceToTargetMeters = Math.round(
      haversineMeters(
        { lat: params.lat, lng: params.lng },
        { lat: params.route.pickupLat, lng: params.route.pickupLng }
      )
    );
  } else if (
    params.route.destLat !== null &&
    params.route.destLng !== null &&
    params.route.status === 'in_transit'
  ) {
    distanceToTargetMeters = Math.round(
      haversineMeters(
        { lat: params.lat, lng: params.lng },
        { lat: params.route.destLat, lng: params.route.destLng }
      )
    );
  }

  const phase: SharedRouteTrackingRecord['phase'] = !safeSharing
    ? 'stopped'
    : params.route.status === 'in_transit'
    ? 'in_transit'
    : params.route.status === 'boarding'
    ? 'boarding'
    : 'approaching_pickup';

  await setDoc(
    doc(db, ROUTES_COLLECTION, params.route.id, 'tracking', liveUid),
    {
      driverUid: liveUid,
      routeId: params.route.id,
      lat: params.lat,
      lng: params.lng,
      accuracy: Math.max(0, Math.min(50000, Math.round(params.accuracy || 0))),
      sharingEnabled: safeSharing,
      phase,
      distanceToTargetMeters,
      updatedAt: serverTimestamp(),
    }
  );

  if (params.route.trackingEnabled !== safeSharing) {
    await updateDoc(doc(db, ROUTES_COLLECTION, params.route.id), {
      trackingEnabled: safeSharing,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function markSharedRouteNotificationRead(
  notificationId: string
): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid || !notificationId) return;
  await updateDoc(doc(db, NOTIFS_COLLECTION, notificationId), {
    readByUids: arrayUnion(liveUid),
  }).catch(() => {});
}

export async function removeParticipantFromRouteNotification(
  notificationId: string
): Promise<void> {
  const liveUid = auth.currentUser?.uid;
  if (!liveUid || !notificationId) return;
  await updateDoc(doc(db, NOTIFS_COLLECTION, notificationId), {
    participantUids: arrayRemove(liveUid),
  }).catch(() => {});
}

export function canTrackRouteNow(route: SharedRouteRecord): boolean {
  return ACTIVE_TRACKING_STATUSES.includes(route.status);
}
