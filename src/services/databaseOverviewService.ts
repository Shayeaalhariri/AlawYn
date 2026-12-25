import { auth } from '../lib/firebase';

export interface B2OverviewSnapshot {
  configured: boolean;
  enabled: boolean;
  activeProvider: 'b2' | 'none';
  totalFiles: number;
  totalBytes: number;
  usedMB: number;
  usedGB: number;
  freeTierLimitGB: number;
  remainingGB: number;
  usagePercent: number;
  byCategory: Record<string, { files: number; bytes: number }>;
  truncated: boolean;
  error?: string;
  scannedAt: string;
}

export interface FirestoreCollectionStat {
  collection: string;
  labelAr: string;
  accessible: boolean;
  docCount: number;
  sampledDocs: number;
  estimatedBytes: number;
  estimatedMB: number;
  maxDocBytes: number;
  nearLimitDocs: number;
  legacyBase64Count: number;
  b2ImageCount: number;
  note?: string;
}

export interface DatabasesOverviewResponse {
  ok: true;
  checkedAt: string;
  cached: boolean;
  cacheTtlSeconds: number;
  b2: B2OverviewSnapshot;
  firestore: {
    databaseId: string;
    region: string;
    totalDocs: number;
    estimatedTotalBytes: number;
    estimatedTotalMB: number;
    legacyBase64Total: number;
    b2ImageTotal: number;
    nearLimitTotal: number;
    collections: FirestoreCollectionStat[];
    checkedAt: string;
  };
  r2Standby: {
    enabled: boolean;
    standbyPresent: boolean;
    labelAr: string;
  };
  alerts: Array<{
    level: 'info' | 'warning' | 'critical';
    source: 'b2' | 'firestore' | 'r2';
    message: string;
  }>;
}

export interface BrowserStorageEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  usageMB: number;
  quotaMB: number;
  usagePercent: number;
  indexedDbCount: number | null;
  indexedDbNames: string[];
}

export async function fetchDatabasesOverview(forceRefresh = false): Promise<DatabasesOverviewResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('يرجى تسجيل الدخول بحساب المدير الأعلى أولاً.');
  }
  const idToken = await user.getIdToken();
  const query = forceRefresh ? '?refresh=1' : '';
  const res = await fetch(`/api/admin/databases-overview${query}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  const json = (await res.json().catch(() => ({}))) as Partial<DatabasesOverviewResponse> & {
    error?: string;
  };
  if (!res.ok || !json.ok || !json.b2 || !json.firestore || !json.r2Standby) {
    throw new Error(json.error || `تعذر جلب حالة قواعد البيانات والتخزين (${res.status}).`);
  }

  return json as DatabasesOverviewResponse;
}

export async function estimateBrowserStorage(): Promise<BrowserStorageEstimate> {
  const result: BrowserStorageEstimate = {
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    usageMB: 0,
    quotaMB: 0,
    usagePercent: 0,
    indexedDbCount: null,
    indexedDbNames: [],
  };

  if (typeof navigator === 'undefined') return result;

  try {
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      const usage = Number(est.usage || 0);
      const quota = Number(est.quota || 0);
      result.supported = true;
      result.usageBytes = usage;
      result.quotaBytes = quota;
      result.usageMB = Number((usage / (1024 * 1024)).toFixed(2));
      result.quotaMB = Number((quota / (1024 * 1024)).toFixed(1));
      result.usagePercent =
        quota > 0 ? Number(Math.min(100, (usage / quota) * 100).toFixed(2)) : 0;
    }
  } catch {
    // Keep unsupported fallback safely
  }

  try {
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      const names = dbs
        .map((d) => String(d.name || '').trim())
        .filter(Boolean);
      result.indexedDbCount = names.length;
      result.indexedDbNames = names.slice(0, 6);
    }
  } catch {
    // Firefox/private modes may block indexedDB.databases()
  }

  return result;
}
