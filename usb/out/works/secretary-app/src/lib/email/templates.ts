/**
 * Plain-text email drafts and safe compose links.
 *
 * Ported from the Rotation Engine's `connectors/email_templates.py` and
 * `core/config.py::valid_contact_address` (Policy P0: fail closed).
 *
 * - {@link buildDraft} returns `null` when the contact address is missing, a
 *   placeholder or not a usable single address. The caller then shows a plain
 *   reminder with no "Review email" button. Nothing is ever invented.
 * - Templates use only facts passed in `context` by the caller. A required
 *   fact that is missing throws {@link TemplateError}.
 * - {@link mailtoUrl} and {@link gmailComposeUrl} percent-encode every part
 *   and refuse an address or subject that could inject a header.
 *
 * This module never sends anything. A draft is opened for the person to read,
 * edit and press Send themselves.
 *
 * Browser- and node-safe: no I/O, no globals beyond `DataView`/`BigInt`.
 */

/** Template kinds, same names as the Python original. */
export const TEMPLATE_KINDS = [
  "debt_validation",
  "insurance_quote",
  "loan_terms",
  "reminder",
] as const;

/** One of {@link TEMPLATE_KINDS}. */
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** Facts a template may use. Values come from the caller's own records. */
export type TemplateContext = Readonly<
  Record<string, string | number | null | undefined>
>;

/** One email draft for human review. Never sent by the app. */
export interface Draft {
  readonly kind: TemplateKind;
  readonly to: string;
  readonly subject: string;
  readonly body: string;
}

/** The parts of a draft a compose link needs. */
export type ComposableDraft = Pick<Draft, "to" | "subject" | "body">;

/** A required fact for a template is missing (it is never invented). */
export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateError";
  }
}

// ---------------------------------------------------------------------------
// Address validation (port of valid_contact_address, slightly stricter)
// ---------------------------------------------------------------------------

/** RFC 2606 / documentation hosts rejected as a whole domain or parent. */
const PLACEHOLDER_DOMAINS = new Set([
  "example.com",
  "example.net",
  "example.org",
  "localhost",
]);

/**
 * RFC 2606 reserved top-level names. The Python original does not reject
 * these; the TS port does, so `x@anything.test` / `.invalid` fail closed.
 */
const PLACEHOLDER_TLDS = new Set(["test", "example", "invalid", "localhost"]);

/** Local parts that only ever appear in templates and sample data. */
const PLACEHOLDER_LOCALS = new Set([
  "you",
  "yourname",
  "your.name",
  "name",
  "email",
  "username",
  "changeme",
  "placeholder",
  "someone",
]);

/**
 * Same pattern as the Python `_ADDRESS_RE`. JavaScript's `$` (no `m` flag)
 * matches only at the very end, so a trailing newline is rejected here,
 * whereas Python's `re.match(... $)` accepts `"a@b.com\n"`.
 */
const ADDRESS_RE =
  /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

/**
 * True only for a plausible, real-looking single email address.
 *
 * Rejects non-strings, empty values, anything over 254 characters, any
 * whitespace or line break (header injection), RFC 2606 documentation
 * domains and TLDs, and obvious placeholder local parts.
 */
