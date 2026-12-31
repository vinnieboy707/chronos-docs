import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  AmountError,
  centsToDecimal,
  CSV_COLUMNS,
  ENTRY_KINDS,
  formatCents,
  guardFormula,
  LedgerError,
  parseAmount,
  summarize,
  toCsv,
  type EntryKind,
  type LedgerEntry,
} from "@/lib/money";

describe("parseAmount", () => {
  it.each([
    ["$1,234.56", 123456],
    ["1234.56", 123456],
    ["12", 1200],
    ["0.5", 50],
    ["0.05", 5],
    ["  $7.10 ", 710],
    ["+3", 300],
    ["1,000,000", 100000000],
    ["0", 0],
    ["$90,071,992,547,409.91", Number.MAX_SAFE_INTEGER],
  ])("%s -> %i", (s, want) => {
    expect(parseAmount(s)).toBe(want);
  });

  it.each([
    "", "   ", "abc", "$", ".", ".5", "5.", "1.234", "1.234,56", "12,5", "12,34", "1,2345",
    "1 234", "€12", "12 USD", "1e3", "NaN", "Infinity", "0x10", "--5", "+-5", "-$-5", "$90,071,992,547,409.92",
  ])("rejects %j", (s) => {
    expect(() => parseAmount(s)).toThrow(AmountError);
  });

  it("negative amounts need an explicit opt-in", () => {
    expect(() => parseAmount("-12.00")).toThrow(/negative/);
    expect(parseAmount("-12.00", { allowNegative: true })).toBe(-1200);
    expect(parseAmount("-$1,234.5", { allowNegative: true })).toBe(-123450);
    expect(parseAmount("$-0.07", { allowNegative: true })).toBe(-7);
    expect(Object.is(parseAmount("-0", { allowNegative: true }), 0)).toBe(true);
  });

  it("rejects non-string input", () => {
    expect(() => parseAmount(12.5 as unknown as string)).toThrow(AmountError);
  });
});

describe("formatCents / centsToDecimal", () => {
  it.each([
    [123456, "$1,234.56"],
    [5, "$0.05"],
    [0, "$0.00"],
    [-5, "-$0.05"],
    [Number.MAX_SAFE_INTEGER, "$90,071,992,547,409.91"],
  ])("formatCents(%i) = %s", (c, want) => {
    expect(formatCents(c)).toBe(want);
  });

  it("other two-decimal currencies work; zero-decimal ones and fractions throw", () => {
    expect(formatCents(123456, "EUR")).toBe("€1,234.56");
    expect(() => formatCents(100, "JPY")).toThrow(LedgerError);
    expect(() => formatCents(1.5)).toThrow(LedgerError);
    expect(() => formatCents(Number.MAX_SAFE_INTEGER + 1)).toThrow(LedgerError);
  });

  it("centsToDecimal is exact", () => {
    expect(centsToDecimal(-123405)).toBe("-1234.05");
    expect(centsToDecimal(Number.MAX_SAFE_INTEGER)).toBe("90071992547409.91");
  });
});

const e = (
  id: string,
  occurredOn: string,
  kind: EntryKind,
  category: string,
  amountCents: number,
  extra: Partial<LedgerEntry> = {},
): LedgerEntry => ({ id, occurredOn, kind, category, amountCents, ...extra });

const FIXTURE: LedgerEntry[] = [
  e("1", "2026-11-03", "income", "freelance", 250000),
  e("2", "2026-11-04", "expense", "rent", 120000),
  e("3", "2026-11-30", "fee", "bank", 1500),
  e("4", "2026-12-01", "refund", "returns", 4999),
  e("5", "2026-12-02", "saving", "subscriptions", 1599),
  e("6", "2026-12-15", "grant_award", "grants", 500000, { submissionId: "s1" }),
  e("7", "2026-12-31", "expense", "rent", 120000),
  e("8", "2027-01-01", "income", "freelance", 1),
];

