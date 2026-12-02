// Placing and editing stamps in the view (core/stamps.ts keeps them): the
// stamp under the pointer before it is placed, projected or wrapped over the
// surface as it will be painted; a click places it as a stamp of its own.
// The stamp chosen has a box with handles: drag inside it to move it over the
// model, a corner to size it, the round handle to turn it; Shift + wheel sizes
// it and Alt + wheel turns it; Delete removes it, Esc lets it go. While it is
// placed or moved it snaps to the model's centre planes, and a ruler under it
// gives its size and where it is. The Stamps panel lists them (stamps-panel.ts).

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { PaintView } from './paint-view.ts';
import type { Picker, Hit } from './pick.ts';
import { hex } from './prepare-image.ts';
import type { RGB } from '../core/colour.ts';
import {
  StampStack, makeStamp, movedStamp, stampPlace, stampExtent, stampScale, withBorder, borderContours,
  type StampKind, type StampLayer, type StampMode, type StampPlace, type StampRecord, type StampBorder,
} from '../core/stamps.ts';
import { boxCentre, snapAxes, AXIS_NAMES, type Axis } from '../core/measure.ts';
import type { Vec3 } from '../core/surface-map.ts';

/** The stamp the text or picture tool would place now. */
export interface StampDraft {
  name: string;
  kind: StampKind;
  /** colours are palette indices; those past the palette are in `palette` */
  layers: StampLayer[];
  width: number;
  angle: number;
  /** the palette with the stamp's new colours, when it brings any */
  palette?: RGB[];
}

export interface StampHost {
  stage: Stage;
  paint(): PaintView | null;
  picker(): Picker | null;
  palette(): RGB[];
  status(text: string): void;
  /** the stamp the tool would place, or null */
  draft(): StampDraft | null;
  /** whether the tool places stamps now (text or picture) */
  placing(): boolean;
  /** the pointer over the view, CSS pixels */
  hover(): [number, number] | null;
  /** after the stamps changed (the paint's numbers, undo buttons, the panel) */
  changed(): void;
  /** the palette grew with a stamp's colours (in its undo step) */
  usePalette(colours: RGB[]): void;
  /** draws the view and the overlay again */
  redraw(): void;
}

type Drag =
  | { kind: 'move'; grab: [number, number]; record: StampRecord }
  | { kind: 'scale'; from: number; record: StampRecord }
  | { kind: 'turn'; from: number; record: StampRecord };

const ACCENT = '#f2b84b';
const v3 = new THREE.Vector3();

/** Whether two records differ in nothing (field by field, as an edit makes a new one; a border by its settings,
 * since its outline is made again from them). */
function sameRecord(a: StampRecord, b: StampRecord): boolean {
  const ka = Object.keys(a) as (keyof StampRecord)[], kb = Object.keys(b);
  const sameBorder = (x = a.border, y = b.border) => x === y || (!!x && !!y && x.width === y.width && x.round === y.round && x.colour === y.colour && x.relief === y.relief && x.flat === y.flat);
  return ka.length === kb.length && ka.every((k) => (k === 'border' ? sameBorder() : a[k] === b[k]));
}

export class StampTool {
  private stacks = new WeakMap<PaintView, StampStack>();
  selected: string | null = null;
  private drag: Drag | null = null;
  /** a stamp being moved, sized or turned, drawn in place of the one it changes until it is let go */
  private pending: StampRecord | null = null;
  private wheelTimer = 0;
  private snapped: { axes: Axis[]; at: Vec3; normal: Vec3 } | null = null;
  private centre: { paint: PaintView; at: Vec3 } | null = null;
  private placeCache: { key: string; record: StampRecord; place: StampPlace } | null = null;
  private borderCache: { layers: StampLayer[]; key: string; contours: Promise<StampBorder['contours']>; done: StampBorder['contours'] | null } | null = null;
  private host: StampHost;
  /** called after the stamps or the one chosen changed, to show them in the panel */
  onList: (() => void) | null = null;

  constructor(host: StampHost) { this.host = host; }

  // ---------- the settings for placing ----------

