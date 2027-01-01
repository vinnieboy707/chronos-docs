# Chronos docs

> **Purpose (plain words):** The public, no-login docs site for Chronos, published with GitHub Pages: an overview, generated reports, a walkthrough, and the onboarding page that lets Chenzo save setup progress for the phone console. It also hosts the downloadable USB bundle at `usb/out/`.
>
> **Status, verified 2026-12-31:** **WORKING and deployed.** Check: `node scripts/test-onboarding.mjs` exit 0. Live: `https://vinnieboy707.github.io/chronos-docs/` (HTTP 200), console web app `https://vinnieboy707.github.io/chronos-docs/app/` (HTTP 200).
> **USB page:** https://vinnieboy707.github.io/chronos-docs/usb/out/INDEX.html
>
> **The word "complete":** a project, file or item is complete only when its full check ran on the current code, exited 0, and showed every test passed, strict lint clean, strict TypeScript clean and strict Python clean (each where this repo uses that language or tool). See `docs/VOCABULARY.md`.

## How to use (beginner)

1. Open the live pages: https://vinnieboy707.github.io/chronos-docs/ and https://vinnieboy707.github.io/chronos-docs/app/onboarding.html
2. To check the pages on your computer, run `node scripts/test-onboarding.mjs` in this folder. It must exit 0.
3. To rebuild the report after editing `report.json`, run `node scripts/build-report.mjs`.

Generated documentation and reports for the Chronos console, published with GitHub Pages.

**This repository contains no secret keys and no credentials.** It exists because GitHub Pages
requires a public repository on the Free plan, and the console's own repository has to stay private.
The onboarding page holds only the Supabase *publishable* (public browser) key; row level security
lets that key read and mark onboarding steps done in `public.onboarding_progress` and nothing else.

## What is here

| Path | What it is |
| --- | --- |
| `index.html` | Overview and entry points |
| `walkthrough.html` | Eight-step onboarding walkthrough; per-step progress is saved in the browser's local storage |
| `app/onboarding.html` | Chenzo's personal onboarding steps: one step at a time, exact copy buttons, progress saved in localStorage and in Supabase `public.onboarding_progress` (stable step id) |
| `report.html` | Verification report, generated from `report.json` |
| `report.json` | The only hand-edited input for the report |
| `scripts/build-report.mjs` | Regenerates `report.html` from `report.json` |
| `scripts/onboarding-progress.sql` | The applied SQL for the onboarding progress table and its row level security grants (anon select/insert/update only; no delete) |
| `scripts/test-onboarding.mjs` | Tests for the onboarding step data, exact copy payloads and copy/progress behaviour (`node --test scripts/test-onboarding.mjs`) |
| `app/` | The Chronos command center, read-only: ten views built from a `chronos center --json` snapshot (`app/api/telemetry`) |
| `assets/` | Stylesheet and the walkthrough script |

## Onboarding page

`https://vinnieboy707.github.io/chronos-docs/app/onboarding.html`

- **One step at a time.** A step shows its title, one or two plain sentences, the exact facts (wallet names and
  addresses, chain, amounts, file paths, URLs), its copy buttons and a "Mark this step done" button.
- **Exact copy.** Each copy button copies only the command line or exact text. No prompt, no surrounding quotes,
  no heredoc, no newline in Termux lines. Android Chrome uses `navigator.clipboard.writeText`; when that is missing
  or refused, the page selects the visible text so it can be long-pressed and copied by hand.
- **Persistent progress.** Done step ids live in `localStorage` under `chronos.onboarding.steps.v1` and are upserted
  into Supabase project `cgahfflzotplqsanetbb`, table `public.onboarding_progress`, keyed by the stable step id.
  A reload or a new device reads the same rows and shows steps already recorded as done. If Supabase cannot be
  reached the page says so and keeps working from localStorage.
- **Ready now vs waiting.** Each step shows "Ready for you now" or the exact thing it waits on. Gas funding waits
  until all contracts are deployed and configured (Chenzo's rule of 2026-12-26).
- **Read-only for money.** No sends, no money moves, no key reads, no secret value in the page. A key step names
  the secret setting (`PRIVATE_KEY`) and never asks for the key value.

The `app/` command center carries a callout and a navigation link to this page. If the command center is rebuilt
from `deploy/centerapp/build.mjs`, keep that callout and link in `app/index.html`.

## Build

```sh
node scripts/build-report.mjs
./check_all.sh        # every check: onboarding, docs, conformance, vocabulary, USB bundle
```

Repo maps: [docs/COVERAGE_MAP.md](docs/COVERAGE_MAP.md) (every entry point, schema and workflow with its test or gap),
[docs/VOCABULARY.md](docs/VOCABULARY.md) (each term with its source, plain meaning and enforcing test) and
[docs/FILE_PURPOSES.md](docs/FILE_PURPOSES.md) (every file with its purpose and status).
`scripts/conformance.mjs` reads the AGENTS.md rules and fails listing each broken rule ID.
`node --test scripts/test-onboarding.mjs` runs only the onboarding tests.

No dependencies, no network. `report.html` is committed so Pages can serve it without a build step.

## Publish

Served from the `main` branch, repository root, by GitHub Pages. `.nojekyll` keeps the files exactly as committed.

## Scope

Nothing here is a substitute for the gate. The walkthrough describes how a release is verified; the report records
what one verification actually produced; neither replaces running the gate on the machine that pushes.

## Checks

- File purposes: `python3 scripts/file_purposes.py --check`
- AGENTS rules: `python3 scripts/agents_rules.py --check`
- Purpose and rule test: `node --test tests/purpose-rules.test.mjs`
- USB bundle test: `node --test usb/test-usb.mjs`
