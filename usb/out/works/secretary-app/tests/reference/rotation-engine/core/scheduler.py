"""Pure date math for the staggered calendar (fixes F-08's date bugs).

No I/O, no clock reads: every function takes the dates it needs, so the
month-end, leap-year and year-rollover cases are easy to test.

Conventions
-----------
* Monthly day ``D`` that does not exist in a month clamps to the month's
  last day (day 31 -> Feb 28, or Feb 29 in a leap year; Apr 30, ...).
* Weekdays use Python's numbering: Monday=0 ... Thursday=3 ... Sunday=6.
* Alerts fire 2 days before, 1 day before and on the day (``days_out`` 2/1/0).
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Any

ALERT_OFFSETS = (2, 1, 0)
THURSDAY = 3


def add_days(d: date, n: int) -> date:
    """Return ``d`` shifted by ``n`` days (negative allowed)."""
    return d + timedelta(days=n)


def parse_date(value: str) -> date:
    """Strict ISO ``YYYY-MM-DD`` parser; raises ValueError on anything else."""
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("date must be YYYY-MM-DD")
    return date.fromisoformat(value)


def monthly_occurrence(year: int, month: int, day: int) -> date:
    """The date of monthly day ``day`` in ``year``/``month``, clamped to month end."""
    if not 1 <= day <= 31:
        raise ValueError("day must be 1..31")
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day, last))


def _next_month(year: int, month: int) -> tuple[int, int]:
    return (year + 1, 1) if month == 12 else (year, month + 1)


def next_monthly(after: date, day: int, inclusive: bool = False) -> date:
    """First occurrence of monthly ``day`` strictly after ``after``.

    With ``inclusive=True`` an occurrence on ``after`` itself counts.
    """
    occ = monthly_occurrence(after.year, after.month, day)
    if occ > after or (inclusive and occ == after):
        return occ
    y, m = _next_month(after.year, after.month)
    return monthly_occurrence(y, m, day)


def next_weekday(after: date, weekday: int, inclusive: bool = False) -> date:
    """First ``weekday`` (0=Mon..6=Sun) strictly after ``after`` (or on it if inclusive)."""
    if not 0 <= weekday <= 6:
        raise ValueError("weekday must be 0..6")
    delta = (weekday - after.weekday()) % 7
    if delta == 0 and not inclusive:
        delta = 7
    return after + timedelta(days=delta)


def alert_dates(target: date) -> dict[int, date]:
    """``{2: target-2, 1: target-1, 0: target}``."""
    return {k: target - timedelta(days=k) for k in ALERT_OFFSETS}


def due_today(today: date, target: date) -> int | None:
    """``days_out`` (2, 1 or 0) if an alert for ``target`` is due on ``today``, else None."""
    delta = (target - today).days
    return delta if delta in ALERT_OFFSETS else None


def matches_schedule(d: date, schedule: dict[str, Any]) -> bool:
    """True if ``d`` is an occurrence of a monthly/weekly schedule dict."""
    kind = schedule.get("type")
    if kind == "monthly":
        return d == monthly_occurrence(d.year, d.month, int(schedule["day"]))
    if kind == "weekly":
        return d.weekday() == int(schedule["weekday"])
    raise ValueError(f"unknown schedule type: {kind!r}")


def targets_in_window(today: date, schedule: dict[str, Any]) -> list[tuple[date, int]]:
    """Occurrences of ``schedule`` that need an alert today, as ``(target, days_out)``.

    Looks at today, tomorrow and the day after, so a task on the 1st alerts
    on the 30th/31st (-2d) of the previous month even across a year change.
    """
    out: list[tuple[date, int]] = []
    for k in sorted(ALERT_OFFSETS):
        cand = today + timedelta(days=k)
        if matches_schedule(cand, schedule):
            out.append((cand, k))
    return out


def dispute_deadline(received: date, days: int = 30) -> date:
    """Statutory 30-day clock (FCRA dispute / FDCPA validation window)."""
    return add_days(received, days)
