import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  canTransition,
  dueSoon,
  SUBMISSION_KINDS,
  SUBMISSION_STATUSES,
  SubmissionError,
  transition,
  TRANSITIONS,
  type Submission,
  type SubmissionStatus,
} from "@/lib/submissions";

const ALLOWED = new Set([
  "draft>ready",
  "ready>submitted",
  "ready>withdrawn",
  "submitted>awaiting",
  "submitted>withdrawn",
  "awaiting>approved",
  "awaiting>denied",
  "awaiting>withdrawn",
  "denied>draft",
]);

const base: Submission = Object.freeze({
  id: "s1",
  kind: "grant",
  title: "Sample community grant",
  status: "draft",
  dueOn: "2027-01-10",
});

describe("kinds and statuses", () => {
  it("lists the six kinds and seven statuses", () => {
    expect([...SUBMISSION_KINDS]).toEqual([
      "grant", "loan_application", "insurance_claim", "credit_dispute", "benefit_application", "other",
    ]);
    expect(SUBMISSION_STATUSES).toHaveLength(7);
  });
});

describe("canTransition", () => {
  it("allows exactly the documented moves (all 49 pairs checked)", () => {
    for (const from of SUBMISSION_STATUSES) {
      for (const to of SUBMISSION_STATUSES) {
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(ALLOWED.has(`${from}>${to}`));
      }
    }
  });

  it("rejects unknown statuses", () => {
    expect(canTransition("draft", "sent" as SubmissionStatus)).toBe(false);
    expect(canTransition("sent" as SubmissionStatus, "ready")).toBe(false);
  });
});

describe("transition", () => {
  it("returns a new object and an event; the input is untouched", () => {
    const { submission, event } = transition(base, "ready", "2026-12-20T09:00:00Z");
    expect(submission).not.toBe(base);
    expect(base.status).toBe("draft");
    expect(submission.status).toBe("ready");
    expect(event).toEqual({ from: "draft", to: "ready", at: "2026-12-20T09:00:00Z" });
    expect(submission.history).toEqual([event]);
    expect(Object.isFrozen(submission)).toBe(true);
  });

  it("recording a submission sets submittedBy 'user' and submittedAt", () => {
    const ready = transition(base, "ready", "2026-12-20").submission;
    const { submission } = transition(ready, "submitted", "2026-12-21T15:30:00-08:00");
    expect(submission.submittedBy).toBe("user");
    expect(submission.submittedAt).toBe("2026-12-21T15:30:00-08:00");
    expect(submission.history?.map((h) => h.to)).toEqual(["ready", "submitted"]);
  });

  it("walks a full denied-then-resubmitted path", () => {
    let s: Submission = base;
    const path: SubmissionStatus[] = ["ready", "submitted", "awaiting", "denied", "draft", "ready", "submitted", "awaiting", "approved"];
    path.forEach((to, i) => {
      s = transition(s, to, `2026-12-${String(i + 1).padStart(2, "0")}`).submission;
      if (to === "draft") {
        expect(s.submittedBy).toBeUndefined();
        expect(s.submittedAt).toBeUndefined();
        expect("submittedBy" in s).toBe(false);
      }
    });
    expect(s.status).toBe("approved");
    expect(s.submittedAt).toBe("2026-12-07");
    expect(s.history).toHaveLength(path.length);
    expect(() => transition(s, "withdrawn", "2026-12-30")).toThrow(SubmissionError);
  });

  it.each([
    ["draft", "submitted"],
    ["draft", "draft"],
    ["approved", "draft"],
    ["withdrawn", "ready"],
    ["awaiting", "submitted"],
  ] as Array<[SubmissionStatus, SubmissionStatus]>)("illegal %s -> %s throws", (from, to) => {
    expect(() => transition({ ...base, status: from }, to, "2026-12-20")).toThrow(/illegal transition/);
  });

  it.each(["", "yesterday", "2026-13-01", "2026-12-20T25:00:00Z", "2026-12-20 09:00"])("bad timestamp %j throws", (at) => {
    expect(() => transition(base, "ready", at)).toThrow(/ISO 8601/);
  });

  it("refuses a record that claims someone other than the user submitted", () => {
    const forged = { ...base, status: "submitted", submittedBy: "app" } as unknown as Submission;
    expect(() => transition(forged, "awaiting", "2026-12-20")).toThrow(/never submits/);
  });

  it("refuses unknown statuses", () => {
    expect(() => transition(base, "sent" as SubmissionStatus, "2026-12-20")).toThrow(/unknown status/);
    expect(() => transition({ ...base, status: "lost" as SubmissionStatus }, "ready", "2026-12-20")).toThrow(/unknown current/);
  });
});

