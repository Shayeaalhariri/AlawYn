import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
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
import {
  cacheTripRequestsList,
  cacheTripsList,
  enqueueOfflineOperation,
  getCachedAppSettings,
  getCachedTripRequestsList,
  getCachedTripsList,
  setLastSyncTime,
} from '../lib/offlineDb';
import {
  HIDDEN_PRICE_LABEL_AR,
  SHOW_PRICES_PUBLICLY,
  type DriverRecord,
  type TripRecord,
  type TripRequestRecord,
  type TripStatus,
  type UserProfile,
} from '../types';
import { updateDriverLocationAvailability } from './busLocationService';
import { createAppNotification } from './notificationService';
import { normalizePhoneNumber, sanitizeString, writeAuditLog } from './userService';

async function isPublicPriceVisible(): Promise<boolean> {
  try {
    const cached = await getCachedAppSettings();
    return typeof cached?.showPricesPublicly === 'boolean'
      ? cached.showPricesPublicly
      : SHOW_PRICES_PUBLICLY;
  } catch {
    return SHOW_PRICES_PUBLICLY;
  }
}

function generateTripCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const c1 = letters.charAt(Math.floor(Math.random() * letters.length));
  const c2 = letters.charAt(Math.floor(Math.random() * letters.length));
  return `TR-${num}${c1}${c2}`;
}

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function sortByCreatedDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const tA = new Date(parseTimestampField(a.createdAt) || 0).getTime();
    const tB = new Date(parseTimestampField(b.createdAt) || 0).getTime();
    return tB - tA;
  });
}

