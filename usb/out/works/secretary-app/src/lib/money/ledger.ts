/**
 * Money ledger: integer-cents math only, never floating point.
 *
 * Every amount is a whole number of cents (`amountCents`), always positive;
 * the entry's `kind` says which way the money moved. Sums are checked to
 * stay within `Number.MAX_SAFE_INTEGER` so they are exact.
 *
 * Definitions used by {@link summarize}:
 * - inflows  = income + refund + grant_award
 * - outflows = expense + fee
 * - net cashflow = inflows - outflows
 * - money kept = sum of `saving` entries (tracked separately; a saving is
 *   money not spent, e.g. a cancelled bill, and is neither inflow nor outflow)
 *
 * Browser- and node-safe: no I/O.
 */

/** Ledger entry kinds. */
export const ENTRY_KINDS = [
  "income",
  "expense",
  "saving",
  "refund",
  "grant_award",
  "fee",
] as const;

/** One of {@link ENTRY_KINDS}. */
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Kinds counted as money coming in. */
export const INFLOW_KINDS: readonly EntryKind[] = ["income", "refund", "grant_award"];
/** Kinds counted as money going out. */
export const OUTFLOW_KINDS: readonly EntryKind[] = ["expense", "fee"];

/** One ledger line. `amountCents` is a positive integer. */
export interface LedgerEntry {
  readonly id: string;
  /** Calendar date, `YYYY-MM-DD`. */
  readonly occurredOn: string;
  readonly kind: EntryKind;
  readonly category: string;
  readonly amountCents: number;
  readonly loopId?: string;
  readonly submissionId?: string;
  readonly counterparty?: string;
  readonly memo?: string;
}

/** Input is not an amount we can read without guessing. */
export class AmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmountError";
  }
}

/** A ledger entry or range is malformed. */
export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

/** Options for {@link parseAmount}. */
export interface ParseAmountOptions {
  /**
   * Accept a leading `-` (also `-$12` / `$-12`) and return a negative number.
   * Default `false`: a negative amount throws, since ledger entries carry
   * direction in `kind`, not in the sign.
   */
  readonly allowNegative?: boolean;
}

/**
 * Accepted shapes: optional sign, optional `$`, then either plain digits or
 * comma-grouped thousands (1,234,567), then optionally `.` and 1-2 digits.
 */
const AMOUNT_RE =
  /^([+-])?(\$)?([+-])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parse a US-style money string into integer cents.
 *
 * `"$1,234.56"` -> `123456`, `"12"` -> `1200`, `"0.5"` -> `50`.
 *
 * Rejected (throws {@link AmountError}) rather than guessed:
 * - empty input, letters, other currency symbols, spaces inside the number
 * - more than two decimals (`"1.234"` could be a thousands separator or a
 *   sub-cent amount) and European formats (`"1.234,56"`, `"12,5"`)
 * - misplaced grouping (`"12,34"`, `"1,2345"`) or a lone `"."`
 * - a negative amount unless `allowNegative` is set; two signs
 * - amounts beyond `Number.MAX_SAFE_INTEGER` cents
 */
export function parseAmount(input: string, options: ParseAmountOptions = {}): number {
  if (typeof input !== "string") throw new AmountError("amount must be text");
  const text = input.trim();
  if (text === "") throw new AmountError("amount is empty");
  const m = AMOUNT_RE.exec(text);
  if (!m) throw new AmountError(`not a clear amount: ${JSON.stringify(input)}`);
  const [, signBefore, , signAfter, wholeRaw, fracRaw] = m;
  if (signBefore && signAfter) throw new AmountError("amount has two signs");
  const sign = signBefore ?? signAfter;
  const negative = sign === "-";
  if (negative && !options.allowNegative) {
    throw new AmountError("negative amount not allowed here; use the entry kind instead");
  }
  const whole = BigInt(wholeRaw.replace(/,/g, ""));
  const frac = BigInt((fracRaw ?? "").padEnd(2, "0"));
  const cents = whole * 100n + frac;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AmountError("amount is too large");
  }
  const n = Number(cents);
  return negative && n !== 0 ? -n : n;
}

