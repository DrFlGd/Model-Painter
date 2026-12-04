// Plates: several models and cut pieces laid out on the printer's bed, seen
// from above (arranged for you, dragged to move, turned a quarter round) and
// saved as one 3MF, each its own object with its own paint, all in one
// palette (core/plate.ts), or opened in the slicer on the desktop.

import { dialog, h } from './prepare-image.ts';
import { desktop } from './desktop.ts';
import { arrange, clashes, type Bed } from '../core/beds.ts';
import { box, plateObjects, type PlateItem } from '../core/plate.ts';
import { objects3mf } from '../core/export.ts';
import { join } from '../core/zip-write.ts';
import { lengthUnit, sizeLengths } from './units.ts';

export interface PlateHost {
  bed(): Bed;
  /** the model shown, at print size, standing on the plate, with its paint */
  current(): PlateItem | null;
  /** the cut pieces, each laid flat to print (none when not cut) */
  pieces(): PlateItem[];
  /** models the person picks from files, at print size */
  pick(): Promise<PlateItem[]>;
  /** the name files are saved under */
  name(): string;
  /** saves a file (desktop: a save dialog; browser: a download); where, or null when cancelled */
  save(file: string, bytes: Uint8Array): Promise<string | null>;
  /** opens a 3MF in the slicer (desktop) */
  openInSlicer(file: string, make: () => Promise<Uint8Array>): Promise<string | null>;
  status(text: string): void;
}

interface OnPlate { item: PlateItem; w: number; d: number; h: number; x: number; y: number; turned: boolean }

const GAP = 5;
const COLOURS = ['#4f8fd8', '#d8834f', '#5fb36b', '#b05fc0', '#c9b23d', '#4fb8b8', '#d85f7d', '#8a8f99'];
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function onPlate(item: PlateItem): OnPlate {
  const { lo, hi } = box(item.mesh);
  return { item, w: hi[0] - lo[0], d: hi[1] - lo[1], h: hi[2] - lo[2], x: 0, y: 0, turned: false };
}

/** Its footprint as it lies: across X and Y. */
const size = (p: OnPlate) => (p.turned ? [p.d, p.w] : [p.w, p.d]);

/** what is on the plate, kept between openings (until the page closes) */
let kept: OnPlate[] = [];

