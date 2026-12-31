/**
 * Builds the private calendar feed (.ics) from what the database's sec_feed function returns.
 * Loops become recurring events with alarms; trial hand-offs, trial ends and application
 * deadlines become single all-day or timed events.
 */
import { buildAgenda } from "@/lib/agenda";
import {
  addDays,
  buildCalendar,
  buildRecurringEvents,
  loopTemplateById,
  loopDescription,
  todayInZone,
  type IcsAlarm,
  type IcsEvent,
  type Schedule,
} from "@/lib/loops";

export interface FeedData {
  timezone?: string | null;
  loops: Array<{ id: string; name: string; tier: number; schedule: Schedule; start_time: string; minutes: number; alert_days: number[]; started_on: string; template_id?: string | null }>;
  cycles: Array<{ id: string; provider_name: string; start_on: string; hard_expire_on: string; overlap_days: number; zero_lapse: boolean }>;
  submissions: Array<{ id: string; title: string; due_on: string }>;
}

/** Alarms at 9:00 on each of the loop's alert days. */
export function loopAlarms(alertDays: readonly number[], startTime: string): IcsAlarm[] {
  return [...new Set(alertDays)]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 14)
    .sort((a, b) => b - a)
    .map((d) => (d === 0 ? 0 : { daysBefore: d, atTime: startTime < "09:00" ? startTime : "09:00" }));
}

/** The whole feed as iCalendar text. */
export function buildFeedIcs(data: FeedData, now: Date = new Date(), host = "secretary.app"): string {
  const today = todayInZone(data.timezone ?? undefined, now);
  const events: IcsEvent[] = [];
  for (const l of data.loops) {
    let description = "Open Secretary to see the steps and mark it done.";
    const tid = Number(l.template_id);
    if (Number.isInteger(tid) && tid >= 1 && tid <= 7) {
      try {
        description = `${loopDescription(loopTemplateById(tid))}\n\nOpen Secretary to mark it done.`;
      } catch {
        /* custom loop */
      }
    }
    events.push(
      ...buildRecurringEvents({
        uid: `loop-${l.id}@${host}`,
        schedule: l.schedule,
        from: l.started_on > addDays(today, -60) ? l.started_on : addDays(today, -60),
        time: l.start_time,
        durationMinutes: l.minutes,
        summary: l.name,
        description,
        alarms: loopAlarms(l.alert_days, l.start_time),
      }),
    );
  }
  const items = buildAgenda({ loops: [], cycles: data.cycles, submissions: data.submissions }, addDays(today, -30), addDays(today, 400));
  for (const it of items) {
    events.push({
      uid: `${it.key}@${host}`,
      date: it.date,
      time: it.time ?? undefined,
      durationMinutes: it.minutes ?? 30,
      summary: it.title,
      description:
        it.kind === "submission_due"
          ? "Application deadline. Open Secretary to see the documents and the portal link. You submit it yourself."
          : "Open Secretary for the steps.",
      alarms: [{ daysBefore: 2, atTime: "09:00" }, { daysBefore: 1, atTime: "09:00" }, 0],
    });
  }
  return buildCalendar({ name: "Secretary", events, now });
}
