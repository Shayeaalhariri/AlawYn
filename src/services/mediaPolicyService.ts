import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  EffectiveMediaPolicy,
  MediaOverrideMode,
  MediaPolicySettings,
  MediaUploadContext,
  MediaUserOverride,
  RoleMediaPolicy,
  UserProfile,
  UserRole,
} from '../types';
import type { R2MediaCategory } from './r2MediaService';
import { sanitizeString, writeAuditLog } from './userService';

export const GLOBAL_MEDIA_POLICY_DOC_ID = 'global';

const DEFAULT_ROLE_POLICY: RoleMediaPolicy = {
  uploadMode: 'inherit',
  downloadMode: 'inherit',
};

export const DEFAULT_MEDIA_POLICY: MediaPolicySettings = {
  id: GLOBAL_MEDIA_POLICY_DOC_ID,
  globalAllowUpload: true,
  globalAllowDownload: true,
  rolePolicies: {
    super_admin: { ...DEFAULT_ROLE_POLICY },
    moderator: { ...DEFAULT_ROLE_POLICY },
    driver: { ...DEFAULT_ROLE_POLICY },
    passenger: { ...DEFAULT_ROLE_POLICY },
  },
  exemptDriverPersonalPhotoUpload: true,
  updatedBy: '',
};

export const DEFAULT_EFFECTIVE_MEDIA_POLICY: EffectiveMediaPolicy = {
  allowUpload: true,
  allowDownload: true,
  uploadSource: 'global',
  downloadSource: 'global',
  exemptDriverPersonalPhotoUpload: true,
  loadedFromServer: false,
};

export function normalizeOverrideMode(raw: unknown): MediaOverrideMode {
  if (raw === 'allow' || raw === 'deny' || raw === 'inherit') return raw;
  return 'inherit';
}

export function normalizeMediaPolicyDoc(raw: unknown): MediaPolicySettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_MEDIA_POLICY;
  const obj = raw as Record<string, unknown>;
  const roles = (obj.rolePolicies || {}) as Record<string, Partial<RoleMediaPolicy> | undefined>;
  const parseRole = (role: UserRole): RoleMediaPolicy => ({
    uploadMode: normalizeOverrideMode(roles[role]?.uploadMode),
    downloadMode: normalizeOverrideMode(roles[role]?.downloadMode),
  });

  return {
    id: GLOBAL_MEDIA_POLICY_DOC_ID,
    globalAllowUpload: obj.globalAllowUpload !== false,
    globalAllowDownload: obj.globalAllowDownload !== false,
    rolePolicies: {
      super_admin: parseRole('super_admin'),
      moderator: parseRole('moderator'),
      driver: parseRole('driver'),
      passenger: parseRole('passenger'),
    },
    // Always permanently true per security & onboarding requirements.
    exemptDriverPersonalPhotoUpload: true,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : '',
    updatedAt: obj.updatedAt,
  };
}

export function normalizeMediaUserOverrideDoc(
  uid: string,
  raw: unknown
): MediaUserOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const role: UserRole =
    obj.role === 'super_admin' ||
    obj.role === 'moderator' ||
    obj.role === 'driver' ||
    obj.role === 'passenger'
      ? obj.role
      : 'passenger';

  return {
    uid: typeof obj.uid === 'string' && obj.uid.trim() ? obj.uid.trim() : uid,
    fullName: typeof obj.fullName === 'string' && obj.fullName.trim() ? obj.fullName.trim() : 'مستخدم',
    role,
    uploadMode: normalizeOverrideMode(obj.uploadMode),
    downloadMode: normalizeOverrideMode(obj.downloadMode),
    note: typeof obj.note === 'string' ? obj.note : '',
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : '',
    updatedAt: obj.updatedAt,
  };
}

/**
 * Strict permanent exemption:
 * Personal/ID photo uploaded in the Add New Driver / Driver Registration form
 * is unconditionally exempt from global, role, and per-user upload bans.
 */
export function isDriverPersonalPhotoUploadExempt(
  category: R2MediaCategory,
  uploadContext?: MediaUploadContext
): boolean {
  return category === 'kyc' && (!uploadContext || uploadContext === 'driver_personal_photo');
}