export function isRealAddress(addr: unknown): addr is string {
  if (typeof addr !== "string" || addr.length === 0 || addr.length > 254) {
    return false;
  }
  if (!ADDRESS_RE.test(addr)) return false;
  const at = addr.lastIndexOf("@");
  const local = addr.slice(0, at).toLowerCase();
  const domain = addr.slice(at + 1).toLowerCase();
  if (PLACEHOLDER_LOCALS.has(local)) return false;
  for (const bad of PLACEHOLDER_DOMAINS) {
    if (domain === bad || domain.endsWith(`.${bad}`)) return false;
  }
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  if (PLACEHOLDER_TLDS.has(tld)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Fact helpers
// ---------------------------------------------------------------------------

/** A context value as text, or null when it is absent/blank (never invented). */
function factText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  return value.trim() === "" ? null : value;
}

/** Required facts as text, or throw naming every missing key. */
function need<K extends string>(
  context: TemplateContext,
  ...keys: K[]
): Record<K, string> {
  const missing = keys.filter((k) => factText(context[k]) === null);
  if (missing.length > 0) {
    throw new TemplateError(
      `missing facts for template: ${missing.join(", ")}`,
    );
  }
  const out = {} as Record<K, string>;
  for (const k of keys) out[k] = factText(context[k]) as string;
  return out;
}

/** Optional fact as text, or null. */
function opt(context: TemplateContext, key: string): string | null {
  return factText(context[key]);
}

/** Closing lines, with the sender's name only when the caller gave one. */
function sign(context: TemplateContext): string {
  return "Sincerely,\n" + (opt(context, "sender_name") ?? "");
}

/** Python `float()`-style decimal literal (no `nan`/`inf`/`_`/hex). */
const DECIMAL_LITERAL = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

/**
 * Exact port of Python's `f"{float(v):,.2f}"` for a finite double: rounds
 * the double's exact binary value half-to-even at two decimals (what
 * CPython does), not its shortest decimal form (what `Intl` does).
 */
export function pythonGroupedFixed2(x: number): string {
  if (!Number.isFinite(x)) throw new RangeError("not a finite number");
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const negative = bits >> 63n === 1n;
  const expBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const mantissa = expBits === 0 ? fraction : fraction | (1n << 52n);
  const exponent = expBits === 0 ? -1074 : expBits - 1075;
  let cents: bigint;
  const scaled = mantissa * 100n;
  if (exponent >= 0) {
    cents = scaled << BigInt(exponent);
  } else {
    const den = 1n << BigInt(-exponent);
    cents = scaled / den;
    const twiceRem = (scaled % den) * 2n;
    if (twiceRem > den || (twiceRem === den && cents % 2n === 1n)) cents += 1n;
  }
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (cents % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

/**
 * `$1,234.50` for a decimal amount; anything that is not a plain finite
 * decimal is returned unchanged (as Python returns non-floats unchanged).
 */
function money(v: string): string {
  if (!DECIMAL_LITERAL.test(v)) return v;
  const x = Number(v.trim());
  return Number.isFinite(x) ? `$${pythonGroupedFixed2(x)}` : v;
}

// ---------------------------------------------------------------------------
// Templates (text identical to the Python original)
// ---------------------------------------------------------------------------

type Builder = (c: TemplateContext) => { subject: string; body: string };

const debtValidation: Builder = (c) => {
  const f = need(c, "collector_name", "reference_id", "amount_usd");
  const orig = opt(c, "original_creditor");
  const subject = `Debt validation request - reference ${f.reference_id}`;
  const lines = [
    `To ${f.collector_name},`,
    "",
    `I am writing about the account you list under reference ${f.reference_id}` +
      (orig ? ` (original creditor: ${orig})` : "") +
      `, with a stated balance of ${money(f.amount_usd)}.`,
    "",
    "Under the Fair Debt Collection Practices Act, 15 U.S.C. 1692g, I request validation" +
      " of this debt. Please provide in writing:",
    "1. The name and address of the original creditor.",
    "2. An itemized statement of the amount claimed, including interest and fees.",
    "3. A copy of the agreement or other record that creates the obligation.",
    "4. Proof that you are licensed to collect debts in my state.",
    "",
    "Please pause collection activity until you have sent this validation." +
      " This letter is not an acknowledgment that I owe this debt.",
    "",
    sign(c),
  ];
  return { subject, body: lines.join("\n") };
};

const insuranceQuote: Builder = (c) => {
  const f = need(c, "provider_name", "renewal_date");
  const asset = opt(c, "asset_name");
  const subject = `Quote request - policy starting ${f.renewal_date}`;
  const lines = [
    `Hello ${f.provider_name} team,`,
    "",
    "I would like a 6-month auto insurance quote" +
      (asset ? ` for my ${asset}` : "") +
      `, with coverage starting at 12:01 AM on ${f.renewal_date}.`,
    "",
    "Please include:",
    "1. The total premium and the payment schedule.",
    "2. Coverage limits and deductibles.",
    "3. Whether written proof of insurance can be issued before the start date.",
    "",
    "I need continuous coverage with no gap between policies.",
    "",
    sign(c),
  ];
  return { subject, body: lines.join("\n") };
};

const loanTerms: Builder = (c) => {
  const f = need(c, "provider_name");
  const ref = opt(c, "reference_id");
  const subject = "Request for loan terms" + (ref ? ` - application ${ref}` : "");
  const lines = [
    `Hello ${f.provider_name} team,`,
    "",
    "Before I accept any offer" +
      (ref ? ` on application ${ref}` : "") +
      ", please send the full terms in writing:",
    "1. APR and whether the rate is fixed or variable.",
    "2. Origination and any other fees.",
    "3. The repayment schedule and any prepayment penalty.",
    "4. Whether you run a hard credit pull, and whether a personal guarantee is required.",
    "",
    sign(c),
  ];
  return { subject, body: lines.join("\n") };
};

const reminder: Builder = (c) => {
  const f = need(c, "task_name", "due_date");
  return {
    subject: `Reminder: ${f.task_name} (${f.due_date})`,
    body: `${f.task_name} is due on ${f.due_date}.\n\n${sign(c)}`,
  };
};

const BUILDERS: Record<TemplateKind, Builder> = {
  debt_validation: debtValidation,
  insurance_quote: insuranceQuote,
  loan_terms: loanTerms,
  reminder,
};

/** Type guard for {@link TemplateKind}. */
export function isTemplateKind(kind: unknown): kind is TemplateKind {
  return (
    typeof kind === "string" &&
    (TEMPLATE_KINDS as readonly string[]).includes(kind)
  );
}

/** Control characters (CR, LF, NUL, ...) are never allowed in a header. */
const HEADER_UNSAFE = /[\u0000-\u001f\u007f]/;

/**
 * Build a draft, or return `null` when there is no real address (fail closed).
 *
 * @throws TemplateError for an unknown kind, a missing required fact, or a
 *   fact that would put a line break / control character into the subject.
 */
export function buildDraft(
  kind: string,
  contactEmail: string | null | undefined,
  context: TemplateContext,
): Draft | null {
  if (!isTemplateKind(kind)) {
    throw new TemplateError(`unknown template kind: ${JSON.stringify(kind)}`);
  }
  if (!isRealAddress(contactEmail)) return null;
  const { subject, body } = BUILDERS[kind](context);
  if (HEADER_UNSAFE.test(subject)) {
    throw new TemplateError("a fact used in the subject contains a control character");
  }
  return Object.freeze({ kind, to: contactEmail, subject, body });
}

// ---------------------------------------------------------------------------
// Compose links
// ---------------------------------------------------------------------------

/**
 * Percent-encode everything except RFC 3986 unreserved characters
 * (`A-Z a-z 0-9 - . _ ~`), matching Python `quote(s, safe="")`.
 */
function encodeStrict(s: string): string {
  return encodeURIComponent(s).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Refuse a draft whose address or subject could inject a header. */
function assertComposable(draft: ComposableDraft): void {
  if (!isRealAddress(draft.to)) {
    throw new Error("refusing to build a compose link for an unusable address");
  }
  if (typeof draft.subject !== "string" || HEADER_UNSAFE.test(draft.subject)) {
    throw new Error("refusing to build a compose link: subject has a control character");
  }
  if (typeof draft.body !== "string") {
    throw new Error("refusing to build a compose link: body is not text");
  }
}

/** Every line break (`\r\n`, `\r`, `\n`) as CRLF, per RFC 6068 section 5. */
function toCrlf(text: string): string {
  return text.replace(/\r\n|\r|\n/g, "\r\n");
}

/**
 * RFC 6068 `mailto:` URI with every component percent-encoded: spaces as
 * `%20`, line breaks in the body as `%0D%0A`.
 *
 * @throws Error when `to` is not a real single address or the subject holds
 *   CR/LF or another control character.
 */
export function mailtoUrl(draft: ComposableDraft): string {
  assertComposable(draft);
  return (
    "mailto:" +
    encodeStrict(draft.to).replace(/%40/g, "@") +
    "?subject=" +
    encodeStrict(draft.subject) +
    "&body=" +
    encodeStrict(toCrlf(draft.body))
  );
}

/**
 * Gmail web compose link
 * (`https://mail.google.com/mail/?view=cm&fs=1&to=..&su=..&body=..`).
 * Opening it only shows a pre-filled draft; the person presses Send.
 *
 * @throws Error under the same conditions as {@link mailtoUrl}.
 */
export function gmailComposeUrl(draft: ComposableDraft): string {
  assertComposable(draft);
  return (
    "https://mail.google.com/mail/?view=cm&fs=1" +
    "&to=" +
    encodeStrict(draft.to).replace(/%40/g, "@") +
    "&su=" +
    encodeStrict(draft.subject) +
    "&body=" +
    encodeStrict(draft.body)
  );
}
