"use client";
import { useEffect, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { Badge, EmptyState, PageHeader, VaultGate, niceDate } from "@/components/ui";
import { useRows } from "@/lib/data/useRows";
import { MAX_DOC_BYTES, deleteDocument, downloadBytes, loadDocument, saveDocument } from "@/lib/data/documents";
import type { DocumentRow, DocumentSecret, SubmissionRow } from "@/lib/data/types";

const TYPES: Record<string, string> = {
  id: "ID", income: "Proof of income", bank: "Bank statement", tax: "Tax", insurance: "Insurance", vehicle: "Vehicle", housing: "Housing",
  business: "Business", form: "Blank form", filled_form: "Filled form", letter: "Letter", receipt: "Receipt", other: "Other",
};

/** Encrypted file cabinet: files are locked in the browser before upload. */
export default function DocumentsPage() {
  return (
    <div>
      <PageHeader
        title="Documents"
        purpose="Keep the papers your applications need (IDs, pay stubs, statements, filled forms) in one encrypted cabinet, ready to attach."
        help="Each file is encrypted on this device before it's uploaded, so the storage only holds scrambled bytes. Downloading decrypts it here. Up to 25 MB per file."
      />
      <VaultGate reason="Your files are encrypted, so unlock to add or open them.">
        <Cabinet />
      </VaultGate>
    </div>
  );
}

function Cabinet() {
  const vault = useVault();
  const { user } = useSession();
  const toast = useToast();
  const rows = useRows<DocumentRow>("sec_documents", "*", { column: "created_at", ascending: false });
  const subs = useRows<SubmissionRow>("sec_submissions", "id,title,status");
  const [meta, setMeta] = useState<Record<string, DocumentSecret>>({});
  const [docType, setDocType] = useState("other");
  const [subId, setSubId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const out: Record<string, DocumentSecret> = {};
      for (const r of rows.rows) {
        try {
          out[r.id] = await vault.open<DocumentSecret>(`sec_documents:${r.id}`, r.enc);
        } catch {
          out[r.id] = { name: "(can't decrypt)", mime: "application/octet-stream" };
        }
      }
      setMeta(out);
    })();
  }, [rows.rows, vault]);

  async function upload(files: FileList) {
    if (!user || !vault.key) return;
    setBusy(true);
    let ok = 0;
    for (const f of Array.from(files)) {
      try {
        if (f.size > MAX_DOC_BYTES - 64) throw new Error(`${f.name} is over 25 MB.`);
        await saveDocument(vault.key, user.id, vault.seal, new Uint8Array(await f.arrayBuffer()), { name: f.name, mime: f.type || "application/octet-stream" }, docType, subId || null);
        ok++;
      } catch (e) {
        toast(e instanceof Error ? e.message : `Couldn't add ${f.name}.`, "bad");
      }
    }
    setBusy(false);
    if (ok) toast(`${ok} file${ok > 1 ? "s" : ""} encrypted and saved`, "ok");
    await rows.reload();
  }

  return (
    <div className="space-y-5">
      <div className="card p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="dt">What is it?</label>
            <select id="dt" className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>
              {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="ds">For an application (optional)</label>
            <select id="ds" className="input" value={subId} onChange={(e) => setSubId(e.target.value)}>
              <option value="">None</option>
              {subs.rows.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </div>
          <label className="btn-primary cursor-pointer self-end">
            {busy ? "Encrypting…" : "Add files"}
            <input type="file" multiple className="sr-only" disabled={busy} onChange={(e) => e.target.files && void upload(e.target.files)} />
          </label>
        </div>
      </div>

      {!rows.loading && rows.rows.length === 0 ? (
        <EmptyState title="No documents yet" text="Add the papers grants and applications usually ask for: ID, proof of income, bank statements, proof of address." />
      ) : (
        <ul className="space-y-2">
          {rows.rows.map((r) => (
            <li key={r.id} className="card flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{meta[r.id]?.name ?? "…"}</p>
                <p className="text-xs text-muted">
                  {niceDate(r.created_at.slice(0, 10))} · {(r.size_bytes / 1024).toFixed(0)} KB
                  {r.submission_id ? ` · ${subs.rows.find((s) => s.id === r.submission_id)?.title ?? "application"}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge>{TYPES[r.doc_type] ?? r.doc_type}</Badge>
                <button
                  className="btn-ghost px-3 py-1.5 text-xs"
                  onClick={async () => {
                    if (!vault.key) return;
                    try {
                      const bytes = await loadDocument(vault.key, r);
                      downloadBytes(bytes, meta[r.id]?.name ?? "document", meta[r.id]?.mime ?? "application/octet-stream");
                    } catch (e) {
                      toast(e instanceof Error ? e.message : "Couldn't open it.", "bad");
                    }
                  }}
                >
                  Download
                </button>
                <button
                  className="btn-ghost px-3 py-1.5 text-xs"
                  onClick={async () => {
                    if (!confirm(`Delete ${meta[r.id]?.name ?? "this file"} for good?`)) return;
                    try {
                      await deleteDocument(r);
                      toast("Deleted", "ok");
                      await rows.reload();
                    } catch (e) {
                      toast(e instanceof Error ? e.message : "Couldn't delete.", "bad");
                    }
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
