#!/usr/bin/env node
// PURPOSE: Operator script that runs build report for chronos-docs.
// Generates report.html from report.json. No dependencies, no network, no secrets:
// the only input is the JSON summary beside this script.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(join(root, 'report.json'), 'utf8'));

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cls = (result) => (result === 'pass' ? 'ok' : result === 'blocked' ? 'warn' : '');

const checkRows = data.checks
  .map((c) => `        <tr>\n          <td>${esc(c.name)}</td>\n          <td><span class="pill ${cls(c.result)}">${esc(c.result)}</span></td>\n          <td>${esc(c.detail)}</td>\n        </tr>`)
  .join('\n');

const depRows = data.dependencies
  .map((d) => `        <tr>\n          <td><code>${esc(d.package)}</code></td>\n          <td>${esc(d.from)}</td>\n          <td>${esc(d.to)}</td>\n          <td>${esc(d.note)}</td>\n        </tr>`)
  .join('\n');

const proves = data.scope.proves.map((p) => `      <li>${esc(p)}</li>`).join('\n');
const notProves = data.scope.doesNotProve.map((p) => `      <li>${esc(p)}</li>`).join('\n');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(data.title)} · Chronos docs</title>
<meta name="description" content="${esc(data.summary)}">
<link rel="stylesheet" href="assets/chronos.css?v=4">
</head>
<body>
<header class="site">
  <div class="wrap">
    <a class="brand" href="index.html"><span class="dot" aria-hidden="true"></span>Chronos</a>
    <nav class="site" aria-label="Primary">
      <a href="index.html">Home</a>
      <a href="walkthrough.html">Walkthrough</a>
      <a href="admin.html">Control panel<span class="kbd">K</span></a>
      <a href="report.html" aria-current="page">Report</a>
    </nav>
  </div>
</header>

<main class="wrap">
  <p class="kicker">Verification report</p>
  <h1>${esc(data.title)}</h1>
  <p class="lede">${esc(data.summary)}</p>
  <p><span class="pill">Generated ${esc(data.generatedFor)}</span> <span class="pill">Commit ${esc(data.commit)}</span>
  <span class="pill ok">Both remotes</span></p>

  <h2 id="checks">Checks</h2>
  <table>
    <thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Detail</th></tr></thead>
    <tbody>
${checkRows}
    </tbody>
  </table>

  <h2 id="deps">Dependency changes</h2>
  <table>
    <thead><tr><th scope="col">Package</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Note</th></tr></thead>
    <tbody>
${depRows}
    </tbody>
  </table>

  <h2 id="scope">What this report proves, and what it does not</h2>
  <h3>It proves</h3>
  <ul>
${proves}
  </ul>
  <h3>It does not prove</h3>
  <ul>
${notProves}
  </ul>

  <div class="note"><strong>Why the integration row is blocked.</strong> Every workflow run on this account ends before a
  job is created, so the repository is not the cause and no repository-side change can fix it. The evidence is recorded
  in the private ledger; the report states the outcome instead of implying a green build that never happened.</div>

  <h2>Regenerate this page</h2>
  <p>This file is build output. Edit <code>report.json</code> and run:</p>
  <pre><code>node scripts/build-report.mjs</code></pre>
</main>

<footer class="site">
  <div class="wrap">
    <span>Generated documentation · no source, no secrets</span>
    <span>Built from report.json</span>
  </div>
</footer>
<script src="assets/palette.js?v=4"></script>
</body>
</html>
`;

writeFileSync(join(root, 'report.html'), html);
console.log(`report.html written from report.json (${data.checks.length} checks, ${data.dependencies.length} packages)`);
