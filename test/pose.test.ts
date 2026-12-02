// Posing (src/core/pose): the skinning maths on a hand-built two-bone mesh,
// a glTF skin read, Dark STL's own Export for Model Workshop GLB played as
// Dark STL plays it (fixtures/darkstl-painter.*, written by Dark STL's
// export and posing code), and the left/right mirroring and turn maths of
// Dark STL's tests/test_posing.py.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glb, fileOf } from './helpers/gltf.ts';
import { checkSavedList, deletePose, poseOf, posesFor, savePose } from '../src/core/pose/saved.ts';
import { importGltf } from '../src/core/import/gltf.ts';
import { fromTRS, identity, mul3 } from '../src/core/pose/mat4.ts';
import {
  cleanBones, localsOf, mirrorAxis, mirrorBones, mirrorName, posePositions, sideOf, skeletonSignature,
  turnAngles, turnMatrix, type Rig,
} from '../src/core/pose/rig.ts';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 1e-5) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= tol, `${i}: ${a[i]} vs ${b[i]}`);
};

/** Each point of `want` has one of `got` within `tol`, and the other way round. */
function samePoints(got: ArrayLike<number>, want: number[][], tol: number) {
  const pts: number[][] = [];
  for (let i = 0; i < got.length; i += 3) pts.push([got[i], got[i + 1], got[i + 2]]);
  const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const w of want) assert.ok(pts.some((p) => d(p, w) <= tol), `nothing near ${w}`);
  for (const p of pts) assert.ok(want.some((w) => d(p, w) <= tol), `${p} is nowhere Dark STL has a point`);
}

/** A rig of bones standing at `at` (no turn), each on its parent. */
function rigOf(names: string[], parents: number[], at: number[][], joints: number[], weights: number[]): Rig {
  const n = names.length, bindWorld = new Float64Array(n * 16);
  at.forEach((t, i) => bindWorld.set(fromTRS(t, [0, 0, 0, 1], [1, 1, 1]), i * 16));
  const P = Int32Array.from(parents);
  return {
    names, parents: P, bindWorld, bindLocal: localsOf(bindWorld, P), rest: new Float64Array(n * 10), frame: new Float64Array(n * 16).map((_, k) => (k % 16) % 5 === 0 ? 1 : 0),
    animations: [], joints: Int32Array.from(joints), weights: Float32Array.from(weights),
  };
}

test('two bones: linear blend skinning moves each vertex by its bones, weighted', () => {
  const rig = rigOf(['Hips', 'Spine'], [-1, 0], [[0, 0, 0], [0, 0, 1]],
    [0, -1, -1, -1, 1, -1, -1, -1, 0, 1, -1, -1, -1, -1, -1, -1], [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 0, 0, 0]);
  const positions = [0.1, 0, 0.5, 0.1, 0, 1.5, 0.1, 0, 1.2, 0.3, 0.3, 0.3];
  // the spine turned a quarter turn about X: what's on it swings over, what's half on it half way, the rest stays
  const posed = posePositions(rig, positions, { bones: { Spine: [90, 0, 0] } });
  near(posed, [0.1, 0, 0.5, 0.1, -0.5, 1, 0.1, -0.1, 1.1, 0.3, 0.3, 0.3]);
  // the hips turned carry the spine with them
  const both = posePositions(rig, positions, { bones: { Hips: [0, 0, 90] } });
  near(both, [0, 0.1, 0.5, 0, 0.1, 1.5, 0, 0.1, 1.2, 0.3, 0.3, 0.3]);
  // nothing turned: nothing moves
  near(posePositions(rig, positions, { bones: {} }), positions);
});

