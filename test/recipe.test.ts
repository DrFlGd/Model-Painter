import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PaintModel } from '../src/core/paint-model.ts';
import type { IndexedMesh } from '../src/core/mesh.ts';
import type { RGB } from '../src/core/colour.ts';
import {
  boxOf, relativePoint, absolutePoint, relativeView, pinhole, pinholeStampView, pinholeCandidates,
  encodeLabels, decodeLabels, RecipeRecorder, makeRecipe, parseRecipe, replay, REPLAYABLE, describeStep, matchPart, planPartStep,
  type OpenPart, type RecipeStep, type Vec3,
} from '../src/core/recipe.ts';

/** Two boxes side by side (two parts), each split into an n × n grid on every side, `s` mm across, moved by `at`. */
function twoBoxes(n = 6, s = 10, at: Vec3 = [0, 0, 0]): IndexedMesh {
  const positions: number[] = [], triangles: number[] = [];
  const face = (o: Vec3, u: Vec3, v: Vec3) => {
    const base = positions.length / 3;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) for (let k = 0; k < 3; k++) positions.push(o[k] + (u[k] * i) / n + (v[k] * j) / n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i;
      triangles.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  };
  for (const ox of [0, 2 * s]) {
    const o = (x: number, y: number, z: number): Vec3 => [at[0] + ox + x, at[1] + y, at[2] + z];
    face(o(0, 0, 0), [0, s, 0], [s, 0, 0]); // bottom
    face(o(0, 0, s), [s, 0, 0], [0, s, 0]); // top
    face(o(0, 0, 0), [s, 0, 0], [0, 0, s]); // front
    face(o(0, s, 0), [0, 0, s], [s, 0, 0]); // back
    face(o(0, 0, 0), [0, 0, s], [0, s, 0]); // left
    face(o(s, 0, 0), [0, s, 0], [0, 0, s]); // right
  }
  return { positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles) };
}
const scaled = (m: IndexedMesh, k: number, d: Vec3): IndexedMesh => ({
  positions: m.positions.map((v, i) => v * k + d[i % 3]), triangles: m.triangles.slice(),
});
const PALETTE: RGB[] = [[240, 240, 240], [200, 30, 30], [30, 30, 200], [30, 160, 60]];

test('points and views kept against the box land in the same place on a bigger box', () => {
  const a = boxOf([0, 0, 0, 10, 20, 30]), b = boxOf([5, 5, 5, 25, 45, 65]);
  const r = relativePoint(a, [5, 10, 30]);
  assert.deepEqual(r, [0.5, 0.5, 1]);
  assert.deepEqual(absolutePoint(b, r), [15, 25, 65]);
  // a flat side: the middle
  assert.deepEqual(relativePoint(boxOf([0, 0, 0, 10, 10, 0]), [3, 4, 0]), [0.3, 0.4, 0.5]);
  // a pinhole's ray through a pixel projects back onto it, and the box's middle is the picture's middle
  const view = relativeView(a, [40, -60, 50], [5, 10, 15], [0, 0, 1], 30);
  const cam = pinhole(view, b, 400, 300);
  for (const [px, py] of [[0, 0], [200, 150], [399, 17], [55, 280]]) {
    const d = cam.ray(px, py);
    const p = cam.project(cam.eye[0] + d[0] * 7, cam.eye[1] + d[1] * 7, cam.eye[2] + d[2] * 7);
    assert.ok(Math.abs(p[0] - px) < 1e-6 && Math.abs(p[1] - py) < 1e-6 && p[2] > 0, `${px},${py} → ${p}`);
  }
  const mid = cam.project(15, 25, 35);
  assert.ok(Math.abs(mid[0] - 200) < 1e-6 && Math.abs(mid[1] - 150) < 1e-6);
});

test('a stamp picture is kept as runs and comes back the same', () => {
  const labels = new Int16Array(1000).fill(-1);
  labels.fill(2, 100, 400); labels[500] = 0; labels.fill(15, 900);
  const text = encodeLabels(labels);
  assert.ok(text.length < 40, text);
  assert.deepEqual(decodeLabels(text, 1000), labels);
  assert.throws(() => decodeLabels(text, 999), /damaged/);
  assert.throws(() => decodeLabels('1*x', 1), /damaged/);
});

