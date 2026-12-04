// The paint as three.js draws it: one drawn triangle per mesh triangle and,
// for a triangle painted in more than one colour, one per leaf of its code
// instead (its own slot then left empty). Leaves sit in blocks after the
// mesh's own triangles, so a stroke rewrites only the blocks it touched, and
// the block area is packed again when too much of it is stale. Each drawn
// vertex is its position and a palette index (13 bytes), the palette a
// uniform and the shading flat from screen derivatives, so a model painted
// from its textures, with millions of leaves, still fits. A backing mesh of
// the split triangles, whole and pushed back, fills the hairline cracks a GPU
// leaves where leaves meet a neighbour's edge, and is what picking sees of
// them (pick.ts): every mesh triangle drawn whole exactly once.
//
// With `PaintView.deferSync` on (the page sets it), the drawn triangles catch
// up with the paint once per frame, just before it is drawn, however many
// dabs a pointer move made; the backing is kept up a triangle at a time.

import * as THREE from 'three';
import type { IndexedMesh } from '../core/mesh.ts';
import { walkCode } from '../core/paint-tree.ts';
import { PaintModel, MAX_PAINT } from '../core/paint-model.ts';
import type { RGB } from '../core/colour.ts';

const VERTEX = /* glsl */ `
attribute float paint;
uniform vec3 palette[${MAX_PAINT}];
uniform float finish[${MAX_PAINT}];
varying vec3 vColour;
varying float vFinish;
varying vec3 vView;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  int i = int(paint + 0.5);
  int k = i < ${MAX_PAINT} ? i : 0;
  vColour = palette[k];
  vFinish = finish[k];
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec4 view = viewMatrix * world;
  vView = view.xyz;
  vNormal = normalMatrix * normal;
  gl_Position = projectionMatrix * view;
}`;

/**
 * The light on the paint: the flat key-and-fill light from the viewer it
 * always had, and with the realistic preview (look.ts) smooth normals, a look
 * per filament (0 matte as before, 1 silk, 2 metallic, 3 translucent) and the
 * print's layer lines as stripes up Z.
 */
const SHADE = /* glsl */ `
uniform float smoothNormals;
uniform float layerHeight;
vec3 shade(vec3 base, float look, vec3 view, vec3 world, vec3 smoothN) {
  vec3 n = normalize(cross(dFdx(view), dFdy(view)));
  if (smoothNormals > 0.5 && dot(smoothN, smoothN) > 1e-6) {
    vec3 s = normalize(smoothN);
    n = dot(s, n) < 0.0 ? -s : s; // the side that faces the way the face does
  }
  vec3 key = normalize(vec3(-0.35, 0.55, 0.75));
  vec3 fill = normalize(vec3(0.6, -0.2, 0.4));
  vec3 v = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-view); // the flat view looks straight along -Z
  if (dot(n, v) < 0.0) n = -n; // the inside of an open shell lit as its outside
  float kd = max(dot(n, key), 0.0), fd = max(dot(n, fill), 0.0);
  vec3 c;
  int f = int(look + 0.5);
  if (f == 1) {
    // silk: a bright sheen that runs along the surface, a little more colour
    vec3 h = normalize(key + v);
    float spec = pow(max(dot(n, h), 0.0), 18.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);
    vec3 rich = mix(vec3(dot(base, vec3(0.333))), base, 1.25);
    c = rich * (0.34 + 0.55 * kd + 0.15 * fd) + mix(rich, vec3(1.0), 0.5) * (0.55 * spec + 0.25 * rim);
  } else if (f == 2) {
    // metallic: darker body, highlights in its own colour, a sky-and-floor reflection
    vec3 h = normalize(key + v);
    float spec = pow(max(dot(n, h), 0.0), 48.0);
    vec3 r = reflect(-v, n);
    float sky = 0.5 + 0.5 * r.y;
    c = base * (0.18 + 0.32 * kd) + base * mix(0.25, 0.85, sky) * 0.55 + mix(base, vec3(1.0), 0.25) * spec * 1.1;
  } else if (f == 3) {
    // translucent: light wraps round and comes through the edges, softer and lighter
    float wrap = (dot(n, key) + 0.6) / 1.6;
    float rim = pow(1.0 - max(dot(n, v), 0.0), 1.5);
    vec3 h = normalize(key + v);
    float spec = pow(max(dot(n, h), 0.0), 40.0);
    vec3 lit = mix(base, vec3(1.0), 0.12);
    c = lit * (0.42 + 0.48 * max(wrap, 0.0)) + lit * rim * 0.45 + vec3(0.35 * spec);
  } else {
    c = base * (0.38 + 0.55 * kd + 0.17 * fd);
  }
  if (layerHeight > 0.0) {
    // each layer a rounded bead: darker where two layers meet, faded out where the layers are under a pixel apart
    float t = world.z / layerHeight;
    float w = fwidth(t);
    float x = fract(t) * 2.0 - 1.0;
    float bead = 0.8 + 0.2 * sqrt(max(0.0, 1.0 - x * x));
    c *= mix(bead, 0.93, smoothstep(0.35, 0.9, w));
  }
  return c;
}`;

