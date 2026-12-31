/**
 * Pure calendar-date math for the staggered loop calendar.
 *
 * Port of the rotation engine's `core/scheduler.py`. Every value here is a
 * plain calendar date written as a `YMD` string ("YYYY-MM-DD"). Nothing uses
 * JavaScript `Date` objects for arithmetic, so there are no time-zone or
 * daylight-saving surprises: dates are converted to a day count with integer
 * math (Howard Hinnant's civil-date algorithm) and back.
 *
 * Conventions (same as the Python engine):
 * - A monthly day `D` that does not exist in a month clamps to that month's
 *   last day (31 -> Feb 28, or Feb 29 in a leap year; 31 -> Apr 30, ...).
 * - Weekdays use Python numbering: Monday=0 ... Thursday=3 ... Sunday=6.
 * - Alerts fire 2 days before, 1 day before and on the day (`daysOut` 2/1/0).
 */

/** A calendar date as "YYYY-MM-DD". Validate untrusted input with {@link parseYMD}. */
export type YMD = string;

/** Days-out values an alert can have: 2 days before, 1 day before, day-of. */
export type DaysOut = 2 | 1 | 0;

/** A recurring schedule: a day of the month (clamped) or a weekday (Mon=0..Sun=6). */
export type Schedule =
  | { type: "monthly"; day: number }
  | { type: "weekly"; weekday: number };

/** The time zone every loop is scheduled in. */
export const LOOP_TIMEZONE = "America/Los_Angeles";

/** Alert offsets in days before the target date, largest first. */
export const ALERT_OFFSETS: readonly DaysOut[] = [2, 1, 0];

/** Python weekday number for Thursday. */
export const THURSDAY = 3;

/** Two-letter RFC 5545 weekday codes indexed by Python weekday (Mon=0). */
export const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

/** Year, month (1-12) and day parts of a calendar date. */
export interface CalDate {
  year: number;
  month: number;
  day: number;
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True when `year` is a Gregorian leap year. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Number of days in `month` (1-12) of `year`. */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError("month must be 1..12");
  }
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * Strict "YYYY-MM-DD" parser. Throws `RangeError` for anything that is not a
 * real calendar date (wrong shape, month 13, Feb 30, ...).
 */
export function parseYMD(value: string): CalDate {
  if (typeof value !== "string") throw new RangeError("date must be YYYY-MM-DD");
  const m = YMD_RE.exec(value);
  if (!m) throw new RangeError("date must be YYYY-MM-DD");
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError("date must be a real calendar date");
  }
  return { year, month, day };
}

/** True when `value` is a valid "YYYY-MM-DD" calendar date. */
export function isYMD(value: unknown): value is YMD {
  if (typeof value !== "string") return false;
  try {
    parseYMD(value);
    return true;
  } catch {
    return false;
  }
}

/** Format year/month/day parts as "YYYY-MM-DD" (validating them). */
export function formatYMD(year: number, month: number, day: number): YMD {
  const s = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  parseYMD(s);
  return s;
}

