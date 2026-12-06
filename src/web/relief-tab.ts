// The Remesh tab: real relief (core/relief/*, heavy work in the texture
// worker). On the edited (watertight) model: Colour-based texture, raised and
// sunk colours, with each stamp's own layer and border heights over them and
// inlays for sunk pockets; Bump mesh, a pattern (from patterns.ts or a
// picture) over the model or a colour, material or part of it. On the model
// shown, as opened or edited: Refine mesh (Dark STL's Mesh: adaptive
// subdivision or isotropic remeshing to a vertex count); Displace by each
// material's normal, height and detail normal maps (Dark STL's): its own, or
// others chosen per material from the model's listed textures or a file, or
// none, each material with a strength of its own; simplifying (QEM, keeping paint borders, UV seams and sharp edges); and,
// on Print Review, the wall thickness shown. Each result is shown first as a
// preview, then applied in place of the model shown (one step that Undo last,
// under Model steps on History, takes back). The settings stay in the tab's
// inputs, which a project keeps, so a relief can be made again from them.
// (Lithophanes, core/relief/lithophane.ts, have no UI for now.)

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { TextureJobs, MapBytes, MapOverride } from './texture-jobs.ts';
import { h, hex } from './prepare-image.ts';
import type { IconName } from './icons.ts';
import type { ImportedModel, ListedTexture } from '../core/model.ts';
import type { DisplaceSettings } from '../core/relief/displace.ts';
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
import { TexturedView, type MaterialLook } from './textured.ts';
import { applyBar } from './apply-bar.ts';
import './relief.css';
import { notify, notifyFailure } from './notices.ts';
import { lengthWords } from './units.ts';

import { watertightAction } from './watertight-action.ts';

export interface ReliefHost {
  selection(): Uint8Array | null;
  stage: Stage;
  jobs: TextureJobs;
  /** the model shown and its paint and stamps, and whether it is the edited (watertight) one; null when none is open */
  target(): { id: number; model: ImportedModel; paint: PaintModel | null; stamps: StampStack | null; watertight: boolean } | null;
  /** whether an edited model was made (shown or not) */
  hasWatertight(): boolean;
  showWatertight(): void;
  makeWatertight(): Promise<void>;
  palette(): RGB[];
  nameOf(i: number): string;
  /** puts a made model in place of the one shown (one step of History); returns the new model's id */
  replace(m: FinishedModel, what: string): number;
  /** an Undo for a notice: takes back the step just made while it is still the last one */
  undoNext(): () => void;
  /**
   * lists a picture chosen from a file with the model shown (and the other
   * one, edited or original), so a project keeps it as it keeps the model's
   * own listed textures; returns the name it is listed by (one of its own)
   */
  addTexture(t: ListedTexture): string;
  /** hides the model while a preview is shown in its place */
  hideModel(hidden: boolean): void;
  /** how the model is shown now (the bar under the view), which a preview follows, and each material's look when textured */
  look(): PreviewLook;
  status(text: string): void;
  progress(text: string | null, fraction?: number, cancel?: () => void): void;
}

type MapKind = MapBytes['kind'];
const KINDS: readonly MapKind[] = ['normal', 'height', 'detailNormal'];
const KIND_NAME: Record<MapKind, string> = { normal: 'Normal', height: 'Height', detailNormal: 'Detail normal' };
type Method = DisplaceSettings['method'];
const METHOD_NAME: Record<Method, string> = { subdivide: 'adaptive subdivision', isotropic: 'isotropic' };

/**
 * A material's choices for Displace: its strength on top of the overall one
 * (1 when not given), and per kind of map one of the model's listed textures
 * by name in place of its own, or null for none (its own when not given).
 */
export interface MaterialChoice { strength?: number; maps?: Partial<Record<MapKind, string | null>> }

/** What the tab keeps in a project beside its inputs: the colours' heights and the materials' choices for Displace. */
export interface ReliefState { colours: (ColourHeight | null)[]; materials?: (MaterialChoice | null)[] }

/** The look chosen under the view: Painted, Textured, Untextured or Vertex colours, and the materials' looks for Textured. */
export interface PreviewLook { kind: 'painted' | 'textured' | 'untextured' | 'vertex'; materials: MaterialLook[] }