  get mode(): StampMode { return (document.querySelector<HTMLButtonElement>('#stamp-mode button.active')?.dataset.mode as StampMode) ?? 'projection'; }
  private num(id: string, lo: number, hi: number, d: number) {
    const v = Number((document.getElementById(id) as HTMLInputElement | null)?.value);
    return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
  }
  get borderWidth(): number { return (document.getElementById('stamp-border') as HTMLInputElement | null)?.checked ? this.num('stamp-border-width-num', 0.1, 30, 1.5) : 0; }
  get borderRound(): number { return this.num('stamp-border-round-num', 0, 30, 1); }
  get borderColour(): number { return Math.max(0, Math.min(this.host.palette().length - 1, this.num('stamp-border-colour', 0, 15, 0))); }
  get snapOn(): boolean { return (document.getElementById('stamp-snap') as HTMLInputElement | null)?.checked ?? true; }

  // ---------- the stacks ----------

  /** The stamps on a model's paint (made the first time it is asked for). */
  stackOf(paint: PaintView | null): StampStack | null {
    if (!paint) return null;
    let s = this.stacks.get(paint);
    if (!s) {
      s = new StampStack(paint);
      s.onChange = () => { if (this.selected && !s!.byId(this.selected)) this.selected = null; this.pending = null; this.host.changed(); this.onList?.(); this.host.redraw(); };
      this.stacks.set(paint, s);
    }
    return s;
  }
  get stack(): StampStack | null { return this.stackOf(this.host.paint()); }
  get selectedRecord(): StampRecord | null { return (this.selected && this.stack?.byId(this.selected)) || null; }

  select(id: string | null): void {
    this.selected = id;
    this.pending = null;
    this.onList?.();
    this.host.redraw();
  }

  private queue: Promise<void> = Promise.resolve();

