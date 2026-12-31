"""Inspect and fill fillable (AcroForm) PDFs with pypdf.

``inspect_pdf`` lists the fields with their kind, tooltip, page, options and
max length. ``fill_pdf`` writes a filled copy (never the source), via a
temp file and ``os.replace``. With ``flatten=True`` the filled fields are
drawn into the page and their widgets removed, so the values print and
can't be changed by accident; fields left blank stay fillable.
Encrypted PDFs and XFA-only forms are refused with a clear message.
"""
from __future__ import annotations

import os
import tempfile
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pypdf import PageObject, PdfReader, PdfWriter
from pypdf.errors import PdfReadError, PyPdfError
from pypdf.generic import ArrayObject, ContentStream, DictionaryObject, NameObject

FF_RADIO = 1 << 15
FF_PUSHBUTTON = 1 << 16
FF_COMBO = 1 << 17


class PdfFillError(Exception):
    """A PDF can't be inspected or filled. Never carries field values."""


@dataclass(frozen=True)
class FormField:
    """One logical form field (a radio group counts once)."""

    name: str
    kind: str  # text | checkbox | radio | choice
    tooltip: str = ""
    page: int = 0  # 0-based index of the first page showing the field
    options: tuple[str, ...] = field(default_factory=tuple)
    max_len: int | None = None


def _inherited(obj: DictionaryObject, key: str) -> Any:
    seen = 0
    while obj is not None and seen < 64:
        if key in obj:
            return obj[key]
        parent = obj.get("/Parent")
        obj = parent.get_object() if parent is not None else None
        seen += 1
    return None


def _field_dict(widget: DictionaryObject) -> DictionaryObject:
    """The terminal field for a widget (the widget itself when merged)."""
    if "/T" in widget:
        return widget
    parent = widget.get("/Parent")
    return parent.get_object() if parent is not None else widget


def _qualified_name(fld: DictionaryObject) -> str:
    parts: list[str] = []
    node: DictionaryObject | None = fld
    seen = 0
    while node is not None and seen < 64:
        if "/T" in node:
            parts.append(str(node["/T"]))
        parent = node.get("/Parent")
        node = parent.get_object() if parent is not None else None
        seen += 1
    return ".".join(reversed(parts))


def open_reader(path: Path) -> PdfReader:
    try:
        reader = PdfReader(str(path))
    except (PdfReadError, OSError, ValueError) as exc:
        raise PdfFillError(f"could not read PDF {Path(path).name}: {type(exc).__name__}") from None
    if reader.is_encrypted:
        raise PdfFillError(f"{Path(path).name} is encrypted; remove the password in a PDF "
                           "viewer you trust, then try again")
    return reader


def _acroform(reader: PdfReader) -> DictionaryObject | None:
    root = reader.trailer["/Root"]
    acro = root.get("/AcroForm")
    return acro.get_object() if acro is not None else None


def _widgets(reader: PdfReader) -> Iterator[tuple[int, DictionaryObject]]:
    for index, page in enumerate(reader.pages):
        for annot in page.get("/Annots") or []:
            obj = annot.get_object()
            if obj.get("/Subtype") == "/Widget":
                yield index, obj


def _kind(fld: DictionaryObject) -> str | None:
    ft = _inherited(fld, "/FT")
    flags = int(_inherited(fld, "/Ff") or 0)
    if ft == "/Tx":
        return "text"
    if ft == "/Ch":
        return "choice"
    if ft == "/Btn":
        if flags & FF_PUSHBUTTON:
            return None
        return "radio" if flags & FF_RADIO else "checkbox"
    return None  # signatures and unknown types are never filled


def _on_states(widget: DictionaryObject) -> list[str]:
    ap = widget.get("/AP")
    normal = ap.get_object().get("/N") if ap is not None else None
    if normal is None:
        return []
    normal = normal.get_object()
    if not isinstance(normal, DictionaryObject):
        return []
    return [str(k)[1:] for k in normal if k != "/Off"]


def _choice_options(fld: DictionaryObject) -> list[str]:
    opts = _inherited(fld, "/Opt") or []
    out: list[str] = []
    for item in opts:
        item = item.get_object() if hasattr(item, "get_object") else item
        if isinstance(item, (list, ArrayObject)) and item:
            out.append(str(item[0]))  # export value
        else:
            out.append(str(item))
    return out


