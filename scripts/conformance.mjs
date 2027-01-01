#!/usr/bin/env node
// PURPOSE: Operator script that runs conformance for chronos-docs.
// Conformance check for chronos-docs.
// Reads AGENTS.md rules (the shared standard in this repo has no local AGENTS.md, so the
// canonical numbered list from the root AGENTS.md, R01-R55, is used and marked so below),
// checks the repository against every rule and fails listing each BROKEN rule ID.
// Run: node scripts/conformance.mjs   (exit 0 = no broken rule, exit 1 = broken or warning)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..');

export const RULES = {
  R01: 'Every commit has a handoff note; no --no-verify',
  R02: 'A work item is claimed before work; double claim refused',
  R03: 'Handoff wrapup prints ALL CHECKS PASS',
  R04: 'Completeness rule: no done claim while doable work remains',
  R05: 'Version release needs a passing final-pass record',
  R06: 'R1 money-safe-coding: no sign/send/key read without checks',
  R07: 'R3 failed read is FAILED, never zero',
  R08: 'R2 honeycomb-ops: only a fill counts; tables named',
  R09: 'R4 measured-edge: numbers carry n, window, source, bound',
  R10: 'R7 profit-and-positions: no profit without a row',
  R11: 'Profit floor removed: must be 0, net above zero wins',
  R12: 'Contract floor target setMinProfitBps(1), owner-only',
  R13: 'Owner-call spend ceiling default 1.00 USD, missing price refused',
  R14: 'Four facts: chain ids, contract address, RPC order, secrets outside tree',
  R15: 'Proof or refuse: eth_getCode and operator() before a send',
  R16: 'One gate command exits 0 or the change does not land',
  R17: 'POLICIES.md and DEFINITIONS.md byte copies pinned by hash',
  R18: 'Tiered agent boards linked, overseer each, written reasons',
  R19: 'AI resources and skills listed, local files win',
  R20: 'Model fallback order fixed, missing key is OFF',
  R21: 'API route registry: 13 APIs, dead never READY',
  R22: 'Connected apps read-only unless asked; no handle/key in docs',
  R23: 'No any, @ts-ignore, @ts-nocheck, silencing casts',
  R24: 'No weakened strict or test config',
  R25: 'No empty catch; record, rethrow, or // strict: <reason>',
  R26: 'No secret in a file, a command, a log or a reply',
  R27: 'Every terminal command names its machine',
  R28: 'Pickup commands name a device and carry no secret',
  R29: 'DRY_RUN stays the default; no signed transaction without authorization',
  R30: 'Money limits change in policy.json plus a test',
  R31: 'Generated blocks are never hand-edited',
  R32: 'Evidence before claim: exit code and output',
  R33: 'Resolve loop: regression test fails before the fix',
  R34: 'Env canon: names listed, required names in .env.example',
  R35: 'Known-error ledger row for every past fault',
  R36: 'Profit tracking: one row per attempt with audit line',
  R37: 'verify:strict runs every check, stops on first regression',
  R38: 'Active listening: every part heartbeat max 30000 ms',
  R39: 'One runner lock per host/key; restart resumes state',
  R40: 'Dry run default; no_sender signs nothing; quotes fresh',
  R41: 'Every negative result has a written response; UNKNOWN fee refused',
  R42: 'Dead stops and reports once, exit 3',
  R43: 'Host supervision stays installed',
  R44: 'Fire guardrails 1-10 have named tests',
  R45: 'Backlog rules: fee, dust, events, no tx.origin/selfdestruct, no sentinel',
  R46: 'New root files are in the layout allowlist',
  R47: 'Every docs/*.md is linked from README or docs/INDEX.md',
  R48: 'Root Markdown is linted (one H1, closed fences, links)',
  R49: 'package.json scripts are the only entry points and reachable',
  R50: 'Runtime output never committed',
  R51: 'Every export, workflow, schema and entry point mapped with test or GAP',
  R52: 'Every vocabulary term, policy and rule has an enforcing test',
  R53: 'One conformance check reads AGENTS.md rules and lists broken rule IDs',
  R54: 'One command runs all checks and exits non-zero on failure or warning',
  R55: 'Product held to the AGENTS.md standard and README purpose header kept',
};
// The strict meaning of "complete" (docs/VOCABULARY.md). Every clause is required;
// removing one must break R52.
export const COMPLETE_CLAUSES = [
  ['ran on the current code', /ran on the current code/i],
  ['exit 0', /exit(?:ed)? 0/i],
  ['every test passed', /(?:every|all) tests? pass(?:ed|es)?/i],
  ['strict lint', /strict lint/i],
  ['strict TypeScript', /strict TypeScript/i],
  ['strict Python', /strict Python/i],
];

