import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watertightAction } from '../src/web/watertight-action.ts';

test('Remesh makes a watertight model once and can reuse the existing work', async () => {
  const calls: string[] = [];
  const host = { showWatertight() { calls.push('show'); }, async makeWatertight() { calls.push('make'); } };
  const make = watertightAction(false, host);
  assert.equal(make.label, 'Make watertight');
  await make.run();
  const show = watertightAction(true, host);
  assert.equal(show.label, 'Show watertight model');
  await show.run();
  assert.deepEqual(calls, ['make', 'show']);
});
