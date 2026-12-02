import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PaintModel, HISTORY_STEPS, HISTORY_NODES } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import type { RGB } from '../src/core/colour.ts';

/** A strip of n squares (2n triangles) along X, 10 mm each. */
const strip = (n: number): IndexedMesh => {
  const positions: number[] = [], triangles: number[] = [];
  for (let i = 0; i <= n; i++) positions.push(i * 10, 0, 0, i * 10, 10, 0);
  for (let i = 0; i < n; i++) { const a = i * 2; triangles.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  return { positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles) };
};
const state = (m: PaintModel) => JSON.stringify([[...m.faceMaterial], [...m.codes.entries()].sort()]);

test('every step is listed with a label, and going to one brings back its paint', () => {
  const m = new PaintModel(strip(6));
  const states = [state(m)];
  m.snapshot(); m.brush({ x: 5, y: 5, z: 0 }, 3, 1); states.push(state(m));
  m.snapshot(); m.paintFaces([4, 5], 2); states.push(state(m));
  m.snapshot('Cheeks'); m.bucket(8, [1 / 3, 1 / 3, 1 / 3], 3, { mode: 'part' }); states.push(state(m));
  m.snapshot();
  const h = m.history();
  assert.deepEqual(h.map((e) => e.label), ['Start', 'Brush · colour 2', 'Paint', 'Cheeks']);
  assert.ok(h[3].current && !h[3].undone && h.every((e) => e.depth === 0));
  // back to the brush step
  assert.ok(m.goTo(h[1].id));
  assert.equal(state(m), states[1]);
  const back = m.history();
  assert.deepEqual(back.map((e) => [e.current, e.undone]), [[false, false], [true, false], [false, true], [false, true]]);
  assert.ok(m.canRedo);
  // and forward again to the last
  assert.ok(m.goTo(h[3].id));
  assert.equal(state(m), states[3]);
  // undo and redo walk the same line
  m.undo(); m.undo();
  assert.equal(state(m), states[1]);
  m.redo();
  assert.equal(state(m), states[2]);
});

test('painting after going back makes a branch, and the branch left behind can be gone back to', () => {
  const m = new PaintModel(strip(6));
  m.snapshot(); m.paintFaces([0, 1], 1);
  m.snapshot(); m.paintFaces([2, 3], 2);
  const left = state(m);
  const leftId = m.historyHead;
  m.undo();
  m.snapshot(); m.paintFaces([6, 7], 3); // a new branch from the first step
  const right = state(m);
  m.snapshot();
  assert.ok(!m.canRedo, 'nothing to redo on the new branch');
  const h = m.history();
  assert.equal(h.length, 4);
  const branch = h.find((e) => e.id === leftId)!;
  assert.equal(branch.depth, 1, 'the step left behind is on a branch');
  assert.ok(branch.undone);
  assert.ok(m.goTo(leftId));
  assert.equal(state(m), left, 'the abandoned branch comes back');
  assert.ok(m.goTo(h.find((e) => e.current)!.id));
  assert.equal(state(m), right);
});

test('the palette comes back with the step that changed it', () => {
  const m = new PaintModel(strip(2));
  const a: RGB[] = [[255, 255, 255], [0, 0, 0]], b: RGB[] = [[255, 255, 255], [255, 0, 0], [0, 0, 255]];
  m.usePalette(a);
  m.snapshot(); m.paintFaces([0], 1);
  m.snapshot(); m.remap([0, 2]); m.usePalette(b, [], true);
  const h = m.history();
  assert.equal(h[h.length - 1].label, 'Colours changed');
  m.goTo(h[1].id);
  assert.deepEqual(m.palette.colours, a);
  assert.equal(m.faceMaterial[0], 1);
  m.goTo(h[2].id);
  assert.deepEqual(m.palette.colours, b);
  assert.equal(m.faceMaterial[0], 2);
});

test('the history keeps 100 steps back and a bounded number in all', () => {
  const m = new PaintModel(strip(4));
  for (let i = 0; i < HISTORY_STEPS + 30; i++) { m.snapshot(); m.paintFaces([i % 8], 1 + (i % 3)); }
  m.snapshot();
  let undone = 0;
  while (m.undo()) undone++;
  assert.equal(undone, HISTORY_STEPS);
  // many branches: the oldest ends of branches go first
  const b = new PaintModel(strip(4));
  for (let i = 0; i < HISTORY_NODES + 50; i++) {
    b.snapshot(); b.paintFaces([i % 8], 1 + (i % 3));
    b.snapshot(); b.paintFaces([(i + 1) % 8], 1 + ((i + 1) % 3));
    b.undo(); // leaves a branch behind every time
  }
  b.snapshot();
  const h = b.history();
  assert.ok(h.length <= HISTORY_NODES, `${h.length} steps kept`);
  assert.ok(h.some((e) => e.current));
  for (const e of h) assert.ok(b.goTo(e.id), `step ${e.id} can be gone to`);
});

test('a thumbnail stays with its step', () => {
  const m = new PaintModel(strip(2));
  m.snapshot(); m.paintFaces([0], 1);
  m.setThumb('data:a');
  m.snapshot(); m.paintFaces([1], 1);
  m.setThumb('data:b');
  assert.deepEqual(m.history().map((e) => e.thumb), [undefined, 'data:a', 'data:b']);
});

test('the paint info is kept up to date a triangle at a time, and agrees with counting again', () => {
  const m = new PaintModel(strip(8));
  const fresh = () => {
    const c = new PaintModel(m.mesh);
    c.restore(m.faceMaterial, m.codes);
    return { leaves: c.leafCount(), painted: c.paintedFaces, areas: [...c.colourAreas(4)] };
  };
  const now = () => ({ leaves: m.leafCount(), painted: m.paintedFaces, areas: [...m.colourAreas(4)] });
  const same = (what: string) => {
    const a = now(), b = fresh();
    assert.equal(a.leaves, b.leaves, `${what}: leaves`);
    assert.equal(a.painted, b.painted, `${what}: painted`);
    a.areas.forEach((x, i) => assert.ok(Math.abs(x - b.areas[i]) < 1e-6, `${what}: area of colour ${i + 1} ${x} against ${b.areas[i]}`));
  };
  same('at the start');
  m.snapshot(); m.brush({ x: 15, y: 5, z: 0 }, 4, 1); same('after a dab');
  m.snapshot(); m.brush({ x: 18, y: 5, z: 0 }, 3, 2); same('after another');
  m.snapshot(); m.bucket(10, [1 / 3, 1 / 3, 1 / 3], 3, { mode: 'colour' }); same('after a fill');
  m.undo(); same('after undo');
  m.redo(); same('after redo');
  m.fillAll(1); same('after fill all');
  m.undo(); same('after undoing fill all');
  assert.equal(m.colourAreas(4).reduce((a, b) => a + b, 0).toFixed(3), '800.000');
});
