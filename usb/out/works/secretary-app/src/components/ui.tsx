"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useToast, useVault } from "./providers";

/** Copies text to the clipboard and confirms it. Never shows the value in the toast. */
export function CopyButton({ value, label = "Copy", className = "" }: { value: string | null; label?: string; className?: string }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      disabled={!value}
      className={`btn-ghost px-3 py-1.5 text-xs ${className}`}
      onClick={async () => {
        if (!value) return;
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          const ta = document.createElement("textarea");
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        setDone(true);
        toast("Copied to your clipboard", "ok");
        setTimeout(() => setDone(false), 1800);
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

/** A small "?" that opens a plain-English explanation. */
export function HelpTip({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span ref={ref} className="relative inline-block align-middle">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Help: ${title}`}
        onClick={() => setOpen((o) => !o)}
        className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line bg-card text-[11px] font-bold text-muted hover:text-brand"
      >
        ?
      </button>
      {open && (
        <span
          id={id}
          role="dialog"
          className="absolute left-1/2 top-7 z-40 block w-72 -translate-x-1/2 rounded-xl border border-line bg-card p-3 text-left text-sm font-normal text-ink-soft shadow-xl"
        >
          <span className="mb-1 block font-semibold text-ink">{title}</span>
          {children}
        </span>
      )}
    </span>
  );
}

/** Page title, one-line purpose and an optional help tip. */
export function PageHeader({ title, purpose, help, actions }: { title: string; purpose: string; help?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="h1">
          {title}
          {help && <HelpTip title={`About ${title}`}>{help}</HelpTip>}
        </h1>
        <p className="mt-1 max-w-2xl text-ink-soft">{purpose}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Friendly empty state with one next step. */
export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 p-8 text-center">
      <p className="h2">{title}</p>
      <p className="muted max-w-md">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Colored pill. */
export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "ok" | "warn" | "bad" | "brand"; children: ReactNode }) {
  const cls = {
    neutral: "bg-paper text-ink-soft border border-line",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
    brand: "bg-brand-soft text-brand-ink",
  }[tone];
  return <span className={`chip ${cls}`}>{children}</span>;
}

/** Accessible modal dialog. */
export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-line bg-card p-0 text-ink shadow-2xl backdrop:bg-black/40"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 className="h2">{title}</h2>
        <button type="button" onClick={onClose} className="btn-ghost px-2 py-1 text-xs" aria-label="Close">
          Close
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto px-5 py-4">{children}</div>
    </dialog>
  );
}

/** Big number with a caption. */
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="muted">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Shows children only when the vault is unlocked; otherwise a friendly unlock or create form. */
export function VaultGate({ children, reason }: { children: ReactNode; reason: string }) {
  const vault = useVault();
  const [pass, setPass] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (vault.status === "unlocked") return <>{children}</>;
  if (vault.status === "loading") return <div className="card animate-pulse p-8 text-center text-muted">Loading…</div>;
  if (vault.status === "none") {
    return (
      <EmptyState
        title="Set up your private vault first"
        text={`${reason} It takes about a minute: you choose a passphrase that only you know.`}
        action={
          <Link className="btn-primary" href="/onboarding?step=vault">
            Set up my vault
          </Link>
        }
      />
    );
  }
  return (
    <form
      className="card mx-auto max-w-md p-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await vault.unlock(pass, remember);
          setPass("");
        } catch (err) {
          setError(err instanceof Error ? err.message : "That didn't work.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="h2">Unlock your vault</p>
      <p className="muted mt-1">{reason}</p>
      <label className="label mt-4" htmlFor="unlock-pass">
        Vault passphrase
      </label>
      <input id="unlock-pass" type="password" autoComplete="current-password" className="input" value={pass} onChange={(e) => setPass(e.target.value)} required />
      <label className="mt-3 flex items-start gap-2 text-sm text-ink-soft">
        <input type="checkbox" className="mt-1" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <span>Keep unlocked on this device. Only choose this on your own phone or computer.</span>
      </label>
      {error && <p className="mt-3 rounded-lg bg-bad-soft p-2 text-sm text-bad">{error}</p>}
      <button className="btn-primary mt-4 w-full" disabled={busy || pass.length === 0}>
        {busy ? "Unlocking… this takes a second" : "Unlock"}
      </button>
    </form>
  );
}

/** Format a YYYY-MM-DD date for people. */
export function niceDate(ymd: string | null | undefined, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1, 12)).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}
