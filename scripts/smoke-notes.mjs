// Notices over the view, Rotate, Flip and Mirror's menus as pictures, and
// lengths in inches everywhere a length is shown or typed, in the built app
// (called from smoke.mjs, before Preferences, which reloads the page).
//
// Notices (notices.ts): a project that can't be read gives a failure that
// stays until it is closed, its message under Details and in the status bar's
// Messages; Make watertight on an open box gives a result with Undo, which
// takes the step back, and fades by itself; Colour relief on a model with no
// paint gives "Paint the model first" with Go to Paint, which goes there.
// The menus: each button has its picture (the axis letters in the axis
// colours, X red, Y green, Z blue), and Flip, Rotate and Mirror still turn
// and mirror the model the right way round each axis; the rings icon stays
// lit while the rings show. Inches: boxes of lengths on the panels, the cut's
// card, the handles and Section show inches and take what is typed in inches
// (read in millimetres by the app), and the words that give lengths say in.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const goTab = async (page, t) => { await page.click(`#tabs button[data-tab="${t}"]`); await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; }); };
const choose = (page, name, value) => page.click(`label:has(#pref-${name}-${value})`);

/** A box 40 × 30 × 20 mm with no lid (OBJ, Y up), to be made watertight. */
function openBox() {
  const v = [];
  for (const z of [0, 20]) for (const y of [-15, 15]) for (const x of [-20, 20]) v.push(`v ${x} ${z} ${-y}`);
  const f = ['1 3 4', '1 4 2', '1 2 6', '1 6 5', '3 7 8', '3 8 4', '1 5 7', '1 7 3', '2 4 8', '2 8 6'].map((t) => `f ${t}`);
  return ['o open-box', ...v, ...f].join('\n');
}
/** A corner of a box: (0,0,0), (40,0,0), (0,30,0), (0,0,20) (X, Y, Z as the app has them), lopsided every way. */
function wedge() {
  // OBJ is Y up: the app's (x, y, z) is the file's (x, z, -y)
  const p = [[0, 0, 0], [40, 0, 0], [0, 30, 0], [0, 0, 20]].map(([x, y, z]) => `v ${x} ${z} ${-y}`);
  return ['o wedge', ...p, 'f 1 3 2', 'f 1 2 4', 'f 1 4 3', 'f 2 3 4'].join('\n');
}

