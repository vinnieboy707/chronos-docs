import { describe, expect, it } from "vitest";
import {
  CATALOGUE,
  SENSITIVE_KEYS,
  availableKeys,
  isSensitive,
  labelFor,
  resolve,
  resolveValues,
} from "@/lib/docfill";
import { FAKE_VAULT, PY_ENGINE, SKIP, py } from "./helpers";

const TODAY = new Date(2026, 11, 5); // 5 Dec 2026, local time

describe("fields: catalogue", () => {
  it("marks exactly SSN, EIN and driver's license as sensitive", () => {
    expect([...SENSITIVE_KEYS].sort()).toEqual(["drivers_license", "ein", "ssn"]);
    expect(isSensitive("ssn")).toBe(true);
    expect(isSensitive("email")).toBe(false);
    expect(isSensitive("library_card", { sensitiveKeys: ["library_card"] })).toBe(true);
  });

  it("labels come from custom labels, then the catalogue, then the key", () => {
    expect(labelFor("zip")).toBe("ZIP code");
    expect(labelFor("library_card")).toBe("Library card");
    expect(labelFor("library_card", { labels: { library_card: "Library card no." } })).toBe("Library card no.");
    expect(CATALOGUE.size).toBe(27);
  });
});

describe("fields: derived values", () => {
  it("builds full name, address lines and signature date", () => {
    const v = resolveValues(FAKE_VAULT, TODAY);
    expect(v.full_name).toBe("Test Person");
    expect(v.full_name).not.toBe("Person Test"); // order matters
    expect(v.city_state_zip).toBe("Sampleville, CA 95000");
    expect(v.full_address).toBe("123 Sample St, Sampleville, CA 95000");
    expect(v.signature_date).toBe("12/05/2026");
    expect(v.middle_initial).toBeUndefined();
    expect(v.ssn).toBe("000-00-0000");
  });

  it("uses middle name, apt/unit and stored overrides", () => {
    const vault = { ...FAKE_VAULT, middle_name: " sample ", apt_unit: "Apt 4" };
    expect(resolve(vault, "full_name", TODAY)).toBe("Test sample Person");
    expect(resolve(vault, "middle_initial", TODAY)).toBe("S");
    expect(resolve(vault, "full_address", TODAY)).toBe("123 Sample St Apt 4, Sampleville, CA 95000");
    expect(resolve({ ...vault, full_name: "T. Person" }, "full_name", TODAY)).toBe("T. Person");
    expect(resolve({ ...vault, signature_date: "01/02/2027" }, "signature_date", TODAY)).toBe("01/02/2027");
  });

  it("leaves derived values empty when a part is missing", () => {
    const { state: _drop, ...noState } = FAKE_VAULT;
    void _drop;
    expect(resolve(noState, "city_state_zip", TODAY)).toBeUndefined();
    expect(resolve(noState, "full_address", TODAY)).toBeUndefined();
    expect(resolve({}, "full_name", TODAY)).toBeUndefined();
    expect(resolve({ city: "" }, "city", TODAY)).toBeUndefined();
  });

  it("lists only keys that have a value, sorted", () => {
    const keys = availableKeys({ ...FAKE_VAULT, library_card: "LC-0000" }, TODAY);
    expect(keys).toEqual([...keys].sort());
    expect(keys).toContain("library_card");
    expect(keys).toContain("signature_date");
    expect(keys).not.toContain("ein");
  });
});

describe.skipIf(SKIP.engine)(`fields: parity with the Python engine ${SKIP.engine ? `(skipped: ${SKIP.engine})` : ""}`, () => {
  it("resolves every catalogue key exactly like fields.py", () => {
    const vaults: Array<Record<string, string>> = [
      FAKE_VAULT,
      { ...FAKE_VAULT, middle_name: "Sample", apt_unit: "Unit 9" },
      { first_name: "Test", middle_initial: "Q", last_name: "Person", city: "Sampleville", state: "CA" },
      { city: "Sampleville", zip: "95000", street_address: "123 Sample St" },
      { full_name: "Test Person", signature_date: "07/04/2026" },
    ];
    const pyOut = py<Array<Record<string, string | null>>>(
      `import sys, json
sys.path.insert(0, ${JSON.stringify(PY_ENGINE)})
from datetime import date
from docfill.fields import CATALOGUE, resolve
vaults = json.load(sys.stdin)
today = date(2026, 12, 5)
out = []
for v in vaults:
    out.append({k: resolve(v, k, today) for k in sorted(set(CATALOGUE) | set(v))})
print(json.dumps(out))`,
      vaults,
    );
    vaults.forEach((vault, i) => {
      const ours = resolveValues(vault, TODAY);
      const theirs = Object.fromEntries(
        Object.entries(pyOut[i]!).filter(([, v]) => v !== null && v !== ""),
      );
      expect(ours).toEqual(theirs);
    });
  });
});
