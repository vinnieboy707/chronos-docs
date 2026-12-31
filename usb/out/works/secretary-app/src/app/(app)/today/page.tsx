"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useSession, useToast } from "@/components/providers";
import { Badge, EmptyState, HelpTip, PageHeader, niceDate } from "@/components/ui";
import { DraftEmail } from "@/components/DraftEmail";
import { buildAgenda, type AgendaItem } from "@/lib/agenda";
import { addDays, daysBetween, loopTemplateById, tierById, todayInZone } from "@/lib/loops";
import { useRows } from "@/lib/data/useRows";
import { clearCheckpoint, setCheckpoint } from "@/lib/data/loops";
import type { CheckpointRow, CycleRow, LoopRow, SubmissionRow } from "@/lib/data/types";
import type { TemplateKind } from "@/lib/email";

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/Los_Angeles" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** The home screen: what needs you today, what's coming, and one tap to act. */
export default function Today() {
  const { profile } = useSession();
  const toast = useToast();
  const today = todayInZone(profile?.timezone ?? undefined);
  const loops = useRows<LoopRow>("sec_loops");
  const checks = useRows<CheckpointRow>("sec_checkpoints", "id,loop_id,due_on,status,snoozed_to,done_at");
  const cycles = useRows<CycleRow>("sec_cycles", "id,provider_name,parent_network,tier,start_on,hard_expire_on,overlap_days,cooldown_days,zero_lapse,status,notes_enc");
  const subs = useRows<SubmissionRow>("sec_submissions", "id,kind,title,organization,status,due_on,submitted_on,decision_on,portal_url,enc,created_at,updated_at");
  const [draftFor, setDraftFor] = useState<{ loop: LoopRow; date: string } | null>(null);

  const agenda = useMemo(
    () =>
      buildAgenda(
        {
          loops: loops.rows.filter((l) => l.status === "active"),
          done: checks.rows,
          cycles: cycles.rows.filter((c) => c.status === "planned" || c.status === "active"),
          submissions: subs.rows.filter((s) => s.status === "draft" || s.status === "ready"),
        },
        addDays(today, -7),
        addDays(today, 14),
      ),
    [loops.rows, checks.rows, cycles.rows, subs.rows, today],
  );

  const overdue = agenda.filter((a) => a.date < today && !a.done && a.kind === "loop");
  const now = agenda.filter((a) => a.date === today);
  const soon = agenda.filter((a) => a.date > today && a.date <= addDays(today, 7));
  const loading = loops.loading || checks.loading;
  const loopById = new Map(loops.rows.map((l) => [l.id, l]));

  async function mark(item: AgendaItem, status: "done" | "skipped" | "undo") {
    if (!item.refId) return;
    try {
      if (status === "undo") await clearCheckpoint(item.refId, item.date);
      else await setCheckpoint(item.refId, item.date, status);
      await checks.reload();
      toast(status === "done" ? "Nice. Marked done." : status === "skipped" ? "Skipped this one." : "Undone.", status === "done" ? "ok" : "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", "bad");
    }
  }

  return (
    <div>
      <PageHeader
        title={`${greeting()}${profile?.display_name ? `, ${profile.display_name}` : ""}`}
        purpose={`${niceDate(today, { weekday: "long", month: "long", day: "numeric" })}. Here's what needs you and what's coming up.`}
        help="Each card is one short task. Open it to see the steps, start a timer, or prepare an email. Tap Done when you've finished it. Reminders come 2 days before, 1 day before and on the day."
        actions={<Link className="btn-ghost" href="/loops">Add a loop</Link>}
      />

      {!loading && loops.rows.length === 0 && (
        <EmptyState title="No loops running yet" text="Pick a few repeating tasks and the app will schedule them and remind you." action={<Link className="btn-primary" href="/loops">Choose loops</Link>} />
      )}

      {overdue.length > 0 && (
        <Section title="Still open from the last week" tone="warn">
          {overdue.map((it) => (
            <ItemCard key={it.key} item={it} today={today} loop={it.refId ? loopById.get(it.refId) : undefined} onMark={mark} onDraft={(l) => setDraftFor({ loop: l, date: it.date })} />
          ))}
        </Section>
      )}

      <Section title="Today" empty={!loading && now.length === 0 ? "Nothing due today. Enjoy it." : undefined}>
        {now.map((it) => (
          <ItemCard key={it.key} item={it} today={today} loop={it.refId ? loopById.get(it.refId) : undefined} onMark={mark} onDraft={(l) => setDraftFor({ loop: l, date: it.date })} />
        ))}
      </Section>

      <Section title="Next 7 days" empty={!loading && soon.length === 0 ? "Nothing in the next week." : undefined}>
        {soon.map((it) => (
          <ItemCard key={it.key} item={it} today={today} loop={it.refId ? loopById.get(it.refId) : undefined} onMark={mark} onDraft={(l) => setDraftFor({ loop: l, date: it.date })} compact />
        ))}
      </Section>

      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        <QuickLink href="/fill" icon="✍️" title="Fill a form" text="Upload a PDF or Word file and prefill it." />
        <QuickLink href="/submissions" icon="📨" title="Track an application" text="Grants, loans, claims, disputes." />
        <QuickLink href="/money" icon="💵" title="Log money" text="Savings, income, awards, costs." />
      </div>

      {draftFor && (
        <DraftEmail
          open
          onClose={() => setDraftFor(null)}
          initialKind={draftKind(draftFor.loop)}
          initialTo={draftFor.loop.contact_email ?? ""}
          initialFacts={{ task_name: draftFor.loop.name, due_date: draftFor.date }}
          senderName={profile?.display_name ?? ""}
        />
      )}
    </div>
  );
}

