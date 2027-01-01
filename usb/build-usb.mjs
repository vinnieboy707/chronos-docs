#!/usr/bin/env node
// PURPOSE: Build Chenzo's USB drive: a small offline archive (chenzo-usb.zip) holding.
// Build Chenzo's USB drive: a small offline archive (chenzo-usb.zip) holding
// only the products whose checks passed (exit 0), plus INDEX.html, PAID-API.html,
// manifest.json and a secret-scan report.
//
// Rules:
//  - A product is "working" ONLY when every one of its checks ran and exited 0.
//    It is then, and only then, copied into works/<id>/.
//  - Any secret-looking string in the bundle fails the build and deletes the zip.
//  - No network call is made by this script.
//
// Usage: node usb/build-usb.mjs --repos <dir with one checkout per repo> [--out usb/out]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATE = '2026-12-31';

// ---------------------------------------------------------------------------
// Secret patterns. Built from pieces so this file never matches its own rules.
// ---------------------------------------------------------------------------
export const SECRET_RULES = [
  { id: 'aws-access-key', re: new RegExp('\\bAK' + 'IA[0-9A-Z]{16}\\b') },
  { id: 'github-token', re: new RegExp('\\b(gh' + '[pousr]_[A-Za-z0-9]{30,}|github' + '_pat_[A-Za-z0-9_]{20,})\\b') },
  { id: 'openai-anthropic-key', re: new RegExp('\\bsk-' + '(ant-)?[A-Za-z0-9_-]{20,}\\b') },
  { id: 'stripe-live-key', re: new RegExp('\\b(sk' + '|rk)_live_[A-Za-z0-9]{10,}\\b') },
  { id: 'supabase-secret-key', re: new RegExp('\\bsb' + '_secret_[A-Za-z0-9_-]{10,}') },
  { id: 'slack-token', re: new RegExp('\\bxox' + '[baprs]-[A-Za-z0-9-]{10,}') },
  { id: 'google-api-key', re: new RegExp('\\bAI' + 'za[0-9A-Za-z_-]{35}\\b') },
  { id: 'jwt', re: new RegExp('\\bey' + 'J[A-Za-z0-9_-]{10,}\\.ey' + 'J[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}') },
  { id: 'private-key-block', re: new RegExp('-----BEGIN ' + '[A-Z ]*PRIVATE KEY-----') },
  { id: 'telegram-bot-token', re: new RegExp('\\b[0-9]{8,10}:' + '[A-Za-z0-9_-]{35}\\b') },
];

const PLACEHOLDER = /(example|your[_-]?|placeholder|sample|dummy|fake|redacted|changeme|change[_-]?me|test[_-]?key|not[_-]?a[_-]?key|xxxx|\*\*\*\*|\.\.\.|<[a-z]+>)/i;

// A hard-coded password / secret / token assignment with a value that looks real
// (16+ chars, letters and digits, no spaces or slashes, not an obvious placeholder).
const ASSIGN_RULE = {
  id: 'hard-coded-credential',
  re: new RegExp('\\b(pass' + 'word|passwd|pwd|sec' + 'ret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\\b\\s*[:=]\\s*["\'`]([A-Za-z0-9+/=_-]{16,})["\'`]', 'gi'),
  check(text, m) {
    const v = m[2];
    if (PLACEHOLDER.test(v)) return false;
    if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v)) return false;
    return true;
  },
};

// A bare 0x + 64 hex private key on a line that names a key or signer.
const HEXKEY_RULE = {
  id: 'raw-private-key',
  re: new RegExp('\\b0x[0-9a-fA-F]{64}\\b', 'g'),
  lineAware: true,
  check(line, m) {
    if (!/(private|secret|signer|deployer|owner[_-]?key|wallet[_-]?key)/i.test(line)) return false;
    return true;
  },
};

function allowlisted(relPath, ruleId, allowlist) {
  const norm = relPath.replace(/\\/g, '/');
  return (allowlist || []).some((a) => {
    if (a.rule && a.rule !== ruleId) return false;
    const p = String(a.path || '').replace(/\\/g, '/');
    return p && (norm === p || norm.endsWith('/' + p) || norm.includes('/' + p));
  });
}

