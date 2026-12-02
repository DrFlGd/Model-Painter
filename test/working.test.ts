// The model the later steps work on (src/core/working.ts): attached models
// on their bones, posed, cleaned, and paint following the faces through all
// of it (src/core/clean/paint.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box, concat, faces, reversed, sphere, subset, type Shape } from './helpers/shapes.ts';
import type { ImportedModel } from '../src/core/model.ts';
import { buildWorking, emptySource, joinAttachments, posedPositions, previewPositions, type SourceState } from '../src/core/working.ts';
import { carryPaint, type FacePaint, type PaintStash } from '../src/core/clean/paint.ts';
import { encodeIds, PERMS } from '../src/core/clean/steps.ts';
import { CORNERS, decodePaint, encodePaint, splitNode, walkCode, type PaintNode } from '../src/core/paint-tree.ts';
import { fromTRS } from '../src/core/pose/mat4.ts';
import { localsOf, type Rig } from '../src/core/pose/rig.ts';
import { attachPart, checkPlace, emptyPlace, type Attachment } from '../src/core/pose/attach.ts';

function modelOf(s: Shape, rig?: Rig): ImportedModel {
  return {
    name: 'test', format: 'test', units: 'm', notes: [], materials: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
    mesh: { positions: Float32Array.from(s.v), triangles: Uint32Array.from(s.f) },
    uvs: null, vertexColours: null, faceMaterial: Uint16Array.from(s.material), faceGroup: Uint32Array.from(s.group), ...(rig ? { rig } : {}),
  };
}

const state = (over: Partial<SourceState>): SourceState => ({ ...emptySource(), ...over });
const stateOf = (m: number) => m + 1;
const colourOf = (s: number) => Math.max(0, s - 1);

/** A code that paints corner 0's quarter of a triangle `a` and the rest `b`. */
function cornerCode(a: number, b: number): string {
  const root: PaintNode = { v: CORNERS, material: b };
  splitNode(root);
  root.children![0].material = a;
  return encodePaint(root, stateOf);
}

/** The colour a code paints at a point of its triangle (weights of its corners). */
function colourAt(code: string, w: number[]): number {
  let got = -1;
  walkCode(code, (c, s) => {
    // inside the leaf when the point's weights are a mix of its corners'
    const m = [[c[0], c[3], c[6]], [c[1], c[4], c[7]], [c[2], c[5], c[8]]];
    const det = (a: number[][]) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
    const D = det(m);
    const l = [0, 1, 2].map((k) => det(m.map((row, r) => row.map((x, j) => (j === k ? w[r] : x)))) / D);
    if (l.every((x) => x > -1e-9)) got = colourOf(s);
  });
  return got;
}

test('paint follows the faces: kept, put aside when they go, and back when the step is taken away', () => {
  const s = box([0, 0, 0], [1, 1, 1], 2);
  const base = modelOf(s);
  const n = faces(s);
  const plain = buildWorking(base, emptySource());
  const paint: FacePaint = { faceMaterial: new Uint8Array(n).map((_, f) => f % 4), codes: new Map([[7, cornerCode(2, 1)]]) };
  const stash: PaintStash = new Map();
  // the first four faces taken out
  const removed = buildWorking(base, state({ clean: { partsOff: [], steps: [{ op: 'remove', kind: 'selection', faces: encodeIds([0, 1, 2, 3]) }] } }));
  assert.equal(removed.model.mesh.triangles.length / 3, n - 4);
  const p1 = carryPaint(plain.faces, paint, removed.faces, removed.model.mesh, stash);
  for (let t = 0; t < n - 4; t++) assert.equal(p1.faceMaterial[t], (t + 4) % 4);
  assert.equal(p1.codes.get(3), paint.codes.get(7));
  assert.equal(stash.size, 4);
  // the step taken away: they come back painted
  const p2 = carryPaint(removed.faces, p1, plain.faces, plain.model.mesh, stash);
  assert.deepEqual([...p2.faceMaterial], [...paint.faceMaterial]);
  assert.deepEqual([...p2.codes], [...paint.codes]);
  assert.equal(stash.size, 0);
});

