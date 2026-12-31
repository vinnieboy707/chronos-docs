# Secretary

> **Purpose (plain words):** A private, hosted secretary for bills, trials, grants, money and paperwork. It guides Chenzo through repeating loops, puts them on a calendar with alarms, fills PDF and Word forms from an encrypted vault, tracks money, and sends phone reminders.
>
> **Status, verified 2026-12-31:** **WORKING locally, NOT DEPLOYED.** Checks: `npm run typecheck` exit 0 and `npm test` (Vitest) 249 passed, 14 skipped, exit 0. No live address of its own was found: `secretary-app.vercel.app` serves an unrelated Vite starter page, so that URL is not this app.
> **Needs:** a Vercel project, a Supabase project with `supabase/migrations/0001_secretary_core.sql` applied, the env values from `.env.example`, and Chenzo's sign-in address on the allowlist. Included in the USB "works" folder (local use and setup only).
> **USB page:** https://vinnieboy707.github.io/chronos-docs/usb/out/INDEX.html

A private, hosted secretary for bills, trials, grants, money and paperwork, built on the Finite-State Resource Rotation Engine. It guides you through repeating loops, puts them on your calendar with alarms, fills PDF and Word forms from an encrypted vault, tracks grants and applications, and keeps a private ledger. It prepares; you send, sign and submit.

See `docs/ARCHITECTURE.md` for the user journey, architecture, folders, compliance and ledgers.

## Stack

Next.js 16 (App Router) on Vercel · Supabase (Auth, Postgres with row level security, Storage) · WebCrypto client-side encryption · pdf-lib and JSZip for form filling · Web Push for reminders · iCalendar feed for Google Calendar.

## Setup (owner)

1. **Database.** Apply `supabase/migrations/0001_secretary_core.sql` to the Supabase project, then add your sign-in address to the allowlist:
   `insert into public.sec_allowed_emails(email) values ('you@example.com');` (lowercase).
   Run `supabase/tests/rls_check.sql`; it must end with `RLS_RESULTS {"passed": 15, "failed": []}` and changes nothing.
2. **Cron secret.** Generate one (`openssl rand -base64 32 | tr -d '=+/'`), store its SHA-256 in the database:
   `insert into public.sec_server_config(key, value) values ('cron_secret_sha256', encode(extensions.digest('<secret>', 'sha256'), 'hex'));`
   and put the secret itself in Vercel as `CRON_SECRET` (Sensitive).
3. **Push keys.** `npx web-push generate-vapid-keys`. Public key → `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, private key → `VAPID_PRIVATE_KEY` (Sensitive), plus `VAPID_SUBJECT=mailto:<your address>`.
4. **Vercel env.** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the values above. Deploy.
5. **Supabase Auth URLs.** In Supabase → Authentication → URL Configuration, set Site URL to the app address and add `<app address>/auth/callback` to Redirect URLs (the app's Your actions page has copy buttons for both).
6. Open the app, tap **First time here**, create your sign-in, confirm the email, and follow the guided setup.

## Develop

```
npm install
cp .env.example .env.local   # fill in the public values
npm run dev
```

## Quality gate

```
npm run audit:strict   # typecheck, lint, tests, production build, secret scan of the client bundle
```

Every test can fail, and each library is checked by a second, independent route (Python `cryptography`, `pypdf`, `pdftotext`, `python-docx`, `csv`, `urllib`, `ical.js`, and the original Python Rotation Engine in `tests/reference/`). Database access rules are checked against the real database with `supabase/tests/rls_check.sql`.

## Safety rules built in

- Sign-up is limited to addresses on the allowlist (database trigger).
- Private values are encrypted in the browser; the server holds ciphertext.
- No code path sends email, submits a form or signs anything.
- Push messages and logs never contain names, amounts or document contents.
