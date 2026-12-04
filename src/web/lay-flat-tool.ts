// Lay flat, a tool of the Model workspace (the rail beside Least support, and
// Orientation in the panel): while it is up, the flat region under the
// pointer is tinted (the faces joined to the one there, facing its way within
// a few degrees: core/lay-flat.ts), and a click turns the whole model so that
// region faces straight down; the model then stands on the bed as every turn
// leaves it, and the tool puts itself down. Escape puts it down without
// turning. While it is up a left click is the tool's (the view turns with the
// right button, as with Measure) and the other tools leave the click alone.
// With the section view on, the click lands on the surface that shows.

import type { Stage } from './stage.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { M3 } from '../core/orient.ts';
import { Selector } from '../core/clean/select.ts';
import { flatRegion, regionDirection, turnTo } from '../core/lay-flat.ts';
import { FaceFinder, FaceOverlay } from './face-overlay.ts';

export interface LayFlatHost {
  stage: Stage;
  /** the model shown, as it is placed now (null: none, or not to be turned now) */
  mesh(): IndexedMesh | null;
  /** changes whenever the model's vertices move */
  stamp(): number;
  /** the view is being moved with the left button (H, Space): the clicks are the view's */
  blocked(): boolean;
  /** turns the model by R (after its own turn), as a step Undo takes back */
  lay(R: M3, what: string): void;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
  /** taken up or put down */
  changed(): void;
}

/** faces past which the model's surfaces are worked out behind a progress line */
const SLOW_FACES = 300_000;

const PROMPT = 'Lay flat: point at a flat face of the model and click. The model turns so that face lies on the bed.';

/** A few distances between the model's vertices, over the first: the same however it is turned or sized, other when it is posed or remade. */
function shapeKey(P: ArrayLike<number>): string {
  const nv = (P.length / 3) | 0;
  if (nv < 2) return String(nv);
  const d = (i: number, j: number) => Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 1] - P[j * 3 + 1], P[i * 3 + 2] - P[j * 3 + 2]);
  const parts: string[] = [];
  let ref = 0;
  for (let k = 0; k < 24; k++) {
    const i = Math.floor(((k * 7919) % 104729) / 104729 * nv), j = Math.floor((((k + 1) * 15485863) % 104729) / 104729 * nv);
    const v = d(i, j);
    if (!ref && v > 0) ref = v;
    parts.push(ref ? (v / ref).toFixed(5) : '0');
  }
  return `${nv}:${parts.join(',')}`;
}

export class LayFlatTool {
  private on = false;
  private finder = new FaceFinder();
  private overlay: FaceOverlay;
  private sel: { selector: Selector; positions: ArrayLike<number>; triangles: ArrayLike<number>; key: string } | null = null;
  /** the region tinted now (one byte a face) and the stamp it was found at */
  private region: { faces: Int32Array; mask: Uint8Array; stamp: number; mesh: IndexedMesh } | null = null;
  private hoverQueued: [number, number] | null = null;

