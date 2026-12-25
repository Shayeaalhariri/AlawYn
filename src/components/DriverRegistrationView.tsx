import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  Camera,
  CheckCircle2,
  Clock,
  FileBadge2,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  ScanText,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useMediaPolicy } from '../contexts/MediaPolicyContext';
import { auth, formatFirestoreErrorMessageAr } from '../lib/firebase';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  captureDriverReferralFromUrl,
  compressImageFileToDataUrl,
  createSampleIdCardDataUrl,
  extractIdCardViaOcr,
  fetchDriverDocument,
  getStoredDriverReferralUid,
  submitDriverApplication,
  toggleDriverAvailability,
} from '../services/driverService';
import {
  deleteImageFromStorage,
  fetchAuthenticatedMediaUrl,
  resolveActiveStorageKind,
  uploadImageToActiveStorage,
} from '../services/mediaStorage';
import {
  blobToDataUrl,
  type R2UploadProgressState,
} from '../services/r2MediaService';
import {
  type AdenArea,
  DRIVER_APPROVAL_LABELS,
  DRIVER_AVAILABILITY_LABELS,
  DRIVER_DOC_TYPE_LABELS,
  MEDIA_UPLOAD_DISABLED_MSG_AR,
  type DriverAvailabilityStatus,
  type DriverDocumentRecord,
  type DriverDocumentType,
  type DriverRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
  type VehicleType,
} from '../types';
import { DriverAvailabilityControl } from './DriverAvailabilityControl';
import { DriverDefaultPriceCard } from './DriverDefaultPriceCard';
import { DriverSubscriptionView } from './DriverSubscriptionView';
import { SecureMediaImage } from './SecureMediaImage';

interface DriverRegistrationViewProps {
  profile: UserProfile;
  areas: AdenArea[];
  isOnline: boolean;
  authReady?: boolean;
  hasCloudAuth?: boolean;
  allowSelfRegister: boolean;
  existingDriver: DriverRecord | null;
  supportPhone?: string;
  onRequireAuth?: () => void;
  onDriverSaved: (driver: DriverRecord) => void;
}