/** Days since 1970-01-01 for a calendar date (negative before 1970). */
export function toDayNumber(ymd: YMD): number {
  const { year, month, day } = parseYMD(ymd);
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Inverse of {@link toDayNumber}. */
export function fromDayNumber(n: number): YMD {
  if (!Number.isInteger(n)) throw new RangeError("day number must be an integer");
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return formatYMD(year, month, day);
}

/** Return `d` shifted by `n` days (negative allowed). */
export function addDays(d: YMD, n: number): YMD {
  if (!Number.isInteger(n)) throw new RangeError("n must be an integer");
  return fromDayNumber(toDayNumber(d) + n);
}

/** Whole days from `a` to `b` (`b - a`). */
export function daysBetween(a: YMD, b: YMD): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** Compare two dates: negative if `a < b`, 0 if equal, positive if `a > b`. */
export function compareYMD(a: YMD, b: YMD): number {
  return toDayNumber(a) - toDayNumber(b);
}

/** Python-style weekday of a date: Monday=0 ... Sunday=6. */
export function weekdayOf(d: YMD): number {
  // 1970-01-01 was a Thursday (3).
  return (((toDayNumber(d) + 3) % 7) + 7) % 7;
}

function checkMonthDay(day: number): void {
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new RangeError("day must be 1..31");
}

function checkWeekday(weekday: number): void {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new RangeError("weekday must be 0..6");
}

/** The date of monthly day `day` in `year`/`month`, clamped to the month's end. */
export function monthlyOccurrence(year: number, month: number, day: number): YMD {
  checkMonthDay(day);
  return formatYMD(year, month, Math.min(day, daysInMonth(year, month)));
}

function nextMonth(year: number, month: number): [number, number] {
  return month === 12 ? [year + 1, 1] : [year, month + 1];
}

/**
 * First occurrence of monthly `day` strictly after `after`.
 * With `inclusive` an occurrence on `after` itself counts.
 */
export function nextMonthly(after: YMD, day: number, inclusive = false): YMD {
  const { year, month } = parseYMD(after);
  const occ = monthlyOccurrence(year, month, day);
  const cmp = compareYMD(occ, after);
  if (cmp > 0 || (inclusive && cmp === 0)) return occ;
  const [y, m] = nextMonth(year, month);
  return monthlyOccurrence(y, m, day);
}

/** First `weekday` (Mon=0..Sun=6) strictly after `after`, or on it when `inclusive`. */
export function nextWeekday(after: YMD, weekday: number, inclusive = false): YMD {
  checkWeekday(weekday);
  let delta = (((weekday - weekdayOf(after)) % 7) + 7) % 7;
  if (delta === 0 && !inclusive) delta = 7;
  return addDays(after, delta);
}

/** Validate a schedule object; throws `RangeError` when it is malformed. */
export function assertSchedule(schedule: Schedule): void {
  if (schedule.type === "monthly") checkMonthDay(schedule.day);
  else if (schedule.type === "weekly") checkWeekday(schedule.weekday);
  else throw new RangeError(`unknown schedule type: ${String((schedule as { type: unknown }).type)}`);
}

/** Next occurrence of any schedule strictly after `after` (or on it when `inclusive`). */
export function nextOccurrence(schedule: Schedule, after: YMD, inclusive = false): YMD {
  assertSchedule(schedule);
  return schedule.type === "monthly"
    ? nextMonthly(after, schedule.day, inclusive)
    : nextWeekday(after, schedule.weekday, inclusive);
}

/** True if `d` is an occurrence of `schedule`. */
export function matchesSchedule(d: YMD, schedule: Schedule): boolean {
  assertSchedule(schedule);
  if (schedule.type === "monthly") {
    const { year, month } = parseYMD(d);
    return d === monthlyOccurrence(year, month, schedule.day);
  }
  return weekdayOf(d) === schedule.weekday;
}

/** Every occurrence of `schedule` from `from` to `to`, both inclusive, in order. */
export function occurrencesBetween(schedule: Schedule, from: YMD, to: YMD): YMD[] {
  assertSchedule(schedule);
  const out: YMD[] = [];
  if (compareYMD(from, to) > 0) return out;
  let cur = nextOccurrence(schedule, from, true);
  while (compareYMD(cur, to) <= 0) {
    out.push(cur);
    cur = nextOccurrence(schedule, cur, false);
  }
  return out;
}

/** Alert dates for a target: `{2: target-2, 1: target-1, 0: target}`. */
export function alertDates(target: YMD): Record<DaysOut, YMD> {
  return { 2: addDays(target, -2), 1: addDays(target, -1), 0: target };
}

/** `daysOut` (2, 1 or 0) if an alert for `target` is due on `today`, else `null`. */
export function dueToday(today: YMD, target: YMD): DaysOut | null {
  const delta = daysBetween(today, target);
  return delta === 2 || delta === 1 || delta === 0 ? delta : null;
}

/**
 * Occurrences of `schedule` that need an alert today, as `[target, daysOut]`,
 * day-of first. Looks at today, tomorrow and the day after, so a task on the
 * 1st alerts on the 30th/31st of the month before, even across a year change.
 */
export function targetsInWindow(today: YMD, schedule: Schedule): Array<[YMD, DaysOut]> {
  const out: Array<[YMD, DaysOut]> = [];
  for (const k of [0, 1, 2] as const) {
    const cand = addDays(today, k);
    if (matchesSchedule(cand, schedule)) out.push([cand, k]);
  }
  return out;
}

/** Statutory 30-day clock (dispute / validation window) from the day a letter was received. */
export function disputeDeadline(received: YMD, days = 30): YMD {
  return addDays(received, days);
}

/**
 * Today's calendar date in time zone `tz` (default America/Los_Angeles),
 * read with `Intl` so it is right on any device clock time zone.
 */
export function todayInZone(tz: string = LOOP_TIMEZONE, now: Date = new Date()): YMD {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    calendar: "gregory",
    numberingSystem: "latn",
  }).formatToParts(now);
  const get = (type: string): number => {
    const p = parts.find((x) => x.type === type);
    if (!p) throw new RangeError(`cannot read ${type} for time zone ${tz}`);
    return Number(p.value);
  };
  return formatYMD(get("year"), get("month"), get("day"));
}
