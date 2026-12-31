"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { Badge, HelpTip, PageHeader, VaultGate } from "@/components/ui";
import {
  DocfillError,
  availableKeys,
  buildValues,
  fillDocx,
  fillPdf,
  findPlaceholders,
  formSignature,
  inspectPdf,
  labelFor,
  planCounts,
  preparePlan,
  rememberMap,
  resolveValues,
  setRow,
  skipRow,
  acceptRow,
  type FillPlan,
  type FormField,
} from "@/lib/docfill";
import { supabase } from "@/lib/supabase/client";
import { downloadBytes, saveDocument } from "@/lib/data/documents";

type Loaded = { name: string; kind: "pdf" | "docx"; bytes: Uint8Array<ArrayBuffer>; fields: FormField[] | string[]; signature: string };

/** Upload a PDF or Word form, review every field, download a filled copy. Nothing leaves the browser unless you save it. */
export default function FillPage() {
  return (
    <div>
      <PageHeader
        title="Fill a form"
        purpose="Upload a PDF or Word form. The app fills in your saved details, you check every field, then download the filled copy."
        help={
          <>
            Works with fillable PDFs (most government, bank and insurance forms) and Word files that use placeholders like {"{{full_name}}"}. The file is read and filled inside this browser; it&apos;s only uploaded if you choose to save it, and then it&apos;s encrypted first. The app never signs or submits anything.
          </>
        }
      />
      <VaultGate reason="Form filling uses the details in your vault, so unlock it first.">
        <Filler />
      </VaultGate>
    </div>
  );
}

