"use client";
import { useMemo, useState } from "react";
import { CopyButton, HelpTip, Modal } from "./ui";
import { TemplateError, buildDraft, gmailComposeUrl, isRealAddress, mailtoUrl, type TemplateKind } from "@/lib/email";

const KINDS: Record<TemplateKind, { label: string; facts: Array<{ key: string; label: string; required: boolean; placeholder?: string }> }> = {
  reminder: {
    label: "Simple reminder",
    facts: [
      { key: "task_name", label: "What it's about", required: true },
      { key: "due_date", label: "Due date", required: true, placeholder: "2027-01-15" },
    ],
  },
  insurance_quote: {
    label: "Ask an insurer for a quote",
    facts: [
      { key: "provider_name", label: "Insurer name", required: true },
      { key: "renewal_date", label: "Coverage should start on", required: true, placeholder: "2027-02-01" },
      { key: "asset_name", label: "Vehicle (optional)", required: false, placeholder: "2004 Buick LeSabre" },
    ],
  },
  loan_terms: {
    label: "Ask a lender for full loan terms",
    facts: [
      { key: "provider_name", label: "Lender name", required: true },
      { key: "reference_id", label: "Application number (optional)", required: false },
    ],
  },
  debt_validation: {
    label: "Debt validation request (FDCPA)",
    facts: [
      { key: "collector_name", label: "Collection agency", required: true },
      { key: "reference_id", label: "Their reference number", required: true },
      { key: "amount_usd", label: "Amount they claim", required: true, placeholder: "1234.56" },
      { key: "original_creditor", label: "Original creditor (optional)", required: false },
    ],
  },
};

/**
 * Prepares an email for the user to read and send from their own mail app.
 * No draft is offered without a real address (fail closed); the app never sends.
 */
export function DraftEmail({
  open,
  onClose,
  initialKind = "reminder",
  initialTo = "",
  initialFacts = {},
  senderName = "",
}: {
  open: boolean;
  onClose: () => void;
  initialKind?: TemplateKind;
  initialTo?: string;
  initialFacts?: Record<string, string>;
  senderName?: string;
}) {
  const [kind, setKind] = useState<TemplateKind>(initialKind);
  const [to, setTo] = useState(initialTo);
  const [facts, setFacts] = useState<Record<string, string>>({ ...initialFacts, sender_name: senderName });

  const result = useMemo(() => {
    try {
      const d = buildDraft(kind, to.trim(), facts);
      return d ? { draft: d } : { problem: "Add the real email address you want this to go to. Drafts are never made for blank or made-up addresses." };
    } catch (e) {
      if (e instanceof TemplateError) {
        const missing = /missing facts for template: (.+)/.exec(e.message)?.[1];
        return { problem: missing ? `Fill in: ${missing.split(", ").map((k) => KINDS[kind].facts.find((f) => f.key === k)?.label ?? k).join(", ")}` : "Remove line breaks from the fields." };
      }
      return { problem: "Something's off with these details." };
    }
  }, [kind, to, facts]);

  return (
    <Modal open={open} onClose={onClose} title="Prepare an email">
      <p className="text-sm text-ink-soft">
        The app writes the email; you read it and press Send in Gmail or your mail app.
        <HelpTip title="Why doesn't it send for me?">So nothing ever goes out in your name without you seeing it first. That keeps you in control and legally protected.</HelpTip>
      </p>
      <label className="label mt-4" htmlFor="dk">Type of email</label>
      <select id="dk" className="input" value={kind} onChange={(e) => setKind(e.target.value as TemplateKind)}>
        {Object.entries(KINDS).map(([k, v]) => (
          <option key={k} value={k}>{v.label}</option>
        ))}
      </select>
      <label className="label mt-3" htmlFor="dto">Send to (email address)</label>
      <input id="dto" type="email" className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="quotes@your-insurer.com" />
      {to && !isRealAddress(to.trim()) && <p className="mt-1 text-xs text-warn">That doesn&apos;t look like a real address yet.</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {KINDS[kind].facts.map((f) => (
          <div key={f.key}>
            <label className="label" htmlFor={`f-${f.key}`}>{f.label}</label>
            <input id={`f-${f.key}`} className="input" placeholder={f.placeholder} value={facts[f.key] ?? ""} onChange={(e) => setFacts((x) => ({ ...x, [f.key]: e.target.value }))} />
          </div>
        ))}
        <div>
          <label className="label" htmlFor="f-sender">Your name for the sign-off</label>
          <input id="f-sender" className="input" value={facts.sender_name ?? ""} onChange={(e) => setFacts((x) => ({ ...x, sender_name: e.target.value }))} />
        </div>
      </div>
      {"draft" in result && result.draft ? (
        <div className="mt-4">
          <div className="rounded-xl border border-line bg-paper p-3 text-sm">
            <p><span className="text-muted">To:</span> {result.draft.to}</p>
            <p><span className="text-muted">Subject:</span> {result.draft.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap font-sans">{result.draft.body}</pre>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="btn-primary" href={gmailComposeUrl(result.draft)} target="_blank" rel="noreferrer">Open in Gmail</a>
            <a className="btn-ghost" href={mailtoUrl(result.draft)}>Open in my mail app</a>
            <CopyButton value={`Subject: ${result.draft.subject}\n\n${result.draft.body}`} label="Copy text" />
          </div>
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-warn-soft p-3 text-sm text-warn">{"problem" in result ? result.problem : ""}</p>
      )}
    </Modal>
  );
}
