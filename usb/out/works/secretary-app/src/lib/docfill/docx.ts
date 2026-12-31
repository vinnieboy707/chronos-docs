/**
 * Fill `{{key}}` placeholders in .docx files in the browser with jszip.
 *
 * Ported from the Rotation Engine's `docfill/docx_fill.py`. Word often splits
 * a placeholder across several runs when formatting or spell-check marks
 * change mid-word, e.g. `{{` / `full_` / `name}}`. The text of every `<w:t>`
 * in a paragraph is joined, placeholders are found in the joined text, and
 * only the `<w:t>` elements that held a placeholder are rewritten: the value
 * goes into the first run (keeping its formatting) and the rest of the
 * placeholder is removed from the following runs. Everything else in the XML
 * is kept as-is, and every other zip member is copied unchanged, with
 * `[Content_Types].xml` first. Errors name placeholders, never values.
 */
import JSZip from "jszip";
import { DocfillError } from "./errors";

/** `{{ key }}` with a vault-key-like name. */
export const PLACEHOLDER_RE = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*\}\}/g;
const PART_RE = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
// <w:t> text nodes and paragraph boundaries, in document order.
const TOKEN_RE = /(<w:t(?:\s[^>]*)?>)([^<]*)<\/w:t>|(<\/?w:p(?=[\s>/])[^>]*>)/g;
const XML_INVALID = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

/** Result of {@link fillDocx}. */
export interface DocxFillResult {
  /** The filled .docx. */
  bytes: Uint8Array;
  /** Placeholder keys that were filled, sorted. */
  filled: string[];
  /** Placeholder keys with no value: left as-is in the document, sorted. */
  unknown: string[];
}

interface TextNode {
  tagStart: number; // offset of "<w:t"
  start: number; // offset of the text content
  end: number; // end of the text content
  openTag: string;
  text: string; // still XML-escaped, as stored
}

interface Hit {
  group: TextNode[];
  key: string;
  start: number; // within the joined text
  end: number;
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Group <w:t> nodes by paragraph (any paragraph tag starts a new group). */
function segments(xml: string): TextNode[][] {
  const groups: TextNode[][] = [[]];
  for (const m of xml.matchAll(TOKEN_RE)) {
    if (m[3] !== undefined) {
      if (groups[groups.length - 1]!.length) groups.push([]);
      continue;
    }
    const openTag = m[1]!;
    const text = m[2]!;
    const tagStart = m.index!;
    const start = tagStart + openTag.length;
    groups[groups.length - 1]!.push({ tagStart, start, end: start + text.length, openTag, text });
  }
  return groups.filter((g) => g.length > 0);
}

function scan(xml: string): Hit[] {
  const hits: Hit[] = [];
  for (const group of segments(xml)) {
    const joined = group.map((n) => n.text).join("");
    for (const m of joined.matchAll(PLACEHOLDER_RE)) {
      hits.push({ group, key: m[1]!, start: m.index!, end: m.index! + m[0].length });
    }
  }
  return hits;
}

async function openZip(bytes: Uint8Array): Promise<JSZip> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new DocfillError("not_docx", "This file is not a readable Word (.docx) document.");
  }
  if (!zip.file("word/document.xml")) {
    throw new DocfillError("not_docx", "This file is not a readable Word (.docx) document.");
  }
  return zip;
}

function partNames(zip: JSZip): string[] {
  return Object.keys(zip.files).filter((n) => !zip.files[n]!.dir && PART_RE.test(n));
}

/** Placeholder keys in the body, headers, footers, foot- and endnotes (sorted, unique). */
export async function findPlaceholders(bytes: Uint8Array): Promise<string[]> {
  const zip = await openZip(bytes);
  const found = new Set<string>();
  for (const part of partNames(zip)) {
    const xml = await zip.file(part)!.async("string");
    for (const hit of scan(xml)) found.add(hit.key);
  }
  return [...found].sort();
}

function fillPart(
  xml: string,
  values: Readonly<Record<string, string>>,
  filled: Set<string>,
  unknown: Set<string>,
): string {
  const edits = new Map<TextNode, Array<[number, number, string]>>();
  for (const hit of scan(xml)) {
    if (!Object.prototype.hasOwnProperty.call(values, hit.key)) {
      unknown.add(hit.key);
      continue;
    }
    filled.add(hit.key);
    const replacement = xmlEscape(values[hit.key]!);
    let offset = 0;
    let first = true;
    for (const node of hit.group) {
      const lo = offset;
      const hi = offset + node.text.length;
      offset = hi;
      const s = Math.max(lo, hit.start);
      const e = Math.min(hi, hit.end);
      if (s >= e) continue;
      const list = edits.get(node) ?? [];
      list.push([s - lo, e - lo, first ? replacement : ""]);
      edits.set(node, list);
      first = false;
    }
  }
  if (edits.size === 0) return xml;
  let out = "";
  let cursor = 0;
  const nodes = [...edits.keys()].sort((a, b) => a.start - b.start);
  for (const node of nodes) {
    let text = node.text;
    const nodeEdits = [...edits.get(node)!].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    for (const [s, e, rep] of nodeEdits) text = text.slice(0, s) + rep + text.slice(e);
    let tag = node.openTag;
    if ((text !== text.trim() || /\s{2}|[\t\n]/.test(text)) && !tag.includes("xml:space")) {
      tag = `${tag.slice(0, -1)} xml:space="preserve">`;
    }
    out += xml.slice(cursor, node.tagStart) + tag + text;
    cursor = node.end;
  }
  return out + xml.slice(cursor);
}

/**
 * Return a filled copy of a .docx. Unknown placeholders stay as-is and are
 * reported in `unknown`; values are XML-escaped.
 * @throws DocfillError when the file isn't a .docx or a value isn't usable text.
 */
export async function fillDocx(
  bytes: Uint8Array,
  values: Readonly<Record<string, string>>,
): Promise<DocxFillResult> {
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string") {
      throw new DocfillError("bad_value", `The value for placeholder "${key}" must be text.`);
    }
    if (XML_INVALID.test(value)) {
      throw new DocfillError("bad_value", `The value for placeholder "${key}" contains control characters.`);
    }
  }
  const zin = await openZip(bytes);
  const parts = new Set(partNames(zin));
  const filled = new Set<string>();
  const unknown = new Set<string>();
  const names = Object.keys(zin.files);
  // Stable sort: [Content_Types].xml first, everything else in original order.
  names.sort((a, b) => Number(a !== "[Content_Types].xml") - Number(b !== "[Content_Types].xml"));
  const zout = new JSZip();
  for (const name of names) {
    const entry = zin.files[name]!;
    const meta = {
      date: entry.date,
      comment: entry.comment ?? undefined,
      unixPermissions: entry.unixPermissions ?? undefined,
      dosPermissions: entry.dosPermissions ?? undefined,
      createFolders: false,
    };
    if (entry.dir) {
      zout.file(name, null, { ...meta, dir: true });
      continue;
    }
    if (parts.has(name)) {
      const xml = await entry.async("string");
      zout.file(name, fillPart(xml, values, filled, unknown), meta);
    } else {
      zout.file(name, await entry.async("uint8array"), { ...meta, binary: true });
    }
  }
  let out: Uint8Array;
  try {
    out = await zout.generateAsync({ type: "uint8array", compression: "DEFLATE", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  } catch {
    throw new DocfillError("fill_failed", "The filled Word document could not be saved.");
  }
  return { bytes: out, filled: [...filled].sort(), unknown: [...unknown].sort() };
}
