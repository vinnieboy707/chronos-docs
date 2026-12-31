import { describe, expect, it } from "vitest";
import { acceptRow, buildValues, mask, planCounts, preparePlan, rememberMap, resolveValues, setRow, skipRow, type FormField } from "@/lib/docfill";

const vault = resolveValues(
  { first_name: "Test", last_name: "Person", email: "test.person@example.test", ssn: "000-00-0000", street_address: "123 Sample St", city: "Springfield", state: "CA", zip: "95400" },
  new Date("2026-12-20T12:00:00Z"),
);

const fields: FormField[] = [
  { name: "topmostSubform[0].Page1[0].f1_01[0]", kind: "text", tooltip: "Your full name", page: 0, options: [], maxLen: null },
  { name: "SSN", kind: "text", tooltip: "Social security number", page: 0, options: [], maxLen: null },
  { name: "zzqx", kind: "text", tooltip: "", page: 0, options: [], maxLen: null },
  { name: "ZipCode", kind: "text", tooltip: "ZIP", page: 0, options: [], maxLen: 3 },
] as FormField[];

describe("fill plan", () => {
  it("matches by tooltip, masks sensitive values and leaves unknown fields blank", () => {
    const plan = preparePlan("pdf", fields, vault, { today: new Date("2026-12-20T12:00:00Z") });
    const byField = Object.fromEntries(plan.rows.map((r) => [r.field, r]));
    expect(byField["topmostSubform[0].Page1[0].f1_01[0]"]!.proposedKey).toBe("full_name");
    expect(byField["topmostSubform[0].Page1[0].f1_01[0]"]!.displayValue).toBe("Test Person");
    expect(byField.SSN!.sensitive).toBe(true);
    expect(byField.SSN!.displayValue).not.toContain("000-00");
    expect(byField.zzqx!.status).toBe("unmatched");
    expect(planCounts(plan).unmatched).toBeGreaterThanOrEqual(1);
  });

  it("refuses a value that doesn't fit a field's max length instead of truncating", () => {
    const plan = preparePlan("pdf", fields, vault);
    expect(() => setRow(plan, "ZipCode", "zip", vault)).toThrow();
    const typed = setRow(plan, "ZipCode", "954", vault, { literal: true });
    expect(buildValues(typed, vault).ZipCode).toBe("954");
  });

  it("skips, accepts and remembers choices without storing values", () => {
    let plan = preparePlan("pdf", fields, vault);
    plan = skipRow(plan, "SSN");
    const values = buildValues(plan, vault);
    expect(values.SSN).toBeUndefined();
    expect(values["topmostSubform[0].Page1[0].f1_01[0]"]).toBe("Test Person");
    const map = rememberMap(plan);
    expect(map.SSN).toBeNull();
    expect(JSON.stringify(map)).not.toContain("Test Person");
    expect(() => acceptRow(plan, "zzqx", vault)).toThrow();
  });

  it("masks with a fixed number of bullets and at most 4 visible characters", () => {
    expect(mask("000-00-1234")).toBe("••••1234");
    expect(mask("ab")).toBe("••••");
    expect(mask("")).toBe("");
  });
});
