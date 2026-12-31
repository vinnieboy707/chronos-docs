/**
 * RFC 5545 (iCalendar) generator for loop events.
 *
 * Produces CRLF line endings, folds lines at 75 octets without splitting a
 * UTF-8 character, escapes TEXT values (backslash, semicolon, comma,
 * newline), stamps DTSTAMP in UTC and ships a VTIMEZONE for
 * America/Los_Angeles (current US rules, in force since 2007; dates before
 * 2007 would use the wrong DST dates).
 *
 * Monthly days 29-31 follow the engine's clamp rule ("runs on the month's
 * last day when the month is shorter"); see {@link rrulesForSchedule}. A plain
 * `BYMONTHDAY=31` would skip short months, so it is never written.
 *
 * Browser and Node safe: no fs, no Buffer.
 */
import {
  LOOP_TIMEZONE,
  WEEKDAY_CODES,
  addDays,
  assertSchedule,
  nextOccurrence,
  parseYMD,
  type Schedule,
  type YMD,
} from "./schedule";
import type { LoopTemplate } from "./templates";

/** "HH:MM" 24-hour local time. */
export type HHMM = string;

/** An alarm a number of days before the event, at a local wall-clock time. */
export interface DayAlarm {
  daysBefore: number;
  atTime: HHMM;
}

/** Minutes before the event start (a number), or a {@link DayAlarm}. */
export type IcsAlarm = number | DayAlarm;

/** One calendar event. */
export interface IcsEvent {
  /** Globally unique id, stable across exports so re-imports update in place. */
  uid: string;
  /** Start date (local, America/Los_Angeles). */
  date: YMD;
  /** Local start time "HH:MM"; omit for an all-day event. */
  time?: HHMM;
  /** Length in minutes for timed events (default 30). All-day events last one day. */
  durationMinutes?: number;
  summary: string;
  description?: string;
  alarms?: IcsAlarm[];
  /** RRULE value without the "RRULE:" prefix, e.g. "FREQ=WEEKLY;BYDAY=TH". */
  rrule?: string;
}

/** Input for {@link buildCalendar}. */
export interface CalendarInput {
  /** Calendar display name (X-WR-CALNAME). */
  name: string;
  events: IcsEvent[];
  /** Clock for DTSTAMP; defaults to now. */
  now?: Date;
  /** PRODID; defaults to {@link DEFAULT_PRODID}. */
  prodId?: string;
}

/** Default PRODID. */
export const DEFAULT_PRODID = "-//Secretary App//Loops 1.0//EN";

/** The standard loop alarms: 2 days before, 1 day before and day-of, all at 09:00. */
export const DEFAULT_LOOP_ALARMS: readonly DayAlarm[] = [
  { daysBefore: 2, atTime: "09:00" },
  { daysBefore: 1, atTime: "09:00" },
  { daysBefore: 0, atTime: "09:00" },
];

/** VTIMEZONE block for America/Los_Angeles (US rules since 2007), CRLF separated, no trailing CRLF. */
export const VTIMEZONE_LOS_ANGELES = [
  "BEGIN:VTIMEZONE",
  "TZID:America/Los_Angeles",
  "X-LIC-LOCATION:America/Los_Angeles",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:-0800",
  "TZOFFSETTO:-0700",
  "TZNAME:PDT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:-0700",
  "TZOFFSETTO:-0800",
  "TZNAME:PST",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
].join("\r\n");

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Parse "HH:MM" to minutes after midnight; throws on bad input. */
export function parseHHMM(t: HHMM): number {
  const m = HHMM_RE.exec(t);
  if (!m) throw new RangeError("time must be HH:MM (00:00-23:59)");
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Escape a TEXT value (RFC 5545 3.3.11): backslash, semicolon, comma and
 * newlines; other control characters except TAB are dropped.
 */
export function escapeText(s: string): string {
  const escaped = s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
  let out = "";
  for (const ch of escaped) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c < 0x20 && c !== 0x09) || c === 0x7f) continue;
    out += ch;
  }
  return out;
}

const encoder = new TextEncoder();

/** UTF-8 byte length of a string. */
export function utf8Length(s: string): number {
  return encoder.encode(s).length;
}

/**
 * Fold one content line to at most 75 octets per physical line (excluding
 * CRLF). Continuation lines start with one space, which counts toward the 75.
 * A multi-byte UTF-8 character is never split.
 */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = utf8Length(ch);
    if (bytes + b > 75) {
      parts.push(cur);
      cur = " " + ch;
      bytes = 1 + b;
    } else {
      cur += ch;
      bytes += b;
    }
  }
  parts.push(cur);
  return parts.join("\r\n");
}

