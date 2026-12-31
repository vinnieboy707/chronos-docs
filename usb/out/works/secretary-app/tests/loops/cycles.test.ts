import { describe, expect, it } from "vitest";
import {
  IllegalTransition,
  PROVIDER_DEFAULTS,
  TRANSITIONS,
  canStart,
  checkTransition,
  computeCycleDates,
  cooldownClearDate,
  overlapTriggerDate,
  planCycle,
  transition,
  zeroLapseOk,
  type CycleRecord,
  type ProviderRule,
} from "@/lib/loops";

const tmobile: ProviderRule = {
  id: 1,
  tier: 2,
  providerName: "T-Mobile trial",
  windowDays: 30,
  overlapDaysBefore: 3,
  cooldownDays: 365,
  parentNetwork: "T-Mobile",
};
const verizon: ProviderRule = { ...tmobile, id: 2, providerName: "Verizon trial", parentNetwork: "Verizon" };
const visible: ProviderRule = { ...tmobile, id: 3, providerName: "Visible trial", windowDays: 15, parentNetwork: "Verizon" };
const insurance: ProviderRule = {
  id: 5,
  tier: 2,
  providerName: "Auto insurance (6-month term)",
  windowDays: 180,
  overlapDaysBefore: 21,
  cooldownDays: 0,
  zeroLapseCritical: true,
  parentNetwork: null,
};
const phone = { id: 10, status: "active" };

describe("cycle dates", () => {
  it("follows the guide's T-Mobile example", () => {
    expect(computeCycleDates("2027-01-01", tmobile)).toEqual({
      start: "2027-01-01",
      overlapTrigger: "2027-01-28",
      hardExpire: "2027-01-31",
      cooldownClear: "2028-01-01",
    });
  });

  it("crosses the leap day", () => {
    expect(computeCycleDates("2028-02-01", tmobile).hardExpire).toBe("2028-03-02");
    expect(overlapTriggerDate("2028-03-02", 3)).toBe("2028-02-28");
    expect(cooldownClearDate("2028-02-29", 365)).toBe("2029-02-28");
  });

  it("rejects negative overlap and cooldown", () => {
    expect(() => overlapTriggerDate("2027-01-31", -1)).toThrow(RangeError);
    expect(() => cooldownClearDate("2027-01-01", -1)).toThrow(RangeError);
  });

  it("has sane dates for every provider default", () => {
    for (const p of PROVIDER_DEFAULTS) {
      const d = computeCycleDates("2027-03-10", { id: 1, ...p });
      expect(d.overlapTrigger <= d.hardExpire).toBe(true);
      expect(d.start < d.hardExpire).toBe(true);
    }
  });
});

describe("zero-lapse", () => {
  it("accepts same-day or earlier, rejects a one-day gap", () => {
    expect(zeroLapseOk("2027-06-30", "2027-06-30")).toBe(true);
    expect(zeroLapseOk("2027-06-30", "2027-06-10")).toBe(true);
    expect(zeroLapseOk("2027-06-30", "2027-07-01")).toBe(false);
  });

  it("planCycle refuses a gap for a zero-lapse provider", () => {
    expect(() =>
      planCycle({ provider: insurance, asset: phone, history: [], start: "2027-07-01", previousExpire: "2027-06-30" }),
    ).toThrow(/zero-lapse/);
    const ok = planCycle({ provider: insurance, asset: phone, history: [], start: "2027-06-30", previousExpire: "2027-06-30" });
    expect(ok.hardExpireDate).toBe("2027-12-27");
    expect(ok.overlapTriggerDate).toBe("2027-12-06");
    expect(ok.status).toBe("planned");
  });

  it("does not apply the zero-lapse check to ordinary providers", () => {
    const c = planCycle({ provider: tmobile, asset: phone, history: [], start: "2027-07-05", previousExpire: "2027-06-30" });
    expect(c.startDate).toBe("2027-07-05");
  });
});

