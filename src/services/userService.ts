import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheAppSettings,
  cacheAuditLogs,
  cachePolicy,
  cacheUsersList,
  enqueueOfflineOperation,
  getCachedAppSettings,
  getCachedAuditLogs,
  getCachedDriverLocationsList,
  getCachedDriversList,
  getCachedPolicy,
  getCachedUsersList,
  getPendingOperations,
  removePendingOperation,
  saveOfflineSession,
  saveRememberedLoginHint,
  setLastSyncTime,
  updatePendingOperationError,
  upsertCachedConversation,
  upsertCachedDriver,
  upsertCachedDriverLocation,
  upsertCachedMessage,
} from '../lib/offlineDb';
import {
  SHOW_PRICES_PUBLICLY,
  type AppSettings,
  type AuditLogEntry,
  type AuthProviderType,
  type ModeratorPermission,
  type ModeratorRecord,
  type PolicyDocument,
  SUPER_ADMIN_EMAIL,
  type UserProfile,
  type UserRole,
  type UserStatus,
  VALIDATION_LIMITS,
} from '../types';

export const DEFAULT_USAGE_POLICY: PolicyDocument = {
  id: 'usage_policy',
  title: 'سياسة الاستخدام والشروط — منصة على وين',
  version: 1,
  updatedBy: 'system',
  content: `مرحباً بك في منصة «على وين | Ala Wayn» للنقل والمواصلات داخل مدينة عدن.

أولاً: شروط الاستخدام العامة
1. يلتزم المستخدم بتقديم بيانات صحيحة ومحدثة عند التسجيل، وخاصة الاسم الكامل ورقم الهاتف الفعّال.
2. تُستخدم المنصة لربط الركاب بسائقي الباصات والمركبات المعتمدين داخل مدينة عدن وفق التسعيرة الرسمية المعتمدة من إدارة النظام.
3. يُمنع استخدام التطبيق في أي أغراض مخالفة للقانون أو الآداب العامة أو الإساءة للسائقين أو الركاب أو المشرفين.

ثانياً: دقة الموقع والعمل دون إنترنت
1. يعتمد تحديد الموقع المباشر على إشارة GPS وتوفر الاتصال بالإنترنت؛ وفي حال انقطاع الإنترنت تُعرض آخر بيانات محفوظة محلياً مع توضيح وقت آخر تحديث.
2. أي طلبات أو تعديلات تُنشأ أثناء انقطاع الإنترنت تبقى في قائمة الانتظار المحلية ولا تُعدّ مؤكدة حتى تصل إلى الخادم وتتم مزامنتها.

ثالثاً: الخصوصية وحماية البيانات
1. تلتزم المنصة بحماية بيانات المستخدمين الشخصية (أرقام الهواتف، العناوين، ووثائق السائقين) وعدم مشاركتها مع أطراف غير مخولة.
2. تخضع البلاغات والشكاوى والمحادثات المبلغ عنها لمراجعة الإدارة والمشرفين المخولين وفق ضوابط الخصوصية.
3. يحق للمسؤول إيقاف أو تقييد أي حساب يخالف هذه الشروط لحماية سلامة الركاب والسائقين.

بضغطك على «أوافق على الشروط وسياسة الاستخدام»، فإنك تقرّ بقراءة هذه الشروط والالتزام بها.`,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: 'global',
  cityDefault: 'عدن',
  allowDriverSelfRegister: true,
  maintenanceMode: false,
  showPricesPublicly: SHOW_PRICES_PUBLICLY,
  supportPhone: '',
  updatedBy: 'system',
};

export function normalizePhoneNumber(raw: string): string {
  // Strip Unicode directional marks / zero-width chars often pasted from Contacts or WhatsApp
  const strippedMarks = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  // Translate Arabic-Indic (٠-٩) and Extended Arabic-Indic/Persian (۰-۹) numerals to ASCII digits
  const westernized = strippedMarks
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
  const cleaned = westernized.replace(/[\s\-()._]/g, '');

  // Convert 00 international prefix (e.g. 00967771234567 -> +967771234567)
  const plusNormalized = /^00[1-9][0-9]{6,14}$/.test(cleaned)
    ? `+${cleaned.slice(2)}`
    : cleaned;

  // Handle Yemen local formats and accidental 0 after +967 / 967 (e.g. +9670771234567 -> +967771234567)
  if (/^7[0-9]{8}$/.test(plusNormalized)) {
    return `+967${plusNormalized}`;
  }
  if (/^07[0-9]{8}$/.test(plusNormalized)) {
    return `+967${plusNormalized.slice(1)}`;
  }
  if (/^96707[0-9]{8}$/.test(plusNormalized)) {
    return `+967${plusNormalized.slice(4)}`;
  }
  if (/^\+96707[0-9]{8}$/.test(plusNormalized)) {
    return `+967${plusNormalized.slice(5)}`;
  }
  if (/^9677[0-9]{8}$/.test(plusNormalized)) {
    return `+${plusNormalized}`;
  }
  if (/^\+9677[0-9]{8}$/.test(plusNormalized)) {
    return plusNormalized;
  }
  if (/^[1-9][0-9]{6,14}$/.test(plusNormalized)) {
    return `+${plusNormalized}`;
  }
  if (/^\+[1-9][0-9]{6,14}$/.test(plusNormalized)) {
    return plusNormalized;
  }
  return plusNormalized;
}

export function phoneToRegistryKey(rawPhone: string): string {
  return normalizePhoneNumber(rawPhone).replace(/^\+/, '');
}

const PHONE_AUTH_EMAIL_DOMAIN = 'phone.alawayn.app';

export function phoneToAuthEmail(rawPhone: string): string {
  const normalized = normalizePhoneNumber(rawPhone);
  const digits = normalized.replace(/[^0-9]/g, '');
  if (!/^[0-9]{7,15}$/.test(digits)) {
    throw new Error('يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً).');
  }
  return `phone_${digits}@${PHONE_AUTH_EMAIL_DOMAIN}`;
}

export function extractPhoneFromAuthEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const match = /^phone_([0-9]{7,15})@phone\.alawayn\.app$/i.exec(email.trim());
  return match ? `+${match[1]}` : null;
}

const DUPLICATE_PHONE_MSG =
  'رقم الهاتف هذا مسجّل ومرتبط بحساب آخر بالفعل. لكل رقم هاتف حساب واحد فقط ولا يُسمح بتعدد الحسابات لنفس الرقم.';

function isPermissionOrDuplicateError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  const code =
    typeof (error as { code?: unknown } | null)?.code === 'string'
      ? String((error as { code?: string }).code).toLowerCase()
      : '';
  return (
    code.includes('permission-denied') ||
    code.includes('already-exists') ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('already-exists')
  );
}

