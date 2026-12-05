// Remesh, Displace: Show on the model. While it is on, the model is drawn
// with what Displace will use, in place of its own look:
// - Maps: each material's normal or height map (the one Heights from picks)
//   on its part of the model through the UVs, as the file looks;
// - Relief: the movement those maps work out to (core/relief/relief-view.ts,
//   with Heights from, Strength, each material's strength, a height map's
//   depth, the detail normal maps and Most displacement): light is pushed
//   out, dark pushed in, mid grey does not move.
// Materials with no map are hatched: they stay as they are. Each material's
// row in Displace has a small eye to show that material's map alone. It
// follows the maps and strengths as they change, and turns itself off when
// Displace is left (another workspace, the section shut or hidden) or a
// preview is made. The maps are read and worked out in a worker of its own
// (displace-view-worker.ts), at a small size, so a big model's maps don't
// hold up the page or the other work. The block in index.html is
// #displace-view; ReliefTab (relief-tab.ts) tells it when Displace changes.

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { MapBytes, MapOverride } from './texture-jobs.ts';
import type { ImportedModel } from '../core/model.ts';
import { overrideMaps, type DisplaceSettings } from '../core/relief/displace.ts';
import { reliefGreys, type ReliefView, type ViewSettings } from '../core/relief/relief-view.ts';
import type { ViewMap, ViewRequest } from './displace-view-worker.ts';
import { icon } from './icons.ts';
import './displace-view.css';
import { lengthWords } from './units.ts';

export interface DisplaceViewHost {
  selection(): Uint8Array | null;
  stage: Stage;
  /** the model shown, its id, and its triangles as drawn (grouped by material), or null when none is open */
  shown(): { id: number; model: ImportedModel; geometry: THREE.BufferGeometry; order: Uint32Array } | null;
  /** what Displace would use now: each material's own maps, those chosen in their place, and the settings */
  inputs(): { maps: MapBytes[]; overrides: MapOverride[]; settings: Partial<DisplaceSettings> } | null;
  /** hides the model (and its paint) while the view is drawn in its place */
  hideModel(hidden: boolean): void;
}

export type ViewMode = 'maps' | 'relief';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const MODE_KEY = 'model-workshop-displace-view';
const fmt = (mm: number) => (mm >= 10 ? mm.toFixed(0) : mm >= 1 ? mm.toFixed(1) : mm >= 0.1 ? mm.toFixed(2) : mm.toFixed(3));

/** Each map's bytes by a number, so the worker reads a file once. */
const refs = new WeakMap<Uint8Array, number>();
let nextRef = 1;
const refOf = (b: Uint8Array) => { let r = refs.get(b); if (!r) { r = nextRef++; refs.set(b, r); } return r; };

function texture(data: Uint8Array<ArrayBuffer>, width: number, height: number, repeat: [number, number], offset: [number, number]): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.flipY = false; // the UVs run down the picture, as its rows do
  t.repeat.set(repeat[0], repeat[1]);
  t.offset.set(offset[0], offset[1]);
  t.needsUpdate = true;
  return t;
}

/** A picture (or a flat colour) drawn on the model mostly as it is, with a little shading so the shape still reads. */
function pictureMaterial(map: THREE.Texture | null, flat = new THREE.Color(0x808080)): THREE.MeshStandardMaterial {
  const base = map ? new THREE.Color(0xffffff) : flat;
  return new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: base, emissiveIntensity: 0.62, color: new THREE.Color(0x737373).multiply(base),
    roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
}

/** The other materials while one is shown alone: dark, out of the way. */
function dimMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
}

/** Stripes across the screen: a material with nothing to displace by. */
function hatchedMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 1, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n  if (mod(gl_FragCoord.x + gl_FragCoord.y, 12.0) < 4.5) diffuseColor.rgb *= 0.38;');
  };
  m.customProgramCacheKey = () => 'displace-view-hatched';
  return m;
}

