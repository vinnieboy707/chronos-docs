/**
 * Submission tracking: grants, applications, claims and disputes.
 *
 * IMPORTANT: this app never submits anything to anyone. Moving a submission
 * to `submitted` only RECORDS that the user submitted it themselves, outside
 * the app. That is why `submittedBy` can only ever be `'user'`.
 *
 * Status machine:
 *
 * ```
 * draft -> ready -> submitted -> awaiting -> approved | denied | withdrawn
 * ready -> withdrawn, submitted -> withdrawn, awaiting -> withdrawn
 * denied -> draft            (start a resubmission)
 * ```
 *
 * Every function returns new objects; inputs are never mutated.
 * Browser- and node-safe: no I/O.
 */

/** Kinds of submission tracked. */
export const SUBMISSION_KINDS = [
  "grant",
  "loan_application",
  "insurance_claim",
  "credit_dispute",
  "benefit_application",
  "other",
] as const;
/** One of {@link SUBMISSION_KINDS}. */
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number];

/** Every status a submission can be in. */
export const SUBMISSION_STATUSES = [
  "draft",
  "ready",
  "submitted",
  "awaiting",
  "approved",
  "denied",
  "withdrawn",
] as const;
/** One of {@link SUBMISSION_STATUSES}. */
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** Allowed moves. Anything not listed is illegal. */
export const TRANSITIONS: Readonly<Record<SubmissionStatus, readonly SubmissionStatus[]>> = {
  draft: ["ready"],
  ready: ["submitted", "withdrawn"],
  submitted: ["awaiting", "withdrawn"],
  awaiting: ["approved", "denied", "withdrawn"],
  approved: [],
  denied: ["draft"],
  withdrawn: [],
};

/** Statuses with no further move. */
export const TERMINAL_STATUSES: readonly SubmissionStatus[] = ["approved", "withdrawn"];

/** One recorded status change. `at` is an ISO 8601 timestamp. */
export interface StatusEvent {
  readonly from: SubmissionStatus;
  readonly to: SubmissionStatus;
  readonly at: string;
}

/** A tracked submission. */
export interface Submission {
  readonly id: string;
  readonly kind: SubmissionKind;
  readonly title: string;
  readonly status: SubmissionStatus;
  /** Deadline for the user to submit, `YYYY-MM-DD`. */
  readonly dueOn?: string;
  /** Who submitted it: always the user; the app never submits. */
  readonly submittedBy?: "user";
  /** When the user said they submitted it (ISO 8601). */
  readonly submittedAt?: string;
  /** Where the user submitted it (portal, agency, lender), free text. */
  readonly submittedTo?: string;
  /** Status history, oldest first. */
  readonly history?: readonly StatusEvent[];
}

/** An illegal status change or malformed input. */
export class SubmissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionError";
  }
}

/** Type guard for {@link SubmissionStatus}. */
export function isSubmissionStatus(s: unknown): s is SubmissionStatus {
  return typeof s === "string" && (SUBMISSION_STATUSES as readonly string[]).includes(s);
}

/** Type guard for {@link SubmissionKind}. */
export function isSubmissionKind(k: unknown): k is SubmissionKind {
  return typeof k === "string" && (SUBMISSION_KINDS as readonly string[]).includes(k);
}

/** True when `from -> to` is an allowed move. */
export function canTransition(from: SubmissionStatus, to: SubmissionStatus): boolean {
  return isSubmissionStatus(from) && isSubmissionStatus(to) && TRANSITIONS[from].includes(to);
}

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** True for an ISO 8601 date or date-time (with zone) that parses. */
function isIsoTimestamp(at: unknown): at is string {
  return typeof at === "string" && ISO_TIMESTAMP_RE.test(at) && !Number.isNaN(Date.parse(at));
}

/** Result of {@link transition}. */
export interface TransitionResult {
  readonly submission: Submission;
  readonly event: StatusEvent;
}

/**
 * Move a submission to a new status and record the event.
 *
 * Moving to `submitted` sets `submittedBy: 'user'` and `submittedAt: at`.
 * This records that the USER submitted it themselves; the app does not.
 * Moving `denied -> draft` clears the submitted fields for a resubmission
 * (history keeps the earlier events).
 *
 * @throws SubmissionError for an illegal move, an unknown status, a bad
 *   timestamp, or a submission whose `submittedBy` is anything but `'user'`.
 */
export function transition(
  sub: Submission,
  to: SubmissionStatus,
  at: string,
): TransitionResult {
  if (!isSubmissionStatus(sub.status)) {
    throw new SubmissionError(`unknown current status: ${String(sub.status)}`);
  }
  if (!isSubmissionStatus(to)) throw new SubmissionError(`unknown status: ${String(to)}`);
  if (!isIsoTimestamp(at)) throw new SubmissionError("at must be an ISO 8601 timestamp");
  if (sub.submittedBy !== undefined && sub.submittedBy !== "user") {
    throw new SubmissionError("submittedBy must be 'user': the app never submits");
  }
  if (!canTransition(sub.status, to)) {
    throw new SubmissionError(`illegal transition ${sub.status} -> ${to}`);
  }
  const event: StatusEvent = Object.freeze({ from: sub.status, to, at });
  const history = Object.freeze([...(sub.history ?? []), event]);
  const next: { -readonly [K in keyof Submission]: Submission[K] } = {
    ...sub,
    status: to,
    history,
  };
  if (to === "submitted") {
    next.submittedBy = "user";
    next.submittedAt = at;
  } else if (sub.status === "denied" && to === "draft") {
    delete next.submittedBy;
    delete next.submittedAt;
  }
  return { submission: Object.freeze(next), event };
}

/** Statuses where the user still has to submit (so a deadline matters). */
export const OPEN_STATUSES: readonly SubmissionStatus[] = ["draft", "ready"];

/** One entry of {@link dueSoon}. */
export interface DueItem {
  readonly submission: Submission;
  /** Whole days from `today` to `dueOn`; negative when overdue. */
  readonly daysLeft: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since epoch for a real `YYYY-MM-DD` date, or null. */
function dayNumber(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = ISO_DATE_RE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return ms / 86_400_000;
}

/**
 * Submissions still open (`draft` or `ready`) whose `dueOn` is within
 * `days` days of `today` (inclusive), overdue ones included, soonest first
 * (ties by id). Submissions without a `dueOn` are skipped.
 *
 * @throws SubmissionError for a bad `today`, a negative/non-integer `days`,
 *   or a malformed `dueOn` on an open submission.
 */
export function dueSoon(
  subs: readonly Submission[],
  today: string,
  days: number,
): DueItem[] {
  const t = dayNumber(today);
  if (t === null) throw new SubmissionError("today must be YYYY-MM-DD");
  if (!Number.isSafeInteger(days) || days < 0) {
    throw new SubmissionError("days must be a non-negative integer");
  }
  const out: DueItem[] = [];
  for (const s of subs) {
    if (!OPEN_STATUSES.includes(s.status) || s.dueOn === undefined) continue;
    const d = dayNumber(s.dueOn);
    if (d === null) throw new SubmissionError(`submission ${s.id}: dueOn must be YYYY-MM-DD`);
    const daysLeft = d - t;
    if (daysLeft <= days) out.push({ submission: s, daysLeft });
  }
  return out.sort(
    (a, b) =>
      a.daysLeft - b.daysLeft ||
      (a.submission.id < b.submission.id ? -1 : a.submission.id > b.submission.id ? 1 : 0),
  );
}
