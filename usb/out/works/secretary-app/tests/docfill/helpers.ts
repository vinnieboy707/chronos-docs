/**
 * Test helpers: fixture builders (obviously fake data only) and the
 * independent second route (Python: pypdf, python-docx, pdftotext, and the
 * original Rotation Engine docfill package) used to verify every output.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument, PDFHexString, PDFName, PDFDict, StandardFonts } from "pdf-lib";
import { REF_ENGINE } from "../refpath";

/** Obviously fake vault used across the tests. */
export const FAKE_VAULT: Record<string, string> = {
  first_name: "Test",
  last_name: "Person",
  street_address: "123 Sample St",
  city: "Sampleville",
  state: "CA",
  zip: "95000",
  phone: "555-0100",
  email: "test.person@example.test",
  ssn: "000-00-0000",
};

export const PY_ENGINE = REF_ENGINE;

function probe(args: string[], cmd = "python3"): boolean {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return r.status === 0;
}

/** Why a second-route tool can't run, or null when it can. */
export const SKIP = {
  pypdf: probe(["-I", "-B", "-c", "import pypdf"]) ? null : "python3 with pypdf is not installed",
  docx: probe(["-I", "-B", "-c", "import docx"]) ? null : "python3 with python-docx is not installed",
  pdftotext: probe(["-v"], "pdftotext") ? null : "pdftotext (poppler-utils) is not installed",
  pdftoppm: probe(["-v"], "pdftoppm") ? null : "pdftoppm (poppler-utils) is not installed",
  engine:
    existsSync(path.join(PY_ENGINE, "docfill", "matcher.py")) &&
    probe(["-I", "-B", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(PY_ENGINE)}); import docfill.matcher`])
      ? null
      : "the Python Rotation Engine docfill package is not available",
};

/** Run a Python snippet in isolated mode; `stdin` is passed as JSON. Returns parsed JSON stdout. */
export function py<T>(script: string, stdin: unknown = null, files: string[] = []): T {
  const out = execFileSync("python3", ["-I", "-B", "-c", script, ...files], {
    input: JSON.stringify(stdin),
    encoding: "utf8",
  });
  return JSON.parse(out) as T;
}

/** Write bytes to a fresh temp file; returns its path and a cleanup. */
export function tmpFile(bytes: Uint8Array, name: string): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "docfill-test-"));
  const file = path.join(dir, name);
  writeFileSync(file, bytes);
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** pypdf's view of the form: field name -> /V as a string (null if unset). */
export function pypdfFields(bytes: Uint8Array): Record<string, string | null> {
  const { file, cleanup } = tmpFile(bytes, "out.pdf");
  try {
    return py(
      `import sys, json
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
out = {}
for name, data in (r.get_fields() or {}).items():
    v = data.get("/V")
    out[name] = None if v is None else str(v)
print(json.dumps(out))`,
      null,
      [file],
    );
  } finally {
    cleanup();
  }
}

/** pypdf: does the AcroForm still carry an /XFA entry, and is there an AcroForm at all? */
export function pypdfAcro(bytes: Uint8Array): { acroform: boolean; xfa: boolean } {
  const { file, cleanup } = tmpFile(bytes, "out.pdf");
  try {
    return py(
      `import sys, json
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
acro = r.trailer["/Root"].get("/AcroForm")
acro = acro.get_object() if acro is not None else None
print(json.dumps({"acroform": acro is not None, "xfa": bool(acro is not None and "/XFA" in acro)}))`,
      null,
      [file],
    );
  } finally {
    cleanup();
  }
}

/** Text poppler prints for the PDF (what a printer would show). */
export function pdftotext(bytes: Uint8Array): string {
  const { file, cleanup } = tmpFile(bytes, "out.pdf");
  try {
    return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  } finally {
    cleanup();
  }
}

/**
 * Render page 1 with poppler at 72 dpi (1 px = 1 pt) in greyscale and count
 * dark pixels inside a PDF-space rectangle (x, y from the bottom-left).
 */
export function darkPixels(bytes: Uint8Array, rect: { x: number; y: number; w: number; h: number }): number {
  const { file, cleanup } = tmpFile(bytes, "out.pdf");
  try {
    const pgm = execFileSync("pdftoppm", ["-r", "72", "-gray", "-f", "1", "-l", "1", file], { maxBuffer: 1 << 26 });
    // binary PGM: "P5\n<w> <h>\n<max>\n" then w*h bytes
    const header = pgm.subarray(0, 64).toString("latin1");
    const m = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(header);
    if (!m) throw new Error("unexpected pdftoppm output");
    const width = Number(m[1]);
    const height = Number(m[2]);
    const data = pgm.subarray(m[0].length);
    let dark = 0;
    for (let py0 = height - (rect.y + rect.h); py0 < height - rect.y; py0++) {
      for (let px = rect.x; px < rect.x + rect.w; px++) {
        if (data[py0 * width + px]! < 128) dark++;
      }
    }
    return dark;
  } finally {
    cleanup();
  }
}

/** python-docx's view: body paragraph texts and header/footer paragraph texts. */
export function pythonDocxText(bytes: Uint8Array): { body: string[]; header: string[]; footer: string[] } {
  const { file, cleanup } = tmpFile(bytes, "out.docx");
  try {
    return py(
      `import sys, json
import docx
d = docx.Document(sys.argv[1])
s = d.sections[0]
print(json.dumps({
  "body": [p.text for p in d.paragraphs],
  "header": [p.text for p in s.header.paragraphs],
  "footer": [p.text for p in s.footer.paragraphs],
}))`,
      null,
      [file],
    );
  } finally {
    cleanup();
  }
}

/** Encrypt a PDF with pypdf (pdf-lib can't), for the "encrypted" refusal test. */
export function pypdfEncrypt(bytes: Uint8Array): Uint8Array {
  const dir = mkdtempSync(path.join(tmpdir(), "docfill-test-"));
  try {
    const src = path.join(dir, "in.pdf");
    const dst = path.join(dir, "enc.pdf");
    writeFileSync(src, bytes);
    execFileSync("python3", [
      "-I", "-B", "-c",
      `import sys
from pypdf import PdfReader, PdfWriter
w = PdfWriter(clone_from=PdfReader(sys.argv[1]))
w.encrypt("fake-pass-0000")
with open(sys.argv[2], "wb") as fh:
    w.write(fh)`,
      src, dst,
    ]);
    return new Uint8Array(readFileSync(dst));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function setTooltip(dict: PDFDict, text: string): void {
  dict.set(PDFName.of("TU"), PDFHexString.fromText(text));
}

/** Names used by the fixture form. */
export const F = {
  name: "topmostSubform[0].Page1[0].f1_01[0]",
  ssn: "topmostSubform[0].Page1[0].f1_02[0]",
  email: "email",
  phone: "PhoneNumber",
  zip: "zip5",
  untitled: "Untitled1",
  agree: "agree",
  status: "filing_status",
  stateChoice: "state_choice",
  city: "Page2Field",
} as const;

/**
 * A two-page AcroForm PDF: IRS-style text fields with tooltips, an exact-key
 * field, a camelCase name, a maxLength field, a checkbox whose on-state is
 * "Agreed" (not the usual "Yes"), a radio group, a dropdown and a page-2 field.
 */
export async function buildFormPdf(opts: { xfa?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  const p2 = doc.addPage([612, 792]);
  p1.drawText("Fake test form - not a real document", { x: 50, y: 750, size: 12, font });
  const form = doc.getForm();

  const name = form.createTextField(F.name);
  name.addToPage(p1, { x: 50, y: 680, width: 300, height: 20 });
  setTooltip(name.acroField.dict, "Name (as shown on your income tax return)");

  const ssn = form.createTextField(F.ssn);
  ssn.addToPage(p1, { x: 50, y: 640, width: 200, height: 20 });
  ssn.setMaxLength(11);
  setTooltip(ssn.acroField.dict, "Your social security number");

  form.createTextField(F.email).addToPage(p1, { x: 50, y: 600, width: 300, height: 20 });
  form.createTextField(F.phone).addToPage(p1, { x: 50, y: 560, width: 200, height: 20 });

  const zip = form.createTextField(F.zip);
  zip.addToPage(p1, { x: 300, y: 560, width: 100, height: 20 });
  zip.setMaxLength(5);
  setTooltip(zip.acroField.dict, "ZIP code");

  form.createTextField(F.untitled).addToPage(p1, { x: 50, y: 520, width: 200, height: 20 });

  const agree = form.createCheckBox(F.agree);
  agree.addToPage(p1, { x: 50, y: 480, width: 15, height: 15 });
  for (const w of agree.acroField.getWidgets()) {
    // rename the on-state "Yes" -> "Agreed" in every appearance dict
    const ap = w.dict.lookup(PDFName.of("AP"), PDFDict);
    for (const k of ["N", "D"]) {
      const sub = ap.lookupMaybe(PDFName.of(k), PDFDict);
      const on = sub?.get(PDFName.of("Yes"));
      if (sub && on) {
        sub.delete(PDFName.of("Yes"));
        sub.set(PDFName.of("Agreed"), on);
      }
    }
  }
  setTooltip(agree.acroField.dict, "I agree");

  const status = form.createRadioGroup(F.status);
  status.addOptionToPage("Single", p1, { x: 50, y: 440, width: 15, height: 15 });
  status.addOptionToPage("Married", p1, { x: 100, y: 440, width: 15, height: 15 });

  const choice = form.createDropdown(F.stateChoice);
  choice.addOptions(["CA", "NV", "OR"]);
  choice.addToPage(p1, { x: 50, y: 400, width: 100, height: 20 });
  setTooltip(choice.acroField.dict, "State");

  const city = form.createTextField(F.city);
  city.addToPage(p2, { x: 50, y: 700, width: 300, height: 20 });
  setTooltip(city.acroField.dict, "City or town");

  if (opts.xfa) {
    form.acroForm.dict.set(PDFName.of("XFA"), doc.context.obj([PDFHexString.fromText("template")]));
  }
  return doc.save();
}

/** A PDF with an XFA entry and no AcroForm fields. */
export async function buildXfaOnlyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const acro = doc.context.obj({ Fields: [], XFA: [PDFHexString.fromText("template")] });
  doc.catalog.set(PDFName.of("AcroForm"), doc.context.register(acro));
  return doc.save();
}

/** A plain PDF with printed text and no form fields. */
export async function buildPlainPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText("Name: ____________", { x: 50, y: 700, size: 12 });
  return doc.save();
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** Build a minimal valid .docx from body paragraph XML and a header paragraph. */
export async function buildDocx(bodyParas: string[], headerParas: string[] = []): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${bodyParas.join("")}<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`,
  );
  zip.file(
    "word/header1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${W}>${headerParas.join("") || "<w:p/>"}</w:hdr>`,
  );
  zip.file("word/media/fake.bin", new Uint8Array([0, 1, 2, 3, 254, 255]));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** A paragraph from runs; each run is [text, bold?]. */
export function para(...runs: Array<string | [string, boolean]>): string {
  const body = runs
    .map((r) => {
      const [text, bold] = typeof r === "string" ? [r, false] : r;
      const rpr = bold ? "<w:rPr><w:b/></w:rPr>" : "";
      const space = text !== text.trim() ? ' xml:space="preserve"' : "";
      return `<w:r>${rpr}<w:t${space}>${text}</w:t></w:r>`;
    })
    .join("");
  return `<w:p>${body}</w:p>`;
}
