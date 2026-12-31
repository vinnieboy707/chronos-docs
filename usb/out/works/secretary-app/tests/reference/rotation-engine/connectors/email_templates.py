"""Plain-text email drafts and safe ``mailto:`` URIs (fixes F-01, F-02).

* :func:`build_draft` returns ``None`` (fail closed) when the contact is
  missing, a placeholder or not a usable address. The caller then sends a
  plain reminder with no "Review Email" button.
* Templates only use facts passed in ``context`` (which callers take from
  DB rows). A required fact that is missing raises :class:`TemplateError`;
  nothing is invented.
* :func:`build_mailto` percent-encodes every part with
  ``urllib.parse.quote(..., safe="")`` so apostrophes, ampersands, ``?``,
  ``#`` and line breaks survive the trip into the mail app intact.

The tool never sends anything: a draft is opened for the human to read
and press Send.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

from core.config import valid_contact_address

KINDS = ("debt_validation", "insurance_quote", "loan_terms", "reminder")


class TemplateError(ValueError):
    """A required fact for the template is missing (never invented)."""


@dataclass(frozen=True)
class Draft:
    """One email draft for human review. Never sent by the engine."""

    kind: str
    to: str
    subject: str
    body: str


def _need(context: Mapping[str, Any], *keys: str) -> dict[str, str]:
    missing = [k for k in keys if context.get(k) in (None, "")]
    if missing:
        raise TemplateError(f"missing facts for template: {', '.join(missing)}")
    return {k: str(context[k]) for k in keys}


def _opt(context: Mapping[str, Any], key: str) -> str | None:
    v = context.get(key)
    return None if v in (None, "") else str(v)


def _sign(context: Mapping[str, Any]) -> str:
    name = _opt(context, "sender_name")
    return "Sincerely,\n" + (name if name else "")


def _money(v: str) -> str:
    try:
        return f"${float(v):,.2f}"
    except ValueError:
        return v


def _debt_validation(c: Mapping[str, Any]) -> tuple[str, str]:
    f = _need(c, "collector_name", "reference_id", "amount_usd")
    orig = _opt(c, "original_creditor")
    subject = f"Debt validation request - reference {f['reference_id']}"
    lines = [
        f"To {f['collector_name']},",
        "",
        f"I am writing about the account you list under reference {f['reference_id']}"
        + (f" (original creditor: {orig})" if orig else "")
        + f", with a stated balance of {_money(f['amount_usd'])}.",
        "",
        ("Under the Fair Debt Collection Practices Act, 15 U.S.C. 1692g, I request validation"
         " of this debt. Please provide in writing:"),
        "1. The name and address of the original creditor.",
        "2. An itemized statement of the amount claimed, including interest and fees.",
        "3. A copy of the agreement or other record that creates the obligation.",
        "4. Proof that you are licensed to collect debts in my state.",
        "",
        ("Please pause collection activity until you have sent this validation."
         " This letter is not an acknowledgment that I owe this debt."),
        "",
        _sign(c),
    ]
    return subject, "\n".join(lines)


def _insurance_quote(c: Mapping[str, Any]) -> tuple[str, str]:
    f = _need(c, "provider_name", "renewal_date")
    asset = _opt(c, "asset_name")
    subject = f"Quote request - policy starting {f['renewal_date']}"
    lines = [
        f"Hello {f['provider_name']} team,",
        "",
        "I would like a 6-month auto insurance quote"
        + (f" for my {asset}" if asset else "")
        + f", with coverage starting at 12:01 AM on {f['renewal_date']}.",
        "",
        "Please include:",
        "1. The total premium and the payment schedule.",
        "2. Coverage limits and deductibles.",
        "3. Whether written proof of insurance can be issued before the start date.",
        "",
        "I need continuous coverage with no gap between policies.",
        "",
        _sign(c),
    ]
    return subject, "\n".join(lines)


def _loan_terms(c: Mapping[str, Any]) -> tuple[str, str]:
    f = _need(c, "provider_name")
    ref = _opt(c, "reference_id")
    subject = "Request for loan terms" + (f" - application {ref}" if ref else "")
    lines = [
        f"Hello {f['provider_name']} team,",
        "",
        "Before I accept any offer"
        + (f" on application {ref}" if ref else "")
        + ", please send the full terms in writing:",
        "1. APR and whether the rate is fixed or variable.",
        "2. Origination and any other fees.",
        "3. The repayment schedule and any prepayment penalty.",
        "4. Whether you run a hard credit pull, and whether a personal guarantee is required.",
        "",
        _sign(c),
    ]
    return subject, "\n".join(lines)


def _reminder(c: Mapping[str, Any]) -> tuple[str, str]:
    f = _need(c, "task_name", "due_date")
    subject = f"Reminder: {f['task_name']} ({f['due_date']})"
    body = f"{f['task_name']} is due on {f['due_date']}.\n\n{_sign(c)}"
    return subject, body


_BUILDERS: dict[str, Callable[[Mapping[str, Any]], tuple[str, str]]] = {
    "debt_validation": _debt_validation,
    "insurance_quote": _insurance_quote,
    "loan_terms": _loan_terms,
    "reminder": _reminder,
}


def build_draft(kind: str, contact_email: str | None,
                context: Mapping[str, Any]) -> Draft | None:
    """Build a draft, or return None when there is no real address (fail closed)."""
    if kind not in _BUILDERS:
        raise TemplateError(f"unknown template kind: {kind!r}")
    if not valid_contact_address(contact_email):
        return None
    assert isinstance(contact_email, str)
    subject, body = _BUILDERS[kind](context)
    return Draft(kind=kind, to=contact_email, subject=subject, body=body)


def build_mailto(to: str, subject: str, body: str) -> str:
    """Return a ``mailto:`` URI with every component percent-encoded.

    Raises ``ValueError`` for an address that is not a usable single address
    (this also blocks header injection through the ``to`` part).
    """
    if not valid_contact_address(to):
        raise ValueError("refusing to build mailto for an unusable address")
    return ("mailto:" + quote(to, safe="@")
            + "?subject=" + quote(subject, safe="")
            + "&body=" + quote(body, safe=""))


def draft_mailto(draft: Draft) -> str:
    """:func:`build_mailto` for a :class:`Draft`."""
    return build_mailto(draft.to, draft.subject, draft.body)
