import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICONS, ICON_NAMES, iconSvg, isIcon, type IconName } from '../src/web/icons.ts';

// Every name the first icon file had: code across the app uses these, so a
// rename or a removal must fail here first.
const ORIGINAL = [
  'cube', 'pose', 'repair', 'texture', 'paint', 'remesh', 'cut', 'review',
  'undo', 'redo', 'folder', 'export', 'save', 'file', 'theme', 'help', 'recipe', 'record',
  'pick', 'move', 'rotate', 'resize', 'flip', 'mirror', 'layFlat', 'reset',
  'face', 'surface', 'piece', 'material', 'part', 'seam', 'grow', 'shrink', 'invert', 'clear', 'remove', 'keepOnly', 'merge',
  'measure', 'section', 'eye', 'eyeOff', 'fit', 'hand', 'perspective', 'textured', 'clay', 'wireframe', 'vertexColours',
  'overhang', 'thickness', 'sideBySide', 'search', 'chevronLeft', 'chevronRight', 'chevronDown', 'plus', 'more',
  'brush', 'fill', 'wholePart', 'stamp', 'text', 'image', 'eyedropper', 'erase', 'corners', 'spool', 'wand', 'photo',
  'watertight', 'quick', 'hidden', 'gap', 'loose', 'hollow', 'flatten', 'base', 'holes',
  'refine', 'displace', 'simplify', 'relief', 'bump', 'plane', 'peg', 'spread',
  'printer', 'plate', 'layers', 'look', 'opened', 'ok', 'warn', 'error', 'pending', 'inProgress', 'info', 'bed', 'ruler', 'triangles',
];

// Names added with the redesign, which the app is starting to use.
const ADDED = [
  'weld', 'duplicate', 'rename', 'edit', 'lock', 'unlock', 'link', 'settings', 'keyboard', 'palette', 'home', 'zoomIn', 'zoomOut',
  'grid', 'light', 'dark', 'play', 'pause', 'stop', 'bone', 'attach', 'magnet', 'dowel', 'key', 'autoOrient', 'support', 'nozzle',
  'colourChange', 'download', 'upload', 'close', 'check', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight', 'drag', 'collapse',
  'expand', 'history', 'compare', 'scene', 'stats', 'symmetry', 'mix', 'chevronUp', 'painted',
  // Scene's parts: their faces selected under Select (0.17.x)
  'selectFaces',
  // the handles on the parts selected: dropped to the bed (0.17.4)
  'dropToBed',
  // Preferences: the flat view's toggle by the view cube
  'orthographic',
];

const ELEMENTS = new Set(['path', 'circle', 'rect', 'line', 'ellipse', 'polyline', 'polygon', 'g']);
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;