describe("cooldown", () => {
  const past: CycleRecord = {
    assetId: 10,
    providerId: 1,
    status: "completed",
    startDate: "2027-01-01",
    cooldownClearDate: "2028-01-01",
    parentNetwork: "T-Mobile",
  };

  it("blocks until the clear date, then allows", () => {
    const blocked = canStart(tmobile, phone, [past], "2027-12-31");
    expect(blocked).toEqual({ ok: false, reason: "cooldown has not cleared", earliest: "2028-01-01" });
    expect(canStart(tmobile, phone, [past], "2028-01-01").ok).toBe(true);
  });

  it("falls back to start + cooldown when the clear date is missing", () => {
    const noClear = { ...past, cooldownClearDate: null };
    expect(canStart(tmobile, phone, [noClear], "2027-12-31").earliest).toBe("2028-01-01");
  });

  it("reports the latest blocking clear date", () => {
    const later = { ...past, startDate: "2027-03-01", cooldownClearDate: "2028-03-01" };
    expect(canStart(tmobile, phone, [past, later], "2027-06-01").earliest).toBe("2028-03-01");
  });

  it("ignores other assets and other networks", () => {
    expect(canStart(tmobile, { id: 11, status: "active" }, [past], "2027-06-01").ok).toBe(true);
    expect(canStart(verizon, phone, [past], "2027-06-01").ok).toBe(true);
  });

  it("blocks an inactive asset and an open cycle", () => {
    expect(canStart(tmobile, { id: 10, status: "retired" }, [], "2027-06-01").reason).toBe("asset is not active");
    const open = { ...past, status: "active" as const };
    expect(canStart(tmobile, phone, [open], "2029-01-01").reason).toMatch(/open cycle with this provider/);
  });

  it("shares cooldowns across a parent network unless turned off", () => {
    const verizonPast: CycleRecord = {
      assetId: 10,
      providerId: 2,
      status: "expired",
      startDate: "2027-01-01",
      cooldownClearDate: "2028-01-01",
      parentNetwork: "Verizon",
    };
    expect(canStart(visible, phone, [verizonPast], "2027-06-01")).toEqual({
      ok: false,
      reason: "cooldown has not cleared",
      earliest: "2028-01-01",
    });
    expect(canStart(visible, phone, [verizonPast], "2027-06-01", { shareParentNetwork: false }).ok).toBe(true);
    expect(canStart(visible, phone, [{ ...verizonPast, status: "active" }], "2027-06-01").reason).toMatch(/network/);
  });

  it("planCycle throws when the cooldown blocks", () => {
    expect(() => planCycle({ provider: tmobile, asset: phone, history: [past], start: "2027-06-01" })).toThrow(
      /cooldown has not cleared/,
    );
  });
});

describe("state machine", () => {
  it("allows planned -> active -> completed | expired", () => {
    const c: CycleRecord = { assetId: 1, providerId: 1, status: "planned", startDate: "2027-01-01" };
    const active = transition(c, "active");
    expect(active.status).toBe("active");
    expect(c.status).toBe("planned"); // not mutated
    expect(transition(active, "completed").status).toBe("completed");
    expect(transition(active, "expired").status).toBe("expired");
  });

  it("throws on every illegal pair", () => {
    const all = Object.keys(TRANSITIONS) as Array<keyof typeof TRANSITIONS>;
    let illegal = 0;
    for (const from of all) {
      for (const to of all) {
        if (TRANSITIONS[from].includes(to)) {
          expect(() => checkTransition(from, to)).not.toThrow();
        } else {
          expect(() => checkTransition(from, to)).toThrow(IllegalTransition);
          illegal += 1;
        }
      }
    }
    expect(illegal).toBe(13);
    expect(() => checkTransition("planned", "completed")).toThrow("illegal transition planned -> completed");
    expect(() => checkTransition("bogus", "active")).toThrow(/unknown status/);
    expect(() => checkTransition("active", "bogus")).toThrow(IllegalTransition);
  });

  it("refuses to complete with open checkpoints", () => {
    const active: CycleRecord = { assetId: 1, providerId: 1, status: "active", startDate: "2027-01-01" };
    expect(() => transition(active, "completed", 2)).toThrow(/2 open checkpoint/);
    expect(transition(active, "expired", 2).status).toBe("expired");
  });

  it("planCycle only starts as planned or active", () => {
    expect(() =>
      planCycle({ provider: tmobile, asset: phone, history: [], start: "2027-01-01", status: "completed" as never }),
    ).toThrow(IllegalTransition);
  });
});
