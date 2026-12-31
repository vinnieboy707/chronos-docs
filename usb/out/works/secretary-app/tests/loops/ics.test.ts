import ICAL from "ical.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  LOOP_TEMPLATES,
  VTIMEZONE_LOS_ANGELES,
  addDays,
  buildCalendar,
  buildRecurringEvent,
  buildRecurringEvents,
  escapeText,
  foldLine,
  formatUtc,
  loopEvent,
  occurrencesBetween,
  rruleForSchedule,
  rrulesForSchedule,
  triggerValue,
  utf8Length,
  zonedTimeToUtc,
  type IcsEvent,
  type Schedule,
  type YMD,
} from "@/lib/loops";

const NOW = new Date("2026-12-20T18:30:05.123Z");

function physicalLines(ics: string): string[] {
  expect(ics.endsWith("\r\n")).toBe(true);
  return ics.slice(0, -2).split("\r\n");
}

function assertWellFormed(ics: string): void {
  // No bare CR or LF anywhere.
  expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  for (const line of physicalLines(ics)) {
    if (utf8Length(line) > 75) throw new Error(`line over 75 octets: ${line}`);
  }
}

/** Parse with ical.js (independent parser) after registering our own VTIMEZONE. */
function parseIcal(ics: string): ICAL.Component {
  return new ICAL.Component(ICAL.parse(ics));
}

beforeAll(() => {
  const vcal = new ICAL.Component(ICAL.parse(`BEGIN:VCALENDAR\r\n${VTIMEZONE_LOS_ANGELES}\r\nEND:VCALENDAR\r\n`));
  const vtz = vcal.getFirstSubcomponent("vtimezone");
  if (!vtz) throw new Error("no vtimezone");
  ICAL.TimezoneService.register(new ICAL.Timezone(vtz));
});

