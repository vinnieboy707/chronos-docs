"""Cycle rules: overlap triggers, cooldowns, zero-lapse and legal transitions.

Pure functions plus one small DB helper (:func:`transition`). Date
conventions follow the guide's example: a 30-day T-Mobile trial starting
Jan 1 has ``hard_expire`` Jan 31, its overlap alert (3 days before) on
Jan 28, and with a 365-day cooldown it clears on ``start + 365``.
"""
from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from typing import Any

from core.scheduler import add_days, parse_date

TRANSITIONS: dict[str, frozenset[str]] = {
    "planned": frozenset({"active"}),
    "active": frozenset({"completed", "expired"}),
    "completed": frozenset(),
    "expired": frozenset(),
}


class IllegalTransition(ValueError):
    """A status change the state machine does not allow."""


@dataclass(frozen=True)
class ProviderRule:
    """The parts of a providers_or_rules row the state machine needs."""

    id: int
    tier: int
    provider_name: str
    window_days: int
    overlap_days_before: int
    cooldown_days: int
    zero_lapse_critical: bool = False
    parent_network: str | None = None

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> ProviderRule:
        return cls(id=int(row["id"]), tier=int(row["tier"]),
                   provider_name=str(row["provider_name"]),
                   window_days=int(row["window_days"]),
                   overlap_days_before=int(row["overlap_days_before"]),
                   cooldown_days=int(row["cooldown_days"]),
                   zero_lapse_critical=bool(row["zero_lapse_critical"]),
                   parent_network=row["parent_network"])


@dataclass(frozen=True)
class CycleDates:
    """All derived dates of one cycle."""

    start: date
    overlap_trigger: date
    hard_expire: date
    cooldown_clear: date


@dataclass(frozen=True)
class Decision:
    """Result of :func:`can_start`. Truthy when the start is allowed."""

    ok: bool
    reason: str
    earliest: date | None = None

    def __bool__(self) -> bool:
        return self.ok


def overlap_trigger_date(hard_expire: date, overlap_days: int) -> date:
    """``hard_expire - overlap_days``."""
    if overlap_days < 0:
        raise ValueError("overlap_days must be >= 0")
    return add_days(hard_expire, -overlap_days)


def cooldown_clear_date(start: date, cooldown_days: int) -> date:
    """``start + cooldown_days``."""
    if cooldown_days < 0:
        raise ValueError("cooldown_days must be >= 0")
    return add_days(start, cooldown_days)


def compute_cycle_dates(start: date, rule: ProviderRule) -> CycleDates:
    """Derive expire, overlap and cooldown dates for a cycle starting ``start``."""
    hard_expire = add_days(start, rule.window_days)
    return CycleDates(start=start,
                      overlap_trigger=overlap_trigger_date(hard_expire, rule.overlap_days_before),
                      hard_expire=hard_expire,
                      cooldown_clear=cooldown_clear_date(start, rule.cooldown_days))


def zero_lapse_ok(old_expire: date, new_start: date) -> bool:
    """True only if the new policy starts on or before the old one expires (no gap)."""
    return new_start <= old_expire


def _as_date(v: Any) -> date | None:
    if v is None or isinstance(v, date):
        return v
    return parse_date(str(v))


def can_start(provider: ProviderRule, asset: Mapping[str, Any],
              history: Iterable[Mapping[str, Any]], on: date) -> Decision:
    """May ``asset`` start a new cycle with ``provider`` on date ``on``?

    Blocks when the asset is not active, when the same asset already has a
    planned/active cycle with this provider, or when an earlier cycle with
    this provider on this asset has not cleared its cooldown.
    """
    if asset["status"] != "active":
        return Decision(False, "asset is not active")
    latest_block: date | None = None
    for cyc in history:
        if int(cyc["provider_id"]) != provider.id or int(cyc["asset_id"]) != int(asset["id"]):
            continue
        if cyc["status"] in ("planned", "active"):
            return Decision(False, "asset already has an open cycle with this provider")
        clear = _as_date(cyc["cooldown_clear_date"])
        if clear is None:
            clear = cooldown_clear_date(_as_date(cyc["start_date"]) or on, provider.cooldown_days)
        if on < clear and (latest_block is None or clear > latest_block):
            latest_block = clear
    if latest_block is not None:
        return Decision(False, "cooldown has not cleared", earliest=latest_block)
    return Decision(True, "ok")


def check_transition(old: str, new: str) -> None:
    """Raise :class:`IllegalTransition` unless ``old -> new`` is allowed."""
    if old not in TRANSITIONS:
        raise IllegalTransition(f"unknown status {old!r}")
    if new not in TRANSITIONS[old]:
        raise IllegalTransition(f"illegal transition {old} -> {new}")


def transition(conn: sqlite3.Connection, cycle_id: int, new_status: str) -> None:
    """Move one cycle to ``new_status`` after validating the change.

    Completing a cycle also requires every checkpoint on it to be done
    (the human-in-the-loop gate).
    """
    row = conn.execute("SELECT status FROM cycles WHERE id = ?", (cycle_id,)).fetchone()
    if row is None:
        raise IllegalTransition(f"cycle {cycle_id} does not exist")
    check_transition(row["status"], new_status)
    if new_status == "completed":
        open_n = conn.execute("SELECT COUNT(*) FROM checkpoints WHERE cycle_id = ? "
                              "AND completed_at IS NULL", (cycle_id,)).fetchone()[0]
        if open_n:
            raise IllegalTransition(f"cycle {cycle_id} has {open_n} open checkpoint(s)")
    with conn:
        cur = conn.execute("UPDATE cycles SET status = ? WHERE id = ? AND status = ?",
                           (new_status, cycle_id, row["status"]))
        if cur.rowcount != 1:
            raise IllegalTransition(f"cycle {cycle_id} changed while updating")


def create_cycle(conn: sqlite3.Connection, asset_id: int, provider_id: int, start: date,
                 status: str = "planned", temp_number_or_policy: str | None = None,
                 previous_expire: date | None = None) -> int:
    """Insert a cycle with all derived dates. Enforces cooldown and zero-lapse.

    ``previous_expire`` is the expiry of the policy this one replaces; for
    zero-lapse-critical providers a gap raises ``ValueError``.
    """
    if status not in ("planned", "active"):
        raise IllegalTransition("a new cycle must start as planned or active")
    prow = conn.execute("SELECT * FROM providers_or_rules WHERE id = ?", (provider_id,)).fetchone()
    arow = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    if prow is None or arow is None:
        raise ValueError("unknown asset or provider")
    rule = ProviderRule.from_row(prow)
    if rule.zero_lapse_critical and previous_expire is not None \
            and not zero_lapse_ok(previous_expire, start):
        raise ValueError("zero-lapse violation: new policy would start after the old one expires")
    history = conn.execute("SELECT * FROM cycles WHERE asset_id = ? AND provider_id = ?",
                           (asset_id, provider_id)).fetchall()
    decision = can_start(rule, arow, history, start)
    if not decision:
        raise ValueError(f"cannot start cycle: {decision.reason}")
    d = compute_cycle_dates(start, rule)
    with conn:
        cur = conn.execute(
            "INSERT INTO cycles(asset_id, provider_id, start_date, overlap_trigger_date, "
            "hard_expire_date, cooldown_clear_date, temp_number_or_policy, status) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (asset_id, provider_id, d.start.isoformat(), d.overlap_trigger.isoformat(),
             d.hard_expire.isoformat(), d.cooldown_clear.isoformat(),
             temp_number_or_policy, status))
    return int(cur.lastrowid or 0)