/** Throw unless `cents` is a safe integer. */
function assertCents(cents: number, what = "cents"): void {
  if (!Number.isSafeInteger(cents)) {
    throw new LedgerError(`${what} must be a safe integer, got ${String(cents)}`);
  }
}

/** Exact `a + b` for safe integers, throwing instead of losing precision. */
function addCents(a: number, b: number): number {
  const s = a + b;
  if (!Number.isSafeInteger(s)) throw new LedgerError("total exceeds safe integer range");
  return s;
}

/** `"-1234.05"` style plain decimal text for integer cents (no grouping). */
export function centsToDecimal(cents: number): string {
  assertCents(cents);
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100);
  const frac = abs % 100;
  return `${cents < 0 ? "-" : ""}${whole}.${String(frac).padStart(2, "0")}`;
}

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * Format integer cents as currency, e.g. `formatCents(123456)` -> `"$1,234.56"`.
 *
 * The amount is handed to `Intl` as an exact decimal string, so no float
 * rounding happens. Only currencies with two minor digits are supported
 * (cents are hundredths); others throw.
 */
export function formatCents(cents: number, currency = "USD"): string {
  assertCents(cents);
  let fmt = formatters.get(currency);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", { style: "currency", currency });
    if (fmt.resolvedOptions().maximumFractionDigits !== 2) {
      throw new LedgerError(`currency ${currency} does not use two decimal places`);
    }
    formatters.set(currency, fmt);
  }
  // Intl.NumberFormat accepts an exact decimal string (ES2023).
  return fmt.format(centsToDecimal(cents) as `${number}`);
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Type guard for {@link EntryKind}. */
export function isEntryKind(k: unknown): k is EntryKind {
  return typeof k === "string" && (ENTRY_KINDS as readonly string[]).includes(k);
}

/** Throw {@link LedgerError} unless the entry is well formed. */
export function validateEntry(e: LedgerEntry): void {
  if (typeof e.id !== "string" || e.id === "") throw new LedgerError("entry id is required");
  if (!isIsoDate(e.occurredOn)) {
    throw new LedgerError(`entry ${e.id}: occurredOn must be YYYY-MM-DD`);
  }
  if (!isEntryKind(e.kind)) throw new LedgerError(`entry ${e.id}: unknown kind`);
  if (typeof e.category !== "string" || e.category.trim() === "") {
    throw new LedgerError(`entry ${e.id}: category is required`);
  }
  if (!Number.isSafeInteger(e.amountCents) || e.amountCents <= 0) {
    throw new LedgerError(`entry ${e.id}: amountCents must be a positive integer`);
  }
}

/** Totals for one group of entries. All values in cents. */
export interface FlowTotals {
  count: number;
  inflowCents: number;
  outflowCents: number;
  /** inflow - outflow; may be negative. */
  netCashflowCents: number;
  /** Sum of `saving` entries. */
  moneyKeptCents: number;
}

/** Result of {@link summarize}. */
export interface LedgerSummary extends FlowTotals {
  from: string | null;
  to: string | null;
  /** Sum per kind (every kind present, 0 when none). */
  byKind: Record<EntryKind, number>;
  /** One row per `YYYY-MM` that has entries, ascending. */
  byMonth: Array<FlowTotals & { month: string }>;
  /** One row per category, sorted by category name. */
  byCategory: Array<FlowTotals & { category: string }>;
}

/** Inclusive date range; either end may be omitted. */
export interface DateRange {
  readonly from?: string;
  readonly to?: string;
}

function emptyTotals(): FlowTotals {
  return { count: 0, inflowCents: 0, outflowCents: 0, netCashflowCents: 0, moneyKeptCents: 0 };
}

