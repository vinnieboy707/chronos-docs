import { describe, expect, it } from "vitest";
import { ACTIONS, fillTemplate, orderedActions, supabaseRefFromUrl } from "@/lib/actions/catalog";

describe("actions catalogue", () => {
  it("every link is https to a known site and every action explains itself", () => {
    const allowed = /^https:\/\/(calendar\.google\.com|supabase\.com|console\.cloud\.google\.com)\//;
    const keys = new Set<string>();
    for (const a of ACTIONS) {
      expect(keys.has(a.key)).toBe(false);
      keys.add(a.key);
      expect(a.why.length).toBeGreaterThan(40);
      expect(a.steps.length).toBeGreaterThan(0);
      for (const l of a.links) expect(l.href).toMatch(allowed);
      for (const c of a.copy) expect(c.template).not.toMatch(/sk_|secret_|eyJ|sb_secret/i);
    }
  });

  it("fills templates and refuses when a value is missing", () => {
    const ctx = { appUrl: "https://app.sample.dev/", supabaseRef: "abcdefghijklmnopqrst", feedUrl: null };
    expect(fillTemplate("{appUrl}/auth/callback", ctx)).toBe("https://app.sample.dev/auth/callback");
    expect(fillTemplate("https://supabase.com/dashboard/project/{supabaseRef}/x", ctx)).toBe("https://supabase.com/dashboard/project/abcdefghijklmnopqrst/x");
    expect(fillTemplate("{feedUrl}", ctx)).toBeNull();
  });

  it("reads the project ref only from a real Supabase URL", () => {
    expect(supabaseRefFromUrl("https://qpjbikkfkpzywyzanrgv.supabase.co")).toBe("qpjbikkfkpzywyzanrgv");
    expect(supabaseRefFromUrl("https://evil.example/qpjbikkfkpzywyzanrgv.supabase.co")).toBe("");
    expect(supabaseRefFromUrl(undefined)).toBe("");
  });

  it("puts required actions first", () => {
    const o = orderedActions();
    const firstOptional = o.findIndex((a) => !a.required);
    expect(o.slice(firstOptional).every((a) => !a.required)).toBe(true);
    expect(o[0]!.key).toBe("create_passphrase");
  });
});