export async function checkPhoneAvailability(
  rawPhone: string,
  currentUid?: string
): Promise<{
  available: boolean;
  phoneKey: string;
  normalizedPhone: string;
  reason?: string;
}> {
  const normalizedPhone = normalizePhoneNumber(rawPhone);
  const phoneKey = normalizedPhone.replace(/^\+/, '');
  if (!/^[0-9]{7,15}$/.test(phoneKey)) {
    return {
      available: false,
      phoneKey,
      normalizedPhone,
      reason: 'يرجى إدخال رقم هاتف صحيح (مثال: 771234567 أو +967771234567).',
    };
  }

  if (!navigator.onLine || !auth.currentUser) {
    return { available: true, phoneKey, normalizedPhone };
  }

  try {
    const snap = await getDoc(doc(db, 'phone_registry', phoneKey));
    if (snap.exists()) {
      const ownerUid = String((snap.data() as { ownerUid?: unknown }).ownerUid ?? '');
      if (currentUid && ownerUid === currentUid) {
        return { available: true, phoneKey, normalizedPhone };
      }
      return {
        available: false,
        phoneKey,
        normalizedPhone,
        reason: DUPLICATE_PHONE_MSG,
      };
    }
    return { available: true, phoneKey, normalizedPhone };
  } catch (err) {
    if (isPermissionOrDuplicateError(err)) {
      return {
        available: false,
        phoneKey,
        normalizedPhone,
        reason: DUPLICATE_PHONE_MSG,
      };
    }
    return { available: true, phoneKey, normalizedPhone };
  }
}

