import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { sanitizePhoneDigits } from '../lib/sanitize';
import { upsertCachedDriver } from '../lib/offlineDb';
import type {
  DriverAddedByRole,
  DriverRecord,
  DriverSubscriptionStatus,
  SubscriptionPaymentRecord,
  SubscriptionPaymentType,
  UserProfile,
} from '../types';
import { normalizePhoneNumber, sanitizeString, writeAuditLog } from './userService';

export const SUBSCRIPTION_DEFAULT_TRIAL_DAYS = 7;
export const SUBSCRIPTION_DEFAULT_CYCLE_DAYS = 30;
export const SUBSCRIPTION_DEFAULT_REMINDER_DAYS = 3;
export const SUBSCRIPTION_DEFAULT_CURRENCY = 'YER';
export const DAY_MS = 24 * 60 * 60 * 1000;

export const CURRENCY_OPTIONS = [
  { code: 'YER', label: 'ريال يمني (YER)' },
  { code: 'SAR', label: 'ريال سعودي (SAR)' },
  { code: 'USD', label: 'دولار أمريكي (USD)' },
] as const;

export function formatSubscriptionCurrencyAr(code?: string): string {
  const clean = (code || SUBSCRIPTION_DEFAULT_CURRENCY).toUpperCase();
  if (clean === 'YER') return 'ر.ي';
  if (clean === 'SAR') return 'ر.س';
  if (clean === 'USD') return '$';
  return clean;
}

