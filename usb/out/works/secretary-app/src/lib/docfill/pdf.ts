/**
 * Inspect and fill fillable (AcroForm) PDFs in the browser with pdf-lib.
 *
 * Ported from the Rotation Engine's `docfill/pdf_fill.py`.
 * `inspectPdf` lists the fields with their kind, tooltip, page, options and
 * max length. `fillPdf` returns a filled copy (the input bytes are never
 * modified). With `flatten` (the default, as in the Python version) the filled
 * fields are drawn into the page and their widgets removed, so the values
 * print and can't be changed by accident; fields left blank stay fillable.
 * Encrypted PDFs, XFA-only forms and PDFs without fill-in boxes are refused
 * with a clear message. Errors never carry field values.
 */
import {
  PDFArray,
  PDFBool,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFStream,
  PDFString,
  PDFTextField,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFField,
  type PDFForm,
  type PDFObject,
} from "pdf-lib";
import { DocfillError } from "./errors";

/** What kind of box a form field is. */
export type FieldKind = "text" | "checkbox" | "radio" | "choice";

/** One logical form field (a radio group counts once). */
export interface FormField {
  /** Fully qualified field name, e.g. `topmostSubform[0].Page1[0].f1_01[0]`. */
  name: string;
  kind: FieldKind;
  /** The field's tooltip (/TU), or "". */
  tooltip: string;
  /** 0-based index of the first page showing the field. */
  page: number;
  /** Choice export values, or checkbox/radio on-state names (no leading slash). */
  options: string[];
  /** Maximum characters for a text field, or null. */
  maxLen: number | null;
}

/** Options for {@link fillPdf}. */
export interface FillPdfOptions {
  /** Draw filled fields into the page and remove their boxes. Default true. */
  flatten?: boolean;
}

const N = (name: string): PDFName => PDFName.of(name);
const OFF = "Off";

interface Loaded {
  doc: PDFDocument;
  form: PDFForm | null;
}

function decodeText(obj: PDFObject | undefined): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText();
  if (obj instanceof PDFName) return obj.decodeText();
  return "";
}

/** Value of `key` on `dict` or inherited from its /Parent chain. */
function inherited(dict: PDFDict, key: string): PDFObject | undefined {
  let node: PDFDict | undefined = dict;
  for (let seen = 0; node && seen < 64; seen++) {
    const value = node.lookup(N(key));
    if (value !== undefined) return value;
    const parent: PDFObject | undefined = node.lookup(N("Parent"));
    node = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
}

function qualifiedName(dict: PDFDict): string {
  const parts: string[] = [];
  let node: PDFDict | undefined = dict;
  for (let seen = 0; node && seen < 64; seen++) {
    const t = node.lookup(N("T"));
    if (t !== undefined) parts.push(decodeText(t));
    const parent: PDFObject | undefined = node.lookup(N("Parent"));
    node = parent instanceof PDFDict ? parent : undefined;
  }
  return parts.reverse().join(".");
}

async function load(bytes: Uint8Array): Promise<Loaded> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new DocfillError("unreadable", "This file could not be read as a PDF. It may be damaged or not a PDF at all.");
  }
  if (doc.isEncrypted) {
    throw new DocfillError(
      "encrypted",
      "This PDF is password-protected (encrypted). Remove the password in a PDF viewer you trust, save a copy, then try again.",
    );
  }
  const acro = doc.catalog.lookup(N("AcroForm"));
  if (!(acro instanceof PDFDict)) return { doc, form: null };
  const fields = acro.lookup(N("Fields"));
  const hasFields = fields instanceof PDFArray && fields.size() > 0;
  if (acro.has(N("XFA"))) {
    if (!hasFields) {
      throw new DocfillError(
        "xfa_only",
        "This PDF is an XFA form (a special Adobe format) with no standard fill-in boxes, so it can't be filled here. Ask the issuer for a standard PDF form.",
      );
    }
    // Hybrid form: viewers must show the AcroForm values, not stale XFA data.
    acro.delete(N("XFA"));
  }
  return { doc, form: doc.getForm() };
}

function kindOf(field: PDFField): FieldKind | null {
  if (field instanceof PDFTextField) return "text";
  if (field instanceof PDFCheckBox) return "checkbox";
  if (field instanceof PDFRadioGroup) return "radio";
  if (field instanceof PDFDropdown || field instanceof PDFOptionList) return "choice";
  return null; // push buttons, signatures and unknown types are never filled
}

function normalAppearanceDict(widget: PDFDict): PDFDict | undefined {
  const ap = widget.lookup(N("AP"));
  if (!(ap instanceof PDFDict)) return undefined;
  const normal = ap.lookup(N("N"));
  return normal instanceof PDFDict ? normal : undefined; // a state dict, not a stream
}

