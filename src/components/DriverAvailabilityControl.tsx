import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock, Loader2, Moon, Power } from 'lucide-react';
import {
  DRIVER_AVAILABILITY_LABELS,
  type DriverAvailabilityStatus,
  type DriverRecord,
  VEHICLE_TYPE_LABELS,
} from '../types';
import {
  DEFAULT_AVAILABLE_FROM,
  DEFAULT_AVAILABLE_TO,
  type DriverAvailabilityMode,
  type DriverAvailabilitySchedule,
  formatAvailabilityScheduleAr,
  isDriverWithinAvailabilityWindow,
  isOvernightWindow,
  loadLocalDriverSchedule,
  msUntilNextMinute,
  normalizeDriverAvailabilitySchedule,
  parseTimeToMinutes,
  resolveScheduledAvailabilityStatus,
  saveLocalDriverSchedule,
} from '../utils/driverAvailability';

interface DriverAvailabilityControlProps {
  driver: DriverRecord;
  busy: boolean;
  onStatusChange: (
    nextStatus: DriverAvailabilityStatus,
    schedule: DriverAvailabilitySchedule
  ) => Promise<void> | void;
  onScheduleSaved?: (nextDriver: DriverRecord, message: string) => void;
  onError?: (message: string) => void;
}

export const DriverAvailabilityControl: React.FC<DriverAvailabilityControlProps> = ({
  driver,
  busy,
  onStatusChange,
  onScheduleSaved,
  onError,
}) => {
  const initialSchedule = useMemo<DriverAvailabilitySchedule>(() => {
    const local = loadLocalDriverSchedule(driver.id);
    if (local) return local;
    const norm = normalizeDriverAvailabilitySchedule(driver);
    return {
      ...norm,
      manualUnavailable: driver.availabilityStatus === 'offline' && norm.is24Hours,
    };
  }, [driver.id]);

  const [mode, setMode] = useState<DriverAvailabilityMode>(initialSchedule.availabilityMode);
  const [availableFrom, setAvailableFrom] = useState<string>(initialSchedule.availableFrom);
  const [availableTo, setAvailableTo] = useState<string>(initialSchedule.availableTo);
  const [manualUnavailable, setManualUnavailable] = useState<boolean>(
    Boolean(initialSchedule.manualUnavailable)
  );
  const [now, setNow] = useState<Date>(() => new Date());
  const [savingSchedule, setSavingSchedule] = useState(false);

  const lastSyncedRef = useRef<string>('');
  const driverRef = useRef(driver);
  driverRef.current = driver;

  // Keep schedule synced when switching driver record
  useEffect(() => {
    const local = loadLocalDriverSchedule(driver.id);
    if (local) {
      setMode(local.availabilityMode);
      setAvailableFrom(local.availableFrom);
      setAvailableTo(local.availableTo);
      setManualUnavailable(Boolean(local.manualUnavailable));
    } else {
      const norm = normalizeDriverAvailabilitySchedule(driver);
      setMode(norm.availabilityMode);
      setAvailableFrom(norm.availableFrom);
      setAvailableTo(norm.availableTo);
      setManualUnavailable(driver.availabilityStatus === 'offline' && norm.is24Hours);
    }
  }, [driver.id]);

  const currentSchedule = useMemo<DriverAvailabilitySchedule>(
    () => ({
      is24Hours: mode === '24h',
      availabilityMode: mode,
      availableFrom,
      availableTo,
      manualUnavailable,
    }),
    [mode, availableFrom, availableTo, manualUnavailable]
  );

  const withinWindow = useMemo(
    () => isDriverWithinAvailabilityWindow(currentSchedule, now),
    [currentSchedule, now]
  );

  const overnight = useMemo(
    () => mode === 'custom' && isOvernightWindow(availableFrom, availableTo),
    [mode, availableFrom, availableTo]
  );

  const applyEffectiveStatus = useCallback(
    async (scheduleToApply: DriverAvailabilitySchedule, currentNow: Date) => {
      const currDriver = driverRef.current;
      const desiredStatus = resolveScheduledAvailabilityStatus(
        scheduleToApply,
        currDriver.availabilityStatus,
        currentNow
      );

      // Avoid repeating identical transitions in the same minute
      const transitionKey = `${currDriver.id}|${desiredStatus}|${scheduleToApply.availabilityMode}|${scheduleToApply.availableFrom}|${scheduleToApply.availableTo}|${scheduleToApply.manualUnavailable ? '1' : '0'}`;
      if (currDriver.availabilityStatus === desiredStatus || lastSyncedRef.current === transitionKey) {
        return;
      }
      lastSyncedRef.current = transitionKey;
      await onStatusChange(desiredStatus, scheduleToApply);
    },
    [onStatusChange]
  );

  // Minute-boundary wall-clock scheduler: auto-hides outside custom hours & re-enables at start time next day
  useEffect(() => {
    let timeoutId: number | undefined;
    const scheduleNextTick = () => {
      const delay = msUntilNextMinute(new Date());
      timeoutId = window.setTimeout(() => {
        const tickNow = new Date();
        setNow(tickNow);
        if (!manualUnavailable && mode === 'custom') {
          void applyEffectiveStatus(
            {
              is24Hours: false,
              availabilityMode: 'custom',
              availableFrom,
              availableTo,
              manualUnavailable: false,
            },
            tickNow
          );
        }
        scheduleNextTick();
      }, delay);
    };

    scheduleNextTick();
    return () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [applyEffectiveStatus, availableFrom, availableTo, manualUnavailable, mode]);

  const handlePrimaryStatusClick = async (nextStatus: DriverAvailabilityStatus) => {
    const nextManualOff = nextStatus === 'offline';
    const nextSchedule: DriverAvailabilitySchedule = {
      is24Hours: mode === '24h',
      availabilityMode: mode,
      availableFrom,
      availableTo,
      manualUnavailable: nextManualOff,
    };

    setManualUnavailable(nextManualOff);
    saveLocalDriverSchedule(driver.id, nextSchedule);
    lastSyncedRef.current = '';

    if (nextStatus === 'available' && mode === 'custom' && !isDriverWithinAvailabilityWindow(nextSchedule, new Date())) {
      // Driver turned "Available" on, but current time is outside their custom window
      await onStatusChange('offline', nextSchedule);
      onScheduleSaved?.(
        {
          ...driver,
          availabilityStatus: 'offline',
          is24Hours: false,
          availabilityMode: 'custom',
          availableFrom,
          availableTo,
        },
        `تم تفعيل جدول التوفر المخصص (${availableFrom} – ${availableTo}). سيظهر باصك تلقائياً للركاب عند حلول الساعة ${availableFrom}.`
      );
      return;
    }

    await onStatusChange(nextStatus, nextSchedule);
  };

  const handleModeSwitch = async (nextMode: DriverAvailabilityMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    const nextFrom = availableFrom || DEFAULT_AVAILABLE_FROM;
    const nextTo = availableTo || DEFAULT_AVAILABLE_TO;
    const nextSchedule: DriverAvailabilitySchedule = {
      is24Hours: nextMode === '24h',
      availabilityMode: nextMode,
      availableFrom: nextFrom,
      availableTo: nextTo,
      manualUnavailable,
    };

    saveLocalDriverSchedule(driver.id, nextSchedule);
    lastSyncedRef.current = '';

    if (nextMode === '24h') {
      const nextStatus: DriverAvailabilityStatus = manualUnavailable
        ? 'offline'
        : driver.availabilityStatus === 'busy'
        ? 'busy'
        : 'available';
      setSavingSchedule(true);
      try {
        await onStatusChange(nextStatus, nextSchedule);
        onScheduleSaved?.(
          {
            ...driver,
            availabilityStatus: nextStatus,
            is24Hours: true,
            availabilityMode: '24h',
            availableFrom: nextFrom,
            availableTo: nextTo,
          },
          manualUnavailable
            ? 'تم ضبط التوفر الافتراضي على 24 ساعة. فعّل «متاح الآن» للظهور للركاب.'
            : 'تم ضبط التوفر على وضع «متاح 24 ساعة» يومياً.'
        );
      } finally {
        setSavingSchedule(false);
      }
    } else {
      // Switching to custom: immediately apply window check unless manually offline
      const tickNow = new Date();
      setNow(tickNow);
      const nextStatus = resolveScheduledAvailabilityStatus(
        nextSchedule,
        driver.availabilityStatus,
        tickNow
      );
      setSavingSchedule(true);
      try {
        await onStatusChange(nextStatus, nextSchedule);
      } finally {
        setSavingSchedule(false);
      }
    }
  };

  const handleSaveCustomHours = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromMin = parseTimeToMinutes(availableFrom);
    const toMin = parseTimeToMinutes(availableTo);
    if (fromMin === null || toMin === null) {
      onError?.('يرجى إدخال وقت بداية ونهاية صحيح بصيغة الساعة والدقيقة (مثال: 07:00 إلى 22:00).');
      return;
    }

    const treatAs24h = fromMin === toMin;
    const nextSchedule: DriverAvailabilitySchedule = {
      is24Hours: treatAs24h,
      availabilityMode: treatAs24h ? '24h' : 'custom',
      availableFrom: availableFrom.trim(),
      availableTo: availableTo.trim(),
      manualUnavailable,
    };

    if (treatAs24h) {
      setMode('24h');
    }

    saveLocalDriverSchedule(driver.id, nextSchedule);
    lastSyncedRef.current = '';

    const tickNow = new Date();
    setNow(tickNow);
    const nextStatus = resolveScheduledAvailabilityStatus(
      nextSchedule,
      driver.availabilityStatus,
      tickNow
    );

    setSavingSchedule(true);
    try {
      await onStatusChange(nextStatus, nextSchedule);
      const isNowIn = isDriverWithinAvailabilityWindow(nextSchedule, tickNow);
      onScheduleSaved?.(
        {
          ...driver,
          availabilityStatus: nextStatus,
          is24Hours: nextSchedule.is24Hours,
          availabilityMode: nextSchedule.availabilityMode,
          availableFrom: nextSchedule.availableFrom,
          availableTo: nextSchedule.availableTo,
        },
        treatAs24h
          ? 'وقت البداية يساوي وقت النهاية — تم تفعيل وضع «متاح 24 ساعة».'
          : manualUnavailable
          ? `تم حفظ الوقت المخصص (${availableFrom} – ${availableTo}). فعّل «متاح الآن» لتطبيق الجدول تلقائياً.`
          : isNowIn
          ? `تم حفظ الوقت المخصص (${availableFrom} – ${availableTo}). باصك ظاهر للركاب الآن وسيُخفى تلقائياً عند ${availableTo}.`
          : `تم حفظ الوقت المخصص (${availableFrom} – ${availableTo}). خارج الوقت حالياً وسيظهر باصك تلقائياً عند ${availableFrom}.`
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const disabled = busy || savingSchedule;
  const scheduleSummary = formatAvailabilityScheduleAr(
    {
      ...driver,
      is24Hours: mode === '24h',
      availabilityMode: mode,
      availableFrom,
      availableTo,
    },
    now
  );

  const isScheduledActive = !manualUnavailable;

  return (
    <div className="rounded-2xl border border-teal-700/30 bg-teal-50/40 dark:bg-teal-950/30 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-bold text-teal-900 dark:text-teal-300 font-mono-tabular">
            {driver.driverCode} · {VEHICLE_TYPE_LABELS[driver.vehicleType]} ({driver.plateNumber})
          </div>
          <div className="text-sm font-extrabold text-slate-900 dark:text-white">
            حالة التوفر الحالية: {DRIVER_AVAILABILITY_LABELS[driver.availabilityStatus]} · إجمالي المنجز: {driver.tripsCount} مشوار
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-teal-800 dark:text-teal-300">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>{scheduleSummary}</span>
            {mode === 'custom' && isScheduledActive && !withinWindow && (
              <span className="text-amber-700 dark:text-amber-300">
                (يعود للظهور تلقائياً الساعة {availableFrom})
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(['available', 'busy', 'offline'] as DriverAvailabilityStatus[]).map((st) => {
            const isSelected =
              st === 'available'
                ? !manualUnavailable && driver.availabilityStatus === 'available'
                : st === 'busy'
                ? !manualUnavailable && driver.availabilityStatus === 'busy'
                : manualUnavailable || (driver.availabilityStatus === 'offline' && mode === '24h');
            return (
              <button
                key={st}
                type="button"
                disabled={disabled}
                onClick={() => handlePrimaryStatusClick(st)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-bold transition-colors disabled:opacity-50 cursor-pointer ${
                  isSelected
                    ? st === 'available'
                      ? 'bg-emerald-700 text-white'
                      : st === 'busy'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-700 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {st === 'offline' && <Power className="h-3.5 w-3.5" />}
                <span>{st === 'offline' ? 'غير متاح' : DRIVER_AVAILABILITY_LABELS[st]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Availability Time Mode Selector */}
      <div className="pt-3 border-t border-teal-700/15 dark:border-teal-400/15 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
            الوقت المتاح للظهور في الخريطة للركاب
          </span>
          <div className="inline-flex items-center gap-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleModeSwitch('24h')}
              className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                mode === '24h'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              متاح 24 ساعة
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => handleModeSwitch('custom')}
              className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                mode === 'custom'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              تحديد وقت مخصص
            </button>
          </div>
        </div>

        {mode === '24h' ? (
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {manualUnavailable
              ? 'التوفر موقوف يدوياً حالياً — لن يظهر باصك للركاب حتى تضغط «متاح الآن».'
              : 'الوضع الافتراضي مفعّل: يظهر باصك للركاب 24 ساعة يومياً ما لم تختر «غير متاح».'}
          </p>
        ) : (
          <form onSubmit={handleSaveCustomHours} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <label className="space-y-1">
                <span className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  متاح من الساعة
                </span>
                <input
                  type="time"
                  dir="ltr"
                  required
                  value={availableFrom}
                  onChange={(e) => setAvailableFrom(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  إلى الساعة
                </span>
                <input
                  type="time"
                  dir="ltr"
                  required
                  value={availableTo}
                  onChange={(e) => setAvailableTo(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-white"
                />
              </label>

              <button
                type="submit"
                disabled={disabled}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-bold text-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                {savingSchedule ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                <span>حفظ الوقت المتاح</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              {overnight && (
                <span className="inline-flex items-center gap-1 font-semibold text-teal-800 dark:text-teal-300">
                  <Moon className="h-3.5 w-3.5 shrink-0" />
                  <span>فترة ليلية تعبر منتصف الليل حتى الساعة {availableTo} من اليوم التالي</span>
                </span>
              )}
              <span>
                يظهر باصك للركاب خلال هذا الوقت فقط، ويختفي تلقائياً بعد انتهائه ثم يعود للظهور عند حلول {availableFrom} يومياً.
              </span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
