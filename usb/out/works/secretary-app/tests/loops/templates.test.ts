import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LOOP_TEMPLATES,
  PROVIDER_DEFAULTS,
  TIERS,
  describeSchedule,
  loopTemplateById,
  tierById,
} from "@/lib/loops";
import { REF_ENGINE } from "../refpath";

const TIERS_JSON = `${REF_ENGINE}/config/tiers.json`;

describe("catalogue shape", () => {
  it("has six tiers with the agreed names", () => {
    expect(TIERS.map((t) => `${t.id} ${t.name}`)).toEqual([
      "1 Grants & funding",
      "2 Phone & insurance",
      "3 Bank & credit",
      "4 Groceries & rebates",
      "5 Gear & returns",
      "6 Streaming & tickets",
    ]);
    expect(() => tierById(7)).toThrow(RangeError);
  });

  it("has the seven staggered tasks at 09:00 on 1, 5, 10, Thu, 15, 20, 27", () => {
    expect(LOOP_TEMPLATES).toHaveLength(7);
    expect(LOOP_TEMPLATES.map((t) => (t.schedule.type === "monthly" ? t.schedule.day : "Thu"))).toEqual([
      1, 5, 10, "Thu", 15, 20, 27,
    ]);
    for (const t of LOOP_TEMPLATES) {
      expect(t.time).toBe("09:00");
      expect(t.steps.length).toBeGreaterThanOrEqual(3);
      expect(t.steps.length).toBeLessThanOrEqual(5);
      expect(t.summary.length).toBeGreaterThan(20);
      expect(TIERS.some((x) => x.id === t.tier)).toBe(true);
      // Generic: no phone numbers, emails or links.
      const text = [t.summary, ...t.steps].join(" ");
      expect(text).not.toMatch(/@|https?:|www\.|\d{3}[-. ]\d{3,4}/);
    }
    expect(new Set(LOOP_TEMPLATES.map((t) => t.id)).size).toBe(7);
    expect(loopTemplateById(4).schedule).toEqual({ type: "weekly", weekday: 3 });
    expect(() => loopTemplateById(99)).toThrow(RangeError);
  });

  it("marks insurance as the only zero-lapse provider", () => {
    expect(PROVIDER_DEFAULTS.filter((p) => p.zeroLapseCritical).map((p) => p.providerName)).toEqual([
      "Auto insurance (6-month term)",
    ]);
  });

  it("describes schedules in plain English", () => {
    expect(describeSchedule({ type: "weekly", weekday: 3 })).toBe("Every Thursday");
    expect(describeSchedule({ type: "monthly", day: 1 })).toBe("Every month on the 1st");
    expect(describeSchedule({ type: "monthly", day: 22 })).toBe("Every month on the 22nd");
    expect(describeSchedule({ type: "monthly", day: 13 })).toBe("Every month on the 13th");
    expect(describeSchedule({ type: "monthly", day: 31 })).toBe(
      "Every month on the 31st (or the last day of shorter months)",
    );
  });
});

describe.skipIf(!existsSync(TIERS_JSON))("matches the engine's tiers.json", () => {
  interface RawTask {
    id: number;
    tier: number;
    name: string;
    schedule: { type: string; day?: number; weekday?: number };
    time: string;
    minutes: number;
    action_type: string;
    contact_key: string;
  }
  interface RawProvider {
    provider_name: string;
    tier: number;
    parent_network: string | null;
    window_days: number;
    overlap_days_before: number;
    cooldown_days: number;
    requires_card: number;
    zero_lapse_critical: number;
    contact_key: string;
  }
  const raw = JSON.parse(readFileSync(TIERS_JSON, "utf8")) as {
    timezone: string;
    recurring_tasks: RawTask[];
    provider_defaults: RawProvider[];
  };

  it("uses the same time zone", () => {
    expect(raw.timezone).toBe("America/Los_Angeles");
  });

  it("ports every recurring task field for field", () => {
    expect(
      LOOP_TEMPLATES.map((t) => ({
        id: t.id,
        tier: t.tier,
        name: t.name,
        schedule: t.schedule,
        time: t.time,
        minutes: t.minutes,
        action_type: t.actionType,
        contact_key: t.contactKey,
      })),
    ).toEqual(raw.recurring_tasks);
  });

  it("ports every provider default field for field", () => {
    expect(
      PROVIDER_DEFAULTS.map((p) => ({
        provider_name: p.providerName,
        tier: p.tier,
        parent_network: p.parentNetwork,
        window_days: p.windowDays,
        overlap_days_before: p.overlapDaysBefore,
        cooldown_days: p.cooldownDays,
        requires_card: p.requiresCard ? 1 : 0,
        zero_lapse_critical: p.zeroLapseCritical ? 1 : 0,
        contact_key: p.contactKey,
      })),
    ).toEqual(raw.provider_defaults);
  });
});