/** Opens the Plate dialog. */
export function openPlate(host: PlateHost): void {
  const bed = host.bed();
  const items = kept;
  const d = dialog(`Plate: ${bed.name}`, true, () => { kept = items; });
  d.element.id = 'plate-dialog';
  const canvas = h('canvas', { class: 'plate-canvas', id: 'plate-canvas', width: 640, height: 480 });
  const list = h('ul', { class: 'plate-list', id: 'plate-list' });
  const info = h('p', { class: 'small', id: 'plate-info' });
  let selected = -1;

  // ---- the bed, from above: X right, Y away from you (up on the screen)
  const view = () => {
    const [W, D] = bed.size;
    const k = Math.min((canvas.width - 20) / W, (canvas.height - 20) / D);
    return { k, ox: canvas.width / 2, oy: canvas.height / 2, W, D };
  };
  const bad = () => clashes(items.map((p) => { const [w, dd] = size(p); return { x: p.x, y: p.y, w, d: dd }; }), bed, 1);
  const draw = () => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const { k, ox, oy, W, D } = view();
    const css = getComputedStyle(d.element);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = css.getPropertyValue('--panel-2').trim() || '#f2f2f0';
    g.strokeStyle = css.getPropertyValue('--line').trim() || '#bbb';
    g.lineWidth = 1;
    g.fillRect(ox - (W * k) / 2, oy - (D * k) / 2, W * k, D * k);
    g.strokeRect(ox - (W * k) / 2, oy - (D * k) / 2, W * k, D * k);
    g.beginPath();
    for (let x = -Math.floor(W / 2 / 50) * 50; x <= W / 2; x += 50) { g.moveTo(ox + x * k, oy - (D * k) / 2); g.lineTo(ox + x * k, oy + (D * k) / 2); }
    for (let y = -Math.floor(D / 2 / 50) * 50; y <= D / 2; y += 50) { g.moveTo(ox - (W * k) / 2, oy - y * k); g.lineTo(ox + (W * k) / 2, oy - y * k); }
    g.globalAlpha = 0.35; g.stroke(); g.globalAlpha = 1;
    const wrong = bad();
    items.forEach((p, i) => {
      const [w, dd] = size(p);
      const x = ox + (p.x - w / 2) * k, y = oy - (p.y + dd / 2) * k;
      g.fillStyle = wrong.has(i) ? '#e0604f' : COLOURS[i % COLOURS.length];
      g.globalAlpha = 0.75;
      g.fillRect(x, y, w * k, dd * k);
      g.globalAlpha = 1;
      g.strokeStyle = i === selected ? '#111' : 'rgba(0,0,0,0.4)';
      g.lineWidth = i === selected ? 2 : 1;
      g.strokeRect(x, y, w * k, dd * k);
      g.fillStyle = '#fff';
      g.font = '12px system-ui, sans-serif';
      g.fillText(String(i + 1), x + 4, y + 14, Math.max(8, w * k - 8));
    });
    const n = wrong.size;
    info.textContent = !items.length ? 'Nothing on the plate yet: add the model shown, its cut pieces or models from files.'
      : n ? `${plural(n, 'object')} ${n === 1 ? 'is' : 'are'} off the bed or touching another (red): move ${n === 1 ? 'it' : 'them'}, or arrange them again.`
      : `${plural(items.length, 'object')} on the ${lengthUnit() === 'in' ? sizeLengths(bed.size, 0) : `${bed.size[0]} × ${bed.size[1]} mm`} bed.`;
    save.disabled = slicer.disabled = !items.length;
  };
  const renderList = () => {
    list.replaceChildren(...items.map((p, i) => {
      const [w, dd] = size(p);
      return h('li', { class: i === selected ? 'selected' : '', 'data-item': String(i), onclick: () => { selected = i; renderList(); draw(); } },
        h('i', { class: 'piece-swatch', style: { background: COLOURS[i % COLOURS.length] } }),
        h('span', null, `${i + 1}. ${p.item.name}`, h('small', null, `${sizeLengths([w, dd, p.h], 0)} · ${plural(p.item.palette.length, 'colour')}`)),
        h('span', { class: 'plate-buttons' },
          h('button', { type: 'button', title: 'Turn a quarter round', 'aria-label': `Turn ${p.item.name}`, onclick: (e: Event) => { e.stopPropagation(); p.turned = !p.turned; renderList(); draw(); } }, '⟳'),
          h('button', { type: 'button', title: 'Another one', 'aria-label': `Copy ${p.item.name}`, onclick: (e: Event) => { e.stopPropagation(); add([p.item], false); } }, '+1'),
          h('button', { type: 'button', title: 'Take it off the plate', 'aria-label': `Remove ${p.item.name}`, onclick: (e: Event) => { e.stopPropagation(); items.splice(i, 1); selected = -1; renderList(); draw(); } }, '✕')));
    }));
  };
  const auto = () => {
    const a = arrange(items.map((p) => ({ w: p.w, d: p.d })), bed, GAP);
    a.placed.forEach((q, i) => { items[i].x = q.x; items[i].y = q.y; items[i].turned = q.turned; });
    renderList();
    draw();
    host.status(a.fits ? `Arranged ${plural(items.length, 'object')} on the bed.` : 'They don\'t all fit on this bed: the ones in red are off it. Take some off for another plate.');
  };
  /** onto the plate; `again`: arrange them all after */
  const add = (more: PlateItem[], again = true) => {
    if (!more.length) return;
    for (const it of more) items.push(onPlate(it));
    if (again) auto();
    else { selected = items.length - 1; renderList(); draw(); }
  };

  // ---- dragging on the bed
  let drag: { i: number; dx: number; dy: number } | null = null;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const { k, ox, oy } = view();
    const sx = canvas.width / r.width, sy = canvas.height / r.height;
    return [((e.clientX - r.left) * sx - ox) / k, -((e.clientY - r.top) * sy - oy) / k];
  };
  canvas.addEventListener('pointerdown', (e) => {
    const [x, y] = at(e);
    let i = items.length - 1;
    for (; i >= 0; i--) { const p = items[i], [w, dd] = size(p); if (Math.abs(x - p.x) <= w / 2 && Math.abs(y - p.y) <= dd / 2) break; }
    selected = i;
    if (i >= 0) { drag = { i, dx: x - items[i].x, dy: y - items[i].y }; canvas.setPointerCapture?.(e.pointerId); }
    renderList();
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [x, y] = at(e);
    const p = items[drag.i];
    p.x = Math.round((x - drag.dx) * 2) / 2;
    p.y = Math.round((y - drag.dy) * 2) / 2;
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('dblclick', () => { if (items[selected]) { items[selected].turned = !items[selected].turned; renderList(); draw(); } });

  // ---- writing it
  const bytes = async () => {
    const plate = plateObjects(items.map((p) => p.item), items.map((p) => ({ x: p.x, y: p.y, turned: p.turned })), [bed.size[0] / 2, bed.size[1] / 2]);
    const out = await objects3mf(`${host.name()} plate`, plate.objects, plate.palette, { names: plate.names });
    return { bytes: join(out), plate };
  };
  const file = () => `${host.name()}_plate.3mf`;
  const save = h('button', {
    type: 'button', class: 'primary', id: 'plate-save', onclick: async () => {
      const { bytes: b, plate } = await bytes();
      const where = await host.save(file(), b);
      if (where) host.status(`Saved ${where}: ${plural(items.length, 'object')} in ${plural(plate.palette.length, 'colour')}${plate.merged ? ` (${plural(plate.merged, 'colour')} past 16 printed in the nearest)` : ''}.`);
    },
  }, 'Save the plate (3MF)');
  const slicer = h('button', {
    type: 'button', id: 'plate-slicer', title: desktop ? 'Opens the plate in Bambu Studio, OrcaSlicer or PrusaSlicer' : 'Only the desktop app can open a slicer', onclick: async () => {
      try {
        const where = await host.openInSlicer(file(), async () => (await bytes()).bytes);
        if (where) host.status(`Opened ${where} in the slicer.`);
      } catch (e) { host.status(`It couldn't be opened in the slicer: ${e instanceof Error ? e.message : String(e)}`); }
    },
  }, 'Open in slicer');

  const current = host.current(), pieces = host.pieces();
  d.body.append(
    h('p', { class: 'small muted' }, 'Lay out several models or cut pieces on one bed and save them as one 3MF: each keeps its own paint, all in one palette (colours alike are one filament). Drag one to move it; double-click it, or ⟳, to turn it.'),
    h('div', { class: 'row' },
      h('button', { type: 'button', id: 'plate-add-model', disabled: !current, onclick: () => { const c = host.current(); if (c) add([c]); } }, 'Add the model shown'),
      h('button', { type: 'button', id: 'plate-add-pieces', disabled: !pieces.length, title: pieces.length ? '' : 'Cut it on Cut first', onclick: () => add(host.pieces()) }, 'Add its cut pieces'),
      h('button', { type: 'button', id: 'plate-add-file', onclick: async () => { try { add(await host.pick()); } catch (e) { host.status(e instanceof Error ? e.message : String(e)); } } }, 'Add a model file…'),
      h('button', { type: 'button', id: 'plate-arrange', onclick: auto }, 'Arrange'),
      h('button', { type: 'button', id: 'plate-clear', onclick: () => { items.length = 0; selected = -1; renderList(); draw(); } }, 'Clear')),
    h('div', { class: 'plate-layout' }, h('div', { class: 'plate-frame' }, canvas), list),
    info);
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Close'), slicer, save);
  renderList();
  draw();
}
