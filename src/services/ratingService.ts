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
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheRatingsList,
  enqueueOfflineOperation,
  getCachedRatingsList,
  setLastSyncTime,
} from '../lib/offlineDb';
import type { TripRatingRecord, TripRecord, UserProfile } from '../types';
import { createAppNotification } from './notificationService';
import { sanitizeString, writeAuditLog } from './userService';

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function sortRatingsDesc(items: TripRatingRecord[]): TripRatingRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(parseTimestampField(a.createdAt) || 0).getTime();
    const tB = new Date(parseTimestampField(b.createdAt) || 0).getTime();
    return tB - tA;
  });
}

function normalizeRatingDoc(raw: Record<string, unknown>, id: string): TripRatingRecord {
  return {
    ...(raw as unknown as TripRatingRecord),
    id: String(raw.id ?? id),
    driverStars: Number(raw.driverStars ?? 5),
    appStars: Number(raw.appStars ?? 5),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export function subscribeMySubmittedRatings(
  passengerUid: string,
  onData: (ratings: TripRatingRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedRatingsList()
      .then((cached) =>
        onData(sortRatingsDesc(cached.filter((r) => r.passengerUid === passengerUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'ratings'),
    where('passengerUid', '==', passengerUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortRatingsDesc(
        snap.docs.map((d) => normalizeRatingDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheRatingsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedRatingsList()
        .then((cached) =>
          onData(sortRatingsDesc(cached.filter((r) => r.passengerUid === passengerUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeDriverRatings(
  driverUid: string,
  onData: (ratings: TripRatingRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedRatingsList()
      .then((cached) =>
        onData(sortRatingsDesc(cached.filter((r) => r.driverUid === driverUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'ratings'),
    where('driverUid', '==', driverUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortRatingsDesc(
        snap.docs.map((d) => normalizeRatingDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheRatingsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedRatingsList()
        .then((cached) =>
          onData(sortRatingsDesc(cached.filter((r) => r.driverUid === driverUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export async function fetchAllRatingsForStaff(): Promise<TripRatingRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return sortRatingsDesc(await getCachedRatingsList());
  }
  const path = 'ratings';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) =>
      normalizeRatingDoc(d.data() as Record<string, unknown>, d.id)
    );
    await cacheRatingsList(list);
    return list;
  } catch (error) {
    const cached = await getCachedRatingsList();
    if (cached.length > 0) return sortRatingsDesc(cached);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface SubmitTripRatingInput {
  driverStars: number;
  appStars: number;
  comment: string;
  appComment: string;
}

export async function submitTripRating(
  passenger: UserProfile,
  trip: TripRecord,
  input: SubmitTripRatingInput
): Promise<TripRatingRecord> {
  if (trip.passengerUid !== passenger.uid) {
    throw new Error('يمكن للراكب صاحب المشوار فقط إرسال التقييم.');
  }
  if (trip.status !== 'completed') {
    throw new Error('لا يمكن تقييم المشوار قبل اكتماله رسمياً.');
  }

  const driverStars = Math.max(1, Math.min(5, Math.round(Number(input.driverStars) || 5)));
  const appStars = Math.max(1, Math.min(5, Math.round(Number(input.appStars) || 5)));
  const comment = sanitizeString(input.comment || '', 400);
  const appComment = sanitizeString(input.appComment || '', 400);

  const record: Omit<TripRatingRecord, 'createdAt' | 'updatedAt'> = {
    id: trip.id,
    tripId: trip.id,
    tripCode: sanitizeString(trip.tripCode, 32),
    passengerUid: passenger.uid,
    passengerName: sanitizeString(passenger.fullName, 100) || 'راكب',
    driverId: trip.driverId,
    driverUid: trip.driverUid,
    driverCode: sanitizeString(trip.driverCode, 24),
    driverName: sanitizeString(trip.driverName, 100),
    originAreaId: sanitizeString(trip.originAreaId, 64),
    originAreaName: sanitizeString(trip.originAreaName, 80),
    destinationAreaId: sanitizeString(trip.destinationAreaId, 64),
    destinationAreaName: sanitizeString(trip.destinationAreaName, 80),
    driverStars,
    appStars,
    comment,
    appComment,
  };

  const nowIso = new Date().toISOString();
  const hydrated: TripRatingRecord = { ...record, createdAt: nowIso, updatedAt: nowIso };
  const existingCached = await getCachedRatingsList().catch(() => []);

  if (!navigator.onLine || !auth.currentUser) {
    if (existingCached.some((r) => r.id === trip.id || r.tripId === trip.id)) {
      throw new Error('تم تقييم هذا المشوار مسبقاً ولا يمكن تكرار التقييم.');
    }
    await cacheRatingsList([hydrated, ...existingCached.filter((r) => r.id !== hydrated.id)]).catch(
      () => {}
    );
    await enqueueOfflineOperation(
      {
        clientRequestId: `rating_${trip.id}`,
        type: 'submit_trip_rating',
        uid: passenger.uid,
        titleAr: `تقييم مشوار ${trip.tripCode} (${driverStars}/5)`,
        payload: { ...record },
      },
      { replaceExisting: true }
    );
    return hydrated;
  }

  const ratingRef = doc(db, 'ratings', trip.id);
  const existingRatingSnap = await getDoc(ratingRef);
  if (existingRatingSnap.exists()) {
    throw new Error('تم تقييم هذا المشوار مسبقاً ولا يمكن تكرار التقييم.');
  }

  const driverRef = doc(db, 'drivers', trip.driverId);
  const driverSnap = await getDoc(driverRef);
  if (!driverSnap.exists()) {
    throw new Error('تعذر العثور على ملف السائق لتحديث التقييم.');
  }

  const driverData = driverSnap.data();
  const prevCount = Math.max(0, Math.trunc(Number(driverData.ratingCount ?? 0)));
  const prevAvg = Math.max(0, Math.min(5, Number(driverData.ratingAvg ?? 0)));
  const nextCount = prevCount + 1;
  const nextAvg = Number(((prevAvg * prevCount + driverStars) / nextCount).toFixed(2));

  try {
    const batch = writeBatch(db);
    batch.set(ratingRef, {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(driverRef, {
      ratingAvg: nextAvg,
      ratingCount: nextCount,
      lastRatedTripId: trip.id,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ratings/${trip.id}`);
  }

  await cacheRatingsList([hydrated, ...existingCached.filter((r) => r.id !== hydrated.id)]).catch(
    () => {}
  );
  await setLastSyncTime(nowIso).catch(() => {});

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_rated',
    targetType: 'rating',
    targetId: trip.id,
    previousValue: '',
    newValue: `${trip.tripCode}: سائق ${driverStars}/5، تطبيق ${appStars}/5 (${trip.driverCode})`,
  }).catch(() => {});

  void createAppNotification({
    recipientUid: trip.driverUid,
    recipientRole: 'driver',
    senderUid: passenger.uid,
    senderName: passenger.fullName,
    type: 'trip_rated',
    title: `تقييم جديد للمشوار ${trip.tripCode}`,
    body: `حصلت على ${driverStars} من 5 نجوم من ${passenger.fullName}${comment ? `: "${comment}"` : '.'}`,
    targetSection: 'trips',
    targetEntityId: trip.id,
  });

  return hydrated;
}
