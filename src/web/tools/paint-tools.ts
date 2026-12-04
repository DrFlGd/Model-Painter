// The Paint tab's extra tools, kept apart from main.ts: symmetry, protected
// colours and "paint only on", brush tips, the eraser and pen pressure, and
// the tools Line, Shape, Band, Height, Pattern, Parts and Clean up, plus
// replace, merge and sort for the palette. The painting itself is in
// core/paint-ops; this builds the controls (into the Paint tab), draws the
// previews in the view, and turns clicks into one undo step each. main.ts
// hands every brush dab, fill and stamp through here (`dab`, `fill`,
// `stamp`) so symmetry and protection apply to its own tools too.

import { areaWords, lengthNumber, lengthUnit, lengthWords } from '../units.ts';
import { lengthBox } from '../length-boxes.ts';
import * as THREE from 'three';
import type { Stage } from '../stage.ts';
import type { PaintView } from '../paint-view.ts';
import type { Hit, Picker } from '../pick.ts';
import { dialog } from '../prepare-image.ts';
import type { RGB } from '../../core/colour.ts';
import { bounds, type V3 } from '../../core/mesh.ts';
import type { LabelImage } from '../../core/paint-model.ts';
import type { FillRule } from '../../core/paint-fill.ts';
import { allowed, paintField, type Field } from '../../core/paint-ops/field.ts';
import { applyDir, IDENTITY, symmetricField, symmetryTransforms, type Affine } from '../../core/paint-ops/symmetry.ts';
import { otherSides, symmetricDab } from '../../core/paint-ops/mirror-hit.ts';
import { bandField, circleSdf, outlineSdf, pathSegments, polygonSdf, rectSdf, SegmentIndex, shapeField, surfaceFrame, tipField, tubeField, type Frame, type Sdf2, type Tip } from '../../core/paint-ops/shapes.ts';
import { facesNear, surfacePath, type SurfacePoint } from '../../core/paint-ops/geodesic.ts';
import { heightField, slopeField, type HeightBand } from '../../core/paint-ops/height.ts';
import { patternField, PATTERNS, type PatternKind } from '../../core/paint-ops/pattern.ts';
import { growColour, removeSpecks, smoothBorders } from '../../core/paint-ops/cleanup.ts';
import { autoSegment, colourParts, smartPart, type SmartPart } from '../../core/paint-ops/segment.ts';
import { applyColourChange, mergeColours, replaceColour, sortByCoverage, swapColours } from '../../core/paint-ops/palette-ops.ts';
import { guardedFill, mirroredSeeds, solidField } from '../../core/paint-ops/fill.ts';
import { paintLabelsGuarded, type ScreenView } from '../../core/paint-ops/labels.ts';
import { clipField, keptFaces } from '../../core/section.ts';
import { sectionHalfSpace } from '../section-clip.ts';
import { heart, regularPolygon, star } from '../../vendor/shapes.ts';
import { check, colourChips, colourSelect, h, segmented, slider } from './ui.ts';
import { decorateIcons, type IconName } from '../icons.ts';
import './paint-tools.css';

export interface ToolHost {
  stage: Stage;
  paint(): PaintView | null;
  picker(): Picker | null;
  active(): number;
  palette(): RGB[];
  colourName(i: number): string;
  status(text: string): void;
  /** whether a pointer press on the view is a left click to paint with (Paint tab, not moving the view) */
  canPaint(e: PointerEvent): boolean;
  /** main.ts's own tools step aside (its tool becomes 'extra') */
  stepAside(): void;
  /** after the paint changed: the numbers and the undo buttons */
  painted(): void;
  /** after the paint's palette changed (replace, merge, sort): the page takes it */
  paletteChanged(): void;
  /** after the symmetry changed: the status bar's hint shows it */
  symmetryChanged?(): void;
  /** the selection every workspace shares (select-tool.ts): one byte a triangle, 1 selected; null when nothing is */
  selection(): Uint8Array | null;
  /** the triangles hidden in the view (one byte a triangle), null when none are: no tool paints them */
  hidden(): Uint8Array | null;
  /** the Parts tool picked these triangles (null: none): they become the selection */
  select(faces: Uint8Array | null, text: string): void;
}

/** The tools symmetry applies to (main.ts's and these): not text, pictures, picking a colour or measuring. */
const SYMMETRIC_TOOLS = new Set(['brush', 'bucket', 'corners', 'line', 'shape', 'band']);
const AXES = ['X', 'Y', 'Z'] as const;
/** Each mirror in words, for its button. */
const MIRROR_TITLES = ['Left and right: mirrored across X', 'Front and back: mirrored across Y', 'Top and bottom: mirrored across Z'];

type ToolId = 'line' | 'shape' | 'band' | 'height' | 'pattern' | 'parts' | 'clean';
/** The tools under More, each with its own icon (rail.ts names the same icons over the tool's settings). */
const TOOLS: { id: ToolId; label: string; title: string; icon: IconName }[] = [
  { id: 'line', label: 'Line', title: 'Click points: a line along the surface between them (N)', icon: 'pathLine' },
  { id: 'shape', label: 'Shape', title: 'A circle, rectangle or other shape laid on the surface where you click (O)', icon: 'shapes' },
  { id: 'band', label: 'Band', title: 'A band right round the model where you click (J)', icon: 'band' },
  { id: 'height', label: 'Height', title: 'Colour by height or by how steep the surface is', icon: 'height' },
  { id: 'pattern', label: 'Pattern', title: 'Fill with stripes, checks, hexagons, dots, camouflage or cells', icon: 'pattern' },
  { id: 'parts', label: 'Parts', title: 'Pick a part of the model by its shape, then fill it or paint only inside it (P)', icon: 'splitParts' },
  { id: 'clean', label: 'Clean up', title: 'Grow, shrink or smooth a colour, remove specks', icon: 'cleanUp' },
];

const $info = (control: HTMLElement) => control.querySelector<HTMLElement>('#symmetry-info')!;
const ms = (t0: number) => { const t = performance.now() - t0; return t < 1000 ? `${t.toFixed(0)} ms` : `${(t / 1000).toFixed(1)} s`; };
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** A change shown in the view before it is kept: it is the last undo step, undone again to change or cancel it. */
class Preview {
  on = false;
  constructor(private host: ToolHost) {}
  run(what: () => void): void {
    const p = this.host.paint();
    if (!p) return;
    if (this.on) p.undo();
    p.snapshot();
    what();
    this.on = true;
    this.host.painted();
  }
  keep(): boolean { const was = this.on; this.on = false; return was; }
  cancel(): void { if (this.on) { this.host.paint()?.undo(); this.on = false; this.host.painted(); } }
  /** the step was undone or changed elsewhere: forget it without touching the paint */
  forget(): void { this.on = false; }
}

export class PaintTools {
  private host: ToolHost;
  private tool: ToolId | null = null;
  private buttons = new Map<ToolId, HTMLButtonElement>();
  private panels = new Map<ToolId, HTMLElement>();
  private overlay = new THREE.Group();
  private preview: Preview;
  private shown = false;
  // rules
  private locked = new Set<number>();
  private only = -1;
  /** the triangles the tools keep to, worked out once for a selection and what is hidden */
  private keepTo: { selection: Uint8Array | null; hidden: Uint8Array | null; key: string; set: Set<number> | null } | null = null;
  /** the mirrors on (across X, Y, Z): off when the app starts, kept while it runs */
  private mirrorAxes: [boolean, boolean, boolean] = [false, false, false];
  /** each mirror's plane, and the centre the copies turn round, moved this far from the model's middle (mm) */
  private offsets: V3 = [0, 0, 0];
  /** the mesh the offsets were set on: another model starts at its middle again */
  private offsetMesh: unknown = null;
  private pickingCentre = false;
  /** the tool in use among main.ts's own */
  private mainName = 'brush';
  // brush
  private pressure = 1;
  private pen = false;

  constructor(host: ToolHost) {
    this.host = host;
    this.preview = new Preview(host);
    this.overlay.renderOrder = 10;
    host.stage.extras.add(this.overlay);
    this.build();
    const view = host.stage.renderer.domElement;
    // in the capture phase, so the pressure is known before main.ts paints the dab
    const press = (e: PointerEvent) => { this.pen = e.pointerType === 'pen'; this.pressure = e.pressure > 0 ? e.pressure : 0.5; };
    view.addEventListener('pointerdown', press, { capture: true });
    view.addEventListener('pointermove', press, { capture: true });
    view.addEventListener('pointerdown', (e) => this.pointerDown(e));
    view.addEventListener('pointermove', (e) => this.pointerMove(e));
    view.addEventListener('pointerleave', () => { this.hover = null; this.drawOverlay(); });
    view.addEventListener('dblclick', (e) => { if (this.tool === 'line' && this.points.length) { e.preventDefault(); this.points.pop(); this.paths.pop(); this.paintLine(); } });
    window.addEventListener('keydown', (e) => this.key(e));
    // an undo or redo from the page's buttons ends a preview where it is
    for (const id of ['undo', 'redo']) document.getElementById(id)?.addEventListener('click', () => this.preview.forget(), { capture: true });
  }

  // ---------- what main.ts calls ----------

  /** main.ts chose one of its own tools (or 'extra' for one of these). */
  mainTool(t: string): void {
    if (t === 'extra') return;
    this.mainName = t;
    this.setTool(null);
  }

  /** The Paint tab shown or left. */
  setShown(on: boolean): void {
    this.shown = on;
    if (!on) { this.preview.keep(); this.pickingCentre = false; }
    this.drawOverlay();
  }

  /** After the palette changed: the colour lists again. */
  renderPalette(): void {
    const palette = this.host.palette();
    for (const s of this.colourLists) s.fill(palette, (i) => this.host.colourName(i));
    this.renderRules();
    this.renderPatternColours();
    this.renderBands();
  }