function addToTotals(t: FlowTotals, e: LedgerEntry): void {
  t.count += 1;
  if (INFLOW_KINDS.includes(e.kind)) {
    t.inflowCents = addCents(t.inflowCents, e.amountCents);
  } else if (OUTFLOW_KINDS.includes(e.kind)) {
    t.outflowCents = addCents(t.outflowCents, e.amountCents);
  } else {
    t.moneyKeptCents = addCents(t.moneyKeptCents, e.amountCents);
  }
  t.netCashflowCents = t.inflowCents - t.outflowCents;
}

/**
 * Summarize entries whose `occurredOn` falls in the inclusive range.
 *
 * @throws LedgerError for a malformed entry or range (`from` after `to`).
 */
export function summarize(entries: readonly LedgerEntry[], range: DateRange = {}): LedgerSummary {
  const { from, to } = range;
  if (from !== undefined && !isIsoDate(from)) throw new LedgerError("from must be YYYY-MM-DD");
  if (to !== undefined && !isIsoDate(to)) throw new LedgerError("to must be YYYY-MM-DD");
  if (from !== undefined && to !== undefined && from > to) {
    throw new LedgerError("from is after to");
  }
  const total = emptyTotals();
  const byKind = Object.fromEntries(ENTRY_KINDS.map((k) => [k, 0])) as Record<EntryKind, number>;
  const months = new Map<string, FlowTotals>();
  const categories = new Map<string, FlowTotals>();
  for (const e of entries) {
    validateEntry(e);
    // ISO dates compare correctly as strings.
    if (from !== undefined && e.occurredOn < from) continue;
    if (to !== undefined && e.occurredOn > to) continue;
    addToTotals(total, e);
    byKind[e.kind] = addCents(byKind[e.kind], e.amountCents);
    const month = e.occurredOn.slice(0, 7);
    if (!months.has(month)) months.set(month, emptyTotals());
    addToTotals(months.get(month)!, e);
    if (!categories.has(e.category)) categories.set(e.category, emptyTotals());
    addToTotals(categories.get(e.category)!, e);
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    from: from ?? null,
    to: to ?? null,
    ...total,
    byKind,
    byMonth: [...months.entries()]
      .sort(([a], [b]) => cmp(a, b))
      .map(([month, t]) => ({ month, ...t })),
    byCategory: [...categories.entries()]
      .sort(([a], [b]) => cmp(a, b))
      .map(([category, t]) => ({ category, ...t })),
  };
}

/** CSV columns, in order. */
export const CSV_COLUMNS = [
  "id",
  "occurredOn",
  "kind",
  "category",
  "amount",
  "amountCents",
  "loopId",
  "submissionId",
  "counterparty",
  "memo",
] as const;

/** Characters that make a spreadsheet treat a cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Neutralize spreadsheet formula injection (OWASP CSV injection): a text
 * cell starting with `= + - @`, tab or CR gets a leading `'`.
 */
export function guardFormula(cell: string): string {
  return FORMULA_START.test(cell) ? `'${cell}` : cell;
}

/** RFC 4180 quoting: wrap in quotes (doubling inner quotes) when needed. */
function quoteCsv(cell: string): string {
  return /[",\r\n]/.test(cell) || cell !== cell.trim() ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/**
 * Entries as RFC 4180 CSV (header row, CRLF line endings, trailing CRLF).
 * Text cells are formula-guarded, then quoted. `amount` is a plain decimal
 * (e.g. `1234.56`); `amountCents` is the exact integer.
 */
export function toCsv(entries: readonly LedgerEntry[]): string {
  const rows: string[] = [CSV_COLUMNS.join(",")];
  for (const e of entries) {
    validateEntry(e);
    const text = (v: string | undefined) => quoteCsv(guardFormula(v ?? ""));
    rows.push(
      [
        text(e.id),
        e.occurredOn,
        e.kind,
        text(e.category),
        centsToDecimal(e.amountCents),
        String(e.amountCents),
        text(e.loopId),
        text(e.submissionId),
        text(e.counterparty),
        text(e.memo),
      ].join(","),
    );
  }
  return rows.join("\r\n") + "\r\n";
}