describe("summarize", () => {
  it("totals everything with the documented definitions", () => {
    const s = summarize(FIXTURE);
    expect(s.count).toBe(8);
    expect(s.inflowCents).toBe(250000 + 4999 + 500000 + 1);
    expect(s.outflowCents).toBe(120000 + 1500 + 120000);
    expect(s.netCashflowCents).toBe(754999 + 1 - 241500);
    expect(s.moneyKeptCents).toBe(1599);
    expect(s.byKind).toEqual({
      income: 250001, expense: 240000, saving: 1599, refund: 4999, grant_award: 500000, fee: 1500,
    });
  });

  it("filters by an inclusive range and groups by month and category", () => {
    const s = summarize(FIXTURE, { from: "2026-11-30", to: "2026-12-31" });
    expect(s.count).toBe(5);
    expect(s.from).toBe("2026-11-30");
    expect(s.byMonth.map((m) => [m.month, m.inflowCents, m.outflowCents, m.netCashflowCents, m.moneyKeptCents])).toEqual([
      ["2026-11", 0, 1500, -1500, 0],
      ["2026-12", 504999, 120000, 384999, 1599],
    ]);
    expect(s.byCategory.map((c) => c.category)).toEqual(["bank", "grants", "rent", "returns", "subscriptions"]);
    expect(s.byCategory.find((c) => c.category === "rent")).toMatchObject({ count: 1, outflowCents: 120000, netCashflowCents: -120000 });
  });

  it("an empty range gives zeros, not errors", () => {
    const s = summarize(FIXTURE, { from: "2030-01-01" });
    expect(s.count).toBe(0);
    expect(s.netCashflowCents).toBe(0);
    expect(s.byMonth).toEqual([]);
    expect(Object.values(s.byKind)).toEqual(ENTRY_KINDS.map(() => 0));
  });

  it.each([
    ["float amount", e("x", "2026-01-01", "income", "c", 12.5)],
    ["zero amount", e("x", "2026-01-01", "income", "c", 0)],
    ["negative amount", e("x", "2026-01-01", "expense", "c", -100)],
    ["impossible date", e("x", "2026-02-30", "income", "c", 1)],
    ["unknown kind", e("x", "2026-01-01", "transfer" as EntryKind, "c", 1)],
    ["blank category", e("x", "2026-01-01", "income", " ", 1)],
    ["no id", e("", "2026-01-01", "income", "c", 1)],
  ])("rejects %s", (_l, bad) => {
    expect(() => summarize([...FIXTURE, bad])).toThrow(LedgerError);
  });

  it("rejects a reversed or malformed range and an overflowing total", () => {
    expect(() => summarize(FIXTURE, { from: "2026-12-02", to: "2026-12-01" })).toThrow(/after/);
    expect(() => summarize(FIXTURE, { from: "2026-13-01" })).toThrow(LedgerError);
    const big = Number.MAX_SAFE_INTEGER;
    expect(() => summarize([e("a", "2026-01-01", "income", "c", big), e("b", "2026-01-01", "income", "c", 1)])).toThrow(
      /safe integer/,
    );
  });
});