test('a recipe recorded on one model paints another of another size and place the same', async () => {
  const meshA = twoBoxes();
  const a = new PaintModel(meshA);
  a.usePalette(PALETTE.slice(0, 2));
  // the stamp is seen from above and in front of the left box
  const eye: Vec3 = [5, -25, 30], target: Vec3 = [5, 5, 5], up: Vec3 = [0, 0, 1], fov = 30;
  const rec = new RecipeRecorder(() => ({ eye, target, up, fov }));
  PaintModel.observe = (m, op) => rec.hear(m, op);
  try {
    a.snapshot(); a.usePalette(PALETTE, [], true);
    a.snapshot(); a.fillAll(1);
    // the right box's part, from a point on its top
    const top = a.nearest(25, 5, 10)!;
    a.snapshot(); a.bucket(top.face, top.weights, 2, { mode: 'part' });
    // a stroke of three dabs, then another
    a.snapshot(); a.brush({ x: 5, y: 0, z: 5 }, 1.5, 0); a.brush({ x: 6, y: 0, z: 5 }, 1.5, 0); a.brush({ x: 7, y: 0, z: 5 }, 1.5, 0);
    a.snapshot(); a.brush({ x: 2, y: 0, z: 2 }, 1.5, 0);
    // a stamp: a disc in the middle of a 160 × 120 picture
    const W = 160, H = 120;
    const labels = new Int16Array(W * H).fill(-1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 80) ** 2 + (y - 60) ** 2 < 15 ** 2) labels[y * W + x] = 3;
    const camA = pinhole(relativeView(boxOf(meshA.positions), eye, target, up, fov), boxOf(meshA.positions), W, H);
    a.snapshot();
    const n = a.paintLabels({ labels, width: W, height: H }, pinholeStampView(a, camA, W), pinholeCandidates(a, camA, labels, W, H));
    assert.ok(n > 0, 'the stamp painted the model');
    rec.watertight();
  } finally { PaintModel.observe = null; }

  assert.deepEqual(rec.steps.map((s) => s.kind), ['palette', 'fill-all', 'fill', 'brush', 'stamp', 'watertight']);
  assert.equal(rec.steps[3].kind === 'brush' && rec.steps[3].strokes, 2);
  const recipe = parseRecipe(JSON.stringify(makeRecipe('Two boxes', rec.steps, { finish: { 'finish-sheet': '1' }, base: 'none', save: {} })));
  assert.equal(recipe.name, 'Two boxes');
  assert.deepEqual(recipe.steps.filter((s) => !REPLAYABLE[s.kind]).map(describeStep), ['Brush: 2 strokes (not done again)']);

  // B: twice the size, somewhere else; the brush is not done again, so A without it is what B should match
  const meshB = scaled(meshA, 2, [100, -40, 7]);
  const b = new PaintModel(meshB);
  b.usePalette(PALETTE.slice(0, 2));
  let madeWatertight = 0;
  let pal: RGB[] = [];
  const result = await replay(recipe, {
    paint: () => b,
    palette: (c, _names, p) => { pal = c; p.usePalette(c, _names, true); },
    watertight: async () => { madeWatertight++; return true; },
  });
  assert.deepEqual(result.skipped, ['Brush: 2 strokes (not done again)']);
  assert.deepEqual(result.missed, []);
  assert.equal(result.done, 5);
  assert.equal(madeWatertight, 1);
  assert.equal(pal.length, 4);
  // the right box as on A (its top, a part of its own here, colour 3; the rest colour 2), which no brush touched
  const half = b.count / 2;
  assert.deepEqual([...b.faceMaterial.subarray(half)], [...a.faceMaterial.subarray(half)]);
  assert.ok(b.faceMaterial.subarray(half).includes(2) && b.faceMaterial.subarray(half).includes(1));
  const stamped = [...b.codes.keys()].filter((f) => f < half).length + [...b.faceMaterial.subarray(0, half)].filter((m) => m === 3).length;
  assert.ok(stamped > 0, 'the disc reached B');
  // and on the same triangles as on A (brush aside, which only touched the front's lower left)
  const disc = (m: PaintModel) => [...Array(half).keys()].filter((f) => m.faceMaterial[f] === 3 || (m.codes.get(f) ?? '').length > 0 && m.colourAt(f, [1 / 3, 1 / 3, 1 / 3]) === 3);
  const onA = new Set(disc(a)), onB = disc(b);
  assert.ok(onB.length > 0 && onB.filter((f) => onA.has(f)).length >= onB.length * 0.9, `${onB.length} on B, ${onA.size} on A`);
});

test('a damaged or foreign recipe is turned away with why', () => {
  assert.throws(() => parseRecipe('nonsense'), /not JSON/);
  assert.throws(() => parseRecipe({ format: 'other' }), /not a Model Workshop recipe/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 99, steps: [] }), /newer/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 1, steps: [{ kind: 'fill', colour: 1, at: [0, 0], rule: { mode: 'part' } }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 1, steps: [{ kind: 'erase-all' }] }), /Step 1/);
  const ok = parseRecipe({ format: 'model-painter-recipe', version: 1, name: '  ', steps: [{ kind: 'watertight' }] });
  assert.equal(ok.name, 'Recipe');
});