export async function ensurePhoneRegistryForExistingUser(profile: UserProfile): Promise<void> {
  if (!navigator.onLine || !auth.currentUser || auth.currentUser.uid !== profile.uid) return;
  const phoneKey = phoneToRegistryKey(profile.phone);
  if (!/^[0-9]{7,15}$/.test(phoneKey)) return;

  try {
    const regRef = doc(db, 'phone_registry', phoneKey);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(regRef);
      if (!snap.exists()) {
        tx.set(regRef, {
          phoneKey,
          ownerUid: profile.uid,
          authProvider: profile.authProvider,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch {
    // Ignore if already claimed by another user or temporarily unavailable
  }
}

export function validateUserInput(input: {
  fullName: string;
  phone: string;
  email?: string;
  address?: string;
}): string | null {
  const name = input.fullName.trim();
  if (name.length < VALIDATION_LIMITS.NAME_MIN || name.length > VALIDATION_LIMITS.NAME_MAX) {
    return `الاسم الكامل يجب أن يكون بين ${VALIDATION_LIMITS.NAME_MIN} و ${VALIDATION_LIMITS.NAME_MAX} حرفاً.`;
  }
  const phone = normalizePhoneNumber(input.phone);
  if (
    phone.length < VALIDATION_LIMITS.PHONE_MIN ||
    phone.length > VALIDATION_LIMITS.PHONE_MAX ||
    !VALIDATION_LIMITS.PHONE_REGEX.test(phone)
  ) {
    return 'يرجى إدخال رقم هاتف صحيح (مثال: 771234567 أو +967771234567).';
  }
  if (input.email && input.email.length > VALIDATION_LIMITS.EMAIL_MAX) {
    return 'البريد الإلكتروني يتجاوز الحد المسموح.';
  }
  if (input.address && input.address.length > VALIDATION_LIMITS.ADDRESS_MAX) {
    return `عنوان السكن يجب ألا يتجاوز ${VALIDATION_LIMITS.ADDRESS_MAX} حرفاً.`;
  }
  return null;
}

export function sanitizeString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export async function writeAuditLog(entry: Omit<AuditLogEntry, 'createdAt'>): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  const path = 'audit_logs';
  const docRef = doc(collection(db, path));
  try {
    await setDoc(docRef, {
      actorUid: sanitizeString(entry.actorUid, VALIDATION_LIMITS.UID_MAX),
      actorName: sanitizeString(entry.actorName, VALIDATION_LIMITS.NAME_MAX) || 'مستخدم',
      actorRole: entry.actorRole,
      actionType: sanitizeString(entry.actionType, 80),
      targetType: sanitizeString(entry.targetType, 80),
      targetId: sanitizeString(entry.targetId, VALIDATION_LIMITS.UID_MAX),
      previousValue: sanitizeString(entry.previousValue, VALIDATION_LIMITS.AUDIT_VALUE_MAX),
      newValue: sanitizeString(entry.newValue, VALIDATION_LIMITS.AUDIT_VALUE_MAX),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${docRef.id}`);
  }
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  if (!auth.currentUser) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchModeratorRecord(uid: string): Promise<ModeratorRecord | null> {
  if (!auth.currentUser) return null;
  const path = `moderators/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'moderators', uid));
    if (!snap.exists()) return null;
    return snap.data() as ModeratorRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createUserProfile(params: {
  uid: string;
  fullName: string;
  phone: string;
  email: string;
  address: string;
  authProvider: AuthProviderType;
  phoneVerified: boolean;
}): Promise<UserProfile> {
  const validationError = validateUserInput(params);
  if (validationError) {
    throw new Error(validationError);
  }

  const normalizedPhone = normalizePhoneNumber(params.phone);
  const phoneKey = normalizedPhone.replace(/^\+/, '');
  const isDesignatedSuperAdmin =
    params.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() &&
    auth.currentUser?.emailVerified === true;

  const role: UserRole = isDesignatedSuperAdmin ? 'super_admin' : 'passenger';

  if (navigator.onLine && auth.currentUser) {
    const availability = await checkPhoneAvailability(normalizedPhone, params.uid);
    if (!availability.available) {
      throw new Error(availability.reason || DUPLICATE_PHONE_MSG);
    }
  }

  const profilePayload: Omit<UserProfile, 'createdAt' | 'updatedAt'> = {
    uid: params.uid,
    fullName: sanitizeString(params.fullName, VALIDATION_LIMITS.NAME_MAX),
    phone: normalizedPhone,
    email: sanitizeString(params.email, VALIDATION_LIMITS.EMAIL_MAX),
    address: sanitizeString(params.address, VALIDATION_LIMITS.ADDRESS_MAX),
    role,
    status: 'active',
    suspendedUntil: '',
    suspensionReason: '',
    phoneVerified: params.phoneVerified,
    authProvider: params.authProvider,
    policyAcceptedVersion: 0,
    policyAcceptedAt: '',
  };

  if (!navigator.onLine || !auth.currentUser) {
    await saveOfflineSession(profilePayload, null);
    await saveRememberedLoginHint(normalizedPhone, profilePayload.fullName);
    await enqueueOfflineOperation({
      clientRequestId: `create_profile_${params.uid}`,
      type: 'create_profile',
      uid: params.uid,
      titleAr: 'حفظ بيانات الحساب عند عودة الاتصال',
      payload: profilePayload as unknown as Record<string, unknown>,
    });
    return profilePayload;
  }

  let committedProfile: UserProfile = profilePayload;

  try {
    const userRef = doc(db, 'users', params.uid);
    const regRef = doc(db, 'phone_registry', phoneKey);

    committedProfile = await runTransaction(db, async (tx) => {
      const [regSnap, userSnap] = await Promise.all([tx.get(regRef), tx.get(userRef)]);

      if (regSnap.exists()) {
        const ownerUid = String((regSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
        if (ownerUid && ownerUid !== params.uid) {
          throw new Error(DUPLICATE_PHONE_MSG);
        }
      }

      if (userSnap.exists()) {
        const existingData = userSnap.data() as UserProfile;
        if (!regSnap.exists()) {
          tx.set(regRef, {
            phoneKey,
            ownerUid: params.uid,
            authProvider: existingData.authProvider || params.authProvider,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        return existingData;
      }

      tx.set(userRef, {
        ...profilePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (!regSnap.exists()) {
        tx.set(regRef, {
          phoneKey,
          ownerUid: params.uid,
          authProvider: params.authProvider,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(regRef, {
          updatedAt: serverTimestamp(),
        });
      }

      return profilePayload;
    });

    await saveOfflineSession(committedProfile, null);
    await saveRememberedLoginHint(committedProfile.phone, committedProfile.fullName);

    // Record audit log for account creation if Firestore access is available
    writeAuditLog({
      actorUid: params.uid,
      actorName: committedProfile.fullName,
      actorRole: committedProfile.role,
      actionType: 'user_registered',
      targetType: 'user',
      targetId: params.uid,
      previousValue: '',
      newValue: `تسجيل حساب جديد (${committedProfile.role}) عبر ${
        committedProfile.authProvider === 'google' ? 'Google' : 'الهاتف'
      }`,
    }).catch(() => {});
  } catch (error) {
    if (error instanceof Error && error.message === DUPLICATE_PHONE_MSG) {
      throw error;
    }
    if (isPermissionOrDuplicateError(error)) {
      throw new Error(DUPLICATE_PHONE_MSG);
    }
    console.warn('Firestore user write deferred:', error);
    await saveOfflineSession(profilePayload, null);
    await saveRememberedLoginHint(normalizedPhone, profilePayload.fullName);
    await enqueueOfflineOperation({
      clientRequestId: `create_profile_${params.uid}`,
      type: 'create_profile',
      uid: params.uid,
      titleAr: 'مزامنة بيانات الحساب مع الخادم',
      payload: profilePayload as unknown as Record<string, unknown>,
    });
  }

  await setLastSyncTime(new Date().toISOString());
  return committedProfile;
}

export async function acceptUsagePolicy(
  profile: UserProfile,
  policyVersion: number
): Promise<{ profile: UserProfile; synced: boolean }> {
  const acceptedAt = new Date().toISOString();
  const updated: UserProfile = {
    ...profile,
    policyAcceptedVersion: policyVersion,
    policyAcceptedAt: acceptedAt,
  };

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation({
      clientRequestId: `policy_${profile.uid}_v${policyVersion}`,
      type: 'accept_policy',
      uid: profile.uid,
      titleAr: 'توثيق الموافقة على سياسة المنصة عند عودة الاتصال',
      payload: {
        policyAcceptedVersion: policyVersion,
        policyAcceptedAt: acceptedAt,
      },
    });
    await saveOfflineSession(updated);
    return { profile: updated, synced: false };
  }

  const path = `users/${profile.uid}`;
  try {
    await updateDoc(doc(db, 'users', profile.uid), {
      policyAcceptedVersion: policyVersion,
      policyAcceptedAt: acceptedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  writeAuditLog({
    actorUid: profile.uid,
    actorName: profile.fullName,
    actorRole: profile.role,
    actionType: 'policy_accepted',
    targetType: 'user',
    targetId: profile.uid,
    previousValue: `v${profile.policyAcceptedVersion}`,
    newValue: `v${policyVersion}`,
  }).catch(() => {});

  await saveOfflineSession(updated);
  await setLastSyncTime(new Date().toISOString());
  return { profile: updated, synced: true };
}

export async function updateOwnProfile(
  current: UserProfile,
  updates: {
    fullName: string;
    phone: string;
    address: string;
    phoneVerified?: boolean;
    avatarKey?: string;
    avatarMimeType?: string;
  }
): Promise<{ profile: UserProfile; synced: boolean }> {
  const err = validateUserInput({
    fullName: updates.fullName,
    phone: updates.phone,
    email: current.email,
    address: updates.address,
  });
  if (err) throw new Error(err);

  const normalizedPhone = normalizePhoneNumber(updates.phone);
  const cleanFullName = sanitizeString(updates.fullName, VALIDATION_LIMITS.NAME_MAX);
  const cleanAddress = sanitizeString(updates.address, VALIDATION_LIMITS.ADDRESS_MAX);
  const phoneChanged = normalizedPhone !== current.phone;
  const nextPhoneVerified =
    typeof updates.phoneVerified === 'boolean'
      ? updates.phoneVerified
      : phoneChanged
      ? false
      : current.phoneVerified;
  const avatarUpdateIncluded = typeof updates.avatarKey === 'string';
  const nextAvatarKey = avatarUpdateIncluded
    ? sanitizeString(updates.avatarKey || '', 260)
    : current.avatarKey;
  const nextAvatarMimeType =
    typeof updates.avatarMimeType === 'string'
      ? sanitizeString(updates.avatarMimeType, 60)
      : current.avatarMimeType;

  const updated: UserProfile = {
    ...current,
    fullName: cleanFullName,
    phone: normalizedPhone,
    address: cleanAddress,
    phoneVerified: nextPhoneVerified,
    ...(avatarUpdateIncluded ? { avatarKey: nextAvatarKey, avatarMimeType: nextAvatarMimeType || '' } : {}),
  };

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation({
      clientRequestId: `profile_${current.uid}_${Date.now()}`,
      type: 'update_profile',
      uid: current.uid,
      payload: {
        fullName: cleanFullName,
        phone: normalizedPhone,
        address: cleanAddress,
        phoneVerified: nextPhoneVerified,
      },
    });
    await saveOfflineSession(updated);
    return { profile: updated, synced: false };
  }

  const firestorePatch: Record<string, unknown> = {
    fullName: cleanFullName,
    phone: normalizedPhone,
    address: cleanAddress,
    phoneVerified: nextPhoneVerified,
    updatedAt: serverTimestamp(),
  };
  if (avatarUpdateIncluded) {
    firestorePatch.avatarKey = nextAvatarKey || '';
    firestorePatch.avatarMimeType = nextAvatarMimeType || '';
  }

  const path = `users/${current.uid}`;
  try {
    if (phoneChanged) {
      const oldPhoneKey = phoneToRegistryKey(current.phone);
      const newPhoneKey = phoneToRegistryKey(normalizedPhone);
      if (!/^[0-9]{7,15}$/.test(newPhoneKey)) {
        throw new Error('يرجى إدخال رقم هاتف صحيح (مثال: 771234567 أو +967771234567).');
      }

      const userRef = doc(db, 'users', current.uid);
      const newRegRef = doc(db, 'phone_registry', newPhoneKey);
      const hasOldKey =
        Boolean(oldPhoneKey) &&
        oldPhoneKey !== newPhoneKey &&
        /^[0-9]{7,15}$/.test(oldPhoneKey);
      const oldRegRef = hasOldKey ? doc(db, 'phone_registry', oldPhoneKey) : null;

      await runTransaction(db, async (tx) => {
        const [newRegSnap, oldRegSnap] = await Promise.all([
          tx.get(newRegRef),
          oldRegRef ? tx.get(oldRegRef) : Promise.resolve(null),
        ]);

        if (newRegSnap.exists()) {
          const ownerUid = String((newRegSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
          if (ownerUid && ownerUid !== current.uid) {
            throw new Error(DUPLICATE_PHONE_MSG);
          }
        }

        tx.update(userRef, firestorePatch);

        if (!newRegSnap.exists()) {
          tx.set(newRegRef, {
            phoneKey: newPhoneKey,
            ownerUid: current.uid,
            authProvider: current.authProvider,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(newRegRef, {
            updatedAt: serverTimestamp(),
          });
        }

        if (
          oldRegRef &&
          oldRegSnap?.exists() &&
          (oldRegSnap.data() as { ownerUid?: string }).ownerUid === current.uid
        ) {
          tx.delete(oldRegRef);
        }
      });
    } else {
      await updateDoc(doc(db, 'users', current.uid), firestorePatch);
    }
  } catch (error) {
    if (error instanceof Error && error.message === DUPLICATE_PHONE_MSG) {
      throw error;
    }
    if (phoneChanged && isPermissionOrDuplicateError(error)) {
      throw new Error(DUPLICATE_PHONE_MSG);
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await saveOfflineSession(updated);
  await setLastSyncTime(new Date().toISOString());
  return { profile: updated, synced: true };
}

export async function updateOwnAvatar(
  current: UserProfile,
  avatar: {
    avatarKey: string;
    avatarMimeType: string;
    storageProvider?: 'firestore' | 'r2' | 'b2';
  }
): Promise<UserProfile> {
  const cleanKey = sanitizeString(avatar.avatarKey || '', 260);
  const cleanMime = sanitizeString(avatar.avatarMimeType || '', 60);
  const updated: UserProfile = {
    ...current,
    avatarKey: cleanKey,
    avatarMimeType: cleanMime,
    ...(avatar.storageProvider ? { storageProvider: avatar.storageProvider } : {}),
  };

  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('تحديث الصورة الشخصية يتطلب اتصالاً نشطاً بالإنترنت.');
  }

  const patch: Record<string, unknown> = {
    avatarKey: cleanKey,
    avatarMimeType: cleanMime,
    updatedAt: serverTimestamp(),
  };
  if (avatar.storageProvider) {
    patch.storageProvider = avatar.storageProvider;
  }

  const path = `users/${current.uid}`;
  try {
    await updateDoc(doc(db, 'users', current.uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await saveOfflineSession(updated);
  await setLastSyncTime(new Date().toISOString());
  return updated;
}

export async function fetchPolicy(policyId = 'usage_policy'): Promise<PolicyDocument> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedPolicy(policyId);
    if (cached) return cached;
    return DEFAULT_USAGE_POLICY;
  }

  const path = `policies/${policyId}`;
  try {
    const snap = await getDoc(doc(db, 'policies', policyId));
    if (snap.exists()) {
      const policy = snap.data() as PolicyDocument;
      await cachePolicy(policy);
      return policy;
    }
    await cachePolicy(DEFAULT_USAGE_POLICY);
    return DEFAULT_USAGE_POLICY;
  } catch (_error) {
    const cached = await getCachedPolicy(policyId);
    if (cached) return cached;
    return DEFAULT_USAGE_POLICY;
  }
}

export async function savePolicy(
  actor: UserProfile,
  policy: { id: string; title: string; content: string; version: number }
): Promise<PolicyDocument> {
  const title = sanitizeString(policy.title, VALIDATION_LIMITS.POLICY_TITLE_MAX);
  const content = sanitizeString(policy.content, VALIDATION_LIMITS.POLICY_CONTENT_MAX);

  if (title.length < VALIDATION_LIMITS.POLICY_TITLE_MIN) {
    throw new Error('عنوان السياسة قصير جداً.');
  }
  if (content.length < VALIDATION_LIMITS.POLICY_CONTENT_MIN) {
    throw new Error('محتوى السياسة قصير جداً.');
  }

  const nextPolicy: PolicyDocument = {
    id: policy.id,
    title,
    content,
    version: policy.version,
    updatedBy: actor.uid,
  };

  const path = `policies/${policy.id}`;
  try {
    await setDoc(doc(db, 'policies', policy.id), {
      ...nextPolicy,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'policy_updated',
    targetType: 'policy',
    targetId: policy.id,
    previousValue: `v${Math.max(1, policy.version - 1)}`,
    newValue: `v${policy.version} - ${title}`,
  });

  await cachePolicy(nextPolicy);
  await setLastSyncTime(new Date().toISOString());
  return nextPolicy;
}

export async function fetchAllUsers(): Promise<UserProfile[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return getCachedUsersList();
  }

  const path = 'users';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as UserProfile);
    await cacheUsersList(list);
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminUpdateUser(
  actor: UserProfile,
  target: UserProfile,
  changes: {
    fullName?: string;
    phone?: string;
    address?: string;
    role?: UserRole;
    status?: UserStatus;
    suspendedUntil?: string;
    suspensionReason?: string;
  }
): Promise<UserProfile> {
  const nextFullName = sanitizeString(
    changes.fullName ?? target.fullName,
    VALIDATION_LIMITS.NAME_MAX
  );
  const nextPhone = normalizePhoneNumber(changes.phone ?? target.phone);
  const nextAddress = sanitizeString(
    changes.address ?? target.address,
    VALIDATION_LIMITS.ADDRESS_MAX
  );
  const err = validateUserInput({
    fullName: nextFullName,
    phone: nextPhone,
    email: target.email,
    address: nextAddress,
  });
  if (err) throw new Error(err);

  const nextRole = changes.role ?? target.role;
  const nextStatus = changes.status ?? target.status;
  const nextSuspendedUntil = sanitizeString(changes.suspendedUntil ?? target.suspendedUntil, 40);
  const nextReason = sanitizeString(
    changes.suspensionReason ?? target.suspensionReason,
    VALIDATION_LIMITS.REASON_MAX
  );

  const phoneChanged = nextPhone !== target.phone;
  if (phoneChanged) {
    const availability = await checkPhoneAvailability(nextPhone, target.uid);
    if (!availability.available) {
      throw new Error(availability.reason || DUPLICATE_PHONE_MSG);
    }
  }

  const path = `users/${target.uid}`;
  try {
    if (phoneChanged) {
      const oldPhoneKey = phoneToRegistryKey(target.phone);
      const newPhoneKey = phoneToRegistryKey(nextPhone);
      const userRef = doc(db, 'users', target.uid);
      const hasNewKey = /^[0-9]{7,15}$/.test(newPhoneKey);
      const hasOldKey =
        Boolean(oldPhoneKey) &&
        oldPhoneKey !== newPhoneKey &&
        /^[0-9]{7,15}$/.test(oldPhoneKey);
      const newRegRef = hasNewKey ? doc(db, 'phone_registry', newPhoneKey) : null;
      const oldRegRef = hasOldKey ? doc(db, 'phone_registry', oldPhoneKey) : null;

      await runTransaction(db, async (tx) => {
        const [newRegSnap, oldRegSnap] = await Promise.all([
          newRegRef ? tx.get(newRegRef) : Promise.resolve(null),
          oldRegRef ? tx.get(oldRegRef) : Promise.resolve(null),
        ]);

        if (newRegSnap?.exists()) {
          const ownerUid = String((newRegSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
          if (ownerUid && ownerUid !== target.uid) {
            throw new Error(DUPLICATE_PHONE_MSG);
          }
        }

        tx.update(userRef, {
          fullName: nextFullName,
          phone: nextPhone,
          address: nextAddress,
          role: nextRole,
          status: nextStatus,
          suspendedUntil: nextSuspendedUntil,
          suspensionReason: nextReason,
          updatedAt: serverTimestamp(),
        });

        if (newRegRef) {
          if (!newRegSnap?.exists()) {
            tx.set(newRegRef, {
              phoneKey: newPhoneKey,
              ownerUid: target.uid,
              authProvider: target.authProvider,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.update(newRegRef, {
              ownerUid: target.uid,
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (
          oldRegRef &&
          oldRegSnap?.exists() &&
          (oldRegSnap.data() as { ownerUid?: string }).ownerUid === target.uid
        ) {
          tx.delete(oldRegRef);
        }
      });
    } else {
      await updateDoc(doc(db, 'users', target.uid), {
        fullName: nextFullName,
        phone: nextPhone,
        address: nextAddress,
        role: nextRole,
        status: nextStatus,
        suspendedUntil: nextSuspendedUntil,
        suspensionReason: nextReason,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (error instanceof Error && error.message === DUPLICATE_PHONE_MSG) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType:
      nextStatus !== target.status
        ? `user_status_${nextStatus}`
        : nextRole !== target.role
        ? 'user_role_changed'
        : 'user_updated',
    targetType: 'user',
    targetId: target.uid,
    previousValue: JSON.stringify({
      role: target.role,
      status: target.status,
      fullName: target.fullName,
    }),
    newValue: JSON.stringify({
      role: nextRole,
      status: nextStatus,
      fullName: nextFullName,
      suspendedUntil: nextSuspendedUntil,
      reason: nextReason,
    }),
  });

  return {
    ...target,
    fullName: nextFullName,
    phone: nextPhone,
    address: nextAddress,
    role: nextRole,
    status: nextStatus,
    suspendedUntil: nextSuspendedUntil,
    suspensionReason: nextReason,
  };
}

export async function deleteUserAccount(actor: UserProfile, target: UserProfile): Promise<void> {
  const path = `users/${target.uid}`;
  try {
    const phoneKey = phoneToRegistryKey(target.phone);
    const hasPhoneKey = /^[0-9]{7,15}$/.test(phoneKey);
    const regRef = hasPhoneKey ? doc(db, 'phone_registry', phoneKey) : null;

    await runTransaction(db, async (tx) => {
      const regSnap = regRef ? await tx.get(regRef) : null;
      tx.delete(doc(db, 'users', target.uid));
      if (target.role === 'moderator') {
        tx.delete(doc(db, 'moderators', target.uid));
      }
      if (
        regRef &&
        regSnap?.exists() &&
        (regSnap.data() as { ownerUid?: string }).ownerUid === target.uid
      ) {
        tx.delete(regRef);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'user_deleted',
    targetType: 'user',
    targetId: target.uid,
    previousValue: `${target.fullName} (${target.role})`,
    newValue: 'deleted',
  });
}

export async function fetchModerators(): Promise<ModeratorRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return [];
  }
  const path = 'moderators';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ModeratorRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertModerator(
  actor: UserProfile,
  targetUser: UserProfile,
  permissions: ModeratorPermission[],
  status: 'active' | 'suspended_temp' | 'suspended_perm',
  suspendedUntil = ''
): Promise<ModeratorRecord> {
  const existingMod = await fetchModeratorRecord(targetUser.uid);
  const modPayload: Omit<ModeratorRecord, 'createdAt' | 'updatedAt'> = {
    uid: targetUser.uid,
    fullName: sanitizeString(targetUser.fullName, VALIDATION_LIMITS.NAME_MAX),
    email: sanitizeString(targetUser.email, VALIDATION_LIMITS.EMAIL_MAX),
    phone: sanitizeString(targetUser.phone, VALIDATION_LIMITS.PHONE_MAX),
    permissions,
    status,
    suspendedUntil: sanitizeString(suspendedUntil, 40),
    assignedBy: actor.uid,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'moderators', targetUser.uid), {
      ...modPayload,
      createdAt: existingMod?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', targetUser.uid), {
      role: 'moderator',
      status,
      suspendedUntil: sanitizeString(suspendedUntil, 40),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `moderators/${targetUser.uid}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: existingMod ? 'moderator_updated' : 'moderator_assigned',
    targetType: 'moderator',
    targetId: targetUser.uid,
    previousValue: existingMod
      ? JSON.stringify({ status: existingMod.status, permissions: existingMod.permissions })
      : 'none',
    newValue: JSON.stringify({ status, permissions }),
  });

  return modPayload;
}

export async function removeModerator(actor: UserProfile, mod: ModeratorRecord): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'moderators', mod.uid));
    batch.update(doc(db, 'users', mod.uid), {
      role: 'passenger',
      status: 'active',
      suspendedUntil: '',
      suspensionReason: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `moderators/${mod.uid}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'moderator_removed',
    targetType: 'moderator',
    targetId: mod.uid,
    previousValue: JSON.stringify({ permissions: mod.permissions }),
    newValue: 'demoted_to_passenger',
  });
}

export async function fetchAuditLogs(): Promise<(AuditLogEntry & { id: string })[]> {
  if (!navigator.onLine || !auth.currentUser) {
    return getCachedAuditLogs();
  }

  const path = 'audit_logs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(80));
    const snap = await getDocs(q);
    const logs = snap.docs.map((d) => {
      const data = d.data() as AuditLogEntry;
      const ts = data.createdAt as { toDate?: () => Date } | undefined;
      return {
        ...data,
        id: d.id,
        createdAt: ts?.toDate ? ts.toDate().toISOString() : String(data.createdAt ?? ''),
      };
    });
    await cacheAuditLogs(logs);
    return logs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAppSettings(): Promise<AppSettings> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedAppSettings();
    return cached ?? DEFAULT_APP_SETTINGS;
  }

  const path = 'app_settings/global';
  try {
    const snap = await getDoc(doc(db, 'app_settings', 'global'));
    if (snap.exists()) {
      const raw = snap.data() as AppSettings;
      const data: AppSettings = {
        ...raw,
        showPricesPublicly:
          typeof raw.showPricesPublicly === 'boolean'
            ? raw.showPricesPublicly
            : SHOW_PRICES_PUBLICLY,
      };
      await cacheAppSettings(data);
      return data;
    }
    return DEFAULT_APP_SETTINGS;
  } catch (_error) {
    const cached = await getCachedAppSettings();
    if (cached) {
      return {
        ...cached,
        showPricesPublicly:
          typeof cached.showPricesPublicly === 'boolean'
            ? cached.showPricesPublicly
            : SHOW_PRICES_PUBLICLY,
      };
    }
    return DEFAULT_APP_SETTINGS;
  }
}

export async function saveAppSettings(
  actor: UserProfile,
  settings: Omit<AppSettings, 'id' | 'updatedBy' | 'updatedAt'>
): Promise<AppSettings> {
  const payload: AppSettings = {
    id: 'global',
    cityDefault: sanitizeString(settings.cityDefault, 80) || 'عدن',
    allowDriverSelfRegister: settings.allowDriverSelfRegister,
    maintenanceMode: settings.maintenanceMode,
    showPricesPublicly: Boolean(settings.showPricesPublicly ?? SHOW_PRICES_PUBLICLY),
    supportPhone: sanitizeString(settings.supportPhone, 20),
    updatedBy: actor.uid,
  };

  try {
    await setDoc(doc(db, 'app_settings', 'global'), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'app_settings/global');
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'app_settings_updated',
    targetType: 'app_settings',
    targetId: 'global',
    previousValue: '',
    newValue: JSON.stringify(payload),
  });

  await cacheAppSettings(payload);
  return payload;
}

function ensureReplayMinLen(
  val: unknown,
  minLen: number,
  fallback: string,
  maxLen: number
): string {
  const clean = sanitizeString(String(val ?? ''), maxLen);
  return clean.length >= minLen ? clean : fallback;
}

function clampReplayInt(val: unknown, min = 0, max = 10000): number {
  const n = Math.trunc(Number(val) || 0);
  return Math.max(min, Math.min(max, n));
}

const inFlightSyncByUid = new Map<string, Promise<{ syncedCount: number; failedCount: number }>>();

async function executePendingSyncQueue(uid: string): Promise<{
  syncedCount: number;
  failedCount: number;
}> {
  if (!navigator.onLine || !auth.currentUser) return { syncedCount: 0, failedCount: 0 };
  const items = await getPendingOperations();
  const myItems = items
    .filter((item) => item.uid === uid)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  let syncedCount = 0;
  let failedCount = 0;

  for (const item of myItems) {
    try {
      if (item.type === 'create_profile') {
        const targetUid = auth.currentUser.uid;
        const pKey = phoneToRegistryKey(String(item.payload.phone ?? ''));
        const userRef = doc(db, 'users', targetUid);
        const hasKey = /^[0-9]{7,15}$/.test(pKey);
        const regRef = hasKey ? doc(db, 'phone_registry', pKey) : null;

        await runTransaction(db, async (tx) => {
          const [regSnap, userSnap] = await Promise.all([
            regRef ? tx.get(regRef) : Promise.resolve(null),
            tx.get(userRef),
          ]);
          if (regSnap?.exists()) {
            const ownerUid = String((regSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
            if (ownerUid && ownerUid !== targetUid) {
              throw new Error(DUPLICATE_PHONE_MSG);
            }
          }
          if (!userSnap.exists()) {
            tx.set(userRef, {
              ...item.payload,
              uid: targetUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          if (regRef && !regSnap?.exists()) {
            tx.set(regRef, {
              phoneKey: pKey,
              ownerUid: targetUid,
              authProvider: item.payload.authProvider === 'google' ? 'google' : 'phone',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        });
      } else if (item.type === 'update_profile') {
        const targetUid = auth.currentUser.uid;
        const userRef = doc(db, 'users', targetUid);
        const nextPhone = normalizePhoneNumber(String(item.payload.phone ?? ''));
        const newKey = phoneToRegistryKey(nextPhone);
        const hasNewKey = /^[0-9]{7,15}$/.test(newKey);
        const newRegRef = hasNewKey ? doc(db, 'phone_registry', newKey) : null;

        await runTransaction(db, async (tx) => {
          const [userSnap, newRegSnap] = await Promise.all([
            tx.get(userRef),
            newRegRef ? tx.get(newRegRef) : Promise.resolve(null),
          ]);
          const prevPhone = userSnap.exists()
            ? String((userSnap.data() as { phone?: unknown }).phone ?? '')
            : '';
          const oldKey = phoneToRegistryKey(prevPhone);
          const oldRegRef =
            oldKey && oldKey !== newKey && /^[0-9]{7,15}$/.test(oldKey)
              ? doc(db, 'phone_registry', oldKey)
              : null;
          const oldRegSnap = oldRegRef ? await tx.get(oldRegRef) : null;

          if (newRegSnap?.exists()) {
            const ownerUid = String((newRegSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
            if (ownerUid && ownerUid !== targetUid) {
              throw new Error(DUPLICATE_PHONE_MSG);
            }
          }

          const updatePayload: Record<string, unknown> = {
            fullName: item.payload.fullName,
            phone: nextPhone || prevPhone,
            address: item.payload.address,
            updatedAt: serverTimestamp(),
          };
          if (typeof item.payload.phoneVerified === 'boolean') {
            updatePayload.phoneVerified = item.payload.phoneVerified;
          }
          tx.update(userRef, updatePayload);

          if (newRegRef && !newRegSnap?.exists()) {
            tx.set(newRegRef, {
              phoneKey: newKey,
              ownerUid: targetUid,
              authProvider: userSnap.exists()
                ? (userSnap.data() as { authProvider?: AuthProviderType }).authProvider || 'google'
                : 'google',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          if (
            oldRegRef &&
            oldRegSnap?.exists() &&
            (oldRegSnap.data() as { ownerUid?: string }).ownerUid === targetUid
          ) {
            tx.delete(oldRegRef);
          }
        });
      } else if (item.type === 'accept_policy') {
        await updateDoc(doc(db, 'users', uid), {
          policyAcceptedVersion: item.payload.policyAcceptedVersion,
          policyAcceptedAt: item.payload.policyAcceptedAt,
          updatedAt: serverTimestamp(),
        });
      } else if (item.type === 'sync_location') {
        await setDoc(doc(db, 'user_locations', uid), {
          uid,
          role: item.payload.role,
          lat: item.payload.lat,
          lng: item.payload.lng,
          accuracy: item.payload.accuracy,
          source: item.payload.source,
          sharingEnabled: item.payload.sharingEnabled,
          areaId: sanitizeString(String(item.payload.areaId ?? ''), 64),
          areaName: sanitizeString(String(item.payload.areaName ?? ''), 80),
          updatedAt: serverTimestamp(),
        });
      } else if (item.type === 'sync_driver_location') {
        const driverId = sanitizeString(String(item.payload.driverId ?? ''), 128);
        if (!driverId) throw new Error('معرّف السائق مفقود في طابور الموقع.');
        const rawSource = String(item.payload.source ?? 'gps');
        const safeSource = rawSource === 'manual' || rawSource === 'cached' ? rawSource : 'gps';
        const rawAvail = String(item.payload.availabilityStatus ?? 'available');
        const safeAvail =
          rawAvail === 'busy' || rawAvail === 'offline' ? rawAvail : 'available';
        await setDoc(doc(db, 'driver_locations', driverId), {
          driverId,
          uid: auth.currentUser.uid,
          driverCode: ensureReplayMinLen(item.payload.driverCode, 3, 'DRV', 24),
          lat: Number(item.payload.lat ?? 12.7855),
          lng: Number(item.payload.lng ?? 45.0187),
          accuracy: clampReplayInt(item.payload.accuracy, 0, 50000),
          source: safeSource,
          sharingEnabled: Boolean(item.payload.sharingEnabled),
          areaId: sanitizeString(String(item.payload.areaId ?? ''), 64),
          areaName: sanitizeString(String(item.payload.areaName ?? ''), 80),
          availabilityStatus: safeAvail,
          updatedAt: serverTimestamp(),
        });
      } else if (item.type === 'update_driver_availability') {
        const driverId = sanitizeString(String(item.payload.driverId ?? ''), 128);
        const rawAvail = String(item.payload.availabilityStatus ?? 'available');
        const availabilityStatus =
          rawAvail === 'busy' || rawAvail === 'offline' ? rawAvail : 'available';
        if (!driverId) throw new Error('معرّف السائق مفقود.');
        await updateDoc(doc(db, 'drivers', driverId), {
          availabilityStatus,
          updatedAt: serverTimestamp(),
        });
        const cachedDrivers = await getCachedDriversList().catch(() => []);
        const matchedDriver = cachedDrivers.find((d) => d.id === driverId);
        if (matchedDriver) {
          await upsertCachedDriver({ ...matchedDriver, availabilityStatus }).catch(() => {});
        }
        const locRef = doc(db, 'driver_locations', driverId);
        const locSnap = await getDoc(locRef);
        if (locSnap.exists()) {
          await updateDoc(locRef, {
            availabilityStatus,
            updatedAt: serverTimestamp(),
          });
        }
        const cachedLocs = await getCachedDriverLocationsList().catch(() => []);
        const matchedLoc = cachedLocs.find((l) => l.driverId === driverId);
        if (matchedLoc) {
          await upsertCachedDriverLocation({
            ...matchedLoc,
            availabilityStatus,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      } else if (item.type === 'mark_notification_read') {
        const notificationId = sanitizeString(String(item.payload.notificationId ?? ''), 128);
        if (notificationId) {
          await updateDoc(doc(db, 'notifications', notificationId), {
            isRead: true,
            readAt: sanitizeString(String(item.payload.readAt ?? new Date().toISOString()), 40),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (item.type === 'create_trip_request') {
        const reqId = sanitizeString(String(item.payload.id ?? item.clientRequestId), 128);
        const reqRef = doc(db, 'trip_requests', reqId);
        const existingSnap = await getDoc(reqRef);
        if (!existingSnap.exists()) {
          await setDoc(reqRef, {
            ...item.payload,
            id: reqId,
            passengerUid: auth.currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const driverUid = sanitizeString(String(item.payload.driverUid ?? ''), 128);
          if (driverUid) {
            const notifId = `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
            const pName = ensureReplayMinLen(item.payload.passengerName, 1, 'راكب', 100);
            const originLbl = sanitizeString(String(item.payload.originLabel ?? ''), 140) || 'عدن';
            const destLbl = sanitizeString(String(item.payload.destinationLabel ?? ''), 140) || 'عدن';
            const notifBody = ensureReplayMinLen(
              `طلب ${pName} مشواراً من ${originLbl} إلى ${destLbl}.`,
              2,
              'لديك طلب مشوار جديد بانتظار المراجعة.',
              500
            );
            await setDoc(doc(db, 'notifications', notifId), {
              id: notifId,
              recipientUid: driverUid,
              recipientRole: 'driver',
              senderUid: auth.currentUser.uid,
              senderName: pName,
              type: 'trip_request_new',
              title: 'طلب مشوار جديد بانتظارك',
              body: notifBody,
              targetSection: 'trips',
              targetEntityId: reqId,
              isRead: false,
              readAt: '',
              isBroadcast: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      } else if (item.type === 'submit_trip_rating') {
        const tripId = String(item.payload.tripId ?? item.payload.id ?? '');
        const driverId = String(item.payload.driverId ?? '');
        if (!tripId || !driverId) throw new Error('بيانات التقييم ناقصة.');
        const ratingRef = doc(db, 'ratings', tripId);
        const existingRating = await getDoc(ratingRef);
        if (!existingRating.exists()) {
          const driverRef = doc(db, 'drivers', driverId);
          const driverSnap = await getDoc(driverRef);
          if (!driverSnap.exists()) throw new Error('تعذر العثور على ملف السائق.');
          const driverData = driverSnap.data();
          const prevCount = Math.max(0, Math.trunc(Number(driverData.ratingCount ?? 0)));
          const prevAvg = Math.max(0, Math.min(5, Number(driverData.ratingAvg ?? 0)));
          const driverStars = Math.max(1, Math.min(5, Math.round(Number(item.payload.driverStars) || 5)));
          const nextCount = prevCount + 1;
          const nextAvg = Number(((prevAvg * prevCount + driverStars) / nextCount).toFixed(2));

          const batch = writeBatch(db);
          batch.set(ratingRef, {
            ...item.payload,
            id: tripId,
            tripId,
            passengerUid: auth.currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(driverRef, {
            ratingAvg: nextAvg,
            ratingCount: nextCount,
            lastRatedTripId: tripId,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        }
      } else if (item.type === 'create_complaint') {
        const cmpId = String(item.payload.id ?? item.clientRequestId);
        const cmpRef = doc(db, 'complaints', cmpId);
        const existingCmp = await getDoc(cmpRef);
        if (!existingCmp.exists()) {
          await setDoc(cmpRef, {
            ...item.payload,
            id: cmpId,
            reporterUid: auth.currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (item.type === 'create_conversation') {
        const convId = sanitizeString(String(item.payload.id ?? ''), 128);
        if (convId) {
          const convRef = doc(db, 'conversations', convId);
          const convSnap = await getDoc(convRef);
          if (!convSnap.exists()) {
            const rawMsgType = String(item.payload.lastMessageType ?? 'text');
            const safeMsgType: 'text' | 'image' | 'audio' =
              rawMsgType === 'image' ? 'image' : rawMsgType === 'audio' ? 'audio' : 'text';
            const cleanConvDoc = {
              id: convId,
              participantUids: Array.isArray(item.payload.participantUids)
                ? item.payload.participantUids.map(String).slice(0, 2)
                : [String(item.payload.passengerUid ?? ''), String(item.payload.driverUid ?? '')].sort(),
              passengerUid: sanitizeString(String(item.payload.passengerUid ?? ''), 128),
              passengerName: ensureReplayMinLen(item.payload.passengerName, 2, 'راكب على وين', 100),
              driverUid: sanitizeString(String(item.payload.driverUid ?? ''), 128),
              driverName: ensureReplayMinLen(item.payload.driverName, 2, 'سائق معتمد', 100),
              driverId: sanitizeString(String(item.payload.driverId ?? ''), 128),
              driverCode: ensureReplayMinLen(item.payload.driverCode, 2, 'DRV', 24),
              tripId: sanitizeString(String(item.payload.tripId ?? ''), 128),
              lastMessagePreview: sanitizeString(
                String(item.payload.lastMessagePreview ?? 'بدأت محادثة جديدة'),
                200
              ),
              lastMessageType: safeMsgType,
              lastSenderUid: sanitizeString(
                String(item.payload.lastSenderUid ?? auth.currentUser.uid),
                128
              ),
              lastMessageAt: sanitizeString(
                String(item.payload.lastMessageAt ?? new Date().toISOString()),
                40
              ),
              unreadByPassenger: 0,
              unreadByDriver: 0,
              isReported: false,
            };
            await setDoc(convRef, {
              ...cleanConvDoc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            const nowIso = new Date().toISOString();
            await upsertCachedConversation({
              ...cleanConvDoc,
              createdAt: nowIso,
              updatedAt: nowIso,
            }).catch(() => {});
          }
        }
      } else if (item.type === 'send_chat_message') {
        const msg = (item.payload.message || {}) as Record<string, unknown>;
        const conv = (item.payload.conversation || {}) as Record<string, unknown>;
        const convId = sanitizeString(String(msg.conversationId ?? conv.id ?? ''), 128);
        const msgId = sanitizeString(String(msg.id ?? ''), 128);
        if (convId && msgId) {
          const convRef = doc(db, 'conversations', convId);
          let convSnap = await getDoc(convRef);
          const nowIso = new Date().toISOString();

          const rawType = String(msg.type ?? 'text');
          const safeType: 'text' | 'image' | 'audio' =
            rawType === 'image' || rawType === 'audio' ? rawType : 'text';
          const safePreview = sanitizeString(String(item.payload.previewText ?? msg.body ?? ''), 200);
          const safeLastMsgAt = sanitizeString(
            String(item.payload.lastMessageAt ?? nowIso),
            40
          );

          if (!convSnap.exists() && conv.id) {
            const pUid = sanitizeString(String(conv.passengerUid ?? ''), 128);
            const dUid = sanitizeString(String(conv.driverUid ?? ''), 128);
            await setDoc(convRef, {
              id: convId,
              participantUids: Array.isArray(conv.participantUids)
                ? conv.participantUids.map(String).slice(0, 2)
                : [pUid, dUid].sort(),
              passengerUid: pUid,
              passengerName: ensureReplayMinLen(conv.passengerName, 2, 'راكب على وين', 100),
              driverUid: dUid,
              driverName: ensureReplayMinLen(conv.driverName, 2, 'سائق معتمد', 100),
              driverId: sanitizeString(String(conv.driverId ?? dUid), 128),
              driverCode: ensureReplayMinLen(conv.driverCode, 2, 'DRV', 24),
              tripId: sanitizeString(String(conv.tripId ?? ''), 128),
              lastMessagePreview: safePreview || 'بدأت محادثة جديدة',
              lastMessageType: safeType,
              lastSenderUid: auth.currentUser.uid,
              lastMessageAt: safeLastMsgAt,
              unreadByPassenger: 0,
              unreadByDriver: 0,
              isReported: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            convSnap = await getDoc(convRef);
          }

          const msgRef = doc(db, 'conversations', convId, 'messages', msgId);
          const msgSnap = await getDoc(msgRef);

          if (!msgSnap.exists()) {
            const serverConv = convSnap.exists()
              ? (convSnap.data() as Record<string, unknown>)
              : conv;
            const passengerUid = sanitizeString(
              String(serverConv.passengerUid ?? conv.passengerUid ?? ''),
              128
            );
            const driverUid = sanitizeString(
              String(serverConv.driverUid ?? conv.driverUid ?? ''),
              128
            );
            const senderIsPassenger = auth.currentUser.uid === passengerUid;
            const currentUnreadPass = clampReplayInt(serverConv.unreadByPassenger);
            const currentUnreadDrv = clampReplayInt(serverConv.unreadByDriver);
            const nextUnreadPass = senderIsPassenger
              ? currentUnreadPass
              : clampReplayInt(currentUnreadPass + 1);
            const nextUnreadDrv = senderIsPassenger
              ? clampReplayInt(currentUnreadDrv + 1)
              : currentUnreadDrv;

            const recipientUid = sanitizeString(
              String(msg.recipientUid ?? (senderIsPassenger ? driverUid : passengerUid)),
              128
            );
            const safeSenderName = ensureReplayMinLen(msg.senderName, 2, 'مستخدم على وين', 100);
            const safeMediaKey = sanitizeString(String(msg.mediaKey ?? ''), 260);
            const safeMsgPayload = {
              id: msgId,
              conversationId: convId,
              senderUid: auth.currentUser.uid,
              senderName: safeSenderName,
              recipientUid,
              type: safeType,
              body: sanitizeString(String(msg.body ?? ''), 2000),
              mediaDataUrl: String(msg.mediaDataUrl ?? '').trim().slice(0, 295000),
              mediaMimeType: sanitizeString(String(msg.mediaMimeType ?? ''), 60),
              audioDurationSec: clampReplayInt(msg.audioDurationSec, 0, 180),
              status: 'sent' as const,
              deliveredAt: '',
              readAt: '',
              ...(safeMediaKey
                ? {
                    mediaKey: safeMediaKey,
                    storageProvider:
                      msg.storageProvider === 'b2' ? ('b2' as const) : ('r2' as const),
                  }
                : {}),
            };

            const batch = writeBatch(db);
            batch.update(convRef, {
              lastMessagePreview: safePreview,
              lastMessageType: safeType,
              lastSenderUid: auth.currentUser.uid,
              lastMessageAt: safeLastMsgAt,
              unreadByPassenger: nextUnreadPass,
              unreadByDriver: nextUnreadDrv,
              updatedAt: serverTimestamp(),
            });
            batch.set(msgRef, {
              ...safeMsgPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            await batch.commit();

            await upsertCachedMessage({
              ...safeMsgPayload,
              createdAt: nowIso,
              updatedAt: nowIso,
            }).catch(() => {});

            await upsertCachedConversation({
              id: convId,
              participantUids: Array.isArray(serverConv.participantUids)
                ? serverConv.participantUids.map(String).slice(0, 2)
                : [passengerUid, driverUid].sort(),
              passengerUid,
              passengerName: ensureReplayMinLen(serverConv.passengerName, 2, 'راكب على وين', 100),
              driverUid,
              driverName: ensureReplayMinLen(serverConv.driverName, 2, 'سائق معتمد', 100),
              driverId: sanitizeString(String(serverConv.driverId ?? driverUid), 128),
              driverCode: ensureReplayMinLen(serverConv.driverCode, 2, 'DRV', 24),
              tripId: sanitizeString(String(serverConv.tripId ?? ''), 128),
              lastMessagePreview: safePreview,
              lastMessageType: safeType,
              lastSenderUid: auth.currentUser.uid,
              lastMessageAt: safeLastMsgAt,
              unreadByPassenger: nextUnreadPass,
              unreadByDriver: nextUnreadDrv,
              isReported: Boolean(serverConv.isReported),
              createdAt: nowIso,
              updatedAt: nowIso,
            }).catch(() => {});

            if (recipientUid && recipientUid !== auth.currentUser.uid) {
              const notifId = `ntf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
              const safeNotifBody =
                safePreview.length >= 2
                  ? safePreview
                  : safePreview.length === 1
                  ? `رسالة: ${safePreview}`
                  : 'لديك رسالة جديدة في المحادثة';
              await setDoc(doc(db, 'notifications', notifId), {
                id: notifId,
                recipientUid,
                recipientRole: senderIsPassenger ? 'driver' : 'passenger',
                senderUid: auth.currentUser.uid,
                senderName: safeSenderName,
                type: 'chat_message',
                title: sanitizeString(`رسالة جديدة من ${safeSenderName}`, 120),
                body: sanitizeString(safeNotifBody, 500),
                targetSection: 'chat',
                targetEntityId: convId,
                isRead: false,
                readAt: '',
                isBroadcast: false,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          }
        }
      }
      await removePendingOperation(item.id);
      syncedCount += 1;
    } catch (err) {
      failedCount += 1;
      await updatePendingOperationError(
        item.id,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  if (syncedCount > 0) {
    await setLastSyncTime(new Date().toISOString());
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('alawayn:conversations-changed'));
      window.dispatchEvent(new Event('alawayn:messages-changed'));
      window.dispatchEvent(new Event('alawayn:sync-completed'));
    }
  }

  return { syncedCount, failedCount };
}

export async function processPendingSyncQueue(uid: string): Promise<{
  syncedCount: number;
  failedCount: number;
}> {
  if (!navigator.onLine || !auth.currentUser) return { syncedCount: 0, failedCount: 0 };
  const existing = inFlightSyncByUid.get(uid);
  if (existing) return existing;

  const promise = executePendingSyncQueue(uid).finally(() => {
    if (inFlightSyncByUid.get(uid) === promise) {
      inFlightSyncByUid.delete(uid);
    }
  });
  inFlightSyncByUid.set(uid, promise);
  return promise;
}

