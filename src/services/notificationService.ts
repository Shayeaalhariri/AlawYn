import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  formatFirestoreErrorMessageAr,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  cacheNotificationsList,
  enqueueOfflineOperation,
  getCachedNotificationsList,
  markCachedNotificationRead,
} from '../lib/offlineDb';
import type {
  DeviceTokenRecord,
  NotificationRecord,
  NotificationType,
  UserProfile,
  UserRole,
} from '../types';
import { sanitizeString, writeAuditLog } from './userService';

export type NotificationConnectionState = 'connecting' | 'connected' | 'offline' | 'error';

export interface NotificationSnapshotMeta {
  source: 'firestore' | 'cache';
  isInitial: boolean;
}

const VALID_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const NOTIFICATIONS_CHANGED_EVENT = 'alawayn:notifications-changed';
const BROADCAST_RECIPIENT_IDS = new Set([
  'broadcast_all',
  'broadcast_drivers',
  'broadcast_passengers',
  'broadcast_staff',
]);

function notifyLocalNotificationsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  }
}

function parseTimestampField(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function sortNotificationsDesc(items: NotificationRecord[]): NotificationRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(parseTimestampField(a.createdAt) || 0).getTime();
    const tB = new Date(parseTimestampField(b.createdAt) || 0).getTime();
    return tB - tA;
  });
}

