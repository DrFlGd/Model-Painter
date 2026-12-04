// The status bar along the bottom of the window: on the left what the app last
// said (`#status`, the live region) and after it the mouse and keys for the
// tool in use (`#view-hint`, which main.ts writes); on the right the model's
// numbers: triangles, materials, parts and its size at print size (in the
// unit chosen in Preferences, units.ts).

import { lengthUnit, sizeLengths } from './units.ts';

export interface ModelStats {
  triangles: number;
  materials: number;
  parts: number;
  /** width, depth and height in mm */
  size: [number, number, number];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** How many parts a model's faces make (each face's group; none given: one part). */
export function countParts(faceGroup: ArrayLike<number> | null | undefined): number {
  if (!faceGroup || !faceGroup.length) return 1;
  const seen = new Set<number>();
  for (let i = 0; i < faceGroup.length; i++) seen.add(faceGroup[i]);
  return seen.size;
}

/** The size of what `positions` holds (x, y, z each vertex), in its units. */
export function sizeOf(positions: ArrayLike<number>): [number, number, number] {
  if (positions.length < 3) return [0, 0, 0];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let d = 0; d < 3; d++) {
      const v = positions[i + d];
      if (v < lo[d]) lo[d] = v;
      if (v > hi[d]) hi[d] = v;
    }
  }
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}

/** The numbers as the status bar shows them ('' with no model open). */
export function statsText(s: ModelStats | null): string {
  if (!s) return '';
  return [plural(s.triangles, 'triangle'), plural(s.materials, 'material'), plural(s.parts, 'part'), sizeLengths(s.size)].join(' · ');
}

/** The model's numbers, worked out again only when the model or its place changed. */
export class StatsLine {
  private key: unknown[] = [];
  private el: HTMLElement;
  constructor(el: HTMLElement) { this.el = el; }

  /** `model` null: none open. `version` changes whenever its vertices are moved in place. */
  show(model: { positions: ArrayLike<number>; triangles: ArrayLike<number>; materials: number; faceGroup?: ArrayLike<number> | null } | null, version: unknown): void {
    const key = model ? [model.positions, model.triangles, model.materials, model.faceGroup, version, lengthUnit()] : [];
    if (key.length === this.key.length && key.every((k, i) => k === this.key[i])) return;
    this.key = key;
    const text = model ? statsText({ triangles: model.triangles.length / 3, materials: model.materials, parts: countParts(model.faceGroup), size: sizeOf(model.positions) }) : '';
    this.el.textContent = text;
    this.el.title = text ? 'The model shown: its triangles, materials and parts, and its size (width × depth × height)' : '';
  }
}

/** The messages the status line has shown, oldest first (the last hundred). */
export const statusLog: { at: Date; text: string }[] = [];
const LOG_SIZE = 100;

/**
 * The status line's whole text as its tooltip, for when the bar cuts it
 * short, and every message it shows kept in the log that Messages (the
 * button before it) opens: the running log of what the app said, notices
 * included (notices.ts).
 */
export function setupStatusBar(): void {
  const status = document.getElementById('status')!;
  const said = () => {
    const text = (status.textContent ?? '').trim();
    status.title = text;
    if (text && statusLog.at(-1)?.text !== text) {
      statusLog.push({ at: new Date(), text });
      if (statusLog.length > LOG_SIZE) statusLog.shift();
      if (!log?.classList.contains('hidden')) fill();
    }
  };
  const open = document.getElementById('status-log-open');
  const log = document.getElementById('status-log');
  const list = document.getElementById('status-log-list');
  const time = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fill = () => list?.replaceChildren(...statusLog.slice().reverse().map((m) => {
    const li = document.createElement('li');
    const t = document.createElement('time');
    t.textContent = time(m.at);
    li.append(t, m.text);
    return li;
  }));
  const show = (on: boolean) => {
    if (!log || !open) return;
    log.classList.toggle('hidden', !on);
    open.setAttribute('aria-expanded', String(on));
    if (on) fill();
  };
  if (open && log) {
    open.onclick = (e) => { e.stopPropagation(); show(log.classList.contains('hidden')); };
    document.addEventListener('pointerdown', (e) => { if (!log.classList.contains('hidden') && !log.contains(e.target as Node) && e.target !== open && !open.contains(e.target as Node)) show(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !log.classList.contains('hidden')) { show(false); open.focus(); } });
  }
  new MutationObserver(said).observe(status, { childList: true, characterData: true, subtree: true });
  said();
}
