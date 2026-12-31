// PURPOSE: Operator script that runs test conformance for chronos-docs.
// Test wrapper around the conformance check: fails when any rule is broken.
// Run: node --test scripts/test-conformance.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { runConformance, RULES } from './conformance.mjs';

test('conformance check finds no broken rule and classifies every rule', () => {
  const res = runConformance();
  const lines = res.broken.map((b) => b.id + ': ' + b.title + ' — ' + b.why);
  assert.deepEqual(res.broken, [], 'broken rules:\n' + lines.join('\n'));
  assert.ok(res.passed.length > 0, 'expected some passing rules');
  const seen = new Set([...res.passed, ...res.na, ...res.broken.map((b) => b.id)]);
  for (const id of Object.keys(RULES)) assert.ok(seen.has(id), 'rule not classified: ' + id);
});
