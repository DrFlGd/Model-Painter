// The Print Review tab: the colour-change planner (layers.ts: changes per layer and
// in all, purge and time, merges that save most; "by layer" bands with the
// heights to pause at), the checks (walls thinner than the nozzle, painted
// details too narrow for it, overhangs as a heatmap; print-checks.ts and
// orient.ts), drawn over the model, a way to hollowing on the Finish tab, and
// plates (plate-view.ts).

import { lengthNumber, lengthUnit, lengthWords } from './units.ts';
import * as THREE from 'three';
import type { Stage } from './stage.ts';
import { h, hex } from './prepare-image.ts';
import { bandPauses, layerBands, MAX_PLAN_COLOURS, paintBands, pauseText, planLayers, type Band, type LayerPlan, type Painted } from '../core/layers.ts';
import { narrowDetails, RayIndex, type Detail } from '../core/print-checks.ts';
import { overhangAngles } from '../core/orient.ts';
import { deltaE } from '../core/filaments.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { RGB } from '../core/colour.ts';
import { printer, setPrinter } from './printer.ts';

export interface PrintHost {
  stage: Stage;
  /** the model shown and its paint (null: nothing open); faceMaterial is colour 1 everywhere when it is not painted */
  painted(): Painted | null;
  /** the paint as triangles of one colour each */
  baked(): { mesh: IndexedMesh; faceMaterial: ArrayLike<number> } | null;
  palette(): RGB[];
  nameOf(i: number): string;
  /** puts new paint on the model in one undo step */
  applyPaint(faceMaterial: Uint8Array, codes: Map<number, string>, what: string): void;
  /** paints what is colour `from` in colour `into` (one undo step) */
  merge(from: number, into: number): void;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
  /** to the Finish tab, its hollowing ready */
  hollow(): void;
  openPlate(): void;
  copy(text: string, what: string): void;
}

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const time = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

