"""Structured JSON-lines logging (fixes F-06: no silent failures).

Privacy rule: callers pass event names, counts, ids, field *names* and
exit codes. Never pass vault values or document contents. As a second
guard, any key that looks like it could carry a value is dropped.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Keys that must never reach the log, whatever a caller passes.
_FORBIDDEN_KEYS = {"value", "values", "secret", "passphrase", "password",
                   "body", "plaintext", "content", "data"}


def _clean(fields: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in fields.items() if k.lower() not in _FORBIDDEN_KEYS}


def log_event(log_file: Path, event: str, level: str = "info", **fields: Any) -> dict[str, Any]:
    record = {
        "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "level": level,
        "event": event,
        **_clean(fields),
    }
    line = json.dumps(record, sort_keys=True, default=str)
    try:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        new = not log_file.exists()
        with open(log_file, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
        if new:
            try:
                os.chmod(log_file, 0o600)
            except OSError:
                pass
    except OSError as exc:
        # Fail loud, not silent: if the log can't be written, say so on stderr.
        print(f"[rotation-engine] could not write log {log_file}: {exc}", file=sys.stderr)
        print(line, file=sys.stderr)
    return record
