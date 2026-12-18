import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  FileBadge2,
  Loader2,
  MapPin,
  Plus,
  ScanText,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../lib/firebase';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  adminSaveDriver,
  compressImageFileToDataUrl,
  createSampleIdCardDataUrl,
  deleteDriverRecord,
  extractIdCardViaOcr,
  fetchDriverDocument,
  fetchDrivers,
  reviewDriverApplication,
} from '../services/driverService';
import { fetchAllUsers } from '../services/userService';
import {
  type AdenArea,
  DRIVER_APPROVAL_LABELS,
  DRIVER_AVAILABILITY_LABELS,
  DRIVER_DOC_TYPE_LABELS,
  type DriverApprovalStatus,
  type DriverDocumentRecord,
  type DriverDocumentType,
  type DriverRecord,
  type ModeratorRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
  type VehicleType,
} from '../types';

interface AdminDriverManagementProps {
  currentUser: UserProfile;
  moderatorRecord: ModeratorRecord | null;
  areas: AdenArea[];
  isOnline: boolean;
}

export const AdminDriverManagement: React.FC<AdminDriverManagementProps> = ({
  currentUser,
  moderatorRecord,
  areas,
  isOnline,
}) => {
  const perms = moderatorRecord?.permissions ?? [];
  const canApprove =
    currentUser.role === 'super_admin' || perms.includes('approve_drivers');
  const canManage =
    currentUser.role === 'super_admin' || perms.includes('manage_drivers');

  const effectiveAreas = useMemo(() => {
    const active = areas.filter((a) => a.isActive);
    if (active.length > 0) return active;
    return DEFAULT_ADEN_AREAS_CATALOG.map((a) => ({
      ...a,
      createdBy: 'system',
      updatedBy: 'system',
    }));
  }, [areas]);

  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'all' | DriverApprovalStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inspect / Review Modal State
  const [inspectedDriver, setInspectedDriver] = useState<DriverRecord | null>(null);
  const [inspectedDoc, setInspectedDoc] = useState<DriverDocumentRecord | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewing, setReviewing] = useState(false);

  // Direct Admin Create / Edit Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingDriver, setEditingDriver] = useState<DriverRecord | null>(null);
  const [editingDoc, setEditingDoc] = useState<DriverDocumentRecord | null>(null);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [linkedUserUid, setLinkedUserUid] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalOcrNotes, setModalOcrNotes] = useState<string | null>(null);

  const [formFullName, setFormFullName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formWhatsapp, setFormWhatsapp] = useState('');
  const [formAreaId, setFormAreaId] = useState(effectiveAreas[0]?.id || 'al-tawahi');
  const [formAddress, setFormAddress] = useState('');
  const [formVehicleType, setFormVehicleType] = useState<VehicleType>('bus_micro');
  const [formVehicleModel, setFormVehicleModel] = useState('');
  const [formVehicleColor, setFormVehicleColor] = useState('');
  const [formPlateNumber, setFormPlateNumber] = useState('');
  const [formSeatCapacity, setFormSeatCapacity] = useState(12);
  const [formRouteAreaIds, setFormRouteAreaIds] = useState<string[]>(['al-tawahi', 'al-mualla']);
  const [formRouteSummary, setFormRouteSummary] = useState('');
  const [formIdType, setFormIdType] = useState<DriverDocumentType>('national_id');
  const [formIdNumber, setFormIdNumber] = useState('');
  const [formFullNameOnId, setFormFullNameOnId] = useState('');
  const [formBirthDate, setFormBirthDate] = useState('');
  const [formIssuePlace, setFormIssuePlace] = useState('عدن');
  const [formExpiryDate, setFormExpiryDate] = useState('');
  const [formLicenseNumber, setFormLicenseNumber] = useState('');
  const [formIdImage, setFormIdImage] = useState('');
  const [formVehicleImage, setFormVehicleImage] = useState('');
  const [formOcrJson, setFormOcrJson] = useState('');
  const [formOcrConfidence, setFormOcrConfidence] = useState<'high' | 'medium' | 'low' | 'manual'>('manual');
  const [formApprovalStatus, setFormApprovalStatus] = useState<DriverApprovalStatus>('approved');
  const [formNote, setFormNote] = useState('');
  const [savingDriver, setSavingDriver] = useState(false);
  const [runningOcr, setRunningOcr] = useState(false);
  const adminIdFileInputRef = useRef<HTMLInputElement>(null);
  const adminVehicleFileInputRef = useRef<HTMLInputElement>(null);

  const loadDrivers = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchDrivers(true);
      setDrivers(list);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل قائمة السائقين.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDrivers();
  }, [loadDrivers]);

  const counts = useMemo(() => {
    return {
      total: drivers.length,
      pending: drivers.filter((d) => d.approvalStatus === 'pending_review').length,
      approved: drivers.filter((d) => d.approvalStatus === 'approved').length,
      needsWork: drivers.filter(
        (d) => d.approvalStatus === 'needs_completion' || d.approvalStatus === 'rejected'
      ).length,
    };
  }, [drivers]);

  const filteredDrivers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return drivers.filter((d) => {
      if (filterStatus !== 'all' && d.approvalStatus !== filterStatus) return false;
      if (!q) return true;
      return (
        d.fullName.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q) ||
        d.plateNumber.toLowerCase().includes(q) ||
        d.driverCode.toLowerCase().includes(q) ||
        d.areaName.toLowerCase().includes(q)
      );
    });
  }, [drivers, filterStatus, searchQuery]);

  const handleOpenInspect = async (driver: DriverRecord) => {
    setInspectedDriver(driver);
    setInspectedDoc(null);
    setReviewNote(driver.adminReviewNote || '');
    setErrorMsg(null);
    setFeedback(null);
    if (navigator.onLine) {
      setLoadingDoc(true);
      try {
        const docRec = await fetchDriverDocument(driver.id);
        setInspectedDoc(docRec);
      } catch {
        setInspectedDoc(null);
      } finally {
        setLoadingDoc(false);
      }
    }
  };

  const handleReviewAction = async (
    nextStatus: DriverApprovalStatus,
    nextActive?: boolean
  ) => {
    if (!inspectedDriver || !isOnline) return;
    setReviewing(true);
    setErrorMsg(null);
    try {
      const updated = await reviewDriverApplication(
        currentUser,
        inspectedDriver,
        nextStatus,
        reviewNote,
        nextActive
      );
      setDrivers((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setInspectedDriver(updated);
      setFeedback(`تم تحديث حالة السائق (${updated.fullName}) إلى: ${DRIVER_APPROVAL_LABELS[nextStatus]}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تنفيذ إجراء الاعتماد.');
    } finally {
      setReviewing(false);
    }
  };

  const handleDeleteDriver = async (driver: DriverRecord) => {
    if (!isOnline || !canManage) return;
    setReviewing(true);
    setErrorMsg(null);
    try {
      await deleteDriverRecord(currentUser, driver);
      setDrivers((prev) => prev.filter((d) => d.id !== driver.id));
      setInspectedDriver(null);
      setFeedback(`تم حذف ملف السائق ${driver.fullName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف السائق.');
    } finally {
      setReviewing(false);
    }
  };

  const openCreateModal = async (driverToEdit?: DriverRecord) => {
    setErrorMsg(null);
    setModalError(null);
    setModalOcrNotes(null);
    setFeedback(null);
    const canReadUsers =
      currentUser.role === 'super_admin' || perms.includes('manage_users');
    if (navigator.onLine && canReadUsers && usersList.length === 0) {
      fetchAllUsers().then(setUsersList).catch(() => {});
    }

    if (driverToEdit) {
      setEditingDriver(driverToEdit);
      setLinkedUserUid(driverToEdit.uid);
      setFormFullName(driverToEdit.fullName);
      setFormPhone(driverToEdit.phone);
      setFormWhatsapp(driverToEdit.whatsappPhone);
      setFormAreaId(driverToEdit.areaId);
      setFormAddress(driverToEdit.address);
      setFormVehicleType(driverToEdit.vehicleType);
      setFormVehicleModel(driverToEdit.vehicleModel);
      setFormVehicleColor(driverToEdit.vehicleColor);
      setFormPlateNumber(driverToEdit.plateNumber);
      setFormSeatCapacity(driverToEdit.seatCapacity);
      setFormRouteAreaIds(driverToEdit.routeAreaIds);
      setFormRouteSummary(driverToEdit.routeSummary);
      setFormApprovalStatus(driverToEdit.approvalStatus);
      setFormNote(driverToEdit.adminReviewNote);

      const docRec = await fetchDriverDocument(driverToEdit.id).catch(() => null);
      setEditingDoc(docRec);
      setFormIdType(docRec?.idType || 'national_id');
      setFormIdNumber(docRec?.idNumber || '');
      setFormFullNameOnId(docRec?.fullNameOnId || driverToEdit.fullName);
      setFormBirthDate(docRec?.birthDate || '');
      setFormIssuePlace(docRec?.issuePlace || 'عدن');
      setFormExpiryDate(docRec?.expiryDate || '');
      setFormLicenseNumber(docRec?.licenseNumber || '');
      setFormIdImage(docRec?.idCardFrontData || '');
      setFormVehicleImage(docRec?.vehiclePhotoData || '');
      setFormOcrJson(docRec?.ocrExtractedJson || '');
      setFormOcrConfidence(docRec?.ocrConfidence || 'manual');
    } else {
      setEditingDriver(null);
      setEditingDoc(null);
      setLinkedUserUid('');
      setFormFullName('');
      setFormPhone('');
      setFormWhatsapp('');
      setFormAreaId(effectiveAreas[0]?.id || 'al-tawahi');
      setFormAddress('');
      setFormVehicleType('bus_micro');
      setFormVehicleModel('');
      setFormVehicleColor('');
      setFormPlateNumber('');
      setFormSeatCapacity(12);
      setFormRouteAreaIds(['al-tawahi', 'al-mualla']);
      setFormRouteSummary('التواهي ← المعلا ← كريتر');
      setFormIdType('national_id');
      setFormIdNumber('');
      setFormFullNameOnId('');
      setFormBirthDate('');
      setFormIssuePlace('عدن');
      setFormExpiryDate('');
      setFormLicenseNumber('');
      setFormIdImage('');
      setFormVehicleImage('');
      setFormOcrJson('');
      setFormOcrConfidence('manual');
      setFormApprovalStatus(canApprove ? 'approved' : 'pending_review');
      setFormNote('تمت الإضافة مباشرة بواسطة الإدارة');
    }
    setShowCreateModal(true);
  };

  const handleLinkUserChange = (uid: string) => {
    setLinkedUserUid(uid);
    const matched = usersList.find((u) => u.uid === uid);
    if (matched) {
      setFormFullName(matched.fullName);
      setFormFullNameOnId(matched.fullName);
      setFormPhone(matched.phone);
      setFormWhatsapp(matched.phone);
      if (matched.address) setFormAddress(matched.address);
    }
  };

  const handleModalIdFile = async (file: File | undefined) => {
    if (!file) return;
    setModalError(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1024, 260000);
      setFormIdImage(dataUrl);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'تعذر ضغط صورة البطاقة.');
    }
  };

  const handleModalVehicleFile = async (file: File | undefined) => {
    if (!file) return;
    setModalError(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 960, 220000);
      setFormVehicleImage(dataUrl);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'تعذر ضغط صورة المركبة.');
    }
  };

  const toggleModalRouteArea = (id: string) => {
    setFormRouteAreaIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      if (!formRouteSummary.trim() || formRouteSummary.includes('←')) {
        const names = effectiveAreas
          .filter((a) => next.includes(a.id))
          .map((a) => a.name);
        if (names.length > 0) {
          setFormRouteSummary(names.join(' ← '));
        }
      }
      return next;
    });
  };

  const handleModalOcr = async () => {
    if (!formIdImage) return;
    setRunningOcr(true);
    setModalError(null);
    setModalOcrNotes(null);
    try {
      const res = await extractIdCardViaOcr(formIdImage, currentUser);
      if (res.fullName) {
        setFormFullNameOnId(res.fullName);
        if (!formFullName.trim()) setFormFullName(res.fullName);
      }
      if (res.idNumber) setFormIdNumber(res.idNumber);
      if (res.birthDate) setFormBirthDate(res.birthDate);
      if (res.issuePlace) setFormIssuePlace(res.issuePlace);
      if (res.expiryDate) setFormExpiryDate(res.expiryDate);
      setFormIdType(res.documentType);
      setFormOcrConfidence(res.confidence);
      setFormOcrJson(JSON.stringify(res).slice(0, 1900));
      setModalOcrNotes(
        res.notes || 'تم استخراج البيانات من صورة البطاقة. يرجى مراجعتها وتصحيحها عند الحاجة.'
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'تعذر قراءة البطاقة.');
    } finally {
      setRunningOcr(false);
    }
  };

  const handleSaveModalDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setModalError('يتطلب حفظ بيانات السائق اتصالاً بالإنترنت.');
      return;
    }
    if (!formIdImage && !editingDoc?.idCardFrontData) {
      setModalError('يرجى إرفاق صورة البطاقة الشخصية للسائق قبل الحفظ.');
      return;
    }
    setSavingDriver(true);
    setModalError(null);
    setErrorMsg(null);
    const areaObj = effectiveAreas.find((a) => a.id === formAreaId) ?? effectiveAreas[0];

    try {
      const res = await adminSaveDriver(currentUser, {
        existingDriver: editingDriver,
        existingDoc: editingDoc,
        linkedUserUid: editingDriver ? undefined : linkedUserUid,
        payload: {
          fullName: formFullName,
          phone: formPhone,
          whatsappPhone: formWhatsapp,
          areaId: areaObj?.id || formAreaId,
          areaName: areaObj?.name || 'عدن',
          address: formAddress,
          vehicleType: formVehicleType,
          vehicleModel: formVehicleModel,
          vehicleColor: formVehicleColor,
          plateNumber: formPlateNumber,
          seatCapacity: Number(formSeatCapacity) || 12,
          routeAreaIds: formRouteAreaIds,
          routeSummary: formRouteSummary,
          idType: formIdType,
          idNumber: formIdNumber,
          fullNameOnId: formFullNameOnId || formFullName,
          birthDate: formBirthDate,
          issuePlace: formIssuePlace,
          expiryDate: formExpiryDate,
          licenseNumber: formLicenseNumber,
          idCardFrontData: formIdImage,
          vehiclePhotoData: formVehicleImage,
          ocrExtractedJson: formOcrJson,
          ocrConfidence: formOcrConfidence,
        },
        approvalStatus: formApprovalStatus,
        adminReviewNote: formNote,
        isActive: formApprovalStatus === 'approved',
      });

      setDrivers((prev) => {
        const exists = prev.some((d) => d.id === res.driver.id);
        return exists
          ? prev.map((d) => (d.id === res.driver.id ? res.driver : d))
          : [res.driver, ...prev];
      });
      setShowCreateModal(false);
      setFeedback(
        editingDriver
          ? `تم تحديث ملف السائق ${res.driver.fullName} بنجاح.`
          : `تم تسجيل السائق ${res.driver.fullName} (${res.driver.driverCode}) بنجاح.`
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'تعذر حفظ بيانات السائق.');
    } finally {
      setSavingDriver(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & KPI Cards */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              إدارة واعتماد السائقين والمركبات
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              مراجعة طلبات الانضمام، فحص البطاقات الشخصية ونتائج OCR، إضافة سائقين مباشرة، ومنح أكواد العمل.
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => openCreateModal()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة سائق جديد مباشرة</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">إجمالي المسجلين</div>
            <div className="mt-1 text-xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
              {counts.total.toLocaleString('en-US')}
            </div>
          </div>
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 p-3.5">
            <div className="text-[11px] text-amber-800 dark:text-amber-300">بانتظار المراجعة</div>
            <div className="mt-1 text-xl font-extrabold font-mono-tabular text-amber-800 dark:text-amber-300">
              {counts.pending.toLocaleString('en-US')}
            </div>
          </div>
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5">
            <div className="text-[11px] text-emerald-800 dark:text-emerald-300">سائقون معتمدون</div>
            <div className="mt-1 text-xl font-extrabold font-mono-tabular text-emerald-700 dark:text-emerald-400">
              {counts.approved.toLocaleString('en-US')}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">استكمال / مرفوض</div>
            <div className="mt-1 text-xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
              {counts.needsWork.toLocaleString('en-US')}
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Filters & Search */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'الكل'],
                ['pending_review', 'قيد المراجعة'],
                ['needs_completion', 'بحاجة لاستكمال'],
                ['approved', 'معتمدون'],
                ['rejected', 'مرفوضون'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterStatus(key)}
                className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                  filterStatus === key
                    ? 'bg-teal-700 dark:bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم، الكود، الهاتف، اللوحة..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-8 pl-3 py-2 text-xs text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Drivers List */}
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>جاري تحميل ملفات السائقين...</span>
          </div>
        ) : filteredDrivers.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
            لا توجد طلبات أو سائقون مطابقون للتصفية الحالية.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredDrivers.map((drv) => (
              <div
                key={drv.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 hover:border-teal-700/40 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                          {drv.fullName}
                        </span>
                        <span className="font-mono-tabular text-xs font-bold text-teal-800 dark:text-teal-300">
                          · {drv.driverCode}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular" dir="ltr">
                        {drv.phone} · {drv.areaName}
                      </div>
                    </div>

                    <span
                      className={`text-[11px] font-bold shrink-0 ${
                        drv.approvalStatus === 'approved'
                          ? drv.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                          : drv.approvalStatus === 'rejected'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {drv.approvalStatus === 'approved'
                        ? drv.isActive
                          ? 'معتمد ونشط'
                          : 'معتمد (موقوف)'
                        : DRIVER_APPROVAL_LABELS[drv.approvalStatus]}
                    </span>
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {VEHICLE_TYPE_LABELS[drv.vehicleType]} — {drv.vehicleModel}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-400">
                        {drv.plateNumber} ({drv.seatCapacity} راكب)
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">
                      خط السير: {drv.routeSummary}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    الحالة: <strong className="text-slate-700 dark:text-slate-200">{DRIVER_AVAILABILITY_LABELS[drv.availabilityStatus]}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openCreateModal(drv)}
                        className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
                      >
                        تعديل
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenInspect(drv)}
                      className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-colors"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>فحص واعتماد</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inspect & Approval Modal */}
      {inspectedDriver && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
          onClick={() => setInspectedDriver(null)}
        >
          <div
            className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl space-y-5 sm:my-8 max-h-[92vh] overflow-y-auto pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs font-bold text-teal-800 dark:text-teal-400 font-mono-tabular">
                  ملف التحقق من السائق · {inspectedDriver.driverCode}
                </div>
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {inspectedDriver.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectedDriver(null)}
                aria-label="إغلاق"
                className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Driver & Vehicle Summary */}
              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Bus className="h-4 w-4 text-teal-700" />
                  <span>بيانات السائق والمركبة</span>
                </div>
                <div className="space-y-1.5 text-slate-600 dark:text-slate-300">
                  <div>
                    الهاتف: <strong dir="ltr">{inspectedDriver.phone}</strong> · واتساب:{' '}
                    <strong dir="ltr">{inspectedDriver.whatsappPhone || inspectedDriver.phone}</strong>
                  </div>
                  <div>
                    المنطقة: <strong>{inspectedDriver.areaName}</strong> ({inspectedDriver.address || '—'})
                  </div>
                  <div>
                    المركبة: <strong>{VEHICLE_TYPE_LABELS[inspectedDriver.vehicleType]}</strong> —{' '}
                    {inspectedDriver.vehicleModel} ({inspectedDriver.vehicleColor || 'غير محدد'})
                  </div>
                  <div>
                    اللوحة: <strong dir="ltr">{inspectedDriver.plateNumber}</strong> · السعة:{' '}
                    <strong>{inspectedDriver.seatCapacity} مقعداً</strong>
                  </div>
                  <div>
                    خط السير: <strong>{inspectedDriver.routeSummary}</strong>
                  </div>
                </div>
              </div>

              {/* Restricted KYC Document & OCR Summary */}
              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <FileBadge2 className="h-4 w-4 text-teal-700" />
                  <span>وثيقة الهوية وبيانات OCR (مقيّدة للإدارة)</span>
                </div>

                {loadingDoc ? (
                  <div className="py-6 flex items-center gap-2 text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>جاري تحميل الوثيقة...</span>
                  </div>
                ) : inspectedDoc ? (
                  <div className="space-y-2 text-slate-600 dark:text-slate-300">
                    <div>
                      النوع: <strong>{DRIVER_DOC_TYPE_LABELS[inspectedDoc.idType]}</strong> · الرقم:{' '}
                      <strong dir="ltr">{inspectedDoc.idNumber}</strong>
                    </div>
                    <div>
                      الاسم بالبطاقة: <strong>{inspectedDoc.fullNameOnId}</strong>
                    </div>
                    <div>
                      الميلاد: <strong dir="ltr">{inspectedDoc.birthDate || '—'}</strong> · الإصدار:{' '}
                      <strong>{inspectedDoc.issuePlace || '—'}</strong>
                    </div>
                    <div>
                      الانتهاء: <strong dir="ltr">{inspectedDoc.expiryDate || '—'}</strong> · الرخصة:{' '}
                      <strong dir="ltr">{inspectedDoc.licenseNumber || '—'}</strong>
                    </div>
                  </div>
                ) : (
                  <div className="text-slate-500">لم تُرفق بيانات وثيقة مفصلة.</div>
                )}
              </div>
            </div>

            {/* ID & Vehicle Photos */}
            {inspectedDoc && (inspectedDoc.idCardFrontData || inspectedDoc.vehiclePhotoData) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {inspectedDoc.idCardFrontData && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] font-bold text-slate-500 mb-2">
                      صورة الهوية المرفقة
                    </div>
                    <img
                      src={inspectedDoc.idCardFrontData}
                      alt="الهوية"
                      className="w-full h-48 object-contain rounded-lg bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                )}
                {inspectedDoc.vehiclePhotoData && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] font-bold text-slate-500 mb-2">
                      صورة المركبة المرفقة
                    </div>
                    <img
                      src={inspectedDoc.vehiclePhotoData}
                      alt="المركبة"
                      className="w-full h-48 object-contain rounded-lg bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Admin Decision Controls */}
            <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ملاحظة المراجعة / سبب الطلب أو الرفض
                </label>
                <input
                  type="text"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="مثال: البيانات مطابقة للبطاقة الشخصية، أو يرجى توضيح صورة اللوحة..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {canApprove && (
                    <>
                      <button
                        type="button"
                        disabled={reviewing || !isOnline}
                        onClick={() => handleReviewAction('approved', true)}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>اعتماد وتفعيل السائق</span>
                      </button>

                      <button
                        type="button"
                        disabled={reviewing || !isOnline}
                        onClick={() => handleReviewAction('needs_completion', false)}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-amber-500 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 px-3.5 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>طلب استكمال بيانات</span>
                      </button>

                      <button
                        type="button"
                        disabled={reviewing || !isOnline}
                        onClick={() => handleReviewAction('rejected', false)}
                        className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-3.5 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>رفض الطلب</span>
                      </button>
                    </>
                  )}

                  {canManage && inspectedDriver.approvalStatus === 'approved' && (
                    <button
                      type="button"
                      disabled={reviewing || !isOnline}
                      onClick={() =>
                        handleReviewAction('approved', !inspectedDriver.isActive)
                      }
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        {inspectedDriver.isActive ? 'إيقاف السائق مؤقتاً' : 'إعادة تفعيل السائق'}
                      </span>
                    </button>
                  )}
                </div>

                {canManage && (
                  <button
                    type="button"
                    disabled={reviewing || !isOnline}
                    onClick={() => handleDeleteDriver(inspectedDriver)}
                    className="min-h-[44px] inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>حذف الملف</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Direct Admin Create / Edit Driver Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
          onClick={() => setShowCreateModal(false)}
        >
          <form
            onSubmit={handleSaveModalDriver}
            className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl space-y-4 sm:my-8 max-h-[92vh] overflow-y-auto pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
                <ShieldCheck className="h-5 w-5 text-teal-700 dark:text-teal-400" />
                <span>
                  {editingDriver ? `تعديل ملف السائق (${editingDriver.driverCode})` : 'إضافة سائق جديد مباشرة'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="إغلاق"
                className="h-11 w-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!editingDriver && usersList.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ربط بحساب مستخدم مسجل (اختياري — يُرقّى تلقائياً إلى سائق عند الاعتماد)
                </label>
                <select
                  value={linkedUserUid}
                  onChange={(e) => handleLinkUserChange(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">إنشاء سجل سائق مستقل بدون ربط مسبق</option>
                  {usersList
                    .filter((u) => u.role === 'passenger' || u.role === 'driver')
                    .map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.fullName} — {u.phone}
                      </option>
                    ))}
                </select>
              </div>
            )}

            {modalError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
                {modalError}
              </div>
            )}

            {/* 1. ID Card Photo (Required) + OCR Extraction */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <FileBadge2 className="h-4 w-4 text-teal-800 dark:text-teal-400" />
                    <span>صورة البطاقة الشخصية للسائق * (إلزامية)</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    تُحفظ بصورة مقيّدة ولا تظهر للركاب؛ ويمكن استخدام القراءة الذكية لتعبئة الحقول تلقائياً.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                {/* Preview & Upload Controls */}
                <div className="md:col-span-5 space-y-2.5">
                  <input
                    ref={adminIdFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleModalIdFile(f);
                      e.target.value = '';
                    }}
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => adminIdFileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        adminIdFileInputRef.current?.click();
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
                      if (f) handleModalIdFile(f);
                    }}
                    className="block rounded-xl border-2 border-dashed border-teal-600/40 hover:border-teal-600 dark:border-teal-500/40 dark:hover:border-teal-400 bg-slate-50 hover:bg-teal-50/20 dark:bg-slate-900 p-3 text-center cursor-pointer transition-all shadow-sm"
                  >
                    {formIdImage ? (
                      <div className="relative">
                        <img
                          src={formIdImage}
                          alt="صورة البطاقة الشخصية للسائق"
                          className="w-full h-36 object-contain rounded-lg bg-slate-50 dark:bg-slate-950"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFormIdImage('');
                          }}
                          title="إزالة الصورة"
                          className="absolute top-1 left-1 rounded-full bg-rose-600 text-white p-1 hover:bg-rose-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                        <div className="mt-2 text-xs font-bold text-teal-800 dark:text-teal-400">
                          اضغط لتغيير الصورة أو اسحب ملفاً جديداً
                        </div>
                      </div>
                    ) : (
                      <div className="py-5 flex flex-col items-center gap-1.5 text-slate-500 dark:text-slate-400">
                        <Camera className="h-7 w-7 text-teal-700 dark:text-teal-400" />
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-white">
                          ارفع أو التقط صورة واضحة للبطاقة الشخصية
                        </span>
                        <span className="text-[10px] text-slate-400">
                          اضغط هنا لاختيار ملف من الجهاز أو اسحب الصورة هنا
                        </span>
                        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-teal-800 text-white px-3 py-1.5 text-xs font-bold shadow-sm">
                          <Upload className="h-3.5 w-3.5" />
                          <span>رفع صورة البطاقة *</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Sample Card for instant testing */}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const sample = createSampleIdCardDataUrl(formFullName || 'صالح عبده قاسم');
                        setFormIdImage(sample);
                        setModalError(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>تعبئة بنموذج بطاقة تجريبية</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!formIdImage || runningOcr || !isOnline}
                    onClick={handleModalOcr}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-2 text-xs font-bold disabled:opacity-50 transition-colors"
                  >
                    {runningOcr ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ScanText className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {runningOcr ? 'جاري قراءة البطاقة...' : 'قراءة البيانات بالذكاء الاصطناعي (OCR)'}
                    </span>
                  </button>

                  {modalOcrNotes && (
                    <div className="rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-700/20 p-2.5 text-[11px] text-teal-900 dark:text-teal-200 flex items-start gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 mt-0.5 text-teal-700" />
                      <span>{modalOcrNotes}</span>
                    </div>
                  )}
                </div>

                {/* Identity Fields */}
                <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">نوع الوثيقة</label>
                    <select
                      value={formIdType}
                      onChange={(e) => setFormIdType(e.target.value as DriverDocumentType)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                    >
                      {(Object.keys(DRIVER_DOC_TYPE_LABELS) as DriverDocumentType[]).map((t) => (
                        <option key={t} value={t}>
                          {DRIVER_DOC_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رقم الهوية / الوثيقة *</label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={formIdNumber}
                      onChange={(e) => setFormIdNumber(e.target.value)}
                      placeholder="01010123456"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">الاسم الكامل بالبطاقة *</label>
                    <input
                      type="text"
                      required
                      value={formFullNameOnId || formFullName}
                      onChange={(e) => setFormFullNameOnId(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">تاريخ الميلاد</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formBirthDate}
                      onChange={(e) => setFormBirthDate(e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">مكان الإصدار</label>
                    <input
                      type="text"
                      value={formIssuePlace}
                      onChange={(e) => setFormIssuePlace(e.target.value)}
                      placeholder="عدن"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">تاريخ الانتهاء</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formExpiryDate}
                      onChange={(e) => setFormExpiryDate(e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رقم رخصة القيادة</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formLicenseNumber}
                      onChange={(e) => setFormLicenseNumber(e.target.value)}
                      placeholder="اختياري"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Driver Contact, Vehicle & Route Info */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">اسم السائق الظاهر للركاب *</label>
                <input
                  type="text"
                  required
                  value={formFullName}
                  onChange={(e) => setFormFullName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رقم الهاتف *</label>
                <input
                  type="tel"
                  required
                  dir="ltr"
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رقم الواتساب</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={formWhatsapp}
                  onChange={(e) => setFormWhatsapp(e.target.value)}
                  placeholder="اختياري"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">المنطقة الرئيسية *</label>
                <select
                  value={formAreaId}
                  onChange={(e) => setFormAreaId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                >
                  {effectiveAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">العنوان / الفرزة</label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  placeholder="مثال: التواهي - جولة البنجسار"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">نوع المركبة *</label>
                <select
                  value={formVehicleType}
                  onChange={(e) => setFormVehicleType(e.target.value as VehicleType)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                >
                  {(Object.keys(VEHICLE_TYPE_LABELS) as VehicleType[]).map((v) => (
                    <option key={v} value={v}>
                      {VEHICLE_TYPE_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">موديل المركبة *</label>
                <input
                  type="text"
                  required
                  value={formVehicleModel}
                  onChange={(e) => setFormVehicleModel(e.target.value)}
                  placeholder="باص دباب 2019"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">لون المركبة</label>
                <input
                  type="text"
                  value={formVehicleColor}
                  onChange={(e) => setFormVehicleColor(e.target.value)}
                  placeholder="أبيض"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رقم اللوحة *</label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={formPlateNumber}
                  onChange={(e) => setFormPlateNumber(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">عدد المقاعد *</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  required
                  value={formSeatCapacity}
                  onChange={(e) => setFormSeatCapacity(Number(e.target.value))}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">صورة المركبة (اختياري)</label>
                <label className="flex items-center justify-center gap-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-bold text-slate-900 dark:text-white cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{formVehicleImage ? 'تغيير صورة الباص' : 'رفع صورة الباص'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleModalVehicleFile(e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>

            {formVehicleImage && (
              <div>
                <img
                  src={formVehicleImage}
                  alt="صورة المركبة"
                  className="h-24 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                />
              </div>
            )}

            <div className="space-y-2 text-xs">
              <label className="block font-bold text-slate-700 dark:text-slate-300">مناطق خط السير</label>
              <div className="flex flex-wrap gap-1.5">
                {effectiveAreas.map((area) => {
                  const active = formRouteAreaIds.includes(area.id);
                  return (
                    <button
                      key={area.id}
                      type="button"
                      onClick={() => toggleModalRouteArea(area.id)}
                      className={`min-h-[40px] inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-bold transition-colors whitespace-nowrap ${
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
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">خط السير *</label>
                <input
                  type="text"
                  required
                  value={formRouteSummary}
                  onChange={(e) => setFormRouteSummary(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">حالة الاعتماد</label>
                <select
                  value={formApprovalStatus}
                  disabled={!canApprove}
                  onChange={(e) => setFormApprovalStatus(e.target.value as DriverApprovalStatus)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                >
                  {(Object.keys(DRIVER_APPROVAL_LABELS) as DriverApprovalStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {DRIVER_APPROVAL_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingDriver}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2 text-xs font-bold disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {savingDriver && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{editingDriver ? 'حفظ التعديلات' : 'حفظ وإضافة السائق'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