/** Faces drawn over the model in colours of their own (a check's marks, a heatmap), a hair in front of it. The view's Overhangs aid (display-aids.ts) draws with it too. */
export class Overlay {
  private object: THREE.Mesh | null = null;
  constructor(private stage: Stage) {}
  show(mesh: IndexedMesh, colourOf: (f: number) => [number, number, number] | null): number {
    this.clear();
    const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
    const pos: number[] = [], col: number[] = [];
    let drawn = 0;
    for (let f = 0; f < n; f++) {
      const c = colourOf(f);
      if (!c) continue;
      drawn++;
      for (let k = 0; k < 3; k++) { const v = T[f * 3 + k] * 3; pos.push(P[v], P[v + 1], P[v + 2]); col.push(c[0], c[1], c[2]); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide });
    this.object = new THREE.Mesh(g, m);
    this.object.name = 'print-check-overlay';
    this.stage.extras.add(this.object);
    this.stage.render();
    return drawn;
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

const RED: [number, number, number] = [0.86, 0.15, 0.15], AMBER: [number, number, number] = [0.95, 0.62, 0.1], MAGENTA: [number, number, number] = [0.85, 0.1, 0.75];

/** The heatmap's colour for a face facing down (the others keep their own look): green up to the limit's two thirds, through yellow, red past it. */
export function heat(angle: number, limit: number): [number, number, number] {
  const t = Math.min(1, angle / limit);
  if (angle > limit) return [0.85, 0.12, 0.12];
  if (t < 0.66) return [0.25 + 0.5 * (t / 0.66), 0.7, 0.3];
  return [0.95, 0.85 - 0.5 * ((t - 0.66) / 0.34), 0.15];
}

export class PrintTab {
  readonly element: HTMLElement;
  private overlay: Overlay;
  private plan: LayerPlan | null = null;
  private bands: Band[] = [];
  private out: { plan: HTMLElement; bands: HTMLElement; checks: HTMLElement };
  private heatOn = false;
  /** the last Thin walls check: triangles under the nozzle, under two lines, for which nozzle and mesh (the Scene panel's badge) */
  walls: { red: number; amber: number; nozzle: number; mesh: IndexedMesh } | null = null;
  /** after a check is run */
  onChecked: (() => void) | null = null;

  constructor(private host: PrintHost) {
    this.overlay = new Overlay(host.stage);
    const p = printer();
    const num = (id: string, value: number, min: number, max: number, step: number, set: (v: number) => void) => {
      const el = h('input', { type: 'number', id, min: String(min), max: String(max), step: String(step), value: String(value) });
      el.onchange = () => { const v = Number(el.value); if (Number.isFinite(v)) set(Math.max(min, Math.min(max, v))); };
      return el;
    };
    const field = (label: string, input: HTMLElement, unit: string, title = '') => h('div', { class: 'field', title }, h('span', null, label), h('span', { class: 'val' }, input, h('span', { class: 'unit' }, unit)));
    const inside = h('input', { type: 'checkbox', id: 'plan-inside', checked: p.inside, onchange: (e: Event) => setPrinter({ inside: (e.target as HTMLInputElement).checked }) });
    this.out = { plan: h('div', { id: 'plan-result' }), bands: h('div', { id: 'bands-result' }), checks: h('div', { id: 'checks-result' }) };
    const overhang = num('check-overhang', p.overhang, 10, 89, 1, (v) => { setPrinter({ overhang: v }); if (this.heatOn) this.showOverhangs(); });
    this.element = h('div', null,
      h('div', { class: 'step', 'data-fold': 'print-colours' },
        h('h2', { 'data-icon': 'colourChange' }, 'Colour changes'),
        h('p', { class: 'small muted' }, 'The paint sliced into layers as a slicer prints it: how many filament changes that takes, the filament purged and the time, and which colours merged would save the most.'),
        field('Layer height', num('plan-layer', p.layer, 0.04, 1, 0.02, (v) => setPrinter({ layer: v })), 'mm'),
        field('Purged at each change', num('plan-purge', p.purge, 0, 2000, 10, (v) => setPrinter({ purge: v })), 'mm³', 'Bambu Studio flushes 100 to 800 mm³ at a change, more from dark to light'),
        field('Time for a change', num('plan-seconds', p.changeSeconds, 0, 600, 5, (v) => setPrinter({ changeSeconds: v })), 's'),
        h('label', { class: 'check', title: 'Slicers print the inside (infill and inner walls) in the object\'s own filament, colour 1' }, inside, h('span', null, 'The inside prints in colour 1')),
        h('div', { class: 'actions' }, h('button', { type: 'button', id: 'plan-run', class: 'primary', onclick: () => void this.runPlan() }, 'Plan the colour changes')),
        this.out.plan),
      h('div', { class: 'step', 'data-fold': 'print-layers' },
        h('h2', { 'data-icon': 'layers' }, 'By layer'),
        h('p', { class: 'small muted' }, 'For a printer with one nozzle and no filament changer: each layer one colour, in bands up the model, changed by hand at a pause (or an M600 colour change).'),
        field('Thinnest band', num('bands-min', p.minBand, 0.2, 50, 0.2, (v) => setPrinter({ minBand: v })), 'mm'),
        h('div', { class: 'actions' }, h('button', { type: 'button', id: 'bands-run', onclick: () => void this.runBands() }, 'Plan by layer')),
        this.out.bands),
      h('div', { class: 'step', 'data-fold': 'print-checks' },
        h('h2', { 'data-icon': 'ok' }, 'Checks'),
        h('p', { class: 'small muted', id: 'checks-nozzle' }),
        h('div', { class: 'row' },
          h('button', { type: 'button', id: 'check-walls', title: 'Walls thinner than the nozzle (red) or than two lines (amber)', onclick: () => void this.checkWalls() }, 'Thin walls'),
          h('button', { type: 'button', id: 'check-details', title: 'Painted details narrower than the nozzle prints', onclick: () => void this.checkDetails() }, 'Small details')),
        field('Overhang needing support past', overhang, '°'),
        h('div', { class: 'row' },
          h('button', { type: 'button', id: 'check-overhangs', 'aria-pressed': 'false', onclick: () => { this.heatOn = !this.heatOn; if (this.heatOn) this.showOverhangs(); else this.clear(); } }, 'Overhang heatmap'),
          h('button', { type: 'button', id: 'check-clear', onclick: () => this.clear() }, 'Clear the marks')),
        this.out.checks,
        h('p', { class: 'small muted' }, 'Hollowing makes the inside empty, with walls of a thickness and drain holes, so it uses less material; the outside and its paint stay as they are.'),
        h('div', { class: 'row' }, h('button', { type: 'button', id: 'check-hollow', onclick: () => host.hollow() }, 'Hollow it (on Repair)…'))),
      h('div', { class: 'step', 'data-fold': 'print-plate' },
        h('h2', { 'data-icon': 'plate' }, 'Plate'),
        h('p', { class: 'small muted' }, 'Several models or cut pieces on one bed, saved as one 3MF: each its own object with its own paint, in one palette.'),
        h('div', { class: 'row' }, h('button', { type: 'button', id: 'plate-open', onclick: () => host.openPlate() }, 'Arrange a plate…'))));
    this.refresh();
  }

  /** The tab is shown again, or the printer changed. */
  refresh(): void {
    const el = this.element.querySelector('#checks-nozzle');
    if (el) el.textContent = `For a ${printer().nozzle} mm nozzle (set under Printer above).`;
  }

  /** The model changed shape, place or paint: marks drawn on it are out of date. */
  changed(): void {
    if (this.heatOn) this.showOverhangs(); else this.clear(false);
  }

  clear(all = true): void {
    this.overlay.clear();
    if (all) { this.heatOn = false; this.out.checks.replaceChildren(); }
    this.element.querySelector('#check-overhangs')?.setAttribute('aria-pressed', String(this.heatOn));
  }

  private colourChip(i: number) {
    const c = this.host.palette()[i] ?? [128, 128, 128];
    return h('i', { class: 'fil-swatch', style: { background: hex(c) }, title: this.host.nameOf(i) });
  }

  private async runPlan() {
    const painted = this.host.painted();
    if (!painted) { this.host.status('Open a model first.'); return; }
    this.host.progress('Slicing the paint into layers…', 0.3);
    await frame();
    try {
      const p = printer();
      const plan = (this.plan = planLayers(painted, { layerHeight: p.layer, purge: p.purge, changeSeconds: p.changeSeconds, inside: p.inside }));
      const pal = this.host.palette();
      const rows: [string, string][] = [
        ['Layers', `${plan.layers.toLocaleString()} of ${p.layer} mm`],
        ['Colour changes', plan.changes.toLocaleString()],
        ['Filament purged', `about ${plan.purgeGrams < 10 ? plan.purgeGrams.toFixed(1) : Math.round(plan.purgeGrams)} g`],
        ['Time the changes add', `about ${time(plan.seconds)}`],
      ];
      const strip = this.strip(plan);
      const merges = plan.merges.slice(0, 5).map((m) => h('li', null,
        this.colourChip(m.from), ' → ', this.colourChip(m.into),
        h('span', null, ` Colour ${m.from + 1} printed as colour ${m.into + 1} saves ${m.saved.toLocaleString()} change${m.saved === 1 ? '' : 's'}`),
        h('small', { class: 'muted' }, pal[m.from] && pal[m.into] ? ` (ΔE ${deltaE(pal[m.from], pal[m.into]).toFixed(0)})` : ''),
        h('button', { type: 'button', class: 'small-btn', onclick: () => { this.host.merge(m.from, m.into); void this.runPlan(); } }, 'Merge')));
      this.out.plan.replaceChildren(
        h('ul', { class: 'kv', id: 'plan-stats' }, ...rows.map(([k, v]) => h('li', null, h('span', null, k), h('b', null, v)))),
        strip,
        h('p', { class: 'small muted' }, plan.used.map((c) => `colour ${c + 1} in ${plan.layersOf.get(c)!.toLocaleString()} layers`).join(', ') + '.'),
        merges.length ? h('span', { class: 'field-label' }, 'Merges that save most') : h('p', { class: 'small muted' }, 'No merge would save changes.'),
        merges.length ? h('ul', { class: 'plan-merges', id: 'plan-merges' }, ...merges) : '');
      this.host.status(`${plan.changes.toLocaleString()} colour changes over ${plan.layers.toLocaleString()} layers, about ${plan.purgeGrams.toFixed(1)} g purged.`);
    } finally { this.host.progress(null); }
  }

  /** The layers from the bottom up, each a row of the colours in it. */
  private strip(plan: LayerPlan): HTMLCanvasElement {
    const canvas = h('canvas', { class: 'plan-strip', width: '300', height: '120', title: 'The layers from the bottom (left) to the top (right): the colours in each, and its changes (dark)' });
    const g = canvas.getContext('2d');
    if (!g || !plan.layers) return canvas;
    const pal = this.host.palette();
    const W = canvas.width, H = canvas.height, top = 90;
    const per = W / plan.layers;
    let most = 1;
    for (const v of plan.perLayer) most = Math.max(most, v);
    for (let L = 0; L < plan.layers; L++) {
      const cs: number[] = [];
      for (let c = 0; c < MAX_PLAN_COLOURS; c++) if (plan.masks[L] & (1 << c)) cs.push(c);
      cs.forEach((c, k) => { g.fillStyle = hex(pal[c] ?? [128, 128, 128]); g.fillRect(L * per, (k * top) / cs.length, Math.max(per, 1), top / cs.length + 0.5); });
      const n = plan.perLayer[L];
      if (n) { g.fillStyle = 'rgba(40,40,40,0.8)'; const bh = ((H - top - 4) * n) / most; g.fillRect(L * per, H - bh, Math.max(per, 1), bh); }
    }
    return canvas;
  }

  private async runBands() {
    const painted = this.host.painted();
    if (!painted) { this.host.status('Open a model first.'); return; }
    this.host.progress('Slicing the paint into layers…', 0.3);
    await frame();
    try {
      const p = printer();
      const plan = planLayers(painted, { layerHeight: p.layer, inside: false });
      this.bands = layerBands(plan, p.minBand);
      const text = pauseText(this.bands, p.layer, (c) => this.host.nameOf(c), plan.z0);
      const pauses = bandPauses(this.bands, plan.z0);
      this.out.bands.replaceChildren(
        h('ul', { class: 'bands', id: 'bands-list' }, ...this.bands.map((b) => h('li', null, this.colourChip(b.colour), ` ${lengthUnit() === 'in' ? lengthNumber(b.from - plan.z0, 2) : (b.from - plan.z0).toFixed(2)} to ${lengthWords(b.to - plan.z0, (b.to - plan.z0).toFixed(2), 2)}: colour ${b.colour + 1}, ${this.host.nameOf(b.colour)}`))),
        h('p', { class: 'small' }, pauses.length ? `${pauses.length} pause${pauses.length === 1 ? '' : 's'}: ${pauses.map((x) => `layer ${x.layer} (${lengthWords(x.z, x.z.toFixed(2), 2)})`).join(', ')}.` : 'One colour all the way: no pauses.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', id: 'bands-paint', title: 'Paints the model in these bands, so it looks as it will print (undo brings the paint back)', onclick: () => {
            const b = paintBands(painted.mesh, this.bands);
            this.host.applyPaint(b.faceMaterial, b.codes, 'painted in bands by layer');
          } }, 'Paint it in these bands'),
          h('button', { type: 'button', id: 'bands-copy', onclick: () => this.host.copy(text, 'The pause list') }, 'Copy the pause list')),
        h('pre', { class: 'pause-list small', id: 'bands-text' }, text));
    } finally { this.host.progress(null); }
  }

