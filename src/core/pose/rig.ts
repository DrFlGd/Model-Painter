// Posing a model from its skeleton and per-vertex bone weights (a port of
// Dark STL's posing.py). A bone's local matrix, as the file's animation (or
// the bind pose) gives it, is turned about the bone's own axes
// (`local · turn`), its children follow, and the bind-pose mesh is moved by
// linear blend skinning. Turns are three angles in degrees, X then Y then Z
// as three.js's "XYZ" order makes them (Rx · Ry · Rz), so the page's gizmo
// and the engine agree. Mirroring finds a bone's partner by its name
// (L_Hand and R_Hand, hand_l and hand_r, Bip01 L Hand, LeftHand) and
// reflects the turn through the plane between the sides, as the bones stand
// in the bind pose. Matrices are 4 × 4 column-major, in the model's own
// space (Z up, the file's units). Pure.

import { copyAt, det3, from3, fromTRS, identity, invert, mul, mul3, orthonormal, rot3, slerp, transpose3, type M4 } from './mat4.ts';

/** One of a file's animations: tracks of bones' translation, rotation and scale. */
export interface Animation {
  name: string;
  /** seconds */
  duration: number;
  /** frames a second (the file's, else 30) */
  fps: number;
  channels: Channel[];
}

export interface Channel {
  bone: number;
  path: 'translation' | 'rotation' | 'scale';
  /** seconds */
  times: Float32Array;
  /** 3 or 4 numbers a key (a cubic spline's three values a key, the middle one the value) */
  values: Float32Array;
  interpolation: 'LINEAR' | 'STEP' | 'CUBICSPLINE';
}

/** A model's skeleton and its vertices' bone weights. */
export interface Rig {
  names: string[];
  /** each bone's parent bone (−1 for a root) */
  parents: Int32Array;
  /** where each bone stands in the bind pose (16 a bone) */
  bindWorld: Float64Array;
  /** its local matrix in the bind pose, on its parent's (16 a bone) */
  bindLocal: Float64Array;
  /** each bone's own translation, rotation and scale as the file has them (10 a bone), for tracks that move only some of them */
  rest: Float64Array;
  /** what an animated bone's own matrix is put on: from its parent bone to the frame its translation is in (16 a bone) */
  frame: Float64Array;
  animations: Animation[];
  /** 4 bones a vertex (−1 for none) and their weights; null when the file has the skeleton but no weights */
  joints: Int32Array | null;
  weights: Float32Array | null;
}

/** Bone turns: {bone name: [x, y, z] degrees}. */
export type BoneTurns = Record<string, [number, number, number]>;

/** A pose: a frame of one of the file's animations (or the bind pose) and bones turned on top. */
export interface Pose {
  animation?: { name: string; frame: number } | null;
  bones: BoneTurns;
}

export const emptyPose = (): Pose => ({ animation: null, bones: {} });
export const isPosed = (p: Pose | null | undefined) => !!p && (!!p.animation || Object.keys(p.bones).length > 0);

/** Locals from world matrices: each bone's on its parent's. */
export function localsOf(world: Float64Array, parents: ArrayLike<number>): Float64Array {
  const n = parents.length, out = new Float64Array(n * 16);
  for (let i = 0; i < n; i++) {
    const w = copyAt(world, i), p = parents[i];
    out.set(p >= 0 && p < n && p !== i ? mul(invert(copyAt(world, p)), w) : w, i * 16);
  }
  return out;
}

/** World matrices from local ones: each bone's local matrix on its parent's world matrix. */
export function composeHierarchy(local: Float64Array, parents: ArrayLike<number>): Float64Array {
  const n = parents.length;
  const world = Float64Array.from(local);
  const done = new Uint8Array(n);
  for (let start = 0; start < n; start++) {
    const chain: number[] = [];
    let i = start;
    while (i >= 0 && i < n && !done[i] && !chain.includes(i) && chain.length < 4096) { chain.push(i); i = parents[i]; }
    for (let k = chain.length - 1; k >= 0; k--) {
      const j = chain[k], p = parents[j];
      if (p >= 0 && p < n && p !== j && done[p]) world.set(mul(copyAt(world, p), copyAt(local, j)), j * 16);
      done[j] = 1;
    }
  }
  return world;
}

// ---------- turns ----------

const rad = (d: number) => (d * Math.PI) / 180;
const tidy = (a: number) => { const r = Math.round(a * 1000) / 1000; return r === 0 ? 0 : r; };

