// Side by side: the view split by a divider, the model in its own textures
// (the Textured look) on the left and its paint (the Painted look) on the
// right, from the same camera, to see how the paint matches the game
// texture. The scene is drawn twice a frame, each time into its side of the
// divider (scissored), with only that side's look shown: one canvas, and on
// a big model about the cost of drawing each look once. Dragging the divider
// wipes between them, a double-click puts it back in the middle, and its
// handle takes the arrow keys. Painting goes on as ever on either side: it
// is one model. It is offered only for a model with textures and paint, and
// steps aside while the view can't be split (cut pieces shown, the original
// shown to compare), coming back after. The same divider also draws two
// variants of the work against each other (variants-view.ts sets a `SplitPair`):
// that takes the view's split while it is set, and the paint's comes back after.

import type * as THREE from 'three';
import type { Stage } from './stage.ts';
import { h } from './prepare-image.ts';
import { decorateIcons } from './icons.ts';
import './side-by-side.css';

export interface SplitHost {
  stage: Stage;
  /** the model in its own textures, and its paint, as the view draws them (null: none) */
  textured(): THREE.Object3D | null;
  painted(): THREE.Object3D | null;
  /** why side by side can't be offered ('' when it can): no textures, nothing painted */
  unavailable(): string;
  /** why the view can't be split just now ('' when it can): the cut pieces shown, the original shown to compare */
  blocked(): string;
  /** drawing the textured side (true) or done with it: the paint's brush rings drawn over it, if any; returns whether the paint is drawn for them */
  rings?(on: boolean): boolean;
  /** turned on: the model's textures shown as Textured shows them (not bare or in vertex colours) */
  wantTextures(): void;
  /** after it was turned on or off */
  changed(): void;
  status(text: string): void;
}

/** Two other things drawn either side of the divider, in place of the textures and the paint: their names, and what shows each side. */
export interface SplitPair {
  /** the left side's name and the right's, over each */
  names: [string, string];
  /** what shows on each side (as the stage's `SplitDraw` has it) */
  draw: { left(): void; right(): void; restore(): void };
}

/** Where the divider is, as a share of the view's width, kept off the very edges. */
export const clampSplit = (at: number): number => Math.min(0.98, Math.max(0.02, at));

/** The divider moved by a key: arrows a step (Shift: a big one), Home and End to the edges; null for another key. */
export function splitKey(at: number, key: string, shift = false): number | null {
  const step = shift ? 0.1 : 0.02;
  if (key === 'ArrowLeft' || key === 'ArrowDown') return clampSplit(at - step);
  if (key === 'ArrowRight' || key === 'ArrowUp') return clampSplit(at + step);
  if (key === 'Home') return clampSplit(0);
  if (key === 'End') return clampSplit(1);
  return null;
}

export class SideBySide {
  private on = false;
  /** the divider, as a share of the view's width from the left */
  private at = 0.5;
  /** the split is drawn now (on, and the view can be split) */
  private drawn = false;
  private wrap: HTMLElement;
  private handle: HTMLButtonElement;
  private labels: [HTMLElement, HTMLElement];
  private dragging: number | null = null;
  /** two variants drawn instead (variants-view.ts), while set */
  private pair: SplitPair | null = null;
  private drawnPair: SplitPair | null = null;

