// Paint from photos: a panel over the view for painting the model from
// photos of the real thing (or concept art, or a generated picture). Each
// photo is lined up with the model, either by laying it over the view and
// moving, scaling and turning it (and the view) until they agree, or by
// clicking the same points on the photo and on the model, at least 3, for
// the camera to be solved (core/photo/camera.ts), after which the view goes
// where that camera was, the photo over it. Then every triangle a photo
// sees is painted from it (core/photo/paint.ts, in the texture worker), in
// colours suggested from the photos (with Prepare texture's count, vivid and
// colours picked to keep), joined to the model's, or in the model's own
// colours. One undo step.

import * as THREE from 'three';
import './picture.css';
import { h, hex } from './prepare-image.ts';
import type { Stage } from './stage.ts';
import { Cancelled, type TextureJobs } from './texture-jobs.ts';
import { solveCamera, viewCamera, viewOf, type Overlay, type Pinhole, type PointPair, type Vec3 } from '../core/photo/camera.ts';
import { joinPalettes, type PhotoPaint } from '../core/photo/paint.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { Picture } from '../core/texpaint.ts';
import { DEFAULT_SETTINGS, MAX_COLOURS } from '../core/texpaint.ts';
import type { RGB } from '../core/colour.ts';

export interface PhotoHost {
  stage: Stage;
  jobs: TextureJobs;
  /** the model shown, at print size (mm) */
  mesh(): IndexedMesh | null;
  /** changes whenever the model's shape or place does: a photo lined up before no longer fits */
  modelKey(): string;
  palette(): RGB[];
  /** whether the model has paint on it already (its colours are then kept, the photos' added) */
  painted(): boolean;
  /** puts the photos' paint on, the palette with it, as one undo step; how many triangles changed */
  apply(result: PhotoPaint, palette: RGB[]): number;
  status(text: string): void;
  progress(text: string | null, fraction?: number, stop?: () => void): void;
  decode(name: string, bytes: Uint8Array): Promise<Picture>;
  /** opens Generate a picture, for a picture to project */
  generate?(): void;
}

interface Pair { image: [number, number]; world: Vec3 | null }

interface Photo {
  id: number;
  name: string;
  picture: Picture;
  /** the picture, drawn once, shown over the view */
  canvas: HTMLCanvasElement;
  /** where it sits over the view */
  overlay: Overlay;
  opacity: number;
  /** the camera it was taken with, once lined up or solved */
  camera: Pinhole | null;
  /** the model as it was then (modelKey) */
  key: string;
  how: string;
  /** the view it was lined up in, to go back to */
  view: { position: Vec3; target: Vec3 } | null;
  pairs: Pair[];
}

type Mode = 'line' | 'points';

let ids = 0;

export class PhotoTool {
  readonly element: HTMLElement;
  readonly photos: Photo[] = [];
  private host: PhotoHost;
  private active: Photo | null = null;
  private mode: Mode = 'line';
  private layer: HTMLElement;
  private markers: HTMLElement;
  private list: HTMLElement;
  private edit: HTMLElement;
  private pointsCanvas: HTMLCanvasElement;
  private pairsList: HTMLElement;
  private keepChips: HTMLElement;
  private result: HTMLElement;
  private keep: string[] = [];
  private paletteMode: 'suggest' | 'current' = 'suggest';
  private colours = 6;
  private vivid = DEFAULT_SETTINGS.vivid;
  private moving = false;
  private picking = false;
  private down: { x: number; y: number; t: number } | null = null;
  private drag: { x: number; y: number; ox: number; oy: number; angle: number; turn: boolean } | null = null;
  /** the last painting: what it did (for the smoke test) */
  last: { photos: number; changed: number; palette: string[]; seen: number } | null = null;
  busy = false;

