/**
 * Match form fields to vault keys by name and tooltip.
 *
 * Ported from the Rotation Engine's `docfill/matcher.py`. Field names like
 * `topmostSubform[0].Page1[0].f1_01[0]` carry no meaning, so the tooltip is
 * preferred. Text is normalised (camelCase split, `_`/punctuation removed,
 * index brackets and generic tokens dropped) and compared with the catalogue
 * aliases. A match below the threshold is left unmatched, so the field stays
 * blank. Sensitive keys need much stronger evidence. A saved per-form map
 * (field -> vault key, never values) overrides automatic matching.
 */
import { CATALOGUE, isSensitive, type KeyInfo } from "./fields";

/** Score needed for an ordinary key. */
export const THRESHOLD = 0.6;
/** Score needed for a sensitive key (SSN, EIN, ...). */
export const SENSITIVE_THRESHOLD = 0.92;
/** Below this a best guess is not even offered for review. */
export const REVIEW_FLOOR = 0.35;
/** Field names are weaker evidence than tooltips. */
export const NAME_WEIGHT = 0.9;

const STOPWORDS = new Set([
  "a", "an", "and", "any", "are", "as", "at", "be", "by", "enter", "for", "here", "if", "in",
  "is", "it", "mm", "dd", "yyyy", "yy", "of", "on", "or", "please", "print", "the", "this", "to",
  "type", "your", "you", "with",
]);
const JUNK = new RegExp(
  "^(?:\\d+|[a-z]{1,2}\\d+[a-z]?|page\\d*|topmost|topmostsubform|subform\\d*|form\\d*|field\\d*|" +
    "text\\d*|txt\\d*|textfield\\d*|textbox\\d*|checkbox\\d*|check\\d*|box\\d*|" +
    "untitled\\d*|widget|fill\\d*|line\\d*|row\\d*|col\\d*)$",
);
const REPLACE: ReadonlyArray<readonly [RegExp, string]> = [
  [/e-?mail/gi, " email "],
  [/d\.o\.b\.?/gi, " dob "],
  [/\bzip\s*\+\s*4\b/gi, " zip "],
  [/\bno\.(?=\s|$)/gi, " number "],
  [/#/g, " number "],
  [/\btoday'?s\b/gi, " todays "],
  [/driver'?s/gi, " drivers "],
];

/** Result for one form field. `vaultKey` is null when unmatched. */
export interface Match {
  fieldName: string;
  tooltip: string;
  vaultKey: string | null;
  score: number;
  reason: string;
  /** Best guess below the threshold (offered for review), if any. */
  candidate: string | null;
}

/** A field to match: a plain name (docx placeholder) or a PDF-style field. */
export type MatchInput = string | { name: string; tooltip?: string; kind?: string };

/** Saved per-form choices: field name -> vault key, or null for "leave blank". */
export type SavedMap = Readonly<Record<string, string | null>>;

/** Options for custom vault keys (labels, sensitivity). */
export type MatchOptions = KeyInfo;

function camelSplit(text: string): string {
  return text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

/** Lowercase meaningful tokens of a field name or tooltip, in order. */
export function normalise(text: string | null | undefined): string[] {
  if (!text) return [];
  let t = text.replace(/\[\d+\]/g, " ");
  for (const [pattern, repl] of REPLACE) t = t.replace(pattern, repl);
  t = camelSplit(t);
  t = t.replace(/'/g, "");
  return t
    .toLowerCase()
    .split(/[^A-Za-z0-9]+/)
    .filter((tok) => tok !== "" && !STOPWORDS.has(tok) && !JUNK.test(tok));
}

/** Tooltip without parenthetical qualifiers ("Name (as shown ...)" -> "Name"). */
function primary(text: string): string {
  const stripped = text.replace(/\([^)]*\)/g, " ");
  return normalise(stripped).length ? stripped : text;
}

type AliasIndex = Map<string, string[][]>;

function aliasIndex(availableKeys: Iterable<string>, opts?: MatchOptions): AliasIndex {
  const index: AliasIndex = new Map();
  for (const [key, d] of CATALOGUE) {
    const phrases = d.aliases.map((a) => normalise(a)).filter((p) => p.length > 0);
    phrases.push(normalise(key));
    index.set(key, phrases);
  }
  for (const key of availableKeys) {
    if (index.has(key)) continue;
    const phrases = [normalise(key)];
    const label = opts?.labels?.[key];
    if (label && normalise(label).length) phrases.push(normalise(label));
    index.set(key, phrases.filter((p) => p.length > 0));
  }
  return index;
}

function contiguous(tokens: string[], alias: string[]): boolean {
  const n = alias.length;
  for (let i = 0; i + n <= tokens.length; i++) {
    let ok = true;
    for (let j = 0; j < n; j++) {
      if (tokens[i + j] !== alias[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** Similarity of field tokens to one alias phrase, 0..1. */
export function score(tokens: string[], alias: string[]): number {
  if (!tokens.length || !alias.length) return 0;
  const fieldSet = new Set(tokens);
  const aliasSet = new Set(alias);
  if (setsEqual(fieldSet, aliasSet)) return 1;
  let common = 0;
  for (const t of fieldSet) if (aliasSet.has(t)) common++;
  if (common === 0) return 0;
  let subset = true;
  for (const t of aliasSet) if (!fieldSet.has(t)) subset = false;
  if (subset) {
    const first = Math.min(...[...aliasSet].map((t) => tokens.indexOf(t)));
    let bonus = 0.05 * (1 - first / tokens.length); // earlier in the text = main subject
    if (contiguous(tokens, alias)) bonus += 0.05; // a phrase, not scattered words
    return Math.min(0.99, 0.6 + (0.4 * aliasSet.size) / fieldSet.size + bonus);
  }
  return ((0.5 * common) / aliasSet.size) * (common / fieldSet.size);
}

function best(tokens: string[], index: AliasIndex): [string | null, number] {
  let bestKey: string | null = null;
  let bestScore = 0;
  for (const [key, aliases] of index) {
    for (const alias of aliases) {
      const s = score(tokens, alias);
      if (s > bestScore) {
        bestKey = key;
        bestScore = s;
      }
    }
  }
  return [bestKey, bestScore];
}

function exactKey(name: string, index: AliasIndex): string | null {
  const parts = name.replace(/\[\d+\]/g, "").split(".");
  const tail = parts[parts.length - 1] ?? "";
  const slug = camelSplit(tail)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return index.has(slug) ? slug : null;
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function matchOne(
  name: string,
  tooltip: string,
  kind: string,
  index: AliasIndex,
  opts?: MatchOptions,
): Match {
  const base = { fieldName: name, tooltip, candidate: null };
  if (kind === "checkbox" || kind === "radio") {
    return { ...base, vaultKey: null, score: 0, reason: `${kind}: choose manually` };
  }
  const exact = exactKey(name, index);
  if (exact) return { ...base, vaultKey: exact, score: 1, reason: "field name is the vault key" };
  const [tipKey, tipScore] = tooltip ? best(normalise(primary(tooltip)), index) : [null, 0];
  const [nameKey, rawNameScore] = best(normalise(name), index);
  const nameScore = rawNameScore * NAME_WEIGHT;
  let key: string | null;
  let s: number;
  let source: string;
  if (tipScore >= nameScore) [key, s, source] = [tipKey, tipScore, "tooltip"];
  else [key, s, source] = [nameKey, nameScore, "name"];
  s = round3(s);
  if (key === null || s <= 0) {
    return { ...base, vaultKey: null, score: 0, reason: "no usable name or tooltip" };
  }
  const sensitive = isSensitive(key, opts);
  const needed = sensitive ? SENSITIVE_THRESHOLD : THRESHOLD;
  if (s >= needed) return { ...base, vaultKey: key, score: s, reason: `${source} matches ${key}` };
  if (s >= REVIEW_FLOOR || (sensitive && s >= THRESHOLD)) {
    const why = sensitive ? "sensitive field, evidence too weak" : "weak match";
    return { ...base, vaultKey: null, score: s, reason: `${why}: maybe ${key}`, candidate: key };
  }
  return { ...base, vaultKey: null, score: s, reason: "no confident match" };
}

function attr(field: MatchInput, which: "name" | "tooltip" | "kind"): string {
  if (typeof field === "string") return which === "name" ? field : "";
  return String(field[which] ?? "");
}

/**
 * Match every field to a vault key. Catalogue keys are always candidates;
 * `availableKeys` adds the user's custom vault keys. A `savedMap` entry for a
 * field wins (null = leave blank) when it names a known key.
 */
export function matchFields(
  formFields: readonly MatchInput[],
  availableKeys: Iterable<string> = [],
  savedMap?: SavedMap,
  opts?: MatchOptions,
): Match[] {
  const index = aliasIndex(availableKeys, opts);
  const saved = savedMap ?? {};
  return formFields.map((field) => {
    const name = attr(field, "name");
    const tooltip = attr(field, "tooltip");
    const kind = attr(field, "kind") || "text";
    if (Object.prototype.hasOwnProperty.call(saved, name)) {
      const key = saved[name];
      if (key === null || key === undefined) {
        return { fieldName: name, tooltip, vaultKey: null, score: 1, reason: "saved map: leave blank", candidate: null };
      }
      if (index.has(key)) {
        return { fieldName: name, tooltip, vaultKey: key, score: 1, reason: "saved map", candidate: null };
      }
    }
    return matchOne(name, tooltip, kind, index, opts);
  });
}

function compareCodePoints(a: string, b: string): number {
  // Python's sorted() orders str by code point; JS sort uses UTF-16 units.
  const ai = Array.from(a);
  const bi = Array.from(b);
  const n = Math.min(ai.length, bi.length);
  for (let i = 0; i < n; i++) {
    const d = (ai[i]!.codePointAt(0) ?? 0) - (bi[i]!.codePointAt(0) ?? 0);
    if (d !== 0) return d;
  }
  return ai.length - bi.length;
}

/**
 * Stable id of a form: sha256 hex of its sorted, unique field names joined
 * with "\n" (identical to the Python `form_id`, so saved maps carry over).
 */
export async function formSignature(fieldNames: readonly string[]): Promise<string> {
  const joined = [...new Set(fieldNames)].sort(compareCodePoints).join("\n");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(joined));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Saved maps may only point at keys that look like vault keys. */
export const VAULT_KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