  private async checkWalls() {
    const painted = this.host.painted();
    if (!painted) { this.host.status('Open a model first.'); return; }
    const mesh = painted.mesh;
    const nozzle = printer().nozzle;
    this.host.progress('Measuring the walls…', 0.02);
    await frame();
    try {
      const index = new RayIndex(mesh);
      const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
      const thick = new Float32Array(n);
      for (let f = 0; f < n; f++) {
        if ((f & 8191) === 0 && f) { this.host.progress('Measuring the walls…', f / n); await frame(); }
        const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz);
        if (!(l > 0)) { thick[f] = Infinity; continue; }
        nx /= l; ny /= l; nz /= l;
        const hit = index.hit((P[a] + P[b] + P[c]) / 3, (P[a + 1] + P[b + 1] + P[c + 1]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3, -nx, -ny, -nz, f, nozzle * 2);
        thick[f] = hit ? hit.t : Infinity;
      }
      let red = 0, amber = 0, thinnest = Infinity;
      const drawn = this.overlay.show(mesh, (f) => {
        const t = thick[f];
        if (t < nozzle) { red++; thinnest = Math.min(thinnest, t); return RED; }
        if (t < 2 * nozzle) { amber++; return AMBER; }
        return null;
      });
      this.heatOn = false;
      this.walls = { red, amber, nozzle, mesh };
      this.onChecked?.();
      this.out.checks.replaceChildren(h('p', { class: `small ${red ? 'warn' : 'ok'}`, id: 'walls-result' }, drawn
        ? `${red ? `${red.toLocaleString()} triangle${red === 1 ? '' : 's'} thinner than the ${nozzle} mm nozzle (red, thinnest ${lengthWords(thinnest, thinnest.toFixed(2), 2)}): those walls may not print. ` : ''}${amber ? `${amber.toLocaleString()} under two lines, ${2 * nozzle} mm (amber): weak.` : ''}`
        : `No wall is thinner than two lines of the ${nozzle} mm nozzle.`));
      this.host.status((this.out.checks.textContent ?? '').trim());
    } finally { this.host.progress(null); }
  }