export const DriverRegistrationView: React.FC<DriverRegistrationViewProps> = ({
  profile,
  areas,
  isOnline,
  authReady = true,
  hasCloudAuth,
  allowSelfRegister,
  existingDriver,
  supportPhone,
  onRequireAuth,
  onDriverSaved,
}) => {
  const effectiveHasCloudAuth = Boolean(hasCloudAuth ?? auth.currentUser) && Boolean(auth.currentUser);
  const effectiveAreas = useMemo(() => {
    const active = areas.filter((a) => a.isActive);
    if (active.length > 0) return active;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const { policy: mediaPolicy } = useMediaPolicy();
  const [existingDoc, setExistingDoc] = useState<DriverDocumentRecord | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const activeReferralUid = useMemo(() => {
    if (existingDriver) return '';
    return captureDriverReferralFromUrl() || getStoredDriverReferralUid();
  }, [existingDriver]);

  // Driver & Vehicle Fields
  const [fullName, setFullName] = useState(existingDriver?.fullName || profile.fullName);
  const [phone, setPhone] = useState(existingDriver?.phone || profile.phone);
  const [whatsappPhone, setWhatsappPhone] = useState(
    existingDriver?.whatsappPhone || existingDriver?.phone || profile.phone
  );
  const [areaId, setAreaId] = useState(
    existingDriver?.areaId || effectiveAreas[0]?.id || 'al-tawahi'
  );
  const [address, setAddress] = useState(existingDriver?.address || profile.address);

  const [vehicleType, setVehicleType] = useState<VehicleType>(
    existingDriver?.vehicleType || 'bus_micro'
  );
  const [vehicleModel, setVehicleModel] = useState(existingDriver?.vehicleModel || '');
  const [vehicleColor, setVehicleColor] = useState(existingDriver?.vehicleColor || '');
  const [plateNumber, setPlateNumber] = useState(existingDriver?.plateNumber || '');
  const [seatCapacity, setSeatCapacity] = useState<number>(existingDriver?.seatCapacity || 12);
  const [routeAreaIds, setRouteAreaIds] = useState<string[]>(
    existingDriver?.routeAreaIds || ['al-tawahi', 'al-mualla', 'crater']
  );
  const [routeSummary, setRouteSummary] = useState(existingDriver?.routeSummary || '');

  // KYC & OCR Fields
  const [idType, setIdType] = useState<DriverDocumentType>('national_id');
  const [idNumber, setIdNumber] = useState('');
  const [fullNameOnId, setFullNameOnId] = useState(profile.fullName);
  const [birthDate, setBirthDate] = useState('');
  const [issuePlace, setIssuePlace] = useState('عدن');
  const [expiryDate, setExpiryDate] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [idCardFrontData, setIdCardFrontData] = useState('');
  const [idCardFrontKey, setIdCardFrontKey] = useState('');
  const [idOcrPreviewDataUrl, setIdOcrPreviewDataUrl] = useState('');
  const [vehiclePhotoData, setVehiclePhotoData] = useState('');
  const [vehiclePhotoKey, setVehiclePhotoKey] = useState('');
  const [ocrExtractedJson, setOcrExtractedJson] = useState('');
  const [ocrConfidence, setOcrConfidence] = useState<'high' | 'medium' | 'low' | 'manual'>('manual');
  const [ocrNotes, setOcrNotes] = useState<string | null>(null);

  const [runningOcr, setRunningOcr] = useState(false);
  const [compressingId, setCompressingId] = useState(false);
  const [compressingVehicle, setCompressingVehicle] = useState(false);
  const [idUploadStatus, setIdUploadStatus] = useState<R2UploadProgressState | null>(null);
  const [vehicleUploadStatus, setVehicleUploadStatus] = useState<R2UploadProgressState | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const regIdFileInputId = useId();
  const regIdCameraInputId = useId();
  const regVehicleFileInputId = useId();
  const idFileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const vehicleFileInputRef = useRef<HTMLInputElement>(null);
  const lastIdFileRef = useRef<File | null>(null);
  const lastVehicleFileRef = useRef<File | null>(null);
  const removedR2KeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!existingDriver) return;
    setFullName(existingDriver.fullName);
    setPhone(existingDriver.phone);
    setWhatsappPhone(existingDriver.whatsappPhone);
    setAreaId(existingDriver.areaId);
    setAddress(existingDriver.address);
    setVehicleType(existingDriver.vehicleType);
    setVehicleModel(existingDriver.vehicleModel);
    setVehicleColor(existingDriver.vehicleColor);
    setPlateNumber(existingDriver.plateNumber);
    setSeatCapacity(existingDriver.seatCapacity);
    setRouteAreaIds(existingDriver.routeAreaIds);
    setRouteSummary(existingDriver.routeSummary);

    const currentUid = auth.currentUser?.uid || '';
    const canReadDoc =
      Boolean(authReady) &&
      effectiveHasCloudAuth &&
      Boolean(currentUid) &&
      (profile.role === 'super_admin' ||
        existingDriver.uid === currentUid ||
        existingDriver.id === currentUid ||
        (profile.role === 'moderator' && existingDriver.addedByUid === currentUid));

    if (isOnline && canReadDoc) {
      setLoadingDoc(true);
      fetchDriverDocument(existingDriver.id)
        .then((docRec) => {
          if (!docRec) return;
          setExistingDoc(docRec);
          setIdType(docRec.idType);
          setIdNumber(docRec.idNumber);
          setFullNameOnId(docRec.fullNameOnId);
          setBirthDate(docRec.birthDate);
          setIssuePlace(docRec.issuePlace);
          setExpiryDate(docRec.expiryDate);
          setLicenseNumber(docRec.licenseNumber);
          setIdCardFrontData(docRec.idCardFrontData);
          setIdCardFrontKey(docRec.idCardFrontKey || '');
          setVehiclePhotoData(docRec.vehiclePhotoData);
          setVehiclePhotoKey(docRec.vehiclePhotoKey || '');
          setOcrExtractedJson(docRec.ocrExtractedJson);
          setOcrConfidence(docRec.ocrConfidence);
        })
        .catch((err) => {
          console.warn('[DriverRegistrationView] fetchDriverDocument failed', {
            collection: `driver_documents/${existingDriver.id}`,
            code: (err as { code?: string })?.code || 'unknown',
            message: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => setLoadingDoc(false));
    }
  }, [existingDriver, isOnline, authReady, effectiveHasCloudAuth, profile.role]);

  const isApproved = existingDriver?.approvalStatus === 'approved';
  const isRejected = existingDriver?.approvalStatus === 'rejected';
  const canEditFullApplication =
    !existingDriver ||
    existingDriver.approvalStatus === 'pending_review' ||
    existingDriver.approvalStatus === 'needs_completion';

  const handleIdImageSelected = async (file: File | undefined) => {
    if (!file) return;
    lastIdFileRef.current = file;
    setErrorMsg(null);
    setFeedback(null);
    setCompressingId(true);
    setIdUploadStatus({
      phase: 'compressing',
      progress: 8,
      message: 'جارٍ تجهيز صورة البطاقة…',
    });
    try {
      const activeKind = await resolveActiveStorageKind();
      if (activeKind !== 'none') {
        const ownerId = existingDriver?.id || profile.uid;
        const uploaded = await uploadImageToActiveStorage({
          file,
          category: 'kyc',
          ownerId,
          oldKey: idCardFrontKey,
          uploadContext: 'driver_personal_photo',
          onStatus: setIdUploadStatus,
        });
        if (idCardFrontKey && idCardFrontKey !== uploaded.key) {
          removedR2KeysRef.current.add(idCardFrontKey);
        }
        setIdCardFrontKey(uploaded.key);
        setIdCardFrontData('');
        // Transient local copy for instant OCR only (never persisted to Firestore)
        compressImageFileToDataUrl(file, 1024, 260000)
          .then(setIdOcrPreviewDataUrl)
          .catch(() => setIdOcrPreviewDataUrl(''));
        setFeedback(
          uploaded.storageProvider === 'b2'
            ? 'تم رفع صورة البطاقة بأمان إلى Backblaze B2. يمكنك الآن استخدام القراءة التلقائية (OCR) أو إرسال الطلب.'
            : 'تم رفع صورة البطاقة بأمان إلى Cloudflare R2. يمكنك الآن استخدام القراءة التلقائية (OCR) أو إرسال الطلب.'
        );
      } else {
        const compressed = await compressImageFileToDataUrl(file, 1024, 260000);
        if (idCardFrontKey) {
          removedR2KeysRef.current.add(idCardFrontKey);
        }
        setIdCardFrontKey('');
        setIdOcrPreviewDataUrl('');
        setIdCardFrontData(compressed);
        setIdUploadStatus(null);
        setFeedback('تم تجهيز صورة البطاقة في التخزين الاحتياطي الحالي لعدم تفعيل Backblaze B2 أو Cloudflare R2 بعد. يمكنك الآن تشغيل القراءة التلقائية (OCR).');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر معالجة صورة البطاقة.';
      setIdUploadStatus({ phase: 'error', progress: 0, message: msg });
      setErrorMsg(msg);
    } finally {
      setCompressingId(false);
    }
  };

  const handleVehicleImageSelected = async (file: File | undefined) => {
    if (!file) return;
    if (!mediaPolicy.allowUpload) {
      setVehicleUploadStatus({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      setErrorMsg(MEDIA_UPLOAD_DISABLED_MSG_AR);
      return;
    }
    lastVehicleFileRef.current = file;
    setErrorMsg(null);
    setCompressingVehicle(true);
    try {
      const activeKind = await resolveActiveStorageKind();
      if (activeKind !== 'none') {
        const ownerId = existingDriver?.id || profile.uid;
        const uploaded = await uploadImageToActiveStorage({
          file,
          category: 'vehicle',
          ownerId,
          oldKey: vehiclePhotoKey,
          uploadContext: 'vehicle_photo',
          onStatus: setVehicleUploadStatus,
        });
        if (vehiclePhotoKey && vehiclePhotoKey !== uploaded.key) {
          removedR2KeysRef.current.add(vehiclePhotoKey);
        }
        setVehiclePhotoKey(uploaded.key);
        setVehiclePhotoData('');
        setFeedback(
          uploaded.storageProvider === 'b2'
            ? 'تم رفع صورة المركبة بأمان إلى Backblaze B2.'
            : 'تم رفع صورة المركبة بأمان إلى Cloudflare R2.'
        );
      } else {
        const compressed = await compressImageFileToDataUrl(file, 960, 220000);
        if (vehiclePhotoKey) {
          removedR2KeysRef.current.add(vehiclePhotoKey);
        }
        setVehiclePhotoKey('');
        setVehiclePhotoData(compressed);
        setVehicleUploadStatus(null);
        setFeedback('تم تجهيز صورة المركبة في التخزين الاحتياطي الحالي لعدم تفعيل Backblaze B2 أو Cloudflare R2 بعد.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر معالجة صورة المركبة.';
      setVehicleUploadStatus({ phase: 'error', progress: 0, message: msg });
      setErrorMsg(msg);
    } finally {
      setCompressingVehicle(false);
    }
  };

  const handleRunOcr = async () => {
    const hasId = Boolean(idCardFrontData || idCardFrontKey || idOcrPreviewDataUrl);
    if (!hasId) {
      setErrorMsg('يرجى رفع أو تصوير البطاقة الشخصية أولاً.');
      return;
    }
    setRunningOcr(true);
    setErrorMsg(null);
    setFeedback(null);
    setOcrNotes(null);
    try {
      let ocrSourceDataUrl = idOcrPreviewDataUrl || idCardFrontData;
      if (!ocrSourceDataUrl && idCardFrontKey) {
        const objUrl = await fetchAuthenticatedMediaUrl(idCardFrontKey);
        const blob = await fetch(objUrl).then((r) => r.blob());
        ocrSourceDataUrl = await blobToDataUrl(blob);
      }
      if (!ocrSourceDataUrl) {
        throw new Error('تعذر قراءة صورة البطاقة لتشغيل التعرف الضوئي.');
      }
      const res = await extractIdCardViaOcr(ocrSourceDataUrl, profile);
      if (res.fullName) {
        setFullNameOnId(res.fullName);
        if (!fullName.trim() || fullName.trim() === profile.fullName.trim()) {
          setFullName(res.fullName);
        }
      }
      if (res.idNumber) setIdNumber(res.idNumber);
      if (res.birthDate) setBirthDate(res.birthDate);
      if (res.issuePlace) setIssuePlace(res.issuePlace);
      if (res.expiryDate) setExpiryDate(res.expiryDate);
      setIdType(res.documentType);
      setOcrConfidence(res.confidence);
      setOcrExtractedJson(JSON.stringify(res).slice(0, 1900));
      setOcrNotes(
        res.notes ||
          'تمت قراءة البطاقة بنجاح. يرجى مراجعة جميع الحقول المستخرجة وتصحيح أي حرف أو رقم قبل الإرسال.'
      );
      setFeedback('تم استخراج بيانات البطاقة تلقائياً. راجع الحقول أدناه وتأكد من مطابقتها للبطاقة.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'تعذر قراءة البطاقة بالذكاء الاصطناعي.'
      );
    } finally {
      setRunningOcr(false);
    }
  };

  const toggleRouteArea = (id: string) => {
    setRouteAreaIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      if (!routeSummary.trim() || routeSummary.includes('←')) {
        const names = effectiveAreas
          .filter((a) => next.includes(a.id))
          .map((a) => a.name);
        if (names.length > 0) {
          setRouteSummary(names.join(' ← '));
        }
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveHasCloudAuth || !auth.currentUser) {
      setErrorMsg(
        'يتطلب إرسال طلب الانضمام كسائق تسجيلاً فعلياً للدخول عبر Google أو رقم الهاتف وكلمة المرور.'
      );
      return;
    }
    if (!isOnline) {
      setErrorMsg('يتطلب إرسال أو تحديث طلب التسجيل اتصالاً بالإنترنت لحفظ الوثائق بأمان.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);

    const selectedArea = effectiveAreas.find((a) => a.id === areaId) ?? effectiveAreas[0];

    try {
      const result = await submitDriverApplication(
        profile,
        {
          fullName,
          phone,
          whatsappPhone,
          areaId: selectedArea?.id || areaId,
          areaName: selectedArea?.name || 'عدن',
          address,
          vehicleType,
          vehicleModel,
          vehicleColor,
          plateNumber,
          seatCapacity: Number(seatCapacity) || 12,
          routeAreaIds,
          routeSummary,
          idType,
          idNumber,
          fullNameOnId,
          birthDate,
          issuePlace,
          expiryDate,
          licenseNumber,
          idCardFrontData,
          idCardFrontKey,
          vehiclePhotoData,
          vehiclePhotoKey,
          ocrExtractedJson,
          ocrConfidence,
        },
        existingDriver,
        existingDoc,
        activeReferralUid
      );
      setExistingDoc(result.docRecord);
      onDriverSaved(result.driver);
      // Clean up replaced or removed R2 objects only after Firestore commit succeeded
      const toDelete = Array.from(removedR2KeysRef.current).filter(
        (k) => k !== result.docRecord.idCardFrontKey && k !== result.docRecord.vehiclePhotoKey
      );
      removedR2KeysRef.current.clear();
      toDelete.forEach((k) => {
        void deleteImageFromStorage(k);
      });
      setFeedback(
        existingDriver
          ? 'تم تحديث بيانات طلب الانضمام وإرسالها للمراجعة بنجاح.'
          : `تم إرسال طلب انضمامك بنجاح! كود الطلب الخاص بك: ${result.driver.driverCode}`
      );
    } catch (err) {
      let parsedCode = (err as { code?: string })?.code || 'unknown';
      let parsedOp = 'write';
      let parsedPath = `drivers/${auth.currentUser?.uid || profile.uid}`;
      if (err instanceof Error && err.message.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(err.message) as {
            error?: string;
            operationType?: string;
            path?: string;
          };
          if (parsed.operationType) parsedOp = parsed.operationType;
          if (parsed.path) parsedPath = parsed.path;
          if (parsed.error?.toLowerCase().includes('permission')) parsedCode = 'permission-denied';
        } catch {
          // ignore
        }
      }
      console.error('[DriverRegistrationView.handleSubmit] failed', {
        collection: parsedPath,
        operationType: parsedOp,
        code: parsedCode,
        message: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حفظ طلب تسجيل السائق.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAvailabilityChange = async (nextAvail: DriverAvailabilityStatus) => {
    if (!existingDriver || !isApproved) return;
    setTogglingAvailability(true);
    setErrorMsg(null);
    try {
      const updated = await toggleDriverAvailability(existingDriver, nextAvail);
      onDriverSaved(updated);
      setFeedback(
        !isOnline
          ? `تم حفظ حالتك (${DRIVER_AVAILABILITY_LABELS[nextAvail]}) محلياً وستُزامَن تلقائياً عند عودة الإنترنت.`
          : `تم تحديث حالتك إلى: ${DRIVER_AVAILABILITY_LABELS[nextAvail]}`
      );
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تغيير حالة التوفر.'));
    } finally {
      setTogglingAvailability(false);
    }
  };

  if (!existingDriver && !allowSelfRegister) {
    return (
      <div className="max-w-3xl rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-6 space-y-2">
        <h2 className="text-base font-extrabold text-amber-900 dark:text-amber-200">
          التسجيل الذاتي للسائقين متوقف مؤقتاً
        </h2>
        <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
          أوقف مسؤول النظام استقبال طلبات السائقين الجدد عبر التطبيق حالياً. يمكنك التواصل مع إدارة منصة على وين لإضافتك مباشرة.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-5">
      {/* Header & Current Status */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 dark:bg-teal-600 text-white shrink-0">
              <Bus className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                {isApproved ? 'ملف السائق والمركبة المعتمد' : 'انضم إلينا كسائق باص في عدن'}
              </h1>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {isApproved
                  ? 'حسابك معتمد للعمل على منصة على وين. يمكنك إدارة حالة توفرك المباشرة وتحديث خط سيرك.'
                  : 'أرفق صورة البطاقة الشخصية لاستخراج البيانات تلقائياً بالذكاء الاصطناعي (OCR) ثم راجعها وأكمل بيانات الباص وخط السير.'}
              </p>
            </div>
          </div>

          {existingDriver && (
            <div className="flex flex-col items-end gap-1">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-extrabold ${
                  existingDriver.approvalStatus === 'approved'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : existingDriver.approvalStatus === 'rejected'
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {existingDriver.approvalStatus === 'approved' ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : existingDriver.approvalStatus === 'rejected' ? (
                  <AlertCircle className="h-4 w-4" />
                ) : (
                  <Clock className="h-4 w-4" />
                )}
                <span>{DRIVER_APPROVAL_LABELS[existingDriver.approvalStatus]}</span>
              </span>
              <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                كود السائق: <strong className="text-slate-800 dark:text-slate-200">{existingDriver.driverCode}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Active Referral Link Notice */}
        {!existingDriver && activeReferralUid && activeReferralUid !== profile.uid && (
          <div className="mt-4 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 p-3 text-xs text-teal-900 dark:text-teal-200 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span>
              أنت تسجّل عبر رابط دعوة مشرف معتمد — سيتم ربط طلبك تلقائياً بالمشرف صاحب الرابط للمراجعة والمتابعة.
            </span>
          </div>
        )}

        {/* Review Notes / Admin Feedback */}
        {existingDriver?.adminReviewNote && (
          <div
            className={`mt-4 rounded-xl border p-3.5 text-xs leading-relaxed ${
              isRejected
                ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                : existingDriver.approvalStatus === 'needs_completion'
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            <strong>ملاحظة الإدارة:</strong> {existingDriver.adminReviewNote}
          </div>
        )}

        {/* Approved Driver Availability Control */}
        {isApproved && existingDriver && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              حالة العمل الحالية على الخريطة
            </div>
            <DriverAvailabilityControl
              driver={existingDriver}
              busy={togglingAvailability}
              onStatusChange={(nextStatus) => handleAvailabilityChange(nextStatus)}
              onScheduleSaved={(nextDrv, msg) => {
                onDriverSaved(nextDrv);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </div>
        )}
      </div>

      {!effectiveHasCloudAuth && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="font-extrabold">
              النموذج مفتوح في وضع الإنشاء المحلي فقط
            </div>
            <p className="leading-relaxed">
              لا توجد جلسة مصادقة سحابية نشطة حالياً. لإرسال طلبك بأمان أو قراءة بيانات وثائقك المحفوظة، يرجى تسجيل الدخول عبر Google أو برقم الهاتف وكلمة المرور.
            </p>
          </div>
          {onRequireAuth && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="min-h-[42px] rounded-xl bg-amber-700 hover:bg-amber-800 text-white px-4 py-2 text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
            >
              تسجيل الدخول الآن
            </button>
          )}
        </div>
      )}

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {isApproved && (
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <div className="text-slate-500 dark:text-slate-400">المركبة المعتمدة</div>
            <div className="mt-1 font-bold text-slate-900 dark:text-white">
              {VEHICLE_TYPE_LABELS[existingDriver.vehicleType]} — {existingDriver.vehicleModel}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">رقم اللوحة والسعة</div>
            <div className="mt-1 font-bold text-slate-900 dark:text-white font-mono-tabular">
              {existingDriver.plateNumber} · {existingDriver.seatCapacity} مقعداً
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">خط السير المعتمد</div>
            <div className="mt-1 font-bold text-slate-900 dark:text-white">
              {existingDriver.routeSummary}
            </div>
          </div>
          <div className="sm:col-span-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <DriverDefaultPriceCard
              actor={profile}
              driver={existingDriver}
              isOnline={isOnline}
              onDriverUpdated={onDriverSaved}
              compact
            />
          </div>
        </div>
      )}

      {existingDriver && (
        <DriverSubscriptionView
          profile={profile}
          driver={existingDriver}
          supportPhone={supportPhone}
          isOnline={isOnline}
          authReady={authReady}
          hasCloudAuth={effectiveHasCloudAuth}
        />
      )}

      {canEditFullApplication && (
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Step 1: ID Card Upload & AI OCR */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileBadge2 className="h-5 w-5 text-teal-800 dark:text-teal-400" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    1. صورة الهوية وقراءة البيانات بالذكاء الاصطناعي (OCR)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    تُحفظ صورة البطاقة بسرية تامة ولا تظهر للركاب؛ تطلع عليها الإدارة فقط للتحقق.
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    <span>مستثنى دائماً من قيود إيقاف رفع الصور</span>
                  </p>
                </div>
              </div>
              {loadingDoc && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  جاري تحميل الوثيقة المحفوظة...
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              {/* Upload / Camera Box */}
              <div className="md:col-span-5 space-y-3">
                {/* Direct overlay native file input dropzone (100% compatible with iOS/Android/WebView/iframe) */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const f = e.dataTransfer?.files?.[0];
                    if (f) void handleIdImageSelected(f);
                  }}
                  className="relative overflow-hidden block rounded-2xl border-2 border-dashed border-teal-600/40 hover:border-teal-600 dark:border-teal-500/40 dark:hover:border-teal-400 bg-slate-50 hover:bg-teal-50/25 dark:bg-slate-800/50 dark:hover:bg-slate-800 p-4 text-center transition-all shadow-sm"
                >
                  <input
                    id={regIdFileInputId}
                    ref={idFileInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="رفع صورة البطاقة الشخصية"
                    disabled={compressingId}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleIdImageSelected(f);
                    }}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"
                  />
                  {compressingId ? (
                    <div className="py-10 flex flex-col items-center gap-2.5 text-teal-800 dark:text-teal-300 pointer-events-none">
                      <Loader2 className="h-8 w-8 animate-spin" />
                      <span className="text-xs font-bold">
                        {idUploadStatus?.message || 'جاري معالجة وتجهيز صورة البطاقة...'}
                      </span>
                      {idUploadStatus && idUploadStatus.progress > 0 && (
                        <div className="w-full max-w-[200px] h-1.5 rounded-full bg-teal-100 dark:bg-teal-900 overflow-hidden">
                          <div
                            className="h-full bg-teal-700 dark:bg-teal-400 transition-all duration-200"
                            style={{ width: `${Math.max(8, idUploadStatus.progress)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  ) : idCardFrontData || idCardFrontKey ? (
                    <div className="space-y-2.5 pointer-events-none">
                      <SecureMediaImage
                        legacySrc={idCardFrontData}
                        r2Key={idCardFrontKey}
                        alt="صورة البطاقة الشخصية"
                        className="w-full h-44 object-contain rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                      />
                      <div className="flex items-center justify-center gap-2 text-xs font-bold text-teal-800 dark:text-teal-400">
                        <Upload className="h-3.5 w-3.5" />
                        <span>اضغط هنا لتغيير الصورة أو اسحب ملفاً جديداً</span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-6 flex flex-col items-center gap-2 text-slate-600 dark:text-slate-300 pointer-events-none">
                      <div className="w-14 h-14 rounded-full bg-teal-100 dark:bg-teal-900/40 flex items-center justify-center text-teal-800 dark:text-teal-400 shadow-inner">
                        <Camera className="h-7 w-7" />
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                        ارفع صورة واضحة للبطاقة الشخصية أو رخصة القيادة
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        اضغط هنا للاختيار من المعرض أو اسحب ملف الصورة إلى هنا
                      </span>
                      <span className="mt-2 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-teal-800 text-white px-4 py-2 text-xs font-bold shadow-sm">
                        <Upload className="h-3.5 w-3.5" />
                        <span>اختيار صورة من الجهاز</span>
                      </span>
                    </div>
                  )}
                  {(idCardFrontData || idCardFrontKey) && !compressingId && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (idCardFrontKey) {
                          removedR2KeysRef.current.add(idCardFrontKey);
                        }
                        setIdCardFrontData('');
                        setIdCardFrontKey('');
                        setIdOcrPreviewDataUrl('');
                        setIdUploadStatus(null);
                        setFeedback(null);
                      }}
                      title="إزالة الصورة"
                      aria-label="إزالة صورة البطاقة"
                      className="absolute top-3 left-3 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full bg-rose-600 text-white shadow-md hover:bg-rose-700 transition-colors cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {idUploadStatus?.phase === 'done' && (idCardFrontData || idCardFrontKey) && (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{idUploadStatus.message}</span>
                  </div>
                )}

                {idUploadStatus?.phase === 'error' && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 text-[11px] text-rose-800 dark:text-rose-200 flex items-start justify-between gap-2">
                    <span className="whitespace-normal break-words leading-snug">{idUploadStatus.message}</span>
                    {lastIdFileRef.current && (
                      <button
                        type="button"
                        onClick={() => void handleIdImageSelected(lastIdFileRef.current || undefined)}
                        className="inline-flex min-h-[34px] items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-700 text-white font-bold shrink-0"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>إعادة</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Direct Action Buttons: Camera & Sample Card */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="relative overflow-hidden min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                    <input
                      id={regIdCameraInputId}
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      aria-label="التقاط صورة البطاقة بالكاميرا"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleIdImageSelected(f);
                      }}
                      className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                    />
                    <Camera className="h-4 w-4 text-teal-700 dark:text-teal-400 pointer-events-none" />
                    <span className="pointer-events-none">التقاط بالكاميرا</span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const sample = createSampleIdCardDataUrl(fullName || profile.fullName);
                      if (idCardFrontKey) removedR2KeysRef.current.add(idCardFrontKey);
                      setIdCardFrontKey('');
                      setIdOcrPreviewDataUrl('');
                      setIdUploadStatus(null);
                      setIdCardFrontData(sample);
                      setFeedback('تم إدراج نموذج بطاقة يمنية تجريبية بنجاح! يمكنك الآن تجربة زر القراءة الذكية (OCR).');
                      setErrorMsg(null);
                    }}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-700/30 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-950/40 px-3 py-2.5 text-xs font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                    <span>نموذج تجريبي</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={(!idCardFrontData && !idCardFrontKey && !idOcrPreviewDataUrl) || runningOcr || !isOnline}
                  onClick={handleRunOcr}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-2.5 px-4 text-xs font-bold shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                >
                  {runningOcr ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ScanText className="h-4 w-4" />
                  )}
                  <span>
                    {runningOcr
                      ? 'جاري قراءة البطاقة بالذكاء الاصطناعي...'
                      : 'قراءة البيانات تلقائياً (OCR)'}
                  </span>
                </button>

                {ocrNotes && (
                  <div className="rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-700/20 p-3 text-[11px] text-teal-900 dark:text-teal-200 flex items-start gap-2">
                    <Sparkles className="h-4 w-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" />
                    <span>{ocrNotes}</span>
                  </div>
                )}
              </div>

              {/* Editable Extracted Identity Fields */}
              <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    نوع الوثيقة
                  </label>
                  <select
                    value={idType}
                    onChange={(e) => setIdType(e.target.value as DriverDocumentType)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-semibold"
                  >
                    {(Object.keys(DRIVER_DOC_TYPE_LABELS) as DriverDocumentType[]).map((t) => (
                      <option key={t} value={t}>
                        {DRIVER_DOC_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم البطاقة / الوثيقة *
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={idNumber}
                    onChange={(e) => setIdNumber(e.target.value)}
                    placeholder="مثال: 01010123456"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الاسم الكامل كما في البطاقة * (راجعه بدقة)
                  </label>
                  <input
                    type="text"
                    required
                    value={fullNameOnId}
                    onChange={(e) => setFullNameOnId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    تاريخ الميلاد
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    مكان الإصدار / المحافظة
                  </label>
                  <input
                    type="text"
                    value={issuePlace}
                    onChange={(e) => setIssuePlace(e.target.value)}
                    placeholder="مثال: عدن"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    تاريخ انتهاء الوثيقة
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم رخصة القيادة (إن وجد)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder="اختياري"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Contact, Vehicle & Route Coverage */}
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <Bus className="h-5 w-5 text-teal-800 dark:text-teal-400" />
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                2. بيانات السائق والمركبة وخط السير في عدن
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  اسم السائق الظاهر للركاب *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رقم الهاتف الأساسي *
                </label>
                <input
                  type="tel"
                  required
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رقم الواتساب للتواصل
                </label>
                <input
                  type="tel"
                  dir="ltr"
                  value={whatsappPhone}
                  onChange={(e) => setWhatsappPhone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المنطقة الرئيسية للتمركز *
                </label>
                <select
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-semibold"
                >
                  {effectiveAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  العنوان التفصيلي للسكن / الفرزة
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="مثال: التواهي - جولة البنجسار"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  نوع المركبة *
                </label>
                <select
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-semibold"
                >
                  {(Object.keys(VEHICLE_TYPE_LABELS) as VehicleType[]).map((v) => (
                    <option key={v} value={v}>
                      {VEHICLE_TYPE_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الموديل والشركة *
                </label>
                <input
                  type="text"
                  required
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  placeholder="مثال: دباب سوزوكي إيفري 2019"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  اللون
                </label>
                <input
                  type="text"
                  value={vehicleColor}
                  onChange={(e) => setVehicleColor(e.target.value)}
                  placeholder="مثال: أبيض وخط أزرق"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رقم اللوحة المعدنية *
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={plateNumber}
                  onChange={(e) => setPlateNumber(e.target.value)}
                  placeholder="مثال: عدن 12456"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  عدد مقاعد الركاب *
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  required
                  value={seatCapacity}
                  onChange={(e) => setSeatCapacity(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  صورة المركبة (اختياري)
                </label>
                <div
                  title={!mediaPolicy.allowUpload ? MEDIA_UPLOAD_DISABLED_MSG_AR : undefined}
                  className={`relative overflow-hidden flex items-center justify-center gap-2 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 px-3 py-2.5 text-xs font-semibold transition-colors ${
                    !mediaPolicy.allowUpload || compressingVehicle
                      ? 'opacity-50 cursor-not-allowed'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <input
                    id={regVehicleFileInputId}
                    ref={vehicleFileInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="رفع صورة المركبة"
                    disabled={!mediaPolicy.allowUpload || compressingVehicle}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleVehicleImageSelected(f);
                    }}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  />
                  {compressingVehicle ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700 pointer-events-none" />
                  ) : (
                    <Upload className="h-3.5 w-3.5 pointer-events-none" />
                  )}
                  <span className="pointer-events-none">
                    {compressingVehicle
                      ? vehicleUploadStatus?.message || 'جاري تجهيز الصورة...'
                      : vehiclePhotoData || vehiclePhotoKey
                      ? 'تم إرفاق صورة المركبة (اضغط لتغييرها)'
                      : 'رفع صورة الباص أو المركبة'}
                  </span>
                </div>
                {!mediaPolicy.allowUpload && (
                  <p className="mt-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                    {MEDIA_UPLOAD_DISABLED_MSG_AR}
                  </p>
                )}
                {compressingVehicle && vehicleUploadStatus && vehicleUploadStatus.progress > 0 && (
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-teal-700 dark:bg-teal-400 transition-all duration-200"
                      style={{ width: `${Math.max(8, vehicleUploadStatus.progress)}%` }}
                    />
                  </div>
                )}
                {vehicleUploadStatus?.phase === 'error' && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-300">
                    <span className="truncate">{vehicleUploadStatus.message}</span>
                    {lastVehicleFileRef.current && (
                      <button
                        type="button"
                        onClick={() => void handleVehicleImageSelected(lastVehicleFileRef.current || undefined)}
                        className="font-bold underline shrink-0"
                      >
                        إعادة
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {(vehiclePhotoData || vehiclePhotoKey) && (
              <div className="pt-1 flex items-start gap-2">
                <SecureMediaImage
                  legacySrc={vehiclePhotoData}
                  r2Key={vehiclePhotoKey}
                  alt="صورة المركبة"
                  className="h-28 w-44 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (vehiclePhotoKey) removedR2KeysRef.current.add(vehiclePhotoKey);
                    setVehiclePhotoData('');
                    setVehiclePhotoKey('');
                    setVehicleUploadStatus(null);
                  }}
                  title="إزالة صورة المركبة"
                  className="rounded-lg border border-rose-200 dark:border-rose-800 p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Route Coverage */}
            <div className="pt-2 space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                المناطق التي يغطيها خط سيرك (اضغط للاختيار)
              </label>
              <div className="flex flex-wrap gap-2">
                {effectiveAreas.map((area) => {
                  const active = routeAreaIds.includes(area.id);
                  return (
                    <button
                      key={area.id}
                      type="button"
                      onClick={() => toggleRouteArea(area.id)}
                      className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? 'bg-teal-700 dark:bg-teal-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <MapPin className="h-3 w-3" />
                      <span>{area.name}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 mt-2">
                  وصف خط السير المعتاد *
                </label>
                <input
                  type="text"
                  required
                  value={routeSummary}
                  onChange={(e) => setRouteSummary(e.target.value)}
                  placeholder="مثال: التواهي ← المعلا ← كريتر"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>
                  بإرسال الطلب، يُحفظ ملفك للمراجعة والاعتماد من قبل إدارة منصة على وين.
                </span>
              </div>

              <button
                type="submit"
                disabled={saving || !isOnline}
                className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2.5 text-xs font-bold disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>
                  {existingDriver ? 'تحديث وإعادة إرسال الطلب' : 'إرسال طلب الانضمام كسائق'}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
