import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AdenArea,
  AppSettings,
  AreaPlace,
  AuditLogEntry,
  ChatMessageRecord,
  ComplaintRecord,
  ConversationRecord,
  DriverLocationRecord,
  DriverRecord,
  ModeratorRecord,
  NotificationRecord,
  OfflineQueueItem,
  PolicyDocument,
  PricingRule,
  TransitRoute,
  TripRatingRecord,
  TripRecord,
  TripRequestRecord,
  TripScheduleRecord,
  UserLocationRecord,
  UserProfile,
} from '../types';

interface AlaWaynDB extends DBSchema {
  session: {
    key: string;
    value: {
      key: string;
      profile: UserProfile;
      moderator?: ModeratorRecord | null;
      savedAt: string;
    };
  };
  policies: {
    key: string;
    value: PolicyDocument;
  };
  usersCache: {
    key: string;
    value: UserProfile;
  };
  auditCache: {
    key: string;
    value: AuditLogEntry & { id: string };
  };
  settings: {
    key: string;
    value: AppSettings;
  };
  syncQueue: {
    key: string;
    value: OfflineQueueItem;
  };
  meta: {
    key: string;
    value: { key: string; value: string };
  };
  areasCache: {
    key: string;
    value: AdenArea;
  };
  areaPlacesCache: {
    key: string;
    value: AreaPlace;
  };
  driversCache: {
    key: string;
    value: DriverRecord;
  };
  locationCache: {
    key: string;
    value: UserLocationRecord;
  };
  driverLocationsCache: {
    key: string;
    value: DriverLocationRecord;
  };
  routesCache: {
    key: string;
    value: TransitRoute;
  };
  pricingCache: {
    key: string;
    value: PricingRule;
  };
  tripRequestsCache: {
    key: string;
    value: TripRequestRecord;
  };
  tripsCache: {
    key: string;
    value: TripRecord;
  };
  schedulesCache: {
    key: string;
    value: TripScheduleRecord;
  };
  notificationsCache: {
    key: string;
    value: NotificationRecord;
  };
  conversationsCache: {
    key: string;
    value: ConversationRecord;
  };
  messagesCache: {
    key: string;
    value: ChatMessageRecord;
  };
  ratingsCache: {
    key: string;
    value: TripRatingRecord;
  };
  complaintsCache: {
    key: string;
    value: ComplaintRecord;
  };
}

const DB_NAME = 'alawayn-offline-db';
const DB_VERSION = 8;

const DB_OPEN_TIMEOUT_MS = 3500;

let dbPromise: Promise<IDBPDatabase<AlaWaynDB>> | null = null;

function isDbDebugEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (window.location.search.includes('debug=1')) return true;
    return window.localStorage.getItem('alawayn_debug') === '1';
  } catch {
    return false;
  }
}