  constructor(host: PhotoHost) {
    this.host = host;
    const stageHost = host.stage.renderer.domElement.parentElement!;
    // the photo over the view, and the points clicked on the model
    this.layer = h('div', { class: 'photo-layer hidden' });
    this.markers = h('div', { class: 'photo-markers' });
    stageHost.append(this.layer, this.markers);
    this.list = h('ul', { class: 'photo-list', id: 'photo-list' });
    this.edit = h('div', { class: 'photo-edit', id: 'photo-edit' });
    this.pointsCanvas = h('canvas', { class: 'photo-points', id: 'photo-points', title: 'Click a point on the photo, then the same point on the model' });
    this.pairsList = h('ol', { class: 'photo-pairs', id: 'photo-pairs' });
    this.keepChips = h('div', { class: 'photo-keep', id: 'photo-keep' });
    this.result = h('p', { class: 'small muted', id: 'photo-result' });
    const file = h('input', { type: 'file', accept: 'image/*,.png,.jpg,.jpeg,.webp,.bmp,.tga', multiple: true, id: 'photo-file', onchange: async () => {
      for (const f of Array.from(file.files ?? [])) await this.addBytes(f.name, new Uint8Array(await f.arrayBuffer()));
      file.value = '';
    } });
    this.element = h('div', { class: 'photo-panel hidden', id: 'photo-panel', role: 'dialog', 'aria-label': 'Paint from photos' },
      h('header', null, h('h3', null, 'Paint from photos'), h('button', { type: 'button', class: 'icon', 'aria-label': 'Close', onclick: () => this.close() }, '✕')),
      h('p', { class: 'small muted' }, 'Photos of the model from any side (or a picture of how it should look). Line each up with the model, then paint: every part a photo sees takes its colours.'),
      h('div', { class: 'row' },
        h('label', { class: 'btn file-btn' }, file, 'Add a photo…'),
        host.generate ? h('button', { type: 'button', onclick: () => host.generate!() }, 'Generate one…') : null),
      this.list, this.edit,
      this.coloursSection(),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', id: 'photo-paint-go', onclick: () => void this.paint() }, 'Paint from the photos')),
      this.result);
    stageHost.append(this.element);
    this.wireView(stageHost);
    host.stage.controls.addEventListener('change', () => this.placeMarkers());
    new ResizeObserver(() => this.placeLayer()).observe(stageHost);
    this.render();
  }

  get open(): boolean { return !this.element.classList.contains('hidden'); }

  show(): void {
    this.element.classList.remove('hidden');
    this.layer.classList.toggle('hidden', !this.active);
    this.markers.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.element.classList.add('hidden');
    this.layer.classList.add('hidden');
    this.markers.classList.add('hidden');
    this.setMoving(false);
  }

  // ---------- photos ----------

  /** Adds a picture (a file's bytes) as a photo, and makes it the one being lined up. */
  async addBytes(name: string, bytes: Uint8Array): Promise<Photo | null> {
    try {
      return this.addPicture(name, await this.host.decode(name, bytes));
    } catch (e) {
      this.host.status(`${name} couldn't be read: ${(e as Error).message}`);
      return null;
    }
  }

  addPicture(name: string, picture: Picture): Photo {
    const canvas = h('canvas', { class: 'photo-image' });
    canvas.width = picture.width; canvas.height = picture.height;
    const data = new Uint8ClampedArray(picture.data.length);
    data.set(picture.data);
    canvas.getContext('2d')!.putImageData(new ImageData(data, picture.width, picture.height), 0, 0);
    const photo: Photo = { id: ++ids, name, picture, canvas, overlay: this.fit(picture), opacity: 0.5, camera: null, key: '', how: 'Not lined up yet', view: null, pairs: [] };
    this.photos.push(photo);
    this.select(photo);
    this.host.status(`${name}: line it up with the model, by moving the photo and the view or by matching points.`);
    return photo;
  }

  remove(p: Photo): void {
    const i = this.photos.indexOf(p);
    if (i >= 0) this.photos.splice(i, 1);
    if (this.active === p) this.select(this.photos[this.photos.length - 1] ?? null);
    else this.render();
  }

  /** Makes a photo the one shown over the view; one lined up already puts the view back where it was. */
  select(p: Photo | null): void {
    this.active = p;
    this.picking = false;
    if (p) {
      this.layer.replaceChildren(p.canvas);
      if (p.camera && this.fits(p)) this.goTo(p);
    } else this.layer.replaceChildren();
    this.layer.classList.toggle('hidden', !p || !this.open);
    this.placeLayer();
    this.render();
  }

  private fits(p: Photo): boolean { return !!p.camera && p.key === this.host.modelKey(); }

  /** The photo as big as fits the view, in its middle. */
  private fit(pic: Picture): Overlay {
    const st = this.host.stage;
    const scale = Math.min(st.width / pic.width, st.height / pic.height);
    return { x: st.width / 2, y: st.height / 2, scale: scale > 0 && Number.isFinite(scale) ? scale : 1, angle: 0 };
  }