export function resolveEffectiveMediaPolicyClient(params: {
  role: UserRole;
  globalPolicy: MediaPolicySettings;
  userOverride: MediaUserOverride | null;
  loadedFromServer?: boolean;
}): EffectiveMediaPolicy {
  const { role, globalPolicy, userOverride, loadedFromServer = true } = params;
  const rolePolicy = globalPolicy.rolePolicies[role] || DEFAULT_ROLE_POLICY;

  let allowUpload = globalPolicy.globalAllowUpload;
  let uploadSource: EffectiveMediaPolicy['uploadSource'] = 'global';
  if (rolePolicy.uploadMode === 'allow') {
    allowUpload = true;
    uploadSource = 'role';
  } else if (rolePolicy.uploadMode === 'deny') {
    allowUpload = false;
    uploadSource = 'role';
  }
  if (userOverride?.uploadMode === 'allow') {
    allowUpload = true;
    uploadSource = 'user_override';
  } else if (userOverride?.uploadMode === 'deny') {
    allowUpload = false;
    uploadSource = 'user_override';
  }

  let allowDownload = globalPolicy.globalAllowDownload;
  let downloadSource: EffectiveMediaPolicy['downloadSource'] = 'global';
  if (rolePolicy.downloadMode === 'allow') {
    allowDownload = true;
    downloadSource = 'role';
  } else if (rolePolicy.downloadMode === 'deny') {
    allowDownload = false;
    downloadSource = 'role';
  }
  if (userOverride?.downloadMode === 'allow') {
    allowDownload = true;
    downloadSource = 'user_override';
  } else if (userOverride?.downloadMode === 'deny') {
    allowDownload = false;
    downloadSource = 'user_override';
  }

  return {
    allowUpload,
    allowDownload,
    uploadSource,
    downloadSource,
    exemptDriverPersonalPhotoUpload: true,
    loadedFromServer,
  };
}

async function invalidateServerMediaPolicyCache(targetUid?: string): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    const idToken = await auth.currentUser.getIdToken();
    await fetch('/api/admin/media-policy/invalidate', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(targetUid ? { targetUid } : {}),
    });
  } catch {
    // Server cache TTL is 5 seconds, so policy updates propagate automatically.
  }
}

export async function fetchGlobalMediaPolicy(): Promise<MediaPolicySettings> {
  if (!auth.currentUser) return DEFAULT_MEDIA_POLICY;
  const path = `media_policies/${GLOBAL_MEDIA_POLICY_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, 'media_policies', GLOBAL_MEDIA_POLICY_DOC_ID));
    if (!snap.exists()) return DEFAULT_MEDIA_POLICY;
    return normalizeMediaPolicyDoc(snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchOwnMediaUserOverride(uid: string): Promise<MediaUserOverride | null> {
  if (!auth.currentUser || !uid) return null;
  const path = `media_user_overrides/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'media_user_overrides', uid));
    if (!snap.exists()) return null;
    return normalizeMediaUserOverrideDoc(uid, snap.data());
  } catch {
    return null;
  }
}

