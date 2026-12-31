import { describe, expect, it } from "vitest";
import {
  addDays,
  alertDates,
  daysBetween,
  dueToday,
  fromDayNumber,
  isYMD,
  matchesSchedule,
  monthlyOccurrence,
  nextMonthly,
  nextOccurrence,
  nextWeekday,
  occurrencesBetween,
  parseYMD,
  targetsInWindow,
  toDayNumber,
  todayInZone,
  weekdayOf,
} from "@/lib/loops";

describe("calendar arithmetic", () => {
  it("round-trips day numbers against Date.UTC for 1900-2100", () => {
    for (let n = toDayNumber("1900-01-01"); n <= toDayNumber("2100-12-31"); n += 1) {
      const iso = new Date(n * 86400000).toISOString().slice(0, 10);
      if (fromDayNumber(n) !== iso) throw new Error(`mismatch at ${n}: ${fromDayNumber(n)} vs ${iso}`);
      if (toDayNumber(iso) !== n) throw new Error(`toDayNumber mismatch at ${iso}`);
    }
    expect(toDayNumber("1970-01-01")).toBe(0);
  });

  it("matches Date.getUTCDay for weekday (Mon=0)", () => {
    for (let n = 0; n < 3000; n += 7 * 13 + 1) {
      const d = fromDayNumber(n);
      const js = new Date(n * 86400000).getUTCDay(); // Sun=0
      expect(weekdayOf(d)).toBe((js + 6) % 7);
    }
    expect(weekdayOf("2027-01-07")).toBe(3); // a Thursday
  });

  it("rejects malformed and impossible dates", () => {
    for (const bad of ["2027-02-29", "2027-13-01", "2027-1-01", "20270101", "2027-04-31", "", "2027-00-10"]) {
      expect(() => parseYMD(bad)).toThrow(RangeError);
      expect(isYMD(bad)).toBe(false);
    }
    expect(isYMD("2028-02-29")).toBe(true);
  });

  it("adds days across month, year and leap boundaries", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2027-01-01", 365)).toBe("2028-01-01");
    expect(daysBetween("2028-01-01", "2029-01-01")).toBe(366);
    expect(() => addDays("2027-01-01", 1.5)).toThrow(RangeError);
  });
});

describe("monthly clamp", () => {
  it("clamps day 31 to February's end, honouring leap years", () => {
    expect(monthlyOccurrence(2027, 2, 31)).toBe("2027-02-28");
    expect(monthlyOccurrence(2028, 2, 31)).toBe("2028-02-29");
    expect(monthlyOccurrence(2100, 2, 29)).toBe("2100-02-28"); // century, not leap
    expect(monthlyOccurrence(2000, 2, 30)).toBe("2000-02-29"); // 400-year leap
    expect(monthlyOccurrence(2027, 4, 31)).toBe("2027-04-30");
    expect(() => monthlyOccurrence(2027, 1, 0)).toThrow(RangeError);
    expect(() => monthlyOccurrence(2027, 1, 32)).toThrow(RangeError);
  });

  it("moves Jan 31 to Feb 28 / Feb 29 (2028 leap)", () => {
    expect(nextMonthly("2027-01-31", 31)).toBe("2027-02-28");
    expect(nextMonthly("2028-01-31", 31)).toBe("2028-02-29");
    expect(nextMonthly("2028-02-29", 31)).toBe("2028-03-31");
  });

  it("rolls the year over", () => {
    expect(nextMonthly("2027-12-27", 1)).toBe("2028-01-01");
    expect(nextMonthly("2027-12-31", 27)).toBe("2028-01-27");
    expect(nextMonthly("2027-12-01", 1, true)).toBe("2027-12-01");
    expect(nextMonthly("2027-12-01", 1)).toBe("2028-01-01");
  });
});

