import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  cacheDriversList,
  enqueueOfflineOperation,
  getCachedDriversList,
  setLastSyncTime,
  upsertCachedDriver,
  upsertCachedDriversList,
} from '../lib/offlineDb';
import type {
  DriverAddedByRole,
  DriverApprovalStatus,
  DriverAvailabilityStatus,
  DriverDocumentRecord,
  DriverDocumentType,
  DriverRecord,
  OcrIdExtractionResult,
  UserProfile,
  VehicleType,
} from '../types';
import {
  APP_CURRENCY_FULL_AR,
  APP_CURRENCY_LABEL_AR,
  DRIVER_PRICE_MAX,
  DRIVER_PRICE_MIN,
  VALIDATION_LIMITS,
} from '../types';
import { updateDriverLocationAvailability } from './busLocationService';
import { createAppNotification } from './notificationService';
import {
  buildInitialTrialSubscription,
  isDriverPubliclyVisible,
  preserveExistingSubscriptionFields,
  SUBSCRIPTION_DEFAULT_TRIAL_DAYS,
} from './subscriptionService';
import { normalizePhoneNumber, sanitizeString, writeAuditLog } from './userService';
import {
  mergeLocalDriverSchedule,
  shouldDriverBeVisibleToPassengers,
} from '../utils/driverAvailability';

export function generateUniqueDriverCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const numPart = String(Math.floor(100 + Math.random() * 900));
  return `AW-${numPart}${suffix}`;
}

export const DRIVER_REF_STORAGE_KEY = 'alawayn_driver_ref_uid';
const VALID_REF_UID_REGEX = /^[a-zA-Z0-9_\-]{1,128}$/;

export function isValidReferralUid(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value || !VALID_REF_UID_REGEX.test(value)) return '';
  return value;
}