/** A turn of (x, y, z) degrees as three.js's "XYZ" order makes it: Rx · Ry · Rz (3 × 3, row-major). */
export function turnMatrix(deg: ArrayLike<number>): number[] {
  const [x, y, z] = [rad(deg[0] ?? 0), rad(deg[1] ?? 0), rad(deg[2] ?? 0)];
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return mul3(mul3([1, 0, 0, 0, cx, -sx, 0, sx, cx], [cy, 0, sy, 0, 1, 0, -sy, 0, cy]), [cz, -sz, 0, sz, cz, 0, 0, 0, 1]);
}

/** The (x, y, z) degrees `turnMatrix` makes a rotation (3 × 3 row-major) from, as three.js reads them. */
export function turnAngles(m: ArrayLike<number>): [number, number, number] {
  const y = Math.asin(Math.min(Math.max(m[2], -1), 1));
  let x: number, z: number;
  if (Math.abs(m[2]) < 0.9999999) { x = Math.atan2(-m[5], m[8]); z = Math.atan2(-m[1], m[0]); }
  else { x = Math.atan2(m[7], m[4]); z = 0; }
  return [x, y, z].map((a) => tidy((a * 180) / Math.PI)) as [number, number, number];
}

/** Bone turns as kept: each angle in −180..180, rounded to a thousandth, bones with no turn left out, by name. */
export function cleanBones(bones: Record<string, ArrayLike<number>> | null | undefined): BoneTurns {
  const out: BoneTurns = {};
  for (const name of Object.keys(bones ?? {}).sort()) {
    const deg = bones![name];
    const v = [0, 1, 2].map((k) => Number(deg?.[k] ?? 0));
    if (!v.every(Number.isFinite)) throw new Error(`The turn of ${name} isn't three angles`);
    const w = v.map((a) => tidy((((a + 180) % 360) + 360) % 360 - 180)) as [number, number, number];
    if (w.some((a) => a !== 0)) out[name] = w;
  }
  return out;
}

// ---------- animations ----------

function sample(c: Channel, t: number): number[] {
  const width = c.path === 'rotation' ? 4 : 3;
  const T = c.times, V = c.values, n = T.length;
  const cubic = c.interpolation === 'CUBICSPLINE';
  const value = (k: number) => { const o = cubic ? (k * 3 + 1) * width : k * width; return Array.from(V.subarray(o, o + width)); };
  if (!n) return [];
  if (n === 1 || t <= T[0]) return value(0);
  if (t >= T[n - 1]) return value(n - 1);
  let i = 0;
  while (i + 1 < n && T[i + 1] <= t) i++;
  if (c.interpolation === 'STEP') return value(i);
  const u = (t - T[i]) / Math.max(T[i + 1] - T[i], 1e-12);
  const a = value(i), b = value(i + 1);
  return c.path === 'rotation' ? slerp(a, b, u) : a.map((x, k) => x + (b[k] - x) * u);
}

/** How many frames an animation has. */
export const frameCount = (a: Animation) => Math.max(1, Math.round(a.duration * a.fps) + 1);

/** The local matrices the animation gives the bones it moves at a frame: {bone: matrix}. */
export function animationLocals(rig: Rig, anim: Animation, frame: number): Map<number, M4> {
  const t = Math.min(Math.max(frame / anim.fps, 0), anim.duration);
  const trs = new Map<number, { t: number[]; r: number[]; s: number[] }>();
  for (const c of anim.channels) {
    if (c.bone < 0 || c.bone >= rig.names.length) continue;
    let e = trs.get(c.bone);
    if (!e) {
      const o = c.bone * 10, R = rig.rest;
      e = { t: [R[o], R[o + 1], R[o + 2]], r: [R[o + 3], R[o + 4], R[o + 5], R[o + 6]], s: [R[o + 7], R[o + 8], R[o + 9]] };
      trs.set(c.bone, e);
    }
    const v = sample(c, t);
    if (c.path === 'translation') e.t = v; else if (c.path === 'rotation') e.r = v; else e.s = v;
  }
  const out = new Map<number, M4>();
  for (const [b, e] of trs) out.set(b, mul(copyAt(rig.frame, b), fromTRS(e.t, e.r, e.s)));
  return out;
}