/** Displace's Show on the model (displace-view.ts), told when Displace changes. */
export interface DisplaceViewHooks {
  /** the small eye on material `i`'s row */
  rowEye(i: number, name: string): HTMLElement;
  /** Displace changed, or a preview came or went (`pending`) */
  changed(pending: boolean): void;
  off(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string, lo: number, hi: number, d: number) => { const v = Number($<HTMLInputElement>(id).value); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const plural = (n: number, w: string) => `${n.toLocaleString('en')} ${n === 1 ? w : w === 'vertex' ? 'vertices' : `${w}s`}`;
/** How far new vertices bend onto the curve the shading describes with Round off curved surfaces ticked (Dark STL's amount). */
export const ROUND_OFF = 0.5;
const refinedName = (method: Method, n: number) => `Refined mesh (${METHOD_NAME[method]}, ${plural(n, 'vertex')})`;

/** Small pictures of maps for the materials' rows, made once per picture (a file the browser can't show, DDS or TGA, has none unless read for it). */
const thumbs = new WeakMap<Uint8Array, Promise<string | null>>();
function thumbOf(bytes: Uint8Array): Promise<string | null> {
  let p = thumbs.get(bytes);
  if (!p) {
    p = (async () => {
      try {
        const bmp = await createImageBitmap(new Blob([bytes.slice().buffer]));
        const c = document.createElement('canvas');
        c.width = c.height = 56;
        c.getContext('2d')!.drawImage(bmp, 0, 0, 56, 56);
        bmp.close();
        return c.toDataURL();
      } catch { return null; }
    })();
    thumbs.set(bytes, p);
  }
  return p;
}
/** A small picture made from a picture read already. */
function thumbFrom(bytes: Uint8Array, pic: Picture): void {
  const full = document.createElement('canvas');
  full.width = pic.width; full.height = pic.height;
  const data = new Uint8ClampedArray(pic.data.length); data.set(pic.data);
  for (let k = 3; k < data.length; k += 4) data[k] = 255;
  full.getContext('2d')!.putImageData(new ImageData(data, pic.width, pic.height), 0, 0);
  const c = document.createElement('canvas');
  c.width = c.height = 56;
  c.getContext('2d')!.drawImage(full, 0, 0, 56, 56);
  thumbs.set(bytes, Promise.resolve(c.toDataURL()));
}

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
  /** Shown or hidden for a moment (Original | Preview), kept as it is. */
  setVisible(on: boolean): void {
    if (!this.object || this.object.visible === on) return;
    this.object.visible = on;
    this.stage.render();
  }
}

const srgb = (c: RGB): [number, number, number] => [(c[0] / 255) ** 2.2, (c[1] / 255) ** 2.2, (c[2] / 255) ** 2.2];
/** the bare shape's grey, as Untextured shows the model */
const BARE: RGB = [205, 205, 205];

/** What each button of the tab is called in a message beside it. */
const RUN_NAME: Record<string, string> = {
  'relief-refine-run': 'Refine mesh', 'relief-displace-run': 'Displace', 'relief-simplify-run': 'Simplify',
  'relief-colours-run': 'Colour-based texture', 'relief-texture-run': 'Bump mesh', 'relief-thickness-run': 'Show thickness',
};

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
  /** per material: its choices for Displace */
  private choices: (MaterialChoice | null)[] = [];
  /** the material and kind of map a picture from a file is being chosen for */
  private fileFor: { material: number; kind: MapKind } | null = null;
  private preview: Drawn;
  /** the preview in the model's textures or vertex colours, when the look under the view asks for them */
  private previewTextured: TexturedView | null = null;
  /** Original chosen under the view while a preview is up: the model shown as it is */
  private comparing = false;
  /** how the preview is drawn now ('' for not drawn) */
  private drawnAs = '';
  private thick: Drawn;
  private pending: { model: FinishedModel; what: string; inlays?: InlayPart[] } | null = null;
  private inlaysOf = new Map<number, InlayPart[]>();
  private patternPicture: { name: string; grid: Grid } | null = null;
  private active = false;
  /** Print Review is shown, where the wall thickness is */
  private thicknessShown = false;
  /** Displace's Show on the model, set by main.ts */
  displaceView: DisplaceViewHooks | null = null;

