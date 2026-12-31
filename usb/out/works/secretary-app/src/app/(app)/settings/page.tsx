"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { HelpTip, PageHeader } from "@/components/ui";
import { passphraseProblem, type Sealed } from "@/lib/crypto/envelope";
import { currentSubscription, deviceLabel, disablePush, enablePush, pushSupported, sendTestPush } from "@/lib/push/client";
import { supabase } from "@/lib/supabase/client";
import { downloadBytes } from "@/lib/data/documents";
import type { AuditRow } from "@/lib/data/types";

/** Profile, reminders, passphrase, sign-in password, export and the activity record. */
export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" purpose="Reminders, your passphrase and password, a full export of your data, and a record of every change." />
      <ProfileKeyed />
      <Reminders />
      <Passphrase />
      <SignInPassword />
      <ExportData />
      <Activity />
    </div>
  );
}

function ProfileKeyed() {
  const { profile } = useSession();
  return <Profile key={profile?.display_name ?? ""} />;
}

function Profile() {
  const { profile, updateProfile } = useSession();
  const toast = useToast();
  const [name, setName] = useState(profile?.display_name ?? "");
  return (
    <section className="card p-5">
      <h2 className="h2">You</h2>
      <div className="mt-3 flex gap-2">
        <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Your name" placeholder="Your first name" />
        <button className="btn-primary" onClick={async () => { await updateProfile({ display_name: name.trim() || null }); toast("Saved", "ok"); }}>Save</button>
      </div>
      <p className="mt-2 text-xs text-muted">Time zone: {profile?.timezone ?? "America/Los_Angeles"}. Loops and reminders use it.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link className="btn-ghost px-3 py-1.5 text-xs" href="/onboarding?step=welcome">Run the guided setup again</Link>
        <Link className="btn-ghost px-3 py-1.5 text-xs" href="/">Watch the introduction</Link>
      </div>
    </section>
  );
}

function Reminders() {
  const toast = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void currentSubscription().then((s) => setOn(Boolean(s)));
  }, []);
  const supported = typeof window !== "undefined" && pushSupported();
  return (
    <section id="reminders" className="card p-5">
      <h2 className="h2">
        Phone reminders
        <HelpTip title="What do reminders say?">A short note each morning at 9 when something is due, like &quot;2 due today&quot;. It never includes names, amounts or details.</HelpTip>
      </h2>
      {!supported ? (
        <p className="muted mt-2">This browser can&apos;t receive reminders. On iPhone, add the app to your Home Screen first and open it from there.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {on ? (
            <>
              <button className="btn-ghost" disabled={busy} onClick={async () => { setBusy(true); try { const n = await sendTestPush(); toast(n ? "Test sent" : "No device got it", n ? "ok" : "bad"); } catch (e) { toast(e instanceof Error ? e.message : "Test failed", "bad"); } setBusy(false); }}>Send a test reminder</button>
              <button className="btn-ghost" disabled={busy} onClick={async () => { await disablePush(); setOn(false); toast("Reminders off for this device", "info"); }}>Turn off on this device</button>
            </>
          ) : (
            <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); try { await enablePush(deviceLabel()); setOn(true); toast("Reminders on", "ok"); } catch (e) { toast(e instanceof Error ? e.message : "Couldn't turn on", "bad"); } setBusy(false); }}>Turn on reminders</button>
          )}
        </div>
      )}
    </section>
  );
}

