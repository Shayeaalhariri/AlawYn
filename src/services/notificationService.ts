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
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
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
  uid: string,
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

export async function showLocalWebNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          dir: 'rtl',
          lang: 'ar',
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      dir: 'rtl',
      lang: 'ar',
    });
  } catch {
    // Ignore browser notification errors in restricted contexts
  }
}

export function subscribeMyNotifications(
  user: UserProfile,
  onData: (notifications: NotificationRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const roleChannel =
    user.role === 'driver'
      ? 'broadcast_drivers'
      : user.role === 'passenger'
      ? 'broadcast_passengers'
      : 'broadcast_staff';

  if (!navigator.onLine || !auth.currentUser) {
    getCachedNotificationsList()
      .then((cached) => {
        const readBroadcasts = getLocalBroadcastReadIds(user.uid);
        const filtered = cached
          .filter(
            (n) =>
              n.recipientUid === user.uid ||
              n.recipientUid === 'broadcast_all' ||
              n.recipientUid === roleChannel
          )
          .map((n) => ({
            ...n,
            isRead: n.isRead || (n.isBroadcast && readBroadcasts.has(n.id)),
          }));
        onData(sortNotificationsDesc(filtered));
      })
      .catch(() => onData([]));
    return () => {};
  }

  const qDirect = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', user.uid),
    limit(80)
  );
  const qBroadcast = query(
    collection(db, 'notifications'),
    where('isBroadcast', '==', true),
    limit(50)
  );

  let directList: NotificationRecord[] = [];
  let broadcastList: NotificationRecord[] = [];

  const emitMerged = () => {
    const readBroadcasts = getLocalBroadcastReadIds(user.uid);
    const mergedMap = new Map<string, NotificationRecord>();
    for (const item of directList) {
      mergedMap.set(item.id, item);
    }
    for (const item of broadcastList) {
      if (item.recipientUid === 'broadcast_all' || item.recipientUid === roleChannel) {
        mergedMap.set(item.id, {
          ...item,
          isRead: item.isRead || readBroadcasts.has(item.id),
        });
      }
    }
    const merged = sortNotificationsDesc(Array.from(mergedMap.values()));
    cacheNotificationsList(merged).catch(() => {});
    onData(merged);
  };

  const emitCachedFallback = (error: unknown) => {
    getCachedNotificationsList()
      .then((cached) => {
        const readBroadcasts = getLocalBroadcastReadIds(user.uid);
        const filtered = cached.filter(
          (n) =>
            n.recipientUid === user.uid ||
            n.recipientUid === 'broadcast_all' ||
            n.recipientUid === roleChannel
        );
        onData(
          sortNotificationsDesc(
            filtered.map((n) => ({
              ...n,
              isRead: n.isRead || (n.isBroadcast && readBroadcasts.has(n.id)),
            }))
          )
        );
      })
      .catch(() => {});
    if (onError) onError(error);
  };

  const unsubDirect = onSnapshot(
    qDirect,
    (snap) => {
      const readBroadcasts = getLocalBroadcastReadIds(user.uid);
      directList = snap.docs.map((d) =>
        normalizeNotificationDoc(
          d.data() as Record<string, unknown>,
          d.id,
          user.uid,
          readBroadcasts
        )
      );
      emitMerged();
    },
    emitCachedFallback
  );

  const unsubBroadcast = onSnapshot(
    qBroadcast,
    (snap) => {
      const readBroadcasts = getLocalBroadcastReadIds(user.uid);
      broadcastList = snap.docs.map((d) =>
        normalizeNotificationDoc(
          d.data() as Record<string, unknown>,
          d.id,
          user.uid,
          readBroadcasts
        )
      );
      emitMerged();
    },
    (error) => {
      if (onError) onError(error);
    }
  );

  return () => {
    unsubDirect();
    unsubBroadcast();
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

export async function createAppNotification(input: CreateAppNotificationInput): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  if (!input.recipientUid || !input.senderUid) return;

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
    recipientUid: sanitizeString(input.recipientUid, 128),
    recipientRole: input.recipientRole,
    senderUid: sanitizeString(input.senderUid, 128),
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
  } catch {
    // Non-blocking side effect for operational notifications
  }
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

  const id = `brd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const record: Omit<NotificationRecord, 'createdAt' | 'updatedAt'> = {
    id,
    recipientUid,
    recipientRole,
    senderUid: staff.uid,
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
    actorUid: staff.uid,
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
    return;
  }
  const readAt = new Date().toISOString();
  await markCachedNotificationRead(notification.id, readAt).catch(() => {});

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
  } catch {
    // ignore read receipt error
  }
}

export async function markAllNotificationsRead(
  user: UserProfile,
  notifications: NotificationRecord[]
): Promise<void> {
  const unreadBroadcasts = notifications.filter((n) => n.isBroadcast && !n.isRead).map((n) => n.id);
  if (unreadBroadcasts.length > 0) {
    markLocalBroadcastReadIds(user.uid, unreadBroadcasts);
  }

  const unreadDirect = notifications.filter(
    (n) => !n.isBroadcast && !n.isRead && n.recipientUid === user.uid
  );
  if (unreadDirect.length === 0) return;

  const nowIso = new Date().toISOString();
  for (const n of unreadDirect.slice(0, 40)) {
    await markCachedNotificationRead(n.id, nowIso).catch(() => {});
  }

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
  } catch {
    // ignore batch read error
  }
}

export async function getDeviceNotificationStatus(uid: string): Promise<DeviceTokenRecord | null> {
  if (!navigator.onLine || !auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(db, 'device_tokens', uid));
    if (!snap.exists()) return null;
    return snap.data() as DeviceTokenRecord;
  } catch {
    return null;
  }
}

export async function registerDeviceWebNotifications(
  uid: string
): Promise<{ permission: 'default' | 'granted' | 'denied' | 'unsupported'; token: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { permission: 'unsupported', token: '' };
  }

  let permission = Notification.permission as 'default' | 'granted' | 'denied';
  if (permission === 'default') {
    permission = (await Notification.requestPermission()) as 'default' | 'granted' | 'denied';
  }

  const token =
    permission === 'granted'
      ? `webpush_${uid}_${Math.random().toString(36).slice(2, 10)}`
      : '';

  if (navigator.onLine && auth.currentUser) {
    const record = {
      uid,
      token,
      permission,
      platform: sanitizeString(navigator.platform || 'web', 40),
      userAgent: sanitizeString(navigator.userAgent || '', 200),
      notificationsEnabled: permission === 'granted',
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'device_tokens', uid), record, { merge: true });
    } catch {
      // non-blocking
    }
  }

  if (permission === 'granted') {
    await showLocalWebNotification(
      'تم تفعيل إشعارات على وين',
      'ستصلك تنبيهات المشاوير، التذكير بالرحلات المجدولة، والرسائل الفورية مباشرة.'
    );
  }

  return { permission, token };
}