  constructor(private host: ReliefHost) {
    this.preview = new Drawn(host.stage, 'relief-preview');
    this.thick = new Drawn(host.stage, 'relief-thickness');
    const pat = $<HTMLSelectElement>('relief-pattern');
    pat.replaceChildren(...PATTERNS.map((p) => h('option', { value: p.id }, p.name)), h('option', { value: 'picture' }, 'A picture…'));
    pat.addEventListener('change', () => this.render());
    $('relief-pattern-file').addEventListener('change', (e) => void this.readPattern((e.target as HTMLInputElement).files?.[0] ?? null));
    $('relief-area').addEventListener('change', () => this.render());
    for (const id of ['relief-d-vertices', 'relief-d-method', 'relief-d-source']) $(id).addEventListener('change', () => this.render());
    $('relief-d-map-file').addEventListener('change', (e) => { const input = e.target as HTMLInputElement; void this.readMapFile(input.files?.[0] ?? null); input.value = ''; });
    for (const id of ['relief-go-finish', 'relief-bump-finish']) {
      $(id).onclick = () => void watertightAction(host.hasWatertight(), host).run();
    }
    // each tool's job runs, and its preview is applied or put away, on the Apply bar over the view (apply-bar.ts)
    const tool = (id: string, name: string, icon: IconName, make: () => Promise<void>) => { $(id).onclick = () => { applyBar.using(name, icon); void make(); }; };
    tool('relief-colours-run', 'Colour relief', 'relief', () => this.makeColours());
    tool('relief-texture-run', 'Bump', 'bump', () => this.makeTexture());
    tool('relief-refine-run', 'Refine', 'refine', () => this.makeRefine());
    tool('relief-displace-run', 'Displace', 'displace', () => this.makeDisplace());
    tool('relief-simplify-run', 'Simplify', 'simplify', () => this.makeSimplify());
    // the settings Displace shares with Refine, in step both ways (data-twin names Refine's)
    for (const copy of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#tab-relief [data-twin]')) {
      const main = $<HTMLInputElement | HTMLSelectElement>(copy.dataset.twin!);
      copy.addEventListener('change', () => {
        if (copy instanceof HTMLInputElement && copy.type === 'checkbox') (main as HTMLInputElement).checked = copy.checked; else main.value = copy.value;
        main.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    $('relief-thickness-run').onclick = () => void this.showThickness();
  }

  /** The tab is shown (`on`), or Print Review with the wall thickness (`thickness`). */
  setActive(on: boolean, thickness = false): void {
    this.active = on;
    this.thicknessShown = thickness;
    if (!thickness) { this.thick.clear(); $('relief-thickness-info').textContent = ''; $('relief-thickness-run').textContent = 'Show thickness'; }
    if (!on && this.pending) this.discard();
    if (!on) this.displaceView?.off();
    this.render();
  }

  /** The inlay parts made for the model `id` (for Split by colour). */
  inlays(id: number): InlayPart[] { return this.inlaysOf.get(id) ?? []; }
  /** The inlays a project kept for the model `id`. */
  setInlays(id: number, inlays: InlayPart[]): void { if (inlays.length) this.inlaysOf.set(id, inlays); else this.inlaysOf.delete(id); }

  getState(): ReliefState {
    return {
      colours: this.colours.map((c) => (c ? { ...c } : null)),
      materials: this.choices.map((c) => (c ? { ...c, ...(c.maps ? { maps: { ...c.maps } } : {}) } : null)),
    };
  }
  /** A project's state put back (after its inputs). */
  setState(s: Partial<ReliefState> | null | undefined): void {
    this.colours = Array.isArray(s?.colours) ? s!.colours.map((c) => (c && Number.isFinite(c.height) ? { height: c.height, ...(c.inlay ? { inlay: true } : {}) } : null)) : [];
    this.choices = Array.isArray(s?.materials) ? s!.materials.map((c) => {
      if (!c || typeof c !== 'object') return null;
      const out: MaterialChoice = {};
      if (typeof c.strength === 'number' && Number.isFinite(c.strength)) out.strength = Math.max(0, Math.min(20, c.strength));
      if (c.maps && typeof c.maps === 'object') {
        out.maps = {};
        for (const k of KINDS) if (k in c.maps && (typeof c.maps[k] === 'string' || c.maps[k] === null)) out.maps[k] = c.maps[k];
      }
      return out;
    }) : [];
    // Before Refine mesh was a section of its own, "Refine mesh only" (relief-d-mesh-only, kept so
    // a project keeps its inputs) made Displace refine the mesh alone; a project saved with it
    // ticked keeps doing that, as Displace's heights from Nothing (Dark STL's own name for it)
    const legacy = $<HTMLInputElement>('relief-d-mesh-only');
    if (legacy.checked) { legacy.checked = false; $<HTMLSelectElement>('relief-d-source').value = 'none'; }
    this.render();
  }
  /** A new model is open: what was made for the old one, and the choices for its materials, go. */
  reset(): void { this.displaceView?.off(); this.discard(); this.thick.clear(); this.inlaysOf.clear(); this.choices = []; this.render(); }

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
    const t = this.host.target(), w = t?.watertight ? t : null;
    $<HTMLButtonElement>('relief-thickness-run').disabled = !t;
    if (!this.active) return;
    const palette = this.host.palette();
    // only raised colours and texture relief need the watertight model
    $('relief-need').classList.toggle('hidden', !t || !!w);
    $('relief-texture-need').classList.toggle('hidden', !t || !!w);
    const action = watertightAction(this.host.hasWatertight(), this.host);
    for (const id of ['relief-go-finish', 'relief-bump-finish']) {
      const button = $<HTMLButtonElement>(id);
      button.textContent = action.label;
      button.disabled = this.host.jobs.busy;
    }
    for (const id of ['relief-colours-run', 'relief-texture-run']) $<HTMLButtonElement>(id).disabled = !w;
    // Refine mesh, Displace and Simplify work on the model shown, as opened or edited
    for (const id of ['relief-refine-run', 'relief-simplify-run']) $<HTMLButtonElement>(id).disabled = !t;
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
    $('relief-stamps-note').textContent = stamps ? `${plural(stamps, 'stamp')} with heights of ${stamps === 1 ? 'its' : 'their'} own (set in the stamp's panel): those win over the colours'.` : 'A stamp\'s layers and border can have heights of their own: choose the stamp on Paint.';
    // texture relief: where
    const area = $<HTMLSelectElement>('relief-area').value;
    const which = $<HTMLSelectElement>('relief-area-which');
    const prev = which.value;
    which.classList.toggle('hidden', area === 'all');
    if (w && area !== 'all') {
      const opts: [string, string][] = area === 'colour' ? palette.map((_, i) => [String(i), this.host.nameOf(i)])
        : area === 'material' ? w.model.materials.map((m, i) => [String(i), m.name])
          : [...new Set(Array.from(w.model.faceGroup))].sort((a, b) => a - b).map((g) => [String(g), w.model.groupNames?.[g] || `Part ${g + 1}`]);
      which.replaceChildren(...opts.map(([v, t]) => h('option', { value: v }, t)));
      if (opts.some(([v]) => v === prev)) which.value = prev;
    }
    $('relief-pattern-file-row').classList.toggle('hidden', $<HTMLSelectElement>('relief-pattern').value !== 'picture');
    this.renderRefine(t?.model ?? null);
    this.renderDisplace(t?.model ?? null, !!w);
    this.displaceView?.changed(!!this.pending);
    // Displace's copies of Refine's settings, as Refine's are (a project puts back Refine's)
    for (const copy of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#tab-relief [data-twin]')) {
      const main = $<HTMLInputElement | HTMLSelectElement>(copy.dataset.twin!);
      if (copy instanceof HTMLInputElement && copy.type === 'checkbox') copy.checked = (main as HTMLInputElement).checked;
      else if (document.activeElement !== copy) copy.value = main.value;
    }
  }

  /** `button`: the one pressed, beside which a failure is shown. */
  private async run<T>(what: string, button: string, job: (progress: (f: number, t: string) => void) => Promise<T>): Promise<T | null> {
    if (this.host.jobs.busy) { this.host.status('Wait for the work going on to finish (or stop it).'); return null; }
    this.displaceView?.off();
    this.discard();
    this.thick.clear();
    this.clearOutcomes();
    const t0 = performance.now();
    this.host.progress(`${what}…`, 0.01, () => this.host.jobs.cancel());
    await frame();
    try {
      const out = await job((f, t) => this.host.progress(t, Math.max(0.01, Math.min(0.99, f))));
      this.host.status(`${what}: done in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
      return out;
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      if (msg === 'Stopped') this.host.status(`${what}: stopped.`);
      else {
        this.failed(button, msg);
        notifyFailure(`${RUN_NAME[button] ?? what} stopped.`, e, { text: "It couldn't be finished on this model, so nothing was changed.", log: `${what} failed: ${msg}` });
      }
      return null;
    } finally {
      this.host.progress(null);
    }
  }

  /** The message box under a button's row (made the first time). */
  private outcome(button: string): HTMLElement {
    const id = `${button}-outcome`;
    let box = document.getElementById(id);
    if (!box) {
      // kept with the button's row, at the panel's foot too (rail.ts)
      box = h('div', { id, class: 'relief-outcome', 'aria-live': 'polite', 'data-foot-note': '' });
      $(button).closest('.actions')!.after(box);
    }
    return box;
  }

  /** A failure in red under the button pressed, in plain words, the message itself under Details. */
  private failed(button: string, message: string): void {
    const name = RUN_NAME[button] ?? 'It';
    const box = this.outcome(button);
    box.className = 'relief-outcome fail';
    box.setAttribute('role', 'alert');
    box.replaceChildren(
      h('p', null, `${name} stopped: it couldn't be finished on this model, so nothing was changed.`),
      h('details', null, h('summary', null, 'Details'), h('code', null, message)));
  }

  /** A word under the button pressed that isn't a failure (Displace moved nothing, say). */
  private note(button: string, text: string): void {
    const box = this.outcome(button);
    box.className = 'relief-outcome note';
    box.removeAttribute('role');
    box.replaceChildren(h('p', null, text));
  }

  private clearOutcomes(): void {
    for (const el of document.querySelectorAll<HTMLElement>('#tab-relief .relief-outcome, #panel-foot .relief-outcome')) { el.className = 'relief-outcome'; el.removeAttribute('role'); el.replaceChildren(); }
  }

  /** Shows a result in place of the model until it is applied or discarded. */
  private showPending(model: FinishedModel, what: string, notes: string[], inlays?: InlayPart[]): void {
    this.host.hideModel(true);
    this.pending = { model, what, inlays };
    this.comparing = false;
    this.drawnAs = '';
    this.drawPending();
    const n = model.mesh.triangles.length / 3;
    applyBar.show({
      apply: () => this.apply(),
      cancel: () => { this.discard(); this.clearOutcomes(); this.host.status('The preview is gone; the model is as it was.'); },
      // Original | Preview under the view: the model as it is, or the preview
      compare: (before) => { this.comparing = before; this.showPreview(); },
    }, `${what}: ${plural(n, 'triangle')}${inlays?.length ? `, ${plural(inlays.length, 'inlay')}` : ''}.`, notes);
    this.render();
  }

  /**
   * Draws the preview as the look under the view asks, as the model would be
   * drawn: Untextured bare grey, Painted in the paint, Textured in the
   * textures and Vertex colours in its vertex colours (when it kept its UVs or
   * colours; in the paint otherwise).
   */
  private drawPending(): void {
    const p = this.pending;
    if (!p) return;
    const look = this.host.look(), m = p.model;
    const as = look.kind === 'untextured' ? 'bare'
      : look.kind === 'textured' && m.uvs ? 'textured'
        : look.kind === 'vertex' && m.vertexColours ? 'vertex' : 'paint';
    if (as === this.drawnAs) return;
    this.dropTextured();
    this.preview.clear();
    this.drawnAs = as;
    if (as === 'textured' || as === 'vertex') {
      const materials = this.host.target()?.model.materials ?? [];
      // drawn as the model shown is: the same materials, their textures laid on by the UVs the preview kept
      const shape = { mesh: m.mesh, uvs: m.uvs, vertexColours: m.vertexColours, faceMaterial: m.faceMaterial, materials: materials.length ? materials : [{ name: '' }] } as unknown as ImportedModel;
      const looks: MaterialLook[] = as === 'vertex' ? shape.materials.map(() => ({ vertex: true })) : look.materials;
      this.previewTextured = new TexturedView(shape, looks);
      this.previewTextured.object.name = 'relief-preview';
      this.host.stage.extras.add(this.previewTextured.object);
      this.showPreview();
      return;
    }
    const palette = this.host.palette();
    const grey = srgb(BARE);
    const pc = as === 'paint' ? m.paint?.colour : null;
    this.preview.show(m.mesh.positions, m.mesh.triangles, (f) => (pc ? srgb(palette[pc[f]] ?? palette[0]) : grey));
    this.showPreview();
  }

  /** The preview shown in place of the model, or the model as it is while Original is chosen under the view. */
  private showPreview(): void {
    this.preview.setVisible(!this.comparing);
    if (this.previewTextured) this.previewTextured.object.visible = !this.comparing;
    this.host.hideModel(!this.comparing);
    this.host.stage.render();
  }

  private dropTextured(): void {
    if (!this.previewTextured) return;
    this.host.stage.extras.remove(this.previewTextured.object);
    this.previewTextured.dispose();
    this.previewTextured = null;
    this.host.stage.render();
  }

  /** The look under the view changed: the preview, if one is up, follows it. */
  restyle(): void { this.drawPending(); }

  /** The mesh of the preview shown in place of the model (Wireframe and Overhangs draw over it), or null. */
  previewMesh(): FinishedModel['mesh'] | null { return this.pending?.model.mesh ?? null; }

  private apply(): void {
    const p = this.pending;
    if (!p) return;
    this.discard();
    this.clearOutcomes();
    const id = this.host.replace(p.model, p.what);
    if (p.inlays?.length) this.inlaysOf.set(id, p.inlays);
    // Undo on the notice takes this step back while it is still the last one
    const undo = this.host.undoNext();
    notify(`${p.what} applied.`, {
      text: p.inlays?.length ? `${plural(p.inlays.length, 'inlay')} go into Split by colour.` : undefined,
      log: `${p.what} applied${p.inlays?.length ? `; ${plural(p.inlays.length, 'inlay')} go into Split by colour` : ''}. Ctrl+Z or Undo takes it back.`,
      undo: () => { undo(); this.render(); },
    });
    this.render();
  }

  discard(): void {
    if (!this.pending && !this.preview.shown && !this.previewTextured) return;
    this.preview.clear();
    this.dropTextured();
    this.drawnAs = '';
    this.pending = null;
    this.host.hideModel(false);
    applyBar.hide();
    this.displaceView?.changed(false);
  }

  // ---------- the steps ----------

  private async makeColours(): Promise<void> {
    const w = this.watertight(), src = this.source();
    if (!w || !src) return;
    if (!w.paint) { notify('Paint the model first.', { tone: 'warn', text: 'Colour relief raises and sinks the model by its colours.', go: { name: 'Paint', tab: 'paint' }, log: 'Paint the model first: the relief follows its colours.' }); return; }
    const baked = w.paint.baked();
    const { cls, classes, byStamps } = reliefClasses({ baked, painted: w.paint.mesh, colours: this.colours, stamps: w.stamps, stampInlays: $<HTMLInputElement>('relief-stamp-inlays').checked });
    if (!classes.length || !cls.some((c) => c >= 0)) { this.host.status('Give a colour (or a stamp\'s layer) a height first: + raises it, − sinks it.'); return; }
    const straighten = $<HTMLInputElement>('relief-straighten').checked ? 3 : 0;
    const clearance = num('relief-clearance', 0, 2, 0.15);
    const original: FinishSource = { ...src, paint: null };
    const out = await this.run('Raising and sinking the colours', 'relief-colours-run', (p) => this.host.jobs.reliefColours(original, { mesh: { positions: baked.mesh.positions, triangles: baked.mesh.triangles }, source: Uint32Array.from(baked.source), colour: Uint8Array.from(baked.faceMaterial), cls }, classes, clearance, straighten, p));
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
    const selection = this.host.selection()?.slice();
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
    if (selection) {
      area = area ? area.map((on, f) => on && selection[f]) : selection;
      if (!area.includes(1)) { this.host.status('Select faces in the chosen area.'); return; }
    }
    const settings = {
      selection: selection ? area! : undefined,
      scale: num('relief-scale', 0.2, 500, 5), depth: num('relief-depth', 0.02, 20, 0.4), angle: num('relief-angle', -360, 360, 0),
      projection: $<HTMLSelectElement>('relief-projection').value as Projection, axis: $<HTMLSelectElement>('relief-axis').value as 'x' | 'y' | 'z',
      direction: $<HTMLSelectElement>('relief-direction').value as 'out' | 'in', blend: num('relief-blend', 0, 50, 1),
      targetVertices: Math.round(num('relief-vertices', 10, 3000, 400) * 1000), thinParts: $<HTMLInputElement>('relief-thin').checked,
      simplifyTo: Math.round(num('relief-texture-simplify', 0, 5000, 0) * 1000),
    };
    const name = $<HTMLSelectElement>('relief-pattern').selectedOptions[0]?.textContent ?? 'Pattern';
    const out = await this.run(`Bump mesh (${name.toLowerCase()})`, 'relief-texture-run', (p) => this.host.jobs.textureRelief(src, pattern, area, settings, p));
    if (out) this.showPending(out.model, `Bump mesh: ${name.toLowerCase()}, ${lengthWords(settings.scale)}, ${lengthWords(settings.depth, settings.depth, 2)} deep`, out.notes);
  }

  // ---------- Refine mesh and Displace ----------

  /** Refine mesh's settings: the vertex count, the method and how far it rounds off curved surfaces. */
  private refineSettings(): { targetVertices: number; method: Method; smooth: number } {
    return {
      targetVertices: Math.round(num('relief-d-vertices', 1, 3000, 300) * 1000),
      method: $<HTMLSelectElement>('relief-d-method').value === 'isotropic' ? 'isotropic' : 'subdivide',
      smooth: $<HTMLInputElement>('relief-d-round').checked ? ROUND_OFF : 0,
    };
  }

  /**
   * How Displace gets a fine enough mesh: refined first with Refine mesh's
   * settings, unless the model has about that many vertices already (it was
   * refined to it, say): then it is displaced as it is.
   */
  private refinePlan(model: ImportedModel): { keep: boolean; vertices: number; settings: { targetVertices: number; method: Method; smooth: number } } {
    const vertices = model.mesh.positions.length / 3, r = this.refineSettings();
    const keep = Math.abs(vertices - r.targetVertices) <= 0.1 * r.targetVertices;
    return { keep, vertices, settings: keep ? { targetVertices: vertices, method: 'subdivide', smooth: r.smooth } : r };
  }

  private renderRefine(model: ImportedModel | null): void {
    const r = this.refineSettings();
    const n = model ? model.mesh.positions.length / 3 : 0;
    $('relief-refine-why').textContent = !model ? 'Open a model first.'
      : r.method === 'subdivide' && r.targetVertices <= n ? `Adaptive subdivision only adds vertices: to go below the model's ${n.toLocaleString('en')}, choose isotropic remeshing.`
        : `It has ${plural(n, 'vertex')} now.`;
  }

  /** The textures the model shown lists (docs/INTERCHANGE.md §4.5, and pictures chosen here), those that were found. */
  private listed(model: ImportedModel): ListedTexture[] { return (model.textures ?? []).filter((t) => t.texture.bytes); }

  /** The map of `kind` material `i` is displaced by: its own, one chosen in its place, or none. */
  private mapOf(model: ImportedModel, i: number, kind: MapKind): { name: string; bytes: Uint8Array; listed?: ListedTexture } | null {
    const c = this.choices[i]?.maps;
    if (c && kind in c) {
      const v = c[kind];
      if (v === null) return null;
      const t = this.listed(model).find((x) => x.texture.name === v);
      if (t) return { name: t.texture.name, bytes: t.texture.bytes!, listed: t };
      // a texture the model doesn't list (any more): its own
    }
    const own = model.materials[i]?.maps?.[kind];
    return own?.texture.bytes ? { name: own.texture.name, bytes: own.texture.bytes } : null;
  }

  /** Whether material `i` has a normal or height map to displace by now. */
  private hasMap(model: ImportedModel, i: number): boolean { return !!(this.mapOf(model, i, 'normal') || this.mapOf(model, i, 'height')); }

  private setChoice(i: number, change: (c: MaterialChoice) => void): void {
    while (this.choices.length <= i) this.choices.push(null);
    const c: MaterialChoice = { ...(this.choices[i] ?? {}) };
    c.maps = { ...(c.maps ?? {}) };
    change(c);
    if (!Object.keys(c.maps).length) delete c.maps;
    this.choices[i] = c;
    this.render();
  }

  /** Material `i`'s map of `kind`: a listed texture by name, null for none, undefined for its own. */
  private setMap(i: number, kind: MapKind, v: string | null | undefined): void {
    this.setChoice(i, (c) => { if (v === undefined) delete c.maps![kind]; else c.maps![kind] = v; });
  }

  private async readMapFile(f: File | null): Promise<void> {
    const to = this.fileFor;
    this.fileFor = null;
    const t = this.host.target();
    if (!f || !to || !t) return;
    if (this.host.jobs.busy) { this.host.status('Wait for the work going on to finish (or stop it).'); return; }
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const pic = await this.host.jobs.decode(f.name, bytes);
      // listed with the model, so a project keeps it; `path` says it came from a file, not from the model's own
      const name = this.host.addTexture({ texture: { name: f.name, path: f.name, bytes }, role: to.kind });
      thumbFrom(bytes, pic);
      this.setMap(to.material, to.kind, name);
      this.host.status(`${name} is the ${KIND_NAME[to.kind].toLowerCase()} map of ${t.model.materials[to.material]?.name ?? 'the material'} now.`);
    } catch (e) { this.host.status(`${f.name} couldn't be read: ${(e as Error).message}`); }
  }

  /** A material's row of a kind of map: what is used (its name and a small picture), and a choice of another. */
  private mapRow(model: ImportedModel, listed: ListedTexture[], i: number, kind: MapKind): HTMLElement {
    const m = model.materials[i];
    const own = m.maps?.[kind]?.texture.bytes ? m.maps[kind]!.texture : null;
    const used = this.mapOf(model, i, kind);
    const value = used?.listed ? `t:${used.listed.texture.name}` : used ? 'own' : 'none';
    // the listed textures of this kind first, then the others (not the material's own picture again)
    const offer = listed.filter((x) => x.texture.bytes !== own?.bytes);
    const option = (x: ListedTexture) => h('option', { value: `t:${x.texture.name}` }, x.texture.name);
    const match = offer.filter((x) => x.role === kind), others = offer.filter((x) => x.role !== kind);
    const select = h('select', { id: `relief-d-map-${i}-${kind}`, 'data-material': String(i), 'data-kind': kind, 'aria-label': `${KIND_NAME[kind]} map of ${m.name}`, title: `The ${KIND_NAME[kind].toLowerCase()} map ${m.name} is displaced by: its own, another of the model's pictures, one from a file, or none` },
      own ? h('option', { value: 'own' }, `${own.name} (its own)`) : null,
      h('option', { value: 'none' }, 'None'),
      ...match.map(option),
      others.length ? h('optgroup', { label: 'Other pictures' }, ...others.map(option)) : null,
      h('option', { value: 'file' }, 'From a file…'));
    select.value = value;
    select.addEventListener('change', () => {
      const v = select.value;
      if (v === 'file') { select.value = value; this.fileFor = { material: i, kind }; $<HTMLInputElement>('relief-d-map-file').click(); return; }
      this.setMap(i, kind, v === 'own' ? undefined : v === 'none' ? (own ? null : undefined) : v.slice(2));
    });
    const thumb = h('span', { class: 'relief-thumb', 'aria-hidden': 'true' }, used ? '' : '–');
    if (used) void thumbOf(used.bytes).then((url) => { if (url) thumb.replaceChildren(h('img', { src: url, alt: '' })); else thumb.textContent = used.name.split('.').pop()?.slice(0, 4) ?? ''; });
    return h('div', { class: 'relief-map' }, h('span', null, KIND_NAME[kind]), thumb, select);
  }

  /** Displace's rows, one per material, its maps and strength. */
  private renderMaterials(model: ImportedModel | null): void {
    const box = $('relief-d-materials');
    if (!model) { box.replaceChildren(); return; }
    const listed = this.listed(model);
    box.replaceChildren(...model.materials.map((m, i) => {
      const strength = h('input', { type: 'number', id: `relief-d-mat-strength-${i}`, min: '0', max: '20', step: '0.25', value: String(this.choices[i]?.strength ?? 1), 'aria-label': `Strength for ${m.name}`, title: `${m.name}'s strength, on top of the overall strength: 1 as it is, 0 leaves it flat` });
      strength.addEventListener('change', () => {
        const v = Number(strength.value);
        this.setChoice(i, (c) => { if (Number.isFinite(v) && v !== 1) c.strength = Math.max(0, Math.min(20, v)); else delete c.strength; });
      });
      return h('div', { class: 'relief-mat', 'data-material': String(i) },
        h('div', { class: 'relief-mat-head' }, h('b', { title: m.name }, m.name), this.displaceView?.rowEye(i, m.name) ?? null, h('span', { class: 'val' }, h('span', { class: 'unit' }, 'Strength'), strength, h('span', { class: 'unit' }, '×'))),
        ...KINDS.map((kind) => this.mapRow(model, listed, i, kind)));
    }));
  }

  private renderDisplace(model: ImportedModel | null, watertight: boolean): void {
    this.renderMaterials(model);
    const source = $<HTMLSelectElement>('relief-d-source').value;
    const none = source === 'none' || $<HTMLInputElement>('relief-d-mesh-only').checked;
    const mapped = model ? model.materials.map((m, i) => ({ m, i })).filter(({ i }) => this.hasMap(model, i)) : [];
    const kinds = (i: number) => KINDS.filter((k) => this.mapOf(model!, i, k)).map((k) => KIND_NAME[k].toLowerCase());
    $('relief-maps').textContent = mapped.length ? mapped.map(({ m, i }) => `${m.name}: ${kinds(i).join(', ')} map`).join('; ') + '.' : '';
    const ownMaps = !!model?.materials.some((m) => m.maps?.normal?.texture.bytes || m.maps?.height?.texture.bytes);
    const noUvs = !!model && !model.uvs;
    $<HTMLButtonElement>('relief-displace-run').disabled = !model || (!none && (!mapped.length || noUvs));
    $('relief-displace-why').textContent = !model ? 'Open a model first.'
      : none ? 'Heights from Nothing: Displace only refines the mesh, as Refine mesh does.'
        : noUvs ? 'This model has no UVs, so no map can be laid on it. Refine mesh still works.'
          : !mapped.length ? (ownMaps ? 'No material has a normal or height map now: choose one above, or its own.'
            : 'This model has no normal or height maps. Open a GLB exported from Dark STL (Export for Model Workshop), or choose a picture as a material\'s normal or height map above.')
            : watertight ? '' : 'On the model as opened (no Make watertight needed).';
    // whether it is refined first
    let first = '';
    if (model) {
      const p = this.refinePlan(model), r = this.refineSettings();
      first = p.keep ? `It has ${plural(p.vertices, 'vertex')}, about Refine mesh's count: it is ${none ? 'kept' : 'displaced'} as it is.`
        : r.method === 'subdivide' && r.targetVertices <= p.vertices ? `It has ${plural(p.vertices, 'vertex')}, more than Refine mesh's count: adaptive subdivision keeps its mesh as it is${none ? '' : ', then it is displaced'}.`
          : `It is refined first with Refine mesh's settings (${plural(r.targetVertices, 'vertex')}, ${r.method === 'isotropic' ? 'isotropic remeshing' : 'adaptive subdivision'})${none ? '' : ', then displaced'}.`;
    }
    $('relief-displace-refine').textContent = first;
  }

  private async makeRefine(): Promise<void> {
    const src = this.source();
    if (!src) return;
    const r = this.refineSettings();
    const out = await this.run(`Refine mesh (${r.method === 'isotropic' ? 'isotropic remeshing' : 'adaptive subdivision'})`, 'relief-refine-run', (p) => this.host.jobs.displace(src, [], { ...r, source: 'none', selection: this.host.selection()?.slice(), countSelected: true }, p));
    if (out) this.showPending(out.model, refinedName(r.method, out.vertices), out.notes);
  }

  /** The maps the job reads (each material's own) and those chosen in their place or taken away (its `overrides`); `copy`: their bytes copied, to send away. */
  private jobMaps(model: ImportedModel, copy = true): { maps: MapBytes[]; overrides: MapOverride[] } {
    const maps: MapBytes[] = [], overrides: MapOverride[] = [];
    model.materials.forEach((m, material) => {
      for (const kind of KINDS) {
        const r = m.maps?.[kind];
        const ownBytes = r?.texture.bytes;
        if (r && ownBytes) {
          const { texture, ...rest } = r;
          maps.push({ material, kind, name: texture.name, bytes: copy ? ownBytes.slice() : ownBytes, ...rest });
        }
        const c = this.choices[material]?.maps;
        if (!c || !(kind in c)) continue;
        const used = this.mapOf(model, material, kind);
        if (!used) { overrides.push({ material, kind, map: null }); continue; }
        if (!used.listed) continue;
        // laid on as the material's own map of that kind is (its repeat, offset, depth...), if it has one
        const own = (r ?? {}) as Partial<Omit<MapBytes, 'material' | 'kind' | 'name' | 'bytes'>>;
        const place = { repeat: own.repeat, offset: own.offset, scale: own.scale, midLevel: own.midLevel, depth: own.depth, strength: own.strength };
        for (const k of Object.keys(place) as (keyof typeof place)[]) if (place[k] === undefined) delete place[k];
        // a normal map the model's file lists as one is in the interchange's convention (OpenGL, docs/INTERCHANGE.md §4.5); a picture from a file may be either
        const stated = kind !== 'height' && !used.listed.texture.path && (used.listed.role === 'normal' || used.listed.role === 'detailNormal');
        overrides.push({ material, kind, map: { ...place, name: used.name, bytes: copy ? used.bytes.slice() : used.bytes, ...(stated ? { green: 'opengl' as const } : {}) } });
      }
    });
    return { maps, overrides };
  }

  /** Displace's settings as the inputs and each material's strength give them (Refine mesh's left out). */
  private displaceSettings(): Partial<DisplaceSettings> {
    const sourceOf = $<HTMLSelectElement>('relief-d-source').value as DisplaceSettings['source'];
    const none = sourceOf === 'none' || $<HTMLInputElement>('relief-d-mesh-only').checked;
    const materialStrength: Record<number, number> = {};
    this.choices.forEach((c, i) => { if (c?.strength !== undefined && c.strength !== 1) materialStrength[i] = c.strength; });
    const green = $<HTMLSelectElement>('relief-d-green').value;
    return {
      source: none ? 'none' : sourceOf, strength: num('relief-d-strength', 0, 10, 1), materialStrength,
      green: green === 'opengl' || green === 'directx' ? green : 'auto',
      depth: num('relief-d-depth', 0.01, 20, 0.5),
      detail: $<HTMLInputElement>('relief-d-detail').checked, detailStrength: num('relief-d-detail-strength', 0, 20, 1),
      detailFraction: num('relief-d-detail-fraction', 0, 0.5, 1 / 16), edgeKeeping: num('relief-d-edge-keeping', 0, 1, 0),
      prefilter: $<HTMLInputElement>('relief-d-prefilter').checked,
      thinParts: $<HTMLInputElement>('relief-d-thin').checked, thinRoom: num('relief-d-thin-room', 5, 100, 80) / 100,
      maxDisplacement: num('relief-d-max', 0, 100, 0),
      simplifyTo: Math.round(num('relief-d-simplify', 0, 5000, 0) * 1000),
      materialNames: this.host.target()?.model.materials.map((m) => m.name),
    };
  }

  /** What Displace would use on the model shown now (the maps' bytes as they are, not copied), for Show on the model. */
  displaceInputs(): { maps: MapBytes[]; overrides: MapOverride[]; settings: Partial<DisplaceSettings> } | null {
    const w = this.host.target();
    if (!w) return null;
    const settings = this.displaceSettings();
    return { ...(settings.source === 'none' ? { maps: [], overrides: [] } : this.jobMaps(w.model, false)), settings };
  }

  private async makeDisplace(): Promise<void> {
    const w = this.host.target(), src = this.source();
    if (!w || !src) return;
    const plan = this.refinePlan(w.model);
    const settings: Partial<DisplaceSettings> = { ...plan.settings, ...this.displaceSettings(), selection: this.host.selection()?.slice() };
    const none = settings.source === 'none';
    const { maps, overrides } = none ? { maps: [], overrides: [] } : this.jobMaps(w.model);
    const out = await this.run(none ? 'Refine mesh' : plan.keep ? 'Displace' : 'Refine mesh and Displace', 'relief-displace-run', (p) => this.host.jobs.displace(src, maps, settings, p, overrides));
    if (!out) return;
    // displaced as it is: no word of the mesh kept as it is
    const notes = plan.keep ? out.notes.filter((x) => !/so its mesh is kept as it is/.test(x)) : out.notes;
    const what = out.most > 0 ? `Displaced by its maps (${plural(out.vertices, 'vertex')}, up to ${lengthWords(out.most, out.most.toFixed(2), 2)})`
      : plan.keep ? `Displaced by its maps (${plural(out.vertices, 'vertex')}, nothing moved)` : refinedName(plan.settings.method, out.vertices);
    this.showPending(out.model, what, notes);
    if (!none && !(out.most > 0)) this.note('relief-displace-run', plan.keep
      ? 'Displace finished, but nothing moved: the maps give this model no relief. Check each material\'s maps and strength above.'
      : 'Displace finished, but nothing moved: the mesh was only refined. Check each material\'s maps and strength above.');
  }

  private async makeSimplify(): Promise<void> {
    const src = this.source();
    if (!src) return;
    const target = Math.round(num('relief-simplify-to', 1, 5000, 100) * 1000);
    const selection = this.host.selection()?.slice();
    const faces = selection?.reduce((a, b) => a + b, 0) ?? src.mesh.triangles.length / 3;
    if (target >= faces) { this.host.status(`${selection ? 'The selection' : 'It'} has ${plural(faces, 'triangle')} already.`); return; }
    const out = await this.run('Simplifying', 'relief-simplify-run', (p) => this.host.jobs.simplify(src, target, p, selection));
    if (out) this.showPending(out, `Simplified to ${plural(out.mesh.triangles.length / 3, 'triangle')}`, ['Paint borders, UV seams and sharp edges are kept.']);
  }

  private async showThickness(): Promise<void> {
    if (this.thick.shown) { this.thick.clear(); $('relief-thickness-info').textContent = ''; $('relief-thickness-run').textContent = 'Show thickness'; return; }
    const w = this.host.target();
    if (!w) return;
    const mesh = { positions: w.model.mesh.positions.slice(), triangles: w.model.mesh.triangles.slice() };
    const t = await this.run('Measuring the walls', 'relief-thickness-run', (p) => this.host.jobs.thickness(mesh, p));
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
    $('relief-thickness-info').textContent = `${thin ? `${plural(thin, 'vertex')} on walls thinner than ${lengthWords(min, min, 2)} (red); ` : `No wall is thinner than ${lengthWords(min, min, 2)}; `}the thinnest is ${Number.isFinite(least) ? lengthWords(least, least.toFixed(2), 2) : 'not known'}.`;
    $('relief-thickness-run').textContent = 'Hide thickness';
  }
}