function getOfflineDb() {
  if (!dbPromise) {
    let settled = false;
    let timerId: number | undefined;

    const openTask = openDB<AlaWaynDB>(DB_NAME, DB_VERSION, {
      blocked() {
        if (isDbDebugEnabled()) {
          console.warn('[offlineDb] openDB blocked by another tab/connection');
        }
      },
      blocking() {
        if (isDbDebugEnabled()) {
          console.warn('[offlineDb] closing stale connection for version upgrade');
        }
        const current = dbPromise;
        dbPromise = null;
        current?.then((d) => d.close()).catch(() => {});
      },
      terminated() {
        if (isDbDebugEnabled()) {
          console.warn('[offlineDb] connection terminated unexpectedly');
        }
        dbPromise = null;
      },
      upgrade(database) {
        if (!database.objectStoreNames.contains('session')) {
          database.createObjectStore('session', { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains('policies')) {
          database.createObjectStore('policies', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('usersCache')) {
          database.createObjectStore('usersCache', { keyPath: 'uid' });
        }
        if (!database.objectStoreNames.contains('auditCache')) {
          database.createObjectStore('auditCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('settings')) {
          database.createObjectStore('settings', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('syncQueue')) {
          database.createObjectStore('syncQueue', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains('areasCache')) {
          database.createObjectStore('areasCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('areaPlacesCache')) {
          database.createObjectStore('areaPlacesCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('driversCache')) {
          database.createObjectStore('driversCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('locationCache')) {
          database.createObjectStore('locationCache', { keyPath: 'uid' });
        }
        if (!database.objectStoreNames.contains('driverLocationsCache')) {
          database.createObjectStore('driverLocationsCache', { keyPath: 'driverId' });
        }
        if (!database.objectStoreNames.contains('routesCache')) {
          database.createObjectStore('routesCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('pricingCache')) {
          database.createObjectStore('pricingCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('tripRequestsCache')) {
          database.createObjectStore('tripRequestsCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('tripsCache')) {
          database.createObjectStore('tripsCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('schedulesCache')) {
          database.createObjectStore('schedulesCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('notificationsCache')) {
          database.createObjectStore('notificationsCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('conversationsCache')) {
          database.createObjectStore('conversationsCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('messagesCache')) {
          database.createObjectStore('messagesCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('ratingsCache')) {
          database.createObjectStore('ratingsCache', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('complaintsCache')) {
          database.createObjectStore('complaintsCache', { keyPath: 'id' });
        }
      },
    });

    const timeoutTask = new Promise<never>((_, reject) => {
      if (typeof window === 'undefined') return;
      timerId = window.setTimeout(() => {
        if (!settled) {
          reject(new Error('IndexedDB open timeout'));
        }
      }, DB_OPEN_TIMEOUT_MS);
    });

    dbPromise = Promise.race([openTask, timeoutTask]).then(
      (database) => {
        settled = true;
        if (timerId !== undefined && typeof window !== 'undefined') {
          window.clearTimeout(timerId);
        }
        return database;
      },
      (err) => {
        settled = true;
        if (timerId !== undefined && typeof window !== 'undefined') {
          window.clearTimeout(timerId);
        }
        dbPromise = null;
        if (isDbDebugEnabled()) {
          console.warn('[offlineDb] openDB failed or restricted', err);
        }
        throw err;
      }
    );
  }
  return dbPromise;
}

export async function saveOfflineSession(
  profile: UserProfile,
  moderator?: ModeratorRecord | null
): Promise<void> {
  const db = await getOfflineDb();
  await db.put('session', {
    key: 'current_user',
    profile: { ...profile, createdAt: undefined, updatedAt: undefined },
    moderator: moderator ? { ...moderator, createdAt: undefined, updatedAt: undefined } : null,
    savedAt: new Date().toISOString(),
  });
}

export async function getOfflineSession(): Promise<{
  profile: UserProfile;
  moderator?: ModeratorRecord | null;
  savedAt: string;
} | null> {
  try {
    const db = await getOfflineDb();
    const item = await db.get('session', 'current_user');
    if (!item) return null;
    return {
      profile: item.profile,
      moderator: item.moderator ?? null,
      savedAt: item.savedAt,
    };
  } catch {
    return null;
  }
}

export async function clearOfflineSession(): Promise<void> {
  try {
    const db = await getOfflineDb();
    await db.delete('session', 'current_user');
  } catch {
    // ignore IndexedDB delete errors
  }
}

export async function saveRememberedLoginHint(phone: string, fullName: string): Promise<void> {
  try {
    const db = await getOfflineDb();
    await db.put('meta', {
      key: 'remembered_login_hint',
      value: JSON.stringify({ phone, fullName }),
    });
  } catch {
    // ignore IndexedDB errors
  }
}

export async function getRememberedLoginHint(): Promise<{
  phone: string;
  fullName: string;
} | null> {
  try {
    const db = await getOfflineDb();
    const item = await db.get('meta', 'remembered_login_hint');
    if (!item?.value) return null;
    const parsed = JSON.parse(item.value) as { phone?: unknown; fullName?: unknown };
    return {
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
    };
  } catch {
    return null;
  }
}

export async function cachePolicy(policy: PolicyDocument): Promise<void> {
  const db = await getOfflineDb();
  await db.put('policies', { ...policy, updatedAt: undefined });
}

export async function getCachedPolicy(id: string): Promise<PolicyDocument | null> {
  try {
    const db = await getOfflineDb();
    return (await db.get('policies', id)) ?? null;
  } catch {
    return null;
  }
}

export async function cacheUsersList(users: UserProfile[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('usersCache', 'readwrite');
  await tx.store.clear();
  for (const user of users) {
    await tx.store.put({ ...user, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedUsersList(): Promise<UserProfile[]> {
  const db = await getOfflineDb();
  return db.getAll('usersCache');
}

export async function cacheAuditLogs(logs: (AuditLogEntry & { id: string })[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('auditCache', 'readwrite');
  await tx.store.clear();
  for (const log of logs) {
    await tx.store.put({ ...log, createdAt: String(log.createdAt ?? '') });
  }
  await tx.done;
}

export async function getCachedAuditLogs(): Promise<(AuditLogEntry & { id: string })[]> {
  const db = await getOfflineDb();
  return db.getAll('auditCache');
}

export async function cacheAppSettings(settings: AppSettings): Promise<void> {
  const db = await getOfflineDb();
  await db.put('settings', { ...settings, updatedAt: undefined });
}

export async function getCachedAppSettings(): Promise<AppSettings | null> {
  const db = await getOfflineDb();
  return (await db.get('settings', 'global')) ?? null;
}

function notifySyncQueueChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('alawayn:queue-changed'));
  }
}

export async function enqueueOfflineOperation(
  item: Omit<OfflineQueueItem, 'id' | 'createdAt' | 'retries'>,
  options?: { replaceExisting?: boolean }
): Promise<OfflineQueueItem> {
  const db = await getOfflineDb();
  const existing = await db.getAll('syncQueue');
  const dup = existing.find((e) => e.clientRequestId === item.clientRequestId);
  if (dup && !options?.replaceExisting) return dup;

  const entry: OfflineQueueItem = {
    ...item,
    id: item.clientRequestId,
    createdAt: new Date().toISOString(),
    retries: 0,
  };
  await db.put('syncQueue', entry);
  notifySyncQueueChanged();
  return entry;
}

export async function getPendingOperations(): Promise<OfflineQueueItem[]> {
  try {
    const db = await getOfflineDb();
    const all = await db.getAll('syncQueue');
    return all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return [];
  }
}

export async function removePendingOperation(id: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('syncQueue', id);
  notifySyncQueueChanged();
}

export async function resetPendingOperationRetry(id: string): Promise<void> {
  const db = await getOfflineDb();
  const item = await db.get('syncQueue', id);
  if (item) {
    item.retries = 0;
    delete item.lastError;
    await db.put('syncQueue', item);
    notifySyncQueueChanged();
  }
}

export async function updatePendingOperationError(id: string, errMsg: string): Promise<void> {
  const db = await getOfflineDb();
  const item = await db.get('syncQueue', id);
  if (item) {
    item.retries += 1;
    item.lastError = errMsg;
    await db.put('syncQueue', item);
    notifySyncQueueChanged();
  }
}

export async function setLastSyncTime(iso: string): Promise<void> {
  const db = await getOfflineDb();
  await db.put('meta', { key: 'lastSyncAt', value: iso });
}

export async function getLastSyncTime(): Promise<string | null> {
  try {
    const db = await getOfflineDb();
    const item = await db.get('meta', 'lastSyncAt');
    return item?.value ?? null;
  } catch {
    return null;
  }
}

export interface OfflineMapPackMeta {
  cachedTiles: number;
  totalTiles: number;
  areasCount: number;
  placesCount: number;
  downloadedAt: string;
}

export async function saveOfflineMapMeta(meta: OfflineMapPackMeta): Promise<void> {
  const db = await getOfflineDb();
  await db.put('meta', { key: 'offlineMapPack', value: JSON.stringify(meta) });
}

export async function getOfflineMapMeta(): Promise<OfflineMapPackMeta | null> {
  try {
    const db = await getOfflineDb();
    const item = await db.get('meta', 'offlineMapPack');
    if (!item?.value) return null;
    return JSON.parse(item.value) as OfflineMapPackMeta;
  } catch {
    return null;
  }
}

export async function cacheAreasList(areas: AdenArea[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('areasCache', 'readwrite');
  await tx.store.clear();
  for (const area of areas) {
    await tx.store.put({ ...area, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedAreasList(): Promise<AdenArea[]> {
  const db = await getOfflineDb();
  return db.getAll('areasCache');
}

export async function cacheAreaPlacesList(places: AreaPlace[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('areaPlacesCache', 'readwrite');
  await tx.store.clear();
  for (const place of places) {
    await tx.store.put({ ...place, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedAreaPlacesList(): Promise<AreaPlace[]> {
  const db = await getOfflineDb();
  return db.getAll('areaPlacesCache');
}

export async function cacheDriversList(drivers: DriverRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('driversCache', 'readwrite');
  await tx.store.clear();
  for (const driver of drivers) {
    await tx.store.put({ ...driver, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function upsertCachedDriversList(drivers: DriverRecord[]): Promise<void> {
  if (drivers.length === 0) return;
  const db = await getOfflineDb();
  const tx = db.transaction('driversCache', 'readwrite');
  for (const driver of drivers) {
    await tx.store.put({ ...driver, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedDriversList(): Promise<DriverRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('driversCache');
}

export async function cacheUserLocation(loc: UserLocationRecord): Promise<void> {
  const db = await getOfflineDb();
  await db.put('locationCache', loc);
}

export async function getCachedUserLocation(uid: string): Promise<UserLocationRecord | null> {
  const db = await getOfflineDb();
  return (await db.get('locationCache', uid)) ?? null;
}

export async function cacheDriverLocationsList(locs: DriverLocationRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('driverLocationsCache', 'readwrite');
  await tx.store.clear();
  for (const loc of locs) {
    await tx.store.put(loc);
  }
  await tx.done;
}

export async function getCachedDriverLocationsList(): Promise<DriverLocationRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('driverLocationsCache');
}

export async function cacheRoutesList(routes: TransitRoute[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('routesCache', 'readwrite');
  await tx.store.clear();
  for (const r of routes) {
    await tx.store.put({ ...r, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedRoutesList(): Promise<TransitRoute[]> {
  const db = await getOfflineDb();
  return db.getAll('routesCache');
}

export async function cachePricingRulesList(rules: PricingRule[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('pricingCache', 'readwrite');
  await tx.store.clear();
  for (const r of rules) {
    await tx.store.put({ ...r, createdAt: undefined, updatedAt: undefined });
  }
  await tx.done;
}

export async function getCachedPricingRulesList(): Promise<PricingRule[]> {
  const db = await getOfflineDb();
  return db.getAll('pricingCache');
}

export async function cacheTripRequestsList(requests: TripRequestRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('tripRequestsCache', 'readwrite');
  for (const req of requests) {
    await tx.store.put({ ...req });
  }
  await tx.done;
}

export async function getCachedTripRequestsList(): Promise<TripRequestRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('tripRequestsCache');
}

export async function cacheTripsList(trips: TripRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('tripsCache', 'readwrite');
  for (const t of trips) {
    await tx.store.put({ ...t });
  }
  await tx.done;
}

export async function getCachedTripsList(): Promise<TripRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('tripsCache');
}

export async function cacheSchedulesList(schedules: TripScheduleRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('schedulesCache', 'readwrite');
  for (const s of schedules) {
    await tx.store.put({ ...s });
  }
  await tx.done;
}

export async function getCachedSchedulesList(): Promise<TripScheduleRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('schedulesCache');
}

export async function cacheNotificationsList(items: NotificationRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('notificationsCache', 'readwrite');
  for (const n of items) {
    await tx.store.put({ ...n });
  }
  await tx.done;
}

export async function getCachedNotificationsList(): Promise<NotificationRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('notificationsCache');
}

export async function cacheConversationsList(convs: ConversationRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('conversationsCache', 'readwrite');
  for (const c of convs) {
    await tx.store.put({ ...c });
  }
  await tx.done;
}

export async function getCachedConversationsList(): Promise<ConversationRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('conversationsCache');
}

export async function cacheMessagesList(messages: ChatMessageRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('messagesCache', 'readwrite');
  for (const m of messages) {
    await tx.store.put({ ...m });
  }
  await tx.done;
}

export async function getCachedMessagesList(conversationId?: string): Promise<ChatMessageRecord[]> {
  const db = await getOfflineDb();
  const all = await db.getAll('messagesCache');
  return conversationId ? all.filter((m) => m.conversationId === conversationId) : all;
}

export async function cacheRatingsList(ratings: TripRatingRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('ratingsCache', 'readwrite');
  for (const r of ratings) {
    await tx.store.put({ ...r });
  }
  await tx.done;
}

export async function getCachedRatingsList(): Promise<TripRatingRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('ratingsCache');
}

export async function cacheComplaintsList(complaints: ComplaintRecord[]): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction('complaintsCache', 'readwrite');
  for (const c of complaints) {
    await tx.store.put({ ...c });
  }
  await tx.done;
}

export async function getCachedComplaintsList(): Promise<ComplaintRecord[]> {
  const db = await getOfflineDb();
  return db.getAll('complaintsCache');
}

export async function upsertCachedDriver(driver: DriverRecord): Promise<void> {
  const db = await getOfflineDb();
  await db.put('driversCache', { ...driver, createdAt: undefined, updatedAt: undefined });
}

export async function upsertCachedDriverLocation(loc: DriverLocationRecord): Promise<void> {
  const db = await getOfflineDb();
  await db.put('driverLocationsCache', { ...loc });
}

export async function markCachedNotificationRead(id: string, readAt: string): Promise<void> {
  const db = await getOfflineDb();
  const existing = await db.get('notificationsCache', id);
  if (existing) {
    await db.put('notificationsCache', { ...existing, isRead: true, readAt });
  }
}

export async function upsertCachedConversation(conv: ConversationRecord): Promise<void> {
  const db = await getOfflineDb();
  await db.put('conversationsCache', { ...conv });
}

export async function upsertCachedMessage(msg: ChatMessageRecord): Promise<void> {
  const db = await getOfflineDb();
  await db.put('messagesCache', { ...msg });
}

export async function deleteCachedMessage(id: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('messagesCache', id);
}