  private placeLayer(): void {
    const p = this.active;
    if (!p) return;
    const o = p.overlay, c = p.canvas;
    c.style.width = `${p.picture.width}px`;
    c.style.height = `${p.picture.height}px`;
    c.style.opacity = String(p.opacity);
    c.style.transform = `translate(${o.x - p.picture.width / 2}px, ${o.y - p.picture.height / 2}px) rotate(${o.angle}rad) scale(${o.scale})`;
    this.placeMarkers();
  }

  // ---------- the view ----------

  private viewNow() {
    const st = this.host.stage;
    // a photo is lined up with a camera in perspective: the flat view goes back to perspective first
    st.setOrthographic(false);
    const cam = st.perspectiveCamera;
    cam.updateMatrixWorld();
    return { view: cam.matrixWorldInverse.elements, fov: cam.fov, width: st.width, height: st.height };
  }

  /** The camera of the photo shown, as it lies over the view now. */
  cameraNow(p = this.active): Pinhole | null {
    return p ? viewCamera(this.viewNow(), p.overlay, p.picture) : null;
  }

  /** Keeps the photo's line-up over the view as its camera. */
  keepLineUp(p = this.active): void {
    if (!p || !this.host.mesh()) return;
    const st = this.host.stage;
    p.camera = this.cameraNow(p);
    p.key = this.host.modelKey();
    p.how = 'Lined up with the view';
    p.view = { position: st.camera.position.toArray() as Vec3, target: st.controls.target.toArray() as Vec3 };
    this.host.status(`${p.name} is lined up. Add photos from other sides, or paint.`);
    this.render();
  }

  /** Puts the view where the photo's camera was, the photo over it. */
  private goTo(p: Photo): void {
    const st = this.host.stage;
    st.setOrthographic(false);
    if (p.view) {
      st.camera.position.fromArray(p.view.position);
      st.controls.target.fromArray(p.view.target);
      st.controls.update();
      // the overlay is as it was when lined up, unless the view's size changed since
      if (p.how.startsWith('Solved')) this.overlayFrom(p);
    } else this.overlayFrom(p);
    st.render();
    this.placeLayer();
  }

  /** The view and overlay a solved camera gives. */
  private overlayFrom(p: Photo): void {
    if (!p.camera) return;
    const st = this.host.stage;
    st.setOrthographic(false);
    const v = viewOf(p.camera, p.picture, { fov: st.perspectiveCamera.fov, width: st.width, height: st.height });
    const mesh = this.host.mesh();
    let centre: Vec3 = [0, 0, 0];
    if (mesh) {
      const box = new THREE.Box3().setFromArray(mesh.positions);
      centre = box.getCenter(new THREE.Vector3()).toArray() as Vec3;
    }
    const along = (centre[0] - v.position[0]) * v.forward[0] + (centre[1] - v.position[1]) * v.forward[1] + (centre[2] - v.position[2]) * v.forward[2];
    const d = Math.max(along, 1);
    st.camera.position.fromArray(v.position);
    st.controls.target.set(v.position[0] + v.forward[0] * d, v.position[1] + v.forward[1] * d, v.position[2] + v.forward[2] * d);
    st.controls.update();
    p.overlay = v.overlay;
    p.view = { position: v.position, target: st.controls.target.toArray() as Vec3 };
  }