export function formatSubscriptionDateAr(iso?: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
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

export function addDaysIso(baseMs: number, days: number): string {
  const safeDays = Math.max(1, Math.min(366, Math.trunc(Number(days) || SUBSCRIPTION_DEFAULT_CYCLE_DAYS)));
  return new Date(baseMs + safeDays * DAY_MS).toISOString();
}

export function buildInitialTrialSubscription(
  trialDays = SUBSCRIPTION_DEFAULT_TRIAL_DAYS,
  nowMs = Date.now(),
  currency = SUBSCRIPTION_DEFAULT_CURRENCY
): Pick<
  DriverRecord,
  | 'subscriptionStatus'
  | 'isVisibleOnMap'
  | 'bookingEnabled'
  | 'trialStartAt'
  | 'trialEndAt'
  | 'monthlyFeeAmount'
  | 'currency'
  | 'billingCycleDays'
  | 'nextDueAt'
  | 'reminderDaysBefore'
> {
  const safeDays = Math.max(1, Math.min(90, Math.trunc(Number(trialDays) || SUBSCRIPTION_DEFAULT_TRIAL_DAYS)));
  const startIso = new Date(nowMs).toISOString();
  const endIso = addDaysIso(nowMs, safeDays);
  return {
    subscriptionStatus: 'trial',
    isVisibleOnMap: true,
    bookingEnabled: true,
    trialStartAt: startIso,
    trialEndAt: endIso,
    monthlyFeeAmount: 0,
    currency: sanitizeString(currency || SUBSCRIPTION_DEFAULT_CURRENCY, 12).toUpperCase(),
    billingCycleDays: SUBSCRIPTION_DEFAULT_CYCLE_DAYS,
    nextDueAt: endIso,
    reminderDaysBefore: SUBSCRIPTION_DEFAULT_REMINDER_DAYS,
  };
}

export function preserveExistingSubscriptionFields(
  driver?: DriverRecord | null
): Partial<DriverRecord> {
  if (!driver) return {};
  const fields: Partial<DriverRecord> = {};
  const keys: (keyof DriverRecord)[] = [
    'subscriptionStatus',
    'isVisibleOnMap',
    'bookingEnabled',
    'trialStartAt',
    'trialEndAt',
    'monthlyFeeAmount',
    'currency',
    'billingCycleDays',
    'currentPeriodStartAt',
    'currentPeriodEndAt',
    'nextDueAt',
    'reminderDaysBefore',
    'reminderSentAt',
    'lastPaidAt',
    'lastPaidAmount',
    'lastPaidByUid',
    'lastPaidByRole',
    'convertedToOfficialAt',
    'convertedByUid',
    'suspendedAt',
    'suspendedByUid',
    'suspensionReason',
  ];
  for (const key of keys) {
    if (driver[key] !== undefined) {
      (fields as Record<string, unknown>)[key] = driver[key];
    }
  }
  return fields;
}

export interface EffectiveSubscriptionState {
  status: DriverSubscriptionStatus;
  rawStatus: DriverSubscriptionStatus | 'legacy';
  isVisibleOnMap: boolean;
  bookingEnabled: boolean;
  dueAtIso: string;
  dueAtMs: number;
  daysRemaining: number | null;
  reminderDaysBefore: number;
  isReminderDue: boolean;
  isExpired: boolean;
  isSuspended: boolean;
  isTrial: boolean;
  isLegacyUnlimited: boolean;
  monthlyFeeAmount: number;
  currency: string;
  billingCycleDays: number;
  periodStartIso: string;
  periodEndIso: string;
}

export function computeEffectiveSubscription(
  driver: DriverRecord,
  nowMs = Date.now()
): EffectiveSubscriptionState {
  const reminderDaysBefore =
    typeof driver.reminderDaysBefore === 'number' && Number.isFinite(driver.reminderDaysBefore)
      ? Math.max(0, Math.min(30, Math.trunc(driver.reminderDaysBefore)))
      : SUBSCRIPTION_DEFAULT_REMINDER_DAYS;
  const currency = (driver.currency || SUBSCRIPTION_DEFAULT_CURRENCY).toUpperCase();
  const billingCycleDays =
    typeof driver.billingCycleDays === 'number' && driver.billingCycleDays > 0
      ? Math.trunc(driver.billingCycleDays)
      : SUBSCRIPTION_DEFAULT_CYCLE_DAYS;
  const monthlyFeeAmount =
    typeof driver.monthlyFeeAmount === 'number' && Number.isFinite(driver.monthlyFeeAmount)
      ? Math.max(0, driver.monthlyFeeAmount)
      : 0;

  // Backward compatibility: legacy driver documents created before subscriptions stay visible until configured.
  if (!driver.subscriptionStatus) {
    const explicitlyHidden = driver.isVisibleOnMap === false || driver.bookingEnabled === false;
    return {
      status: explicitlyHidden ? 'suspended' : 'active',
      rawStatus: 'legacy',
      isVisibleOnMap: !explicitlyHidden,
      bookingEnabled: !explicitlyHidden,
      dueAtIso: '',
      dueAtMs: 0,
      daysRemaining: null,
      reminderDaysBefore,
      isReminderDue: false,
      isExpired: false,
      isSuspended: explicitlyHidden,
      isTrial: false,
      isLegacyUnlimited: true,
      monthlyFeeAmount,
      currency,
      billingCycleDays,
      periodStartIso: '',
      periodEndIso: '',
    };
  }

  const rawStatus = driver.subscriptionStatus;
  const isTrial = rawStatus === 'trial';
  const periodStartIso = isTrial
    ? driver.trialStartAt || ''
    : driver.currentPeriodStartAt || driver.trialStartAt || '';
  const periodEndIso = isTrial
    ? driver.trialEndAt || driver.nextDueAt || ''
    : driver.currentPeriodEndAt || driver.nextDueAt || driver.trialEndAt || '';
  const dueAtIso = driver.nextDueAt || periodEndIso || '';
  const dueAtMs = dueAtIso ? Date.parse(dueAtIso) : 0;
  const hasDueDate = Number.isFinite(dueAtMs) && dueAtMs > 0;
  const daysRemaining = hasDueDate ? Math.ceil((dueAtMs - nowMs) / DAY_MS) : null;

  if (rawStatus === 'suspended') {
    return {
      status: 'suspended',
      rawStatus,
      isVisibleOnMap: false,
      bookingEnabled: false,
      dueAtIso,
      dueAtMs: hasDueDate ? dueAtMs : 0,
      daysRemaining,
      reminderDaysBefore,
      isReminderDue: false,
      isExpired: false,
      isSuspended: true,
      isTrial: false,
      isLegacyUnlimited: false,
      monthlyFeeAmount,
      currency,
      billingCycleDays,
      periodStartIso,
      periodEndIso,
    };
  }

  if (rawStatus === 'expired' || (hasDueDate && nowMs >= dueAtMs)) {
    return {
      status: 'expired',
      rawStatus,
      isVisibleOnMap: false,
      bookingEnabled: false,
      dueAtIso,
      dueAtMs: hasDueDate ? dueAtMs : 0,
      daysRemaining: hasDueDate ? Math.min(0, daysRemaining ?? 0) : 0,
      reminderDaysBefore,
      isReminderDue: false,
      isExpired: true,
      isSuspended: false,
      isTrial,
      isLegacyUnlimited: false,
      monthlyFeeAmount,
      currency,
      billingCycleDays,
      periodStartIso,
      periodEndIso,
    };
  }

  const explicitlyHidden = driver.isVisibleOnMap === false || driver.bookingEnabled === false;
  if (explicitlyHidden) {
    return {
      status: 'suspended',
      rawStatus,
      isVisibleOnMap: false,
      bookingEnabled: false,
      dueAtIso,
      dueAtMs: hasDueDate ? dueAtMs : 0,
      daysRemaining,
      reminderDaysBefore,
      isReminderDue: false,
      isExpired: false,
      isSuspended: true,
      isTrial,
      isLegacyUnlimited: false,
      monthlyFeeAmount,
      currency,
      billingCycleDays,
      periodStartIso,
      periodEndIso,
    };
  }

  const isReminderDue =
    hasDueDate && daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= reminderDaysBefore;

  return {
    status: isReminderDue ? 'reminder_due' : rawStatus === 'reminder_due' ? 'reminder_due' : isTrial ? 'trial' : 'active',
    rawStatus,
    isVisibleOnMap: true,
    bookingEnabled: true,
    dueAtIso,
    dueAtMs: hasDueDate ? dueAtMs : 0,
    daysRemaining,
    reminderDaysBefore,
    isReminderDue: isReminderDue || rawStatus === 'reminder_due',
    isExpired: false,
    isSuspended: false,
    isTrial,
    isLegacyUnlimited: false,
    monthlyFeeAmount,
    currency,
    billingCycleDays,
    periodStartIso,
    periodEndIso,
  };
}

export function isDriverPubliclyVisible(driver: DriverRecord, nowMs = Date.now()): boolean {
  if (driver.approvalStatus !== 'approved' || !driver.isActive) return false;
  const eff = computeEffectiveSubscription(driver, nowMs);
  return eff.isVisibleOnMap && eff.bookingEnabled;
}

export function canManageDriverSubscription(
  actor: Pick<UserProfile, 'uid' | 'role'>,
  driver: Pick<DriverRecord, 'addedByUid'>
): boolean {
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'moderator' && driver.addedByUid && driver.addedByUid === actor.uid) {
    return true;
  }
  return false;
}

