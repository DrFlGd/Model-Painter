// The realistic preview: how the print will look rather than flat paint.
// Smooth shading for organic models; a look per filament (matte, silk,
// metallic, translucent); the layer lines of a given layer height as stripes
// up Z; and "too thin to print", a view mode that marks in magenta the
// painted areas narrower than a nozzle width as the view shows them. The
// settings are kept in this browser (they change only the view, not the
// project or the file saved).
//
// Too thin: the paint drawn once more with each pixel its palette index, and
// core/thin.ts finds what no disc of the nozzle's width fits into. It is
// measured in the view at the distance of the point the view turns about,
// so it is a guide, not a print check (the Print checks do that on the
// model itself).

import * as THREE from 'three';
import type { PaintView, PaintLook } from './paint-view.ts';
import { MAX_PAINT } from '../core/paint-model.ts';
import type { RGB } from '../core/colour.ts';
import { h, hex } from './prepare-image.ts';
import type { Stage } from './stage.ts';
import { thinPixels } from '../core/thin.ts';

export const FINISH_NAMES = ['Matte', 'Silk', 'Metallic', 'Translucent'];

export interface LookSettings extends PaintLook {
  thin: boolean;
  /** nozzle width, mm */
  nozzle: number;
  layers: boolean;
}

export const LOOK_DEFAULTS: LookSettings = { smooth: false, finishes: [], layerHeight: 0.2, layers: false, thin: false, nozzle: 0.4 };
const KEY = 'model-painter-look';

// ---------- the label picture ----------

