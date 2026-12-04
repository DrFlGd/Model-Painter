// A cut laid flat, for placing its pegs, dowels or magnets by hand: the
// solid where the cut goes through it, green where a feature's middle has its
// wall round it, and the features, added by a click, taken away by a click on
// one, moved by dragging. Seen from the side the cut's arrow points to. It
// only shows and collects; the Cut tab cuts. (After the cut view of
// gusgusgooose, which places magnets in a garment's wall the same way.)

import { dialog, h } from './prepare-image.ts';
import type { CutSection } from '../core/cut.ts';
import { lengthWords } from './units.ts';

export interface CutViewOptions {
  title: string;
  section: CutSection;
  /** the sites placed by hand so far, or null when they are placed for you */
  sites: [number, number][] | null;
  /** 'peg', 'dowel' or 'magnet' */
  what: string;
  /** the feature's diameter, mm */
  diameter: number;
}

const NS = 'http://www.w3.org/2000/svg';
const pathOf = (loops: [number, number][][]) => loops.map((l) => `M${l.map(([u, v]) => `${u.toFixed(2)} ${(-v).toFixed(2)}`).join('L')}Z`).join('');

/** Even-odd: inside the loops (outlines and holes). */
export function insideLoops(loops: [number, number][][], x: number, y: number): boolean {
  let odd = false;
  for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** The nearest point of the loops' edges to (x, y). */
function nearestOnLoops(loops: [number, number][][], x: number, y: number): { x: number; y: number; d: number } | null {
  let best: { x: number; y: number; d: number } | null = null;
  for (const loop of loops) for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[j], [bx, by] = loop[i];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(px - x, py - y);
    if (!best || d < best.d) best = { x: px, y: py, d };
  }
  return best;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Opens the cut laid flat. Resolves with the sites placed by hand, `null` for
 * placed for you, or `undefined` when closed without a change.
 */
export function placeByHand(o: CutViewOptions): Promise<[number, number][] | null | undefined> {
  return new Promise((resolve) => {
    let answer: [number, number][] | null | undefined;
    const d = dialog(o.title, true, () => resolve(answer));
    d.element.id = 'cut-view';
    const sec = o.section;
    let sites: [number, number][] = (o.sites ?? sec.auto).map(([u, v]) => [u, v]);
    let byHand = !!o.sites;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'cut-view-svg');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const wall = document.createElementNS(NS, 'path'), room = document.createElementNS(NS, 'path'), marks = document.createElementNS(NS, 'g');
    wall.setAttribute('class', 'wall'); room.setAttribute('class', 'room');
    wall.setAttribute('d', pathOf(sec.outline)); room.setAttribute('d', pathOf(sec.room));
    svg.append(wall, room, marks);
    const count = h('p', { class: 'small', id: 'cut-view-count' });
    const help = h('p', { class: 'small muted' });
    // the whole cut in view, a little round it
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const l of sec.outline) for (const [u, v] of l) { x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, -v); y1 = Math.max(y1, -v); }
    if (!(x1 > x0)) { x0 = -50; x1 = 50; y0 = -50; y1 = 50; }
    const pad = Math.max(4, (x1 - x0) * 0.06);
    const home = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
    let box = { ...home };
    const setBox = () => svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
    setBox();
    const r = o.diameter / 2;
    const at = (e: { clientX: number; clientY: number }): [number, number] => {
      const m = svg.getScreenCTM();
      if (!m) return [0, 0];
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      return [p.x, -p.y];
    };
    const fits = (u: number, v: number, but = -1) => insideLoops(sec.room, u, v) && !sites.some(([a, b], i) => i !== but && Math.hypot(a - u, b - v) < 2 * sec.hole + 0.5);
    /** where a click lands: itself when one fits there, else the nearest place within reach that does */
    const landing = (u: number, v: number, but = -1): [number, number] | null => {
      if (fits(u, v, but)) return [u, v];
      const near = nearestOnLoops(sec.room, u, v);
      if (!near || near.d > Math.max(3, box.w / 40)) return null;
      const k = 0.08 / Math.max(near.d, 1e-6), p: [number, number] = [near.x + (near.x - u) * k, near.y + (near.y - v) * k];
      return fits(p[0], p[1], but) ? p : null;
    };
    const draw = () => {
      marks.textContent = '';
      sites.forEach(([u, v], i) => {
        const hole = document.createElementNS(NS, 'circle');
        hole.setAttribute('class', 'hole');
        hole.setAttribute('cx', u.toFixed(2)); hole.setAttribute('cy', (-v).toFixed(2)); hole.setAttribute('r', sec.hole.toFixed(2));
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('class', `feature${insideLoops(sec.room, u, v) ? '' : ' bad'}`);
        c.setAttribute('cx', u.toFixed(2)); c.setAttribute('cy', (-v).toFixed(2)); c.setAttribute('r', r.toFixed(2));
        c.dataset.i = String(i);
        marks.append(hole, c);
      });
      count.textContent = `${plural(sites.length, o.what)}, ${byHand ? 'placed by hand' : 'placed for you'}.`;
      use.disabled = false;
      auto.disabled = !byHand;
    };
    const changed = () => { byHand = true; draw(); };
    help.textContent = (sec.room.length
      ? `Green is where a ${lengthWords(o.diameter)} ${o.what} fits with the wall round it. Click there to add one, click one to take it away, drag one to move it.`
      : `Nowhere on this cut is there room for a ${lengthWords(o.diameter)} ${o.what} with the wall round it: make it smaller or the wall thinner.`)
      + ' Seen from the side the cut\'s arrow points to. Scroll to zoom, drag the background to move. Each is still made shorter where it would break through, or left out.';

    let down: { x: number; y: number; i: number; from: [number, number]; box: typeof box; moved: boolean } | null = null;
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const t = e.target as SVGElement;
      const i = t.classList.contains('feature') ? Number(t.dataset.i) : -1;
      down = { x: e.clientX, y: e.clientY, i, from: i >= 0 ? [...sites[i]] as [number, number] : [0, 0], box: { ...box }, moved: false };
      svg.setPointerCapture?.(e.pointerId);
    });
    svg.addEventListener('pointermove', (e) => {
      if (!down) return;
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) return;
      down.moved = true;
      if (down.i >= 0) {
        const [u, v] = at(e);
        const to = landing(u, v, down.i);
        if (to) { sites[down.i] = to; draw(); }
      } else {
        const s = Math.max(box.w / (svg.clientWidth || 1), box.h / (svg.clientHeight || 1));
        box = { ...box, x: down.box.x - (e.clientX - down.x) * s, y: down.box.y - (e.clientY - down.y) * s };
        setBox();
      }
    });
    svg.addEventListener('pointerup', (e) => {
      if (!down) return;
      const dn = down;
      down = null;
      if (dn.i >= 0) {
        if (!dn.moved) sites.splice(dn.i, 1);
        else if (sites[dn.i][0] === dn.from[0] && sites[dn.i][1] === dn.from[1]) return;
        changed();
        return;
      }
      if (dn.moved) return;
      const [u, v] = at(e);
      const to = landing(u, v);
      if (!to) {
        count.textContent = insideLoops(sec.outline, u, v)
          ? `There is no room there for a ${lengthWords(o.diameter)} ${o.what}${sites.some(([a, b]) => Math.hypot(a - u, b - v) < 2 * sec.hole + 0.5) ? ', or it is too near another' : ''}. Green shows where one fits.`
          : 'Click on the green part of the cut.';
        return;
      }
      sites.push(to);
      changed();
    });
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [u, v] = at(e), f = e.deltaY > 0 ? 1.2 : 1 / 1.2;
      const w = Math.min(home.w * 1.5, Math.max(4, box.w * f)), k = w / box.w;
      box = { x: u - (u - box.x) * k, y: -v - (-v - box.y) * k, w, h: box.h * k };
      setBox();
    }, { passive: false });

    const auto = h('button', { type: 'button', id: 'cut-view-auto', onclick: () => { sites = sec.auto.map(([u, v]) => [u, v]); byHand = false; draw(); } }, 'Place them for me');
    const use = h('button', {
      type: 'button', class: 'primary', id: 'cut-view-use', onclick: () => {
        answer = byHand ? sites.map(([u, v]) => [Math.round(u * 100) / 100, Math.round(v * 100) / 100] as [number, number]) : null;
        d.close();
      },
    }, 'Use these');
    d.body.append(h('div', { class: 'cut-view-frame' }, svg), count, help);
    d.footer.append(
      h('button', { type: 'button', onclick: () => { box = { ...home }; setBox(); } }, 'Show all'),
      auto,
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
      use);
    draw();
    // for tests: the place on the screen of a point of the cut
    (d.element as HTMLElement & { screenOf?: (u: number, v: number) => [number, number] }).screenOf = (u, v) => {
      const m = svg.getScreenCTM();
      if (!m) return [0, 0];
      const p = new DOMPoint(u, -v).matrixTransform(m);
      return [p.x, p.y];
    };
  });
}