  /** A brush dab at the hit (main.ts's brushAt): the tip, eraser, pressure, symmetry and protection. */
  dab(hit: Hit, radius: number, colour: number, facing: [number, number, number] | undefined): void {
    const paint = this.host.paint();
    if (!paint) return;
    const r = Math.max(0.05, radius * (this.pen && this.brushPressure.input.checked ? Math.max(0.1, this.pressure) : 1));
    const c = this.eraser.input.checked ? 0 : colour;
    const tip = this.brushTip.value();
    const tf = this.transforms();
    const allow = this.allow();
    // with the section view on, only what shows is painted: up to the cut, split along it (each mirrored dab too)
    const cut = sectionHalfSpace();
    const picked = this.selectionSet(false);
    if (tip === 'round' && tf.length === 1 && !allow && !picked && !cut) { paint.brush(hit.point, r, c, { facing }); return; }
    const cam = this.host.stage.camera;
    const axes: V3[] = [
      new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).toArray() as V3,
      new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion).toArray() as V3,
      new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).toArray() as V3,
    ];
    const simple = tip === 'round' && !allow && !picked && !cut;
    const turn = (map: Affine | null, d: ArrayLike<number>) => (map ? applyDir(map, d[0], d[1], d[2]) : [d[0], d[1], d[2]]) as V3;
    // with symmetry, the dab again where its mirror image meets the surface (mirror-hit.ts), seen from the mirrored camera:
    // a side "only the side facing me" keeps is the one facing that mirrored camera
    symmetricDab(paint, { point: [hit.point.x, hit.point.y, hit.point.z], face: hit.face }, tf, this.tolerance(r), (p, map) => {
      const f = facing ? turn(map, facing) : undefined;
      if (simple) { paint.brush({ x: p[0], y: p[1], z: p[2] }, r, c, { facing: f }); return; }
      const field = tipField({ tip, centre: p, radius: r, colour: c, axes: axes.map((a) => turn(map, a)) as [V3, V3, V3], facing: f ?? null, softness: this.brushSoft.value() / 100, grain: this.grain() });
      let faces: Iterable<number> | null = picked;
      if (cut || picked) {
        // only the triangles near this dab (a square tip reaches its corners), not every one the section keeps
        const near: number[] = [];
        paint.spatial.sphere(p[0], p[1], p[2], r * (tip === 'square' ? 1.8 : 1.05), (t) => { if (!picked || picked.has(t)) near.push(t); });
        faces = near;
      }
      paintField(paint, cut ? clipField(field, cut) : field, { minEdge: Math.min(0.4, Math.max(0.03, r * 0.04)), allow, faces });
    });
  }

  /** Where a brush at the hit also paints with symmetry on (the rings drawn there as it hovers); none when it is off. */
  otherSides(hit: Hit, radius: number): V3[] {
    const paint = this.host.paint();
    if (!paint || !this.symmetryApplies()) return [];
    const tf = this.transforms();
    if (tf.length < 2) return [];
    const n = paint.faceNormals, f = hit.face;
    return otherSides(paint, tf, [hit.point.x, hit.point.y, hit.point.z], [n[f * 3], n[f * 3 + 1], n[f * 3 + 2]], this.tolerance(radius)).map((s) => s.hit.point);
  }

  /** A fill at the hit, with symmetry, protection and the selection; false when none of them is on (main.ts fills as ever). */
  fill(hit: Hit, colour: number, rule: FillRule): boolean {
    const paint = this.host.paint();
    const tf = this.transforms(), allow = this.allow(), mask = this.selectionSet();
    if (!paint || (tf.length === 1 && !allow && !mask)) return false;
    const t0 = performance.now();
    paint.snapshot();
    const n = paint.faceNormals;
    const normal: V3 = [n[hit.face * 3], n[hit.face * 3 + 1], n[hit.face * 3 + 2]];
    const seeds = [{ face: hit.face, weights: hit.weights }, ...mirroredSeeds(paint, [hit.point.x, hit.point.y, hit.point.z], normal, tf, this.tolerance() * 2)];
    const was = paint.colourAt(hit.face, hit.weights);
    const changed = guardedFill(paint, seeds, colour, rule, { allow, faces: mask });
    this.host.painted();
    const cut = sectionHalfSpace() ? ' on the side the section shows' : '';
    if (!changed) this.host.status(allow && !allow(was) ? `Colour ${was + 1} is protected: the fill leaves it alone.` : mask ? `Nothing to fill there${this.selectionSet(false) ? ' inside the selection' : ''}${cut}.` : `That area is colour ${colour + 1} already.`);
    else this.host.status(`Filled ${plural(changed, 'triangle')} in colour ${colour + 1}${seeds.length > 1 ? `, in ${seeds.length} places` : ''}${cut} (${ms(t0)}).`);
    return true;
  }

  /** A screen stamp (corners, text, a picture) with symmetry and protection; null when none of them is on (main.ts stamps as ever). */
  stamp(img: LabelImage, view: ScreenView, candidates: Iterable<number>): number | null {
    const paint = this.host.paint();
    const tf = this.transforms(), allow = this.allow(), mask = this.selectionSet();
    if (!paint || (tf.length === 1 && !allow && !mask)) return null;
    return paintLabelsGuarded(paint, img, view, candidates, { transforms: tf, allow, faces: mask });
  }

  // ---------- the rules every tool keeps ----------

  /** Whether any symmetry is on: a mirror, or copies round an axis. */
  get symmetryOn(): boolean { return this.mirrorAxes.some(Boolean) || Math.round(this.radial.value()) > 1; }

  /** Whether the symmetry is on and the tool in use paints with it (not text, pictures, picking or measuring). */
  symmetryApplies(): boolean { return this.symmetryOn && SYMMETRIC_TOOLS.has(this.tool ?? this.mainName); }

  /** The symmetry in a few words for the status bar ('' when off): "X", "X, Y", "6 copies round Z". */
  symmetryLabel(): string {
    const parts: string[] = AXES.filter((_, i) => this.mirrorAxes[i]);
    const radial = Math.round(this.radial.value());
    if (radial > 1) parts.push(`${radial} copies round ${AXES[Number(this.radialAxis.value)]}`);
    return parts.join(', ');
  }

  private transforms(): Affine[] {
    const paint = this.host.paint();
    const radial = Math.round(this.radial.value());
    if (!paint || (!this.mirrorAxes.some(Boolean) && radial <= 1)) return [IDENTITY];
    return symmetryTransforms({ mirror: [...this.mirrorAxes], radial, axis: Number(this.radialAxis.value) as 0 | 1 | 2, centre: this.symmetryCentre() });
  }

  /** The box round the model (the paint view keeps it as the model moves), or null with none. */
  private box(): THREE.Box3 | null {
    const paint = this.host.paint();
    if (!paint) return null;
    if (paint.mesh !== this.offsetMesh) {
      // another model: its planes through its own middle
      this.offsetMesh = paint.mesh;
      if (this.offsets.some((v) => v !== 0)) { this.offsets = [0, 0, 0]; this.renderSymmetry(); }
    }
    return paint.geometry.boundingBox ?? new THREE.Box3().setFromArray(paint.mesh.positions);
  }

  /** The model's middle, moved by the offsets: the mirrors' planes go through it, and the copies turn round it. */
  private symmetryCentre(): V3 {
    const b = this.box();
    if (!b) return [0, 0, 0];
    return [(b.min.x + b.max.x) / 2 + this.offsets[0], (b.min.y + b.max.y) / 2 + this.offsets[1], (b.min.z + b.max.z) / 2 + this.offsets[2]];
  }

  /** How far a mirrored point may land from the surface and still count (a model that is nearly symmetric): at least a brush's radius. */
  private tolerance(radius = 0): number {
    const b = this.box();
    if (!b) return 1;
    return Math.max(0.5, radius, b.getSize(new THREE.Vector3()).length() * 0.015);
  }

  private allow(): ((c: number) => boolean) | null { return allowed(this.locked, this.only); }

  /**
   * The triangles every tool keeps to: the selection (made with Select on
   * the bar over the view, or the Parts tool), never those hidden in the
   * view, and with the section view on (`section`) only those that show on
   * its kept side; null: all of them.
   */
  private selectionSet(section = true): Set<number> | null {
    const cut = section ? sectionHalfSpace() : null;
    const paint = this.host.paint();
    const kept = cut && paint ? keptFaces(paint.mesh, cut) : null;
    const picked = this.pickedSet();
    if (!kept) return picked;
    const out = new Set<number>();
    for (let f = 0; f < kept.length; f++) if (kept[f] && (!picked || picked.has(f))) out.add(f);
    return out;
  }

  /** The selection less what is hidden, as a set (kept while neither changes), or null for every triangle. */
  private pickedSet(): Set<number> | null {
    const sel = this.host.selection(), hid = this.host.hidden();
    const paint = this.host.paint();
    if ((!sel && !hid) || !paint) return null;
    let count = 0;
    if (sel) for (const x of sel) count += x;
    const key = `${count}:${paint.count}`;
    const k = this.keepTo;
    if (k && k.selection === sel && k.hidden === hid && k.key === key) return k.set;
    const out = new Set<number>();
    for (let f = 0; f < paint.count; f++) if ((!sel || sel[f]) && (!hid || !hid[f])) out.add(f);
    this.keepTo = { selection: sel, hidden: hid, key, set: out };
    return out;
  }
  private limitFaces(): Set<number> | null { return this.selectionSet(); }

  private grain(): number { return this.ditherGrain.value(); }

  // ---------- the controls ----------

  private colourLists: ReturnType<typeof colourSelect>[] = [];
  private symControl!: HTMLElement;
  private symButtons!: HTMLButtonElement[];
  private symOff!: HTMLButtonElement;
  private symRows!: { el: HTMLElement; input: HTMLInputElement; label: HTMLElement }[];
  private radial!: ReturnType<typeof slider>;
  private radialAxis!: HTMLSelectElement;
  private centreInfo!: HTMLElement;
  private rulesBox!: HTMLElement;
  private onlySelect!: ReturnType<typeof colourSelect>;
  private brushTip!: ReturnType<typeof segmented<Tip>>;
  private brushSoft!: ReturnType<typeof slider>;
  private eraser!: ReturnType<typeof check>;
  private brushPressure!: ReturnType<typeof check>;
  private ditherGrain!: ReturnType<typeof slider>;

  private build() {
    const $ = (id: string) => document.getElementById(id)!;
    // the palette: protect, only on, replace / merge / sort
    this.rulesBox = h('div', { class: 'pt-rules' });
    this.onlySelect = colourSelect('paint-only', 'Paint only on', { value: -1, label: 'Any colour' });
    this.onlySelect.select.addEventListener('change', () => { this.only = this.onlySelect.value(); this.renderRules(); });
    this.colourLists.push(this.onlySelect);
    const colourOps = h('div', { class: 'row' },
      h('button', { type: 'button', id: 'palette-replace', title: 'Paint everything in one colour in another, or swap two', onclick: () => this.replaceDialog() }, 'Replace…'),
      h('button', { type: 'button', id: 'palette-merge', title: 'Paint one colour as another and remove it from the list', onclick: () => this.mergeDialog() }, 'Merge…'),
      h('button', { type: 'button', id: 'palette-sort', title: 'Put the colours in order of how much of the model each covers (colour 1 stays first)', onclick: () => this.sortPalette() }, 'Sort by use'));
    // the rarer colour work, folded away
    $('palette-add').parentElement!.after(h('details', { class: 'more', id: 'colours-more' }, h('summary', null, 'Replace, merge, protect…'),
      colourOps, h('div', { class: 'pt-protect' }, h('span', { class: 'field-label' }, 'Protect'), this.rulesBox), this.onlySelect.el,
      h('p', { class: 'small muted' }, 'A protected colour is never painted over, by any tool. Paint only on: the tools change that colour and nothing else.')));

    // brush: tip, eraser, pressure
    this.brushTip = segmented<Tip>('brush-tip', 'Tip', [
      { value: 'round', label: 'Round' }, { value: 'square', label: 'Square', title: 'Square to the screen' },
      { value: 'soft', label: 'Soft', title: 'Fades out in dots towards its edge' }, { value: 'texture', label: 'Sponge', title: 'A speckled, textured dab' },
    ], 'round', () => this.brushSoft.el.classList.toggle('hidden', this.brushTip.value() === 'round' || this.brushTip.value() === 'square'));
    this.brushSoft = slider('brush-soft', 'Fade', { min: 5, max: 100, step: 5, value: 60, unit: '%', title: 'How much of the radius fades out' });
    this.brushSoft.el.classList.add('hidden');
    this.eraser = check('brush-eraser', 'Eraser', false, undefined, 'Paints colour 1, the object\'s own filament (E)');
    this.brushPressure = check('brush-pressure', 'Pen pressure sets the size', true, undefined, 'With a pen or tablet: pressing harder paints bigger, up to the radius');
    const brushHelp = $('tool-brush').querySelector('p');
    $('tool-brush').insertBefore(h('div', { class: 'pt-brush' }, this.brushTip.el, this.brushSoft.el, this.eraser.el, this.brushPressure.el), brushHelp);

    // more tools
    const bar = h('div', { class: 'toolbar pt-more', id: 'paint-tools-more' }, ...TOOLS.map((t) => {
      const b = h('button', { type: 'button', 'data-tool': t.id, 'data-icon': t.icon, 'data-icon-size': '18', title: t.title, onclick: () => this.setTool(this.tool === t.id ? null : t.id) }, t.label);
      this.buttons.set(t.id, b);
      return b;
    }));
    decorateIcons(bar);
    $('tools-more').append(bar); // under More tools in the Tool section (the main tools are on the tool rail)
    const anchor = $('fill-all').parentElement!;
    const add = (id: ToolId, ...children: (Node | string | null)[]) => {
      const el = h('div', { id: `tool-${id}`, class: 'tool hidden' }, ...children);
      this.panels.set(id, el);
      anchor.before(el);
    };
    add('line', ...this.buildLine());
    add('shape', ...this.buildShape());
    add('band', ...this.buildBand());
    add('height', ...this.buildHeight());
    add('pattern', ...this.buildPattern());
    add('parts', ...this.buildParts());
    add('clean', ...this.buildClean());

    // symmetry: the mirrors, for the tools it applies to, with the settings of the tool in use
    this.symButtons = AXES.map((a, i) => h('button', {
      type: 'button', id: `sym-${a.toLowerCase()}`, 'data-value': a.toLowerCase(), 'aria-pressed': 'false',
      title: `${MIRROR_TITLES[i]}. Shift+click: as well as the mirrors on`,
      onclick: (e: MouseEvent) => this.pressMirror(i, e.shiftKey),
    }, a));
    this.symOff = h('button', { type: 'button', id: 'sym-off', 'data-value': 'off', 'aria-pressed': 'true', title: 'Paint one side only', onclick: () => this.setMirrors([false, false, false], true) }, 'Off');
    this.symRows = AXES.map((a, i) => {
      const input = h('input', { type: 'number', id: `sym-offset-${a.toLowerCase()}`, step: '0.5', value: '0', 'aria-label': `The ${a} mirror's plane, from the model's middle` });
      const label = h('span', { title: `Moves the plane the mirror across ${a} is about: 0 is the middle of the model` }, `${a} plane from the middle`);
      const moved = () => { const v = Number(input.value); if (input.value !== '' && Number.isFinite(v)) { this.offsets[i] = v; this.symmetryChanged(); } };
      input.addEventListener('input', moved);
      input.addEventListener('change', moved);
      return { el: h('div', { class: 'field sym-plane hidden', id: `sym-plane-${a.toLowerCase()}` }, label, h('span', { class: 'val' }, input, h('span', { class: 'unit' }, 'mm'))), input, label };
    });
    this.symControl = h('div', { class: 'pt-symmetry', id: 'symmetry-control' },
      h('span', { class: 'field-label', id: 'symmetry-label' }, 'Symmetry'),
      h('div', { class: 'segmented', id: 'symmetry', role: 'group', 'aria-labelledby': 'symmetry-label' }, this.symOff, ...this.symButtons),
      ...this.symRows.map((r) => r.el),
      h('p', { class: 'small muted', id: 'symmetry-info' }, ''));
    anchor.before(this.symControl);
    // copies round an axis, the centre picked, and the dither's grain shared by the soft edges
    this.radial = slider('sym-radial', 'Copies round an axis', { min: 1, max: 24, step: 1, value: 1, title: '1: none; 6: six copies, turned 60° apart' }, () => this.symmetryChanged());
    this.radialAxis = h('select', { id: 'sym-axis', 'aria-label': 'Axis' }, h('option', { value: '2' }, 'Z (up)'), h('option', { value: '0' }, 'X'), h('option', { value: '1' }, 'Y'));
    this.radialAxis.addEventListener('change', () => this.symmetryChanged());
    this.centreInfo = h('span', { class: 'small muted' }, 'Through the middle of the model.');
    this.ditherGrain = slider('dither-grain', 'Dither dot size', { min: 0.2, max: 2, step: 0.05, value: 0.4, unit: 'mm', title: 'The dots soft edges and soft tips mix two colours with: about a nozzle wide' });
    const step = h('div', { class: 'step', id: 'symmetry-step' }, h('details', { class: 'more', id: 'symmetry-more' },
      h('summary', null, 'More symmetry and dither'),
      this.radial.el,
      h('div', { class: 'field' }, h('span', null, 'Turned round'), this.radialAxis),
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'sym-pick', title: 'Click the model: the mirrors and the axis go through that point', onclick: () => { this.pickingCentre = true; this.host.status('Click the model where the mirrors and the axis should go through.'); } }, 'Pick centre'),
        h('button', { type: 'button', id: 'sym-reset', title: 'The mirrors and the axis through the middle of the model again', onclick: () => { this.offsets = [0, 0, 0]; this.symmetryChanged(); } }, 'Model centre')),
      this.centreInfo,
      h('p', { class: 'small muted' }, 'The brush, Fill, Corners, Line, Shape and Band paint every copy at once, as one step. Text and pictures are not mirrored.'),
      this.ditherGrain.el));
    $('tools-more').closest('.step')!.after(step);
    this.renderPalette();
    this.renderSymmetry();
  }

  /** A mirror's button pressed: that mirror alone (pressed again: none); with Shift, on or off beside the others. */
  private pressMirror(i: number, add: boolean) {
    const next: [boolean, boolean, boolean] = add ? [...this.mirrorAxes] : [false, false, false];
    next[i] = add ? !this.mirrorAxes[i] : !(this.mirrorAxes[i] && this.mirrorAxes.filter(Boolean).length === 1);
    this.setMirrors(next, false);
  }

  /** The mirrors on; `off` also stops the copies round an axis (Off: one side only). */
  setMirrors(axes: [boolean, boolean, boolean], off = false): void {
    this.mirrorAxes = [...axes];
    if (off) this.radial.set(1);
    this.symmetryChanged();
    const label = this.symmetryLabel();
    this.host.status(label ? `Symmetry: ${label}. What you paint is painted on the other side too, where the model has a surface there.` : 'Symmetry off: one side only.');
  }

  private symmetryChanged() {
    this.renderSymmetry();
    this.drawOverlay();
    this.host.symmetryChanged?.();
  }

  /** The Symmetry control as the state is: the buttons pressed, a plane's row for each mirror on, shown for the tools it applies to. */
  private renderSymmetry() {
    if (!this.symControl) return;
    const t = this.tool ?? this.mainName;
    this.symControl.classList.toggle('hidden', !SYMMETRIC_TOOLS.has(t));
    const none = !this.symmetryOn;
    for (const [b, on] of [[this.symOff, none], ...this.symButtons.map((b, i) => [b, this.mirrorAxes[i]] as const)] as const) {
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const several = this.mirrorAxes.filter(Boolean).length > 1;
    this.symRows.forEach((r, i) => {
      r.el.classList.toggle('hidden', !this.mirrorAxes[i]);
      r.label.textContent = several ? `${AXES[i]} plane from the middle` : 'Plane from the middle';
      if (document.activeElement !== r.input) r.input.value = String(Math.round(this.offsets[i] * 100) / 100);
    });
    const label = this.symmetryLabel();
    $info(this.symControl).classList.toggle('hidden', !label);
    $info(this.symControl).textContent = !label ? ''
      : t === 'corners' ? 'Corners paints the mirrored side too, where it faces the way the mirrored camera looks.'
      : 'Paints the mirrored side too, where the model has a surface there; the blue plane shows the mirror.';
    const moved = this.offsets.some((v) => v !== 0);
    if (this.centreInfo) this.centreInfo.textContent = moved ? `Through the middle moved ${this.offsets.map((v) => lengthNumber(v)).join(', ')} ${lengthUnit()}.` : 'Through the middle of the model.';
  }

  private renderRules() {
    const palette = this.host.palette();
    for (const c of [...this.locked]) if (c >= palette.length) this.locked.delete(c);
    if (this.only >= palette.length) this.only = -1;
    this.rulesBox.replaceChildren(colourChips(palette, (i) => this.locked.has(i), (i) => {
      if (this.locked.has(i)) this.locked.delete(i); else this.locked.add(i);
      this.renderRules();
    }, (i) => `${this.locked.has(i) ? '\u{1F512} ' : ''}${i + 1}`, (i) => `${this.locked.has(i) ? 'Protected: click to paint over it again' : 'Click to protect'} colour ${i + 1}, ${this.host.colourName(i)}`));
  }

  setTool(t: ToolId | null): void {
    if (t !== this.tool) this.preview.keep();
    this.tool = t;
    for (const [id, b] of this.buttons) b.classList.toggle('active', id === t);
    if (t) (document.getElementById('tools-more') as HTMLDetailsElement | null)?.setAttribute('open', ''); // kept open while one of its tools is in use
    for (const [id, p] of this.panels) p.classList.toggle('hidden', id !== t);
    if (t) this.host.stepAside();
    this.renderSymmetry();
    this.host.symmetryChanged?.();
    if (t !== 'line') { this.points = []; this.paths = []; }
    this.drawOverlay();
  }

  // ---------- pointer ----------

  private hover: [number, number] | null = null;
  private lastHit: Hit | null = null;

  private hitAt(x: number, y: number): Hit | null {
    const s = this.host.stage;
    return this.host.picker()?.hit(s.camera, x, y, s.width, s.height) ?? null;
  }

  private local(e: PointerEvent): [number, number] {
    const r = this.host.stage.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private pointerDown(e: PointerEvent) {
    if (!this.host.canPaint(e)) { return; }
    const [x, y] = this.local(e);
    if (this.pickingCentre) {
      const hit = this.hitAt(x, y);
      if (!hit) return;
      this.pickingCentre = false;
      const b = this.box();
      if (b) this.offsets = [hit.point.x - (b.min.x + b.max.x) / 2, hit.point.y - (b.min.y + b.max.y) / 2, hit.point.z - (b.min.z + b.max.z) / 2];
      this.symmetryChanged();
      this.host.status('Symmetry goes through the point picked.');
      e.stopImmediatePropagation();
      return;
    }
    if (!this.tool) return;
    const hit = this.hitAt(x, y);
    if (this.tool === 'line') this.addPoint(hit);
    else if (this.tool === 'shape') this.paintShape(hit);
    else if (this.tool === 'band') this.paintBand(hit);
    else if (this.tool === 'pattern') this.patternClick(hit);
    else if (this.tool === 'parts') this.partsClick(hit);
    else if (this.tool === 'clean') { if (hit) { const p = this.host.paint(); if (p) { this.cleanColour.select.value = String(p.colourAt(hit.face, hit.weights)); this.cleanColour.select.dispatchEvent(new Event('change')); this.host.status(`Clean up colour ${this.cleanColour.value() + 1}.`); } } }
  }

  private pointerMove(e: PointerEvent) {
    this.hover = this.local(e);
    if (this.tool === 'shape' || this.tool === 'band' || this.tool === 'line') this.queueOverlay();
  }

  private queued = false;
  private queueOverlay() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.lastHit = this.hover ? this.hitAt(this.hover[0], this.hover[1]) : null; this.drawOverlay(); });
  }

  private key(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'radio', 'button'].includes((t as HTMLInputElement).type) || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!this.shown) return;
    const k = e.key.toLowerCase();
    if (k === 'e') { this.eraser.input.checked = !this.eraser.input.checked; this.host.status(this.eraser.input.checked ? 'Eraser on: the brush paints colour 1.' : 'Eraser off.'); return; }
    const keys: Record<string, ToolId> = { n: 'line', o: 'shape', j: 'band', p: 'parts' };
    if (keys[k]) { this.setTool(keys[k]); return; }
    if (this.tool === 'line') {
      if (e.key === 'Enter') this.paintLine();
      else if (e.key === 'Escape') { this.points = []; this.paths = []; this.drawOverlay(); this.lineInfo(); }
      else if (e.key === 'Backspace') { this.points.pop(); this.paths.pop(); this.drawOverlay(); this.lineInfo(); }
    }
    if (e.key === 'Escape' && this.tool === 'parts') this.clearSelection();
  }

  // ---------- the view's helpers ----------

  private clearOverlay() {
    for (const c of [...this.overlay.children]) {
      this.overlay.remove(c);
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    }
  }

  private line(points: number[], colour = 0xffb84a, loop = false): THREE.Line {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const m = new THREE.LineBasicMaterial({ color: colour, depthTest: false, transparent: true, opacity: 0.95 });
    const l = loop ? new THREE.LineLoop(g, m) : new THREE.Line(g, m);
    l.renderOrder = 20;
    return l;
  }

  private quad(centre: V3, normal: V3, size: number, colour: number, opacity = 0.18): THREE.Mesh {
    const g = new THREE.PlaneGeometry(size, size);
    const m = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...centre);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...normal).normalize());
    return mesh;
  }

  private size(): number {
    const b = this.box();
    return b ? b.getSize(new THREE.Vector3()).length() : 100;
  }

  /** A mirror's plane: a thin sheet across the model with its edge drawn, through `centre`, square to `axis`. */
  private mirrorPlane(axis: number, centre: V3, box: THREE.Box3) {
    const size = box.getSize(new THREE.Vector3()).toArray();
    const margin = Math.max(2, Math.max(...size) * 0.08);
    const [u, v] = [0, 1, 2].filter((d) => d !== axis);
    const lo = box.min.toArray(), hi = box.max.toArray();
    const corner = (a: number, b: number): number[] => { const p = [0, 0, 0]; p[axis] = centre[axis]; p[u] = a; p[v] = b; return p; };
    const [u0, u1, v0, v1] = [lo[u] - margin, hi[u] + margin, lo[v] - margin, hi[v] + margin];
    const pts = [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...pts[0], ...pts[1], ...pts[2], ...pts[0], ...pts[2], ...pts[3]], 3));
    const sheet = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false }));
    sheet.name = 'symmetry-plane';
    sheet.renderOrder = 15;
    const edge = this.line(pts.flat(), 0x5aa9ff, true);
    (edge.material as THREE.LineBasicMaterial).opacity = 0.85;
    edge.name = 'symmetry-edge';
    sheet.userData.noSection = edge.userData.noSection = true; // a guide across the whole model: whole under the section view
    this.overlay.add(sheet, edge);
  }

  private drawOverlay() {
    this.clearOverlay();
    const paint = this.host.paint();
    this.overlay.visible = this.shown && !!paint;
    if (!this.shown || !paint) { this.host.stage.render(); return; }
    // the symmetry's planes and axis
    const box = this.box();
    if (box && this.symmetryApplies()) {
      const c = this.symmetryCentre(), s = this.size() * 1.1;
      for (let k = 0; k < 3; k++) if (this.mirrorAxes[k]) this.mirrorPlane(k, c, box);
      if (this.radial.value() > 1) { const a = Number(this.radialAxis.value); const d = [0, 0, 0]; d[a] = s / 2; this.overlay.add(this.line([c[0] - d[0], c[1] - d[1], c[2] - d[2], c[0] + d[0], c[1] + d[1], c[2] + d[2]], 0x5aa9ff)); }
    }
    if (this.tool === 'line') {
      for (const p of this.paths) if (p) this.overlay.add(this.line(p));
      const last = this.points[this.points.length - 1];
      if (last && this.lastHit) this.overlay.add(this.line([...last.point, this.lastHit.point.x, this.lastHit.point.y, this.lastHit.point.z], 0xffb84a));
    } else if (this.tool === 'shape' && this.lastHit) {
      const shape = this.shapeAt(this.lastHit);
      if (shape) this.overlay.add(this.line(shape.outline, 0xffb84a, true));
    } else if (this.tool === 'band' && this.lastHit) {
      const { axis, point } = this.bandAt(this.lastHit);
      const w = this.bandWidth.value() / 2, s = this.size() * 1.1;
      for (const sgn of [-1, 1]) this.overlay.add(this.quad([point[0] + axis[0] * w * sgn, point[1] + axis[1] * w * sgn, point[2] + axis[2] * w * sgn], axis, s, 0xffb84a, 0.16));
    }
    this.host.stage.render();
  }

  // ---------- Line ----------

  private points: SurfacePoint[] = [];
  private paths: (number[] | null)[] = [];
  private lineWidth!: ReturnType<typeof slider>;
  private lineClosed!: ReturnType<typeof check>;
  private lineText!: HTMLElement;

  private buildLine(): (Node | string | null)[] {
    this.lineWidth = slider('line-width', 'Width', { min: 0.2, max: 20, step: 0.1, value: 1.5, unit: 'mm' });
    this.lineClosed = check('line-closed', 'Join the last point to the first', false);
    this.lineText = h('p', { class: 'small muted', id: 'line-info' }, 'Click points on the model: the line runs the shortest way over the surface between them. Double-click or Enter paints it, Backspace takes the last point off, Esc starts over.');
    return [this.lineWidth.el, this.lineClosed.el,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'line-apply', onclick: () => this.paintLine() }, 'Paint line'), h('button', { type: 'button', id: 'line-clear', onclick: () => { this.points = []; this.paths = []; this.drawOverlay(); this.lineInfo(); } }, 'Clear')),
      this.lineText];
  }

  private lineInfo() {
    this.lineText.textContent = this.points.length ? `${plural(this.points.length, 'point')}. ${this.points.length < 2 ? 'Click the next.' : 'Double-click or Enter to paint it.'}` : 'Click points on the model: the line runs the shortest way over the surface between them.';
  }

  private addPoint(hit: Hit | null) {
    const paint = this.host.paint();
    if (!paint || !hit) { this.host.status('Click the model to put a point there.'); return; }
    const p: SurfacePoint = { face: hit.face, point: [hit.point.x, hit.point.y, hit.point.z] };
    const last = this.points[this.points.length - 1];
    this.points.push(p);
    if (last) this.paths.push(surfacePath(paint, last, p) ?? [...last.point, ...p.point]);
    this.lineInfo();
    this.drawOverlay();
  }

  private paintLine() {
    const paint = this.host.paint();
    if (!paint || this.points.length < 2) { this.host.status('A line needs two points at least.'); return; }
    const t0 = performance.now();
    const pts: number[] = [];
    this.paths.forEach((p, i) => { if (p) for (let k = i ? 3 : 0; k < p.length; k++) pts.push(p[k]); });
    if (this.lineClosed.input.checked && this.points.length > 2) {
      const back = surfacePath(paint, this.points[this.points.length - 1], this.points[0]);
      if (back) for (let k = 3; k < back.length; k++) pts.push(back[k]);
    }
    const width = this.lineWidth.value();
    const index = new SegmentIndex(pathSegments(pts));
    const tf = this.transforms();
    const faces = tf.length > 1 ? null : facesNear(paint, this.points.map((p) => p.face), width / 2, (x, y, z, within) => index.nearest(x, y, z, within).dist);
    const mask = this.limitFaces();
    paint.snapshot();
    const n = paintField(paint, symmetricField(tubeField(index, width, this.host.active()), tf), { faces: mask ? (faces ?? [...mask]).filter((f) => mask.has(f)) : faces, allow: this.allow(), minEdge: Math.max(0.03, Math.min(0.2, width / 10)) });
    this.host.painted();
    let len = 0;
    for (let i = 3; i < pts.length; i += 3) len += Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2], pts[i + 2] - pts[i - 1]);
    this.host.status(`A line ${lengthWords(len, len.toFixed(1))} long, ${lengthWords(width)} wide: ${plural(n, 'triangle')} painted (${ms(t0)}).`);
    this.points = []; this.paths = [];
    this.lineInfo();
    this.drawOverlay();
  }

  // ---------- Shape ----------

  private shapeKind!: HTMLSelectElement;
  private shapeW!: ReturnType<typeof slider>;
  private shapeH!: ReturnType<typeof slider>;
  private shapeAngle!: ReturnType<typeof slider>;
  private shapeOutline!: ReturnType<typeof check>;
  private shapeBorder!: ReturnType<typeof slider>;

  private buildShape(): (Node | string | null)[] {
    this.shapeKind = h('select', { id: 'shape-kind', 'aria-label': 'Shape' },
      ...[['circle', 'Circle'], ['rect', 'Rectangle'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['heart', 'Heart']].map(([v, l]) => h('option', { value: v }, l)));
    const changed = () => { this.shapeH.el.classList.toggle('hidden', this.shapeKind.value !== 'rect'); this.shapeBorder.el.classList.toggle('hidden', !this.shapeOutline.input.checked); this.queueOverlay(); };
    this.shapeKind.addEventListener('change', changed);
    this.shapeW = slider('shape-width', 'Width', { min: 1, max: 200, step: 0.5, value: 12, unit: 'mm' }, () => this.queueOverlay());
    this.shapeH = slider('shape-height', 'Height', { min: 1, max: 200, step: 0.5, value: 8, unit: 'mm' }, () => this.queueOverlay());
    this.shapeAngle = slider('shape-angle', 'Angle', { min: -180, max: 180, step: 5, value: 0, unit: '°' }, () => this.queueOverlay());
    this.shapeOutline = check('shape-outline', 'Just its outline', false, changed);
    this.shapeBorder = slider('shape-border', 'Outline width', { min: 0.2, max: 10, step: 0.1, value: 1, unit: 'mm' });
    this.shapeH.el.classList.add('hidden');
    this.shapeBorder.el.classList.add('hidden');
    return [h('div', { class: 'field' }, h('span', null, 'Shape'), this.shapeKind), this.shapeW.el, this.shapeH.el, this.shapeAngle.el, this.shapeOutline.el, this.shapeBorder.el,
      h('p', { class: 'small muted' }, 'Move over the model to see it, click to paint it, laid on the surface square to it (its angle from the screen\'s left to right). Shapes by Print Factory.')];
  }

  /** The shape at a hit: its frame on the surface (facing the surface round it), distance, reach and outline to draw. */
  private shapeAt(hit: Hit): { frame: Frame; sdf: Sdf2; reach: number; outline: number[] } | null {
    const paint = this.host.paint();
    if (!paint) return null;
    const w = this.shapeW.value(), hh = this.shapeKind.value === 'rect' ? this.shapeH.value() : w;
    const reach = Math.max(w, hh) / 2;
    // the surface's direction round the point: the triangles nearby, by area
    const N = paint.faceNormals, p: V3 = [hit.point.x, hit.point.y, hit.point.z];
    const n = [0, 0, 0];
    const own = [N[hit.face * 3], N[hit.face * 3 + 1], N[hit.face * 3 + 2]];
    const nearby = facesNear(paint, [hit.face], reach * 0.5, (x, y, z) => Math.hypot(x - p[0], y - p[1], z - p[2]), 20000);
    for (const f of nearby) {
      const k = paint.radii[f] ** 2;
      if (N[f * 3] * own[0] + N[f * 3 + 1] * own[1] + N[f * 3 + 2] * own[2] < 0) continue;
      for (let d = 0; d < 3; d++) n[d] += N[f * 3 + d] * k;
    }
    const normal: V3 = Math.hypot(n[0], n[1], n[2]) > 1e-9 ? [n[0], n[1], n[2]] : [own[0], own[1], own[2]];
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.host.stage.camera.quaternion);
    const frame = surfaceFrame(p, normal, [right.x, right.y, right.z], -this.shapeAngle.value());
    let contour: number[] | null = null;
    let sdf: Sdf2;
    const kind = this.shapeKind.value;
    if (kind === 'rect') sdf = rectSdf(w, hh);
    else if (kind === 'circle') sdf = circleSdf(w / 2);
    else {
      contour = kind === 'hexagon' ? regularPolygon(6, w / 2) : kind === 'star' ? star(5, w / 2, w / 5) : heart(w);
      sdf = polygonSdf(contour);
    }
    if (!contour) {
      contour = [];
      if (kind === 'rect') contour.push(-w / 2, -hh / 2, w / 2, -hh / 2, w / 2, hh / 2, -w / 2, hh / 2);
      else for (let i = 0; i < 64; i++) contour.push(Math.cos((i / 64) * Math.PI * 2) * w / 2, Math.sin((i / 64) * Math.PI * 2) * w / 2);
    }
    if (this.shapeOutline.input.checked) sdf = outlineSdf(sdf, this.shapeBorder.value());
    const lift = 0.05;
    const outline: number[] = [];
    for (let i = 0; i < contour.length; i += 2) {
      const u = contour[i], v = contour[i + 1];
      for (let d = 0; d < 3; d++) outline.push(frame.origin[d] + frame.u[d] * u + frame.v[d] * v + frame.n[d] * lift);
    }
    return { frame, sdf, reach: reach + (this.shapeOutline.input.checked ? this.shapeBorder.value() : 0), outline };
  }

  private paintShape(hit: Hit | null) {
    const paint = this.host.paint();
    if (!paint || !hit) { this.host.status('Click the model to put the shape there.'); return; }
    const s = this.shapeAt(hit);
    if (!s) return;
    const t0 = performance.now();
    const depth = Math.max(1, s.reach);
    const field = shapeField(s.frame, s.sdf, s.reach, depth, this.host.active());
    const tf = this.transforms();
    const o = s.frame.origin;
    let faces: number[] | null = tf.length > 1 ? null : facesNear(paint, [hit.face], s.reach * 1.5, (x, y, z) => Math.hypot(x - o[0], y - o[1], z - o[2]));
    const mask = this.limitFaces();
    if (mask) faces = (faces ?? [...mask]).filter((f) => mask.has(f));
    paint.snapshot();
    const n = paintField(paint, symmetricField(field, tf), { faces, allow: this.allow(), minEdge: Math.max(0.03, Math.min(0.2, s.reach / 30)) });
    this.host.painted();
    this.host.status(n ? `${this.shapeKind.selectedOptions[0].textContent}: ${plural(n, 'triangle')} painted (${ms(t0)}).` : 'Nothing painted there (all of it protected, or outside the selection?).');
  }

  // ---------- Band ----------

  private bandAxis!: ReturnType<typeof segmented<'z' | 'x' | 'y' | 'view'>>;
  private bandWidth!: ReturnType<typeof slider>;
  private bandTilt!: ReturnType<typeof slider>;
  private bandPart!: ReturnType<typeof check>;

  private buildBand(): (Node | string | null)[] {
    this.bandAxis = segmented('band-axis', 'Round', [
      { value: 'z', label: 'Z', title: 'Level, like a belt on a standing model' }, { value: 'x', label: 'X' }, { value: 'y', label: 'Y' },
      { value: 'view', label: 'As I look', title: 'Square to the way the camera looks' },
    ], 'z', () => this.queueOverlay());
    this.bandWidth = slider('band-width', 'Width', { min: 0.2, max: 100, step: 0.1, value: 4, unit: 'mm' }, () => this.queueOverlay());
    this.bandTilt = slider('band-tilt', 'Tilt', { min: -90, max: 90, step: 1, value: 0, unit: '°', title: 'Tilts the band towards you or away' }, () => this.queueOverlay());
    this.bandPart = check('band-part', 'Only the part I click', true, undefined, 'Off: every part of the model the band passes through');
    return [this.bandAxis.el, this.bandWidth.el, this.bandTilt.el, this.bandPart.el,
      h('p', { class: 'small muted' }, 'Move over the model to see where it goes, click to paint a band right round it there.')];
  }

  private bandAt(hit: Hit): { axis: V3; point: V3 } {
    const cam = this.host.stage.camera;
    const look = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const a = this.bandAxis.value();
    const axis = a === 'view' ? look.clone() : new THREE.Vector3(a === 'x' ? 1 : 0, a === 'y' ? 1 : 0, a === 'z' ? 1 : 0);
    const tilt = this.bandTilt.value();
    if (tilt) {
      // tilt round the line across the screen that is square to the axis
      let about = new THREE.Vector3().crossVectors(axis, look);
      if (about.lengthSq() < 1e-6) about = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
      axis.applyAxisAngle(about.normalize(), (tilt * Math.PI) / 180);
    }
    return { axis: axis.normalize().toArray() as V3, point: [hit.point.x, hit.point.y, hit.point.z] };
  }

  private paintBand(hit: Hit | null) {
    const paint = this.host.paint();
    if (!paint || !hit) { this.host.status('Click the model where the band goes round.'); return; }
    const t0 = performance.now();
    const { axis, point } = this.bandAt(hit);
    const field = bandField(point, axis, this.bandWidth.value(), this.host.active());
    let faces: Iterable<number> | null = null;
    if (this.bandPart.input.checked) {
      // with symmetry, the parts the copies land on too
      const part = new Set<number>(paint.part(hit.face));
      const n = paint.faceNormals;
      for (const seed of mirroredSeeds(paint, [hit.point.x, hit.point.y, hit.point.z], [n[hit.face * 3], n[hit.face * 3 + 1], n[hit.face * 3 + 2]], this.transforms(), this.tolerance() * 2)) {
        if (!part.has(seed.face)) for (const f of paint.part(seed.face)) part.add(f);
      }
      faces = part;
    }
    const mask = this.limitFaces();
    if (mask) faces = [...(faces ?? mask)].filter((f) => mask.has(f));
    paint.snapshot();
    const n = paintField(paint, symmetricField(field, this.transforms()), { faces, allow: this.allow(), minEdge: Math.max(0.03, Math.min(0.2, this.bandWidth.value() / 10)) });
    this.host.painted();
    this.host.status(`A band ${lengthWords(this.bandWidth.value())} wide: ${plural(n, 'triangle')} painted (${ms(t0)}).`);
  }

  // ---------- Height and slope ----------

  private heightMode!: ReturnType<typeof segmented<'height' | 'slope'>>;
  private bands: HeightBand[] = [];
  private bandsBox!: HTMLElement;
  private heightSoft!: ReturnType<typeof slider>;
  private slopeDir!: ReturnType<typeof segmented<'up' | 'down'>>;
  private slopeAngle!: ReturnType<typeof slider>;
  private slopeSoft!: ReturnType<typeof slider>;
  private slopeColour!: ReturnType<typeof colourSelect>;
  private heightInfo!: HTMLElement;

  private buildHeight(): (Node | string | null)[] {
    const relive = () => this.livePreview('height');
    this.heightMode = segmented('height-mode', 'Colour by', [{ value: 'height', label: 'Height' }, { value: 'slope', label: 'Slope' }], 'height', (m) => {
      heightRows.classList.toggle('hidden', m !== 'height'); slopeRows.classList.toggle('hidden', m !== 'slope'); relive();
    });
    this.bandsBox = h('div', { class: 'pt-bands', id: 'height-bands' });
    this.heightSoft = slider('height-soft', 'Soft edge', { min: 0, max: 20, step: 0.1, value: 0, unit: 'mm', title: 'Mixes the two colours in dots over this height' }, relive);
    this.slopeDir = segmented('slope-dir', 'Facing', [{ value: 'up', label: 'Up' }, { value: 'down', label: 'Down', title: 'Overhangs' }], 'up', relive);
    this.slopeAngle = slider('slope-angle', 'Within', { min: 0, max: 90, step: 1, value: 30, unit: '°', title: 'Of straight up (or down)' }, relive);
    this.slopeSoft = slider('slope-soft', 'Soft edge', { min: 0, max: 45, step: 1, value: 0, unit: '°' }, relive);
    this.slopeColour = colourSelect('slope-colour', 'Colour');
    this.slopeColour.select.addEventListener('change', relive);
    this.colourLists.push(this.slopeColour);
    this.heightInfo = h('p', { class: 'small muted', id: 'height-info' }, '');
    const heightRows = h('div', null, this.bandsBox,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'height-add', onclick: () => this.addBand() }, 'Add a band')), this.heightSoft.el);
    const slopeRows = h('div', { class: 'hidden' }, this.slopeDir.el, this.slopeAngle.el, this.slopeSoft.el, this.slopeColour.el);
    return [this.heightMode.el, heightRows, slopeRows, ...this.previewButtons('height', () => this.runHeight()), this.heightInfo];
  }

  private previewButtons(id: string, run: () => void): HTMLElement[] {
    return [h('div', { class: 'row' },
      h('button', { type: 'button', id: `${id}-preview`, title: 'Show it on the model; change the settings to see them change', onclick: () => { if (this.previewing !== id) this.preview.keep(); this.previewing = id; this.preview.run(run); } }, 'Preview'),
      h('button', { type: 'button', id: `${id}-apply`, class: 'primary', onclick: () => { if (this.preview.keep()) this.host.status('Kept. Undo takes it off again.'); else { const p = this.host.paint(); if (!p) return; p.snapshot(); run(); this.host.painted(); } this.previewing = ''; } }, 'Apply'),
      h('button', { type: 'button', id: `${id}-cancel`, onclick: () => { this.preview.cancel(); this.previewing = ''; } }, 'Cancel'))];
  }

  private previewing = '';
  private liveTimer = 0;
  private livePreview(id: string) {
    if (this.previewing !== id || !this.preview.on) return;
    clearTimeout(this.liveTimer);
    this.liveTimer = window.setTimeout(() => {
      const run = id === 'height' ? () => this.runHeight() : id === 'pattern' ? () => this.runPattern(null) : () => this.runSegments();
      this.preview.run(run);
    }, 180);
  }

  private modelHeight(): { lo: number; hi: number } {
    const p = this.host.paint();
    if (!p) return { lo: 0, hi: 0 };
    const b = bounds(p.mesh);
    return { lo: b.min[2], hi: b.max[2] };
  }

  private addBand() {
    const { lo, hi } = this.modelHeight();
    const top = this.bands.length ? Math.max(...this.bands.map((b) => b.from)) : 0;
    const from = this.bands.length ? Math.min(hi - lo, top + (hi - lo - top) / 2) : (hi - lo) / 2;
    this.bands.push({ from: Math.round(from * 10) / 10, colour: this.host.active() });
    this.renderBands();
    this.livePreview('height');
  }

  private renderBands() {
    if (!this.bandsBox) return;
    const { lo, hi } = this.modelHeight();
    const palette = this.host.palette();
    this.bandsBox.replaceChildren(...this.bands.map((b, i) => {
      const from = h('input', { type: 'number', min: '0', step: '0.5', value: String(b.from), 'aria-label': `Band ${i + 1} from`, class: 'pt-from' });
      from.addEventListener('change', () => { b.from = Number(from.value) || 0; this.livePreview('height'); });
      const colour = colourSelect(`height-band-${i}`, '');
      colour.fill(palette, (k) => this.host.colourName(k), Math.min(b.colour, palette.length - 1));
      colour.select.addEventListener('change', () => { b.colour = colour.value(); this.livePreview('height'); });
      // the height shown and typed in the unit chosen in Preferences, kept in mm (length-boxes.ts)
      lengthBox(from as HTMLInputElement);
      return h('div', { class: 'pt-band' }, h('span', null, 'From'), from, h('span', { class: 'unit' }, `${lengthUnit()} up`), colour.select,
        h('button', { type: 'button', class: 'icon', title: 'Remove this band', 'aria-label': 'Remove this band', onclick: () => { this.bands.splice(i, 1); this.renderBands(); this.livePreview('height'); } }, '✕'));
    }));
    if (this.heightInfo) this.heightInfo.textContent = this.bands.length ? `The model is ${lengthWords(hi - lo, (hi - lo).toFixed(1))} tall. Each band runs from its height up to the next; below the lowest stays as it is.` : 'Add a band: everything above its height takes its colour.';
  }

  private runHeight() {
    const paint = this.host.paint();
    if (!paint) return;
    const t0 = performance.now();
    const grain = this.grain();
    let field: Field;
    if (this.heightMode.value() === 'height') {
      if (!this.bands.length) this.addBand();
      field = heightField({ bands: this.bands, base: this.modelHeight().lo, soft: this.heightSoft.value(), grain });
    } else field = slopeField({ colour: this.slopeColour.value(), angle: this.slopeAngle.value(), down: this.slopeDir.value() === 'down', soft: this.slopeSoft.value(), grain });
    const soft = this.heightMode.value() === 'height' ? this.heightSoft.value() > 0 : this.slopeSoft.value() > 0;
    const n = paintField(paint, field, { allow: this.allow(), faces: this.limitFaces(), minEdge: soft ? grain / 2 : 0.1 });
    this.host.status(`${this.heightMode.value() === 'height' ? 'By height' : 'By slope'}: ${plural(n, 'triangle')} painted (${ms(t0)}).`);
  }

  // ---------- Pattern ----------

  private patternKind!: HTMLSelectElement;
  private patternColours: number[] = [];
  private patternChips!: HTMLElement;
  private patternScale!: ReturnType<typeof slider>;
  private patternAngle!: ReturnType<typeof slider>;
  private patternOffU!: ReturnType<typeof slider>;
  private patternOffV!: ReturnType<typeof slider>;
  private patternBlend!: ReturnType<typeof slider>;
  private patternWhere!: ReturnType<typeof segmented<'all' | 'region' | 'part' | 'selection'>>;

  private buildPattern(): (Node | string | null)[] {
    const relive = () => this.livePreview('pattern');
    const names: Record<PatternKind, string> = { stripes: 'Stripes', checker: 'Checks', hexagons: 'Hexagons', dots: 'Dots', camo: 'Camouflage', cells: 'Cells' };
    this.patternKind = h('select', { id: 'pattern-kind', 'aria-label': 'Pattern' }, ...PATTERNS.map((k) => h('option', { value: k }, names[k])));
    this.patternKind.addEventListener('change', relive);
    this.patternChips = h('div', { id: 'pattern-colours' });
    this.patternScale = slider('pattern-scale', 'Size', { min: 1, max: 100, step: 0.5, value: 10, unit: 'mm', title: 'One repeat of the pattern' }, relive);
    this.patternAngle = slider('pattern-angle', 'Angle', { min: -180, max: 180, step: 5, value: 0, unit: '°' }, relive);
    this.patternOffU = slider('pattern-offset-u', 'Shift across', { min: -50, max: 50, step: 0.5, value: 0, unit: 'mm' }, relive);
    this.patternOffV = slider('pattern-offset-v', 'Shift up', { min: -50, max: 50, step: 0.5, value: 0, unit: 'mm' }, relive);
    this.patternBlend = slider('pattern-blend', 'Blend the sides', { min: 0, max: 100, step: 5, value: 30, unit: '%', title: 'Where the surface turns between facing two ways, how wide the two sides\' patterns mix' }, relive);
    this.patternWhere = segmented('pattern-where', 'Fill', [
      { value: 'all', label: 'All', title: 'The whole model' }, { value: 'region', label: 'Region', title: 'Click: the area of the colour clicked (as Fill: same colour)' },
      { value: 'part', label: 'Part', title: 'Click: every triangle joined to the one clicked' }, { value: 'selection', label: 'Selection', title: 'The faces selected (Select on the bar over the view, or the Parts tool)' },
    ], 'all', () => this.showPatternWhere());
    this.patternHint = h('p', { class: 'small muted', id: 'pattern-info' }, '');
    this.patternRun = this.previewButtons('pattern', () => this.runPattern(null));
    this.showPatternWhere();
    return [h('div', { class: 'field' }, h('span', null, 'Pattern'), this.patternKind), h('span', { class: 'field-label' }, 'Colours, in order'), this.patternChips,
      this.patternScale.el, this.patternAngle.el, this.patternOffU.el, this.patternOffV.el, this.patternBlend.el, this.patternWhere.el, ...this.patternRun, this.patternHint];
  }
  private patternHint!: HTMLElement;
  private patternRun!: HTMLElement[];

  private showPatternWhere() {
    if (!this.patternHint) return;
    const w = this.patternWhere.value();
    const click = w === 'region' || w === 'part';
    for (const el of this.patternRun) el.classList.toggle('hidden', click);
    this.patternHint.textContent = click ? 'Click the model to fill it there.' : w === 'selection' && !this.host.selection() ? 'Select faces first: a way to select is on the bar over the view.' : 'Flat patterns are laid on from the three sides the surface faces; camouflage and cells are made in 3D.';
  }

  private renderPatternColours() {
    if (!this.patternChips) return;
    const palette = this.host.palette();
    this.patternColours = this.patternColours.filter((c) => c < palette.length);
    if (this.patternColours.length < 2) this.patternColours = palette.length > 1 ? [0, 1] : [0];
    this.patternChips.replaceChildren(colourChips(palette, (i) => this.patternColours.includes(i), (i) => {
      const at = this.patternColours.indexOf(i);
      if (at >= 0) { if (this.patternColours.length > 1) this.patternColours.splice(at, 1); } else this.patternColours.push(i);
      this.renderPatternColours();
      this.livePreview('pattern');
    }, (i) => { const at = this.patternColours.indexOf(i); return at >= 0 ? `${i + 1} · ${at + 1}${['st', 'nd', 'rd'][at] ?? 'th'}` : String(i + 1); }));
  }

  private runPattern(faces: Iterable<number> | null): number {
    const paint = this.host.paint();
    if (!paint) return 0;
    const scale = this.patternScale.value();
    const field = patternField({
      kind: this.patternKind.value as PatternKind, colours: this.patternColours, scale, angle: this.patternAngle.value(),
      offset: [this.patternOffU.value(), this.patternOffV.value()], blend: this.patternBlend.value() / 100,
    });
    let where = faces;
    if (!where && this.patternWhere.value() === 'selection') where = this.host.selection() ? this.selectionFaces() : [];
    const mask = this.limitFaces();
    if (mask) where = [...(where ?? mask)].filter((f) => mask.has(f));
    const t0 = performance.now();
    const n = paintField(paint, field, { faces: where, allow: this.allow(), minEdge: Math.max(0.05, Math.min(0.3, scale / 20)) });
    this.host.status(`Pattern: ${plural(n, 'triangle')} painted (${ms(t0)}).`);
    return n;
  }

  private patternClick(hit: Hit | null) {
    const paint = this.host.paint();
    const w = this.patternWhere.value();
    if (w !== 'region' && w !== 'part') return;
    if (!paint || !hit) { this.host.status('Click the model where to fill.'); return; }
    paint.snapshot();
    if (w === 'part') this.runPattern(paint.part(hit.face));
    else {
      // the region as the fill finds it, in a stand-in colour, then the pattern over just that colour
      const was = paint.colourAt(hit.face, hit.weights);
      const allow = this.allow();
      if (allow && !allow(was)) { this.host.status(`Colour ${was + 1} is protected.`); return; }
      const STAND_IN = 254;
      paint.bucket(hit.face, hit.weights, STAND_IN, { mode: 'colour' });
      const faces = [...(paint.stepFaces ?? [])];
      const scale = this.patternScale.value();
      const field = patternField({ kind: this.patternKind.value as PatternKind, colours: this.patternColours, scale, angle: this.patternAngle.value(), offset: [this.patternOffU.value(), this.patternOffV.value()], blend: this.patternBlend.value() / 100 });
      const n = paintField(paint, field, { faces, allow: (c) => c === STAND_IN, minEdge: Math.max(0.05, Math.min(0.3, scale / 20)) });
      // anything the pattern left (nothing, normally) goes back
      paintField(paint, solidField(was), { faces, allow: (c) => c === STAND_IN });
      this.host.status(`Pattern over colour ${was + 1} there: ${plural(n, 'triangle')}.`);
    }
    this.host.painted();
  }

  // ---------- Parts ----------

  private partsMode!: ReturnType<typeof segmented<'smart' | 'creases'>>;
  private partsStrength!: ReturnType<typeof slider>;
  private partsAngle!: ReturnType<typeof slider>;
  private partsRidges!: ReturnType<typeof check>;
  private partsInfo!: HTMLElement;
  private smart: SmartPart | null = null;
  private segments: { labels: Int32Array; count: number; key: string } | null = null;

  private buildParts(): (Node | string | null)[] {
    this.partsMode = segmented('parts-mode', 'Find parts by', [
      { value: 'smart', label: 'Shape', title: 'Click: the part round the click that a fold closes off (an eye, a hand, a belt)' },
      { value: 'creases', label: 'Creases', title: 'The whole model cut along its creases: click one to pick it' },
    ], 'smart', (m) => { smartRows.classList.toggle('hidden', m !== 'smart'); creaseRows.classList.toggle('hidden', m !== 'creases'); });
    this.partsStrength = slider('parts-strength', 'Edge at folds of', { min: 5, max: 90, step: 1, value: 25, unit: '°', title: 'The weakest inward fold that counts as the edge of a part' });
    this.partsAngle = slider('parts-angle', 'Cut at creases over', { min: 5, max: 120, step: 1, value: 30, unit: '°' }, () => { this.segments = null; this.livePreview('parts'); });
    this.partsRidges = check('parts-ridges', 'Cut at sharp outer edges too', false, () => { this.segments = null; this.livePreview('parts'); });
    this.partsInfo = h('p', { class: 'small muted', id: 'parts-info' }, 'Click the model to pick a part.');
    const smartRows = h('div', null, this.partsStrength.el,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'parts-smaller', onclick: () => this.stepPart(-1) }, 'Smaller'), h('button', { type: 'button', id: 'parts-bigger', onclick: () => this.stepPart(1) }, 'Bigger')));
    const creaseRows = h('div', { class: 'hidden' }, this.partsAngle.el, this.partsRidges.el,
      ...this.previewButtons('parts', () => this.runSegments()).map((row) => { row.querySelector('button')!.textContent = 'Colour them'; return row; }));
    return [this.partsMode.el, smartRows, creaseRows,
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'parts-fill', class: 'primary', title: 'Fill the selection with the colour chosen', onclick: () => this.fillSelection() }, 'Fill it'),
        h('button', { type: 'button', id: 'parts-clear', onclick: () => this.clearSelection() }, 'Clear')),
      this.partsInfo, h('p', { class: 'small muted' }, 'The part picked is the selection: every paint tool stays inside it until you clear it.')];
  }

  private segmentsNow() {
    const paint = this.host.paint()!;
    const key = `${this.partsAngle.value()}/${this.partsRidges.input.checked}/${paint.count}`;
    if (!this.segments || this.segments.key !== key) this.segments = { ...autoSegment(paint, { angle: this.partsAngle.value(), ridges: this.partsRidges.input.checked }), key };
    return this.segments;
  }

  private runSegments() {
    const paint = this.host.paint();
    if (!paint) return;
    const t0 = performance.now();
    const { labels, count } = this.segmentsNow();
    const palette = this.host.palette();
    const colours = colourParts(paint, labels, count, palette.map((_, i) => i).filter((i) => !this.locked.has(i)));
    const byColour = new Map<number, number[]>();
    for (let f = 0; f < paint.count; f++) { const c = colours[labels[f]]; let l = byColour.get(c); if (!l) byColour.set(c, (l = [])); l.push(f); }
    for (const [c, faces] of byColour) paintField(paint, solidField(c), { faces, allow: this.allow() });
    this.partsInfo.textContent = `${plural(count, 'part')} (${ms(t0)}). Apply keeps the colours; click a part to pick it.`;
  }

  private partsClick(hit: Hit | null) {
    const paint = this.host.paint();
    if (!paint || !hit) { this.host.status('Click the model to pick a part.'); return; }
    const t0 = performance.now();
    if (this.partsMode.value() === 'creases') {
      const { labels } = this.segmentsNow();
      const l = labels[hit.face];
      const sel = new Uint8Array(paint.count);
      for (let f = 0; f < paint.count; f++) if (labels[f] === l) sel[f] = 1;
      this.smart = null;
      this.setSelection(sel, `A part of ${plural(sel.reduce((a, b) => a + b, 0), 'triangle')} (${ms(t0)}).`);
      return;
    }
    this.smart = smartPart(paint, hit.face, { strength: this.partsStrength.value() });
    this.smart.pick = 0;
    this.showSmart(t0);
  }

  private showSmart(t0 = performance.now()) {
    const paint = this.host.paint();
    if (!paint || !this.smart) return;
    const c = this.smart.choices[this.smart.pick];
    const sel = new Uint8Array(paint.count);
    for (let i = 0; i < c.count; i++) sel[this.smart.order[i]] = 1;
    this.setSelection(sel, `Part ${this.smart.pick + 1} of ${this.smart.choices.length}: ${plural(c.count, 'triangle')}, ${areaWords(c.area, c.area.toFixed(0))}, edged by a fold of ${c.fold.toFixed(0)}° (${ms(t0)}). Smaller and Bigger step through the parts round it.`);
  }

  private stepPart(d: number) {
    if (!this.smart) { this.host.status('Click the model to pick a part first.'); return; }
    this.smart.pick = Math.max(0, Math.min(this.smart.choices.length - 1, this.smart.pick + d));
    this.showSmart();
  }

  private selectionFaces(): number[] {
    const out: number[] = [];
    const set = this.pickedSet(), sel = this.host.selection();
    if (set && sel) for (const f of set) out.push(f);
    return out;
  }

  private setSelection(sel: Uint8Array | null, text: string) {
    this.partsInfo.textContent = text;
    this.host.select(sel, text);
    this.showPatternWhere();
    this.drawOverlay();
  }

  private clearSelection() { this.smart = null; this.setSelection(null, 'Nothing picked.'); }

  /** Fills every triangle selected with the colour chosen (Fill the selection, and a Fill click inside it). */
  fillSelection(): number {
    const paint = this.host.paint();
    const faces = this.selectionFaces();
    if (!paint || !faces.length) { this.host.status('Select something first: a way to select is on the bar over the view, or pick a part.'); return 0; }
    paint.snapshot();
    const n = paintField(paint, solidField(this.host.active()), { faces, allow: this.allow() });
    this.host.painted();
    this.host.status(n ? `The selection is colour ${this.host.active() + 1} now: ${plural(faces.length, 'triangle')}.` : `The selection is colour ${this.host.active() + 1} already.`);
    return n;
  }

  /** The selection for the page (smoke test): how many triangles. */
  get selected(): number { const sel = this.host.selection(); let n = 0; if (sel) for (const x of sel) n += x; return n; }

  // ---------- Clean up ----------

  private cleanColour!: ReturnType<typeof colourSelect>;
  private cleanBy!: ReturnType<typeof slider>;
  private cleanSmooth!: ReturnType<typeof slider>;
  private cleanSpeck!: ReturnType<typeof slider>;

  private buildClean(): (Node | string | null)[] {
    this.cleanColour = colourSelect('clean-colour', 'Colour');
    this.colourLists.push(this.cleanColour);
    this.cleanBy = slider('clean-by', 'By', { min: 0.05, max: 10, step: 0.05, value: 0.5, unit: 'mm' });
    this.cleanSmooth = slider('clean-smooth', 'Smooth at', { min: 0.1, max: 5, step: 0.05, value: 0.6, unit: 'mm', title: 'Notches and teeth narrower than about this go' });
    this.cleanSpeck = slider('clean-speck', 'Specks under', { min: 0.05, max: 50, step: 0.05, value: 1, unit: 'mm²' });
    const run = (what: string, fn: (p: PaintView) => number) => {
      const p = this.host.paint();
      if (!p) return;
      const t0 = performance.now();
      p.snapshot();
      const n = fn(p);
      this.host.painted();
      this.host.status(`${what}: ${plural(n, 'triangle')} changed (${ms(t0)}).`);
    };
    return [this.cleanColour.el, this.cleanBy.el,
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'clean-grow', onclick: () => run(`Colour ${this.cleanColour.value() + 1} grown by ${lengthWords(this.cleanBy.value(), this.cleanBy.value(), 2)}`, (p) => growColour(p, this.cleanColour.value(), this.cleanBy.value(), { allow: this.allow(), faces: this.limitFaces() })) }, 'Grow'),
        h('button', { type: 'button', id: 'clean-shrink', onclick: () => run(`Colour ${this.cleanColour.value() + 1} shrunk by ${lengthWords(this.cleanBy.value(), this.cleanBy.value(), 2)}`, (p) => growColour(p, this.cleanColour.value(), -this.cleanBy.value(), { allow: this.allow(), faces: this.limitFaces() })) }, 'Shrink')),
      this.cleanSmooth.el,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'clean-smooth-run', onclick: () => run('Borders smoothed', (p) => smoothBorders(p, this.cleanSmooth.value(), { allow: this.allow(), faces: this.limitFaces() })) }, 'Smooth borders')),
      this.cleanSpeck.el,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'clean-specks', onclick: () => run('Specks removed', (p) => removeSpecks(p, this.cleanSpeck.value(), { allow: this.allow() })) }, 'Remove specks')),
      h('p', { class: 'small muted' }, 'Click the model to choose the colour under the pointer. Protected colours stay as they are. Smoothing works on all colours at once, like Gus Gus Goose\'s.')];
  }

  // ---------- palette: replace, merge, sort ----------

  private pickTwo(title: string, action: string, note: string, run: (a: number, b: number, swap: boolean) => void, canSwap: boolean) {
    const palette = this.host.palette();
    const a = colourSelect('colour-from', 'Colour'), b = colourSelect('colour-to', 'Into');
    a.fill(palette, (i) => this.host.colourName(i), this.host.active());
    b.fill(palette, (i) => this.host.colourName(i), this.host.active() === 0 ? Math.min(1, palette.length - 1) : 0);
    const swap = check('colour-swap', 'Swap them (each takes the other\'s place)', false);
    const d = dialog(title, false, () => {});
    d.body.append(h('p', { class: 'small muted' }, note), a.el, b.el, canSwap ? swap.el : '');
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
      h('button', { type: 'button', class: 'primary', id: 'colour-go', onclick: () => {
        if (a.value() === b.value()) { d.close(); return; }
        run(a.value(), b.value(), swap.input.checked);
        d.close();
      } }, action));
  }

  private replaceDialog() {
    this.pickTwo('Replace a colour', 'Replace', 'Everything painted in the first colour is painted in the second. The palette stays as it is.', (a, b, s) => {
      const p = this.host.paint();
      if (!p) return;
      if (this.locked.has(a) || (s && this.locked.has(b))) { this.host.status('That colour is protected.'); return; }
      applyColourChange(p, s ? swapColours(p.palette, a, b) : replaceColour(p.palette, a, b));
      this.host.paletteChanged();
      this.host.status(s ? `Colours ${a + 1} and ${b + 1} swapped.` : `Colour ${a + 1} is colour ${b + 1} now.`);
    }, true);
  }

  private mergeDialog() {
    this.pickTwo('Merge colours', 'Merge', 'The first colour is painted in the second and taken off the palette (the colours after it move down one).', (a, b) => {
      const p = this.host.paint();
      if (!p) return;
      if (this.locked.has(a)) { this.host.status('That colour is protected.'); return; }
      applyColourChange(p, mergeColours(p.palette, a, b));
      this.locked = new Set([...this.locked].filter((c) => c !== a).map((c) => (c > a ? c - 1 : c)));
      this.host.paletteChanged();
      this.host.status(`Colour ${a + 1} merged into colour ${b + 1}.`);
    }, false);
  }

  private sortPalette() {
    const p = this.host.paint();
    if (!p) return;
    const change = sortByCoverage(p.palette, p.colourAreas(p.palette.colours.length));
    if (change.map.every((m, i) => m === i)) { this.host.status('The colours are in order of use already.'); return; }
    applyColourChange(p, change);
    this.locked = new Set([...this.locked].map((c) => change.map[c]));
    this.host.paletteChanged();
    this.host.status('The colours are in order of how much each covers (colour 1 stays first).');
  }
}

