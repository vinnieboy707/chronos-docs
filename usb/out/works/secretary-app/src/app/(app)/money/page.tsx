"use client";
import { useEffect, useMemo, useState } from "react";
import { useToast, useVault } from "@/components/providers";
import { Badge, EmptyState, HelpTip, Modal, PageHeader, Stat, VaultGate, niceDate } from "@/components/ui";
import { AmountError, ENTRY_KINDS, formatCents, parseAmount, summarize, toCsv, type EntryKind, type LedgerEntry } from "@/lib/money";
import { todayInZone } from "@/lib/loops";
import { supabase } from "@/lib/supabase/client";
import { useRows } from "@/lib/data/useRows";
import { downloadBytes } from "@/lib/data/documents";
import type { LedgerRow, LedgerSecret, LoopRow, SubmissionRow } from "@/lib/data/types";

const KIND_LABEL: Record<EntryKind, string> = {
  income: "Income",
  expense: "Expense",
  saving: "Money kept (a saving)",
  refund: "Refund",
  grant_award: "Grant or award",
  fee: "Fee",
};

/** Private ledger: every amount, counterparty and note is encrypted before it's saved. */
export default function MoneyPage() {
  return (
    <div>
      <PageHeader
        title="Money"
        purpose="Track what your loops save and earn: money kept, income, refunds, grants awarded, expenses and fees, all in one private ledger."
        help="Amounts, names and notes are encrypted on this device, so totals are worked out here after you unlock. A saving is money you kept, like a bill you avoided by cancelling a trial in time."
      />
      <VaultGate reason="Your money figures are encrypted, so unlock to see them.">
        <Ledger />
      </VaultGate>
    </div>
  );
}

