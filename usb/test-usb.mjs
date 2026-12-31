#!/usr/bin/env node
// PURPOSE: Tests for the USB builder. Run: node usb/test-usb.mjs.
// Tests for the USB builder. Run: node usb/test-usb.mjs
//
// 1. A secret placed in a file makes the scan fail (and the builder refuses to zip).
// 2. A manifest that says "working" for a product whose check did not exit 0 is rejected.
// 3. The committed bundle (usb/out) passes the manifest check, the zip check and the secret scan.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  scanText, scanTree, validateManifest, verifyZip, buildUsb, USB_TEST_HOOKS,
} from './build-usb.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.log('FAIL ' + name + ' — ' + e.message); process.exitCode = 1; }
}

// Secret-looking strings are built from pieces so this test file never holds one.
const P = (...parts) => parts.join('');
const FAKE = {
  aws: P('AK', 'IA', 'Z7Q2W3E4R5T6Y7U8'),
  gh: P('gh', 'p_', 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8'),
  stripe: P('sk', '_live_', '9f8e7d6c5b4a3210zyxw'),
  jwt: P('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'ey', 'JzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV'),
  pem: P('-----BEGIN ', 'RSA PRIVATE', ' KEY-----'),
  hexkey: P('0x', '4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d'),
  assign: P('api', '_key = "', 'Xy7Kp2Qm9Rt4Vw8Z', '"'),
};

test('scan catches every planted secret type', () => {
  const text = ['aws ' + FAKE.aws, 'gh ' + FAKE.gh, 'stripe ' + FAKE.stripe, 'jwt ' + FAKE.jwt,
    FAKE.pem, 'private_key: ' + FAKE.hexkey, FAKE.assign].join('\n');
  const hits = scanText(text, 'planted.txt');
  const rules = new Set(hits.map((h) => h.rule));
  for (const r of ['aws-access-key', 'github-token', 'stripe-live-key', 'jwt', 'private-key-block', 'raw-private-key', 'hard-coded-credential']) {
    assert.ok(rules.has(r), 'missed rule ' + r + ' (got ' + [...rules].join(', ') + ')');
  }
});

test('scan ignores placeholders and publishable keys', () => {
  const clean = [
    'SUPABASE_KEY = "sb_publishable_abcdefgh12345678"',
    'api_key = "your_api_key_placeholder_here"',
    'password: "example-password-123456"',
    'const token = "test-token-1234567890"',
    'const secretKey = process.env.SECRET_KEY_VALUE',
  ].join('\n');
  assert.deepEqual(scanText(clean, 'clean.js'), []);
});

test('a secret in a folder fails the tree scan, and the allowlist can exempt a named fixture', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-secret-'));
  fs.mkdirSync(path.join(dir, 'works', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'works', 'demo', 'notes.txt'), 'token: ' + FAKE.gh + '\n');
  const bad = scanTree(dir);
  assert.equal(bad.findings.length, 1);
  const ok = scanTree(dir, [{ path: 'works/demo/notes.txt', rule: 'github-token', why: 'test fixture' }]);
  assert.equal(ok.findings.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('builder refuses to finish when a secret is in a copied product (no zip is left behind)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-build-'));
  const repos = path.join(root, 'repos');
  fs.mkdirSync(path.join(repos, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(repos, 'demo', 'leak.txt'), P('sec', 'ret = "', 'Xy7Kp2Qm4Rt4Vw8Z', '"') + '\n');
  const usbDir = path.join(root, 'usb');
  fs.mkdirSync(usbDir, { recursive: true });
  fs.writeFileSync(path.join(usbDir, 'products.json'), JSON.stringify({
    date: '2026-12-31', name: 'test', archive: 'test-usb.zip',
    links: { index: 'x', archivePages: 'x', archiveRelease: 'x' },
    paidApi: { name: 'n', purpose: 'p', status: 'partial', baseUrl: 'x', checkout: 'x', quickstart: 'x', repo: 'x', live: [], pricing: [], endpoints: [], auth: 'a', envNames: [], missing: [] },
    products: [{
      id: 'demo', name: 'Demo', repo: 'vinnieboy707/demo', purpose: 'A product used only to prove the secret scan stops the build.', copy: { from: 'demo', to: 'demo', exclude: [] },
      checks: [{ label: 'trivial', cwd: 'demo', cmd: 'true' }], deployed: false, links: [], run: [],
      notReady: { why: 'x', needs: [], observed: [] },
    }],
  }));
  const outDir = path.join(root, 'out');
  assert.throws(() => buildUsb({ reposDir: repos, outDir, usbDir }), /secret scan failed/);
  assert.equal(fs.existsSync(path.join(outDir, 'test-usb.zip')), false, 'zip must not exist after a failed scan');
  fs.rmSync(root, { recursive: true, force: true });
});

test('builder never copies build artifacts such as tsconfig.tsbuildinfo or next-env.d.ts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-build-artifacts-'));
  const repos = path.join(root, 'repos');
  fs.mkdirSync(path.join(repos, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(repos, 'demo', 'clean.txt'), 'a clean shipped file\n');
  fs.writeFileSync(path.join(repos, 'demo', 'tsconfig.tsbuildinfo'), '{"build":true}\n');
  fs.writeFileSync(path.join(repos, 'demo', 'next-env.d.ts'), '/// <reference types="next" />\n');
  const usbDir = path.join(root, 'usb');
  fs.mkdirSync(usbDir, { recursive: true });
  fs.writeFileSync(path.join(usbDir, 'products.json'), JSON.stringify({
    date: '2026-12-31', name: 'test', archive: 'test-usb.zip',
    links: { index: 'x', archivePages: 'x', archiveRelease: 'x' },
    paidApi: { name: 'n', purpose: 'p', status: 'partial', baseUrl: 'x', checkout: 'x', quickstart: 'x', repo: 'x', live: [], pricing: [], endpoints: [], auth: 'a', envNames: [], missing: [] },
    products: [{
      id: 'demo', name: 'Demo', repo: 'vinnieboy707/demo', purpose: 'A product used only to prove build artifacts are never copied into the archive.', copy: { from: 'demo', to: 'demo', exclude: [] },
      checks: [{ label: 'trivial', cwd: 'demo', cmd: 'true' }], deployed: false, links: [], run: [],
      notReady: { why: 'x', needs: [], observed: [] },
    }],
  }));
  const outDir = path.join(root, 'out');
  const { manifest } = buildUsb({ reposDir: repos, outDir, usbDir });
  const shipped = path.join(outDir, 'works', 'demo');
  assert.ok(fs.existsSync(path.join(shipped, 'clean.txt')), 'clean file must be copied');
  assert.equal(fs.existsSync(path.join(shipped, 'tsconfig.tsbuildinfo')), false, 'tsconfig.tsbuildinfo must not be copied');
  assert.equal(fs.existsSync(path.join(shipped, 'next-env.d.ts')), false, 'next-env.d.ts must not be copied');
  const entries = USB_TEST_HOOKS.zipEntries(path.join(outDir, manifest.archive));
  assert.ok(entries.includes('works/demo/clean.txt'));
  assert.ok(!entries.some((e) => e.endsWith('.tsbuildinfo')), 'zip must hold no tsbuildinfo');
  assert.ok(!entries.some((e) => e.endsWith('next-env.d.ts')), 'zip must hold no next-env.d.ts');
  fs.rmSync(root, { recursive: true, force: true });
});

