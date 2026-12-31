/**
 * Provider cycle rules: overlap triggers, cooldowns, zero-lapse and the
 * planned -> active -> completed | expired state machine.
 *
 * Port of the rotation engine's `core/state_machine.py`, without the SQLite
 * parts: every function is pure and takes the rows it needs. Date conventions
 * follow the guide: a 30-day trial starting Jan 1 hard-expires Jan 31, its
 * 3-day overlap alert fires Jan 28, and a 365-day cooldown clears on
 * `start + 365`.
 *
 * One deliberate extension: {@link canStart} also applies cooldowns and the
 * open-cycle block across providers that share a `parentNetwork` (for example
 * two brands on the same carrier). Pass `{ shareParentNetwork: false }` to get
 * the Python engine's provider-only behaviour.
 */
import { addDays, compareYMD, parseYMD, type YMD } from "./schedule";

/** Cycle statuses. */
export type CycleStatus = "planned" | "active" | "completed" | "expired";

/** Allowed status changes. */
export const TRANSITIONS: Readonly<Record<CycleStatus, readonly CycleStatus[]>> = {
  planned: ["active"],
  active: ["completed", "expired"],
  completed: [],
  expired: [],
};

/** A status change the state machine does not allow. */
export class IllegalTransition extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IllegalTransition";
  }
}

/** The parts of a provider rule the state machine needs. */
export interface ProviderRule {
  id: number;
  tier: number;
  providerName: string;
  windowDays: number;
  overlapDaysBefore: number;
  cooldownDays: number;
  zeroLapseCritical?: boolean;
  parentNetwork?: string | null;
}

/** An asset (phone line, vehicle, account holder ...) cycles run on. */
export interface CycleAsset {
  id: number;
  status: string;
}

/** A past or current cycle, as stored. */
export interface CycleRecord {
  id?: number;
  assetId: number;
  providerId: number;
  status: CycleStatus;
  startDate: YMD;
  overlapTriggerDate?: YMD | null;
  hardExpireDate?: YMD | null;
  cooldownClearDate?: YMD | null;
  /** Parent network of the cycle's provider, used for shared-network cooldowns. */
  parentNetwork?: string | null;
}

/** All derived dates of one cycle. */
export interface CycleDates {
  start: YMD;
  overlapTrigger: YMD;
  hardExpire: YMD;
  cooldownClear: YMD;
}

/** Result of {@link canStart}. */
export interface Decision {
  ok: boolean;
  reason: string;
  /** Earliest date the start would be allowed, when blocked by a cooldown. */
  earliest?: YMD;
}

function checkNonNegInt(v: number, name: string): void {
  if (!Number.isInteger(v) || v < 0) throw new RangeError(`${name} must be >= 0`);
}

/** `hardExpire - overlapDays`. */
export function overlapTriggerDate(hardExpire: YMD, overlapDays: number): YMD {
  checkNonNegInt(overlapDays, "overlapDays");
  return addDays(hardExpire, -overlapDays);
}

/** `start + cooldownDays`. */
export function cooldownClearDate(start: YMD, cooldownDays: number): YMD {
  checkNonNegInt(cooldownDays, "cooldownDays");
  return addDays(start, cooldownDays);
}

/** Derive expire, overlap and cooldown dates for a cycle starting on `start`. */
export function computeCycleDates(start: YMD, rule: ProviderRule): CycleDates {
  checkNonNegInt(rule.windowDays, "windowDays");
  const hardExpire = addDays(start, rule.windowDays);
  return {
    start,
    overlapTrigger: overlapTriggerDate(hardExpire, rule.overlapDaysBefore),
    hardExpire,
    cooldownClear: cooldownClearDate(start, rule.cooldownDays),
  };
}

/** True only if the new policy starts on or before the old one expires (no gap, not even one day). */
export function zeroLapseOk(oldExpire: YMD, newStart: YMD): boolean {
  return compareYMD(newStart, oldExpire) <= 0;
}

/** Options for {@link canStart}. */
export interface CanStartOptions {
  /** Apply blocks across providers with the same parent network (default true). */
  shareParentNetwork?: boolean;
}

/**
 * May `asset` start a new cycle with `provider` on date `on`?
 *
 * Blocks when the asset is not active, when the asset already has a planned
 * or active cycle with this provider (or its parent network), or when an
 * earlier such cycle has not cleared its cooldown. `earliest` is the latest
 * blocking clear date.
 */