function Ledger() {
  const vault = useVault();
  const toast = useToast();
  const rows = useRows<LedgerRow>("sec_ledger", "*", { column: "occurred_on", ascending: false });
  const loops = useRows<LoopRow>("sec_loops", "id,name");
  const subs = useRows<SubmissionRow>("sec_submissions", "id,title");
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [adding, setAdding] = useState(false);
  const [range, setRange] = useState<"month" | "year" | "all">("month");
  const today = todayInZone();

  useEffect(() => {
    void (async () => {
      const out: LedgerEntry[] = [];
      for (const r of rows.rows) {
        try {
          const s = await vault.open<LedgerSecret>(`sec_ledger:${r.id}`, r.enc);
          out.push({ id: r.id, occurredOn: r.occurred_on, kind: r.kind, category: r.category, amountCents: s.amountCents, counterparty: s.counterparty, memo: s.memo, loopId: r.loop_id ?? undefined, submissionId: r.submission_id ?? undefined });
        } catch {
          /* skip rows that don't decrypt */
        }
      }
      setEntries(out);
    })();
  }, [rows.rows, vault]);

  const from = range === "month" ? `${today.slice(0, 7)}-01` : range === "year" ? `${today.slice(0, 4)}-01-01` : undefined;
  const sum = useMemo(() => summarize(entries, from ? { from } : {}), [entries, from]);
  const shown = entries.filter((e) => !from || e.occurredOn >= from);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {(["month", "year", "all"] as const).map((r) => (
          <button key={r} className={`chip px-3 py-1.5 ${range === r ? "bg-brand text-white" : "border border-line bg-card"}`} onClick={() => setRange(r)}>
            {r === "month" ? "This month" : r === "year" ? "This year" : "All time"}
          </button>
        ))}
        <span className="ml-auto flex gap-2">
          <button
            className="btn-ghost"
            disabled={entries.length === 0}
            onClick={() => downloadBytes(new TextEncoder().encode(toCsv(entries)) as Uint8Array<ArrayBuffer>, `secretary-ledger-${today}.csv`, "text/csv")}
          >
            Export CSV
          </button>
          <button className="btn-primary" onClick={() => setAdding(true)}>Add an entry</button>
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Money kept" value={formatCents(sum.moneyKeptCents)} hint="Savings from loops" />
        <Stat label="Net cash flow" value={formatCents(sum.netCashflowCents)} hint="In (income, refunds, awards) minus out" />
        <Stat label="Grants and awards" value={formatCents(sum.byKind.grant_award)} />
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No entries yet" text="Log a saving, a bill, income or a grant award. Link it to a loop or application to see what's paying off." action={<button className="btn-primary" onClick={() => setAdding(true)}>Add the first one</button>} />
      ) : (
        <ul className="space-y-2">
          {shown.map((e) => (
            <li key={e.id} className="card flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <p className="font-semibold">{e.counterparty || KIND_LABEL[e.kind]}</p>
                <p className="text-xs text-muted">
                  {niceDate(e.occurredOn)} · {e.category}
                  {e.memo ? ` · ${e.memo}` : ""}
                  {e.loopId ? ` · ${loops.rows.find((l) => l.id === e.loopId)?.name ?? "loop"}` : ""}
                  {e.submissionId ? ` · ${subs.rows.find((s) => s.id === e.submissionId)?.title ?? "application"}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={["income", "refund", "grant_award", "saving"].includes(e.kind) ? "ok" : "bad"}>{KIND_LABEL[e.kind]}</Badge>
                <span className="font-mono font-semibold">{["expense", "fee"].includes(e.kind) ? "−" : "+"}{formatCents(e.amountCents)}</span>
                <button
                  className="btn-ghost px-2 py-1 text-xs"
                  aria-label="Delete entry"
                  onClick={async () => {
                    if (!confirm("Delete this entry?")) return;
                    const { error } = await supabase().from("sec_ledger").delete().eq("id", e.id);
                    if (error) toast("Couldn't delete.", "bad");
                    await rows.reload();
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <AddEntry
          loops={loops.rows}
          subs={subs.rows}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            await rows.reload();
          }}
        />
      )}
    </div>
  );
}

function AddEntry({ loops, subs, onClose, onSaved }: { loops: LoopRow[]; subs: SubmissionRow[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const vault = useVault();
  const toast = useToast();
  const [kind, setKind] = useState<EntryKind>("saving");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayInZone());
  const [category, setCategory] = useState("general");
  const [counterparty, setCounterparty] = useState("");
  const [memo, setMemo] = useState("");
  const [loopId, setLoopId] = useState("");
  const [subId, setSubId] = useState("");
  const [busy, setBusy] = useState(false);
  let cents: number | null = null;
  let problem: string | null = null;
  try {
    cents = amount ? parseAmount(amount) : null;
  } catch (e) {
    problem = e instanceof AmountError ? "Type an amount like 45 or 1,234.56" : "That amount doesn't look right.";
  }

  return (
    <Modal open onClose={onClose} title="Add a money entry">
      <label className="label" htmlFor="mk">What kind?</label>
      <select id="mk" className="input" value={kind} onChange={(e) => setKind(e.target.value as EntryKind)}>
        {ENTRY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </select>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="ma">Amount (USD)</label>
          <input id="ma" inputMode="decimal" className="input" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="45.00" />
          {problem && <p className="mt-1 text-xs text-warn">{problem}</p>}
        </div>
        <div>
          <label className="label" htmlFor="md">Date</label>
          <input id="md" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="mc">Who with (optional)</label>
          <input id="mc" className="input" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder="Insurer, store, agency…" />
        </div>
        <div>
          <label className="label" htmlFor="mcat">
            Category
            <HelpTip title="Category">A word you choose, like insurance, phone or groceries. It isn&apos;t encrypted, so keep names and numbers out of it.</HelpTip>
          </label>
          <input id="mcat" className="input" maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} />
        </div>
      </div>
      <label className="label mt-3" htmlFor="mm">Note (optional)</label>
      <input id="mm" className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="ml">From a loop (optional)</label>
          <select id="ml" className="input" value={loopId} onChange={(e) => setLoopId(e.target.value)}>
            <option value="">None</option>
            {loops.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="ms">For an application (optional)</label>
          <select id="ms" className="input" value={subId} onChange={(e) => setSubId(e.target.value)}>
            <option value="">None</option>
            {subs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </div>
      </div>
      <div className="mt-5 flex justify-end">
        <button
          className="btn-primary"
          disabled={busy || cents === null || cents <= 0}
          onClick={async () => {
            if (cents === null) return;
            setBusy(true);
            try {
              const id = crypto.randomUUID();
              const enc = await vault.seal(`sec_ledger:${id}`, { amountCents: cents, counterparty: counterparty.trim() || undefined, memo: memo.trim() || undefined } satisfies LedgerSecret);
              const { error } = await supabase().from("sec_ledger").insert({ id, occurred_on: date, kind, category: category.trim() || "general", loop_id: loopId || null, submission_id: subId || null, enc });
              if (error) throw new Error("Couldn't save the entry.");
              toast("Saved, encrypted", "ok");
              await onSaved();
            } catch (e) {
              toast(e instanceof Error ? e.message : "Couldn't save.", "bad");
            } finally {
              setBusy(false);
            }
          }}
        >
          Save entry
        </button>
      </div>
    </Modal>
  );
}
