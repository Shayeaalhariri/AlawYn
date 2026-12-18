import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  Camera,
  CheckCircle2,
  Clock,
  FileBadge2,
  Loader2,
  MapPin,
  Save,
  ScanText,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  compressImageFileToDataUrl,
  createSampleIdCardDataUrl,
  extractIdCardViaOcr,
  fetchDriverDocument,
  submitDriverApplication,
  toggleDriverAvailability,
} from '../services/driverService';
import {
  type AdenArea,
  DRIVER_APPROVAL_LABELS,
  DRIVER_AVAILABILITY_LABELS,
  DRIVER_DOC_TYPE_LABELS,
  type DriverAvailabilityStatus,
  type DriverDocumentRecord,
  type DriverDocumentType,
  type DriverRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
  type VehicleType,
} from '../types';

interface DriverRegistrationViewProps {
  profile: UserProfile;
  areas: AdenArea[];
  isOnline: boolean;
  allowSelfRegister: boolean;
  existingDriver: DriverRecord | null;
  onDriverSaved: (driver: DriverRecord) => void;
}

export const DriverRegistrationView: React.FC<DriverRegistrationViewProps> = ({
  profile,
  areas,
  isOnline,
  allowSelfRegister,
  existingDriver,
  onDriverSaved,
}) => {
  const effectiveAreas = useMemo(() => {
    const active = areas.filter((a) => a.isActive);
    if (active.length > 0) return active;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const [existingDoc, setExistingDoc] = useState<DriverDocumentRecord | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);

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
  const [vehiclePhotoData, setVehiclePhotoData] = useState('');
  const [ocrExtractedJson, setOcrExtractedJson] = useState('');
  const [ocrConfidence, setOcrConfidence] = useState<'high' | 'medium' | 'low' | 'manual'>('manual');
  const [ocrNotes, setOcrNotes] = useState<string | null>(null);

  const [runningOcr, setRunningOcr] = useState(false);
  const [compressingId, setCompressingId] = useState(false);
  const [compressingVehicle, setCompressingVehicle] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idFileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const vehicleFileInputRef = useRef<HTMLInputElement>(null);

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

    if (navigator.onLine) {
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
          setVehiclePhotoData(docRec.vehiclePhotoData);
          setOcrExtractedJson(docRec.ocrExtractedJson);
          setOcrConfidence(docRec.ocrConfidence);
        })
        .catch(() => {})
        .finally(() => setLoadingDoc(false));
    }
  }, [existingDriver]);

  const isApproved = existingDriver?.approvalStatus === 'approved';
  const isRejected = existingDriver?.approvalStatus === 'rejected';
  const canEditFullApplication =
    !existingDriver ||
    existingDriver.approvalStatus === 'pending_review' ||
    existingDriver.approvalStatus === 'needs_completion';

  const handleIdImageSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setFeedback(null);
    setCompressingId(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, 1024, 260000);
      setIdCardFrontData(compressed);
      setFeedback('تم تجهيز صورة البطاقة بنجاح. يمكنك الآن الضغط على زر القراءة التلقائية (OCR) أو مراجعة البيانات.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر معالجة صورة البطاقة.');
    } finally {
      setCompressingId(false);
    }
  };

  const handleVehicleImageSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setCompressingVehicle(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, 960, 220000);
      setVehiclePhotoData(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر معالجة صورة المركبة.');
    } finally {
      setCompressingVehicle(false);
    }
  };

  const handleRunOcr = async () => {
    if (!idCardFrontData) {
      setErrorMsg('يرجى رفع أو تصوير البطاقة الشخصية أولاً.');
      return;
    }
    setRunningOcr(true);
    setErrorMsg(null);
    setFeedback(null);
    setOcrNotes(null);
    try {
      const res = await extractIdCardViaOcr(idCardFrontData, profile);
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
          vehiclePhotoData,
          ocrExtractedJson,
          ocrConfidence,
        },
        existingDriver,
        existingDoc
      );
      setExistingDoc(result.docRecord);
      onDriverSaved(result.driver);
      setFeedback(
        existingDriver
          ? 'تم تحديث بيانات طلب الانضمام وإرسالها للمراجعة بنجاح.'
          : `تم إرسال طلب انضمامك بنجاح! كود الطلب الخاص بك: ${result.driver.driverCode}`
      );
    } catch (err) {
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
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                حالة العمل الحالية على الخريطة
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                اختر «متاح الآن» ليتمكن الركاب في عدن من رؤيتك وطلب المشاوير منك.
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {(['available', 'busy', 'offline'] as DriverAvailabilityStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={togglingAvailability}
                  onClick={() => handleAvailabilityChange(st)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                    existingDriver.availabilityStatus === st
                      ? st === 'available'
                        ? 'bg-emerald-700 text-white'
                        : st === 'busy'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-700 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {DRIVER_AVAILABILITY_LABELS[st]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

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
        </div>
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
                {/* Real hidden inputs controlled via refs */}
                <input
                  ref={idFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleIdImageSelected(f);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleIdImageSelected(f);
                    e.target.value = '';
                  }}
                />

                {/* Dropzone container */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => idFileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      idFileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const f = e.dataTransfer?.files?.[0];
                    if (f) handleIdImageSelected(f);
                  }}
                  className="block relative rounded-2xl border-2 border-dashed border-teal-600/40 hover:border-teal-600 dark:border-teal-500/40 dark:hover:border-teal-400 bg-slate-50 hover:bg-teal-50/25 dark:bg-slate-800/50 dark:hover:bg-slate-800 p-4 text-center cursor-pointer transition-all shadow-sm"
                >
                  {compressingId ? (
                    <div className="py-12 flex flex-col items-center gap-2 text-teal-800 dark:text-teal-300">
                      <Loader2 className="h-8 w-8 animate-spin" />
                      <span className="text-xs font-bold">جاري معالجة وتجهيز صورة البطاقة...</span>
                    </div>
                  ) : idCardFrontData ? (
                    <div className="space-y-2.5">
                      <div className="relative group">
                        <img
                          src={idCardFrontData}
                          alt="صورة البطاقة الشخصية"
                          className="w-full h-44 object-contain rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIdCardFrontData('');
                            setFeedback(null);
                          }}
                          title="إزالة الصورة"
                          className="absolute top-2 left-2 rounded-full bg-rose-600 text-white p-1.5 shadow-md hover:bg-rose-700 transition-colors"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex items-center justify-center gap-2 text-xs font-bold text-teal-800 dark:text-teal-400">
                        <Upload className="h-3.5 w-3.5" />
                        <span>اضغط هنا لتغيير الصورة أو اسحب ملفاً جديداً</span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-6 flex flex-col items-center gap-2 text-slate-600 dark:text-slate-300">
                      <div className="w-14 h-14 rounded-full bg-teal-100 dark:bg-teal-900/40 flex items-center justify-center text-teal-800 dark:text-teal-400 shadow-inner">
                        <Camera className="h-7 w-7" />
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                        ارفع صورة واضحة للبطاقة الشخصية أو رخصة القيادة
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        اضغط هنا للاختيار من المعرض أو اسحب ملف الصورة إلى هنا
                      </span>
                      <div className="mt-2 inline-flex items-center gap-2 rounded-xl bg-teal-800 text-white px-4 py-2 text-xs font-bold shadow-sm">
                        <Upload className="h-3.5 w-3.5" />
                        <span>اختيار صورة من الجهاز</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Direct Action Buttons: Camera & Sample Card */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      cameraInputRef.current?.click();
                    }}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Camera className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                    <span>التقاط بالكاميرا</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const sample = createSampleIdCardDataUrl(fullName || profile.fullName);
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
                  disabled={!idCardFrontData || runningOcr || !isOnline}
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
                <input
                  ref={vehicleFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleVehicleImageSelected(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => vehicleFileInputRef.current?.click()}
                  className="flex items-center justify-center gap-2 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 px-3 py-2.5 text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  {compressingVehicle ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {compressingVehicle
                      ? 'جاري تجهيز الصورة...'
                      : vehiclePhotoData
                      ? 'تم إرفاق صورة المركبة (اضغط لتغييرها)'
                      : 'رفع صورة الباص أو المركبة'}
                  </span>
                </button>
              </div>
            </div>

            {vehiclePhotoData && (
              <div className="pt-1">
                <img
                  src={vehiclePhotoData}
                  alt="صورة المركبة"
                  className="h-28 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                />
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
