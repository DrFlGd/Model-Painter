// A glTF file's skeleton, bone weights and animations, read as its meshes
// are added, made into the model's rig (pose/rig.ts). The joints of all its
// skins are the bones (each parented to its nearest joint above it); a
// bone's bind pose comes from its inverse bind matrix, as the mesh node that
// uses it places it; a bone the skins don't bind stands where its node does.
// Animations are the joints' translation, rotation and scale tracks, played
// in seconds at the file's frames a second (`extras.fps`, else 30).
//
// Dark STL's Export for Model Workshop writes the skeleton in the pose the
// mesh was exported in (inverse bind matrices of that pose, so the mesh
// stays as it is), the joints as translation, rotation and scale, and its
// animations with a track for every bone (a still bone a single key). Its
// Mesh-step exports carry the skeleton without weights: such a model shows
// as it is and isn't posable. Pure.

import { copyAt, fromTRS, identity, invert, mul, toTRS, Y_TO_Z } from '../pose/mat4.ts';
import { localsOf, type Animation, type Channel, type Rig } from '../pose/rig.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

/** A node's local matrix, column-major. */
export function nodeMatrix(n: Json): Float64Array {
  if (Array.isArray(n?.matrix) && n.matrix.length === 16) return Float64Array.from(n.matrix);
  return fromTRS(n?.translation ?? [0, 0, 0], n?.rotation ?? [0, 0, 0, 1], n?.scale ?? [1, 1, 1]);
}

/** Per vertex of the welded model, the bones and weights of the first vertex added that became it. */
export function weldSkin(rawJoints: ArrayLike<number>, rawWeights: ArrayLike<number>, vertexMap: ArrayLike<number>, count: number): { joints: Int32Array; weights: Float32Array } {
  const joints = new Int32Array(count * 4).fill(-1), weights = new Float32Array(count * 4);
  const set = new Uint8Array(count);
  for (let v = 0; v < vertexMap.length; v++) {
    const w = vertexMap[v];
    if (w >= count || set[w]) continue;
    set[w] = 1;
    for (let k = 0; k < 4; k++) { joints[w * 4 + k] = rawJoints[v * 4 + k]; weights[w * 4 + k] = rawWeights[v * 4 + k]; }
  }
  return { joints, weights };
}

export class SkinReader {
  private nodes: Json[];
  private parentOf: Int32Array;
  private worlds = new Map<number, Float64Array>();
  /** the bones: their nodes, and each node's bone */
  private jointNodes: number[] = [];
  private boneOf = new Map<number, number>();
  private bind: Float64Array;
  private bound: Uint8Array;
  private rawJoints: number[] = [];
  private rawWeights: number[] = [];
  private anyWeight = false;
  private gltf: Json;
  private accessor: (i: number) => Float32Array | Uint32Array;

  constructor(gltf: Json, accessor: (i: number) => Float32Array | Uint32Array) {
    this.gltf = gltf;
    this.accessor = accessor;
    this.nodes = gltf.nodes ?? [];
    this.parentOf = new Int32Array(this.nodes.length).fill(-1);
    this.nodes.forEach((n, i) => { for (const c of n.children ?? []) if (c >= 0 && c < this.nodes.length) this.parentOf[c] = i; });
    for (const skin of gltf.skins ?? []) for (const j of skin.joints ?? []) {
      if (!this.boneOf.has(j) && this.nodes[j]) { this.boneOf.set(j, this.jointNodes.length); this.jointNodes.push(j); }
    }
    this.bind = new Float64Array(this.jointNodes.length * 16);
    this.bound = new Uint8Array(this.jointNodes.length);
  }

  /** A node's world matrix as the file stands it (glTF's frame). */
  private world(i: number): Float64Array {
    let w = this.worlds.get(i);
    if (!w) {
      const p = this.parentOf[i];
      w = p >= 0 && p !== i ? mul(this.world(p), nodeMatrix(this.nodes[i])) : nodeMatrix(this.nodes[i]);
      this.worlds.set(i, w);
    }
    return w;
  }

  /** The nearest joint at or above a node, or −1. */
  private jointAbove(i: number): number {
    for (let k = 0; i >= 0 && k < 10000; k++, i = this.parentOf[i]) { const b = this.boneOf.get(i); if (b !== undefined) return b; }
    return -1;
  }

