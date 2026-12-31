"""Load and validate the engine's JSON config, fail closed (fixes F-01, F-03).

Everything that used to be hard-coded in ``rotation_notify.py`` (tiers,
schedules, contact addresses, spam rules) now lives in ``config/*.json``.
This module is the one place that reads those files. Any missing file,
bad JSON, wrong shape or Policy P0 violation raises :class:`ConfigError`;
callers log it and exit non-zero instead of carrying on with half a config.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

CONFIG_VERSION = 1

ACTION_TYPES = (
    "overlap_required", "cancel_before_bill", "submit_docs", "stack_receipt",
    "verify_progress", "audit_returns",
)

# Policy P0: no placeholder / mock data in shipped or live config.
P0_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("placeholder domain example.com/.net/.org",
     re.compile(r"example\.(?:com|net|org)\b", re.IGNORECASE)),
    ("mock flag MOCK=true", re.compile(r"\bMOCK\\?[\"']?\s*[=:]\s*\\?[\"']?true\b", re.IGNORECASE)),
)

_PLACEHOLDER_DOMAINS = {"example.com", "example.net", "example.org", "localhost"}
_PLACEHOLDER_LOCALS = {"you", "yourname", "your.name", "name", "email", "username",
                       "changeme", "placeholder", "someone"}
_ADDRESS_RE = re.compile(
    r"^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$"
)
_TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")


class ConfigError(RuntimeError):
    """Config is missing, malformed or violates Policy P0. Always fatal."""


def valid_contact_address(addr: object) -> bool:
    """True only for a plausible, real-looking single email address.

    Rejects empty values, anything with whitespace or line breaks (header
    injection), the RFC 2606 documentation domains and obvious placeholders.
    """
    if not isinstance(addr, str) or not addr or len(addr) > 254:
        return False
    if not _ADDRESS_RE.match(addr):
        return False
    local, _, domain = addr.rpartition("@")
    domain = domain.lower()
    if local.lower() in _PLACEHOLDER_LOCALS:
        return False
    for bad in _PLACEHOLDER_DOMAINS:
        if domain == bad or domain.endswith("." + bad):
            return False
    return True


def load_json(path: Path) -> Any:
    """Read one JSON file or raise :class:`ConfigError` naming the file."""
    try:
        text = Path(path).read_text(encoding="utf-8")
    except FileNotFoundError:
        raise ConfigError(f"missing config file: {Path(path).name}") from None
    except OSError as exc:
        raise ConfigError(f"cannot read config file {Path(path).name}: {exc.strerror}") from None
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise ConfigError(f"invalid JSON in {Path(path).name} at line {exc.lineno}") from None


def p0_violations(config_dir: Path) -> list[tuple[str, str]]:
    """Scan every file in ``config_dir`` (recursively) for P0 patterns.

    Returns ``[(relative file name, rule description), ...]``; empty means clean.
    """
    found: list[tuple[str, str]] = []
    config_dir = Path(config_dir)
    if not config_dir.is_dir():
        return [(str(config_dir), "config directory missing")]
    for path in sorted(p for p in config_dir.rglob("*") if p.is_file()):
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            found.append((str(path.relative_to(config_dir)), "unreadable"))
            continue
        for desc, pattern in P0_PATTERNS:
            if pattern.search(text):
                found.append((str(path.relative_to(config_dir)), desc))
    return found


def assert_p0_clean(config_dir: Path) -> None:
    """Raise :class:`ConfigError` if any P0 pattern is present in config."""
    bad = p0_violations(config_dir)
    if bad:
        listing = ", ".join(f"{f} ({d})" for f, d in bad)
        raise ConfigError(f"Policy P0 violation in config: {listing}")


def _require(cond: bool, msg: str) -> None:
    if not cond:
        raise ConfigError(msg)


def _validate_schedule(task_id: object, sched: object) -> None:
    _require(isinstance(sched, dict), f"task {task_id}: schedule must be an object")
    assert isinstance(sched, dict)
    kind = sched.get("type")
    if kind == "monthly":
        day = sched.get("day")
        _require(isinstance(day, int) and not isinstance(day, bool) and 1 <= day <= 31,
                 f"task {task_id}: monthly day must be 1..31")
    elif kind == "weekly":
        wd = sched.get("weekday")
        _require(isinstance(wd, int) and not isinstance(wd, bool) and 0 <= wd <= 6,
                 f"task {task_id}: weekday must be 0 (Mon)..6 (Sun)")
    else:
        raise ConfigError(f"task {task_id}: schedule type must be monthly or weekly")


def _is_nonneg_int(v: object) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def validate_tiers(data: Any) -> dict[str, Any]:
    """Validate the structure of ``tiers.json``; return it unchanged."""
    _require(isinstance(data, dict), "tiers.json: top level must be an object")
    _require(data.get("version") == CONFIG_VERSION, "tiers.json: unsupported version")
    tasks = data.get("recurring_tasks")
    _require(isinstance(tasks, list) and len(tasks) > 0, "tiers.json: recurring_tasks missing")
    seen: set[int] = set()
    for t in tasks:
        _require(isinstance(t, dict), "tiers.json: each task must be an object")
        tid = t.get("id")
        _require(isinstance(tid, int) and not isinstance(tid, bool) and tid > 0,
                 "tiers.json: task id must be a positive integer")
        _require(tid not in seen, f"tiers.json: duplicate task id {tid}")
        seen.add(tid)
        tier = t.get("tier")
        _require(isinstance(tier, int) and not isinstance(tier, bool) and 1 <= tier <= 6,
                 f"task {tid}: tier must be 1..6")
        _require(isinstance(t.get("name"), str) and bool(t["name"].strip()),
                 f"task {tid}: name missing")
        _require(t.get("action_type") in ACTION_TYPES, f"task {tid}: unknown action_type")
        _require(isinstance(t.get("time"), str) and bool(_TIME_RE.match(t["time"])),
                 f"task {tid}: time must be HH:MM")
        _validate_schedule(tid, t.get("schedule"))
    provs = data.get("provider_defaults")
    _require(isinstance(provs, list), "tiers.json: provider_defaults missing")
    names: set[str] = set()
    for p in provs:
        _require(isinstance(p, dict), "tiers.json: provider entry must be an object")
        name = p.get("provider_name")
        _require(isinstance(name, str) and bool(name.strip()), "provider_name missing")
        _require(name not in names, f"duplicate provider {name}")
        names.add(name)
        tier = p.get("tier")
        _require(isinstance(tier, int) and not isinstance(tier, bool) and 1 <= tier <= 6,
                 f"provider {name}: tier must be 1..6")
        _require(_is_nonneg_int(p.get("window_days")) and p["window_days"] > 0,
                 f"provider {name}: window_days must be > 0")
        for key in ("overlap_days_before", "cooldown_days"):
            _require(_is_nonneg_int(p.get(key)), f"provider {name}: {key} must be >= 0")
        _require(p["overlap_days_before"] < p["window_days"],
                 f"provider {name}: overlap must be shorter than the window")
        for key in ("requires_card", "zero_lapse_critical"):
            _require(p.get(key) in (0, 1) and not isinstance(p.get(key), bool),
                     f"provider {name}: {key} must be 0 or 1")
    return data


def validate_contacts(data: Any) -> dict[str, str]:
    """Validate ``contacts.json`` and return the ``{key: address}`` map.

    Empty strings are allowed (the engine then fails closed to a plain
    reminder). A non-empty value that is not a real address is an error.
    """
    _require(isinstance(data, dict), "contacts.json: top level must be an object")
    _require(data.get("version") == CONFIG_VERSION, "contacts.json: unsupported version")
    contacts = data.get("contacts")
    _require(isinstance(contacts, dict), "contacts.json: contacts must be an object")
    out: dict[str, str] = {}
    for key, addr in contacts.items():
        _require(isinstance(addr, str), f"contacts.json: {key} must be a string")
        if addr and not valid_contact_address(addr):
            raise ConfigError(f"contacts.json: {key} is not a usable email address")
        out[key] = addr
    return out


def load_tiers(config_dir: Path) -> dict[str, Any]:
    """Load and validate ``config/tiers.json``."""
    return validate_tiers(load_json(Path(config_dir) / "tiers.json"))


def load_contacts(config_dir: Path) -> dict[str, str]:
    """Load and validate ``config/contacts.json``."""
    return validate_contacts(load_json(Path(config_dir) / "contacts.json"))


def read_env(path: Path) -> dict[str, str]:
    """Parse a simple ``KEY=VALUE`` .env file. Missing file -> empty dict."""
    out: dict[str, str] = {}
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return out
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
            val = val[1:-1]
        out[key.strip()] = val
    return out


def load_all(config_dir: Path) -> dict[str, Any]:
    """P0 scan + load every engine config file. Raises ConfigError on any problem."""
    from core.spam_filter import load_rules  # local import: avoids a cycle

    assert_p0_clean(config_dir)
    return {
        "tiers": load_tiers(config_dir),
        "contacts": load_contacts(config_dir),
        "spam_rules": load_rules(Path(config_dir) / "spam_rules.json"),
        "env": read_env(Path(config_dir) / ".env"),
    }
