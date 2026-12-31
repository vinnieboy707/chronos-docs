/**
 * Review plan for filling one document (UI independent).
 *
 * Ported from the Rotation Engine's `docfill/session.py`:
 * 1. `preparePlan(kind, fields, vault)` matches fields to vault keys and
 *    returns rows the UI shows (sensitive values masked).
 * 2. The user `setRow` / `acceptRow` / `skipRow` rows (each returns a new plan).
 * 3. `buildValues(plan, vault)` gives the values to write; only rows with
 *    status `matched` are written. Nothing is ever sent, signed or submitted.
 *
 * Plans carry masked display text and the user's own typed values only;
 * vault values are passed in when needed and never stored in the plan.
 */
import { DocfillError } from "./errors";
import { isSensitive, labelFor, resolve, type KeyInfo, type VaultData } from "./fields";
import { matchFields, VAULT_KEY_RE, type Match, type SavedMap } from "./matcher";
import type { FieldKind, FormField } from "./pdf";

/** Row state: will be filled, left blank, needs a person to look, or skipped by the user. */
export type RowStatus = "matched" | "unmatched" | "needs_review" | "skipped";

/** One field of the plan. `displayValue` is for the preview only. */
export interface PlanRow {
  field: string;
  label: string;
  kind: FieldKind;
  /** Vault key the row will be filled from (null for typed values / unmatched). */
  proposedKey: string | null;
  /** Best guess below the threshold, offered for review. */
  candidate: string | null;
  status: RowStatus;
  reason: string;
  sensitive: boolean;
  options: string[];
  maxLen: number | null;
  /** Preview text; sensitive values are masked (e.g. "••••1234"). */
  displayValue: string;
  /** A value the user typed for this field (not from the vault). */
  literal: string | boolean | null;
  userSet: boolean;
}

/** A reviewable fill plan. */
export interface FillPlan {
  kind: "pdf" | "docx";
  rows: PlanRow[];
  /** Day used for derived values such as `signature_date`. */
  today: Date;
}

/** Options for {@link preparePlan}. */
export interface PlanOptions extends KeyInfo {
  /** Saved field -> vault key choices for this exact form (null = leave blank). */
  savedMap?: SavedMap;
  /** Defaults to now. */
  today?: Date;
}

const BULLETS = "\u2022\u2022\u2022\u2022";

/**
 * Masked display form: four bullets plus the last 2-4 characters.
 * Values of 3 characters or fewer are fully hidden; the bullet count is fixed
 * so the mask doesn't reveal the value's length.
 */
export function mask(value: string | null | undefined): string {
  if (!value) return "";
  const chars = Array.from(String(value));
  if (chars.length <= 3) return BULLETS;
  const shown = chars.length < 8 ? 2 : 4;
  return BULLETS + chars.slice(-shown).join("");
}

function fail(message: string): never {
  throw new DocfillError("plan", message);
}

function validateRow(row: PlanRow, value: string | boolean | null | undefined): void {
  if (value === null || value === undefined || typeof value === "boolean") return;
  if (row.maxLen !== null && Array.from(value).length > row.maxLen) {
    fail(`The value for "${row.label}" is longer than its limit of ${row.maxLen} characters.`);
  }
  if (row.kind === "choice" && row.options.length) {
    const lower = new Set(row.options.map((o) => o.toLowerCase()));
    if (!lower.has(value.toLowerCase())) fail(`The field "${row.label}" only accepts its listed options.`);
  }
}

function display(row: PlanRow, vault: VaultData, today: Date): string {
  const value = row.proposedKey ? resolve(vault, row.proposedKey, today) : undefined;
  if (value === undefined) return "";
  return row.sensitive ? mask(value) : value;
}

function rowFromMatch(
  m: Match,
  kind: FieldKind,
  options: string[],
  maxLen: number | null,
  label: string,
  vault: VaultData,
  today: Date,
  info: KeyInfo,
): PlanRow {
  const row: PlanRow = {
    field: m.fieldName,
    label,
    kind,
    proposedKey: null,
    candidate: m.candidate,
    status: "unmatched",
    reason: m.reason,
    sensitive: false,
    options: [...options],
    maxLen,
    displayValue: "",
    literal: null,
    userSet: false,
  };
  if (m.vaultKey === null) {
    row.status = m.candidate ? "needs_review" : "unmatched";
    if (m.reason === "saved map: leave blank") row.status = "skipped";
    row.sensitive = !!(m.candidate && isSensitive(m.candidate, info));
    return row;
  }
  row.proposedKey = m.vaultKey;
  row.sensitive = isSensitive(m.vaultKey, info);
  const value = resolve(vault, m.vaultKey, today);
  if (value === undefined) {
    row.status = "needs_review";
    row.reason = `no value saved for ${labelFor(m.vaultKey, info)}`;
    return row;
  }
  row.displayValue = display(row, vault, today);
  row.status = "matched";
  try {
    validateRow(row, value);
  } catch {
    row.status = "needs_review";
    row.reason = "saved value doesn't fit this field (too long or not an option)";
  }
  return row;
}

/**
 * Build a reviewable plan. For `pdf`, `fields` are the {@link FormField}s from
 * `inspectPdf`; for `docx`, the placeholder names from `findPlaceholders`.
 * `vaultValues` are the stored vault values (derived keys are computed).
 */