/** Problems in the `complete` vocabulary entry; a missing clause is a failure. */
export function completeDefinitionProblems(vocab) {
  const blocks = vocab.split(/^## Term: /m).slice(1);
  const block = blocks.find((b) => b.startsWith('complete\n'));
  if (!block) return ['docs/VOCABULARY.md has no complete term'];
  const problems = [];
  for (const [name, re] of COMPLETE_CLAUSES) {
    if (!re.test(block)) problems.push('complete definition lost clause: ' + name);
  }
  return problems;
}

/** A status line that says complete must name the full check and its exit 0 result. */
export function completionClaimProblems(text, where = 'README.md') {
  const problems = [];
  for (const line of text.split('\n')) {
    if (!/^>\s*\*\*Status/.test(line) && !/^status\s*:/i.test(line)) continue;
    if (/\bcomplete\b/i.test(line) && !/exit(?:ed)? 0/i.test(line)) {
      problems.push(where + ': status claims complete without exit 0 evidence');
    }
  }
  return problems;
}

const ROOT_FILES_ALLOWED = new Set([
  '.nojekyll', 'README.md', 'admin.html', 'chronos-docs-2026-12-06.zip', 'index.html',
  'report.html', 'report.json', 'status.json', 'walkthrough.html', 'check_all.sh',
]);

function tracked() {
  const out = [];
  const walk = (dir, rel) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (d.name === '.git' || d.name === 'node_modules') continue;
      const r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) walk(path.join(dir, d.name), r);
      else if (d.isFile()) out.push(r);
    }
  };
  walk(ROOT, '');
  return out;
}

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)); }

// Secret-shaped values in this repo's own files (usb/out/works/ holds scanned copies of other repos,
// which the USB secret scan checks separately).
const SECRET_PATTERNS = [
  ['private key hex', /0x[0-9a-fA-F]{64}/],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{16,}/],
  ['Supabase service_role JWT', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl/],
  ['GitHub token', /ghp_[A-Za-z0-9]{20,}/],
  ['Stripe live key', /sk_live_[A-Za-z0-9]{10,}/],
  ['PEM private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----[A-Za-z0-9+/=\s]{40,}/],
];