function draftKind(l: LoopRow): TemplateKind {
  if (l.template_id === "2") return "insurance_quote";
  return "reminder";
}

function Section({ title, children, empty, tone }: { title: string; children?: React.ReactNode; empty?: string; tone?: "warn" }) {
  return (
    <section className="mt-6">
      <h2 className={`h2 mb-3 ${tone === "warn" ? "text-warn" : ""}`}>{title}</h2>
      {empty ? <p className="card p-4 text-sm text-muted">{empty}</p> : <div className="space-y-3">{children}</div>}
    </section>
  );
}

function QuickLink({ href, icon, title, text }: { href: string; icon: string; title: string; text: string }) {
  return (
    <Link href={href} className="card block p-4 transition hover:border-brand">
      <span className="text-2xl" aria-hidden>{icon}</span>
      <p className="mt-1 font-semibold">{title}</p>
      <p className="muted">{text}</p>
    </Link>
  );
}

function ItemCard({
  item,
  today,
  loop,
  onMark,
  onDraft,
  compact,
}: {
  item: AgendaItem;
  today: string;
  loop?: LoopRow;
  onMark: (i: AgendaItem, s: "done" | "skipped" | "undo") => void;
  onDraft: (l: LoopRow) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tid = loop?.template_id ? Number(loop.template_id) : NaN;
  const template = Number.isInteger(tid) && tid >= 1 && tid <= 7 ? loopTemplateById(tid) : null;
  const d = daysBetween(today, item.date);
  const when = d === 0 ? "Today" : d === 1 ? "Tomorrow" : d < 0 ? `${-d} day${d === -1 ? "" : "s"} ago` : niceDate(item.date);
  const kindBadge =
    item.kind === "loop" ? (loop ? <Badge tone="brand">{tierById(loop.tier).name}</Badge> : null) :
    item.kind === "submission_due" ? <Badge tone="warn">Deadline</Badge> :
    item.kind === "cycle_handoff" ? <Badge tone="warn">Hand-off</Badge> : <Badge tone="bad">Ends</Badge>;

  return (
    <div className={`card p-4 ${item.done ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {kindBadge}
            <span className="text-xs text-muted">
              {when}
              {item.time ? ` · ${item.time}` : ""}
              {item.minutes ? ` · ~${item.minutes} min` : ""}
            </span>
          </div>
          <p className={`mt-1 font-semibold ${item.done ? "line-through" : ""}`}>{item.title}</p>
        </div>
        {item.kind === "loop" && !compact && (
          <div className="flex flex-wrap gap-2">
            {item.done ? (
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => onMark(item, "undo")}>Undo</button>
            ) : (
              <>
                <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => onMark(item, "done")}>Done</button>
                <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => onMark(item, "skipped")}>Skip</button>
              </>
            )}
          </div>
        )}
        {item.kind === "submission_due" && <Link className="btn-ghost px-3 py-1.5 text-xs" href="/submissions">Open</Link>}
        {(item.kind === "cycle_handoff" || item.kind === "cycle_end") && <Link className="btn-ghost px-3 py-1.5 text-xs" href="/loops#cycles">Open</Link>}
      </div>
      {item.kind === "loop" && (
        <>
          <button className="mt-2 text-sm font-medium text-brand" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Hide steps" : "Show me what to do"}
          </button>
          {open && (
            <div className="mt-3 rounded-xl bg-paper p-3">
              {template ? (
                <>
                  <p className="text-sm text-ink-soft">{template.summary}</p>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                    {template.steps.map((s) => <li key={s}>{s}</li>)}
                  </ol>
                </>
              ) : (
                <p className="text-sm text-ink-soft">Your own loop. Do the task, then tap Done.</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <Link className="btn-ghost px-3 py-1.5 text-xs" href={`/timer?minutes=${item.minutes ?? 10}&label=${encodeURIComponent(item.title)}`}>⏱️ Start a {item.minutes ?? 10}-minute timer</Link>
                {loop && (
                  <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => onDraft(loop)}>
                    ✉️ Prepare an email
                  </button>
                )}
                {template?.actionType === "submit_docs" && <Link className="btn-ghost px-3 py-1.5 text-xs" href="/fill">✍️ Fill a form</Link>}
                <HelpTip title="Why these buttons?">The timer keeps the task short. The email is written for you to read and send yourself. Form filling puts your saved details into a PDF or Word file for you to check.</HelpTip>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
