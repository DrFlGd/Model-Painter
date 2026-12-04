// Measure, a tool of the view in every workspace (the ruler by the view's own
// buttons, M, and Paint's rail): click on the model to measure it, and the
// measurements stay in the view, each labelled by its line, until Clear.
// - Distance: two points; the straight distance and its X, Y and Z parts
//   (and over the surface, core/measure.ts, when that is much longer). A
//   point near a corner of the model snaps to it.
// - Wall: one point; how thick the wall is there, straight in to the other
//   side (as Print Review's wall check measures it).
// - Angle: two faces; the angle between the ways they face.
// While it is up, a left click measures (the right button turns the view, as
// in Paint), and the other tools leave the click alone. Escape puts it down.
// With the section view on, a click lands on the surface that shows.

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { TriangleIndex } from '../core/bvh.ts';
import { faceAngle, faceNormal, measure, nearestCorner, pointOn, wallAt, type Measurement, type Wall } from '../core/measure.ts';
import { lengthNumber, measureLength as mm } from './units.ts';
import type { Vec3 } from '../core/surface-map.ts';
import { keeps, rayRange } from './section-clip.ts';

export type MeasureMode = 'distance' | 'thickness' | 'angle';
export const MEASURE_MODES: MeasureMode[] = ['distance', 'thickness', 'angle'];

/** A point picked on the model: a triangle and where on it. */
interface Pick { face: number; weights: [number, number, number]; snapped: boolean }

type Item =
  | { kind: 'distance'; a: Pick; b: Pick; result?: Measurement; key?: string }
  | { kind: 'thickness'; a: Pick; result?: Wall | null; key?: string }
  | { kind: 'angle'; a: Pick; b: Pick; result?: number; key?: string };

export interface MeasureHost {
  stage: Stage;
  /** the model shown, to measure on (null: none) */
  mesh(): IndexedMesh | null;
  /** a ray index over it, as it is placed now */
  index(): TriangleIndex | null;
  /** its triangles' neighbours, for the distance over the surface (null: not worked out) */
  adjacency(): Int32Array | null;
  /** changes whenever its vertices move */
  version(): string;
  /** the view is being moved with the left button (H, Space): the clicks are the view's */
  blocked(): boolean;
  /** what it found, for the status bar and the tool's panel */
  show(text: string): void;
  /** taken up or put down, or its mode changed */
  changed(): void;
}

/** How near a corner a point snaps to it, CSS pixels. */
const SNAP_PX = 9;

const PROMPTS: Record<MeasureMode, string> = {
  distance: 'Click two points on the model. Near a corner, a point snaps to it.',
  thickness: 'Click a point on the model: how thick the wall is there.',
  angle: 'Click two faces of the model: the angle between them.',
};

export class MeasureTool {
  private on = false;
  private kind: MeasureMode = 'distance';
  private items: Item[] = [];
  private first: Pick | null = null;
  private hover: { pick: Pick; at: Vec3 } | null = null;
  private hoverQueued: [number, number] | null = null;
  private of: ArrayLike<number> | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private corner = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private seen = new THREE.Vector3();
  private last = '';

