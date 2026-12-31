"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useSession, useVault } from "./providers";

export const NAV = [
  { href: "/today", label: "Today", icon: "☀️", hint: "What needs you now" },
  { href: "/loops", label: "Loops", icon: "🔁", hint: "Repeating money-saving tasks" },
  { href: "/calendar", label: "Calendar", icon: "📅", hint: "Everything on dates, with alarms" },
  { href: "/fill", label: "Fill a form", icon: "✍️", hint: "Prefill PDFs and Word files" },
  { href: "/submissions", label: "Submissions", icon: "📨", hint: "Grants and applications" },
  { href: "/money", label: "Money", icon: "💵", hint: "Your private ledger" },
  { href: "/documents", label: "Documents", icon: "🗂️", hint: "Encrypted file cabinet" },
  { href: "/timer", label: "Timer", icon: "⏱️", hint: "Focus timer and alarms" },
  { href: "/actions", label: "Your actions", icon: "✅", hint: "Steps only you can do" },
  { href: "/vault", label: "Vault", icon: "🔐", hint: "Details for form filling" },
  { href: "/settings", label: "Settings", icon: "⚙️", hint: "Reminders, passphrase, export" },
  { href: "/help", label: "Help", icon: "💡", hint: "Plain-English guide" },
] as const;

const MOBILE = ["/today", "/loops", "/fill", "/money"];

/** Sidebar on wide screens, bottom bar on phones; redirects to onboarding until it's done. */
export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { user, profile, loading, signOut } = useSession();
  const vault = useVault();
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [loading, user, path, router]);

  useEffect(() => {
    if (profile && !profile.onboarded_at && !path.startsWith("/onboarding") && !path.startsWith("/help")) {
      router.replace("/onboarding");
    }
  }, [profile, path, router]);

  if (loading || !user) return <div className="flex min-h-dvh items-center justify-center text-muted">Loading…</div>;

  const active = (href: string) => path === href || path.startsWith(`${href}/`);

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-card px-3 py-5 lg:flex">
        <Link href="/today" className="mb-6 flex items-center gap-2 px-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-lg text-white">S</span>
          <span>
            <span className="block font-bold leading-tight">Secretary</span>
            <span className="block text-xs text-muted">your money and paperwork loops</span>
          </span>
        </Link>
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              title={n.hint}
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                active(n.href) ? "bg-brand-soft text-brand-ink" : "text-ink-soft hover:bg-paper"
              }`}
            >
              <span aria-hidden>{n.icon}</span>
              {n.label}
            </Link>
          ))}
        </nav>
        <VaultChip status={vault.status} onLock={vault.lock} />
        <button onClick={signOut} className="mt-2 rounded-xl px-3 py-2 text-left text-sm text-muted hover:bg-paper">
          Sign out
        </button>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-card/90 px-4 py-3 backdrop-blur lg:hidden">
          <Link href="/today" className="flex items-center gap-2 font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-white">S</span>
            Secretary
          </Link>
          <VaultChip status={vault.status} onLock={vault.lock} compact />
        </header>
        <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-6 sm:px-6 lg:pb-12">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        {NAV.filter((n) => MOBILE.includes(n.href)).map((n) => (
          <Link key={n.href} href={n.href} onClick={() => setMore(false)} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active(n.href) ? "text-brand" : "text-muted"}`}>
            <span aria-hidden className="text-lg">
              {n.icon}
            </span>
            {n.label}
          </Link>
        ))}
        <button onClick={() => setMore((m) => !m)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted" aria-expanded={more}>
          <span aria-hidden className="text-lg">
            ☰
          </span>
          More
        </button>
      </nav>
      {more && (
        <div className="fixed inset-x-0 bottom-16 z-40 mx-3 grid grid-cols-2 gap-2 rounded-2xl border border-line bg-card p-3 shadow-2xl lg:hidden">
          {NAV.filter((n) => !MOBILE.includes(n.href)).map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setMore(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-paper">
              <span aria-hidden>{n.icon}</span>
              {n.label}
            </Link>
          ))}
          <button onClick={signOut} className="col-span-2 rounded-xl px-3 py-2.5 text-left text-sm text-muted hover:bg-paper">
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function VaultChip({ status, onLock, compact }: { status: string; onLock: () => Promise<void>; compact?: boolean }) {
  if (status === "unlocked") {
    return (
      <button onClick={() => void onLock()} className={`chip bg-ok-soft text-ok ${compact ? "" : "mx-3 justify-center py-1.5"}`} title="Lock your vault now">
        🔓 Vault unlocked · Lock
      </button>
    );
  }
  if (status === "locked") return <span className={`chip bg-warn-soft text-warn ${compact ? "" : "mx-3 justify-center py-1.5"}`}>🔒 Vault locked</span>;
  return null;
}