test('a flipped face put right keeps its paint on the same corners', () => {
  const ball = sphere([0, 0, 0], 1, 12, 6);
  const flip = [5, 9, 20];
  const s: Shape = { ...ball, f: ball.f.slice() };
  for (const f of flip) { const t = s.f.slice(f * 3, f * 3 + 3); s.f.splice(f * 3, 3, t[2], t[1], t[0]); }
  const base = modelOf(s);
  const plain = buildWorking(base, emptySource());
  const fixed = buildWorking(base, state({ clean: { partsOff: [], steps: [{ op: 'fix_normals' }] } }));
  assert.equal(fixed.rows[0].text, 'turned 3 faces');
  const n = faces(s);
  const paint: FacePaint = { faceMaterial: new Uint8Array(n).fill(1), codes: new Map([[9, cornerCode(3, 1)], [10, cornerCode(3, 1)]]) };
  const got = carryPaint(plain.faces, paint, fixed.faces, fixed.model.mesh);
  for (const f of [9, 10]) {
    const code = got.codes.get(f)!;
    assert.ok(code, `face ${f} is still painted in part`);
    // where corner 0 of the painted face went, the paint is the corner's colour still
    const at = PERMS[fixed.faces.perm[f]].indexOf(0);
    const w = [0.1, 0.1, 0.1]; w[at] = 0.8;
    assert.equal(colourAt(code, w), 3);
    const far = [0.45, 0.45, 0.45]; far[at] = 0.1;
    assert.equal(colourAt(code, far), 1);
    assert.equal(fixed.faces.perm[f] === 0, f === 10);
  }
  assert.ok(decodePaint(got.codes.get(9)!, colourOf));
});

test('faces a filled hole adds take the colour beside them', () => {
  const whole = sphere([0, 0, 0], 1, 16, 8);
  const s = subset(whole, Array.from({ length: faces(whole) }, (_, f) => f).filter((f) => f !== 40 && f !== 41));
  const base = modelOf(s);
  const plain = buildWorking(base, emptySource());
  const filled = buildWorking(base, state({ clean: { partsOff: [], steps: [{ op: 'fill_holes', size_mm: 2000, scale: 1000 }] } }));
  assert.match(filled.rows[0].text, /^filled 1 hole/);
  const paint: FacePaint = { faceMaterial: new Uint8Array(faces(s)).fill(2), codes: new Map() };
  const got = carryPaint(plain.faces, paint, filled.faces, filled.model.mesh);
  assert.ok(got.faceMaterial.length > faces(s));
  assert.ok(got.faceMaterial.every((c) => c === 2));
});

/** Two bones, the spine 1 above the hips; the body's top half on the spine. */
function rigged(): ImportedModel {
  const body = box([-0.2, -0.2, 0], [0.2, 0.2, 2], 2);
  const at = [[0, 0, 0], [0, 0, 1]];
  const bindWorld = new Float64Array(32);
  at.forEach((t, i) => bindWorld.set(fromTRS(t, [0, 0, 0, 1], [1, 1, 1]), i * 16));
  const parents = Int32Array.from([-1, 0]);
  const nv = body.v.length / 3;
  const joints = new Int32Array(nv * 4).fill(-1), weights = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) { joints[v * 4] = body.v[v * 3 + 2] > 1 ? 1 : 0; weights[v * 4] = 1; }
  const rig: Rig = { names: ['Hips', 'Spine'], parents, bindWorld, bindLocal: localsOf(bindWorld, parents), rest: new Float64Array(20), frame: new Float64Array(32), animations: [], joints, weights };
  return modelOf(body, rig);
}