  /** A view pixel on the model: the point there, or null. */
  private pickModel(x: number, y: number): Vec3 | null {
    const st = this.host.stage;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / st.width) * 2 - 1, 1 - (y / st.height) * 2), st.camera);
    const hit = ray.intersectObject(st.content, true).find((i) => (i.object as THREE.Mesh).isMesh && i.face);
    return hit ? (hit.point.toArray() as Vec3) : null;
  }

  private wireView(stageHost: HTMLElement): void {
    const view = this.host.stage.renderer.domElement;
    // a click on the model (not a drag to turn the view) while a photo point waits for its model point
    view.addEventListener('pointerdown', (e) => {
      this.down = this.open && this.mode === 'points' && e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    });
    view.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || !this.active || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 700) return;
      const r = view.getBoundingClientRect();
      this.clickModel(e.clientX - r.left, e.clientY - r.top);
    });
    // dragging the photo itself, when that is on: drag to move, Shift-drag to turn, the wheel to scale
    this.layer.addEventListener('pointerdown', (e) => {
      const p = this.active;
      if (!p || !this.moving) return;
      e.preventDefault();
      this.layer.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, y: e.clientY, ox: p.overlay.x, oy: p.overlay.y, angle: p.overlay.angle, turn: e.shiftKey };
    });
    this.layer.addEventListener('pointermove', (e) => {
      const p = this.active, d = this.drag;
      if (!p || !d) return;
      if (d.turn) {
        const r = stageHost.getBoundingClientRect();
        const a0 = Math.atan2(d.y - r.top - d.oy, d.x - r.left - d.ox), a1 = Math.atan2(e.clientY - r.top - d.oy, e.clientX - r.left - d.ox);
        p.overlay.angle = d.angle + a1 - a0;
      } else { p.overlay.x = d.ox + e.clientX - d.x; p.overlay.y = d.oy + e.clientY - d.y; }
      this.lineUpChanged();
    });
    const end = () => { this.drag = null; };
    this.layer.addEventListener('pointerup', end);
    this.layer.addEventListener('pointercancel', end);
    this.layer.addEventListener('wheel', (e) => {
      const p = this.active;
      if (!p || !this.moving) return;
      e.preventDefault();
      const r = stageHost.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top, k = Math.exp(-e.deltaY * 0.0015);
      p.overlay.x = mx + (p.overlay.x - mx) * k;
      p.overlay.y = my + (p.overlay.y - my) * k;
      p.overlay.scale *= k;
      this.lineUpChanged();
    }, { passive: false });
  }

  /** The photo moved over the view by hand: what was lined up is not any more. */
  private lineUpChanged(): void {
    const p = this.active;
    if (!p) return;
    if (p.camera && p.how !== 'Not lined up yet') { p.camera = null; p.how = 'Moved: use the line-up again'; this.renderList(); }
    this.placeLayer();
    this.syncSliders();
  }

  private setMoving(on: boolean): void {
    this.moving = on;
    this.layer.classList.toggle('moving', on);
    const box = this.edit.querySelector<HTMLInputElement>('#photo-move');
    if (box) box.checked = on;
  }

  // ---------- matching points ----------

  /** A click on the photo (picture pixels): a new pair's photo point, or a colour to keep. */
  clickPhoto(x: number, y: number): void {
    const p = this.active;
    if (!p) return;
    if (this.picking) {
      const i = ((Math.floor(y) * p.picture.width) + Math.floor(x)) * 4, d = p.picture.data;
      const c = hex([d[i], d[i + 1], d[i + 2]]);
      if (!this.keep.includes(c) && this.keep.length < MAX_COLOURS) this.keep.push(c);
      this.picking = false;
      this.render();
      return;
    }
    const open = p.pairs.find((q) => !q.world);
    if (open) open.image = [x, y];
    else p.pairs.push({ image: [x, y], world: null });
    this.host.status(`Point ${p.pairs.length} on the photo: now click the same point on the model.`);
    this.renderPoints();
  }

  /** A click on the model, for the pair waiting for its model point. */
  clickModel(x: number, y: number): void {
    const p = this.active;
    const open = p?.pairs.find((q) => !q.world);
    if (!p || !open) return;
    const at = this.pickModel(x, y);
    if (!at) { this.host.status('Click on the model itself.'); return; }
    open.world = at;
    const n = p.pairs.filter((q) => q.world).length;
    this.host.status(n < 3 ? `${n} of at least 3 points matched.` : `${n} points matched: Solve the camera, or match more (6 or more solve it outright).`);
    this.renderPoints();
  }

  /** Adds a whole pair (for tests and scripts). */
  addPair(image: [number, number], world: Vec3): void {
    this.active?.pairs.push({ image, world });
    this.renderPoints();
  }

  /** Solves the photo's camera from its matched points, and puts the view where it was. */
  solve(p = this.active): boolean {
    if (!p) return false;
    const pairs: PointPair[] = p.pairs.filter((q): q is { image: [number, number]; world: Vec3 } => !!q.world);
    try {
      const guess = this.fits(p) ? p.camera : this.cameraNow(p);
      const s = solveCamera(pairs, guess);
      p.camera = s.camera;
      p.key = this.host.modelKey();
      p.how = `Solved from ${pairs.length} points, within ${s.rms < 10 ? s.rms.toFixed(1) : Math.round(s.rms)} px`;
      p.view = null;
      this.overlayFrom(p);
      this.host.stage.render();
      this.placeLayer();
      const worst = Math.max(...s.errors);
      this.host.status(worst > Math.max(8, 0.02 * Math.max(p.picture.width, p.picture.height))
        ? `${p.name}: solved, but point ${s.errors.indexOf(worst) + 1} lands ${Math.round(worst)} px from where it was clicked: check it is the same point on both.`
        : `${p.name} is lined up from its points; the view is where the photo was taken from.`);
      this.render();
      return true;
    } catch (e) {
      this.host.status((e as Error).message);
      return false;
    }
  }

  private placeMarkers(): void {
    const p = this.active;
    if (!p || this.mode !== 'points' || !this.open) { this.markers.replaceChildren(); return; }
    const st = this.host.stage, v = new THREE.Vector3();
    this.markers.replaceChildren(...p.pairs.flatMap((q, i) => {
      if (!q.world) return [];
      v.fromArray(q.world).project(st.camera);
      if (v.z > 1) return [];
      return [h('span', { class: 'photo-marker', style: { left: `${((v.x + 1) / 2) * st.width}px`, top: `${((1 - v.y) / 2) * st.height}px` } }, String(i + 1))];
    }));
  }

  // ---------- painting ----------

  /** The photos lined up with the model as it is. */
  ready(): Photo[] { return this.photos.filter((p) => this.fits(p)); }

  async paint(): Promise<boolean> {
    const mesh = this.host.mesh();
    if (!mesh) { this.host.status('Open a model first.'); return false; }
    const ready = this.ready();
    if (!ready.length) {
      this.host.status(this.photos.length ? 'Line a photo up with the model first: Use this line-up, or match points and Solve.' : 'Add a photo first.');
      return false;
    }
    if (this.busy) return false;
    this.busy = true;
    const host = this.host, jobs = host.jobs;
    const views = ready.map((p) => ({ picture: p.picture, camera: p.camera! }));
    const key = `${host.modelKey()}|${ready.map((p) => `${p.id}:${JSON.stringify(p.camera)}`).join(';')}`;
    const go = $btn(this.element, '#photo-paint-go');
    go.disabled = true;
    const t0 = performance.now();
    host.progress('Painting from the photos…', 0.02, () => jobs.cancel());
    try {
      let palette: RGB[];
      if (this.paletteMode === 'current') palette = host.palette().slice();
      else {
        const s = await jobs.photoSuggest(key, views, { colours: this.colours, vivid: this.vivid, keep: this.keep }, (f, m) => host.progress(m, f * 0.4));
        palette = host.painted() ? joinPalettes(host.palette(), s.palette).palette : s.palette;
      }
      const r = await jobs.photoPaint(key, views, { palette: palette.map(hex), vivid: this.vivid }, (f, m) => host.progress(m, 0.4 + f * 0.58));
      const changed = host.apply(r, palette);
      const seen = r.seen.reduce((s, v) => s + v, 0);
      this.last = { photos: ready.length, changed, palette: palette.map(hex), seen };
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      this.result.textContent = `Painted from ${ready.length === 1 ? 'the photo' : `${ready.length} photos`}: ${seen.toLocaleString()} triangles seen, ${changed.toLocaleString()} changed, ${r.splitFaces.toLocaleString()} split where colours meet (${secs} s). Undo takes it off.`
        + (r.notes.length ? ` ${r.notes.join(' ')}` : '');
      host.status('Painted from the photos. Undo takes it off; touch it up on Paint.');
      return true;
    } catch (e) {
      host.status(e instanceof Cancelled ? 'Painting stopped.' : `Painting from the photos failed: ${(e as Error).message}`);
      return false;
    } finally {
      this.busy = false;
      go.disabled = false;
      host.progress(null);
    }
  }

  // ---------- the panel ----------

  private coloursSection(): HTMLElement {
    const count = h('input', { type: 'number', min: 1, max: MAX_COLOURS, step: 1, value: String(this.colours), id: 'photo-colours', onchange: () => { this.colours = Math.max(1, Math.min(MAX_COLOURS, Math.round(Number(count.value)) || 1)); count.value = String(this.colours); } });
    const vivid = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: String(this.vivid), id: 'photo-vivid', oninput: () => { this.vivid = Number(vivid.value); } });
    const radio = (value: 'suggest' | 'current', label: string, title: string) => h('label', { title },
      h('input', { type: 'radio', name: 'photo-palette', value, checked: this.paletteMode === value, onchange: () => { this.paletteMode = value; this.render(); } }), label);
    return h('div', { class: 'photo-colours' },
      h('h4', null, 'Colours'),
      radio('suggest', 'Suggested from the photos', 'Chosen from what the photos show of the model, and added to the colours it is painted in'),
      h('div', { class: 'photo-row' }, h('span', null, 'Colours'), count),
      h('div', { class: 'photo-row', title: 'How much small, colourful areas count against big shaded ones' }, h('span', null, 'Vivid colours'), vivid),
      h('div', { class: 'photo-pick-row' }, h('button', { type: 'button', id: 'photo-pick', title: 'Then click the photo (under Match points) for a colour that has to stay', onclick: () => { this.picking = !this.picking; if (this.picking) this.setMode('points'); this.render(); } }, 'Pick a colour to keep'), this.keepChips),
      radio('current', 'The colours the model has', 'Each part of the photos takes the nearest of the model\'s colours'));
  }

  private setMode(m: Mode): void {
    this.mode = m;
    if (m === 'points') this.setMoving(false);
    this.render();
  }

  private syncSliders(): void {
    const p = this.active;
    if (!p) return;
    const set = (id: string, v: number) => { const el = this.edit.querySelector<HTMLInputElement>(id); if (el && document.activeElement !== el) el.value = String(v); };
    set('#photo-size', Math.log2(p.overlay.scale));
    set('#photo-turn', Math.round((p.overlay.angle * 180) / Math.PI));
    set('#photo-opacity', p.opacity);
  }

  render(): void {
    this.renderList();
    this.renderEdit();
    this.keepChips.replaceChildren(...this.keep.map((c) => h('span', { class: 'photo-chip' }, h('i', { style: { background: c } }), `📌 ${c.toUpperCase()}`,
      h('button', { type: 'button', class: 'chip-x', title: 'Let it go', onclick: () => { this.keep = this.keep.filter((k) => k !== c); this.render(); } }, '×'))));
    $btn(this.element, '#photo-pick').classList.toggle('active', this.picking);
    for (const el of this.element.querySelectorAll<HTMLInputElement>('#photo-colours, #photo-vivid, #photo-pick')) el.disabled = this.paletteMode !== 'suggest';
  }

  private renderList(): void {
    const stale = (p: Photo) => !!p.camera && p.key !== this.host.modelKey();
    this.list.replaceChildren(...this.photos.map((p) => {
      const thumb = h('canvas', { class: 'photo-thumb' });
      const k = 40 / Math.max(p.picture.width, p.picture.height);
      thumb.width = Math.max(1, Math.round(p.picture.width * k)); thumb.height = Math.max(1, Math.round(p.picture.height * k));
      thumb.getContext('2d')!.drawImage(p.canvas, 0, 0, thumb.width, thumb.height);
      return h('li', { class: `photo-item ${p === this.active ? 'active' : ''}`, 'data-id': String(p.id), onclick: () => { if (p !== this.active) this.select(p); } },
        thumb,
        h('div', null, h('b', null, p.name), h('span', { class: `small ${this.fits(p) ? 'ok' : 'muted'}` }, stale(p) ? 'The model changed since: line it up again' : p.how)),
        h('button', { type: 'button', class: 'icon', title: 'Remove this photo', 'aria-label': 'Remove', onclick: (e: Event) => { e.stopPropagation(); this.remove(p); } }, '×'));
    }));
  }

  private renderEdit(): void {
    const p = this.active;
    if (!p) { this.edit.replaceChildren(); this.placeMarkers(); return; }
    const seg = h('div', { class: 'segmented photo-modes' },
      h('button', { type: 'button', class: this.mode === 'line' ? 'active' : '', onclick: () => this.setMode('line') }, 'Line up'),
      h('button', { type: 'button', class: this.mode === 'points' ? 'active' : '', id: 'photo-mode-points', onclick: () => this.setMode('points') }, 'Match points'));
    const slider = (id: string, label: string, min: number, max: number, step: number, value: number, set: (v: number) => void) => {
      const input = h('input', { type: 'range', id, min, max, step, value: String(value), oninput: () => set(Number(input.value)) });
      return h('div', { class: 'photo-row' }, h('span', null, label), input);
    };
    let body: HTMLElement;
    if (this.mode === 'line') {
      body = h('div', null,
        h('p', { class: 'small muted' }, 'Turn and zoom the view, and move, scale and turn the photo, until the model and the photo agree. Then use the line-up.'),
        slider('photo-opacity', 'See-through', 0.1, 1, 0.05, p.opacity, (v) => { p.opacity = v; this.placeLayer(); }),
        slider('photo-size', 'Size', -3, 3, 0.01, Math.log2(p.overlay.scale), (v) => {
          // scaled about the view's middle
          const st = this.host.stage, k = 2 ** v / p.overlay.scale;
          p.overlay.x = st.width / 2 + (p.overlay.x - st.width / 2) * k; p.overlay.y = st.height / 2 + (p.overlay.y - st.height / 2) * k;
          p.overlay.scale = 2 ** v;
          this.lineUpChanged();
        }),
        slider('photo-turn', 'Turn', -180, 180, 1, Math.round((p.overlay.angle * 180) / Math.PI), (v) => { p.overlay.angle = (v * Math.PI) / 180; this.lineUpChanged(); }),
        h('label', { class: 'photo-check', title: 'On: drag the photo to move it, Shift-drag to turn it, scroll to scale it. Off: the view turns as usual.' },
          h('input', { type: 'checkbox', id: 'photo-move', checked: this.moving, onchange: (e: Event) => this.setMoving((e.target as HTMLInputElement).checked) }), 'Drag the photo (not the view)'),
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => { p.overlay = this.fit(p.picture); this.lineUpChanged(); } }, 'Fit to the view'),
          this.fits(p) ? h('button', { type: 'button', title: 'Put the view back where this photo was lined up', onclick: () => this.goTo(p) }, 'Back to its view') : null,
          h('button', { type: 'button', class: 'primary', id: 'photo-keep-lineup', onclick: () => this.keepLineUp(p) }, 'Use this line-up')));
    } else {
      const c = this.pointsCanvas;
      body = h('div', null,
        h('p', { class: 'small muted', id: 'photo-points-info' }, this.picking ? 'Click the photo for a colour to keep.' : 'Click a point on the photo, then the same point on the model (turn the view between, as you like). At least 3; 6 or more spread about solve the camera outright.'),
        c, this.pairsList,
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'primary', id: 'photo-solve', disabled: p.pairs.filter((q) => q.world).length < 3, onclick: () => this.solve(p) }, 'Solve the camera'),
          h('button', { type: 'button', onclick: () => { p.pairs = []; this.renderPoints(); } }, 'Clear the points')));
      c.onclick = (e) => {
        const r = c.getBoundingClientRect();
        this.clickPhoto(((e.clientX - r.left) / r.width) * p.picture.width, ((e.clientY - r.top) / r.height) * p.picture.height);
      };
    }
    this.edit.replaceChildren(seg, body);
    this.layer.classList.toggle('hidden', !this.open);
    if (this.mode === 'points') this.renderPoints();
    else this.placeMarkers();
  }

  private renderPoints(): void {
    const p = this.active;
    if (!p || this.mode !== 'points') return;
    const c = this.pointsCanvas;
    const k = Math.min(1, 520 / Math.max(p.picture.width, p.picture.height));
    c.width = Math.max(1, Math.round(p.picture.width * k)); c.height = Math.max(1, Math.round(p.picture.height * k));
    const g = c.getContext('2d')!;
    g.drawImage(p.canvas, 0, 0, c.width, c.height);
    g.font = 'bold 12px system-ui, sans-serif';
    p.pairs.forEach((q, i) => {
      const x = q.image[0] * k, y = q.image[1] * k;
      g.fillStyle = q.world ? '#e0592a' : '#ffffff';
      g.strokeStyle = '#000';
      g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.strokeText(String(i + 1), x + 7, y - 6); g.fillText(String(i + 1), x + 7, y - 6);
    });
    this.pairsList.replaceChildren(...p.pairs.map((q, i) => h('li', null,
      `${Math.round(q.image[0])}, ${Math.round(q.image[1])} → ${q.world ? q.world.map((v) => v.toFixed(1)).join(', ') : 'click it on the model'}`,
      h('button', { type: 'button', class: 'chip-x', title: 'Take this point away', onclick: () => { p.pairs.splice(i, 1); this.renderPoints(); } }, '×'))));
    const solveBtn = this.edit.querySelector<HTMLButtonElement>('#photo-solve');
    if (solveBtn) solveBtn.disabled = p.pairs.filter((q) => q.world).length < 3;
    this.placeMarkers();
  }
}

const $btn = (root: HTMLElement, sel: string) => root.querySelector<HTMLButtonElement>(sel)!;