test('a fill whose point is nowhere near the other model is reported, not guessed', async () => {
  const a = new PaintModel(twoBoxes());
  const recipe = makeRecipe('Far', [{ kind: 'fill', colour: 1, at: [0.5, 0.5, 0.5], rule: { mode: 'part' } }], null);
  // the middle of the box between the two boxes is in the gap, a box width from either
  const r = await replay(recipe, { paint: () => a, palette: () => {}, watertight: async () => true });
  assert.equal(r.done, 0);
  assert.equal(r.missed.length, 1);
  assert.ok(a.faceMaterial.every((m) => m === 0));
});

test('a repair is a step of its own: recorded with its values, listed, and made again', async () => {
  const rec = new RecipeRecorder(() => null);
  rec.watertight();
  rec.repaired({ kind: 'hollow', wall: 2, drainHoles: 2, drainDiameter: 3 });
  rec.repaired({ kind: 'base', shape: 'square', height: 2.5, margin: 0 });
  const recipe = parseRecipe(JSON.stringify(makeRecipe('Hollow on a base', rec.steps, { finish: { 'finish-hollow-wall': '2' }, base: 'square', save: {} })));
  assert.equal(recipe.version, 2);
  assert.deepEqual(recipe.steps.map(describeStep), ['Make it watertight', 'Hollow it out: 2 mm wall, 2 drain holes 3 mm wide', 'Add a square base, 2.5 mm thick, 0 mm past the feet']);
  assert.ok(REPLAYABLE.repair);
  const done: string[] = [];
  const paint = new PaintModel(twoBoxes());
  const r = await replay(recipe, {
    paint: () => paint, palette: () => {},
    watertight: async () => { done.push('watertight'); return true; },
    // the base finds nothing to do on this model
    repair: async (op) => { done.push(op.kind); return op.kind !== 'base'; },
  });
  assert.deepEqual(done, ['watertight', 'hollow', 'base']);
  assert.equal(r.done, 2);
  assert.deepEqual(r.missed, ['Add a square base, 2.5 mm thick, 0 mm past the feet']);
  // a page that can't make repairs lists them as not done
  const none = await replay(recipe, { paint: () => paint, palette: () => {}, watertight: async () => true });
  assert.equal(none.done, 1);
  assert.equal(none.skipped.length, 2);
  // a repair with values out of range is a damaged step
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 2, steps: [{ kind: 'repair', repair: { kind: 'hollow', wall: -1, drainHoles: 1, drainDiameter: 3 } }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 2, steps: [{ kind: 'repair', repair: { kind: 'melt' } }] }), /Step 1/);
});

test('a recipe of version 1 still makes the repairs its Make watertight settings had ticked, after making it watertight', async () => {
  // as 0.16.0 kept them: the ticks, their values, and the base chosen
  const finish = {
    'finish-sheet': '1.2', 'finish-bottoms': true, 'finish-hollows': true,
    'finish-gaps': true, 'finish-gap-mm': '0.75', 'finish-loose': false, 'finish-loose-pct': '1',
    'finish-flatten': true, 'finish-flatten-mm': '0.4', 'finish-hollow': true, 'finish-hollow-wall': '3',
    'finish-drain-holes': '5', 'finish-drain-d': '2.5', 'finish-base-height': '2', 'finish-base-margin': '4',
  };
  const old = parseRecipe({ format: 'model-painter-recipe', version: 1, name: 'Old', created: 1, settings: { finish, base: 'round', save: {} }, steps: [{ kind: 'fill-all', colour: 1 }, { kind: 'watertight' }] });
  const ops: unknown[] = [];
  const paint = new PaintModel(twoBoxes());
  paint.usePalette(PALETTE);
  const host = {
    paint: () => paint, palette: () => {},
    watertight: async () => { ops.push('watertight'); return true; },
    repair: async (op: unknown) => { ops.push(op); return true; },
  };
  const r = await replay(old, host);
  // in the order Make watertight made them: gaps, (no loose bits), flat bottom, base, hollow (at most 2 drain holes)
  assert.deepEqual(ops, [
    'watertight',
    { kind: 'closeGaps', width: 0.75 },
    { kind: 'flatten', depth: 0.4 },
    { kind: 'base', shape: 'round', height: 2, margin: 4 },
    { kind: 'hollow', wall: 3, drainHoles: 2, drainDiameter: 2.5 },
  ]);
  assert.equal(r.done, 6);
  // nothing ticked and no base: only made watertight
  ops.length = 0;
  await replay(parseRecipe({ ...old, settings: { finish: { ...finish, 'finish-gaps': false, 'finish-flatten': false, 'finish-hollow': false }, base: 'none', save: {} } }), host);
  assert.deepEqual(ops, ['watertight']);
  // a recipe of today with the same settings: its repairs are its own steps, and the settings are only values
  ops.length = 0;
  await replay(makeRecipe('New', [{ kind: 'watertight' }], { finish, base: 'round', save: {} }), host);
  assert.deepEqual(ops, ['watertight']);
  // made watertight failed: no repairs after it
  ops.length = 0;
  const failed = await replay(old, { ...host, watertight: async () => { ops.push('watertight'); return false; } });
  assert.deepEqual(ops, ['watertight']);
  assert.deepEqual(failed.missed, ['Make it watertight']);
});