/** The local matrices of the rig's bones: the bind pose, the animation's frame on the bones it moves, then each turned bone turned about its own axes. */
export function localPose(rig: Rig, pose: Pose | null): Float64Array {
  const local = Float64Array.from(rig.bindLocal);
  if (pose?.animation) {
    const anim = rig.animations.find((a) => a.name === pose.animation!.name);
    if (anim) for (const [b, m] of animationLocals(rig, anim, pose.animation.frame)) local.set(m, b * 16);
  }
  if (pose) {
    const index = new Map(rig.names.map((n, i) => [n, i]));
    for (const [name, deg] of Object.entries(pose.bones)) {
      const i = index.get(name);
      if (i === undefined) continue;
      local.set(mul(copyAt(local, i), from3(turnMatrix(deg))), i * 16);
    }
  }
  return local;
}

/** The world matrices of the rig's bones in a pose. */
export const boneWorld = (rig: Rig, pose: Pose | null) => composeHierarchy(localPose(rig, pose), rig.parents);

/** Per bone, the matrix that carries a vertex from the bind pose into the pose (world · bind⁻¹). */
export function skinMatrices(rig: Rig, world: Float64Array): Float64Array {
  const n = rig.names.length, out = new Float64Array(n * 16);
  for (let i = 0; i < n; i++) out.set(mul(copyAt(world, i), invert(copyAt(rig.bindWorld, i))), i * 16);
  return out;
}

/**
 * Positions moved by linear blend skinning: each vertex by its bones'
 * matrices, weighted. Vertices without weights stay where they are.
 */
export function skinPositions(positions: ArrayLike<number>, joints: ArrayLike<number>, weights: ArrayLike<number>, matrices: Float64Array, out: Float32Array<ArrayBufferLike> = new Float32Array(positions.length)): Float32Array<ArrayBufferLike> {
  const nv = positions.length / 3, nb = matrices.length / 16;
  const k = (joints.length / Math.max(nv, 1)) | 0;
  const m = new Float64Array(12);
  for (let v = 0; v < nv; v++) {
    m.fill(0);
    let total = 0;
    for (let j = 0; j < k; j++) {
      const b = joints[v * k + j], w = weights[v * k + j];
      if (!(b >= 0 && b < nb && w > 0)) continue;
      total += w;
      const o = b * 16;
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w * matrices[o + c * 4 + r];
    }
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    if (total <= 0) { out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z; continue; }
    for (let r = 0; r < 3; r++) out[v * 3 + r] = m[r] * x + m[3 + r] * y + m[6 + r] * z + m[9 + r];
  }
  return out;
}

/** The model's vertices posed. */
export function posePositions(rig: Rig, positions: ArrayLike<number>, pose: Pose | null): Float32Array {
  if (!rig.joints || !rig.weights || !isPosed(pose)) return Float32Array.from(positions);
  return skinPositions(positions, rig.joints, rig.weights, skinMatrices(rig, boneWorld(rig, pose)));
}

// ---------- left and right ----------