export function preparePlan(
  kind: "pdf" | "docx",
  fields: readonly FormField[] | readonly string[],
  vaultValues: VaultData,
  opts: PlanOptions = {},
): FillPlan {
  const today = opts.today ?? new Date();
  const info: KeyInfo = { labels: opts.labels, sensitiveKeys: opts.sensitiveKeys };
  const keys = Object.keys(vaultValues);
  const rows: PlanRow[] = [];
  if (kind === "docx") {
    const names = [...new Set((fields as readonly (string | FormField)[]).map((f) => (typeof f === "string" ? f : f.name)))].sort();
    matchFields(names, keys, opts.savedMap, info).forEach((m) => {
      rows.push(rowFromMatch(m, "text", [], null, labelFor(m.fieldName, info), vaultValues, today, info));
    });
  } else {
    const list = fields as readonly FormField[];
    if (list.some((f) => typeof f === "string")) fail("PDF plans need the fields from inspectPdf.");
    const matches = matchFields(list, keys, opts.savedMap, info);
    list.forEach((f, i) => {
      rows.push(rowFromMatch(matches[i]!, f.kind, f.options, f.maxLen, f.tooltip || f.name, vaultValues, today, info));
    });
  }
  return { kind, rows, today };
}

function findRow(plan: FillPlan, field: string): number {
  const i = plan.rows.findIndex((r) => r.field === field);
  if (i < 0) fail(`There is no field named "${field}" in this document.`);
  return i;
}

function withRow(plan: FillPlan, index: number, row: PlanRow): FillPlan {
  const rows = plan.rows.slice();
  rows[index] = row;
  return { ...plan, rows };
}

/** Options for {@link setRow}. */
export interface SetRowOptions extends KeyInfo {
  /** Treat `value` as text the user typed, not a vault key. */
  literal?: boolean;
}

/**
 * Point a field at a vault key, or (`literal: true` / a boolean) at a typed
 * value. Returns a new plan with the row marked matched.
 */
export function setRow(
  plan: FillPlan,
  field: string,
  value: string | boolean,
  vaultValues: VaultData,
  opts: SetRowOptions = {},
): FillPlan {
  const index = findRow(plan, field);
  const row: PlanRow = { ...plan.rows[index]!, options: [...plan.rows[index]!.options] };
  if (typeof value === "boolean" || opts.literal) {
    validateRow(row, value);
    row.proposedKey = null;
    row.literal = value;
    row.displayValue =
      typeof value === "boolean" ? (value ? "checked" : "unchecked") : row.sensitive ? mask(value) : value;
    row.reason = "typed by user";
  } else {
    const resolved = resolve(vaultValues, value, plan.today);
    if (resolved === undefined) fail(`The vault has no value for ${labelFor(value, opts)}.`);
    validateRow(row, resolved);
    row.proposedKey = value;
    row.literal = null;
    row.sensitive = row.sensitive || isSensitive(value, opts);
    row.displayValue = display(row, vaultValues, plan.today);
    row.reason = "chosen by user";
  }
  row.status = "matched";
  row.userSet = true;
  return withRow(plan, index, row);
}

/** Accept the proposed key (or the review candidate) of a row. */
export function acceptRow(plan: FillPlan, field: string, vaultValues: VaultData, opts: KeyInfo = {}): FillPlan {
  const row = plan.rows[findRow(plan, field)]!;
  const key = row.proposedKey ?? row.candidate;
  if (key === null) fail(`The field "${row.label}" has no suggestion to accept.`);
  return setRow(plan, field, key, vaultValues, opts);
}

/** Leave a field blank. Returns a new plan. */
export function skipRow(plan: FillPlan, field: string): FillPlan {
  const index = findRow(plan, field);
  const row: PlanRow = {
    ...plan.rows[index]!,
    proposedKey: null,
    literal: null,
    displayValue: "",
    status: "skipped",
    userSet: true,
    reason: "skipped by user",
  };
  return withRow(plan, index, row);
}

/** Row counts by status. */
export function planCounts(plan: FillPlan): Record<RowStatus, number> {
  const out: Record<RowStatus, number> = { matched: 0, unmatched: 0, needs_review: 0, skipped: 0 };
  for (const r of plan.rows) out[r.status] += 1;
  return out;
}

/**
 * Field -> value for rows that will be written (status `matched`), re-checked
 * against each field's limits. Empty values are left out (the box stays blank).
 */
export function buildValues(plan: FillPlan, vaultValues: VaultData): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const row of plan.rows) {
    if (row.status !== "matched") continue;
    let value: string | boolean | undefined;
    if (row.literal !== null) value = row.literal;
    else if (row.proposedKey !== null) value = resolve(vaultValues, row.proposedKey, plan.today);
    if (value === undefined || value === "") continue;
    validateRow(row, value);
    out[row.field] = value;
  }
  return out;
}

/**
 * The choices worth remembering for this form: field -> vault key for matched
 * vault rows, null for skipped rows. Never values, never typed literals.
 */
export function rememberMap(plan: FillPlan): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const row of plan.rows) {
    if (row.status === "skipped") out[row.field] = null;
    else if (row.status === "matched" && row.proposedKey && row.literal === null) {
      if (!VAULT_KEY_RE.test(row.proposedKey)) fail(`The choice for "${row.label}" is not a vault key.`);
      out[row.field] = row.proposedKey;
    }
  }
  return out;
}