/** The elements of an icon's markup, or a reason it is not well-formed. */
function parse(markup: string): { name: string; attrs: Record<string, string> }[] {
  const out: { name: string; attrs: Record<string, string> }[] = [];
  const open: string[] = [];
  const tag = /<(\/?)([a-z]+)((?:\s+[a-zA-Z][a-zA-Z-]*="[^"<>]*")*)\s*(\/?)>/gy;
  let at = 0;
  while (at < markup.length) {
    tag.lastIndex = at;
    const m = tag.exec(markup);
    assert.ok(m, `not a tag at ${at}: ${markup.slice(at, at + 40)}`);
    const [all, close, name, attrText, selfClose] = m;
    assert.ok(ELEMENTS.has(name), `element <${name}> is not one icons use`);
    assert.equal((all.match(/"/g) ?? []).length % 2, 0, `odd quotes in ${all}`);
    if (close) {
      assert.equal(open.pop(), name, `</${name}> closes nothing`);
    } else {
      const attrs: Record<string, string> = {};
      for (const [, k, v] of attrText.matchAll(/([a-zA-Z][a-zA-Z-]*)="([^"]*)"/g)) {
        assert.ok(!(k in attrs), `${k} twice in ${all}`);
        attrs[k] = v;
      }
      out.push({ name, attrs });
      if (!selfClose) {
        assert.equal(name, 'g', `<${name}> must close itself`);
        open.push(name);
      }
    }
    at += all.length;
  }
  assert.deepEqual(open, [], 'unclosed <g>');
  return out;
}

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** Every point a path's data names (end points and control points), in absolute units. */
function pathPoints(d: string): [number, number][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const pts: [number, number][] = [];
  let x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = '';
  const num = () => {
    const t = tokens[i++];
    assert.ok(t !== undefined && /^[-+.\d]/.test(t), `number expected in "${d}"`);
    return Number(t);
  };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else assert.ok(cmd && cmd.toLowerCase() !== 'z', `numbers without a command in "${d}"`);
    const lower = cmd.toLowerCase(), rel = cmd !== cmd.toUpperCase();
    assert.ok(lower in ARGS, `unknown command ${cmd}`);
    if (lower === 'z') { x = sx; y = sy; continue; }
    const n = Array.from({ length: ARGS[lower] }, num);
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (lower === 'h') { x = ox + n[0]; pts.push([x, y]); }
    else if (lower === 'v') { y = oy + n[0]; pts.push([x, y]); }
    else if (lower === 'a') {
      assert.ok((n[3] === 0 || n[3] === 1) && (n[4] === 0 || n[4] === 1), `arc flags in "${d}"`);
      x = ox + n[5]; y = oy + n[6]; pts.push([x, y]);
    } else {
      for (let k = 0; k < n.length; k += 2) pts.push([ox + n[k], oy + n[k + 1]]);
      x = ox + n[n.length - 2]; y = oy + n[n.length - 1];
    }
    if (lower === 'm') { sx = x; sy = y; cmd = rel ? 'l' : 'L'; }
  }
  return pts;
}

/** The corners of what an element covers, in the units of the 24 grid. */
function extent(el: { name: string; attrs: Record<string, string> }): [number, number][] {
  const a = (k: string) => {
    const v = Number(el.attrs[k] ?? 0);
    assert.ok(Number.isFinite(v), `${k}="${el.attrs[k]}" is not a number`);
    return v;
  };
  switch (el.name) {
    case 'path':
      assert.match(el.attrs.d ?? '', PATH_DATA, 'path data');
      assert.match(el.attrs.d, /^\s*[Mm]/, 'path data starts with a move');
      return pathPoints(el.attrs.d);
    case 'circle': return [[a('cx') - a('r'), a('cy') - a('r')], [a('cx') + a('r'), a('cy') + a('r')]];
    case 'ellipse': return [[a('cx') - a('rx'), a('cy') - a('ry')], [a('cx') + a('rx'), a('cy') + a('ry')]];
    case 'rect': return [[a('x'), a('y')], [a('x') + a('width'), a('y') + a('height')]];
    case 'line': return [[a('x1'), a('y1')], [a('x2'), a('y2')]];
    case 'polyline': case 'polygon': {
      const n = (el.attrs.points ?? '').trim().split(/[\s,]+/).map(Number);
      assert.ok(n.length >= 4 && n.length % 2 === 0 && n.every(Number.isFinite), 'points');
      return Array.from({ length: n.length / 2 }, (_, k) => [n[2 * k], n[2 * k + 1]] as [number, number]);
    }
    default: return [];
  }
}

test('every icon from the first set is still there', () => {
  for (const name of ORIGINAL) assert.ok(isIcon(name), `${name} is missing`);
});

test('the names added with the redesign are there', () => {
  for (const name of ADDED) assert.ok(isIcon(name), `${name} is missing`);
});

test('ICON_NAMES lists every icon once', () => {
  assert.deepEqual([...ICON_NAMES].sort(), Object.keys(ICONS).sort());
  assert.equal(new Set(ICON_NAMES).size, ICON_NAMES.length);
});

test('every icon is well-formed markup of the allowed elements', () => {
  for (const name of ICON_NAMES) {
    try {
      const els = parse(ICONS[name]);
      assert.ok(els.length > 0, 'empty');
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`);
    }
  }
});

test('every coordinate lies on the 24 grid', () => {
  for (const name of ICON_NAMES) {
    for (const el of parse(ICONS[name])) {
      for (const [x, y] of extent(el)) {
        assert.ok(x >= 0 && x <= 24 && y >= 0 && y <= 24, `${name}: <${el.name}> reaches ${x},${y}`);
      }
    }
  }
});

test('numbers are written compactly (no "1.500" or "-0.5")', () => {
  for (const name of ICON_NAMES) {
    const bad = ICONS[name].match(/\d\.\d*0(?![\d.])|(?<![\d.])0\.\d|\d\.\d{3,}/);
    assert.equal(bad, null, `${name}: ${bad?.[0]}`);
  }
});

test('no two icons are the same drawing', () => {
  const seen = new Map<string, IconName>();
  for (const name of ICON_NAMES) {
    const key = ICONS[name].replace(/\s+/g, ' ').trim();
    assert.ok(!seen.has(key), `${name} draws the same as ${seen.get(key)}`);
    seen.set(key, name);
  }
});

test('iconSvg gives a hidden 24-grid svg of the asked size', () => {
  for (const name of ICON_NAMES) {
    const svg = iconSvg(name);
    assert.match(svg, /^<svg [^>]*aria-hidden="true"[^>]*>/, name);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /<\/svg>$/);
    assert.ok(svg.includes(ICONS[name]));
  }
  assert.match(iconSvg('cube', 16), /width="16" height="16"/);
  assert.match(iconSvg('cube'), /width="20" height="20"/);
});
