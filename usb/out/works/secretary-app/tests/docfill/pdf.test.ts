import { describe, expect, it } from "vitest";
import { DocfillError, fillPdf, inspectPdf, readPdfValues } from "@/lib/docfill";
import {
  F,
  PY_ENGINE,
  SKIP,
  buildFormPdf,
  buildPlainPdf,
  buildXfaOnlyPdf,
  darkPixels,
  pdftotext,
  py,
  pypdfAcro,
  pypdfEncrypt,
  pypdfFields,
  tmpFile,
} from "./helpers";

const VALUES = {
  [F.name]: "Test Person",
  [F.ssn]: "000-00-0000",
  [F.email]: "test.person@example.test",
  [F.zip]: "95000",
  [F.agree]: true,
  [F.status]: "1",
  [F.stateChoice]: "nv", // case-insensitive, stored as the listed option
  [F.city]: "Sampleville",
} as const;

async function expectDocfillError(p: Promise<unknown>, code: string): Promise<DocfillError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DocfillError);
  expect((err as DocfillError).code).toBe(code);
  return err as DocfillError;
}

describe("pdf: inspectPdf", () => {
  it("lists fields with kind, tooltip, page, options and max length", async () => {
    const fields = await inspectPdf(await buildFormPdf());
    const by = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(fields.map((f) => f.name)).toEqual([
      F.name, F.ssn, F.email, F.phone, F.zip, F.untitled, F.agree, F.status, F.stateChoice, F.city,
    ]);
    expect(by[F.name]).toMatchObject({ kind: "text", tooltip: "Name (as shown on your income tax return)", page: 0 });
    expect(by[F.ssn]!.maxLen).toBe(11);
    expect(by[F.zip]!.maxLen).toBe(5);
    expect(by[F.agree]).toMatchObject({ kind: "checkbox", options: ["Agreed"] }); // the real on-state
    expect(by[F.status]).toMatchObject({ kind: "radio", options: ["0", "1"] });
    expect(by[F.stateChoice]).toMatchObject({ kind: "choice", options: ["CA", "NV", "OR"], tooltip: "State" });
    expect(by[F.city]!.page).toBe(1);
  });

  it("refuses PDFs without fill-in boxes, XFA-only forms and non-PDFs in plain English", async () => {
    const none = await expectDocfillError(inspectPdf(await buildPlainPdf()), "no_fields");
    expect(none.message).toMatch(/no fill-in boxes/);
    const xfa = await expectDocfillError(inspectPdf(await buildXfaOnlyPdf()), "xfa_only");
    expect(xfa.message).toMatch(/XFA/);
    await expectDocfillError(inspectPdf(new TextEncoder().encode("not a pdf at all")), "unreadable");
  });

  it.skipIf(SKIP.pypdf)(`refuses encrypted PDFs ${SKIP.pypdf ? `(skipped: ${SKIP.pypdf})` : ""}`, async () => {
    const enc = pypdfEncrypt(await buildFormPdf());
    const err = await expectDocfillError(inspectPdf(enc), "encrypted");
    expect(err.message).toMatch(/password/);
    await expectDocfillError(fillPdf(enc, { [F.name]: "Test Person" }), "encrypted");
  });

  it.skipIf(SKIP.engine || SKIP.pypdf)(
    `matches the Python inspect_pdf field list ${SKIP.engine || SKIP.pypdf ? `(skipped: ${SKIP.engine || SKIP.pypdf})` : ""}`,
    async () => {
      const bytes = await buildFormPdf();
      const ours = await inspectPdf(bytes);
      const { file, cleanup } = tmpFile(bytes, "form.pdf");
      try {
        const theirs = py<Array<Record<string, unknown>>>(
          `import sys, json
sys.path.insert(0, ${JSON.stringify(PY_ENGINE)})
from docfill.pdf_fill import inspect_pdf
print(json.dumps([{"name": f.name, "kind": f.kind, "tooltip": f.tooltip, "page": f.page,
  "options": list(f.options), "maxLen": f.max_len} for f in inspect_pdf(sys.argv[1])]))`,
          null,
          [file],
        );
        expect(ours).toEqual(theirs);
      } finally {
        cleanup();
      }
    },
  );
});

