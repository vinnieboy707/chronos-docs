# Chenzo's USB drive — builder

This folder builds one small archive, `out/chenzo-usb.zip`, that holds every product whose checks passed, plus a page for each product that says what it is for in plain words.

## Download (Android, iOS, any device)

| What | Link |
| --- | --- |
| Archive (about 1.6 MB) | https://github.com/vinnieboy707/chronos-docs/releases/download/usb-2026-12-31/chenzo-usb.zip |
| Archive on GitHub Pages | https://vinnieboy707.github.io/chronos-docs/usb/out/chenzo-usb.zip |
| Open the index in a browser | https://vinnieboy707.github.io/chronos-docs/usb/out/INDEX.html |

Unzip it, then open `INDEX.html` in any browser. It works offline and needs no setup.

## What is in the archive

- `INDEX.html` — offline page: every product, what it is for, its check and exit code, live links, run steps, and the honest "not ready" list.
- `PAID-API.html` — the paid API details page (endpoints, credits, live checks, what is missing).
- `manifest.json` — every product with purpose, status (`working`, `partial`, `broken`, `not deployed`) and the reason.
- `secret-scan.json` — the scan result (files scanned, findings, allowlist with reasons).
- `works/` — only the products whose checks exited 0. Nothing else is copied here.

## Rules the builder enforces

1. A product is `working` only when every check ran and exited 0. Only working products are copied to `works/`. This is the repo's meaning of complete (`docs/VOCABULARY.md`): its full check ran on the current code, exited 0, showed every test passed, and strict lint, strict TypeScript and strict Python were clean (each where the product uses it). A skipped or failed check means not complete.
2. Every text file is scanned for keys, tokens, passwords, JWTs, PEM blocks and raw private keys before zipping. One finding fails the build and deletes the zip. The zip is then unpacked and scanned again, entry by entry.
3. `.git`, `node_modules` and `__pycache__` are never copied.
4. The zip must stay under 24 MB.

## Build

```
git clone https://github.com/vinnieboy707/<repo>   # one checkout per repo, same parent folder
cd usb
node build-usb.mjs --repos /path/to/checkouts --out usb/out
node test-usb.mjs
```

Checks need these tools on the build machine: Node.js 22+, Python 3.12+, `zip`, `unzip`. Two products need dependencies first:

- `secretary-app`: run `npm ci` in its checkout before the build (the Vitest check needs it).
- `honeycomb-mcp-server`: no install (Python standard library only; the relay tests use Node's built-in test runner).

The other checks (`command-board`, `chronos-docs`, `honeycomb-research`) need no install.

## Test

`node test-usb.mjs` fails if:

- a secret placed in a file or in a copied product is not caught (and no zip may be left behind);
- a manifest says `working` for a product whose check did not exit 0, has no checks, has no `works/` folder, or is also listed as not ready;
- the committed bundle in `out/` is missing, or its zip holds a file that was not scanned.

## Current result (2026-12-31)

- Working, in `works/`: command-board, chronos-docs, honeycomb-mcp-server, honeycomb-research, secretary-app.
- Not ready, left out with the reason and what it needs: aave-keeper-base, chronos-console-v2, chronos-console, chronos-arb-contracts, honeycomb, honeycomb-cells, Hydra-termux, chronos-api-product, fl-v2, buffy-workspace, sidequests.
- Zip: about 1.58 MB, 588 text files scanned, 0 findings.
