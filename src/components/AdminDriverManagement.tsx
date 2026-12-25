import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileBadge2,
  Link2,
  Loader2,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  ScanText,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useMediaPolicy } from '../contexts/MediaPolicyContext';
import { auth, formatFirestoreErrorMessageAr } from '../lib/firebase';
import { getPendingOperations } from '../lib/offlineDb';
import { DEFAULT_ADEN_AREAS_CATALOG } from '../services/areaLocationService';
import {
  adminSaveDriver,
  compressImageFileToDataUrl,
  createSampleIdCardDataUrl,
  deleteDriverRecord,
  diagnoseDriverAttribution,
  extractIdCardViaOcr,
  fetchDriverDocument,
  fetchDrivers,
  filterDriversForSupervisor,
  formatDriverAddedDateAr,
  getDriverAttributionLabel,
  groupDriversBySupervisor,
  isSelfRegisteredDriver,
  linkDriversBulkToSupervisor,
  linkDriverToSupervisor,
  reviewDriverApplication,
} from '../services/driverService';
import {
  deleteImageFromStorage,
  fetchAuthenticatedMediaUrl,
  resolveActiveStorageKind,
  triggerProtectedMediaDownload,
  uploadImageToActiveStorage,
} from '../services/mediaStorage';
import {
  blobToDataUrl,
  type R2UploadProgressState,
} from '../services/r2MediaService';
import {
  buildDriverReminderWhatsAppUrl,
  canManageDriverSubscription,
  computeEffectiveSubscription,
  convertDriverToOfficialSubscription,
  CURRENCY_OPTIONS,
  formatSubscriptionCurrencyAr,
  formatSubscriptionDateAr,
  recordSubscriptionReminderSent,
  renewDriverSubscription,
  setDriverSubscriptionVisibility,
  SUBSCRIPTION_DEFAULT_CURRENCY,
  SUBSCRIPTION_DEFAULT_CYCLE_DAYS,
  SUBSCRIPTION_DEFAULT_REMINDER_DAYS,
  SUBSCRIPTION_DEFAULT_TRIAL_DAYS,
} from '../services/subscriptionService';
import { fetchAllUsers, fetchModerators } from '../services/userService';
import {
  type AdenArea,
  DRIVER_APPROVAL_LABELS,
  DRIVER_AVAILABILITY_LABELS,
  DRIVER_DOC_TYPE_LABELS,
  DRIVER_SUBSCRIPTION_LABELS,
  MEDIA_DOWNLOAD_DISABLED_MSG_AR,
  MEDIA_UPLOAD_DISABLED_MSG_AR,
  type DriverApprovalStatus,
  type DriverDocumentRecord,
  type DriverDocumentType,
  type DriverRecord,
  type ModeratorRecord,
  type UserProfile,
  VEHICLE_TYPE_LABELS,
  type VehicleType,
} from '../types';
import { SecureMediaImage } from './SecureMediaImage';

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
  const isSuperAdmin = currentUser.role === 'super_admin';
  const isSupervisor = currentUser.role === 'moderator';
  const effectiveCurrentUid = (auth.currentUser?.uid || currentUser.uid || '').trim();

  const perms = moderatorRecord?.permissions ?? [];
  const canApprove = isSuperAdmin || perms.includes('approve_drivers');
  const canManage = isSuperAdmin || perms.includes('manage_drivers');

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
  const [downloadingPhotoKey, setDownloadingPhotoKey] = useState<string | null>(null);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingDriverSyncCount, setPendingDriverSyncCount] = useState(0);
  const [activeTab, setActiveTab] = useState<'list' | 'supervisors'>('list');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [filterStatus, setFilterStatus] = useState<'all' | DriverApprovalStatus>('all');
  const [filterSubscription, setFilterSubscription] = useState<
    'all' | 'trial' | 'active' | 'reminder_due' | 'expired_or_suspended'
  >('all');
  const [filterSupervisorKey, setFilterSupervisorKey] = useState<string>('all');
  const [expandedSupervisorKeys, setExpandedSupervisorKeys] = useState<Record<string, boolean>>({});
  const [referralCopied, setReferralCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Admin-only Safe Supervisor Linking Modal State (single or bulk)
  const [linkTargetDrivers, setLinkTargetDrivers] = useState<DriverRecord[]>([]);
  const [linkSupervisorUid, setLinkSupervisorUid] = useState('');
  const [linkCustomUid, setLinkCustomUid] = useState('');
  const [linkSaving, setLinkSaving] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Subscription Management Modal State
  const [subActionDriver, setSubActionDriver] = useState<DriverRecord | null>(null);
  const [subActionMode, setSubActionMode] = useState<'activate' | 'renew' | 'suspend' | null>(null);
  const [subFeeAmount, setSubFeeAmount] = useState<string>('5000');
  const [subCurrency, setSubCurrency] = useState<string>(SUBSCRIPTION_DEFAULT_CURRENCY);
  const [subCycleDays, setSubCycleDays] = useState<string>(String(SUBSCRIPTION_DEFAULT_CYCLE_DAYS));
  const [subReminderDays, setSubReminderDays] = useState<string>(
    String(SUBSCRIPTION_DEFAULT_REMINDER_DAYS)
  );
  const [subRecordPayment, setSubRecordPayment] = useState(true);
  const [subNote, setSubNote] = useState('');
  const [subSaving, setSubSaving] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);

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
  const [moderatorsList, setModeratorsList] = useState<ModeratorRecord[]>([]);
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
  const [formIdImageKey, setFormIdImageKey] = useState('');
  const [formIdOcrPreviewDataUrl, setFormIdOcrPreviewDataUrl] = useState('');
  const [formVehicleImage, setFormVehicleImage] = useState('');
  const [formVehicleImageKey, setFormVehicleImageKey] = useState('');
  const [formOcrJson, setFormOcrJson] = useState('');
  const [formOcrConfidence, setFormOcrConfidence] = useState<'high' | 'medium' | 'low' | 'manual'>('manual');
  const [formApprovalStatus, setFormApprovalStatus] = useState<DriverApprovalStatus>('approved');
  const [formTrialDays, setFormTrialDays] = useState<string>(String(SUBSCRIPTION_DEFAULT_TRIAL_DAYS));
  const [formNote, setFormNote] = useState('');
  const [savingDriver, setSavingDriver] = useState(false);
  const [runningOcr, setRunningOcr] = useState(false);
  const [idUploadStatus, setIdUploadStatus] = useState<R2UploadProgressState | null>(null);
  const [vehicleUploadStatus, setVehicleUploadStatus] = useState<R2UploadProgressState | null>(null);
  const adminIdFileInputId = useId();
  const adminIdCameraInputId = useId();
  const adminVehicleFileInputId = useId();
  const adminIdFileInputRef = useRef<HTMLInputElement>(null);
  const adminIdCameraInputRef = useRef<HTMLInputElement>(null);
  const adminVehicleFileInputRef = useRef<HTMLInputElement>(null);
  const lastIdFileRef = useRef<File | null>(null);
  const lastVehicleFileRef = useRef<File | null>(null);
  const removedR2KeysRef = useRef<Set<string>>(new Set());

  const lastLoadedUidRef = useRef<string>('');

  const loadDrivers = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    if (lastLoadedUidRef.current && lastLoadedUidRef.current !== effectiveCurrentUid) {
      setDrivers([]);
    }
    lastLoadedUidRef.current = effectiveCurrentUid;
    try {
      const list = await fetchDrivers(true, {
        role: currentUser.role,
        currentUid: effectiveCurrentUid,
      });
      const afterUiScope = isSupervisor
        ? filterDriversForSupervisor(list, effectiveCurrentUid)
        : list;
      setDrivers(afterUiScope);
    } catch (err) {
      const code = (err as { code?: string })?.code || 'unknown';
      const message = err instanceof Error ? err.message : String(err);
      console.error('[AdminDriverManagement.loadDrivers] failed', {
        fn: 'loadDrivers',
        collection: 'drivers',
        currentUserUid: currentUser.uid,
        effectiveCurrentUid,
        currentUserRole: currentUser.role,
        code,
        message,
      });
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل قائمة السائقين.'));
    } finally {
      setLoading(false);
    }
  }, [currentUser.role, currentUser.uid, effectiveCurrentUid, isSupervisor]);

  useEffect(() => {
    loadDrivers();
  }, [loadDrivers]);

  useEffect(() => {
    const refreshPendingQueue = async () => {
      try {
        const ops = await getPendingOperations();
        const relevant = ops.filter((op) => {
          const isDriverOp =
            op.type === 'update_driver_availability' ||
            op.type === 'sync_driver_location' ||
            String(op.titleAr || '').includes('سائق');
          if (!isDriverOp) return false;
          if (isSuperAdmin) return true;
          return op.uid === effectiveCurrentUid || op.uid === currentUser.uid;
        });
        setPendingDriverSyncCount(relevant.length);
      } catch {
        setPendingDriverSyncCount(0);
      }
    };
    void refreshPendingQueue();
    const onQueueChange = () => {
      void refreshPendingQueue();
    };
    window.addEventListener('alawayn:queue-changed', onQueueChange);
    window.addEventListener('alawayn:sync-completed', onQueueChange);
    return () => {
      window.removeEventListener('alawayn:queue-changed', onQueueChange);
      window.removeEventListener('alawayn:sync-completed', onQueueChange);
    };
  }, [isSuperAdmin, effectiveCurrentUid, currentUser.uid]);

  useEffect(() => {
    if (isSuperAdmin && navigator.onLine && usersList.length === 0) {
      fetchAllUsers()
        .then(setUsersList)
        .catch((err) => {
          console.warn('[AdminDriverManagement] fetchAllUsers failed (non-blocking)', {
            fn: 'fetchAllUsers',
            collection: 'users',
            code: (err as { code?: string })?.code || 'unknown',
            message: err instanceof Error ? err.message : String(err),
          });
        });
    }
    if (isSuperAdmin && navigator.onLine && moderatorsList.length === 0) {
      fetchModerators()
        .then(setModeratorsList)
        .catch((err) => {
          console.warn('[AdminDriverManagement] fetchModerators failed (non-blocking)', {
            fn: 'fetchModerators',
            collection: 'moderators',
            code: (err as { code?: string })?.code || 'unknown',
            message: err instanceof Error ? err.message : String(err),
          });
        });
    }
  }, [isSuperAdmin, usersList.length, moderatorsList.length]);

  const userNamesByUid = useMemo(() => {
    const map: Record<string, string> = {};
    for (const u of usersList) {
      if (u.uid && u.fullName) map[u.uid] = u.fullName;
    }
    for (const m of moderatorsList) {
      if (m.uid && m.fullName && !map[m.uid]) map[m.uid] = m.fullName;
    }
    if (effectiveCurrentUid && currentUser.fullName) {
      map[effectiveCurrentUid] = currentUser.fullName;
    }
    if (currentUser.uid && currentUser.fullName) {
      map[currentUser.uid] = currentUser.fullName;
    }
    return map;
  }, [usersList, moderatorsList, effectiveCurrentUid, currentUser.uid, currentUser.fullName]);

  const userPhonesByUid = useMemo(() => {
    const map: Record<string, string> = {};
    for (const u of usersList) {
      if (u.uid && u.phone) map[u.uid] = u.phone;
    }
    for (const m of moderatorsList) {
      if (m.uid && m.phone && !map[m.uid]) map[m.uid] = m.phone;
    }
    if (effectiveCurrentUid && currentUser.phone) {
      map[effectiveCurrentUid] = currentUser.phone;
    }
    if (currentUser.uid && currentUser.phone) {
      map[currentUser.uid] = currentUser.phone;
    }
    return map;
  }, [usersList, moderatorsList, effectiveCurrentUid, currentUser.uid, currentUser.phone]);

  const supervisorCandidates = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; fullName: string; phone: string; role: 'supervisor' | 'admin' }
    >();
    for (const m of moderatorsList) {
      if (!m.uid) continue;
      map.set(m.uid, {
        uid: m.uid,
        fullName: m.fullName || userNamesByUid[m.uid] || m.uid,
        phone: m.phone || userPhonesByUid[m.uid] || '',
        role: 'supervisor',
      });
    }
    for (const u of usersList) {
      if (!u.uid) continue;
      if (u.role === 'moderator' || u.role === 'super_admin') {
        const existing = map.get(u.uid);
        map.set(u.uid, {
          uid: u.uid,
          fullName: u.fullName || existing?.fullName || u.uid,
          phone: u.phone || existing?.phone || '',
          role: u.role === 'super_admin' ? 'admin' : 'supervisor',
        });
      }
    }
    if (effectiveCurrentUid && !map.has(effectiveCurrentUid)) {
      map.set(effectiveCurrentUid, {
        uid: effectiveCurrentUid,
        fullName: currentUser.fullName || 'المسؤول الأعلى',
        phone: currentUser.phone || '',
        role: 'admin',
      });
    }
    return Array.from(map.values()).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  }, [moderatorsList, usersList, userNamesByUid, userPhonesByUid, effectiveCurrentUid, currentUser.fullName, currentUser.phone]);

  const validModeratorUids = useMemo(() => {
    const set = new Set<string>();
    for (const m of moderatorsList) {
      if (m.uid) set.add(String(m.uid).trim());
    }
    for (const u of usersList) {
      if (u.uid && u.role === 'moderator') {
        set.add(String(u.uid).trim());
      }
    }
    return set;
  }, [moderatorsList, usersList]);

  const attributionDiagnostics = useMemo(
    () => diagnoseDriverAttribution(drivers, validModeratorUids),
    [drivers, validModeratorUids]
  );

  const supervisorGroups = useMemo(() => {
    return groupDriversBySupervisor(drivers, userNamesByUid);
  }, [drivers, userNamesByUid]);

  useEffect(() => {
    if (isSuperAdmin && supervisorGroups.length > 0) {
      setExpandedSupervisorKeys((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        return { [supervisorGroups[0].key]: true };
      });
    }
  }, [isSuperAdmin, supervisorGroups]);

  const referralUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/?ref=${encodeURIComponent(effectiveCurrentUid)}`;
  }, [effectiveCurrentUid]);

  const handleCopyReferralLink = async () => {
    if (!referralUrl) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(referralUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = referralUrl;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setReferralCopied(true);
      setFeedback('تم نسخ رابط الدعوة الخاص بك بنجاح. شاركه مع السائقين لربط طلباتهم تلقائياً بحسابك.');
      window.setTimeout(() => setReferralCopied(false), 2600);
    } catch {
      setErrorMsg('تعذر نسخ الرابط تلقائياً. يرجى تحديده ونسخه يدوياً.');
    }
  };

  const toggleSupervisorExpand = (key: string) => {
    setExpandedSupervisorKeys((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const scopedDrivers = useMemo(() => {
    return isSupervisor ? filterDriversForSupervisor(drivers, effectiveCurrentUid) : drivers;
  }, [drivers, isSupervisor, effectiveCurrentUid]);

  const counts = useMemo(() => {
    return {
      total: scopedDrivers.length,
      pending: scopedDrivers.filter((d) => d.approvalStatus === 'pending_review').length,
      approved: scopedDrivers.filter((d) => d.approvalStatus === 'approved').length,
      needsWork: scopedDrivers.filter(
        (d) => d.approvalStatus === 'needs_completion' || d.approvalStatus === 'rejected'
      ).length,
    };
  }, [scopedDrivers]);

  const matchesSubscriptionFilter = useCallback(
    (d: DriverRecord) => {
      if (filterSubscription === 'all') return true;
      const eff = computeEffectiveSubscription(d);
      if (filterSubscription === 'trial') return eff.status === 'trial';
      if (filterSubscription === 'active') return eff.status === 'active';
      if (filterSubscription === 'reminder_due') return eff.status === 'reminder_due';
      if (filterSubscription === 'expired_or_suspended') {
        return eff.status === 'expired' || eff.status === 'suspended';
      }
      return true;
    },
    [filterSubscription]
  );

  const filteredDrivers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedDrivers.filter((d) => {
      if (filterStatus !== 'all' && d.approvalStatus !== filterStatus) return false;
      if (!matchesSubscriptionFilter(d)) return false;
      if (isSuperAdmin && filterSupervisorKey !== 'all') {
        const addedUid = String(d.addedByUid || '').trim();
        if (filterSupervisorKey === 'unlinked') {
          const isUnmatchedSupervisor =
            Boolean(addedUid) &&
            !isSelfRegisteredDriver(d) &&
            validModeratorUids.size > 0 &&
            !validModeratorUids.has(addedUid);
          if (addedUid && !isSelfRegisteredDriver(d) && !isUnmatchedSupervisor) {
            return false;
          }
        }
        if (filterSupervisorKey === 'legacy' && addedUid) return false;
        if (filterSupervisorKey === 'self' && !isSelfRegisteredDriver(d)) return false;
        if (
          filterSupervisorKey !== 'unlinked' &&
          filterSupervisorKey !== 'legacy' &&
          filterSupervisorKey !== 'self' &&
          (addedUid !== filterSupervisorKey || isSelfRegisteredDriver(d))
        ) {
          return false;
        }
      }
      if (!q) return true;
      const addedByLabel = getDriverAttributionLabel(d, userNamesByUid).toLowerCase();
      return (
        d.fullName.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q) ||
        d.plateNumber.toLowerCase().includes(q) ||
        d.driverCode.toLowerCase().includes(q) ||
        d.areaName.toLowerCase().includes(q) ||
        addedByLabel.includes(q)
      );
    });
  }, [
    scopedDrivers,
    filterStatus,
    matchesSubscriptionFilter,
    isSuperAdmin,
    filterSupervisorKey,
    validModeratorUids,
    searchQuery,
    userNamesByUid,
  ]);

  const filteredSupervisorGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q && filterStatus === 'all' && filterSubscription === 'all') return supervisorGroups;
    return supervisorGroups
      .map((group) => {
        const matchedDrivers = group.drivers.filter((d) => {
          if (filterStatus !== 'all' && d.approvalStatus !== filterStatus) return false;
          if (!matchesSubscriptionFilter(d)) return false;
          if (!q) return true;
          return (
            group.name.toLowerCase().includes(q) ||
            d.fullName.toLowerCase().includes(q) ||
            d.phone.toLowerCase().includes(q) ||
            d.plateNumber.toLowerCase().includes(q) ||
            d.driverCode.toLowerCase().includes(q) ||
            d.areaName.toLowerCase().includes(q)
          );
        });
        return {
          ...group,
          drivers: matchedDrivers,
          totalCount: matchedDrivers.length,
          approvedCount: matchedDrivers.filter((d) => d.approvalStatus === 'approved').length,
          pendingCount: matchedDrivers.filter((d) => d.approvalStatus === 'pending_review').length,
          needsWorkCount: matchedDrivers.filter(
            (d) => d.approvalStatus === 'needs_completion' || d.approvalStatus === 'rejected'
          ).length,
        };
      })
      .filter((g) => g.totalCount > 0);
  }, [supervisorGroups, filterStatus, matchesSubscriptionFilter, searchQuery]);

  const openSubscriptionModal = (
    driver: DriverRecord,
    mode: 'activate' | 'renew' | 'suspend'
  ) => {
    const eff = computeEffectiveSubscription(driver);
    setSubActionDriver(driver);
    setSubActionMode(mode);
    setSubFeeAmount(
      eff.monthlyFeeAmount > 0 ? String(eff.monthlyFeeAmount) : '5000'
    );
    setSubCurrency(eff.currency || SUBSCRIPTION_DEFAULT_CURRENCY);
    setSubCycleDays(String(eff.billingCycleDays || SUBSCRIPTION_DEFAULT_CYCLE_DAYS));
    setSubReminderDays(String(eff.reminderDaysBefore ?? SUBSCRIPTION_DEFAULT_REMINDER_DAYS));
    setSubRecordPayment(mode === 'renew' ? true : false);
    setSubNote(
      mode === 'suspend'
        ? driver.suspensionReason || 'إيقاف مؤقت بانتظار تجديد الاشتراك'
        : ''
    );
    setSubError(null);
  };

  const closeSubscriptionModal = () => {
    setSubActionDriver(null);
    setSubActionMode(null);
    setSubError(null);
  };

  const handleSubmitSubscriptionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subActionDriver || !subActionMode || !isOnline) return;
    setSubSaving(true);
    setSubError(null);
    setErrorMsg(null);
    try {
      let updated: DriverRecord;
      if (subActionMode === 'activate') {
        const res = await convertDriverToOfficialSubscription(currentUser, subActionDriver, {
          monthlyFeeAmount: Number(subFeeAmount),
          currency: subCurrency,
          billingCycleDays: Number(subCycleDays) || SUBSCRIPTION_DEFAULT_CYCLE_DAYS,
          reminderDaysBefore: Number(subReminderDays),
          recordInitialPayment: subRecordPayment,
          note: subNote,
        });
        updated = res.driver;
        setFeedback(`تم تحويل اشتراك السائق (${updated.fullName}) إلى رسمي نشط بنجاح.`);
      } else if (subActionMode === 'renew') {
        const res = await renewDriverSubscription(currentUser, subActionDriver, {
          amount: Number(subFeeAmount),
          currency: subCurrency,
          billingCycleDays: Number(subCycleDays) || SUBSCRIPTION_DEFAULT_CYCLE_DAYS,
          note: subNote,
        });
        updated = res.driver;
        setFeedback(`تم تأكيد السداد وتجديد اشتراك (${updated.fullName}) وإعادة ظهوره على الخريطة.`);
      } else {
        updated = await setDriverSubscriptionVisibility(currentUser, subActionDriver, {
          visible: false,
          reason: subNote,
        });
        setFeedback(`تم إيقاف ظهور الباص (${updated.fullName}) على الخريطة دون حذف بياناته.`);
      }
      setDrivers((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      if (inspectedDriver?.id === updated.id) setInspectedDriver(updated);
      closeSubscriptionModal();
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'تعذر تحديث بيانات الاشتراك.');
    } finally {
      setSubSaving(false);
    }
  };

  const handleReactivateVisibility = async (driver: DriverRecord) => {
    if (!isOnline) return;
    setReviewing(true);
    setErrorMsg(null);
    try {
      const updated = await setDriverSubscriptionVisibility(currentUser, driver, {
        visible: true,
      });
      setDrivers((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      if (inspectedDriver?.id === updated.id) setInspectedDriver(updated);
      setFeedback(`تمت إعادة تفعيل ظهور الباص (${updated.fullName}) للركاب على الخريطة.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إعادة تفعيل الظهور.');
    } finally {
      setReviewing(false);
    }
  };

  const handleReminderWhatsAppClick = async (driver: DriverRecord) => {
    const updated = await recordSubscriptionReminderSent(currentUser, driver);
    setDrivers((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    if (inspectedDriver?.id === updated.id) setInspectedDriver(updated);
  };

  const renderSubscriptionBadge = (drv: DriverRecord) => {
    const eff = computeEffectiveSubscription(drv);
    const tone =
      eff.isExpired || eff.isSuspended
        ? 'text-rose-700 dark:text-rose-400'
        : eff.isReminderDue
        ? 'text-amber-700 dark:text-amber-300'
        : eff.isTrial
        ? 'text-teal-700 dark:text-teal-400'
        : 'text-emerald-700 dark:text-emerald-400';
    return (
      <div className="space-y-0.5">
        <div className={`text-[11px] font-bold flex items-center gap-1 ${tone}`}>
          {eff.isVisibleOnMap ? (
            <Eye className="h-3 w-3 shrink-0" />
          ) : (
            <EyeOff className="h-3 w-3 shrink-0" />
          )}
          <span>
            {eff.isLegacyUnlimited ? 'نشط (سابق)' : DRIVER_SUBSCRIPTION_LABELS[eff.status]}
          </span>
        </div>
        {eff.dueAtIso && (
          <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
            {eff.daysRemaining !== null && eff.daysRemaining > 0
              ? `متبقٍ ${eff.daysRemaining} يوم`
              : formatSubscriptionDateAr(eff.dueAtIso)}
          </div>
        )}
      </div>
    );
  };

  const openLinkSupervisorModal = (target: DriverRecord | DriverRecord[]) => {
    if (!isSuperAdmin) return;
    const targets = Array.isArray(target) ? target : [target];
    if (targets.length === 0) return;
    setLinkTargetDrivers(targets);
    const first = targets[0];
    const defaultSupervisor =
      targets.length === 1 && first.addedByUid && !isSelfRegisteredDriver(first)
        ? first.addedByUid
        : supervisorCandidates.find((c) => c.role === 'supervisor')?.uid ||
          supervisorCandidates[0]?.uid ||
          '';
    setLinkSupervisorUid(defaultSupervisor);
    setLinkCustomUid('');
    setLinkError(null);
  };

  const handleConfirmLinkSupervisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || linkTargetDrivers.length === 0) return;
    const targetUid = linkCustomUid.trim() || linkSupervisorUid.trim();
    if (!targetUid) {
      setLinkError('يرجى اختيار مشرف من القائمة أو إدخال معرّف المشرف (UID).');
      return;
    }
    const chosen = supervisorCandidates.find((c) => c.uid === targetUid) || {
      uid: targetUid,
      fullName: userNamesByUid[targetUid] || undefined,
      phone: userPhonesByUid[targetUid] || undefined,
      role: 'supervisor' as const,
    };
    setLinkSaving(true);
    setLinkError(null);
    setErrorMsg(null);
    try {
      const updatedList =
        linkTargetDrivers.length === 1
          ? [await linkDriverToSupervisor(currentUser, linkTargetDrivers[0], chosen)]
          : await linkDriversBulkToSupervisor(currentUser, linkTargetDrivers, chosen);

      const updatedById = new Map(updatedList.map((u) => [u.id, u]));
      setDrivers((prev) => prev.map((d) => updatedById.get(d.id) || d));
      if (inspectedDriver && updatedById.has(inspectedDriver.id)) {
        setInspectedDriver(updatedById.get(inspectedDriver.id)!);
      }
      const supLabel =
        updatedList[0]?.addedByName || chosen.fullName || targetUid;
      setFeedback(
        updatedList.length === 1
          ? `تم ربط السائق (${updatedList[0].fullName}) بالمشرف (${supLabel}) وتحديث addedByUid وaddedByName وaddedByPhone وتسجيل العملية في سجل التدقيق.`
          : `تم ربط ${updatedList.length} سائقين بالمشرف (${supLabel}) وتحديث addedByUid وaddedByName وaddedByPhone وتسجيل العمليات في سجل التدقيق.`
      );
      setLinkTargetDrivers([]);
      setLinkCustomUid('');
    } catch (err) {
      setLinkError(
        formatFirestoreErrorMessageAr(err, 'تعذر ربط السائقين بالمشرف المحدد.')
      );
    } finally {
      setLinkSaving(false);
    }
  };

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
      } catch (err) {
        console.warn('[AdminDriverManagement] fetchDriverDocument failed (non-blocking)', {
          fn: 'fetchDriverDocument',
          collection: `driver_documents/${driver.id}`,
          code: (err as { code?: string })?.code || 'unknown',
          message: err instanceof Error ? err.message : String(err),
        });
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
      fetchAllUsers()
        .then(setUsersList)
        .catch((err) => {
          console.warn('[AdminDriverManagement.openCreateModal] fetchAllUsers failed', {
            fn: 'fetchAllUsers',
            collection: 'users',
            code: (err as { code?: string })?.code || 'unknown',
            message: err instanceof Error ? err.message : String(err),
          });
        });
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

      const docRec = await fetchDriverDocument(driverToEdit.id).catch((err) => {
        console.warn('[AdminDriverManagement.openCreateModal] fetchDriverDocument failed', {
          fn: 'fetchDriverDocument',
          collection: `driver_documents/${driverToEdit.id}`,
          code: (err as { code?: string })?.code || 'unknown',
          message: err instanceof Error ? err.message : String(err),
        });
        return null;
      });
      setEditingDoc(docRec);
      setFormIdType(docRec?.idType || 'national_id');
      setFormIdNumber(docRec?.idNumber || '');
      setFormFullNameOnId(docRec?.fullNameOnId || driverToEdit.fullName);
      setFormBirthDate(docRec?.birthDate || '');
      setFormIssuePlace(docRec?.issuePlace || 'عدن');
      setFormExpiryDate(docRec?.expiryDate || '');
      setFormLicenseNumber(docRec?.licenseNumber || '');
      setFormIdImage(docRec?.idCardFrontData || '');
      setFormIdImageKey(docRec?.idCardFrontKey || '');
      setFormIdOcrPreviewDataUrl('');
      setFormVehicleImage(docRec?.vehiclePhotoData || '');
      setFormVehicleImageKey(docRec?.vehiclePhotoKey || '');
      setIdUploadStatus(null);
      setVehicleUploadStatus(null);
      removedR2KeysRef.current.clear();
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
      setFormIdImageKey('');
      setFormIdOcrPreviewDataUrl('');
      setFormVehicleImage('');
      setFormVehicleImageKey('');
      setIdUploadStatus(null);
      setVehicleUploadStatus(null);
      removedR2KeysRef.current.clear();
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
    lastIdFileRef.current = file;
    setModalError(null);
    setModalOcrNotes(null);
    setIdUploadStatus({
      phase: 'compressing',
      progress: 8,
      message: 'جارٍ تجهيز صورة البطاقة…',
    });
    try {
      const activeKind = await resolveActiveStorageKind();
      if (activeKind !== 'none') {
        const ownerId = editingDriver?.id || linkedUserUid || currentUser.uid;
        const uploaded = await uploadImageToActiveStorage({
          file,
          category: 'kyc',
          ownerId,
          oldKey: formIdImageKey,
          uploadContext: 'driver_personal_photo',
          onStatus: setIdUploadStatus,
        });
        if (formIdImageKey && formIdImageKey !== uploaded.key) {
          removedR2KeysRef.current.add(formIdImageKey);
        }
        setFormIdImageKey(uploaded.key);
        setFormIdImage('');
        compressImageFileToDataUrl(file, 1024, 260000)
          .then(setFormIdOcrPreviewDataUrl)
          .catch(() => setFormIdOcrPreviewDataUrl(''));
      } else {
        const dataUrl = await compressImageFileToDataUrl(file, 1024, 260000);
        if (formIdImageKey) removedR2KeysRef.current.add(formIdImageKey);
        setFormIdImageKey('');
        setFormIdOcrPreviewDataUrl('');
        setFormIdImage(dataUrl);
        setIdUploadStatus(null);
        setModalOcrNotes('تم تجهيز الصورة في التخزين الاحتياطي الحالي لعدم تفعيل Backblaze B2 أو Cloudflare R2 بعد.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر ضغط صورة البطاقة.';
      setIdUploadStatus({ phase: 'error', progress: 0, message: msg });
      setModalError(msg);
    }
  };

  const handleModalVehicleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!mediaPolicy.allowUpload) {
      setVehicleUploadStatus({
        phase: 'error',
        progress: 0,
        message: MEDIA_UPLOAD_DISABLED_MSG_AR,
      });
      setModalError(MEDIA_UPLOAD_DISABLED_MSG_AR);
      return;
    }
    lastVehicleFileRef.current = file;
    setModalError(null);
    try {
      const activeKind = await resolveActiveStorageKind();
      if (activeKind !== 'none') {
        const ownerId = editingDriver?.id || linkedUserUid || currentUser.uid;
        const uploaded = await uploadImageToActiveStorage({
          file,
          category: 'vehicle',
          ownerId,
          oldKey: formVehicleImageKey,
          uploadContext: 'vehicle_photo',
          onStatus: setVehicleUploadStatus,
        });
        if (formVehicleImageKey && formVehicleImageKey !== uploaded.key) {
          removedR2KeysRef.current.add(formVehicleImageKey);
        }
        setFormVehicleImageKey(uploaded.key);
        setFormVehicleImage('');
      } else {
        const dataUrl = await compressImageFileToDataUrl(file, 960, 220000);
        if (formVehicleImageKey) removedR2KeysRef.current.add(formVehicleImageKey);
        setFormVehicleImageKey('');
        setFormVehicleImage(dataUrl);
        setVehicleUploadStatus(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر ضغط صورة المركبة.';
      setVehicleUploadStatus({ phase: 'error', progress: 0, message: msg });
      setModalError(msg);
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
    if (!formIdImage && !formIdImageKey && !formIdOcrPreviewDataUrl) return;
    setRunningOcr(true);
    setModalError(null);
    setModalOcrNotes(null);
    try {
      let ocrSource = formIdOcrPreviewDataUrl || formIdImage;
      if (!ocrSource && formIdImageKey) {
        const objUrl = await fetchAuthenticatedMediaUrl(formIdImageKey);
        const blob = await fetch(objUrl).then((r) => r.blob());
        ocrSource = await blobToDataUrl(blob);
      }
      if (!ocrSource) {
        throw new Error('تعذر قراءة صورة البطاقة.');
      }
      const res = await extractIdCardViaOcr(ocrSource, currentUser);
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
    if (
      !formIdImage &&
      !formIdImageKey &&
      !editingDoc?.idCardFrontData &&
      !editingDoc?.idCardFrontKey
    ) {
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
          idCardFrontKey: formIdImageKey,
          vehiclePhotoData: formVehicleImage,
          vehiclePhotoKey: formVehicleImageKey,
          ocrExtractedJson: formOcrJson,
          ocrConfidence: formOcrConfidence,
        },
        approvalStatus: formApprovalStatus,
        adminReviewNote: formNote,
        isActive: formApprovalStatus === 'approved',
        trialDays: editingDriver ? undefined : Math.max(1, Math.min(90, Number(formTrialDays) || SUBSCRIPTION_DEFAULT_TRIAL_DAYS)),
      });

      const toDelete = Array.from(removedR2KeysRef.current).filter(
        (k) => k !== res.docRecord.idCardFrontKey && k !== res.docRecord.vehiclePhotoKey
      );
      removedR2KeysRef.current.clear();
      toDelete.forEach((k) => {
        void deleteImageFromStorage(k);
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

  const renderApprovalStatusText = (drv: DriverRecord) => (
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
  );

  return (
    <div className="space-y-5">
      {/* Header & KPI Cards */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {isSupervisor ? 'السائقون الذين أضفتهم' : 'إدارة واعتماد السائقين والمركبات'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isSupervisor
                ? 'تعرض هذه القائمة أصحاب الباصات والسائقين المرتبطين بحسابك أو المسجّلين عبر رابط الدعوة الخاص بك فقط.'
                : 'مراجعة طلبات الانضمام، تتبّع إضافات المشرفين بشكل هرمي، فحص البطاقات الشخصية ونتائج OCR، ومنح أكواد العمل.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadDrivers}
              disabled={loading}
              aria-label="تحديث القائمة"
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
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
        </div>

        {/* Supervisor & Admin Referral Link Card */}
        <div className="rounded-2xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/50 dark:bg-teal-950/20 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex items-start gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-teal-700/10 dark:bg-teal-500/20 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Link2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-teal-950 dark:text-teal-100">
                رابط الدعوة الخاص بك لإضافة السائقين
              </div>
              <div
                className="mt-0.5 text-[11px] font-mono-tabular text-teal-800 dark:text-teal-300 truncate max-w-full sm:max-w-lg"
                dir="ltr"
              >
                {referralUrl}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCopyReferralLink}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 px-3.5 py-2 text-xs font-bold text-teal-800 dark:text-teal-200 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 whitespace-nowrap transition-colors"
          >
            {referralCopied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{referralCopied ? 'تم نسخ الرابط' : 'نسخ رابط الدعوة'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isSupervisor ? 'إجمالي إضافاتك' : 'إجمالي المسجلين'}
            </div>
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
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isSuperAdmin ? 'عدد المشرفين والمصادر' : 'استكمال / مرفوض'}
            </div>
            <div className="mt-1 text-xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
              {isSuperAdmin
                ? supervisorGroups.length.toLocaleString('en-US')
                : counts.needsWork.toLocaleString('en-US')}
            </div>
          </div>
        </div>

        {/* Role-aware Tabs */}
        {isSuperAdmin && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition-colors whitespace-nowrap ${
                activeTab === 'list'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Bus className="h-4 w-4" />
              <span>كل السائقين ({scopedDrivers.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('supervisors')}
              className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition-colors whitespace-nowrap ${
                activeTab === 'supervisors'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Users className="h-4 w-4" />
              <span>المشرفون وإضافاتهم ({supervisorGroups.length})</span>
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {pendingDriverSyncCount > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0" />
            <span>
              يوجد <strong>{pendingDriverSyncCount}</strong> طلب/تحديث سائق محفوظ محلياً وبانتظار المزامنة مع السحابة.
            </span>
          </div>
          <span className="font-mono-tabular font-extrabold text-[11px] bg-amber-200/70 dark:bg-amber-900/60 px-2 py-0.5 rounded-lg">
            {pendingDriverSyncCount} قيد المزامنة
          </span>
        </div>
      )}
      {isSupervisor && (!moderatorRecord || moderatorRecord.status !== 'active') && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            تنبيه الصلاحيات: سجل الإشراف الخاص بك في مجموعة المشرفين غير مكتمل أو غير نشط حالياً. يمكنك عرض السائقين المرتبطين برقمك، ويرجى مراجعة المسؤول الأعلى لتفعيل صلاحيات الاعتماد الكاملة.
          </span>
        </div>
      )}
      {isSuperAdmin && !loading && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-3.5 text-xs text-slate-700 dark:text-slate-300 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <span>أداة ربط السائقين بالمشرفين (للمسؤول الأعلى)</span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
              <span>
                بدون <code>addedByUid</code>:{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {attributionDiagnostics.missingAddedByUidCount}
                </strong>
              </span>
              <span>
                غير مطابق لأي مشرف:{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {attributionDiagnostics.unmatchedSupervisorCount}
                </strong>
              </span>
              <span>
                تسجيل ذاتي (<code>addedByUid = uid</code>):{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {attributionDiagnostics.selfRegisteredCount}
                </strong>
              </span>
              <span>
                مرتبط بمشرف دون <code>addedByPhone</code>:{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {attributionDiagnostics.missingAddedByPhoneCount}
                </strong>
              </span>
              <span>
                بدون <code>subscriptionStatus</code>:{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {attributionDiagnostics.legacyNoSubStatusCount}
                </strong>
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {attributionDiagnostics.unlinkedDrivers.length > 0 && (
              <button
                type="button"
                onClick={() => openLinkSupervisorModal(attributionDiagnostics.unlinkedDrivers)}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>ربط الكل بمشرف ({attributionDiagnostics.unlinkedDrivers.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('list');
                setFilterStatus('all');
                setFilterSubscription('all');
                setFilterSupervisorKey((prev) => (prev === 'unlinked' ? 'all' : 'unlinked'));
              }}
              className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                filterSupervisorKey === 'unlinked'
                  ? 'bg-slate-900 text-white'
                  : 'border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30'
              }`}
            >
              {filterSupervisorKey === 'unlinked'
                ? 'عرض كل السائقين'
                : `عرض غير المربوطين بمشرف (${attributionDiagnostics.unlinkedDrivers.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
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
        </div>

        {/* Quick Subscription Status Filters */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-1">
            <CreditCard className="h-3.5 w-3.5" />
            <span>حالة الاشتراك:</span>
          </span>
          {(
            [
              ['all', 'الكل'],
              ['trial', 'تجريبي'],
              ['active', 'رسمي نشط'],
              ['reminder_due', 'مستحق خلال 3 أيام'],
              ['expired_or_suspended', 'منتهي / موقوف'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterSubscription(key)}
              className={`min-h-[38px] rounded-xl px-3 py-1 text-[11px] font-bold transition-colors whitespace-nowrap ${
                filterSubscription === key
                  ? key === 'expired_or_suspended'
                    ? 'bg-rose-700 text-white'
                    : key === 'reminder_due'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            {isSuperAdmin && activeTab === 'list' && (
              <select
                value={filterSupervisorKey}
                onChange={(e) => setFilterSupervisorKey(e.target.value)}
                aria-label="تصفية حسب المشرف"
                className="min-h-[44px] flex-1 sm:flex-initial rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
              >
                <option value="all">كل المشرفين والمصادر</option>
                {attributionDiagnostics.unlinkedDrivers.length > 0 && (
                  <option value="unlinked">
                    سائقون غير مربوطين بمشرف ({attributionDiagnostics.unlinkedDrivers.length})
                  </option>
                )}
                {supervisorGroups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.name} ({g.totalCount})
                  </option>
                ))}
              </select>
            )}

            <div className="relative flex-1 sm:w-64">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث بالاسم، الكود، الهاتف، اللوحة..."
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-8 pl-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>

            {activeTab === 'list' && (
              <div className="hidden md:flex items-center rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`min-h-[38px] rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                    viewMode === 'table'
                      ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  جدول
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  className={`min-h-[38px] rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                    viewMode === 'cards'
                      ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  بطاقات
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Content Body */}
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>جاري تحميل ملفات السائقين...</span>
          </div>
        ) : isSuperAdmin && activeTab === 'supervisors' ? (
          /* Hierarchical Accordion Cards for Super Admin */
          filteredSupervisorGroups.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
              لا توجد مجموعات مشرفين مطابقة للتصفية الحالية.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSupervisorGroups.map((group) => {
                const isExpanded = Boolean(expandedSupervisorKeys[group.key]);
                const roleLabel =
                  group.role === 'admin'
                    ? 'مسؤول النظام'
                    : group.role === 'supervisor'
                    ? 'مشرف'
                    : group.role === 'self'
                    ? 'رابط التطبيق'
                    : 'أرشيف سابق';
                return (
                  <div
                    key={group.key}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50/40 dark:bg-slate-900/60"
                  >
                    <div className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors">
                      <button
                        type="button"
                        onClick={() => toggleSupervisorExpand(group.key)}
                        aria-expanded={isExpanded}
                        className="flex-1 min-w-[240px] flex flex-wrap items-center justify-between gap-3 text-right"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-10 w-10 rounded-xl bg-teal-700/10 dark:bg-teal-500/20 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
                            <Users className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                                {group.name}
                              </span>
                              <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
                                · {roleLabel}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span>
                                الإجمالي: <strong className="font-mono-tabular text-slate-800 dark:text-slate-200">{group.totalCount}</strong>
                              </span>
                              <span>
                                معتمدون: <strong className="font-mono-tabular text-emerald-700 dark:text-emerald-400">{group.approvedCount}</strong>
                              </span>
                              <span>
                                بانتظار المراجعة: <strong className="font-mono-tabular text-amber-700 dark:text-amber-300">{group.pendingCount}</strong>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold text-teal-800 dark:text-teal-300">
                            {isExpanded ? 'إخفاء القائمة' : 'عرض السائقين'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 text-teal-800 dark:text-teal-300" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                          )}
                        </div>
                      </button>

                      {group.drivers.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openLinkSupervisorModal(group.drivers)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors shrink-0"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          <span>نقل المجموعة لمشرف ({group.drivers.length})</span>
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                        <table className="w-full text-right text-xs min-w-[760px]">
                          <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="px-4 py-2.5 font-bold">السائق</th>
                              <th className="px-3 py-2.5 font-bold">الهاتف</th>
                              <th className="px-3 py-2.5 font-bold">المركبة واللوحة</th>
                              <th className="px-3 py-2.5 font-bold">خط السير</th>
                              <th className="px-3 py-2.5 font-bold">الحالة</th>
                              <th className="px-3 py-2.5 font-bold">الاشتراك</th>
                              <th className="px-3 py-2.5 font-bold">تاريخ الإضافة</th>
                              <th className="px-4 py-2.5 font-bold text-left">إجراء</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {group.drivers.map((drv) => (
                              <tr
                                key={drv.id}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                              >
                                <td className="px-4 py-3">
                                  <div className="font-bold text-slate-900 dark:text-white">
                                    {drv.fullName}
                                  </div>
                                  <div className="text-[11px] font-mono-tabular text-teal-700 dark:text-teal-400">
                                    {drv.driverCode}
                                  </div>
                                </td>
                                <td className="px-3 py-3 font-mono-tabular text-slate-700 dark:text-slate-300" dir="ltr">
                                  {drv.phone}
                                </td>
                                <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                                  <div className="font-semibold">
                                    {VEHICLE_TYPE_LABELS[drv.vehicleType]}
                                  </div>
                                  <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                                    {drv.plateNumber}
                                  </div>
                                </td>
                                <td className="px-3 py-3 text-slate-600 dark:text-slate-300 max-w-[180px] truncate" title={drv.routeSummary}>
                                  {drv.routeSummary}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                  {renderApprovalStatusText(drv)}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                  {renderSubscriptionBadge(drv)}
                                </td>
                                <td className="px-3 py-3 font-mono-tabular text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {formatDriverAddedDateAr(drv)}
                                </td>
                                <td className="px-4 py-3 text-left whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openLinkSupervisorModal(drv)}
                                      className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-teal-300 dark:border-teal-700 px-2.5 py-1.5 text-[11px] font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors"
                                    >
                                      <Link2 className="h-3.5 w-3.5" />
                                      <span>ربط بمشرف</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenInspect(drv)}
                                      className="min-h-[38px] inline-flex items-center gap-1 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-1.5 text-[11px] font-bold transition-colors"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                      <span>فحص</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredDrivers.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
            {isSupervisor
              ? 'لم تقم بإضافة أي سائق بعد. يمكنك الإضافة مباشرة أو مشاركة رابط الدعوة الخاص بك أعلاه.'
              : 'لا توجد طلبات أو سائقون مطابقون للتصفية الحالية.'}
          </div>
        ) : (
          <>
            {/* Desktop Table View with 'أُضيف بواسطة' column */}
            {viewMode === 'table' && (
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-right text-xs min-w-[820px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-3 font-bold">السائق</th>
                      <th className="px-3 py-3 font-bold">الهاتف والمنطقة</th>
                      <th className="px-3 py-3 font-bold">المركبة واللوحة</th>
                      <th className="px-3 py-3 font-bold">خط السير</th>
                      <th className="px-3 py-3 font-bold">أُضيف بواسطة</th>
                      <th className="px-3 py-3 font-bold">الاشتراك</th>
                      <th className="px-3 py-3 font-bold">تاريخ الإضافة</th>
                      <th className="px-3 py-3 font-bold">الحالة</th>
                      <th className="px-4 py-3 font-bold text-left">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {filteredDrivers.map((drv) => {
                      const effSub = computeEffectiveSubscription(drv);
                      const waReminder = buildDriverReminderWhatsAppUrl(drv, effSub);
                      return (
                        <tr
                          key={drv.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="px-4 py-3">
                            <div className="font-extrabold text-slate-900 dark:text-white">
                              {drv.fullName}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-teal-800 dark:text-teal-300">
                              {drv.driverCode}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-mono-tabular text-slate-800 dark:text-slate-200" dir="ltr">
                              {drv.phone}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {drv.areaName}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-bold text-slate-800 dark:text-slate-200">
                              {VEHICLE_TYPE_LABELS[drv.vehicleType]}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                              {drv.plateNumber} ({drv.seatCapacity} مقعد)
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-600 dark:text-slate-300 max-w-[170px] truncate" title={drv.routeSummary}>
                            {drv.routeSummary}
                          </td>
                          <td className="px-3 py-3 text-slate-700 dark:text-slate-300 font-semibold whitespace-nowrap">
                            {getDriverAttributionLabel(drv, userNamesByUid)}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {renderSubscriptionBadge(drv)}
                          </td>
                          <td className="px-3 py-3 font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatDriverAddedDateAr(drv)}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            {renderApprovalStatusText(drv)}
                          </td>
                          <td className="px-4 py-3 text-left whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {waReminder && (effSub.isReminderDue || effSub.isExpired || effSub.isSuspended) && (
                                <a
                                  href={waReminder}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => void handleReminderWhatsAppClick(drv)}
                                  title="تذكير واتساب مجاني"
                                  className="min-h-[38px] inline-flex items-center justify-center rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1.5 text-[11px] font-bold transition-colors"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" />
                                </a>
                              )}
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openLinkSupervisorModal(drv)}
                                  title="ربط أو نقل إلى مشرف"
                                  className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-teal-300 dark:border-teal-700 px-2.5 py-1.5 text-[11px] font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 transition-colors"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  <span>ربط بمشرف</span>
                                </button>
                              )}
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => openCreateModal(drv)}
                                  className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                >
                                  تعديل
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenInspect(drv)}
                                className="min-h-[38px] inline-flex items-center gap-1 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-3 py-1.5 text-[11px] font-bold transition-colors"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>فحص واعتماد</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Cards View (always shown on mobile, or when selected on desktop) */}
            <div className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 ${viewMode === 'table' ? 'md:hidden' : ''}`}>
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

                      {renderApprovalStatusText(drv)}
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
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                        <span>
                          أُضيف بواسطة:{' '}
                          <strong className="text-slate-700 dark:text-slate-200">
                            {getDriverAttributionLabel(drv, userNamesByUid)}
                          </strong>
                        </span>
                        <span className="font-mono-tabular">{formatDriverAddedDateAr(drv)}</span>
                      </div>
                      <div className="pt-1 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between gap-2">
                        {renderSubscriptionBadge(drv)}
                        {canManageDriverSubscription(currentUser, drv) && (
                          <button
                            type="button"
                            onClick={() =>
                              openSubscriptionModal(
                                drv,
                                computeEffectiveSubscription(drv).isTrial ? 'activate' : 'renew'
                              )
                            }
                            className="min-h-[36px] rounded-lg border border-teal-300 dark:border-teal-700 px-2.5 py-1 text-[11px] font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 whitespace-nowrap"
                          >
                            {computeEffectiveSubscription(drv).isTrial ? 'تحويل لرسمي' : 'تجديد'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      الحالة: <strong className="text-slate-700 dark:text-slate-200">{DRIVER_AVAILABILITY_LABELS[drv.availabilityStatus]}</strong>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => openLinkSupervisorModal(drv)}
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-teal-300 dark:border-teal-700 px-3 py-1.5 text-xs font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 whitespace-nowrap transition-colors"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          <span>ربط بمشرف</span>
                        </button>
                      )}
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
          </>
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
                  <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1">
                    <div>
                      أُضيف بواسطة:{' '}
                      <strong>{getDriverAttributionLabel(inspectedDriver, userNamesByUid)}</strong> ·
                      تاريخ الإضافة: <strong className="font-mono-tabular">{formatDriverAddedDateAr(inspectedDriver)}</strong>
                    </div>
                    {inspectedDriver.addedByUid &&
                      inspectedDriver.addedByUid !== inspectedDriver.uid && (
                        <div>
                          هاتف المشرف المُضيف:{' '}
                          <strong dir="ltr" className="font-mono-tabular">
                            {inspectedDriver.addedByPhone ||
                              userPhonesByUid[inspectedDriver.addedByUid] ||
                              'غير مسجل'}
                          </strong>
                        </div>
                      )}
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
            {inspectedDoc &&
              (inspectedDoc.idCardFrontData ||
                inspectedDoc.idCardFrontKey ||
                inspectedDoc.vehiclePhotoData ||
                inspectedDoc.vehiclePhotoKey) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(inspectedDoc.idCardFrontData || inspectedDoc.idCardFrontKey) && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold text-slate-500">
                        صورة الهوية المرفقة
                      </div>
                      {mediaPolicy.allowDownload ? (
                        <button
                          type="button"
                          disabled={downloadingPhotoKey === 'id'}
                          onClick={async () => {
                            setDownloadingPhotoKey('id');
                            try {
                              await triggerProtectedMediaDownload({
                                r2Key: inspectedDoc.idCardFrontKey,
                                legacySrc: inspectedDoc.idCardFrontData,
                                filename: `driver-id-${inspectedDriver.driverCode}.webp`,
                              });
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : MEDIA_DOWNLOAD_DISABLED_MSG_AR
                              );
                            } finally {
                              setDownloadingPhotoKey(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          {downloadingPhotoKey === 'id' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          <span>تنزيل</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          {MEDIA_DOWNLOAD_DISABLED_MSG_AR}
                        </span>
                      )}
                    </div>
                    <SecureMediaImage
                      legacySrc={inspectedDoc.idCardFrontData}
                      r2Key={inspectedDoc.idCardFrontKey}
                      alt="الهوية"
                      className="w-full h-48 object-contain rounded-lg bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                )}
                {(inspectedDoc.vehiclePhotoData || inspectedDoc.vehiclePhotoKey) && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold text-slate-500">
                        صورة المركبة المرفقة
                      </div>
                      {mediaPolicy.allowDownload ? (
                        <button
                          type="button"
                          disabled={downloadingPhotoKey === 'vehicle'}
                          onClick={async () => {
                            setDownloadingPhotoKey('vehicle');
                            try {
                              await triggerProtectedMediaDownload({
                                r2Key: inspectedDoc.vehiclePhotoKey,
                                legacySrc: inspectedDoc.vehiclePhotoData,
                                filename: `driver-vehicle-${inspectedDriver.driverCode}.webp`,
                              });
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : MEDIA_DOWNLOAD_DISABLED_MSG_AR
                              );
                            } finally {
                              setDownloadingPhotoKey(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          {downloadingPhotoKey === 'vehicle' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          <span>تنزيل</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          {MEDIA_DOWNLOAD_DISABLED_MSG_AR}
                        </span>
                      )}
                    </div>
                    <SecureMediaImage
                      legacySrc={inspectedDoc.vehiclePhotoData}
                      r2Key={inspectedDoc.vehiclePhotoKey}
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

                <div className="flex flex-wrap items-center gap-2">
                  {isSuperAdmin && (
                    <button
                      type="button"
                      disabled={reviewing || !isOnline}
                      onClick={() => openLinkSupervisorModal(inspectedDriver)}
                      className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-teal-400 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      <span>ربط بمشرف</span>
                    </button>
                  )}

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

            {/* Subscription Control Section inside Inspect Modal */}
            {(() => {
              const eff = computeEffectiveSubscription(inspectedDriver);
              const canEditSub = canManageDriverSubscription(currentUser, inspectedDriver);
              const waUrl = buildDriverReminderWhatsAppUrl(inspectedDriver, eff);
              const curLabel = formatSubscriptionCurrencyAr(eff.currency);
              return (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                      <span>إدارة الاشتراك الشهري والظهور على الخريطة</span>
                    </div>
                    {renderSubscriptionBadge(inspectedDriver)}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                      <div className="text-slate-500">الاشتراك الشهري</div>
                      <div className="mt-0.5 font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                        {eff.monthlyFeeAmount > 0
                          ? `${eff.monthlyFeeAmount.toLocaleString('en-US')} ${curLabel}`
                          : eff.isTrial
                          ? 'تجريبي'
                          : 'غير محدد'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                      <div className="text-slate-500">موعد الاستحقاق</div>
                      <div className="mt-0.5 font-bold font-mono-tabular text-slate-900 dark:text-white">
                        {formatSubscriptionDateAr(eff.dueAtIso)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                      <div className="text-slate-500">الظهور للركاب</div>
                      <div className={`mt-0.5 font-extrabold ${eff.isVisibleOnMap ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                        {eff.isVisibleOnMap ? 'ظاهر على الخريطة' : 'مخفي مؤقتاً'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                      <div className="text-slate-500">آخر سداد</div>
                      <div className="mt-0.5 font-bold font-mono-tabular text-slate-900 dark:text-white">
                        {formatSubscriptionDateAr(inspectedDriver.lastPaidAt)}
                      </div>
                    </div>
                  </div>

                  {canEditSub && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => openSubscriptionModal(inspectedDriver, 'activate')}
                        className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                      >
                        <CalendarClock className="h-3.5 w-3.5" />
                        <span>تحويل إلى رسمي وتحديد السعر</span>
                      </button>

                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => openSubscriptionModal(inspectedDriver, 'renew')}
                        className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>تأكيد السداد وتجديد الفترة</span>
                      </button>

                      {eff.isVisibleOnMap ? (
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => openSubscriptionModal(inspectedDriver, 'suspend')}
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-rose-400 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                          <span>إيقاف الظهور</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!isOnline || reviewing}
                          onClick={() => handleReactivateVisibility(inspectedDriver)}
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>إعادة تفعيل الظهور</span>
                        </button>
                      )}

                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => void handleReminderWhatsAppClick(inspectedDriver)}
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-400 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 px-3.5 py-2 text-xs font-bold"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>تذكير عبر واتساب (wa.me)</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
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
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="h-3 w-3" />
                    <span>مستثنى دائماً من قيود إيقاف رفع الصور</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                {/* Preview & Upload Controls */}
                <div className="md:col-span-5 space-y-2.5">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const f = e.dataTransfer?.files?.[0];
                      if (f) void handleModalIdFile(f);
                    }}
                    className="relative block rounded-xl border-2 border-dashed border-teal-600/40 hover:border-teal-600 dark:border-teal-500/40 dark:hover:border-teal-400 bg-slate-50 hover:bg-teal-50/20 dark:bg-slate-900 p-3 text-center transition-all shadow-sm overflow-hidden"
                  >
                    <input
                      id={adminIdFileInputId}
                      ref={adminIdFileInputRef}
                      type="file"
                      accept="image/*"
                      aria-label="رفع صورة البطاقة الشخصية للسائق"
                      disabled={Boolean(idUploadStatus && (idUploadStatus.phase === 'compressing' || idUploadStatus.phase === 'uploading'))}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleModalIdFile(f);
                      }}
                      className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"
                    />
                    {idUploadStatus && (idUploadStatus.phase === 'compressing' || idUploadStatus.phase === 'uploading') ? (
                      <div className="py-8 flex flex-col items-center gap-2 text-teal-800 dark:text-teal-300 pointer-events-none">
                        <Loader2 className="h-6 w-6 animate-spin" />
                        <span className="text-[11px] font-bold">{idUploadStatus.message}</span>
                        <div className="w-full max-w-[180px] h-1.5 rounded-full bg-teal-100 dark:bg-teal-900 overflow-hidden">
                          <div
                            className="h-full bg-teal-700 dark:bg-teal-400 transition-all duration-200"
                            style={{ width: `${Math.max(8, idUploadStatus.progress)}%` }}
                          />
                        </div>
                      </div>
                    ) : formIdImage || formIdImageKey ? (
                      <div className="pointer-events-none">
                        <SecureMediaImage
                          legacySrc={formIdImage}
                          r2Key={formIdImageKey}
                          alt="صورة البطاقة الشخصية للسائق"
                          className="w-full h-36 object-contain rounded-lg bg-slate-50 dark:bg-slate-950"
                        />
                        <div className="mt-2 text-xs font-bold text-teal-800 dark:text-teal-400">
                          اضغط لتغيير الصورة أو اسحب ملفاً جديداً
                        </div>
                      </div>
                    ) : (
                      <div className="py-5 flex flex-col items-center gap-1.5 text-slate-500 dark:text-slate-400 pointer-events-none">
                        <Camera className="h-7 w-7 text-teal-700 dark:text-teal-400" />
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-white">
                          ارفع أو التقط صورة واضحة للبطاقة الشخصية
                        </span>
                        <span className="text-[10px] text-slate-400">
                          اضغط هنا لاختيار ملف من الجهاز أو اسحب الصورة هنا
                        </span>
                        <span className="mt-1.5 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-teal-800 text-white px-3.5 py-2 text-xs font-bold shadow-sm">
                          <Upload className="h-3.5 w-3.5" />
                          <span>رفع صورة البطاقة *</span>
                        </span>
                      </div>
                    )}
                    {(formIdImage || formIdImageKey) &&
                      !(idUploadStatus && (idUploadStatus.phase === 'compressing' || idUploadStatus.phase === 'uploading')) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (formIdImageKey) removedR2KeysRef.current.add(formIdImageKey);
                            setFormIdImage('');
                            setFormIdImageKey('');
                            setFormIdOcrPreviewDataUrl('');
                            setIdUploadStatus(null);
                          }}
                          title="إزالة الصورة"
                          aria-label="إزالة صورة البطاقة"
                          className="absolute top-2 left-2 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full bg-rose-600 text-white shadow-md hover:bg-rose-700 transition-colors cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                  </div>

                  {idUploadStatus?.phase === 'done' && (formIdImage || formIdImageKey) && (
                    <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{idUploadStatus.message}</span>
                    </div>
                  )}

                  {idUploadStatus?.phase === 'error' && (
                    <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 text-[11px] text-rose-800 dark:text-rose-200 flex items-start justify-between gap-2">
                      <span className="whitespace-normal break-words leading-snug">{idUploadStatus.message}</span>
                      {lastIdFileRef.current && (
                        <button
                          type="button"
                          onClick={() => void handleModalIdFile(lastIdFileRef.current || undefined)}
                          className="inline-flex min-h-[34px] items-center gap-1 px-2.5 py-1 rounded-md bg-rose-700 text-white font-bold shrink-0"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>إعادة</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Direct Native Action Buttons: Gallery & Camera (overlay file inputs) */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="relative overflow-hidden min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-700/40 dark:border-teal-500/40 bg-white dark:bg-slate-900 px-3 py-2 text-[11px] font-bold text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors">
                      <input
                        type="file"
                        accept="image/*"
                        aria-label="اختيار صورة البطاقة من الجهاز"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handleModalIdFile(f);
                        }}
                        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                      />
                      <Upload className="h-3.5 w-3.5 pointer-events-none" />
                      <span className="pointer-events-none">اختيار من الجهاز</span>
                    </div>
                    <div className="relative overflow-hidden min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                      <input
                        id={adminIdCameraInputId}
                        ref={adminIdCameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        aria-label="التقاط صورة البطاقة بالكاميرا"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handleModalIdFile(f);
                        }}
                        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                      />
                      <Camera className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 pointer-events-none" />
                      <span className="pointer-events-none">التقاط بالكاميرا</span>
                    </div>
                  </div>

                  {/* Sample Card for instant testing */}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const sample = createSampleIdCardDataUrl(formFullName || 'صالح عبده قاسم');
                        if (formIdImageKey) removedR2KeysRef.current.add(formIdImageKey);
                        setFormIdImageKey('');
                        setFormIdOcrPreviewDataUrl('');
                        setIdUploadStatus(null);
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
                    disabled={(!formIdImage && !formIdImageKey && !formIdOcrPreviewDataUrl) || runningOcr || !isOnline}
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
                <div
                  title={!mediaPolicy.allowUpload ? MEDIA_UPLOAD_DISABLED_MSG_AR : undefined}
                  className={`relative overflow-hidden flex items-center justify-center gap-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-bold text-slate-900 dark:text-white transition-colors ${
                    mediaPolicy.allowUpload
                      ? 'hover:bg-slate-100 dark:hover:bg-slate-700'
                      : 'opacity-50 cursor-not-allowed'
                  }`}
                >
                  <input
                    id={adminVehicleFileInputId}
                    ref={adminVehicleFileInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="رفع صورة المركبة"
                    disabled={!mediaPolicy.allowUpload}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleModalVehicleFile(f);
                    }}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  />
                  {vehicleUploadStatus && (vehicleUploadStatus.phase === 'compressing' || vehicleUploadStatus.phase === 'uploading') ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700 pointer-events-none" />
                  ) : (
                    <Upload className="h-3.5 w-3.5 pointer-events-none" />
                  )}
                  <span className="pointer-events-none">
                    {vehicleUploadStatus && (vehicleUploadStatus.phase === 'compressing' || vehicleUploadStatus.phase === 'uploading')
                      ? vehicleUploadStatus.message
                      : formVehicleImage || formVehicleImageKey
                      ? 'تغيير صورة الباص'
                      : 'رفع صورة الباص'}
                  </span>
                </div>
                {!mediaPolicy.allowUpload && (
                  <p className="mt-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                    {MEDIA_UPLOAD_DISABLED_MSG_AR}
                  </p>
                )}
                {vehicleUploadStatus && (vehicleUploadStatus.phase === 'compressing' || vehicleUploadStatus.phase === 'uploading') && (
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-teal-700 dark:bg-teal-400 transition-all duration-200"
                      style={{ width: `${Math.max(8, vehicleUploadStatus.progress)}%` }}
                    />
                  </div>
                )}
                {vehicleUploadStatus?.phase === 'error' && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-300">
                    <span className="truncate">{vehicleUploadStatus.message}</span>
                    {lastVehicleFileRef.current && (
                      <button
                        type="button"
                        onClick={() => void handleModalVehicleFile(lastVehicleFileRef.current || undefined)}
                        className="font-bold underline shrink-0"
                      >
                        إعادة
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {(formVehicleImage || formVehicleImageKey) && (
              <div className="flex items-start gap-2">
                <SecureMediaImage
                  legacySrc={formVehicleImage}
                  r2Key={formVehicleImageKey}
                  alt="صورة المركبة"
                  className="h-24 w-40 rounded-xl border border-slate-200 dark:border-slate-700 object-cover"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (formVehicleImageKey) removedR2KeysRef.current.add(formVehicleImageKey);
                    setFormVehicleImage('');
                    setFormVehicleImageKey('');
                    setVehicleUploadStatus(null);
                  }}
                  title="إزالة صورة المركبة"
                  className="rounded-lg border border-rose-200 dark:border-rose-800 p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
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
              {!editingDriver && (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    مدة الفترة التجريبية (أيام)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={formTrialDays}
                    onChange={(e) => setFormTrialDays(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                  />
                </div>
              )}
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

      {/* Subscription Activate / Renew / Suspend Modal */}
      {subActionDriver && subActionMode && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
          onClick={closeSubscriptionModal}
        >
          <form
            onSubmit={handleSubmitSubscriptionModal}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl space-y-4 pb-safe"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-[11px] font-bold text-teal-800 dark:text-teal-400 font-mono-tabular">
                  {subActionDriver.fullName} · {subActionDriver.driverCode}
                </div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {subActionMode === 'activate'
                    ? 'تحويل إلى اشتراك رسمي وتحديد السعر'
                    : subActionMode === 'renew'
                    ? 'تأكيد السداد وتجديد الفترة'
                    : 'إيقاف ظهور الباص على الخريطة'}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeSubscriptionModal}
                aria-label="إغلاق"
                className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {subError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
                {subError}
              </div>
            )}

            {subActionMode !== 'suspend' ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      {subActionMode === 'activate' ? 'قيمة الاشتراك الشهري *' : 'المبلغ المدفوع *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={subFeeAmount}
                      onChange={(e) => setSubFeeAmount(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      العملة
                    </label>
                    <select
                      value={subCurrency}
                      onChange={(e) => setSubCurrency(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                    >
                      {CURRENCY_OPTIONS.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      مدة الدورة (أيام)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={366}
                      required
                      value={subCycleDays}
                      onChange={(e) => setSubCycleDays(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                    />
                  </div>
                  {subActionMode === 'activate' && (
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        التذكير قبل الانتهاء (أيام)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={subReminderDays}
                        onChange={(e) => setSubReminderDays(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-mono-tabular"
                      />
                    </div>
                  )}
                </div>

                {subActionMode === 'activate' && (
                  <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subRecordPayment}
                      onChange={(e) => setSubRecordPayment(e.target.checked)}
                      className="h-4 w-4 accent-teal-700"
                    />
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      تسجيل دفعة التفعيل الأولى فوراً في سجل الدفعات (subscription_payments)
                    </span>
                  </label>
                )}

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ملاحظة / مرجع السند (اختياري)
                  </label>
                  <input
                    type="text"
                    value={subNote}
                    onChange={(e) => setSubNote(e.target.value)}
                    placeholder="مثال: تحويل بنكي أو استلام نقدي..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <p className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200 leading-relaxed">
                  سيتم إخفاء الباص عن الركاب والخريطة مؤقتاً مع الاحتفاظ بكامل بيانات السائق وسجلاته وحقول التتبّع (addedByUid و addedAt) دون أي حذف.
                </p>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    سبب الإيقاف
                  </label>
                  <input
                    type="text"
                    required
                    value={subNote}
                    onChange={(e) => setSubNote(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={closeSubscriptionModal}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={subSaving}
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                  subActionMode === 'suspend'
                    ? 'bg-rose-700 hover:bg-rose-800'
                    : 'bg-teal-700 hover:bg-teal-800'
                }`}
              >
                {subSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {subActionMode === 'activate'
                    ? 'تفعيل الاشتراك الرسمي'
                    : subActionMode === 'renew'
                    ? 'تأكيد السداد والتجديد'
                    : 'تأكيد إيقاف الظهور'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin-only Safe Link Driver(s) to Supervisor Modal */}
      {isSuperAdmin && linkTargetDrivers.length > 0 && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
          onClick={() => !linkSaving && setLinkTargetDrivers([])}
        >
          <form
            onSubmit={handleConfirmLinkSupervisor}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs font-bold text-teal-800 dark:text-teal-400">
                  ربط {linkTargetDrivers.length === 1 ? 'سائق' : `${linkTargetDrivers.length} سائقين`} بمشرف (للمسؤول الأعلى فقط)
                </div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {linkTargetDrivers.length === 1
                    ? `${linkTargetDrivers[0].fullName} (${linkTargetDrivers[0].driverCode})`
                    : `ربط جماعي لـ ${linkTargetDrivers.length} سائقين`}
                </h3>
              </div>
              <button
                type="button"
                disabled={linkSaving}
                onClick={() => setLinkTargetDrivers([])}
                aria-label="إغلاق"
                className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {linkError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
                {linkError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 text-slate-600 dark:text-slate-300">
                {linkTargetDrivers.length === 1 ? (
                  <>
                    الارتباط الحالي:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {getDriverAttributionLabel(linkTargetDrivers[0], userNamesByUid)}
                    </strong>
                  </>
                ) : (
                  <>
                    سيتم ربط{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {linkTargetDrivers.length}
                    </strong>{' '}
                    سائقاً (مثل: {linkTargetDrivers.slice(0, 3).map((d) => d.fullName).join('، ')}
                    {linkTargetDrivers.length > 3 ? ' ...' : ''})
                  </>
                )}
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  سيتم تحديث حقول التتبّع (addedByUid و addedByName و addedByPhone) وتوثيق كل تعديل في سجل التدقيق (audit_logs) مع الحفاظ التام على حالة السائق واشتراكه وسجلاته.
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  اختر المشرف أو المسؤول المضيف
                </label>
                <select
                  value={linkSupervisorUid}
                  onChange={(e) => setLinkSupervisorUid(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white font-bold"
                >
                  <option value="">-- اختر مشرفاً من القائمة --</option>
                  {supervisorCandidates.map((cand) => (
                    <option key={cand.uid} value={cand.uid}>
                      {cand.fullName} ({cand.role === 'admin' ? 'مسؤول' : 'مشرف'}
                      {cand.phone ? ` · ${cand.phone}` : ''})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  أو أدخل معرّف المشرف (UID) مباشرة (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={linkCustomUid}
                  onChange={(e) => setLinkCustomUid(e.target.value)}
                  placeholder="G8FzQfGG1Wf30x6Y4R2OoHchSKN2"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono-tabular text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={linkSaving}
                onClick={() => setLinkTargetDrivers([])}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={linkSaving || (!linkSupervisorUid.trim() && !linkCustomUid.trim()) || !isOnline}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-5 py-2 text-xs font-bold disabled:opacity-50"
              >
                {linkSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>تأكيد الربط الآمن</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
