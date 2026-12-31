"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { Badge, CopyButton, HelpTip, PageHeader, niceDate } from "@/components/ui";
import { ACTIONS, fillTemplate, orderedActions, supabaseRefFromUrl, type ActionDef } from "@/lib/actions/catalog";
import { readFeedToken, feedUrl } from "@/lib/data/feed";
import { addDays, todayInZone } from "@/lib/loops";
import { supabase } from "@/lib/supabase/client";
import type { ActionStatusRow, CycleRow, SubmissionRow } from "@/lib/data/types";

type Auto = Record<NonNullable<ActionDef["autoCheck"]>, boolean>;

/** Every step only the owner can take, with links, copy buttons and prefilled values. */
export default function ActionsPage() {
  const { user, profile } = useSession();
  const vault = useVault();
  const toast = useToast();
  const [status, setStatus] = useState<Record<string, ActionStatusRow>>({});
  const [found, setFound] = useState<Omit<Auto, "keyring">>({ vault: false, loops: false, push: false, feed: false, contacts: false });
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState<SubmissionRow[]>([]);
  const [handoffs, setHandoffs] = useState<CycleRow[]>([]);
  const today = todayInZone();

  const load = useCallback(async () => {
    const sb = supabase();
    const [st, v, l, p, f, s, c] = await Promise.all([
      sb.from("sec_action_status").select("action_key,done_at,dismissed"),
      sb.from("sec_vault").select("user_id", { count: "exact", head: true }),
      sb.from("sec_loops").select("id,contact_email,status"),
      sb.from("sec_push_subscriptions").select("id", { count: "exact", head: true }),
      sb.from("sec_calendar_feeds").select("user_id", { count: "exact", head: true }),
      sb.from("sec_submissions").select("*").eq("status", "ready"),
      sb.from("sec_cycles").select("*").in("status", ["planned", "active"]),
    ]);
    setStatus(Object.fromEntries(((st.data ?? []) as ActionStatusRow[]).map((r) => [r.action_key, r])));
    const loops = (l.data ?? []) as Array<{ contact_email: string | null; status: string }>;
    setFound(() => ({
      vault: (v.count ?? 0) > 0,
      loops: loops.some((x) => x.status === "active"),
      contacts: loops.some((x) => Boolean(x.contact_email)),
      push: (p.count ?? 0) > 0,
      feed: (f.count ?? 0) > 0,
    }));
    setReady((s.data ?? []) as SubmissionRow[]);
    setHandoffs(((c.data ?? []) as CycleRow[]).filter((x) => addDays(x.hard_expire_on, -x.overlap_days) <= addDays(today, 3)));
  }, [today]);

  useEffect(() => {
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) void load();
    });
    return () => {
      alive = false;
    };
  }, [load]);
  const auto: Auto = { ...found, keyring: vault.status === "locked" || vault.status === "unlocked" };
  useEffect(() => {
    if (vault.status === "unlocked" && user) void readFeedToken(user.id, profile?.prefs, vault.open).then(setToken);
  }, [vault.status, vault.open, user, profile?.prefs]);

  const ctx = useMemo(
    () => ({
      appUrl: typeof window === "undefined" ? "" : window.location.origin,
      supabaseRef: supabaseRefFromUrl(process.env.NEXT_PUBLIC_SUPABASE_URL),
      feedUrl: token ? feedUrl(token) : null,
    }),
    [token],
  );

  const isDone = (a: ActionDef) => (a.autoCheck ? auto[a.autoCheck] : false) || Boolean(status[a.key]?.done_at);
  const list = orderedActions(ACTIONS).filter((a) => !status[a.key]?.dismissed);
  const open = list.filter((a) => !isDone(a));
  const done = list.filter(isDone);

  async function mark(a: ActionDef, doneNow: boolean) {
    const { error } = await supabase().from("sec_action_status").upsert({ action_key: a.key, done_at: doneNow ? new Date().toISOString() : null, dismissed: false }, { onConflict: "user_id,action_key" });
    if (error) return toast("Couldn't save.", "bad");
    await load();
  }

  return (
    <div>
      <PageHeader
        title="Your actions"
        purpose="The few steps only you can do. Each one says why it matters, links straight to the right page, and has copy buttons with the values already filled in."
        help="Steps marked Required make the app work end to end. Optional ones add convenience. Items tick themselves off when the app can see they're done; for the rest, tap I've done this."
      />

      {(ready.length > 0 || handoffs.length > 0) && (
        <section className="mb-6">
          <h2 className="h2 mb-2">Waiting on you now</h2>
          <ul className="space-y-2">
            {ready.map((s) => (
              <li key={s.id} className="card flex flex-wrap items-center justify-between gap-2 border-brand p-4">
                <div>
                  <p className="font-semibold">Submit: {s.title}</p>
                  <p className="text-sm text-muted">{s.due_on ? `Due ${niceDate(s.due_on)}. ` : ""}It&apos;s marked ready. You submit it yourself on the portal.</p>
                </div>
                <div className="flex gap-2">
                  {s.portal_url && <a className="btn-primary px-3 py-1.5 text-xs" href={s.portal_url} target="_blank" rel="noreferrer">Open portal</a>}
                  <Link className="btn-ghost px-3 py-1.5 text-xs" href="/submissions">Details</Link>
                </div>
              </li>
            ))}
            {handoffs.map((c) => (
              <li key={c.id} className="card flex flex-wrap items-center justify-between gap-2 border-warn p-4">
                <div>
                  <p className="font-semibold">{c.provider_name}: start the next one</p>
                  <p className="text-sm text-muted">Ends {niceDate(c.hard_expire_on)}.{c.zero_lapse ? " Don't leave a gap in coverage." : " Cancel or switch before it charges."}</p>
                </div>
                <Link className="btn-ghost px-3 py-1.5 text-xs" href="/loops#cycles">Open</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-4 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-line">
          <div className="h-full bg-ok transition-all" style={{ width: `${(done.length / Math.max(1, list.length)) * 100}%` }} />
        </div>
        <span className="text-sm text-muted">{done.length} of {list.length} done</span>
      </div>

      <div className="space-y-3">
        {open.map((a) => <ActionCard key={a.key} a={a} ctx={ctx} done={false} onMark={mark} />)}
      </div>
      {done.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm font-semibold text-muted">Done ({done.length})</summary>
          <div className="mt-3 space-y-3">{done.map((a) => <ActionCard key={a.key} a={a} ctx={ctx} done onMark={mark} />)}</div>
        </details>
      )}
    </div>
  );
}

function ActionCard({ a, ctx, done, onMark }: { a: ActionDef; ctx: { appUrl: string; supabaseRef: string; feedUrl: string | null }; done: boolean; onMark: (a: ActionDef, d: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(!done && a.required);
  return (
    <div className={`card p-4 ${done ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button className="text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <p className="font-semibold">{done ? "✅ " : ""}{a.title}</p>
          <p className="text-xs text-muted">about {a.minutes} min</p>
        </button>
        <div className="flex gap-1">
          {a.required ? <Badge tone="brand">Required</Badge> : a.area === "upgrade" ? <Badge>Later</Badge> : <Badge>Optional</Badge>}
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-ink-soft">{a.why}</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {a.steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
          {a.copy.length > 0 && (
            <div className="space-y-2">
              {a.copy.map((c) => {
                const v = fillTemplate(c.template, ctx);
                return (
                  <div key={c.label} className="rounded-xl bg-paper p-3">
                    <p className="text-xs font-semibold text-muted">{c.label}</p>
                    <div className="mt-1 flex items-center gap-2">
                      <p className="min-w-0 flex-1 break-all font-mono text-xs">{v ?? (c.template.includes("feedUrl") ? "Create your calendar link first (unlock your vault)." : "Not available yet.")}</p>
                      <CopyButton value={v} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {a.inApp && <Link className="btn-primary px-3 py-1.5 text-xs" href={a.inApp.href}>{a.inApp.label}</Link>}
            {a.links.map((l) => {
              const href = fillTemplate(l.href, ctx);
              return href ? (
                <a key={l.href} className="btn-ghost px-3 py-1.5 text-xs" href={href} target="_blank" rel="noreferrer">{l.label} ↗</a>
              ) : null;
            })}
            {!a.autoCheck && (
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => void onMark(a, !done)}>
                {done ? "Mark not done" : "I've done this"}
              </button>
            )}
            {a.autoCheck && !done && <HelpTip title="Ticks itself">This one ticks off by itself once the app sees it&apos;s done.</HelpTip>}
          </div>
        </div>
      )}
    </div>
  );
}