describe("pdf: fillPdf validation", () => {
  it("refuses over-long text instead of truncating, without echoing the value", async () => {
    const bytes = await buildFormPdf();
    const err = await expectDocfillError(fillPdf(bytes, { [F.zip]: "95000-0000" }), "too_long");
    expect(err.message).toContain(F.zip);
    expect(err.message).not.toContain("95000");
  });

  it("refuses unknown fields, wrong kinds and options that don't exist", async () => {
    const bytes = await buildFormPdf();
    await expectDocfillError(fillPdf(bytes, { nope: "x" }), "unknown_field");
    await expectDocfillError(fillPdf(bytes, { [F.name]: true }), "wrong_kind");
    await expectDocfillError(fillPdf(bytes, { [F.stateChoice]: "TX" }), "bad_option");
    await expectDocfillError(fillPdf(bytes, { [F.status]: "Widowed" }), "bad_option");
  });

  it("refuses characters the built-in font can't print", async () => {
    await expectDocfillError(fillPdf(await buildFormPdf(), { [F.name]: "Test 名前" }), "font");
  });

  it("never modifies the input bytes", async () => {
    const bytes = await buildFormPdf();
    const before = bytes.slice();
    await fillPdf(bytes, VALUES);
    expect(bytes).toEqual(before);
  });

  it("reads back values from an unflattened copy (first route: pdf-lib)", async () => {
    const out = await fillPdf(await buildFormPdf(), VALUES, { flatten: false });
    const values = await readPdfValues(out);
    expect(values[F.name]).toBe("Test Person");
    expect(values[F.agree]).toBe("Agreed");
    expect(values[F.stateChoice]).toBe("NV");
  });
});

describe.skipIf(SKIP.pypdf)(`pdf: second route via pypdf ${SKIP.pypdf ? `(skipped: ${SKIP.pypdf})` : ""}`, () => {
  it("unflattened: every field holds exactly the value written, checkbox uses its real on-state", async () => {
    const out = await fillPdf(await buildFormPdf(), VALUES, { flatten: false });
    const got = pypdfFields(out);
    expect(got[F.name]).toBe("Test Person");
    expect(got[F.ssn]).toBe("000-00-0000");
    expect(got[F.email]).toBe("test.person@example.test");
    expect(got[F.zip]).toBe("95000");
    expect(got[F.agree]).toBe("/Agreed");
    expect(got[F.status]).toBe("/1");
    expect(got[F.stateChoice]).toBe("NV");
    expect(got[F.city]).toBe("Sampleville");
    expect(got[F.phone] ?? null).toBeNull(); // not filled
  });

  it("mutation check: a wrong value is visible to the second route", async () => {
    const out = await fillPdf(await buildFormPdf(), { ...VALUES, [F.name]: "Other Person" }, { flatten: false });
    const got = pypdfFields(out);
    expect(got[F.name]).not.toBe("Test Person");
    expect(got[F.name]).toBe("Other Person");
  });

  it("flattened: filled fields are gone, blank ones stay fillable, hybrid XFA is removed", async () => {
    const out = await fillPdf(await buildFormPdf({ xfa: true }), VALUES);
    const got = pypdfFields(out);
    for (const name of Object.keys(VALUES)) expect(Object.keys(got)).not.toContain(name);
    expect(Object.keys(got)).toEqual(expect.arrayContaining([F.phone, F.untitled]));
    expect(pypdfAcro(out)).toEqual({ acroform: true, xfa: false });
  });

  it("flattening every field removes the AcroForm entirely", async () => {
    const all = {
      ...VALUES,
      [F.phone]: "555-0100",
      [F.untitled]: "n/a",
    };
    const out = await fillPdf(await buildFormPdf(), all);
    expect(pypdfAcro(out)).toEqual({ acroform: false, xfa: false });
  });
});

describe.skipIf(SKIP.pdftotext)(`pdf: printed text via pdftotext ${SKIP.pdftotext ? `(skipped: ${SKIP.pdftotext})` : ""}`, () => {
  it("prints the filled values on the right pages and nothing else", async () => {
    const out = await fillPdf(await buildFormPdf(), VALUES);
    const text = pdftotext(out);
    const [page1, page2] = text.split("\f");
    expect(page1).toContain("Test Person");
    expect(page1).toContain("000-00-0000");
    expect(page1).toContain("test.person@example.test");
    expect(page1).toContain("95000");
    expect(page1).toContain("NV");
    expect(page1).not.toContain("Sampleville");
    expect(page2).toContain("Sampleville");
    // mutation check: a value we did not write must not appear
    expect(text).not.toContain("Other Person");
    expect(text).not.toContain("555-0100");
  });

  it("mutation check: pdftotext sees a changed value", async () => {
    const out = await fillPdf(await buildFormPdf(), { [F.name]: "Other Person" });
    const text = pdftotext(out);
    expect(text).toContain("Other Person");
    expect(text).not.toContain("Test Person");
  });
});

describe.skipIf(SKIP.pdftoppm)(`pdf: rendered checkbox via pdftoppm ${SKIP.pdftoppm ? `(skipped: ${SKIP.pdftoppm})` : ""}`, () => {
  it("draws the ticked artwork only when the checkbox is set (inner area of the 15x15 box)", async () => {
    const box = { x: 53, y: 483, w: 9, h: 9 }; // inside the border at (50, 480)
    const ticked = darkPixels(await fillPdf(await buildFormPdf(), { [F.agree]: true }), box);
    const unticked = darkPixels(await fillPdf(await buildFormPdf(), { [F.agree]: false }), box);
    expect(unticked).toBe(0);
    expect(ticked).toBeGreaterThan(5);
  });
});
