import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { DocfillError, fillDocx, findPlaceholders } from "@/lib/docfill";
import { PY_ENGINE, SKIP, buildDocx, para, py, pythonDocxText, tmpFile } from "./helpers";

/** Body with a placeholder split across three runs (one bold), plus others. */
async function fixture(): Promise<Uint8Array> {
  return buildDocx(
    [
      para("Name: ", "{{", ["full_", true], "name}}", " (printed)"),
      para("Email: {{ email }}"),
      para("Colour: {{favourite_colour}}"),
      para("Business: {{business_name}} &amp; partners"),
      para("Lead:{{apt_unit}}|"),
    ],
    [para("Date: {{signature_date}}")],
  );
}

const VALUES = {
  full_name: "Test Person",
  email: "test.person@example.test",
  signature_date: "12/20/2026",
  business_name: "<Test & Co>",
  apt_unit: "  Unit 9",
};

describe("docx: findPlaceholders", () => {
  it("finds placeholders in body and header, even split across runs", async () => {
    expect(await findPlaceholders(await fixture())).toEqual([
      "apt_unit", "business_name", "email", "favourite_colour", "full_name", "signature_date",
    ]);
  });

  it("refuses files that are not .docx", async () => {
    const err = await findPlaceholders(new TextEncoder().encode("plain text")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DocfillError);
    expect((err as DocfillError).code).toBe("not_docx");
    const zip = new JSZip();
    zip.file("hello.txt", "not word");
    const notWord = await zip.generateAsync({ type: "uint8array" });
    await expect(findPlaceholders(notWord)).rejects.toThrow(/Word/);
  });
});

describe("docx: fillDocx", () => {
  it("fills, escapes, reports unknown placeholders and keeps other members", async () => {
    const src = await fixture();
    const { bytes, filled, unknown } = await fillDocx(src, VALUES);
    expect(unknown).toEqual(["favourite_colour"]);
    expect(filled).toEqual(["apt_unit", "business_name", "email", "full_name", "signature_date"]);
    const zip = await JSZip.loadAsync(bytes);
    expect(Object.keys(zip.files)[0]).toBe("[Content_Types].xml");
    const doc = await zip.file("word/document.xml")!.async("string");
    expect(doc).toContain("&lt;Test &amp; Co&gt;");
    expect(doc).toContain("<w:b/></w:rPr><w:t></w:t>"); // the bold "full_" run emptied, formatting kept
    expect(doc).toContain('<w:t xml:space="preserve">Lead:  Unit 9|</w:t>');
    expect(doc).toContain("{{favourite_colour}}");
    const media = await zip.file("word/media/fake.bin")!.async("uint8array");
    expect(Array.from(media)).toEqual([0, 1, 2, 3, 254, 255]);
    const srcRels = await (await JSZip.loadAsync(src)).file("word/_rels/document.xml.rels")!.async("string");
    expect(await zip.file("word/_rels/document.xml.rels")!.async("string")).toBe(srcRels);
  });

  it("rejects control characters and never echoes values in errors", async () => {
    const err = await fillDocx(await fixture(), { full_name: "Test\u0001Person" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DocfillError);
    expect((err as DocfillError).message).toContain("full_name");
    expect((err as DocfillError).message).not.toContain("Test");
  });

  it("is a no-op for documents without placeholders", async () => {
    const src = await buildDocx([para("Nothing to fill here.")]);
    const res = await fillDocx(src, VALUES);
    expect(res.filled).toEqual([]);
    expect(res.unknown).toEqual([]);
  });
});

describe.skipIf(SKIP.docx)(`docx: second route via python-docx ${SKIP.docx ? `(skipped: ${SKIP.docx})` : ""}`, () => {
  it("Word's view of the filled copy shows exactly the written text", async () => {
    const { bytes } = await fillDocx(await fixture(), VALUES);
    const text = pythonDocxText(bytes);
    expect(text.body).toEqual([
      "Name: Test Person (printed)",
      "Email: test.person@example.test",
      "Colour: {{favourite_colour}}",
      "Business: <Test & Co> & partners",
      "Lead:  Unit 9|",
    ]);
    expect(text.header).toEqual(["Date: 12/20/2026"]);
  });

  it("mutation check: a different value is visible to python-docx", async () => {
    const { bytes } = await fillDocx(await fixture(), { ...VALUES, full_name: "Other Person" });
    const body = pythonDocxText(bytes).body.join("\n");
    expect(body).toContain("Other Person");
    expect(body).not.toContain("Test Person");
  });
});

describe.skipIf(SKIP.engine || SKIP.docx)(
  `docx: parity with the Python engine ${SKIP.engine || SKIP.docx ? `(skipped: ${SKIP.engine || SKIP.docx})` : ""}`,
  () => {
    it("finds the same placeholders and fills to the same text as docx_fill.py", async () => {
      const src = await fixture();
      const { file, cleanup } = tmpFile(src, "in.docx");
      try {
        const theirs = py<{ found: string[]; unknown: string[]; filled: string[]; body: string[]; header: string[] }>(
          `import sys, json, os
sys.path.insert(0, ${JSON.stringify(PY_ENGINE)})
import docx
from docfill.docx_fill import find_placeholders, fill_docx
values = json.load(sys.stdin)
src = sys.argv[1]
dst = os.path.join(os.path.dirname(src), "py-out.docx")
res = fill_docx(src, dst, values)
d = docx.Document(dst)
print(json.dumps({"found": sorted(find_placeholders(src)), "unknown": sorted(res.unknown),
  "filled": sorted(res.filled), "body": [p.text for p in d.paragraphs],
  "header": [p.text for p in d.sections[0].header.paragraphs]}))`,
          VALUES,
          [file],
        );
        const ours = await fillDocx(src, VALUES);
        const oursText = pythonDocxText(ours.bytes);
        expect(await findPlaceholders(src)).toEqual(theirs.found);
        expect(ours.unknown).toEqual(theirs.unknown);
        expect(ours.filled).toEqual(theirs.filled);
        expect(oursText.body).toEqual(theirs.body);
        expect(oursText.header).toEqual(theirs.header);
      } finally {
        cleanup();
      }
    });
  },
);
