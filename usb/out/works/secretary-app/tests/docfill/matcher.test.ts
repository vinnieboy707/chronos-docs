import { describe, expect, it } from "vitest";
import { formSignature, matchFields, normalise, type MatchInput } from "@/lib/docfill";
import { PY_ENGINE, SKIP, py } from "./helpers";

const IRS_NAME = "topmostSubform[0].Page1[0].f1_01[0]";

describe("matcher: normalise", () => {
  it("drops index brackets, generic tokens and stopwords; splits camelCase", () => {
    expect(normalise(IRS_NAME)).toEqual([]);
    expect(normalise("PhoneNumber")).toEqual(["phone", "number"]);
    expect(normalise("E-mail Address")).toEqual(["email", "address"]);
    expect(normalise("Driver's License #")).toEqual(["drivers", "license", "number"]);
    expect(normalise("D.O.B. (MM/DD/YYYY)")).toEqual(["dob"]);
    expect(normalise("Please enter your ZIP+4")).toEqual(["zip"]);
    expect(normalise("")).toEqual([]);
  });
});

describe("matcher: matchFields", () => {
  it("prefers the tooltip when the name is meaningless", () => {
    const [m] = matchFields([{ name: IRS_NAME, tooltip: "Name (as shown on your income tax return)" }]);
    expect(m!.vaultKey).toBe("full_name");
    expect(m!.reason).toBe("tooltip matches full_name");
    expect(m!.score).toBe(1);
  });

  it("matches by exact key and by field name (weighted down)", () => {
    const [exact, byName] = matchFields(["email", "PhoneNumber"]);
    expect(exact).toMatchObject({ vaultKey: "email", score: 1, reason: "field name is the vault key" });
    expect(byName).toMatchObject({ vaultKey: "phone", score: 0.9, reason: "name matches phone" });
  });

  it("never guesses a sensitive key on weak evidence", () => {
    const [weak, strong] = matchFields([
      { name: "f2_01", tooltip: "SSN or ITIN of spouse" },
      { name: "f2_02", tooltip: "Your social security number" },
    ]);
    expect(weak!.vaultKey).toBeNull();
    expect(weak!.candidate).toBe("ssn");
    expect(weak!.reason).toBe("sensitive field, evidence too weak: maybe ssn");
    expect(weak!.score).toBeGreaterThanOrEqual(0.6);
    expect(weak!.score).toBeLessThan(0.92);
    expect(strong!.vaultKey).toBe("ssn");
  });

  it("leaves checkboxes/radios for the user and unknown names unmatched", () => {
    const [box, radio, junk] = matchFields([
      { name: "agree", kind: "checkbox" },
      { name: "status", kind: "radio" },
      { name: "Untitled1" },
    ]);
    expect(box).toMatchObject({ vaultKey: null, reason: "checkbox: choose manually" });
    expect(radio).toMatchObject({ vaultKey: null, reason: "radio: choose manually" });
    expect(junk).toMatchObject({ vaultKey: null, score: 0, reason: "no usable name or tooltip", candidate: null });
  });

  it("lets a saved map override matching (and null means leave blank)", () => {
    const saved = { Untitled1: "phone", email: null, PhoneNumber: "not_a_known_key" };
    const [a, b, c] = matchFields(["Untitled1", "email", "PhoneNumber"], [], saved);
    expect(a).toMatchObject({ vaultKey: "phone", reason: "saved map" });
    expect(b).toMatchObject({ vaultKey: null, reason: "saved map: leave blank" });
    expect(c).toMatchObject({ vaultKey: "phone", reason: "name matches phone" }); // unknown key falls back
  });

  it("matches custom vault keys by key and label, with the sensitive threshold", () => {
    const opts = { labels: { library_card: "Library card number" }, sensitiveKeys: ["library_card"] };
    const [m, weak] = matchFields(
      [{ name: "x1", tooltip: "Library card number" }, { name: "x2", tooltip: "Library card of the other household member at the old address" }],
      ["library_card"],
      undefined,
      opts,
    );
    expect(m!.vaultKey).toBe("library_card");
    expect(weak!.vaultKey).toBeNull(); // sensitive: needs 0.92
    expect(weak!.candidate).toBe("library_card");
  });
});

describe("matcher: formSignature", () => {
  it("ignores order and duplicates, changes when a name changes", async () => {
    const a = await formSignature(["b", "a", "a"]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await formSignature(["a", "b"])).toBe(a);
    expect(await formSignature(["a", "c"])).not.toBe(a);
  });
});

