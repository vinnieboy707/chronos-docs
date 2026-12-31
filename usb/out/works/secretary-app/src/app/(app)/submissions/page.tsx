"use client";
import { useEffect, useMemo, useState } from "react";
import { useToast, useVault } from "@/components/providers";
import { Badge, EmptyState, HelpTip, Modal, PageHeader, niceDate } from "@/components/ui";
import { DraftEmail } from "@/components/DraftEmail";
import { SUBMISSION_KINDS, TRANSITIONS, type SubmissionKind, type SubmissionStatus } from "@/lib/submissions";
import { formatCents, parseAmount } from "@/lib/money";
import { daysBetween, todayInZone } from "@/lib/loops";
import { supabase } from "@/lib/supabase/client";
import { useRows } from "@/lib/data/useRows";
import type { DocumentRow, SubmissionEventRow, SubmissionRow, SubmissionSecret } from "@/lib/data/types";

const KIND_LABEL: Record<SubmissionKind, string> = {
  grant: "Grant",
  loan_application: "Loan application",
  insurance_claim: "Insurance claim",
  credit_dispute: "Credit dispute",
  benefit_application: "Benefit application",
  other: "Other",
};

const STATUS: Record<SubmissionStatus, { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "brand"; next: string }> = {
  draft: { label: "Gathering", tone: "neutral", next: "Collect the documents and fill the forms." },
  ready: { label: "Ready to submit", tone: "brand", next: "Everything's ready. Open the portal and submit it yourself." },
  submitted: { label: "Submitted", tone: "brand", next: "You submitted it. Watch for a confirmation." },
  awaiting: { label: "Waiting to hear", tone: "warn", next: "Waiting on a decision. Check the portal or your email." },
  approved: { label: "Approved", tone: "ok", next: "Approved. Log any money received in Money." },
  denied: { label: "Denied", tone: "bad", next: "Read why, and reopen it to try again if you can." },
  withdrawn: { label: "Withdrawn", tone: "neutral", next: "Closed." },
};

const ACTION_LABEL: Partial<Record<SubmissionStatus, string>> = {
  ready: "Mark ready",
  submitted: "I submitted it myself",
  awaiting: "Waiting on a decision",
  approved: "Approved",
  denied: "Denied",
  withdrawn: "Withdraw",
  draft: "Reopen",
};