// --- Real bundle checks -----------------------------------------------------
const manifestPath = path.join(OUT, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.log('FAIL committed bundle: usb/out/manifest.json is missing — run node usb/build-usb.mjs first');
  process.exitCode = 1;
} else {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const allowlist = manifest.secretScan.allowlist || [];

  test('committed manifest passes every rule (working => check exit 0, works/ exists, notReady matches)', () => {
    const res = validateManifest(manifest, { outDir: OUT });
    assert.ok(res.working >= 1, 'at least one working product expected');
  });

  test('a manifest that marks a product working when its check exited 1 is rejected', () => {
    const bad = JSON.parse(JSON.stringify(manifest));
    const w = bad.products.find((p) => p.status === 'working');
    w.checks[0].exitCode = 1;
    assert.throws(() => validateManifest(bad, { outDir: OUT }), /exited 1/);
  });

  test('a manifest that marks a product working with no checks is rejected', () => {
    const bad = JSON.parse(JSON.stringify(manifest));
    const w = bad.products.find((p) => p.status === 'working');
    w.checks = [];
    assert.throws(() => validateManifest(bad, { outDir: OUT }), /has no checks/);
  });

  test('a manifest that marks a product working but has no works/ folder is rejected', () => {
    const bad = JSON.parse(JSON.stringify(manifest));
    const w = bad.products.find((p) => p.status === 'working');
    w.worksPath = 'works/does-not-exist';
    assert.throws(() => validateManifest(bad, { outDir: OUT }), /missing from/);
  });

  test('a manifest with a non-working product in notReady AND marked working is rejected', () => {
    const bad = JSON.parse(JSON.stringify(manifest));
    const nr = bad.notReady[0];
    bad.products.find((p) => p.id === nr).status = 'working';
    assert.throws(() => validateManifest(bad), /notReady|exited|no checks/);
  });

  test('every non-working product is outside works/ and says why and what it needs', () => {
    for (const id of manifest.notReady) {
      const p = manifest.products.find((x) => x.id === id);
      assert.equal(p.worksPath, null, id);
      assert.equal(fs.existsSync(path.join(OUT, 'works', id)), false, id + ' should not be in works/');
      assert.ok(p.statusReason.length > 8, id + ' has no reason');
      assert.ok(p.needs.length > 0, id + ' has no needs list');
    }
  });

  test('the committed zip holds only scanned files and passes the secret scan entry by entry', () => {
    assert.equal(manifest.secretScan.passed, true);
    assert.deepEqual(manifest.secretScan.findings, []);
    const zipPath = path.join(OUT, manifest.archive);
    assert.ok(fs.existsSync(zipPath), 'zip missing');
    const listed = USB_TEST_HOOKS.zipEntries(zipPath);
    assert.ok(listed.includes('INDEX.html'));
    assert.ok(listed.includes('PAID-API.html'));
    assert.ok(listed.includes('manifest.json'));
    assert.ok(!listed.includes(manifest.archive), 'zip must not contain itself');
    verifyZip(zipPath, OUT, listed, allowlist);
    assert.ok(fs.statSync(zipPath).size < 24 * 1024 * 1024, 'zip over 24 MB');
  });

  test('INDEX.html names every product purpose and the paid API page', () => {
    const html = fs.readFileSync(path.join(OUT, 'INDEX.html'), 'utf8');
    for (const p of manifest.products) assert.ok(html.includes(p.purpose.slice(0, 40)), 'INDEX is missing purpose of ' + p.id);
    assert.ok(html.includes('PAID-API.html'));
    assert.ok(!/https?:\/\/[^"']+\.(js|css)/.test(html), 'INDEX must not need external scripts or styles');
    const paid = fs.readFileSync(path.join(OUT, 'PAID-API.html'), 'utf8');
    assert.ok(paid.includes('/v1/books/{county}') && paid.includes('checkout'));
  });
}

console.log('\n' + (process.exitCode ? 'FAILED' : 'PASS') + ': ' + passed + ' USB tests');
