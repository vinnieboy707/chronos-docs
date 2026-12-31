// PURPOSE: Operator script that runs test onboarding for chronos-docs.
// Tests for the onboarding page step data, copy payloads and copy/progress behaviour.
// Run: node --test scripts/test-onboarding.mjs   (from apps/chronos-docs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const D = require(join(ROOT, 'app', 'onboarding-data.js'));

const EXPECTED_IDS = [
  'operator-key', 'stop-old-engine', 'backup-home', 'mainnet-deploy', 'approve-deploy', 'fund-gas',
  'import-trades', 'fdroid-termux', 'dashboard-later', 'solana-cashout', 'billing-actions', 'document-ai'
];

function words(s) { return D.wordCount(s); }
function step(id) { return D.STEPS.find((s) => s.id === id); }
function sentenceCount(text) { return text.split(/[.!?]+(?:\s|$)/).filter((x) => x.trim().length > 0).length; }
function loadConfig(source) {
  const win = {};
  new Function('window', source)(win);
  return win.CHRONOS_ONBOARDING_CONFIG || {};
}

function assertCopyPayload(text, where) {
  assert.equal(typeof text, 'string', `${where}: copy text must be a string`);
  assert.ok(text.trim().length > 0, `${where}: copy text must not be empty`);
  assert.ok(!/[\r\n]/.test(text), `${where}: copy text must be one line (no pasted newline): ${JSON.stringify(text)}`);
  assert.ok(!/^(\$|#|>)\s/.test(text), `${where}: copy text must not include a shell prompt`);
  assert.ok(!(text.length >= 2 && (text[0] === '"' || text[0] === "'") && text[text.length - 1] === text[0]), `${where}: copy text must not be wrapped in quotes`);
  assert.ok(!text.includes('!'), `${where}: copy text must not contain ! (Termux collapses pastes)`);
  const withoutHereString = text.split('<<<').join('');
  assert.ok(!withoutHereString.includes('<<'), `${where}: copy text must not contain a heredoc`);
  assert.ok(!/0x[0-9a-fA-F]{64}/.test(text), `${where}: copy text must not contain a 32-byte hex key`);
  assert.ok(!/re_[A-Za-z0-9]{16,}/.test(text), `${where}: copy text must not contain a Resend key`);
  assert.ok(!/sb_secret_/.test(text), `${where}: copy text must not contain a Supabase secret key`);
  assert.ok(!/sk-[A-Za-z0-9]{16,}/.test(text), `${where}: copy text must not contain an API secret`);
  assert.ok(!/-----BEGIN/.test(text), `${where}: copy text must not contain a PEM block`);
}

test('there are twelve steps with stable ids in order', () => {
  assert.equal(D.STEPS.length, 12);
  assert.deepEqual(D.STEPS.map((s) => s.id), EXPECTED_IDS);
  assert.equal(new Set(D.STEPS.map((s) => s.id)).size, 12);
});

test('every step title, heading and button label is a 4 to 5 word phrase', () => {
  const headingAndButtonKeys = [
    'pageTitle', 'progressHeading', 'detailsHeading', 'commandsHeading', 'overviewHeading', 'savesHeading',
    'sourcesHeading', 'markDone', 'prev', 'next', 'showOverview', 'hideOverview', 'jump', 'back', 'copied',
    'selected', 'copyFailed', 'allDone', 'openSteps', 'readyNow', 'waitingNow'
  ];
  for (const key of headingAndButtonKeys) {
    const n = words(D.UI[key]);
    assert.ok(n === 4 || n === 5, `UI.${key} (${D.UI[key]}) must be 4 or 5 words, got ${n}`);
  }
  for (const s of D.STEPS) {
    const n = words(s.title);
    assert.ok(n === 4 || n === 5, `${s.id} title (${s.title}) must be 4 or 5 words, got ${n}`);
    assert.ok(sentenceCount(s.why) >= 1 && sentenceCount(s.why) <= 2, `${s.id} why must be one or two sentences`);
    assert.ok(Array.isArray(s.facts) && s.facts.length > 0, `${s.id} must carry facts`);
    for (const copy of s.copies || []) {
      const cn = words(copy.label);
      assert.ok(cn === 4 || cn === 5, `${s.id} copy button (${copy.label}) must be 4 or 5 words, got ${cn}`);
    }
    for (const link of s.links || []) {
      const ln = words(link.label);
      assert.ok(ln === 4 || ln === 5, `${s.id} link (${link.label}) must be 4 or 5 words, got ${ln}`);
      assert.match(link.url, /^https:\/\//, `${s.id} link must be an https URL`);
    }
  }
});

test('every copy payload is exact, single line, prompt free and secret free', () => {
  const copies = D.allCopies(D.STEPS);
  assert.ok(copies.length >= 17, 'expected at least 17 copy payloads');
  for (const c of copies) assertCopyPayload(c.text, `${c.stepId} :: ${c.label}`);
  const whole = JSON.stringify(D.STEPS);
  assert.ok(!/0x[0-9a-fA-F]{64}/.test(whole), 'step data must hold no 32-byte hex key');
  assert.ok(!/sb_secret_/.test(whole), 'step data must hold no Supabase secret key');
  assert.ok(!/-----BEGIN/.test(whole), 'step data must hold no PEM block');
  assert.ok(!/re_[A-Za-z0-9]{16,}/.test(whole), 'step data must hold no Resend key');
});

test('the Termux, deploy and dashboard commands match the verified lines', () => {
  const byLabel = (id, label) => step(id).copies.find((c) => c.label === label);
  assert.equal(
    byLabel('stop-old-engine', 'Copy the phone command').text,
    "pm2 delete chronos-engine; pm2 save; sed -i '/# >>> chronos: keep the engine running/,/# <<< chronos <<</d' ~/.bashrc"
  );
  assert.equal(
    byLabel('backup-home', 'Copy the backup command').text,
    'termux-setup-storage && tar -czf /sdcard/Download/termux-home-$(date +%Y%m%d-%H%M).tgz -C "$HOME" . && ls -lh /sdcard/Download/termux-home-*.tgz'
  );
  assert.equal(byLabel('mainnet-deploy', 'Copy the full verify line').text, 'cd "$HOME/aave-keeper-base" && npm run verify');
  assert.equal(byLabel('mainnet-deploy', 'Copy the deploy stage line').text, 'cd "$HOME/aave-keeper-base" && npm run deploy:stage -- --latest');
  assert.equal(
    byLabel('mainnet-deploy', 'Copy the mainnet deploy line').text,
    'cd "$HOME/aave-keeper-base" && DRY_RUN=false CHAIN_ID=1 RPC_URL=https://ethereum-rpc.publicnode.com DEPLOY_MAX_USD=1 npm run deploy:contract -- --confirm'
  );
  assert.match(byLabel('dashboard-later', 'Copy the phone install line').text, /^pkg install -y openssh && sshd && termux-open-url https:\/\/tailscale\.com\/download\/android && bash "\$HOME\/aave-keeper-base\/scripts\/dashboard\.sh" --install-shell$/);
  assert.match(byLabel('dashboard-later', 'Copy the laptop install line').text, /^curl -fsSL https:\/\/tailscale\.com\/install\.sh \| sh && sudo tailscale up && sudo apt-get update && sudo apt-get install -y openssh-server && sudo systemctl enable --now ssh && bash "\$HOME\/aave-keeper-base\/scripts\/dashboard\.sh" --install-shell$/);
  assert.equal(byLabel('dashboard-later', 'Copy the password command').text, 'passwd');
  for (const c of step('mainnet-deploy').copies) assert.equal(c.machine, 'PHONE (Termux)');
  assert.equal(step('dashboard-later').copies[0].machine, 'PHONE (Termux)');
  assert.equal(step('dashboard-later').copies[1].machine, 'LAPTOP (Ubuntu Terminal)');
});

test('the live-fact values are present and the waiting states are correct', () => {
  const whole = JSON.stringify(D.STEPS);
  for (const fact of [
    'PRIVATE_KEY', '0x7e0E77002DDb8482707086F9e3d97c8F9cd1350f', '0xbdf5cC5F73e81E5BE2d495f04BAc1A864372407a',
    '0.00056702637312', '0.0006254', '0.00688166998509984', '26725559', 'https://ethereum-rpc.publicnode.com',
    'data/executions.jsonl', '~/.config/aave-keeper/secrets.env', '~/.bashrc', '/sdcard/Download/termux-home-',
    'chronos-engine', 'com.termux.styling', 'https://f-droid.org/en/packages/com.termux/',
    'https://tailscale.com/download/android', 'https://tailscale.com/docs/install/linux',
    'https://login.tailscale.com/admin/machines', 'https://drpc.org/pricing', 'https://github.com/settings/billing',
    'https://cloud.google.com/document-ai/pricing', '$1.50 per 1,000 pages', '2026-12-26', '30 minutes'
  ]) {
    assert.ok(whole.includes(fact), `step data must include ${fact}`);
  }
  assert.ok(whole.includes('https://login.tailscale.com/admin/machines'), 'Tailscale admin link must be present');

  const readyNow = D.STEPS.filter((s) => s.status === 'ready').map((s) => s.id);
  assert.deepEqual(readyNow, ['operator-key', 'stop-old-engine', 'backup-home', 'import-trades', 'fdroid-termux', 'document-ai']);
  const waiting = D.STEPS.filter((s) => s.status === 'waiting').map((s) => s.id);
  assert.deepEqual(waiting, ['mainnet-deploy', 'approve-deploy', 'fund-gas', 'dashboard-later', 'solana-cashout', 'billing-actions']);
  assert.equal(step('mainnet-deploy').blockedBy, 'operator-key');
  assert.equal(step('approve-deploy').blockedBy, 'mainnet-deploy');
  assert.equal(step('fund-gas').blockedBy, undefined);
  assert.match(step('fund-gas').waitingText, /all contracts are deployed and configured/);
  assert.match(step('fund-gas').waitingText, /2026-12-26/);
});

test('copy uses navigator.clipboard.writeText, and falls back to selecting the text', async () => {
  const text = step('backup-home').copies[0].text;
  let written = null;
  const first = await D.copyWithFallback(text, {
    navigator: { clipboard: { writeText: async (t) => { written = t; } } },
    fallbackSelect: () => { throw new Error('fallback must not run when the clipboard works'); }
  });
  assert.equal(written, text, 'clipboard.writeText must receive exactly the command text');
  assert.deepEqual(first, { ok: true, method: 'clipboard', error: null });

  let selected = null;
  const second = await D.copyWithFallback(text, {
    navigator: {},
    fallbackSelect: async (t) => { selected = t; return true; }
  });
  assert.equal(selected, text, 'fallback must select exactly the command text');
  assert.equal(second.ok, true);
  assert.equal(second.method, 'fallback-selection');

  let selectedOnReject = null;
  const third = await D.copyWithFallback(text, {
    navigator: { clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } } },
    fallbackSelect: async (t) => { selectedOnReject = t; return true; }
  });
  assert.equal(selectedOnReject, text, 'a refused clipboard write must fall back to selection');
  assert.equal(third.method, 'fallback-selection');
  assert.equal(third.ok, true);
  assert.match(third.error, /NotAllowedError/);

  const fourth = await D.copyWithFallback(text, { navigator: {}, fallbackSelect: async () => false });
  assert.equal(fourth.ok, false);
  assert.equal(fourth.method, 'fallback-selection');
});

test('progress rules: first open step, ready and waiting, remote merge, local storage', () => {
  assert.equal(D.firstOpenIndex(D.STEPS, {}), 0);
  assert.equal(D.firstOpenIndex(D.STEPS, { 'operator-key': 'x' }), 1);
  const all = {};
  for (const s of D.STEPS) all[s.id] = 'x';
  assert.equal(D.firstOpenIndex(D.STEPS, all), 12);
  assert.equal(D.countDone(D.STEPS, all), 12);
  assert.equal(D.progressPercent(D.STEPS, all), 100);
  assert.equal(D.progressPercent(D.STEPS, {}), 0);
  assert.equal(D.isReady(step('mainnet-deploy'), {}), false);
  assert.equal(D.isReady(step('mainnet-deploy'), { 'operator-key': 'x' }), true);
  assert.equal(D.isReady(step('fund-gas'), all), false, 'gas funding stays waiting on the external rule');
  assert.match(D.statusText(step('operator-key'), {}), /Ready/);
  assert.match(D.statusText(step('fund-gas'), {}), /all contracts are deployed/);

  const merged = D.mergeRemote(D.STEPS, { 'backup-home': 'local' }, [
    { step_id: 'operator-key', done: true, updated_at: '2026-12-28T01:00:00Z' },
    { step_id: 'backup-home', done: true, updated_at: '2026-12-28T01:01:00Z' },
    { step_id: 'not-a-step', done: true },
    { step_id: 'import-trades', done: false }
  ]);
  assert.deepEqual(Object.keys(merged).sort(), ['backup-home', 'operator-key']);
  assert.equal(merged['operator-key'], '2026-12-28T01:00:00Z');

  const mem = {};
  const storage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  assert.equal(D.saveLocal(storage, { done: { 'operator-key': '2026-12-28T01:00:00Z' } }), true);
  assert.deepEqual(D.loadLocal(storage).done, { 'operator-key': '2026-12-28T01:00:00Z' });
  assert.deepEqual(D.loadLocal({ getItem: () => 'not json' }).done, {});
});

test('page files exist, the app page links to onboarding and no secret key is in the page', () => {
  const html = readFileSync(join(ROOT, 'app', 'onboarding.html'), 'utf8');
  assert.match(html, /Your personal onboarding steps/);
  assert.match(html, /onboarding-data\.js/);
  assert.match(html, /onboarding\.js/);
  assert.match(html, /onboarding\.css/);
  const appIndex = readFileSync(join(ROOT, 'app', 'index.html'), 'utf8');
  assert.match(appIndex, /href="onboarding\.html"/);
  assert.match(appIndex, /Your personal onboarding steps/);
  const js = readFileSync(join(ROOT, 'app', 'onboarding.js'), 'utf8');
  assert.ok(!/sb_secret_/.test(js), 'onboarding.js must hold no Supabase secret key');
  assert.ok(!/service_role/i.test(js), 'onboarding.js must hold no service role key');
  assert.match(js, /copyWithFallback/, 'copy must use the clipboard helper');
  assert.match(js, /navigator:\s*window\.navigator/, 'copy must pass the browser navigator');
  assert.match(js, /selection|selectNodeContents/, 'fallback must select the visible text');
  assert.match(js, /D\.TABLE_PATH/, 'page must use the PostgREST path without the schema prefix');
  assert.ok(!/D\.TABLE\b/.test(js), 'page URLs must not put public. into the REST path (that gives public.public.onboarding_progress)');
  const dataJs = readFileSync(join(ROOT, 'app', 'onboarding-data.js'), 'utf8');
  assert.match(dataJs, /TABLE = 'public\.onboarding_progress'/, 'table name must be public.onboarding_progress');
  assert.match(dataJs, /TABLE_PATH = 'onboarding_progress'/, 'REST path must be onboarding_progress');
  const cfgPath = join(ROOT, 'app', 'onboarding-config.js');
  assert.ok(existsSync(cfgPath), 'onboarding-config.js must exist');
  const cfg = readFileSync(cfgPath, 'utf8');
  assert.match(cfg, /sb_publishable_/, 'config must hold the public publishable key');
  const cfgObj = loadConfig(cfg);
  assert.match(cfgObj.supabaseUrl, /^https:\/\/[a-z0-9]+\.supabase\.co$/, 'config URL must be a clean https URL with no quotes');
  assert.match(cfgObj.supabaseKey, /^sb_publishable_[A-Za-z0-9_-]+$/, 'config key must be a clean publishable key with no quotes');
  assert.ok(!/sb_secret_/.test(cfg), 'config must not hold a Supabase secret key');
  assert.ok(!/service_role/i.test(cfg), 'config must not hold a service role key');
  assert.ok(!/0x[0-9a-fA-F]{64}/.test(cfg), 'config must not hold a private key');
});