  private async checkDetails() {
    const nozzle = printer().nozzle;
    this.host.progress('Measuring the painted details…', 0.2);
    await frame();
    try {
      const baked = this.host.baked();
      if (!baked) { this.host.status('Nothing is painted yet.'); return; }
      const narrow: Detail[] = narrowDetails(baked.mesh, baked.faceMaterial, nozzle);
      const flagged = new Uint8Array(baked.mesh.triangles.length / 3);
      for (const d of narrow) for (const f of d.faces) flagged[f] = 1;
      this.overlay.show(baked.mesh, (f) => (flagged[f] ? MAGENTA : null));
      this.heatOn = false;
      const byColour = new Map<number, number>();
      for (const d of narrow) byColour.set(d.colour, (byColour.get(d.colour) ?? 0) + 1);
      this.out.checks.replaceChildren(h('p', { class: `small ${narrow.length ? 'warn' : 'ok'}`, id: 'details-result' }, narrow.length
        ? `${narrow.length.toLocaleString()} painted detail${narrow.length === 1 ? '' : 's'} narrower than the ${nozzle} mm nozzle (magenta): ${[...byColour].map(([c, n]) => `${n} in colour ${c + 1}`).join(', ')}. The slicer may drop or blur them; paint them wider, or merge them into the colour round them.`
        : `Every painted detail is at least ${nozzle} mm wide.`));
      this.host.status((this.out.checks.textContent ?? '').trim());
    } finally { this.host.progress(null); }
  }

  private showOverhangs() {
    const painted = this.host.painted();
    if (!painted) { this.heatOn = false; return; }
    const limit = printer().overhang;
    const angles = overhangAngles(painted.mesh);
    const P = painted.mesh.positions, T = painted.mesh.triangles;
    let area = 0;
    for (let f = 0; f < angles.length; f++) {
      if (angles[f] <= limit) continue;
      const a = T[f * 3] * 3, b = T[f * 3 + 1] * 3, c = T[f * 3 + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    this.overlay.show(painted.mesh, (f) => (angles[f] > 0 ? heat(angles[f], limit) : null));
    this.element.querySelector('#check-overhangs')?.setAttribute('aria-pressed', 'true');
    this.out.checks.replaceChildren(h('p', { class: 'small', id: 'overhang-result' }, area > 0
      ? `${(area / 100).toFixed(1)} cm² leans out more than ${limit}° (red) and needs support; yellow is close. Least support on Model rotates it to need less.`
      : `Nothing leans out more than ${limit}°: it needs no support.`));
  }
}