test('parts renamed and merged are kept by name, matched on another model by name (or by number where it names none), and skipped with why', async () => {
  const rename: RecipeStep = { kind: 'part-rename', part: { name: 'Body', part: 2 }, to: 'Torso' };
  const merge: RecipeStep = { kind: 'part-merge', parts: [{ name: 'Left arm', part: 3 }, { name: 'Right arm', part: 4 }] };
  assert.equal(describeStep(rename), 'Rename the part Body to Torso');
  assert.equal(describeStep(merge), 'Merge the parts Left arm and Right arm');
  assert.ok(REPLAYABLE['part-rename'] && REPLAYABLE['part-merge']);
  // version 3 only with them, so a Model Workshop before them says it is newer; without them, 2 as before
  const r = parseRecipe(JSON.stringify(makeRecipe('Robot', [rename, merge], null)));
  assert.equal(r.version, 3);
  assert.deepEqual(r.steps, [rename, merge]);
  assert.equal(makeRecipe('Paint', [{ kind: 'fill-all', colour: 1 }], null).version, 2);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 3, steps: [{ kind: 'part-merge', parts: [{ name: 'a', part: null }] }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 3, steps: [{ kind: 'part-rename', part: { name: 'a', part: -1 }, to: 'b' }] }), /Step 1/);
  assert.throws(() => parseRecipe({ format: 'model-painter-recipe', version: 3, steps: [{ kind: 'part-rename', part: { name: 'a', part: 0 }, to: '  ' }] }), /Step 1/);

  const named: OpenPart[] = ['Base', 'Legs', 'body', 'Left arm', 'Right arm'].map((name, group) => ({ group, name, own: true, named: true, changeable: true }));
  assert.equal(matchPart(named, { name: 'BODY ', part: 0 }), 2, 'by name first, case aside');
  assert.equal(matchPart(named, { name: 'Hat', part: 1 }), null, 'its number is a part with a name of its own: no');
  const unnamed: OpenPart[] = [0, 1, 2].map((group) => ({ group, name: `Part ${group + 1}`, own: true, named: false, changeable: true }));
  assert.equal(matchPart(unnamed, { name: 'Body', part: 2 }), 2, 'a model naming none: by number');
  assert.equal(matchPart(unnamed, { name: 'Lid', part: null }), null, 'a part made under Select: by name only');
  assert.equal(matchPart([{ group: 9, name: 'Body', own: false, named: true, changeable: false }], { name: 'Body', part: 9 }), null, 'not a part of a model attached');
  assert.deepEqual(planPartStep(rename as never, named), { op: 'rename', group: 2, name: 'Torso', from: 'body' });
  assert.deepEqual(planPartStep(merge as never, named), { op: 'merge', groups: [3, 4], names: ['Left arm', 'Right arm'] });
  assert.deepEqual(planPartStep(merge as never, named.slice(0, 4)), { why: 'no part called Right arm here' });
  assert.deepEqual(planPartStep({ kind: 'part-rename', part: { name: 'Base', part: 0 }, to: 'Base' } as never, named), { why: 'it is called Base already' });
  assert.deepEqual(planPartStep({ kind: 'part-merge', parts: [{ name: 'Base', part: 0 }, { name: 'base', part: null }] } as never, named), { why: 'they are one part here already' });

  // played back: done where the host does them, found nothing with why where not, listed only with no host for parts
  const paint = new PaintModel(twoBoxes());
  const asked: string[] = [];
  const host = {
    paint: () => paint, palette: () => {}, watertight: async () => true,
    parts: async (step: RecipeStep & { kind: 'part-rename' | 'part-merge' }) => {
      asked.push(step.kind);
      const plan = planPartStep(step, named.slice(0, 4));
      return 'why' in plan ? plan.why : true as const;
    },
  };
  const done = await replay(r, host);
  assert.deepEqual(asked, ['part-rename', 'part-merge']);
  assert.equal(done.done, 1);
  assert.deepEqual(done.missed, ['Merge the parts Left arm and Right arm (no part called Right arm here)']);
  const listed = await replay(r, { paint: () => paint, palette: () => {}, watertight: async () => true });
  assert.deepEqual(listed.skipped, ['Rename the part Body to Torso', 'Merge the parts Left arm and Right arm']);
});
