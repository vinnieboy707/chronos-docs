"use client";
import { useEffect, useMemo, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { HelpTip, PageHeader, VaultGate } from "@/components/ui";
import { CATALOGUE, mask, type FieldDef } from "@/lib/docfill";
import { supabase } from "@/lib/supabase/client";

const GROUPS: Array<{ title: string; keys: string[] }> = [
  { title: "About you", keys: ["full_name", "first_name", "middle_name", "middle_initial", "last_name", "date_of_birth"] },
  { title: "Contact", keys: ["email", "phone"] },
  { title: "Home address", keys: ["street_address", "apt_unit", "city", "state", "zip"] },
  { title: "Work and income", keys: ["employer", "job_title", "annual_income"] },
  { title: "Business", keys: ["business_name", "business_address", "ein"] },
  { title: "Vehicle", keys: ["vehicle_make_model", "vehicle_year", "vin_last4"] },
  { title: "ID numbers (hidden on screen)", keys: ["ssn", "drivers_license"] },
];

/** The encrypted details that fill forms. Values are decrypted only in this browser. */
export default function VaultPage() {
  return (
    <div>
      <PageHeader
        title="Vault"
        purpose="The details forms ask for, saved once and locked with your passphrase. They fill PDFs and Word files for you to check."
        help="Everything here is encrypted on this device before it's saved, so the database only ever holds scrambled text. Sensitive fields are hidden on screen and only filled when a form clearly asks for them."
      />
      <VaultGate reason="Your details are encrypted, so unlock them to view or edit.">
        <VaultEditor />
      </VaultGate>
    </div>
  );
}

function VaultEditor() {
  const vault = useVault();
  const { user } = useSession();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [version, setVersion] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reveal, setReveal] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const { data, error } = await supabase().from("sec_vault").select("enc,version").maybeSingle();
      if (error) toast("Couldn't load your vault.", "bad");
      if (data) {
        try {
          setValues(await vault.open<Record<string, string>>(`sec_vault:${user.id}`, data.enc));
          setVersion(data.version);
        } catch {
          toast("Your vault couldn't be decrypted on this device.", "bad");
        }
      }
      setLoaded(true);
    })();
  }, [user, vault, toast]);

  const defs = useMemo(() => [...CATALOGUE.values()].filter((d) => !d.derived), []);
  const grouped = useMemo(() => {
    const used = new Set<string>();
    const out = GROUPS.map((g) => {
      const list = g.keys.map((k) => defs.find((d) => d.key === k)).filter((d): d is FieldDef => Boolean(d));
      list.forEach((d) => used.add(d.key));
      return { title: g.title, defs: list };
    });
    const rest = defs.filter((d) => !used.has(d.key));
    if (rest.length) out.push({ title: "Other", defs: rest });
    return out.filter((g) => g.defs.length);
  }, [defs]);

  const filled = Object.values(values).filter((v) => v.trim()).length;

  async function save() {
    if (!user) return;
    setBusy(true);
    try {
      const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
      const enc = await vault.seal(`sec_vault:${user.id}`, clean);
      const res =
        version === null
          ? await supabase().from("sec_vault").insert({ user_id: user.id, enc, version: 1 }).select("version").single()
          : await supabase().from("sec_vault").update({ enc, version: version + 1 }).eq("user_id", user.id).eq("version", version).select("version").single();
      if (res.error) throw new Error("Couldn't save. If you edited on another device, reload the page first.");
      setVersion(res.data.version as number);
      setDirty(false);
      toast("Saved and encrypted", "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", "bad");
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <div className="card animate-pulse p-8 text-center text-muted">Decrypting…</div>;

  return (
    <div className="space-y-5">
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm text-ink-soft">
          {filled} detail{filled === 1 ? "" : "s"} saved. Full name, address and other combined fields are worked out from these automatically.
        </p>
        <button className="btn-primary" onClick={save} disabled={busy || !dirty}>
          {busy ? "Saving…" : dirty ? "Save changes" : "Saved"}
        </button>
      </div>
      {grouped.map((g) => (
        <section key={g.title} className="card p-5">
          <h2 className="h2">{g.title}</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {g.defs.map((d) => {
              const hidden = d.sensitive && !reveal.has(d.key);
              return (
                <div key={d.key}>
                  <label className="label" htmlFor={`v-${d.key}`}>
                    {d.label}
                    {d.sensitive && <HelpTip title="Sensitive detail">Shown as dots and only filled into a form when a field clearly asks for it. Tap Show to check what you typed.</HelpTip>}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`v-${d.key}`}
                      className="input"
                      type={hidden ? "password" : d.key === "email" ? "email" : d.key === "phone" ? "tel" : d.key === "date_of_birth" ? "date" : "text"}
                      autoComplete="off"
                      value={values[d.key] ?? ""}
                      placeholder={hidden && values[d.key] ? mask(values[d.key]) : ""}
                      onChange={(e) => {
                        setValues((v) => ({ ...v, [d.key]: e.target.value }));
                        setDirty(true);
                      }}
                    />
                    {d.sensitive && (
                      <button type="button" className="btn-ghost px-3 text-xs" onClick={() => setReveal((r) => { const n = new Set(r); if (n.has(d.key)) n.delete(d.key); else n.add(d.key); return n; })}>
                        {hidden ? "Show" : "Hide"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <div className="sticky bottom-20 flex justify-end lg:bottom-4">
        {dirty && (
          <button className="btn-primary shadow-lg" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        )}
      </div>
    </div>
  );
}
