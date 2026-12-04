import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timeline, checkSavedSteps, stepsFromFacts, SAVED_STEPS } from '../src/core/history.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';

test('a timeline undoes and redoes in order, and a new step lets the undone ones go', () => {
  const t = new Timeline<string>();
  assert.equal(t.lastDone(), null);
  t.push('paint'); t.push('pose'); t.push('resize');
  assert.equal(t.done, 3);
  assert.equal(t.lastDone(), 'resize');
  t.back();
  assert.equal(t.lastDone(), 'pose');
  assert.equal(t.nextUndone(), 'resize');
  t.back();
  assert.equal(t.done, 1);
  t.forward();
  assert.equal(t.lastDone(), 'pose');
  const gone = t.push('repair');
  assert.deepEqual(gone, ['resize']);
  assert.deepEqual([...t.steps], ['paint', 'pose', 'repair']);
  assert.equal(t.nextUndone(), null);
});

test('a timeline says how far a click on a step is, and lets the oldest go', () => {
  const t = new Timeline<number>();
  for (let i = 0; i < 5; i++) t.push(i);
  assert.equal(t.moveTo(2), -3);
  t.back(); t.back(); t.back();
  assert.equal(t.moveTo(5), 3);
  assert.equal(t.moveTo(99), 3);
  assert.equal(t.moveTo(2), 0);
  assert.deepEqual(t.dropOldest(1), [0]);
  assert.equal(t.done, 1);
  assert.ok(t.remove(1));
  assert.equal(t.done, 0);
  assert.ok(t.remove(4));
  assert.deepEqual([...t.steps], [2, 3]);
  assert.equal(t.done, 0);
  assert.deepEqual(t.clear(), [2, 3]);
  assert.equal(t.length, 0);
});

test('steps kept by a project are checked, and an older project gets its steps from what it holds', () => {
  assert.deepEqual(checkSavedSteps(null), []);
  assert.deepEqual(checkSavedSteps([{ label: '  Brush ·  colour 2 ', icon: 'brush', at: 5 }, { label: 3 }, { label: 'x', icon: 'cut', clean: [1.5] }, { label: 'Hidden parts', icon: 'hidden', clean: [0, 2] }]),
    [{ label: 'Brush · colour 2', icon: 'brush', at: 5 }, { label: 'x', icon: 'cut' }, { label: 'Hidden parts', icon: 'hidden', clean: [0, 2] }]);
  assert.equal(checkSavedSteps(Array.from({ length: SAVED_STEPS + 20 }, (_, i) => ({ label: `s${i}`, icon: 'paint' }))).length, SAVED_STEPS);
  const steps = stepsFromFacts({
    posed: true, repairs: [{ label: 'Hidden parts removed', icon: 'hidden' }], before: [], watertight: true,
    after: [{ label: 'Cut into 2 pieces', icon: 'cut' }], painted: true,
  });
  assert.deepEqual(steps.map((s) => s.label), ['Posed', 'Hidden parts removed', 'Made watertight', 'Cut into 2 pieces', 'Painted']);
  assert.deepEqual(steps[1].clean, [0]);
});

/** A strip of `n` triangles. */
function strip(n: number): IndexedMesh {
  const positions: number[] = [], triangles: number[] = [];
  for (let i = 0; i <= n; i++) positions.push(i, 0, 0, i, 1, 0);
  for (let i = 0; i < n; i++) triangles.push(2 * i, 2 * i + 2, 2 * i + 1);
  return { positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles) };
}

test('the paint tells the page of each step it starts, and lets the steps ahead of it go', () => {
  const p = new PaintModel(strip(8));
  const heard: number[] = [];
  PaintModel.stepped = (m, id) => { if (m === p) heard.push(id); };
  try {
    p.snapshot('Fill · colour 2');
    p.paintFace(0, 1);
    p.snapshot('Fill · colour 3');
    p.paintFace(1, 2);
    p.snapshot('nothing');
    p.snapshot();
    assert.equal(heard.length, 2);
    assert.equal(p.stepInfo(heard[0])?.label, 'Fill · colour 2');
    assert.equal(p.stepInfo(heard[1])?.undoable, true);
    assert.equal(p.parentOf(heard[1]), heard[0]);
    // undone, then painted again: a branch, let go by forgetAhead
    assert.ok(p.undo());
    p.snapshot('Fill · colour 4');
    p.paintFace(2, 3);
    assert.equal(heard.length, 3);
    assert.ok(p.stepInfo(heard[1]));
    p.forgetAhead();
    assert.equal(p.stepInfo(heard[1]), null);
    assert.equal(p.history().length, 3);
    assert.ok(p.goTo(heard[0]));
    assert.equal(p.faceMaterial[2], 0);
    assert.ok(p.goTo(heard[2]));
    assert.equal(p.faceMaterial[2], 3);
  } finally { PaintModel.stepped = null; }
});