function basicDate(d: YMD): string {
  parseYMD(d);
  return d.replace(/-/g, "");
}

function basicLocal(d: YMD, minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${basicDate(d)}T${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
}

/** Format an instant as an RFC 5545 UTC date-time, e.g. "20270101T170000Z". */
export function formatUtc(d: Date): string {
  if (Number.isNaN(d.getTime())) throw new RangeError("invalid date");
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function offsetMinutes(tz: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - utcMs) / 60000);
}

/**
 * The UTC instant of a local wall-clock time in `tz` (default
 * America/Los_Angeles). A time inside the spring-forward gap is read with
 * the offset in force before the gap (02:30 -> 03:30 PDT); in the fall-back
 * overlap the first (daylight) instant is returned.
 */
export function zonedTimeToUtc(date: YMD, time: HHMM, tz: string = LOOP_TIMEZONE): Date {
  const { year, month, day } = parseYMD(date);
  const mins = parseHHMM(time);
  const wall = Date.UTC(year, month - 1, day, Math.floor(mins / 60), mins % 60);
  const off1 = offsetMinutes(tz, wall);
  const candidates = [wall - off1 * 60000];
  const off2 = offsetMinutes(tz, candidates[0]);
  if (off2 !== off1) candidates.push(wall - off2 * 60000);
  const matching = candidates.filter((c) => c + offsetMinutes(tz, c) * 60000 === wall);
  // Overlap: earliest real instant. Gap: read with the offset before the gap (RFC 5545 3.3.5).
  return new Date(matching.length ? Math.min(...matching) : Math.max(...candidates));
}

/** Format a non-negative number of minutes as an RFC 5545 duration body, e.g. "P1DT15H". */
function durationBody(totalMinutes: number): string {
  if (totalMinutes === 0) return "PT0S";
  const days = Math.floor(totalMinutes / 1440);
  const rem = totalMinutes % 1440;
  const h = Math.floor(rem / 60);
  const m = rem % 60;
  let s = "P";
  if (days) s += `${days}D`;
  if (h || m) s += "T" + (h ? `${h}H` : "") + (m ? `${m}M` : "");
  return s;
}

/**
 * Signed minutes between the alarm and the event start (positive = before).
 * All-day events start at local midnight.
 */
export function alarmOffsetMinutes(alarm: IcsAlarm, startMinutes: number): number {
  if (typeof alarm === "number") {
    if (!Number.isInteger(alarm)) throw new RangeError("alarm minutes must be an integer");
    return alarm;
  }
  if (!Number.isInteger(alarm.daysBefore) || alarm.daysBefore < 0) {
    throw new RangeError("daysBefore must be an integer >= 0");
  }
  return alarm.daysBefore * 1440 + startMinutes - parseHHMM(alarm.atTime);
}

/** RFC 5545 TRIGGER value for an alarm relative to the event start. */
export function triggerValue(alarm: IcsAlarm, startMinutes: number): string {
  const before = alarmOffsetMinutes(alarm, startMinutes);
  if (before === 0) return "PT0S";
  return before > 0 ? `-${durationBody(before)}` : durationBody(-before);
}

function alarmLabel(alarm: IcsAlarm, summary: string): string {
  if (typeof alarm === "number") {
    if (alarm === 0) return `Now: ${summary}`;
    return alarm > 0 ? `In ${alarm} minutes: ${summary}` : `Started: ${summary}`;
  }
  if (alarm.daysBefore === 0) return `Today: ${summary}`;
  if (alarm.daysBefore === 1) return `Tomorrow: ${summary}`;
  return `In ${alarm.daysBefore} days: ${summary}`;
}

const NOT_FEBRUARY = "1,3,4,5,6,7,8,9,10,11,12";

/** One recurrence rule of a schedule and the occurrences it covers. */
interface RulePart {
  rrule: string;
  /** UID suffix for this part ("" for the main part). */
  suffix: string;
  covers: (d: YMD) => boolean;
}

function ruleParts(schedule: Schedule): RulePart[] {
  assertSchedule(schedule);
  const all = (): boolean => true;
  if (schedule.type === "weekly") {
    return [{ rrule: `FREQ=WEEKLY;BYDAY=${WEEKDAY_CODES[schedule.weekday]}`, suffix: "", covers: all }];
  }
  const d = schedule.day;
  if (d <= 28) return [{ rrule: `FREQ=MONTHLY;BYMONTHDAY=${d}`, suffix: "", covers: all }];
  if (d === 31) return [{ rrule: "FREQ=MONTHLY;BYMONTHDAY=-1", suffix: "", covers: all }];
  const isFeb = (x: YMD): boolean => parseYMD(x).month === 2;
  return [
    { rrule: `FREQ=MONTHLY;BYMONTH=${NOT_FEBRUARY};BYMONTHDAY=${d}`, suffix: "", covers: (x) => !isFeb(x) },
    { rrule: "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1", suffix: "-feb", covers: isFeb },
  ];
}