export async function fetchAllMediaUserOverrides(): Promise<MediaUserOverride[]> {
  if (!auth.currentUser) return [];
  const path = 'media_user_overrides';
  try {
    const snap = await getDocs(collection(db, path));
    const list: MediaUserOverride[] = [];
    snap.forEach((docSnap) => {
      const normalized = normalizeMediaUserOverrideDoc(docSnap.id, docSnap.data());
      if (normalized) list.push(normalized);
    });
    return list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveGlobalMediaPolicy(params: {
  actor: UserProfile;
  next: Pick<MediaPolicySettings, 'globalAllowUpload' | 'globalAllowDownload' | 'rolePolicies'>;
  previous: MediaPolicySettings;
}): Promise<MediaPolicySettings> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يلزم اتصال بالإنترنت لحفظ إعدادات صلاحيات الصور.');
  }

  const payload = {
    id: GLOBAL_MEDIA_POLICY_DOC_ID,
    globalAllowUpload: Boolean(params.next.globalAllowUpload),
    globalAllowDownload: Boolean(params.next.globalAllowDownload),
    rolePolicies: {
      super_admin: {
        uploadMode: normalizeOverrideMode(params.next.rolePolicies.super_admin.uploadMode),
        downloadMode: normalizeOverrideMode(params.next.rolePolicies.super_admin.downloadMode),
      },
      moderator: {
        uploadMode: normalizeOverrideMode(params.next.rolePolicies.moderator.uploadMode),
        downloadMode: normalizeOverrideMode(params.next.rolePolicies.moderator.downloadMode),
      },
      driver: {
        uploadMode: normalizeOverrideMode(params.next.rolePolicies.driver.uploadMode),
        downloadMode: normalizeOverrideMode(params.next.rolePolicies.driver.downloadMode),
      },
      passenger: {
        uploadMode: normalizeOverrideMode(params.next.rolePolicies.passenger.uploadMode),
        downloadMode: normalizeOverrideMode(params.next.rolePolicies.passenger.downloadMode),
      },
    },
    exemptDriverPersonalPhotoUpload: true,
    updatedBy: params.actor.uid,
    updatedAt: serverTimestamp(),
  };

  const path = `media_policies/${GLOBAL_MEDIA_POLICY_DOC_ID}`;
  try {
    await setDoc(doc(db, 'media_policies', GLOBAL_MEDIA_POLICY_DOC_ID), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await invalidateServerMediaPolicyCache();

  await writeAuditLog({
    actorUid: params.actor.uid,
    actorName: params.actor.fullName,
    actorRole: params.actor.role,
    actionType: 'media_policy_updated',
    targetType: 'media_policy',
    targetId: GLOBAL_MEDIA_POLICY_DOC_ID,
    previousValue: JSON.stringify({
      globalAllowUpload: params.previous.globalAllowUpload,
      globalAllowDownload: params.previous.globalAllowDownload,
      rolePolicies: params.previous.rolePolicies,
    }),
    newValue: JSON.stringify({
      globalAllowUpload: payload.globalAllowUpload,
      globalAllowDownload: payload.globalAllowDownload,
      rolePolicies: payload.rolePolicies,
      exemptDriverPersonalPhotoUpload: true,
    }),
  });

  return {
    ...payload,
    exemptDriverPersonalPhotoUpload: true,
  };
}

export async function saveMediaUserOverride(params: {
  actor: UserProfile;
  target: Pick<UserProfile, 'uid' | 'fullName' | 'role'>;
  uploadMode: MediaOverrideMode;
  downloadMode: MediaOverrideMode;
  note: string;
  previous?: MediaUserOverride | null;
}): Promise<MediaUserOverride> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يلزم اتصال بالإنترنت لحفظ استثناء المستخدم.');
  }

  const cleanUid = params.target.uid.trim();
  const payload = {
    uid: cleanUid,
    fullName: sanitizeString(params.target.fullName || 'مستخدم', 100) || 'مستخدم',
    role: params.target.role,
    uploadMode: normalizeOverrideMode(params.uploadMode),
    downloadMode: normalizeOverrideMode(params.downloadMode),
    note: sanitizeString(params.note || '', 250),
    updatedBy: params.actor.uid,
    updatedAt: serverTimestamp(),
  };

  const path = `media_user_overrides/${cleanUid}`;
  try {
    await setDoc(doc(db, 'media_user_overrides', cleanUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await invalidateServerMediaPolicyCache(cleanUid);

  await writeAuditLog({
    actorUid: params.actor.uid,
    actorName: params.actor.fullName,
    actorRole: params.actor.role,
    actionType: 'media_user_override_updated',
    targetType: 'media_user_override',
    targetId: cleanUid,
    previousValue: params.previous
      ? JSON.stringify({
          uploadMode: params.previous.uploadMode,
          downloadMode: params.previous.downloadMode,
          note: params.previous.note,
        })
      : '',
    newValue: JSON.stringify({
      fullName: payload.fullName,
      role: payload.role,
      uploadMode: payload.uploadMode,
      downloadMode: payload.downloadMode,
      note: payload.note,
    }),
  });

  return payload;
}

export async function deleteMediaUserOverride(params: {
  actor: UserProfile;
  existing: MediaUserOverride;
}): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يلزم اتصال بالإنترنت لحذف استثناء المستخدم.');
  }

  const path = `media_user_overrides/${params.existing.uid}`;
  try {
    await deleteDoc(doc(db, 'media_user_overrides', params.existing.uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await invalidateServerMediaPolicyCache(params.existing.uid);

  await writeAuditLog({
    actorUid: params.actor.uid,
    actorName: params.actor.fullName,
    actorRole: params.actor.role,
    actionType: 'media_user_override_deleted',
    targetType: 'media_user_override',
    targetId: params.existing.uid,
    previousValue: JSON.stringify({
      fullName: params.existing.fullName,
      role: params.existing.role,
      uploadMode: params.existing.uploadMode,
      downloadMode: params.existing.downloadMode,
      note: params.existing.note,
    }),
    newValue: '',
  });
}

export async function fetchServerEffectiveMediaPolicy(): Promise<EffectiveMediaPolicy | null> {
  if (!navigator.onLine || !auth.currentUser) return null;
  try {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch('/api/media/policy', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      allowUpload?: boolean;
      allowDownload?: boolean;
      uploadSource?: EffectiveMediaPolicy['uploadSource'];
      downloadSource?: EffectiveMediaPolicy['downloadSource'];
    };
    return {
      allowUpload: json.allowUpload !== false,
      allowDownload: json.allowDownload !== false,
      uploadSource: json.uploadSource || 'global',
      downloadSource: json.downloadSource || 'global',
      exemptDriverPersonalPhotoUpload: true,
      loadedFromServer: true,
    };
  } catch {
    return null;
  }
}