  constructor(private host: SplitHost, private button: HTMLButtonElement, stageEl: HTMLElement) {
    this.handle = h('button', {
      type: 'button', class: 'split-handle', id: 'split-handle', role: 'separator', 'aria-orientation': 'vertical',
      'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '50', 'aria-valuetext': 'Half and half',
      'aria-label': 'Divider: the textured model on the left, its paint on the right',
      title: 'Drag to wipe between the textured model and its paint · Double-click: back to the middle · Arrow keys move it',
      'data-icon': 'drag', 'data-icon-size': '16',
    });
    this.labels = [h('span', { class: 'split-label split-label-left', id: 'split-label-left' }, 'Textured'), h('span', { class: 'split-label split-label-right', id: 'split-label-right' }, 'Painted')];
    const line = h('div', { class: 'split-line', id: 'split-line' }, this.handle);
    this.wrap = h('div', { class: 'split hidden', id: 'split' }, line, ...this.labels);
    stageEl.append(this.wrap);
    decorateIcons(this.wrap);
    new ResizeObserver(() => this.place()).observe(stageEl);

    button.addEventListener('click', () => this.setOn(!this.on));
    // the divider: dragged by its line or its handle, double-clicked to the middle, moved by the keys
    line.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      line.setPointerCapture(e.pointerId);
      this.dragging = e.pointerId;
      this.wrap.classList.add('dragging');
      this.handle.focus({ preventScroll: true });
    });
    line.addEventListener('pointermove', (e) => {
      if (this.dragging !== e.pointerId) return;
      const r = this.wrap.getBoundingClientRect();
      this.move((e.clientX - r.left) / Math.max(1, r.width));
    });
    const stop = (e: PointerEvent) => { if (this.dragging === e.pointerId) { this.dragging = null; this.wrap.classList.remove('dragging'); } };
    line.addEventListener('pointerup', stop);
    line.addEventListener('pointercancel', stop);
    line.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); this.move(0.5); });
    this.handle.addEventListener('keydown', (e) => {
      const to = splitKey(this.at, e.key, e.shiftKey);
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation(); // not the page's own keys (the workspaces, the colours)
      this.move(to);
    });
    this.render();
  }

  /** Side by side is on (it may be stepping aside just now). */
  get enabled(): boolean { return this.on; }
  /** The view is split now. */
  get active(): boolean { return this.drawn; }
  /** Where the divider is, as a share of the view's width. */
  get position(): number { return this.at; }
  /** Two variants are drawn either side of the divider just now. */
  get paired(): boolean { return !!this.pair; }

  /** Two variants drawn either side of the divider (null: back to the paint's own side by side, if on). */
  setPair(pair: SplitPair | null): void {
    this.pair = pair;
    this.refresh();
  }

  /** What the status bar says of the divider while the view is split. */
  hint(): string {
    return !this.drawn ? '' : this.pair ? ' · Drag the divider: more of one variant or the other' : ' · Drag the divider: more texture or more paint';
  }

  setOn(on: boolean): void {
    if (on) {
      const why = this.host.unavailable();
      if (why) { this.host.status(why); on = false; }
    }
    if (on === this.on) { this.render(); return; }
    this.on = on;
    if (on) {
      this.host.wantTextures();
      const blocked = this.host.blocked();
      this.host.status(blocked ? `Side by side is on; it steps aside while ${blocked}.` :'Side by side: the textures on the left, the paint on the right. Drag the divider to wipe between them; double-click it for the middle.');
    } else this.host.status('Side by side off.');
    this.refresh();
    this.render();
    this.host.changed();
  }

  /** The divider at a share of the view's width. */
  move(at: number): void {
    this.at = clampSplit(at);
    this.place();
    this.host.stage.render();
  }

  /** After the model, its textures or its paint changed: whether it can be offered (turned off when it can't). */
  update(): void {
    if (this.on && this.host.unavailable()) { this.on = false; this.refresh(); this.host.changed(); }
    this.render();
  }

  /** Each frame: the split drawn, or put aside while the view can't be split. Cheap. */
  refresh(): void {
    const pair = this.pair;
    const want = !!pair || (this.on && !this.host.blocked() && !!this.host.textured() && !!this.host.painted());
    if (want === this.drawn && pair === this.drawnPair) return;
    this.drawn = want;
    this.drawnPair = pair;
    const stage = this.host.stage;
    const [l, r] = pair ? pair.names : ['Textured', 'Painted'];
    this.labels[0].textContent = l;
    this.labels[1].textContent = r;
    this.handle.setAttribute('aria-label', `Divider: ${pair ? l : 'the textured model'} on the left, ${pair ? r : 'its paint'} on the right`);
    this.handle.title = pair
      ? `Drag to wipe between ${l} and ${r} · Double-click: back to the middle · Arrow keys move it`
      : 'Drag to wipe between the textured model and its paint · Double-click: back to the middle · Arrow keys move it';
    if (pair) {
      stage.split = { at: () => this.at * stage.width, ...pair.draw };
    } else if (want) {
      let was: [boolean, boolean] = [false, false];
      const show = (t: boolean, p: boolean) => { const a = this.host.textured(), b = this.host.painted(); if (a) a.visible = t; if (b) b.visible = p; };
      stage.split = {
        at: () => this.at * stage.width,
        // the textured side, with the brush's rings over it (painting goes on there too)
        left: () => { const a = this.host.textured(), b = this.host.painted(); was = [!!a?.visible, !!b?.visible]; show(true, !!this.host.rings?.(true)); },
        right: () => { this.host.rings?.(false); show(false, true); },
        restore: () => { this.host.rings?.(false); show(was[0], was[1]); },
      };
    } else stage.split = null;
    this.wrap.classList.toggle('hidden', !want);
    this.place();
    this.render();
    this.host.changed();
  }

  private place() {
    const pct = this.at * 100;
    this.wrap.style.setProperty('--split', `${pct}%`);
    this.handle.setAttribute('aria-valuenow', String(Math.round(pct)));
    const [l, r] = this.pair ? this.pair.names : ['textured', 'painted'];
    this.handle.setAttribute('aria-valuetext', Math.abs(pct - 50) < 0.5 ? 'Half and half' : `${Math.round(pct)}% ${l}, ${Math.round(100 - pct)}% ${r}`);
    // a label shows while its side is wide enough for it
    const w = this.wrap.clientWidth || 1;
    this.labels[0].classList.toggle('hidden', this.at * w < 96);
    this.labels[1].classList.toggle('hidden', (1 - this.at) * w < 96);
  }

  private render() {
    const why = this.host.unavailable();
    const b = this.button;
    b.disabled = !!why;
    b.classList.toggle('active', this.on);
    b.setAttribute('aria-pressed', String(this.on));
    const blocked = this.on ? this.host.blocked() : '';
    b.title = why ? `Side by side: ${why}`
      : blocked ? `Side by side steps aside while ${blocked}`
      : 'Side by side: the model in its textures on the left, its paint on the right, split by a divider you drag';
  }
}
