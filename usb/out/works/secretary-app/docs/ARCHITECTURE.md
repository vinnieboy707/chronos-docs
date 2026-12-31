# Secretary: user journey and architecture

Secretary is a private, hosted web app built on the Finite-State Resource Rotation Engine. It guides one person through repeating money-saving loops, puts them on their calendar with alarms, prefills forms from an encrypted vault, tracks grants and applications, and keeps a private ledger. It prepares everything; the owner sends, signs and submits.

## 1. User journey

| Stage | What the person sees | What happens underneath |
|---|---|---|
| Introduction (`/`) | Six plain-English slides: the problem, loops, reminders, paperwork prep, the ledger, staying in control. | Static page, no data. |
| Sign in (`/login`) | Sign in, or "First time here" to create the sign-in once. | Supabase Auth (email + password). A database trigger refuses any address not on the owner's allowlist. |
| Guided setup (`/onboarding`) | 8 steps with a progress bar: welcome and name, how it works (4 building blocks, 6 tiers), vault passphrase, basic details, pick loops, calendar link, phone reminders, finish. Each step can be skipped and resumed. | Step saved to `sec_profile.onboarding_step`; `onboarded_at` set at the end. The app routes to setup until it's finished. |
| Today (`/today`) | Greeting, overdue items, today, next 7 days. Each loop card opens its steps, a timer, an email draft and form filling. Done / Skip / Undo. | `buildAgenda()` merges active loops, done checkpoints, trial hand-offs and deadlines. |
| Loops (`/loops`) | The 7 staggered loops by tier, with Start, Pause, Resume, Edit (time, contact email, reminder days). Trials and terms with automatic end, hand-off and cooldown dates, gap and cooldown warnings. | `sec_loops`, `sec_cycles`; `canStart`, `computeCycleDates`, `zeroLapseOk` from the engine port. |
| Calendar (`/calendar`) | Month grid with dots, day list, private calendar link with Copy, Add to Google Calendar, Open in phone calendar, Make a new link, Download .ics. | `/api/calendar/<token>` serves RFC 5545 with VTIMEZONE and VALARMs (2 days, 1 day, day-of). |
| Fill a form (`/fill`) | Pick a PDF or .docx, see every field with its proposed detail (sensitive ones masked), change or skip any, confirm, download, optionally save encrypted. | All in the browser: `inspectPdf`, `matchFields`, `fillPdf` (flattened), `fillDocx`. The original never leaves the device. Per-form maps (field to vault key, never values) in localStorage. |
| Submissions (`/submissions`) | Grants, loan applications, claims, disputes, benefits: Gathering, Ready, Submitted, Waiting, Approved / Denied / Withdrawn, deadline badges, portal button, email drafts, timeline. | `sec_submissions` + trigger-written `sec_submission_events`. "Submitted" records that the owner submitted it. |
| Money (`/money`) | This month / year / all: money kept, net cash flow, grants and awards; entries linked to loops and applications; CSV export with formula-injection guard. | `sec_ledger.enc` holds amount, counterparty and memo encrypted; totals computed after decryption with integer cents. |
| Documents (`/documents`) | Encrypted cabinet with type tags and links to applications; download decrypts locally. | AES-GCM file encryption bound to the storage path; private `sec-docs` bucket with per-user folder policies. |
| Timer (`/timer`) | Focus timer with presets and a ring; same-day alarms while the app is open. | WebAudio chime, Notification API, vibration. Closed-app alarms come from the calendar feed and push. |
| Your actions (`/actions`) | Every owner-only step with why, numbered steps, a direct link, copy buttons with prefilled values, progress bar; "Waiting on you now" for ready submissions and trial hand-offs. | `src/lib/actions/catalog.ts`; auto-ticks from the database where it can tell. |
| Vault (`/vault`) | Details grouped (about you, contact, address, work, business, vehicle, ID numbers) with Show/Hide on sensitive fields. | One encrypted blob in `sec_vault` with optimistic version checks. |
| Settings (`/settings`) | Name, phone reminders (on, test, off), change passphrase, lock and forget device, change sign-in password, export everything (decrypted JSON), activity record. | `sec_audit` is append-only, written by triggers, values never logged. |
| Help (`/help`) | FAQ, glossary, ideas for more automation. | Static. |

