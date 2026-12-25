import React, { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Clock, Loader2, Save, UserCheck } from 'lucide-react';
import { updateDriverDefaultPrice, validateDriverDefaultPrice } from '../services/driverService';
import {
  APP_CURRENCY_FULL_AR,
  APP_CURRENCY_LABEL_AR,
  DRIVER_PRICE_MAX,
  DRIVER_PRICE_MIN,
  type DriverRecord,
  type UserProfile,
} from '../types';

interface DriverDefaultPriceCardProps {
  actor: UserProfile;
  driver: DriverRecord;
  isOnline: boolean;
  onDriverUpdated: (next: DriverRecord) => void;
  compact?: boolean;
}

export const DriverDefaultPriceCard: React.FC<DriverDefaultPriceCardProps> = ({
  actor,
  driver,
  isOnline,
  onDriverUpdated,
  compact = false,
}) => {
  const canEdit =
    (driver.uid === actor.uid && driver.approvalStatus === 'approved') ||
    actor.role === 'super_admin';

  const [priceInput, setPriceInput] = useState<string>(
    driver.defaultPrice ? String(driver.defaultPrice) : ''
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPriceInput(driver.defaultPrice ? String(driver.defaultPrice) : '');
  }, [driver.id, driver.defaultPrice]);

  if (!canEdit) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    if (!isOnline) {
      setErrorMsg('يتطلب حفظ السعر الافتراضي اتصالاً بالإنترنت.');
      return;
    }
    const check = validateDriverDefaultPrice(priceInput);
    if (!check.valid) {
      setErrorMsg(check.error || 'قيمة السعر غير صالحة.');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateDriverDefaultPrice(actor, driver, check.value);
      onDriverUpdated(updated);
      setPriceInput(String(updated.defaultPrice ?? check.value));
      setFeedback(
        `تم حفظ السعر الافتراضي (${check.value.toLocaleString('en-US')} ${APP_CURRENCY_LABEL_AR}) وتوثيقه بنجاح.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ السعر الافتراضي.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className={`rounded-2xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/20 space-y-3 ${
        compact ? 'p-4' : 'p-5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-700/10 dark:bg-teal-500/20 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
            <Banknote className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              سعر الرحلة / التسعيرة الافتراضية للباص
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              يُحمّل هذا السعر تلقائياً في طلباتك القادمة ويمكنك تعديله في أي وقت ({APP_CURRENCY_FULL_AR}).
            </p>
          </div>
        </div>
        {driver.defaultPrice ? (
          <div className="text-left shrink-0">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">المحفوظ حالياً</div>
            <div className="text-sm font-extrabold text-teal-800 dark:text-teal-300 font-mono-tabular">
              {driver.defaultPrice.toLocaleString('en-US')} {APP_CURRENCY_LABEL_AR}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            التسعيرة الافتراضية ({APP_CURRENCY_FULL_AR} — {APP_CURRENCY_LABEL_AR})
          </label>
          <div className="relative">
            <input
              type="number"
              inputMode="numeric"
              min={DRIVER_PRICE_MIN}
              max={DRIVER_PRICE_MAX}
              step={1}
              required
              value={priceInput}
              onChange={(e) => {
                setPriceInput(e.target.value);
                setFeedback(null);
                setErrorMsg(null);
              }}
              placeholder="مثال: 500"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-16 pr-3.5 py-2 text-sm font-bold font-mono-tabular text-slate-900 dark:text-white focus:outline-none focus:border-teal-700"
            />
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-extrabold text-teal-800 dark:text-teal-300 pointer-events-none">
              {APP_CURRENCY_LABEL_AR}
            </span>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !isOnline}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white px-5 py-2 text-xs font-extrabold disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>حفظ كسعر افتراضي</span>
        </button>
      </div>

      {driver.priceUpdatedAt && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>
              آخر تحديث:{' '}
              {new Date(driver.priceUpdatedAt).toLocaleString('ar-YE', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </span>
          {driver.priceUpdatedByName && (
            <span className="inline-flex items-center gap-1">
              <UserCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              <span>بواسطة: {driver.priceUpdatedByName}</span>
            </span>
          )}
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}
    </form>
  );
};
