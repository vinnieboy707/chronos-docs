/**
 * The loop catalogue: the six tiers, the seven staggered recurring tasks and
 * the provider cycle defaults, ported from the rotation engine's
 * `config/tiers.json` (version 1). Plain-English summaries and how-to steps
 * are added for the app; they are generic and name no company contacts.
 */
import type { Schedule } from "./schedule";

/** Tier numbers 1..6. */
export type TierId = 1 | 2 | 3 | 4 | 5 | 6;

/** What kind of action a recurring task asks for. */
export type LoopActionType =
  | "submit_docs"
  | "overlap_required"
  | "verify_progress"
  | "stack_receipt"
  | "audit_returns"
  | "cancel_before_bill";

/** One tier of the rotation system. */
export interface Tier {
  /** Tier number, 1..6. */
  id: TierId;
  /** Short display name. */
  name: string;
  /** One sentence on what the tier covers. */
  summary: string;
}

/** A recurring loop the user can turn on and place on their calendar. */
export interface LoopTemplate {
  /** Stable id from tiers.json (1..7). */
  id: number;
  /** Tier this loop belongs to. */
  tier: TierId;
  /** Name as in tiers.json. */
  name: string;
  /** When it recurs. Monthly days past a month's end run on its last day. */
  schedule: Schedule;
  /** Local start time "HH:MM" in America/Los_Angeles. */
  time: string;
  /** Expected length in minutes. */
  minutes: number;
  /** Kind of action. */
  actionType: LoopActionType;
  /** Key into the user's contacts settings (empty until they fill it in). */
  contactKey: string;
  /** Plain-English summary of the loop. */
  summary: string;
  /** Three to five short how-to steps. */
  steps: string[];
}

/** Default cycle rules for one kind of provider. */
export interface ProviderDefault {
  /** Display name as in tiers.json. */
  providerName: string;
  /** Tier this provider sits in. */
  tier: TierId;
  /** Network that owns the provider (cooldowns are shared across it), or null. */
  parentNetwork: string | null;
  /** Length of one cycle in days (start -> hard expiry). */
  windowDays: number;
  /** Days before expiry when the hand-off alert fires. */
  overlapDaysBefore: number;
  /** Days from a cycle's start before the same provider can be used again. */
  cooldownDays: number;
  /** Whether a payment card is needed to start. */
  requiresCard: boolean;
  /** True when coverage must never lapse (the new cycle starts on or before the old expires). */
  zeroLapseCritical: boolean;
  /** Key into the user's contacts settings. */
  contactKey: string;
}

/** The six tiers. */
export const TIERS: readonly Tier[] = [
  { id: 1, name: "Grants & funding", summary: "Grant portals, applications and the documents they ask for." },
  { id: 2, name: "Phone & insurance", summary: "Phone trials and insurance terms that must hand off without a gap." },
  { id: 3, name: "Bank & credit", summary: "Account bonuses, card terms and cloud or AI credits." },
  { id: 4, name: "Groceries & rebates", summary: "Weekly shopping with rebates and memberships stacked on receipts." },
  { id: 5, name: "Gear & returns", summary: "Free gear offers and purchases still inside their return window." },
  { id: 6, name: "Streaming & tickets", summary: "One streaming service at a time, cancelled before it bills again." },
];

/** The seven staggered recurring tasks (1st, 5th, 10th, Thursdays, 15th, 20th, 27th at 09:00). */
export const LOOP_TEMPLATES: readonly LoopTemplate[] = [
  {
    id: 1,
    tier: 1,
    name: "Grants portal check and document staging",
    schedule: { type: "monthly", day: 1 },
    time: "09:00",
    minutes: 10,
    actionType: "submit_docs",
    contactKey: "tier1.submit_docs",
    summary: "Check the grant portals you use for new openings and deadlines, and get the documents they need ready.",
    steps: [
      "Open each grant portal you track and note any new deadlines.",
      "Add each deadline to your calendar with a reminder a week before.",
      "Gather the documents each application asks for into one folder.",
      "Prefill the forms from your vault and review every field.",
      "Submit yourself once you have read the filled forms.",
    ],
  },
  {
    id: 2,
    tier: 2,
    name: "Auto insurance and housing clock check",
    schedule: { type: "monthly", day: 5 },
    time: "09:00",
    minutes: 5,
    actionType: "overlap_required",
    contactKey: "tier2.auto_insurance",
    summary: "Check when your insurance term and housing dates end so a new policy starts before the old one stops.",
    steps: [
      "Look up the end date of your current insurance term.",
      "If it ends within three weeks, ask for new quotes now.",
      "Make sure any new policy starts on or before the old end date.",
      "Note your housing lease or payment dates for the month.",
    ],
  },
  {
    id: 3,
    tier: 3,
    name: "Bank, card and cloud credit check",
    schedule: { type: "monthly", day: 10 },
    time: "09:00",
    minutes: 10,
    actionType: "verify_progress",
    contactKey: "tier3.bank",
    summary: "Check progress on bank bonuses, card terms and cloud or AI credits before their windows close.",
    steps: [
      "Check each open account bonus against its requirements.",
      "Note how many days are left on each bonus or credit window.",
      "Confirm deposits or spending you still need this month.",
      "Plan when to close or downgrade anything you no longer need.",
    ],
  },
  {
    id: 4,
    tier: 4,
    name: "Weekly grocery and detergent rebate stack",
    schedule: { type: "weekly", weekday: 3 },
    time: "09:00",
    minutes: 5,
    actionType: "stack_receipt",
    contactKey: "tier4.rebates",
    summary: "Plan the week's shopping around current rebates and send in last week's receipts.",
    steps: [
      "Check the rebate apps you use for this week's offers.",
      "Build your shopping list around the offers you will use.",
      "Upload last week's receipts before they expire.",
      "Log what you saved in your ledger.",
    ],
  },
  {
    id: 5,
    tier: 5,
    name: "Free gear scan and 30-day return check",
    schedule: { type: "monthly", day: 15 },
    time: "09:00",
    minutes: 5,
    actionType: "audit_returns",
    contactKey: "tier5.returns",
    summary: "Look for free gear offers and check which purchases are still inside their return window.",
    steps: [
      "List purchases made in the last 30 days.",
      "Mark any you plan to return and its last return day.",
      "Pack and send returns at least three days before the deadline.",
      "Check for free gear offers you qualify for.",
    ],
  },
  {
    id: 6,
    tier: 6,
    name: "Streaming rotation and cancel check",
    schedule: { type: "monthly", day: 20 },
    time: "09:00",
    minutes: 5,
    actionType: "cancel_before_bill",
    contactKey: "tier6.streaming",
    summary: "Keep one streaming service at a time and cancel it before the next bill.",
    steps: [
      "Check which streaming service is active and its next bill date.",
      "Cancel it before that date if you are done with it.",
      "Pick next month's service and note its start date.",
    ],
  },
  {
    id: 7,
    tier: 2,
    name: "eSIM trial 3-day overlap handoff",
    schedule: { type: "monthly", day: 27 },
    time: "09:00",
    minutes: 5,
    actionType: "overlap_required",
    contactKey: "tier2.esim",
    summary: "Start the next phone trial three days before the current one ends so service never drops.",
    steps: [
      "Check the end date of your current phone trial.",
      "Pick a next trial whose network has cleared its cooldown.",
      "Activate it three days before the current trial ends.",
      "Test calls and data, then let the old trial lapse.",
    ],
  },
];

