// Renders every icon in src/web/icons.ts into a contact sheet PNG, to look at
// the set as a whole: each icon at 16, 20, 24 and 48 px on the dark panel and
// on white, the families side by side at 20 px, a few in an accent button and
// at the tool rail's size.
//
//   node scripts/icon-sheet.mjs [out.png] [--parts dir]
//
// `--parts dir` also writes one PNG per section into `dir`, small enough to
// look at closely.

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { ICONS, ICON_NAMES, iconSvg } from '../src/web/icons.ts';

const args = process.argv.slice(2);
const partsAt = args.indexOf('--parts');
const partsDir = partsAt >= 0 ? args.splice(partsAt, 2)[1] : null;
const out = args[0] ?? 'icon-sheet.png';

// The families, in the order the app meets them. Anything not listed lands in
// "Other" so a new icon is never left off the sheet.
const FAMILIES = {
  Workspaces: ['cube', 'pose', 'repair', 'texture', 'paint', 'remesh', 'cut', 'review'],
  'Select modes': ['face', 'surface', 'piece', 'material', 'part'],
  'Place and turn': ['pick', 'move', 'rotate', 'resize', 'flip', 'mirror', 'layFlat', 'reset', 'autoOrient', 'symmetry', 'turnX', 'turnY', 'turnZ', 'flipX', 'flipY', 'flipZ', 'mirrorY', 'mirrorZ', 'rings'],
  'With the selection': ['grow', 'shrink', 'invert', 'clear', 'remove', 'keepOnly', 'merge', 'selectFaces', 'dropToBed', 'seam', 'weld', 'duplicate'],
  'How it is drawn': ['textured', 'clay', 'wireframe', 'vertexColours', 'painted', 'overhang', 'thickness', 'sideBySide', 'compare'],
  'View': ['eye', 'eyeOff', 'fit', 'hand', 'perspective', 'home', 'zoomIn', 'zoomOut', 'grid', 'light', 'dark', 'measure', 'ruler', 'angle', 'section'],
  Paint: ['brush', 'fill', 'wholePart', 'stamp', 'text', 'image', 'eyedropper', 'erase', 'corners', 'wand', 'photo', 'mix', 'emoji', 'projection', 'wrap',
    'pathLine', 'shapes', 'band', 'height', 'pattern', 'splitParts', 'cleanUp'],
  Repair: ['watertight', 'quick', 'hidden', 'gap', 'loose', 'hollow', 'flatten', 'base', 'holes', 'sheet', 'normals', 'duplicates', 'notWatertight'],
  Remesh: ['refine', 'displace', 'simplify', 'relief', 'bump', 'triangles'],
  Cut: ['plane', 'peg', 'dowel', 'key', 'magnet', 'spread'],
  Print: ['printer', 'plate', 'bed', 'layers', 'look', 'spool', 'nozzle', 'support', 'colourChange'],
  Pose: ['bone', 'attach', 'play', 'pause', 'stop', 'record'],
  Status: ['ok', 'warn', 'error', 'pending', 'inProgress', 'info', 'check'],
  'Files and history': ['undo', 'redo', 'history', 'opened', 'folder', 'file', 'save', 'export', 'download', 'upload', 'recipe', 'library'],
  Chrome: ['theme', 'help', 'settings', 'keyboard', 'palette', 'search', 'scene', 'stats', 'lock', 'unlock', 'link', 'rename', 'edit',
    'more', 'plus', 'close', 'drag', 'collapse', 'expand', 'chevronLeft', 'chevronRight', 'chevronUp', 'chevronDown',
    'arrowLeft', 'arrowRight', 'arrowUp', 'arrowDown'],
};
const listed = new Set(Object.values(FAMILIES).flat());
const missing = Object.values(FAMILIES).flat().filter((n) => !(n in ICONS));
if (missing.length) console.warn('on the sheet but not in icons.ts:', missing.join(', '));
const other = ICON_NAMES.filter((n) => !listed.has(n));
const families = Object.entries(FAMILIES).map(([k, v]) => [k, v.filter((n) => n in ICONS)]);
if (other.length) families.push(['Other', other]);

const SIZES = [16, 20, 24, 48];
const cell = (name) => `<div class="cell">
  <div class="dark">${SIZES.map((s) => iconSvg(name, s)).join('')}</div>
  <div class="light">${SIZES.map((s) => iconSvg(name, s)).join('')}</div>
  <div class="name">${name}</div>
</div>`;