/**
 * The RRULEs (without "RRULE:") that together produce exactly the engine's
 * clamped occurrences of `schedule`:
 * - weekly: `FREQ=WEEKLY;BYDAY=TH` (etc.)
 * - monthly 1-28: `FREQ=MONTHLY;BYMONTHDAY=n`
 * - monthly 31: `FREQ=MONTHLY;BYMONTHDAY=-1` (the last day of every month)
 * - monthly 29 or 30: two rules, `FREQ=MONTHLY;BYMONTH=<all but 2>;BYMONTHDAY=n`
 *   plus `FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1` for February's last day.
 *
 * The single-rule form `BYMONTHDAY=28,29,30;BYSETPOS=-1` is RFC-correct but
 * some parsers (ical.js, used by Thunderbird) ignore BYSETPOS there and emit
 * extra dates, so it is not used.
 */
export function rrulesForSchedule(schedule: Schedule): string[] {
  return ruleParts(schedule).map((p) => p.rrule);
}

/**
 * The single RRULE for a schedule. Throws for monthly days 29 and 30, which
 * need two rules; use {@link rrulesForSchedule} / {@link buildRecurringEvents}.
 */
export function rruleForSchedule(schedule: Schedule): string {
  const rules = rrulesForSchedule(schedule);
  if (rules.length !== 1) throw new RangeError("monthly days 29 and 30 need two rules; use rrulesForSchedule");
  return rules[0];
}

/** Input for {@link buildRecurringEvents}. */
export interface RecurringEventInput {
  /** UID of the series; a second (February) event gets "-feb" added before the "@". */
  uid: string;
  schedule: Schedule;
  /** The series starts on the first occurrence on or after this date. */
  from: YMD;
  time?: HHMM;
  durationMinutes?: number;
  summary: string;
  description?: string;
  alarms?: IcsAlarm[];
  /** Stop after this many occurrences in total. */
  count?: number;
  /** Last date an occurrence may fall on (inclusive). Ignored when `count` is set. */
  until?: YMD;
}

function partUid(uid: string, suffix: string): string {
  if (!suffix) return uid;
  const at = uid.indexOf("@");
  return at < 0 ? uid + suffix : uid.slice(0, at) + suffix + uid.slice(at);
}

function untilClause(until: YMD, time: HHMM | undefined): string {
  // RFC 5545: with a TZID DTSTART, UNTIL must be UTC; with a DATE DTSTART it is a DATE.
  return time ? `;UNTIL=${formatUtc(zonedTimeToUtc(until, time))}` : `;UNTIL=${basicDate(until)}`;
}

/**
 * Recurring events that together give exactly the schedule's occurrences
 * (one event, or two for monthly days 29 and 30). Each starts on its first
 * occurrence on or after `from`. With more than one event, `count` is turned
 * into an UNTIL date so the total stays right.
 */
export function buildRecurringEvents(input: RecurringEventInput): IcsEvent[] {
  const parts = ruleParts(input.schedule);
  let until = input.until;
  let count: number | undefined;
  if (input.count !== undefined) {
    if (!Number.isInteger(input.count) || input.count < 1) throw new RangeError("count must be >= 1");
    if (parts.length === 1) {
      count = input.count;
      until = undefined;
    } else {
      let d = nextOccurrence(input.schedule, input.from, true);
      for (let i = 1; i < input.count; i++) d = nextOccurrence(input.schedule, d);
      until = d;
    }
  }
  const out: IcsEvent[] = [];
  for (const part of parts) {
    let first = nextOccurrence(input.schedule, input.from, true);
    for (let guard = 0; !part.covers(first); guard++) {
      if (guard > 24) throw new RangeError("no occurrence found for rule");
      first = nextOccurrence(input.schedule, first);
    }
    if (until !== undefined && first > until) continue;
    let rrule = part.rrule;
    if (count !== undefined) rrule += `;COUNT=${count}`;
    else if (until !== undefined) rrule += untilClause(until, input.time);
    out.push({
      uid: partUid(input.uid, part.suffix),
      date: first,
      time: input.time,
      durationMinutes: input.durationMinutes,
      summary: input.summary,
      description: input.description,
      alarms: input.alarms,
      rrule,
    });
  }
  return out;
}

