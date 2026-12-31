/**
 * Second route: compare the TypeScript port with the Python rotation engine
 * itself (core/scheduler.py, core/state_machine.py), and expand the
 * generated RRULEs with python-dateutil. The engine is imported read-only
 * (`python3 -I -B`, so no bytecode is written next to it). Skips cleanly when
 * the engine folder or python3 is not present (for example in CI).
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LOOP_TEMPLATES,
  PROVIDER_DEFAULTS,
  TRANSITIONS,
  addDays,
  alertDates,
  buildRecurringEvents,
  canStart,
  checkTransition,
  computeCycleDates,
  dueToday,
  monthlyOccurrence,
  nextMonthly,
  nextWeekday,
  occurrencesBetween,
  targetsInWindow,
  weekdayOf,
  zeroLapseOk,
  type CycleRecord,
  type ProviderRule,
  type Schedule,
  type YMD,
} from "@/lib/loops";
import { REF_ENGINE } from "../refpath";

const ENGINE = REF_ENGINE;

function hasPython(mod: string): boolean {
  try {
    execFileSync("python3", ["-I", "-B", "-c", `import ${mod}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const ENGINE_OK = existsSync(`${ENGINE}/core/scheduler.py`) && hasPython("sqlite3");
const DATEUTIL_OK = hasPython("dateutil.rrule");

function runPython(script: string, input: unknown): unknown {
  const out = execFileSync("python3", ["-I", "-B", "-c", script, ENGINE], {
    input: JSON.stringify(input),
    maxBuffer: 64 * 1024 * 1024,
    encoding: "utf8",
  });
  return JSON.parse(out);
}

const PRELUDE = `
import sys, json
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from datetime import date
d = lambda s: date.fromisoformat(s)
iso = lambda x: x.isoformat()
req = json.load(sys.stdin)
`;

const MONTH_DAYS = [1, 5, 10, 15, 20, 27, 28, 29, 30, 31];
const FROM = "2023-12-01";
const TO = "2029-03-31";
const SCHEDULES: Schedule[] = [
  ...LOOP_TEMPLATES.map((t) => t.schedule),
  { type: "monthly", day: 29 },
  { type: "monthly", day: 30 },
  { type: "monthly", day: 31 },
  { type: "weekly", weekday: 6 },
];

function days(): YMD[] {
  const out: YMD[] = [];
  for (let x = FROM; x <= TO; x = addDays(x, 1)) out.push(x);
  return out;
}

describe.skipIf(!ENGINE_OK)("cross-check with core/scheduler.py", () => {
  const script = `${PRELUDE}
from core import scheduler as s
out = {"nm": [], "nmi": [], "nw": [], "nwi": [], "wd": [], "tw": [], "due": [], "alerts": [], "add": [], "mo": []}
cur = d(req["from"]); end = d(req["to"])
while cur <= end:
    out["nm"].append([iso(s.next_monthly(cur, k)) for k in req["monthDays"]])
    out["nmi"].append([iso(s.next_monthly(cur, k, inclusive=True)) for k in req["monthDays"]])
    out["nw"].append([iso(s.next_weekday(cur, w)) for w in range(7)])
    out["nwi"].append([iso(s.next_weekday(cur, w, inclusive=True)) for w in range(7)])
    out["wd"].append(cur.weekday())
    out["tw"].append([[[iso(t), k] for t, k in s.targets_in_window(cur, sch)] for sch in req["schedules"]])
    out["due"].append([s.due_today(cur, s.add_days(cur, k)) for k in range(-1, 4)])
    out["alerts"].append({str(k): iso(v) for k, v in s.alert_dates(cur).items()})
    out["add"].append([iso(s.add_days(cur, n)) for n in (-400, -1, 1, 31, 365, 366)])
    cur = s.add_days(cur, 1)
for y in range(2023, 2031):
    for m in range(1, 13):
        out["mo"].append([iso(s.monthly_occurrence(y, m, k)) for k in range(1, 32)])
print(json.dumps(out))
`;

  it("agrees on every function for every day from 2023-12-01 to 2029-03-31", () => {
    const py = runPython(script, { from: FROM, to: TO, monthDays: MONTH_DAYS, schedules: SCHEDULES }) as {
      nm: string[][];
      nmi: string[][];
      nw: string[][];
      nwi: string[][];
      wd: number[];
      tw: Array<Array<Array<[string, number]>>>;
      due: Array<Array<number | null>>;
      alerts: Array<Record<string, string>>;
      add: string[][];
      mo: string[][];
    };
    const all = days();
    expect(py.wd).toHaveLength(all.length);
    let compared = 0;
    all.forEach((cur, i) => {
      const ts = {
        nm: MONTH_DAYS.map((k) => nextMonthly(cur, k)),
        nmi: MONTH_DAYS.map((k) => nextMonthly(cur, k, true)),
        nw: [0, 1, 2, 3, 4, 5, 6].map((w) => nextWeekday(cur, w)),
        nwi: [0, 1, 2, 3, 4, 5, 6].map((w) => nextWeekday(cur, w, true)),
        wd: weekdayOf(cur),
        tw: SCHEDULES.map((s) => targetsInWindow(cur, s)),
        due: [-1, 0, 1, 2, 3].map((k) => dueToday(cur, addDays(cur, k))),
        alerts: Object.fromEntries(Object.entries(alertDates(cur))),
        add: [-400, -1, 1, 31, 365, 366].map((n) => addDays(cur, n)),
      };
      const pyRow = {
        nm: py.nm[i],
        nmi: py.nmi[i],
        nw: py.nw[i],
        nwi: py.nwi[i],
        wd: py.wd[i],
        tw: py.tw[i],
        due: py.due[i],
        alerts: py.alerts[i],
        add: py.add[i],
      };
      // toEqual on a whole row keeps the run fast; the message names the day on failure.
      if (JSON.stringify(ts) !== JSON.stringify(pyRow)) expect({ day: cur, ...ts }).toEqual({ day: cur, ...pyRow });
      compared += 1;
    });
    expect(compared).toBe(all.length);
    let k = 0;
    for (let y = 2023; y <= 2030; y++) {
      for (let m = 1; m <= 12; m++) {
        const row = Array.from({ length: 31 }, (_, j) => monthlyOccurrence(y, m, j + 1));
        expect(row).toEqual(py.mo[k]);
        k += 1;
      }
    }
  });

  it("agrees that occurrencesBetween matches the engine's matches_schedule over 64 months", () => {
    const py = runPython(
      `${PRELUDE}
from core import scheduler as s
res = []
for sch in req["schedules"]:
    cur = d(req["from"]); end = d(req["to"]); hits = []
    while cur <= end:
        if s.matches_schedule(cur, sch): hits.append(iso(cur))
        cur = s.add_days(cur, 1)
    res.append(hits)
print(json.dumps(res))
`,
      { from: FROM, to: TO, schedules: SCHEDULES },
    ) as string[][];
    SCHEDULES.forEach((s, i) => expect(occurrencesBetween(s, FROM, TO)).toEqual(py[i]));
  });
});

describe.skipIf(!ENGINE_OK)("cross-check with core/state_machine.py", () => {
  const rules: ProviderRule[] = PROVIDER_DEFAULTS.map((p, i) => ({ id: i + 1, ...p }));
  const starts = ["2027-01-01", "2027-12-15", "2028-02-29", "2028-08-31", "2029-03-01"];

  const histories: Array<{ on: YMD; history: CycleRecord[]; assetStatus: string }> = [];
  for (const on of ["2027-06-01", "2027-12-31", "2028-01-01", "2028-03-01"]) {
    histories.push({ on, history: [], assetStatus: "active" });
    histories.push({ on, history: [], assetStatus: "paused" });
    histories.push({
      on,
      assetStatus: "active",
      history: [{ assetId: 1, providerId: 1, status: "completed", startDate: "2027-01-01", cooldownClearDate: "2028-01-01" }],
    });
    histories.push({
      on,
      assetStatus: "active",
      history: [{ assetId: 1, providerId: 1, status: "expired", startDate: "2027-03-01", cooldownClearDate: null }],
    });
    histories.push({
      on,
      assetStatus: "active",
      history: [
        { assetId: 1, providerId: 1, status: "completed", startDate: "2027-01-01", cooldownClearDate: "2028-01-01" },
        { assetId: 1, providerId: 1, status: "completed", startDate: "2027-02-01", cooldownClearDate: "2028-02-01" },
        { assetId: 2, providerId: 1, status: "active", startDate: "2027-02-01", cooldownClearDate: "2028-02-01" },
        { assetId: 1, providerId: 2, status: "active", startDate: "2027-02-01", cooldownClearDate: "2028-02-01" },
      ],
    });
    histories.push({
      on,
      assetStatus: "active",
      history: [{ assetId: 1, providerId: 1, status: "planned", startDate: "2029-01-01", cooldownClearDate: "2030-01-01" }],
    });
  }

  it("agrees on cycle dates, zero-lapse, transitions and can_start", () => {
    const statuses = Object.keys(TRANSITIONS);
    const py = runPython(
      `${PRELUDE}
from core import state_machine as sm
rules = [sm.ProviderRule(id=r["id"], tier=r["tier"], provider_name=r["providerName"], window_days=r["windowDays"],
         overlap_days_before=r["overlapDaysBefore"], cooldown_days=r["cooldownDays"],
         zero_lapse_critical=r["zeroLapseCritical"], parent_network=r["parentNetwork"]) for r in req["rules"]]
dates = [[{k: iso(v) for k, v in vars(sm.compute_cycle_dates(d(st), r)).items()} for st in req["starts"]] for r in rules]
lapse = [sm.zero_lapse_ok(d(a), d(b)) for a, b in req["lapse"]]
trans = []
for a in req["statuses"] + ["bogus"]:
    row = []
    for b in req["statuses"]:
        try:
            sm.check_transition(a, b); row.append(True)
        except sm.IllegalTransition:
            row.append(False)
    trans.append(row)
starts = []
for case in req["cases"]:
    hist = [{"provider_id": h["providerId"], "asset_id": h["assetId"], "status": h["status"],
             "start_date": h["startDate"], "cooldown_clear_date": h["cooldownClearDate"]} for h in case["history"]]
    dec = sm.can_start(rules[0], {"id": 1, "status": case["assetStatus"]}, hist, d(case["on"]))
    starts.append({"ok": dec.ok, "reason": dec.reason, "earliest": iso(dec.earliest) if dec.earliest else None})
print(json.dumps({"dates": dates, "lapse": lapse, "trans": trans, "starts": starts}))
`,
      {
        rules,
        starts,
        statuses,
        lapse: [
          ["2027-06-30", "2027-06-30"],
          ["2027-06-30", "2027-07-01"],
          ["2027-06-30", "2027-06-29"],
          ["2028-02-28", "2028-02-29"],
          ["2027-12-31", "2028-01-01"],
        ],
        cases: histories,
      },
    ) as {
      dates: Array<Array<Record<string, string>>>;
      lapse: boolean[];
      trans: boolean[][];
      starts: Array<{ ok: boolean; reason: string; earliest: string | null }>;
    };

    const tsDates = rules.map((r) =>
      starts.map((st) => {
        const c = computeCycleDates(st, r);
        return { start: c.start, overlap_trigger: c.overlapTrigger, hard_expire: c.hardExpire, cooldown_clear: c.cooldownClear };
      }),
    );
    expect(tsDates).toEqual(py.dates);

    expect(
      [
        ["2027-06-30", "2027-06-30"],
        ["2027-06-30", "2027-07-01"],
        ["2027-06-30", "2027-06-29"],
        ["2028-02-28", "2028-02-29"],
        ["2027-12-31", "2028-01-01"],
      ].map(([a, b]) => zeroLapseOk(a, b)),
    ).toEqual(py.lapse);
    expect(py.lapse).toEqual([true, false, true, false, false]);

    const tsTrans = [...statuses, "bogus"].map((a) =>
      statuses.map((b) => {
        try {
          checkTransition(a, b);
          return true;
        } catch {
          return false;
        }
      }),
    );
    expect(tsTrans).toEqual(py.trans);

    const tsStarts = histories.map((c) => {
      // The engine checks provider id only, so compare with shared-network blocks off.
      const dec = canStart(rules[0], { id: 1, status: c.assetStatus }, c.history, c.on, { shareParentNetwork: false });
      return { ok: dec.ok, reason: dec.reason, earliest: dec.earliest ?? null };
    });
    expect(tsStarts).toEqual(py.starts);
    expect(py.starts.filter((s) => s.ok).length).toBeGreaterThan(0);
    expect(py.starts.filter((s) => s.earliest !== null).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!DATEUTIL_OK)("third route: python-dateutil expands the generated RRULEs", () => {
  it("matches occurrencesBetween for 24 months for every loop and clamped day", () => {
    const schedules: Schedule[] = [
      ...LOOP_TEMPLATES.map((t) => t.schedule),
      ...[28, 29, 30, 31].map((day) => ({ type: "monthly", day }) as Schedule),
      ...[0, 6].map((weekday) => ({ type: "weekly", weekday }) as Schedule),
    ];
    const series = schedules.map((schedule) =>
      buildRecurringEvents({ uid: "x@t", schedule, from: "2027-11-15", time: "09:00", summary: "s" }).map((e) => ({
        rrule: e.rrule,
        date: e.date,
      })),
    );
    const py = runPython(
      `${PRELUDE}
from datetime import datetime
from dateutil.rrule import rrulestr
end = datetime.fromisoformat(req["end"] + "T23:59:59")
res = []
for parts in req["series"]:
    hits = []
    for p in parts:
        y, m, dd = map(int, p["date"].split("-"))
        for occ in rrulestr(p["rrule"], dtstart=datetime(y, m, dd, 9, 0)).between(datetime(y, m, dd), end, inc=True):
            hits.append(occ.date().isoformat())
    res.append(sorted(hits))
print(json.dumps(res))
`,
      { series, end: addDays("2027-11-15", 730) },
    ) as string[][];
    schedules.forEach((s, i) => {
      const want = occurrencesBetween(s, "2027-11-15", addDays("2027-11-15", 730));
      expect(py[i]).toEqual(want);
      expect(want.length).toBeGreaterThanOrEqual(24);
    });
  });
});