const strip = (names) => `<div class="strip">${names.map((n) => `<span title="${n}">${iconSvg(n, 20)}</span>`).join('')}</div>`;

const ACCENT = ['cube', 'paint', 'watertight', 'export', 'ok', 'brush', 'play', 'cut'];
const RAIL = families.find(([k]) => k === 'Workspaces')[1];
const LABEL = { cube: 'Model', pose: 'Pose', repair: 'Repair', texture: 'Texture', paint: 'Paint', remesh: 'Remesh', cut: 'Cut', review: 'Review' };

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:24px;background:#16181d;color:#e6e8ec;font:500 12px Inter,system-ui,sans-serif;width:1560px}
h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#9aa3b2}
h2{font:600 11px Inter,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#9aa3b2;margin:0 0 8px}
section{padding:14px 0 10px;border-top:1px solid #323845}
.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}
.cell{border:1px solid #323845;border-radius:8px;overflow:hidden;background:#1e2128}
.dark,.light{display:flex;align-items:center;gap:14px;padding:8px 12px}
.dark{background:#1e2128;color:#e6e8ec}
.light{background:#fff;color:#1b1f24}
.name{padding:4px 12px 6px;color:#c3c9d4;background:#1e2128;font:500 12px ui-monospace,monospace}
.strip{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.strip span{display:inline-flex;width:32px;height:32px;align-items:center;justify-content:center;background:#1e2128;color:#e6e8ec;border-radius:6px}
.strip.l span{background:#fff;color:#1b1f24}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.acc{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 14px;border-radius:8px;background:#ff8a4c;color:#1a1208;font:600 13px Inter,system-ui,sans-serif}
.acc.sq{width:36px;padding:0;justify-content:center}
.rail{display:flex;gap:2px;padding:6px;background:#1e2128;border-radius:10px}
.tb{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;width:56px;min-height:48px;padding:5px 0;border-radius:8px;color:#c3c9d4;font:500 10.5px Inter,system-ui,sans-serif}
.tb.on{background:#2a2f39;color:#ff8a4c}
.pill{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;font:500 13px Inter,system-ui,sans-serif;background:#262a33}
</style></head><body>
<h1>Model Workshop icons</h1>
<p>${ICON_NAMES.length} icons. 24 grid, 1.75 stroke, round caps and joins. Each at 16, 20, 24 and 48 px.</p>
<section id="s-use"><h2>In use</h2>
<div class="row">
<div class="rail">${RAIL.map((n, i) => `<div class="tb${i === 4 ? ' on' : ''}">${iconSvg(n, 20)}<span>${LABEL[n] ?? n}</span></div>`).join('')}</div>
${ACCENT.slice(0, 4).map((n) => `<span class="acc">${iconSvg(n, 20)}${n}</span>`).join('')}
${ACCENT.slice(4).map((n) => `<span class="acc sq">${iconSvg(n, 20)}</span>`).join('')}
<span class="pill" style="color:#7ee2a8">${iconSvg('watertight', 16)}Watertight</span>
<span class="pill" style="color:#ffc46b">${iconSvg('notWatertight', 16)}Not watertight yet</span>
<span class="pill" style="color:#ff7b7b">${iconSvg('error', 16)}Too big for the bed</span>
<span class="pill" style="color:#9aa3b2">${iconSvg('pending', 16)}Not started</span>
</div></section>
<section id="s-families"><h2>Families at 20 px</h2>
${families.map(([k, v]) => `<div class="row" style="gap:12px"><span style="width:130px;color:#9aa3b2">${k}</span>${strip(v)}</div>`).join('')}
${families.map(([k, v]) => `<div class="row" style="gap:12px"><span style="width:130px;color:#9aa3b2">${k}</span><div class="strip l">${v.map((n) => `<span>${iconSvg(n, 20)}</span>`).join('')}</div></div>`).join('')}
</section>
${families.map(([k, v], i) => `<section id="s-${i}"><h2>${k}</h2><div class="grid">${v.map(cell).join('')}</div></section>`).join('\n')}
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1608, height: 900 } });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
if (partsDir) {
  mkdirSync(partsDir, { recursive: true });
  const ids = await page.$$eval('section', (els) => els.map((e) => e.id));
  for (const id of ids) await page.locator('#' + id).screenshot({ path: `${partsDir}/${id}.png` });
}
await browser.close();
console.log(`${ICON_NAMES.length} icons -> ${out}`);
