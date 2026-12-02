// The skeleton, bone weights and animations of a scene three.js's loaders
// read (FBX, Collada), made into the model's rig (core/pose/rig.ts) as the
// glTF reader makes it (core/import/skin.ts). three.js draws a skinned
// vertex at matrixWorld · bindMatrix⁻¹ · Σ weight · bone.matrixWorld ·
// boneInverse · bindMatrix · vertex; in the model's space (Z up, its size
// applied) a bone's bind pose is K · boneInverse⁻¹ and its pose K ·
// bone.matrixWorld, K being the mesh's place · bindMatrix⁻¹. A mesh hung on a
// bone without weights follows that bone whole. Animations are the clips'
// position, quaternion and scale tracks on the bones, at 30 frames a second.

import * as THREE from 'three';
import { weldSkin } from '../core/import/skin.ts';
import { localsOf, type Animation, type Channel, type Rig } from '../core/pose/rig.ts';

export class ThreeRig {
  private bones: THREE.Bone[] = [];
  private index = new Map<THREE.Object3D, number>();
  private bind: (THREE.Matrix4 | null)[] = [];
  private K: THREE.Matrix4 | null = null;
  private rawJoints: number[] = [];
  private rawWeights: number[] = [];
  private anyWeight = false;
  private base: THREE.Matrix4;

  /** `base`: the model's place with no mesh's own (Z up, its size). */
  constructor(root: THREE.Object3D, base: THREE.Matrix4) {
    this.base = base;
    root.traverse((o) => { if ((o as THREE.Bone).isBone && !this.index.has(o)) { this.index.set(o, this.bones.length); this.bones.push(o as THREE.Bone); } });
    this.bind = this.bones.map(() => null);
  }

  get any(): boolean { return this.bones.length > 0; }

  private boneAbove(o: THREE.Object3D | null): number {
    for (let k = 0; o && k < 10000; k++, o = o.parent) { const b = this.index.get(o); if (b !== undefined) return b; }
    return -1;
  }

  /** Notes the weights of a mesh about to be added: `place` puts its vertices in the model, `base` is its first vertex there. */
  add(mesh: THREE.Mesh, place: THREE.Matrix4, base: number, count: number): void {
    if (!this.bones.length) return;
    while (this.rawJoints.length < base * 4) { this.rawJoints.push(-1); this.rawWeights.push(0); }
    const skinned = mesh as THREE.SkinnedMesh;
    const g = mesh.geometry as THREE.BufferGeometry;
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    if (skinned.isSkinnedMesh && skinned.skeleton && si && sw) {
      const K = place.clone().multiply(skinned.bindMatrixInverse);
      this.K ??= K;
      const map = skinned.skeleton.bones.map((b, k) => {
        const i = this.index.get(b) ?? -1;
        if (i >= 0 && !this.bind[i]) this.bind[i] = K.clone().multiply(skinned.skeleton.boneInverses[k].clone().invert());
        return i;
      });
      for (let v = 0; v < count; v++) for (let k = 0; k < 4; k++) {
        const j = k === 0 ? si.getX(v) : k === 1 ? si.getY(v) : k === 2 ? si.getZ(v) : si.getW(v);
        const w = k === 0 ? sw.getX(v) : k === 1 ? sw.getY(v) : k === 2 ? sw.getZ(v) : sw.getW(v);
        const bone = w > 0 ? map[j] ?? -1 : -1;
        this.rawJoints.push(bone);
        this.rawWeights.push(bone >= 0 ? w : 0);
        if (bone >= 0) this.anyWeight = true;
      }
      return;
    }
    const holder = this.boneAbove(mesh);
    if (holder >= 0) this.anyWeight = true;
    for (let v = 0; v < count; v++) { this.rawJoints.push(holder, -1, -1, -1); this.rawWeights.push(holder >= 0 ? 1 : 0, 0, 0, 0); }
  }

  /** The rig, its weights per vertex of the welded model; null when the scene has no bones. */
  rig(vertexMap: ArrayLike<number>, vertices: number, clips: THREE.AnimationClip[], notes: string[]): Rig | null {
    const n = this.bones.length;
    if (!n) return null;
    while (this.rawJoints.length < vertexMap.length * 4) { this.rawJoints.push(-1); this.rawWeights.push(0); }
    const K = this.K ?? this.base;
    const names = this.bones.map((b, i) => b.name || `Bone ${i + 1}`);
    const seen = new Map<string, number>();
    names.forEach((name, i) => { const k = seen.get(name) ?? 0; seen.set(name, k + 1); if (k) names[i] = `${name} ${k + 1}`; });
    const parents = Int32Array.from(this.bones, (b) => this.boneAbove(b.parent));
    const bindWorld = new Float64Array(n * 16), rest = new Float64Array(n * 10), frame = new Float64Array(n * 16);
    const m = new THREE.Matrix4();
    this.bones.forEach((b, i) => {
      bindWorld.set((this.bind[i] ?? m.copy(K).multiply(b.matrixWorld)).elements, i * 16);
      rest.set([b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.scale.x, b.scale.y, b.scale.z], i * 10);
      const above = b.parent ? b.parent.matrixWorld : new THREE.Matrix4();
      const p = parents[i];
      if (p >= 0) frame.set(m.copy(this.bones[p].matrixWorld).invert().multiply(above).elements, i * 16);
      else frame.set(m.copy(K).multiply(above).elements, i * 16);
    });
    const byName = new Map<string, number>();
    this.bones.forEach((b, i) => { if (b.name && !byName.has(b.name)) byName.set(b.name, i); byName.set(b.uuid, i); });
    const animations: Animation[] = [];
    const used = new Set<string>();
    clips.forEach((clip, k) => {
      const channels: Channel[] = [];
      for (const track of clip.tracks) {
        let parsed: { nodeName?: string; propertyName?: string };
        try { parsed = THREE.PropertyBinding.parseTrackName(track.name); } catch { continue; }
        const bone = byName.get(parsed.nodeName ?? '');
        const path = parsed.propertyName === 'position' ? 'translation' : parsed.propertyName === 'quaternion' ? 'rotation' : parsed.propertyName === 'scale' ? 'scale' : null;
        if (bone === undefined || !path || !track.times.length) continue;
        channels.push({ bone, path, times: Float32Array.from(track.times), values: Float32Array.from(track.values), interpolation: track.getInterpolation() === THREE.InterpolateDiscrete ? 'STEP' : 'LINEAR' });
      }
      if (!channels.length) return;
      let name = clip.name || `Animation ${k + 1}`;
      for (let j = 2; used.has(name); j++) name = `${clip.name || `Animation ${k + 1}`} ${j}`;
      used.add(name);
      const duration = clip.duration > 0 ? clip.duration : Math.max(...channels.map((c) => c.times[c.times.length - 1]));
      animations.push({ name, duration, fps: 30, channels });
    });
    let joints: Int32Array | null = null, weights: Float32Array | null = null;
    if (this.anyWeight) ({ joints, weights } = weldSkin(this.rawJoints, this.rawWeights, vertexMap, vertices));
    else notes.push('It has a skeleton but no bone weights, so it is shown as it is and can\'t be posed.');
    return { names, parents, bindWorld, bindLocal: localsOf(bindWorld, parents), rest, frame, animations, joints, weights };
  }
}
