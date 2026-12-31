"""Fill ``{{key}}`` placeholders in .docx files (standard library only).

Word often splits a placeholder across several runs when formatting or
spell-check marks change mid-word, e.g. ``{{`` / ``full_`` / ``name}}``.
The text of every ``<w:t>`` in a paragraph is joined, placeholders are found
in the joined text, and only the ``<w:t>`` elements that held a placeholder
are rewritten: the value goes into the first run (keeping its formatting)
and the rest of the placeholder is removed from the following runs.
Everything else in the XML is kept byte-for-byte, and every other zip member
is copied unchanged, with ``[Content_Types].xml`` first.
"""
from __future__ import annotations

import os
import re
import tempfile
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

PLACEHOLDER_RE = re.compile(r"\{\{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*\}\}")
_PART_RE = re.compile(r"^word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$")
# <w:t> text nodes and paragraph boundaries, in document order.
_TOKEN_RE = re.compile(
    rb"(?P<t><w:t(?:\s[^>]*)?>)(?P<text>[^<]*)</w:t>"
    rb"|(?P<para></?w:p(?=[\s>/])[^>]*>)")
_XML_INVALID = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


class DocxFillError(Exception):
    """A .docx can't be read or filled. Names placeholders, never values."""


@dataclass
class DocxFillResult:
    path: Path
    filled: set[str] = field(default_factory=set)
    unknown: set[str] = field(default_factory=set)  # left as-is in the document


def _xml_escape(value: str) -> str:
    return (value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


@dataclass
class _Node:
    start: int  # byte offset of the text content within the part
    end: int
    open_tag: bytes
    tag_start: int
    text: str  # still XML-escaped, as stored


def _segments(xml: bytes) -> list[list[_Node]]:
    """Group <w:t> nodes by paragraph (any paragraph tag starts a new group)."""
    groups: list[list[_Node]] = [[]]
    for m in _TOKEN_RE.finditer(xml):
        if m.group("para") is not None:
            if groups[-1]:
                groups.append([])
            continue
        groups[-1].append(_Node(m.start("text"), m.end("text"), m.group("t"), m.start("t"),
                                m.group("text").decode("utf-8")))
    return [g for g in groups if g]


def _scan(xml: bytes) -> list[tuple[list[_Node], re.Match[str], str]]:
    hits = []
    for group in _segments(xml):
        joined = "".join(n.text for n in group)
        for m in PLACEHOLDER_RE.finditer(joined):
            hits.append((group, m, joined))
    return hits


def _parts(zf: zipfile.ZipFile) -> list[str]:
    return [n for n in zf.namelist() if _PART_RE.match(n)]


def _open_zip(path: Path) -> zipfile.ZipFile:
    try:
        return zipfile.ZipFile(path)
    except (OSError, zipfile.BadZipFile):
        raise DocxFillError(f"{path.name} is not a readable .docx file") from None


def find_placeholders(path: str | os.PathLike[str]) -> set[str]:
    """Placeholder keys in the body, headers, footers, foot- and endnotes."""
    found: set[str] = set()
    with _open_zip(Path(path)) as zf:
        for part in _parts(zf):
            for _group, m, _joined in _scan(zf.read(part)):
                found.add(m.group(1))
    return found


def _fill_part(xml: bytes, values: Mapping[str, str], result: DocxFillResult) -> bytes:
    # node id -> list of (local_start, local_end, replacement)
    edits: dict[int, list[tuple[int, int, str]]] = {}
    nodes: dict[int, _Node] = {}
    for group, m, _joined in _scan(xml):
        key = m.group(1)
        if key not in values:
            result.unknown.add(key)
            continue
        result.filled.add(key)
        replacement = _xml_escape(values[key])
        offset = 0
        first = True
        for node in group:
            lo, hi = offset, offset + len(node.text)
            offset = hi
            s, e = max(lo, m.start()), min(hi, m.end())
            if s >= e:
                continue
            nodes[id(node)] = node
            edits.setdefault(id(node), []).append((s - lo, e - lo, replacement if first else ""))
            first = False
    if not edits:
        return xml
    out = bytearray()
    cursor = 0
    for node in sorted(nodes.values(), key=lambda n: n.start):
        text = node.text
        for s, e, rep in sorted(edits[id(node)], reverse=True):
            text = text[:s] + rep + text[e:]
        tag = node.open_tag
        if (text != text.strip()) and b"xml:space" not in tag:
            tag = tag[:-1] + b' xml:space="preserve">'
        out += xml[cursor:node.tag_start] + tag + text.encode("utf-8")
        cursor = node.end
    out += xml[cursor:]
    return bytes(out)


def fill_docx(src: str | os.PathLike[str], dst: str | os.PathLike[str],
              values: Mapping[str, str], overwrite: bool = False) -> DocxFillResult:
    """Write a filled copy of ``src`` to ``dst``. Unknown placeholders stay as-is."""
    src_p, dst_p = Path(src), Path(dst)
    if src_p.resolve() == dst_p.resolve():
        raise DocxFillError("the output must be a new file, not the original")
    if dst_p.exists() and not overwrite:
        raise DocxFillError(f"{dst_p.name} already exists (pass overwrite=True to replace it)")
    for key, value in values.items():
        if not isinstance(value, str):
            raise DocxFillError(f"value for placeholder {key!r} must be text")
        if _XML_INVALID.search(value):
            raise DocxFillError(f"value for placeholder {key!r} contains control characters")
    result = DocxFillResult(dst_p)
    dst_p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(dst_p.parent), prefix=".docfill-", suffix=".tmp")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh, _open_zip(src_p) as zin, \
                zipfile.ZipFile(fh, "w") as zout:
            infos = zin.infolist()
            infos.sort(key=lambda i: i.filename != "[Content_Types].xml")  # stable
            parts = set(_parts(zin))
            for info in infos:
                data = zin.read(info.filename)
                if info.filename in parts:
                    data = _fill_part(data, values, result)
                zout.writestr(info, data)
            # ZipFile closes before fh; fsync after both are flushed.
        with open(tmp, "rb+") as fh2:
            os.fsync(fh2.fileno())
        os.replace(tmp, dst_p)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    try:
        os.chmod(dst_p, 0o600)
    except OSError:
        pass
    return result
