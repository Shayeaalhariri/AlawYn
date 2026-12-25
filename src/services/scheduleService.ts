import {
  collection,
  doc,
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
import {
  cacheSchedulesList,
  getCachedAppSettings,
  getCachedSchedulesList,
  setLastSyncTime,
} from '../lib/offlineDb';
import {
  HIDDEN_PRICE_LABEL_AR,
  SHOW_PRICES_PUBLICLY,
  type DriverRecord,
  type TripRecord,
  type TripScheduleRecord,
  type UserProfile,
  type VehicleType,
} from '../types';
import { createAppNotification, showLocalWebNotification } from './notificationService';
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

function generateScheduleCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `SC-${num}${letters.charAt(Math.floor(Math.random() * letters.length))}${letters.charAt(
    Math.floor(Math.random() * letters.length)
  )}`;
}

function generateTripCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `TR-${num}${letters.charAt(Math.floor(Math.random() * letters.length))}${letters.charAt(
    Math.floor(Math.random() * letters.length)
  )}`;
}

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function sortByScheduledAsc(items: TripScheduleRecord[]): TripScheduleRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.scheduledAt || 0).getTime();
    const tB = new Date(b.scheduledAt || 0).getTime();
    return tA - tB;
  });
}

function normalizeScheduleDoc(raw: Record<string, unknown>, id: string): TripScheduleRecord {
  return {
    ...(raw as unknown as TripScheduleRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export async function getAuthHeader(): Promise<Record<string, string>> {
  const current = auth.currentUser;
  if (current) {
    try {
      const token = await current.getIdToken();
      if (token) {
        return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      }
    } catch {
      return { 'Content-Type': 'application/json' };
    }
  }
  return { 'Content-Type': 'application/json' };
}

export function subscribePassengerSchedules(
  passengerUid: string,
  onData: (schedules: TripScheduleRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedSchedulesList()
      .then((cached) =>
        onData(sortByScheduledAsc(cached.filter((s) => s.passengerUid === passengerUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trip_schedules'),
    where('passengerUid', '==', passengerUid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByScheduledAsc(
        snap.docs.map((d) => normalizeScheduleDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheSchedulesList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedSchedulesList()
        .then((cached) =>
          onData(sortByScheduledAsc(cached.filter((s) => s.passengerUid === passengerUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeDriverAssignedSchedules(
  driverUid: string,
  onData: (schedules: TripScheduleRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedSchedulesList()
      .then((cached) =>
        onData(sortByScheduledAsc(cached.filter((s) => s.driverUid === driverUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trip_schedules'),
    where('driverUid', '==', driverUid),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByScheduledAsc(
        snap.docs.map((d) => normalizeScheduleDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheSchedulesList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedSchedulesList()
        .then((cached) =>
          onData(sortByScheduledAsc(cached.filter((s) => s.driverUid === driverUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeOpenSchedulesForDrivers(
  onData: (schedules: TripScheduleRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedSchedulesList()
      .then((cached) =>
        onData(
          sortByScheduledAsc(
            cached.filter(
              (s) =>
                s.isOpenRequest &&
                (s.status === 'scheduled' || s.status === 'reminder_sent')
            )
          )
        )
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'trip_schedules'),
    where('isOpenRequest', '==', true),
    where('status', 'in', ['scheduled', 'reminder_sent']),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortByScheduledAsc(
        snap.docs.map((d) => normalizeScheduleDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheSchedulesList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function fetchAllSchedulesForStaff(): Promise<TripScheduleRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return sortByScheduledAsc(await getCachedSchedulesList());
  }
  const path = 'trip_schedules';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(120));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) =>
      normalizeScheduleDoc(d.data() as Record<string, unknown>, d.id)
    );
    await cacheSchedulesList(list);
    return sortByScheduledAsc(list);
  } catch (error) {
    const cached = await getCachedSchedulesList();
    if (cached.length > 0) return sortByScheduledAsc(cached);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CreateScheduleInput {
  preferredDriver: DriverRecord | null;
  vehicleType: VehicleType | 'all';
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
  scheduledAt: string;
  reminderMinutesBefore: number;
  notes: string;
}

export async function createTripSchedule(
  passenger: UserProfile,
  input: CreateScheduleInput
): Promise<TripScheduleRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إنشاء جدولة مشوار مستقبلي اتصالاً بالإنترنت وجلسة سحابية مفعّلة.');
  }

  const scheduledDate = new Date(input.scheduledAt);
  if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now() + 60_000) {
    throw new Error('يرجى اختيار تاريخ ووقت مستقبلي صحيح (بعد دقيقة واحدة على الأقل من الآن).');
  }

  const originLabel = sanitizeString(input.originLabel, 140);
  const destinationLabel = sanitizeString(input.destinationLabel, 140);
  if (originLabel.length < 2 || destinationLabel.length < 2) {
    throw new Error('يرجى تحديد منطقة ونقطة الانطلاق والوجهة بوضوح.');
  }

  const isOpenRequest = !input.preferredDriver;
  if (input.preferredDriver && input.preferredDriver.uid === passenger.uid) {
    throw new Error('لا يمكنك جدولة مشوار مع نفسك.');
  }

  const id = `sch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const scheduleCode = generateScheduleCode();
  const passengerPhone = normalizePhoneNumber(passenger.phone || '');
  if (!passengerPhone || passengerPhone.length < 7) {
    throw new Error('يرجى تحديث رقم هاتفك في الملف الشخصي قبل جدولة المشوار.');
  }
  const driverPhone = input.preferredDriver
    ? normalizePhoneNumber(input.preferredDriver.phone || '')
    : '';

  const record: Omit<TripScheduleRecord, 'createdAt' | 'updatedAt'> = {
    id,
    scheduleCode,
    passengerUid: passenger.uid,
    passengerName: sanitizeString(passenger.fullName, 100),
    passengerPhone: sanitizeString(passengerPhone, 20),
    driverId: input.preferredDriver ? input.preferredDriver.id : 'open',
    driverUid: input.preferredDriver ? input.preferredDriver.uid : 'open',
    driverCode: input.preferredDriver ? sanitizeString(input.preferredDriver.driverCode, 24) : 'OPEN',
    driverName: input.preferredDriver
      ? sanitizeString(input.preferredDriver.fullName, 100)
      : 'طلب مفتوح لأي سائق متاح',
    driverPhone: sanitizeString(driverPhone, 20),
    isOpenRequest,
    vehicleType: input.preferredDriver ? input.preferredDriver.vehicleType : input.vehicleType,
    plateNumber: input.preferredDriver ? sanitizeString(input.preferredDriver.plateNumber, 30) : '',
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
    distanceKm: Math.max(0, Math.min(300, Number(input.distanceKm.toFixed(2)) || 0)),
    passengersCount: Math.max(1, Math.min(50, Math.trunc(Number(input.passengersCount) || 1))),
    estimatedFareYer: Math.max(0, Math.round(Number(input.estimatedFareYer) || 0)),
    proposedFareYer: Math.max(0, Math.round(Number(input.estimatedFareYer) || 0)),
    pricingRuleId: sanitizeString(input.pricingRuleId, 128),
    scheduledAt: scheduledDate.toISOString(),
    reminderMinutesBefore: Math.max(5, Math.min(1440, Math.trunc(input.reminderMinutesBefore) || 30)),
    reminderSentAt: '',
    notes: sanitizeString(input.notes, 300),
    status: 'scheduled',
    convertedTripId: '',
    cancelledReason: '',
  };

  try {
    await setDoc(doc(db, 'trip_schedules', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `trip_schedules/${id}`);
  }

  // Register reminder on server scheduler
  void syncScheduleReminderWithServer({
    ...(record as TripScheduleRecord),
    createdAt: new Date().toISOString(),
  });

  if (input.preferredDriver) {
    void createAppNotification({
      recipientUid: input.preferredDriver.uid,
      recipientRole: 'driver',
      senderUid: passenger.uid,
      senderName: passenger.fullName,
      type: 'schedule_new',
      title: `جدولة مشوار جديد — ${scheduleCode}`,
      body: `طلب ${passenger.fullName} جدولة مشوار من ${originLabel} إلى ${destinationLabel} بتاريخ ${scheduledDate.toLocaleString('ar-YE')}.`,
      targetSection: 'schedules',
      targetEntityId: id,
    });
  }

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_schedule_created',
    targetType: 'trip_schedule',
    targetId: id,
    previousValue: '',
    newValue: `${scheduleCode} — ${originLabel} ← ${destinationLabel} (${record.scheduledAt})`,
  }).catch(() => {});

  await setLastSyncTime(new Date().toISOString());
  return { ...record, createdAt: new Date().toISOString() };
}

export async function syncScheduleReminderWithServer(schedule: TripScheduleRecord): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  if (schedule.status === 'converted_to_trip' || schedule.status === 'cancelled' || schedule.status === 'expired') {
    return;
  }
  try {
    const headers = await getAuthHeader();
    if (!headers.Authorization) return;
    await fetch('/api/schedules/register-reminder', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        scheduleId: schedule.id,
        scheduleCode: schedule.scheduleCode,
        passengerUid: schedule.passengerUid,
        passengerName: schedule.passengerName,
        driverUid: schedule.driverUid,
        driverName: schedule.driverName,
        originLabel: schedule.originLabel,
        destinationLabel: schedule.destinationLabel,
        scheduledAt: schedule.scheduledAt,
        reminderMinutesBefore: schedule.reminderMinutesBefore,
        alreadySent: Boolean(schedule.reminderSentAt),
      }),
    });
  } catch {
    // Non-blocking sync with Node scheduler
  }
}

export async function driverAcceptSchedule(
  driverUser: UserProfile,
  driverProfile: DriverRecord,
  schedule: TripScheduleRecord,
  proposedFareYer?: number
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب قبول المشوار المجدول اتصالاً بالإنترنت.');
  }
  const cleanFare = Math.max(
    0,
    Math.round(Number(proposedFareYer ?? schedule.estimatedFareYer) || schedule.estimatedFareYer)
  );
  const driverPhone = normalizePhoneNumber(driverProfile.phone || driverUser.phone || '');
  if (!driverPhone || driverPhone.length < 7) {
    throw new Error('يرجى تحديث رقم هاتفك قبل قبول المشوار المجدول.');
  }

  try {
    await updateDoc(doc(db, 'trip_schedules', schedule.id), {
      driverId: driverProfile.id,
      driverUid: driverProfile.uid,
      driverCode: sanitizeString(driverProfile.driverCode, 24),
      driverName: sanitizeString(driverProfile.fullName, 100),
      driverPhone: sanitizeString(driverPhone, 20),
      vehicleType: driverProfile.vehicleType,
      plateNumber: sanitizeString(driverProfile.plateNumber, 30),
      isOpenRequest: false,
      proposedFareYer: cleanFare,
      status: 'driver_accepted',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trip_schedules/${schedule.id}`);
  }

  void syncScheduleReminderWithServer({
    ...schedule,
    driverUid: driverProfile.uid,
    driverName: driverProfile.fullName,
    status: 'driver_accepted',
  });

  const pricesPublic = await isPublicPriceVisible();
  void createAppNotification({
    recipientUid: schedule.passengerUid,
    recipientRole: 'passenger',
    senderUid: driverUser.uid,
    senderName: driverProfile.fullName,
    type: 'schedule_accepted',
    title: `قبل السائق موعدك المجدول — ${schedule.scheduleCode}`,
    body: pricesPublic
      ? `أكّد السائق ${driverProfile.fullName} (${driverProfile.driverCode}) التزامه بمشوارك بتاريخ ${new Date(
          schedule.scheduledAt
        ).toLocaleString('ar-YE')} بسعر ${cleanFare.toLocaleString('ar-YE')} ر.ي.`
      : `أكّد السائق ${driverProfile.fullName} (${driverProfile.driverCode}) التزامه بمشوارك بتاريخ ${new Date(
          schedule.scheduledAt
        ).toLocaleString('ar-YE')} (${HIDDEN_PRICE_LABEL_AR}).`,
    targetSection: 'schedules',
    targetEntityId: schedule.id,
  });

  await writeAuditLog({
    actorUid: driverUser.uid,
    actorName: driverUser.fullName,
    actorRole: driverUser.role,
    actionType: 'trip_schedule_accepted',
    targetType: 'trip_schedule',
    targetId: schedule.id,
    previousValue: schedule.status,
    newValue: `driver_accepted (${driverProfile.driverCode} - ${cleanFare} ر.ي)`,
  }).catch(() => {});
}

export async function cancelTripSchedule(
  actor: UserProfile,
  schedule: TripScheduleRecord,
  reason: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إلغاء الجدولة اتصالاً بالإنترنت.');
  }
  const cleanReason = sanitizeString(reason, 300) || 'تم إلغاء المشوار المجدول';
  try {
    await updateDoc(doc(db, 'trip_schedules', schedule.id), {
      status: 'cancelled',
      cancelledReason: cleanReason,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trip_schedules/${schedule.id}`);
  }

  const recipientUid =
    actor.uid === schedule.passengerUid ? schedule.driverUid : schedule.passengerUid;
  if (recipientUid && recipientUid !== 'open') {
    void createAppNotification({
      recipientUid,
      recipientRole: actor.uid === schedule.passengerUid ? 'driver' : 'passenger',
      senderUid: actor.uid,
      senderName: actor.fullName,
      type: 'trip_cancelled',
      title: `تم إلغاء الموعد المجدول — ${schedule.scheduleCode}`,
      body: `أُلغي المشوار المجدول (${schedule.originLabel} ← ${schedule.destinationLabel}): ${cleanReason}`,
      targetSection: 'schedules',
      targetEntityId: schedule.id,
    });
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'trip_schedule_cancelled',
    targetType: 'trip_schedule',
    targetId: schedule.id,
    previousValue: schedule.status,
    newValue: `cancelled: ${cleanReason}`,
  }).catch(() => {});
}

export async function convertScheduleToTrip(
  passenger: UserProfile,
  schedule: TripScheduleRecord
): Promise<TripRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب بدء المشوار المجدول اتصالاً بالإنترنت.');
  }
  if (schedule.driverUid === 'open' || (schedule.status !== 'driver_accepted' && schedule.status !== 'reminder_sent')) {
    throw new Error('يجب أن يقبل سائق معتمد الموعد أولاً قبل تحويله إلى مشوار نشط.');
  }

  const tripId = `trp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const tripCode = generateTripCode();
  const finalFare =
    schedule.proposedFareYer > 0 ? schedule.proposedFareYer : schedule.estimatedFareYer;
  const nowIso = new Date().toISOString();

  const tripRecord: Omit<TripRecord, 'createdAt' | 'updatedAt'> = {
    id: tripId,
    tripCode,
    requestId: schedule.id,
    passengerUid: schedule.passengerUid,
    passengerName: schedule.passengerName,
    passengerPhone: schedule.passengerPhone,
    driverId: schedule.driverId,
    driverUid: schedule.driverUid,
    driverCode: schedule.driverCode,
    driverName: schedule.driverName,
    driverPhone: schedule.driverPhone,
    vehicleType: schedule.vehicleType === 'all' ? 'bus_micro' : schedule.vehicleType,
    plateNumber: schedule.plateNumber || 'عدن',
    originAreaId: schedule.originAreaId,
    originAreaName: schedule.originAreaName,
    originLabel: schedule.originLabel,
    originLat: schedule.originLat,
    originLng: schedule.originLng,
    destinationAreaId: schedule.destinationAreaId,
    destinationAreaName: schedule.destinationAreaName,
    destinationLabel: schedule.destinationLabel,
    destinationLat: schedule.destinationLat,
    destinationLng: schedule.destinationLng,
    distanceKm: schedule.distanceKm,
    passengersCount: schedule.passengersCount,
    fareYer: finalFare,
    pricingRuleId: schedule.pricingRuleId,
    status: 'confirmed',
    startedAt: '',
    completedAt: '',
    cancelledBy: '',
    cancellationReason: '',
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'trip_schedules', schedule.id), {
      status: 'converted_to_trip',
      convertedTripId: tripId,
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

  void createAppNotification({
    recipientUid: schedule.driverUid,
    recipientRole: 'driver',
    senderUid: passenger.uid,
    senderName: passenger.fullName,
    type: 'trip_confirmed',
    title: `بدأ تنفيذ الموعد المجدول — ${tripCode}`,
    body: `ثبّت الراكب ${passenger.fullName} المشوار المجدول (${schedule.originLabel} ← ${schedule.destinationLabel}) ويمكنك الانطلاق الآن.`,
    targetSection: 'trips',
    targetEntityId: tripId,
  });

  await writeAuditLog({
    actorUid: passenger.uid,
    actorName: passenger.fullName,
    actorRole: passenger.role,
    actionType: 'trip_schedule_converted',
    targetType: 'trip_schedule',
    targetId: schedule.id,
    previousValue: schedule.status,
    newValue: `converted_to_trip -> ${tripCode}`,
  }).catch(() => {});

  return { ...tripRecord, createdAt: nowIso };
}

/**
 * Evaluates active schedules belonging to the signed-in user against current time
 * AND polls `/api/schedules/due-reminders` on the Node server to fire idempotent reminders.
 */
export async function checkAndTriggerDueReminders(
  currentUser: UserProfile,
  schedules: TripScheduleRecord[]
): Promise<number> {
  if (!navigator.onLine || !auth.currentUser) return 0;

  const nowMs = Date.now();
  let triggeredCount = 0;

  for (const sched of schedules) {
    if (sched.reminderSentAt) continue;
    if (sched.status !== 'scheduled' && sched.status !== 'driver_accepted') continue;
    const isParticipant =
      sched.passengerUid === currentUser.uid || sched.driverUid === currentUser.uid;
    if (!isParticipant) continue;

    const scheduledMs = new Date(sched.scheduledAt).getTime();
    if (Number.isNaN(scheduledMs)) continue;
    const remindAtMs = scheduledMs - sched.reminderMinutesBefore * 60_000;

    if (nowMs >= remindAtMs && nowMs <= scheduledMs + 30 * 60_000) {
      const sentIso = new Date().toISOString();
      try {
        await updateDoc(doc(db, 'trip_schedules', sched.id), {
          reminderSentAt: sentIso,
          status: sched.status === 'scheduled' ? 'reminder_sent' : sched.status,
          updatedAt: serverTimestamp(),
        });

        const title = `تذكير بمشوار مجدول (${sched.scheduleCode})`;
        const body = `اقترب موعد مشوارك من ${sched.originLabel} إلى ${sched.destinationLabel} الساعة ${new Date(
          sched.scheduledAt
        ).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })}.`;

        await createAppNotification({
          recipientUid: sched.passengerUid,
          recipientRole: 'passenger',
          senderUid: currentUser.uid,
          senderName: 'منبّه الجدولة — على وين',
          type: 'schedule_reminder',
          title,
          body,
          targetSection: 'schedules',
          targetEntityId: sched.id,
        });

        if (sched.driverUid && sched.driverUid !== 'open') {
          await createAppNotification({
            recipientUid: sched.driverUid,
            recipientRole: 'driver',
            senderUid: currentUser.uid,
            senderName: 'منبّه الجدولة — على وين',
            type: 'schedule_reminder',
            title,
            body: `تذكير: لديك مشوار مجدول مع ${sched.passengerName} (${sched.originLabel} ← ${sched.destinationLabel}).`,
            targetSection: 'schedules',
            targetEntityId: sched.id,
          });
        }

        await showLocalWebNotification(title, body);
        triggeredCount += 1;
      } catch {
        // Race-safe: another participant or instance may have marked reminderSentAt first
      }
    }
  }

  // Also ack any server-tracked due reminders
  try {
    const headers = await getAuthHeader();
    if (!headers.Authorization) return triggeredCount;
    const res = await fetch('/api/schedules/due-reminders', { headers });
    if (res.ok) {
      const data = (await res.json()) as {
        due?: Array<{
          scheduleId: string;
          scheduleCode: string;
          originLabel: string;
          destinationLabel: string;
          scheduledAt: string;
        }>;
      };
      if (Array.isArray(data.due) && data.due.length > 0) {
        for (const item of data.due) {
          await showLocalWebNotification(
            `تنبيه الخادم: موعد مشوار ${item.scheduleCode}`,
            `${item.originLabel} ← ${item.destinationLabel}`
          );
          await fetch('/api/schedules/ack-reminder', {
            method: 'POST',
            headers,
            body: JSON.stringify({ scheduleId: item.scheduleId }),
          });
        }
      }
    }
  } catch {
    // Non-blocking server check
  }

  return triggeredCount;
}
