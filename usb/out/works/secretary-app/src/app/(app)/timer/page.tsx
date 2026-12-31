"use client";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/providers";
import { HelpTip, PageHeader } from "@/components/ui";

function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.35, 0.7].forEach((t, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = [880, 660, 990][i]!;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.32);
    });
  } catch {
    /* no audio available */
  }
}

function notify(title: string, body: string) {
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    void navigator.serviceWorker?.getRegistration("/").then((reg) => {
      if (reg) void reg.showNotification(title, { body, icon: "/icons/icon-192.png" });
      else new Notification(title, { body });
    });
  }
  if ("vibrate" in navigator) navigator.vibrate?.([200, 100, 200]);
}

interface Alarm {
  id: number;
  at: string; // HH:MM
  label: string;
  fired: boolean;
}

/** Focus timer for a loop's few minutes, plus same-day alarms while the app is open. */
export default function TimerPage() {
  const toast = useToast();
  const [initial] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    const m = Number(q.get("minutes"));
    return { seconds: m > 0 && m <= 240 ? Math.round(m * 60) : 10 * 60, label: (q.get("label") ?? "Focus").slice(0, 80) };
  });
  const [label, setLabel] = useState(initial.label);
  const [total, setTotal] = useState(initial.seconds);
  const [left, setLeft] = useState(initial.seconds);
  const [running, setRunning] = useState(false);
  const endAt = useRef<number | null>(null);
  const [alarms, setAlarms] = useState<Alarm[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("alarms") ?? "[]") as Alarm[];
    } catch {
      return [];
    }
  });
  const [alarmAt, setAlarmAt] = useState("09:00");
  const [alarmLabel, setAlarmLabel] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("alarms", JSON.stringify(alarms));
    } catch {
      /* ignore */
    }
  }, [alarms]);

  useEffect(() => {
    const t = setInterval(() => {
      if (running && endAt.current) {
        const s = Math.max(0, Math.round((endAt.current - Date.now()) / 1000));
        setLeft(s);
        if (s === 0) {
          setRunning(false);
          endAt.current = null;
          chime();
          notify("Time's up", `${label}: your ${Math.round(total / 60)} minutes are done.`);
          toast("Time's up. Nice work.", "ok");
        }
      }
      const now = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
      setAlarms((list) => {
        let changed = false;
        const next = list.map((a) => {
          if (!a.fired && a.at === now) {
            changed = true;
            chime();
            notify("Alarm", a.label || "Your alarm");
            return { ...a, fired: true };
          }
          return a;
        });
        return changed ? next : list;
      });
    }, 500);
    return () => clearInterval(t);
  }, [running, label, total, toast]);

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  const pct = total ? ((total - left) / total) * 100 : 0;

  return (
    <div>
      <PageHeader
        title="Timer"
        purpose="Keep each loop short. Start a focus timer for its few minutes, or set an alarm for later today."
        help="The timer and alarms ring while this app is open (keep the tab open or the app on screen). For alarms that ring even when your phone is locked, use the calendar link: every loop already has alarms 2 days before, 1 day before and on the day."
      />
      <section className="card mx-auto max-w-md p-6 text-center">
        <input className="input text-center font-semibold" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="What are you working on?" />
        <div className="relative mx-auto mt-6 h-56 w-56">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
            <circle cx="50" cy="50" r="45" fill="none" stroke="var(--color-line)" strokeWidth="6" />
            <circle cx="50" cy="50" r="45" fill="none" stroke="var(--color-brand)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(pct / 100) * 282.7} 282.7`} />
          </svg>
          <p className="absolute inset-0 flex items-center justify-center font-mono text-5xl font-bold" aria-live="polite">
            {mm}:{ss}
          </p>
        </div>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {[5, 10, 15, 25].map((m) => (
            <button key={m} className="chip border border-line bg-card px-3 py-1.5" disabled={running} onClick={() => { setTotal(m * 60); setLeft(m * 60); }}>
              {m} min
            </button>
          ))}
        </div>
        <div className="mt-5 flex justify-center gap-2">
          {running ? (
            <button className="btn-ghost" onClick={() => { setRunning(false); endAt.current = null; }}>Pause</button>
          ) : (
            <button
              className="btn-primary"
              disabled={left === 0}
              onClick={() => {
                if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
                endAt.current = Date.now() + left * 1000;
                setRunning(true);
              }}
            >
              {left === total ? "Start" : "Resume"}
            </button>
          )}
          <button className="btn-ghost" onClick={() => { setRunning(false); endAt.current = null; setLeft(total); }}>Reset</button>
        </div>
      </section>

      <section className="card mx-auto mt-6 max-w-md p-5">
        <h2 className="h2">
          Alarms for today
          <HelpTip title="Do these ring when the app is closed?">No: browsers only ring while the app is open. Your calendar alarms and morning reminders work when it&apos;s closed.</HelpTip>
        </h2>
        <div className="mt-3 flex gap-2">
          <input type="time" className="input w-32" value={alarmAt} onChange={(e) => setAlarmAt(e.target.value)} aria-label="Alarm time" />
          <input className="input" placeholder="What for?" value={alarmLabel} onChange={(e) => setAlarmLabel(e.target.value)} />
          <button className="btn-primary" onClick={() => { setAlarms((a) => [...a, { id: Date.now(), at: alarmAt, label: alarmLabel.trim(), fired: false }]); setAlarmLabel(""); }}>Add</button>
        </div>
        <ul className="mt-3 space-y-2">
          {alarms.map((a) => (
            <li key={a.id} className="flex items-center justify-between rounded-xl bg-paper px-3 py-2 text-sm">
              <span className={a.fired ? "text-muted line-through" : ""}>
                <span className="font-mono font-semibold">{a.at}</span> {a.label}
              </span>
              <button className="text-xs text-muted" onClick={() => setAlarms((l) => l.filter((x) => x.id !== a.id))}>Remove</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