  /** Changes a stamp (one undo step), with its border made again when its size or the border changed. Changes are
   * made one after another, so that the same change sent twice (a box's change and its blur, say) is made once. */
  commit(r: StampRecord, what = r.name): Promise<void> {
    const run = this.queue.then(() => this.commitNow(r, what));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async commitNow(r: StampRecord, what: string): Promise<void> {
    const stack = this.stack;
    if (!stack) return;
    const old = stack.byId(r.id);
    if (old && sameRecord(old, r)) { this.pending = null; this.host.redraw(); return; } // nothing changed (a box let go of, say)
    if (r.border && old && (r.width !== old.width || r.layers !== old.layers)) r = await withBorder(r, r.border.width, r.border.round, r.border.colour);
    if (!stack.byId(r.id)) return; // removed meanwhile
    const t0 = performance.now();
    const n = stack.update(r);
    this.pending = null;
    this.host.changed();
    this.onList?.();
    this.host.redraw();
    this.host.status(`${what}: ${n} triangles painted again (${(performance.now() - t0).toFixed(0)} ms).`);
  }

  // ---------- where the pointer points ----------

  private screenUp(): Vec3 { const u = new THREE.Vector3(0, 1, 0).applyQuaternion(this.host.stage.camera.quaternion); return [u.x, u.y, u.z]; }
  private toScreen(p: ArrayLike<number>): [number, number] {
    const st = this.host.stage;
    v3.set(p[0], p[1], p[2]).project(st.camera);
    return [((v3.x + 1) / 2) * st.width, ((1 - v3.y) / 2) * st.height];
  }
  private pxPerMm(p: ArrayLike<number>): number {
    const st = this.host.stage;
    const d = Math.max(1e-3, st.camera.position.distanceTo(v3.set(p[0], p[1], p[2])));
    return st.height / 2 / (d * Math.tan(THREE.MathUtils.degToRad(st.camera.fov / 2)));
  }
  private hitAt(x: number, y: number): Hit | null {
    const p = this.host.picker(), st = this.host.stage;
    return p ? p.hit(st.camera, x, y, st.width, st.height) : null;
  }

  /** The point under (x, y), slid onto the model's centre planes it is near (within 8 pixels). */
  private snappedHit(x: number, y: number): Hit | null {
    let hit = this.hitAt(x, y);
    this.snapped = null;
    const paint = this.host.paint();
    if (!hit || !paint || !this.snapOn) return hit;
    if (this.centre?.paint !== paint) this.centre = { paint, at: boxCentre(paint.mesh) };
    const c = this.centre.at;
    const n = paint.faceNormals, f = hit.face;
    const normal: Vec3 = [n[f * 3], n[f * 3 + 1], n[f * 3 + 2]];
    const tol = 8 / this.pxPerMm(hit.point.toArray());
    const axes = snapAxes(hit.point.toArray(), c, tol, normal);
    if (!axes.length) return hit;
    // slide the pointer on screen by what the point is off the planes, and look again (twice, for a curved surface)
    let sx = x, sy = y;
    for (let k = 0; k < 2 && hit; k++) {
      const p = hit.point.toArray() as Vec3;
      const want = p.slice() as Vec3;
      for (const a of axes) want[a] = c[a];
      const s0 = this.toScreen(p), s1 = this.toScreen(want);
      sx += s1[0] - s0[0]; sy += s1[1] - s0[1];
      const next = this.hitAt(sx, sy);
      if (!next) break;
      hit = next;
    }
    const p = hit!.point.toArray();
    const kept = axes.filter((a) => Math.abs(p[a] - c[a]) < tol / 4);
    if (kept.length) this.snapped = { axes: kept, at: p as Vec3, normal: [n[hit!.face * 3], n[hit!.face * 3 + 1], n[hit!.face * 3 + 2]] };
    return hit;
  }

  private draftRecord(d: StampDraft, hit: Hit): StampRecord | null {
    const paint = this.host.paint();
    if (!paint) return null;
    const look = hit.point.clone().sub(this.host.stage.camera.position).normalize();
    if (!hit.front) look.negate();
    return makeStamp(paint, { name: d.name, kind: d.kind, layers: d.layers, width: d.width, angle: d.angle, mode: this.mode, face: hit.face, weights: hit.weights, up: this.screenUp(), look: [look.x, look.y, look.z] });
  }

  /** The border the settings ask for round a draft's layers (made once for each change, shown when ready). */
  private draftBorder(r: StampRecord): StampBorder | null {
    const w = this.borderWidth;
    if (!(w > 0)) return null;
    const s = stampScale(r), round = this.borderRound, colour = this.borderColour;
    const key = `${w}|${round}|${r.width}`;
    if (this.borderCache?.layers !== r.layers || this.borderCache.key !== key) {
      const cache: NonNullable<StampTool['borderCache']> = { layers: r.layers, key, contours: borderContours(r.layers, w / s, round / s), done: null };
      this.borderCache = cache;
      void cache.contours.then((c) => { cache.done = c; if (this.borderCache === cache) this.host.redraw(); }, () => {});
    }
    return this.borderCache.done ? { width: w, round, colour, contours: this.borderCache.done } : null;
  }

  // ---------- placing ----------

  /** Places the tool's stamp at (x, y) as a stamp of its own, and chooses it. */
  async place(x: number, y: number): Promise<void> {
    const paint = this.host.paint(), stack = this.stack;
    const d = this.host.draft();
    if (!paint || !stack || !d) return;
    const hit = this.snappedHit(x, y);
    if (!hit) { this.host.status('Point at the model to place the stamp on it.'); return; }
    let r = this.draftRecord(d, hit);
    if (!r) return;
    if (this.borderWidth > 0) r = await withBorder(r, this.borderWidth, this.borderRound, this.borderColour);
    const t0 = performance.now();
    const n = stack.add(r);
    if (d.palette && d.palette.length > this.host.palette().length) this.host.usePalette(d.palette);
    this.selected = r.id;
    this.host.changed();
    this.onList?.();
    this.host.redraw();
    const ms = performance.now() - t0;
    this.host.status(n
      ? `${d.name}: ${n} triangles painted (${ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(1)} s`}). Drag it to move it, its corners to size it, its round handle to turn it.`
      : `${d.name}: nothing under it. Point at the model.`);
  }

  // ---------- the pointer ----------

  /** The chosen stamp's box on screen: its corners, middle and turning handle. */
  private handles(r: StampRecord, place: StampPlace) {
    const e = stampExtent(r);
    const at = (sx: number, sy: number) => {
      const p = place.toWorld(sx, sy) ?? [0, 1, 2].map((d) => place.origin[d] + place.right[d] * sx + place.up[d] * sy);
      return this.toScreen(p);
    };
    const corners = [at(e.minX, e.minY), at(e.maxX, e.minY), at(e.maxX, e.maxY), at(e.minX, e.maxY)];
    const centre = this.toScreen(place.origin);
    const top = at((e.minX + e.maxX) / 2, e.maxY);
    const dx = top[0] - centre[0], dy = top[1] - centre[1], l = Math.hypot(dx, dy) || 1;
    const turn: [number, number] = [top[0] + (dx / l) * 22, top[1] + (dy / l) * 22];
    return { corners, centre, top, turn };
  }

  private placeOf(r: StampRecord): StampPlace | null {
    const paint = this.host.paint(), stack = this.stack;
    if (!paint || !stack) return null;
    if (stack.byId(r.id) === r) return stack.place(r);
    const key = JSON.stringify([r.at, r.up, r.look, r.angle, r.mode, r.width, r.border?.contours.length ?? 0]);
    if (this.placeCache?.key === key && this.placeCache.record.layers === r.layers) return this.placeCache.place;
    const place = stampPlace(paint, r);
    this.placeCache = { key, record: r, place };
    return place;
  }

  /** A left press: true when it was on the chosen stamp (moving, sizing or turning it). */
  pointerDown(x: number, y: number): boolean {
    const r = this.selectedRecord;
    if (!r || !this.host.placing()) return false;
    const place = this.placeOf(r);
    if (!place) return false;
    const hd = this.handles(r, place);
    const near = (p: [number, number], d = 9) => Math.hypot(p[0] - x, p[1] - y) <= d;
    if (near(hd.turn)) { this.drag = { kind: 'turn', from: Math.atan2(y - hd.centre[1], x - hd.centre[0]), record: r }; return true; }
    if (hd.corners.some((c) => near(c))) { this.drag = { kind: 'scale', from: Math.max(4, Math.hypot(x - hd.centre[0], y - hd.centre[1])), record: r }; return true; }
    if (inside(hd.corners, x, y)) { this.drag = { kind: 'move', grab: [x - hd.centre[0], y - hd.centre[1]], record: r }; return true; }
    return false;
  }

  /** The pointer moved: true while it drags the chosen stamp. */
  pointerMove(x: number, y: number): boolean {
    const d = this.drag, paint = this.host.paint();
    if (!d || !paint) return false;
    const r = d.record;
    if (d.kind === 'move') {
      const hit = this.snappedHit(x - d.grab[0], y - d.grab[1]);
      if (hit) {
        const look = hit.point.clone().sub(this.host.stage.camera.position).normalize();
        if (!hit.front) look.negate();
        this.pending = movedStamp(paint, r, hit.face, hit.weights, this.screenUp(), [look.x, look.y, look.z]);
      }
    } else {
      const place = this.placeOf(r);
      if (!place) return true;
      const c = this.handles(r, place).centre;
      if (d.kind === 'scale') {
        const k = Math.hypot(x - c[0], y - c[1]) / d.from;
        this.pending = { ...r, width: Math.round(Math.max(0.5, Math.min(500, r.width * k)) * 10) / 10 };
      } else {
        const a = Math.atan2(y - c[1], x - c[0]);
        let angle = r.angle - THREE.MathUtils.radToDeg(a - d.from);
        angle = ((((Math.round(angle) + 180) % 360) + 360) % 360) - 180;
        this.pending = { ...r, angle };
      }
    }
    this.host.redraw();
    return true;
  }

  /** The press let go: the stamp moved, sized or turned there. */
  pointerUp(): boolean {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    const p = this.pending;
    if (p && p !== d.record) void this.commit(p, `${p.name} ${d.kind === 'move' ? 'moved' : d.kind === 'scale' ? `now ${p.width.toFixed(1)} mm wide` : `turned to ${p.angle}°`}`);
    else { this.pending = null; this.host.redraw(); }
    return true;
  }

  /** Shift + wheel sizes the chosen stamp, Alt + wheel turns it, when the pointer is over it. */
  wheel(e: WheelEvent, x: number, y: number): boolean {
    if (!(e.shiftKey || e.altKey) || !this.host.placing()) return false;
    const r = this.pending ?? this.selectedRecord;
    if (!r) return false;
    const place = this.placeOf(r);
    if (!place || !inside(this.handles(r, place).corners, x, y)) return false;
    const dir = Math.sign(e.deltaY || e.deltaX);
    if (!dir) return true;
    this.pending = e.altKey ? { ...r, angle: ((((r.angle - dir * 5 + 180) % 360) + 360) % 360) - 180 } : { ...r, width: Math.round(Math.max(0.5, Math.min(500, r.width * (dir < 0 ? 1.05 : 1 / 1.05))) * 10) / 10 };
    this.host.redraw();
    clearTimeout(this.wheelTimer);
    this.wheelTimer = window.setTimeout(() => { const p = this.pending; if (p) void this.commit(p, `${p.name} ${e.altKey ? `turned to ${p.angle}°` : `now ${p.width.toFixed(1)} mm wide`}`); }, 350);
    return true;
  }

  /** Delete removes the chosen stamp, Esc lets it go. */
  key(e: KeyboardEvent): boolean {
    if (!this.selected) return false;
    if (e.key === 'Escape') { this.select(null); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.stack) {
      const r = this.selectedRecord;
      this.stack.remove(this.selected);
      this.selected = null;
      this.host.changed();
      this.onList?.();
      this.host.redraw();
      if (r) this.host.status(`${r.name} removed (Ctrl+Z brings it back).`);
      return true;
    }
    return false;
  }

  // ---------- drawing ----------

  /** Draws a stamp's shapes as they lie on the model: filled in their colours, or outlined. */
  private drawShapes(ctx: CanvasRenderingContext2D, r: StampRecord, place: StampPlace, palette: RGB[], fill: boolean) {
    const s = stampScale(r), cx = (r.box.minX + r.box.maxX) / 2, cy = (r.box.minY + r.box.maxY) / 2;
    const path = (contours: number[][]) => {
      const p = new Path2D();
      for (const c of contours) {
        let open = false;
        for (let i = 0; i < c.length; i += 2) {
          const w = place.toWorld((c[i] - cx) * s, (c[i + 1] - cy) * s);
          if (!w) { open = false; continue; }
          const [x, y] = this.toScreen(w);
          if (open) p.lineTo(x, y); else { p.moveTo(x, y); open = true; }
        }
        p.closePath();
      }
      return p;
    };
    const layers: { contours: number[][]; rule: CanvasFillRule; colour: number }[] = [];
    if (r.border?.contours.length) layers.push({ contours: r.border.contours, rule: 'nonzero', colour: r.border.colour });
    for (const l of r.layers) layers.push({ contours: l.contours, rule: l.rule, colour: l.colour });
    ctx.save();
    for (const l of layers) {
      const p = path(l.contours);
      if (fill) { ctx.globalAlpha = 0.72; ctx.fillStyle = hex(palette[l.colour] ?? palette[0] ?? [200, 200, 200]); ctx.fill(p, l.rule); ctx.globalAlpha = 1; }
      ctx.lineWidth = fill ? 1 : 1.5;
      ctx.strokeStyle = ACCENT;
      ctx.stroke(p);
    }
    ctx.restore();
  }

  /** The ruler under a stamp: its width and height and where its middle is, and the planes it snapped to. */
  private drawRuler(ctx: CanvasRenderingContext2D, r: StampRecord, place: StampPlace) {
    const hd = this.handles(r, place);
    const e = stampExtent(r);
    const [a, b] = [hd.corners[0], hd.corners[1]];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l;
    // below the box on screen
    const down = (hd.centre[0] - a[0]) * nx + (hd.centre[1] - a[1]) * ny > 0 ? -1 : 1;
    const off = 12 * down;
    const p0: [number, number] = [a[0] + nx * off, a[1] + ny * off], p1: [number, number] = [b[0] + nx * off, b[1] + ny * off];
    ctx.save();
    ctx.strokeStyle = ACCENT; ctx.fillStyle = ACCENT; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(...p0); ctx.lineTo(...p1);
    for (const p of [p0, p1]) { ctx.moveTo(p[0] - nx * 4, p[1] - ny * 4); ctx.lineTo(p[0] + nx * 4, p[1] + ny * 4); }
    ctx.stroke();
    const o = place.origin;
    const where = `${(e.maxX - e.minX).toFixed(1)} × ${(e.maxY - e.minY).toFixed(1)} mm · X ${o[0].toFixed(1)} Y ${o[1].toFixed(1)} Z ${o[2].toFixed(1)}${r.angle ? ` · ${r.angle}°` : ''}`;
    const snap = this.snapped?.axes.length ? ` · on the middle in ${this.snapped.axes.map((x) => AXIS_NAMES[x]).join(', ')}` : '';
    ctx.font = '12px system-ui, sans-serif';
    const text = where + snap;
    const tx = (p0[0] + p1[0]) / 2, ty = (p0[1] + p1[1]) / 2 + (down * ny >= 0 ? 16 : -8);
    const w = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(20,22,26,0.72)';
    ctx.fillRect(tx - w / 2 - 5, ty - 12, w + 10, 17);
    ctx.fillStyle = '#fff';
    ctx.fillText(text, tx - w / 2, ty);
    ctx.restore();
  }

  /** The planes snapped to: a dashed line along each over the surface. */
  private drawSnap(ctx: CanvasRenderingContext2D) {
    const s = this.snapped;
    if (!s) return;
    const paint = this.host.paint();
    if (!paint) return;
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#4ab3f2';
    ctx.lineWidth = 1.2;
    for (const a of s.axes) {
      // the plane meets the surface along normal × axis
      const ax: Vec3 = [0, 0, 0]; ax[a] = 1;
      const n = s.normal;
      const t: Vec3 = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]];
      const len = 200 / this.pxPerMm(s.at);
      const p = this.toScreen(s.at.map((v, d) => v - t[d] * len)), q = this.toScreen(s.at.map((v, d) => v + t[d] * len));
      ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke();
    }
    ctx.restore();
  }

  /** Draws on the overlay: the stamp to place under the pointer, or the one chosen with its handles. */
  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.host.placing()) return;
    const palette = this.host.palette();
    const chosen = this.pending ?? this.selectedRecord;
    const hover = this.host.hover();
    let showing: { r: StampRecord; place: StampPlace } | null = null;
    // the stamp to place, under the pointer (not while one is dragged, nor over the one chosen)
    if (hover && !this.drag) {
      const sel = this.selectedRecord, selPlace = sel && this.placeOf(sel);
      const over = sel && selPlace && (() => { const hd = this.handles(sel, selPlace); return inside(hd.corners, hover[0], hover[1]) || [hd.turn, ...hd.corners].some((c) => Math.hypot(c[0] - hover[0], c[1] - hover[1]) < 10); })();
      const d = !over ? this.host.draft() : null;
      const hit = d ? this.snappedHit(hover[0], hover[1]) : null;
      const r0 = d && hit ? this.draftRecord(d, hit) : null;
      if (d && r0) {
        const border = this.draftBorder(r0);
        const r = border ? { ...r0, border } : r0;
        const place = this.placeOf(r);
        if (place) { this.drawShapes(ctx, r, place, d.palette ?? palette, true); showing = { r, place }; }
      }
    }
    if (chosen) {
      const place = this.placeOf(chosen);
      if (place) {
        if (this.pending) this.drawShapes(ctx, chosen, place, palette, true);
        else this.drawShapes(ctx, chosen, place, palette, false);
        const hd = this.handles(chosen, place);
        ctx.save();
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
        ctx.beginPath(); hd.corners.forEach((c, i) => (i ? ctx.lineTo(...c) : ctx.moveTo(...c))); ctx.closePath(); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(...hd.top); ctx.lineTo(...hd.turn); ctx.stroke();
        ctx.fillStyle = '#fff';
        for (const c of hd.corners) { ctx.fillRect(c[0] - 4, c[1] - 4, 8, 8); ctx.strokeRect(c[0] - 4, c[1] - 4, 8, 8); }
        ctx.beginPath(); ctx.arc(hd.turn[0], hd.turn[1], 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.restore();
        if (!showing || this.drag) showing = { r: chosen, place };
      }
    }
    if (showing) { this.drawRuler(ctx, showing.r, showing.place); this.drawSnap(ctx); }
  }
}

/** Whether (x, y) is inside a polygon of screen points. */
function inside(poly: [number, number][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