Every screen has a title, a one-line purpose and a `?` help tip.

## 2. Architecture

```
Browser (Next.js client components)
  ├─ WebCrypto: PBKDF2-SHA256 (600k) → wraps a random AES-256-GCM data key
  ├─ Encrypts vault, ledger amounts, notes, documents before upload
  ├─ pdf-lib / JSZip: form filling entirely client-side
  └─ supabase-js (publishable key) ──► Supabase Postgres with row level security
                                       ├─ sec_* tables, FORCE RLS, owner-only policies
                                       ├─ allowlist trigger on auth.users
                                       ├─ audit + timeline triggers (append-only)
                                       └─ storage bucket sec-docs (private, per-user folders)
Vercel (Next.js server)
  ├─ proxy.ts: refreshes the session, redirects signed-out visitors
  ├─ /api/calendar/[token]: sec_feed(token) → .ics (names and dates only)
  ├─ /api/cron/daily (Vercel Cron 17:00 UTC = 9:00 PT in winter): sec_push_targets(secret) → Web Push counts only
  ├─ /api/push/test: signed-in user's own devices
  └─ /api/health: which parts are configured, no values
```

### Folders

```
src/app/            pages (public: /, /login, /auth/callback; app: (app)/*) and API routes
src/components/     providers (session, vault key, toasts), AppShell, ui kit, DraftEmail
src/lib/crypto/     envelope encryption, device key store
src/lib/docfill/    field catalogue, matcher, PDF and Word filling, review plan
src/lib/loops/      templates (7 loops, 6 tiers, provider defaults), schedule maths, cycles, ICS, Google links
src/lib/email/      fail-closed email templates, Gmail and mailto links
src/lib/money/      integer-cents ledger, summaries, CSV
src/lib/submissions/status machine
src/lib/actions/    "Your actions" catalogue
src/lib/agenda.ts   one agenda for Today, Calendar, feed and push
src/lib/feed.ts     calendar feed builder
src/lib/push/       browser subscribe/test; server send
supabase/migrations SQL schema, RLS, triggers, functions
tests/              vitest suites, each with a second-route check
```

## 3. Compliance and privacy

- **Encryption:** vault, money amounts, counterparties, notes, submission amounts and references, and document files and names are encrypted in the browser. The database and storage hold ciphertext. Each ciphertext is bound to its row or path (AES-GCM associated data).
- **Access control:** every `sec_*` table has row level security forced on, with owner-only policies that also require membership. Sign-up is blocked for any address not on `sec_allowed_emails`. Anonymous users can only call `sec_feed` (needs the secret token) and the two cron functions (need the cron secret, compared by SHA-256).
- **Never logged:** server routes log nothing about content; push messages carry counts only; the audit ledger stores entity type, action and time, never values.
- **Never in bundles:** only the Supabase URL, publishable key and VAPID public key are public. The VAPID private key and cron secret are server-only environment variables. `npm run check:bundle` fails the build if a secret pattern appears in client output.
- **Human in the loop:** no code path sends email, submits a form or signs. Drafts open in Gmail or the mail app; submissions are recorded as the owner's own action after a confirmation.
- **Data rights:** full decrypted export from Settings; deleting rows cascades; documents are deleted from storage first.
- **Headers:** HSTS, X-Frame-Options DENY, nosniff, no-referrer, restricted Permissions-Policy; `robots: noindex`.

## 4. Ledgers

- **Money ledger** (`sec_ledger`): kinds income, expense, saving (money kept), refund, grant_award, fee; integer cents; linked to loops and submissions; summaries by kind, month and category; CSV export.
- **Submission timeline** (`sec_submission_events`): every status change, written by a trigger.
- **Activity record** (`sec_audit`): every insert, update and delete on every `sec_*` table, append-only.

## 5. What's intentionally not here yet

- Two-way Google Calendar and Gmail sync (needs the owner's Google OAuth client; listed under Your actions as an optional upgrade).
- Printed or scanned PDFs (the phone Rotation Engine 2.2 handles these with OCR).
- Gmail triage into the four credit and loan labels (the Rotation Engine's spam rules can be ported next).
