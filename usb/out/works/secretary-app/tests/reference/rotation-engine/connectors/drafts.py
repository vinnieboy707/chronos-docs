"""Turn a checkpoint row into a draft: facts from the DB, address from config.

Shared by ``scripts/run_daily.py`` (to decide whether a notification gets a
"Review Email" button) and ``scripts/open_draft.py`` (to open it), so both
apply exactly the same fail-closed rule.
"""
from __future__ import annotations

import sqlite3
from typing import Any

from connectors.email_templates import Draft, TemplateError, build_draft, build_mailto
from core.config import valid_contact_address


def checkpoint_context(conn: sqlite3.Connection, cp: sqlite3.Row,
                       env: dict[str, str]) -> dict[str, Any]:
    """Facts for a checkpoint's template, taken only from DB rows (+ SENDER_NAME)."""
    row = conn.execute(
        "SELECT c.*, p.provider_name, a.name AS asset_name FROM cycles c "
        "JOIN providers_or_rules p ON p.id = c.provider_id "
        "JOIN assets a ON a.id = c.asset_id WHERE c.id = ?", (cp["cycle_id"],)).fetchone()
    ctx: dict[str, Any] = {"sender_name": env.get("SENDER_NAME", ""),
                           "due_date": cp["due_date"],
                           "task_name": str(cp["action_type"]).replace("_", " ")}
    if row is not None:
        ctx.update(provider_name=row["provider_name"], asset_name=row["asset_name"],
                   renewal_date=row["hard_expire_date"],
                   reference_id=row["temp_number_or_policy"])
    return ctx


def resolve_contact(cp: sqlite3.Row, contacts: dict[str, str]) -> str:
    """Checkpoint's own address, else the contacts.json entry for its key, else ''."""
    if cp["contact_email"]:
        return str(cp["contact_email"])
    key = cp["contact_key"]
    return contacts.get(key, "") if key else ""


def checkpoint_draft(conn: sqlite3.Connection, cp: sqlite3.Row, contacts: dict[str, str],
                     env: dict[str, str]) -> Draft | None:
    """The draft for a checkpoint, or None when it must fail closed.

    A stored subject+body wins over the template. Raises
    :class:`TemplateError` if the template lacks a required fact.
    """
    to = resolve_contact(cp, contacts)
    if not valid_contact_address(to):
        return None
    if cp["email_subject"] and cp["email_body"]:
        return Draft(kind=cp["template_kind"] or "stored", to=to,
                     subject=str(cp["email_subject"]), body=str(cp["email_body"]))
    if not cp["template_kind"]:
        return None
    return build_draft(cp["template_kind"], to, checkpoint_context(conn, cp, env))


def draft_available(conn: sqlite3.Connection, cp: sqlite3.Row, contacts: dict[str, str],
                    env: dict[str, str]) -> bool:
    """True only if a real address exists and every required fact is present."""
    try:
        return checkpoint_draft(conn, cp, contacts, env) is not None
    except TemplateError:
        return False


def checkpoint_mailto(conn: sqlite3.Connection, cp: sqlite3.Row, contacts: dict[str, str],
                      env: dict[str, str]) -> str | None:
    """Percent-encoded mailto: URI for a checkpoint, or None (fail closed)."""
    d = checkpoint_draft(conn, cp, contacts, env)
    return None if d is None else build_mailto(d.to, d.subject, d.body)