  constructor(private host: MeasureHost) {
    const canvas = host.stage.renderer.domElement;
    // caught before the workspace's own tools and the view's controls: while measuring a click is Measure's
    window.addEventListener('pointerdown', (e) => {
      if (!this.on || e.button !== 0 || e.target !== canvas || this.host.blocked()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const [x, y] = this.xy(e);
      this.click(x, y);
    }, { capture: true });
    window.addEventListener('pointermove', (e) => {
      if (!this.on || e.buttons || e.target !== canvas) return;
      if (!this.hoverQueued) requestAnimationFrame(() => { const p = this.hoverQueued; this.hoverQueued = null; if (p) this.hoverAt(p[0], p[1]); });
      this.hoverQueued = this.xy(e);
    }, { capture: true });
    canvas.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.host.stage.render(); } });
  }

  get active(): boolean { return this.on; }
  get mode(): MeasureMode { return this.kind; }
  /** how many measurements are kept */
  get count(): number { return this.items.length; }
  /** the last distance measured (the smoke checks read it) */
  get measurement(): Measurement | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.kind === 'distance') { this.compute(it); return it.result ?? null; }
    }
    return null;
  }
  /** what the latest measurement says */
  get text(): string { return this.last; }

  setActive(on: boolean): void {
    if (on && !this.host.mesh()) on = false;
    if (on === this.on) return;
    this.on = on;
    this.first = null;
    this.hover = null;
    if (on) this.say(this.items.length ? this.describeLast() : PROMPTS[this.kind]);
    this.host.changed();
  }

  setMode(m: MeasureMode): void {
    if (m === this.kind) return;
    this.kind = m;
    this.first = null;
    this.say(PROMPTS[m]);
    this.host.changed();
  }

  /** Every measurement taken off. */
  clear(): void {
    this.items = [];
    this.first = null;
    this.say(PROMPTS[this.kind]);
    this.host.changed();
  }

  /** Another model (or the same one remade): its measurements go. */
  reset(): void {
    this.items = [];
    this.first = null;
    this.hover = null;
    this.of = null;
    this.last = '';
    if (this.on) { this.on = false; this.host.changed(); }
  }

  private say(text: string) {
    this.last = text;
    this.host.show(text);
  }

  private xy(e: PointerEvent): [number, number] {
    const r = this.host.stage.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** The measurements are of this model: another one drops them. */
  private own(mesh: IndexedMesh) {
    if (this.of === mesh.triangles) return;
    this.of = mesh.triangles;
    this.items = [];
    this.first = null;
  }

  /** The point of the model under (x, y), past what the section cuts away; snapped to a corner near it for a distance. */
  private pickAt(x: number, y: number): { pick: Pick; at: Vec3 } | null {
    const st = this.host.stage, mesh = this.host.mesh(), index = this.host.index();
    if (!mesh || !index || x < 0 || y < 0 || x >= st.width || y >= st.height) return null;
    this.ray.setFromCamera(this.ndc.set((x / st.width) * 2 - 1, -(y / st.height) * 2 + 1), st.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    const range = rayRange([o.x, o.y, o.z], [d.x, d.y, d.z]);
    if (!range) return null;
    const hit = index.raycast(o.x, o.y, o.z, d.x, d.y, d.z, range[0], range[1]);
    if (!hit) return null;
    const at = pointOn(mesh, hit.face, hit.weights);
    const pick: Pick = { face: hit.face, weights: hit.weights, snapped: false };
    if (this.kind !== 'distance') return { pick, at };
    // the corners within a few pixels of it on the screen that show: looked for among the triangles near it (far
    // enough round for a surface seen slantwise, where a few pixels cover more of it), on the side the section
    // keeps, and not behind the model (the ray from the camera to the corner meets nothing before it)
    const perPx = 1 / st.pixelsPerMm(new THREE.Vector3(at[0], at[1], at[2]));
    const near: number[] = [];
    index.sphere(at[0], at[1], at[2], SNAP_PX * perPx * 6, (f) => near.push(f));
    const v = this.corner, eye = this.eye;
    const corner = nearestCorner(mesh, near, at, SNAP_PX, (cx, cy, cz) => {
      v.set(cx, cy, cz);
      if (!keeps(v)) return Infinity;
      v.project(st.camera);
      const px = Math.hypot(((v.x + 1) / 2) * st.width - x, ((1 - v.y) / 2) * st.height - y);
      if (px > SNAP_PX) return px;
      // from where the line of sight to the corner starts (the flat view: straight back from it)
      st.eyeFor(this.seen.set(cx, cy, cz), eye);
      const dx = cx - eye.x, dy = cy - eye.y, dz = cz - eye.z, far = Math.hypot(dx, dy, dz);
      const r = rayRange([eye.x, eye.y, eye.z], [dx / far, dy / far, dz / far]);
      const first = r && index.raycast(eye.x, eye.y, eye.z, dx / far, dy / far, dz / far, r[0], r[1]);
      return !first || first.t >= far * (1 - 1e-4) - 1e-3 ? px : Infinity;
    });
    if (!corner) return { pick, at };
    return { pick: { face: corner.face, weights: corner.weights, snapped: true }, at: corner.at };
  }

  click(x: number, y: number): void {
    const mesh = this.host.mesh();
    if (!mesh) return;
    this.own(mesh);
    const got = this.pickAt(x, y);
    if (!got) { this.say('Click the model to measure on it.'); return; }
    const p = got.pick;
    if (this.kind === 'thickness') {
      this.items.push({ kind: 'thickness', a: p });
    } else if (!this.first) {
      this.first = p;
      this.say(this.kind === 'angle' ? 'Now click the second face.' : `Now click the second point${p.snapped ? ' (the first snapped to a corner)' : ''}.`);
      this.host.stage.render();
      this.host.changed();
      return;
    } else {
      this.items.push(this.kind === 'distance' ? { kind: 'distance', a: this.first, b: p } : { kind: 'angle', a: this.first, b: p });
      this.first = null;
    }
    this.say(this.describeLast());
    this.host.stage.render();
    this.host.changed();
  }

  private hoverAt(x: number, y: number) {
    if (!this.on) return;
    const was = this.hover;
    this.hover = this.pickAt(x, y);
    if (was || this.hover) this.host.stage.render();
  }

  /** Works out an item's numbers for the model as it is placed now (again only after it moved). */
  private compute(it: Item) {
    const mesh = this.host.mesh();
    const key = this.host.version();
    if (!mesh || it.key === key) return;
    it.key = key;
    if (it.kind === 'distance') {
      const adjacency = this.host.adjacency() ?? undefined;
      it.result = measure(mesh, it.a.face, it.a.weights, it.b.face, it.b.weights, { adjacency });
    } else if (it.kind === 'thickness') {
      const index = this.host.index();
      it.result = index ? wallAt(mesh, index, it.a.face, pointOn(mesh, it.a.face, it.a.weights)) : null;
    } else it.result = faceAngle(mesh, it.a.face, it.b.face);
  }

  private describeLast(): string {
    const it = this.items[this.items.length - 1];
    if (!it) return PROMPTS[this.kind];
    this.compute(it);
    if (it.kind === 'distance') {
      const r = it.result!;
      return `Straight: ${mm(r.straight)} (X ${lengthNumber(r.delta[0])}, Y ${lengthNumber(r.delta[1])}, Z ${lengthNumber(r.delta[2])}). `
        + (r.surface === null ? 'Over the surface: the points are not joined near enough to follow it.' : `Over the surface: about ${mm(r.surface)}.`);
    }
    if (it.kind === 'thickness') {
      const w = it.result;
      if (!w) return 'No wall there: straight in from that point the model never meets its other side (an open surface, or one facing inwards).';
      return `Wall: ${mm(w.thickness)} thick there, straight in to the other side${w.leaves ? '' : ' (it meets another surface inside first: parts overlap there)'}.`;
    }
    const a = it.result!;
    return `Angle: the faces are ${a.toFixed(1)}° apart${a < 0.5 ? ' (they lie flat to each other)' : Math.abs(a - 90) < 0.5 ? ' (square to each other)' : a > 179.5 ? ' (they face opposite ways)' : ''}.`;
  }

  // ---------- drawing, on the 2D overlay over the view ----------

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.on) return;
    const mesh = this.host.mesh();
    if (!mesh) return;
    if (this.of && this.of !== mesh.triangles) { this.items = []; this.first = null; this.of = mesh.triangles; }
    const st = this.host.stage, v = new THREE.Vector3();
    const scr = (p: Vec3): [number, number] => { v.set(p[0], p[1], p[2]).project(st.camera); return [((v.x + 1) / 2) * st.width, ((1 - v.y) / 2) * st.height]; };
    const css = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const font = token('--font', 'system-ui, sans-serif');
    const ink = token('--select', '#5aa9ff'), panel = token('--panel', '#1d2128'), text = token('--text', '#e8eaee'), muted = token('--muted', '#9aa3ae'), line = token('--line-strong', '#3a414c');
    const axes = [token('--axis-x', '#ef5350'), token('--axis-y', '#66bb6a'), token('--axis-z', '#5aa9ff')];
    ctx.save();
    ctx.lineCap = 'round';
    const dot = (p: [number, number], r = 4.5, colour = ink) => { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fillStyle = colour; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = panel; ctx.stroke(); };
    const ring = (p: [number, number], r = 7) => { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = ink; ctx.stroke(); };
    const seg = (a: [number, number], b: [number, number], width = 2, colour = ink, dash: number[] = []) => {
      ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); ctx.setLineDash([]);
    };
    /** a label of one or two lines by the middle of a line from a to b, off to its side */
    const label = (a: [number, number], b: [number, number], head: string, parts: [string, string][] = []) => {
      ctx.font = `600 12.5px ${font}`;
      const w1 = ctx.measureText(head).width;
      ctx.font = `500 11px ${font}`;
      const partW = parts.map(([k, val]) => ctx.measureText(`${k} ${val}`).width);
      const w2 = parts.length ? partW.reduce((s, w) => s + w, 0) + 10 * (parts.length - 1) : 0;
      const w = Math.max(w1, w2) + 16, h = parts.length ? 38 : 22;
      // off the line's middle, to the side away from its slope
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      let nx = -(b[1] - a[1]), ny = b[0] - a[0];
      const l = Math.hypot(nx, ny);
      if (l < 1) { nx = 0; ny = -1; } else { nx /= l; ny /= l; }
      if (ny > 0) { nx = -nx; ny = -ny; }
      let x = mx + nx * (h / 2 + 10) - w / 2, y = my + ny * (h / 2 + 10) - h / 2;
      x = Math.max(6, Math.min(st.width - w - 6, x));
      y = Math.max(6, Math.min(st.height - h - 6, y));
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.fillStyle = panel; ctx.globalAlpha = 0.94; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = 1; ctx.strokeStyle = line; ctx.stroke();
      ctx.textBaseline = 'middle';
      ctx.font = `600 12.5px ${font}`;
      ctx.fillStyle = text;
      ctx.fillText(head, x + 8, y + (parts.length ? 12 : h / 2));
      if (parts.length) {
        ctx.font = `500 11px ${font}`;
        let px = x + 8;
        parts.forEach(([k, val], i) => {
          ctx.fillStyle = axes[i] ?? muted;
          ctx.fillText(k, px, y + 27);
          const kw = ctx.measureText(`${k} `).width;
          ctx.fillStyle = muted;
          ctx.fillText(val, px + kw, y + 27);
          px += partW[i] + 10;
        });
      }
    };
    const at = (p: Pick) => pointOn(mesh, p.face, p.weights);
    for (const it of this.items) {
      this.compute(it);
      if (it.kind === 'distance') {
        const A = at(it.a), B = at(it.b), a = scr(A), b = scr(B), r = it.result!;
        // the X, Y and Z parts, faintly, as steps from one point to the other
        let p: Vec3 = [...A];
        ctx.globalAlpha = 0.55;
        for (let k = 0; k < 3; k++) {
          if (Math.abs(r.delta[k]) < 1e-6) continue;
          const q: Vec3 = [...p]; q[k] += r.delta[k];
          seg(scr(p), scr(q), 1.25, axes[k], [3, 3]);
          p = q;
        }
        ctx.globalAlpha = 1;
        seg(a, b);
        dot(a); dot(b);
        const parts: [string, string][] = [['X', lengthNumber(Math.abs(r.delta[0]), 2)], ['Y', lengthNumber(Math.abs(r.delta[1]), 2)], ['Z', lengthNumber(Math.abs(r.delta[2]), 2)]];
        const over = r.surface !== null && r.surface > r.straight * 1.02 ? `  ·  ${mm(r.surface)} over the surface` : '';
        label(a, b, `${mm(r.straight)}${over}`, parts);
      } else if (it.kind === 'thickness') {
        const A = at(it.a), a = scr(A), w = it.result;
        if (w) {
          const b = scr(w.exit);
          seg(a, b, 2, ink, [5, 4]);
          dot(a); dot(b, 3.5);
          label(a, b, `${mm(w.thickness)} wall`);
        } else {
          dot(a);
          label(a, [a[0] + 1, a[1]], 'No wall: open there');
        }
      } else {
        const A = at(it.a), B = at(it.b), a = scr(A), b = scr(B);
        seg(a, b, 1.25, ink, [4, 4]);
        // each face's way out, a short tick
        for (const [p, f] of [[A, it.a.face], [B, it.b.face]] as const) {
          const n = faceNormal(mesh, f), s = scr(p);
          const tip = scr([p[0] + n[0] * 1e-3, p[1] + n[1] * 1e-3, p[2] + n[2] * 1e-3]);
          const dx = tip[0] - s[0], dy = tip[1] - s[1], l = Math.hypot(dx, dy);
          if (l > 1e-9) seg(s, [s[0] + (dx / l) * 22, s[1] + (dy / l) * 22], 2);
          dot(s);
        }
        label(a, b, `${it.result!.toFixed(1)}°`);
      }
    }
    // the first point of one under way, and what is under the pointer
    if (this.first) {
      const a = scr(at(this.first));
      if (this.hover && this.kind === 'distance') seg(a, scr(this.hover.at), 1.5, ink, [4, 4]);
      dot(a);
    }
    if (this.hover) {
      const h = scr(this.hover.at);
      if (this.hover.pick.snapped) ring(h); else dot(h, 3, ink);
    }
    ctx.restore();
  }
}