function Passphrase() {
  const vault = useVault();
  const toast = useToast();
  const [oldP, setOldP] = useState("");
  const [newP, setNewP] = useState("");
  const [busy, setBusy] = useState(false);
  if (vault.status === "none") return null;
  const problem = newP ? passphraseProblem(newP) : null;
  return (
    <section className="card p-5">
      <h2 className="h2">
        Vault passphrase
        <HelpTip title="What changes?">Your data stays exactly as it is. Only the lock on it changes, so the old passphrase stops working.</HelpTip>
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <input type="password" className="input" placeholder="Current passphrase" autoComplete="current-password" value={oldP} onChange={(e) => setOldP(e.target.value)} />
        <input type="password" className="input" placeholder="New passphrase" autoComplete="new-password" value={newP} onChange={(e) => setNewP(e.target.value)} />
      </div>
      {problem && <p className="mt-1 text-sm text-warn">{problem}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn-primary"
          disabled={busy || !oldP || !newP || !!problem}
          onClick={async () => {
            setBusy(true);
            try {
              await vault.changePass(oldP, newP);
              setOldP("");
              setNewP("");
              toast("Passphrase changed. Save the new one somewhere safe.", "ok");
            } catch (e) {
              toast(e instanceof Error ? e.message : "Couldn't change it.", "bad");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Changing…" : "Change passphrase"}
        </button>
        {vault.status === "unlocked" && <button className="btn-ghost" onClick={() => void vault.lock()}>Lock now and forget on this device</button>}
      </div>
    </section>
  );
}

function SignInPassword() {
  const toast = useToast();
  const [p, setP] = useState("");
  return (
    <section id="password" className="card p-5">
      <h2 className="h2">Sign-in password</h2>
      <div className="mt-3 flex gap-2">
        <input type="password" className="input" placeholder="New sign-in password (10+ characters)" autoComplete="new-password" value={p} onChange={(e) => setP(e.target.value)} />
        <button
          className="btn-primary"
          disabled={p.length < 10}
          onClick={async () => {
            const { error } = await supabase().auth.updateUser({ password: p });
            if (error) toast("Couldn't change it. Sign out and back in, then try again.", "bad");
            else {
              setP("");
              toast("Sign-in password changed", "ok");
            }
          }}
        >
          Change
        </button>
      </div>
    </section>
  );
}

function ExportData() {
  const vault = useVault();
  const { user } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <section className="card p-5">
      <h2 className="h2">
        Export everything
        <HelpTip title="What's in the export?">A single file with all your loops, trials, applications, money entries and vault details, decrypted so you can read it. Keep it somewhere safe: it isn&apos;t locked. Documents are listed by name; download them from Documents.</HelpTip>
      </h2>
      <p className="muted mt-1">Your data is yours. Download a complete, readable copy anytime.</p>
      <button
        className="btn-ghost mt-3"
        disabled={busy || vault.status !== "unlocked"}
        onClick={async () => {
          if (!user) return;
          setBusy(true);
          try {
            const sb = supabase();
            const tables = ["sec_profile", "sec_loops", "sec_checkpoints", "sec_cycles", "sec_ledger", "sec_submissions", "sec_submission_events", "sec_documents", "sec_action_status"];
            const out: Record<string, unknown> = { exported_at: new Date().toISOString() };
            for (const t of tables) {
              const { data } = await sb.from(t).select("*");
              out[t] = await Promise.all(
                (data ?? []).map(async (r: Record<string, unknown>) => {
                  const row = { ...r };
                  for (const col of ["enc", "notes_enc", "note_enc"]) {
                    if (row[col]) {
                      try {
                        row[col.replace(/_?enc$/, "") || "secret"] = await vault.open(`${t}:${String(row.id)}`, row[col] as Sealed);
                      } catch {
                        row[col.replace(/_?enc$/, "") || "secret"] = "(not decryptable here)";
                      }
                      delete row[col];
                    }
                  }
                  if (t === "sec_profile") delete (row.prefs as Record<string, unknown> | undefined)?.feed_enc;
                  return row;
                }),
              );
            }
            const v = await sb.from("sec_vault").select("enc").maybeSingle();
            if (v.data) out.vault = await vault.open(`sec_vault:${user.id}`, v.data.enc);
            downloadBytes(new TextEncoder().encode(JSON.stringify(out, null, 2)) as Uint8Array<ArrayBuffer>, `secretary-export-${new Date().toISOString().slice(0, 10)}.json`, "application/json");
            toast("Export downloaded", "ok");
          } catch {
            toast("Export failed. Try again.", "bad");
          } finally {
            setBusy(false);
          }
        }}
      >
        {vault.status !== "unlocked" ? "Unlock your vault to export" : busy ? "Preparing…" : "Download my data"}
      </button>
    </section>
  );
}

function Activity() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  useEffect(() => {
    void supabase().from("sec_audit").select("*").order("at", { ascending: false }).limit(50).then(({ data }) => setRows((data ?? []) as AuditRow[]));
  }, []);
  const names: Record<string, string> = {
    sec_loops: "Loop", sec_checkpoints: "Checkpoint", sec_cycles: "Trial or term", sec_ledger: "Money entry", sec_submissions: "Submission",
    sec_documents: "Document", sec_vault: "Vault", sec_keyring: "Passphrase", sec_profile: "Profile", sec_action_status: "Action",
    sec_push_subscriptions: "Reminder device", sec_calendar_feeds: "Calendar link",
  };
  return (
    <section className="card p-5">
      <h2 className="h2">
        Activity record
        <HelpTip title="What is this?">An automatic, append-only record of every change: what kind of item, added, changed or removed, and when. It never stores the values themselves, and it can&apos;t be edited.</HelpTip>
      </h2>
      <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto text-sm">
        {rows.length === 0 && <li className="text-muted">Nothing yet.</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex justify-between gap-2 border-b border-line py-1">
            <span>{names[r.entity] ?? r.entity} {r.action === "insert" ? "added" : r.action === "update" ? "changed" : "removed"}</span>
            <span className="text-muted">{new Date(r.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
