// PURPOSE: Chronos onboarding: step data, copy helpers and progress rules.
/* Chronos onboarding: step data, copy helpers and progress rules.
 * Shared by the browser page (window.ChronosOnboarding) and the Node test (module.exports).
 * Read-only for money: no sends, no money moves, no key reads. No secret value is stored here.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChronosOnboarding = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const READ_AT_PT = '2026-12-27 5:34 PM PST';
  const STORAGE_KEY = 'chronos.onboarding.steps.v1';
  const TABLE = 'public.onboarding_progress';
  // PostgREST path: the public schema is the default, so the REST URL must not repeat the schema.
  const TABLE_PATH = 'onboarding_progress';

  // Every heading and button label on the page. Each one is 4 or 5 plain words (checked by the test).
  const UI = {
    pageTitle: 'Your personal onboarding steps',
    pageLede: 'One step at a time. Copy the exact text or command, then mark the step done.',
    progressHeading: 'The progress right now',
    detailsHeading: 'The details you need',
    commandsHeading: 'Commands you can copy',
    overviewHeading: 'All steps at a glance',
    savesHeading: 'What this page saves',
    sourcesHeading: 'Where these facts came from',
    markDone: 'Mark this step done',
    prev: 'Show the previous step',
    next: 'Show the next step',
    showOverview: 'Show every step state',
    hideOverview: 'Hide every step state',
    jump: 'Show this step now',
    back: 'Back to command center',
    copied: 'Copied to the clipboard',
    selected: 'Selected: long-press to copy',
    copyFailed: 'Copy failed; text is selected',
    readyNow: 'Ready for you now',
    waitingNow: 'Waiting on something else',
    allDone: 'All steps are done',
    openSteps: 'Open my onboarding steps',
    stepOf: 'Step of the list',
    savedBoth: 'Saved here and in Supabase',
    savedLocal: 'Saved in this browser only',
    syncRead: 'Supabase read failed; browser copy still works',
    syncWrite: 'Supabase write failed; browser copy still works'
  };

  const STEPS = [
    {
      id: 'operator-key',
      title: 'Set the operator key',
      status: 'ready',
      why: 'The deploy stopped because the old key belongs to the old operator. Put your new operator key in Freebuff so the deploy can sign with the right wallet.',
      facts: [
        ['Setting name', 'PRIVATE_KEY'],
        ['Where to set it', 'Freebuff Settings, then Project settings, then Secrets'],
        ['Operator wallet', '0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f on Ethereum mainnet (chain id 1)'],
        ['Old operator wallet', '0xB2B33E9464c060aF8e6B95eaF77FE3954e7E13A0 (old key in .env.local; below the deploy cost)'],
        ['After saving', 'Send a new message: secrets reach commands on the next turn.'],
        ['Safety', 'Never paste the key in chat or a file. This page never asks for the key value.']
      ],
      links: [],
      copies: [{ label: 'Copy the setting name', text: 'PRIVATE_KEY' }]
    },
    {
      id: 'stop-old-engine',
      title: 'Stop the old crash loop',
      status: 'ready',
      why: 'The phone still tries to restart the old chronos-engine each time Termux opens. This deletes that saved process and removes the restart hook from your shell file.',
      facts: [
        ['Machine', 'PHONE (Termux)'],
        ['Process name', 'chronos-engine'],
        ['File changed', '~/.bashrc, the block written by chronos phone'],
        ['Why the pattern changed', 'The hook block has five lines; this removes the start marker through the end marker so no stray comment stays behind.']
      ],
      links: [],
      copies: [{
        label: 'Copy the phone command',
        machine: 'PHONE (Termux)',
        text: `pm2 delete chronos-engine; pm2 save; sed -i '/# >>> chronos: keep the engine running/,/# <<< chronos <<</d' ~/.bashrc`
      }]
    },
    {
      id: 'backup-home',
      title: 'Back up phone home',
      status: 'ready',
      why: 'Save one full copy of Termux home before any migration. Keep the archive in the phone Download folder.',
      facts: [
        ['Machine', 'PHONE (Termux)'],
        ['Archive path', '/sdcard/Download/termux-home-YYYYMMDD-HHMM.tgz'],
        ['Permission', 'termux-setup-storage asks for storage permission once.']
      ],
      links: [],
      copies: [{
        label: 'Copy the backup command',
        machine: 'PHONE (Termux)',
        text: `termux-setup-storage && tar -czf /sdcard/Download/termux-home-$(date +%Y%m%d-%H%M).tgz -C "$HOME" . && ls -lh /sdcard/Download/termux-home-*.tgz`
      }]
    },
    {
      id: 'mainnet-deploy',
      title: 'Run the mainnet deploy',
      status: 'waiting',
      blockedBy: 'operator-key',
      waitingText: 'Unlocks after step 1',
      why: 'Run these three lines in order after the operator key is saved. The last line runs the deploy gate, prints the gas, cost and contract address, and sends the deploy.',
      facts: [
        ['Chain', 'Ethereum mainnet (chain id 1)'],
        ['RPC', 'https://ethereum-rpc.publicnode.com'],
        ['Dollar ceiling', 'DEPLOY_MAX_USD=1 means $1.00'],
        ['Deployer and operator wallet', '0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f'],
        ['Cold owner wallet', '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a'],
        ['Key source', 'Freebuff project Secrets PRIVATE_KEY, or ~/.config/aave-keeper/secrets.env on the phone'],
        ['Stage file', 'npm run deploy:stage -- --latest writes state/deploy-gate-stage.json from the newest public.completed_stages row; the row must be at most 30 minutes old.'],
        ['Gate', 'The --confirm line runs npm run deploy:gate first, which also runs npm run verify.']
      ],
      links: [],
      copies: [
        { label: 'Copy the full verify line', machine: 'PHONE (Termux)', text: `cd "$HOME/aave-keeper-base" && npm run verify` },
        { label: 'Copy the deploy stage line', machine: 'PHONE (Termux)', text: `cd "$HOME/aave-keeper-base" && npm run deploy:stage -- --latest` },
        { label: 'Copy the mainnet deploy line', machine: 'PHONE (Termux)', text: `cd "$HOME/aave-keeper-base" && DRY_RUN=false CHAIN_ID=1 RPC_URL=https://ethereum-rpc.publicnode.com DEPLOY_MAX_USD=1 npm run deploy:contract -- --confirm` }
      ]
    },
    {
      id: 'approve-deploy',
      title: 'Approve the shown deploy transaction',
      status: 'waiting',
      blockedBy: 'mainnet-deploy',
      waitingText: 'Unlocks after step 4',
      why: 'The deploy transaction comes to you as a message with the chain, contract, cost and ceiling. Reply yes to approve that exact transaction; nothing needs to be pasted.',
      facts: [
        ['Chain', 'Ethereum mainnet (chain id 1)'],
        ['Expected cost', '0.00056702637312 ETH'],
        ['Send cap', '0.0006254 ETH'],
        ['Dollar ceiling', '$1.00'],
        ['Pass check', 'One shown transaction with chain, contract, cost and a clear yes on record before any broadcast.']
      ],
      links: [],
      copies: [{ label: 'Copy the yes reply', text: 'yes' }]
    },
    {
      id: 'fund-gas',
      title: 'Fund gas after all deploys',
      status: 'waiting',
      waitingText: 'Waits until all contracts are deployed and configured (your rule of 2026-12-26)',
      why: 'Gas funding waits until all contracts are deployed and configured, per your rule of 2026-12-26. The operator wallet already holds enough for the measured deploy cost.',
      facts: [
        ['Rule', 'No gas funding until all contracts are deployed and configured (Chenzo, 2026-12-26).'],
        ['Measured deploy cost', '0.00056702637312 ETH'],
        ['Send cap', '0.0006254 ETH'],
        ['Operator wallet', '0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f on Ethereum mainnet (chain id 1)'],
        ['Live balance', '0.00688166998509984 ETH at block 26725559 on https://ethereum-rpc.publicnode.com'],
        ['Guard', 'The deploy refuses when the signer balance is below twice the cost or 0.005 ETH, whichever is larger.']
      ],
      links: [{ label: 'Open operator wallet on Etherscan', url: 'https://etherscan.io/address/0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f' }],
      copies: [{ label: 'Copy the operator address', text: '0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f' }]
    },
    {
      id: 'import-trades',
      title: 'Import old phone trades',
      status: 'ready',
      why: 'Say yes to import the old phone trade file into the chronos journal. The file lives only on the phone, and the import keeps every row and field.',
      facts: [
        ['File', 'data/executions.jsonl, on the phone only'],
        ['Import command', 'chronos journal import [file] loads it into the journal; every field kept, no row dropped or merged.'],
        ['Money', 'No money moves.']
      ],
      links: [],
      copies: [{ label: 'Copy the yes reply', text: 'yes' }]
    },
    {
      id: 'fdroid-termux',
      title: 'Install Termux from F-Droid',
      status: 'ready',
      why: 'The Play Store build is an unofficial fork and ignores the F-Droid add-ons. The F-Droid build gives you the bright yellow theme and matching Termux add-ons.',
      facts: [
        ['Order', 'Back up phone home first (step 3).'],
        ['Uninstall first', 'Remove every Play Store Termux app before installing F-Droid builds: the signatures differ.'],
        ['F-Droid apps', 'Termux (com.termux), Termux:Boot, Termux:API, Termux:Styling (com.termux.styling)'],
        ['Bright yellow theme', 'After installing Termux:Styling, long-press the terminal, choose More, then Style, then CHOOSE COLOR, and pick a yellow scheme.'],
        ['Source', 'Chronos termuxcheck.cjs lines 69-70; F-Droid package pages; Termux wiki.']
      ],
      links: [
        { label: 'Open F-Droid Termux page', url: 'https://f-droid.org/en/packages/com.termux/' },
        { label: 'Open F-Droid styling page', url: 'https://f-droid.org/en/packages/com.termux.styling/' }
      ],
      copies: [
        { label: 'Copy the F-Droid link', text: 'https://f-droid.org/en/packages/com.termux/' },
        { label: 'Copy the styling package name', text: 'com.termux.styling' }
      ]
    },
    {
      id: 'dashboard-later',
      title: 'Install dashboard over Tailscale',
      status: 'waiting',
      waitingText: 'Do this later, after the mainnet deploy',
      why: 'The dashboard connects your phone and laptop over Tailscale and SSH. Install it after the deploy, then sign in to Tailscale on both machines and set a Termux SSH password.',
      facts: [
        ['Phone SSH port', '8022 (Termux sshd)'],
        ['Laptop SSH port', '22 (openssh-server)'],
        ['Tailscale sign-in', 'Android app: sign in and connect. Laptop: sudo tailscale up prints a login link.'],
        ['Termux password', 'Run passwd in Termux to set the Termux SSH password.']
      ],
      links: [
        { label: 'Open Tailscale Android download', url: 'https://tailscale.com/download/android' },
        { label: 'Open Tailscale Linux install', url: 'https://tailscale.com/docs/install/linux' },
        { label: 'Open Tailscale admin machines', url: 'https://login.tailscale.com/admin/machines' }
      ],
      copies: [
        { label: 'Copy the phone install line', machine: 'PHONE (Termux)', text: `pkg install -y openssh && sshd && termux-open-url https://tailscale.com/download/android && bash "$HOME/aave-keeper-base/scripts/dashboard.sh" --install-shell` },
        { label: 'Copy the laptop install line', machine: 'LAPTOP (Ubuntu Terminal)', text: `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up && sudo apt-get update && sudo apt-get install -y openssh-server && sudo systemctl enable --now ssh && bash "$HOME/aave-keeper-base/scripts/dashboard.sh" --install-shell` },
        { label: 'Copy the password command', machine: 'PHONE (Termux)', text: 'passwd' }
      ]
    },
    {
      id: 'solana-cashout',
      title: 'Choose Solana venue and account',
      status: 'waiting',
      waitingText: 'Answer when we ask you',
      why: 'When asked, pick the first Solana lending venue and name one cash-out account. Nothing moves now; this only records your choice.',
      facts: [
        ['Kamino', 'Liquidation bonus proven and permissionless; the exact instruction account layout is unverified.'],
        ['marginfi', 'Six percent base liquidation premium; flash loans cannot be called by CPI.'],
        ['Save', 'Five percent bonus stated; the instruction layout is unverified.'],
        ['Drift', 'Perp DEX, not a lending venue; excluded.'],
        ['Cash-out', 'Stripe and PayPal are not connected; a centralized exchange deposit address or a bank off-ramp is your choice.']
      ],
      links: [],
      copies: [{ label: 'Copy the two questions', text: 'Which Solana venue should I use first, and which cash-out account should I name?' }]
    },
    {
      id: 'billing-actions',
      title: 'Decide billing and unlock Actions',
      status: 'waiting',
      waitingText: 'Decide when we ask you',
      why: 'Two billing choices wait on you: dRPC Pro and the GitHub Actions billing lock. Neither spends money until you say yes.',
      facts: [
        ['dRPC Pro', '$49 per month ($42 per month billed yearly), 300 RPS, 163M CU pool included. Free plan: $0, 25 RPS, 50M CU pool.'],
        ['GitHub Actions', 'Account locked due to a billing issue. Latest run 52060963356 failed with zero steps.'],
        ['Free workaround', 'Register a self-hosted runner and set repository variable CI_RUNNER to self-hosted.']
      ],
      links: [
        { label: 'Open dRPC pricing plans', url: 'https://drpc.org/pricing' },
        { label: 'Open GitHub billing settings', url: 'https://github.com/settings/billing' }
      ],
      copies: [{ label: 'Copy the two decisions', text: 'dRPC Pro ($49 per month): yes or no. GitHub Actions billing: unlock or stay locked.' }]
    },
    {
      id: 'document-ai',
      title: 'Approve Google Drive scan',
      status: 'ready',
      why: 'Say yes to scan Google Drive for scanned files worth Document AI. We list the files with page counts and cost before anything is spent.',
      facts: [
        ['Cost', '$1.50 per 1,000 pages for Enterprise Document OCR.'],
        ['Pass check', 'A list of scanned files with page counts and cost at $1.50 per 1,000 pages.'],
        ['Spend', 'No spend until you say yes.']
      ],
      links: [{ label: 'Open Document AI pricing', url: 'https://cloud.google.com/document-ai/pricing' }],
      copies: [{ label: 'Copy the yes reply', text: 'yes' }]
    }
  ];

  const SOURCES = [
    'aave-keeper-base main 99a6807: config/chains/ethereum.json, scripts/deploy.ts, scripts/deploy-stage.ts, docs/KEYS.md, docs/UNIVERSAL-DEPLOY-PLAN.md, docs/DASHBOARD.md, docs/plan/solana-2026-12-23.md, docs/INTEGRATIONS.md, docs/CI.md, docs/drpc-2026-12-20.md; read ' + READ_AT_PT + '.',
    'chronos-console main 41cebd2e: ingest/chronos-console/lib/phone.cjs, lib/termuxcheck.cjs, docs/OPERATIONS.md; read ' + READ_AT_PT + '.',
    'Supabase public.queue_rows rows n01 to n35; read 2026-12-27 5:26 PM PST.',
    'Live Ethereum RPC https://ethereum-rpc.publicnode.com: chain id 1, block 26725559, operator balance 0.00688166998509984 ETH; read ' + READ_AT_PT + '.',
    'Google Document AI pricing, dRPC pricing, F-Droid Termux and Termux:Styling pages, Termux wiki; read ' + READ_AT_PT + '.'
  ];

  function wordCount(text) {
    return String(text).trim().split(/\s+/).filter(Boolean).length;
  }

  function isDone(done, id) {
    return !!(done && Object.prototype.hasOwnProperty.call(done, id) && done[id]);
  }

  function countDone(steps, done) {
    return steps.filter(function (s) { return isDone(done, s.id); }).length;
  }

  function isReady(step, done) {
    if (step.status === 'ready') return true;
    return !!(step.blockedBy && isDone(done, step.blockedBy));
  }

  function firstOpenIndex(steps, done) {
    for (let i = 0; i < steps.length; i++) if (!isDone(done, steps[i].id)) return i;
    return steps.length;
  }

  function stepNumber(steps, index) {
    if (index < 0 || index >= steps.length) return steps.length;
    return index + 1;
  }

  function progressPercent(steps, done) {
    if (!steps.length) return 0;
    return Math.round((countDone(steps, done) / steps.length) * 100);
  }

  function statusText(step, done) {
    if (isDone(done, step.id)) return 'Done';
    if (isReady(step, done)) return UI.readyNow;
    return step.waitingText || UI.waitingNow;
  }

  function allCopies(steps) {
    const out = [];
    for (const step of steps) for (const copy of step.copies || []) out.push({ stepId: step.id, label: copy.label, text: copy.text, machine: copy.machine || '' });
    return out;
  }

  // Copy one exact payload. Android Chrome uses navigator.clipboard.writeText; if that is missing or
  // refused, fallbackSelect(text) selects the visible text so Chenzo can long-press and copy by hand.
  async function copyWithFallback(text, env) {
    const e = env || {};
    const nav = e.navigator;
    let primaryError = null;
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(text);
        return { ok: true, method: 'clipboard', error: null };
      } catch (err) {
        primaryError = err && err.message ? err.message : String(err);
      }
    }
    if (typeof e.fallbackSelect === 'function') {
      let selected = false;
      try {
        selected = (await e.fallbackSelect(text)) === true;
      } catch (err) {
        return { ok: false, method: 'fallback-selection', error: err && err.message ? err.message : String(err) };
      }
      return { ok: selected, method: 'fallback-selection', error: primaryError };
    }
    return { ok: false, method: 'none', error: primaryError || 'no clipboard and no selection fallback' };
  }

  function loadLocal(storage, key) {
    try {
      if (!storage) return { done: {} };
      const raw = storage.getItem(key || STORAGE_KEY);
      if (!raw) return { done: {} };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.done || typeof parsed.done !== 'object') return { done: {} };
      const clean = {};
      for (const id of Object.keys(parsed.done)) if (parsed.done[id]) clean[id] = String(parsed.done[id]);
      return { done: clean };
    } catch (e) {
      return { done: {} };
    }
  }

  function saveLocal(storage, state, key) {
    try {
      if (!storage) return false;
      storage.setItem(key || STORAGE_KEY, JSON.stringify({ done: state.done || {}, savedAt: new Date().toISOString() }));
      return true;
    } catch (e) {
      return false;
    }
  }

  function mergeRemote(steps, done, rows) {
    const merged = Object.assign({}, done);
    const ids = new Set(steps.map(function (s) { return s.id; }));
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row && row.done === true && ids.has(row.step_id) && !merged[row.step_id]) {
          merged[row.step_id] = row.updated_at || new Date().toISOString();
        }
      }
    }
    return merged;
  }

  return {
    READ_AT_PT: READ_AT_PT,
    STORAGE_KEY: STORAGE_KEY,
    TABLE: TABLE,
    TABLE_PATH: TABLE_PATH,
    UI: UI,
    STEPS: STEPS,
    SOURCES: SOURCES,
    wordCount: wordCount,
    isDone: isDone,
    countDone: countDone,
    isReady: isReady,
    firstOpenIndex: firstOpenIndex,
    stepNumber: stepNumber,
    progressPercent: progressPercent,
    statusText: statusText,
    allCopies: allCopies,
    copyWithFallback: copyWithFallback,
    loadLocal: loadLocal,
    saveLocal: saveLocal,
    mergeRemote: mergeRemote
  };
});