def inspect_pdf(path: str | os.PathLike[str]) -> list[FormField]:
    """List fillable fields in page order. Raises for encrypted / XFA-only PDFs."""
    reader = open_reader(Path(path))
    acro = _acroform(reader)
    has_fields = bool(acro and acro.get("/Fields"))
    if acro is not None and "/XFA" in acro and not has_fields:
        raise PdfFillError(f"{Path(path).name} is an XFA-only form, which can't be filled "
                           "here; ask the issuer for a standard PDF form")
    found: dict[str, dict[str, Any]] = {}
    for page_index, widget in _widgets(reader):
        fld = _field_dict(widget)
        kind = _kind(fld)
        if kind is None:
            continue
        name = _qualified_name(fld)
        if not name:
            continue
        entry = found.get(name)
        if entry is None:
            max_len = _inherited(fld, "/MaxLen")
            entry = {"kind": kind, "tooltip": str(_inherited(fld, "/TU") or ""),
                     "page": page_index, "options": [],
                     "max_len": int(max_len) if max_len is not None else None}
            if kind == "choice":
                entry["options"] = _choice_options(fld)
            found[name] = entry
        if kind in ("checkbox", "radio"):
            for state in _on_states(widget):
                if state not in entry["options"]:
                    entry["options"].append(state)
    return [FormField(name, e["kind"], e["tooltip"], e["page"], tuple(e["options"]),
                      e["max_len"]) for name, e in found.items()]


def _button_value(f: FormField, value: str | bool) -> str:
    """Map True/False or an option name to the field's real state name."""
    if isinstance(value, bool):
        if not value:
            return "/Off"
        if not f.options:
            raise PdfFillError(f"checkbox {f.name!r} has no on-state")
        return "/" + f.options[0]
    wanted = str(value).lstrip("/")
    for opt in f.options:
        if opt.lower() == wanted.lower():
            return "/" + opt
    if wanted.lower() in ("off", "no", "false", ""):
        return "/Off"
    raise PdfFillError(f"field {f.name!r} has no option of that name; "
                       f"choose one of {list(f.options)}")


def _prepare_values(fields: dict[str, FormField],
                    values: Mapping[str, str | bool]) -> dict[str, str]:
    unknown = sorted(set(values) - set(fields))
    if unknown:
        raise PdfFillError(f"no such fields in this PDF: {unknown}")
    out: dict[str, str] = {}
    for name, value in values.items():
        f = fields[name]
        if f.kind in ("checkbox", "radio"):
            out[name] = _button_value(f, value)
            continue
        if isinstance(value, bool):
            raise PdfFillError(f"field {name!r} is {f.kind}, not a checkbox")
        text = str(value)
        if f.kind == "choice" and f.options:
            matches = [o for o in f.options if o.lower() == text.lower()]
            if not matches:
                raise PdfFillError(f"field {name!r} only accepts {list(f.options)}")
            text = matches[0]
        if f.max_len is not None and len(text) > f.max_len:
            raise PdfFillError(f"value for field {name!r} is longer than its "
                               f"limit of {f.max_len} characters")
        out[name] = text
    return out


def _prune_fields(array: ArrayObject, done: set[str]) -> ArrayObject:
    kept = ArrayObject()
    for ref in array:
        node = ref.get_object()
        if "/T" in node and _qualified_name(node) in done:
            continue
        kids = node.get("/Kids")
        if kids is not None and any("/T" in k.get_object() for k in kids):
            node[NameObject("/Kids")] = _prune_fields(kids, done)
            if not node["/Kids"] and "/FT" not in node:
                continue
        kept.append(ref)
    return kept


def _num_list(obj: Any, default: list[float]) -> list[float]:
    try:
        return [float(v) for v in obj] if obj is not None else default
    except (TypeError, ValueError):
        return default


def _apply(m: list[float], x: float, y: float) -> tuple[float, float]:
    return m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]


def _placement(stream: Any, rect: list[float]) -> str | None:
    """``cm`` operands mapping the appearance's (Matrix x BBox) onto Rect."""
    bbox = _num_list(stream.get("/BBox"), [])
    if len(bbox) != 4:
        return None
    matrix = _num_list(stream.get("/Matrix"), [1, 0, 0, 1, 0, 0])
    if len(matrix) != 6:
        matrix = [1, 0, 0, 1, 0, 0]
    pts = [_apply(matrix, x, y) for x in (bbox[0], bbox[2]) for y in (bbox[1], bbox[3])]
    bx0, bx1 = min(p[0] for p in pts), max(p[0] for p in pts)
    by0, by1 = min(p[1] for p in pts), max(p[1] for p in pts)
    rx0, rx1 = sorted((rect[0], rect[2]))
    ry0, ry1 = sorted((rect[1], rect[3]))
    if bx1 - bx0 <= 0 or by1 - by0 <= 0:
        return None
    sx, sy = (rx1 - rx0) / (bx1 - bx0), (ry1 - ry0) / (by1 - by0)
    vals = (sx, 0.0, 0.0, sy, rx0 - sx * bx0, ry0 - sy * by0)
    return " ".join(f"{v:.4f}" for v in vals)