  /** Notes the weights of a primitive about to be added: `place` is how its node places it (Z up), `base` its first vertex. */
  add(node: number, prim: Json, place: ArrayLike<number>, base: number, count: number, pick?: ArrayLike<number>): void {
    while (this.rawJoints.length < base * 4) { this.rawJoints.push(-1); this.rawWeights.push(0); }
    const skinIndex = node >= 0 ? this.nodes[node]?.skin : undefined;
    const skin = skinIndex !== undefined ? this.gltf.skins?.[skinIndex] : undefined;
    const a = prim.attributes ?? {};
    if (skin && a.JOINTS_0 !== undefined && a.WEIGHTS_0 !== undefined) {
      // where its bones stood when it was bound: the mesh node's place times each inverse bind matrix's inverse
      const ibm = skin.inverseBindMatrices !== undefined ? this.accessor(skin.inverseBindMatrices) : null;
      (skin.joints as number[]).forEach((j, k) => {
        const b = this.boneOf.get(j)!;
        if (this.bound[b]) return;
        const inv = ibm ? invert(copyAt(ibm, k)) : identity();
        this.bind.set(mul(place, inv), b * 16);
        this.bound[b] = 1;
      });
      const J = this.accessor(a.JOINTS_0), W = this.accessor(a.WEIGHTS_0);
      // (`pick`: the vertices of the list that the primitive uses, `count` of them)
      const jw = J.length / Math.max(this.gltf.accessors[a.JOINTS_0].count, 1), ww = W.length / Math.max(this.gltf.accessors[a.WEIGHTS_0].count, 1);
      for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) {
        const v = pick ? pick[i] : i;
        const local = k < jw ? J[v * jw + k] : -1, w = k < ww ? W[v * ww + k] : 0;
        const bone = local >= 0 && local < skin.joints.length ? this.boneOf.get(skin.joints[local]) ?? -1 : -1;
        this.rawJoints.push(w > 0 ? bone : -1);
        this.rawWeights.push(w > 0 && bone >= 0 ? w : 0);
        if (w > 0 && bone >= 0) this.anyWeight = true;
      }
      return;
    }
    // a mesh hung on a bone follows it whole
    const holder = node >= 0 ? this.jointAbove(node) : -1;
    if (holder >= 0) this.anyWeight = true;
    for (let v = 0; v < count; v++) { this.rawJoints.push(holder, -1, -1, -1); this.rawWeights.push(holder >= 0 ? 1 : 0, 0, 0, 0); }
  }

  /** Whether the file has a skeleton without a skin: a node holding no mesh, under it nor in it, with a child like it (a chain of bones, as Dark STL writes an enhanced model's). */
  private bareBones(): boolean {
    const n = this.nodes.length, holds = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const x = this.nodes[i];
      if (x?.mesh === undefined && x?.camera === undefined && !x?.extensions?.KHR_lights_punctual) continue;
      for (let j = i, k = 0; j >= 0 && k < 10000 && !holds[j]; k++, j = this.parentOf[j]) holds[j] = 1;
    }
    for (let i = 0; i < n; i++) {
      const p = this.parentOf[i];
      if (p >= 0 && p !== i && !holds[i] && !holds[p]) return true;
    }
    return false;
  }

  /** The rig, its weights per vertex of the welded model; null when the file has no skins. */
  rig(vertexMap: ArrayLike<number>, vertices: number, notes: string[]): Rig | null {
    const n = this.jointNodes.length;
    if (!n) {
      if (this.bareBones() || this.gltf.animations?.length) notes.push('It has a skeleton but no bone weights, so it is shown as it is and can\'t be posed. (Dark STL gives the weights only to the original model: export that one for posing.)');
      return null;
    }
    while (this.rawJoints.length < vertexMap.length * 4) { this.rawJoints.push(-1); this.rawWeights.push(0); }
    const Z = Y_TO_Z;
    const names = this.jointNodes.map((j, i) => String(this.nodes[j].name ?? `Bone ${i + 1}`));
    // two bones with one name would mix up turns and poses: the later ones numbered
    const seen = new Map<string, number>();
    names.forEach((name, i) => { const k = seen.get(name) ?? 0; seen.set(name, k + 1); if (k) names[i] = `${name} ${k + 1}`; });
    const parents = new Int32Array(n);
    const rest = new Float64Array(n * 10), frame = new Float64Array(n * 16);
    this.jointNodes.forEach((j, b) => {
      const p = this.parentOf[j];
      parents[b] = p >= 0 ? this.jointAbove(p) : -1;
      if (!this.bound[b]) this.bind.set(mul(Z, this.world(j)), b * 16);
      const node = this.nodes[j];
      const trs = Array.isArray(node.matrix) && node.matrix.length === 16 ? toTRS(node.matrix) : { t: node.translation ?? [0, 0, 0], r: node.rotation ?? [0, 0, 0, 1], s: node.scale ?? [1, 1, 1] };
      rest.set([...trs.t, ...trs.r, ...trs.s], b * 10);
      // an animated bone's own matrix is put on its node's parent, taken from its parent bone's frame
      const above = p >= 0 ? mul(Z, this.world(p)) : Z;
      frame.set(parents[b] >= 0 ? mul(invert(mul(Z, this.world(this.jointNodes[parents[b]]))), above) : above, b * 16);
    });
    const animations: Animation[] = [];
    const used = new Set<string>();
    (this.gltf.animations ?? []).forEach((a: Json, i: number) => {
      const channels: Channel[] = [];
      let duration = 0;
      for (const c of a.channels ?? []) {
        const bone = this.boneOf.get(c.target?.node);
        const path = c.target?.path;
        if (bone === undefined || !['translation', 'rotation', 'scale'].includes(path)) continue;
        const sampler = a.samplers?.[c.sampler];
        if (!sampler) continue;
        const times = Float32Array.from(this.accessor(sampler.input));
        const values = Float32Array.from(this.accessor(sampler.output));
        if (!times.length) continue;
        duration = Math.max(duration, times[times.length - 1]);
        channels.push({ bone, path, times, values, interpolation: sampler.interpolation === 'STEP' ? 'STEP' : sampler.interpolation === 'CUBICSPLINE' ? 'CUBICSPLINE' : 'LINEAR' });
      }
      if (!channels.length) return;
      let name = String(a.name || `Animation ${i + 1}`);
      for (let k = 2; used.has(name); k++) name = `${a.name || `Animation ${i + 1}`} ${k}`;
      used.add(name);
      const fps = Number(a.extras?.fps ?? this.gltf.extras?.fps ?? this.gltf.asset?.extras?.fps) || 30;
      animations.push({ name, duration, fps, channels });
    });
    let joints: Int32Array | null = null, weights: Float32Array | null = null;
    if (this.anyWeight) ({ joints, weights } = weldSkin(this.rawJoints, this.rawWeights, vertexMap, vertices));
    else notes.push('It has a skeleton but no bone weights, so it is shown as it is and can\'t be posed.');
    return { names, parents, bindWorld: this.bind, bindLocal: localsOf(this.bind, parents), rest, frame, animations, joints, weights };
  }
}