const labelMaterial = (offset: boolean) => new THREE.ShaderMaterial({
  vertexShader: `attribute float paint; flat varying float vPaint; void main() { vPaint = paint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `flat varying float vPaint; void main() { gl_FragColor = vec4(vPaint / 255.0, 0.0, 0.0, 1.0); }`,
  side: THREE.DoubleSide, toneMapped: false,
  ...(offset ? { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 } : {}),
});

/** The paint as the camera sees it: a palette index per pixel (−1 for none), row 0 at the top. */
function paintLabels(renderer: THREE.WebGLRenderer, view: PaintView, camera: THREE.Camera, w: number, h: number): Int16Array {
  view.flush();
  const scene = new THREE.Scene();
  const front = new THREE.Mesh(view.geometry, labelMaterial(false)), back = new THREE.Mesh(view.backing, labelMaterial(true));
  for (const m of [front, back]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrix.copy(view.object.matrixWorld); scene.add(m); }
  const target = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
  const prev = renderer.getRenderTarget();
  const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  renderer.setClearColor(0xff0000, 1);
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const px = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(target, 0, 0, w, h, px);
  renderer.setRenderTarget(prev);
  renderer.setClearColor(clear, alpha);
  target.dispose();
  (front.material as THREE.Material).dispose(); (back.material as THREE.Material).dispose();
  const out = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) { const v = px[(row + x) * 4]; out[y * w + x] = v === 255 ? -1 : v; }
  }
  return out;
}

// ---------- the panel ----------

export interface LookHost {
  stage: Stage;
  paint(): PaintView | null;
  palette(): RGB[];
  /** whether the paint is what shows (the realistic preview is the paint's) */
  showingPaint(): boolean;
}

export class LookPanel {
  settings: LookSettings;
  private overlay: HTMLCanvasElement;
  private timer = 0;
  private info: HTMLElement;
  private finishes: HTMLElement;

  constructor(private panel: HTMLElement, private button: HTMLButtonElement, private host: LookHost) {
    let saved: Partial<LookSettings> = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* the defaults */ }
    this.settings = { ...LOOK_DEFAULTS, ...saved, finishes: Array.isArray(saved.finishes) ? saved.finishes.slice(0, MAX_PAINT) : [] };
    this.overlay = h('canvas', { class: 'thin-overlay', 'aria-hidden': 'true' });
    host.stage.renderer.domElement.after(this.overlay);
    const s = this.settings;
    const check = (id: string, label: string, get: () => boolean, put: (v: boolean) => void, hint?: string) => {
      const box = h('input', { type: 'checkbox', id });
      box.checked = get();
      box.addEventListener('change', () => { put(box.checked); this.apply(); });
      return h('label', { title: hint ?? '' }, box, h('span', null, label));
    };
    const number = (id: string, label: string, min: number, max: number, step: number, get: () => number, put: (v: number) => void) => {
      const box = h('input', { type: 'number', id, min: String(min), max: String(max), step: String(step), value: String(get()) });
      box.addEventListener('change', () => { const v = Number(box.value); if (Number.isFinite(v) && v >= min && v <= max) { put(v); this.apply(); } else box.value = String(get()); });
      return h('div', { class: 'look-row' }, h('span', null, label), h('span', null, box, ' mm'));
    };
    this.finishes = h('div', { class: 'look-finishes', id: 'look-finishes' });
    this.info = h('p', { class: 'small muted', id: 'look-thin-info' });
    panel.replaceChildren(
      h('div', { class: 'look-head' }, h('h3', null, 'How it will look'),
        h('button', { type: 'button', class: 'icon', id: 'look-close', title: 'Close', 'aria-label': 'Close how it will look', onclick: () => this.toggle(false) }, '×')),
      check('look-smooth', 'Smooth shading', () => s.smooth, (v) => (s.smooth = v), 'Shade across edges under about 50°, for organic models; edges sharper than that stay sharp'),
      h('span', { class: 'small muted' }, 'Each filament:'),
      this.finishes,
      check('look-layers', 'Layer lines', () => s.layers, (v) => (s.layers = v), 'Stripes up Z one layer apart, as the print will have them'),
      number('look-layer-height', 'Layer height', 0.04, 1, 0.02, () => s.layerHeight, (v) => (s.layerHeight = v)),
      check('look-thin', 'Too thin to print', () => s.thin, (v) => (s.thin = v), 'Marks in magenta the painted areas narrower than a nozzle, as the view shows them'),
      number('look-nozzle', 'Nozzle width', 0.1, 2, 0.05, () => s.nozzle, (v) => (s.nozzle = v)),
      this.info,
    );
    button.addEventListener('click', () => this.toggle());
    host.stage.controls.addEventListener('change', () => this.schedule());
    new ResizeObserver(() => this.schedule()).observe(host.stage.renderer.domElement);
  }

  toggle(open = this.panel.classList.contains('hidden')): void {
    this.panel.classList.toggle('hidden', !open);
    this.button.classList.toggle('on', open);
    this.button.setAttribute('aria-pressed', String(open));
    if (open) this.renderFinishes();
  }

  /** The palette changed: a row per colour. */
  renderFinishes(): void {
    const palette = this.host.palette();
    this.finishes.replaceChildren(...palette.map((c, i) => {
      const sel = h('select', { 'aria-label': `Look of filament ${i + 1}` }, ...FINISH_NAMES.map((n, k) => h('option', { value: String(k) }, n)));
      sel.value = String(this.settings.finishes[i] ?? 0);
      sel.addEventListener('change', () => { this.settings.finishes[i] = Number(sel.value); this.apply(); });
      return h('div', { class: 'look-finish' }, h('i', { style: { background: hex(c) } }), h('span', null, `Filament ${i + 1}`), sel);
    }));
  }

  /** The settings onto the paint view (after a change, and for a new paint view). */
  apply(): void {
    const s = this.settings;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not kept */ }
    const paint = this.host.paint();
    paint?.setLook({ smooth: s.smooth, finishes: s.finishes, layerHeight: s.layers ? s.layerHeight : 0 });
    this.host.stage.render();
    this.schedule();
  }

  /** The too-thin marks again soon (the view or the paint changed). */
  schedule(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.drawThin(), 150);
  }

  private drawThin() {
    const paint = this.host.paint(), stage = this.host.stage;
    const g = this.overlay.getContext('2d')!;
    const w = Math.max(1, Math.round(stage.width)), hh = Math.max(1, Math.round(stage.height));
    if (this.overlay.width !== w || this.overlay.height !== hh) { this.overlay.width = w; this.overlay.height = hh; }
    g.clearRect(0, 0, w, hh);
    if (!this.settings.thin || !paint || !this.host.showingPaint()) { this.info.textContent = ''; return; }
    const t0 = performance.now();
    const labels = paintLabels(stage.renderer, paint, stage.camera, w, hh);
    // pixels per mm at the point the view turns about
    const dist = Math.max(1e-3, stage.camera.position.distanceTo(stage.controls.target));
    const ppm = hh / 2 / (dist * Math.tan(THREE.MathUtils.degToRad(stage.camera.fov / 2)));
    const r = this.settings.nozzle * ppm;
    if (r < 1.5) { this.info.textContent = `Zoom in to see what is thinner than ${this.settings.nozzle} mm: here it is ${r.toFixed(1)} px across.`; return; }
    const thin = thinPixels(labels, w, hh, r);
    const img = g.createImageData(w, hh);
    let count = 0;
    for (let i = 0; i < thin.length; i++) if (thin[i]) { count++; img.data.set([255, 0, 200, 190], i * 4); }
    g.putImageData(img, 0, 0);
    this.lastCount = count;
    this.info.textContent = count
      ? `Magenta: painted areas narrower than ${this.settings.nozzle} mm as seen here (${r.toFixed(0)} px), ${Math.round(performance.now() - t0)} ms. Measured at the middle of the view; turn the view to check other sides.`
      : `Nothing painted narrower than ${this.settings.nozzle} mm shows from here.`;
  }

  /** pixels marked too thin last time (for the smoke test) */
  lastCount = 0;
}