describe("toCsv", () => {
  it("quotes, guards formulas and uses CRLF", () => {
    const csv = toCsv([
      e("1", "2026-12-01", "expense", "rent, utilities", 120050, { memo: 'He said "hi"\nok' }),
      e("2", "2026-12-02", "income", "=HYPERLINK(\"x\")", 5, { counterparty: "+1 555", memo: "@SUM(A1)" }),
      e("3", "2026-12-03", "fee", "-fee", 1, { loopId: "\tTAB", submissionId: "\rCR", memo: " padded " }),
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(CSV_COLUMNS.join(","));
    expect(lines[1]).toBe('1,2026-12-01,expense,"rent, utilities",1200.50,120050,,,,"He said ""hi""\nok"');
    expect(lines[2]).toBe(`2,2026-12-02,income,"'=HYPERLINK(""x"")",0.05,5,,,'+1 555,'@SUM(A1)`);
    expect(lines[3]).toBe(`3,2026-12-03,fee,'-fee,0.01,1,'\tTAB,"'\rCR",," padded "`);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(guardFormula("-1")).toBe("'-1");
    expect(guardFormula("plain")).toBe("plain");
  });

  it("refuses invalid entries", () => {
    expect(() => toCsv([e("1", "2026-12-01", "expense", "c", 1.1)])).toThrow(LedgerError);
  });
});

// ---------------------------------------------------------------------------
// Second route: Python's decimal and csv modules.
// ---------------------------------------------------------------------------

const hasPython = spawnSync("python3", ["-c", "pass"]).status === 0;
if (!hasPython) console.warn("SECOND ROUTE SKIPPED: python3 not available");

function py<T>(script: string, input: unknown): T {
  const r = spawnSync("python3", ["-I", "-B", "-c", script], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, // -I ignores PYTHON* vars; -B writes no bytecode
  });
  if (r.status !== 0) throw new Error(`python failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}

/** Deterministic pseudo-random generator (mulberry32) for fixtures. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.runIf(hasPython)("second route: Python decimal / csv", () => {
  const rand = rng(20261220);
  const raw: Array<{ id: string; on: string; kind: EntryKind; cat: string; text: string }> = [];
  const cats = ["rent", "grants", "food", "bank", "subscriptions", "insurance"];
  for (let i = 0; i < 600; i++) {
    const dollars = Math.floor(rand() * 5_000_000);
    const cents = Math.floor(rand() * 100);
    const grouped = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const style = Math.floor(rand() * 3);
    const text =
      style === 0 ? `$${grouped}.${String(cents).padStart(2, "0")}` : style === 1 ? `${dollars}.${cents % 10}` : `${dollars}`;
    const month = 1 + Math.floor(rand() * 12);
    const day = 1 + Math.floor(rand() * 28);
    raw.push({
      id: `r${i}`,
      on: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      kind: ENTRY_KINDS[Math.floor(rand() * ENTRY_KINDS.length)],
      cat: cats[Math.floor(rand() * cats.length)],
      text,
    });
  }
  const entries = raw.map((r) => e(r.id, r.on, r.kind, r.cat, parseAmount(r.text)));

  it("parseAmount matches Decimal on every fixture string", () => {
    const pyCents = py<number[]>(
      `import sys, json
from decimal import Decimal
print(json.dumps([int(Decimal(t.replace("$", "").replace(",", "")) * 100) for t in json.load(sys.stdin)]))`,
      raw.map((r) => r.text),
    );
    expect(entries.map((x) => x.amountCents)).toEqual(pyCents);
  });

  it("summarize totals match an independent Decimal computation", () => {
    const range = { from: "2026-03-01", to: "2026-10-31" };
    const pyOut = py<Record<string, unknown>>(
      `import sys, json
from decimal import Decimal
d = json.load(sys.stdin)
IN, OUT = {"income", "refund", "grant_award"}, {"expense", "fee"}
def blank(): return {"in": Decimal(0), "out": Decimal(0), "kept": Decimal(0), "n": 0}
tot, months, cats, kinds = blank(), {}, {}, {}
for r in d["rows"]:
    if not (d["from"] <= r["on"] <= d["to"]): continue
    amt = Decimal(r["text"].replace("$", "").replace(",", ""))
    kinds[r["kind"]] = kinds.get(r["kind"], Decimal(0)) + amt
    for bucket in (tot, months.setdefault(r["on"][:7], blank()), cats.setdefault(r["cat"], blank())):
        bucket["n"] += 1
        key = "in" if r["kind"] in IN else "out" if r["kind"] in OUT else "kept"
        bucket[key] += amt
c = lambda x: int(x * 100)
row = lambda b: [b["n"], c(b["in"]), c(b["out"]), c(b["in"] - b["out"]), c(b["kept"])]
print(json.dumps({"total": row(tot),
  "kinds": {k: c(v) for k, v in sorted(kinds.items())},
  "months": [[m] + row(b) for m, b in sorted(months.items())],
  "cats": [[k] + row(b) for k, b in sorted(cats.items())]}))`,
      { rows: raw, ...range },
    );
    const s = summarize(entries, range);
    const row = (t: { count: number; inflowCents: number; outflowCents: number; netCashflowCents: number; moneyKeptCents: number }) =>
      [t.count, t.inflowCents, t.outflowCents, t.netCashflowCents, t.moneyKeptCents];
    expect(row(s)).toEqual(pyOut.total);
    expect(Object.fromEntries(Object.entries(s.byKind).filter(([, v]) => v !== 0).sort())).toEqual(pyOut.kinds);
    expect(s.byMonth.map((m) => [m.month, ...row(m)])).toEqual(pyOut.months);
    expect(s.byCategory.map((m) => [m.category, ...row(m)])).toEqual(pyOut.cats);
    expect(s.count).toBeGreaterThan(300);
  });

  it("toCsv parses back with Python's csv module cell for cell", () => {
    const nasty = [
      e("q1", "2026-12-01", "expense", 'a "quoted", value', 120050, { memo: "line1\r\nline2\nline3" }),
      e("q2", "2026-12-02", "income", "=1+1", 5, { counterparty: "+cmd|' /C calc'!A0", memo: "@x" }),
      e("q3", "2026-12-03", "fee", "-2", 1, { loopId: "\tx", submissionId: "\ry", memo: "  spaced  " }),
      e("q4", "2026-12-04", "saving", "Café ☕ ünïcode", 99, { memo: "" }),
      ...entries.slice(0, 50),
    ];
    const csv = toCsv(nasty);
    const rows = py<string[][]>(
      `import sys, json, csv, io
print(json.dumps(list(csv.reader(io.StringIO(json.load(sys.stdin), newline=""), strict=True))))`,
      csv,
    );
    const str = (v: string | undefined) => guardFormula(v ?? "");
    const expected = [
      [...CSV_COLUMNS],
      ...nasty.map((x) => [
        str(x.id), x.occurredOn, x.kind, str(x.category), centsToDecimal(x.amountCents), String(x.amountCents),
        str(x.loopId), str(x.submissionId), str(x.counterparty), str(x.memo),
      ]),
    ];
    expect(rows).toEqual(expected);
    // Every guarded text cell really starts with a quote mark after parsing.
    expect(rows[2][3]).toBe("'=1+1");
    expect(rows[3][6]).toBe("'\tx");
    // Python's Decimal agrees with the exported amount column.
    const sums = py<string>(
      `import sys, json
from decimal import Decimal
print(json.dumps(str(sum(Decimal(r[4]) for r in json.load(sys.stdin)[1:]))))`,
      rows,
    );
    expect(sums).toBe(centsToDecimal(nasty.reduce((a, x) => a + x.amountCents, 0)));
  });
});
