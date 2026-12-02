// The Relief tab: real relief (core/relief/*, heavy work in the texture
// worker). On the watertight model: raised and sunk colours, with each
// stamp's own layer and border heights over them and inlays for sunk
// pockets; texture relief (a pattern from patterns.ts or a picture) over the
// model or a colour, material or part of it. On the model shown, as opened or
// watertight: Mesh and Displace by the model's own normal, height and detail
// normal maps (Dark STL's), or Mesh alone; simplifying (QEM, keeping paint
// borders, UV seams and sharp edges); the wall thickness shown. And
// lithophanes, opened as a model of their own. Each result is shown first as a
// preview, then applied in place of the model shown (one step the tab's Undo
// takes back). The settings stay in the tab's inputs, which a project keeps,
// so a relief can be made again from them.

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { TextureJobs, MapBytes } from './texture-jobs.ts';
import { h, hex } from './prepare-image.ts';
import type { ImportedModel } from '../core/model.ts';
import type { FinishSource, FinishedModel } from '../core/finish-map.ts';
import type { RGB } from '../core/colour.ts';
import type { StampStack } from '../core/stamps.ts';
import type { PaintModel } from '../core/paint-model.ts';
import type { InlayPart } from '../core/relief/colour-relief.ts';
import type { Picture } from '../core/texpaint.ts';
import type { Grid } from '../core/relief/maps.ts';
import { reliefClasses, type ColourHeight } from '../core/relief/relief-classes.ts';
import { PATTERNS, patternGrid, pictureGrid, type PatternId } from '../core/relief/patterns.ts';
import type { Projection } from '../core/relief/texture-relief.ts';

export interface ReliefHost {
  stage: Stage;
  jobs: TextureJobs;
  /** the model shown and its paint and stamps, and whether it is the watertight one; null when none is open */
  target(): { id: number; model: ImportedModel; paint: PaintModel | null; stamps: StampStack | null; watertight: boolean } | null;
  /** whether a watertight model was made (shown or not) */
  hasWatertight(): boolean;
  showWatertight(): void;
  goFinish(): void;
  palette(): RGB[];
  nameOf(i: number): string;
  /** puts a made model in place of the one shown (one step of the tab's undo); returns the new model's id */
  replace(m: FinishedModel, what: string): number;
  /** the steps applied to the model shown, oldest first */
  history(): string[];
  undo(): boolean;
  /** back to the model shown as it was before any relief */
  restart(): boolean;
  openModel(model: ImportedModel, name: string): Promise<void>;
  /** hides the model while a preview is shown in its place */
  hideModel(hidden: boolean): void;
  status(text: string): void;
  progress(text: string | null, fraction?: number, cancel?: () => void): void;
}

/** What the tab keeps in a project beside its inputs. */
export interface ReliefState { colours: (ColourHeight | null)[] }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string, lo: number, hi: number, d: number) => { const v = Number($<HTMLInputElement>(id).value); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const plural = (n: number, w: string) => `${n.toLocaleString('en')} ${n === 1 ? w : w === 'vertex' ? 'vertices' : `${w}s`}`;

/** A mesh drawn on its own in the stage (a preview, or the thickness over the model). */
class Drawn {
  private object: THREE.Mesh | null = null;
  constructor(private stage: Stage, private name: string) {}
  show(positions: ArrayLike<number>, triangles: ArrayLike<number>, colour: (f: number, k: number) => [number, number, number], over = false): void {
    this.clear();
    const n = triangles.length / 3, pos = new Float32Array(n * 9), col = new Float32Array(n * 9);
    for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) {
      const v = triangles[f * 3 + k] * 3, c = colour(f, triangles[f * 3 + k]);
      for (let d = 0; d < 3; d++) { pos[f * 9 + k * 3 + d] = positions[v + d]; col[f * 9 + k * 3 + d] = c[d]; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, flatShading: false, ...(over ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 } : {}) });
    this.object = new THREE.Mesh(g, m);
    this.object.name = this.name;
    this.stage.extras.add(this.object);
    this.stage.render();
  }
  clear(): void {
    if (!this.object) return;
    this.stage.extras.remove(this.object);
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
    this.object = null;
    this.stage.render();
  }
  get shown(): boolean { return !!this.object; }
}