export function formatWhatsAppPhoneDigits(rawPhone: string | undefined): string {
  if (!rawPhone) return '';
  const normalized = normalizePhoneNumber(rawPhone);
  const digits = sanitizePhoneDigits(normalized || rawPhone);
  if (!digits || digits.length < 7) return '';
  return digits;
}

export function buildWhatsAppUrl(rawPhone: string | undefined, message: string): string {
  const digits = formatWhatsAppPhoneDigits(rawPhone);
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function buildDriverReminderWhatsAppUrl(
  driver: DriverRecord,
  effective: EffectiveSubscriptionState
): string {
  const phone = driver.whatsappPhone || driver.phone;
  const cur = formatSubscriptionCurrencyAr(effective.currency);
  const feeText =
    effective.monthlyFeeAmount > 0
      ? `${effective.monthlyFeeAmount.toLocaleString('en-US')} ${cur}`
      : 'بحسب الاتفاق الشهري';
  const dueText = formatSubscriptionDateAr(effective.dueAtIso);
  const message =
    effective.isExpired || effective.isSuspended
      ? `مرحباً ${driver.fullName}، تم إيقاف ظهور الباص (${driver.driverCode}) مؤقتاً في منصة على وين لانتهاء مدة الاشتراك بتاريخ ${dueText}. المبلغ المستحق للتجديد: ${feeText}. يرجى التواصل لتجديد الاشتراك وإعادة الظهور على الخريطة.`
      : `مرحباً ${driver.fullName}، تذكير ودي من منصة على وين: اقترب موعد تجديد اشتراك الباص (${driver.driverCode}) بتاريخ ${dueText} (المتبقي ${effective.daysRemaining ?? 0} يوم). المبلغ الشهري: ${feeText}.`;
  return buildWhatsAppUrl(phone, message);
}

export function buildSupportRenewalWhatsAppUrl(
  targetPhone: string | undefined,
  driver: DriverRecord,
  effective: EffectiveSubscriptionState
): string {
  const cur = formatSubscriptionCurrencyAr(effective.currency);
  const feeText =
    effective.monthlyFeeAmount > 0
      ? `${effective.monthlyFeeAmount.toLocaleString('en-US')} ${cur}`
      : 'يرجى تأكيد المبلغ الشهري';
  const message = `مرحباً إدارة منصة على وين، أرغب في تجديد اشتراك الباص (${driver.fullName} — كود: ${driver.driverCode} — اللوحة: ${driver.plateNumber}). المبلغ المستحق: ${feeText}.`;
  return buildWhatsAppUrl(targetPhone, message);
}

export interface RenewalWhatsAppContact {
  phoneDigits: string;
  source: 'supervisor' | 'support_fallback' | 'none';
  hasAssignedSupervisor: boolean;
  supervisorMissingPhone: boolean;
  supervisorName: string;
}

/**
 * Resolves the WhatsApp renewal recipient strictly prioritizing the supervisor who added
 * the driver (`driver.addedByPhone` stored on the driver document, or `users/{addedByUid}` when
 * viewed by a Super Admin), falling back to platform `supportPhone` only if unavailable.
 * Never queries restricted `users/{uid}` as a driver/passenger/moderator (prevents permission-denied).
 */
export async function resolveRenewalWhatsAppContact(options: {
  actor: Pick<UserProfile, 'uid' | 'role' | 'phone'>;
  driver: DriverRecord;
  supportPhone?: string;
}): Promise<RenewalWhatsAppContact> {
  const { actor, driver, supportPhone } = options;
  const hasAssignedSupervisor = Boolean(driver.addedByUid && driver.addedByUid !== driver.uid);
  const supervisorName = sanitizeString(driver.addedByName || '', 100) || 'المشرف المسؤول';

  let supervisorPhoneDigits = '';
  if (hasAssignedSupervisor) {
    supervisorPhoneDigits = formatWhatsAppPhoneDigits(driver.addedByPhone);

    if (!supervisorPhoneDigits && actor.uid === driver.addedByUid) {
      supervisorPhoneDigits = formatWhatsAppPhoneDigits(actor.phone);
    }

    if (
      !supervisorPhoneDigits &&
      actor.role === 'super_admin' &&
      driver.addedByUid &&
      navigator.onLine &&
      auth.currentUser
    ) {
      try {
        const supSnap = await getDoc(doc(db, 'users', driver.addedByUid));
        if (supSnap.exists()) {
          const supData = supSnap.data() as { phone?: string };
          supervisorPhoneDigits = formatWhatsAppPhoneDigits(supData.phone);
        }
      } catch {
        supervisorPhoneDigits = '';
      }
    }
  }

  if (supervisorPhoneDigits) {
    return {
      phoneDigits: supervisorPhoneDigits,
      source: 'supervisor',
      hasAssignedSupervisor,
      supervisorMissingPhone: false,
      supervisorName,
    };
  }

  const fallbackDigits = formatWhatsAppPhoneDigits(supportPhone);
  if (fallbackDigits) {
    return {
      phoneDigits: fallbackDigits,
      source: 'support_fallback',
      hasAssignedSupervisor,
      supervisorMissingPhone: hasAssignedSupervisor,
      supervisorName,
    };
  }

  return {
    phoneDigits: '',
    source: 'none',
    hasAssignedSupervisor,
    supervisorMissingPhone: hasAssignedSupervisor,
    supervisorName,
  };
}

export interface OfficialActivationParams {
  monthlyFeeAmount: number;
  currency: string;
  billingCycleDays: number;
  reminderDaysBefore?: number;
  recordInitialPayment: boolean;
  note?: string;
}

export function computeOfficialActivationUpdate(
  actor: Pick<UserProfile, 'uid' | 'role'>,
  params: OfficialActivationParams,
  nowMs = Date.now()
): {
  driverUpdate: Partial<DriverRecord>;
  periodStartAt: string;
  periodEndAt: string;
  cleanFee: number;
  cleanCycle: number;
  cleanCurrency: string;
} {
  const cleanFee = Math.round(Number(params.monthlyFeeAmount));
  if (!Number.isFinite(cleanFee) || cleanFee < 1 || cleanFee > 10000000) {
    throw new Error('يرجى إدخال قيمة اشتراك شهري صحيحة وموجبة.');
  }
  const cleanCycle = Math.max(
    1,
    Math.min(366, Math.trunc(Number(params.billingCycleDays) || SUBSCRIPTION_DEFAULT_CYCLE_DAYS))
  );
  const cleanReminder = Math.max(
    0,
    Math.min(30, Math.trunc(Number(params.reminderDaysBefore ?? SUBSCRIPTION_DEFAULT_REMINDER_DAYS)))
  );
  const cleanCurrency = sanitizeString(
    params.currency || SUBSCRIPTION_DEFAULT_CURRENCY,
    12
  ).toUpperCase();
  const actorRole: DriverAddedByRole = actor.role === 'super_admin' ? 'admin' : 'supervisor';
  const periodStartAt = new Date(nowMs).toISOString();
  const periodEndAt = addDaysIso(nowMs, cleanCycle);

  const driverUpdate: Partial<DriverRecord> = {
    subscriptionStatus: 'active',
    isVisibleOnMap: true,
    bookingEnabled: true,
    monthlyFeeAmount: cleanFee,
    currency: cleanCurrency,
    billingCycleDays: cleanCycle,
    currentPeriodStartAt: periodStartAt,
    currentPeriodEndAt: periodEndAt,
    nextDueAt: periodEndAt,
    reminderDaysBefore: cleanReminder,
    convertedToOfficialAt: periodStartAt,
    convertedByUid: actor.uid,
    suspendedAt: '',
    suspendedByUid: '',
    suspensionReason: '',
    ...(params.recordInitialPayment
      ? {
          lastPaidAt: periodStartAt,
          lastPaidAmount: cleanFee,
          lastPaidByUid: actor.uid,
          lastPaidByRole: actorRole,
        }
      : {}),
  };

  return { driverUpdate, periodStartAt, periodEndAt, cleanFee, cleanCycle, cleanCurrency };
}

export interface RenewalParams {
  amount: number;
  currency?: string;
  billingCycleDays?: number;
  note?: string;
}

export function computeRenewalUpdate(
  actor: Pick<UserProfile, 'uid' | 'role'>,
  driver: DriverRecord,
  params: RenewalParams,
  nowMs = Date.now()
): {
  driverUpdate: Partial<DriverRecord>;
  periodStartAt: string;
  periodEndAt: string;
  cleanAmount: number;
  cleanCycle: number;
  cleanCurrency: string;
} {
  const cleanAmount = Math.round(Number(params.amount));
  if (!Number.isFinite(cleanAmount) || cleanAmount < 1 || cleanAmount > 10000000) {
    throw new Error('يرجى إدخال مبلغ سداد صحيح وموجب.');
  }
  const cleanCycle = Math.max(
    1,
    Math.min(
      366,
      Math.trunc(Number(params.billingCycleDays) || driver.billingCycleDays || SUBSCRIPTION_DEFAULT_CYCLE_DAYS)
    )
  );
  const cleanCurrency = sanitizeString(
    params.currency || driver.currency || SUBSCRIPTION_DEFAULT_CURRENCY,
    12
  ).toUpperCase();
  const actorRole: DriverAddedByRole = actor.role === 'super_admin' ? 'admin' : 'supervisor';

  // Extend from current active future end date if still running, otherwise start from now.
  const currentEndMs = driver.nextDueAt ? Date.parse(driver.nextDueAt) : 0;
  const baseMs = Number.isFinite(currentEndMs) && currentEndMs > nowMs ? currentEndMs : nowMs;
  const paidAtIso = new Date(nowMs).toISOString();
  const periodStartAt = new Date(baseMs).toISOString();
  const periodEndAt = addDaysIso(baseMs, cleanCycle);

  const driverUpdate: Partial<DriverRecord> = {
    subscriptionStatus: 'active',
    isVisibleOnMap: true,
    bookingEnabled: true,
    monthlyFeeAmount: driver.monthlyFeeAmount && driver.monthlyFeeAmount > 0 ? driver.monthlyFeeAmount : cleanAmount,
    currency: cleanCurrency,
    billingCycleDays: cleanCycle,
    currentPeriodStartAt: periodStartAt,
    currentPeriodEndAt: periodEndAt,
    nextDueAt: periodEndAt,
    lastPaidAt: paidAtIso,
    lastPaidAmount: cleanAmount,
    lastPaidByUid: actor.uid,
    lastPaidByRole: actorRole,
    suspendedAt: '',
    suspendedByUid: '',
    suspensionReason: '',
  };

  return { driverUpdate, periodStartAt, periodEndAt, cleanAmount, cleanCycle, cleanCurrency };
}

export interface SubscriptionPaymentsQueryOptions {
  role: UserProfile['role'];
  currentUid: string;
  driverId?: string;
  ownOnly?: boolean;
}

export function buildSubscriptionPaymentsQueryPlan(
  options: SubscriptionPaymentsQueryOptions
): {
  mode: 'all' | 'by_driver_id' | 'by_added_by_uid' | 'by_driver_uid';
  field?: 'driverId' | 'addedByUid' | 'driverUid';
  value?: string;
  maxLimit: number;
  clientDriverIdFilter?: string;
} {
  if (options.ownOnly && options.role !== 'super_admin') {
    return {
      mode: 'by_driver_uid',
      field: 'driverUid',
      value: options.currentUid,
      maxLimit: 100,
      clientDriverIdFilter: options.driverId || undefined,
    };
  }
  if (options.role === 'super_admin') {
    if (options.driverId) {
      return {
        mode: 'by_driver_id',
        field: 'driverId',
        value: options.driverId,
        maxLimit: 100,
      };
    }
    return { mode: 'all', maxLimit: 200 };
  }
  if (options.role === 'moderator') {
    return {
      mode: 'by_added_by_uid',
      field: 'addedByUid',
      value: options.currentUid,
      maxLimit: 200,
      clientDriverIdFilter: options.driverId || undefined,
    };
  }
  return {
    mode: 'by_driver_uid',
    field: 'driverUid',
    value: options.currentUid,
    maxLimit: 100,
    clientDriverIdFilter: options.driverId || undefined,
  };
}

export async function fetchSubscriptionPayments(
  options: SubscriptionPaymentsQueryOptions
): Promise<SubscriptionPaymentRecord[]> {
  if (!navigator.onLine || !auth.currentUser) return [];
  const path = 'subscription_payments';
  try {
    const plan = buildSubscriptionPaymentsQueryPlan(options);
    const q =
      plan.field && plan.value !== undefined
        ? query(collection(db, path), where(plan.field, '==', plan.value), limit(plan.maxLimit))
        : query(collection(db, path), limit(plan.maxLimit));

    const snap = await getDocs(q);
    let items = snap.docs.map((d) => d.data() as SubscriptionPaymentRecord);
    if (plan.clientDriverIdFilter) {
      items = items.filter((item) => item.driverId === plan.clientDriverIdFilter);
    }
    return items.sort(
      (a, b) => Date.parse(b.periodEndAt || '') - Date.parse(a.periodEndAt || '')
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function convertDriverToOfficialSubscription(
  actor: UserProfile,
  driver: DriverRecord,
  params: OfficialActivationParams
): Promise<{ driver: DriverRecord; payment?: SubscriptionPaymentRecord }> {
  if (!canManageDriverSubscription(actor, driver)) {
    throw new Error('غير مصرح لك بتعديل اشتراك هذا السائق. الصلاحية للمسؤول الأعلى أو المشرف الذي أضاف السائق فقط.');
  }
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب تحويل الاشتراك اتصالاً بالإنترنت.');
  }

  const { driverUpdate, periodStartAt, periodEndAt, cleanFee, cleanCycle, cleanCurrency } =
    computeOfficialActivationUpdate(actor, params);
  const actorRole: DriverAddedByRole = actor.role === 'super_admin' ? 'admin' : 'supervisor';
  const cleanNote = sanitizeString(
    params.note || 'تحويل الحساب من الفترة التجريبية إلى اشتراك رسمي',
    300
  );

  const backfillSupervisorPhone =
    !driver.addedByPhone && driver.addedByUid === actor.uid && actor.phone
      ? normalizePhoneNumber(actor.phone)
      : '';
  const supervisorPhonePatch = backfillSupervisorPhone
    ? { addedByPhone: sanitizeString(backfillSupervisorPhone, 20) }
    : {};

  let paymentRecord: SubscriptionPaymentRecord | undefined;
  const batch = writeBatch(db);
  batch.update(doc(db, 'drivers', driver.id), {
    ...driverUpdate,
    ...supervisorPhonePatch,
    updatedAt: serverTimestamp(),
  });

  if (params.recordInitialPayment) {
    const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    paymentRecord = {
      id: paymentId,
      driverId: driver.id,
      driverUid: driver.uid,
      driverName: sanitizeString(driver.fullName, 100),
      driverCode: driver.driverCode,
      addedByUid: driver.addedByUid || actor.uid,
      paymentType: 'official_activation' as SubscriptionPaymentType,
      amount: cleanFee,
      currency: cleanCurrency,
      billingCycleDays: cleanCycle,
      periodStartAt,
      periodEndAt,
      note: cleanNote,
      recordedByUid: actor.uid,
      recordedByName: sanitizeString(actor.fullName || 'الإدارة', 100),
      recordedByRole: actorRole,
    };
    batch.set(doc(db, 'subscription_payments', paymentId), {
      ...paymentRecord,
      paidAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `drivers/${driver.id}`);
  }

  const updatedDriver: DriverRecord = {
    ...driver,
    ...driverUpdate,
    ...supervisorPhonePatch,
  };
  await upsertCachedDriver(updatedDriver).catch(() => {});

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'driver_subscription_activated',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: `${driver.subscriptionStatus || 'legacy'}`,
    newValue: `active | fee=${cleanFee} ${cleanCurrency} | cycle=${cleanCycle}d | nextDue=${periodEndAt} | actorRole=${actorRole} | targetDriverId=${driver.id} | addedByUid=${driver.addedByUid || ''}`,
  });

  return {
    driver: updatedDriver,
    payment: paymentRecord
      ? { ...paymentRecord, paidAt: periodStartAt, createdAt: periodStartAt }
      : undefined,
  };
}

export async function renewDriverSubscription(
  actor: UserProfile,
  driver: DriverRecord,
  params: RenewalParams
): Promise<{ driver: DriverRecord; payment: SubscriptionPaymentRecord }> {
  if (!canManageDriverSubscription(actor, driver)) {
    throw new Error('غير مصرح لك بتجديد اشتراك هذا السائق. الصلاحية للمسؤول الأعلى أو المشرف الذي أضاف السائق فقط.');
  }
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب تأكيد السداد وتجديد الاشتراك اتصالاً بالإنترنت.');
  }

  const { driverUpdate, periodStartAt, periodEndAt, cleanAmount, cleanCycle, cleanCurrency } =
    computeRenewalUpdate(actor, driver, params);
  const actorRole: DriverAddedByRole = actor.role === 'super_admin' ? 'admin' : 'supervisor';
  const cleanNote = sanitizeString(params.note || 'تجديد الاشتراك الشهري', 300);
  const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const paymentRecord: SubscriptionPaymentRecord = {
    id: paymentId,
    driverId: driver.id,
    driverUid: driver.uid,
    driverName: sanitizeString(driver.fullName, 100),
    driverCode: driver.driverCode,
    addedByUid: driver.addedByUid || actor.uid,
    paymentType: 'renewal',
    amount: cleanAmount,
    currency: cleanCurrency,
    billingCycleDays: cleanCycle,
    periodStartAt,
    periodEndAt,
    note: cleanNote,
    recordedByUid: actor.uid,
    recordedByName: sanitizeString(actor.fullName || 'الإدارة', 100),
    recordedByRole: actorRole,
  };

  const backfillSupervisorPhone =
    !driver.addedByPhone && driver.addedByUid === actor.uid && actor.phone
      ? normalizePhoneNumber(actor.phone)
      : '';
  const supervisorPhonePatch = backfillSupervisorPhone
    ? { addedByPhone: sanitizeString(backfillSupervisorPhone, 20) }
    : {};

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'drivers', driver.id), {
      ...driverUpdate,
      ...supervisorPhonePatch,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'subscription_payments', paymentId), {
      ...paymentRecord,
      paidAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `drivers/${driver.id}`);
  }

  const updatedDriver: DriverRecord = {
    ...driver,
    ...driverUpdate,
    ...supervisorPhonePatch,
  };
  await upsertCachedDriver(updatedDriver).catch(() => {});

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'driver_subscription_renewed',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: `${driver.subscriptionStatus || 'legacy'} (nextDue=${driver.nextDueAt || 'none'})`,
    newValue: `active | paid=${cleanAmount} ${cleanCurrency} | cycle=${cleanCycle}d | nextDue=${periodEndAt} | actorRole=${actorRole} | targetDriverId=${driver.id} | addedByUid=${driver.addedByUid || ''}`,
  });

  const nowIso = new Date().toISOString();
  return {
    driver: updatedDriver,
    payment: { ...paymentRecord, paidAt: nowIso, createdAt: nowIso },
  };
}

