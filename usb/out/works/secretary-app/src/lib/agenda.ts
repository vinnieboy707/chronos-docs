/**
 * Turns active loops, cycles and submissions into dated agenda items. Shared by the
 * Today screen, the calendar, the private calendar feed and the morning push reminder,
 * so all four always agree.
 */
import {
  addDays,
  compareYMD,
  daysBetween,
  isYMD,
  occurrencesBetween,
  overlapTriggerDate,
  type Schedule,
  type YMD,
} from "@/lib/loops";

export interface AgendaLoop {
  id: string;
  name?: string;
  tier?: number;
  schedule: Schedule;
  start_time?: string;
  minutes?: number;
  alert_days?: number[];
  started_on: string;
}

export interface AgendaCycle {
  id?: string;
  provider_name?: string;
  start_on: string;
  hard_expire_on: string;
  overlap_days: number;
  zero_lapse?: boolean;
}

export interface AgendaSubmission {
  id?: string;
  title?: string;
  due_on: string | null;
}

export interface AgendaDone {
  loop_id: string;
  due_on: string;
}

export type AgendaKind = "loop" | "cycle_handoff" | "cycle_end" | "submission_due";

export interface AgendaItem {
  /** Stable id, unique per item, used for calendar UIDs and React keys. */
  key: string;
  kind: AgendaKind;
  date: YMD;
  title: string;
  refId: string | null;
  time: string | null;
  minutes: number | null;
  done: boolean;
}

export interface AgendaInput {
  loops: readonly AgendaLoop[];
  cycles?: readonly AgendaCycle[];
  submissions?: readonly AgendaSubmission[];
  done?: readonly AgendaDone[];
}

/** Every agenda item dated from `from` to `to` inclusive, sorted by date then time. */
export function buildAgenda(input: AgendaInput, from: YMD, to: YMD): AgendaItem[] {
  const out: AgendaItem[] = [];
  const doneSet = new Set((input.done ?? []).map((d) => `${d.loop_id}|${d.due_on}`));
  for (const loop of input.loops) {
    const start = compareYMD(loop.started_on, from) > 0 ? loop.started_on : from;
    if (compareYMD(start, to) > 0) continue;
    for (const date of occurrencesBetween(loop.schedule, start, to)) {
      out.push({
        key: `loop-${loop.id}-${date}`,
        kind: "loop",
        date,
        title: loop.name ?? "Loop",
        refId: loop.id,
        time: loop.start_time ?? "09:00",
        minutes: loop.minutes ?? null,
        done: doneSet.has(`${loop.id}|${date}`),
      });
    }
  }
  for (const c of input.cycles ?? []) {
    if (!isYMD(c.hard_expire_on)) continue;
    const handoff = overlapTriggerDate(c.hard_expire_on, c.overlap_days);
    const name = c.provider_name ?? "Trial or term";
    if (c.overlap_days > 0 && inRange(handoff, from, to)) {
      out.push({
        key: `cycle-${c.id ?? c.hard_expire_on}-handoff`,
        kind: "cycle_handoff",
        date: handoff,
        title: `${name}: start the next one now${c.zero_lapse ? " (no gap allowed)" : ""}`,
        refId: c.id ?? null,
        time: "09:00",
        minutes: 15,
        done: false,
      });
    }
    if (inRange(c.hard_expire_on, from, to)) {
      out.push({
        key: `cycle-${c.id ?? c.hard_expire_on}-end`,
        kind: "cycle_end",
        date: c.hard_expire_on,
        title: `${name} ends today`,
        refId: c.id ?? null,
        time: "09:00",
        minutes: 10,
        done: false,
      });
    }
  }
  for (const s of input.submissions ?? []) {
    if (!s.due_on || !inRange(s.due_on, from, to)) continue;
    out.push({
      key: `sub-${s.id ?? s.due_on}`,
      kind: "submission_due",
      date: s.due_on,
      title: `Due: ${s.title ?? "application"}`,
      refId: s.id ?? null,
      time: "09:00",
      minutes: null,
      done: false,
    });
  }
  return out.sort((a, b) => compareYMD(a.date, b.date) || (a.time ?? "").localeCompare(b.time ?? "") || a.key.localeCompare(b.key));
}

function inRange(d: YMD, from: YMD, to: YMD): boolean {
  return compareYMD(d, from) >= 0 && compareYMD(d, to) <= 0;
}

/**
 * Items whose 2-day, 1-day or day-of reminder falls on `today` and that aren't done.
 * Loops honour their own alert_days; other items use 2, 1 and 0.
 */
export function remindersFor(input: AgendaInput, today: YMD): Array<AgendaItem & { daysOut: number }> {
  const items = buildAgenda(input, today, addDays(today, 7));
  const loopAlerts = new Map(input.loops.map((l) => [l.id, l.alert_days ?? [2, 1, 0]]));
  const out: Array<AgendaItem & { daysOut: number }> = [];
  for (const it of items) {
    if (it.done) continue;
    const daysOut = daysBetween(today, it.date);
    const allowed = it.kind === "loop" && it.refId ? loopAlerts.get(it.refId) ?? [2, 1, 0] : [2, 1, 0];
    if (allowed.includes(daysOut)) out.push({ ...it, daysOut });
  }
  return out;
}

/** One-line summary for a push notification. Contains no private values. */
export function reminderText(reminders: ReadonlyArray<{ daysOut: number }>): { title: string; body: string } | null {
  if (reminders.length === 0) return null;
  const today = reminders.filter((r) => r.daysOut === 0).length;
  const soon = reminders.length - today;
  const parts: string[] = [];
  if (today) parts.push(`${today} due today`);
  if (soon) parts.push(`${soon} coming up in the next 2 days`);
  return { title: "Secretary", body: `${parts.join(", ")}. Tap to see what to do.` };
}
