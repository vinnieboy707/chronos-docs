// PURPOSE: Operator script that runs test docs for chronos-docs.
// Repo checks for chronos-docs: docs pages, schema policy, read-only rule, vocabulary.
// Run: node --test scripts/test-docs.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { completeDefinitionProblems, completionClaimProblems } from './conformance.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function walk(dir, rel = '') {
  const out = [];
  for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (d.name === '.git' || d.name === 'node_modules' || d.name === 'out') continue;
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) out.push(...walk(join(dir, d.name), r));
    else if (d.isFile()) out.push(r);
  }
  return out;
}

function localLinks(html, file) {
  const refs = [...html.matchAll(/\b(?:href|src)\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1]);
  const base = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) + '/' : '';
  return refs
    .filter((u) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?|\$\{)/i.test(u) && !u.includes('${') && !u.includes('{{'))
    .map((u) => base + u.split('?')[0].split('#')[0]);
}

test('README purpose header matches the project', () => {
  const readme = read('README.md');
  assert.match(readme, /^> \*\*Purpose \(plain words\):\*\* The public, no-login docs site for Chronos/m);
  assert.match(readme, /^> \*\*Status, verified 2026-12-31:\*\* \*\*WORKING and deployed\.\*\*/m);
  assert.match(readme, /check_all\.sh/, 'README must name the one check command');
  assert.match(readme, /docs\/COVERAGE_MAP\.md/);
  assert.match(readme, /docs\/VOCABULARY\.md/);
});

test('every local link on every page resolves', () => {
  const pages = ['index.html', 'walkthrough.html', 'admin.html', 'report.html', 'app/index.html', 'app/onboarding.html'];
  for (const page of pages) {
    assert.ok(existsSync(join(ROOT, page)), page + ' missing');
    const html = read(page);
    for (const link of localLinks(html, page)) {
      if (link === '' || link === '.') continue;
      assert.ok(existsSync(join(ROOT, link)), page + ' links to missing ' + link);
    }
  }
});

test('all page scripts compile and the command center keeps the onboarding link', () => {
  for (const f of ['app/app.js', 'app/onboarding.js', 'assets/palette.js', 'assets/walkthrough.js', 'app/onboarding-data.js']) {
    assert.doesNotThrow(() => new vm.Script(read(f), { filename: f }), f + ' must compile');
  }
  const appIndex = read('app/index.html');
  assert.match(appIndex, /href="onboarding\.html"/);
  assert.match(appIndex, /Your personal onboarding steps/);
});

test('page scripts never sign or send', () => {
  const js = ['app/app.js', 'app/onboarding.js', 'app/onboarding-data.js', 'assets/palette.js', 'assets/walkthrough.js'].map(read).join('\n');
  for (const banned of [/ethereum\.request/, /sendTransaction/, /eth_sendRawTransaction/, /PRIVATE_KEY\s*=/, /privateKey\s*:/, /signTransaction/]) {
    assert.doesNotMatch(js, banned, 'forbidden signing/sending token ' + banned);
  }
  assert.doesNotMatch(js, /sb_secret_[A-Za-z0-9_-]{16,}/);
  assert.doesNotMatch(js, /service_role/);
});

test('a Supabase read failure is reported, never shown as zero', () => {
  const data = read('app/onboarding-data.js');
  const page = read('app/onboarding.js');
  assert.match(data, /syncRead:\s*'Supabase read failed; browser copy still works'/);
  assert.match(page, /syncRead/);
  assert.match(page, /savedLocal|syncWrite/);
  assert.doesNotMatch(data, /catch\s*\([^)]*\)\s*\{\s*return\s+0\s*;\s*\}/, 'a failed read must not turn into zero');
});