function normalizeTripRequestDoc(raw: Record<string, unknown>, id: string): TripRequestRecord {
  return {
    ...(raw as unknown as TripRequestRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

function normalizeTripDoc(raw: Record<string, unknown>, id: string): TripRecord {
  return {
    ...(raw as unknown as TripRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export function subscribePassengerTripRequests(
  passengerUid: string,
  onData: (requests: TripRequestRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedTripRequestsList()
      .then((cached) =>
        onData(sortByCreatedDesc(cached.filter((r) => r.passengerUid === passengerUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trip_requests'),
    where('passengerUid', '==', passengerUid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByCreatedDesc(
        snap.docs.map((d) => normalizeTripRequestDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheTripRequestsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedTripRequestsList()
        .then((cached) =>
          onData(sortByCreatedDesc(cached.filter((r) => r.passengerUid === passengerUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeDriverTripRequests(
  driverUid: string,
  onData: (requests: TripRequestRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedTripRequestsList()
      .then((cached) =>
        onData(sortByCreatedDesc(cached.filter((r) => r.driverUid === driverUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trip_requests'),
    where('driverUid', '==', driverUid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByCreatedDesc(
        snap.docs.map((d) => normalizeTripRequestDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheTripRequestsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedTripRequestsList()
        .then((cached) =>
          onData(sortByCreatedDesc(cached.filter((r) => r.driverUid === driverUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribePassengerTrips(
  passengerUid: string,
  onData: (trips: TripRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedTripsList()
      .then((cached) =>
        onData(sortByCreatedDesc(cached.filter((t) => t.passengerUid === passengerUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trips'),
    where('passengerUid', '==', passengerUid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByCreatedDesc(
        snap.docs.map((d) => normalizeTripDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheTripsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedTripsList()
        .then((cached) =>
          onData(sortByCreatedDesc(cached.filter((t) => t.passengerUid === passengerUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeDriverTrips(
  driverUid: string,
  onData: (trips: TripRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedTripsList()
      .then((cached) =>
        onData(sortByCreatedDesc(cached.filter((t) => t.driverUid === driverUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(collection(db, 'trips'), where('driverUid', '==', driverUid), limit(80));
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByCreatedDesc(
        snap.docs.map((d) => normalizeTripDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheTripsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedTripsList()
        .then((cached) =>
          onData(sortByCreatedDesc(cached.filter((t) => t.driverUid === driverUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export async function fetchAllTripsForStaff(): Promise<TripRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return sortByCreatedDesc(await getCachedTripsList());
  }
  const path = 'trips';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(120));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => normalizeTripDoc(d.data() as Record<string, unknown>, d.id));
    await cacheTripsList(list);
    return list;
  } catch (error) {
    const cached = await getCachedTripsList();
    if (cached.length > 0) return sortByCreatedDesc(cached);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllTripRequestsForStaff(): Promise<TripRequestRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return sortByCreatedDesc(await getCachedTripRequestsList());
  }
  const path = 'trip_requests';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(120));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) =>
      normalizeTripRequestDoc(d.data() as Record<string, unknown>, d.id)
    );
    await cacheTripRequestsList(list);
    return list;
  } catch (error) {
    const cached = await getCachedTripRequestsList();
    if (cached.length > 0) return sortByCreatedDesc(cached);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CreateTripRequestInput {
  driver: DriverRecord;
  originAreaId: string;
  originAreaName: string;
  originLabel: string;
  originLat: number;
  originLng: number;
  destinationAreaId: string;
  destinationAreaName: string;
  destinationLabel: string;
  destinationLat: number;
  destinationLng: number;
  distanceKm: number;
  passengersCount: number;
  estimatedFareYer: number;
  pricingRuleId: string;
  pricingSource: 'official' | 'estimated';
  passengerNote: string;
}

export async function createTripRequest(
  passenger: UserProfile,
  input: CreateTripRequestInput
): Promise<TripRequestRecord> {
  if (input.driver.uid === passenger.uid) {
    throw new Error('لا يمكنك إرسال طلب مشوار إلى نفسك.');
  }

  const originLabel = sanitizeString(input.originLabel, 140);
  const destinationLabel = sanitizeString(input.destinationLabel, 140);
  if (originLabel.length < 2 || destinationLabel.length < 2) {
    throw new Error('يرجى تحديد نقطة الانطلاق والوجهة بدقة قبل إرسال الطلب.');
  }

  const passengersCount = Math.max(1, Math.min(50, Math.trunc(Number(input.passengersCount) || 1)));
  const distanceKm = Math.max(0, Math.min(300, Number(input.distanceKm.toFixed(2)) || 0));
  const estimatedFareYer = Math.max(0, Math.round(Number(input.estimatedFareYer) || 0));

  const id = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const passengerPhone = normalizePhoneNumber(passenger.phone || '');
  const driverPhone = normalizePhoneNumber(input.driver.phone || '');
  if (!passengerPhone || passengerPhone.length < 7) {
    throw new Error('يرجى تحديث رقم هاتفك في الملف الشخصي قبل إرسال طلب المشوار.');
  }
  if (!driverPhone || driverPhone.length < 7) {
    throw new Error('رقم هاتف السائق غير متوفر حالياً.');
  }

  const record: Omit<TripRequestRecord, 'createdAt' | 'updatedAt'> = {
    id,
    passengerUid: passenger.uid,
    passengerName: sanitizeString(passenger.fullName, 100),
    passengerPhone: sanitizeString(passengerPhone, 20),
    driverId: input.driver.id,
    driverUid: input.driver.uid,
    driverCode: sanitizeString(input.driver.driverCode, 24),
    driverName: sanitizeString(input.driver.fullName, 100),
    driverPhone: sanitizeString(driverPhone, 20),
    vehicleType: input.driver.vehicleType,
    plateNumber: sanitizeString(input.driver.plateNumber, 30),
    originAreaId: sanitizeString(input.originAreaId, 64),
    originAreaName: sanitizeString(input.originAreaName, 80),
    originLabel,
    originLat: Number(input.originLat.toFixed(6)),
    originLng: Number(input.originLng.toFixed(6)),
    destinationAreaId: sanitizeString(input.destinationAreaId, 64),
    destinationAreaName: sanitizeString(input.destinationAreaName, 80),
    destinationLabel,
    destinationLat: Number(input.destinationLat.toFixed(6)),
    destinationLng: Number(input.destinationLng.toFixed(6)),
    distanceKm,
    passengersCount,
    estimatedFareYer,
    proposedFareYer: estimatedFareYer,
    agreedFareYer: 0,
    pricingRuleId: sanitizeString(input.pricingRuleId, 128),
    pricingSource: input.pricingSource,
    passengerNote: sanitizeString(input.passengerNote, 300),
    driverResponseNote: '',
    status: 'pending_driver',
    acceptedAt: '',
    confirmedAt: '',
    rejectedReason: '',
    cancelledReason: '',
    tripId: '',
  };

  const nowIso = new Date().toISOString();
  const hydrated: TripRequestRecord = { ...record, createdAt: nowIso, updatedAt: nowIso };
  const prevCached = await getCachedTripRequestsList().catch(() => []);
  await cacheTripRequestsList([hydrated, ...prevCached.filter((r) => r.id !== hydrated.id)]).catch(
    () => {}
  );

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation({
      clientRequestId: id,
      type: 'create_trip_request',
      uid: passenger.uid,
      titleAr: `طلب مشوار: ${originLabel} ← ${destinationLabel}`,
      payload: { ...record },
    });
    return hydrated;
  }

  try {
    await setDoc(doc(db, 'trip_requests', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `trip_requests/${id}`);
  }

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_request_created',
    targetType: 'trip_request',
    targetId: id,
    previousValue: '',
    newValue: `${originLabel} ← ${destinationLabel} (${input.driver.driverCode} - ${estimatedFareYer} ر.ي)`,
  }).catch(() => {});

  await setLastSyncTime(nowIso);
  void createAppNotification({
    recipientUid: input.driver.uid,
    recipientRole: 'driver',
    senderUid: passenger.uid,
    senderName: passenger.fullName,
    type: 'trip_request_new',
    title: 'طلب مشوار جديد بانتظارك',
    body: `طلب ${passenger.fullName} مشواراً من ${originLabel} إلى ${destinationLabel} (${estimatedFareYer.toLocaleString('ar-YE')} ر.ي).`,
    targetSection: 'trips',
    targetEntityId: id,
  });
  return hydrated;
}

export async function driverAcceptTripRequest(
  driverUser: UserProfile,
  request: TripRequestRecord,
  proposedFareYer: number,
  responseNote: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب قبول الطلب اتصالاً بالإنترنت.');
  }
  const cleanFare = Math.max(0, Math.round(Number(proposedFareYer) || request.estimatedFareYer));
  const acceptedAt = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'trip_requests', request.id), {
      status: 'accepted_by_driver',
      proposedFareYer: cleanFare,
      driverResponseNote: sanitizeString(responseNote, 300),
      acceptedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trip_requests/${request.id}`);
  }

  await writeAuditLog({
    actorUid: driverUser.uid,
    actorName: driverUser.fullName,
    actorRole: driverUser.role,
    actionType: 'trip_request_accepted',
    targetType: 'trip_request',
    targetId: request.id,
    previousValue: 'pending_driver',
    newValue: `accepted_by_driver (${cleanFare} ر.ي)`,
  }).catch(() => {});

  const pricesPublic = await isPublicPriceVisible();
  void createAppNotification({
    recipientUid: request.passengerUid,
    recipientRole: 'passenger',
    senderUid: driverUser.uid,
    senderName: driverUser.fullName,
    type: 'trip_request_accepted',
    title: 'وافق السائق على طلب مشوارك',
    body: pricesPublic
      ? `وافق السائق ${request.driverName} (${request.driverCode}) بسعر مقترح ${cleanFare.toLocaleString('ar-YE')} ر.ي. يرجى التأكيد النهائي.`
      : `وافق السائق ${request.driverName} (${request.driverCode}) على طلب مشوارك (${HIDDEN_PRICE_LABEL_AR}). يرجى التأكيد النهائي.`,
    targetSection: 'trips',
    targetEntityId: request.id,
  });
}

export async function driverRejectTripRequest(
  driverUser: UserProfile,
  request: TripRequestRecord,
  reason: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب رفض الطلب اتصالاً بالإنترنت.');
  }
  const cleanReason = sanitizeString(reason, 300) || 'غير متاح على هذا المسار حالياً';
  try {
    await updateDoc(doc(db, 'trip_requests', request.id), {
      status: 'rejected_by_driver',
      rejectedReason: cleanReason,
      driverResponseNote: cleanReason,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trip_requests/${request.id}`);
  }

  await writeAuditLog({
    actorUid: driverUser.uid,
    actorName: driverUser.fullName,
    actorRole: driverUser.role,
    actionType: 'trip_request_rejected',
    targetType: 'trip_request',
    targetId: request.id,
    previousValue: request.status,
    newValue: `rejected_by_driver: ${cleanReason}`,
  }).catch(() => {});

  void createAppNotification({
    recipientUid: request.passengerUid,
    recipientRole: 'passenger',
    senderUid: driverUser.uid,
    senderName: driverUser.fullName,
    type: 'trip_request_rejected',
    title: 'تم رفض طلب المشوار',
    body: `اعتذر السائق ${request.driverName} عن الطلب: ${cleanReason}`,
    targetSection: 'trips',
    targetEntityId: request.id,
  });
}

export async function passengerCancelTripRequest(
  passenger: UserProfile,
  request: TripRequestRecord,
  reason: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إلغاء الطلب اتصالاً بالإنترنت.');
  }
  const cleanReason = sanitizeString(reason, 300) || 'تم الإلغاء من قِبل الراكب';
  try {
    await updateDoc(doc(db, 'trip_requests', request.id), {
      status: 'cancelled_by_passenger',
      cancelledReason: cleanReason,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trip_requests/${request.id}`);
  }

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_request_cancelled',
    targetType: 'trip_request',
    targetId: request.id,
    previousValue: request.status,
    newValue: `cancelled_by_passenger: ${cleanReason}`,
  }).catch(() => {});
}

/**
 * Step 2 of Mutual Confirmation:
 * Passenger confirms the driver-accepted request, atomically creating /trips/{tripId}
 * and marking /trip_requests/{requestId} as confirmed_by_passenger in a single batch.
 */
export async function passengerConfirmTripAndCreate(
  passenger: UserProfile,
  request: TripRequestRecord
): Promise<TripRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب التأكيد النهائي للمشوار اتصالاً بالإنترنت.');
  }
  if (request.status !== 'accepted_by_driver') {
    throw new Error('لا يمكن تأكيد المشوار قبل موافقة السائق على الطلب.');
  }

  const tripId = `trp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const tripCode = generateTripCode();
  const confirmedAt = new Date().toISOString();
  const rawFare =
    request.proposedFareYer > 0 ? request.proposedFareYer : request.estimatedFareYer;
  const finalFare = Math.max(0, Math.round(Number(rawFare) || 0));

  const resolvedPassengerPhone =
    normalizePhoneNumber(request.passengerPhone || passenger.phone || '') ||
    (request.passengerPhone || passenger.phone || '').trim().slice(0, 20);
  const resolvedDriverPhone =
    normalizePhoneNumber(request.driverPhone || '') || (request.driverPhone || '').trim().slice(0, 20);
  if (resolvedPassengerPhone.length < 7 || resolvedDriverPhone.length < 7) {
    throw new Error('بيانات أرقام الهاتف في الطلب غير مكتملة لتأكيد المشوار.');
  }

  const tripRecord: Omit<TripRecord, 'createdAt' | 'updatedAt'> = {
    id: tripId,
    tripCode,
    requestId: request.id,
    passengerUid: request.passengerUid || passenger.uid,
    passengerName: (request.passengerName || passenger.fullName || 'الراكب').trim().slice(0, 100) || 'الراكب',
    passengerPhone: resolvedPassengerPhone.slice(0, 20),
    driverId: request.driverId,
    driverUid: request.driverUid,
    driverCode: (request.driverCode || 'AW-DRV').trim().slice(0, 24) || 'AW-DRV',
    driverName: (request.driverName || 'السائق').trim().slice(0, 100) || 'السائق',
    driverPhone: resolvedDriverPhone.slice(0, 20),
    vehicleType: request.vehicleType || 'bus_micro',
    plateNumber: (request.plateNumber || '12345').trim().slice(0, 30) || '12345',
    originAreaId: (request.originAreaId || 'aden_general').trim().slice(0, 64) || 'aden_general',
    originAreaName: (request.originAreaName || 'عدن').trim().slice(0, 80) || 'عدن',
    originLabel: (request.originLabel || 'عدن').trim().slice(0, 140) || 'عدن',
    originLat: Number(request.originLat) || 12.79,
    originLng: Number(request.originLng) || 45.02,
    destinationAreaId: (request.destinationAreaId || 'aden_general').trim().slice(0, 64) || 'aden_general',
    destinationAreaName: (request.destinationAreaName || 'عدن').trim().slice(0, 80) || 'عدن',
    destinationLabel: (request.destinationLabel || 'عدن').trim().slice(0, 140) || 'عدن',
    destinationLat: Number(request.destinationLat) || 12.80,
    destinationLng: Number(request.destinationLng) || 45.03,
    distanceKm: Math.max(0, Math.min(300, Number(Number(request.distanceKm).toFixed(2)) || 0)),
    passengersCount: Math.max(1, Math.min(50, Math.round(Number(request.passengersCount) || 1))),
    fareYer: finalFare,
    pricingRuleId: (request.pricingRuleId || 'pricing_standard').trim().slice(0, 128) || 'pricing_standard',
    status: 'confirmed',
    startedAt: '',
    completedAt: '',
    cancelledBy: '',
    cancellationReason: '',
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'trip_requests', request.id), {
      status: 'confirmed_by_passenger',
      agreedFareYer: finalFare,
      confirmedAt,
      tripId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'trips', tripId), {
      ...tripRecord,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `trips/${tripId}`);
  }

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_confirmed',
    targetType: 'trip',
    targetId: tripId,
    previousValue: `request:${request.id}`,
    newValue: `${tripCode} — ${request.originLabel} ← ${request.destinationLabel} (${finalFare} ر.ي)`,
  }).catch(() => {});

  await setLastSyncTime(new Date().toISOString());
  void createAppNotification({
    recipientUid: request.driverUid,
    recipientRole: 'driver',
    senderUid: passenger.uid,
    senderName: passenger.fullName,
    type: 'trip_confirmed',
    title: `تم تأكيد المشوار ${tripCode}`,
    body: `أكّد الراكب ${passenger.fullName} المشوار من ${request.originLabel} إلى ${request.destinationLabel} بأجرة ${finalFare.toLocaleString('ar-YE')} ر.ي.`,
    targetSection: 'trips',
    targetEntityId: tripId,
  });
  return { ...tripRecord, createdAt: confirmedAt };
}

export async function updateTripLifecycle(
  actor: UserProfile,
  trip: TripRecord,
  nextStatus: Exclude<TripStatus, 'confirmed'>,
  cancellationReason = ''
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب تحديث حالة المشوار اتصالاً بالإنترنت.');
  }
  const nowIso = new Date().toISOString();
  const isDriver = actor.uid === trip.driverUid;
  const isPassenger = actor.uid === trip.passengerUid;

  try {
    const batch = writeBatch(db);
    const tripRef = doc(db, 'trips', trip.id);

    if (nextStatus === 'cancelled') {
      const cancelledBy: 'passenger' | 'driver' | 'admin' = isDriver
        ? 'driver'
        : isPassenger
        ? 'passenger'
        : 'admin';
      batch.update(tripRef, {
        status: 'cancelled',
        cancelledBy,
        cancellationReason: sanitizeString(cancellationReason, 300) || 'تم إلغاء المشوار',
        updatedAt: serverTimestamp(),
      });
      if (isDriver) {
        batch.update(doc(db, 'drivers', trip.driverId), {
          availabilityStatus: 'available',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      if (isDriver) {
        await updateDriverLocationAvailability(trip.driverId, 'available');
      }
    } else if (nextStatus === 'completed') {
      batch.update(tripRef, {
        status: 'completed',
        startedAt: trip.startedAt || nowIso,
        completedAt: nowIso,
        updatedAt: serverTimestamp(),
      });

      if (isDriver) {
        const drvSnap = await getDoc(doc(db, 'drivers', trip.driverId));
        if (drvSnap.exists()) {
          batch.update(doc(db, 'drivers', trip.driverId), {
            availabilityStatus: 'available',
            tripsCount: increment(1),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      if (isDriver) {
        await updateDriverLocationAvailability(trip.driverId, 'available');
      }
    } else {
      // driver_en_route or in_progress
      batch.update(tripRef, {
        status: nextStatus,
        startedAt: nextStatus === 'in_progress' ? trip.startedAt || nowIso : trip.startedAt,
        completedAt: trip.completedAt,
        updatedAt: serverTimestamp(),
      });
      if (isDriver) {
        batch.update(doc(db, 'drivers', trip.driverId), {
          availabilityStatus: 'busy',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      if (isDriver) {
        await updateDriverLocationAvailability(trip.driverId, 'busy');
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trips/${trip.id}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType:
      nextStatus === 'completed'
        ? 'trip_completed'
        : nextStatus === 'cancelled'
        ? 'trip_cancelled'
        : 'trip_status_updated',
    targetType: 'trip',
    targetId: trip.id,
    previousValue: trip.status,
    newValue: nextStatus,
  }).catch(() => {});

  const recipientUid = isDriver ? trip.passengerUid : trip.driverUid;
  const recipientRole = isDriver ? 'passenger' : 'driver';
  const notifMeta: Record<
    Exclude<TripStatus, 'confirmed'>,
    { type: 'trip_driver_en_route' | 'trip_started' | 'trip_completed' | 'trip_cancelled'; title: string; body: string }
  > = {
    driver_en_route: {
      type: 'trip_driver_en_route',
      title: `السائق في الطريق — ${trip.tripCode}`,
      body: `تحرك السائق ${trip.driverName} نحوك في ${trip.originLabel}.`,
    },
    in_progress: {
      type: 'trip_started',
      title: `انطلق المشوار — ${trip.tripCode}`,
      body: `بدأ مشوارك من ${trip.originLabel} إلى ${trip.destinationLabel}.`,
    },
    completed: {
      type: 'trip_completed',
      title: `اكتمل المشوار — ${trip.tripCode}`,
      body:
        recipientRole === 'passenger' && !(await isPublicPriceVisible())
          ? `تم إنهاء المشوار بنجاح (${HIDDEN_PRICE_LABEL_AR}). نتمنى لك رحلة سعيدة!`
          : `تم إنهاء المشوار بنجاح (${trip.fareYer.toLocaleString('ar-YE')} ر.ي). نتمنى لك رحلة سعيدة!`,
    },
    cancelled: {
      type: 'trip_cancelled',
      title: `تم إلغاء المشوار — ${trip.tripCode}`,
      body: `أُلغي المشوار من ${isDriver ? 'السائق' : 'الراكب'}: ${cancellationReason || 'دون سبب إضافي'}`,
    },
  };
  const meta = notifMeta[nextStatus];
  if (recipientUid) {
    void createAppNotification({
      recipientUid,
      recipientRole,
      senderUid: actor.uid,
      senderName: actor.fullName,
      type: meta.type,
      title: meta.title,
      body: meta.body,
      targetSection: 'trips',
      targetEntityId: trip.id,
    });
  }
}
