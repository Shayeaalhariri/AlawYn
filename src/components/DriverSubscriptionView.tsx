import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  buildSupportRenewalWhatsAppUrl,
  computeEffectiveSubscription,
  fetchSubscriptionPayments,
  formatSubscriptionCurrencyAr,
  formatSubscriptionDateAr,
  resolveRenewalWhatsAppContact,
  type RenewalWhatsAppContact,
} from '../services/subscriptionService';
import {
  DRIVER_SUBSCRIPTION_LABELS,
  type DriverRecord,
  type SubscriptionPaymentRecord,
  type UserProfile,
} from '../types';

interface DriverSubscriptionViewProps {
  profile: UserProfile;
  driver: DriverRecord;
  supportPhone?: string;
  isOnline: boolean;
  authReady?: boolean;
  hasCloudAuth?: boolean;
}

const PAYMENT_TYPE_LABELS: Record<SubscriptionPaymentRecord['paymentType'], string> = {
  official_activation: 'تفعيل الاشتراك الرسمي',
  renewal: 'تجديد الاشتراك الشهري',
  adjustment: 'تعديل / تسوية',
};

export const DriverSubscriptionView: React.FC<DriverSubscriptionViewProps> = ({
  profile,
  driver,
  supportPhone,
  isOnline,
  authReady = true,
  hasCloudAuth,
}) => {
  const [payments, setPayments] = useState<SubscriptionPaymentRecord[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [renewalContact, setRenewalContact] = useState<RenewalWhatsAppContact>({
    phoneDigits: '',
    source: 'none',
    hasAssignedSupervisor: Boolean(driver.addedByUid && driver.addedByUid !== driver.uid),
    supervisorMissingPhone: false,
    supervisorName: driver.addedByName || 'المشرف المسؤول',
  });

  const effective = useMemo(() => computeEffectiveSubscription(driver), [driver]);
  const currencyLabel = formatSubscriptionCurrencyAr(effective.currency);

  useEffect(() => {
    let active = true;
    resolveRenewalWhatsAppContact({
      actor: profile,
      driver,
      supportPhone,
    })
      .then((res) => {
        if (active) setRenewalContact(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile, driver, supportPhone]);

  const renewalWhatsAppUrl = useMemo(
    () => buildSupportRenewalWhatsAppUrl(renewalContact.phoneDigits, driver, effective),
    [renewalContact.phoneDigits, driver, effective]
  );

  const effectiveHasCloudAuth = Boolean(hasCloudAuth ?? auth.currentUser) && Boolean(auth.currentUser);

  useEffect(() => {
    let mounted = true;
    if (!isOnline || !authReady || !effectiveHasCloudAuth) {
      setPayments([]);
      setLoadingPayments(false);
      return;
    }
    setLoadingPayments(true);
    fetchSubscriptionPayments({
      role: profile.role,
      currentUid: profile.uid,
      driverId: driver.id,
      ownOnly: driver.uid === profile.uid,
    })
      .then((list) => {
        if (mounted) setPayments(list);
      })
      .catch((err) => {
        console.warn('[DriverSubscriptionView] fetchSubscriptionPayments failed', {
          collection: 'subscription_payments',
          driverId: driver.id,
          role: profile.role,
          code: (err as { code?: string })?.code || 'unknown',
          message: err instanceof Error ? err.message : String(err),
        });
        if (mounted) setPayments([]);
      })
      .finally(() => {
        if (mounted) setLoadingPayments(false);
      });
    return () => {
      mounted = false;
    };
  }, [driver.id, driver.uid, profile.role, profile.uid, isOnline, authReady, effectiveHasCloudAuth]);

  const statusTone = effective.isExpired || effective.isSuspended
    ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
    : effective.isReminderDue
    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
    : effective.isTrial
    ? 'border-teal-200 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/20 text-teal-900 dark:text-teal-200'
    : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200';

  const statusTextColor = effective.isExpired || effective.isSuspended
    ? 'text-rose-700 dark:text-rose-400'
    : effective.isReminderDue
    ? 'text-amber-700 dark:text-amber-300'
    : effective.isTrial
    ? 'text-teal-700 dark:text-teal-400'
    : 'text-emerald-700 dark:text-emerald-400';

  return (
    <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-2xl bg-teal-700/10 dark:bg-teal-500/20 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              اشتراك الباص والرسوم الشهرية
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              هذه البيانات للعرض فقط وتُدار من قبل المسؤول أو المشرف المسؤول عن حسابك. (منفصلة تماماً عن سعر المشوار للركاب)
            </p>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1">
          <span className={`inline-flex items-center gap-1.5 text-xs font-extrabold ${statusTextColor}`}>
            {effective.isExpired || effective.isSuspended ? (
              <AlertCircle className="h-4 w-4" />
            ) : effective.isReminderDue ? (
              <CalendarClock className="h-4 w-4" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <span>
              {effective.isLegacyUnlimited
                ? 'نشط (غير محدد بمدة)'
                : DRIVER_SUBSCRIPTION_LABELS[effective.status]}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            {effective.isVisibleOnMap ? (
              <>
                <Eye className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>الباص ظاهر للركاب على الخريطة</span>
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                <span>الباص مخفي مؤقتاً حتى التجديد</span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Action / Status Banner */}
      {(effective.isExpired || effective.isSuspended || effective.isReminderDue || effective.isTrial) && (
        <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs ${statusTone}`}>
          <div className="space-y-1 min-w-0 flex-1">
            {effective.isExpired || effective.isSuspended ? (
              <>
                <div className="font-extrabold text-sm">
                  {effective.isSuspended
                    ? 'تم إيقاف ظهور الباص مؤقتاً بانتظار التجديد'
                    : 'انتهت مدة اشتراكك — الباص مخفي حالياً عن الركاب'}
                </div>
                <p className="leading-relaxed">
                  {driver.suspensionReason
                    ? `السبب: ${driver.suspensionReason}. `
                    : ''}
                  كافة بياناتك وسجلات رحلاتك محفوظة بأمان ولن تُحذف.
                  {effective.dueAtIso && ` تاريخ الانتهاء: ${formatSubscriptionDateAr(effective.dueAtIso)}.`}
                  {effective.monthlyFeeAmount > 0 &&
                    ` المبلغ المستحق للتجديد: ${effective.monthlyFeeAmount.toLocaleString('en-US')} ${currencyLabel}.`}
                </p>
              </>
            ) : effective.isReminderDue ? (
              <>
                <div className="font-extrabold">
                  تذكير: اقترب موعد تجديد اشتراك الباص ({effective.daysRemaining ?? 0} يوم متبقٍ)
                </div>
                <p className="leading-relaxed">
                  تاريخ الاستحقاق: <strong>{formatSubscriptionDateAr(effective.dueAtIso)}</strong>
                  {effective.monthlyFeeAmount > 0
                    ? ` — المبلغ الشهري: ${effective.monthlyFeeAmount.toLocaleString('en-US')} ${currencyLabel}`
                    : ''}
                  . جدّد قبل الموعد لتفادي إيقاف الظهور على الخريطة.
                </p>
              </>
            ) : (
              <>
                <div className="font-extrabold">
                  حسابك حالياً ضمن الفترة التجريبية المجانية
                </div>
                <p className="leading-relaxed">
                  تنتهي الفترة التجريبية في{' '}
                  <strong>{formatSubscriptionDateAr(effective.dueAtIso)}</strong> (المتبقي{' '}
                  <strong className="font-mono-tabular">{effective.daysRemaining ?? 0}</strong> يوم).
                  بعد ذلك يقوم المشرف أو الإدارة بتحويل الحساب إلى اشتراك رسمي شهري.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0">
            {renewalWhatsAppUrl ? (
              <a
                href={renewalWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 text-xs font-bold whitespace-nowrap transition-colors shrink-0"
              >
                <MessageCircle className="h-4 w-4" />
                <span>
                  {renewalContact.source === 'supervisor'
                    ? `تواصل عبر واتساب مع المشرف (${renewalContact.supervisorName})`
                    : 'طلب تجديد الاشتراك عبر واتساب الإدارة'}
                </span>
              </a>
            ) : (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] font-bold text-amber-900 dark:text-amber-200">
                رقم واتساب {renewalContact.hasAssignedSupervisor ? 'المشرف المُضيف وإدارة المنصة' : 'إدارة المنصة'} غير مسجل حالياً.
              </div>
            )}

            {renewalContact.source === 'support_fallback' && renewalContact.supervisorMissingPhone && (
              <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                ملاحظة: رقم المشرف المُضيف غير مسجل حالياً، تم توجيه الطلب لإدارة المنصة.
              </span>
            )}
          </div>
        </div>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">الاشتراك الشهري المحدد</div>
          <div className="mt-1 text-base font-extrabold font-mono-tabular text-slate-900 dark:text-white">
            {effective.monthlyFeeAmount > 0
              ? `${effective.monthlyFeeAmount.toLocaleString('en-US')} ${currencyLabel}`
              : effective.isTrial
              ? 'تجريبي مجاني'
              : 'غير محدد'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">بداية الفترة الحالية</div>
          <div className="mt-1 text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
            {formatSubscriptionDateAr(effective.periodStartIso)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">موعد الاستحقاق القادم</div>
          <div className="mt-1 text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
            {formatSubscriptionDateAr(effective.dueAtIso)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">الأيام المتبقية</div>
          <div className={`mt-1 text-base font-extrabold font-mono-tabular ${statusTextColor}`}>
            {effective.daysRemaining === null
              ? '—'
              : effective.daysRemaining <= 0
              ? '0 يوم'
              : `${effective.daysRemaining} يوم`}
          </div>
        </div>
      </div>

      {/* Payment History */}
      <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <span>سجل الدفعات والتجديدات</span>
          </h3>
          {driver.lastPaidAt && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
              آخر سداد: {formatSubscriptionDateAr(driver.lastPaidAt)}
            </span>
          )}
        </div>

        {loadingPayments ? (
          <div className="py-5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>جاري تحميل سجل الدفعات...</span>
          </div>
        ) : payments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
            لا توجد دفعات مسجلة حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-right text-xs min-w-[540px]">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-3.5 py-2.5 font-bold">العملية</th>
                  <th className="px-3 py-2.5 font-bold">المبلغ</th>
                  <th className="px-3 py-2.5 font-bold">الفترة</th>
                  <th className="px-3 py-2.5 font-bold">الملاحظة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((pay) => (
                  <tr key={pay.id}>
                    <td className="px-3.5 py-2.5 font-bold text-slate-800 dark:text-slate-200">
                      {PAYMENT_TYPE_LABELS[pay.paymentType] || pay.paymentType}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular font-extrabold text-emerald-700 dark:text-emerald-400">
                      {pay.amount.toLocaleString('en-US')} {formatSubscriptionCurrencyAr(pay.currency)}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatSubscriptionDateAr(pay.periodStartAt)} — {formatSubscriptionDateAr(pay.periodEndAt)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500 dark:text-slate-400">
                      {pay.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