export function captureDriverReferralFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const refUid = isValidReferralUid(params.get('ref'));
    if (refUid) {
      window.sessionStorage.setItem(DRIVER_REF_STORAGE_KEY, refUid);
      return refUid;
    }
    return isValidReferralUid(window.sessionStorage.getItem(DRIVER_REF_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function getStoredDriverReferralUid(): string {
  if (typeof window === 'undefined') return '';
  try {
    return isValidReferralUid(window.sessionStorage.getItem(DRIVER_REF_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function clearStoredDriverReferralUid(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(DRIVER_REF_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function resolveReferrerAttribution(
  refUid: string,
  fallbackActor: UserProfile
): Promise<{
  addedByUid: string;
  addedByName: string;
  addedByPhone: string;
  addedByRole: DriverAddedByRole;
  isReferral: boolean;
}> {
  const cleanRef = isValidReferralUid(refUid);
  if (!cleanRef || cleanRef === fallbackActor.uid) {
    return {
      addedByUid: fallbackActor.uid,
      addedByName: sanitizeString(fallbackActor.fullName || 'تسجيل ذاتي', 100) || 'تسجيل ذاتي',
      addedByPhone: '',
      addedByRole: fallbackActor.role === 'super_admin' ? 'admin' : 'supervisor',
      isReferral: false,
    };
  }

  let resolvedName = 'مشرف (رابط دعوة)';
  let resolvedPhone = '';
  let resolvedRole: DriverAddedByRole = 'supervisor';

  // Only super_admin may look up arbitrary user/moderator records client-side.
  // Passengers and drivers must NOT query restricted moderators/{uid} or users/{uid} docs;
  // Firestore rules validate addedByUid server-side on create.
  const canReadModeratorDoc =
    navigator.onLine &&
    Boolean(auth.currentUser) &&
    (fallbackActor.role === 'super_admin' || cleanRef === fallbackActor.uid);
  const canReadUserDoc =
    navigator.onLine &&
    Boolean(auth.currentUser) &&
    fallbackActor.role === 'super_admin';

  if (canReadModeratorDoc) {
    try {
      const modSnap = await getDoc(doc(db, 'moderators', cleanRef));
      if (modSnap.exists()) {
        const modData = modSnap.data() as { fullName?: string };
        if (modData.fullName) resolvedName = sanitizeString(modData.fullName, 100);
      }
    } catch (err) {
      console.warn('[resolveReferrerAttribution] read failed', {
        collection: `moderators/${cleanRef}`,
        code: (err as { code?: string })?.code || 'unknown',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (canReadUserDoc) {
    try {
      const userSnap = await getDoc(doc(db, 'users', cleanRef));
      if (userSnap.exists()) {
        const uData = userSnap.data() as { fullName?: string; phone?: string; role?: string };
        if (uData.fullName && resolvedName === 'مشرف (رابط دعوة)') {
          resolvedName = sanitizeString(uData.fullName, 100);
        }
        if (uData.phone) {
          resolvedPhone = sanitizeString(normalizePhoneNumber(uData.phone), 20);
        }
        if (uData.role === 'super_admin') {
          resolvedRole = 'admin';
        }
      }
    } catch (err) {
      console.warn('[resolveReferrerAttribution] read failed', {
        collection: `users/${cleanRef}`,
        code: (err as { code?: string })?.code || 'unknown',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    addedByUid: cleanRef,
    addedByName: resolvedName,
    addedByPhone: resolvedPhone,
    addedByRole: resolvedRole,
    isReferral: true,
  };
}

export interface SupervisorDriverGroup {
  key: string;
  uid: string;
  name: string;
  role: 'admin' | 'supervisor' | 'self' | 'legacy';
  drivers: DriverRecord[];
  totalCount: number;
  approvedCount: number;
  pendingCount: number;
  needsWorkCount: number;
}

export function getDriverAddedTimestampMs(driver: DriverRecord): number {
  const candidates = [driver.addedAt, driver.createdAt];
  for (const val of candidates) {
    if (!val) continue;
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string') {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) return ms;
    }
    if (typeof val === 'object') {
      const rec = val as { toMillis?: () => number; seconds?: number };
      if (typeof rec.toMillis === 'function') {
        const ms = rec.toMillis();
        if (Number.isFinite(ms)) return ms;
      }
      if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
        return rec.seconds * 1000;
      }
    }
  }
  return 0;
}

export function formatDriverAddedDateAr(driver: DriverRecord): string {
  const ms = getDriverAddedTimestampMs(driver);
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleDateString('ar-YE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return new Date(ms).toLocaleDateString('en-GB');
  }
}

export function isSelfRegisteredDriver(driver: DriverRecord): boolean {
  const addedUid = String(driver.addedByUid || '').trim();
  const drvUid = String(driver.uid || '').trim();
  return Boolean(addedUid && drvUid && addedUid === drvUid);
}

export function filterDriversForSupervisor(
  drivers: DriverRecord[],
  supervisorUid: string
): DriverRecord[] {
  const cleanSupUid = String(supervisorUid || '').trim();
  if (!cleanSupUid) return [];
  // Return ALL drivers linked by addedByUid across all subscriptionStatus values
  // (trial, active, reminder_due, expired, suspended) and legacy docs without subscriptionStatus.
  return drivers.filter((d) => String(d.addedByUid || '').trim() === cleanSupUid);
}

export interface DriverAttributionDiagnostics {
  total: number;
  linkedToStaffCount: number;
  missingAddedByUidCount: number;
  selfRegisteredCount: number;
  unmatchedSupervisorCount: number;
  missingAddedByPhoneCount: number;
  legacyNoSubStatusCount: number;
  unlinkedDrivers: DriverRecord[];
}

export function diagnoseDriverAttribution(
  drivers: DriverRecord[],
  validSupervisorUids?: Set<string>
): DriverAttributionDiagnostics {
  const unlinkedDrivers: DriverRecord[] = [];
  let missingAddedByUidCount = 0;
  let selfRegisteredCount = 0;
  let unmatchedSupervisorCount = 0;
  let missingAddedByPhoneCount = 0;
  let legacyNoSubStatusCount = 0;
  let linkedToStaffCount = 0;
  const hasKnownSupervisors = Boolean(validSupervisorUids && validSupervisorUids.size > 0);

  for (const d of drivers) {
    const addedUid = String(d.addedByUid || '').trim();
    if (!d.subscriptionStatus) {
      legacyNoSubStatusCount += 1;
    }
    if (!addedUid) {
      missingAddedByUidCount += 1;
      unlinkedDrivers.push(d);
    } else if (isSelfRegisteredDriver(d)) {
      selfRegisteredCount += 1;
      unlinkedDrivers.push(d);
    } else if (hasKnownSupervisors && !validSupervisorUids!.has(addedUid)) {
      unmatchedSupervisorCount += 1;
      unlinkedDrivers.push(d);
    } else {
      linkedToStaffCount += 1;
      if (!String(d.addedByPhone || '').trim()) {
        missingAddedByPhoneCount += 1;
      }
    }
  }

  return {
    total: drivers.length,
    linkedToStaffCount,
    missingAddedByUidCount,
    selfRegisteredCount,
    unmatchedSupervisorCount,
    missingAddedByPhoneCount,
    legacyNoSubStatusCount,
    unlinkedDrivers,
  };
}

export function getDriverAttributionLabel(
  driver: DriverRecord,
  userNamesByUid?: Record<string, string>
): string {
  if (!driver.addedByUid) return 'إدارة النظام (سجل سابق)';
  if (isSelfRegisteredDriver(driver)) return 'تسجيل ذاتي';
  const liveName = userNamesByUid?.[driver.addedByUid]?.trim();
  if (liveName) return liveName;
  if (driver.addedByName?.trim() && driver.addedByName.trim() !== 'مشرف (رابط دعوة)') {
    return driver.addedByName.trim();
  }
  return driver.addedByName?.trim() || `مشرف (${driver.addedByUid.slice(0, 6)})`;
}

export function groupDriversBySupervisor(
  drivers: DriverRecord[],
  userNamesByUid?: Record<string, string>
): SupervisorDriverGroup[] {
  const map = new Map<string, SupervisorDriverGroup>();

  for (const drv of drivers) {
    let key = 'legacy';
    let uid = '';
    let name = 'إدارة النظام (سجلات سابقة)';
    let role: SupervisorDriverGroup['role'] = 'legacy';

    if (drv.addedByUid) {
      if (isSelfRegisteredDriver(drv)) {
        key = 'self';
        uid = 'self';
        name = 'التسجيل الذاتي عبر التطبيق';
        role = 'self';
      } else {
        key = drv.addedByUid;
        uid = drv.addedByUid;
        name = getDriverAttributionLabel(drv, userNamesByUid);
        role = drv.addedByRole === 'admin' ? 'admin' : 'supervisor';
      }
    }

    let group = map.get(key);
    if (!group) {
      group = {
        key,
        uid,
        name,
        role,
        drivers: [],
        totalCount: 0,
        approvedCount: 0,
        pendingCount: 0,
        needsWorkCount: 0,
      };
      map.set(key, group);
    }

    group.drivers.push(drv);
    group.totalCount += 1;
    if (drv.approvalStatus === 'approved') {
      group.approvedCount += 1;
    } else if (drv.approvalStatus === 'pending_review') {
      group.pendingCount += 1;
    } else {
      group.needsWorkCount += 1;
    }
  }

  const orderWeight: Record<SupervisorDriverGroup['role'], number> = {
    admin: 0,
    supervisor: 1,
    self: 2,
    legacy: 3,
  };

  return Array.from(map.values())
    .map((g) => ({
      ...g,
      drivers: [...g.drivers].sort((a, b) => getDriverAddedTimestampMs(b) - getDriverAddedTimestampMs(a)),
    }))
    .sort((a, b) => {
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return orderWeight[a.role] - orderWeight[b.role];
    });
}

/**
 * Compresses an uploaded image file via HTML5 Canvas so it safely fits within
 * Firestore document payload limits (< 280,000 chars base64 DataURL) while
 * preserving crisp readability for ID cards and vehicle photos.
 */
export function createSampleIdCardDataUrl(
  name = 'أحمد سالم باحبيب',
  idNum = '03010045892'
): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 640, 400);

  // Top header banner
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, 640, 52);

  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 636, 396);

  // Header Title
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('الجمهورية اليمنية — مصلحة الأحوال المدنية والسجل المدني', 320, 33);

  // Text Lines
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'right';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(`الاسم الكامل: ${name}`, 600, 105);
  ctx.fillText(`الرقم الوطني: ${idNum}`, 600, 145);
  ctx.fillText('تاريخ الميلاد: 1990/04/12', 600, 185);
  ctx.fillText('مكان الإصدار: عدن', 600, 225);
  ctx.fillText('تاريخ الانتهاء: 2030/12/31', 600, 265);
  ctx.fillText('نوع الوثيقة: بطاقة شخصية ذكية', 600, 305);

  // Photo Box on Left
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(40, 80, 160, 210);
  ctx.strokeStyle = '#94a3b8';
  ctx.strokeRect(40, 80, 160, 210);
  ctx.fillStyle = '#0f766e';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('صورة الهوية', 120, 190);

  // Footer bar
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(4, 350, 632, 44);
  ctx.fillStyle = '#475569';
  ctx.font = '13px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`ID-YEM-${idNum}<<<<<<<<<<${Date.now()}`, 320, 377);

  return canvas.toDataURL('image/jpeg', 0.88);
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1024,
  maxChars = 270000
): Promise<string> {
  if (!file || file.size === 0) {
    throw new Error('الملف المحدد فارغ.');
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة المحدد.'));
    reader.onload = () => {
      const resultStr = String(reader.result || '');

      const img = new Image();
      img.onerror = () => reject(new Error('تعذر تحميل الصورة للمعالجة. يرجى اختيار ملف صورة آخر.'));
      img.onload = () => {
        try {
          let width = img.naturalWidth || img.width || 800;
          let height = img.naturalHeight || img.height || 600;

          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            if (resultStr.length <= maxChars) {
              resolve(resultStr);
              return;
            }
            reject(new Error('المتصفح لا يدعم ضغط الصور.'));
            return;
          }

          let currentWidth = Math.max(180, width);
          let currentHeight = Math.max(140, height);
          let quality = 0.82;
          let compressed = '';

          for (let attempt = 0; attempt < 8; attempt++) {
            canvas.width = currentWidth;
            canvas.height = currentHeight;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, currentWidth, currentHeight);
            ctx.drawImage(img, 0, 0, currentWidth, currentHeight);

            compressed = canvas.toDataURL('image/jpeg', quality);
            if (compressed.length <= maxChars) {
              resolve(compressed);
              return;
            }
            quality = Math.max(0.35, quality - 0.1);
            currentWidth = Math.round(currentWidth * 0.8);
            currentHeight = Math.round(currentHeight * 0.8);
          }

          resolve(compressed);
        } catch (canvasErr) {
          reject(canvasErr);
        }
      };
      img.src = resultStr;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Calls server-side /api/drivers/ocr-id endpoint authenticated with Firebase or session token.
 * GEMINI_API_KEY never touches the browser.
 */
export async function extractIdCardViaOcr(
  imageDataUrl: string,
  userProfile?: UserProfile | null
): Promise<OcrIdExtractionResult> {
  if (!navigator.onLine) {
    throw new Error(
      'تتطلب القراءة التلقائية بالذكاء الاصطناعي اتصالاً بالإنترنت. يمكنك إدخال بيانات الهوية يدوياً.'
    );
  }

  let token = '';
  const currentUser = auth.currentUser;
  if (currentUser) {
    token = await currentUser.getIdToken().catch(() => '');
  }
  if (!token) {
    const rawUid = userProfile?.uid || 'phone_user';
    token =
      rawUid.startsWith('phone_') || rawUid.startsWith('local_') || rawUid.startsWith('user_')
        ? rawUid
        : `phone_${rawUid}`;
  }

  const response = await fetch('/api/drivers/ocr-id', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ imageDataUrl }),
  });

  const payload = (await response.json().catch(() => ({}))) as Partial<OcrIdExtractionResult> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(
      payload.error || 'تعذر قراءة بيانات البطاقة حالياً. يمكنك مراجعة الصورة وإدخال البيانات يدوياً.'
    );
  }

  return {
    fullName: String(payload.fullName ?? ''),
    idNumber: String(payload.idNumber ?? ''),
    birthDate: String(payload.birthDate ?? ''),
    issuePlace: String(payload.issuePlace ?? ''),
    expiryDate: String(payload.expiryDate ?? ''),
    documentType:
      payload.documentType === 'passport' || payload.documentType === 'driver_license'
        ? payload.documentType
        : 'national_id',
    confidence:
      payload.confidence === 'high' || payload.confidence === 'low'
        ? payload.confidence
        : 'medium',
    notes: String(payload.notes ?? ''),
  };
}

export interface DriverApplicationPayload {
  fullName: string;
  phone: string;
  whatsappPhone: string;
  areaId: string;
  areaName: string;
  address: string;
  vehicleType: VehicleType;
  vehicleModel: string;
  vehicleColor: string;
  plateNumber: string;
  seatCapacity: number;
  routeAreaIds: string[];
  routeSummary: string;
  idType: DriverDocumentType;
  idNumber: string;
  fullNameOnId: string;
  birthDate: string;
  issuePlace: string;
  expiryDate: string;
  licenseNumber: string;
  idCardFrontData: string;
  vehiclePhotoData: string;
  idCardFrontKey?: string;
  vehiclePhotoKey?: string;
  ocrExtractedJson: string;
  ocrConfidence: 'high' | 'medium' | 'low' | 'manual';
}

export function validateDriverPayload(
  input: DriverApplicationPayload,
  requireIdCardImage: boolean
): string | null {
  const fullName = input.fullName.trim();
  if (fullName.length < 2 || fullName.length > 100) {
    return 'الاسم الكامل للسائق يجب أن يكون بين حرفين و100 حرف.';
  }

  const normalizedPhone = normalizePhoneNumber(input.phone);
  if (!VALIDATION_LIMITS.PHONE_REGEX.test(normalizedPhone)) {
    return 'يرجى إدخال رقم هاتف صحيح للسائق (مثال: 771234567).';
  }

  if (!input.areaId.trim() || !input.areaName.trim()) {
    return 'يرجى اختيار المنطقة الرئيسية لعمل السائق.';
  }

  if (input.vehicleModel.trim().length < 2 || input.vehicleModel.trim().length > 80) {
    return 'يرجى إدخال نوع وموديل المركبة (مثال: باص دباب سوزوكي 2018).';
  }

  if (input.plateNumber.trim().length < 2 || input.plateNumber.trim().length > 30) {
    return 'يرجى إدخال رقم اللوحة المعدنية للمركبة بشكل صحيح.';
  }

  const seats = Math.trunc(Number(input.seatCapacity));
  if (!Number.isFinite(seats) || seats < 1 || seats > 60) {
    return 'عدد المقاعد يجب أن يكون بين 1 و 60 مقعداً.';
  }

  if (input.routeSummary.trim().length < 2 || input.routeSummary.trim().length > 250) {
    return 'يرجى كتابة خط السير المعتاد للسائق (مثال: التواهي ← المعلا ← كريتر).';
  }

  if (input.idNumber.trim().length < 4 || input.idNumber.trim().length > 40) {
    return 'يرجى إدخال رقم البطاقة الشخصية أو الوثيقة (4 خانات على الأقل).';
  }

  if (input.fullNameOnId.trim().length < 2 || input.fullNameOnId.trim().length > 120) {
    return 'يرجى إدخال الاسم الكامل كما يظهر في البطاقة الشخصية.';
  }

  if (requireIdCardImage && !input.idCardFrontData && !input.idCardFrontKey) {
    return 'يرجى إرفاق صورة البطاقة الشخصية أو وثيقة الهوية للتحقق.';
  }

  if (input.idCardFrontData.length > 300000 || input.vehiclePhotoData.length > 300000) {
    return 'حجم إحدى الصور المرفقة يتجاوز الحد المسموح بعد الضغط.';
  }

  return null;
}

export interface FetchDriversOptions {
  role?: UserProfile['role'];
  currentUid?: string;
}

export async function fetchDrivers(
  isStaff: boolean,
  options?: FetchDriversOptions
): Promise<DriverRecord[]> {
  const liveAuthUid = String(auth.currentUser?.uid || '').trim();
  const isSuperAdmin = isStaff && options?.role === 'super_admin';
  const currentUid = (
    isStaff && options?.role === 'moderator'
      ? liveAuthUid || options?.currentUid || ''
      : options?.currentUid || liveAuthUid || ''
  ).trim();
  const isSupervisorScoped = isStaff && options?.role === 'moderator' && Boolean(currentUid);

  const filterOffline = (cached: DriverRecord[]) => {
    if (!isStaff) {
      return cached.filter(
        (d) => isDriverPubliclyVisible(d) && shouldDriverBeVisibleToPassengers(d)
      );
    }
    if (isSupervisorScoped) {
      return filterDriversForSupervisor(cached, currentUid).sort(
        (a, b) => getDriverAddedTimestampMs(b) - getDriverAddedTimestampMs(a)
      );
    }
    return cached;
  };

  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedDriversList();
    return filterOffline(cached);
  }

  const path = 'drivers';
  try {
    // Supervisor query uses strictly where('addedByUid', '==', currentUid) without orderBy
    // so NO composite index is required and trial/active/expired/suspended/legacy docs all return.
    const q = isSuperAdmin
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(200))
      : isSupervisorScoped
      ? query(collection(db, path), where('addedByUid', '==', currentUid), limit(200))
      : isStaff && !options?.role
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(200))
      : query(collection(db, path), where('approvalStatus', '==', 'approved'), limit(150));

    const snap = await getDocs(q);
    let list = snap.docs.map((d) => {
      const data = d.data() as DriverRecord;
      return {
        ...data,
        id: data.id || d.id,
      };
    });

    if (isSupervisorScoped) {
      list = filterDriversForSupervisor(list, currentUid).sort(
        (a, b) => getDriverAddedTimestampMs(b) - getDriverAddedTimestampMs(a)
      );
    } else if (!isStaff) {
      list = list.filter(
        (d) => isDriverPubliclyVisible(d) && shouldDriverBeVisibleToPassengers(d)
      );
    }

    if (isSuperAdmin || (isStaff && !options?.role)) {
      await cacheDriversList(list);
    } else {
      // Merge into driversCache so public approved fetches and supervisor-scoped fetches
      // never overwrite each other in IndexedDB.
      await upsertCachedDriversList(list);
    }
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (error) {
    const errCode = (error as { code?: string })?.code || 'unknown';
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error('[fetchDrivers] Firestore list failed', {
      fn: 'fetchDrivers',
      collection: path,
      isStaff,
      role: options?.role ?? null,
      currentUid: currentUid || null,
      authUid: liveAuthUid || null,
      code: errCode,
      message: errMsg,
    });

    // Never mask staff/supervisor permission errors behind cached public passenger rows.
    if (isStaff && isFirestorePermissionDenied(error)) {
      handleFirestoreError(error, OperationType.LIST, path);
    }

    const cached = await getCachedDriversList();
    const filteredCached = filterOffline(cached);
    if (filteredCached.length > 0) {
      return filteredCached;
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMyDriverApplication(uid: string): Promise<DriverRecord | null> {
  if (!uid || !navigator.onLine || !auth.currentUser) {
    const cached = await getCachedDriversList();
    return cached.find((d) => d.uid === uid || d.id === uid) ?? null;
  }

  const path = `drivers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'drivers', uid));
    if (!snap.exists()) return null;
    return snap.data() as DriverRecord;
  } catch (error) {
    console.warn('[fetchMyDriverApplication] read failed', {
      collection: path,
      code: (error as { code?: string })?.code || 'unknown',
      message: error instanceof Error ? error.message : String(error),
    });
    const cached = await getCachedDriversList();
    return cached.find((d) => d.uid === uid || d.id === uid) ?? null;
  }
}

export async function fetchDriverDocument(driverId: string): Promise<DriverDocumentRecord | null> {
  if (!driverId || !navigator.onLine || !auth.currentUser) return null;
  const path = `driver_documents/${driverId}`;
  try {
    const snap = await getDoc(doc(db, 'driver_documents', driverId));
    if (!snap.exists()) return null;
    return snap.data() as DriverDocumentRecord;
  } catch (error) {
    console.warn('[fetchDriverDocument] read failed', {
      collection: path,
      code: (error as { code?: string })?.code || 'unknown',
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

function isFirestorePermissionDenied(error: unknown): boolean {
  const errObj = (error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

/**
 * Builds the exact field patch allowed by firestore.rules on self-resubmission
 * (never touches addedBy*, createdAt, createdBy, driverCode, approved*, rating*, tripsCount, defaultPrice*, or subscription*).
 */
export function buildDriverResubmitPatch(
  payload: DriverApplicationPayload,
  existingDriver?: DriverRecord | null
): Record<string, unknown> {
  const normalizedPhone = normalizePhoneNumber(payload.phone);
  const normalizedWhatsapp = payload.whatsappPhone.trim()
    ? normalizePhoneNumber(payload.whatsappPhone)
    : normalizedPhone;

  const patch: Record<string, unknown> = {
    fullName: sanitizeString(payload.fullName, 100),
    phone: normalizedPhone,
    whatsappPhone: sanitizeString(normalizedWhatsapp, 20),
    city: 'عدن',
    areaId: sanitizeString(payload.areaId, 64),
    areaName: sanitizeString(payload.areaName, 80),
    address: sanitizeString(payload.address, 200),
    vehicleType: payload.vehicleType,
    vehicleModel: sanitizeString(payload.vehicleModel, 80),
    vehicleColor: sanitizeString(payload.vehicleColor, 40),
    plateNumber: sanitizeString(payload.plateNumber, 30),
    seatCapacity: Math.trunc(Number(payload.seatCapacity)),
    routeAreaIds: payload.routeAreaIds.slice(0, 15),
    routeSummary: sanitizeString(payload.routeSummary, 250),
    approvalStatus: 'pending_review',
    isActive: false,
  };

  if (payload.vehiclePhotoKey && payload.vehiclePhotoKey !== existingDriver?.vehiclePhotoKey) {
    patch.vehiclePhotoKey = payload.vehiclePhotoKey;
  }

  return patch;
}

function validateDriverFirestoreConstraints(
  record: Record<string, unknown>,
  isNew: boolean
): string | null {
  const validIdRe = /^[a-zA-Z0-9_\-]{1,128}$/;
  const validKeyRe =
    /^(avatars|vehicles|kyc|chat-images)\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|png|webp)$/;
  const validVehicleTypes = new Set(['bus_micro', 'bus_coaster', 'van', 'taxi']);
  const validApprovalStatuses = new Set(['pending_review', 'needs_completion', 'approved', 'rejected']);
  const validAvailabilityStatuses = new Set(['available', 'busy', 'offline']);
  const validSubStatuses = new Set(['trial', 'active', 'reminder_due', 'expired', 'suspended']);
  const str = (k: string) => (typeof record[k] === 'string' ? (record[k] as string) : '');
  const codePointLen = (s: string) => Array.from(s).length;

  if (!validIdRe.test(str('id')) || !validIdRe.test(str('uid'))) {
    return 'معرّف الحساب غير صالح.';
  }
  if (isNew && (codePointLen(str('driverCode')) < 3 || codePointLen(str('driverCode')) > 24)) {
    return 'كود السائق غير صالح.';
  }
  if (!/^\+?[0-9]{7,15}$/.test(str('phone'))) {
    return 'صيغة رقم الهاتف غير صالحة (يجب أن يكون من 7 إلى 15 رقماً).';
  }
  if (codePointLen(str('whatsappPhone')) > 20) {
    return 'رقم الواتساب يجب ألا يتجاوز 20 خانة.';
  }
  if (codePointLen(str('fullName')) < 2 || codePointLen(str('fullName')) > 100) {
    return 'الاسم الكامل يجب أن يكون بين حرفين و100 حرف.';
  }
  if (codePointLen(str('city')) < 2 || codePointLen(str('city')) > 60) {
    return 'اسم المدينة غير صالح.';
  }
  if (codePointLen(str('areaId')) < 1 || codePointLen(str('areaId')) > 64 || codePointLen(str('areaName')) < 2 || codePointLen(str('areaName')) > 80) {
    return 'يرجى اختيار المنطقة الرئيسية بشكل صحيح.';
  }
  if (codePointLen(str('address')) > 200) {
    return 'العنوان التفصيلي يجب ألا يتجاوز 200 حرف.';
  }
  if (!validVehicleTypes.has(str('vehicleType'))) {
    return 'نوع المركبة المختار غير صالح.';
  }
  if (codePointLen(str('vehicleModel')) < 2 || codePointLen(str('vehicleModel')) > 80) {
    return 'موديل المركبة يجب أن يكون بين حرفين و80 حرفاً.';
  }
  if (codePointLen(str('vehicleColor')) > 40) {
    return 'لون المركبة يجب ألا يتجاوز 40 حرفاً.';
  }
  if (codePointLen(str('plateNumber')) < 2 || codePointLen(str('plateNumber')) > 30) {
    return 'رقم اللوحة يجب أن يكون بين حرفين و30 حرفاً.';
  }
  if (codePointLen(str('routeSummary')) < 2 || codePointLen(str('routeSummary')) > 250) {
    return 'وصف خط السير يجب أن يكون بين حرفين و250 حرفاً.';
  }
  const seats = record.seatCapacity;
  if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 1 || seats > 60) {
    return 'عدد المقاعد يجب أن يكون عدداً صحيحاً بين 1 و 60.';
  }
  const routeIds = record.routeAreaIds;
  if (!Array.isArray(routeIds) || routeIds.length > 15 || (routeIds.length > 0 && typeof routeIds[0] !== 'string')) {
    return 'مناطق خط السير المختارة غير صالحة.';
  }
  if ('approvalStatus' in record && !validApprovalStatuses.has(str('approvalStatus'))) {
    return 'حالة الطلب غير صالحة.';
  }
  if ('availabilityStatus' in record && !validAvailabilityStatuses.has(str('availabilityStatus'))) {
    return 'حالة التوفر غير صالحة.';
  }
  if ('vehiclePhotoKey' in record) {
    const k = str('vehiclePhotoKey');
    if (k !== '' && (k.length > 260 || !validKeyRe.test(k))) {
      return 'مرجع صورة المركبة غير صالح. أعد رفع الصورة وحاول مجدداً.';
    }
  }
  if (isNew) {
    if (!validIdRe.test(str('addedByUid'))) {
      return 'معرّف الإحالة غير صالح.';
    }
    if (codePointLen(str('addedByName')) > 100) {
      return 'اسم المُضيف يجب ألا يتجاوز 100 حرف.';
    }
    if ('addedByPhone' in record && codePointLen(str('addedByPhone')) > 20) {
      return 'رقم هاتف المُضيف غير صالح.';
    }
    if (str('addedByRole') !== 'supervisor' && str('addedByRole') !== 'admin') {
      return 'دور المُضيف غير صالح.';
    }
    if (!validIdRe.test(str('createdBy'))) {
      return 'معرّف منشئ الطلب غير صالح.';
    }
    if ('subscriptionStatus' in record && !validSubStatuses.has(str('subscriptionStatus'))) {
      return 'حالة الاشتراك الافتراضية غير صالحة.';
    }
    if ('currency' in record && codePointLen(str('currency')) > 12) {
      return 'رمز العملة غير صالح.';
    }
    if ('billingCycleDays' in record) {
      const b = record.billingCycleDays;
      if (typeof b !== 'number' || !Number.isInteger(b) || b < 1 || b > 366) {
        return 'مدة دورة الاشتراك غير صالحة.';
      }
    }
    if ('reminderDaysBefore' in record) {
      const r = record.reminderDaysBefore;
      if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > 30) {
        return 'عدد أيام التذكير غير صالح.';
      }
    }
  }
  return null;
}

function validateDriverDocFirestoreConstraints(docRec: Record<string, unknown>): string | null {
  const validIdRe = /^[a-zA-Z0-9_\-]{1,128}$/;
  const validKeyRe =
    /^(avatars|vehicles|kyc|chat-images)\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|png|webp)$/;
  const validIdTypes = new Set(['national_id', 'passport', 'driver_license']);
  const validOcrConf = new Set(['high', 'medium', 'low', 'manual']);
  const str = (k: string) => (typeof docRec[k] === 'string' ? (docRec[k] as string) : '');
  const codePointLen = (s: string) => Array.from(s).length;

  if (!validIdRe.test(str('driverId')) || !validIdRe.test(str('uid'))) {
    return 'معرّف وثيقة السائق غير صالح.';
  }
  if (!validIdTypes.has(str('idType'))) {
    return 'نوع وثيقة الهوية المختار غير صالح.';
  }
  if (codePointLen(str('idNumber')) < 4 || codePointLen(str('idNumber')) > 40) {
    return 'رقم البطاقة الشخصية يجب أن يكون بين 4 و40 خانة.';
  }
  if (codePointLen(str('fullNameOnId')) < 2 || codePointLen(str('fullNameOnId')) > 120) {
    return 'الاسم الكامل كما في البطاقة يجب أن يكون بين حرفين و120 حرفاً.';
  }
  if (codePointLen(str('birthDate')) > 30) {
    return 'تاريخ الميلاد يجب ألا يتجاوز 30 حرفاً.';
  }
  if (codePointLen(str('issuePlace')) > 80) {
    return 'مكان الإصدار يجب ألا يتجاوز 80 حرفاً.';
  }
  if (codePointLen(str('expiryDate')) > 30) {
    return 'تاريخ الانتهاء يجب ألا يتجاوز 30 حرفاً.';
  }
  if (codePointLen(str('licenseNumber')) > 40) {
    return 'رقم رخصة القيادة يجب ألا يتجاوز 40 حرفاً.';
  }
  if (codePointLen(str('ocrExtractedJson')) > 2000) {
    return 'البيانات المستخرجة من البطاقة أطول من الحد المسموح.';
  }
  if (!validOcrConf.has(str('ocrConfidence'))) {
    return 'درجة دقة قراءة البطاقة غير صالحة.';
  }
  if (str('idCardFrontData').length > 300000 || str('vehiclePhotoData').length > 300000) {
    return 'حجم إحدى الصور المرفقة يتجاوز الحد المسموح (300 كيلوبايت بعد الضغط).';
  }
  if ('idCardFrontKey' in docRec) {
    const k = str('idCardFrontKey');
    if (k !== '' && (k.length > 260 || !validKeyRe.test(k))) {
      return 'مرجع صورة البطاقة الشخصية غير صالح. أعد رفع صورة البطاقة وحاول مجدداً.';
    }
  }
  if ('vehiclePhotoKey' in docRec) {
    const k = str('vehiclePhotoKey');
    if (k !== '' && (k.length > 260 || !validKeyRe.test(k))) {
      return 'مرجع صورة المركبة غير صالح. أعد رفع صورة المركبة وحاول مجدداً.';
    }
  }
  return null;
}

function buildNonPiiDriverRuleAudit(
  driverRec: Record<string, unknown>,
  docRec: Record<string, unknown>,
  liveUid: string
): Record<string, unknown> {
  const validIdRe = /^[a-zA-Z0-9_\-]{1,128}$/;
  const validKeyRe =
    /^(avatars|vehicles|kyc|chat-images)\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|png|webp)$/;
  const s = (obj: Record<string, unknown>, k: string) =>
    typeof obj[k] === 'string' ? (obj[k] as string) : null;
  const cpLen = (v: string | null) => (v === null ? -1 : Array.from(v).length);
  const idKey = s(docRec, 'idCardFrontKey');
  const vehDocKey = s(docRec, 'vehiclePhotoKey');
  const vehDrvKey = s(driverRec, 'vehiclePhotoKey');
  const phone = s(driverRec, 'phone');
  const routeIds = Array.isArray(driverRec.routeAreaIds) ? driverRec.routeAreaIds : null;

  return {
    driver: {
      idMatchesAuth: s(driverRec, 'id') === liveUid,
      uidMatchesAuth: s(driverRec, 'uid') === liveUid,
      createdByMatchesAuth: s(driverRec, 'createdBy') === liveUid,
      addedByUidMatchesAuth: s(driverRec, 'addedByUid') === liveUid,
      addedByUidValid: validIdRe.test(s(driverRec, 'addedByUid') || ''),
      addedByRole: s(driverRec, 'addedByRole'),
      addedByNameLen: cpLen(s(driverRec, 'addedByName')),
      driverCodeLen: cpLen(s(driverRec, 'driverCode')),
      fullNameLen: cpLen(s(driverRec, 'fullName')),
      phoneMatches: phone !== null && /^\+?[0-9]{7,15}$/.test(phone),
      phoneLen: cpLen(phone),
      whatsappLen: cpLen(s(driverRec, 'whatsappPhone')),
      cityLen: cpLen(s(driverRec, 'city')),
      areaIdLen: cpLen(s(driverRec, 'areaId')),
      areaIdType: typeof driverRec.areaId,
      areaNameLen: cpLen(s(driverRec, 'areaName')),
      addressLen: cpLen(s(driverRec, 'address')),
      vehicleType: s(driverRec, 'vehicleType'),
      vehicleModelLen: cpLen(s(driverRec, 'vehicleModel')),
      vehicleColorLen: cpLen(s(driverRec, 'vehicleColor')),
      plateLen: cpLen(s(driverRec, 'plateNumber')),
      seatCapacity: driverRec.seatCapacity,
      seatIsInt: typeof driverRec.seatCapacity === 'number' && Number.isInteger(driverRec.seatCapacity),
      routeIdsLen: routeIds ? routeIds.length : -1,
      routeFirstIsStr: routeIds && routeIds.length > 0 ? typeof routeIds[0] === 'string' : true,
      routeSummaryLen: cpLen(s(driverRec, 'routeSummary')),
      approvalStatus: s(driverRec, 'approvalStatus'),
      availabilityStatus: s(driverRec, 'availabilityStatus'),
      isActive: driverRec.isActive,
      ratingAvg: driverRec.ratingAvg,
      ratingCount: driverRec.ratingCount,
      tripsCount: driverRec.tripsCount,
      subscriptionStatus: s(driverRec, 'subscriptionStatus'),
      monthlyFeeAmount: driverRec.monthlyFeeAmount,
      currency: s(driverRec, 'currency'),
      billingCycleDays: driverRec.billingCycleDays,
      reminderDaysBefore: driverRec.reminderDaysBefore,
      trialStartLen: cpLen(s(driverRec, 'trialStartAt')),
      trialEndLen: cpLen(s(driverRec, 'trialEndAt')),
      nextDueLen: cpLen(s(driverRec, 'nextDueAt')),
      hasVehiclePhotoKey: 'vehiclePhotoKey' in driverRec,
      vehiclePhotoKeyValid: vehDrvKey === null || vehDrvKey === '' || validKeyRe.test(vehDrvKey),
      hasUndefined: Object.entries(driverRec).filter(([, v]) => v === undefined).map(([k]) => k),
    },
    doc: {
      driverIdMatchesAuth: s(docRec, 'driverId') === liveUid,
      uidMatchesAuth: s(docRec, 'uid') === liveUid,
      idType: s(docRec, 'idType'),
      idNumberLen: cpLen(s(docRec, 'idNumber')),
      fullNameOnIdLen: cpLen(s(docRec, 'fullNameOnId')),
      birthDateLen: cpLen(s(docRec, 'birthDate')),
      issuePlaceLen: cpLen(s(docRec, 'issuePlace')),
      expiryDateLen: cpLen(s(docRec, 'expiryDate')),
      licenseLen: cpLen(s(docRec, 'licenseNumber')),
      idCardFrontDataLen: cpLen(s(docRec, 'idCardFrontData')),
      vehiclePhotoDataLen: cpLen(s(docRec, 'vehiclePhotoData')),
      hasIdCardFrontKey: 'idCardFrontKey' in docRec,
      idCardFrontKeyLen: cpLen(idKey),
      idCardFrontKeyValid: idKey === null || idKey === '' || validKeyRe.test(idKey),
      idCardFrontKeyDir: idKey ? idKey.split('/')[0] : null,
      idCardFrontKeyOwnerMatches: idKey ? idKey.split('/')[1] === liveUid : null,
      idCardFrontKeyExt: idKey ? idKey.split('.').pop() || null : null,
      hasVehiclePhotoKey: 'vehiclePhotoKey' in docRec,
      vehiclePhotoKeyValid: vehDocKey === null || vehDocKey === '' || validKeyRe.test(vehDocKey),
      ocrLen: cpLen(s(docRec, 'ocrExtractedJson')),
      ocrConfidence: s(docRec, 'ocrConfidence'),
      hasUndefined: Object.entries(docRec).filter(([, v]) => v === undefined).map(([k]) => k),
    },
  };
}

/**
 * Self-registration by passenger or resubmission when pending_review / needs_completion.
 */
export async function submitDriverApplication(
  actor: UserProfile,
  payload: DriverApplicationPayload,
  existingDriver: DriverRecord | null,
  existingDoc: DriverDocumentRecord | null,
  referralUidOverride?: string
): Promise<{ driver: DriverRecord; docRecord: DriverDocumentRecord }> {
  const liveUid = auth.currentUser?.uid || '';
  if (!liveUid) {
    throw new Error('يرجى تسجيل الدخول بحساب فعّال قبل إرسال طلب الانضمام كسائق.');
  }
  const driverId = liveUid;

  // Always verify live existence directly on the Firestore server so a stale/null local cache
  // never triggers a set()/create overwrite on an existing driver or driver_documents record.
  let resolvedExistingDriver = existingDriver;
  let resolvedExistingDoc = existingDoc;
  if (navigator.onLine && auth.currentUser) {
    if (!resolvedExistingDriver) {
      try {
        const drvSnap = await getDocFromServer(doc(db, 'drivers', driverId));
        if (drvSnap.exists()) {
          resolvedExistingDriver = drvSnap.data() as DriverRecord;
        }
      } catch (readErr) {
        console.warn('[submitDriverApplication] server pre-check drivers doc failed', {
          collection: `drivers/${driverId}`,
          code: (readErr as { code?: string })?.code || 'unknown',
          message: readErr instanceof Error ? readErr.message : String(readErr),
        });
      }
    }
    if (!resolvedExistingDoc) {
      try {
        const docSnap = await getDocFromServer(doc(db, 'driver_documents', driverId));
        if (docSnap.exists()) {
          resolvedExistingDoc = docSnap.data() as DriverDocumentRecord;
        }
      } catch (readErr) {
        console.warn('[submitDriverApplication] server pre-check driver_documents failed', {
          collection: `driver_documents/${driverId}`,
          code: (readErr as { code?: string })?.code || 'unknown',
          message: readErr instanceof Error ? readErr.message : String(readErr),
        });
      }
    }
  }

  // If the server already has an approved or rejected record for this UID, stop cleanly.
  if (resolvedExistingDriver && !existingDriver) {
    if (resolvedExistingDriver.approvalStatus === 'approved') {
      throw new Error('لديك ملف سائق معتمد مسبقاً في منصة على وين. حدّث الصفحة لعرض ملفك.');
    }
    if (resolvedExistingDriver.approvalStatus === 'rejected') {
      throw new Error('تم رفض طلبك السابق ولا يمكن إعادة إرساله تلقائياً. يرجى التواصل مع الإدارة.');
    }
  }

  const isResubmit = Boolean(resolvedExistingDriver);

  const err = validateDriverPayload(
    payload,
    !resolvedExistingDoc?.idCardFrontData && !resolvedExistingDoc?.idCardFrontKey
  );
  if (err) throw new Error(err);

  const driverCode = resolvedExistingDriver?.driverCode || generateUniqueDriverCode();
  const normalizedPhone = normalizePhoneNumber(payload.phone);
  const normalizedWhatsapp = payload.whatsappPhone.trim()
    ? normalizePhoneNumber(payload.whatsappPhone)
    : normalizedPhone;

  const refCandidate = isResubmit
    ? ''
    : isValidReferralUid(referralUidOverride) || getStoredDriverReferralUid();
  const attribution = isResubmit
    ? {
        addedByUid: resolvedExistingDriver?.addedByUid,
        addedByName: resolvedExistingDriver?.addedByName,
        addedByPhone: resolvedExistingDriver?.addedByPhone,
        addedByRole: resolvedExistingDriver?.addedByRole,
        isReferral: false,
      }
    : await resolveReferrerAttribution(refCandidate, { ...actor, uid: driverId });

  const selfAttribution = {
    addedByUid: driverId,
    addedByName: sanitizeString(actor.fullName || 'تسجيل ذاتي', 100) || 'تسجيل ذاتي',
    addedByPhone: '',
    addedByRole: (actor.role === 'super_admin' ? 'admin' : 'supervisor') as DriverAddedByRole,
  };

  const docRecord: Omit<DriverDocumentRecord, 'createdAt' | 'updatedAt'> = {
    driverId,
    uid: driverId,
    idType: payload.idType,
    idNumber: sanitizeString(payload.idNumber, 40),
    fullNameOnId: sanitizeString(payload.fullNameOnId, 120),
    birthDate: sanitizeString(payload.birthDate, 30),
    issuePlace: sanitizeString(payload.issuePlace, 80),
    expiryDate: sanitizeString(payload.expiryDate, 30),
    licenseNumber: sanitizeString(payload.licenseNumber, 40),
    idCardFrontData: payload.idCardFrontKey
      ? ''
      : payload.idCardFrontData || resolvedExistingDoc?.idCardFrontData || '',
    vehiclePhotoData: payload.vehiclePhotoKey
      ? ''
      : payload.vehiclePhotoData || resolvedExistingDoc?.vehiclePhotoData || '',
    ...(payload.idCardFrontKey || resolvedExistingDoc?.idCardFrontKey
      ? { idCardFrontKey: payload.idCardFrontKey ?? resolvedExistingDoc?.idCardFrontKey ?? '' }
      : {}),
    ...(payload.vehiclePhotoKey || resolvedExistingDoc?.vehiclePhotoKey
      ? { vehiclePhotoKey: payload.vehiclePhotoKey ?? resolvedExistingDoc?.vehiclePhotoKey ?? '' }
      : {}),
    ocrExtractedJson: sanitizeString(payload.ocrExtractedJson, 2000),
    ocrConfidence: payload.ocrConfidence,
  };

  const docConstraintErr = validateDriverDocFirestoreConstraints(
    docRecord as unknown as Record<string, unknown>
  );
  if (docConstraintErr) throw new Error(docConstraintErr);

  const docUpdatePatch: Record<string, unknown> = {
    idType: docRecord.idType,
    idNumber: docRecord.idNumber,
    fullNameOnId: docRecord.fullNameOnId,
    birthDate: docRecord.birthDate,
    issuePlace: docRecord.issuePlace,
    expiryDate: docRecord.expiryDate,
    licenseNumber: docRecord.licenseNumber,
    idCardFrontData: docRecord.idCardFrontData,
    vehiclePhotoData: docRecord.vehiclePhotoData,
    ocrExtractedJson: docRecord.ocrExtractedJson,
    ocrConfidence: docRecord.ocrConfidence,
    updatedAt: serverTimestamp(),
  };
  if ('idCardFrontKey' in docRecord) {
    docUpdatePatch.idCardFrontKey = docRecord.idCardFrontKey;
  }
  if ('vehiclePhotoKey' in docRecord) {
    docUpdatePatch.vehiclePhotoKey = docRecord.vehiclePhotoKey;
  }

  let effectiveAttribution = attribution;
  const buildNewDriverDoc = (attr: {
    addedByUid?: string;
    addedByName?: string;
    addedByPhone?: string;
    addedByRole?: DriverAddedByRole;
  }): Omit<DriverRecord, 'createdAt' | 'updatedAt'> => ({
    id: driverId,
    uid: driverId,
    driverCode,
    fullName: sanitizeString(payload.fullName, 100),
    phone: normalizedPhone,
    whatsappPhone: sanitizeString(normalizedWhatsapp, 20),
    city: 'عدن',
    areaId: sanitizeString(payload.areaId, 64),
    areaName: sanitizeString(payload.areaName, 80),
    address: sanitizeString(payload.address, 200),
    vehicleType: payload.vehicleType,
    vehicleModel: sanitizeString(payload.vehicleModel, 80),
    vehicleColor: sanitizeString(payload.vehicleColor, 40),
    plateNumber: sanitizeString(payload.plateNumber, 30),
    seatCapacity: Math.trunc(Number(payload.seatCapacity)),
    routeAreaIds: payload.routeAreaIds.slice(0, 15).map((id) => String(id)),
    routeSummary: sanitizeString(payload.routeSummary, 250),
    approvalStatus: 'pending_review',
    availabilityStatus: resolvedExistingDriver?.availabilityStatus ?? 'offline',
    adminReviewNote: resolvedExistingDriver?.adminReviewNote ?? '',
    approvedBy: resolvedExistingDriver?.approvedBy ?? '',
    approvedAt: resolvedExistingDriver?.approvedAt ?? '',
    ratingAvg: resolvedExistingDriver?.ratingAvg ?? 0,
    ratingCount: resolvedExistingDriver?.ratingCount ?? 0,
    tripsCount: resolvedExistingDriver?.tripsCount ?? 0,
    isActive: false,
    ...(payload.vehiclePhotoKey || resolvedExistingDriver?.vehiclePhotoKey
      ? { vehiclePhotoKey: payload.vehiclePhotoKey ?? resolvedExistingDriver?.vehiclePhotoKey ?? '' }
      : {}),
    ...(resolvedExistingDriver?.defaultPrice
      ? {
          defaultPrice: resolvedExistingDriver.defaultPrice,
          priceUpdatedAt: resolvedExistingDriver.priceUpdatedAt || '',
          priceUpdatedBy: resolvedExistingDriver.priceUpdatedBy || '',
          priceUpdatedByName: resolvedExistingDriver.priceUpdatedByName || '',
        }
      : {}),
    ...(attr.addedByUid
      ? {
          addedByUid: attr.addedByUid,
          addedByName: sanitizeString(attr.addedByName || '', 100),
          ...(attr.addedByPhone
            ? { addedByPhone: sanitizeString(attr.addedByPhone, 20) }
            : {}),
          addedByRole: attr.addedByRole || 'supervisor',
          addedAt: resolvedExistingDriver?.addedAt ?? serverTimestamp(),
        }
      : {}),
    ...(isResubmit
      ? preserveExistingSubscriptionFields(resolvedExistingDriver)
      : buildInitialTrialSubscription(SUBSCRIPTION_DEFAULT_TRIAL_DAYS)),
    createdBy: resolvedExistingDriver?.createdBy ?? driverId,
  });

  let finalDriverRecord = buildNewDriverDoc(effectiveAttribution);

  const driverConstraintErr = validateDriverFirestoreConstraints(
    (isResubmit && resolvedExistingDriver
      ? { id: driverId, uid: driverId, ...buildDriverResubmitPatch(payload, resolvedExistingDriver) }
      : finalDriverRecord) as unknown as Record<string, unknown>,
    !isResubmit
  );
  if (driverConstraintErr) throw new Error(driverConstraintErr);

  const commitWrite = async (attr: typeof effectiveAttribution) => {
    const batch = writeBatch(db);
    if (isResubmit && resolvedExistingDriver) {
      const resubmitPatch = buildDriverResubmitPatch(payload, resolvedExistingDriver);
      batch.update(doc(db, 'drivers', driverId), {
        ...resubmitPatch,
        updatedAt: serverTimestamp(),
      });
    } else {
      const newRecord = buildNewDriverDoc(attr);
      batch.set(doc(db, 'drivers', driverId), {
        ...newRecord,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      finalDriverRecord = newRecord;
    }

    if (resolvedExistingDoc) {
      batch.update(doc(db, 'driver_documents', driverId), docUpdatePatch);
    } else {
      batch.set(doc(db, 'driver_documents', driverId), {
        ...docRecord,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  };

  try {
    await commitWrite(effectiveAttribution);
  } catch (error) {
    const rawCode = (error as { code?: string })?.code || 'unknown';
    let serverHasDriver: boolean | null = null;
    let serverHasDoc: boolean | null = null;
    let serverDriverStatus: string | null = null;
    let serverCheckError: string | null = null;
    try {
      const [sDrv, sDoc] = await Promise.all([
        getDocFromServer(doc(db, 'drivers', driverId)),
        getDocFromServer(doc(db, 'driver_documents', driverId)),
      ]);
      serverHasDriver = sDrv.exists();
      serverHasDoc = sDoc.exists();
      serverDriverStatus = sDrv.exists()
        ? String((sDrv.data() as Partial<DriverRecord>).approvalStatus || 'unknown')
        : null;
    } catch (chkErr) {
      serverCheckError = `${(chkErr as { code?: string })?.code || 'unknown'}: ${
        chkErr instanceof Error ? chkErr.message : String(chkErr)
      }`;
    }

    const audit = buildNonPiiDriverRuleAudit(
      finalDriverRecord as unknown as Record<string, unknown>,
      docRecord as unknown as Record<string, unknown>,
      liveUid
    ) as { driver: Record<string, unknown>; doc: Record<string, unknown> };

    console.error(
      '[submitDriverApplication] summary',
      JSON.stringify({
        code: rawCode,
        isResubmit,
        hasExistingDriver: Boolean(resolvedExistingDriver),
        hasExistingDoc: Boolean(resolvedExistingDoc),
        serverHasDriver,
        serverHasDoc,
        serverDriverStatus,
        serverCheckError,
        isReferral: effectiveAttribution.isReferral,
        addedByMatchesAuth: effectiveAttribution.addedByUid === liveUid,
        addedByRole: effectiveAttribution.addedByRole || null,
      })
    );
    console.error('[submitDriverApplication] docAudit', JSON.stringify(audit.doc));
    console.error('[submitDriverApplication] driverAudit', JSON.stringify(audit.driver));

    // If a stale/deleted ?ref=<uid> referral link fails Firestore rule verification, retry cleanly as self-registration
    if (!isResubmit && effectiveAttribution.isReferral && isFirestorePermissionDenied(error)) {
      clearStoredDriverReferralUid();
      effectiveAttribution = { ...selfAttribution, isReferral: false };
      try {
        await commitWrite(effectiveAttribution);
      } catch (retryError) {
        console.error('[submitDriverApplication] self-attribution retry failed', {
          code: (retryError as { code?: string })?.code || 'unknown',
          message: retryError instanceof Error ? retryError.message : String(retryError),
          driverId,
        });
        handleFirestoreError(retryError, OperationType.WRITE, `drivers/${driverId}`);
      }
    } else {
      handleFirestoreError(
        error,
        isResubmit ? OperationType.UPDATE : OperationType.CREATE,
        `drivers/${driverId}`
      );
    }
  }

  if (!isResubmit && refCandidate) {
    clearStoredDriverReferralUid();
  }

  await writeAuditLog({
    actorUid: driverId,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isResubmit ? 'driver_application_resubmitted' : 'driver_application_submitted',
    targetType: 'driver',
    targetId: driverId,
    previousValue: resolvedExistingDriver ? resolvedExistingDriver.approvalStatus : 'none',
    newValue: `${finalDriverRecord.fullName} (${driverCode}) - ${finalDriverRecord.plateNumber}${
      finalDriverRecord.addedByUid ? ` | addedByUid=${finalDriverRecord.addedByUid}` : ''
    }`,
  }).catch((logErr) => {
    console.warn('Driver application audit log skipped:', logErr);
  });

  await setLastSyncTime(new Date().toISOString());
  return {
    driver: {
      ...finalDriverRecord,
      ...(isResubmit ? {} : { addedAt: new Date().toISOString() }),
    },
    docRecord,
  };
}

/**
 * Admin / Moderator direct driver creation or edit (with optional instant approval).
 */
export async function adminSaveDriver(
  actor: UserProfile,
  params: {
    existingDriver?: DriverRecord | null;
    existingDoc?: DriverDocumentRecord | null;
    linkedUserUid?: string;
    payload: DriverApplicationPayload;
    approvalStatus: DriverApprovalStatus;
    adminReviewNote: string;
    isActive: boolean;
    trialDays?: number;
  }
): Promise<{ driver: DriverRecord; docRecord: DriverDocumentRecord }> {
  const err = validateDriverPayload(
    params.payload,
    !params.existingDoc?.idCardFrontData && !params.existingDoc?.idCardFrontKey
  );
  if (err) throw new Error(err);

  const driverId =
    params.existingDriver?.id ||
    params.linkedUserUid?.trim() ||
    `drv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const targetUid = params.existingDriver?.uid || params.linkedUserUid?.trim() || driverId;
  const driverCode = params.existingDriver?.driverCode || generateUniqueDriverCode();
  const normalizedPhone = normalizePhoneNumber(params.payload.phone);
  const normalizedWhatsapp = params.payload.whatsappPhone.trim()
    ? normalizePhoneNumber(params.payload.whatsappPhone)
    : normalizedPhone;

  const isApproved = params.approvalStatus === 'approved';

  // Verify live server existence so editing a record (or a newly created record whose
  // local state has ISO-string createdAt/addedAt) never calls set() with mismatched Timestamps.
  let serverExistingDriver: DriverRecord | null = params.existingDriver ?? null;
  let serverExistingDoc: DriverDocumentRecord | null = params.existingDoc ?? null;
  let serverHasDriver = Boolean(params.existingDriver);
  let serverHasDoc = Boolean(params.existingDoc);
  if (navigator.onLine && auth.currentUser) {
    try {
      const [drvSnap, docSnap] = await Promise.all([
        getDocFromServer(doc(db, 'drivers', driverId)),
        getDocFromServer(doc(db, 'driver_documents', driverId)),
      ]);
      serverHasDriver = drvSnap.exists();
      if (drvSnap.exists()) {
        serverExistingDriver = drvSnap.data() as DriverRecord;
      }
      serverHasDoc = docSnap.exists();
      if (docSnap.exists()) {
        serverExistingDoc = docSnap.data() as DriverDocumentRecord;
      }
    } catch (chkErr) {
      console.warn('[adminSaveDriver] server existence pre-check failed', {
        driverId,
        code: (chkErr as { code?: string })?.code || 'unknown',
        message: chkErr instanceof Error ? chkErr.message : String(chkErr),
      });
    }
  }

  const isEditing = serverHasDriver || Boolean(params.existingDriver);
  const resolvedDriverCode = serverExistingDriver?.driverCode || driverCode;
  const resolvedAvailability =
    serverExistingDriver?.availabilityStatus ??
    params.existingDriver?.availabilityStatus ??
    (isApproved ? 'available' : 'offline');
  const liveUid = auth.currentUser?.uid || actor.uid;
  const resolvedApprovedBy = isApproved
    ? serverExistingDriver?.approvedBy || params.existingDriver?.approvedBy || liveUid
    : '';
  const resolvedApprovedAt = isApproved
    ? serverExistingDriver?.approvedAt || params.existingDriver?.approvedAt || new Date().toISOString()
    : '';
  const actorAddedRole: DriverAddedByRole =
    actor.role === 'super_admin' ? 'admin' : 'supervisor';

  const actorAddedPhone = sanitizeString(normalizePhoneNumber(actor.phone || ''), 20);
  let resolvedBackfillAddedByPhone = serverExistingDriver?.addedByPhone || '';
  if (isEditing && !resolvedBackfillAddedByPhone && serverExistingDriver?.addedByUid) {
    if (serverExistingDriver.addedByUid === liveUid && actorAddedPhone) {
      resolvedBackfillAddedByPhone = actorAddedPhone;
    } else if (
      actor.role === 'super_admin' &&
      serverExistingDriver.addedByUid !== serverExistingDriver.uid &&
      navigator.onLine &&
      auth.currentUser
    ) {
      try {
        const supSnap = await getDoc(doc(db, 'users', serverExistingDriver.addedByUid));
        if (supSnap.exists()) {
          const supPhone = String((supSnap.data() as { phone?: string }).phone || '');
          resolvedBackfillAddedByPhone = sanitizeString(normalizePhoneNumber(supPhone), 20);
        }
      } catch {
        resolvedBackfillAddedByPhone = '';
      }
    }
  }

  const attributionFields = isEditing
    ? serverExistingDriver?.addedByUid
      ? {
          addedByUid: serverExistingDriver.addedByUid,
          addedByName: serverExistingDriver.addedByName || '',
          ...(resolvedBackfillAddedByPhone
            ? { addedByPhone: resolvedBackfillAddedByPhone }
            : {}),
          addedByRole: serverExistingDriver.addedByRole || 'supervisor',
          addedAt: serverExistingDriver.addedAt,
        }
      : {}
    : {
        addedByUid: liveUid,
        addedByName: sanitizeString(actor.fullName || 'الإدارة', 100) || 'الإدارة',
        ...(actorAddedPhone ? { addedByPhone: actorAddedPhone } : {}),
        addedByRole: actorAddedRole,
        addedAt: serverTimestamp(),
      };

  const driverRecord: Omit<DriverRecord, 'createdAt' | 'updatedAt'> = {
    id: driverId,
    uid: serverExistingDriver?.uid || targetUid,
    driverCode: resolvedDriverCode,
    fullName: sanitizeString(params.payload.fullName, 100),
    phone: normalizedPhone,
    whatsappPhone: sanitizeString(normalizedWhatsapp, 20),
    city: 'عدن',
    areaId: sanitizeString(params.payload.areaId, 64),
    areaName: sanitizeString(params.payload.areaName, 80),
    address: sanitizeString(params.payload.address, 200),
    vehicleType: params.payload.vehicleType,
    vehicleModel: sanitizeString(params.payload.vehicleModel, 80),
    vehicleColor: sanitizeString(params.payload.vehicleColor, 40),
    plateNumber: sanitizeString(params.payload.plateNumber, 30),
    seatCapacity: Math.trunc(Number(params.payload.seatCapacity)),
    routeAreaIds: params.payload.routeAreaIds.slice(0, 15).map((id) => String(id)),
    routeSummary: sanitizeString(params.payload.routeSummary, 250),
    approvalStatus: params.approvalStatus,
    availabilityStatus: resolvedAvailability,
    adminReviewNote: sanitizeString(params.adminReviewNote, 400),
    approvedBy: resolvedApprovedBy,
    approvedAt: resolvedApprovedAt,
    ratingAvg: serverExistingDriver?.ratingAvg ?? params.existingDriver?.ratingAvg ?? 0,
    ratingCount: serverExistingDriver?.ratingCount ?? params.existingDriver?.ratingCount ?? 0,
    tripsCount: serverExistingDriver?.tripsCount ?? params.existingDriver?.tripsCount ?? 0,
    isActive: isApproved ? params.isActive : false,
    ...(params.payload.vehiclePhotoKey || serverExistingDriver?.vehiclePhotoKey
      ? {
          vehiclePhotoKey:
            params.payload.vehiclePhotoKey ?? serverExistingDriver?.vehiclePhotoKey ?? '',
        }
      : {}),
    ...(serverExistingDriver?.defaultPrice
      ? {
          defaultPrice: serverExistingDriver.defaultPrice,
          priceUpdatedAt: serverExistingDriver.priceUpdatedAt || '',
          priceUpdatedBy: serverExistingDriver.priceUpdatedBy || '',
          priceUpdatedByName: serverExistingDriver.priceUpdatedByName || '',
        }
      : {}),
    ...attributionFields,
    ...(isEditing
      ? preserveExistingSubscriptionFields(serverExistingDriver)
      : buildInitialTrialSubscription(params.trialDays ?? SUBSCRIPTION_DEFAULT_TRIAL_DAYS)),
    createdBy: serverExistingDriver?.createdBy ?? params.existingDriver?.createdBy ?? liveUid,
  };

  // Explicit patch for batch.update so createdAt, addedAt, createdBy, addedBy*, and subscription*
  // are preserved untouched on Firestore regardless of client cache serialization.
  const driverUpdatePatch: Record<string, unknown> = {
    fullName: driverRecord.fullName,
    phone: driverRecord.phone,
    whatsappPhone: driverRecord.whatsappPhone,
    city: driverRecord.city,
    areaId: driverRecord.areaId,
    areaName: driverRecord.areaName,
    address: driverRecord.address,
    vehicleType: driverRecord.vehicleType,
    vehicleModel: driverRecord.vehicleModel,
    vehicleColor: driverRecord.vehicleColor,
    plateNumber: driverRecord.plateNumber,
    seatCapacity: driverRecord.seatCapacity,
    routeAreaIds: driverRecord.routeAreaIds,
    routeSummary: driverRecord.routeSummary,
    approvalStatus: driverRecord.approvalStatus,
    availabilityStatus: driverRecord.availabilityStatus,
    adminReviewNote: driverRecord.adminReviewNote,
    approvedBy: driverRecord.approvedBy,
    approvedAt: driverRecord.approvedAt,
    isActive: driverRecord.isActive,
    updatedAt: serverTimestamp(),
  };
  if (
    resolvedBackfillAddedByPhone &&
    !serverExistingDriver?.addedByPhone &&
    (actor.role === 'super_admin' || serverExistingDriver?.addedByUid === actor.uid)
  ) {
    driverUpdatePatch.addedByPhone = resolvedBackfillAddedByPhone;
  }
  if (
    params.payload.vehiclePhotoKey &&
    params.payload.vehiclePhotoKey !== serverExistingDriver?.vehiclePhotoKey
  ) {
    driverUpdatePatch.vehiclePhotoKey = params.payload.vehiclePhotoKey;
  }

  const resolvedDocUid = serverExistingDriver?.uid || targetUid;
  const docRecord: Omit<DriverDocumentRecord, 'createdAt' | 'updatedAt'> = {
    driverId,
    uid: resolvedDocUid,
    idType: params.payload.idType,
    idNumber: sanitizeString(params.payload.idNumber, 40),
    fullNameOnId: sanitizeString(params.payload.fullNameOnId, 120),
    birthDate: sanitizeString(params.payload.birthDate, 30),
    issuePlace: sanitizeString(params.payload.issuePlace, 80),
    expiryDate: sanitizeString(params.payload.expiryDate, 30),
    licenseNumber: sanitizeString(params.payload.licenseNumber, 40),
    idCardFrontData: params.payload.idCardFrontKey
      ? ''
      : params.payload.idCardFrontData || serverExistingDoc?.idCardFrontData || '',
    vehiclePhotoData: params.payload.vehiclePhotoKey
      ? ''
      : params.payload.vehiclePhotoData || serverExistingDoc?.vehiclePhotoData || '',
    ...(params.payload.idCardFrontKey || serverExistingDoc?.idCardFrontKey
      ? { idCardFrontKey: params.payload.idCardFrontKey ?? serverExistingDoc?.idCardFrontKey ?? '' }
      : {}),
    ...(params.payload.vehiclePhotoKey || serverExistingDoc?.vehiclePhotoKey
      ? { vehiclePhotoKey: params.payload.vehiclePhotoKey ?? serverExistingDoc?.vehiclePhotoKey ?? '' }
      : {}),
    ocrExtractedJson: sanitizeString(params.payload.ocrExtractedJson, 2000),
    ocrConfidence: params.payload.ocrConfidence,
  };

  const docUpdatePatch: Record<string, unknown> = {
    idType: docRecord.idType,
    idNumber: docRecord.idNumber,
    fullNameOnId: docRecord.fullNameOnId,
    birthDate: docRecord.birthDate,
    issuePlace: docRecord.issuePlace,
    expiryDate: docRecord.expiryDate,
    licenseNumber: docRecord.licenseNumber,
    idCardFrontData: docRecord.idCardFrontData,
    vehiclePhotoData: docRecord.vehiclePhotoData,
    ocrExtractedJson: docRecord.ocrExtractedJson,
    ocrConfidence: docRecord.ocrConfidence,
    updatedAt: serverTimestamp(),
  };
  if ('idCardFrontKey' in docRecord) {
    docUpdatePatch.idCardFrontKey = docRecord.idCardFrontKey;
  }
  if ('vehiclePhotoKey' in docRecord) {
    docUpdatePatch.vehiclePhotoKey = docRecord.vehiclePhotoKey;
  }

  // Check if targetUid has an existing user record that can be promoted/synced
  // Skip synthetic drv_* IDs and avoid unauthorized users/{uid} reads for non-admin moderators.
  let linkedUserRole: string | null = null;
  const canInspectTargetUser =
    Boolean(auth.currentUser) &&
    !resolvedDocUid.startsWith('drv_') &&
    (actor.role === 'super_admin' || resolvedDocUid === actor.uid);
  if (canInspectTargetUser) {
    try {
      const userSnap = await getDoc(doc(db, 'users', resolvedDocUid));
      if (userSnap.exists()) {
        linkedUserRole = String(userSnap.data()?.role || '');
      }
    } catch (err) {
      console.warn('[adminSaveDriver] user lookup skipped', {
        collection: `users/${resolvedDocUid}`,
        code: (err as { code?: string })?.code || 'unknown',
        message: err instanceof Error ? err.message : String(err),
      });
      linkedUserRole = null;
    }
  }

  const docConstraintErr = validateDriverDocFirestoreConstraints(
    docRecord as unknown as Record<string, unknown>
  );
  if (docConstraintErr) throw new Error(docConstraintErr);

  const driverConstraintErr = validateDriverFirestoreConstraints(
    driverRecord as unknown as Record<string, unknown>,
    !isEditing
  );
  if (driverConstraintErr) throw new Error(driverConstraintErr);

  try {
    const batch = writeBatch(db);
    if (serverHasDriver) {
      batch.update(doc(db, 'drivers', driverId), driverUpdatePatch);
    } else {
      batch.set(doc(db, 'drivers', driverId), {
        ...driverRecord,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (serverHasDoc) {
      batch.update(doc(db, 'driver_documents', driverId), docUpdatePatch);
    } else {
      batch.set(doc(db, 'driver_documents', driverId), {
        ...docRecord,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (linkedUserRole === 'passenger' || linkedUserRole === 'driver') {
      const nextRole = isApproved && params.isActive ? 'driver' : 'passenger';
      if (linkedUserRole !== nextRole) {
        batch.update(doc(db, 'users', resolvedDocUid), {
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    const rawCode = (error as { code?: string })?.code || 'unknown';
    const liveUid = auth.currentUser?.uid || actor.uid;
    const audit = buildNonPiiDriverRuleAudit(
      driverRecord as unknown as Record<string, unknown>,
      docRecord as unknown as Record<string, unknown>,
      liveUid
    ) as { driver: Record<string, unknown>; doc: Record<string, unknown> };

    let failingCollection = 'unknown';
    let driverProbeErr = '';
    if (!isEditing && actor.role === 'super_admin' && isFirestorePermissionDenied(error)) {
      const probeRef = doc(db, 'drivers', driverId);
      const probeBatch = writeBatch(db);
      probeBatch.set(probeRef, {
        ...driverRecord,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      try {
        await probeBatch.commit();
        // drivers write succeeded -> driver_documents write is what failed! Clean up probe doc immediately.
        failingCollection = 'driver_documents';
        await deleteDoc(probeRef).catch((delErr) => {
          console.warn('[adminSaveDriver] probe cleanup failed', delErr);
        });
      } catch (probeErr) {
        failingCollection = 'drivers';
        driverProbeErr = `${(probeErr as { code?: string })?.code || 'unknown'}: ${
          probeErr instanceof Error ? probeErr.message : String(probeErr)
        }`;
      }
    }

    console.error(
      '[adminSaveDriver] summary',
      JSON.stringify({
        code: rawCode,
        isEditing,
        serverHasDriver,
        serverHasDoc,
        actorRole: actor.role,
        failingCollection,
        driverProbeErr,
        linkedUserRole,
        authEmailDomain: auth.currentUser?.email?.split('@')[1] || null,
        emailVerified: auth.currentUser?.emailVerified ?? null,
      })
    );
    console.error('[adminSaveDriver] docAudit', JSON.stringify(audit.doc));
    console.error('[adminSaveDriver] driverAudit', JSON.stringify(audit.driver));

    const reportedPath =
      failingCollection === 'driver_documents'
        ? `driver_documents/${driverId}`
        : `drivers/${driverId}`;
    handleFirestoreError(error, isEditing ? OperationType.UPDATE : OperationType.WRITE, reportedPath);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isEditing ? 'driver_updated_by_admin' : 'driver_created_by_admin',
    targetType: 'driver',
    targetId: driverId,
    previousValue: serverExistingDriver ? serverExistingDriver.approvalStatus : 'none',
    newValue: `${driverRecord.fullName} (${resolvedDriverCode}) - ${params.approvalStatus}${
      driverRecord.addedByUid ? ` | addedByUid=${driverRecord.addedByUid}` : ''
    }`,
  }).catch((logErr) => {
    console.warn('Admin driver audit log skipped:', logErr);
  });

  await setLastSyncTime(new Date().toISOString());
  return {
    driver: {
      ...driverRecord,
      ...(isEditing
        ? {
            addedAt: serverExistingDriver?.addedAt ?? params.existingDriver?.addedAt,
            createdAt: serverExistingDriver?.createdAt ?? params.existingDriver?.createdAt,
          }
        : { addedAt: new Date().toISOString(), createdAt: new Date().toISOString() }),
    },
    docRecord,
  };
}

/**
 * Staff approval / needs_completion / rejection / activation toggle.
 */
export async function reviewDriverApplication(
  actor: UserProfile,
  driver: DriverRecord,
  nextStatus: DriverApprovalStatus,
  reviewNote: string,
  nextIsActive?: boolean
): Promise<DriverRecord> {
  const cleanNote = sanitizeString(reviewNote, 400);
  if ((nextStatus === 'needs_completion' || nextStatus === 'rejected') && cleanNote.length < 3) {
    throw new Error('يرجى كتابة سبب واضح أو توضيح البيانات الناقصة للسائق.');
  }

  const isApproved = nextStatus === 'approved';
  const finalIsActive = typeof nextIsActive === 'boolean' ? nextIsActive : isApproved;
  const approvedAt = isApproved ? driver.approvedAt || new Date().toISOString() : driver.approvedAt;
  const approvedBy = isApproved ? actor.uid : driver.approvedBy;
  const nextAvailability: DriverAvailabilityStatus =
    isApproved && finalIsActive ? driver.availabilityStatus : 'offline';

  let linkedUserRole: string | null = null;
  const canInspectDriverUser =
    Boolean(auth.currentUser) &&
    Boolean(driver.uid) &&
    !driver.uid.startsWith('drv_') &&
    (actor.role === 'super_admin' || driver.uid === actor.uid);
  if (canInspectDriverUser) {
    try {
      const userSnap = await getDoc(doc(db, 'users', driver.uid));
      if (userSnap.exists()) {
        linkedUserRole = String(userSnap.data()?.role || '');
      }
    } catch (err) {
      console.warn('[reviewDriverApplication] user lookup skipped', {
        collection: `users/${driver.uid}`,
        code: (err as { code?: string })?.code || 'unknown',
        message: err instanceof Error ? err.message : String(err),
      });
      linkedUserRole = null;
    }
  }

  let resolvedAddedByPhone = driver.addedByPhone || '';
  if (!resolvedAddedByPhone && driver.addedByUid && driver.addedByUid !== driver.uid) {
    if (driver.addedByUid === actor.uid && actor.phone) {
      resolvedAddedByPhone = sanitizeString(normalizePhoneNumber(actor.phone), 20);
    } else if (actor.role === 'super_admin' && navigator.onLine && auth.currentUser) {
      try {
        const supSnap = await getDoc(doc(db, 'users', driver.addedByUid));
        if (supSnap.exists()) {
          const supPhone = String((supSnap.data() as { phone?: string }).phone || '');
          resolvedAddedByPhone = sanitizeString(normalizePhoneNumber(supPhone), 20);
        }
      } catch {
        resolvedAddedByPhone = '';
      }
    }
  }
  const shouldBackfillSupervisorPhone = Boolean(resolvedAddedByPhone && !driver.addedByPhone);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'drivers', driver.id), {
      approvalStatus: nextStatus,
      adminReviewNote: cleanNote,
      approvedBy,
      approvedAt,
      isActive: isApproved ? finalIsActive : false,
      availabilityStatus: nextAvailability,
      ...(shouldBackfillSupervisorPhone ? { addedByPhone: resolvedAddedByPhone } : {}),
      updatedAt: serverTimestamp(),
    });

    if (linkedUserRole === 'passenger' || linkedUserRole === 'driver') {
      const targetRole = isApproved && finalIsActive ? 'driver' : 'passenger';
      if (linkedUserRole !== targetRole) {
        batch.update(doc(db, 'users', driver.uid), {
          role: targetRole,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `drivers/${driver.id}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: `driver_review_${nextStatus}`,
    targetType: 'driver',
    targetId: driver.id,
    previousValue: `${driver.approvalStatus} (active=${driver.isActive})`,
    newValue: `${nextStatus} (active=${isApproved ? finalIsActive : false}) — ${cleanNote || 'تم الاعتماد'}${
      driver.addedByUid ? ` | addedByUid=${driver.addedByUid}` : ''
    }`,
  });

  await setLastSyncTime(new Date().toISOString());

  if (driver.uid && driver.uid !== actor.uid) {
    const title =
      nextStatus === 'approved'
        ? finalIsActive
          ? 'تم اعتماد حسابك كسائق في على وين'
          : 'تم إيقاف حساب السائق مؤقتاً'
        : nextStatus === 'needs_completion'
        ? 'طلب استكمال بيانات تسجيل السائق'
        : 'تم رفض طلب الانضمام كسائق';
    const body =
      cleanNote ||
      (nextStatus === 'approved' && finalIsActive
        ? `مبروك ${driver.fullName}! كودك هو ${driver.driverCode} ويمكنك الآن استقبال المشاوير.`
        : 'يرجى مراجعة صفحة تسجيل السائق للاطلاع على التفاصيل.');
    void createAppNotification({
      recipientUid: driver.uid,
      recipientRole: isApproved && finalIsActive ? 'driver' : 'passenger',
      senderUid: actor.uid,
      senderName: actor.fullName,
      type: 'driver_status_update',
      title,
      body,
      targetSection: 'driver_apply',
      targetEntityId: driver.id,
    });
  }

  return {
    ...driver,
    ...(shouldBackfillSupervisorPhone ? { addedByPhone: resolvedAddedByPhone } : {}),
    approvalStatus: nextStatus,
    adminReviewNote: cleanNote,
    approvedBy,
    approvedAt,
    isActive: isApproved ? finalIsActive : false,
    availabilityStatus: nextAvailability,
  };
}

async function diagnoseDriverUpdateFailure(
  actionName: 'toggleDriverAvailability' | 'updateDriverDefaultPrice',
  driver: DriverRecord,
  liveUid: string,
  error: unknown,
  extra?: Record<string, unknown>
): Promise<{ healedDriver?: DriverRecord; clearMessage?: string }> {
  const code = (error as { code?: string })?.code || 'unknown';
  try {
    const snap = await getDocFromServer(doc(db, 'drivers', driver.id));
    if (!snap.exists()) {
      console.error(
        `[${actionName}] audit`,
        JSON.stringify({
          code,
          serverExists: false,
          driverIdMatchesAuth: driver.id === liveUid,
          ...extra,
        })
      );
      return {
        clearMessage: 'تعذر العثور على ملف السائق على الخادم. يرجى إعادة تحميل الصفحة أو التواصل مع الإدارة.',
      };
    }

    const raw = snap.data() as Record<string, unknown>;
    const serverStatus = String(raw.approvalStatus || '');
    const addedAtVal = raw.addedAt;
    const addedAtType =
      addedAtVal && typeof (addedAtVal as { toDate?: unknown }).toDate === 'function'
        ? 'timestamp'
        : typeof addedAtVal;

    console.error(
      `[${actionName}] audit`,
      JSON.stringify({
        code,
        serverExists: true,
        serverApprovalStatus: serverStatus,
        localApprovalStatus: driver.approvalStatus,
        serverIsActive: raw.isActive ?? null,
        serverUidMatchesAuth: String(raw.uid || '') === liveUid,
        serverIdMatchesDocId: String(raw.id || '') === snap.id,
        serverCreatedByValid: typeof raw.createdBy === 'string' && raw.createdBy.length > 0,
        serverHasCreatedAt: Boolean(raw.createdAt),
        serverAddedAtType: addedAtType,
        serverAddedByUidLen: typeof raw.addedByUid === 'string' ? raw.addedByUid.length : null,
        serverDefaultPriceType:
          'defaultPrice' in raw ? (Number.isInteger(raw.defaultPrice) ? 'int' : typeof raw.defaultPrice) : 'absent',
        ...extra,
      })
    );

    const healedDriver = { ...raw, id: snap.id } as DriverRecord;
    await upsertCachedDriver(healedDriver).catch(() => {});

    if (serverStatus !== 'approved') {
      return {
        healedDriver,
        clearMessage:
          'حالة ملف السائق على الخادم ليست معتمدة حالياً، وتم تحديث حالتك المحلية. يرجى مراجعة صفحة تسجيل السائق.',
      };
    }
    return { healedDriver };
  } catch (diagErr) {
    console.error(
      `[${actionName}] serverAuditFailed`,
      JSON.stringify({
        code,
        diagCode: (diagErr as { code?: string })?.code || 'unknown',
        driverIdMatchesAuth: driver.id === liveUid,
        ...extra,
      })
    );
    return {};
  }
}

export async function toggleDriverAvailability(
  driver: DriverRecord,
  availabilityStatus: DriverAvailabilityStatus
): Promise<DriverRecord> {
  if (driver.approvalStatus !== 'approved') {
    throw new Error('تغيير حالة التوفر متاح فقط بعد اعتماد ملف السائق من الإدارة.');
  }

  const updatedDriver: DriverRecord = mergeLocalDriverSchedule({
    ...driver,
    availabilityStatus,
  });
  await upsertCachedDriver(updatedDriver).catch(() => {});

  const liveUser = auth.currentUser;
  if (!navigator.onLine || !liveUser) {
    await enqueueOfflineOperation(
      {
        clientRequestId: `drv_avail_${driver.id}`,
        type: 'update_driver_availability',
        uid: driver.uid,
        titleAr: `تحديث حالة التوفر (${driver.driverCode})`,
        payload: {
          driverId: driver.id,
          availabilityStatus,
        },
      },
      { replaceExisting: true }
    );
    return updatedDriver;
  }

  const path = `drivers/${driver.id}`;
  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      availabilityStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const diag = await diagnoseDriverUpdateFailure(
      'toggleDriverAvailability',
      driver,
      liveUser.uid,
      error,
      { targetAvailability: availabilityStatus }
    );
    if (diag.clearMessage) {
      throw new Error(diag.clearMessage);
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  void updateDriverLocationAvailability(driver.id, availabilityStatus);

  return updatedDriver;
}

export function validateDriverDefaultPrice(rawValue: unknown): {
  valid: boolean;
  value: number;
  error?: string;
} {
  const str = String(rawValue ?? '')
    .trim()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/,/g, '');

  if (!str) {
    return {
      valid: false,
      value: 0,
      error: `يرجى إدخال سعر صحيح وموجب (${APP_CURRENCY_FULL_AR}).`,
    };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < DRIVER_PRICE_MIN || num > DRIVER_PRICE_MAX) {
    return {
      valid: false,
      value: 0,
      error: `يجب أن يكون السعر عدداً صحيحاً وموجباً بين ${DRIVER_PRICE_MIN.toLocaleString('en-US')} و ${DRIVER_PRICE_MAX.toLocaleString('en-US')} ${APP_CURRENCY_LABEL_AR}.`,
    };
  }
  return { valid: true, value: num };
}

export function canEditDriverDefaultPrice(
  actor: Pick<UserProfile, 'uid' | 'role'>,
  driver: Pick<DriverRecord, 'uid'>
): boolean {
  return driver.uid === actor.uid || actor.role === 'super_admin';
}

/**
 * Updates the bus/driver default price (strictly bus owner or Super Admin only).
 * Persists defaultPrice + update timestamp + editor metadata in Firestore and writes an Audit Log entry.
 */
export async function updateDriverDefaultPrice(
  actor: UserProfile,
  driver: DriverRecord,
  rawPrice: unknown
): Promise<DriverRecord> {
  if (!canEditDriverDefaultPrice(actor, driver)) {
    throw new Error('غير مصرح لك بتعديل تسعيرة هذا الباص. الصلاحية لصاحب الباص أو المدير الأعلى فقط.');
  }
  if (actor.role !== 'super_admin' && driver.approvalStatus !== 'approved') {
    throw new Error('تحديد السعر الافتراضي للباص متاح بعد اعتماد حساب السائق من الإدارة.');
  }
  const liveUid = auth.currentUser?.uid || '';
  if (!navigator.onLine || !liveUid) {
    throw new Error('يتطلب تحديث السعر الافتراضي وحفظه اتصالاً بالإنترنت وتسجيل الدخول.');
  }
  if (actor.role !== 'super_admin' && driver.uid !== liveUid) {
    throw new Error('تعارض في جلسة السائق الحالية. يرجى تحديث الصفحة وإعادة تسجيل الدخول.');
  }

  const check = validateDriverDefaultPrice(rawPrice);
  if (!check.valid) {
    throw new Error(check.error || 'قيمة السعر غير صالحة.');
  }

  const prevPrice = driver.defaultPrice;
  const nowIso = new Date().toISOString();
  const editorName = sanitizeString(actor.fullName || 'السائق', 100) || 'السائق';

  const updatedDriver: DriverRecord = {
    ...driver,
    defaultPrice: check.value,
    priceUpdatedAt: nowIso,
    priceUpdatedBy: liveUid,
    priceUpdatedByName: editorName,
  };

  const path = `drivers/${driver.id}`;
  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      defaultPrice: check.value,
      priceUpdatedAt: nowIso,
      priceUpdatedBy: liveUid,
      priceUpdatedByName: editorName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const diag = await diagnoseDriverUpdateFailure(
      'updateDriverDefaultPrice',
      driver,
      liveUid,
      error,
      {
        actorRole: actor.role,
        actorUidMatchesAuth: actor.uid === liveUid,
        newPriceIsInt: Number.isInteger(check.value),
        priceChanged: prevPrice !== check.value,
      }
    );
    if (diag.clearMessage && actor.role !== 'super_admin') {
      throw new Error(diag.clearMessage);
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await upsertCachedDriver(updatedDriver).catch(() => {});

  await writeAuditLog({
    actorUid: liveUid,
    actorName: editorName,
    actorRole: actor.role,
    actionType: 'driver_default_price_updated',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: prevPrice ? `${prevPrice} ${APP_CURRENCY_LABEL_AR}` : 'غير محدد',
    newValue: `${check.value} ${APP_CURRENCY_LABEL_AR} (${driver.driverCode} — ${editorName})`,
  });

  await setLastSyncTime(nowIso);
  return updatedDriver;
}

export async function deleteDriverRecord(actor: UserProfile, driver: DriverRecord): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'drivers', driver.id));
    batch.delete(doc(db, 'driver_documents', driver.id));

    if (
      Boolean(auth.currentUser) &&
      Boolean(driver.uid) &&
      !driver.uid.startsWith('drv_') &&
      actor.role === 'super_admin'
    ) {
      const userSnap = await getDoc(doc(db, 'users', driver.uid));
      if (userSnap.exists() && userSnap.data()?.role === 'driver') {
        batch.update(doc(db, 'users', driver.uid), {
          role: 'passenger',
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (error) {
    // Fallback if document didn't exist in driver_documents
    await deleteDoc(doc(db, 'drivers', driver.id)).catch((err) => {
      handleFirestoreError(err, OperationType.DELETE, `drivers/${driver.id}`);
    });
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'driver_deleted',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: `${driver.fullName} (${driver.driverCode})`,
    newValue: 'deleted',
  });
}

async function resolveSupervisorContactDetails(supervisor: {
  uid: string;
  fullName?: string;
  phone?: string;
  role?: 'supervisor' | 'admin';
}): Promise<{
  uid: string;
  fullName: string;
  phone: string;
  role: DriverAddedByRole;
}> {
  const cleanUid = sanitizeString(String(supervisor.uid || '').trim(), 128);
  let resolvedName = sanitizeString(String(supervisor.fullName || '').trim(), 100);
  let resolvedPhone = supervisor.phone
    ? sanitizeString(normalizePhoneNumber(supervisor.phone), 20)
    : '';
  let resolvedRole: DriverAddedByRole =
    supervisor.role === 'admin' ? 'admin' : 'supervisor';

  if (!resolvedName || resolvedName === cleanUid || !resolvedPhone) {
    const [userSnap, modSnap] = await Promise.all([
      getDoc(doc(db, 'users', cleanUid)).catch(() => null),
      getDoc(doc(db, 'moderators', cleanUid)).catch(() => null),
    ]);
    if (modSnap?.exists()) {
      const mData = modSnap.data() as { fullName?: string; phone?: string };
      if ((!resolvedName || resolvedName === cleanUid) && mData.fullName) {
        resolvedName = sanitizeString(mData.fullName, 100);
      }
      if (!resolvedPhone && mData.phone) {
        resolvedPhone = sanitizeString(normalizePhoneNumber(mData.phone), 20);
      }
    }
    if (userSnap?.exists()) {
      const uData = userSnap.data() as { fullName?: string; phone?: string; role?: string };
      if ((!resolvedName || resolvedName === cleanUid) && uData.fullName) {
        resolvedName = sanitizeString(uData.fullName, 100);
      }
      if (!resolvedPhone && uData.phone) {
        resolvedPhone = sanitizeString(normalizePhoneNumber(uData.phone), 20);
      }
      if (uData.role === 'super_admin' && !supervisor.role) {
        resolvedRole = 'admin';
      }
    }
  }

  return {
    uid: cleanUid,
    fullName: resolvedName || 'مشرف',
    phone: resolvedPhone,
    role: resolvedRole,
  };
}

/**
 * Super-Admin-only tool to safely link legacy, self-registered, or misattributed drivers
 * to a supervisor (addedByUid / addedByName / addedByPhone) without deleting or modifying
 * vehicle/subscription data, and records the action in audit_logs.
 */
export async function linkDriverToSupervisor(
  actor: UserProfile,
  driver: DriverRecord,
  supervisor: {
    uid: string;
    fullName?: string;
    phone?: string;
    role?: 'supervisor' | 'admin';
  }
): Promise<DriverRecord> {
  if (actor.role !== 'super_admin') {
    throw new Error('ربط السائقين بالمشرفين متاح للمسؤول الأعلى (Super Admin) فقط.');
  }
  const cleanSupUid = sanitizeString(String(supervisor.uid || '').trim(), 128);
  if (!cleanSupUid) {
    throw new Error('يرجى اختيار المشرف المطلوب ربط السائق به.');
  }
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب ربط السائق بالمشرف اتصالاً نشطاً بالإنترنت.');
  }

  const liveActorUid = auth.currentUser.uid;
  const resolvedSup = await resolveSupervisorContactDetails({
    ...supervisor,
    uid: cleanSupUid,
  });

  const patch: Record<string, unknown> = {
    addedByUid: resolvedSup.uid,
    addedByName: resolvedSup.fullName,
    addedByPhone: resolvedSup.phone,
    addedByRole: resolvedSup.role,
    updatedAt: serverTimestamp(),
  };
  if (!driver.addedAt) {
    patch.addedAt = serverTimestamp();
  }

  const path = `drivers/${driver.id}`;
  try {
    await updateDoc(doc(db, 'drivers', driver.id), patch);
  } catch (error) {
    console.error('[linkDriverToSupervisor] update failed', {
      fn: 'linkDriverToSupervisor',
      collection: path,
      driverId: driver.id,
      targetSupervisorUid: resolvedSup.uid,
      code: (error as { code?: string })?.code || 'unknown',
      message: error instanceof Error ? error.message : String(error),
    });
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const updated: DriverRecord = {
    ...driver,
    addedByUid: resolvedSup.uid,
    addedByName: resolvedSup.fullName,
    addedByPhone: resolvedSup.phone,
    addedByRole: resolvedSup.role,
    addedAt: driver.addedAt || new Date().toISOString(),
  };
  await upsertCachedDriver(updated).catch(() => {});

  await writeAuditLog({
    actorUid: liveActorUid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'driver_supervisor_linked',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: driver.addedByUid
      ? `${driver.addedByName || 'غير محدد'} (${driver.addedByUid})`
      : 'legacy_unlinked',
    newValue: `${resolvedSup.fullName} | addedByUid=${resolvedSup.uid} | addedByPhone=${resolvedSup.phone || 'none'}`,
  });

  await setLastSyncTime(new Date().toISOString());
  return updated;
}

export async function linkDriversBulkToSupervisor(
  actor: UserProfile,
  driversToLink: DriverRecord[],
  supervisor: {
    uid: string;
    fullName?: string;
    phone?: string;
    role?: 'supervisor' | 'admin';
  }
): Promise<DriverRecord[]> {
  if (actor.role !== 'super_admin') {
    throw new Error('ربط السائقين بالمشرفين متاح للمسؤول الأعلى (Super Admin) فقط.');
  }
  const cleanSupUid = sanitizeString(String(supervisor.uid || '').trim(), 128);
  if (!cleanSupUid) {
    throw new Error('يرجى اختيار المشرف المطلوب ربط السائقين به.');
  }
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب ربط السائقين بالمشرف اتصالاً نشطاً بالإنترنت.');
  }
  if (driversToLink.length === 0) return [];

  const resolvedSup = await resolveSupervisorContactDetails({
    ...supervisor,
    uid: cleanSupUid,
  });

  const updatedList: DriverRecord[] = [];
  for (const drv of driversToLink) {
    const res = await linkDriverToSupervisor(actor, drv, resolvedSup);
    updatedList.push(res);
  }
  return updatedList;
}
