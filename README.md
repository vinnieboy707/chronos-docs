# Chronos docs

Generated documentation and reports for the Chronos console, published with GitHub Pages.

**This repository contains no keys and no credentials.** It exists because GitHub Pages
requires a public repository on the Free plan, and the console's own repository has to stay private.

## What is here

| Path | What it is |
| --- | --- |
| `index.html` | Overview and entry points |
| `walkthrough.html` | Eight-step onboarding walkthrough; per-step progress is saved in the browser's local storage |
| `report.html` | Verification report, generated from `report.json` |
| `report.json` | The only hand-edited input for the report |
| `scripts/build-report.mjs` | Regenerates `report.html` from `report.json` |
| `app/` | The Chronos command center, read-only: ten views built from a `chronos center --json` snapshot (`app/api/telemetry`) |
| `assets/` | Stylesheet and the walkthrough script |

## Build

```sh
node scripts/build-report.mjs
```

No dependencies, no network. `report.html` is committed so Pages can serve it without a build step.

## Publish

Served from the `main` branch, repository root, by GitHub Pages. `.nojekyll` keeps the files exactly as committed.

## Scope

Nothing here is a substitute for the gate. The walkthrough describes how a release is verified; the report records
what one verification actually produced; neither replaces running the gate on the machine that pushes.
