import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AdenArea,
  AppSettings,
  AreaPlace,
  AuditLogEntry,
  DriverRecord,
  ModeratorRecord,
  OfflineQueueItem,
  PolicyDocument,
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
}

const DB_NAME = 'alawayn-offline-db';
const DB_VERSION = 4;

let dbPromise: Promise<IDBPDatabase<AlaWaynDB>> | null = null;

function getOfflineDb() {
  if (!dbPromise) {
    dbPromise = openDB<AlaWaynDB>(DB_NAME, DB_VERSION, {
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
      },
    });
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
  const db = await getOfflineDb();
  const item = await db.get('session', 'current_user');
  if (!item) return null;
  return {
    profile: item.profile,
    moderator: item.moderator ?? null,
    savedAt: item.savedAt,
  };
}

export async function clearOfflineSession(): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('session', 'current_user');
}

export async function cachePolicy(policy: PolicyDocument): Promise<void> {
  const db = await getOfflineDb();
  await db.put('policies', { ...policy, updatedAt: undefined });
}

export async function getCachedPolicy(id: string): Promise<PolicyDocument | null> {
  const db = await getOfflineDb();
  return (await db.get('policies', id)) ?? null;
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
  return entry;
}

export async function getPendingOperations(): Promise<OfflineQueueItem[]> {
  const db = await getOfflineDb();
  return db.getAll('syncQueue');
}

export async function removePendingOperation(id: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('syncQueue', id);
}

export async function updatePendingOperationError(id: string, errMsg: string): Promise<void> {
  const db = await getOfflineDb();
  const item = await db.get('syncQueue', id);
  if (item) {
    item.retries += 1;
    item.lastError = errMsg;
    await db.put('syncQueue', item);
  }
}

export async function setLastSyncTime(iso: string): Promise<void> {
  const db = await getOfflineDb();
  await db.put('meta', { key: 'lastSyncAt', value: iso });
}

export async function getLastSyncTime(): Promise<string | null> {
  const db = await getOfflineDb();
  const item = await db.get('meta', 'lastSyncAt');
  return item?.value ?? null;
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
  const db = await getOfflineDb();
  const item = await db.get('meta', 'offlineMapPack');
  if (!item?.value) return null;
  try {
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