test('report.html matches report.json (generated block not stale)', () => {
  const rj = JSON.parse(read('report.json'));
  const html = read('report.html');
  assert.ok(rj.title && rj.summary && Array.isArray(rj.checks) && rj.checks.length > 0);
  assert.ok(html.includes(rj.title));
  assert.ok(html.includes(rj.summary));
  for (const c of rj.checks) {
    assert.ok(html.includes(c.name), 'report.html missing check ' + c.name);
    assert.ok(html.includes(c.detail), 'report.html missing detail for ' + c.name);
  }
  assert.doesNotMatch(html, /<script\b[^>]*src=["']https?:/i, 'generated report needs no external script');
});

test('status.json names release, date and commit; telemetry sample is valid JSON', () => {
  const st = JSON.parse(read('status.json'));
  assert.match(st.release, /^\d+\.\d+\.\d+$/);
  assert.match(st.updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(st.commit && st.owner && st.owner.name);
  const tel = JSON.parse(read('app/api/telemetry'));
  assert.equal(typeof tel, 'object');
});

test('onboarding schema policy: anon can only select, insert and update done rows', () => {
  const sql = read('scripts/onboarding-progress.sql');
  assert.match(sql, /create table if not exists public\.onboarding_progress/);
  assert.match(sql, /alter table public\.onboarding_progress enable row level security/);
  assert.match(sql, /grant select, insert, update on public\.onboarding_progress to anon/);
  assert.doesNotMatch(sql, /grant[^;]*delete[^;]*to anon/i, 'anon must not get delete');
  assert.doesNotMatch(sql, /create policy[^;]*for delete/i, 'no delete policy');
  assert.doesNotMatch(sql, /to authenticated/i, 'grant is anon only');
  assert.match(sql, /check \(done = true\)/);
  assert.match(sql, /onboarding_progress_step_len check \(char_length\(step_id\) between 1 and 64\)/);
  const data = read('app/onboarding-data.js');
  assert.match(data, /TABLE = 'public\.onboarding_progress'/);
  assert.match(data, /TABLE_PATH = 'onboarding_progress'/);
  const ids = [...data.matchAll(/\bid:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.equal(ids.length, 12);
  for (const id of ids) assert.ok(id.length >= 1 && id.length <= 64, 'step id fits the schema check: ' + id);
});

test('USB builder excludes build artifacts and the committed zip is consistent', () => {
  const builder = read('usb/build-usb.mjs');
  assert.match(builder, /tsbuildinfo/, 'builder must skip *.tsbuildinfo');
  assert.match(builder, /next-env\.d\.ts/, 'builder must skip next-env.d.ts');
  const report = JSON.parse(read('usb/out/build-report.json'));
  const manifest = JSON.parse(read('usb/out/manifest.json'));
  assert.equal(manifest.archive, 'chenzo-usb.zip');
  assert.equal(report.entries, manifest.secretScan.filesScanned + 4, 'zip entries = scanned files + the 4 top-level pages');
});

test('vocabulary terms each carry a plain meaning, a source and an enforcing token', () => {
  const vocab = read('docs/VOCABULARY.md');
  const blocks = vocab.split(/^## Term: /m).slice(1);
  assert.ok(blocks.length >= 8, 'expected at least 8 vocabulary terms');
  for (const term of ['Chronos', 'publishable key', 'onboarding step', 'FAILED', 'machine tag', 'USB bundle', 'no-send rule', 'complete']) {
    assert.ok(blocks.some((b) => b.startsWith(term + '\n')), 'missing term ' + term);
  }
  for (const block of blocks) {
    const name = block.split('\n')[0].trim();
    assert.match(block, /Plain meaning:\s*\S/, name + ': no plain meaning');
    assert.match(block, /Source:\s*\S/, name + ': no source');
    const m = block.match(/Enforced by: `([^`]+)`(?: :: `([^`]+)`)?/);
    assert.ok(m, name + ': no enforcing test');
    assert.ok(existsSync(join(ROOT, m[1])), name + ': enforcing file missing ' + m[1]);
    if (m[2]) assert.ok(read(m[1]).includes(m[2]), name + ': enforcing token not found');
  }
});

test('complete means the full check ran and exited 0', () => {
  const vocab = read('docs/VOCABULARY.md');
  assert.deepEqual(completeDefinitionProblems(vocab), [], 'complete definition must carry every clause');
  const weakened = vocab.replace(/exit(?:ed)? 0/gi, 'was seen');
  assert.notEqual(weakened, vocab, 'fixture must remove the exit 0 clause');
  assert.ok(completeDefinitionProblems(weakened).length > 0, 'removing the exit 0 clause must fail the check');
});

test('a status line that claims complete must name the exit 0 evidence', () => {
  assert.deepEqual(completionClaimProblems(read('README.md')), []);
  assert.ok(completionClaimProblems('> **Status, verified:** **complete.**').length > 0, 'complete without exit 0 must fail');
});

test('only the allowlisted keys and no secret-shaped value is in this repo own files', () => {
  const files = walk(ROOT).filter((f) => !f.startsWith('usb/out/works/') && !f.endsWith('.zip') && !f.endsWith('.png') && !f.endsWith('.ico'));
  const patterns = [
    /0x[0-9a-fA-F]{64}/, /sb_secret_[A-Za-z0-9_-]{16,}/, /ghp_[A-Za-z0-9]{20,}/, /sk_live_[A-Za-z0-9]{10,}/,
    /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl/,
  ];
  for (const f of files) {
    const t = read(f);
    for (const re of patterns) assert.doesNotMatch(t, re, f + ' holds a secret-shaped value ' + re);
  }
});
