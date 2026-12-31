import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { buildFeedIcs, loopAlarms } from "@/lib/feed";

const data = {
  timezone: "America/Los_Angeles",
  loops: [
    { id: "11111111-1111-1111-1111-111111111111", name: "Grants portal check and document staging", tier: 1, schedule: { type: "monthly" as const, day: 1 }, start_time: "09:00", minutes: 10, alert_days: [2, 1, 0], started_on: "2026-12-20", template_id: "1" },
    { id: "22222222-2222-2222-2222-222222222222", name: "Rebates", tier: 4, schedule: { type: "weekly" as const, weekday: 3 }, start_time: "09:00", minutes: 5, alert_days: [0], started_on: "2026-12-20", template_id: null },
  ],
  cycles: [{ id: "c1", provider_name: "Auto insurance", start_on: "2026-08-01", hard_expire_on: "2027-01-28", overlap_days: 21, zero_lapse: true }],
  submissions: [{ id: "s1", title: "Housing grant", due_on: "2027-01-15" }],
};

describe("calendar feed", () => {
  const ics = buildFeedIcs(data, new Date("2026-12-20T18:00:00Z"));

  it("contains loops as recurring events plus cycle and deadline events", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("RRULE:FREQ=MONTHLY;BYMONTHDAY=1");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=TH");
    expect(ics).toContain("SUMMARY:Due: Housing grant");
    expect(ics).toContain("Auto insurance: start the next one now (no gap allowed)");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it("builds alarms from a loop's alert days", () => {
    expect(loopAlarms([0, 2, 1, 2], "09:00")).toEqual([{ daysBefore: 2, atTime: "09:00" }, { daysBefore: 1, atTime: "09:00" }, 0]);
    expect(loopAlarms([0], "07:30")).toEqual([0]);
    expect(loopAlarms([99, -1], "09:00")).toEqual([]);
  });

  it("second route: ical.js or python icalendar parses it and expands the monthly rule", () => {
    let parsed: string | null = null;
    try {
      parsed = execFileSync(
        "python3",
        ["-I", "-c", `
import sys
from icalendar import Calendar
cal = Calendar.from_ical(sys.stdin.read())
ev = [c for c in cal.walk("VEVENT")]
print(len(ev))
print(sorted(str(e.get("SUMMARY")) for e in ev)[0])
print(sum(len(e.walk("VALARM")) for e in ev))
`],
        { input: ics, stdio: ["pipe", "pipe", "ignore"] },
      ).toString();
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      // fall back to ical.js if python icalendar isn't installed
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ICAL = require("ical.js");
      const comp = new ICAL.Component(ICAL.parse(ics));
      const evs = comp.getAllSubcomponents("vevent");
      expect(evs.length).toBe(5);
      const monthly = new ICAL.Event(evs.find((e: { getFirstPropertyValue: (k: string) => string }) => String(e.getFirstPropertyValue("summary")).startsWith("Grants")));
      const it = monthly.iterator();
      const first = [it.next(), it.next(), it.next()].map((t: { toString: () => string }) => t.toString().slice(0, 10));
      expect(first).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
      return;
    }
    const [count, firstSummary, alarms] = parsed.trim().split("\n");
    expect(Number(count)).toBe(5);
    expect(firstSummary).toBe("Auto insurance ends today");
    expect(Number(alarms)).toBe(3 + 1 + 3 * 3);
  });
});