describe("dueSoon", () => {
  const subs: Submission[] = [
    { ...base, id: "a", dueOn: "2026-12-25" },
    { ...base, id: "b", status: "ready", dueOn: "2026-12-20" },
    { ...base, id: "c", dueOn: "2026-12-18" },
    { ...base, id: "d", status: "submitted", dueOn: "2026-12-21" },
    { ...base, id: "e", dueOn: "2026-12-28" },
    { ...base, id: "f", dueOn: undefined },
    { ...base, id: "g", dueOn: "2026-12-27" },
    { ...base, id: "h", status: "awaiting", dueOn: "2026-12-19" },
    { ...base, id: "0", dueOn: "2026-12-25" },
  ];

  it("includes open items due within the window and overdue ones, soonest first", () => {
    const out = dueSoon(subs, "2026-12-20", 7);
    expect(out.map((x) => [x.submission.id, x.daysLeft])).toEqual([
      ["c", -2], ["b", 0], ["0", 5], ["a", 5], ["g", 7],
    ]);
  });

  it("days = 0 gives today and overdue only", () => {
    expect(dueSoon(subs, "2026-12-20", 0).map((x) => x.submission.id)).toEqual(["c", "b"]);
  });

  it("counts calendar days across month ends and leap days", () => {
    const leap = [{ ...base, id: "L", dueOn: "2028-03-01" }];
    expect(dueSoon(leap, "2028-02-28", 2)[0].daysLeft).toBe(2);
    expect(dueSoon(leap, "2028-02-28", 1)).toEqual([]);
  });

  it("rejects bad input", () => {
    expect(() => dueSoon(subs, "2026-02-30", 7)).toThrow(SubmissionError);
    expect(() => dueSoon(subs, "2026-12-20", -1)).toThrow(SubmissionError);
    expect(() => dueSoon(subs, "2026-12-20", 1.5)).toThrow(SubmissionError);
    expect(() => dueSoon([{ ...base, dueOn: "soon" }], "2026-12-20", 7)).toThrow(/dueOn/);
  });
});

// ---------------------------------------------------------------------------
// Second route: Python datetime and an independent reachability check.
// ---------------------------------------------------------------------------

const hasPython = spawnSync("python3", ["-c", "pass"]).status === 0;
if (!hasPython) console.warn("SECOND ROUTE SKIPPED: python3 not available");

function py<T>(script: string, input: unknown): T {
  const r = spawnSync("python3", ["-I", "-B", "-c", script], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, // -I ignores PYTHON* vars; -B writes no bytecode
  });
  if (r.status !== 0) throw new Error(`python failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as T;
}

describe.runIf(hasPython)("second route: Python", () => {
  it("daysLeft equals datetime.date subtraction over 2000 date pairs", () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < 2000; i++) {
      const d = (n: number) => new Date(Date.UTC(1999, 0, 1) + (n % 12000) * 86_400_000).toISOString().slice(0, 10);
      pairs.push([d(next()), d(next())]);
    }
    const pyDays = py<number[]>(
      `import sys, json, datetime
D = datetime.date.fromisoformat
print(json.dumps([(D(due) - D(today)).days for today, due in json.load(sys.stdin)]))`,
      pairs,
    );
    const tsDays = pairs.map(([today, due]) => {
      const r = dueSoon([{ ...base, dueOn: due }], today, 100000);
      return r.length ? r[0].daysLeft : null;
    });
    expect(tsDays).toEqual(pyDays.map((d) => (d <= 100000 ? d : null)));
  });

  it("an independent Python BFS over the allowed-move table agrees with the TS table", () => {
    const out = py<{ reach: string[]; terminal: string[] }>(
      `import sys, json
edges = {}
for pair in json.load(sys.stdin):
    a, b = pair.split(">")
    edges.setdefault(a, []).append(b)
seen, todo = {"draft"}, ["draft"]
while todo:
    for n in edges.get(todo.pop(), []):
        if n not in seen:
            seen.add(n); todo.append(n)
print(json.dumps({"reach": sorted(seen), "terminal": sorted(s for s in seen if not edges.get(s))}))`,
      [...ALLOWED],
    );
    expect(out.reach).toEqual([...SUBMISSION_STATUSES].sort());
    const tsTerminal = SUBMISSION_STATUSES.filter((s) => TRANSITIONS[s].length === 0).sort();
    expect(tsTerminal).toEqual(out.terminal);
    expect(tsTerminal).toEqual(["approved", "withdrawn"]);
  });
});