function Filler() {
  const vault = useVault();
  const { user } = useSession();
  const toast = useToast();
  const [vaultData, setVaultData] = useState<Record<string, string> | null>(null);
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const { data } = await supabase().from("sec_vault").select("enc").maybeSingle();
      setVaultData(data ? await vault.open<Record<string, string>>(`sec_vault:${user.id}`, data.enc) : {});
    })();
  }, [user, vault]);

  const values = useMemo(() => (vaultData ? resolveValues(vaultData, new Date()) : {}), [vaultData]);
  const keys = useMemo(() => (vaultData ? availableKeys(vaultData, new Date()) : []), [vaultData]);

  const onFile = useCallback(
    async (file: File) => {
      setError(null);
      setPlan(null);
      setDoc(null);
      setConfirmed(false);
      if (file.size > 25 * 1024 * 1024) return setError("That file is over 25 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      const isDocx = /\.docx$/i.test(file.name) || file.type.includes("wordprocessingml");
      try {
        if (isPdf) {
          const fields = await inspectPdf(bytes);
          const signature = await formSignature(fields.map((f) => f.name));
          const saved = loadMap(signature);
          setDoc({ name: file.name, kind: "pdf", bytes, fields, signature });
          setPlan(preparePlan("pdf", fields, values, { savedMap: saved ?? undefined }));
        } else if (isDocx) {
          const names = await findPlaceholders(bytes);
          if (names.length === 0) return setError("This Word file has no {{placeholders}}. Type {{full_name}}, {{street_address}} and so on where your details should go, save, and upload it again.");
          const signature = await formSignature(names);
          setDoc({ name: file.name, kind: "docx", bytes, fields: names, signature });
          setPlan(preparePlan("docx", names, values, { savedMap: loadMap(signature) ?? undefined }));
        } else {
          setError("Choose a PDF or a Word (.docx) file. Older .doc files: open in Word and Save As .docx first.");
        }
      } catch (e) {
        setError(e instanceof DocfillError ? e.message : "This file couldn't be read.");
      }
    },
    [values],
  );

  if (!vaultData) return <div className="card animate-pulse p-8 text-center text-muted">Loading your details…</div>;

  const counts = plan ? planCounts(plan) : null;

  async function produce(save: boolean) {
    if (!doc || !plan || !user || !vault.key) return;
    setBusy(true);
    try {
      const vals = buildValues(plan, values);
      let out: Uint8Array<ArrayBuffer>;
      let missing: string[] = [];
      if (doc.kind === "pdf") out = new Uint8Array(await fillPdf(doc.bytes, vals, { flatten: true }));
      else {
        const r = await fillDocx(doc.bytes, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, String(v)])));
        out = new Uint8Array(r.bytes);
        missing = r.unknown;
      }
      saveMap(doc.signature, rememberMap(plan));
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
      const outName = doc.name.replace(/(\.[^.]+)$/, `-filled-${stamp}$1`);
      const mime = doc.kind === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      downloadBytes(out, outName, mime);
      if (save) {
        await saveDocument(vault.key, user.id, vault.seal, out, { name: outName, mime }, "filled_form");
        toast("Downloaded, and saved encrypted in Documents", "ok");
      } else toast("Filled copy downloaded", "ok");
      if (missing.length) toast(`Left as-is (no saved detail): ${missing.join(", ")}`, "info");
    } catch (e) {
      toast(e instanceof DocfillError ? e.message : e instanceof Error ? e.message : "Couldn't fill it.", "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {keys.length === 0 && (
        <p className="card p-4 text-sm text-warn">
          Your vault is empty, so nothing can be filled yet. <Link className="text-brand underline" href="/vault">Add your details</Link> first.
        </p>
      )}
      <label className="card flex cursor-pointer flex-col items-center gap-2 border-2 border-dashed p-8 text-center hover:border-brand">
        <span className="text-3xl" aria-hidden>📄</span>
        <span className="font-semibold">{doc ? `Loaded: ${doc.name}` : "Choose a PDF or Word form"}</span>
        <span className="muted">Tap to pick a file from your phone or computer. It stays on this device.</span>
        <input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
      </label>
      {error && <p className="rounded-xl bg-bad-soft p-3 text-sm text-bad">{error}</p>}

      {plan && doc && counts && (
        <>
          <div className="card flex flex-wrap items-center gap-2 p-4 text-sm">
            <Badge tone="ok">{counts.matched} ready</Badge>
            <Badge tone="warn">{counts.needs_review} to check</Badge>
            <Badge>{counts.unmatched} blank</Badge>
            <Badge>{counts.skipped} skipped</Badge>
            <span className="ml-auto flex gap-2">
              <button
                className="btn-ghost px-3 py-1.5 text-xs"
                onClick={() => {
                  let p = plan;
                  for (const r of plan.rows) if (r.status === "needs_review" && r.candidate && !r.sensitive) p = acceptRow(p, r.field, values);
                  setPlan(p);
                }}
              >
                Accept all suggestions
              </button>
            </span>
          </div>
          <div className="space-y-2">
            {plan.rows.map((r) => (
              <div key={r.field} className={`card grid gap-2 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-center ${r.status === "needs_review" ? "border-warn" : ""}`}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold" title={r.field}>{r.label}</p>
                  <p className="truncate text-xs text-muted">{r.status === "needs_review" ? `Maybe: ${r.candidate ? labelFor(r.candidate) : "?"}` : r.reason}</p>
                </div>
                <select
                  className="input py-2"
                  aria-label={`Value for ${r.label}`}
                  value={r.status === "skipped" ? "__skip" : r.literal !== null ? "__typed" : r.proposedKey ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    try {
                      if (v === "__skip") setPlan(skipRow(plan, r.field));
                      else if (v === "__typed") {
                        const typed = r.kind === "checkbox" ? true : prompt(`Type the value for "${r.label}"`) ?? "";
                        if (typed !== "") setPlan(setRow(plan, r.field, typed, values, { literal: true }));
                      } else if (v) setPlan(setRow(plan, r.field, v, values));
                    } catch (err) {
                      toast(err instanceof Error ? err.message : "That value doesn't fit.", "bad");
                    }
                  }}
                >
                  <option value="">Leave blank</option>
                  {keys.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
                  <option value="__typed">{r.kind === "checkbox" ? "Tick this box" : "Type something else…"}</option>
                  <option value="__skip">Skip this field</option>
                </select>
                <p className="truncate font-mono text-xs text-ink-soft sm:w-40" title={r.sensitive ? "Hidden" : r.displayValue}>{r.displayValue || "—"}</p>
              </div>
            ))}
          </div>
          <div className="card space-y-3 p-4">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>I&apos;ve checked every field above. I know I still need to read the filled form, sign it myself and submit it myself.</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" disabled={!confirmed || busy} onClick={() => produce(false)}>{busy ? "Filling…" : "Download filled copy"}</button>
              <button className="btn-ghost" disabled={!confirmed || busy} onClick={() => produce(true)}>Download and save encrypted</button>
              <HelpTip title="What gets saved?">The original stays on your device untouched. The filled copy downloads to your device. If you also save it, it&apos;s encrypted here first and stored in Documents. The app remembers which box got which detail for this form (never the details themselves), so next time it&apos;s instant.</HelpTip>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function loadMap(sig: string): Record<string, string | null> | null {
  try {
    const raw = localStorage.getItem(`fillmap:${sig}`);
    return raw ? (JSON.parse(raw) as Record<string, string | null>) : null;
  } catch {
    return null;
  }
}

function saveMap(sig: string, map: Record<string, string | null>): void {
  try {
    localStorage.setItem(`fillmap:${sig}`, JSON.stringify(map));
  } catch {
    /* storage full or blocked: maps are a convenience only */
  }
}
