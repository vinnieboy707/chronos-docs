"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useSession, useToast, useVault } from "@/components/providers";
import { CopyButton, HelpTip } from "@/components/ui";
import { passphraseProblem } from "@/lib/crypto/envelope";
import { LOOP_TEMPLATES, TIERS, describeSchedule, googleCalendarTemplateUrl, rruleForSchedule, nextOccurrence, todayInZone } from "@/lib/loops";
import { startLoop } from "@/lib/data/loops";
import { createFeed, feedUrl, readFeedToken, webcalUrl } from "@/lib/data/feed";
import { supabase } from "@/lib/supabase/client";
import { deviceLabel, enablePush, pushSupported, sendTestPush } from "@/lib/push/client";
import type { LoopRow } from "@/lib/data/types";

const STEPS = [
  { id: "welcome", label: "Welcome" },
  { id: "how", label: "How it works" },
  { id: "vault", label: "Your vault" },
  { id: "details", label: "Your details" },
  { id: "loops", label: "Pick loops" },
  { id: "calendar", label: "Calendar" },
  { id: "reminders", label: "Reminders" },
  { id: "finish", label: "Finish" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

/** Guided first-run setup. Every step explains itself and can be skipped and resumed. */
export default function Onboarding() {
  const router = useRouter();
  const { profile, updateProfile } = useSession();
  const [chosen, setChosen] = useState<StepId | null>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("step");
    return STEPS.some((s) => s.id === fromUrl) ? (fromUrl as StepId) : null;
  });
  const saved = profile?.onboarding_step;
  const step: StepId = chosen ?? (STEPS.some((s) => s.id === saved) ? (saved as StepId) : "welcome");

  const index = STEPS.findIndex((s) => s.id === step);
  const go = (to: StepId) => {
    setChosen(to);
    void updateProfile({ onboarding_step: to });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const next = () => go(STEPS[Math.min(index + 1, STEPS.length - 1)]!.id);
  const back = () => go(STEPS[Math.max(index - 1, 0)]!.id);
  const finish = async () => {
    await updateProfile({ onboarded_at: new Date().toISOString(), onboarding_step: null, intro_seen_at: new Date().toISOString() });
    router.push("/today");
  };

  return (
    <div className="mx-auto max-w-2xl">
      <ol className="mb-6 flex flex-wrap gap-1.5" aria-label="Setup progress">
        {STEPS.map((s, n) => (
          <li key={s.id}>
            <button
              onClick={() => go(s.id)}
              className={`chip ${n === index ? "bg-brand text-white" : n < index ? "bg-brand-soft text-brand-ink" : "bg-card text-muted border border-line"}`}
              aria-current={n === index ? "step" : undefined}
            >
              {n < index ? "✓ " : `${n + 1}. `}
              {s.label}
            </button>
          </li>
        ))}
      </ol>
      <div className="mb-6 h-1.5 w-full overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${((index + 1) / STEPS.length) * 100}%` }} />
      </div>

      {step === "welcome" && <Welcome key={profile?.display_name ?? ""} name={profile?.display_name ?? ""} onNext={next} onSaveName={(n) => updateProfile({ display_name: n })} />}
      {step === "how" && <How onNext={next} onBack={back} />}
      {step === "vault" && <VaultStep onNext={next} onBack={back} />}
      {step === "details" && <DetailsStep onNext={next} onBack={back} />}
      {step === "loops" && <LoopsStep onNext={next} onBack={back} />}
      {step === "calendar" && <CalendarStep onNext={next} onBack={back} />}
      {step === "reminders" && <RemindersStep onNext={next} onBack={back} />}
      {step === "finish" && <FinishStep onBack={back} onFinish={finish} />}
    </div>
  );
}

function Nav({ onBack, onNext, nextLabel = "Continue", nextDisabled, skip }: { onBack?: () => void; onNext: () => void; nextLabel?: string; nextDisabled?: boolean; skip?: boolean }) {
  return (
    <div className="mt-6 flex items-center justify-between gap-2">
      {onBack ? (
        <button className="btn-ghost" onClick={onBack}>
          Back
        </button>
      ) : (
        <span />
      )}
      <div className="flex gap-2">
        {skip && (
          <button className="btn-ghost" onClick={onNext}>
            Skip for now
          </button>
        )}
        <button className="btn-primary" onClick={onNext} disabled={nextDisabled}>
          {nextLabel}
        </button>
      </div>
    </div>
  );
}

function Welcome({ name, onNext, onSaveName }: { name: string; onNext: () => void; onSaveName: (n: string) => Promise<void> }) {
  const [value, setValue] = useState(name);
  return (
    <section className="card p-6">
      <p className="text-4xl" aria-hidden>
        👋
      </p>
      <h1 className="h1 mt-2">Welcome. Let&apos;s set up your secretary.</h1>
      <p className="mt-3 text-ink-soft">
        This takes about five minutes. You&apos;ll lock your private details with a passphrase, choose the repeating tasks you want help with, and put them on your calendar with reminders. You can skip anything and come back later.
      </p>
      <ul className="mt-4 space-y-2 text-sm text-ink-soft">
        <li>✅ Nothing is sent, signed or submitted for you. Ever.</li>
        <li>✅ Your private details are encrypted on this device before they&apos;re saved.</li>
        <li>✅ Every screen has a ? button that explains it in plain words.</li>
      </ul>
      <label className="label mt-6" htmlFor="name">
        What should the app call you?
      </label>
      <input id="name" className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Your first name" maxLength={80} />
      <Nav
        onNext={async () => {
          if (value.trim() && value.trim() !== name) await onSaveName(value.trim());
          onNext();
        }}
        nextLabel="Let's begin"
      />
    </section>
  );
}

function How({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const blocks = [
    { icon: "📦", title: "Things you have", text: "Your phone, car, bank account, business. The things that bills and trials attach to." },
    { icon: "📏", title: "The rules", text: "How long a trial lasts, how many days' warning you need, and how long before you can use the same offer again." },
    { icon: "⏳", title: "The clocks", text: "Each trial, policy or application has a start, a warning day and a hard end. The app watches every clock." },
    { icon: "🙋", title: "Your checkpoint", text: "Two days before, one day before and on the day, it reminds you. The final step is always yours." },
  ];
  const [open, setOpen] = useState(0);
  return (
    <section className="card p-6">
      <h1 className="h1">How it works, in four pieces</h1>
      <p className="mt-2 text-ink-soft">Every bill, trial, grant or deadline is made of the same four pieces. Tap each one.</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {blocks.map((b, i) => (
          <button key={b.title} onClick={() => setOpen(i)} className={`rounded-2xl border p-4 text-left transition ${open === i ? "border-brand bg-brand-soft" : "border-line bg-card hover:bg-paper"}`}>
            <span className="text-2xl" aria-hidden>
              {b.icon}
            </span>
            <p className="mt-1 font-semibold">
              {i + 1}. {b.title}
            </p>
            {open === i && <p className="mt-1 text-sm text-ink-soft">{b.text}</p>}
          </button>
        ))}
      </div>
      <div className="mt-6 rounded-2xl bg-paper p-4">
        <p className="font-semibold">The six areas the app can watch</p>
        <ul className="mt-2 grid gap-1 text-sm text-ink-soft sm:grid-cols-2">
          {TIERS.map((t) => (
            <li key={t.id}>
              <span className="font-semibold text-ink">{t.name}:</span> {t.summary}
            </li>
          ))}
        </ul>
      </div>
      <Nav onBack={onBack} onNext={onNext} nextLabel="Makes sense" />
    </section>
  );
}

function VaultStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const vault = useVault();
  const toast = useToast();
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = pass ? passphraseProblem(pass) : null;

  if (vault.status === "unlocked" || vault.status === "locked") {
    return (
      <section className="card p-6">
        <h1 className="h1">Your vault is set up 🔐</h1>
        <p className="mt-2 text-ink-soft">
          {vault.status === "unlocked" ? "It's unlocked right now, so the next steps can save your details." : "It's locked. Unlock it on the next screens when asked."}
        </p>
        <Nav onBack={onBack} onNext={onNext} />
      </section>
    );
  }

  return (
    <section className="card p-6">
      <h1 className="h1">
        Choose your vault passphrase
        <HelpTip title="Why a second password?">
          Your sign-in password gets you into the app. The vault passphrase locks your private details, money figures and documents. They&apos;re scrambled on this device before they&apos;re saved, so even the database owner can&apos;t read them.
        </HelpTip>
      </h1>
      <p className="mt-2 text-ink-soft">A short sentence you&apos;ll remember is best, like &quot;my blue car loves tacos&quot;. At least 12 characters.</p>
      <form
        className="mt-5 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          if (pass !== again) return setError("The two entries don't match.");
          setBusy(true);
          try {
            await vault.create(pass, remember);
            setPass("");
            setAgain("");
            toast("Vault created and unlocked", "ok");
            onNext();
          } catch (err) {
            setError(err instanceof Error ? err.message : "That didn't work.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <div>
          <label className="label" htmlFor="p1">
            Passphrase
          </label>
          <input id="p1" type="password" autoComplete="new-password" className="input" value={pass} onChange={(e) => setPass(e.target.value)} />
          {problem && <p className="mt-1 text-sm text-warn">{problem}</p>}
          {pass && !problem && <p className="mt-1 text-sm text-ok">Strong enough.</p>}
        </div>
        <div>
          <label className="label" htmlFor="p2">
            Type it again
          </label>
          <input id="p2" type="password" autoComplete="new-password" className="input" value={again} onChange={(e) => setAgain(e.target.value)} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>
            I&apos;ve written it down or saved it in my password manager. <strong>If it&apos;s lost, nobody can recover the locked data.</strong>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-ink-soft">
          <input type="checkbox" className="mt-1" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Keep it unlocked on this device (only on your own phone or computer).</span>
        </label>
        {error && <p className="rounded-lg bg-bad-soft p-2 text-sm text-bad">{error}</p>}
        <div className="flex items-center justify-between">
          <button type="button" className="btn-ghost" onClick={onBack}>
            Back
          </button>
          <button className="btn-primary" disabled={busy || !saved || !!problem || !pass || !again}>
            {busy ? "Creating… a few seconds" : "Create my vault"}
          </button>
        </div>
      </form>
    </section>
  );
}

const QUICK_FIELDS: Array<{ key: string; label: string; type?: string; auto?: string }> = [
  { key: "first_name", label: "First name", auto: "given-name" },
  { key: "last_name", label: "Last name", auto: "family-name" },
  { key: "email", label: "Email", type: "email", auto: "email" },
  { key: "phone", label: "Phone", type: "tel", auto: "tel" },
  { key: "street_address", label: "Street address", auto: "address-line1" },
  { key: "city", label: "City", auto: "address-level2" },
  { key: "state", label: "State", auto: "address-level1" },
  { key: "zip", label: "ZIP code", auto: "postal-code" },
];

function DetailsStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const vault = useVault();
  const { user } = useSession();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [version, setVersion] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (vault.status !== "unlocked" || !user) return;
    void (async () => {
      const { data } = await supabase().from("sec_vault").select("enc,version").maybeSingle();
      if (data) {
        setValues(await vault.open<Record<string, string>>(`sec_vault:${user.id}`, data.enc));
        setVersion(data.version);
      }
    })();
  }, [vault, user]);

  if (vault.status !== "unlocked") {
    return (
      <section className="card p-6">
        <h1 className="h1">Your details</h1>
        <p className="mt-2 text-ink-soft">Unlock or create your vault first, then come back here. You can also add details later from the Vault page.</p>
        <Nav onBack={onBack} onNext={onNext} nextLabel="Skip for now" />
      </section>
    );
  }

  return (
    <section className="card p-6">
      <h1 className="h1">Add the basics forms ask for</h1>
      <p className="mt-2 text-ink-soft">
        These fill in automatically when you upload a form. Add more, like ID numbers or business details, any time from the Vault. Leave blank anything you&apos;d rather type yourself.
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {QUICK_FIELDS.map((f) => (
          <div key={f.key} className={f.key === "street_address" ? "sm:col-span-2" : ""}>
            <label className="label" htmlFor={`q-${f.key}`}>
              {f.label}
            </label>
            <input id={`q-${f.key}`} className="input" type={f.type ?? "text"} autoComplete={f.auto} value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          </div>
        ))}
      </div>
      <Nav
        onBack={onBack}
        skip
        nextLabel={busy ? "Saving…" : "Save and continue"}
        nextDisabled={busy}
        onNext={async () => {
          if (!user) return;
          setBusy(true);
          try {
            const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
            const enc = await vault.seal(`sec_vault:${user.id}`, clean);
            const { error } =
              version === null
                ? await supabase().from("sec_vault").insert({ user_id: user.id, enc, version: 1 })
                : await supabase().from("sec_vault").update({ enc, version: version + 1 }).eq("user_id", user.id).eq("version", version);
            if (error) throw new Error("Couldn't save. Try again.");
            toast("Details saved, encrypted", "ok");
            onNext();
          } catch (err) {
            toast(err instanceof Error ? err.message : "Couldn't save.", "bad");
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
}

function LoopsStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const toast = useToast();
  const [existing, setExisting] = useState<LoopRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const today = todayInZone();

  useEffect(() => {
    void supabase()
      .from("sec_loops")
      .select("*")
      .then(({ data }) => setExisting((data ?? []) as LoopRow[]));
  }, []);
  const running = useMemo(() => new Set(existing.map((l) => Number(l.template_id))), [existing]);

  return (
    <section className="card p-6">
      <h1 className="h1">
        Pick the loops you want
        <HelpTip title="What's a loop?">A loop is a short task that repeats on a set day, like checking grant portals on the 1st of every month. It reminds you ahead of time and shows the steps.</HelpTip>
      </h1>
      <p className="mt-2 text-ink-soft">Each one takes 5 to 10 minutes and lands on its own day, so no day gets heavy. Start with two or three; you can add more anytime.</p>
      <div className="mt-5 space-y-3">
        {LOOP_TEMPLATES.map((t) => {
          const on = picked.has(t.id);
          const already = running.has(t.id);
          return (
            <label key={t.id} className={`flex cursor-pointer gap-3 rounded-2xl border p-4 ${already ? "border-ok bg-ok-soft" : on ? "border-brand bg-brand-soft" : "border-line hover:bg-paper"}`}>
              <input
                type="checkbox"
                className="mt-1"
                disabled={already}
                checked={on || already}
                onChange={(e) => setPicked((p) => {
                  const n = new Set(p);
                  if (e.target.checked) n.add(t.id);
                  else n.delete(t.id);
                  return n;
                })}
              />
              <span>
                <span className="block font-semibold">
                  {t.name} {already && <span className="chip ml-1 bg-ok text-white">Running</span>}
                </span>
                <span className="block text-sm text-ink-soft">{t.summary}</span>
                <span className="mt-1 block text-xs text-muted">
                  {describeSchedule(t.schedule)} at {t.time} · about {t.minutes} min · first one {nextOccurrence(t.schedule, today, true)}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      <Nav
        onBack={onBack}
        skip={picked.size === 0}
        nextLabel={busy ? "Starting…" : picked.size ? `Start ${picked.size} loop${picked.size > 1 ? "s" : ""}` : "Continue"}
        nextDisabled={busy}
        onNext={async () => {
          if (picked.size === 0) return onNext();
          setBusy(true);
          try {
            for (const id of picked) await startLoop(LOOP_TEMPLATES.find((t) => t.id === id)!, today);
            toast(`${picked.size} loop${picked.size > 1 ? "s" : ""} started`, "ok");
            onNext();
          } catch (err) {
            toast(err instanceof Error ? err.message : "Couldn't start loops.", "bad");
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
}

function CalendarStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const vault = useVault();
  const { user, profile, refreshProfile } = useSession();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [loops, setLoops] = useState<LoopRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void supabase().from("sec_loops").select("*").eq("status", "active").then(({ data }) => setLoops((data ?? []) as LoopRow[]));
  }, []);
  useEffect(() => {
    if (vault.status === "unlocked" && user) void readFeedToken(user.id, profile?.prefs, vault.open).then(setToken);
  }, [vault.status, vault.open, user, profile?.prefs]);

  return (
    <section className="card p-6">
      <h1 className="h1">Put everything on your calendar</h1>
      <p className="mt-2 text-ink-soft">
        Your private calendar link adds every loop, trial end and deadline to Google Calendar (or any calendar app), each with alarms 2 days before, 1 day before and on the day. It updates by itself when you add loops.
      </p>
      {vault.status !== "unlocked" ? (
        <p className="mt-4 rounded-xl bg-warn-soft p-3 text-sm text-warn">Unlock your vault to create the link (it&apos;s stored encrypted so only you can see it again).</p>
      ) : token ? (
        <div className="mt-5 space-y-3">
          <div className="rounded-xl bg-paper p-3">
            <p className="text-xs font-semibold text-muted">Your private calendar link</p>
            <p className="mt-1 break-all font-mono text-xs">{feedUrl(token)}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <CopyButton value={feedUrl(token)} label="Copy link" />
              <a className="btn-ghost px-3 py-1.5 text-xs" href={webcalUrl(token)}>
                Open in my phone&apos;s calendar
              </a>
            </div>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-soft">
            <li>Tap Copy link above.</li>
            <li>
              Tap the button below to open Google Calendar&apos;s <strong>Add from URL</strong> page.
            </li>
            <li>Paste the link and tap Add calendar. Done: Google refreshes it every few hours.</li>
          </ol>
          <a className="btn-primary" href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noreferrer">
            Open Google Calendar: Add from URL
          </a>
        </div>
      ) : (
        <button
          className="btn-primary mt-5"
          disabled={busy}
          onClick={async () => {
            if (!user) return;
            setBusy(true);
            try {
              const r = await createFeed(user.id, vault.seal, profile?.prefs ?? {});
              setToken(r.token);
              await refreshProfile();
              toast("Private calendar link created", "ok");
            } catch (err) {
              toast(err instanceof Error ? err.message : "Couldn't create it.", "bad");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Creating…" : "Create my private link"}
        </button>
      )}
      {loops.length > 0 && (
        <details className="mt-6 rounded-xl border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Or add loops one at a time to Google Calendar</summary>
          <p className="mt-2 text-xs text-muted">Each button opens a filled-in repeating event. Check it and tap Save in Google.</p>
          <div className="mt-2 flex flex-col gap-2">
            {loops.map((l) => (
              <a
                key={l.id}
                className="btn-ghost justify-start text-left text-xs"
                target="_blank"
                rel="noreferrer"
                href={googleCalendarTemplateUrl({
                  title: l.name,
                  details: "From Secretary. Open the app for the steps.",
                  start: { date: nextOccurrence(l.schedule, todayInZone(), true), time: l.start_time },
                  end: { date: nextOccurrence(l.schedule, todayInZone(), true), time: addMinutes(l.start_time, l.minutes) },
                  recur: safeRrule(l),
                })}
              >
                ➕ {l.name}
              </a>
            ))}
          </div>
        </details>
      )}
      <Nav onBack={onBack} onNext={onNext} skip={!token} />
    </section>
  );
}

function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.min(23 * 60 + 59, h! * 60 + m! + minutes);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function safeRrule(l: LoopRow): string | undefined {
  try {
    return rruleForSchedule(l.schedule);
  } catch {
    return undefined;
  }
}

function RemindersStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const toast = useToast();
  const [state, setState] = useState<"idle" | "on" | "busy">("idle");
  const supported = typeof window !== "undefined" && pushSupported();
  return (
    <section className="card p-6">
      <h1 className="h1">Get a nudge on your phone</h1>
      <p className="mt-2 text-ink-soft">Each morning at 9 the app can buzz your phone when something is due, even with the app closed. The message never shows names or amounts, just how many things need you.</p>
      {!supported && (
        <p className="mt-4 rounded-xl bg-warn-soft p-3 text-sm text-warn">
          This browser can&apos;t receive reminders. On iPhone, add the app to your Home Screen from Safari&apos;s Share menu and open it from there. Your calendar alarms still work either way.
        </p>
      )}
      {supported && (
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            className="btn-primary"
            disabled={state !== "idle"}
            onClick={async () => {
              setState("busy");
              try {
                await enablePush(deviceLabel());
                setState("on");
                toast("Reminders are on for this device", "ok");
              } catch (err) {
                setState("idle");
                toast(err instanceof Error ? err.message : "Couldn't turn them on.", "bad");
              }
            }}
          >
            {state === "on" ? "Reminders on ✓" : state === "busy" ? "Asking your phone…" : "Turn on reminders"}
          </button>
          {state === "on" && (
            <button
              className="btn-ghost"
              onClick={async () => {
                try {
                  const n = await sendTestPush();
                  toast(n ? "Test sent. It should arrive in a few seconds." : "No device received it.", n ? "ok" : "bad");
                } catch (err) {
                  toast(err instanceof Error ? err.message : "Test failed.", "bad");
                }
              }}
            >
              Send a test reminder
            </button>
          )}
        </div>
      )}
      <Nav onBack={onBack} onNext={onNext} skip={state !== "on"} />
    </section>
  );
}

function FinishStep({ onBack, onFinish }: { onBack: () => void; onFinish: () => Promise<void> }) {
  return (
    <section className="card p-6">
      <p className="text-4xl" aria-hidden>
        🎉
      </p>
      <h1 className="h1 mt-2">You&apos;re set up</h1>
      <p className="mt-2 text-ink-soft">Here&apos;s how a normal week looks from here:</p>
      <ul className="mt-4 space-y-3 text-sm">
        <li className="rounded-xl bg-paper p-3">
          <strong>☀️ Today</strong> shows what&apos;s due and the exact steps. Tap Done when you&apos;ve finished one.
        </li>
        <li className="rounded-xl bg-paper p-3">
          <strong>✍️ Fill a form</strong> takes any PDF or Word form and fills in your details for you to check and download.
        </li>
        <li className="rounded-xl bg-paper p-3">
          <strong>📨 Submissions</strong> tracks grants and applications from draft to decision, with deadlines on your calendar.
        </li>
        <li className="rounded-xl bg-paper p-3">
          <strong>✅ Your actions</strong> lists the few setup steps only you can do, each with a link and copy buttons.
        </li>
      </ul>
      <div className="mt-6 flex items-center justify-between">
        <button className="btn-ghost" onClick={onBack}>
          Back
        </button>
        <div className="flex gap-2">
          <Link className="btn-ghost" href="/actions">
            See Your actions
          </Link>
          <button className="btn-primary" onClick={() => void onFinish()}>
            Go to Today
          </button>
        </div>
      </div>
    </section>
  );
}