test('a glTF skin: bones, parents, bind pose from the inverse bind matrices, weights per vertex', async () => {
  // Y up as glTF has it: the spine 1 m above the hips
  const pos = Float32Array.from([0.1, 0.5, 0, 0.1, 1.5, 0, 0.1, 1.2, 0, -0.1, 0.5, 0]);
  const ibm = new Float32Array(32);
  ibm.set(identity(), 0); ibm.set(identity(), 16); ibm[16 + 13] = -1;
  const bytes = glb({
    scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0 }, { name: 'Hips', children: [2] }, { name: 'Spine', translation: [0, 1, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: { $: 0 }, JOINTS_0: { $: 1 }, WEIGHTS_0: { $: 2 } }, indices: { $: 4 } }] }],
    skins: [{ joints: [1, 2], inverseBindMatrices: { $: 3 } }],
  }, [
    { data: pos, type: 'VEC3' },
    { data: Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), type: 'VEC4' },
    { data: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0]), type: 'VEC4' },
    { data: ibm, type: 'MAT4' },
    { data: Uint16Array.from([0, 1, 2, 0, 2, 3]), type: 'SCALAR' },
  ]);
  const model = await importGltf(fileOf('two.glb', bytes));
  const rig = model.rig!;
  assert.deepEqual(rig.names, ['Hips', 'Spine']);
  assert.deepEqual([...rig.parents], [-1, 0]);
  near(rig.bindWorld.subarray(16 + 12, 16 + 15), [0, 0, 1]); // Z up in the model
  near(rig.bindLocal.subarray(16 + 12, 16 + 15), [0, 1, 0]); // on the hips' frame, which is glTF's
  const posed = posePositions(rig, model.mesh.positions, { bones: { Spine: [90, 0, 0] } });
  // the same as the hand-built one, in the model's Z-up frame
  const got: number[][] = [];
  for (let i = 0; i < posed.length; i += 3) got.push([posed[i], posed[i + 1], posed[i + 2]]);
  samePoints(posed, [[0.1, 0, 0.5], [0.1, -0.5, 1], [0.1, -0.1, 1.1], [-0.1, 0, 0.5]], 1e-5);
});

test('Dark STL\'s Export for Model Workshop GLB: shown as exported, each frame of each animation where Dark STL puts it', async () => {
  const ref = JSON.parse(readFileSync(new URL('./fixtures/darkstl-painter.json', import.meta.url), 'utf8'));
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/darkstl-painter.glb', import.meta.url)));
  const model = await importGltf(fileOf('c2000_for_painter.glb', bytes));
  const rig = model.rig!;
  assert.deepEqual(rig.names, ref.names);
  // the animation it was posed in comes first; 30 frames a second from extras.fps
  assert.deepEqual(rig.animations.map((a) => [a.name, a.fps]), [['a000_003000', 30], ['a000_000000', 30]]);
  assert.ok(rig.joints && rig.weights);
  const mm = (p: ArrayLike<number>) => Float64Array.from(p, (x) => x * 1000);
  // no animation playing: it stands in the pose it was exported in (the rest pose is that pose, not the game's bind pose)
  samePoints(mm(model.mesh.positions), ref.exported, 0.05);
  samePoints(mm(posePositions(rig, model.mesh.positions, { bones: {} })), ref.exported, 0.05);
  // each frame puts the mesh where Dark STL's Pose tab does: bones a clip holds still (one key) at the game's bind pose
  for (const [key, want] of Object.entries(ref.posed) as [string, number[][]][]) {
    const [name, frame] = key.split('@');
    const got = posePositions(rig, model.mesh.positions, { animation: { name, frame: Number(frame) }, bones: {} });
    samePoints(mm(got), want, 0.05);
  }
});

test('Dark STL\'s enhanced model: the skeleton without weights is shown as it is, not posable, and says so', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/darkstl-painter-enhanced.glb', import.meta.url)));
  const model = await importGltf(fileOf('enh_for_painter.glb', bytes));
  assert.equal(model.rig, undefined);
  assert.ok(model.notes.some((n) => n.includes('no bone weights')), model.notes.join(' | '));
  assert.ok(model.mesh.triangles.length > 0);
});

test('turns read back as three.js makes them; bone turns kept tidy', () => {
  for (const deg of [[10, 20, 30], [-170, 10, 100], [0, 89.5, 5], [45, 0, 0]]) near(turnAngles(turnMatrix(deg)), deg, 1e-3);
  near(turnMatrix([90, 0, 90]), mul3(turnMatrix([90, 0, 0]), turnMatrix([0, 0, 90])), 1e-12);
  assert.deepEqual(cleanBones({ a: [0, 0, 0], b: [370, -190, 0.00001] }), { b: [10, 170, 0] });
});

test('bones pair up by the side their names say, as Dark STL pairs them', () => {
  const pairs = [['L_Clavicle', 'R_Clavicle'], ['L Thigh', 'R Thigh'], ['l_arm_humerus', 'r_arm_humerus'],
    ['upperarm_l', 'upperarm_r'], ['Hand.L', 'Hand.R'], ['Bip01 L Hand', 'Bip01 R Hand'],
    ['mixamorig:LeftHand', 'mixamorig:RightHand'], ['LUpperArm', 'RUpperArm'], ['Finger_L1', 'Finger_R1']];
  const names = [...pairs.flat(), 'Spine', 'Lower', 'Rower_x', 'Neck'];
  for (const [a, b] of pairs) {
    assert.equal(mirrorName(a, names), b); assert.equal(mirrorName(b, names), a);
    assert.equal(sideOf(a, names), 'left'); assert.equal(sideOf(b, names), 'right');
  }
  assert.equal(mirrorName('Spine', names), null);
  assert.equal(mirrorName('Lower', names), null);
  assert.equal(mirrorName('L_Foot', names), null);
});

