/**
 * Google Calendar "add event" template links.
 *
 * Builds a https://calendar.google.com/calendar/render?action=TEMPLATE link
 * that opens Google Calendar with the event filled in for the user to review
 * and save. Nothing is created until they press Save there.
 */
import { addDays, LOOP_TIMEZONE, parseYMD, type YMD } from "./schedule";
import { parseHHMM, type HHMM } from "./ics";

/** A local point in time: a date, and a time unless all-day. */
export interface CalPoint {
  date: YMD;
  /** "HH:MM" local time in America/Los_Angeles; omit for all-day. */
  time?: HHMM;
}

/** Input for {@link googleCalendarTemplateUrl}. */
export interface GoogleTemplateInput {
  title: string;
  details?: string;
  start: CalPoint;
  /** Defaults to 30 minutes after a timed start, or the next day for all-day. */
  end?: CalPoint;
  /** RRULE body with or without the "RRULE:" prefix, e.g. "FREQ=WEEKLY;BYDAY=TH". */
  recur?: string;
}

/** Base URL of the Google Calendar event template. */
export const GOOGLE_TEMPLATE_BASE = "https://calendar.google.com/calendar/render";

function basic(p: CalPoint): string {
  parseYMD(p.date);
  const d = p.date.replace(/-/g, "");
  if (p.time === undefined) return d;
  const mins = parseHHMM(p.time);
  return `${d}T${String(Math.floor(mins / 60)).padStart(2, "0")}${String(mins % 60).padStart(2, "0")}00`;
}

/**
 * Format the `dates` parameter: "YYYYMMDD/YYYYMMDD" for all-day (end
 * exclusive) or "YYYYMMDDTHHMMSS/YYYYMMDDTHHMMSS" local times read in `ctz`.
 */
export function googleDates(start: CalPoint, end?: CalPoint): string {
  let e = end;
  if (e === undefined) {
    if (start.time === undefined) {
      e = { date: addDays(start.date, 1) };
    } else {
      const total = parseHHMM(start.time) + 30;
      const mins = total % 1440;
      e = {
        date: addDays(start.date, Math.floor(total / 1440)),
        time: `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`,
      };
    }
  }
  if ((start.time === undefined) !== (e.time === undefined)) {
    throw new RangeError("start and end must both be timed or both be all-day");
  }
  const s = basic(start);
  const en = basic(e);
  if (en <= s) throw new RangeError("end must be after start");
  return `${s}/${en}`;
}

/** Build a Google Calendar template URL with every parameter percent-encoded. */
export function googleCalendarTemplateUrl(input: GoogleTemplateInput): string {
  const params: Array<[string, string]> = [
    ["action", "TEMPLATE"],
    ["text", input.title],
    ["dates", googleDates(input.start, input.end)],
  ];
  if (input.details) params.push(["details", input.details]);
  params.push(["ctz", LOOP_TIMEZONE]);
  if (input.recur) {
    const body = input.recur.replace(/^RRULE:/i, "");
    if (/[\r\n]/.test(body)) throw new RangeError("recur must be one line");
    params.push(["recur", `RRULE:${body}`]);
  }
  // `dates` holds only digits, "T" and "/", which Google expects unencoded.
  const query = params
    .map(([k, v]) => `${k}=${k === "dates" ? v : encodeURIComponent(v)}`)
    .join("&");
  return `${GOOGLE_TEMPLATE_BASE}?${query}`;
}