function getLocalBroadcastReadIds(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(`alawayn_read_broadcasts_${uid}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markLocalBroadcastReadIds(uid: string, ids: string[]): void {
  try {
    const current = getLocalBroadcastReadIds(uid);
    ids.forEach((id) => current.add(id));
    localStorage.setItem(`alawayn_read_broadcasts_${uid}`, JSON.stringify([...current].slice(-200)));
  } catch {
    // ignore storage errors
  }
}

function normalizeNotificationDoc(
  raw: Record<string, unknown>,
  id: string,
  readBroadcasts: Set<string>
): NotificationRecord {
  const isBroadcast = Boolean(raw.isBroadcast);
  const docId = String(raw.id ?? id);
  const locallyRead = isBroadcast && readBroadcasts.has(docId);
  return {
    ...(raw as unknown as NotificationRecord),
    id: docId,
    isBroadcast,
    isRead: Boolean(raw.isRead) || locallyRead,
    createdAt: parseTimestampField(raw.createdAt),
    updatedAt: parseTimestampField(raw.updatedAt),
  };
}

export async function showLocalWebNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const iconUrl = `${import.meta.env.BASE_URL}pwa-192x192.png`;

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: iconUrl,
          badge: iconUrl,
          dir: 'rtl',
          lang: 'ar',
        });
        return true;
      }
    } catch {
      // Fall back to direct window Notification API below
    }
  }

  try {
    new Notification(title, {
      body,
      icon: iconUrl,
      dir: 'rtl',
      lang: 'ar',
    });
    return true;
  } catch {
    return false;
  }
}

export function subscribeMyNotifications(
  user: UserProfile,
  onData: (notifications: NotificationRecord[], meta: NotificationSnapshotMeta) => void,
  onError?: (error: unknown) => void,
  onStatus?: (status: NotificationConnectionState, errorMessage?: string | null) => void
): () => void {
  const roleChannel =
    user.role === 'driver'
      ? 'broadcast_drivers'
      : user.role === 'passenger'
      ? 'broadcast_passengers'
      : 'broadcast_staff';
  const isStaffViewer = user.role === 'super_admin' || user.role === 'moderator';

  const filterVisible = (items: NotificationRecord[]): NotificationRecord[] => {
    const readBroadcasts = getLocalBroadcastReadIds(user.uid);
    const out: NotificationRecord[] = [];
    for (const item of items) {
      const isDirectMine = item.recipientUid === user.uid;
      const isBroadcastVisible =
        item.isBroadcast &&
        (isStaffViewer ||
          item.recipientUid === 'broadcast_all' ||
          item.recipientUid === roleChannel);
      if (isDirectMine || isBroadcastVisible) {
        out.push({
          ...item,
          isRead: item.isRead || (item.isBroadcast && readBroadcasts.has(item.id)),
        });
      }
    }
    return sortNotificationsDesc(out);
  };

  const emitCachedOnly = (sourceStatus: NotificationConnectionState, errMsg?: string | null) => {
    onStatus?.(sourceStatus, errMsg ?? null);
    getCachedNotificationsList()
      .then((cached) => {
        onData(filterVisible(cached), { source: 'cache', isInitial: true });
      })
      .catch(() => onData([], { source: 'cache', isInitial: true }));
  };

  if (!navigator.onLine || !auth.currentUser) {
    emitCachedOnly(
      'offline',
      !navigator.onLine
        ? 'أنت غير متصل بالإنترنت حالياً؛ يتم عرض آخر الإشعارات المحفوظة محلياً.'
        : 'جلسة المصادقة السحابية غير نشطة بعد؛ سجّل الدخول لتفعيل الإشعارات الفورية.'
    );
    return () => {};
  }

  const activeUid = auth.currentUser.uid;
  onStatus?.('connecting', null);

  const qDirect = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', activeUid),
    limit(80)
  );
  const qBroadcast = query(
    collection(db, 'notifications'),
    where('isBroadcast', '==', true),
    limit(50)
  );

  let directList: NotificationRecord[] = [];
  let broadcastList: NotificationRecord[] = [];
  let directReady = false;
  let broadcastReady = false;
  let directError: string | null = null;
  let broadcastError: string | null = null;
  let hasEmittedFirestore = false;

  const updateConnectionStatus = () => {
    if (directError && broadcastError) {
      onStatus?.('error', directError);
    } else if (directError) {
      onStatus?.('error', `تعذر مزامنة الإشعارات الشخصية: ${directError}`);
    } else if (broadcastError) {
      onStatus?.('error', `تعذر مزامنة الإشعارات العامة: ${broadcastError}`);
    } else if (directReady || broadcastReady) {
      onStatus?.('connected', null);
    }
  };

  const emitMerged = () => {
    const readBroadcasts = getLocalBroadcastReadIds(user.uid);
    const mergedMap = new Map<string, NotificationRecord>();
    for (const item of directList) {
      mergedMap.set(item.id, item);
    }
    for (const item of broadcastList) {
      if (
        isStaffViewer ||
        item.recipientUid === 'broadcast_all' ||
        item.recipientUid === roleChannel
      ) {
        mergedMap.set(item.id, {
          ...item,
          isRead: item.isRead || readBroadcasts.has(item.id),
        });
      }
    }
    const merged = sortNotificationsDesc(Array.from(mergedMap.values()));
    cacheNotificationsList(merged).catch(() => {});
    const isInitial = !hasEmittedFirestore;
    hasEmittedFirestore = true;
    onData(merged, { source: 'firestore', isInitial });
  };

  const handleLocalChange = () => {
    if (hasEmittedFirestore) {
      emitMerged();
    } else {
      getCachedNotificationsList()
        .then((cached) => onData(filterVisible(cached), { source: 'cache', isInitial: true }))
        .catch(() => {});
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, handleLocalChange);
  }

  const unsubDirect = onSnapshot(
    qDirect,
    (snap) => {
      directReady = true;
      directError = null;
      const readBroadcasts = getLocalBroadcastReadIds(user.uid);
      directList = snap.docs.map((d) =>
        normalizeNotificationDoc(d.data() as Record<string, unknown>, d.id, readBroadcasts)
      );
      updateConnectionStatus();
      emitMerged();
    },
    (error) => {
      directError = formatFirestoreErrorMessageAr(error, 'تعذر الاتصال بقناة الإشعارات.');
      console.error('Direct notifications listener failed:', {
        uid: activeUid,
        path: 'notifications (recipientUid)',
        error: error instanceof Error ? error.message : String(error),
      });
      updateConnectionStatus();
      if (!hasEmittedFirestore) {
        getCachedNotificationsList()
          .then((cached) => onData(filterVisible(cached), { source: 'cache', isInitial: true }))
          .catch(() => {});
      }
      onError?.(error);
    }
  );

  const unsubBroadcast = onSnapshot(
    qBroadcast,
    (snap) => {
      broadcastReady = true;
      broadcastError = null;
      const readBroadcasts = getLocalBroadcastReadIds(user.uid);
      broadcastList = snap.docs.map((d) =>
        normalizeNotificationDoc(d.data() as Record<string, unknown>, d.id, readBroadcasts)
      );
      updateConnectionStatus();
      emitMerged();
    },
    (error) => {
      broadcastError = formatFirestoreErrorMessageAr(error, 'تعذر الاتصال بالإشعارات العامة.');
      console.error('Broadcast notifications listener failed:', {
        uid: activeUid,
        path: 'notifications (isBroadcast)',
        error: error instanceof Error ? error.message : String(error),
      });
      updateConnectionStatus();
      onError?.(error);
    }
  );

  return () => {
    unsubDirect();
    unsubBroadcast();
    if (typeof window !== 'undefined') {
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, handleLocalChange);
    }
  };
}

export interface CreateAppNotificationInput {
  recipientUid: string;
  recipientRole: UserRole | 'all';
  senderUid: string;
  senderName: string;
  type: NotificationType;
  title: string;
  body: string;
  targetSection?: string;
  targetEntityId?: string;
}

export async function createAppNotification(input: CreateAppNotificationInput): Promise<boolean> {
  if (!navigator.onLine || !auth.currentUser) return false;

  const recipientUid = sanitizeString(input.recipientUid || '', 128);
  const authUid = auth.currentUser.uid;
  if (!VALID_ID_RE.test(recipientUid) || !VALID_ID_RE.test(authUid)) {
    console.warn('Skipped notification creation due to invalid UID:', {
      recipientUid,
      authUid,
      type: input.type,
    });
    return false;
  }
  if (BROADCAST_RECIPIENT_IDS.has(recipientUid)) {
    console.warn('Blocked broadcast recipient in createAppNotification; use sendAdminBroadcastNotification.');
    return false;
  }

  const cleanTitle = sanitizeString(input.title, 120);
  const cleanBody = sanitizeString(input.body, 500);
  const safeTitle = cleanTitle.length >= 2 ? cleanTitle : 'إشعار على وين';
  const safeBody =
    cleanBody.length >= 2
      ? cleanBody
      : cleanBody.length === 1
      ? `رسالة: ${cleanBody}`
      : 'لديك إشعار جديد في منصة على وين';

  const id = `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const record: Omit<NotificationRecord, 'createdAt' | 'updatedAt'> = {
    id,
    recipientUid,
    recipientRole: input.recipientRole,
    senderUid: authUid,
    senderName: sanitizeString(input.senderName, 100) || 'منصة على وين',
    type: input.type,
    title: safeTitle,
    body: safeBody,
    targetSection: sanitizeString(input.targetSection || 'notifications', 40),
    targetEntityId: sanitizeString(input.targetEntityId || '', 128),
    isRead: false,
    readAt: '',
    isBroadcast: false,
  };

  try {
    await setDoc(doc(db, 'notifications', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.error('Failed to create notification:', {
      path: `notifications/${id}`,
      recipientUid,
      senderUid: authUid,
      type: input.type,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function sendSelfTestNotification(user: UserProfile): Promise<NotificationRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب اختبار الإشعارات اتصالاً بالإنترنت وجلسة مسجلة.');
  }
  const authUid = auth.currentUser.uid;
  const id = `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const record: Omit<NotificationRecord, 'createdAt' | 'updatedAt'> = {
    id,
    recipientUid: authUid,
    recipientRole: user.role,
    senderUid: authUid,
    senderName: sanitizeString(user.fullName, 100) || 'منصة على وين',
    type: 'driver_status_update',
    title: 'اختبار اتصال الإشعارات الفورية',
    body: 'تم إرسال واستقبال هذا الإشعار بنجاح عبر قاعدة البيانات الفورية (Firestore).',
    targetSection: 'notifications',
    targetEntityId: id,
    isRead: false,
    readAt: '',
    isBroadcast: false,
  };

  try {
    await setDoc(doc(db, 'notifications', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }

  return { ...record, createdAt: new Date().toISOString() };
}

export async function sendAdminBroadcastNotification(
  staff: UserProfile,
  input: {
    targetAudience: 'all' | 'drivers' | 'passengers';
    title: string;
    body: string;
    targetSection?: string;
  }
): Promise<NotificationRecord> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إرسال الإشعارات الجماعية اتصالاً بالإنترنت وجلسة سحابية مفعّلة.');
  }
  const title = sanitizeString(input.title, 120);
  const body = sanitizeString(input.body, 500);
  if (title.length < 2 || body.length < 2) {
    throw new Error('يرجى إدخال عنوان ونص واضحين للإشعار.');
  }

  const recipientUid =
    input.targetAudience === 'drivers'
      ? 'broadcast_drivers'
      : input.targetAudience === 'passengers'
      ? 'broadcast_passengers'
      : 'broadcast_all';
  const recipientRole: UserRole | 'all' =
    input.targetAudience === 'drivers'
      ? 'driver'
      : input.targetAudience === 'passengers'
      ? 'passenger'
      : 'all';

  const authUid = auth.currentUser.uid;
  const id = `brd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const record: Omit<NotificationRecord, 'createdAt' | 'updatedAt'> = {
    id,
    recipientUid,
    recipientRole,
    senderUid: authUid,
    senderName: sanitizeString(staff.fullName, 100) || 'إدارة على وين',
    type: 'admin_broadcast',
    title,
    body,
    targetSection: sanitizeString(input.targetSection || 'notifications', 40),
    targetEntityId: id,
    isRead: false,
    readAt: '',
    isBroadcast: true,
  };

  try {
    await setDoc(doc(db, 'notifications', id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }

  await writeAuditLog({
    actorUid: authUid,
    actorName: staff.fullName,
    actorRole: staff.role,
    actionType: 'admin_broadcast_sent',
    targetType: 'notification',
    targetId: id,
    previousValue: '',
    newValue: `[${recipientUid}] ${title}`,
  }).catch(() => {});

  return { ...record, createdAt: new Date().toISOString() };
}

export async function markNotificationRead(
  user: UserProfile,
  notification: NotificationRecord
): Promise<void> {
  if (notification.isRead) return;
  if (notification.isBroadcast) {
    markLocalBroadcastReadIds(user.uid, [notification.id]);
    notifyLocalNotificationsChanged();
    return;
  }
  const readAt = new Date().toISOString();
  await markCachedNotificationRead(notification.id, readAt).catch(() => {});
  notifyLocalNotificationsChanged();

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation({
      clientRequestId: `notif_read_${notification.id}`,
      type: 'mark_notification_read',
      uid: user.uid,
      titleAr: `تأكيد قراءة إشعار: ${notification.title}`,
      payload: {
        notificationId: notification.id,
        readAt,
      },
    }).catch(() => {});
    return;
  }
  try {
    await updateDoc(doc(db, 'notifications', notification.id), {
      isRead: true,
      readAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Failed to mark notification read:', {
      id: notification.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function markAllNotificationsRead(
  user: UserProfile,
  notifications: NotificationRecord[]
): Promise<void> {
  const unreadBroadcasts = notifications.filter((n) => n.isBroadcast && !n.isRead).map((n) => n.id);
  if (unreadBroadcasts.length > 0) {
    markLocalBroadcastReadIds(user.uid, unreadBroadcasts);
    notifyLocalNotificationsChanged();
  }

  const unreadDirect = notifications.filter(
    (n) => !n.isBroadcast && !n.isRead && n.recipientUid === (auth.currentUser?.uid || user.uid)
  );
  if (unreadDirect.length === 0) return;

  const nowIso = new Date().toISOString();
  for (const n of unreadDirect.slice(0, 40)) {
    await markCachedNotificationRead(n.id, nowIso).catch(() => {});
  }
  notifyLocalNotificationsChanged();

  if (!navigator.onLine || !auth.currentUser) {
    for (const n of unreadDirect.slice(0, 40)) {
      await enqueueOfflineOperation({
        clientRequestId: `notif_read_${n.id}`,
        type: 'mark_notification_read',
        uid: user.uid,
        titleAr: `تأكيد قراءة إشعار: ${n.title}`,
        payload: {
          notificationId: n.id,
          readAt: nowIso,
        },
      }).catch(() => {});
    }
    return;
  }

  const batch = writeBatch(db);
  unreadDirect.slice(0, 40).forEach((n) => {
    batch.update(doc(db, 'notifications', n.id), {
      isRead: true,
      readAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
  } catch (error) {
    console.warn('Failed to batch mark notifications read:', error);
  }
}

export async function getDeviceNotificationStatus(uid: string): Promise<DeviceTokenRecord | null> {
  if (!navigator.onLine || !auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(db, 'device_tokens', auth.currentUser.uid || uid));
    if (!snap.exists()) return null;
    return snap.data() as DeviceTokenRecord;
  } catch {
    return null;
  }
}

export async function registerDeviceWebNotifications(
  uid: string
): Promise<{
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  token: string;
  savedToCloud: boolean;
  shownTestBanner: boolean;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { permission: 'unsupported', token: '', savedToCloud: false, shownTestBanner: false };
  }

  let permission = Notification.permission as 'default' | 'granted' | 'denied';
  if (permission === 'default') {
    try {
      permission = (await Notification.requestPermission()) as 'default' | 'granted' | 'denied';
    } catch {
      permission = (Notification.permission as 'default' | 'granted' | 'denied') || 'denied';
    }
  }

  const activeUid = auth.currentUser?.uid || uid;
  const token =
    permission === 'granted'
      ? `webnotif_${activeUid}_${Math.random().toString(36).slice(2, 10)}`
      : '';

  let savedToCloud = false;
  if (navigator.onLine && auth.currentUser) {
    const record = {
      uid: auth.currentUser.uid,
      token,
      permission,
      platform: sanitizeString(navigator.platform || 'web', 40),
      userAgent: sanitizeString(navigator.userAgent || '', 200),
      notificationsEnabled: permission === 'granted',
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'device_tokens', auth.currentUser.uid), record, { merge: true });
      savedToCloud = true;
    } catch (error) {
      console.warn('Failed to save device notification token:', error);
    }
  }

  let shownTestBanner = false;
  if (permission === 'granted') {
    shownTestBanner = await showLocalWebNotification(
      'تم تفعيل إشعارات على وين',
      'ستصلك تنبيهات المشاوير، التذكير بالرحلات المجدولة، والرسائل الفورية مباشرة أثناء فتح التطبيق.'
    );
  }

  return { permission, token, savedToCloud, shownTestBanner };
}