describe("weekly", () => {
  it("finds Thursdays strictly after, or inclusive", () => {
    expect(nextWeekday("2027-01-07", 3)).toBe("2027-01-14");
    expect(nextWeekday("2027-01-07", 3, true)).toBe("2027-01-07");
    expect(nextWeekday("2027-12-31", 3)).toBe("2028-01-06");
    expect(() => nextWeekday("2027-01-07", 7)).toThrow(RangeError);
  });

  it("lists every Thursday in 2027 (52) and each is a Thursday", () => {
    const thursdays = occurrencesBetween({ type: "weekly", weekday: 3 }, "2027-01-01", "2027-12-31");
    expect(thursdays).toHaveLength(52);
    expect(thursdays[0]).toBe("2027-01-07");
    expect(thursdays.at(-1)).toBe("2027-12-30");
    for (const d of thursdays) expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(4);
  });
});

describe("occurrencesBetween", () => {
  it("is inclusive on both ends and clamps day 31", () => {
    const s = { type: "monthly", day: 31 } as const;
    expect(occurrencesBetween(s, "2028-01-31", "2028-06-30")).toEqual([
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
      "2028-04-30",
      "2028-05-31",
      "2028-06-30",
    ]);
    expect(occurrencesBetween(s, "2028-02-01", "2028-01-01")).toEqual([]);
  });

  it("agrees with matchesSchedule on every day of 2027-2028", () => {
    for (const s of [{ type: "monthly", day: 30 }, { type: "monthly", day: 1 }, { type: "weekly", weekday: 6 }] as const) {
      const occ = new Set(occurrencesBetween(s, "2027-01-01", "2028-12-31"));
      for (let d = "2027-01-01"; d <= "2028-12-31"; d = addDays(d, 1)) {
        if (occ.has(d) !== matchesSchedule(d, s)) throw new Error(`${JSON.stringify(s)} disagrees on ${d}`);
      }
      expect(occ.size).toBeGreaterThan(20);
    }
  });

  it("nextOccurrence rejects unknown schedule types", () => {
    expect(() => nextOccurrence({ type: "yearly" } as never, "2027-01-01")).toThrow(RangeError);
  });
});

describe("alerts", () => {
  it("computes 2/1/0 alert dates across a month and year boundary", () => {
    expect(alertDates("2028-01-01")).toEqual({ 2: "2027-12-30", 1: "2027-12-31", 0: "2028-01-01" });
    expect(alertDates("2028-03-01")).toEqual({ 2: "2028-02-28", 1: "2028-02-29", 0: "2028-03-01" });
  });

  it("dueToday returns 2, 1, 0 or null", () => {
    expect(dueToday("2027-12-30", "2028-01-01")).toBe(2);
    expect(dueToday("2027-12-31", "2028-01-01")).toBe(1);
    expect(dueToday("2028-01-01", "2028-01-01")).toBe(0);
    expect(dueToday("2027-12-29", "2028-01-01")).toBeNull();
    expect(dueToday("2028-01-02", "2028-01-01")).toBeNull();
  });

  it("targetsInWindow finds the 1st from the 30th of December", () => {
    expect(targetsInWindow("2027-12-30", { type: "monthly", day: 1 })).toEqual([["2028-01-01", 2]]);
    expect(targetsInWindow("2027-02-26", { type: "monthly", day: 31 })).toEqual([["2027-02-28", 2]]);
    expect(targetsInWindow("2027-01-12", { type: "monthly", day: 1 })).toEqual([]);
  });
});

describe("todayInZone", () => {
  it("reads the Los Angeles calendar date, not the UTC one", () => {
    // 2027-01-01T05:00Z is still Dec 31 at 21:00 PST.
    expect(todayInZone("America/Los_Angeles", new Date("2027-01-01T05:00:00Z"))).toBe("2026-12-31");
    expect(todayInZone("America/Los_Angeles", new Date("2027-01-01T08:00:00Z"))).toBe("2027-01-01");
    // Summer: UTC-7, so 06:59Z on Jul 2 is Jul 1.
    expect(todayInZone("America/Los_Angeles", new Date("2027-07-02T06:59:00Z"))).toBe("2027-07-01");
    expect(todayInZone("America/Los_Angeles", new Date("2027-07-02T07:00:00Z"))).toBe("2027-07-02");
    expect(todayInZone("UTC", new Date("2027-01-01T05:00:00Z"))).toBe("2027-01-01");
  });
});