export async function setDriverSubscriptionVisibility(
  actor: UserProfile,
  driver: DriverRecord,
  params: {
    visible: boolean;
    reason?: string;
    markExpired?: boolean;
  }
): Promise<DriverRecord> {
  if (!canManageDriverSubscription(actor, driver)) {
    throw new Error('غير مصرح لك بإيقاف أو تفعيل ظهور هذا السائق.');
  }
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب هذا الإجراء اتصالاً بالإنترنت.');
  }

  const nowIso = new Date().toISOString();
  const actorRole: DriverAddedByRole = actor.role === 'super_admin' ? 'admin' : 'supervisor';
  const cleanReason = sanitizeString(
    params.reason || (params.visible ? '' : 'إيقاف مؤقت بانتظار تجديد الاشتراك'),
    300
  );

  const patch: Partial<DriverRecord> = params.visible
    ? {
        subscriptionStatus: driver.convertedToOfficialAt ? 'active' : driver.subscriptionStatus === 'trial' ? 'trial' : 'active',
        isVisibleOnMap: true,
        bookingEnabled: true,
        suspendedAt: '',
        suspendedByUid: '',
        suspensionReason: '',
      }
    : {
        subscriptionStatus: params.markExpired ? 'expired' : 'suspended',
        isVisibleOnMap: false,
        bookingEnabled: false,
        suspendedAt: nowIso,
        suspendedByUid: actor.uid,
        suspensionReason: cleanReason,
      };

  const backfillSupervisorPhone =
    !driver.addedByPhone && driver.addedByUid === actor.uid && actor.phone
      ? normalizePhoneNumber(actor.phone)
      : '';
  const supervisorPhonePatch = backfillSupervisorPhone
    ? { addedByPhone: sanitizeString(backfillSupervisorPhone, 20) }
    : {};

  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      ...patch,
      ...supervisorPhonePatch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `drivers/${driver.id}`);
  }

  const updatedDriver: DriverRecord = {
    ...driver,
    ...patch,
    ...supervisorPhonePatch,
  };
  await upsertCachedDriver(updatedDriver).catch(() => {});

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: params.visible
      ? 'driver_subscription_reactivated'
      : params.markExpired
      ? 'driver_subscription_expired'
      : 'driver_subscription_suspended',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: `${driver.subscriptionStatus || 'legacy'} (visible=${driver.isVisibleOnMap !== false})`,
    newValue: `${patch.subscriptionStatus} (visible=${params.visible}) | reason=${cleanReason || 'none'} | actorRole=${actorRole} | targetDriverId=${driver.id} | addedByUid=${driver.addedByUid || ''}`,
  });

  return updatedDriver;
}