function ymdOf(t: ICAL.Time): YMD {
  return `${String(t.year).padStart(4, "0")}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
}

describe("text escaping", () => {
  it("escapes backslash, semicolon, comma and newlines; drops control chars", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf\rg")).toBe("a\\\\b\\;c\\,d\\ne\\nf\\ng");
    expect(escapeText("tab\there\u0007bell\u007f")).toBe("tab\therebell");
    expect(escapeText("C:\\n")).toBe("C:\\\\n"); // a literal backslash-n stays two characters
  });
});

describe("line folding", () => {
  it("leaves a 75-octet line alone and folds a 76-octet one", () => {
    const l75 = "X".repeat(75);
    expect(foldLine(l75)).toBe(l75);
    expect(foldLine(l75 + "Y")).toBe(`${l75}\r\n Y`);
  });

  it("folds at exactly 75 octets without splitting a multibyte character", () => {
    // 73 ASCII + "é" (2 bytes) = 75 octets: fits exactly.
    const exact = "A".repeat(73) + "é";
    expect(foldLine(exact)).toBe(exact);
    // 74 ASCII + "é": the 2-byte char would straddle octet 75, so it moves down whole.
    const folded = foldLine("A".repeat(74) + "é");
    expect(folded).toBe(`${"A".repeat(74)}\r\n é`);
    // 4-byte emoji at the boundary.
    const emoji = foldLine("B".repeat(73) + "😀" + "C");
    const [first, second] = emoji.split("\r\n");
    expect(utf8Length(first)).toBe(73);
    expect(second).toBe(" 😀C");
  });

  it("keeps every continuation line within 75 octets including the leading space", () => {
    const long = "SUMMARY:" + "日本語のテキスト".repeat(40);
    const parts = foldLine(long).split("\r\n");
    expect(parts.length).toBeGreaterThan(5);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    for (const p of parts) expect(utf8Length(p)).toBeLessThanOrEqual(75);
    // After the leading space, 24 three-byte chars fit (73 octets); a 25th would make 76.
    expect(utf8Length(parts[1])).toBe(73);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(long);
  });
});

describe("triggers", () => {
  it("relative to a 09:00 start", () => {
    const start = 9 * 60;
    expect(triggerValue({ daysBefore: 2, atTime: "09:00" }, start)).toBe("-P2D");
    expect(triggerValue({ daysBefore: 1, atTime: "09:00" }, start)).toBe("-P1D");
    expect(triggerValue({ daysBefore: 0, atTime: "09:00" }, start)).toBe("PT0S");
    expect(triggerValue({ daysBefore: 0, atTime: "08:30" }, start)).toBe("-PT30M");
    expect(triggerValue({ daysBefore: 0, atTime: "10:15" }, start)).toBe("PT1H15M");
    expect(triggerValue(15, start)).toBe("-PT15M");
    expect(triggerValue(0, start)).toBe("PT0S");
  });

  it("relative to an all-day (midnight) start", () => {
    expect(triggerValue({ daysBefore: 2, atTime: "09:00" }, 0)).toBe("-P1DT15H");
    expect(triggerValue({ daysBefore: 0, atTime: "09:00" }, 0)).toBe("PT9H");
    expect(() => triggerValue({ daysBefore: -1, atTime: "09:00" }, 0)).toThrow(RangeError);
    expect(() => triggerValue({ daysBefore: 1, atTime: "25:00" }, 0)).toThrow(RangeError);
  });
});

describe("rrules", () => {
  it("writes portable rules for clamped days 29-31", () => {
    expect(rruleForSchedule({ type: "monthly", day: 27 })).toBe("FREQ=MONTHLY;BYMONTHDAY=27");
    expect(rruleForSchedule({ type: "monthly", day: 31 })).toBe("FREQ=MONTHLY;BYMONTHDAY=-1");
    expect(rrulesForSchedule({ type: "monthly", day: 29 })).toEqual([
      "FREQ=MONTHLY;BYMONTH=1,3,4,5,6,7,8,9,10,11,12;BYMONTHDAY=29",
      "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1",
    ]);
    expect(() => rruleForSchedule({ type: "monthly", day: 30 })).toThrow(/two rules/);
    expect(() =>
      buildRecurringEvent({ uid: "u", schedule: { type: "monthly", day: 30 }, from: "2027-01-01", summary: "s" }),
    ).toThrow(RangeError);
    expect(rruleForSchedule({ type: "weekly", weekday: 3 })).toBe("FREQ=WEEKLY;BYDAY=TH");
    expect(rruleForSchedule({ type: "weekly", weekday: 6 })).toBe("FREQ=WEEKLY;BYDAY=SU");
  });

  it("buildRecurringEvent starts on the first occurrence on or after `from`", () => {
    const ev = buildRecurringEvent({ uid: "u", schedule: { type: "monthly", day: 31 }, from: "2027-02-01", summary: "s" });
    expect(ev.date).toBe("2027-02-28");
    const split = buildRecurringEvents({ uid: "u@x", schedule: { type: "monthly", day: 30 }, from: "2027-02-01", summary: "s" });
    expect(split.map((e) => [e.uid, e.date])).toEqual([
      ["u@x", "2027-03-30"],
      ["u-feb@x", "2027-02-28"],
    ]);
    const th = buildRecurringEvent({ uid: "u", schedule: { type: "weekly", weekday: 3 }, from: "2027-01-07", summary: "s" });
    expect(th.date).toBe("2027-01-07");
  });

  it("writes UNTIL in UTC for timed series and as a DATE for all-day series", () => {
    const timed = buildRecurringEvent({
      uid: "u",
      schedule: { type: "monthly", day: 1 },
      from: "2027-01-01",
      time: "09:00",
      until: "2027-06-01",
      summary: "s",
    });
    expect(timed.rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20270601T160000Z");
    const allDay = buildRecurringEvent({ uid: "u", schedule: { type: "monthly", day: 1 }, from: "2027-01-01", until: "2027-06-01", summary: "s" });
    expect(allDay.rrule).toBe("FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20270601");
    expect(() =>
      buildRecurringEvent({ uid: "u", schedule: { type: "monthly", day: 1 }, from: "2027-01-01", count: 0, summary: "s" }),
    ).toThrow(RangeError);
  });
});

describe("zonedTimeToUtc", () => {
  it("handles standard, daylight, the gap and the overlap", () => {
    expect(zonedTimeToUtc("2027-01-01", "09:00").toISOString()).toBe("2027-01-01T17:00:00.000Z");
    expect(zonedTimeToUtc("2027-07-01", "09:00").toISOString()).toBe("2027-07-01T16:00:00.000Z");
    // 2027-03-14 02:30 does not exist; read with PST -> 10:30Z (03:30 PDT).
    expect(zonedTimeToUtc("2027-03-14", "02:30").toISOString()).toBe("2027-03-14T10:30:00.000Z");
    // 2027-11-07 01:30 happens twice; the first is PDT -> 08:30Z.
    expect(zonedTimeToUtc("2027-11-07", "01:30").toISOString()).toBe("2027-11-07T08:30:00.000Z");
    expect(formatUtc(NOW)).toBe("20261220T183005Z");
  });
});

describe("buildCalendar output", () => {
  const tricky = "Line one; with, commas\nLine two \\ backslash — ünïcödé 日本語 😀 ".repeat(4);
  const events: IcsEvent[] = [
    ...LOOP_TEMPLATES.map((t) => loopEvent(t, "2027-01-01")),
    { uid: "allday-1@test", date: "2027-02-28", summary: "All day; test", description: tricky, alarms: [{ daysBefore: 1, atTime: "09:00" }] },
    { uid: "late@test", date: "2027-12-31", time: "23:50", durationMinutes: 20, summary: "Crosses midnight", alarms: [15] },
  ];
  const ics = buildCalendar({ name: "My loops, 2027", events, now: NOW });

  it("is CRLF-terminated, folded and has the required headers", () => {
    assertWellFormed(ics);
    const lines = physicalLines(ics);
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.at(-1)).toBe("END:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines.some((l) => l.startsWith("PRODID:"))).toBe(true);
    expect(lines).toContain("X-WR-CALNAME:My loops\\, 2027");
    expect(lines.filter((l) => l === "BEGIN:VTIMEZONE")).toHaveLength(1);
    expect(lines.filter((l) => l === "DTSTAMP:20261220T183005Z")).toHaveLength(events.length);
    expect(lines).toContain("DTEND;TZID=America/Los_Angeles:20280101T001000");
    expect(lines).toContain("DTSTART;VALUE=DATE:20270228");
    expect(lines).toContain("DTEND;VALUE=DATE:20270301");
  });

  it("omits VTIMEZONE when every event is all-day", () => {
    const allDay = buildCalendar({ name: "x", events: [{ uid: "a", date: "2027-01-01", summary: "s" }], now: NOW });
    expect(allDay).not.toContain("VTIMEZONE");
    expect(() => buildCalendar({ name: "x", events: [{ uid: "", date: "2027-01-01", summary: "s" }] })).toThrow();
    expect(() =>
      buildCalendar({ name: "x", events: [{ uid: "a", date: "2027-01-01", time: "9:00", summary: "s" }] }),
    ).toThrow(RangeError);
  });

  describe("second route: parsed by ical.js", () => {
    const vcal = parseIcal(ics);
    const vevents = vcal.getAllSubcomponents("vevent");

    it("finds every event with its unescaped text", () => {
      expect(vevents).toHaveLength(events.length);
      // ical.js keeps unknown X- properties raw, so the TEXT escape is still visible.
      expect(vcal.getFirstPropertyValue("x-wr-calname")).toBe("My loops\\, 2027");
      expect(vcal.getFirstPropertyValue("prodid")).toBe("-//Secretary App//Loops 1.0//EN");
      const allDay = new ICAL.Event(vevents[7]);
      expect(allDay.summary).toBe("All day; test");
      expect(allDay.description).toBe(tricky);
      const first = new ICAL.Event(vevents[0]);
      expect(first.uid).toBe("loop-1@secretary.app");
      expect(first.description).toContain("\n1. Open each grant portal");
    });

    it("reads DTSTART as 09:00 Los Angeles time at the right UTC instant", () => {
      for (const [i, t] of LOOP_TEMPLATES.entries()) {
        const ev = new ICAL.Event(vevents[i]);
        const first = occurrencesBetween(t.schedule, "2027-01-01", "2027-01-31")[0];
        expect(ymdOf(ev.startDate)).toBe(first);
        expect(ev.startDate.hour).toBe(9);
        expect(ev.startDate.zone?.tzid).toBe("America/Los_Angeles");
        expect(ev.startDate.toJSDate().toISOString()).toBe(zonedTimeToUtc(first, "09:00").toISOString());
        expect(ev.endDate.toJSDate().getTime() - ev.startDate.toJSDate().getTime()).toBe(t.minutes * 60000);
      }
      const allDay = new ICAL.Event(vevents[7]);
      expect(allDay.startDate.isDate).toBe(true);
      expect(ymdOf(allDay.startDate)).toBe("2027-02-28");
    });

    it("expands each loop's RRULE over 24 months exactly like occurrencesBetween", () => {
      for (const [i, t] of LOOP_TEMPLATES.entries()) {
        const ev = new ICAL.Event(vevents[i]);
        expect(ev.isRecurring()).toBe(true);
        const start = ymdOf(ev.startDate);
        const end = addDays(start, 730);
        const it2 = ev.iterator();
        const got: YMD[] = [];
        for (let next = it2.next(); next; next = it2.next()) {
          const d = ymdOf(next);
          if (d > end) break;
          expect(next.hour).toBe(9);
          got.push(d);
        }
        const want = occurrencesBetween(t.schedule, start, end);
        expect(got).toEqual(want);
        expect(got.length).toBeGreaterThanOrEqual(24);
      }
    });

    it("parses the VALARM triggers as 2 days, 1 day and 0 before", () => {
      for (const [i, t] of LOOP_TEMPLATES.entries()) {
        const alarms = vevents[i].getAllSubcomponents("valarm");
        expect(alarms.map((a) => a.getFirstPropertyValue("action"))).toEqual(["DISPLAY", "DISPLAY", "DISPLAY"]);
        const secs = alarms.map((a) => (a.getFirstPropertyValue("trigger") as ICAL.Duration).toSeconds());
        expect(secs).toEqual([-172800, -86400, 0]);
        expect(alarms.map((a) => a.getFirstPropertyValue("description"))).toEqual([
          `In 2 days: ${t.name}`,
          `Tomorrow: ${t.name}`,
          `Today: ${t.name}`,
        ]);
      }
      const allDayAlarm = vevents[7].getFirstSubcomponent("valarm");
      expect((allDayAlarm?.getFirstPropertyValue("trigger") as ICAL.Duration).toSeconds()).toBe(-15 * 3600);
      const late = vevents[8].getFirstSubcomponent("valarm");
      expect((late?.getFirstPropertyValue("trigger") as ICAL.Duration).toSeconds()).toBe(-900);
    });
  });

  it("second route: clamped days 28-31 expand like the engine for 24 months", () => {
    for (const day of [28, 29, 30, 31]) {
      const schedule: Schedule = { type: "monthly", day };
      for (const time of ["09:00", undefined]) {
        const evs = buildRecurringEvents({ uid: `d${day}@t`, schedule, from: "2027-01-01", time, summary: `day ${day}` });
        expect(evs).toHaveLength(day === 29 || day === 30 ? 2 : 1);
        const doc = buildCalendar({ name: "c", events: evs, now: NOW });
        assertWellFormed(doc);
        const got: YMD[] = [];
        for (const v of parseIcal(doc).getAllSubcomponents("vevent")) {
          const iter = new ICAL.Event(v).iterator();
          for (let n = iter.next(); n && ymdOf(n) <= "2028-12-31"; n = iter.next()) got.push(ymdOf(n));
        }
        got.sort();
        const want = occurrencesBetween(schedule, "2027-01-01", "2028-12-31");
        expect(got).toEqual(want);
        expect(got).toHaveLength(24);
        if (day >= 29) expect(got).toContain("2028-02-29");
        if (day >= 29) expect(got).toContain("2027-02-28");
      }
    }
  });

  it("second route: COUNT on a split schedule keeps the total", () => {
    const evs = buildRecurringEvents({ uid: "c@t", schedule: { type: "monthly", day: 30 }, from: "2027-01-01", time: "09:00", count: 3, summary: "s" });
    const got: YMD[] = [];
    for (const v of parseIcal(buildCalendar({ name: "c", events: evs, now: NOW })).getAllSubcomponents("vevent")) {
      const iter = new ICAL.Event(v).iterator();
      for (let n = iter.next(); n && got.length < 20; n = iter.next()) got.push(ymdOf(n));
    }
    expect(got.sort()).toEqual(["2027-01-30", "2027-02-28", "2027-03-30"]);
  });

  it("second route: COUNT and UNTIL stop the series where expected", () => {
    const counted = loopEvent(LOOP_TEMPLATES[3], "2027-01-01", { count: 5 });
    const until = loopEvent(LOOP_TEMPLATES[0], "2027-01-01", { until: "2027-06-01" });
    const parsed = parseIcal(buildCalendar({ name: "c", events: [counted, until], now: NOW }))
      .getAllSubcomponents("vevent")
      .map((v) => {
        const iter = new ICAL.Event(v).iterator();
        const out: YMD[] = [];
        for (let n = iter.next(); n && out.length < 50; n = iter.next()) out.push(ymdOf(n));
        return out;
      });
    expect(parsed[0]).toEqual(["2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28", "2027-02-04"]);
    expect(parsed[1]).toEqual(["2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01", "2027-06-01"]);
  });
});