/** Scan one text for secret-looking strings. Returns [{rule, file, line, match (masked)}]. */
export function scanText(text, relPath, allowlist = []) {
  const findings = [];
  const lines = text.split('\n');
  const mask = (m) => m.slice(0, 6) + '…[masked ' + m.length + ' chars]';
  for (const rule of SECRET_RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : rule.re.flags + 'g');
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      const line = text.slice(0, m.index).split('\n').length;
      if (allowlisted(relPath, rule.id, allowlist)) continue;
      findings.push({ rule: rule.id, file: relPath, line, match: mask(m[0]) });
    }
  }
  for (const rule of [ASSIGN_RULE, HEXKEY_RULE]) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const re = new RegExp(rule.re.source, rule.re.flags);
      let m;
      while ((m = re.exec(line)) !== null) {
        if (m[0] === '') { re.lastIndex++; continue; }
        const ok = rule.lineAware ? rule.check(line, m) : rule.check(line, m);
        if (!ok) continue;
        if (allowlisted(relPath, rule.id, allowlist)) continue;
        findings.push({ rule: rule.id, file: relPath, line: i + 1, match: mask(rule.lineAware ? m[0] : m[2]) });
      }
    }
  }
  return findings;
}

/** Walk a directory and scan every text file. Returns {filesScanned, findings, allowlistedHits}. */
export function scanTree(rootDir, allowlist = []) {
  const findings = [];
  let filesScanned = 0;
  const skip = new Set(['.git', 'node_modules', '__pycache__']);
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (d.name === 'chenzo-usb.zip' || skip.has(d.name)) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { walk(p); continue; }
      const buf = fs.readFileSync(p);
      if (buf.includes(0)) continue; // binary
      filesScanned++;
      const rel = path.relative(rootDir, p).replace(/\\/g, '/');
      findings.push(...scanText(buf.toString('utf8'), rel, allowlist));
    }
  };
  walk(rootDir);
  return { filesScanned, findings };
}

// ---------------------------------------------------------------------------
// Manifest contract
// ---------------------------------------------------------------------------
export const STATUSES = ['working', 'partial', 'broken', 'not deployed'];

