import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
} from '../lib/offlineDb';
import type {
  DriverApprovalStatus,
  DriverAvailabilityStatus,
  DriverDocumentRecord,
  DriverDocumentType,
  DriverRecord,
  OcrIdExtractionResult,
  UserProfile,
  VehicleType,
} from '../types';
import { VALIDATION_LIMITS } from '../types';
import { updateDriverLocationAvailability } from './busLocationService';
import { normalizePhoneNumber, sanitizeString, writeAuditLog } from './userService';

export function generateUniqueDriverCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const numPart = String(Math.floor(100 + Math.random() * 900));
  return `AW-${numPart}${suffix}`;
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
  _userProfile?: UserProfile | null
): Promise<OcrIdExtractionResult> {
  if (!navigator.onLine) {
    throw new Error(
      'تتطلب القراءة التلقائية بالذكاء الاصطناعي اتصالاً بالإنترنت. يمكنك إدخال بيانات الهوية يدوياً.'
    );
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error(
      'يتطلب فحص البطاقة بالذكاء الاصطناعي جلسة مصادقة سحابية فعّالة. يرجى ربط الحساب أو إدخال البيانات يدوياً.'
    );
  }

  let token = '';
  try {
    token = await currentUser.getIdToken();
  } catch {
    token = '';
  }

  if (!token) {
    throw new Error(
      'تعذر الحصول على رمز التحقق السحابي. يرجى إعادة تسجيل الدخول أو إدخال البيانات يدوياً.'
    );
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

  if (requireIdCardImage && !input.idCardFrontData) {
    return 'يرجى إرفاق صورة البطاقة الشخصية أو وثيقة الهوية للتحقق.';
  }

  if (input.idCardFrontData.length > 300000 || input.vehiclePhotoData.length > 300000) {
    return 'حجم إحدى الصور المرفقة يتجاوز الحد المسموح بعد الضغط.';
  }

  return null;
}

export async function fetchDrivers(isStaff: boolean): Promise<DriverRecord[]> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedDriversList();
    return isStaff ? cached : cached.filter((d) => d.approvalStatus === 'approved' && d.isActive);
  }

  const path = 'drivers';
  try {
    const q = isStaff
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(150))
      : query(collection(db, path), where('approvalStatus', '==', 'approved'), limit(150));

    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as DriverRecord);
    if (isStaff) {
      await cacheDriversList(list);
    } else {
      await cacheDriversList(list.filter((d) => d.approvalStatus === 'approved'));
    }
    await setLastSyncTime(new Date().toISOString());
    return list;
  } catch (error) {
    const cached = await getCachedDriversList();
    if (cached.length > 0) {
      return isStaff ? cached : cached.filter((d) => d.approvalStatus === 'approved' && d.isActive);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMyDriverApplication(uid: string): Promise<DriverRecord | null> {
  if (!navigator.onLine || !auth.currentUser) {
    const cached = await getCachedDriversList();
    return cached.find((d) => d.uid === uid || d.id === uid) ?? null;
  }

  try {
    const snap = await getDoc(doc(db, 'drivers', uid));
    if (!snap.exists()) return null;
    return snap.data() as DriverRecord;
  } catch (_error) {
    const cached = await getCachedDriversList();
    return cached.find((d) => d.uid === uid || d.id === uid) ?? null;
  }
}

export async function fetchDriverDocument(driverId: string): Promise<DriverDocumentRecord | null> {
  const path = `driver_documents/${driverId}`;
  try {
    const snap = await getDoc(doc(db, 'driver_documents', driverId));
    if (!snap.exists()) return null;
    return snap.data() as DriverDocumentRecord;
  } catch (_error) {
    return null;
  }
}

/**
 * Self-registration by passenger or resubmission when pending_review / needs_completion.
 */
export async function submitDriverApplication(
  actor: UserProfile,
  payload: DriverApplicationPayload,
  existingDriver: DriverRecord | null,
  existingDoc: DriverDocumentRecord | null
): Promise<{ driver: DriverRecord; docRecord: DriverDocumentRecord }> {
  const err = validateDriverPayload(payload, !existingDoc?.idCardFrontData);
  if (err) throw new Error(err);

  const driverId = actor.uid;
  const isResubmit = Boolean(existingDriver);
  const driverCode = existingDriver?.driverCode || generateUniqueDriverCode();
  const normalizedPhone = normalizePhoneNumber(payload.phone);
  const normalizedWhatsapp = payload.whatsappPhone.trim()
    ? normalizePhoneNumber(payload.whatsappPhone)
    : normalizedPhone;

  const driverRecord: Omit<DriverRecord, 'createdAt' | 'updatedAt'> = {
    id: driverId,
    uid: actor.uid,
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
    routeAreaIds: payload.routeAreaIds.slice(0, 15),
    routeSummary: sanitizeString(payload.routeSummary, 250),
    approvalStatus: 'pending_review',
    availabilityStatus: existingDriver?.availabilityStatus ?? 'offline',
    adminReviewNote: existingDriver?.adminReviewNote ?? '',
    approvedBy: existingDriver?.approvedBy ?? '',
    approvedAt: existingDriver?.approvedAt ?? '',
    ratingAvg: existingDriver?.ratingAvg ?? 0,
    ratingCount: existingDriver?.ratingCount ?? 0,
    tripsCount: existingDriver?.tripsCount ?? 0,
    isActive: false,
    vehiclePhotoData: payload.vehiclePhotoData || existingDriver?.vehiclePhotoData || existingDoc?.vehiclePhotoData || '',
    createdBy: existingDriver?.createdBy ?? actor.uid,
  };

  const docRecord: Omit<DriverDocumentRecord, 'createdAt' | 'updatedAt'> = {
    driverId,
    uid: actor.uid,
    idType: payload.idType,
    idNumber: sanitizeString(payload.idNumber, 40),
    fullNameOnId: sanitizeString(payload.fullNameOnId, 120),
    birthDate: sanitizeString(payload.birthDate, 30),
    issuePlace: sanitizeString(payload.issuePlace, 80),
    expiryDate: sanitizeString(payload.expiryDate, 30),
    licenseNumber: sanitizeString(payload.licenseNumber, 40),
    idCardFrontData: payload.idCardFrontData || existingDoc?.idCardFrontData || '',
    vehiclePhotoData: payload.vehiclePhotoData || existingDoc?.vehiclePhotoData || '',
    ocrExtractedJson: sanitizeString(payload.ocrExtractedJson, 2000),
    ocrConfidence: payload.ocrConfidence,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'drivers', driverId), {
      ...driverRecord,
      createdAt: existingDriver?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'driver_documents', driverId), {
      ...docRecord,
      createdAt: existingDoc?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${driverId}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: isResubmit ? 'driver_application_resubmitted' : 'driver_application_submitted',
    targetType: 'driver',
    targetId: driverId,
    previousValue: existingDriver ? existingDriver.approvalStatus : 'none',
    newValue: `${driverRecord.fullName} (${driverCode}) - ${driverRecord.plateNumber}`,
  });

  await setLastSyncTime(new Date().toISOString());
  return { driver: driverRecord, docRecord };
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
  }
): Promise<{ driver: DriverRecord; docRecord: DriverDocumentRecord }> {
  const err = validateDriverPayload(params.payload, !params.existingDoc?.idCardFrontData);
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
  const driverRecord: Omit<DriverRecord, 'createdAt' | 'updatedAt'> = {
    id: driverId,
    uid: targetUid,
    driverCode,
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
    routeAreaIds: params.payload.routeAreaIds.slice(0, 15),
    routeSummary: sanitizeString(params.payload.routeSummary, 250),
    approvalStatus: params.approvalStatus,
    availabilityStatus: params.existingDriver?.availabilityStatus ?? (isApproved ? 'available' : 'offline'),
    adminReviewNote: sanitizeString(params.adminReviewNote, 400),
    approvedBy: isApproved ? params.existingDriver?.approvedBy || actor.uid : '',
    approvedAt: isApproved ? params.existingDriver?.approvedAt || new Date().toISOString() : '',
    ratingAvg: params.existingDriver?.ratingAvg ?? 0,
    ratingCount: params.existingDriver?.ratingCount ?? 0,
    tripsCount: params.existingDriver?.tripsCount ?? 0,
    isActive: isApproved ? params.isActive : false,
    vehiclePhotoData:
      params.payload.vehiclePhotoData ||
      params.existingDriver?.vehiclePhotoData ||
      params.existingDoc?.vehiclePhotoData ||
      '',
    createdBy: params.existingDriver?.createdBy ?? actor.uid,
  };

  const docRecord: Omit<DriverDocumentRecord, 'createdAt' | 'updatedAt'> = {
    driverId,
    uid: targetUid,
    idType: params.payload.idType,
    idNumber: sanitizeString(params.payload.idNumber, 40),
    fullNameOnId: sanitizeString(params.payload.fullNameOnId, 120),
    birthDate: sanitizeString(params.payload.birthDate, 30),
    issuePlace: sanitizeString(params.payload.issuePlace, 80),
    expiryDate: sanitizeString(params.payload.expiryDate, 30),
    licenseNumber: sanitizeString(params.payload.licenseNumber, 40),
    idCardFrontData:
      params.payload.idCardFrontData || params.existingDoc?.idCardFrontData || '',
    vehiclePhotoData:
      params.payload.vehiclePhotoData || params.existingDoc?.vehiclePhotoData || '',
    ocrExtractedJson: sanitizeString(params.payload.ocrExtractedJson, 2000),
    ocrConfidence: params.payload.ocrConfidence,
  };

  // Check if targetUid has an existing user record that can be promoted/synced
  let linkedUserRole: string | null = null;
  try {
    const userSnap = await getDoc(doc(db, 'users', targetUid));
    if (userSnap.exists()) {
      linkedUserRole = String(userSnap.data()?.role || '');
    }
  } catch {
    linkedUserRole = null;
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'drivers', driverId), {
      ...driverRecord,
      createdAt: params.existingDriver?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'driver_documents', driverId), {
      ...docRecord,
      createdAt: params.existingDoc?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (linkedUserRole === 'passenger' || linkedUserRole === 'driver') {
      const nextRole = isApproved && params.isActive ? 'driver' : 'passenger';
      if (linkedUserRole !== nextRole) {
        batch.update(doc(db, 'users', targetUid), {
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${driverId}`);
  }

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: params.existingDriver ? 'driver_updated_by_admin' : 'driver_created_by_admin',
    targetType: 'driver',
    targetId: driverId,
    previousValue: params.existingDriver ? params.existingDriver.approvalStatus : 'none',
    newValue: `${driverRecord.fullName} (${driverCode}) - ${params.approvalStatus}`,
  });

  await setLastSyncTime(new Date().toISOString());
  return { driver: driverRecord, docRecord };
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
  try {
    const userSnap = await getDoc(doc(db, 'users', driver.uid));
    if (userSnap.exists()) {
      linkedUserRole = String(userSnap.data()?.role || '');
    }
  } catch {
    linkedUserRole = null;
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'drivers', driver.id), {
      approvalStatus: nextStatus,
      adminReviewNote: cleanNote,
      approvedBy,
      approvedAt,
      isActive: isApproved ? finalIsActive : false,
      availabilityStatus: nextAvailability,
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
    newValue: `${nextStatus} (active=${isApproved ? finalIsActive : false}) — ${cleanNote || 'تم الاعتماد'}`,
  });

  await setLastSyncTime(new Date().toISOString());
  return {
    ...driver,
    approvalStatus: nextStatus,
    adminReviewNote: cleanNote,
    approvedBy,
    approvedAt,
    isActive: isApproved ? finalIsActive : false,
    availabilityStatus: nextAvailability,
  };
}

export async function toggleDriverAvailability(
  driver: DriverRecord,
  availabilityStatus: DriverAvailabilityStatus
): Promise<DriverRecord> {
  const updated: DriverRecord = {
    ...driver,
    availabilityStatus,
  };
  await upsertCachedDriver(updated).catch(() => {});

  if (!navigator.onLine || !auth.currentUser) {
    await enqueueOfflineOperation(
      {
        clientRequestId: `drv_avail_${driver.id}`,
        type: 'update_driver_availability',
        uid: driver.uid,
        titleAr: `تغيير جاهزية السائق (${driver.driverCode})`,
        payload: {
          driverId: driver.id,
          availabilityStatus,
        },
      },
      { replaceExisting: true }
    ).catch(() => {});
    return updated;
  }

  const path = `drivers/${driver.id}`;
  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      availabilityStatus,
      updatedAt: serverTimestamp(),
    });
    await updateDriverLocationAvailability(driver.id, availabilityStatus);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return updated;
}

export async function deleteDriverRecord(actor: UserProfile, driver: DriverRecord): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'drivers', driver.id));
    batch.delete(doc(db, 'driver_documents', driver.id));

    const userSnap = await getDoc(doc(db, 'users', driver.uid));
    if (userSnap.exists() && userSnap.data()?.role === 'driver') {
      batch.update(doc(db, 'users', driver.uid), {
        role: 'passenger',
        updatedAt: serverTimestamp(),
      });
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
