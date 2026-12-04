// The Stamps panel: the stamps placed on the model and not yet baked, top
// first, each with a picture of it, its name and colours. Choosing one shows
// its size, angle, how it is laid on (projection or wrap), its border and the
// colour of each of its layers, to change; it can be hidden, moved up or down
// the order, or removed. Bake keeps the paint as it is and forgets them.

import { lengthWords, sizeLengths } from './units.ts';
import { h, hex } from './prepare-image.ts';
import type { RGB } from '../core/colour.ts';
import { stampScale, withBorder, type StampRecord } from '../core/stamps.ts';
import type { StampTool } from './stamp-tool.ts';

export interface PanelHost {
  palette(): RGB[];
  status(text: string): void;
  /** makes the stamp tools the ones in use (so the chosen stamp shows its handles) */
  useStampTool(r: StampRecord): void;
  changed(): void;
}

/** A small picture of a stamp's shapes in its colours. */
function thumbnail(r: StampRecord, palette: RGB[], size = 40): HTMLCanvasElement {
  const c = h('canvas', { width: size * 2, height: size * 2, class: 'stamp-thumb', style: { width: `${size}px`, height: `${size}px` } });
  const g = c.getContext('2d');
  if (!g) return c;
  const layers = [...(r.border?.contours.length ? [{ contours: r.border.contours, rule: 'nonzero' as CanvasFillRule, colour: r.border.colour }] : []), ...r.layers];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of layers) for (const ct of l.contours) for (let i = 0; i < ct.length; i += 2) { x0 = Math.min(x0, ct[i]); x1 = Math.max(x1, ct[i]); y0 = Math.min(y0, ct[i + 1]); y1 = Math.max(y1, ct[i + 1]); }
  if (!(x1 > x0) || !(y1 > y0)) return c;
  const k = (size * 2 - 6) / Math.max(x1 - x0, y1 - y0);
  g.translate(size, size);
  g.scale(k, -k);
  g.translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  for (const l of layers) {
    const p = new Path2D();
    for (const ct of l.contours) { for (let i = 0; i < ct.length; i += 2) (i ? p.lineTo(ct[i], ct[i + 1]) : p.moveTo(ct[i], ct[i + 1])); p.closePath(); }
    g.fillStyle = hex(palette[l.colour] ?? palette[0] ?? [200, 200, 200]);
    g.fill(p, l.rule);
  }
  return c;
}

const colourSelect = (palette: RGB[], value: number, label: string, onChange: (v: number) => void) => {
  const sel = h('select', { 'aria-label': label, class: 'stamp-colour' }, ...palette.map((c, i) => h('option', { value: String(i), title: hex(c).toUpperCase() }, `Colour ${i + 1}`)));
  sel.value = String(Math.min(value, palette.length - 1));
  const chip = h('span', { class: 'chip-swatch', style: { background: hex(palette[value] ?? palette[0]) } });
  sel.addEventListener('change', () => onChange(Number(sel.value)));
  return h('span', { class: 'outline-colour' }, chip, sel);
};

const numberBox = (id: string, value: number, step: number, min: number, max: number, unit: string, onChange: (v: number) => void) => {
  const input = h('input', { type: 'number', id, step: String(step), min: String(min), max: String(max), value: String(Math.round(value * 100) / 100) });
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
  });
  return h('span', { class: 'val' }, input, h('span', { class: 'unit' }, unit));
};

