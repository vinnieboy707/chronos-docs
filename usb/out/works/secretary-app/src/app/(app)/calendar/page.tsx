"use client";
import { useEffect, useMemo, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { CopyButton, HelpTip, PageHeader, niceDate } from "@/components/ui";
import { buildAgenda } from "@/lib/agenda";
import { buildFeedIcs } from "@/lib/feed";
import { addDays, daysInMonth, formatYMD, todayInZone, weekdayOf } from "@/lib/loops";
import { useRows } from "@/lib/data/useRows";
import { createFeed, feedUrl, readFeedToken, webcalUrl } from "@/lib/data/feed";
import type { CheckpointRow, CycleRow, LoopRow, SubmissionRow } from "@/lib/data/types";

/** Month view of every loop, hand-off and deadline, plus the private calendar link. */
export default function CalendarPage() {
  const today = todayInZone();
  const [y0, m0] = today.split("-").map(Number);
  const [ym, setYm] = useState<[number, number]>([y0!, m0!]);
  const [selected, setSelected] = useState(today);
  const loops = useRows<LoopRow>("sec_loops");
  const checks = useRows<CheckpointRow>("sec_checkpoints", "id,loop_id,due_on,status,snoozed_to,done_at");
  const cycles = useRows<CycleRow>("sec_cycles");
  const subs = useRows<SubmissionRow>("sec_submissions");

  const first = formatYMD(ym[0], ym[1], 1);
  const last = formatYMD(ym[0], ym[1], daysInMonth(ym[0], ym[1]));
  const input = useMemo(
    () => ({
      loops: loops.rows.filter((l) => l.status === "active"),
      done: checks.rows,
      cycles: cycles.rows.filter((c) => c.status === "planned" || c.status === "active"),
      submissions: subs.rows.filter((s) => s.status === "draft" || s.status === "ready"),
    }),
    [loops.rows, checks.rows, cycles.rows, subs.rows],
  );
  const items = useMemo(() => buildAgenda(input, first, last), [input, first, last]);
  const byDay = useMemo(() => {
    const m = new Map<string, typeof items>();
    for (const it of items) m.set(it.date, [...(m.get(it.date) ?? []), it]);
    return m;
  }, [items]);

  const lead = weekdayOf(first); // Monday = 0
  const cells: Array<string | null> = [...Array(lead).fill(null)];
  for (let d = 1; d <= daysInMonth(ym[0], ym[1]); d++) cells.push(formatYMD(ym[0], ym[1], d));
  const shift = (n: number) => {
    const m = ym[1] + n;
    setYm(m < 1 ? [ym[0] - 1, 12] : m > 12 ? [ym[0] + 1, 1] : [ym[0], m]);
  };

  function downloadIcs() {
    const ics = buildFeedIcs({
      timezone: "America/Los_Angeles",
      loops: input.loops,
      cycles: input.cycles,
      submissions: input.submissions.filter((s): s is SubmissionRow & { due_on: string } => Boolean(s.due_on)),
    });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "secretary.ics";
    a.click();
    URL.revokeObjectURL(url);
  }

  const monthName = new Date(Date.UTC(ym[0], ym[1] - 1, 15)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div>
      <PageHeader
        title="Calendar"
        purpose="Every loop, trial hand-off and application deadline on one calendar. Connect it to Google Calendar once and it stays up to date."
        help="Dots show what's on each day. Tap a day to see the list. The private link below puts all of this in Google Calendar or your phone's calendar app, with alarms."
        actions={<button className="btn-ghost" onClick={downloadIcs}>Download .ics file</button>}
      />
      <FeedPanel />

      <section className="card mt-6 p-4">
        <div className="mb-3 flex items-center justify-between">
          <button className="btn-ghost px-3 py-1.5" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <p className="font-semibold">{monthName}</p>
          <button className="btn-ghost px-3 py-1.5" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((d, i) =>
            d ? (
              <button
                key={d}
                onClick={() => setSelected(d)}
                className={`flex aspect-square flex-col items-center justify-start rounded-xl p-1 text-sm ${d === selected ? "bg-brand text-white" : d === today ? "bg-brand-soft text-brand-ink" : "hover:bg-paper"}`}
              >
                <span>{Number(d.slice(8))}</span>
                <span className="mt-0.5 flex gap-0.5">
                  {(byDay.get(d) ?? []).slice(0, 4).map((it) => (
                    <span key={it.key} className={`h-1.5 w-1.5 rounded-full ${it.done ? "bg-muted" : it.kind === "loop" ? (d === selected ? "bg-white" : "bg-brand") : "bg-warn"}`} />
                  ))}
                </span>
              </button>
            ) : (
              <div key={`b${i}`} />
            ),
          )}
        </div>
      </section>

      <section className="mt-4">
        <h2 className="h2 mb-2">{niceDate(selected, { weekday: "long", month: "long", day: "numeric" })}</h2>
        {(byDay.get(selected) ?? []).length === 0 ? (
          <p className="card p-4 text-sm text-muted">Nothing on this day.</p>
        ) : (
          <ul className="space-y-2">
            {(byDay.get(selected) ?? []).map((it) => (
              <li key={it.key} className="card flex items-center justify-between p-3 text-sm">
                <span className={it.done ? "text-muted line-through" : ""}>
                  {it.time && <span className="mr-2 text-muted">{it.time}</span>}
                  {it.title}
                </span>
                <span className="text-xs text-muted">{it.kind === "loop" ? "Loop" : it.kind === "submission_due" ? "Deadline" : "Trial or term"}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Showing {niceDate(first)} to {niceDate(addDays(last, 0))}.</p>
      </section>
    </div>
  );
}

function FeedPanel() {
  const vault = useVault();
  const { user, profile, refreshProfile } = useSession();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (vault.status === "unlocked" && user) void readFeedToken(user.id, profile?.prefs, vault.open).then(setToken);
  }, [vault.status, vault.open, user, profile?.prefs]);

  async function make() {
    if (!user) return;
    if (token && !confirm("Make a new link? The old link stops working, so you'll need to add the new one to Google Calendar.")) return;
    setBusy(true);
    try {
      const r = await createFeed(user.id, vault.seal, profile?.prefs ?? {});
      setToken(r.token);
      await refreshProfile();
      toast("Private calendar link ready", "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't make the link.", "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5">
      <h2 className="h2">
        Your private calendar link
        <HelpTip title="Is the link safe?">
          Anyone with the link could see your loop names and dates, but not amounts, documents or personal details. Keep it to yourself. If it ever leaks, tap Make a new link and the old one stops working.
        </HelpTip>
      </h2>
      {vault.status !== "unlocked" ? (
        <p className="muted mt-1">Unlock your vault to see or make your link.</p>
      ) : token ? (
        <>
          <p className="mt-2 break-all rounded-lg bg-paper p-2 font-mono text-xs">{feedUrl(token)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton value={feedUrl(token)} label="Copy link" />
            <a className="btn-primary px-3 py-1.5 text-xs" href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noreferrer">Add to Google Calendar</a>
            <a className="btn-ghost px-3 py-1.5 text-xs" href={webcalUrl(token)}>Open in phone calendar</a>
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={make} disabled={busy}>Make a new link</button>
          </div>
          <p className="mt-2 text-xs text-muted">In Google Calendar: paste the link into &quot;URL of calendar&quot; and tap Add calendar. Google refreshes it every few hours.</p>
        </>
      ) : (
        <button className="btn-primary mt-3" onClick={make} disabled={busy}>{busy ? "Making…" : "Create my private link"}</button>
      )}
    </section>
  );
}