/** Throw if the manifest breaks the rules. Returns the count of working products. */
export function validateManifest(manifest, { outDir = null } = {}) {
  const errs = [];
  if (!manifest || manifest.schema !== 1) errs.push('manifest.schema must be 1');
  if (!Array.isArray(manifest.products) || manifest.products.length === 0) errs.push('manifest.products must be a non-empty array');
  const notReadyIds = new Set(manifest.notReady || []);
  let working = 0;
  const ids = new Set();
  for (const p of manifest.products || []) {
    if (!p.id) errs.push('a product has no id');
    if (ids.has(p.id)) errs.push(p.id + ': duplicate id');
    ids.add(p.id);
    if (!STATUSES.includes(p.status)) errs.push(p.id + ': bad status ' + p.status);
    if (!p.purpose || String(p.purpose).trim().length < 20) errs.push(p.id + ': purpose missing or too short');
    if (p.status === 'working') {
      working++;
      if (!Array.isArray(p.checks) || p.checks.length === 0) errs.push(p.id + ': working but has no checks');
      for (const c of p.checks || []) {
        if (c.exitCode !== 0) errs.push(p.id + ': working but check "' + (c.label || c.command) + '" exited ' + c.exitCode);
      }
      if (!p.worksPath || !String(p.worksPath).startsWith('works/')) errs.push(p.id + ': working but worksPath is not under works/');
      if (outDir && p.worksPath && !fs.existsSync(path.join(outDir, p.worksPath))) errs.push(p.id + ': working but ' + p.worksPath + ' is missing from ' + outDir);
      if (notReadyIds.has(p.id)) errs.push(p.id + ': listed as working and as not ready');
    } else {
      if (p.worksPath !== null) errs.push(p.id + ': not working but worksPath is not null');
      if (!notReadyIds.has(p.id)) errs.push(p.id + ': not working but missing from notReady');
      if (!p.statusReason || String(p.statusReason).trim().length < 8) errs.push(p.id + ': not working but statusReason is missing');
    }
  }
  for (const id of notReadyIds) {
    const p = (manifest.products || []).find((x) => x.id === id);
    if (!p) errs.push('notReady lists unknown product ' + id);
    else if (p.status === 'working') errs.push(id + ': in notReady but marked working');
  }
  if (!manifest.secretScan || manifest.secretScan.passed !== true) errs.push('manifest.secretScan.passed must be true');
  if (manifest.secretScan && Array.isArray(manifest.secretScan.findings) && manifest.secretScan.findings.length > 0) errs.push('manifest.secretScan carries findings');
  if (errs.length) throw new Error('manifest check failed:\n  - ' + errs.join('\n  - '));
  return { working, notReady: notReadyIds.size };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Build output and local files are never shipped, whatever a product's exclude list says.
const BUILD_ARTIFACT_NAMES = new Set(['.git', 'node_modules', '__pycache__', '.next', 'coverage', '.DS_Store', 'next-env.d.ts']);
function isBuildArtifact(rel) {
  const parts = rel.split('/');
  if (parts.some((x) => BUILD_ARTIFACT_NAMES.has(x))) return true;
  return rel.endsWith('.tsbuildinfo');
}

function excluded(rel, excludes) {
  const parts = rel.split('/');
  if (isBuildArtifact(rel)) return true;
  for (const e of excludes || []) {
    if (e.startsWith('*.')) { if (rel.endsWith(e.slice(1))) return true; continue; }
    if (e.includes('*')) {
      const re = new RegExp('^' + e.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
      if (re.test(rel)) return true;
      continue;
    }
    if (rel === e || rel.startsWith(e + '/') || rel.split('/').includes(e)) return true;
  }
  return false;
}

function copyTree(src, dest, excludes) {
  let bytes = 0, files = 0;
  const walk = (s, d, rel) => {
    fs.mkdirSync(d, { recursive: true });
    for (const ent of fs.readdirSync(s, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (excluded(r, excludes)) continue;
      const sp = path.join(s, ent.name), dp = path.join(d, ent.name);
      if (ent.isDirectory()) walk(sp, dp, r);
      else if (ent.isFile()) { fs.copyFileSync(sp, dp); bytes += fs.statSync(sp).size; files++; }
      else if (ent.isSymbolicLink()) { /* skip links */ }
    }
  };
  walk(src, dest, '');
  return { files, bytes };
}

function runCheck(reposDir, check) {
  const cwd = path.join(reposDir, check.cwd);
  const r = spawnSync('/bin/bash', ['-lc', check.cmd], { cwd, encoding: 'utf8', timeout: 240000, maxBuffer: 32 * 1024 * 1024 });
  const out = ((r.stdout || '') + '\n' + (r.stderr || '')).trim();
  const lines = out.split('\n').map((l) => l.trimEnd()).filter(Boolean);
  let summary = lines.slice(-1)[0] || '';
  const passLine = ['ℹ pass', 'ℹ fail', 'PASS:', 'passed', 'OK'].map((k) => [...lines].reverse().find((l) => l.includes(k))).find(Boolean);
  if (passLine && passLine !== summary) summary = summary + ' | ' + passLine;
  if (r.status !== 0) {
    const bad = lines.find((l) => /^(FAIL|✖|✗|Error|AssertionError)|AssertionError|exited with|Traceback/.test(l));
    if (bad) summary = bad + (summary && summary !== bad ? ' | ' + summary : '');
  }
  return {
    label: check.label,
    command: check.cmd,
    cwd: check.cwd,
    exitCode: r.status === null ? 124 : r.status,
    ranAt: new Date().toISOString(),
    summary: summary.replace(/\s+/g, ' ').slice(0, 400),
  };
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------
const CSS = `
:root{--bg:#0f1216;--card:#171c22;--line:#2a323c;--ink:#e8edf2;--dim:#9aa7b4;--ok:#35c46b;--warn:#e8b23a;--bad:#e5604d;--blue:#5aa9f5}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:30px;margin:8px 0 4px}h2{font-size:22px;margin:36px 0 12px;border-bottom:1px solid var(--line);padding-bottom:6px}
h3{margin:0 0 6px;font-size:20px}.sub{color:var(--dim);margin:0 0 14px}
.badge{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;vertical-align:middle}
.ok{background:rgba(53,196,107,.15);color:var(--ok);border:1px solid rgba(53,196,107,.5)}
.warn{background:rgba(232,178,58,.14);color:var(--warn);border:1px solid rgba(232,178,58,.5)}
.bad{background:rgba(229,96,77,.14);color:var(--bad);border:1px solid rgba(229,96,77,.5)}
.mut{background:rgba(154,167,180,.12);color:var(--dim);border:1px solid var(--line)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;margin:14px 0}
.purpose{font-size:18px;margin:8px 0 12px;color:#f3f7fb}
.kv{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;font-size:14px;margin:8px 0}
.kv dt{color:var(--dim)}.kv dd{margin:0;word-break:break-word}
code{background:#0b0e12;border:1px solid var(--line);border-radius:5px;padding:1px 5px;font-size:13px}
pre{background:#0b0e12;border:1px solid var(--line);border-radius:8px;padding:10px;overflow:auto;font-size:13px;white-space:pre-wrap}
a{color:var(--blue)}ul{margin:6px 0 0 20px;padding:0}li{margin:3px 0}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
th{color:var(--dim);font-weight:600}
.top{background:#12181f;border:1px solid var(--line);border-radius:12px;padding:16px}
.btn{display:inline-block;background:var(--ok);color:#07130c;font-weight:700;padding:10px 14px;border-radius:9px;text-decoration:none;margin:6px 8px 6px 0}
.btn2{display:inline-block;border:1px solid var(--line);color:var(--ink);padding:9px 12px;border-radius:9px;text-decoration:none;margin:6px 8px 6px 0}
.small{font-size:13px;color:var(--dim)}
.toc a{margin-right:14px}
`;

function badge(status) {
  const cls = status === 'working' ? 'ok' : status === 'broken' ? 'bad' : status === 'partial' ? 'warn' : 'mut';
  return '<span class="badge ' + cls + '">' + esc(status) + '</span>';
}

function linksHtml(links) {
  if (!links || !links.length) return '<span class="small">No live address.</span>';
  return links.map((l) => '<a href="' + esc(l.url) + '"' + (/^https?:/.test(l.url) ? ' target="_blank" rel="noopener"' : '') + '>' + esc(l.label) + '</a>').join(' · ');
}

function renderIndex(cfg, products, scanInfo) {
  const works = products.filter((p) => p.status === 'working');
  const rest = products.filter((p) => p.status !== 'working');
  const page = (p) => {
    if (p.links && p.links.some((l) => l.url === 'PAID-API.html')) return 'works/PAID-API.html';
    return p.links && p.links.length ? p.links[0].url : p.repoUrl;
  };
  const worksHtml = works.map((p) => {
    const checks = p.checks.map((c) =>
      '<tr><td>' + esc(c.label) + '</td><td><code>' + esc(c.command) + '</code></td><td><b>' + c.exitCode + '</b></td><td class="small">' + esc(c.summary) + '</td></tr>').join('');
    return '<article class="card" id="' + esc(p.id) + '">' +
      '<h3>' + esc(p.name) + ' ' + badge(p.status) + ' ' + (p.deployed ? '<span class="badge ok">deployed</span>' : '<span class="badge mut">not deployed</span>') + '</h3>' +
      '<p class="purpose"><b>What it is for:</b> ' + esc(p.purpose) + '</p>' +
      '<dl class="kv">' +
      '<dt>Checks (all exit 0)</dt><dd><table><tr><th>Check</th><th>Command</th><th>Exit</th><th>Last line</th></tr>' + checks + '</table></dd>' +
      '<dt>Live address</dt><dd>' + linksHtml(p.links) + '</dd>' +
      '<dt>Files in this USB</dt><dd><a href="' + esc(p.worksPath) + '/README.md">' + esc(p.worksPath) + '/</a> <span class="small">(' + p.files + ' files, ' + (p.bytes / 1024).toFixed(0) + ' KB)</span></dd>' +
      (p.notes ? '<dt>Note</dt><dd>' + esc(p.notes) + '</dd>' : '') +
      '</dl>' +
      '<b>How to run it</b><ul>' + p.run.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>' +
      '</article>';
  }).join('\n');

  const restHtml = rest.map((p) => {
    const n = p.notReady || {};
    return '<article class="card" id="' + esc(p.id) + '">' +
      '<h3>' + esc(p.name) + ' ' + badge(p.status) + ' ' + (p.deployed ? '<span class="badge ok">live</span>' : '') + '</h3>' +
      '<p class="purpose"><b>What it is for:</b> ' + esc(p.purpose) + '</p>' +
      '<dl class="kv">' +
      '<dt>Why it is not in works/</dt><dd>' + esc(p.statusReason) + '</dd>' +
      '<dt>What was seen on ' + DATE + '</dt><dd><ul>' + (n.observed || []).map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul></dd>' +
      '<dt>What it still needs</dt><dd><ul>' + (n.needs || []).map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul></dd>' +
      '<dt>Link</dt><dd>' + linksHtml(p.links) + '</dd>' +
      '</dl></article>';
  }).join('\n');

  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Chenzo\'s USB drive — ' + DATE + '</title><style>' + CSS + '</style></head><body><div class="wrap">' +
    '<h1>Chenzo\'s USB drive</h1>' +
    '<p class="sub">Built ' + DATE + '. Works offline in any browser. Every product says what it is for. Only products that passed their checks (exit 0) are in <code>works/</code>.</p>' +
    '<div class="top">' +
    '<a class="btn" href="chenzo-usb.zip">Download the archive (chenzo-usb.zip)</a>' +
    '<a class="btn2" href="' + esc(cfg.links.archiveRelease) + '">GitHub release asset</a>' +
    '<a class="btn2" href="PAID-API.html">Paid API details</a>' +
    '<a class="btn2" href="#not-ready">Not ready (' + rest.length + ')</a>' +
    '<p class="small" style="margin:10px 0 0">' + works.length + ' working products · ' + rest.length + ' not ready · secret scan: ' + scanInfo.filesScanned + ' files, 0 findings' +
    '<br>Live copy of this page: <a href="' + esc(cfg.links.index) + '">' + esc(cfg.links.index) + '</a></p>' +
    '</div>' +
    '<h2>Works — checked, exit 0</h2>' + worksHtml +
    '<h2 id="not-ready">Not ready — left out honestly</h2>' +
    '<p class="sub">These are not in <code>works/</code>. Each one says why and what it still needs.</p>' + restHtml +
    '<h2>Paid API</h2><div class="card"><p class="purpose"><b>' + esc(cfg.paidApi.name) + ':</b> ' + esc(cfg.paidApi.purpose) + '</p>' +
    '<p>Live checkout: <a href="' + esc(cfg.paidApi.checkout) + '" target="_blank" rel="noopener">' + esc(cfg.paidApi.checkout) + '</a> · <a href="PAID-API.html">Full details page (endpoints, credits, what is missing)</a></p></div>' +
    '<h2>How this USB was made</h2><div class="card"><ul>' +
    '<li>The script that builds this archive is <a href="' + esc(cfg.links.scriptRepo) + '">chronos-docs/usb/build-usb.mjs</a>. It ran every check shown above and saved the exit code.</li>' +
    '<li>A product goes into <code>works/</code> only when every check exits 0. The test <code>usb/test-usb.mjs</code> fails if the manifest says working without exit 0, or if a secret lands in the bundle.</li>' +
    '<li>Every text file in the archive was scanned for keys, tokens and passwords before zipping. The scan found 0 problems' + (scanInfo.allowlisted ? ' (one allowlisted test fixture: ' + esc(scanInfo.allowlisted) + ')' : '') + '.</li>' +
    '<li>Full list with status, reasons and links: <a href="manifest.json">manifest.json</a> · scan report: <a href="secret-scan.json">secret-scan.json</a></li>' +
    '</ul></div>' +
    '<p class="small">Generated ' + esc(scanInfo.generatedAt) + '. Checkouts were read from a local clone of each repo on GitHub (vinnieboy707).</p>' +
    '</div></body></html>\n';
}

function renderPaidApi(api) {
  const rows = api.endpoints.map((e) => '<tr><td><code>' + esc(e.method) + ' ' + esc(e.path) + '</code></td><td>' + (e.credits ? e.credits : 'free') + '</td><td>' + esc(e.what) + '</td></tr>').join('');
  const priceRows = api.pricing.map((p) => '<tr><td>' + esc(p.item) + '</td><td>' + esc(p.value) + '</td></tr>').join('');
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Paid API details — ' + esc(api.name) + '</title><style>' + CSS + '</style></head><body><div class="wrap">' +
    '<h1>Paid API: ' + esc(api.name) + '</h1>' +
    '<p class="sub"><a href="INDEX.html">← Back to the USB drive</a></p>' +
    '<div class="card"><p class="purpose"><b>What it is for:</b> ' + esc(api.purpose) + '</p>' +
    '<p><span class="badge warn">' + esc(api.status) + '</span> <span class="badge ok">live</span> The checkout page and the capabilities endpoint answer. The data endpoints need an API key and a database that is not in this USB.</p>' +
    '<dl class="kv">' +
    '<dt>Base address</dt><dd><a href="' + esc(api.baseUrl) + '" target="_blank" rel="noopener">' + esc(api.baseUrl) + '</a></dd>' +
    '<dt>Checkout page</dt><dd><a href="' + esc(api.checkout) + '" target="_blank" rel="noopener">' + esc(api.checkout) + '</a></dd>' +
    '<dt>Quickstart</dt><dd><a href="' + esc(api.quickstart) + '" target="_blank" rel="noopener">' + esc(api.quickstart) + '</a></dd>' +
    '<dt>Code</dt><dd><a href="' + esc(api.repo) + '" target="_blank" rel="noopener">' + esc(api.repo) + '</a></dd>' +
    '</dl></div>' +
    '<h2>Live checks on ' + DATE + '</h2><div class="card"><table><tr><th>What</th><th>Address</th><th>Result</th></tr>' +
    api.live.map((l) => '<tr><td>' + esc(l.label) + '</td><td><a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.url) + '</a></td><td>' + esc(l.result) + '</td></tr>').join('') +
    '</table></div>' +
    '<h2>Price and payment</h2><div class="card"><table><tr><th>Item</th><th>Value</th></tr>' + priceRows + '</table>' +
    '<p class="small">About: 1 credit = $0.01, so the 1-credit book list costs about $0.01, the 5-credit parcel dossier about $0.05, and the 10-credit county book about $0.10. Prices come from the code defaults (credits per endpoint) and fly.toml (CREDITS_PER_DOLLAR=100). Chenzo sets the final price.</p></div>' +
    '<h2>Endpoints</h2><div class="card"><table><tr><th>Endpoint</th><th>Credits</th><th>What it returns</th></tr>' + rows + '</table>' +
    '<p style="margin-top:10px"><b>Auth:</b> ' + esc(api.auth) + '</p></div>' +
    '<h2>What the owner must set (names only, no values here)</h2><div class="card"><p>' + api.envNames.map((n) => '<code>' + esc(n) + '</code>').join(' ') + '</p>' +
    '<p class="small">Values stay in the Fly.io dashboard. They never go into this archive or into Git.</p></div>' +
    '<h2>What is still missing</h2><div class="card"><ul>' + api.missing.map((m) => '<li>' + esc(m) + '</li>').join('') + '</ul></div>' +
    '</div></body></html>\n';
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
export function buildUsb({ reposDir, outDir, usbDir = HERE, allowlistOverride = null } = {}) {
  const cfg = JSON.parse(fs.readFileSync(path.join(usbDir, 'products.json'), 'utf8'));
  const allowlist = allowlistOverride || cfg.secretAllowlist || [];
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const products = [];
  const manifestProducts = [];
  for (const p of cfg.products) {
    let checks = [];
    let status = p.status || 'not deployed';
    let statusReason = (p.notReady && p.notReady.why) || '';
    let worksPath = null, files = 0, bytes = 0;

    if (p.checks && p.checks.length) {
      checks = p.checks.map((c) => runCheck(reposDir, c));
      for (const c of checks) {
        console.log((c.exitCode === 0 ? 'PASS ' : 'FAIL ') + p.id + ' :: ' + c.label + ' :: exit ' + c.exitCode + ' :: ' + c.summary.slice(0, 120));
      }
      const allPass = checks.every((c) => c.exitCode === 0);
      if (allPass) {
        status = 'working';
        statusReason = '';
        const src = path.join(reposDir, p.copy.from);
        const dest = path.join(outDir, 'works', p.copy.to);
        const res = copyTree(src, dest, p.copy.exclude || []);
        files = res.files; bytes = res.bytes;
        worksPath = 'works/' + p.copy.to;
      } else {
        status = p.statusIfFail || 'broken';
        statusReason = (p.notReady && p.notReady.why) || 'A check exited non-zero.';
      }
    }

    const entry = {
      id: p.id,
      name: p.name,
      purpose: p.purpose,
      status,
      statusReason,
      deployed: !!p.deployed,
      links: p.links || [],
      repo: 'https://github.com/' + p.repo,
      repoDir: p.repo,
      checks,
      worksPath,
      files,
      bytes,
      run: p.run || [],
      notes: p.notes || '',
      observed: (p.notReady && p.notReady.observed) || [],
      needs: (p.notReady && p.notReady.needs) || [],
    };
    products.push(entry);
    manifestProducts.push(entry);
  }

  const allowlistedText = allowlist.map((a) => a.path + ' (' + a.rule + ')').join('; ');
  fs.writeFileSync(path.join(outDir, 'PAID-API.html'), renderPaidApi(cfg.paidApi));

  // 0) Scan the copied products and the paid API page first, so INDEX.html can show the real count.
  const pre = scanTree(outDir, allowlist);
  if (pre.findings.length) {
    fs.rmSync(path.join(outDir, cfg.archive), { force: true });
    console.error('SECRET SCAN FAILED: ' + pre.findings.length + ' finding(s)');
    for (const f of pre.findings) console.error('  ' + f.file + ':' + f.line + ' [' + f.rule + '] ' + f.match);
    throw new Error('secret scan failed: ' + pre.findings.length + ' finding(s)');
  }
  const scanInfo = { generatedAt: new Date().toISOString(), filesScanned: pre.filesScanned + 1, zipMB: '0.0', allowlisted: allowlistedText };
  fs.writeFileSync(path.join(outDir, 'INDEX.html'), renderIndex(cfg, products, scanInfo));

  // 1) Tree scan before zipping (now includes INDEX.html).
  const treeScan = scanTree(outDir, allowlist);
  const scanReport = {
    tool: 'usb/build-usb.mjs',
    ranAt: new Date().toISOString(),
    filesScanned: treeScan.filesScanned,
    findings: treeScan.findings,
    allowlist,
    passed: treeScan.findings.length === 0,
  };
  fs.writeFileSync(path.join(outDir, 'secret-scan.json'), JSON.stringify(scanReport, null, 2) + '\n');
  if (!scanReport.passed) {
    console.error('SECRET SCAN FAILED: ' + treeScan.findings.length + ' finding(s)');
    for (const f of treeScan.findings) console.error('  ' + f.file + ':' + f.line + ' [' + f.rule + '] ' + f.match);
    fs.rmSync(path.join(outDir, cfg.archive), { force: true });
    throw new Error('secret scan failed: ' + treeScan.findings.length + ' finding(s)');
  }

  // 2) Manifest.
  const manifest = {
    schema: 1,
    name: cfg.name,
    date: cfg.date,
    generatedAt: new Date().toISOString(),
    archive: cfg.archive,
    downloadLinks: cfg.links,
    policy: 'A product is "working" only when every check ran and exited 0; only working products are copied into works/.',
    secretScan: { passed: true, filesScanned: treeScan.filesScanned, findings: [], allowlist },
    counts: { working: products.filter((p) => p.status === 'working').length, notReady: products.filter((p) => p.status !== 'working').length },
    products: manifestProducts,
    notReady: products.filter((p) => p.status !== 'working').map((p) => p.id),
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  // 3) Scan the two JSON files we just wrote.
  for (const f of ['manifest.json', 'secret-scan.json']) {
    const hit = scanText(fs.readFileSync(path.join(outDir, f), 'utf8'), f, allowlist);
    if (hit.length) {
      fs.rmSync(path.join(outDir, cfg.archive), { force: true });
      console.error('SECRET SCAN FAILED in ' + f + ': ' + JSON.stringify(hit));
      throw new Error('secret scan failed in ' + f);
    }
  }

  // 4) Zip everything except the zip itself, then verify the zip entry by entry.
  const entries = [];
  const collect = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (r === cfg.archive || r === 'build-report.json') continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) collect(p, r); else if (ent.isFile()) entries.push(r);
    }
  };
  collect(outDir, '');
  const zipTmp = path.join(outDir, '.building.zip');
  fs.rmSync(zipTmp, { force: true });
  const zr = spawnSync('zip', ['-q', '-r', '-X', zipTmp, ...entries], { cwd: outDir, encoding: 'utf8', timeout: 120000 });
  if (zr.status !== 0) throw new Error('zip failed: ' + (zr.stderr || zr.stdout));
  const zipPath = path.join(outDir, cfg.archive);
  fs.renameSync(zipTmp, zipPath);

  verifyZip(zipPath, outDir, entries, allowlist);

  const zsize = fs.statSync(zipPath).size;
  const mb = zsize / (1024 * 1024);
  if (mb > (cfg.maxZipMB || 24)) {
    fs.rmSync(zipPath, { force: true });
    throw new Error('archive is ' + mb.toFixed(1) + ' MB, over the ' + cfg.maxZipMB + ' MB mobile limit');
  }
  const report = {
    zip: cfg.archive,
    zipBytes: zsize,
    zipMB: Number(mb.toFixed(2)),
    zipSha256: sha256(fs.readFileSync(zipPath)),
    entries: entries.length,
    working: manifest.counts.working,
    notReady: manifest.counts.notReady,
    filesScanned: treeScan.filesScanned,
    generatedAt: manifest.generatedAt,
  };
  fs.writeFileSync(path.join(outDir, 'build-report.json'), JSON.stringify(report, null, 2) + '\n');
  validateManifest(manifest, { outDir });
  return { manifest, report };
}

function pyListZip(zipPath) {
  const r = spawnSync('python3', ['-c', 'import zipfile,sys,json; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', zipPath], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('cannot list zip: ' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
}

/** Check the zip holds exactly the scanned files, byte for byte, and scan every entry again. */
export function verifyZip(zipPath, outDir, entries, allowlist = []) {
  const listed = pyListZip(zipPath);
  const want = [...entries].sort();
  const got = listed.slice().sort();
  if (JSON.stringify(want) !== JSON.stringify(got)) {
    fs.rmSync(zipPath, { force: true });
    throw new Error('zip entries do not match the scanned file set');
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-zipcheck-'));
  try {
    // python's zipfile reads entry names literally (unzip treats [ ] as wildcards).
    const ex = spawnSync('python3', ['-c', 'import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, tmp], { encoding: 'utf8' });
    if (ex.status !== 0) throw new Error('cannot extract zip for checking: ' + ex.stderr);
    for (const rel of entries) {
      const onDisk = fs.readFileSync(path.join(outDir, rel));
      const fromZipPath = path.join(tmp, rel);
      if (!fs.existsSync(fromZipPath)) { fs.rmSync(zipPath, { force: true }); throw new Error('zip entry missing: ' + rel); }
      const fromZip = fs.readFileSync(fromZipPath);
      if (sha256(onDisk) !== sha256(fromZip)) {
        fs.rmSync(zipPath, { force: true });
        throw new Error('zip entry differs from the scanned file: ' + rel);
      }
      if (!fromZip.includes(0)) {
        const hits = scanText(fromZip.toString('utf8'), rel, allowlist);
        if (hits.length) {
          fs.rmSync(zipPath, { force: true });
          throw new Error('secret scan failed inside the zip at ' + rel + ': ' + JSON.stringify(hits));
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return true;
}

export const USB_TEST_HOOKS = {
  zipEntries(zipPath) {
    return pyListZip(zipPath);
  },
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const reposDir = get('--repos', null);
  const outDir = path.resolve(get('--out', path.join(HERE, 'out')));
  const usbDir = path.resolve(get('--usb-dir', HERE));
  if (!reposDir) {
    console.error('usage: node usb/build-usb.mjs --repos <checkout dir> [--out usb/out]');
    process.exit(2);
  }
  try {
    const { manifest, report } = buildUsb({ reposDir: path.resolve(reposDir), outDir, usbDir });
    console.log('\nBUILT ' + report.zip + ': ' + report.zipMB + ' MB, ' + report.entries + ' entries, sha256 ' + report.zipSha256.slice(0, 16) + '…');
    console.log('working: ' + manifest.products.filter((p) => p.status === 'working').map((p) => p.id).join(', '));
    console.log('not ready: ' + manifest.notReady.join(', '));
    console.log('secret scan: ' + report.filesScanned + ' files, 0 findings');
    process.exit(0);
  } catch (e) {
    console.error('BUILD FAILED: ' + e.message);
    process.exit(1);
  }
}