def _appearance(widget: DictionaryObject) -> Any:
    ap = widget.get("/AP")
    normal = ap.get_object().get("/N") if ap is not None else None
    if normal is None:
        return None
    normal = normal.get_object()
    if isinstance(normal, DictionaryObject) and "/BBox" not in normal:
        state = widget.get("/AS")
        if state is not None and state in normal:
            return normal[state]
        return normal.get("/Off")  # draw the empty box/circle
    return ap.get_object()["/N"]


def stamp_page(page: PageObject, resources: DictionaryObject, content: bytes) -> None:
    """Draw ``content`` (with its own resources) on top of ``page``.

    Uses pypdf's ``merge_page``, which wraps the original content in q/Q and
    renames clashing resource names.
    """
    box = page.mediabox
    overlay = PageObject.create_blank_page(width=float(box.width), height=float(box.height))
    overlay[NameObject("/MediaBox")] = page.mediabox
    overlay[NameObject("/Resources")] = resources
    stream = ContentStream(None, None)
    stream.set_data(content)
    overlay.replace_contents(stream)
    page.merge_page(overlay)


def _flatten_page(page: PageObject, done: set[str]) -> None:
    annots = page.get("/Annots")
    if annots is None:
        return
    keep = ArrayObject()
    xobjects = DictionaryObject()
    ops: list[str] = []
    for ref in annots:
        widget = ref.get_object()
        if (widget.get("/Subtype") != "/Widget"
                or _qualified_name(_field_dict(widget)) not in done):
            keep.append(ref)
            continue
        flags = int(widget.get("/F", 0))
        if flags & (2 | 32):  # hidden / no-view widgets are not drawn
            continue
        ap_ref = _appearance(widget)
        if ap_ref is None:
            continue
        placement = _placement(ap_ref.get_object(), _num_list(widget.get("/Rect"), [0, 0, 0, 0]))
        if placement is None:
            continue
        name = f"/DocfillAp{len(xobjects) + 1}"
        xobjects[NameObject(name)] = ap_ref
        ops.append(f"q {placement} cm {name} Do Q")
    page[NameObject("/Annots")] = keep
    if ops:
        stamp_page(page, DictionaryObject({NameObject("/XObject"): xobjects}),
                   ("\n".join(ops) + "\n").encode("ascii"))


def check_target(src: Path, dst: Path, overwrite: bool) -> None:
    if src.resolve() == dst.resolve():
        raise PdfFillError("the output must be a new file, not the original")
    if dst.exists() and not overwrite:
        raise PdfFillError(f"{dst.name} already exists (pass overwrite=True to replace it)")


def write_atomic(writer: PdfWriter, dst: Path) -> None:
    """Write a PdfWriter to ``dst`` through a private temp file."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(dst.parent), prefix=".docfill-", suffix=".tmp")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            writer.write(fh)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, dst)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    try:
        os.chmod(dst, 0o600)
    except OSError:
        pass


def fill_pdf(src: str | os.PathLike[str], dst: str | os.PathLike[str],
             values: Mapping[str, str | bool], flatten: bool = True,
             overwrite: bool = False) -> Path:
    """Write a filled copy of ``src`` to ``dst`` and return ``dst``."""
    src_p, dst_p = Path(src), Path(dst)
    check_target(src_p, dst_p, overwrite)
    fields = {f.name: f for f in inspect_pdf(src_p)}
    prepared = _prepare_values(fields, values)
    writer = PdfWriter(clone_from=open_reader(src_p))
    acro = writer.root_object["/AcroForm"].get_object()
    if "/XFA" in acro:
        del acro["/XFA"]  # hybrid forms: viewers must show the AcroForm values
    if prepared:
        try:
            # Values + appearance streams; flattening is done below by docfill
            # itself so multi-widget fields (radio groups) draw correctly.
            writer.update_page_form_field_values(None, prepared, auto_regenerate=False,
                                                 flatten=False)
        except (PyPdfError, KeyError, ValueError, TypeError, AttributeError, IndexError) as exc:
            # never echo pypdf's message: keep values out of errors
            raise PdfFillError(f"pypdf could not fill the form: {type(exc).__name__}") from None
    writer.set_need_appearances_writer(True)
    if flatten and prepared:
        done = set(prepared)
        for page in writer.pages:
            _flatten_page(page, done)
        acro[NameObject("/Fields")] = _prune_fields(acro["/Fields"], done)
        if not acro["/Fields"]:
            del writer.root_object["/AcroForm"]
    write_atomic(writer, dst_p)
    return dst_p


def read_values(path: str | os.PathLike[str]) -> dict[str, str]:
    """Current field values (names -> text) of an unflattened PDF, for previews."""
    reader = open_reader(Path(path))
    out: dict[str, str] = {}
    for name, data in (reader.get_fields() or {}).items():
        value = data.get("/V")
        if value is not None:
            out[name] = str(value)
    return out


__all__ = [
    "FormField",
    "PdfFillError",
    "fill_pdf",
    "inspect_pdf",
    "read_values",
    "stamp_page",
    "write_atomic",
]