/**
 * One recurring event for a schedule that a single RRULE can express (every
 * weekly schedule and monthly days 1-28 and 31). Throws for days 29 and 30;
 * use {@link buildRecurringEvents} for those.
 */
export function buildRecurringEvent(input: RecurringEventInput): IcsEvent {
  rruleForSchedule(input.schedule);
  const events = buildRecurringEvents(input);
  if (events.length !== 1) throw new RangeError("no occurrence on or before `until`");
  return events[0];
}

function eventLines(ev: IcsEvent, dtstamp: string): string[] {
  if (!ev.uid) throw new RangeError("event uid is required");
  const lines = ["BEGIN:VEVENT", `UID:${escapeText(ev.uid)}`, `DTSTAMP:${dtstamp}`];
  let startMinutes = 0;
  if (ev.time !== undefined) {
    startMinutes = parseHHMM(ev.time);
    const dur = ev.durationMinutes ?? 30;
    if (!Number.isInteger(dur) || dur < 1) throw new RangeError("durationMinutes must be >= 1");
    const endTotal = startMinutes + dur;
    const endDate = addDays(ev.date, Math.floor(endTotal / 1440));
    lines.push(`DTSTART;TZID=${LOOP_TIMEZONE}:${basicLocal(ev.date, startMinutes)}`);
    lines.push(`DTEND;TZID=${LOOP_TIMEZONE}:${basicLocal(endDate, endTotal % 1440)}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${basicDate(ev.date)}`);
    lines.push(`DTEND;VALUE=DATE:${basicDate(addDays(ev.date, 1))}`);
  }
  if (ev.rrule) {
    if (/[\r\n]/.test(ev.rrule)) throw new RangeError("rrule must be one line");
    lines.push(`RRULE:${ev.rrule}`);
  }
  lines.push(`SUMMARY:${escapeText(ev.summary)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
  for (const alarm of ev.alarms ?? []) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(alarmLabel(alarm, ev.summary))}`,
      `TRIGGER:${triggerValue(alarm, startMinutes)}`,
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT");
  return lines;
}

/** Build a complete VCALENDAR document (CRLF line endings, folded, ending in CRLF). */
export function buildCalendar(input: CalendarInput): string {
  const dtstamp = formatUtc(input.now ?? new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${input.prodId ?? DEFAULT_PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(input.name)}`,
    `X-WR-TIMEZONE:${LOOP_TIMEZONE}`,
  ];
  if (input.events.some((e) => e.time !== undefined)) lines.push(...VTIMEZONE_LOS_ANGELES.split("\r\n"));
  for (const ev of input.events) lines.push(...eventLines(ev, dtstamp));
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** Plain-text description for a loop: its summary followed by numbered steps. */
export function loopDescription(template: LoopTemplate): string {
  return [template.summary, "", ...template.steps.map((s, i) => `${i + 1}. ${s}`)].join("\n");
}

/**
 * A recurring calendar event for a loop template, starting on its first
 * occurrence on or after `from`, at the template's time and length, with the
 * standard 2-day, 1-day and day-of alarms. The UID is stable per loop
 * (`loop-<id>@<uidDomain>`) so a re-import updates the same series.
 */
export function loopEvent(
  template: LoopTemplate,
  from: YMD,
  options: { count?: number; until?: YMD; uidDomain?: string } = {},
): IcsEvent {
  return buildRecurringEvent({
    uid: `loop-${template.id}@${options.uidDomain ?? "secretary.app"}`,
    schedule: template.schedule,
    from,
    time: template.time,
    durationMinutes: template.minutes,
    summary: template.name,
    description: loopDescription(template),
    alarms: [...DEFAULT_LOOP_ALARMS],
    count: options.count,
    until: options.until,
  });
}

/** Recurring events for any loop schedule (one, or two for monthly days 29 and 30). See {@link loopEvent}. */
export function loopEvents(
  template: LoopTemplate,
  from: YMD,
  options: { count?: number; until?: YMD; uidDomain?: string } = {},
): IcsEvent[] {
  return buildRecurringEvents({
    uid: `loop-${template.id}@${options.uidDomain ?? "secretary.app"}`,
    schedule: template.schedule,
    from,
    time: template.time,
    durationMinutes: template.minutes,
    summary: template.name,
    description: loopDescription(template),
    alarms: [...DEFAULT_LOOP_ALARMS],
    count: options.count,
    until: options.until,
  });
}
