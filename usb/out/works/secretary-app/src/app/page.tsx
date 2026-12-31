"use client";
import Link from "next/link";
import { useState } from "react";
import { useSession } from "@/components/providers";

const SLIDES = [
  {
    icon: "🧠",
    title: "The problem",
    text: "Bills renew, free trials start charging, grant portals open for a few weeks, insurance quietly gets pricier, and return windows close. Nobody can hold twenty deadlines in their head. When it gets overwhelming, money leaks.",
  },
  {
    icon: "🔁",
    title: "The idea: small loops",
    text: "Every one of those things follows the same pattern: a start, a warning date, and a hard end. Secretary turns each into a short repeating task, a loop, usually 5 to 10 minutes, spread across the month so no day is heavy.",
  },
  {
    icon: "⏰",
    title: "It reminds you in time",
    text: "Two days before, one day before and on the day, your calendar and phone remind you with the exact steps. You choose which loops to run, and they go straight onto your Google Calendar.",
  },
  {
    icon: "✍️",
    title: "It does the paperwork prep",
    text: "Upload a PDF or Word form and it fills in your name, address and other details for you to check. It drafts emails you read and send. It tracks grants and applications from draft to decision.",
  },
  {
    icon: "💵",
    title: "It keeps the books",
    text: "A private ledger shows what you saved, earned, spent and were awarded, linked to each loop and application, so you can see what's actually working.",
  },
  {
    icon: "🛡️",
    title: "You stay in control",
    text: "Your private details are locked with a passphrase only you know, before they ever leave your device. Secretary never sends an email, signs anything or submits a form for you. It gets everything ready; you press the final button.",
  },
];

/** Public introduction: what the app is for, explained from scratch, leading to sign-in and onboarding. */
export default function Intro() {
  const { user } = useSession();
  const [i, setI] = useState(0);
  const slide = SLIDES[i]!;
  const last = i === SLIDES.length - 1;

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col px-5 py-8">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-white">S</span>
          Secretary
        </div>
        <Link href={user ? "/today" : "/login"} className="btn-ghost text-xs">
          {user ? "Open the app" : "Sign in"}
        </Link>
      </header>

      <section className="mt-10 text-center">
        <p className="chip mx-auto bg-brand-soft text-brand-ink">A secretary for your money and paperwork</p>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-5xl">Stop missing the deadlines that cost you money.</h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-ink-soft">
          Secretary watches your bills, trials, grants, insurance and paperwork, reminds you in time, and prepares the work so each step takes minutes.
        </p>
      </section>

      <section className="card mt-10 p-6 sm:p-8" aria-roledescription="carousel" aria-label="How Secretary works">
        <p className="text-sm font-semibold text-muted">
          How it works · {i + 1} of {SLIDES.length}
        </p>
        <div className="mt-4 flex items-start gap-4">
          <span className="text-4xl" aria-hidden>
            {slide.icon}
          </span>
          <div>
            <h2 className="text-xl font-bold">{slide.title}</h2>
            <p className="mt-2 text-ink-soft">{slide.text}</p>
          </div>
        </div>
        <div className="mt-6 flex items-center justify-between">
          <div className="flex gap-1.5" role="tablist">
            {SLIDES.map((s, n) => (
              <button
                key={s.title}
                role="tab"
                aria-selected={n === i}
                aria-label={s.title}
                onClick={() => setI(n)}
                className={`h-2 rounded-full transition-all ${n === i ? "w-6 bg-brand" : "w-2 bg-line"}`}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {i > 0 && (
              <button className="btn-ghost" onClick={() => setI(i - 1)}>
                Back
              </button>
            )}
            {last ? (
              <Link className="btn-primary" href={user ? "/onboarding" : "/login?next=/onboarding"}>
                Get started
              </Link>
            ) : (
              <button className="btn-primary" onClick={() => setI(i + 1)}>
                Next
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="mt-8 grid gap-3 sm:grid-cols-3">
        {[
          ["1", "Sign in", "Only your email address can use this app."],
          ["2", "Five-minute setup", "Set a passphrase, pick loops, connect your calendar. The app guides every step."],
          ["3", "Follow the reminders", "Each loop shows exactly what to do, with forms and emails ready to check."],
        ].map(([n, t, d]) => (
          <div key={n} className="card p-4">
            <p className="text-sm font-bold text-brand">Step {n}</p>
            <p className="mt-1 font-semibold">{t}</p>
            <p className="muted mt-1">{d}</p>
          </div>
        ))}
      </section>

      <footer className="mt-auto pt-10 text-center text-xs text-muted">
        Private by design: encrypted in your browser, never sold, never shared. Secretary prepares; you decide and submit.
      </footer>
    </main>
  );
}