const srgb = (c: RGB): [number, number, number] => [(c[0] / 255) ** 2.2, (c[1] / 255) ** 2.2, (c[2] / 255) ** 2.2];

/** A picture shrunk (by averaging) to at most `most` across, as a pattern. */
function shrunkGrid(pic: Picture, most = 512): Grid {
  const k = Math.max(1, Math.ceil(Math.max(pic.width, pic.height) / most));
  if (k === 1) return pictureGrid(pic);
  const w = Math.floor(pic.width / k), hgt = Math.floor(pic.height / k), data = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    let s = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += pic.data[((y * k + j) * pic.width + x * k + i) * 4 + c];
    data[(y * w + x) * 4 + c] = s / (k * k);
  }
  return pictureGrid({ width: w, height: hgt, data });
}

export class ReliefTab {
  private colours: (ColourHeight | null)[] = [];
  private preview: Drawn;
  private thick: Drawn;
  private pending: { model: FinishedModel; what: string; inlays?: InlayPart[] } | null = null;
  private inlaysOf = new Map<number, InlayPart[]>();
  private patternPicture: { name: string; grid: Grid } | null = null;
  private lithoPicture: { name: string; bytes: Uint8Array } | null = null;
  private active = false;

  constructor(private host: ReliefHost) {
    this.preview = new Drawn(host.stage, 'relief-preview');
    this.thick = new Drawn(host.stage, 'relief-thickness');
    const pat = $<HTMLSelectElement>('relief-pattern');
    pat.replaceChildren(...PATTERNS.map((p) => h('option', { value: p.id }, p.name)), h('option', { value: 'picture' }, 'A picture…'));
    pat.addEventListener('change', () => this.render());
    $('relief-pattern-file').addEventListener('change', (e) => void this.readPattern((e.target as HTMLInputElement).files?.[0] ?? null));
    $('relief-area').addEventListener('change', () => this.render());
    $('relief-d-mesh-only').addEventListener('change', () => this.render());
    $('relief-litho-file').addEventListener('change', async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      this.lithoPicture = f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null;
      // the lithophane sits in the Open step, where this tab isn't active
      $<HTMLButtonElement>('relief-litho-run').disabled = !this.lithoPicture;
      this.render();
    });
    $('relief-go-finish').onclick = () => (host.hasWatertight() ? host.showWatertight() : host.goFinish());
    $('relief-colours-run').onclick = () => void this.makeColours();
    $('relief-texture-run').onclick = () => void this.makeTexture();
    $('relief-displace-run').onclick = () => void this.makeDisplace();
    $('relief-simplify-run').onclick = () => void this.makeSimplify();
    $('relief-thickness-run').onclick = () => void this.showThickness();
    $('relief-litho-run').onclick = () => void this.makeLithophane();
    $('relief-apply').onclick = () => this.apply();
    $('relief-discard').onclick = () => { this.discard(); host.status('The preview is gone; the model is as it was.'); };
    $('relief-undo').onclick = () => { this.discard(); if (host.undo()) host.status('The last relief step is undone.'); this.render(); };
    $('relief-restart').onclick = () => { this.discard(); if (host.restart()) host.status('Back to the watertight model as it was before any relief.'); this.render(); };
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) { this.thick.clear(); if (this.pending) this.discard(); }
    if (on) this.render();
  }

  /** The inlay parts made for the model `id` (for Split by colour). */
  inlays(id: number): InlayPart[] { return this.inlaysOf.get(id) ?? []; }
  /** The inlays a project kept for the model `id`. */
  setInlays(id: number, inlays: InlayPart[]): void { if (inlays.length) this.inlaysOf.set(id, inlays); else this.inlaysOf.delete(id); }

  getState(): ReliefState { return { colours: this.colours.map((c) => (c ? { ...c } : null)) }; }
  setState(s: Partial<ReliefState> | null | undefined): void {
    this.colours = Array.isArray(s?.colours) ? s!.colours.map((c) => (c && Number.isFinite(c.height) ? { height: c.height, ...(c.inlay ? { inlay: true } : {}) } : null)) : [];
    this.render();
  }
  /** A new model is open: what was made for the old one goes. */
  reset(): void { this.discard(); this.thick.clear(); this.inlaysOf.clear(); this.render(); }

  /** The watertight model shown, which raised colours and texture relief need. */
  private watertight() { const t = this.host.target(); return t?.watertight ? t : null; }

  private source(): FinishSource | null {
    const w = this.host.target();
    if (!w) return null;
    const m = w.model;
    return {
      mesh: { positions: m.mesh.positions.slice(), triangles: m.mesh.triangles.slice() }, uvs: m.uvs?.slice() ?? null, vertexColours: m.vertexColours?.slice() ?? null,
      faceMaterial: Uint16Array.from(m.faceMaterial), faceGroup: Uint32Array.from(m.faceGroup),
      paint: w.paint ? { colour: w.paint.faceMaterial.slice(), codes: new Map(w.paint.codes) } : null,
    };
  }

  render(): void {
    if (!this.active) return;
    const t = this.host.target(), w = t?.watertight ? t : null;
    const palette = this.host.palette();
    // only raised colours and texture relief need the watertight model
    $('relief-need').classList.toggle('hidden', !t || !!w);
    $('relief-texture-need').classList.toggle('hidden', !t || !!w);
    $('relief-need-text').textContent = this.host.hasWatertight()
      ? 'Raised colours and texture relief are made on the watertight model: show it to use them.'
      : 'Raised colours and texture relief are made on the watertight model: make the model watertight on Shape → Watertight first.';
    $('relief-go-finish').textContent = this.host.hasWatertight() ? 'Show the watertight model' : 'To Shape → Watertight';
    for (const id of ['relief-colours-run', 'relief-texture-run']) $<HTMLButtonElement>(id).disabled = !w;
    // Mesh and Displace, Simplify and Show thickness work on the model shown, as opened or watertight
    for (const id of ['relief-displace-run', 'relief-simplify-run', 'relief-thickness-run']) $<HTMLButtonElement>(id).disabled = !t;
    // the colours' heights
    while (this.colours.length < palette.length) this.colours.push(null);
    const rows = palette.map((c, i) => {
      const cur = this.colours[i];
      const input = h('input', { type: 'number', id: `relief-colour-${i}`, step: '0.1', min: '-10', max: '10', value: String(cur?.height ?? 0), 'aria-label': `Height of colour ${i + 1}` });
      input.addEventListener('change', () => {
        const v = Math.max(-10, Math.min(10, Number(input.value) || 0));
        this.colours[i] = v ? { height: v, ...(this.colours[i]?.inlay ? { inlay: true } : {}) } : null;
        this.render();
      });
      const inlay = h('input', { type: 'checkbox', id: `relief-inlay-${i}`, checked: !!cur?.inlay, disabled: !(cur && cur.height < 0), title: 'Make the sunk area an inlay part of its own (Split by colour saves it)' });
      inlay.addEventListener('change', () => { if (this.colours[i]) this.colours[i] = { ...this.colours[i]!, inlay: inlay.checked || undefined }; });
      return h('div', { class: 'field relief-colour' },
        h('span', null, h('i', { class: 'chip-swatch', style: { background: hex(c) } }), ` ${this.host.nameOf(i)}`),
        h('span', { class: 'val' }, input, h('span', { class: 'unit' }, 'mm'), h('label', { class: 'inline', title: 'Inlay' }, inlay, ' inlay')));
    });
    $('relief-colours').replaceChildren(...rows);
    const stamps = w?.stamps?.records.filter((r) => r.relief?.some((x) => x) || r.border?.relief).length ?? 0;
    $('relief-stamps-note').textContent = stamps ? `${plural(stamps, 'stamp')} with heights of ${stamps === 1 ? 'its' : 'their'} own (set in the stamp's panel): those win over the colours'.` : 'A stamp\'s layers and border can have heights of their own: choose the stamp on Colour → Paint.';
    // texture relief: where
    const area = $<HTMLSelectElement>('relief-area').value;
    const which = $<HTMLSelectElement>('relief-area-which');
    const prev = which.value;
    which.classList.toggle('hidden', area === 'all');
    if (w && area !== 'all') {
      const opts: [string, string][] = area === 'colour' ? palette.map((_, i) => [String(i), this.host.nameOf(i)])
        : area === 'material' ? w.model.materials.map((m, i) => [String(i), m.name])
          : [...new Set(Array.from(w.model.faceGroup))].sort((a, b) => a - b).map((g) => [String(g), `Part ${g + 1}`]);
      which.replaceChildren(...opts.map(([v, t]) => h('option', { value: v }, t)));
      if (opts.some(([v]) => v === prev)) which.value = prev;
    }
    $('relief-pattern-file-row').classList.toggle('hidden', $<HTMLSelectElement>('relief-pattern').value !== 'picture');
    // the maps Displace reads; Mesh only needs none
    const mapped = this.mapped();
    const meshOnly = $<HTMLInputElement>('relief-d-mesh-only').checked;
    $('relief-maps').textContent = mapped.length
      ? mapped.map(({ m }) => `${m.name}: ${[m.maps!.height && 'height', m.maps!.normal && 'normal', m.maps!.detailNormal && 'detail normal'].filter(Boolean).join(', ')} map`).join('; ') + '.'
      : '';
    $<HTMLButtonElement>('relief-displace-run').disabled = !t || (!mapped.length && !meshOnly);
    $('relief-displace-run').textContent = meshOnly ? 'Preview mesh' : 'Preview displace';
    $('relief-displace-why').textContent = !t ? 'Open a model first.'
      : !mapped.length && !meshOnly ? 'This model has no normal or height maps. Open a GLB exported by Dark STL to use Displace, or tick Mesh only to even out its mesh.'
        : w ? '' : 'On the model as opened (no Finish needed).';
    $<HTMLButtonElement>('relief-litho-run').disabled = !this.lithoPicture;
    // the steps applied
    const hist = this.host.history();
    $('relief-history').replaceChildren(...hist.map((t) => h('li', null, t)));
    $<HTMLButtonElement>('relief-undo').disabled = !hist.length;
    $<HTMLButtonElement>('relief-restart').disabled = !hist.length;
    $('relief-restart').textContent = t && !t.watertight ? 'Back to the model as opened' : 'Back to the watertight model';
    $('relief-preview').classList.toggle('hidden', !this.pending);
  }

  private async run<T>(what: string, job: (progress: (f: number, t: string) => void) => Promise<T>): Promise<T | null> {
    if (this.host.jobs.busy) { this.host.status('Wait for the work going on to finish (or stop it).'); return null; }
    this.discard();
    this.thick.clear();
    const t0 = performance.now();
    this.host.progress(`${what}…`, 0.01, () => this.host.jobs.cancel());
    await frame();
    try {
      const out = await job((f, t) => this.host.progress(t, Math.max(0.01, Math.min(0.99, f))));
      this.host.status(`${what}: done in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      return out;
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      this.host.status(msg === 'Stopped' ? `${what}: stopped.` : `${what} failed: ${msg}`);
      return null;
    } finally {
      this.host.progress(null);
    }
  }

  /** Shows a result in place of the model until it is applied or discarded. */
  private showPending(model: FinishedModel, what: string, notes: string[], inlays?: InlayPart[]): void {
    const palette = this.host.palette();
    const grey: [number, number, number] = [0.6, 0.6, 0.6];
    const pc = model.paint?.colour;
    this.preview.show(model.mesh.positions, model.mesh.triangles, (f) => (pc ? srgb(palette[pc[f]] ?? palette[0]) : grey));
    this.host.hideModel(true);
    this.pending = { model, what, inlays };
    const n = model.mesh.triangles.length / 3;
    $('relief-preview-text').textContent = `${what}: ${plural(n, 'triangle')}${inlays?.length ? `, ${plural(inlays.length, 'inlay')}` : ''}. ${notes.join(' ')}`;
    this.render();
  }

  private apply(): void {
    const p = this.pending;
    if (!p) return;
    this.discard();
    const id = this.host.replace(p.model, p.what);
    if (p.inlays?.length) this.inlaysOf.set(id, p.inlays);
    this.host.status(`${p.what} applied${p.inlays?.length ? `; ${plural(p.inlays.length, 'inlay')} go into Split by colour` : ''}. Undo on Detail step takes it back.`);
    this.render();
  }

  private discard(): void {
    if (!this.pending && !this.preview.shown) return;
    this.preview.clear();
    this.pending = null;
    this.host.hideModel(false);
    if (this.active) $('relief-preview').classList.add('hidden');
  }

  // ---------- the steps ----------

  private async makeColours(): Promise<void> {
    const w = this.watertight(), src = this.source();
    if (!w || !src) return;
    if (!w.paint) { this.host.status('Paint the model first: the relief follows its colours.'); return; }
    const baked = w.paint.baked();
    const { cls, classes, byStamps } = reliefClasses({ baked, painted: w.paint.mesh, colours: this.colours, stamps: w.stamps, stampInlays: $<HTMLInputElement>('relief-stamp-inlays').checked });
    if (!classes.length || !cls.some((c) => c >= 0)) { this.host.status('Give a colour (or a stamp\'s layer) a height first: + raises it, − sinks it.'); return; }
    const straighten = $<HTMLInputElement>('relief-straighten').checked ? 3 : 0;
    const clearance = num('relief-clearance', 0, 2, 0.15);
    const original: FinishSource = { ...src, paint: null };
    const out = await this.run('Raising and sinking the colours', (p) => this.host.jobs.reliefColours(original, { mesh: { positions: baked.mesh.positions, triangles: baked.mesh.triangles }, source: Uint32Array.from(baked.source), colour: Uint8Array.from(baked.faceMaterial), cls }, classes, clearance, straighten, p));
    if (!out) return;
    const notes = [...out.notes];
    if (byStamps) notes.push(`Stamps set the height of ${plural(byStamps, 'triangle')}.`);
    if (out.straightened) notes.push(`${plural(out.straightened, 'border point')} straightened.`);
    if (w.stamps?.records.length) notes.push('The stamps are part of the paint on the result.');
    this.showPending(out.model, 'Raised and sunk colours', notes, out.inlays);
  }

  private async patternNow(): Promise<Grid | null> {
    const id = $<HTMLSelectElement>('relief-pattern').value;
    if (id !== 'picture') return patternGrid(id as PatternId, 256);
    if (!this.patternPicture) { this.host.status('Choose the picture to use as the pattern.'); return null; }
    return this.patternPicture.grid;
  }

  private async readPattern(f: File | null): Promise<void> {
    if (!f) { this.patternPicture = null; return; }
    try {
      const pic = await this.host.jobs.decode(f.name, new Uint8Array(await f.arrayBuffer()));
      this.patternPicture = { name: f.name, grid: shrunkGrid(pic) };
      this.host.status(`${f.name} is the pattern: light is high, dark is low.`);
    } catch (e) { this.host.status(`${f.name} couldn't be read: ${(e as Error).message}`); }
  }

  private async makeTexture(): Promise<void> {
    const w = this.watertight(), src = this.source();
    if (!w || !src) return;
    const pattern = await this.patternNow();
    if (!pattern) return;
    const areaKind = $<HTMLSelectElement>('relief-area').value, which = Number($<HTMLSelectElement>('relief-area-which').value);
    let area: Uint8Array | null = null;
    if (areaKind !== 'all') {
      const n = src.mesh.triangles.length / 3;
      area = new Uint8Array(n);
      const of = areaKind === 'colour' ? (src.paint?.colour ?? new Uint8Array(n)) : areaKind === 'material' ? src.faceMaterial : src.faceGroup;
      for (let f = 0; f < n; f++) area[f] = of[f] === which ? 1 : 0;
      if (!area.some((x) => x)) { this.host.status('Nothing of the model is in that area.'); return; }
    }
    const settings = {
      scale: num('relief-scale', 0.2, 500, 5), depth: num('relief-depth', 0.02, 20, 0.4), angle: num('relief-angle', -360, 360, 0),
      projection: $<HTMLSelectElement>('relief-projection').value as Projection, axis: $<HTMLSelectElement>('relief-axis').value as 'x' | 'y' | 'z',
      direction: $<HTMLSelectElement>('relief-direction').value as 'out' | 'in', blend: num('relief-blend', 0, 50, 1),
      targetVertices: Math.round(num('relief-vertices', 10, 3000, 400) * 1000), thinParts: $<HTMLInputElement>('relief-thin').checked,
      simplifyTo: Math.round(num('relief-texture-simplify', 0, 5000, 0) * 1000),
    };
    const name = $<HTMLSelectElement>('relief-pattern').selectedOptions[0]?.textContent ?? 'Pattern';
    const out = await this.run(`Texture relief (${name.toLowerCase()})`, (p) => this.host.jobs.textureRelief(src, pattern, area, settings, p));
    if (out) this.showPending(out.model, `Texture relief: ${name.toLowerCase()}, ${settings.scale} mm, ${settings.depth} mm deep`, out.notes);
  }

  /** The materials of the model shown with maps for Displace. */
  private mapped() {
    return (this.host.target()?.model.materials ?? []).map((m, i) => ({ m, i })).filter(({ m }) => m.maps);
  }

  private async makeDisplace(): Promise<void> {
    const w = this.host.target(), src = this.source();
    if (!w || !src) return;
    const meshOnly = $<HTMLInputElement>('relief-d-mesh-only').checked;
    const maps: MapBytes[] = [];
    if (!meshOnly) w.model.materials.forEach((m, material) => {
      for (const kind of ['normal', 'height', 'detailNormal'] as const) {
        const r = m.maps?.[kind];
        if (!r?.texture.bytes) continue;
        const { texture, ...rest } = r;
        maps.push({ material, kind, name: texture.name, bytes: texture.bytes!.slice(), ...rest });
      }
    });
    const settings = {
      targetVertices: Math.round(num('relief-d-vertices', 10, 3000, 300) * 1000), smooth: num('relief-d-smooth', 0, 1, 0.5),
      source: $<HTMLSelectElement>('relief-d-source').value as 'auto' | 'normal' | 'height', strength: meshOnly ? 0 : num('relief-d-strength', 0, 10, 1),
      depth: num('relief-d-depth', 0.01, 20, 0.5), detail: $<HTMLInputElement>('relief-d-detail').checked, thinParts: $<HTMLInputElement>('relief-d-thin').checked,
      simplifyTo: Math.round(num('relief-d-simplify', 0, 5000, 0) * 1000),
    };
    const evenOnly = !maps.length || settings.strength === 0;
    const out = await this.run(evenOnly ? 'Mesh' : 'Mesh and Displace', (p) => this.host.jobs.displace(src, maps, settings, p));
    if (out) this.showPending(out.model, evenOnly ? `Mesh evened out (${plural(out.vertices, 'vertex')})` : `Displaced by its maps (${plural(out.vertices, 'vertex')}, up to ${out.most.toFixed(2)} mm)`, out.notes);
  }

  private async makeSimplify(): Promise<void> {
    const src = this.source();
    if (!src) return;
    const target = Math.round(num('relief-simplify-to', 1, 5000, 100) * 1000);
    if (target >= src.mesh.triangles.length / 3) { this.host.status(`It has ${plural(src.mesh.triangles.length / 3, 'triangle')} already.`); return; }
    const out = await this.run('Simplifying', (p) => this.host.jobs.simplify(src, target, p));
    if (out) this.showPending(out, `Simplified to ${plural(out.mesh.triangles.length / 3, 'triangle')}`, ['Paint borders, UV seams and sharp edges are kept.']);
  }

  private async showThickness(): Promise<void> {
    if (this.thick.shown) { this.thick.clear(); $('relief-thickness-info').textContent = ''; $('relief-thickness-run').textContent = 'Show thickness'; return; }
    const w = this.host.target();
    if (!w) return;
    const mesh = { positions: w.model.mesh.positions.slice(), triangles: w.model.mesh.triangles.slice() };
    const t = await this.run('Measuring the walls', (p) => this.host.jobs.thickness(mesh, p));
    if (!t) return;
    const min = num('relief-min-wall', 0.1, 20, 1.2);
    // red under the least wall, amber to twice it, green beyond
    const colour = (_f: number, v: number): [number, number, number] => {
      const x = t[v];
      if (!(x > 0)) return [0.5, 0.5, 0.5];
      if (x < min) return [0.86, 0.12, 0.12];
      if (x < 2 * min) { const k = (x - min) / min; return [0.95 - 0.6 * k, 0.6 + 0.2 * k, 0.1]; }
      return [0.2, 0.7, 0.35];
    };
    this.thick.show(mesh.positions, mesh.triangles, colour, true);
    let thin = 0, least = Infinity;
    for (const x of t) if (x > 0) { least = Math.min(least, x); if (x < min) thin++; }
    $('relief-thickness-info').textContent = `${thin ? `${plural(thin, 'vertex')} on walls thinner than ${min} mm (red); ` : `No wall is thinner than ${min} mm; `}the thinnest is ${Number.isFinite(least) ? least.toFixed(2) : '—'} mm.`;
    $('relief-thickness-run').textContent = 'Hide thickness';
  }

  private async makeLithophane(): Promise<void> {
    const pic = this.lithoPicture;
    if (!pic) return;
    let picture: Picture;
    try { picture = await this.host.jobs.decode(pic.name, pic.bytes); } catch (e) { this.host.status(`${pic.name} couldn't be read: ${(e as Error).message}`); return; }
    const settings = {
      width: num('relief-litho-width', 5, 500, 100), thinnest: num('relief-litho-thin', 0.2, 10, 0.8), thickest: num('relief-litho-thick', 0.3, 20, 3),
      border: num('relief-litho-border', 0, 30, 3), step: num('relief-litho-step', 0.05, 2, 0.25),
      shape: $<HTMLSelectElement>('relief-litho-shape').value as 'flat' | 'curved', arc: num('relief-litho-arc', 10, 359, 120), invert: $<HTMLInputElement>('relief-litho-invert').checked,
    };
    const out = await this.run('Making the lithophane', (p) => this.host.jobs.lithophane(picture, settings, p));
    if (!out) return;
    const coloured = $<HTMLInputElement>('relief-litho-colour').checked;
    const stem = pic.name.replace(/\.[^.]+$/, '');
    const model: ImportedModel = {
      name: `${stem} lithophane`, format: 'lithophane', mesh: out.mesh, uvs: out.uvs, vertexColours: null,
      faceMaterial: out.faceMaterial, faceGroup: new Uint32Array(out.faceMaterial.length),
      materials: [
        coloured ? { name: 'Picture', texture: { name: pic.name, path: '', bytes: pic.bytes } } : { name: 'Picture side', colour: [245, 245, 245] },
        { name: 'Back', colour: [245, 245, 245] },
      ],
      units: 'mm', notes: [`A lithophane of ${pic.name}: ${out.size.map((x) => x.toFixed(1)).join(' × ')} mm, ${settings.thinnest} to ${settings.thickest} mm thick. Print it in white, upright, with 100 % infill.`],
      printSize: true,
    };
    await this.host.openModel(model, `${stem} lithophane`);
    this.host.status(coloured ? 'The lithophane is open, the picture on its relief side: Colour → From textures paints it in your filaments for colour layers.' : 'The lithophane is open: save it as a 3MF or STL to print.');
  }
}