/** Provider cycle defaults from tiers.json. */
export const PROVIDER_DEFAULTS: readonly ProviderDefault[] = [
  { providerName: "T-Mobile trial", tier: 2, parentNetwork: "T-Mobile", windowDays: 30, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: false, zeroLapseCritical: false, contactKey: "tier2.esim" },
  { providerName: "Verizon trial", tier: 2, parentNetwork: "Verizon", windowDays: 30, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: false, zeroLapseCritical: false, contactKey: "tier2.esim" },
  { providerName: "Visible trial", tier: 2, parentNetwork: "Verizon", windowDays: 15, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: false, zeroLapseCritical: false, contactKey: "tier2.esim" },
  { providerName: "Cricket trial", tier: 2, parentNetwork: "AT&T", windowDays: 14, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: false, zeroLapseCritical: false, contactKey: "tier2.esim" },
  { providerName: "Auto insurance (6-month term)", tier: 2, parentNetwork: null, windowDays: 180, overlapDaysBefore: 21, cooldownDays: 0, requiresCard: true, zeroLapseCritical: true, contactKey: "tier2.auto_insurance" },
  { providerName: "Checking account bonus", tier: 3, parentNetwork: null, windowDays: 90, overlapDaysBefore: 7, cooldownDays: 365, requiresCard: false, zeroLapseCritical: false, contactKey: "tier3.bank" },
  { providerName: "Cloud or AI free credit", tier: 3, parentNetwork: null, windowDays: 90, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: true, zeroLapseCritical: false, contactKey: "tier3.bank" },
  { providerName: "Grocery membership trial", tier: 4, parentNetwork: null, windowDays: 30, overlapDaysBefore: 3, cooldownDays: 365, requiresCard: true, zeroLapseCritical: false, contactKey: "tier4.rebates" },
  { providerName: "Purchase return window", tier: 5, parentNetwork: null, windowDays: 30, overlapDaysBefore: 3, cooldownDays: 0, requiresCard: false, zeroLapseCritical: false, contactKey: "tier5.returns" },
  { providerName: "Streaming app (one per month)", tier: 6, parentNetwork: null, windowDays: 30, overlapDaysBefore: 0, cooldownDays: 0, requiresCard: true, zeroLapseCritical: false, contactKey: "tier6.streaming" },
];

/** Look up a tier by id; throws for an unknown id. */
export function tierById(id: number): Tier {
  const t = TIERS.find((x) => x.id === id);
  if (!t) throw new RangeError(`unknown tier ${id}`);
  return t;
}

/** Look up a loop template by id; throws for an unknown id. */
export function loopTemplateById(id: number): LoopTemplate {
  const t = LOOP_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new RangeError(`unknown loop template ${id}`);
  return t;
}

/** Plain-English description of a schedule, e.g. "Every month on the 27th" or "Every Thursday". */
export function describeSchedule(schedule: Schedule): string {
  if (schedule.type === "weekly") {
    const names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const name = names[schedule.weekday];
    if (name === undefined) throw new RangeError("weekday must be 0..6");
    return `Every ${name}`;
  }
  const d = schedule.day;
  if (!Number.isInteger(d) || d < 1 || d > 31) throw new RangeError("day must be 1..31");
  const suffix = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  const base = `Every month on the ${d}${suffix}`;
  return d >= 29 ? `${base} (or the last day of shorter months)` : base;
}