  constructor(private host: LayFlatHost) {
    this.overlay = new FaceOverlay(host.stage, 0x5aa9ff, 0.5);
    const canvas = host.stage.renderer.domElement;
    // caught before the workspace's own tools and the view's controls: while it is up a left click is Lay flat's
    window.addEventListener('pointerdown', (e) => {
      if (!this.on || e.button !== 0 || e.target !== canvas || this.host.blocked()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const [x, y] = this.xy(e);
      this.click(x, y);
    }, { capture: true });
    window.addEventListener('pointermove', (e) => {
      if (!this.on || e.buttons || e.target !== canvas) return;
      if (!this.hoverQueued) requestAnimationFrame(() => { const p = this.hoverQueued; this.hoverQueued = null; if (p && this.on) this.hoverAt(p[0], p[1]); });
      this.hoverQueued = this.xy(e);
    }, { capture: true });
    canvas.addEventListener('pointerleave', () => this.clearRegion());
  }

  get active(): boolean { return this.on; }
  /** the faces tinted now (the smoke checks read it) */
  get tinted(): number { return this.region?.faces.length ?? 0; }

  async setActive(on: boolean): Promise<void> {
    if (on && !this.host.mesh()) on = false;
    if (on === this.on) return;
    this.on = on;
    this.clearRegion();
    this.host.changed();
    if (!on) return;
    this.host.status(PROMPT);
    const mesh = this.host.mesh();
    if (mesh && !this.ready(mesh) && mesh.triangles.length / 3 > SLOW_FACES) {
      // the model's surfaces and its ray index worked out once, before the first hover
      this.host.progress('Getting the model ready to lay flat…', 0.3);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      try { this.selector(mesh); this.finder.at(this.host.stage, mesh, this.host.stamp(), -1, -1); } finally { this.host.progress(null); }
    }
  }

  private xy(e: PointerEvent): [number, number] {
    const r = this.host.stage.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private ready(mesh: IndexedMesh): boolean {
    return !!this.sel && this.sel.positions === mesh.positions && this.sel.triangles === mesh.triangles && this.sel.key === shapeKey(mesh.positions);
  }

  /** The faces' neighbours of the model shown: kept while it is only turned or sized (the angles between its faces stay). */
  private selector(mesh: IndexedMesh): Selector {
    if (!this.ready(mesh)) this.sel = { selector: new Selector(mesh), positions: mesh.positions, triangles: mesh.triangles, key: shapeKey(mesh.positions) };
    return this.sel!.selector;
  }

  /** The flat region under (x, y) of the view, or null. */
  private regionAt(x: number, y: number): { faces: Int32Array; mesh: IndexedMesh; stamp: number; face: number } | null {
    const mesh = this.host.mesh();
    if (!mesh) return null;
    const stamp = this.host.stamp();
    const hit = this.finder.at(this.host.stage, mesh, stamp, x, y);
    if (!hit) return null;
    const r = this.region;
    // still over the region tinted: the same region
    if (r && r.mesh === mesh && r.stamp === stamp && r.mask[hit.face]) return { faces: r.faces, mesh, stamp, face: hit.face };
    return { faces: flatRegion(this.selector(mesh), hit.face), mesh, stamp, face: hit.face };
  }

  private hoverAt(x: number, y: number) {
    const found = this.regionAt(x, y);
    if (!found) { this.clearRegion(); return; }
    if (this.region && found.faces === this.region.faces) return;
    // one byte a face, kept for the model and cleared of the region before
    const n = found.mesh.triangles.length / 3;
    let mask = this.region?.mask;
    if (mask && mask.length === n && this.region) for (const f of this.region.faces) mask[f] = 0;
    else mask = new Uint8Array(n);
    for (const f of found.faces) mask[f] = 1;
    this.region = { faces: found.faces, mask, stamp: found.stamp, mesh: found.mesh };
    const select = getComputedStyle(document.documentElement).getPropertyValue('--select').trim();
    if (select) this.overlay.colour(select);
    this.overlay.show(found.mesh, found.faces);
  }

  private clearRegion() {
    if (!this.region) return;
    this.region = null;
    this.overlay.show(null, null);
  }

  private click(x: number, y: number) {
    const found = this.regionAt(x, y);
    if (!found) { this.host.status('Lay flat: click on the model, on the face to lay on the bed. Esc puts Lay flat down.'); return; }
    this.layRegion(found.mesh, found.faces);
  }

  /** Lay the face picked by the context menu flat, with the same region as the tool. */
  layFace(face: number): void {
    const mesh = this.host.mesh();
    if (!mesh || this.host.blocked() || face < 0 || face >= mesh.triangles.length / 3) return;
    this.layRegion(mesh, flatRegion(this.selector(mesh), face));
  }

  private layRegion(mesh: IndexedMesh, faces: Int32Array): void {
    const n = regionDirection(mesh, faces);
    this.clearRegion();
    void this.setActive(false);
    if (!n) { this.host.status('That face has no clear direction to lay it flat by (its sides face opposite ways). Try another face.'); return; }
    if (n[2] < -1 + 1e-9) { this.host.status('That face lies flat on the bed already.'); return; }
    const deg = (Math.acos(Math.max(-1, Math.min(1, -n[2]))) * 180) / Math.PI;
    const R = turnTo(n);
    this.host.lay(R, `Laid flat: turned ${deg < 1 ? deg.toFixed(1) : deg.toFixed(0)}° so the face clicked (${faces.length.toLocaleString('en-GB')} triangle${faces.length === 1 ? '' : 's'}) lies on the bed. Undo takes it back.`);
  }
}