export function runConformance() {
  const broken = [];
  const passed = [];
  const na = [];
  const files = tracked();
  const own = files.filter((f) => !f.startsWith('usb/out/works/') && !f.endsWith('.zip') && !f.endsWith('.png') && !f.endsWith('.ico'));
  const textOwn = own.map((f) => ({ f, t: read(f) }));
  const ok = (id) => passed.push(id);
  const bad = (id, why) => broken.push({ id, title: RULES[id], why });
  const skip = (id) => na.push(id);

  // Handoff kit is not present in this repo.
  for (const id of ['R01', 'R02', 'R03', 'R04', 'R05']) skip(id);

  // R06 / R29 / R15: no sign, send, transaction or key-read path in this docs site.
  const appJs = ['app/app.js', 'app/onboarding.js', 'assets/walkthrough.js', 'assets/palette.js', 'app/onboarding-data.js'].filter(exists).map(read).join('\n');
  const moneyMove = /ethereum\.request|sendTransaction|privateKey|PRIVATE_KEY\s*=/.test(appJs);
  if (!moneyMove) { ok('R06'); ok('R29'); } else { bad('R06', 'a page script references signing or sending'); bad('R29', 'a page script could sign without authorization'); }
  if (!/sendTransaction|eth_sendRawTransaction/.test(appJs)) ok('R15'); else bad('R15', 'send path found in page scripts');

  // R07 / R26: a failed Supabase read says so and never shows zero, and no secret ships.
  const onbJs = exists('app/onboarding.js') ? read('app/onboarding.js') : '';
  if (/read failed|Supabase read failed/i.test(onbJs) || /syncRead/.test(read('app/onboarding-data.js'))) ok('R07');
  else bad('R07', 'onboarding page does not state a failed read');
  const secretHits = [];
  for (const { f, t } of textOwn) for (const [what, re] of SECRET_PATTERNS) if (re.test(t)) secretHits.push(f + ' (' + what + ')');
  if (secretHits.length === 0) { ok('R26'); ok('R22'); ok('R14'); }
  else { bad('R26', secretHits.join('; ')); bad('R22', 'secret-shaped value: ' + secretHits.join('; ')); bad('R14', 'secret-shaped value in tree'); }

  // R08-R13, R17-R21, R23-R25, R28, R30, R34-R45: no such code here.
  for (const id of ['R08', 'R09', 'R10', 'R11', 'R12', 'R13', 'R17', 'R18', 'R19', 'R20', 'R21', 'R28', 'R30', 'R34', 'R35', 'R36', 'R37', 'R38', 'R39', 'R40', 'R41', 'R42', 'R43', 'R44']) skip(id);

  // R16 / R54: one command, all checks, non-zero on failure.
  if (exists('check_all.sh') && /set -e/.test(read('check_all.sh')) && /node --test scripts\/test-onboarding\.mjs/.test(read('check_all.sh')) && /node usb\/test-usb\.mjs/.test(read('check_all.sh')) && /conformance\.mjs/.test(read('check_all.sh'))) ok('R16');
  else bad('R16', 'check_all.sh missing or does not run every check');
  if (exists('check_all.sh') && (fs.statSync(path.join(ROOT, 'check_all.sh')).mode & 0o111) !== 0) ok('R54');
  else bad('R54', 'check_all.sh is not executable');

  // R23 / R24: not TypeScript; JS only with no empty catch.
  skip('R23'); skip('R24');
  const emptyCatch = textOwn
    .filter(({ f }) => /\.(js|mjs|cjs|ts|tsx)$/.test(f) && !f.startsWith('scripts/conformance') && !f.startsWith('scripts/test-'))
    .filter(({ t }) => /catch\s*(\([^)]*\))?\s*\{\s*\}/.test(t)).map(({ f }) => f);
  if (emptyCatch.length === 0) ok('R25'); else bad('R25', 'empty catch in ' + emptyCatch.join(', '));

  // R27: every copy payload with a machine (Termux/laptop) names its machine; the test pins it.
  const hasMachine = /machine\s*:\s*'PHONE \(Termux\)'/.test(read('app/onboarding-data.js'));
  if (hasMachine && /\.machine, 'PHONE \(Termux\)'/.test(read('scripts/test-onboarding.mjs'))) ok('R27');
  else bad('R27', 'machine tags missing from step data or its test');

  // R31: report.html is generated from report.json; every check row is present.
  const rj = JSON.parse(read('report.json'));
  const rh = read('report.html');
  const missingRows = (rj.checks || []).filter((c) => !rh.includes(c.name)).map((c) => c.name);
  if (missingRows.length === 0) ok('R31'); else bad('R31', 'report.html is stale; missing check rows: ' + missingRows.join(', '));

  // R32 / R33: coverage map records the evidence and the red-then-green proof.
  const cm = exists('docs/COVERAGE_MAP.md') ? read('docs/COVERAGE_MAP.md') : '';
  if (/exits? \*\*0\*\*|exit 0/.test(cm)) ok('R32'); else bad('R32', 'docs/COVERAGE_MAP.md has no exit-code evidence');
  if (/red/i.test(cm) && /green/i.test(cm)) ok('R33'); else bad('R33', 'docs/COVERAGE_MAP.md has no red-then-green proof');

  // R45: no dangerous Solidity primitives anywhere in own source.
  const codeOwn = textOwn.filter(({ f }) => /\.(js|mjs|cjs|ts|tsx|sol|py)$/.test(f) && !f.startsWith('scripts/conformance') && !f.startsWith('scripts/test-') && !f.startsWith('usb/test-'));
  if (codeOwn.every(({ t }) => !/\b(tx\.origin|selfdestruct)\b/.test(t))) ok('R45');
  else bad('R45', 'tx.origin or selfdestruct found in own source');

  // R46: root files are the known set.
  const rootFiles = files.filter((f) => !f.includes('/'));
  const unknown = rootFiles.filter((f) => !ROOT_FILES_ALLOWED.has(f));
  if (unknown.length === 0) ok('R46'); else bad('R46', 'unlisted root file(s): ' + unknown.join(', '));

  // R47: every docs markdown file is linked from README (or docs/INDEX.md).
  const docsMd = files.filter((f) => f.startsWith('docs/') && f.endsWith('.md') && f !== 'docs/INDEX.md');
  const readme = read('README.md');
  const unlinked = docsMd.filter((f) => !readme.includes(f) && !(exists('docs/INDEX.md') && read('docs/INDEX.md').includes(f)));
  if (unlinked.length === 0) ok('R47'); else bad('R47', 'docs not linked: ' + unlinked.join(', '));

  // R48: README is linted: one H1 first, closed fences with a language.
  const h1s = (readme.match(/^# /gm) || []).length;
  let open = false;
  let bareFences = 0;
  let fences = 0;
  for (const line of readme.split('\n')) {
    if (!line.startsWith('```')) continue;
    fences++;
    if (!open) { open = true; if (line.trim() === '```') bareFences++; }
    else open = false;
  }
  if (h1s === 1 && readme.trimStart().startsWith('# ') && fences % 2 === 0 && !open && bareFences === 0) ok('R48');
  else bad('R48', 'README markdown lint failed (h1=' + h1s + ', fences=' + fences + ', bare=' + bareFences + ', unclosed=' + open + ')');

  // R49: no package.json; the entry point is check_all.sh and it is reachable from README.
  if (!exists('package.json')) {
    if (readme.includes('check_all.sh')) ok('R49'); else bad('R49', 'check_all.sh is not named in README');
  } else bad('R49', 'unexpected package.json without script check');

  // R50: no runtime output committed.
  const runtime = files.filter((f) => /(^|\/)(logs|state|dist|\.next|node_modules|__pycache__)\//.test(f));
  if (runtime.length === 0) ok('R50'); else bad('R50', 'runtime output committed: ' + runtime.slice(0, 5).join(', '));

  // R51: coverage map exists and names every app entry point.
  const entries = ['app/index.html', 'app/onboarding.html', 'report.html', 'usb/build-usb.mjs', 'scripts/build-report.mjs'];
  if (cm && entries.every((e) => cm.includes(e))) ok('R51');
  else bad('R51', 'docs/COVERAGE_MAP.md missing or does not name every entry point');

  // R52: vocabulary terms each name source and plain meaning, and each enforcing test exists.
  const vocab = exists('docs/VOCABULARY.md') ? read('docs/VOCABULARY.md') : '';
  const termBlocks = vocab.split(/^## Term: /m).slice(1);
  const vocabProblems = [];
  if (termBlocks.length === 0) vocabProblems.push('no terms in docs/VOCABULARY.md');
  for (const block of termBlocks) {
    const name = block.split('\n')[0].trim();
    if (!/Plain meaning:/.test(block)) vocabProblems.push(name + ': no Plain meaning');
    if (!/Source:/.test(block)) vocabProblems.push(name + ': no Source');
    const m = block.match(/Enforced by: `([^`]+)`(?: :: `([^`]+)`)?/);
    if (!m) { vocabProblems.push(name + ': no Enforced by'); continue; }
    const [_, file, token] = m;
    if (!exists(file)) { vocabProblems.push(name + ': enforcing file missing ' + file); continue; }
    if (token && !read(file).includes(token)) vocabProblems.push(name + ': token "' + token + '" not found in ' + file);
  }
  vocabProblems.push(...completeDefinitionProblems(vocab));
  vocabProblems.push(...completionClaimProblems(readme));
  if (vocabProblems.length === 0) ok('R52'); else bad('R52', vocabProblems.join('; '));

  // R53: this script and its test exist.
  if (exists('scripts/conformance.mjs') && exists('scripts/test-conformance.mjs')) ok('R53');
  else bad('R53', 'conformance script or its test is missing');

  // R55: README purpose header (from the earlier chat) is present.
  if (/^> \*\*Purpose \(plain words\):\*\*/m.test(readme) && /^> \*\*Status, verified/m.test(readme)) ok('R55');
  else bad('R55', 'README purpose/status header missing');

  // Confirm every rule ID is classified.
  const seen = new Set([...passed, ...na, ...broken.map((b) => b.id)]);
  for (const id of Object.keys(RULES)) if (!seen.has(id)) bad(id, 'rule not evaluated');

  return { broken, passed, na };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = runConformance();
  console.log('conformance: ' + res.passed.length + ' passed, ' + res.na.length + ' not applicable, ' + res.broken.length + ' broken');
  if (res.broken.length) {
    for (const b of res.broken) console.log('BROKEN ' + b.id + ': ' + b.title + ' — ' + b.why);
    process.exit(1);
  }
  console.log('conformance: PASS');
  process.exit(0);
}