/** Grants, loans, claims and disputes from first draft to decision, with a full timeline. */
export default function SubmissionsPage() {
  const subs = useRows<SubmissionRow>("sec_submissions", "*", { column: "updated_at", ascending: false });
  const [editing, setEditing] = useState<SubmissionRow | "new" | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const today = todayInZone();
  const shown = subs.rows.filter((s) => filter === "all" || !["approved", "withdrawn", "denied"].includes(s.status));

  return (
    <div>
      <PageHeader
        title="Submissions"
        purpose="Track every grant, loan application, insurance claim and credit dispute from first draft to decision. Deadlines go on your calendar."
        help="Each item moves through steps: Gathering, Ready, Submitted, Waiting, then Approved or Denied. Secretary never submits for you: when you mark something Submitted, you're recording that you sent it yourself."
        actions={<button className="btn-primary" onClick={() => setEditing("new")}>Add one</button>}
      />
      <div className="mb-4 flex gap-2">
        {(["open", "all"] as const).map((f) => (
          <button key={f} className={`chip px-3 py-1.5 ${filter === f ? "bg-brand text-white" : "border border-line bg-card"}`} onClick={() => setFilter(f)}>
            {f === "open" ? "In progress" : "Everything"}
          </button>
        ))}
      </div>
      {!subs.loading && shown.length === 0 ? (
        <EmptyState title="Nothing tracked yet" text="Add a grant you're applying for, a loan you're comparing, a claim or a dispute. You'll get deadline reminders and a record of every step." action={<button className="btn-primary" onClick={() => setEditing("new")}>Add the first one</button>} />
      ) : (
        <ul className="space-y-3">
          {shown.map((s) => {
            const left = s.due_on ? daysBetween(today, s.due_on) : null;
            return (
              <li key={s.id}>
                <button className="card w-full p-4 text-left transition hover:border-brand" onClick={() => setEditing(s)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                    <Badge>{KIND_LABEL[s.kind]}</Badge>
                    {left !== null && ["draft", "ready"].includes(s.status) && (
                      <Badge tone={left < 0 ? "bad" : left <= 7 ? "warn" : "neutral"}>{left < 0 ? `Due date passed ${niceDate(s.due_on)}` : left === 0 ? "Due today" : `Due ${niceDate(s.due_on)}`}</Badge>
                    )}
                  </div>
                  <p className="mt-2 font-semibold">{s.title}</p>
                  <p className="text-sm text-muted">{s.organization ?? ""}</p>
                  <p className="mt-1 text-sm text-ink-soft">{STATUS[s.status].next}</p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <Editor sub={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { await subs.reload(); }} />}
    </div>
  );
}

function Editor({ sub, onClose, onSaved }: { sub: SubmissionRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const vault = useVault();
  const toast = useToast();
  const [kind, setKind] = useState<SubmissionKind>(sub?.kind ?? "grant");
  const [title, setTitle] = useState(sub?.title ?? "");
  const [org, setOrg] = useState(sub?.organization ?? "");
  const [due, setDue] = useState(sub?.due_on ?? "");
  const [portal, setPortal] = useState(sub?.portal_url ?? "");
  const [secret, setSecret] = useState<SubmissionSecret>({});
  const [amount, setAmount] = useState("");
  const [events, setEvents] = useState<SubmissionEventRow[]>([]);
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const status = sub?.status ?? "draft";

  useEffect(() => {
    if (!sub) return;
    void supabase().from("sec_submission_events").select("*").eq("submission_id", sub.id).order("at").then(({ data }) => setEvents((data ?? []) as SubmissionEventRow[]));
    void supabase().from("sec_documents").select("*").eq("submission_id", sub.id).then(({ data }) => setDocs((data ?? []) as DocumentRow[]));
    if (sub.enc && vault.status === "unlocked") {
      void vault.open<SubmissionSecret>(`sec_submissions:${sub.id}`, sub.enc).then((s) => {
        setSecret(s);
        if (s.amountRequestedCents) setAmount((s.amountRequestedCents / 100).toFixed(2));
      }).catch(() => {});
    }
  }, [sub, vault]);

  const portalOk = portal === "" || /^https:\/\/[^\s]+$/.test(portal);
  let cents: number | undefined;
  let amountProblem = false;
  try {
    cents = amount ? parseAmount(amount) : undefined;
  } catch {
    amountProblem = true;
  }

  async function save(nextStatus?: SubmissionStatus, extra: Partial<SubmissionRow> = {}) {
    if (!title.trim()) return toast("Give it a name first.", "bad");
    if (!portalOk) return toast("The portal link must start with https://", "bad");
    setBusy(true);
    try {
      const id = sub?.id ?? crypto.randomUUID();
      let enc = sub?.enc ?? null;
      const wantsSecret = Boolean(cents || secret.reference || secret.notes);
      if (vault.status === "unlocked" && (wantsSecret || sub?.enc)) {
        enc = await vault.seal(`sec_submissions:${id}`, { ...secret, amountRequestedCents: cents } satisfies SubmissionSecret);
      } else if (wantsSecret) {
        throw new Error("Unlock your vault to save the amount, reference or notes.");
      }
      const row = { id, kind, title: title.trim(), organization: org.trim() || null, due_on: due || null, portal_url: portal || null, enc, status: nextStatus ?? status, ...extra };
      const { error } = sub ? await supabase().from("sec_submissions").update(row).eq("id", sub.id) : await supabase().from("sec_submissions").insert(row);
      if (error) throw new Error("Couldn't save.");
      toast(nextStatus ? `Moved to ${STATUS[nextStatus].label}` : "Saved", "ok");
      await onSaved();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", "bad");
    } finally {
      setBusy(false);
    }
  }

  const nextSteps = useMemo(() => (sub ? TRANSITIONS[status] : []), [sub, status]);

  return (
    <Modal open onClose={onClose} title={sub ? sub.title : "Track a new submission"}>
      {sub && (
        <div className="mb-4 rounded-xl bg-paper p-3 text-sm">
          <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
          <p className="mt-2">{STATUS[status].next}</p>
          {portal && status === "ready" && (
            <a className="btn-primary mt-3" href={portal} target="_blank" rel="noreferrer">Open the portal to submit</a>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="sk">Kind</label>
          <select id="sk" className="input" value={kind} onChange={(e) => setKind(e.target.value as SubmissionKind)}>
            {SUBMISSION_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sd">Deadline (optional)</label>
          <input id="sd" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="st">Name</label>
          <input id="st" className="input" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder="Small business relief grant" />
        </div>
        <div>
          <label className="label" htmlFor="so">Organization</label>
          <input id="so" className="input" value={org} maxLength={160} onChange={(e) => setOrg(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sp">
            Portal link
            <HelpTip title="Portal link">The web page where you apply or check status. When it&apos;s Ready, a button takes you straight there to submit it yourself.</HelpTip>
          </label>
          <input id="sp" className="input" value={portal} onChange={(e) => setPortal(e.target.value.trim())} placeholder="https://" />
        </div>
      </div>
      <fieldset className="mt-4 rounded-xl border border-line p-3">
        <legend className="px-1 text-sm font-semibold">Private details {vault.status !== "unlocked" && "(unlock your vault to edit)"}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="sa">Amount requested</label>
            <input id="sa" className="input" inputMode="decimal" disabled={vault.status !== "unlocked"} value={amount} onChange={(e) => setAmount(e.target.value)} />
            {amountProblem && amount && <p className="mt-1 text-xs text-warn">Type an amount like 5000 or 5,000.00</p>}
            {cents ? <p className="mt-1 text-xs text-muted">{formatCents(cents)}</p> : null}
          </div>
          <div>
            <label className="label" htmlFor="sr">Reference or application number</label>
            <input id="sr" className="input" disabled={vault.status !== "unlocked"} value={secret.reference ?? ""} onChange={(e) => setSecret((s) => ({ ...s, reference: e.target.value }))} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="sn">Notes</label>
            <textarea id="sn" className="input min-h-20" disabled={vault.status !== "unlocked"} value={secret.notes ?? ""} onChange={(e) => setSecret((s) => ({ ...s, notes: e.target.value }))} />
          </div>
        </div>
      </fieldset>
      {sub && docs.length > 0 && (
        <div className="mt-4">
          <p className="label">Attached documents</p>
          <p className="text-sm text-ink-soft">{docs.length} encrypted file{docs.length > 1 ? "s" : ""}. Open Documents to download them.</p>
        </div>
      )}
      {sub && events.length > 0 && (
        <div className="mt-4">
          <p className="label">Timeline</p>
          <ol className="space-y-1 border-l-2 border-line pl-3 text-sm">
            {events.map((e) => (
              <li key={e.id}>
                <span className="text-muted">{new Date(e.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span> · {e.from_status ? `${STATUS[e.from_status as SubmissionStatus]?.label ?? e.from_status} → ` : "Created as "}
                {STATUS[e.to_status as SubmissionStatus]?.label ?? e.to_status}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {nextSteps.map((to) => (
            <button
              key={to}
              className={to === "submitted" ? "btn-primary" : "btn-ghost"}
              disabled={busy}
              onClick={() => (to === "submitted" ? setConfirmSubmit(true) : save(to, to === "approved" || to === "denied" ? { decision_on: todayInZone() } : {}))}
            >
              {ACTION_LABEL[to] ?? to}
            </button>
          ))}
          <button className="btn-ghost" onClick={() => setDrafting(true)}>✉️ Email</button>
        </div>
        <div className="flex gap-2">
          {sub && (
            <button
              className="btn-danger"
              onClick={async () => {
                if (!confirm("Delete this and its timeline? Attached documents stay in Documents.")) return;
                await supabase().from("sec_submissions").delete().eq("id", sub.id);
                await onSaved();
                onClose();
              }}
            >
              Delete
            </button>
          )}
          <button className="btn-primary" disabled={busy} onClick={() => save()}>Save</button>
        </div>
      </div>
      {confirmSubmit && (
        <div className="mt-4 rounded-xl border border-brand bg-brand-soft p-4 text-sm">
          <p className="font-semibold">Did you submit this yourself?</p>
          <p className="mt-1 text-ink-soft">This only records that you sent it, today. The app doesn&apos;t send anything.</p>
          <div className="mt-3 flex gap-2">
            <button className="btn-primary" onClick={() => save("submitted", { submitted_on: todayInZone() })}>Yes, I submitted it</button>
            <button className="btn-ghost" onClick={() => setConfirmSubmit(false)}>Not yet</button>
          </div>
        </div>
      )}
      {drafting && (
        <DraftEmail
          open
          onClose={() => setDrafting(false)}
          initialKind={kind === "loan_application" ? "loan_terms" : kind === "credit_dispute" ? "debt_validation" : "reminder"}
          initialFacts={{ provider_name: org, task_name: title, due_date: due, reference_id: secret.reference ?? "" }}
        />
      )}
    </Modal>
  );
}