/** How many of the brush's mirrored rings (symmetry) are drawn. */
const MIRROR_RINGS = 4;

const FRAGMENT = /* glsl */ `
uniform vec4 brush;
uniform vec4 mirrors[${MIRROR_RINGS}];
uniform vec3 brushColour;
uniform float highlight;
uniform float pickColour;
uniform float ringOnly;
varying vec3 vColour;
varying float vFinish;
varying vec3 vView;
varying vec3 vWorld;
varying vec3 vNormal;
${SHADE}
void main() {
  // drawn over another look (side by side): only the brush's rings
  if (ringOnly > 0.5) {
    float px = length(fwidth(vWorld)) * 1.2;
    float a = brush.w > 0.0 ? 1.0 - smoothstep(0.0, px, abs(length(vWorld - brush.xyz) - brush.w)) : 0.0;
    vec3 rc = vec3(1.0, 0.72, 0.29);
    for (int i = 0; i < ${MIRROR_RINGS}; i++) {
      vec4 m = mirrors[i];
      if (m.w <= 0.0) continue;
      float r = 1.0 - smoothstep(0.0, px, abs(length(vWorld - m.xyz) - m.w));
      if (r > a) { a = r; rc = vec3(0.35, 0.66, 1.0); }
    }
    if (a < 0.5) discard;
    gl_FragColor = vec4(rc, 1.0);
    #include <colorspace_fragment>
    return;
  }
  vec3 c = shade(vColour, vFinish, vView, vWorld, vNormal);
  if (brush.w > 0.0) {
    float d = length(vWorld - brush.xyz);
    float px = length(fwidth(vWorld)) * 1.2;
    float ring = 1.0 - smoothstep(0.0, px, abs(d - brush.w));
    float inside = step(d, brush.w);
    c = mix(c, mix(c, brushColour, 0.25), inside * highlight);
    c = mix(c, vec3(1.0, 0.72, 0.29), ring);
    // where symmetry paints the same dab: the ring in the selection's blue
    for (int i = 0; i < ${MIRROR_RINGS}; i++) {
      vec4 m = mirrors[i];
      if (m.w <= 0.0) continue;
      float e = length(vWorld - m.xyz);
      float r = 1.0 - smoothstep(0.0, px, abs(e - m.w));
      c = mix(c, mix(c, brushColour, 0.25), step(e, m.w) * highlight);
      c = mix(c, vec3(0.35, 0.66, 1.0), r);
    }
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const BACKING_FRAGMENT = /* glsl */ `
varying vec3 vColour;
varying float vFinish;
varying vec3 vView;
varying vec3 vWorld;
${SHADE}
void main() {
  gl_FragColor = vec4(shade(vColour, vFinish, vView, vWorld, vec3(0.0)), 1.0);
  #include <colorspace_fragment>
}`;

const BACKING_VERTEX = /* glsl */ `
attribute float paint;
uniform vec3 palette[${MAX_PAINT}];
uniform float finish[${MAX_PAINT}];
varying vec3 vColour;
varying float vFinish;
varying vec3 vView;
varying vec3 vWorld;
void main() {
  int i = int(paint + 0.5);
  int k = i < ${MAX_PAINT} ? i : 0;
  vColour = palette[k];
  vFinish = finish[k];
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec4 view = viewMatrix * world;
  vView = view.xyz;
  gl_Position = projectionMatrix * view;
}`;

/** How the paint view shows the paint: the realistic preview's settings (look.ts). */
export interface PaintLook {
  /** smooth shading across edges under about 50° */
  smooth: boolean;
  /** each palette colour's look: 0 matte, 1 silk, 2 metallic, 3 translucent */
  finishes: number[];
  /** the print's layer height to show as lines, mm; 0 for none */
  layerHeight: number;
}

export class PaintView extends PaintModel {
  readonly geometry = new THREE.BufferGeometry();
  readonly backing = new THREE.BufferGeometry();
  readonly material: THREE.ShaderMaterial;
  readonly backingMaterial: THREE.ShaderMaterial;
  readonly object = new THREE.Group();
  private pos = new Float32Array(0);
  private col = new Uint8Array(0);
  private capacity = 0;
  private end: number;
  private stale = 0;
  private blocks = new Map<number, { start: number; size: number }>();
  private ranges: [number, number][] = [];
  private full = false;
  private paletteColours: THREE.Color[];
  private finishes = new Array<number>(MAX_PAINT).fill(0);
  /** with smooth shading: each triangle corner's normal (the faces round its vertex within about 50° of its own, by area) */
  private cornerNormals: Float32Array | null = null;
  private smoothOn = false;
  private nor = new Int8Array(0);
  /** called after the paint changed (the app updates its numbers) */
  onChange: (() => void) | null = null;
  /** the paint changed since the drawn triangles last caught up */
  private pending = false;
  /** each split triangle's slot in the backing */
  private backingSlot = new Map<number, number>();
  private backingFaces: number[] = [];
  private backingLow = Infinity;
  private backingHigh = -1;
  private backingAll = true;

  /** the faces hidden in the view (one byte a face, non-zero: hidden): not drawn, the paint on them kept */
  private hidden: ArrayLike<number> | null = null;

  /** Catch up once per frame (PaintView.flushAll before drawing) rather than after every change. */
  static deferSync = false;
  private static live = new Set<PaintView>();
  /** Brings every paint view's drawn triangles up to date: call before drawing. */
  static flushAll(): void { for (const v of PaintView.live) v.flush(); }

  constructor(mesh: IndexedMesh, palette: RGB[], names: string[] = []) {
    super(mesh);
    this.paletteColours = Array.from({ length: MAX_PAINT }, () => new THREE.Color(0xdddddd));
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide,
      uniforms: {
        palette: { value: this.paletteColours }, brush: { value: new THREE.Vector4(0, 0, 0, 0) }, mirrors: { value: Array.from({ length: MIRROR_RINGS }, () => new THREE.Vector4(0, 0, 0, 0)) }, brushColour: { value: new THREE.Color() }, highlight: { value: 1 }, pickColour: { value: 0 }, ringOnly: { value: 0 },
        finish: { value: this.finishes }, smoothNormals: { value: 0 }, layerHeight: { value: 0 },
      },
    });
    this.backingMaterial = new THREE.ShaderMaterial({
      vertexShader: BACKING_VERTEX, fragmentShader: BACKING_FRAGMENT, side: THREE.DoubleSide,
      uniforms: { palette: { value: this.paletteColours }, finish: { value: this.finishes }, smoothNormals: { value: 0 }, layerHeight: { value: 0 } },
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
    });
    this.setPalette(palette, names);
    this.end = this.count;
    this.allocate(this.count + Math.max(4096, this.count >> 3));
    const box = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(mesh.positions, 3));
    this.geometry.boundingBox = box;
    this.geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    this.backing.boundingBox = box;
    this.backing.boundingSphere = this.geometry.boundingSphere;
    const front = new THREE.Mesh(this.geometry, this.material);
    const back = new THREE.Mesh(this.backing, this.backingMaterial);
    front.frustumCulled = false; back.frustumCulled = false;
    front.raycast = () => {}; back.raycast = () => {};
    this.object.add(back, front);
    this.all = true;
    this.sync();
    PaintView.live.add(this);
  }

  /** The colours to show the paint in, and their names (kept as they were when not given). */
  setPalette(palette: RGB[], names?: string[]): void {
    this.usePalette(palette, names ?? this.palette.names);
  }

  protected override paletteChanged(): void {
    const palette = this.palette.colours;
    for (let i = 0; i < MAX_PAINT; i++) {
      const c = palette[i] ?? palette[0] ?? [220, 220, 220];
      this.paletteColours[i].setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
    }
  }

  /** The realistic preview's settings: smooth shading, each colour's look, layer lines. */
  setLook(look: PaintLook): void {
    for (let i = 0; i < MAX_PAINT; i++) this.finishes[i] = look.finishes[i] ?? 0;
    for (const m of [this.material, this.backingMaterial]) m.uniforms.layerHeight.value = Math.max(0, look.layerHeight);
    this.material.uniforms.smoothNormals.value = look.smooth ? 1 : 0;
    if (look.smooth !== this.smoothOn) {
      this.smoothOn = look.smooth;
      if (look.smooth) this.cornerNormals = cornerNormals(this.mesh);
      else this.cornerNormals = null;
      // every drawn triangle again, with or without its normals
      this.allocate(this.capacity);
      this.all = true;
      this.pending = true;
      this.flush();
    }
  }

  /**
   * Leaves out the faces hidden in the view (one byte a face, non-zero:
   * hidden; null shows them all): they are not drawn, nor picked (the
   * triangle index passes them), and their paint is kept.
   */
  setHidden(hidden: ArrayLike<number> | null): void {
    this.hidden = hidden;
    this.passed = hidden;
    this.all = true;
    this.pending = true;
    this.flush();
  }

  /** The brush's ring on the surface (radius 0 hides it), and where symmetry paints the same dab (`mirrored`: the first few). */
  showBrush(at: THREE.Vector3 | null, radius: number, colour?: RGB, mirrored: ArrayLike<number>[] = []): void {
    const u = this.material.uniforms;
    (u.mirrors.value as THREE.Vector4[]).forEach((m, i) => { const p = at ? mirrored[i] : undefined; if (p) m.set(p[0], p[1], p[2], radius); else m.set(0, 0, 0, 0); });
    if (!at) { (u.brush.value as THREE.Vector4).set(0, 0, 0, 0); return; }
    (u.brush.value as THREE.Vector4).set(at.x, at.y, at.z, radius);
    if (colour) (u.brushColour.value as THREE.Color).setRGB(colour[0] / 255, colour[1] / 255, colour[2] / 255, THREE.SRGBColorSpace);
  }

  /**
   * Draws only the brush's rings (over another look of the model, as side by
   * side's textured half), pulled a hair forward so they win over it; false
   * puts the paint back. Returns whether there is a ring to draw.
   */
  ringsOnly(on: boolean): boolean {
    const m = this.material;
    m.uniforms.ringOnly.value = on ? 1 : 0;
    m.polygonOffset = on;
    m.polygonOffsetFactor = on ? -1 : 0;
    m.polygonOffsetUnits = on ? -4 : 0;
    this.object.children[0].visible = !on; // the backing
    return (m.uniforms.brush.value as THREE.Vector4).w > 0;
  }

  /** After the mesh's vertices moved (the model turned or scaled): the paint stays on its triangles. */
  override moved(): void {
    if (this.smoothOn) this.cornerNormals = cornerNormals(this.mesh);
    const box = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(this.mesh.positions, 3));
    this.geometry.boundingBox = box;
    this.geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    this.backing.boundingBox = box;
    this.backing.boundingSphere = this.geometry.boundingSphere;
    super.moved();
  }

  protected override changed(): void {
    super.changed();
    this.pending = true;
    if (!PaintView.deferSync) this.flush();
    this.onChange?.();
  }

  /** The drawn triangles caught up with the paint (now, rather than before the next frame). */
  flush(): void {
    if (!this.pending) return;
    this.pending = false;
    this.sync();
  }

  dispose(): void {
    PaintView.live.delete(this);
    this.geometry.dispose(); this.backing.dispose(); this.material.dispose(); this.backingMaterial.dispose();
  }

  private allocate(capacity: number) {
    const keep = Math.min(this.capacity, capacity);
    const pos = new Float32Array(capacity * 9), col = new Uint8Array(capacity * 3);
    if (keep) { pos.set(this.pos.subarray(0, keep * 9)); col.set(this.col.subarray(0, keep * 3)); }
    this.pos = pos; this.col = col;
    this.capacity = capacity;
    this.geometry.dispose();
    const p = new THREE.BufferAttribute(pos, 3); p.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.BufferAttribute(col, 1); c.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', p);
    this.geometry.setAttribute('paint', c);
    if (this.smoothOn) {
      const nor = new Int8Array(capacity * 9);
      if (keep && this.nor.length) nor.set(this.nor.subarray(0, Math.min(this.nor.length, keep * 9)));
      this.nor = nor;
      const n = new THREE.BufferAttribute(nor, 3, true); n.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('normal', n);
    } else {
      this.nor = new Int8Array(0);
      if (this.geometry.getAttribute('normal')) this.geometry.deleteAttribute('normal');
    }
    this.full = true;
  }

  private readonly pt = [0, 0, 0];
  /** Drawn triangle `t` as a piece of mesh triangle `f` (corner weights `w`, 9 numbers; null for none) in colour `colour`. */
  private write(t: number, f: number, w: ArrayLike<number> | null, colour: number) {
    const pos = this.pos, col = this.col, o = t * 9;
    if (!w || (this.hidden && this.hidden[f])) { pos.fill(0, o, o + 9); col.fill(0, t * 3, t * 3 + 3); return; }
    const P = this.mesh.positions, T = this.mesh.triangles;
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    for (let k = 0; k < 3; k++) {
      const w0 = w[k * 3], w1 = w[k * 3 + 1], w2 = w[k * 3 + 2];
      pos[o + k * 3] = P[a] * w0 + P[b] * w1 + P[c] * w2;
      pos[o + k * 3 + 1] = P[a + 1] * w0 + P[b + 1] * w1 + P[c + 1] * w2;
      pos[o + k * 3 + 2] = P[a + 2] * w0 + P[b + 2] * w1 + P[c + 2] * w2;
    }
    col[t * 3] = col[t * 3 + 1] = col[t * 3 + 2] = colour;
    const N = this.cornerNormals;
    if (N && this.nor.length) {
      const nor = this.nor;
      for (let k = 0; k < 3; k++) {
        const w0 = w[k * 3], w1 = w[k * 3 + 1], w2 = w[k * 3 + 2];
        let x = N[f * 9] * w0 + N[f * 9 + 3] * w1 + N[f * 9 + 6] * w2;
        let y = N[f * 9 + 1] * w0 + N[f * 9 + 4] * w1 + N[f * 9 + 7] * w2;
        let z = N[f * 9 + 2] * w0 + N[f * 9 + 5] * w1 + N[f * 9 + 8] * w2;
        const l = Math.hypot(x, y, z) || 1;
        x /= l; y /= l; z /= l;
        nor[o + k * 3] = Math.round(x * 127); nor[o + k * 3 + 1] = Math.round(y * 127); nor[o + k * 3 + 2] = Math.round(z * 127);
      }
    }
  }

  private static readonly WHOLE = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  private writeFace(f: number) {
    const code = this.codes.get(f);
    this.write(f, f, code ? null : PaintView.WHOLE, this.faceMaterial[f]);
    this.mark(f, 1);
    let b = this.blocks.get(f);
    if (!code) {
      if (b) { this.clear(b.start, b.size); this.stale += b.size; this.blocks.delete(f); }
      return;
    }
    let leaves = 0;
    walkCode(code, () => leaves++);
    if (!b || b.size < leaves) {
      if (b) { this.clear(b.start, b.size); this.stale += b.size; }
      const size = leaves + (leaves >> 2) + 1;
      if (this.end + size > this.capacity) this.allocate(Math.max(Math.ceil(this.capacity * 1.5), this.end + size));
      b = { start: this.end, size };
      this.end += size;
      this.blocks.set(f, b);
    }
    let k = 0;
    const start = b.start;
    walkCode(code, (w, state) => { this.write(start + k++, f, w, Math.max(0, state - 1)); });
    if (k < b.size) this.clear(b.start + k, b.size - k);
    this.mark(b.start, b.size);
  }

  private clear(start: number, size: number) {
    this.pos.fill(0, start * 9, (start + size) * 9);
    this.mark(start, size);
  }

  private mark(start: number, size: number) {
    if (this.full) return;
    if (this.ranges.length >= 512) { this.full = true; this.ranges = []; return; }
    const last = this.ranges[this.ranges.length - 1];
    if (last && last[0] + last[1] === start) last[1] += size; else this.ranges.push([start, size]);
  }

  /** Catches the drawn triangles up with the paint. */
  private sync() {
    if (this.all) {
      // everything again, the blocks packed tight
      this.blocks.clear();
      let leaves = 0;
      for (const code of this.codes.values()) walkCode(code, () => leaves++);
      const need = this.count + Math.ceil(leaves * 1.1) + this.codes.size + 4096;
      if (need > this.capacity || need < this.capacity / 3) this.allocate(need);
      this.end = this.count;
      this.stale = 0;
      this.full = true;
      this.ranges = [];
      for (let f = 0; f < this.count; f++) this.writeFace(f);
      this.all = false;
      this.backingAll = true;
    } else {
      for (const f of this.dirty) this.writeFace(f);
      if (this.stale > Math.max(65536, (this.end - this.count) >> 1)) { this.all = true; this.dirty.clear(); this.sync(); return; }
      if (!this.backingAll) for (const f of this.dirty) this.backFace(f);
    }
    this.dirty.clear();
    this.geometry.setDrawRange(0, this.end * 3);
    for (const [name, width] of [['position', 9], ['paint', 3], ['normal', 9]] as const) {
      const a = this.geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) continue;
      a.clearUpdateRanges();
      if (!this.full) for (const [s, n] of this.ranges) a.addUpdateRange(s * width, n * width);
      a.needsUpdate = true;
    }
    this.ranges = [];
    this.full = false;
    this.syncBacking();
  }

  private backingCapacity = 0;

  /** Room for `n` split triangles in the backing, its contents kept. */
  private backingRoom(n: number, shrink = false): boolean {
    if (this.backingCapacity && n <= this.backingCapacity && !(shrink && this.backingCapacity > 4096 && n < this.backingCapacity / 4)) return false;
    const old = this.backingCapacity ? {
      pos: (this.backing.getAttribute('position') as THREE.BufferAttribute).array as Float32Array,
      col: (this.backing.getAttribute('paint') as THREE.BufferAttribute).array as Uint8Array,
      ids: (this.backing.getAttribute('face') as THREE.BufferAttribute).array as Float32Array,
    } : null;
    this.backing.dispose();
    this.backingCapacity = Math.max(256, Math.ceil(n * 1.5));
    const pos = new Float32Array(this.backingCapacity * 9), col = new Uint8Array(this.backingCapacity * 3), ids = new Float32Array(this.backingCapacity * 3);
    const keep = Math.min(this.backingFaces.length, this.backingCapacity);
    if (old) { pos.set(old.pos.subarray(0, keep * 9)); col.set(old.col.subarray(0, keep * 3)); ids.set(old.ids.subarray(0, keep * 3)); }
    this.backing.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.backing.setAttribute('paint', new THREE.BufferAttribute(col, 1));
    this.backing.setAttribute('face', new THREE.BufferAttribute(ids, 1));
    return true;
  }

  /** Writes split triangle `f` whole into backing slot `t`. */
  private backWrite(t: number, f: number) {
    const pos = (this.backing.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const col = (this.backing.getAttribute('paint') as THREE.BufferAttribute).array as Uint8Array;
    const ids = (this.backing.getAttribute('face') as THREE.BufferAttribute).array as Float32Array;
    const P = this.mesh.positions, T = this.mesh.triangles, off = !!this.hidden && !!this.hidden[f];
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k] * 3;
      pos[t * 9 + k * 3] = off ? 0 : P[v]; pos[t * 9 + k * 3 + 1] = off ? 0 : P[v + 1]; pos[t * 9 + k * 3 + 2] = off ? 0 : P[v + 2];
    }
    col[t * 3] = col[t * 3 + 1] = col[t * 3 + 2] = this.faceMaterial[f];
    ids[t * 3] = ids[t * 3 + 1] = ids[t * 3 + 2] = f;
    if (t < this.backingLow) this.backingLow = t;
    if (t > this.backingHigh) this.backingHigh = t;
  }

  /** Triangle `f` changed: its place in the backing (added, rewritten, or taken out with the last one moved into its slot). */
  private backFace(f: number) {
    const slot = this.backingSlot.get(f);
    if (this.codes.has(f)) {
      if (slot !== undefined) { this.backWrite(slot, f); return; }
      const t = this.backingFaces.length;
      if (this.backingRoom(t + 1)) { this.backingLow = 0; this.backingHigh = t; }
      this.backingFaces.push(f);
      this.backingSlot.set(f, t);
      this.backWrite(t, f);
    } else if (slot !== undefined) {
      const last = this.backingFaces.pop()!;
      this.backingSlot.delete(f);
      if (last !== f) { this.backingFaces[slot] = last; this.backingSlot.set(last, slot); this.backWrite(slot, last); }
      if (this.backingHigh >= this.backingFaces.length) this.backingHigh = Math.max(this.backingLow, this.backingFaces.length - 1);
    }
  }

  private syncBacking() {
    if (this.backingAll) {
      // every split triangle again
      this.backingAll = false;
      this.backingFaces = [...this.codes.keys()];
      this.backingSlot = new Map(this.backingFaces.map((f, i) => [f, i]));
      this.backingRoom(this.backingFaces.length, true);
      this.backingLow = 0; this.backingHigh = -1;
      for (let t = 0; t < this.backingFaces.length; t++) this.backWrite(t, this.backingFaces[t]);
      this.backingLow = 0;
    }
    const n = this.backingFaces.length;
    this.backing.setDrawRange(0, n * 3);
    if (this.backingHigh >= this.backingLow) {
      for (const name of ['position', 'paint', 'face']) {
        const a = this.backing.getAttribute(name) as THREE.BufferAttribute;
        const w = name === 'position' ? 9 : 3;
        a.clearUpdateRanges();
        a.addUpdateRange(this.backingLow * w, Math.max(1, (this.backingHigh - this.backingLow + 1) * w));
        a.needsUpdate = true;
      }
    }
    this.backingLow = Infinity;
    this.backingHigh = -1;
  }
}

/**
 * Each triangle corner's normal for smooth shading: the area-weighted normals
 * of the triangles round its vertex that turn less than about 50° from its
 * own triangle, so a sculpt shades smoothly and a box keeps its edges.
 */
export function cornerNormals(mesh: IndexedMesh, creaseDegrees = 50): Float32Array {
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3, nv = P.length / 3;
  const fn = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    fn[f * 3] = uy * vz - uz * vy; fn[f * 3 + 1] = uz * vx - ux * vz; fn[f * 3 + 2] = ux * vy - uy * vx; // twice the area, along the normal
  }
  // the triangles round each vertex
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < T.length; i++) start[T[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const round = new Uint32Array(T.length), at = start.slice(0, nv);
  for (let i = 0; i < T.length; i++) round[at[T[i]]++] = (i / 3) | 0;
  const cos = Math.cos((creaseDegrees * Math.PI) / 180);
  const out = new Float32Array(n * 9);
  for (let f = 0; f < n; f++) {
    const fx = fn[f * 3], fy = fn[f * 3 + 1], fz = fn[f * 3 + 2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      let x = 0, y = 0, z = 0;
      for (let j = start[v]; j < start[v + 1]; j++) {
        const g = round[j], gx = fn[g * 3], gy = fn[g * 3 + 1], gz = fn[g * 3 + 2];
        const gl = Math.hypot(gx, gy, gz) || 1;
        if ((fx * gx + fy * gy + fz * gz) / (fl * gl) < cos) continue;
        x += gx; y += gy; z += gz;
      }
      const l = Math.hypot(x, y, z);
      if (l > 0) { out[f * 9 + k * 3] = x / l; out[f * 9 + k * 3 + 1] = y / l; out[f * 9 + k * 3 + 2] = z / l; }
      else { out[f * 9 + k * 3] = fx / fl; out[f * 9 + k * 3 + 1] = fy / fl; out[f * 9 + k * 3 + 2] = fz / fl; }
    }
  }
  return out;
}