test('an attached model sits on its bone and moves with it', () => {
  const base = rigged();
  const lantern = modelOf(box([-0.05, -0.05, -0.05], [0.05, 0.05, 0.05], 1, 0, 1));
  const a: Attachment = { id: 'a1', label: 'Lantern', slot: 0, place: { ...emptyPlace(), bone: 'Spine', offset: [0, 0.5, 0.5] }, model: lantern, fit: 1 };
  const joined = joinAttachments(base, [a]);
  const nb = base.mesh.positions.length / 3;
  // in the bind pose: at the spine's point, moved along its axes
  const centre = (P: ArrayLike<number>) => { const c = [0, 0, 0]; const k = (P.length / 3) - nb; for (let v = nb; v < P.length / 3; v++) for (let d = 0; d < 3; d++) c[d] += P[v * 3 + d] / k; return c; };
  assert.deepEqual(centre(joined.positions).map((x) => Math.round(x * 1e6) / 1e6), [0, 0.5, 1.5]);
  assert.equal(joined.faceGroup[joined.faceGroup.length - 1], attachPart(0, 0));
  assert.equal(joined.materials[4 + 1].name, 'Lantern / b');
  assert.equal(joined.faceMaterial[joined.faceMaterial.length - 1], 4 + 1);
  // the spine turned a quarter turn about X: the lantern swings round with it
  const posed = posedPositions(joined, base.rig, { bones: { Spine: [90, 0, 0] } });
  assert.deepEqual(centre(posed).map((x) => Math.round(x * 1e6) / 1e6 + 0), [0, -0.5, 1.5]);
  // and the working model shows it posed, cleaned or not
  const w = buildWorking(base, state({ attachments: [a], pose: { bones: { Spine: [90, 0, 0] } } }));
  assert.deepEqual(centre(w.model.mesh.positions).map((x) => Math.round(x * 1e6) / 1e6 + 0), [0, -0.5, 1.5]);
  assert.throws(() => checkPlace({ scale: 0 }), /scale/);
  assert.deepEqual(checkPlace({ bone: 'Spine', rotate: [190, 0, -540] }).rotate, [-170, 0, -180]);
});

test('posed then cleaned: a step finds the same faces in any pose, and a bone turned shows without cleaning again', () => {
  const base = rigged();
  const n = base.mesh.triangles.length / 3;
  const steps = [{ op: 'remove' as const, kind: 'selection' as const, faces: encodeIds([0, 1, 2]) }];
  const still = buildWorking(base, state({ clean: { partsOff: [], steps } }));
  const pose = { bones: { Spine: [0, 45, 0] as [number, number, number] } };
  const posed = buildWorking(base, state({ clean: { partsOff: [], steps }, pose }));
  assert.equal(posed.model.mesh.triangles.length / 3, n - 3);
  assert.deepEqual([...posed.faces.ids], [...still.faces.ids]);
  // the quick way: the still model's vertices moved as the pose moves those they came from
  const quick = previewPositions(posedPositions(still.joined, base.rig, pose) as Float32Array, still.vsrc, still.model.mesh.positions.slice());
  for (let i = 0; i < quick.length; i++) assert.ok(Math.abs(quick[i] - posed.model.mesh.positions[i]) < 1e-6);
});

test('a model with an attached part painted carries both', () => {
  const s = concat(box([0, 0, 0], [1, 1, 1], 1), reversed(box([2, 0, 0], [3, 1, 1], 1, 1)));
  const base = modelOf(s);
  base.paint = { faceMaterial: new Uint8Array(faces(s)).fill(2), codes: new Map(), palette: [[0, 0, 0], [1, 1, 1], [2, 2, 2]] };
  const w = buildWorking(base, state({ clean: { partsOff: [1], steps: [] } }));
  assert.equal(w.model.paint!.faceMaterial.length, faces(s) / 2);
  assert.ok(w.model.paint!.faceMaterial.every((c) => c === 2));
});