test('mirroring turns the other side the same way', () => {
  // Dark STL's c2100: a body with a left and a right arm, a quad weighted to each, mirror images of each other
  const positions: number[] = [], joints: number[] = [], weights: number[] = [];
  for (const [bone, x0] of [[1, 0.2], [2, -0.4]]) {
    for (const [x, z] of [[0, 0], [0.2, 0], [0, 0.2], [0.2, 0.2]]) { positions.push(x0 + x, 1, -0.1 + z); joints.push(bone, -1, -1, -1); weights.push(1, 0, 0, 0); }
  }
  const rig = rigOf(['Master', 'L_UpperArm', 'R_UpperArm'], [-1, 0, 0], [[0, 0, 0], [0.3, 1, 0], [-0.3, 1, 0]], joints, weights);
  assert.equal(mirrorAxis(rig), 0);
  const left = { L_UpperArm: [20, 30, 40] as [number, number, number] };
  const both = mirrorBones(rig, left, ['L_UpperArm']);
  assert.deepEqual(Object.keys(both).sort(), ['L_UpperArm', 'R_UpperArm']);
  assert.deepEqual(both.L_UpperArm, left.L_UpperArm);
  const posed = posePositions(rig, positions, { bones: both });
  const l = Array.from(posed.subarray(0, 12)), r = Array.from(posed.subarray(12));
  assert.ok(l.some((x, i) => Math.abs(x - positions[i]) > 1e-3)); // it did move
  const flip: number[][] = [];
  for (let i = 0; i < 12; i += 3) flip.push([-l[i], l[i + 1], l[i + 2]]);
  samePoints(r, flip, 1e-5); // mirror images still
  // mirroring a bone without a turn takes its partner's away
  assert.deepEqual(mirrorBones(rig, both, ['L_UpperArm']), both);
  assert.deepEqual(mirrorBones(rig, { R_UpperArm: [1, 2, 3] }, ['L_UpperArm']), {});
});

test('a skeleton is known by its bone names, as Dark STL knows it (saved poses carry between the two)', () => {
  assert.equal(skeletonSignature(['root', 'arm', 'hand']), '03f71a12797438c8');
  assert.equal(skeletonSignature(['R_UpperArm', 'Master', 'L_UpperArm', 'Master']), 'd1ead0f93d07b95d');
});

test('saved poses: kept per skeleton, by name, and used on any model with that skeleton', () => {
  const sig = skeletonSignature(['root', 'arm', 'hand']);
  let list = savePose([], ' Wave ', { animation: { name: 'a000_000000', frame: 3 }, bones: { hand: [0, 0, 45], arm: [0, 0, 0] } }, sig, 'c2000', new Date(2026, 11, 2, 9, 5));
  assert.deepEqual(list, [{ name: 'Wave', animation: 'a000_000000', frame: 3, bones: { hand: [0, 0, 45] }, skeleton: sig, label: 'c2000', saved: '2026-12-02 09:05' }]);
  list = savePose(list, 'Wave', { bones: { arm: [10, 0, 0] } }, sig, 'c2001');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].bones, { arm: [10, 0, 0] });
  assert.throws(() => savePose(list, 'Rest', { bones: {} }, sig, 'x'), /bind pose needs no saving/);
  list = savePose(list, 'Other skeleton', { bones: { Spine: [1, 2, 3] } }, skeletonSignature(['Spine']), 'y');
  assert.deepEqual(posesFor(list, sig).map((p) => p.name), ['Wave']);
  // a model with the same skeleton but not the animation: the bones only
  assert.deepEqual(poseOf(list[0], ['root', 'arm', 'hand'], []), { animation: null, bones: { arm: [10, 0, 0] } });
  // what the browser kept comes back checked: broken entries left out
  assert.deepEqual(checkSavedList([...list, { name: '', skeleton: sig }, { name: 'x', skeleton: 'nope' }, 7]), list);
  assert.deepEqual(deletePose(list, 'Wave', sig).map((p) => p.name), ['Other skeleton']);
});
