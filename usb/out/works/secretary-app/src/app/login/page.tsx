"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";

type Mode = "signin" | "signup" | "reset";

function nextPath(): string {
  if (typeof window === "undefined") return "/today";
  const n = new URLSearchParams(window.location.search).get("next") ?? "/today";
  return n.startsWith("/") && !n.startsWith("//") ? n : "/today";
}

/** Sign in, first-time account creation, and password reset. */
export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const sb = supabase();
    const origin = window.location.origin;
    try {
      if (mode === "signin") {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error(error.message.includes("confirm") ? "Please confirm your email first: open the link we sent you." : "That email and password didn't match.");
        router.replace(nextPath());
        router.refresh();
      } else if (mode === "signup") {
        if (password.length < 10) throw new Error("Use at least 10 characters for your sign-in password.");
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${origin}/auth/callback?next=/onboarding` } });
        if (error) throw new Error(/closed|Database error/i.test(error.message) ? "This app is private. Only its owner's email address can create an account." : error.message);
        if (data.session) router.replace("/onboarding");
        else setMsg({ tone: "ok", text: "Check your email and tap the confirmation link. If the link opens a page that doesn't load, come back here and sign in: your account is confirmed either way." });
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/callback?next=/settings%23password` });
        if (error) throw new Error("Couldn't send the reset email. Try again in a minute.");
        setMsg({ tone: "ok", text: "If that address has an account, a reset link is on its way." });
      }
    } catch (err) {
      setMsg({ tone: "bad", text: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-6 flex items-center justify-center gap-2 font-bold">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">S</span>
          Secretary
        </Link>
        <form onSubmit={submit} className="card p-6">
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-paper p-1 text-sm font-semibold">
            {(["signin", "signup"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-lg py-2 ${mode === m ? "bg-card shadow-sm" : "text-muted"}`}>
                {m === "signin" ? "Sign in" : "First time here"}
              </button>
            ))}
          </div>
          {mode === "signup" && (
            <p className="mb-4 rounded-xl bg-brand-soft p-3 text-sm text-brand-ink">
              Create your sign-in once. This is separate from your vault passphrase, which you&apos;ll set next and which locks your private details.
            </p>
          )}
          {mode === "reset" && <p className="mb-4 text-sm text-ink-soft">Enter your email and we&apos;ll send a link to choose a new sign-in password.</p>}
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required />
          {mode !== "reset" && (
            <>
              <label className="label mt-4" htmlFor="password">Sign-in password</label>
              <input
                id="password"
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </>
          )}
          {msg && <p className={`mt-4 rounded-lg p-3 text-sm ${msg.tone === "ok" ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}>{msg.text}</p>}
          <button className="btn-primary mt-5 w-full" disabled={busy}>
            {busy ? "One moment…" : mode === "signin" ? "Sign in" : mode === "signup" ? "Create my account" : "Send reset link"}
          </button>
          <div className="mt-4 text-center text-sm">
            {mode === "reset" ? (
              <button type="button" className="text-brand" onClick={() => setMode("signin")}>Back to sign in</button>
            ) : (
              <button type="button" className="text-brand" onClick={() => setMode("reset")}>Forgot your password?</button>
            )}
          </div>
        </form>
        <p className="mt-4 text-center text-xs text-muted">Private app. Sign-ups are limited to the owner&apos;s address.</p>
      </div>
    </main>
  );
}
