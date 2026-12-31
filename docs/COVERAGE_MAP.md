# Coverage map — chronos-docs

Read of the live repository on 2026-12-31 (commit `506ae97`). Line counts and tests are as found.
Rules are the numbered root rules (R01-R55) from `AGENTS.md` in the root curriculum.

## Entry points and assets

| Item | Kind | Test that covers it, or GAP | AGENTS rules met / broken |
| --- | --- | --- | --- |
| `index.html` | docs landing page | check: `scripts/test-docs.mjs` (local links, one H1, no secret) | R48, R50, R55 met |
| `walkthrough.html` | docs page | `scripts/test-docs.mjs` (links, asset exists) | R48 met |
| `admin.html` | docs page | `scripts/test-docs.mjs` (links, compiles, no secret) | R26, R48 met |
| `report.html` | generated report page | `scripts/test-docs.mjs` (matches `report.json`) | R31 met |
| `report.json` | report input | `scripts/test-docs.mjs` (shape, source date, checks) | R32 met |
| `status.json` | status snapshot | `scripts/test-docs.mjs` (valid JSON, release/updated/commit named) | R32 met |
| `app/index.html` | command center app | `scripts/test-docs.mjs` (links resolve, onboarding callout kept) | R55 met |
| `app/app.js` | command center logic | GAP before this change: only inline scan. Test now compiles it and asserts it is read-only (no send/sign) | R06, R29 met |
| `app/onboarding.html` | onboarding page | `scripts/test-onboarding.mjs` (8 tests) | R27, R52 met |
| `app/onboarding-data.js` | step data and helpers | `scripts/test-onboarding.mjs` (all exports: STEPS, UI, wordCount, isDone, countDone, isReady, firstOpenIndex, stepNumber, progressPercent, statusText, allCopies, copyWithFallback, loadLocal, saveLocal, mergeRemote) | R07, R27, R52 met |
| `app/onboarding.js` | onboarding page script | `scripts/test-onboarding.mjs` (uses TABLE_PATH, fallback copy), `scripts/test-docs.mjs` (read failure text) | R07, R26 met |
| `app/onboarding-config.js` | public config | `scripts/test-onboarding.mjs` (publishable key only) | R26 met |
| `app/onboarding.css`, `app/style.css`, `assets/chronos.css` | styles | GAP: static assets, no behaviour to test | n/a |
| `assets/palette.js` | theme helper | `scripts/test-docs.mjs` (compiles) | R50 met |
| `assets/walkthrough.js` | walkthrough script | `scripts/test-docs.mjs` (compiles, no secret) | R26 met |
| `app/api/telemetry` | static telemetry sample | `scripts/test-docs.mjs` (valid JSON present) | R32 met |
| `scripts/build-report.mjs` | report generator | `scripts/test-docs.mjs` (checks report.html covers report.json rows) | R31 met |
| `scripts/onboarding-progress.sql` | Supabase schema and RLS | `scripts/test-docs.mjs` (RLS on, anon select/insert/update only, no delete, done=true check, step id length matches data) | R08 (named table), R14 met |
| `scripts/test-onboarding.mjs` | existing onboarding tests | run by `check_all.sh` and `scripts/test-docs.mjs` (self-check exists) | R16 met |
| `usb/build-usb.mjs` | USB builder (scan, manifest, zip) | `usb/test-usb.mjs` (13 tests incl. new build-artifact test) | R26, R27, R31, R32 met |
| `usb/test-usb.mjs` | USB builder tests | run by `check_all.sh` | R16, R33 met |
| `usb/products.json` | USB inputs | `usb/test-usb.mjs` via manifest checks | R32 met |
| `usb/out/*` | built USB bundle (INDEX, PAID-API, manifest, secret-scan, zip, works/) | `usb/test-usb.mjs` (manifest rules, zip set, entry-by-entry secret scan) | R26, R31 met |
| `chronos-docs-2026-12-06.zip` | old archive download | GAP: binary history, not rebuilt | n/a |
| `check_all.sh` | one gate command (new) | `scripts/conformance.mjs` R16/R54, run in this report | R16, R54 met |

## Workflows and services

| Item | Kind | Test or GAP | Rules |
| --- | --- | --- | --- |
| GitHub Pages publish from `main` | deployment workflow (no `.github/workflows`) | no workflow file; `.nojekyll` present, asserted by `scripts/test-docs.mjs` | R49 met |
| Supabase project `cgahfflzotplqsanetbb`, table `public.onboarding_progress` | external service + schema | `scripts/test-docs.mjs` static schema assertions; live DB not touched | R08, R26 met |

## Fault found and fixed (red then green)

1. **Fault:** `usb/out/chenzo-usb.zip` held `works/secretary-app/tsconfig.tsbuildinfo`, a build artifact excluded by
   `secretary-app/.gitignore` and absent from the scanned `usb/out/works/` set. `node usb/test-usb.mjs` failed:
   `FAIL the committed zip holds only scanned files and passes the secret scan entry by entry — ENOENT ... tsconfig.tsbuildinfo`.
   **Red:** `node usb/test-usb.mjs` exited **1** (11 passed, 1 failed).
   **Fix:** `usb/build-usb.mjs` `excluded()` now always skips build artifacts (`.git`, `node_modules`, `__pycache__`,
   `.next`, `coverage`, `.DS_Store`, `next-env.d.ts`, `*.tsbuildinfo`); added `usb/test-usb.mjs` test
   "builder never copies build artifacts such as tsconfig.tsbuildinfo or next-env.d.ts"; rebuilt the committed zip
   from the scanned file set and refreshed `usb/out/build-report.json` (entries 592).
   **Green:** `node usb/test-usb.mjs` exits **0** (PASS: 13 USB tests).

2. **Fault:** `assets/walkthrough.js` had an empty `catch (e) {}`, which breaks root rule R25 (no empty catch).
   **Red:** the new conformance test failed listing `R25: No empty catch ... — empty catch in assets/walkthrough.js`;
   `./check_all.sh` exited **1**. **Fix:** the catch now records the reason in a `// strict: ...` comment.
   **Green:** `./check_all.sh` exits **0** (8 + 11 + 1 + 13 tests pass; conformance 24 passed, 31 not applicable, 0 broken).
3. **Conformance red proof:** with a temporary unlisted root file `unlisted.txt`, `node scripts/conformance.mjs`
   printed `BROKEN R46: New root files are in the layout allowlist — unlisted root file(s): unlisted.txt` and exited **1**;
   after removing it, it exited **0** and printed `conformance: PASS`.

## Missing tests added in this change

- `scripts/test-docs.mjs`: docs/site checks (links, markdown, report parity, schema policy, read-only pages,
  secret scan, vocabulary enforcement, purpose header).
- `scripts/test-conformance.mjs`: runs `scripts/conformance.mjs` and fails on any broken rule.
- `usb/test-usb.mjs`: new build-artifact exclusion test.

## Check command

`./check_all.sh` runs: onboarding tests, docs tests, conformance test, conformance script, USB tests.
It stops on the first failure (`set -e`) and exits non-zero.

## Gaps left

- Live Supabase row level security cannot be checked from this repo; only the applied SQL text is asserted.
- The old `chronos-docs-2026-12-06.zip` is historical and not rebuilt or tested.
- Page look in a browser is not tested here.
