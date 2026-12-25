import type { DriverAvailabilityStatus, DriverRecord } from '../types';

export type DriverAvailabilityMode = '24h' | 'custom';

export interface DriverAvailabilitySchedule {
  is24Hours: boolean;
  availabilityMode: DriverAvailabilityMode;
  availableFrom: string; // HH:mm
  availableTo: string;   // HH:mm
  manualUnavailable?: boolean;
}

export const DEFAULT_AVAILABLE_FROM = '07:00';
export const DEFAULT_AVAILABLE_TO = '22:00';

const STORAGE_PREFIX = 'ala_wayn_driver_availability_schedule_v1:';
const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parses a "HH:mm" time string into minutes since midnight (0..1439).
 */
export function parseTimeToMinutes(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = HHMM_REGEX.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

/**
 * Returns true if `nowMinutes` is inside [fromMinutes, toMinutes).
 * Supports overnight shifts crossing midnight (e.g. 20:00 -> 04:00).
 * If from === to, treats the range as full 24 hours.
 */
export function isTimeWithinWindow(
  nowMinutes: number,
  fromMinutes: number,
  toMinutes: number
): boolean {
  if (fromMinutes === toMinutes) return true;
  if (fromMinutes < toMinutes) {
    return nowMinutes >= fromMinutes && nowMinutes < toMinutes;
  }
  // Overnight window crossing midnight (e.g. 20:00 to 04:00)
  return nowMinutes >= fromMinutes || nowMinutes < toMinutes;
}

/**
 * Normalizes a driver's availability schedule.
 * Legacy drivers without `is24Hours`, `availabilityMode`, `availableFrom`, or `availableTo`
 * default safely to 24-hour availability.
 */
export function normalizeDriverAvailabilitySchedule(
  driver?: Pick<
    DriverRecord,
    'is24Hours' | 'availabilityMode' | 'availableFrom' | 'availableTo'
  > | null
): DriverAvailabilitySchedule {
  if (!driver) {
    return {
      is24Hours: true,
      availabilityMode: '24h',
      availableFrom: DEFAULT_AVAILABLE_FROM,
      availableTo: DEFAULT_AVAILABLE_TO,
    };
  }

  const fromValid = parseTimeToMinutes(driver.availableFrom) !== null;
  const toValid = parseTimeToMinutes(driver.availableTo) !== null;

  const isCustom =
    driver.availabilityMode === 'custom' || driver.is24Hours === false;

  if (!isCustom) {
    return {
      is24Hours: true,
      availabilityMode: '24h',
      availableFrom: fromValid ? driver.availableFrom!.trim() : DEFAULT_AVAILABLE_FROM,
      availableTo: toValid ? driver.availableTo!.trim() : DEFAULT_AVAILABLE_TO,
    };
  }

  return {
    is24Hours: false,
    availabilityMode: 'custom',
    availableFrom: fromValid ? driver.availableFrom!.trim() : DEFAULT_AVAILABLE_FROM,
    availableTo: toValid ? driver.availableTo!.trim() : DEFAULT_AVAILABLE_TO,
  };
}

/**
 * Checks whether the current local time falls within the driver's configured hours.
 * Always returns true for legacy drivers or drivers set to 24-hour mode.
 */
export function isDriverWithinAvailabilityWindow(
  driver: Pick<
    DriverRecord,
    'is24Hours' | 'availabilityMode' | 'availableFrom' | 'availableTo'
  >,
  now: Date = new Date()
): boolean {
  const schedule = normalizeDriverAvailabilitySchedule(driver);
  if (schedule.is24Hours || schedule.availabilityMode === '24h') {
    return true;
  }

  const fromMinutes = parseTimeToMinutes(schedule.availableFrom);
  const toMinutes = parseTimeToMinutes(schedule.availableTo);
  if (fromMinutes === null || toMinutes === null) {
    return true;
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return isTimeWithinWindow(nowMinutes, fromMinutes, toMinutes);
}

/**
 * Returns true if the shift crosses midnight (e.g. 20:00 -> 04:00).
 */
export function isOvernightWindow(from?: string, to?: string): boolean {
  const fromMin = parseTimeToMinutes(from);
  const toMin = parseTimeToMinutes(to);
  if (fromMin === null || toMin === null) return false;
  return fromMin > toMin;
}

/**
 * Final availability visibility gate for passengers & maps.
 * - Keeps all existing approval/subscription gates untouched (evaluated by `isDriverPubliclyVisible`).
 * - Hides drivers manually set to `offline` ("غير متاح").
 * - For drivers with custom availability hours, hides them outside [availableFrom, availableTo)
 *   and reveals them automatically again when the next window begins.
 * - Legacy drivers without schedule fields default to 24 hours whenever `availabilityStatus === 'available'`.
 */
export function shouldDriverBeVisibleToPassengers(
  driver: DriverRecord,
  now: Date = new Date()
): boolean {
  if (driver.availabilityStatus === 'offline') {
    return false;
  }
  return isDriverWithinAvailabilityWindow(driver, now);
}

/**
 * Computes what `availabilityStatus` should be active for a driver given their schedule
 * and manual toggle state.
 */
export function resolveScheduledAvailabilityStatus(
  schedule: DriverAvailabilitySchedule,
  currentStatus: DriverAvailabilityStatus,
  now: Date = new Date()
): DriverAvailabilityStatus {
  if (schedule.manualUnavailable) {
    return 'offline';
  }
  const within = isDriverWithinAvailabilityWindow(schedule, now);
  if (!within) {
    return 'offline';
  }
  if (currentStatus === 'busy') {
    return 'busy';
  }
  return 'available';
}

export function loadLocalDriverSchedule(
  driverId: string
): DriverAvailabilitySchedule | null {
  if (typeof window === 'undefined' || !driverId) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${driverId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriverAvailabilitySchedule>;
    const normalized = normalizeDriverAvailabilitySchedule({
      is24Hours: parsed.is24Hours,
      availabilityMode: parsed.availabilityMode,
      availableFrom: parsed.availableFrom,
      availableTo: parsed.availableTo,
    });
    return {
      ...normalized,
      manualUnavailable: Boolean(parsed.manualUnavailable),
    };
  } catch {
    return null;
  }
}

export function saveLocalDriverSchedule(
  driverId: string,
  schedule: DriverAvailabilitySchedule
): void {
  if (typeof window === 'undefined' || !driverId) return;
  try {
    const normalized = normalizeDriverAvailabilitySchedule(schedule);
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${driverId}`,
      JSON.stringify({
        ...normalized,
        manualUnavailable: Boolean(schedule.manualUnavailable),
      })
    );
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function mergeLocalDriverSchedule(driver: DriverRecord): DriverRecord {
  const local = loadLocalDriverSchedule(driver.id);
  if (!local) {
    return {
      ...driver,
      ...normalizeDriverAvailabilitySchedule(driver),
    };
  }
  return {
    ...driver,
    is24Hours: local.is24Hours,
    availabilityMode: local.availabilityMode,
    availableFrom: local.availableFrom,
    availableTo: local.availableTo,
  };
}

export function formatAvailabilityScheduleAr(
  driver: Pick<
    DriverRecord,
    'availabilityStatus' | 'is24Hours' | 'availabilityMode' | 'availableFrom' | 'availableTo'
  >,
  now: Date = new Date()
): string {
  if (driver.availabilityStatus === 'offline') {
    const schedule = normalizeDriverAvailabilitySchedule(driver);
    if (!schedule.is24Hours && !isDriverWithinAvailabilityWindow(schedule, now)) {
      return `خارج الوقت المحدد (${schedule.availableFrom} – ${schedule.availableTo})`;
    }
    return 'غير متاح حالياً';
  }

  const schedule = normalizeDriverAvailabilitySchedule(driver);
  if (schedule.is24Hours || schedule.availabilityMode === '24h') {
    return 'متاح 24 ساعة';
  }

  const range = `${schedule.availableFrom} – ${schedule.availableTo}`;
  if (isDriverWithinAvailabilityWindow(schedule, now)) {
    return `الوقت المتاح: ${range}`;
  }
  return `خارج الوقت المحدد (${range})`;
}

export function formatAvailabilityScheduleShortAr(
  driver: Pick<
    DriverRecord,
    'availabilityStatus' | 'is24Hours' | 'availabilityMode' | 'availableFrom' | 'availableTo'
  >
): string {
  const schedule = normalizeDriverAvailabilitySchedule(driver);
  if (schedule.is24Hours || schedule.availabilityMode === '24h') {
    return 'متاح 24 ساعة';
  }
  return `${schedule.availableFrom} – ${schedule.availableTo}`;
}

/**
 * Computes milliseconds until the start of the next minute so the UI and
 * automatic availability toggle stay synchronized cleanly with wall-clock time.
 */
export function msUntilNextMinute(now: Date = new Date()): number {
  const elapsedMs = now.getSeconds() * 1000 + now.getMilliseconds();
  return Math.max(1000, 60_000 - elapsedMs + 250);
}