export async function recordSubscriptionReminderSent(
  actor: UserProfile,
  driver: DriverRecord
): Promise<DriverRecord> {
  if (!canManageDriverSubscription(actor, driver)) return driver;
  if (!navigator.onLine || !auth.currentUser) return driver;

  const nowIso = new Date().toISOString();
  const eff = computeEffectiveSubscription(driver);
  const nextStatus: DriverSubscriptionStatus = eff.isExpired
    ? 'expired'
    : eff.isSuspended
    ? 'suspended'
    : eff.isReminderDue
    ? 'reminder_due'
    : driver.subscriptionStatus || 'active';

  const patch: Partial<DriverRecord> = {
    reminderSentAt: nowIso,
    subscriptionStatus: nextStatus,
  };

  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch {
    return driver;
  }

  const updatedDriver: DriverRecord = { ...driver, ...patch };
  await upsertCachedDriver(updatedDriver).catch(() => {});

  await writeAuditLog({
    actorUid: actor.uid,
    actorName: actor.fullName,
    actorRole: actor.role,
    actionType: 'driver_subscription_reminder_sent',
    targetType: 'driver',
    targetId: driver.id,
    previousValue: driver.reminderSentAt || 'none',
    newValue: `reminderSentAt=${nowIso} | status=${nextStatus} | targetDriverId=${driver.id} | addedByUid=${driver.addedByUid || ''}`,
  });

  return updatedDriver;
}
