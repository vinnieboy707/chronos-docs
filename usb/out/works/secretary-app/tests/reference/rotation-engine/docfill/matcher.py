"""Match form fields to vault keys by name and tooltip.

Field names like ``topmostSubform[0].Page1[0].f1_01[0]`` carry no meaning,
so the tooltip (``/TU``) is preferred. Text is normalised (camelCase split,
``_``/punctuation removed, index brackets and generic tokens dropped) and
compared with the catalogue aliases. A match below the threshold is left
unmatched, so the field stays blank. Sensitive keys need much stronger
evidence. A saved per-form map (field -> vault key, never values) overrides
automatic matching.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .fields import CATALOGUE, is_sensitive

THRESHOLD = 0.6
SENSITIVE_THRESHOLD = 0.92
REVIEW_FLOOR = 0.35
NAME_WEIGHT = 0.9  # field names are weaker evidence than tooltips
SKIP = None  # value stored in a map for "leave this field blank"

_STOPWORDS = frozenset(
    ["a", "an", "and", "any", "are", "as", "at", "be", "by", "enter", "for", "here", "if", "in", "is", "it", "mm", "dd", "yyyy", "yy", "of", "on", "or", "please", "print", "the", "this", "to", "type", "your", "you", "with"])
_JUNK = re.compile(
    r"^(?:\d+|[a-z]{1,2}\d+[a-z]?|page\d*|topmost|topmostsubform|subform\d*|form\d*|field\d*|"
    r"text\d*|txt\d*|textfield\d*|textbox\d*|checkbox\d*|check\d*|box\d*|"
    r"untitled\d*|widget|fill\d*|line\d*|row\d*|col\d*)$")
_REPLACE = (
    (re.compile(r"e-?mail", re.IGNORECASE), " email "),
    (re.compile(r"d\.o\.b\.?", re.IGNORECASE), " dob "),
    (re.compile(r"\bzip\s*\+\s*4\b", re.IGNORECASE), " zip "),
    (re.compile(r"\bno\.(?=\s|$)", re.IGNORECASE), " number "),
    (re.compile(r"#"), " number "),
    (re.compile(r"\btoday'?s\b", re.IGNORECASE), " todays "),
    (re.compile(r"driver'?s", re.IGNORECASE), " drivers "),
)


@dataclass(frozen=True)
class Match:
    """Result for one form field. ``vault_key`` is None when unmatched."""

    field_name: str
    tooltip: str
    vault_key: str | None
    score: float
    reason: str
    candidate: str | None = None  # best guess below threshold (needs review)


def _camel_split(text: str) -> str:
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    return re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", text)


def normalise(text: str | None) -> list[str]:
    """Lowercase meaningful tokens of a field name or tooltip, in order."""
    if not text:
        return []
    text = re.sub(r"\[\d+\]", " ", text)
    for pattern, repl in _REPLACE:
        text = pattern.sub(repl, text)
    text = _camel_split(text)
    text = text.replace("'", "")
    tokens = re.split(r"[^A-Za-z0-9]+", text.lower())
    return [t for t in tokens if t and t not in _STOPWORDS and not _JUNK.match(t)]


def _primary(text: str) -> str:
    """Tooltip without parenthetical qualifiers ("Name (as shown ...)" -> "Name")."""
    stripped = re.sub(r"\([^)]*\)", " ", text)
    return stripped if normalise(stripped) else text


def _alias_index(vault: Any = None) -> dict[str, list[list[str]]]:
    index: dict[str, list[list[str]]] = {}
    for key, d in CATALOGUE.items():
        index[key] = [normalise(a) for a in d.aliases if normalise(a)]
        index[key].append(normalise(key))
    lister = getattr(vault, "fields", None)
    if callable(lister):
        for key in lister():
            if key in index:
                continue
            info = vault.info(key)
            phrases = [normalise(key)]
            if info is not None and normalise(info.label):
                phrases.append(normalise(info.label))
            index[key] = [p for p in phrases if p]
    return index


def _contiguous(tokens: list[str], alias: list[str]) -> bool:
    n = len(alias)
    return any(tokens[i:i + n] == alias for i in range(len(tokens) - n + 1))


def _score(tokens: list[str], alias: list[str]) -> float:
    if not tokens or not alias:
        return 0.0
    field_set, alias_set = set(tokens), set(alias)
    if field_set == alias_set:
        return 1.0
    common = field_set & alias_set
    if not common:
        return 0.0
    if alias_set <= field_set:
        first = min(tokens.index(t) for t in alias_set)
        bonus = 0.05 * (1 - first / len(tokens))  # earlier in the text = main subject
        if _contiguous(tokens, alias):
            bonus += 0.05  # the alias appears as a phrase, not scattered words
        return min(0.99, 0.6 + 0.4 * len(alias_set) / len(field_set) + bonus)
    return 0.5 * len(common) / len(alias_set) * len(common) / len(field_set)


def _best(tokens: list[str], index: dict[str, list[list[str]]]) -> tuple[str | None, float]:
    best_key, best = None, 0.0
    for key, aliases in index.items():
        for alias in aliases:
            s = _score(tokens, alias)
            if s > best:
                best_key, best = key, s
    return best_key, best


def _field_attr(field: Any, attr: str) -> str:
    if isinstance(field, str):
        return field if attr == "name" else ""
    value = getattr(field, attr, None)
    if value is None and attr == "name":
        value = getattr(field, "text", None)  # overlay labels
    return str(value or "")


def _exact_key(name: str, index: dict[str, list[list[str]]]) -> str | None:
    tail = re.sub(r"\[\d+\]", "", name).split(".")[-1]
    slug = re.sub(r"[^a-z0-9]+", "_", _camel_split(tail).lower()).strip("_")
    return slug if slug in index else None


def match_one(name: str, tooltip: str = "", vault: Any = None,
              kind: str = "text", _index: dict[str, list[list[str]]] | None = None) -> Match:
    """Match one field by tooltip first, then by name."""
    index = _index if _index is not None else _alias_index(vault)
    if kind in ("checkbox", "radio"):
        return Match(name, tooltip, None, 0.0, f"{kind}: choose manually")
    exact = _exact_key(name, index)
    if exact:
        return Match(name, tooltip, exact, 1.0, "field name is the vault key")
    tip_key, tip_score = _best(normalise(_primary(tooltip)), index) if tooltip else (None, 0.0)
    name_key, name_score = _best(normalise(name), index)
    name_score *= NAME_WEIGHT
    if tip_score >= name_score:
        key, score, source = tip_key, tip_score, "tooltip"
    else:
        key, score, source = name_key, name_score, "name"
    score = round(score, 3)
    if key is None or score <= 0:
        return Match(name, tooltip, None, 0.0, "no usable name or tooltip")
    sensitive = is_sensitive(key, vault)
    needed = SENSITIVE_THRESHOLD if sensitive else THRESHOLD
    if score >= needed:
        return Match(name, tooltip, key, score, f"{source} matches {key}")
    if score >= REVIEW_FLOOR or (sensitive and score >= THRESHOLD):
        why = "sensitive field, evidence too weak" if sensitive else "weak match"
        return Match(name, tooltip, None, score, f"{why}: maybe {key}", candidate=key)
    return Match(name, tooltip, None, score, "no confident match")


def form_id(field_names: Iterable[str]) -> str:
    """Stable id of a form: sha256 of its sorted, unique field names."""
    joined = "\n".join(sorted(set(field_names)))
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def map_path(maps_dir: Path, fid: str) -> Path:
    return Path(maps_dir) / f"{fid}.json"


def load_map(maps_dir: Path | None, fid: str) -> dict[str, str | None]:
    """Saved field->vault_key map (None means "leave blank"). Missing -> {}."""
    if maps_dir is None:
        return {}
    path = map_path(maps_dir, fid)
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    fields = doc.get("fields") if isinstance(doc, dict) else None
    if not isinstance(fields, dict):
        return {}
    return {str(k): (v if isinstance(v, str) else None) for k, v in fields.items()}


def save_map(maps_dir: Path, fid: str, mapping: dict[str, str | None]) -> Path:
    """Persist field->vault_key only. Keys must look like vault keys."""
    from .vault import atomic_write_bytes

    clean: dict[str, str | None] = {}
    for field, key in mapping.items():
        if key is not None and not re.match(r"^[a-z][a-z0-9_]{0,63}$", key):
            raise ValueError(f"map entry for field {field!r} is not a vault key")
        clean[str(field)] = key
    doc = {"version": 1, "form_id": fid, "fields": clean}
    path = map_path(maps_dir, fid)
    atomic_write_bytes(path, json.dumps(doc, indent=1, sort_keys=True).encode("utf-8"))
    return path


def match_fields(form_fields: Iterable[Any], vault: Any = None,
                 maps_dir: Path | None = None) -> list[Match]:
    """Match every field; a saved map for this exact form takes priority.

    ``form_fields`` items may be :class:`docfill.pdf_fill.FormField`, overlay
    labels, or plain strings (placeholder names).
    """
    items = list(form_fields)
    names = [_field_attr(f, "name") for f in items]
    saved = load_map(maps_dir, form_id(names))
    index = _alias_index(vault)
    out: list[Match] = []
    for field, name in zip(items, names, strict=True):
        tooltip = _field_attr(field, "tooltip")
        kind = _field_attr(field, "kind") or "text"
        if name in saved:
            key = saved[name]
            if key is None:
                out.append(Match(name, tooltip, None, 1.0, "saved map: leave blank"))
                continue
            if key in index:
                out.append(Match(name, tooltip, key, 1.0, "saved map"))
                continue
        out.append(match_one(name, tooltip, vault, kind, index))
    return out