function onStates(widget: PDFDict): string[] {
  const normal = normalAppearanceDict(widget);
  if (!normal) return [];
  return normal
    .keys()
    .filter((k) => k !== N(OFF))
    .map((k) => k.decodeText());
}

function choiceOptions(dict: PDFDict): string[] {
  const opts = inherited(dict, "Opt");
  if (!(opts instanceof PDFArray)) return [];
  const out: string[] = [];
  for (let i = 0; i < opts.size(); i++) {
    const item = opts.lookup(i);
    if (item instanceof PDFArray && item.size() > 0) out.push(decodeText(item.lookup(0))); // export value
    else out.push(decodeText(item));
  }
  return out;
}

interface FieldEntry {
  field: FormField;
  pdfField: PDFField;
}

/** Map every widget dict to its page index, in page/annotation order. */
function widgetPages(doc: PDFDocument): Array<{ page: number; dict: PDFDict }> {
  const out: Array<{ page: number; dict: PDFDict }> = [];
  doc.getPages().forEach((page, index) => {
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) return;
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict && annot.lookup(N("Subtype")) === N("Widget")) {
        out.push({ page: index, dict: annot });
      }
    }
  });
  return out;
}

function collect(doc: PDFDocument, form: PDFForm | null): FieldEntry[] {
  if (!form) return [];
  const byWidget = new Map<PDFDict, PDFField>();
  for (const field of form.getFields()) {
    for (const w of field.acroField.getWidgets()) byWidget.set(w.dict, field);
  }
  const found = new Map<string, FieldEntry>();
  for (const { page, dict } of widgetPages(doc)) {
    const pdfField = byWidget.get(dict);
    if (!pdfField) continue;
    const kind = kindOf(pdfField);
    if (kind === null) continue;
    const name = pdfField.getName();
    if (!name) continue;
    let entry = found.get(name);
    if (!entry) {
      const fdict = pdfField.acroField.dict;
      const maxLen = inherited(fdict, "MaxLen");
      entry = {
        pdfField,
        field: {
          name,
          kind,
          tooltip: decodeText(inherited(fdict, "TU")),
          page,
          options: kind === "choice" ? choiceOptions(fdict) : [],
          maxLen: maxLen instanceof PDFNumber ? maxLen.asNumber() : null,
        },
      };
      found.set(name, entry);
    }
    if (kind === "checkbox" || kind === "radio") {
      for (const state of onStates(dict)) {
        if (!entry.field.options.includes(state)) entry.field.options.push(state);
      }
    }
  }
  return [...found.values()];
}

function noFields(): DocfillError {
  return new DocfillError(
    "no_fields",
    "This PDF has no fill-in boxes (it isn't a fillable form), so there is nothing to fill automatically.",
  );
}

/**
 * List the fillable fields of a PDF in page order.
 * @throws DocfillError for unreadable, encrypted, XFA-only or field-less PDFs.
 */
export async function inspectPdf(bytes: Uint8Array): Promise<FormField[]> {
  const { doc, form } = await load(bytes);
  const fields = collect(doc, form).map((e) => e.field);
  if (fields.length === 0) throw noFields();
  return fields;
}