export async function smokeNotes({ page, check, open, out }) {
  writeFileSync(join(out, 'open-box.obj'), openBox());
  writeFileSync(join(out, 'wedge.obj'), wedge());
  const notices = () => page.evaluate(() => [...document.querySelectorAll('#notices .notice:not(.leaving)')].map((n) => ({
    tone: n.dataset.tone, title: n.querySelector('.notice-title')?.textContent, text: n.querySelector('.notice-text')?.textContent ?? '',
    buttons: [...n.querySelectorAll('.notice-actions button')].map((b) => b.textContent), details: n.querySelector('.notice-details code')?.textContent ?? '',
  })));
  const closeAll = () => page.evaluate(() => { for (const n of document.querySelectorAll('#notices .notice')) n.remove(); });

  // ---------- a failure stays until it is closed ----------
  await open(['open-box.obj']);
  await closeAll();
  await page.evaluate(async () => { await window.modelPainter.openProject(Uint8Array.from([80, 75, 1, 2, 3, 4]), 'broken.mpaint'); });
  await page.waitForSelector('#notices .notice.error', { timeout: 10000 });
  await page.waitForTimeout(400); // slid in
  let n = await notices();
  const where = await page.evaluate(() => { const a = document.querySelector('#notices .notice').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return { inView: a.top >= s.top && a.bottom <= s.bottom && a.left >= s.left && a.right <= s.right, right: s.right - a.right < 40 && a.top > s.top + s.height / 2 }; });
  check(n.length === 1 && n[0].tone === 'error' && n[0].title === "broken.mpaint couldn't be opened." && /not a Model Workshop project/.test(n[0].details) && where.inView && where.right
    && /broken\.mpaint/.test(await page.textContent('#status')),
  `a project that can't be read: a failure at the bottom right of the view, the message under Details, the status bar says so too: ${JSON.stringify({ n, where })}`);
  await page.waitForTimeout(7000);
  check((await notices()).length === 1, 'the failure is still there after the time a result fades in');
  await page.click('#status-log-open');
  const log = await page.$$eval('#status-log-list li', (l) => l.map((x) => x.textContent));
  check(await page.isVisible('#status-log') && /broken\.mpaint/.test(log[0] ?? ''), `Messages, beside the status bar, keeps the running log, newest first: ${log.slice(0, 2).join(' | ')}`);
  await page.keyboard.press('Escape');
  await page.click('#notices .notice.error .notice-close');
  await page.waitForTimeout(500);
  check((await notices()).length === 0 && await page.isHidden('#status-log'), 'closed, it is gone');

  // ---------- a result with Undo ----------
  const tris = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  const t0 = await tris();
  await goTab(page, 'repair');
  await page.evaluate(() => document.getElementById('finish-run').click());
  await page.waitForSelector('#notices .notice.done', { timeout: 60000 });
  n = await notices();
  const t1 = await tris();
  check(t0 === 10 && t1 > t0 && n[0]?.title === 'Made watertight.' && n[0].buttons.includes('Undo'), `Make watertight: a result over the view with Undo: ${t0} → ${t1} triangles, ${JSON.stringify(n)}`);
  await page.click('#notices .notice.done .notice-undo');
  await page.waitForTimeout(300);
  const t2 = await tris();
  check(t2 === t0 && /Undone/.test(await page.textContent('#status')) && (await notices()).length === 0,
    `its Undo takes the step back and the notice goes: ${t2} triangles, ${await page.textContent('#status')}`);
  await page.evaluate(() => document.getElementById('finish-run').click());
  await page.waitForSelector('#notices .notice.done', { timeout: 60000 });
  await page.mouse.move(5, 300);
  await page.waitForTimeout(6800);
  check((await notices()).length === 0, 'a result fades by itself after a few seconds');

  // ---------- Go to: the fix is in another workspace ----------
  await goTab(page, 'relief');
  await page.evaluate(() => document.getElementById('relief-colours-run').click());
  await page.waitForSelector('#notices .notice.warn', { timeout: 10000 }).catch(() => {});
  n = await notices();
  check(n[0]?.tone === 'warn' && n[0].title === 'Paint the model first.' && n[0].buttons.includes('Go to Paint'), `Colour relief with nothing painted: a notice with Go to Paint: ${JSON.stringify(n)}`);
  if (n[0]?.buttons.includes('Go to Paint')) {
    await page.click('#notices .notice.warn .notice-go');
    await page.waitForTimeout(300);
    check((await page.getAttribute('#tabs button[data-tab="paint"]', 'aria-selected')) === 'true' && (await notices()).length === 0, 'Go to Paint goes to Paint, and the notice goes');
  }
  await closeAll();

  // ---------- Rotate, Flip and Mirror's menus as pictures ----------
  await open(['wedge.obj']);
  await goTab(page, 'model');
  const look = await page.evaluate(() => {
    const ic = (id) => document.querySelector(`#${id} svg.ic`)?.getAttribute('data-ic') ?? null;
    const colour = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).color : null; };
    const root = getComputedStyle(document.documentElement);
    const want = (v) => { const d = document.createElement('i'); d.style.color = root.getPropertyValue(v); document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    return {
      icons: ['turn-x', 'turn-y', 'turn-z', 'turn-any-x', 'turn-any-y', 'turn-any-z', 'turn-free', 'mirror-x', 'mirror-y', 'mirror-z', 'turn-reset'].map(ic),
      letters: ['#turn-x .axis-tag', '#turn-y .axis-tag', '#turn-z .axis-tag'].map(colour),
      arrows: ['#turn-any-x', '#turn-any-y', '#turn-any-z'].map(colour),
      axes: ['--axis-x', '--axis-y', '--axis-z'].map(want),
      mirrorWords: ['mirror-x', 'mirror-y', 'mirror-z'].map((id) => document.getElementById(id).textContent.trim()),
      reset: document.getElementById('turn-reset').textContent.trim(),
    };
  });
  check(JSON.stringify(look.icons) === JSON.stringify(['flipX', 'flipY', 'flipZ', 'turnX', 'turnY', 'turnZ', 'rings', 'mirror', 'mirrorY', 'mirrorZ', 'reset'])
    && JSON.stringify(look.letters) === JSON.stringify(look.axes) && JSON.stringify(look.arrows) === JSON.stringify(look.axes) && new Set(look.axes).size === 3
    && JSON.stringify(look.mirrorWords) === JSON.stringify(['Side to side', 'Front to back', 'Top to bottom']) && look.reset === 'As it came',
  `the menus are pictures: Flip's tipped boxes, Rotate's arrows round each axis in its colour, Mirror's shapes across a line, As it came with its reset icon: ${JSON.stringify(look)}`);
  const size = () => page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); } return hi.map((v, d) => Math.round(v - lo[d])).join('×'); });
  // how lopsided it is along each axis: the mean of its corners from the middle of its box (a mirror turns its sign)
  const lean = () => page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions, n = P.length / 3; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], sum = [0, 0, 0]; for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); sum[d] += P[i + d]; } return sum.map((s, d) => Math.sign(Math.round(s / n - (lo[d] + hi[d]) / 2))); });
  const reset = async () => { await page.click('#tool-rotate'); await page.click('#turn-reset'); await page.mouse.click(5, 5); };
  const s0 = await size(), l0 = await lean();
  const flips = {};
  for (const a of ['x', 'y', 'z']) { await page.click('#tool-flip'); await page.click(`#turn-${a}`); flips[a] = await size(); await page.mouse.click(5, 5); await reset(); }
  check(s0 === '40×30×20' && flips.x === '40×20×30' && flips.y === '20×30×40' && flips.z === '30×40×20', `Flip X, Y and Z from the pictures: ${s0} → ${JSON.stringify(flips)}`);
  const turns = {};
  for (const a of ['x', 'y', 'z']) { await page.click('#tool-rotate'); await page.fill('#turn-angle', '90'); await page.click(`#turn-any-${a}`); turns[a] = await size(); await page.mouse.click(5, 5); await reset(); }
  check(turns.x === '40×20×30' && turns.y === '20×30×40' && turns.z === '30×40×20', `Rotate 90° round X, Y and Z by the arrows: ${JSON.stringify(turns)}`);
  const mirrors = {};
  for (const a of ['x', 'y', 'z']) { await page.click('#tool-mirror'); await page.click(`#mirror-${a}`); mirrors[a] = await lean(); await page.mouse.click(5, 5); await page.click('#undo'); }
  check(l0.every((v) => v !== 0) && ['x', 'y', 'z'].every((a, d) => mirrors[a].every((v, k) => v === (k === d ? -l0[k] : l0[k]))),
    `Mirror side to side, front to back and top to bottom each turns the model over its own axis only: ${JSON.stringify({ l0, mirrors })}`);
  await page.click('#tool-rotate');
  await page.click('#turn-free');
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400); // (its colour eases in)
  const lit = await page.evaluate(() => { const b = document.getElementById('turn-free'); return { pressed: b.getAttribute('aria-pressed'), bg: getComputedStyle(b).backgroundColor, accent: (() => { const d = document.createElement('i'); d.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent'); document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })() }; });
  await page.click('#turn-free');
  const unlit = await page.getAttribute('#turn-free', 'aria-pressed');
  await page.mouse.click(5, 5);
  check(lit.pressed === 'true' && lit.bg === lit.accent && unlit === 'false', `Rotate in the view is a rings icon, lit while the rings show: ${JSON.stringify(lit)}, then ${unlit}`);

  // ---------- inches ----------
  const shown = (id) => page.evaluate((id) => { const el = document.getElementById(id); return { shown: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(el), value: el.value, unit: (el.parentElement.querySelector('.unit') ?? document.getElementById('handles-unit'))?.textContent }; }, id);
  await page.keyboard.press('Control+,');
  await choose(page, 'units', 'in');
  await page.keyboard.press('Escape');
  await goTab(page, 'relief');
  const depth = await shown('relief-d-depth');
  await page.fill('#relief-d-depth', '0.1');
  await page.dispatchEvent('#relief-d-depth', 'change');
  const typed = await shown('relief-d-depth');
  await goTab(page, 'repair');
  const gap = await shown('finish-gap-mm');
  await goTab(page, 'paint');
  const brush = await shown('brush-num');
  await goTab(page, 'cut');
  await page.click('#cut-add button[data-axis="z"]');
  const cutPos = await shown('cut-position-num');
  const clearance = await shown('cut-clearance');
  const listed = await page.textContent('#cut-list');
  await page.keyboard.press('Escape');
  await goTab(page, 'print');
  await page.click('#rail-map .rail-btn[data-section="printer-step"]').catch(() => {});
  const fit = await page.textContent('#bed-fit');
  const nozzle = await shown('nozzle');
  // Select's join distance is tiny: it keeps two figures in inches rather than showing 0
  const joinBox = await shown('select-join');
  await goTab(page, 'model');
  const inches = { depth, typed, gap, brush, cutPos, clearance, listed, fit, nozzle, joinBox };
  check(depth.unit === 'in' && depth.shown === '0.02' && depth.value === '0.5' && typed.value === '2.54' && typed.shown === '0.1'
    && gap.unit === 'in' && gap.value === '1' && gap.shown === '0.039' && brush.unit === 'in' && cutPos.unit === 'in' && clearance.unit === 'in'
    && /Z at -?[\d.]+ in\b/.test(listed) && /\d+(\.\d+)? × \d+(\.\d+)? × \d+(\.\d+)? in\)/.test(fit) && nozzle.unit === 'mm' && nozzle.shown === nozzle.value
    && joinBox.unit === 'in' && joinBox.value === '0.01' && joinBox.shown === '0.00039',
  `inches where millimetres were: Remesh, Repair, the brush, the cut's card and the Cut list, the bed, Select's join (a box typed in inches is read in mm; the nozzle stays in mm, as printers give it): ${JSON.stringify(inches)}`);
  await page.keyboard.press('Control+,');
  await choose(page, 'units', 'mm');
  await page.keyboard.press('Escape');
  const back = await shown('relief-d-depth');
  check(back.unit === 'mm' && back.shown === '2.54' && back.value === '2.54', `back in millimetres the box shows what was typed in inches, in mm: ${JSON.stringify(back)}`);
  await page.evaluate(() => { const b = document.getElementById('relief-d-depth'); b.value = '0.5'; b.dispatchEvent(new Event('change')); });
  await closeAll();

  // ---------- the selection's bar, the Apply bar and the notices keep clear of each other ----------
  await open(['plate-grid.glb']);
  await goTab(page, 'relief');
  // a selection: Material, then a click on the model in the middle of the view
  await page.click('#view-select-material');
  const mid = await page.evaluate(() => { const r = document.querySelector('#stage > canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(200);
  await page.fill('#relief-d-vertices', '20');
  await page.click('#relief-displace-run');
  await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const rect = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); const r = e?.getBoundingClientRect(); return r && r.width ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null; }, sel);
  const apart = (a, b) => !!a && !!b && (a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t);
  const sel = await rect('#select-bar'), applyBar = await rect('#apply-bar');
  const picked = await page.evaluate(() => window.modelPainter.selectTool.count());
  check(picked > 0 && !!sel && !!applyBar && apart(sel, applyBar), `with something selected the Apply bar sits under the selection's bar, not over it: ${JSON.stringify({ picked, sel, applyBar })}`);
  await page.click('#apply-bar-apply');
  await page.waitForSelector('#notices .notice.done', { timeout: 30000 });
  // the edit clears the selection: select again with the notice up
  if (!(await page.evaluate(() => window.modelPainter.selectTool.count()))) await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(400);
  const note = await rect('#notices .notice'), sel2 = await rect('#select-bar');
  check(apart(sel2, note) && (await page.evaluate(() => document.getElementById('view-centre').style.marginTop)) === '',
    `the notice keeps clear of the selection's bar, and with no Apply bar nothing is moved: ${JSON.stringify({ sel2, note })}`);
  await page.click('#clean-pick-clear');
  await closeAll();
}