/** Draws the panel for the stamps of the model shown now. */
export function renderStampsPanel(root: HTMLElement, tool: StampTool, host: PanelHost): void {
  const stack = tool.stack;
  const records = stack?.records ?? [];
  const palette = host.palette();
  const list = h('ul', { class: 'stamp-list', id: 'stamps-list' });
  const selected = tool.selectedRecord;
  const change = (r: StampRecord, what: string) => void tool.commit(r, what);
  for (const r of [...records].reverse()) {
    const i = records.indexOf(r);
    const chips = h('span', { class: 'stamp-chips' }, ...[...new Set([...(r.border?.contours.length ? [r.border.colour] : []), ...r.layers.map((l) => l.colour)])].map((c) => h('i', { style: { background: hex(palette[c] ?? palette[0]) } })));
    const row = h('li', { class: `stamp-row ${r.id === tool.selected ? 'active' : ''} ${r.hidden ? 'hidden-stamp' : ''}`, 'data-id': r.id },
      h('button', { type: 'button', class: 'stamp-pick', title: `Choose ${r.name}`, onclick: () => { tool.select(r.id === tool.selected ? null : r.id); if (tool.selected) host.useStampTool(r); } },
        thumbnail(r, palette), h('span', { class: 'stamp-name' }, r.name, h('small', null, `${r.mode === 'wrap' ? 'Wrapped' : 'Projected'}, ${lengthWords(r.width, r.width.toFixed(1))}`)), chips),
      h('span', { class: 'stamp-actions' },
        h('button', { type: 'button', class: 'icon', title: r.hidden ? 'Show it' : 'Hide it', 'aria-label': r.hidden ? `Show ${r.name}` : `Hide ${r.name}`, 'data-act': 'hide', onclick: () => change({ ...r, hidden: !r.hidden || undefined }, r.hidden ? `${r.name} shown` : `${r.name} hidden`) }, r.hidden ? '◌' : '●'),
        h('button', { type: 'button', class: 'icon', title: 'Up (over the stamps above it)', 'aria-label': `Move ${r.name} up`, disabled: i === records.length - 1, onclick: () => { stack!.reorder(r.id, 1); host.changed(); } }, '▲'),
        h('button', { type: 'button', class: 'icon', title: 'Down (under the stamps below it)', 'aria-label': `Move ${r.name} down`, disabled: i === 0, onclick: () => { stack!.reorder(r.id, -1); host.changed(); } }, '▼'),
        h('button', { type: 'button', class: 'icon', title: 'Remove it', 'aria-label': `Remove ${r.name}`, 'data-act': 'remove', onclick: () => { stack!.remove(r.id); if (tool.selected === r.id) tool.select(null); host.changed(); host.status(`${r.name} removed (Ctrl+Z brings it back).`); } }, '✕')));
    list.append(row);
  }
  const parts: (Node | null)[] = [records.length ? list : h('p', { class: 'small muted' }, 'Stamps you place stay here until you bake them: move, size, turn, recolour, hide or remove them.')];
  if (selected) {
    const r = selected;
    const s = stampScale(r);
    const box = r.box;
    const height = (box.maxY - box.minY) * s;
    const edits = h('div', { class: 'stamp-edit' },
      h('div', { class: 'field' }, h('span', null, 'Width'), numberBox('stamp-edit-width', r.width, 0.5, 0.5, 500, 'mm', (v) => change({ ...r, width: v }, `${r.name} now ${lengthWords(v)} wide`))),
      h('p', { class: 'small muted' }, `${sizeLengths([r.width, height])}.`),
      h('div', { class: 'field' }, h('span', null, 'Angle'), numberBox('stamp-edit-angle', r.angle, 5, -180, 180, '°', (v) => change({ ...r, angle: v }, `${r.name} turned to ${v}°`))),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Laid on by' },
        ...(['projection', 'wrap'] as const).map((m) => h('button', { type: 'button', class: r.mode === m ? 'active' : '', 'data-mode': m, onclick: () => { if (r.mode !== m) change({ ...r, mode: m, ...(m === 'projection' && !r.look ? { look: [0, 0, -1] as [number, number, number] } : {}) }, `${r.name} ${m === 'wrap' ? 'wrapped' : 'projected'}`); } }, m === 'wrap' ? 'Wrap' : 'Projection'))),
      ...r.layers.flatMap((l, k) => [h('div', { class: 'field' }, h('span', null, r.layers.length > 1 ? `Layer ${k + 1}` : 'Colour'),
        colourSelect(palette, l.colour, `Colour of layer ${k + 1}`, (v) => change({ ...r, layers: r.layers.map((x, j) => (j === k ? { ...x, colour: v } : x)) }, `${r.name} recoloured`))),
        // raised (+) or sunk (−) when the Relief tab makes the relief
        h('div', { class: 'field' }, h('span', { title: 'Raised (+) or sunk (−) by Colour-based texture on Remesh; 0 takes its colour\'s height' }, r.layers.length > 1 ? `Layer ${k + 1} relief` : 'Relief'),
          numberBox(`stamp-edit-relief-${k}`, r.relief?.[k] ?? 0, 0.1, -10, 10, 'mm', (v) => change({ ...r, relief: r.layers.map((_, j) => (j === k ? v : r.relief?.[j] ?? 0)) }, `${r.name}: ${r.layers.length > 1 ? `layer ${k + 1}` : 'relief'} ${v > 0 ? `raised ${lengthWords(v)}` : v < 0 ? `sunk ${lengthWords(-v)}` : 'flush'}`)))]),
      h('div', { class: 'field' }, h('span', null, 'Border'), numberBox('stamp-edit-border', r.border?.width ?? 0, 0.5, 0, 30, 'mm', async (v) => change(await withBorder(r, v, r.border?.round ?? 1, r.border?.colour ?? 0), v > 0 ? `${r.name} with a ${lengthWords(v)} border` : `${r.name} without a border`))),
      r.border ? h('div', { class: 'field' }, h('span', null, 'Rounding'), numberBox('stamp-edit-round', r.border.round, 0.5, 0, 30, 'mm', async (v) => change(await withBorder(r, r.border!.width, v, r.border!.colour), `${r.name}'s border rounded ${lengthWords(v)}`))) : null,
      r.border ? h('div', { class: 'field' }, h('span', null, 'Border colour'), colourSelect(palette, r.border.colour, 'Border colour', (v) => change({ ...r, border: { ...r.border!, colour: v } }, `${r.name}'s border recoloured`))) : null,
      r.border ? h('div', { class: 'field' }, h('span', { title: 'The border raised (+) or sunk (−) as a patch by Colour-based texture on Remesh' }, 'Border relief'),
        numberBox('stamp-edit-border-relief', r.border.relief ?? 0, 0.1, -10, 10, 'mm', (v) => change({ ...r, border: { ...r.border!, relief: v } }, `${r.name}'s border ${v > 0 ? `raised ${lengthWords(v)}` : v < 0 ? `sunk ${lengthWords(-v)}` : 'flush'}`))) : null,
      r.border ? h('label', { class: 'check', title: 'Its top (or floor) one flat plane square to the stamp, rather than following the surface' },
        h('input', { type: 'checkbox', id: 'stamp-edit-border-flat', checked: !!r.border.flat, onchange: (e: Event) => change({ ...r, border: { ...r.border!, flat: (e.target as HTMLInputElement).checked || undefined } }, `${r.name}'s border ${(e.target as HTMLInputElement).checked ? 'laid flat' : 'following the surface'}`) }), ' Border relief flat') : null,
    );
    parts.push(edits);
  }
  parts.push(h('div', { class: 'row' },
    h('button', { type: 'button', id: 'stamps-bake', disabled: !records.length, title: 'Keep the paint as it is and stop keeping the stamps as stamps', onclick: () => { stack?.bake(); tool.select(null); host.changed(); host.status('The stamps are part of the paint now (Ctrl+Z keeps them as stamps again).'); } }, 'Bake into paint')));
  root.replaceChildren(...parts.filter((p): p is Node => !!p));
}