/** A battery of real-world-style fields, compared against the Python matcher. */
const BATTERY: Array<{ name: string; tooltip?: string; kind?: string }> = [
  { name: IRS_NAME, tooltip: "Name (as shown on your income tax return)" },
  { name: "topmostSubform[0].Page1[0].f1_02[0]", tooltip: "Your social security number" },
  { name: "f2_01", tooltip: "SSN or ITIN of spouse" },
  { name: "email" },
  { name: "PhoneNumber" },
  { name: "Text1", tooltip: "Daytime phone number" },
  { name: "Untitled1" },
  { name: "agree", tooltip: "I agree", kind: "checkbox" },
  { name: "status", kind: "radio" },
  { name: "state_choice", tooltip: "State", kind: "choice" },
  { name: "Page2Field", tooltip: "City or town" },
  { name: "zip5", tooltip: "ZIP code" },
  { name: "addr", tooltip: "City, town or post office, state, and ZIP code" },
  { name: "dob", tooltip: "Date of birth (MM/DD/YYYY)" },
  { name: "field3", tooltip: "Driver's License #" },
  { name: "emp", tooltip: "Name of employer" },
  { name: "fein", tooltip: "Federal employer identification number (FEIN)" },
  { name: "taxid2", tooltip: "Tax ID of other business" },
  { name: "sig_date", tooltip: "Today's date" },
  { name: "LastName" },
  { name: "first_name" },
  { name: "MiddleInitial" },
  { name: "vin", tooltip: "Last four of VIN" },
  { name: "veh", tooltip: "Vehicle make and model" },
  { name: "biz", tooltip: "Legal business name (DBA)" },
  { name: "spouse", tooltip: "Name of spouse" },
  { name: "colour", tooltip: "Favourite colour" },
  { name: "income", tooltip: "Gross income" },
  { name: "x9", tooltip: "Social security" },
  { name: "Address Line 2" },
];

describe.skipIf(SKIP.engine)(`matcher: parity with the Python engine ${SKIP.engine ? `(skipped: ${SKIP.engine})` : ""}`, () => {
  it("gives the same key, score, reason and candidate as matcher.py", () => {
    const ours = matchFields(BATTERY as MatchInput[]);
    const theirs = py<Array<{ vault_key: string | null; score: number; reason: string; candidate: string | null }>>(
      `import sys, json
sys.path.insert(0, ${JSON.stringify(PY_ENGINE)})
from types import SimpleNamespace
from docfill.matcher import match_fields
items = [SimpleNamespace(name=f["name"], tooltip=f.get("tooltip", ""), kind=f.get("kind", "text")) for f in json.load(sys.stdin)]
print(json.dumps([{"vault_key": m.vault_key, "score": m.score, "reason": m.reason, "candidate": m.candidate} for m in match_fields(items)]))`,
      BATTERY,
    );
    expect(ours.length).toBe(theirs.length);
    ours.forEach((m, i) => {
      const t = theirs[i]!;
      expect({ field: m.fieldName, key: m.vaultKey, reason: m.reason, candidate: m.candidate }).toEqual({
        field: BATTERY[i]!.name,
        key: t.vault_key,
        reason: t.reason,
        candidate: t.candidate,
      });
      expect(m.score).toBeCloseTo(t.score, 3);
    });
    // the battery must actually exercise every outcome, or parity proves little
    expect(new Set(ours.map((m) => m.reason.split(":")[0]!.split(" matches")[0]))).toEqual(
      new Set(theirs.map((m) => m.reason.split(":")[0]!.split(" matches")[0])),
    );
    expect(ours.some((m) => m.vaultKey !== null)).toBe(true);
    expect(ours.some((m) => m.candidate !== null)).toBe(true);
  });

  it("produces the same form id as form_id(), so saved maps carry over", async () => {
    const names = [IRS_NAME, "email", "Ünïcode 名前", "PhoneNumber", "email", "𝒳 astral"];
    const theirs = py<string>(
      `import sys, json
sys.path.insert(0, ${JSON.stringify(PY_ENGINE)})
from docfill.matcher import form_id
print(json.dumps(form_id(json.load(sys.stdin))))`,
      names,
    );
    expect(await formSignature(names)).toBe(theirs);
    expect(await formSignature([...names, "extra"])).not.toBe(theirs);
  });
});
