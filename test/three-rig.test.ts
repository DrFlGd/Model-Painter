// FBX and Collada skeletons (src/web/three-rig.ts): a skinned mesh built
// with three.js, read into the model's rig, posed by the app and by three.js
// itself (its own skinning and AnimationMixer), and the two compared.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ThreeRig } from '../src/web/three-rig.ts';
import { posePositions } from '../src/core/pose/rig.ts';

const Y_TO_Z = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);

function scene() {
  const geometry = new THREE.BoxGeometry(0.4, 2, 0.4, 2, 8, 2).translate(0, 1, 0);
  const pos = geometry.getAttribute('position');
  const si: number[] = [], sw: number[] = [];
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v);
    if (y > 1.2) { si.push(1, 0, 0, 0); sw.push(1, 0, 0, 0); } else if (y > 0.8) { si.push(0, 1, 0, 0); sw.push(0.5, 0.5, 0, 0); } else { si.push(0, 0, 0, 0); sw.push(1, 0, 0, 0); }
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const hips = new THREE.Bone(); hips.name = 'Hips';
  const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 1, 0);
  spine.quaternion.setFromEuler(new THREE.Euler(0.2, 0, 0.1));
  hips.add(spine);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  const root = new THREE.Group();
  root.position.set(3, 0, -1);
  root.rotation.y = 0.7;
  root.add(mesh);
  mesh.add(hips);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([hips, spine]));
  return { root, mesh, hips, spine, pos };
}

/** The mesh as three.js draws it now, in the model's space (Z up). */
function drawn(mesh: THREE.SkinnedMesh, count: number): number[] {
  mesh.parent!.updateMatrixWorld(true);
  const out: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(mesh.geometry.getAttribute('position'), i);
    mesh.applyBoneTransform(i, v);
    v.applyMatrix4(mesh.matrixWorld).applyMatrix4(Y_TO_Z);
    out.push(v.x, v.y, v.z);
  }
  return out;
}

function read(s: ReturnType<typeof scene>, clips: THREE.AnimationClip[] = []) {
  const place = Y_TO_Z.clone().multiply(s.mesh.matrixWorld);
  const bones = new ThreeRig(s.root, Y_TO_Z.clone());
  const n = s.pos.count;
  bones.add(s.mesh, place, 0, n);
  const notes: string[] = [];
  const rig = bones.rig(Uint32Array.from({ length: n }, (_, i) => i), n, clips, notes)!;
  const positions = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(s.pos, i).applyMatrix4(place); positions.set([v.x, v.y, v.z], i * 3); }
  return { rig, positions, notes };
}

const near = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 1e-5) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= tol, `${i}: ${a[i]} vs ${b[i]}`);
};

test('a three.js skinned mesh: a bone turned in the app moves the mesh as three.js moves it', () => {
  const s = scene();
  const { rig, positions } = read(s);
  assert.deepEqual(rig.names, ['Hips', 'Spine']);
  assert.deepEqual([...rig.parents], [-1, 0]);
  near(posePositions(rig, positions, { bones: {} }), drawn(s.mesh, s.pos.count));
  const turn: [number, number, number] = [30, -20, 45];
  s.spine.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn.map((d) => (d * Math.PI) / 180) as [number, number, number], 'XYZ')));
  near(posePositions(rig, positions, { bones: { Spine: turn } }), drawn(s.mesh, s.pos.count));
  s.hips.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 3)));
  near(posePositions(rig, positions, { bones: { Spine: turn, Hips: [0, 0, 60] } }), drawn(s.mesh, s.pos.count));
});

test('a three.js animation clip plays in the app as three.js\'s AnimationMixer plays it', () => {
  const s = scene();
  const q0 = s.spine.quaternion.clone(), q1 = q0.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(1.2, 0, 0)));
  const clip = new THREE.AnimationClip('Bow', 2, [
    new THREE.QuaternionKeyframeTrack('Spine.quaternion', [0, 2], [...q0.toArray(), ...q1.toArray()]),
    new THREE.VectorKeyframeTrack('Hips.position', [0, 1, 2], [0, 0, 0, 0.3, 0, 0, 0, 0, 0]),
  ]);
  const { rig, positions } = read(s, [clip]);
  assert.deepEqual(rig.animations.map((a) => [a.name, a.fps, a.duration]), [['Bow', 30, 2]]);
  const mixer = new THREE.AnimationMixer(s.root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  for (const frame of [0, 15, 30, 45, 60]) {
    mixer.setTime(frame / 30);
    const mine = posePositions(rig, positions, { animation: { name: 'Bow', frame }, bones: {} }), theirs = drawn(s.mesh, s.pos.count);
    near(mine, theirs, 1e-4);
  }
});