export function canStart(
  provider: ProviderRule,
  asset: CycleAsset,
  history: Iterable<CycleRecord>,
  on: YMD,
  options: CanStartOptions = {},
): Decision {
  parseYMD(on);
  if (asset.status !== "active") return { ok: false, reason: "asset is not active" };
  const share = options.shareParentNetwork ?? true;
  const network = provider.parentNetwork ?? null;
  let latestBlock: YMD | null = null;
  for (const cyc of history) {
    if (cyc.assetId !== asset.id) continue;
    const sameProvider = cyc.providerId === provider.id;
    const sameNetwork = share && network !== null && (cyc.parentNetwork ?? null) === network;
    if (!sameProvider && !sameNetwork) continue;
    if (cyc.status === "planned" || cyc.status === "active") {
      return {
        ok: false,
        reason: sameProvider
          ? "asset already has an open cycle with this provider"
          : "asset already has an open cycle on this provider's network",
      };
    }
    const clear = cyc.cooldownClearDate ?? cooldownClearDate(cyc.startDate ?? on, provider.cooldownDays);
    if (compareYMD(on, clear) < 0 && (latestBlock === null || compareYMD(clear, latestBlock) > 0)) {
      latestBlock = clear;
    }
  }
  if (latestBlock !== null) return { ok: false, reason: "cooldown has not cleared", earliest: latestBlock };
  return { ok: true, reason: "ok" };
}

function isStatus(v: string): v is CycleStatus {
  return Object.prototype.hasOwnProperty.call(TRANSITIONS, v);
}

/** Throw {@link IllegalTransition} unless `old -> next` is allowed. */
export function checkTransition(old: string, next: string): void {
  if (!isStatus(old)) throw new IllegalTransition(`unknown status ${JSON.stringify(old)}`);
  if (!isStatus(next) || !TRANSITIONS[old].includes(next)) {
    throw new IllegalTransition(`illegal transition ${old} -> ${next}`);
  }
}

/**
 * Return a copy of `cycle` moved to `next` after validating the change.
 * Completing a cycle also requires zero open checkpoints (the human gate).
 */
export function transition<T extends CycleRecord>(cycle: T, next: CycleStatus, openCheckpoints = 0): T {
  checkTransition(cycle.status, next);
  if (next === "completed" && openCheckpoints > 0) {
    throw new IllegalTransition(`cycle has ${openCheckpoints} open checkpoint(s)`);
  }
  return { ...cycle, status: next };
}

/** Input for {@link planCycle}. */
export interface PlanCycleInput {
  provider: ProviderRule;
  asset: CycleAsset;
  history: Iterable<CycleRecord>;
  start: YMD;
  status?: "planned" | "active";
  /** Expiry of the policy this one replaces; checked for zero-lapse providers. */
  previousExpire?: YMD | null;
  options?: CanStartOptions;
}

/**
 * Build a new cycle record with all derived dates (the pure part of the
 * engine's `create_cycle`). Enforces zero-lapse and cooldown; throws on
 * violation.
 */
export function planCycle(input: PlanCycleInput): CycleRecord & CycleDatesFields {
  const status = input.status ?? "planned";
  if (status !== "planned" && status !== "active") {
    throw new IllegalTransition("a new cycle must start as planned or active");
  }
  const { provider, start } = input;
  if (provider.zeroLapseCritical && input.previousExpire != null && !zeroLapseOk(input.previousExpire, start)) {
    throw new RangeError("zero-lapse violation: new policy would start after the old one expires");
  }
  const decision = canStart(provider, input.asset, input.history, start, input.options);
  if (!decision.ok) throw new RangeError(`cannot start cycle: ${decision.reason}`);
  const d = computeCycleDates(start, provider);
  return {
    assetId: input.asset.id,
    providerId: provider.id,
    status,
    startDate: d.start,
    overlapTriggerDate: d.overlapTrigger,
    hardExpireDate: d.hardExpire,
    cooldownClearDate: d.cooldownClear,
    parentNetwork: provider.parentNetwork ?? null,
  };
}

/** The date fields {@link planCycle} always fills. */
export interface CycleDatesFields {
  overlapTriggerDate: YMD;
  hardExpireDate: YMD;
  cooldownClearDate: YMD;
}
