import { describe, expect, it } from "vitest";
import { buildAgenda, reminderText, remindersFor } from "@/lib/agenda";

const grants = { id: "L1", name: "Grants portal check", schedule: { type: "monthly" as const, day: 1 }, started_on: "2026-12-01" };
const lastDay = { id: "L2", name: "Month end", schedule: { type: "monthly" as const, day: 31 }, started_on: "2026-01-01" };
const thursday = { id: "L3", name: "Rebates", schedule: { type: "weekly" as const, weekday: 3 }, started_on: "2026-12-20", alert_days: [0] };

describe("buildAgenda", () => {
  it("lists loop occurrences in range, clamps month ends and respects start date", () => {
    const items = buildAgenda({ loops: [grants, lastDay, thursday] }, "2027-02-01", "2027-02-28");
    const dates = items.map((i) => `${i.refId}:${i.date}`);
    expect(dates).toContain("L1:2027-02-01");
    expect(dates).toContain("L2:2027-02-28"); // 31 clamps to Feb 28
    expect(dates.filter((d) => d.startsWith("L3:"))).toEqual(["L3:2027-02-04", "L3:2027-02-11", "L3:2027-02-18", "L3:2027-02-25"]);
    expect(buildAgenda({ loops: [thursday] }, "2026-12-01", "2026-12-20")).toEqual([]); // starts after the window
  });

  it("marks done checkpoints and adds cycle and submission dates", () => {
    const items = buildAgenda(
      {
        loops: [grants],
        done: [{ loop_id: "L1", due_on: "2027-01-01" }],
        cycles: [{ id: "C1", provider_name: "Auto insurance", start_on: "2026-08-01", hard_expire_on: "2027-01-28", overlap_days: 21, zero_lapse: true }],
        submissions: [{ id: "S1", title: "Housing grant", due_on: "2027-01-15" }, { id: "S2", title: "No date", due_on: null }],
      },
      "2027-01-01",
      "2027-01-31",
    );
    expect(items.find((i) => i.key === "loop-L1-2027-01-01")?.done).toBe(true);
    const handoff = items.find((i) => i.kind === "cycle_handoff");
    expect(handoff?.date).toBe("2027-01-07");
    expect(handoff?.title).toContain("no gap allowed");
    expect(items.find((i) => i.kind === "cycle_end")?.date).toBe("2027-01-28");
    expect(items.filter((i) => i.kind === "submission_due").map((i) => i.title)).toEqual(["Due: Housing grant"]);
    expect(items.map((i) => i.date)).toEqual([...items.map((i) => i.date)].sort());
  });
});

describe("remindersFor", () => {
  it("fires 2 days, 1 day and day-of, skips done items, honours a loop's own alert days", () => {
    expect(remindersFor({ loops: [grants] }, "2026-12-30").map((r) => r.daysOut)).toEqual([2]);
    expect(remindersFor({ loops: [grants] }, "2026-12-31").map((r) => r.daysOut)).toEqual([1]);
    expect(remindersFor({ loops: [grants] }, "2027-01-01").map((r) => r.daysOut)).toEqual([0]);
    expect(remindersFor({ loops: [grants] }, "2026-12-28")).toEqual([]);
    expect(remindersFor({ loops: [grants], done: [{ loop_id: "L1", due_on: "2027-01-01" }] }, "2027-01-01")).toEqual([]);
    // Thursday loop only alerts on the day (2026-12-24 is a Thursday)
    expect(remindersFor({ loops: [thursday] }, "2026-12-22")).toEqual([]);
    expect(remindersFor({ loops: [thursday] }, "2026-12-24").map((r) => r.daysOut)).toEqual([0]);
  });

  it("writes a push text without any names or values", () => {
    expect(reminderText([])).toBeNull();
    const t = reminderText([{ daysOut: 0 }, { daysOut: 2 }, { daysOut: 1 }])!;
    expect(t.body).toBe("1 due today, 2 coming up in the next 2 days. Tap to see what to do.");
  });
});