/** Map true/false or an option name to the field's real state name. */
function buttonValue(f: FormField, value: string | boolean): string {
  if (typeof value === "boolean") {
    if (!value) return OFF;
    const first = f.options[0];
    if (first === undefined) {
      throw new DocfillError("bad_option", `The checkbox "${f.name}" has no "checked" state, so it can't be ticked.`);
    }
    return first;
  }
  const wanted = value.replace(/^\/+/, "");
  for (const opt of f.options) {
    if (opt.toLowerCase() === wanted.toLowerCase()) return opt;
  }
  if (["off", "no", "false", ""].includes(wanted.toLowerCase())) return OFF;
  throw new DocfillError(
    "bad_option",
    `The field "${f.name}" has no option of that name; choose one of: ${f.options.join(", ")}.`,
  );
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function prepareValues(
  fields: Map<string, FormField>,
  values: Readonly<Record<string, string | boolean>>,
): Map<string, string> {
  const unknown = Object.keys(values).filter((k) => !fields.has(k)).sort();
  if (unknown.length) {
    throw new DocfillError("unknown_field", `This PDF has no fields named: ${unknown.join(", ")}.`);
  }
  const out = new Map<string, string>();
  for (const [name, value] of Object.entries(values)) {
    const f = fields.get(name)!;
    if (f.kind === "checkbox" || f.kind === "radio") {
      out.set(name, buttonValue(f, value));
      continue;
    }
    if (typeof value === "boolean") {
      throw new DocfillError("wrong_kind", `The field "${name}" is a ${f.kind} field, not a checkbox.`);
    }
    let text = String(value);
    if (f.kind === "choice" && f.options.length) {
      const match = f.options.find((o) => o.toLowerCase() === text.toLowerCase());
      if (match === undefined) {
        throw new DocfillError("bad_option", `The field "${name}" only accepts: ${f.options.join(", ")}.`);
      }
      text = match;
    }
    if (f.maxLen !== null && codePointLength(text) > f.maxLen) {
      throw new DocfillError(
        "too_long",
        `The value for "${name}" is longer than the box allows (${f.maxLen} characters). Shorten it or leave the box blank.`,
      );
    }
    out.set(name, text);
  }
  return out;
}

function setButton(field: PDFField, state: string): void {
  const name = N(state);
  field.acroField.dict.set(N("V"), name);
  for (const w of field.acroField.getWidgets()) {
    const normal = normalAppearanceDict(w.dict);
    const has = normal ? normal.has(name) : false;
    w.setAppearanceState(has ? name : N(OFF));
  }
}

function setValue(form: PDFForm, entry: FieldEntry, value: string): void {
  const { pdfField, field } = entry;
  if (field.kind === "checkbox" || field.kind === "radio") {
    // Keep the form's own check/radio artwork: don't mark dirty (pdf-lib would redraw it).
    setButton(pdfField, value);
    return;
  }
  if (pdfField instanceof PDFTextField) {
    pdfField.setText(value);
    return;
  }
  if (pdfField instanceof PDFDropdown || pdfField instanceof PDFOptionList) {
    // Store the export value, exactly as listed in /Opt.
    pdfField.acroField.setValues([PDFHexString.fromText(value)]);
    form.markFieldAsDirty(pdfField.ref);
  }
}

function numList(obj: PDFObject | undefined): number[] | null {
  if (!(obj instanceof PDFArray)) return null;
  const out: number[] = [];
  for (let i = 0; i < obj.size(); i++) {
    const v = obj.lookup(i);
    if (!(v instanceof PDFNumber)) return null;
    out.push(v.asNumber());
  }
  return out;
}

/** The appearance stream ref to draw for a widget (the empty box for "Off"). */
function appearanceRef(widget: PDFDict): PDFRef | undefined {
  const ap = widget.lookup(N("AP"));
  if (!(ap instanceof PDFDict)) return undefined;
  const raw = ap.get(N("N"));
  const normal = ap.lookup(N("N"));
  if (normal instanceof PDFDict) {
    const state = widget.lookup(N("AS"));
    const chosen = (state instanceof PDFName && normal.get(state)) || normal.get(N(OFF));
    return chosen instanceof PDFRef ? chosen : undefined;
  }
  return raw instanceof PDFRef ? raw : undefined;
}

/** `cm` operands mapping the appearance's (Matrix x BBox) onto Rect. */
function placement(stream: PDFStream, rect: number[]): number[] | null {
  const bbox = numList(stream.dict.lookup(N("BBox")));
  if (!bbox || bbox.length !== 4) return null;
  let matrix = numList(stream.dict.lookup(N("Matrix"))) ?? [1, 0, 0, 1, 0, 0];
  if (matrix.length !== 6) matrix = [1, 0, 0, 1, 0, 0];
  const m = matrix;
  const pts: Array<[number, number]> = [];
  for (const x of [bbox[0]!, bbox[2]!]) {
    for (const y of [bbox[1]!, bbox[3]!]) pts.push([m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!]);
  }
  const bx0 = Math.min(...pts.map((p) => p[0]));
  const bx1 = Math.max(...pts.map((p) => p[0]));
  const by0 = Math.min(...pts.map((p) => p[1]));
  const by1 = Math.max(...pts.map((p) => p[1]));
  const [rx0, rx1] = [rect[0]!, rect[2]!].sort((a, b) => a - b) as [number, number];
  const [ry0, ry1] = [rect[1]!, rect[3]!].sort((a, b) => a - b) as [number, number];
  if (bx1 - bx0 <= 0 || by1 - by0 <= 0) return null;
  const sx = (rx1 - rx0) / (bx1 - bx0);
  const sy = (ry1 - ry0) / (by1 - by0);
  return [sx, 0, 0, sy, rx0 - sx * bx0, ry0 - sy * by0];
}

function flattenPages(doc: PDFDocument, done: Set<string>): void {
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    const keep = doc.context.obj([]) as PDFArray;
    const draws: Array<{ ref: PDFRef; cm: number[] }> = [];
    for (let i = 0; i < annots.size(); i++) {
      const raw = annots.get(i);
      const widget = annots.lookup(i);
      if (!(widget instanceof PDFDict) || widget.lookup(N("Subtype")) !== N("Widget")) {
        keep.push(raw);
        continue;
      }
      const fieldDict = widget.has(N("T")) ? widget : (widget.lookup(N("Parent")) as PDFDict | undefined) ?? widget;
      if (!done.has(qualifiedName(fieldDict))) {
        keep.push(raw);
        continue;
      }
      const flags = widget.lookup(N("F"));
      const f = flags instanceof PDFNumber ? flags.asNumber() : 0;
      if (f & (2 | 32)) continue; // hidden / no-view widgets are not drawn
      const ref = appearanceRef(widget);
      if (!ref) continue;
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFStream)) continue;
      const cm = placement(stream, numList(widget.lookup(N("Rect"))) ?? [0, 0, 0, 0]);
      if (!cm) continue;
      draws.push({ ref, cm });
    }
    page.node.set(N("Annots"), keep);
    for (const { ref, cm } of draws) {
      const key = page.node.newXObject("DocfillAp", ref);
      page.pushOperators(
        pushGraphicsState(),
        concatTransformationMatrix(cm[0]!, cm[1]!, cm[2]!, cm[3]!, cm[4]!, cm[5]!),
        drawObject(key),
        popGraphicsState(),
      );
    }
  }
}