const WORDS: Record<string, string> = { left: 'right', right: 'left', Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT' };
const SWAP: Record<string, string> = { L: 'R', R: 'L', l: 'r', r: 'l' };
const SEP = '[_ .:\\-]';
/** the forms games and tools name the sides of a skeleton with: (pattern, the side is its first group) */
const SIDE_FORMS = [
  /(Left|Right|LEFT|RIGHT|left|right)/g, // LeftArm, mixamorig:RightHand, arm_left
  new RegExp(`^([LRlr])(?=${SEP})`, 'g'), // L_Clavicle, L Thigh, l_arm_humerus
  new RegExp(`(?<=${SEP})([LRlr])$`, 'g'), // upperarm_l (Unreal), Hand.R (Blender)
  new RegExp(`(?<=${SEP})([LRlr])(?=${SEP}|\\d)`, 'g'), // Bip01 L Hand (3ds Max), c_L_arm, Finger_L1
  /^([LR])(?=[A-Z][a-z])/g, // LUpperArm, RThigh
];

function* swaps(name: string): Generator<[string, string]> {
  for (const form of SIDE_FORMS) {
    form.lastIndex = 0;
    for (const m of name.matchAll(form)) {
      const side = m[1], at = m.index!;
      const other = WORDS[side] ?? SWAP[side];
      if (other) yield [name.slice(0, at) + other + name.slice(at + side.length), side];
    }
  }
}

/** The bone on the other side of the body from `name` among `names`, or null for a bone in the middle or one whose partner isn't there. */
export function mirrorName(name: string, names: Iterable<string>): string | null {
  const known = names instanceof Set ? names : new Set(names);
  for (const [other] of swaps(name)) if (other !== name && known.has(other)) return other;
  return null;
}

/** 'left' or 'right' for a bone with a partner on the other side, else null. */
export function sideOf(name: string, names: Iterable<string>): 'left' | 'right' | null {
  const known = names instanceof Set ? names : new Set(names);
  for (const [other, side] of swaps(name)) if (other !== name && known.has(other)) return side.toLowerCase().startsWith('l') ? 'left' : 'right';
  return null;
}

/** Every bone with a partner on the other side: {name: partner}. */
export function mirrorPairs(names: string[]): Record<string, string> {
  const known = new Set(names), out: Record<string, string> = {};
  for (const n of names) { const p = mirrorName(n, known); if (p) out[n] = p; }
  return out;
}

/** The axis (0, 1, 2) the two sides of the skeleton lie apart along in the bind pose, from the bones that pair up; null without pairs. */
export function mirrorAxis(rig: Rig): number | null {
  const pairs = mirrorPairs(rig.names);
  const keys = Object.keys(pairs);
  if (!keys.length) return null;
  const index = new Map(rig.names.map((n, i) => [n, i]));
  const apart = [0, 0, 0];
  for (const a of keys) {
    const i = index.get(a)!, j = index.get(pairs[a])!;
    for (let d = 0; d < 3; d++) apart[d] += Math.abs(rig.bindWorld[i * 16 + 12 + d] - rig.bindWorld[j * 16 + 12 + d]);
  }
  if (!apart.some((x) => x)) return 0;
  return apart.indexOf(Math.max(...apart));
}

/** `bone`'s turn reflected onto `partner`: the same motion on the other side of the body (B·R·Bᵀ in the world, reflected S·D·S, into the partner's axes B'ᵀ·D'·B'). */
export function mirrorTurn(rig: Rig, bone: string, partner: string, deg: ArrayLike<number>, axis: number | null = mirrorAxis(rig)): [number, number, number] {
  const i = rig.names.indexOf(bone), j = rig.names.indexOf(partner);
  const s = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  s[(axis ?? 0) * 4] = -1;
  const b = orthonormal(rot3(copyAt(rig.bindWorld, i))), b2 = orthonormal(rot3(copyAt(rig.bindWorld, j)));
  const d = mul3(mul3(b, turnMatrix(deg)), transpose3(b));
  return turnAngles(mul3(mul3(transpose3(b2), mul3(mul3(s, d), s)), b2));
}

/** `bones` with each named bone's turn copied, mirrored, onto its partner (a bone without one takes its partner's away). */
export function mirrorBones(rig: Rig, bones: BoneTurns, names: string[]): BoneTurns {
  const out: Record<string, ArrayLike<number>> = { ...cleanBones(bones) };
  const known = new Set(rig.names);
  const axis = mirrorAxis(rig);
  for (const name of names) {
    const partner = mirrorName(name, known);
    if (!partner) continue;
    const deg = out[name];
    if (!deg) delete out[partner];
    else out[partner] = mirrorTurn(rig, name, partner, deg, axis);
  }
  return cleanBones(out);
}

// ---------- saved poses ----------

function sha1(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const ml = bytes.length * 8;
  const withPad = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, ml >>> 0);
  dv.setUint32(withPad.length - 8, Math.floor(ml / 2 ** 32));
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  for (let o = 0; o < withPad.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** What a skeleton is known by for sharing saved poses: its bone names, any order (the same as Dark STL's). */
export function skeletonSignature(names: string[]): string {
  return sha1([...new Set(names.map(String))].sort().join('\n')).slice(0, 16);
}

export { sha1 };

/** A bone's own axes in the pose: its world rotation (orthonormal, a mirrored one turned back on Z). */
export function boneAxes(world: Float64Array, i: number): number[] {
  let r = orthonormal(rot3(copyAt(world, i)));
  if (det3(r) < 0) r = mul3(r, [1, 0, 0, 0, 1, 0, 0, 0, -1]);
  return r;
}

/** The frame a bone's turn is about: its local matrix before the turn, on its parent's world matrix (rotation, 3 × 3). */
export function turnFrame(rig: Rig, pose: Pose, bone: number): number[] {
  const without: Pose = { animation: pose.animation, bones: { ...pose.bones } };
  delete without.bones[rig.names[bone]];
  const local = localPose(rig, without);
  const world = composeHierarchy(local, rig.parents);
  const p = rig.parents[bone];
  const base = p >= 0 ? mul(copyAt(world, p), copyAt(local, bone)) : copyAt(local, bone);
  return orthonormal(rot3(base));
}

export { identity };
