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
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheComplaintsList,
  enqueueOfflineOperation,
  getCachedComplaintsList,
  setLastSyncTime,
} from '../lib/offlineDb';
import {
  COMPLAINT_STATUS_LABELS,
  type ComplaintCategory,
  type ComplaintPriority,
  type ComplaintRecord,
  type ComplaintStatus,
  type DriverRecord,
  type TripRecord,
  type UserProfile,
} from '../types';
import { createAppNotification } from './notificationService';
import { normalizePhoneNumber, sanitizeString, writeAuditLog } from './userService';

function generateComplaintCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const c1 = letters.charAt(Math.floor(Math.random() * letters.length));
  const c2 = letters.charAt(Math.floor(Math.random() * letters.length));
  return `CM-${num}${c1}${c2}`;
}

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function sortComplaintsDesc(items: ComplaintRecord[]): ComplaintRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(parseTimestampField(a.createdAt) || 0).getTime();
    const tB = new Date(parseTimestampField(b.createdAt) || 0).getTime();
    return tB - tA;
  });
}

function normalizeComplaintDoc(raw: Record<string, unknown>, id: string): ComplaintRecord {
  return {
    ...(raw as unknown as ComplaintRecord),
    id: String(raw.id ?? id),
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export function subscribeMyComplaints(
  reporterUid: string,
  onData: (complaints: ComplaintRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedComplaintsList()
      .then((cached) =>
        onData(sortComplaintsDesc(cached.filter((c) => c.reporterUid === reporterUid)))
      )
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(
    collection(db, 'complaints'),
    where('reporterUid', '==', reporterUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = sortComplaintsDesc(
        snap.docs.map((d) => normalizeComplaintDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheComplaintsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedComplaintsList()
        .then((cached) =>
          onData(sortComplaintsDesc(cached.filter((c) => c.reporterUid === reporterUid)))
        )
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export function subscribeAllComplaintsForStaff(
  onData: (complaints: ComplaintRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!navigator.onLine || !auth.currentUser) {
    getCachedComplaintsList()
      .then((cached) => onData(sortComplaintsDesc(cached)))
      .catch(() => onData([]));
    return () => {};
  }

  const q = query(collection(db, 'complaints'), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = sortComplaintsDesc(
        snap.docs.map((d) => normalizeComplaintDoc(d.data() as Record<string, unknown>, d.id))
      );
      cacheComplaintsList(list).catch(() => {});
      onData(list);
    },
    (error) => {
      getCachedComplaintsList()
        .then((cached) => onData(sortComplaintsDesc(cached)))
        .catch(() => {});
      if (onError) onError(error);
    }
  );
}

export async function fetchAllComplaintsForStaff(): Promise<ComplaintRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return sortComplaintsDesc(await getCachedComplaintsList());
  }
  const path = 'complaints';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) =>
      normalizeComplaintDoc(d.data() as Record<string, unknown>, d.id)
    );
    await cacheComplaintsList(list);
    return list;
  } catch (error) {
    const cached = await getCachedComplaintsList();
    if (cached.length > 0) return sortComplaintsDesc(cached);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CreateComplaintInput {
  category: ComplaintCategory;
  priority: ComplaintPriority;
  subject: string;
  description: string;
  trip?: TripRecord | null;
  againstDriver?: DriverRecord | null;
}

export async function createComplaint(
  reporter: UserProfile,
  input: CreateComplaintInput
): Promise<ComplaintRecord> {
  const subject = sanitizeString(input.subject, 140);
  const description = sanitizeString(input.description, 1500);
  if (subject.length < 3) {
    throw new Error('يرجى كتابة عنوان واضح للشكوى (3 أحرف على الأقل).');
  }
  if (description.length < 5) {
    throw new Error('يرجى كتابة تفاصيل الشكوى أو البلاغ بشكل واضح (5 أحرف على الأقل).');
  }

  const trip = input.trip ?? null;
  const driver = input.againstDriver ?? null;
  const isReporterDriverInTrip = Boolean(trip && trip.driverUid === reporter.uid);

  const againstUid = trip
    ? isReporterDriverInTrip
      ? trip.passengerUid
      : trip.driverUid
    : driver
    ? driver.uid
    : '';
  const againstName = trip
    ? isReporterDriverInTrip
      ? trip.passengerName
      : trip.driverName
    : driver
    ? driver.fullName
    : '';
  const againstRole = trip
    ? isReporterDriverInTrip
      ? 'passenger'
      : 'driver'
    : driver
    ? 'driver'
    : '';

  const id = `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const complaintCode = generateComplaintCode();

  const record: Omit<ComplaintRecord, 'createdAt' | 'updatedAt'> = {
    id,
    complaintCode,
    reporterUid: reporter.uid,
    reporterName: sanitizeString(reporter.fullName, 100) || 'مستخدم',
    reporterPhone: sanitizeString(normalizePhoneNumber(reporter.phone) || reporter.phone, 20),
    reporterRole: reporter.role,
    againstUid: sanitizeString(againstUid, 128),
    againstName: sanitizeString(againstName, 100),
    againstRole,
    driverId: sanitizeString(trip?.driverId || driver?.id || '', 128),
    driverCode: sanitizeString(trip?.driverCode || driver?.driverCode || '', 24),
    tripId: sanitizeString(trip?.id || '', 128),
    tripCode: sanitizeString(trip?.tripCode || '', 32),
    category: input.category,
    priority: input.priority,
    subject,
    description,
    status: 'open',
    assignedStaffUid: '',
    reviewedByName: '',
    resolutionNote: '',
    resolvedAt: '',
  };

  const nowIso = new Date().toISOString();
  const hydrated: ComplaintRecord = { ...record, createdAt: nowIso, updatedAt: nowIso };
  const prevCached = await getCachedComplaintsList().catch(() => []);
  await cacheComplaintsList([hydrated, ...prevCached.filter((c) => c.id !== hydrated.id)]).catch(
    () => {}
  );

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation({
      clientRequestId: id,
      type: 'create_complaint',
      uid: reporter.uid,
      titleAr: `شكوى: ${subject}`,
      payload: { ...record },
    });
    return hydrated;
  }

  try {
    await setDoc(doc(db, 'complaints', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `complaints/${id}`);
  }

  await setLastSyncTime(nowIso).catch(() => {});

  await writeAuditLog({
    actorUid: reporter.uid,
    actorName: reporter.fullName,
    actorRole: reporter.role,
    actionType: 'complaint_submitted',
    targetType: 'complaint',
    targetId: id,
    previousValue: '',
    newValue: `${complaintCode}: ${subject} (${input.category})`,
  }).catch(() => {});

  return hydrated;
}

export async function appendReporterComplaintNote(
  reporter: UserProfile,
  complaint: ComplaintRecord,
  updatedDescription: string
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب تحديث الشكوى اتصالاً بالإنترنت.');
  }
  const cleanDesc = sanitizeString(updatedDescription, 1500);
  if (cleanDesc.length < 5) {
    throw new Error('تفاصيل الشكوى قصيرة جداً.');
  }
  try {
    await updateDoc(doc(db, 'complaints', complaint.id), {
      description: cleanDesc,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `complaints/${complaint.id}`);
  }

  await writeAuditLog({
    actorUid: reporter.uid,
    actorName: reporter.fullName,
    actorRole: reporter.role,
    actionType: 'complaint_submitted',
    targetType: 'complaint',
    targetId: complaint.id,
    previousValue: complaint.status,
    newValue: 'تم تحديث تفاصيل الشكوى قبل المراجعة',
  }).catch(() => {});
}

export async function updateComplaintByStaff(
  staff: UserProfile,
  complaint: ComplaintRecord,
  updates: {
    status: ComplaintStatus;
    priority: ComplaintPriority;
    resolutionNote: string;
  }
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب تحديث حالة الشكوى اتصالاً بالإنترنت.');
  }

  const resolutionNote = sanitizeString(updates.resolutionNote, 600);
  const resolvedAt =
    updates.status === 'resolved' || updates.status === 'rejected'
      ? complaint.resolvedAt || new Date().toISOString()
      : '';

  try {
    await updateDoc(doc(db, 'complaints', complaint.id), {
      status: updates.status,
      priority: updates.priority,
      assignedStaffUid: staff.uid,
      reviewedByName: sanitizeString(staff.fullName, 100) || 'إدارة النظام',
      resolutionNote,
      resolvedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `complaints/${complaint.id}`);
  }

  await writeAuditLog({
    actorUid: staff.uid,
    actorName: staff.fullName,
    actorRole: staff.role,
    actionType: 'complaint_updated',
    targetType: 'complaint',
    targetId: complaint.id,
    previousValue: complaint.status,
    newValue: `${updates.status} (${updates.priority}): ${resolutionNote || 'دون ملاحظة'}`,
  }).catch(() => {});

  void createAppNotification({
    recipientUid: complaint.reporterUid,
    recipientRole: complaint.reporterRole,
    senderUid: staff.uid,
    senderName: staff.fullName,
    type: 'complaint_updated',
    title: `تحديث الشكوى ${complaint.complaintCode}`,
    body: `تم تحديث حالة شكواك إلى «${COMPLAINT_STATUS_LABELS[updates.status]}»${
      resolutionNote ? ` — الرد: ${resolutionNote}` : '.'
    }`,
    targetSection: 'complaints',
    targetEntityId: complaint.id,
  });
}