export class DisplaceView {
  private on = false;
  private mode: ViewMode = 'maps';
  /** one material's map alone, or all of them */
  private solo: number | null = null;
  private pending = false;
  private view: ReliefView | null = null;
  private viewKey = '';
  private wantKey = '';
  private reading = false;
  private error = '';
  private worker: Worker | null = null;
  private sentMesh = '';
  private sentRefs = new Set<number>();
  private ask = 0;
  private idle = 0;
  private soon = 0;
  private object: THREE.Mesh | null = null;
  private drawnOn: THREE.BufferGeometry | null = null;
  private textures: THREE.Texture[] = [];
  private hid = false;
  private readonly block: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly modes: HTMLButtonElement[];

  constructor(private host: DisplaceViewHost) {
    this.block = $('displace-view');
    this.button = $<HTMLButtonElement>('displace-view-on');
    this.modes = [...$('displace-view-mode').querySelectorAll<HTMLButtonElement>('button[data-view]')];
    try { const m = localStorage.getItem(MODE_KEY); if (m === 'maps' || m === 'relief') this.mode = m; } catch { /* as it starts */ }
    this.button.addEventListener('click', () => this.set(!this.on));
    for (const b of this.modes) b.addEventListener('click', () => this.setMode(b.dataset.view as ViewMode));
    // a strength or a setting of Displace changed (its maps are told by changed())
    const follow = (e: Event) => { if (this.on && this.section()?.contains(e.target as Node) && !this.block.contains(e.target as Node)) this.later(); };
    document.addEventListener('input', follow);
    document.addEventListener('change', follow);
    // Displace left: its fold shut, or hidden (another workspace or tool)
    document.addEventListener('toggle', (e) => { if (this.on && (e.target as Element).contains?.(this.block) && !this.inDisplace()) this.off(); }, true);
    const panel = document.getElementById('panel-body');
    if (panel) new MutationObserver(() => { if (this.on && !this.inDisplace()) this.off(); }).observe(panel, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden', 'open'] });
    this.renderControls();
  }

  /** The section Displace's settings are in. */
  private section(): HTMLElement | null { return this.block.closest<HTMLElement>('details, .step, section'); }

  /** Whether Displace is in sight: no fold around it shut, nothing around it hidden. */
  private inDisplace(): boolean {
    for (let el: HTMLElement | null = this.block; el; el = el.parentElement) {
      if (el.classList.contains('hidden') || el.hidden) return false;
      if (el instanceof HTMLDetailsElement && !el.open) return false;
      // another tool shown in the panel (rail.ts)
      if (el.matches('details.section') && !el.classList.contains('tool-on')) return false;
      if (el.classList.contains('tab')) break;
    }
    return true;
  }

  /** A small eye for material `i`'s row: its map alone on the model. */
  rowEye(i: number, name: string): HTMLButtonElement {
    const alone = this.on && this.solo === i;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon eye displace-eye';
    b.dataset.material = String(i);
    b.setAttribute('aria-pressed', String(alone));
    b.setAttribute('aria-label', `Show ${name}'s map alone on the model`);
    b.title = alone ? `Showing ${name}'s map alone: click to show every material again` : `Show ${name}'s map alone on the model`;
    b.disabled = this.button.disabled;
    b.append(icon('eye', 16));
    b.addEventListener('click', () => {
      if (this.on && this.solo === i) { this.solo = null; this.refresh(); return; }
      this.solo = i;
      if (!this.on) this.set(true); else this.refresh();
    });
    return b;
  }

  /** Displace changed (its maps, a strength, the model shown), or a preview came or went (`pending`). */
  changed(pending: boolean): void {
    this.pending = pending;
    if (pending && this.on) { this.off(); return; }
    // the switch follows at once (a model opened, a preview up); the view itself a moment later
    this.renderControls();
    this.later();
  }

  /** Turned off (a preview is being made, the workspace left, a new model). */
  off(): void { if (this.on) this.set(false); else this.renderControls(); }

  get shown(): boolean { return this.on; }

  /** For the smoke test: what it shows and what it worked out. */
  state(): { on: boolean; mode: ViewMode; solo: number | null; ready: boolean; reading: boolean; most: number; materials: { kind: string | null; heights: boolean; drawn: string }[]; hidden: boolean; info: string } {
    const mats = (this.object?.material ?? []) as THREE.MeshStandardMaterial[];
    return {
      on: this.on, mode: this.mode, solo: this.solo, ready: !!this.view && this.viewKey === this.wantKey && !!this.object, reading: this.reading, most: this.view?.most ?? 0,
      materials: (this.view?.materials ?? []).map((m, i) => ({ kind: m.kind, heights: !!m.heights, drawn: (mats[i]?.userData.drawn as string | undefined) ?? '' })),
      hidden: this.hid, info: $('displace-view-info').textContent ?? '',
    };
  }

  private set(on: boolean): void {
    const t = this.host.shown();
    if (on && (!t || !t.model.uvs || this.pending)) { this.renderControls(); return; }
    this.on = on;
    if (!on) {
      this.solo = null;
      this.clear();
      this.ask++;
      this.reading = false;
      // the worker goes once it has been unused a while (it holds a copy of the model's triangles)
      clearTimeout(this.idle);
      this.idle = window.setTimeout(() => this.stopWorker(), 60_000);
    } else clearTimeout(this.idle);
    this.renderControls();
    if (on) this.refresh();
  }

  private setMode(m: ViewMode): void {
    if (m !== 'maps' && m !== 'relief') return;
    this.mode = m;
    try { localStorage.setItem(MODE_KEY, m); } catch { /* not kept */ }
    if (!this.on) this.set(true); else this.refresh();
  }

  private later(): void {
    clearTimeout(this.soon);
    this.soon = window.setTimeout(() => this.refresh(), 120);
  }

  /** What Displace would use now, as the worker is sent it, and the key that names it. */
  private wanted(): { key: string; meshKey: string; maps: ViewMap[]; settings: Partial<ViewSettings>; count: number; geometry: THREE.BufferGeometry; model: ImportedModel } | null {
    const t = this.host.shown(), inp = this.host.inputs();
    if (!t || !inp) return null;
    const s = inp.settings;
    const settings: Partial<ViewSettings> = {
      source: s.source, strength: s.strength, materialStrength: s.materialStrength, green: s.green, depth: s.depth,
      detail: s.detail, detailStrength: s.detailStrength, detailFraction: s.detailFraction, maxDisplacement: s.maxDisplacement,
      // the notes name each material as the screen does
      materialNames: t.model.materials.map((m) => m.name),
    };
    const maps: ViewMap[] = overrideMaps(inp.maps, inp.overrides).map(({ bytes, ...m }) => ({ ...m, ref: refOf(bytes), bytes }));
    // resized or turned on Model since: measured again
    const box = t.geometry.boundingBox;
    const meshKey = `${t.id}:${t.geometry.uuid}:${box ? [...box.min.toArray(), ...box.max.toArray()].map((x) => x.toFixed(4)).join(',') : ''}`;
    const key = JSON.stringify([meshKey, settings, maps.map(({ bytes: _b, ...m }) => m)]);
    return { key, meshKey, maps, settings, count: t.model.materials.length, geometry: t.geometry, model: t.model };
  }

  private refresh(): void {
    clearTimeout(this.soon);
    if (!this.on) { this.renderControls(); return; }
    const w = this.wanted();
    if (!w || !w.model.uvs) { this.off(); return; }
    this.wantKey = w.key;
    if (this.view && this.viewKey === w.key) { this.draw(w.geometry); this.renderControls(); return; }
    // the model as drawn stays as it was until the new view comes
    if (this.object && this.drawnOn !== w.geometry) this.clear();
    void this.read(w);
    this.renderControls();
  }

  private startWorker(): Worker {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./displace-view-worker.ts', import.meta.url), { type: 'module' });
    this.sentMesh = '';
    this.sentRefs.clear();
    return this.worker;
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.sentMesh = '';
    this.sentRefs.clear();
  }

  private async read(w: NonNullable<ReturnType<DisplaceView['wanted']>>): Promise<void> {
    const id = ++this.ask;
    this.reading = true;
    this.error = '';
    const worker = this.startWorker();
    if (this.sentMesh !== w.meshKey) {
      const m = w.model;
      const mesh = { positions: m.mesh.positions.slice(), triangles: m.mesh.triangles.slice(), uvs: m.uvs!.slice(), faceMaterial: Uint16Array.from(m.faceMaterial) };
      const msg: ViewRequest = { op: 'mesh', key: w.meshKey, mesh };
      worker.postMessage(msg, [mesh.positions.buffer, mesh.triangles.buffer, mesh.uvs.buffer, mesh.faceMaterial.buffer]);
      this.sentMesh = w.meshKey;
    }
    // each file's bytes once
    const maps = w.maps.map((m) => {
      if (this.sentRefs.has(m.ref)) { const { bytes: _b, ...rest } = m; return rest; }
      this.sentRefs.add(m.ref);
      return { ...m, bytes: m.bytes!.slice() };
    });
    const msg: ViewRequest = { op: 'view', id, key: w.meshKey, count: w.count, maps, settings: w.settings };
    const got = await new Promise<{ result?: ReliefView; error?: string }>((resolve) => {
      const on = (e: MessageEvent) => { if (e.data?.id !== id) return; worker.removeEventListener('message', on); worker.removeEventListener('error', fail); resolve(e.data); };
      const fail = (e: ErrorEvent) => { worker.removeEventListener('message', on); worker.removeEventListener('error', fail); this.stopWorker(); resolve({ error: e.message || 'The maps could not be read' }); };
      worker.addEventListener('message', on);
      worker.addEventListener('error', fail);
      worker.postMessage(msg);
    });
    if (id !== this.ask) return;
    this.reading = false;
    if (got.error || !got.result) {
      // a file the worker no longer has (it was stopped): sent again on the next try
      this.sentRefs.clear();
      this.error = got.error ?? 'The maps could not be read';
      this.renderControls();
      return;
    }
    this.view = got.result;
    this.viewKey = w.key;
    if (!this.on) return;
    this.draw(w.geometry);
    this.renderControls();
  }

  /** The model drawn with the maps or the relief, in place of its own look. */
  private draw(geometry: THREE.BufferGeometry): void {
    const v = this.view;
    if (!v) return;
    for (const t of this.textures) t.dispose();
    this.textures = [];
    const mats = v.materials.map((m, i) => {
      let out: THREE.MeshStandardMaterial;
      let drawn: string;
      if (this.solo !== null && i !== this.solo) { out = dimMaterial(); drawn = 'dim'; }
      else if (!m.kind || !m.picture) { out = hatchedMaterial(); drawn = 'hatched'; }
      else if (this.mode === 'maps') {
        const p = m.picture, data = new Uint8Array(p.data.length);
        data.set(p.data);
        for (let k = 3; k < data.length; k += 4) data[k] = 255;
        const t = texture(data, p.width, p.height, m.repeat, m.offset);
        this.textures.push(t);
        out = pictureMaterial(t);
        drawn = `map:${m.kind}`;
      } else if (!m.heights) { out = pictureMaterial(null); drawn = 'flat'; }
      else {
        const t = texture(reliefGreys(m.heights, v.most), m.heights.width, m.heights.height, m.repeat, m.offset);
        this.textures.push(t);
        out = pictureMaterial(t);
        drawn = 'relief';
      }
      out.userData.drawn = drawn;
      return out;
    });
    const selection = this.host.selection();
    const target = this.host.shown();
    let display = geometry;
    if (selection && target) {
      display = geometry.clone();
      const index = display.getIndex()!;
      for (let i = 0; i < target.order.length; i++) if (!selection[target.order[i]]) {
        const corner = index.getX(i * 3);
        index.setX(i * 3 + 1, corner);
        index.setX(i * 3 + 2, corner);
      }
    }
    if (this.object && this.drawnOn === geometry) {
      if (this.object.geometry !== geometry) this.object.geometry.dispose();
      this.object.geometry = display;
      for (const m of this.object.material as THREE.Material[]) m.dispose();
      this.object.material = mats;
    } else {
      this.clear(false);
      this.object = new THREE.Mesh(display, mats);
      this.object.name = 'displace-view';
      this.drawnOn = geometry;
      this.host.stage.extras.add(this.object);
    }
    this.host.hideModel(!selection);
    this.hid = !selection;
    this.host.stage.render();
  }

  private clear(show = true): void {
    if (this.object) {
      this.host.stage.extras.remove(this.object);
      for (const m of this.object.material as THREE.Material[]) m.dispose();
      if (this.object.geometry !== this.drawnOn) this.object.geometry.dispose();
      this.object = null;
      this.drawnOn = null;
    }
    for (const t of this.textures) t.dispose();
    this.textures = [];
    if (show && this.hid) { this.hid = false; this.host.hideModel(false); }
    this.host.stage.render();
  }

  /** The switch, the two views, the words under them, and the eyes on the materials' rows. */
  private renderControls(): void {
    const t = this.host.shown();
    const noUvs = !!t && !t.model.uvs;
    const can = !!t && !noUvs && !this.pending;
    this.button.disabled = !can;
    this.button.setAttribute('aria-pressed', String(this.on));
    this.button.title = !t ? 'Open a model first'
      : noUvs ? 'This model has no UVs, so no map can be drawn on it'
        : this.pending ? 'Apply or discard the preview first'
          : this.on ? 'Back to the model as it looks' : 'Draw what Displace will use on the model';
    for (const b of this.modes) {
      const is = b.dataset.view === this.mode;
      b.classList.toggle('active', is);
      b.setAttribute('aria-checked', String(is));
      b.disabled = !can;
    }
    for (const e of document.querySelectorAll<HTMLButtonElement>('#relief-d-materials .displace-eye')) {
      const alone = this.on && this.solo === Number(e.dataset.material);
      e.setAttribute('aria-pressed', String(alone));
      e.disabled = !can;
    }
    const legend = $('displace-view-legend');
    const v = this.view && this.viewKey === this.wantKey ? this.view : null;
    legend.classList.toggle('hidden', !this.on || this.mode !== 'relief' || !v);
    if (v) { $('displace-view-in').textContent = `${lengthWords(v.most, fmt(v.most), 2)} in`; $('displace-view-out').textContent = `${lengthWords(v.most, fmt(v.most), 2)} out`; }
    const info = $('displace-view-info');
    info.classList.toggle('warn', !!this.error);
    if (!this.on) { info.textContent = noUvs ? 'This model has no UVs, so its maps can\'t be drawn on it.' : ''; return; }
    if (this.error) { info.textContent = `The maps couldn't be shown: ${this.error}`; return; }
    if (this.reading && !v) { info.textContent = 'Reading the maps…'; return; }
    if (!v) { info.textContent = ''; return; }
    const names = t?.model.materials ?? [];
    const words: string[] = [];
    if (this.solo !== null) words.push(`Only ${names[this.solo]?.name ?? `material ${this.solo + 1}`}.`);
    const mapped = v.materials.filter((m) => m.kind).length;
    if (!mapped) words.push(this.host.inputs()?.settings.source === 'none' ? 'Heights from Nothing: nothing moves.' : 'No material has a map: nothing moves.');
    else if (this.mode === 'maps') words.push('Each material\'s map as the file looks.');
    else words.push(v.most > 0 ? 'Light is pushed out, dark is pushed in, mid grey does not move.' : 'Nothing moves: every strength is 0.');
    const hatched = v.materials.some((m, i) => !m.kind && (this.solo === null || this.solo === i));
    if (mapped && hatched) words.push(this.solo === null ? 'Hatched: no map, so it stays as it is.' : 'Hatched: it has no map, so it stays as it is.');
    words.push(...v.notes);
    info.textContent = words.join(' ');
  }
}
