"use client";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/ui";

const GUIDES = [
  {
    q: "What is this app for?",
    a: "It's a secretary for the money side of life. It keeps track of repeating tasks (loops), trial and insurance end dates, grant and loan applications and your money, reminds you before anything matters, and prepares forms and emails so each step takes a few minutes.",
  },
  {
    q: "What's a loop?",
    a: "A short task that repeats on a set day, like checking grant portals on the 1st or cancelling a streaming trial on the 20th. Each loop has steps, a timer and reminders 2 days before, 1 day before and on the day.",
  },
  {
    q: "What's the difference between my password and my passphrase?",
    a: "Your sign-in password gets you into the app. Your vault passphrase locks your private details, money figures and documents. They're encrypted on your device with the passphrase before they're saved, so not even the database can read them. If the passphrase is lost, that data can't be recovered.",
  },
  {
    q: "How do I fill a form?",
    a: "Open Fill a form, pick a PDF or Word file, and the app matches each box to your saved details. Check every row, change anything, then download. Word files need placeholders like {{full_name}} where details go. Printed PDFs with no fill-in boxes and scanned forms can be filled with the phone version of the Rotation Engine.",
  },
  {
    q: "Will it ever send, sign or submit anything for me?",
    a: "No. It prepares emails for you to send, fills forms for you to check and sign, and opens application portals for you to submit. When you mark something Submitted, you're recording that you did it.",
  },
  {
    q: "How do loops get on my calendar?",
    a: "Create your private calendar link on the Calendar page and add it to Google Calendar with Add from URL. Google refreshes it every few hours, so new loops appear automatically with their alarms. You can also add a single loop with its Add to Google Calendar button, or download a .ics file.",
  },
  {
    q: "Why didn't a reminder arrive?",
    a: "Reminders need permission for notifications on that device, and on iPhone the app has to be added to the Home Screen first. Use Send a test reminder in Settings. Your calendar alarms work regardless.",
  },
  {
    q: "Who can see my data?",
    a: "Only your account can read your rows (the database enforces this), and the private parts are encrypted before they leave your device. Sign-up is limited to the owner's email address. An activity record in Settings shows every change, without values.",
  },
];

const GLOSSARY: Array<[string, string]> = [
  ["Loop", "A repeating short task with steps and reminders."],
  ["Tier", "One of six areas: grants, phone and insurance, bank and credit, groceries, gear and returns, streaming."],
  ["Trial or term", "Anything with a start and a hard end: a phone trial, an insurance policy, a bank bonus, a return window."],
  ["Hand-off day", "The day to start the next trial or policy so there's no gap, a few days before the current one ends."],
  ["Cooldown", "How long before the same free offer can be used again, often 12 months."],
  ["Zero lapse", "Coverage that must never have a gap, like car insurance. The new policy starts on or before the old one ends."],
  ["Vault", "Your encrypted details for filling forms."],
  ["Passphrase", "The sentence that unlocks your vault. Only you know it."],
  ["Encrypted", "Scrambled so only the right key can read it."],
  ["Submission", "Something you apply for or file: a grant, a loan application, a claim or a dispute."],
  ["Ledger", "Your list of money in and out, including money kept by acting in time."],
  ["Private calendar link", "A secret web address your calendar app reads to show your loops and deadlines."],
  ["FDCPA", "The US Fair Debt Collection Practices Act. It lets you ask a collector to prove a debt in writing."],
];

const IDEAS = [
  "Snap a bill or letter with your phone and have the app read the due date and amount for you to confirm.",
  "Two-way Google Calendar and Gmail sign-in so drafts land in your Gmail Drafts folder and moved events sync back.",
  "A Gmail sorter that labels credit-score alerts, negative marks, real loan offers and spam, using the Rotation Engine's rules.",
  "Monthly money report: what each loop saved, as a one-page summary in your inbox.",
  "Grant finder: a weekly search of the portals you name, adding new openings as draft submissions with deadlines.",
  "A document checklist per application type (housing, small business, benefits) that shows which papers are still missing.",
];

/** Plain-English guide, glossary and ideas for more automation. */
export default function HelpPage() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div>
      <PageHeader title="Help" purpose="Everything explained in plain words. Tap a question to open it." />
      <div className="mb-6 flex flex-wrap gap-2">
        <Link className="btn-ghost" href="/">Watch the introduction</Link>
        <Link className="btn-ghost" href="/onboarding?step=welcome">Run the guided setup</Link>
        <Link className="btn-ghost" href="/actions">Your actions</Link>
      </div>
      <section className="space-y-2">
        {GUIDES.map((g, i) => (
          <div key={g.q} className="card">
            <button className="flex w-full items-center justify-between p-4 text-left font-semibold" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
              {g.q}
              <span aria-hidden>{open === i ? "−" : "+"}</span>
            </button>
            {open === i && <p className="px-4 pb-4 text-sm text-ink-soft">{g.a}</p>}
          </div>
        ))}
      </section>
      <section className="card mt-8 p-5">
        <h2 className="h2">Words used in the app</h2>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          {GLOSSARY.map(([t, d]) => (
            <div key={t}>
              <dt className="font-semibold">{t}</dt>
              <dd className="text-sm text-ink-soft">{d}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="card mt-8 p-5">
        <h2 className="h2">Ideas for more automation</h2>
        <p className="muted mt-1">Not built yet. Ask Claude for any of these.</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-soft">
          {IDEAS.map((i) => <li key={i}>{i}</li>)}
        </ul>
      </section>
    </div>
  );
}
