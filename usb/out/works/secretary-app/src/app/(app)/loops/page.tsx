"use client";
import { useMemo, useState } from "react";
import { useToast } from "@/components/providers";
import { Badge, HelpTip, Modal, PageHeader, niceDate } from "@/components/ui";
import {
  LOOP_TEMPLATES,
  PROVIDER_DEFAULTS,
  TIERS,
  addDays,
  canStart,
  computeCycleDates,
  describeSchedule,
  nextOccurrence,
  todayInZone,
  zeroLapseOk,
} from "@/lib/loops";
import { isRealAddress } from "@/lib/email";
import { startLoop } from "@/lib/data/loops";
import { useRows } from "@/lib/data/useRows";
import { supabase } from "@/lib/supabase/client";
import type { CycleRow, LoopRow } from "@/lib/data/types";

/** Choose, pause and adjust loops; track trials and insurance terms. */
export default function Loops() {
  const toast = useToast();
  const today = todayInZone();
  const loops = useRows<LoopRow>("sec_loops", "*", { column: "created_at" });
  const cycles = useRows<CycleRow>("sec_cycles", "*", { column: "hard_expire_on" });
  const [editing, setEditing] = useState<LoopRow | null>(null);
  const [addingCycle, setAddingCycle] = useState(false);
  const running = useMemo(() => new Map(loops.rows.filter((l) => l.template_id).map((l) => [Number(l.template_id), l])), [loops.rows]);

  async function setStatus(l: LoopRow, status: LoopRow["status"]) {
    const { error } = await supabase().from("sec_loops").update({ status }).eq("id", l.id);
    if (error) return toast("Couldn't change that loop.", "bad");
    toast(status === "active" ? "Loop resumed" : status === "paused" ? "Loop paused" : "Loop stopped", "ok");
    await loops.reload();
  }

  return (
    <div>
      <PageHeader
        title="Loops"
        purpose="Short tasks that repeat on their own day. Start the ones that fit your life; each shows up on Today and on your calendar with reminders."
        help="Loops are spread across the month (1st, 5th, 10th, 15th, 20th, 27th and Thursdays) so no single day gets heavy. Pausing a loop removes it from your calendar until you resume it."
      />

      {TIERS.map((tier) => {
        const items = LOOP_TEMPLATES.filter((t) => t.tier === tier.id);
        if (items.length === 0) return null;
        return (
          <section key={tier.id} className="mt-6">
            <h2 className="h2">
              {tier.id}. {tier.name}
            </h2>
            <p className="muted mb-3">{tier.summary}</p>
            <div className="grid gap-3 md:grid-cols-2">
              {items.map((t) => {
                const row = running.get(t.id);
                return (
                  <div key={t.id} className="card flex flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold">{t.name}</p>
                      {row && <Badge tone={row.status === "active" ? "ok" : "neutral"}>{row.status === "active" ? "Running" : row.status === "paused" ? "Paused" : "Stopped"}</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-ink-soft">{t.summary}</p>
                    <p className="mt-2 text-xs text-muted">
                      {describeSchedule(t.schedule)} at {row?.start_time ?? t.time} · ~{t.minutes} min · next {niceDate(nextOccurrence(t.schedule, today, true))}
                    </p>
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-brand">The steps</summary>
                      <ol className="mt-1 list-decimal pl-5 text-ink-soft">
                        {t.steps.map((s) => <li key={s}>{s}</li>)}
                      </ol>
                    </details>
                    <div className="mt-auto flex flex-wrap gap-2 pt-3">
                      {!row && (
                        <button
                          className="btn-primary px-3 py-1.5 text-xs"
                          onClick={async () => {
                            try {
                              await startLoop(t, today);
                              toast("Loop started. It's on Today and your calendar.", "ok");
                              await loops.reload();
                            } catch (e) {
                              toast(e instanceof Error ? e.message : "Couldn't start it.", "bad");
                            }
                          }}
                        >
                          Start
                        </button>
                      )}
                      {row && row.status === "active" && <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setStatus(row, "paused")}>Pause</button>}
                      {row && row.status !== "active" && <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => setStatus(row, "active")}>Resume</button>}
                      {row && <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setEditing(row)}>Edit</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <section id="cycles" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="h2">
              Trials and terms
              <HelpTip title="What's this for?">
                Free phone trials, insurance policies, bank bonuses and return windows each have a hard end. Add one here and the app warns you on the hand-off day, so you can start the next one without a gap or a surprise charge.
              </HelpTip>
            </h2>
            <p className="muted">Clocks with a hard end date. The app flags the day to act before it ends.</p>
          </div>
          <button className="btn-primary" onClick={() => setAddingCycle(true)}>Add a trial or term</button>
        </div>
        <div className="mt-3 space-y-2">
          {cycles.rows.length === 0 && <p className="card p-4 text-sm text-muted">None yet.</p>}
          {cycles.rows.map((c) => (
            <CycleRowView key={c.id} c={c} today={today} onChange={cycles.reload} />
          ))}
        </div>
      </section>

      {editing && <EditLoop loop={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await loops.reload(); }} onStop={async () => { await setStatus(editing, "ended"); setEditing(null); }} />}
      {addingCycle && <AddCycle existing={cycles.rows} onClose={() => setAddingCycle(false)} onSaved={async () => { setAddingCycle(false); await cycles.reload(); }} />}
    </div>
  );
}

function CycleRowView({ c, today, onChange }: { c: CycleRow; today: string; onChange: () => Promise<void> }) {
  const toast = useToast();
  const handoff = addDays(c.hard_expire_on, -c.overlap_days);
  const daysLeft = Math.round((Date.parse(c.hard_expire_on) - Date.parse(today)) / 86400000);
  const urgent = today >= handoff && c.status !== "completed" && c.status !== "expired";
  return (
    <div className={`card flex flex-wrap items-center justify-between gap-3 p-4 ${urgent ? "border-warn" : ""}`}>
      <div>
        <p className="font-semibold">
          {c.provider_name} {c.zero_lapse && <Badge tone="warn">No gap allowed</Badge>}
        </p>
        <p className="text-xs text-muted">
          {niceDate(c.start_on)} to {niceDate(c.hard_expire_on)} · act by {niceDate(handoff)} · {daysLeft >= 0 ? `${daysLeft} days left` : "ended"}
        </p>
      </div>
      <div className="flex gap-2">
        <Badge tone={c.status === "active" ? "ok" : "neutral"}>{c.status}</Badge>
        {c.status === "planned" && (
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={async () => { await supabase().from("sec_cycles").update({ status: "active" }).eq("id", c.id); await onChange(); }}>Mark started</button>
        )}
        {c.status === "active" && (
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={async () => { await supabase().from("sec_cycles").update({ status: "completed" }).eq("id", c.id); toast("Marked finished", "ok"); await onChange(); }}>Mark finished</button>
        )}
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={async () => { if (!confirm("Delete this trial or term?")) return; await supabase().from("sec_cycles").delete().eq("id", c.id); await onChange(); }}>Delete</button>
      </div>
    </div>
  );
}

function EditLoop({ loop, onClose, onSaved, onStop }: { loop: LoopRow; onClose: () => void; onSaved: () => Promise<void>; onStop: () => Promise<void> }) {
  const toast = useToast();
  const [time, setTime] = useState(loop.start_time);
  const [email, setEmail] = useState(loop.contact_email ?? "");
  const [alerts, setAlerts] = useState<number[]>(loop.alert_days);
  const badEmail = email.trim() !== "" && !isRealAddress(email.trim());
  return (
    <Modal open onClose={onClose} title={`Edit: ${loop.name}`}>
      <label className="label" htmlFor="lt">Time of day</label>
      <input id="lt" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
      <label className="label mt-3" htmlFor="le">
        Contact email for drafts (optional)
        <HelpTip title="Contact email">When you tap Prepare an email on this loop, the draft is addressed here. Leave blank and no draft is offered, so nothing ever goes to a made-up address.</HelpTip>
      </label>
      <input id="le" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="quotes@your-insurer.com" />
      {badEmail && <p className="mt-1 text-xs text-warn">That doesn&apos;t look like a real address.</p>}
      <p className="label mt-3">Remind me</p>
      <div className="flex flex-wrap gap-3 text-sm">
        {[[2, "2 days before"], [1, "1 day before"], [0, "On the day"]].map(([d, label]) => (
          <label key={d} className="flex items-center gap-1.5">
            <input type="checkbox" checked={alerts.includes(d as number)} onChange={(e) => setAlerts((a) => (e.target.checked ? [...a, d as number] : a.filter((x) => x !== d)))} />
            {label}
          </label>
        ))}
      </div>
      <div className="mt-5 flex justify-between">
        <button className="btn-danger" onClick={() => void onStop()}>Stop this loop</button>
        <button
          className="btn-primary"
          disabled={badEmail}
          onClick={async () => {
            const { error } = await supabase()
              .from("sec_loops")
              .update({ start_time: time, contact_email: email.trim() || null, alert_days: [...new Set(alerts)].sort((a, b) => b - a) })
              .eq("id", loop.id);
            if (error) return toast("Couldn't save.", "bad");
            toast("Saved", "ok");
            await onSaved();
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function AddCycle({ existing, onClose, onSaved }: { existing: CycleRow[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const today = todayInZone();
  const [preset, setPreset] = useState(0);
  const p = PROVIDER_DEFAULTS[preset]!;
  const [name, setName] = useState(p.providerName);
  const [start, setStart] = useState(today);
  const rule = { id: preset, tier: p.tier, providerName: p.providerName, windowDays: p.windowDays, overlapDaysBefore: p.overlapDaysBefore, cooldownDays: p.cooldownDays, parentNetwork: p.parentNetwork };
  const dates = computeCycleDates(start, rule);

  const history = existing.map((c, i) => {
    const idx = PROVIDER_DEFAULTS.findIndex((d) => d.providerName === c.provider_name);
    return {
      id: i,
      assetId: 1,
      providerId: idx >= 0 ? idx : -1 - i,
      status: c.status,
      startDate: c.start_on,
      cooldownClearDate: addDays(c.start_on, c.cooldown_days),
      parentNetwork: c.parent_network,
    };
  });
  const decision = canStart(rule, { id: 1, status: "active" }, history, start);
  let warning: string | null = null;
  if (!decision.ok) {
    warning =
      decision.reason === "cooldown has not cleared"
        ? `You used this offer recently. It can be used again from ${niceDate(decision.earliest)}.`
        : "You already have one of these open on the same network. Finish it first.";
  }
  if (p.zeroLapseCritical) {
    const prior = existing.filter((c) => c.zero_lapse && c.status !== "expired").sort((a, b) => b.hard_expire_on.localeCompare(a.hard_expire_on))[0];
    if (prior && !zeroLapseOk(prior.hard_expire_on, start)) warning = `This would leave a gap: your current ${prior.provider_name} ends ${niceDate(prior.hard_expire_on)}. Start on or before that day.`;
  }

  return (
    <Modal open onClose={onClose} title="Add a trial or term">
      <label className="label" htmlFor="cp">Kind</label>
      <select id="cp" className="input" value={preset} onChange={(e) => { const i = Number(e.target.value); setPreset(i); setName(PROVIDER_DEFAULTS[i]!.providerName); }}>
        {PROVIDER_DEFAULTS.map((d, i) => <option key={d.providerName} value={i}>{d.providerName} ({d.windowDays} days)</option>)}
      </select>
      <label className="label mt-3" htmlFor="cn">Name</label>
      <input id="cn" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="label mt-3" htmlFor="cs">Starts on</label>
      <input id="cs" type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
      <div className="mt-3 rounded-xl bg-paper p-3 text-sm">
        <p>Ends: <strong>{niceDate(dates.hardExpire)}</strong></p>
        <p>Act by: <strong>{niceDate(dates.overlapTrigger)}</strong> ({p.overlapDaysBefore} days before)</p>
        {p.cooldownDays > 0 && <p>Can use this offer again from: {niceDate(dates.cooldownClear)}</p>}
        {p.requiresCard && <p className="text-warn">Needs a payment card: cancel before the end date to avoid a charge.</p>}
      </div>
      {warning && <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm text-warn">{warning}</p>}
      <div className="mt-5 flex justify-end">
        <button
          className="btn-primary"
          onClick={async () => {
            const { error } = await supabase().from("sec_cycles").insert({
              provider_name: name.trim() || p.providerName,
              parent_network: p.parentNetwork,
              tier: p.tier,
              start_on: start,
              hard_expire_on: dates.hardExpire,
              overlap_days: p.overlapDaysBefore,
              cooldown_days: p.cooldownDays,
              zero_lapse: p.zeroLapseCritical,
              status: start <= today ? "active" : "planned",
            });
            if (error) return toast("Couldn't save it.", "bad");
            toast("Added. It's on your calendar.", "ok");
            await onSaved();
          }}
        >
          Add it
        </button>
      </div>
    </Modal>
  );
}
