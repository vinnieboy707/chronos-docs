# Vocabulary — chronos-docs

Each term names its source and the plain meaning of every starred or jargon word.
Every term names the file and token of the test that fails when the term stops being true.

## Term: Chronos
- Plain meaning: the owner's trading console project; this repo is its public, no-login docs site.
- Source: README.md, opening paragraph.
- Enforced by: `scripts/test-docs.mjs` :: `README purpose header matches the project`

## Term: publishable key
- Plain meaning: a public browser key (`sb_publishable_…`) that is safe to ship; row level security limits what it can read or write. The secret key (`sb_secret_…`) never appears in this repo.
- Source: README.md, "Onboarding page" and "no secret keys" paragraph.
- Enforced by: `scripts/test-onboarding.mjs` :: `config must hold the public publishable key`

## Term: onboarding step
- Plain meaning: one numbered task on the personal onboarding page, with a stable id, plain facts and exact copy text.
- Source: `app/onboarding-data.js` `STEPS` and README.md "Onboarding page".
- Enforced by: `scripts/test-onboarding.mjs` :: `there are twelve steps with stable ids in order`

## Term: FAILED
- Plain meaning: a read did not return usable data. The page says so and never shows a zero or an empty success in its place.
- Source: root AGENTS.md R07 / R3 ("a failed read is a failed read, never zero activity"); README.md "Onboarding page" ("If Supabase cannot be reached the page says so").
- Enforced by: `scripts/test-docs.mjs` :: `a Supabase read failure is reported, never shown as zero`

## Term: machine tag
- Plain meaning: the label on a command that says which computer it runs on (`PHONE (Termux)` or `LAPTOP (Ubuntu Terminal)`).
- Source: root AGENTS.md R27 ("Every terminal command names its machine").
- Enforced by: `scripts/test-onboarding.mjs` :: `for (const c of step('mainnet-deploy').copies) assert.equal(c.machine, 'PHONE (Termux)')`

## Term: complete
- Plain meaning: a project, file or item is complete only when its full check ran on the current code, exited 0, and showed every test passed, strict lint clean, strict TypeScript clean and strict Python clean (each where this repo uses that language or tool). A check that was not run, was skipped, or did not exit 0 means not complete. A code change after the check makes the claim out of date until the check is run again.
- Source: the audit rule of January 1, 2027; README.md "Status, verified"; `usb/README.md` "Rules the builder enforces" rule 1.
- Enforced by: `scripts/test-docs.mjs` :: `complete means the full check ran and exited 0`

## Term: USB bundle
- Plain meaning: an offline zip archive (`usb/out/chenzo-usb.zip`) that holds the products whose checks exited 0 and a plain-words index page.
- Source: `usb/README.md` "Rules the builder enforces".
- Enforced by: `usb/test-usb.mjs` :: `the committed zip holds only scanned files and passes the secret scan entry by entry`

## Term: no-send rule
- Plain meaning: no page or script in this repo signs a transaction, moves money or reads a private key.
- Source: README.md "Read-only for money"; root AGENTS.md R06 / R29.
- Enforced by: `scripts/test-docs.mjs` :: `page scripts never sign or send`

## Term: CORS-free / offline
- Plain meaning: the USB index page needs no internet-external script or stylesheet. (Starred word check: "offline" means it opens from disk with no network.)
- Source: `usb/test-usb.mjs`.
- Enforced by: `usb/test-usb.mjs` :: `INDEX must not need external scripts or styles`
