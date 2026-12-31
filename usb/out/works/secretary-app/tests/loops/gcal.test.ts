import { describe, expect, it } from "vitest";
import { googleCalendarTemplateUrl, googleDates, loopTemplateById, rruleForSchedule } from "@/lib/loops";

describe("googleDates", () => {
  it("formats timed and all-day ranges", () => {
    expect(googleDates({ date: "2027-01-27", time: "09:00" }, { date: "2027-01-27", time: "09:05" })).toBe(
      "20270127T090000/20270127T090500",
    );
    expect(googleDates({ date: "2027-01-27", time: "23:45" })).toBe("20270127T234500/20270128T001500");
    expect(googleDates({ date: "2027-12-31" })).toBe("20271231/20280101");
  });

  it("rejects mixed or backwards ranges", () => {
    expect(() => googleDates({ date: "2027-01-27", time: "09:00" }, { date: "2027-01-28" })).toThrow(RangeError);
    expect(() =>
      googleDates({ date: "2027-01-27", time: "09:00" }, { date: "2027-01-27", time: "08:00" }),
    ).toThrow(RangeError);
    expect(() => googleDates({ date: "2027-01-27", time: "9:00" })).toThrow(RangeError);
  });
});

describe("googleCalendarTemplateUrl", () => {
  const t = loopTemplateById(7);
  const tricky = "Steps: 1) a & b; c, d\n2) 100% done? #tag + more = ok/é";

  it("encodes every parameter so it round-trips through URL parsing", () => {
    const url = googleCalendarTemplateUrl({
      title: t.name,
      details: tricky,
      start: { date: "2027-01-27", time: "09:00" },
      end: { date: "2027-01-27", time: "09:05" },
      recur: rruleForSchedule(t.schedule),
    });
    expect(url.startsWith("https://calendar.google.com/calendar/render?action=TEMPLATE&text=")).toBe(true);
    expect(url).not.toMatch(/[\s#]/);
    const u = new URL(url);
    expect(u.searchParams.get("action")).toBe("TEMPLATE");
    expect(u.searchParams.get("text")).toBe("eSIM trial 3-day overlap handoff");
    expect(u.searchParams.get("details")).toBe(tricky);
    expect(u.searchParams.get("dates")).toBe("20270127T090000/20270127T090500");
    expect(u.searchParams.get("ctz")).toBe("America/Los_Angeles");
    expect(u.searchParams.get("recur")).toBe("RRULE:FREQ=MONTHLY;BYMONTHDAY=27");
    // "+" must be %2B, or Google would read it as a space.
    expect(url).toContain("%2B");
  });

  it("accepts a recur value that already has the RRULE: prefix and omits empty details", () => {
    const url = googleCalendarTemplateUrl({
      title: "x",
      start: { date: "2027-01-07" },
      recur: "RRULE:FREQ=WEEKLY;BYDAY=TH",
    });
    const u = new URL(url);
    expect(u.searchParams.get("recur")).toBe("RRULE:FREQ=WEEKLY;BYDAY=TH");
    expect(u.searchParams.has("details")).toBe(false);
    expect(() =>
      googleCalendarTemplateUrl({ title: "x", start: { date: "2027-01-07" }, recur: "FREQ=DAILY\nX:1" }),
    ).toThrow(RangeError);
  });
});