function pruneFields(doc: PDFDocument, array: PDFArray, done: Set<string>): PDFArray {
  const kept = doc.context.obj([]) as PDFArray;
  for (let i = 0; i < array.size(); i++) {
    const raw = array.get(i);
    const node = array.lookup(i);
    if (!(node instanceof PDFDict)) {
      kept.push(raw);
      continue;
    }
    if (node.has(N("T")) && done.has(qualifiedName(node))) continue;
    const kids = node.lookup(N("Kids"));
    if (kids instanceof PDFArray) {
      let fieldKids = false;
      for (let k = 0; k < kids.size(); k++) {
        const kid = kids.lookup(k);
        if (kid instanceof PDFDict && kid.has(N("T"))) fieldKids = true;
      }
      if (fieldKids) {
        const pruned = pruneFields(doc, kids, done);
        node.set(N("Kids"), pruned);
        if (pruned.size() === 0 && !node.has(N("FT"))) continue;
      }
    }
    kept.push(raw);
  }
  return kept;
}

/**
 * Return a filled copy of a fillable PDF. `values` maps field names to text,
 * or for checkboxes/radios to true/false or an option (state) name.
 * Text longer than a field's max length is refused, never truncated.
 * @throws DocfillError naming the field (never the value) when a value can't be used.
 */
export async function fillPdf(
  bytes: Uint8Array,
  values: Readonly<Record<string, string | boolean>>,
  opts: FillPdfOptions = {},
): Promise<Uint8Array> {
  const flatten = opts.flatten ?? true;
  const copy = bytes.slice(); // pdf-lib must never touch the caller's buffer
  const { doc, form } = await load(copy);
  const entries = collect(doc, form);
  if (!form || entries.length === 0) throw noFields();
  const byName = new Map(entries.map((e) => [e.field.name, e]));
  const prepared = prepareValues(new Map(entries.map((e) => [e.field.name, e.field])), values);
  try {
    for (const [name, value] of prepared) setValue(form, byName.get(name)!, value);
  } catch (err) {
    if (err instanceof DocfillError) throw err;
    throw new DocfillError("fill_failed", "The PDF library could not fill this form.");
  }
  try {
    form.updateFieldAppearances();
  } catch {
    throw new DocfillError(
      "font",
      "A value contains characters (for example emoji or non-Latin letters) that this form's built-in font can't print.",
    );
  }
  const acro = doc.catalog.lookup(N("AcroForm"));
  if (acro instanceof PDFDict) acro.set(N("NeedAppearances"), PDFBool.True);
  if (flatten && prepared.size > 0) {
    const done = new Set(prepared.keys());
    flattenPages(doc, done);
    if (acro instanceof PDFDict) {
      const fields = acro.lookup(N("Fields"));
      const pruned = pruneFields(doc, fields instanceof PDFArray ? fields : (doc.context.obj([]) as PDFArray), done);
      acro.set(N("Fields"), pruned);
      if (pruned.size() === 0) doc.catalog.delete(N("AcroForm"));
    }
  }
  try {
    return await doc.save({ updateFieldAppearances: false, useObjectStreams: false });
  } catch {
    throw new DocfillError("fill_failed", "The filled PDF could not be saved.");
  }
}

/** Current field values (name -> text or state name) of an unflattened PDF, for previews. */
export async function readPdfValues(bytes: Uint8Array): Promise<Record<string, string>> {
  const { doc, form } = await load(bytes.slice());
  const out: Record<string, string> = {};
  for (const { field, pdfField } of collect(doc, form)) {
    const v = pdfField.acroField.dict.lookup(N("V"));
    if (v instanceof PDFArray) out[field.name] = v.size() ? decodeText(v.lookup(0)) : "";
    else if (v !== undefined) out[field.name] = decodeText(v);
  }
  return out;
}
