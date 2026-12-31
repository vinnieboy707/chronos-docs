import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDraft,
  gmailComposeUrl,
  isRealAddress,
  mailtoUrl,
  pythonGroupedFixed2,
  TEMPLATE_KINDS,
  TemplateError,
  type TemplateContext,
  type TemplateKind,
} from "@/lib/email";
import { REF_ENGINE } from "../refpath";

// Fake data only. Accepted addresses use made-up, non-reserved "-sample" domains.
const GOOD = "billing@acme-insurance-sample.com";

const FULL: Record<TemplateKind, TemplateContext> = {
  debt_validation: {
    collector_name: "Northwind Recovery",
    reference_id: "NW-77",
    amount_usd: "1234.5",
    original_creditor: "Contoso Card",
    sender_name: "Pat Sample",
  },
  insurance_quote: {
    provider_name: "Fabrikam Mutual",
    renewal_date: "2027-01-15",
    asset_name: "2014 hatchback",
    sender_name: "Pat Sample",
  },
  loan_terms: { provider_name: "Tailspin Lending", reference_id: "APP-9", sender_name: "Pat Sample" },
  reminder: { task_name: "Send W-9", due_date: "2027-02-01" },
};

describe("isRealAddress", () => {
  it.each([
    GOOD,
    "a.b+tag@mail.acme-sample.co.uk",
    "X_Y%z@sub-domain.acme-sample.io",
  ])("accepts %s", (a) => {
    expect(isRealAddress(a)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["null", null],
    ["number", 42],
    ["placeholder local", "you@acme-sample.com"],
    ["placeholder local (case)", "ChangeMe@acme-sample.com"],
    ["example.com", "billing@example.com"],
    ["sub of example.org", "billing@mail.example.org"],
    ["example TLD .test", "billing@example.test"],
    ["TLD .invalid", "billing@acme.invalid"],
    ["TLD .example", "billing@acme.example"],
    ["localhost", "root@localhost"],
    ["trailing newline", `${GOOD}\n`],
    ["header injection", `${GOOD}\r\nBcc: z@evil-sample.com`],
    ["space", "pat sample@acme-sample.com"],
    ["no TLD", "pat@acme"],
    ["two @", "pat@x@acme-sample.com"],
    ["too long", `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.com`],
  ])("rejects %s", (_label, a) => {
    expect(isRealAddress(a)).toBe(false);
  });
});

describe("buildDraft fail closed (Policy P0)", () => {
  it.each(TEMPLATE_KINDS)("%s: no draft without a real address", (kind) => {
    for (const bad of [null, undefined, "", "you@acme-sample.com", "x@example.com", "x@example.test"]) {
      expect(buildDraft(kind, bad, FULL[kind])).toBeNull();
    }
    expect(buildDraft(kind, GOOD, FULL[kind])).not.toBeNull();
  });

  it("unknown kind throws before the address is checked", () => {
    expect(() => buildDraft("wire_money", null, {})).toThrow(TemplateError);
  });

  it("missing facts throw and name every missing key", () => {
    expect(() => buildDraft("debt_validation", GOOD, { collector_name: "N" })).toThrow(
      "missing facts for template: reference_id, amount_usd",
    );
  });

  it("blank or whitespace facts count as missing (never invented)", () => {
    expect(() => buildDraft("reminder", GOOD, { task_name: "   ", due_date: "2027-01-01" })).toThrow(
      "missing facts for template: task_name",
    );
    expect(() => buildDraft("reminder", GOOD, { task_name: "x", due_date: Number.NaN })).toThrow(
      TemplateError,
    );
  });

  it("refuses a fact that would put a line break into the subject", () => {
    expect(() =>
      buildDraft("reminder", GOOD, { task_name: "x\r\nBcc: z@evil-sample.com", due_date: "d" }),
    ).toThrow(TemplateError);
  });
});

describe("template text", () => {
  it("reminder is exact", () => {
    const d = buildDraft("reminder", GOOD, { task_name: "Send W-9", due_date: "2027-02-01", sender_name: "Pat" });
    expect(d).toEqual({
      kind: "reminder",
      to: GOOD,
      subject: "Reminder: Send W-9 (2027-02-01)",
      body: "Send W-9 is due on 2027-02-01.\n\nSincerely,\nPat",
    });
    expect(Object.isFrozen(d)).toBe(true);
  });

  it("optional facts appear only when given", () => {
    const withRef = buildDraft("loan_terms", GOOD, { provider_name: "T", reference_id: "A1" })!;
    const noRef = buildDraft("loan_terms", GOOD, { provider_name: "T" })!;
    expect(withRef.subject).toBe("Request for loan terms - application A1");
    expect(noRef.subject).toBe("Request for loan terms");
    expect(noRef.body).not.toContain("application");
    expect(noRef.body.endsWith("Sincerely,\n")).toBe(true);
  });

  it("debt letter formats the balance like Python", () => {
    const d = buildDraft("debt_validation", GOOD, FULL.debt_validation)!;
    expect(d.body).toContain("(original creditor: Contoso Card), with a stated balance of $1,234.50.");
    expect(d.subject).toBe("Debt validation request - reference NW-77");
  });

  it.each([
    [1234.5, "1,234.50"],
    [0.125, "0.12"], // exact tie -> half-even
    [0.375, "0.38"], // exact tie -> half-even rounds up
    [2.675, "2.67"], // binary value is below the tie
    [-0.001, "-0.00"],
    [1e23, "99,999,999,999,999,991,611,392.00"],
    [5e-324, "0.00"],
  ])("pythonGroupedFixed2(%s) = %s", (x, want) => {
    expect(pythonGroupedFixed2(x)).toBe(want);
  });

  it("leaves a non-numeric amount unchanged", () => {
    const d = buildDraft("debt_validation", GOOD, { ...FULL.debt_validation, amount_usd: "see statement" })!;
    expect(d.body).toContain("stated balance of see statement.");
  });
});

describe("compose links", () => {
  const draft = { to: GOOD, subject: "Q&A? 100% #1 it's", body: "Line one\nLine two\r\nA & B = ?" };

  it("mailto is RFC 6068 encoded", () => {
    const url = mailtoUrl(draft);
    expect(url).toBe(
      "mailto:billing@acme-insurance-sample.com?subject=Q%26A%3F%20100%25%20%231%20it%27s" +
        "&body=Line%20one%0D%0ALine%20two%0D%0AA%20%26%20B%20%3D%20%3F",
    );
    expect(url).not.toMatch(/[\s\r\n]/);
  });

  it("gmail link has the right shape", () => {
    const url = gmailComposeUrl(draft);
    expect(url.startsWith("https://mail.google.com/mail/?view=cm&fs=1&to=billing@acme-insurance-sample.com&su=")).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("su")).toBe(draft.subject);
    expect(params.get("body")).toBe(draft.body);
  });

  it.each([
    ["bad to", { ...draft, to: "x@example.com" }],
    ["CRLF in to", { ...draft, to: `${GOOD}\r\nBcc: z@evil-sample.com` }],
    ["LF in subject", { ...draft, subject: "Hi\nBcc: z@evil-sample.com" }],
    ["CR in subject", { ...draft, subject: "Hi\r" }],
  ])("refuses %s", (_l, d) => {
    expect(() => mailtoUrl(d)).toThrow();
    expect(() => gmailComposeUrl(d)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Second route: the Python originals and Python's own URL parser.
// ---------------------------------------------------------------------------

const ENGINE = REF_ENGINE;
const hasPython = spawnSync("python3", ["-c", "pass"]).status === 0;
const hasEngine = existsSync(`${ENGINE}/connectors/email_templates.py`);
if (!hasPython || !hasEngine) {
  console.warn("SECOND ROUTE SKIPPED: python3 or the rotation-engine source is not available");
}

function py<T>(script: string, input: unknown): T {
  const r = spawnSync("python3", ["-I", "-B", "-c", script], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, // -I ignores PYTHON* vars; -B writes no bytecode
  });
  if (r.status !== 0) throw new Error(`python failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}

const PY_PRELUDE = `
import sys, json
sys.path.insert(0, ${JSON.stringify(ENGINE)})
from connectors.email_templates import build_draft, build_mailto, TemplateError
from core.config import valid_contact_address
from urllib.parse import urlsplit, parse_qs, unquote
data = json.load(sys.stdin)
`;

describe.runIf(hasPython && hasEngine)("second route: Python originals", () => {
  const addresses = [
    GOOD, "a.b+tag@mail.acme-sample.co.uk", "", "you@acme-sample.com", "x@example.com",
    "x@mail.example.net", "pat@acme", "pat sample@acme-sample.com", "a@b@acme-sample.com",
    `${GOOD}\r\nBcc: z@evil-sample.com`, "root@localhost", "Someone@acme-sample.com",
  ];
  // Documented divergences: Python accepts these, the TS port rejects them.
  const stricterInTs = [`${GOOD}\n`, "billing@example.test", "billing@acme.invalid", "b@acme.example"];

  it("isRealAddress agrees with valid_contact_address", () => {
    const out = py<boolean[]>(`${PY_PRELUDE}
print(json.dumps([valid_contact_address(a) for a in data]))`, [...addresses, ...stricterInTs]);
    expect(out.slice(0, addresses.length)).toEqual(addresses.map((a) => isRealAddress(a)));
    // The divergence is real: Python says yes, TS says no.
    expect(out.slice(addresses.length)).toEqual(stricterInTs.map(() => true));
    expect(stricterInTs.map((a) => isRealAddress(a))).toEqual(stricterInTs.map(() => false));
  });

  const contexts: Array<[TemplateKind, TemplateContext]> = [];
  for (const kind of TEMPLATE_KINDS) contexts.push([kind, FULL[kind]]);
  contexts.push(["debt_validation", { collector_name: "O'Brien & Co", reference_id: "R#1?", amount_usd: "0.125" }]);
  contexts.push(["debt_validation", { collector_name: "José", reference_id: "1", amount_usd: "2.675", sender_name: "Ana" }]);
  contexts.push(["debt_validation", { collector_name: "N", reference_id: "1", amount_usd: "1e3" }]);
  contexts.push(["debt_validation", { collector_name: "N", reference_id: "1", amount_usd: "-0.001" }]);
  contexts.push(["debt_validation", { collector_name: "N", reference_id: "1", amount_usd: " 99999999.995 " }]);
  contexts.push(["debt_validation", { collector_name: "N", reference_id: "1", amount_usd: "see statement" }]);
  contexts.push(["debt_validation", { collector_name: "N", reference_id: 7, amount_usd: 1234.5 }]);
  contexts.push(["insurance_quote", { provider_name: "P", renewal_date: "2027-03-01" }]);
  contexts.push(["loan_terms", { provider_name: "P" }]);
  contexts.push(["reminder", { task_name: "Pay \"rent\" & fees", due_date: "2027-01-01", sender_name: "" }]);
  contexts.push(["reminder", { task_name: "x" }]); // missing due_date -> both raise

  it("buildDraft text matches build_draft for every case", () => {
    const cases = contexts.flatMap(([kind, ctx]) =>
      [GOOD, "", "x@example.com"].map((to) => ({ kind, to, ctx })),
    );
    const pyOut = py<Array<{ err: string } | null | { subject: string; body: string; to: string }>>(
      `${PY_PRELUDE}
out = []
for c in data:
    try:
        d = build_draft(c["kind"], c["to"], c["ctx"])
        out.append(None if d is None else {"to": d.to, "subject": d.subject, "body": d.body})
    except TemplateError as e:
        out.append({"err": str(e)})
print(json.dumps(out))`,
      cases,
    );
    const tsOut = cases.map((c) => {
      try {
        const d = buildDraft(c.kind, c.to, c.ctx);
        return d === null ? null : { to: d.to, subject: d.subject, body: d.body };
      } catch (e) {
        return { err: (e as Error).message };
      }
    });
    expect(tsOut).toEqual(pyOut);
    expect(tsOut.filter((x) => x !== null && !("err" in x)).length).toBeGreaterThan(10);
  });

  it("mailto decodes to the same parts with Python's urllib, and matches build_mailto", () => {
    const drafts = contexts
      .map(([kind, ctx]) => {
        try {
          return buildDraft(kind, GOOD, ctx);
        } catch {
          return null;
        }
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
    drafts.push({ kind: "reminder", to: GOOD, subject: "a+b=c; ~x_y.z-!*'()", body: "x\r\ny\rz\n" });
    const urls = drafts.map((d) => mailtoUrl(d));
    const decoded = py<Array<{ scheme: string; to: string; subject: string[]; body: string[]; py: string }>>(
      `${PY_PRELUDE}
out = []
for item in data:
    u = urlsplit(item["url"])
    q = parse_qs(u.query, keep_blank_values=True, strict_parsing=True)
    out.append({"scheme": u.scheme, "to": unquote(u.path), "subject": q["subject"], "body": q["body"],
                "py": build_mailto(item["to"], item["subject"], item["body"])})
print(json.dumps(out))`,
      drafts.map((d, i) => ({ url: urls[i], to: d.to, subject: d.subject, body: d.body })),
    );
    drafts.forEach((d, i) => {
      expect(decoded[i].scheme).toBe("mailto");
      expect(decoded[i].to).toBe(d.to);
      expect(decoded[i].subject).toEqual([d.subject]);
      expect(decoded[i].body).toEqual([d.body.replace(/\r\n|\r|\n/g, "\r\n")]);
      // Python encodes LF as %0A; the TS port sends CRLF (RFC 6068). Otherwise identical.
      expect(urls[i]).toBe(decoded[i].py.replace(/%0D%0A|%0D|%0A/g, "%0D%0A"));
    });
  });

  it("gmail link decodes to the same parts with Python's urllib", () => {
    const d = buildDraft("debt_validation", GOOD, contexts[4][1])!;
    const out = py<Record<string, string[]>>(
      `${PY_PRELUDE}
u = urlsplit(data)
assert (u.scheme, u.netloc, u.path) == ("https", "mail.google.com", "/mail/"), u
print(json.dumps(parse_qs(u.query, keep_blank_values=True, strict_parsing=True)))`,
      gmailComposeUrl(d),
    );
    expect(out).toEqual({ view: ["cm"], fs: ["1"], to: [GOOD], su: [d.subject], body: [d.body] });
  });
});
