// Preferences (preferences.ts, mouse-presets.ts, units.ts), in the built app (called from smoke.mjs, last, as it
// reloads the page): Edit → Preferences… and Ctrl+, open the window; a mouse preset changes what the buttons do
// (Blender: the middle button turns the view, the left one is left to the tools, and Paint still paints with it), the
// status bar and Help → Keyboard shortcuts say so; the orthographic camera by the button beside the view cube, numpad 5
// and Preferences, with picking, Measure, Lay flat, Section, the handles, the view cube and Fit all working in it;
// turning round the point under the pointer and zooming to the pointer; Zoom to selected (Z) on faces selected; inches
// in the status bar, Scene, Resize (typed in inches too) and Measure; the theme dark, light or as the system has it,
// the View menu's Dark theme still working; the printer shared with Print Review; and everything kept over a reload.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A box 40 × 30 × 20 mm (X, Y, Z as the app has them), twelve triangles facing out; written Y up, as OBJ files are. */
function box() {
  const v = [];
  for (const z of [0, 20]) for (const y of [-15, 15]) for (const x of [-20, 20]) v.push(`v ${x} ${z} ${-y}`);
  // corners: 1 (−,−,0) 2 (+,−,0) 3 (−,+,0) 4 (+,+,0), 5–8 the same at z 20
  const f = ['1 3 4', '1 4 2', '5 6 8', '5 8 7', '1 2 6', '1 6 5', '3 7 8', '3 8 4', '1 5 7', '1 7 3', '2 4 8', '2 8 6'].map((t) => `f ${t}`);
  return ['o prefs-box', ...v, ...f].join('\n');
}

const goTab = async (page, t) => { await page.click(`#tabs button[data-tab="${t}"]`); await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; }); };
const lookFrom = (page, view) => page.$eval(`#views button[data-view="${view}"]`, (b) => b.click());
const settle = (page) => page.waitForTimeout(700);
/** A point of the model (mm) on the page, as the camera shows it now. */
const onPage = (page, p) => page.evaluate((p) => {
  const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect();
  const THREE_V = st.camera.position.clone().set(p[0], p[1], p[2]).project(st.camera);
  return [r.left + ((THREE_V.x + 1) / 2) * r.width, r.top + ((1 - THREE_V.y) / 2) * r.height];
}, p);
const camera = (page) => page.evaluate(() => {
  const st = window.modelPainter.stage, c = st.camera;
  return { type: c.type, ortho: st.orthographic, pos: c.position.toArray(), target: st.controls.target.toArray(), quat: c.quaternion.toArray(), zoom: c.zoom, ppm: st.pixelsPerMm() };
});
const moved = (a, b, eps = 1e-3) => a.some((x, i) => Math.abs(x - b[i]) > eps);
const hint = (page) => page.textContent('#view-hint');
const choose = (page, name, value) => page.click(`label:has(#pref-${name}-${value})`);

export async function smokePrefs({ page, check, open, out }) {
  writeFileSync(join(out, 'prefs-box.obj'), box());
  const info = await open(['prefs-box.obj']);
  check(/12 triangles/.test(info ?? ''), `the box opens: ${info}`);
  // a clean start, as on a first run
  await page.evaluate(() => localStorage.removeItem('model-painter-preferences'));

  // ---------- the window ----------
  await page.click('#menu-edit-button');
  const item = await page.$eval('#preferences', (b) => ({ text: b.textContent, key: b.querySelector('.menu-key')?.textContent }));
  check(/Preferences…/.test(item.text) && item.key === 'Ctrl+,', `Edit has Preferences…, Ctrl+, beside it: ${JSON.stringify(item)}`);
  await page.click('#preferences');
  await page.waitForSelector('#preferences-dialog');
  const first = await page.evaluate(() => ({
    mouse: document.getElementById('pref-mouse').value, options: [...document.querySelectorAll('#pref-mouse option')].map((o) => o.textContent),
    camera: document.querySelector('input[name="pref-camera"]:checked').value, units: document.querySelector('input[name="pref-units"]:checked').value,
    theme: document.querySelector('input[name="pref-theme"]:checked').value, orbit: document.getElementById('pref-orbit-cursor').checked, zoom: document.getElementById('pref-zoom-cursor').checked,
    printer: document.getElementById('pref-printer').value,
  }));
  check(first.mouse === 'workshop' && first.options.join('|') === 'Model Workshop (default)|Blender|Fusion 360|Bambu Studio / PrusaSlicer'
    && first.camera === 'perspective' && first.units === 'mm' && first.theme === 'dark' && !first.orbit && first.zoom && first.printer,
  `Preferences opens on the defaults, with the four mouse controls: ${JSON.stringify(first)}`);
  await page.keyboard.press('Escape');
  check(!(await page.$('#preferences-dialog')), 'Escape closes it');
  await page.keyboard.press('Control+,');
  check(!!(await page.waitForSelector('#preferences-dialog', { timeout: 3000 }).catch(() => null)), 'Ctrl+, opens it too');

  // ---------- the mouse ----------
  const rect = await page.$eval('#stage canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const mid = [rect.x + rect.w / 2, rect.y + rect.h / 2];
  /** what the orbit controls were told the button does, pressed with `keys` held (three.js MOUSE: 0 turn, 1 zoom, 2 move) */
  const pressed = async (button, keys = []) => {
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.move(mid[0] + 200, mid[1] + 150);
    await page.mouse.down({ button });
    const b = await page.evaluate(() => ({ ...window.modelPainter.stage.controls.mouseButtons }));
    await page.mouse.up({ button });
    for (const k of keys) await page.keyboard.up(k);
    return b;
  };
  const drag = async (button, from, by, keys = []) => {
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down({ button });
    for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + (by[0] * i) / 8, from[1] + (by[1] * i) / 8);
    await page.mouse.up({ button });
    for (const k of keys) await page.keyboard.up(k);
    await settle(page);
  };
  await page.keyboard.press('Escape');
  await lookFrom(page, 'iso');
  await settle(page);
  const defMiddle = await pressed('middle'), defLeft = await pressed('left');
  check(defLeft.LEFT === 0 && defMiddle.MIDDLE === 2 && defMiddle.RIGHT === 2, `the default mouse as it always was: left turns, middle and right move: ${JSON.stringify([defLeft, defMiddle])}`);
  check(/^Left drag: turn the view · Right or middle drag: move it · Scroll: zoom/.test(await hint(page)), `the status bar says so: ${await hint(page)}`);

  await page.keyboard.press('Control+,');
  await page.waitForSelector('#preferences-dialog');
  await page.selectOption('#pref-mouse', 'blender');
  check(/Middle drag turns the view/.test(await page.textContent('#pref-mouse-note')), `the choice says what it does: ${await page.textContent('#pref-mouse-note')}`);
  await page.keyboard.press('Escape');
  const bMiddle = await pressed('middle'), bShift = await pressed('middle', ['Shift']), bCtrl = await pressed('middle', ['Control']), bLeft = await pressed('left');
  // with Shift or Ctrl held OrbitControls swaps turning (0) and moving (2) itself, so moving is asked for as 0 then
  check(bMiddle.MIDDLE === 0 && bShift.MIDDLE === 0 && bCtrl.MIDDLE === 1 && bLeft.LEFT === -1 && bLeft.RIGHT === -1,
    `Blender: middle turns, Shift+middle moves, Ctrl+middle zooms, the left and right are free: ${JSON.stringify([bMiddle, bShift, bCtrl, bLeft])}`);
  check(/^Middle drag: turn the view · Shift\+middle drag: move it · Scroll or Ctrl\+middle drag: zoom/.test(await hint(page)), `the status bar follows the preset: ${await hint(page)}`);
  {
    const c0 = await camera(page);
    await drag('left', [mid[0] - 100, mid[1]], [160, 40]);
    const c1 = await camera(page);
    await drag('middle', [mid[0] - 100, mid[1]], [160, 40]);
    const c2 = await camera(page);
    await drag('middle', [mid[0] - 100, mid[1]], [160, 40], ['Shift']);
    const c3 = await camera(page);
    check(!moved(c0.quat, c1.quat) && !moved(c0.pos, c1.pos) && moved(c1.quat, c2.quat) && !moved(c2.quat, c3.quat) && moved(c2.target, c3.target),
      `Blender: a left drag leaves the view, a middle drag turns it, Shift+middle moves it: ${JSON.stringify({ left: moved(c0.quat, c1.quat), leftPos: moved(c0.pos, c1.pos), middle: moved(c1.quat, c2.quat), shiftTurn: moved(c2.quat, c3.quat), shift: moved(c2.target, c3.target) })}`);
  }
  await page.click('#menu-help-button');
  await page.click('#shortcuts');
  const keys = await page.textContent('#shortcuts-dialog');
  check(/The view \(mouse: Blender\)/.test(keys) && /Middle dragTurn the view/.test(keys) && /Shift\+middle dragMove the view/.test(keys) && /Num 5/.test(keys) && /Num \. or Z/.test(keys),
    'Help, Keyboard shortcuts shows the mouse as Blender has it, and the new keys');
  await page.keyboard.press('Escape');
  // Paint still paints with the left button (Fill, a click), and the view still turns with the middle one there
  await goTab(page, 'paint');
  await page.keyboard.press('g');
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(300);
  const filled = await page.textContent('#status');
  const p0 = await camera(page);
  await drag('middle', [mid[0] - 100, mid[1]], [120, 0]);
  check(/is colour \d+ now|already/.test(filled) && moved(p0.quat, (await camera(page)).quat) && /^Click: fill.*Middle drag: turn the view/.test(await hint(page)),
    `with Blender's mouse Paint fills with a left click and the middle button turns the view: ${filled} / ${await hint(page)}`);
  await page.keyboard.press('b');
  await goTab(page, 'model');

  // the slicers' mouse: the left turns, the right moves; on Paint the right turns
  await page.keyboard.press('Control+,');
  await page.selectOption('#pref-mouse', 'slicer');
  await page.keyboard.press('Escape');
  const sLeft = await pressed('left'), sRight = await pressed('right');
  check(sLeft.LEFT === 0 && sRight.RIGHT === 2, `Bambu Studio / PrusaSlicer: left turns, right moves: ${JSON.stringify([sLeft, sRight])}`);
  // A right click opens the context menu, but a global shortcut still works.
  await page.waitForSelector('#context-menu');
  await page.keyboard.press('Control+,');
  await page.waitForSelector('#preferences-dialog');
  check(await page.isHidden('#context-menu'), 'Ctrl+, closes the context menu and opens Preferences');
  await page.selectOption('#pref-mouse', 'fusion');
  await page.keyboard.press('Escape');
  const fMiddle = await pressed('middle'), fShift = await pressed('middle', ['Shift']);
  check(fMiddle.MIDDLE === 2 && fShift.MIDDLE === 2 && /^Shift\+middle drag: turn the view · Middle drag: move it/.test(await hint(page)),
    `Fusion 360: middle moves, Shift+middle turns: ${JSON.stringify([fMiddle, fShift])} ${await hint(page)}`);
  await page.keyboard.press('Control+,');
  await page.selectOption('#pref-mouse', 'workshop');
  await page.keyboard.press('Escape');

  // ---------- turning round the point under the pointer, zooming to the pointer ----------
  await lookFrom(page, 'iso');
  await settle(page);
  {
    // a corner of the box's top, off the middle of the view
    const at = await onPage(page, [12, -8, 20]);
    const point = await page.evaluate(([x, y]) => { const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect(); return st.pointAt(x - r.left, y - r.top)?.toArray() ?? null; }, at);
    check(!!point && Math.abs(point[2] - 20) < 0.3, `the point under the pointer is found on the model: ${JSON.stringify(point)}`);
    // off: it turns round the middle, so the point slides across the screen
    await drag('left', at, [90, 30]);
    const offAfter = await onPage(page, point);
    await lookFrom(page, 'iso');
    await settle(page);
    await page.keyboard.press('Control+,');
    await page.check('#pref-orbit-cursor');
    await page.keyboard.press('Escape');
    await drag('left', at, [90, 30]);
    const onAfter = await onPage(page, point);
    const c = await camera(page);
    check(Math.hypot(onAfter[0] - at[0], onAfter[1] - at[1]) < 3 && Math.hypot(offAfter[0] - at[0], offAfter[1] - at[1]) > 10,
      `turning round the point under the pointer keeps that point where it was on the screen (${onAfter.map(Math.round)} for ${at.map(Math.round)}; round the middle: ${offAfter.map(Math.round)}) ${JSON.stringify(c.target.map((v) => +v.toFixed(1)))}`);
  }
  {
    await lookFrom(page, 'iso');
    await settle(page);
    const t0 = (await camera(page)).target;
    await page.mouse.move(mid[0] + 150, mid[1] + 80);
    await page.mouse.wheel(0, -300);
    await settle(page);
    const t1 = (await camera(page)).target;
    await lookFrom(page, 'iso');
    await settle(page);
    await page.keyboard.press('Control+,');
    await page.uncheck('#pref-zoom-cursor');
    await page.keyboard.press('Escape');
    await page.mouse.move(mid[0] + 150, mid[1] + 80);
    await page.mouse.wheel(0, -300);
    await settle(page);
    const t2 = (await camera(page)).target;
    check(moved(t0, t1, 0.05) && !moved(t0, t2, 0.05), `the wheel zooms to the pointer, or with that off to the middle: ${JSON.stringify([t0, t1, t2].map((t) => t.map((v) => +v.toFixed(1))))}`);
    await page.keyboard.press('Control+,');
    await page.check('#pref-zoom-cursor');
    await page.uncheck('#pref-orbit-cursor');
    await page.keyboard.press('Escape');
  }

  // ---------- orthographic ----------
  await lookFrom(page, 'iso');
  await settle(page);
  const before = await camera(page);
  await page.click('#view-ortho');
  await settle(page);
  const flat = await camera(page);
  check(flat.ortho && flat.type === 'OrthographicCamera' && (await page.getAttribute('#view-ortho', 'aria-pressed')) === 'true' && !moved(before.quat, flat.quat) && Math.abs(flat.ppm / before.ppm - 1) < 0.02,
    `the button by the view cube makes the view orthographic, looking the same way at the same size: ${JSON.stringify({ type: flat.type, ppm: [before.ppm, flat.ppm] })}`);
  await page.keyboard.press('Numpad5');
  check(!(await camera(page)).ortho && (await page.getAttribute('#view-ortho', 'aria-pressed')) === 'false', 'numpad 5 puts it back in perspective');
  await page.click('#menu-view-button');
  await page.click('#menu-view [data-press="view-ortho"]');
  check((await camera(page)).ortho, 'and View → Orthographic makes it flat again');
  await page.click('#menu-view-button');
  check((await page.getAttribute('#menu-view [data-press="view-ortho"]', 'aria-checked')) === 'true', 'the View menu ticks Orthographic');
  await page.keyboard.press('Escape');
  {
    // the handles, Pose's and the rings follow the camera
    const follows = await page.evaluate(() => { const m = window.modelPainter; return m.handles.controls.camera === m.stage.camera && m.poseTab.gizmo.camera === m.stage.camera; });
    check(follows, 'the part handles and the pose gizmo use the orthographic camera');
    // picking: the ray into the triangle index meets the face the GPU draws there
    await lookFrom(page, 'iso');
    await settle(page);
    const picks = await page.evaluate(() => {
      const m = window.modelPainter, st = m.stage;
      if (!m.picker) return null;
      const out = [];
      for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.4], [0.55, 0.6], [0.5, 0.62]]) {
        const x = Math.round(st.width * fx), y = Math.round(st.height * fy);
        out.push([m.picker.faceAt(st.camera, x, y, st.width, st.height), m.picker.faceAtGpu(st.camera, x, y, st.width, st.height)]);
      }
      return out;
    });
    check(!!picks && picks.every(([a, b]) => a === b) && picks.some(([a]) => a >= 0), `orthographic: picking a face agrees with what is drawn: ${JSON.stringify(picks)}`);
    // Fit: all of the box on the screen, filling much of it
    await page.keyboard.press('f');
    await settle(page);
    const corners = [];
    for (const x of [-20, 20]) for (const y of [-15, 15]) for (const z of [0, 20]) corners.push(await onPage(page, [x, y, z]));
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const fits = Math.min(...xs) > rect.x && Math.max(...xs) < rect.x + rect.w && Math.min(...ys) > rect.y && Math.max(...ys) < rect.y + rect.h && (Math.max(...ys) - Math.min(...ys)) > rect.h * 0.3;
    check(fits, `orthographic: F fits the box in the view: x ${Math.round(Math.min(...xs))}–${Math.round(Math.max(...xs))}, y ${Math.round(Math.min(...ys))}–${Math.round(Math.max(...ys))} of ${JSON.stringify(rect)}`);
    // the view cube: the front
    await lookFrom(page, 'front');
    await settle(page);
    const front = await page.evaluate(() => { const st = window.modelPainter.stage; const d = st.camera.getWorldDirection(st.camera.position.clone()); return d.toArray(); });
    check(Math.abs(front[1] - 1) < 1e-3 && (await camera(page)).ortho, `orthographic: the cube's Front looks straight at the front: ${JSON.stringify(front)}`);
    // Measure: two points 20 mm apart across the front, measured exactly (no perspective to foreshorten them)
    await page.keyboard.press('m');
    await page.evaluate(() => { document.getElementById('status').textContent = ''; });
    const a = await onPage(page, [-10, -15, 8]), b = await onPage(page, [10, -15, 8]);
    await page.mouse.click(a[0], a[1]);
    await page.mouse.click(b[0], b[1]);
    const measured = await page.textContent('#status');
    check(/Straight: 20\.0 mm/.test(measured), `orthographic: Measure clicks land where they are pointed: ${measured}`);
    await page.keyboard.press('Escape');
    // Section: on, and the picks still agree
    await page.click('#aid-section');
    await settle(page);
    await lookFrom(page, 'iso');
    await settle(page);
    const cut = await page.evaluate(() => {
      const m = window.modelPainter, st = m.stage, out = [];
      for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.45], [0.55, 0.55]]) {
        const x = Math.round(st.width * fx), y = Math.round(st.height * fy);
        out.push([m.picker.faceAt(st.camera, x, y, st.width, st.height), m.picker.faceAtGpu(st.camera, x, y, st.width, st.height)]);
      }
      return { on: m.section.active, out };
    });
    check(cut.on && cut.out.every(([x, y]) => x === y), `orthographic with Section on: the picks agree with what shows: ${JSON.stringify(cut)}`);
    await page.click('#aid-section');
    // Lay flat: the front clicked lies on the bed, so the box stands 30 mm tall
    await lookFrom(page, 'front');
    await settle(page);
    await page.click('#turn-lay-flat');
    const f = await onPage(page, [5, -15, 12]);
    await page.mouse.click(f[0], f[1]);
    await page.waitForFunction(() => !window.modelPainter.layFlat?.active, null, { timeout: 10000 }).catch(() => {});
    const tall = await page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions; let lo = Infinity, hi = -Infinity; for (let i = 2; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); } return [lo, hi]; });
    check(Math.abs(tall[0]) < 1e-3 && Math.abs(tall[1] - 30) < 1e-3, `orthographic: Lay flat on the front face stands the box on it: Z ${tall.map((v) => v.toFixed(2)).join(' to ')}`);
    await page.click('#undo');
    await page.waitForTimeout(300);
  }

  // ---------- Zoom to selected ----------
  {
    await lookFrom(page, 'iso');
    await settle(page);
    await page.keyboard.press('f');
    await settle(page);
    const all = await camera(page);
    // nothing selected: the whole model, as F
    await page.keyboard.press('z');
    await settle(page);
    const none = await camera(page);
    check(!moved(all.target, none.target, 0.01) && Math.abs(none.ppm - all.ppm) < 1e-6, 'Z with nothing selected frames all of the model');
    // the front face selected (Surface, a click), then Z: it fills the view, framed on it
    await page.click('#view-select-surface');
    await page.waitForFunction(() => window.modelPainter.selectTool.selecting());
    const p = await onPage(page, [0, -15, 10]);
    await page.mouse.click(p[0], p[1]);
    await page.waitForTimeout(300);
    await page.keyboard.press('z');
    await settle(page);
    const z = await camera(page);
    check(Math.abs(z.target[1] + 15) < 0.5 && Math.abs(z.target[2] - 10) < 0.5 && z.ppm > all.ppm * 1.05 && /Zoomed to the faces selected/.test(await page.textContent('#status')),
      `Z frames the faces selected: looking at ${z.target.map((v) => +v.toFixed(1))}, ${z.ppm.toFixed(2)} px/mm against ${all.ppm.toFixed(2)}`);
    await page.click('#clean-pick-clear');
    await page.click('#view-select-surface');
  }

  // ---------- units ----------
  await page.keyboard.press('Control+,');
  await choose(page, 'units', 'in');
  await page.keyboard.press('Escape');
  // Scene redraws on the next frame: wait for it rather than read it the same instant
  await page.waitForFunction(() => /0\.787 in/.test(document.getElementById('rtab-history').textContent), null, { timeout: 5000 }).catch(() => {});
  {
    const shown = await page.evaluate(() => ({
      stats: document.getElementById('model-stats').textContent,
      // what the box shows (its value reads in mm: length-boxes.ts)
      height: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(document.getElementById('size-height')), heightMm: document.getElementById('size-height').value,
      unit: document.getElementById('size-height').parentElement.querySelector('.unit').textContent, info: document.getElementById('size-info').textContent,
      scene: document.getElementById('rtab-history').textContent,
    }));
    check(/1\.575 × 1\.181 × 0\.787 in$/.test(shown.stats) && shown.height === '0.787' && Number(shown.heightMm) === 20 && shown.unit === 'in' && /1\.575 × 1\.181 × 0\.787 in/.test(shown.info) && /1\.575 × 1\.181 × 0\.787 in/.test(shown.scene),
      `inches: the status bar, Resize and Scene: ${JSON.stringify({ ...shown, scene: undefined })}`);
    // a height typed in inches: 1 in is 25.4 mm
    await page.fill('#size-height', '1');
    await page.dispatchEvent('#size-height', 'change');
    await page.$eval('#size-height', (b) => b.blur());
    await page.waitForTimeout(200);
    const h = await page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions; let hi = -Infinity; for (let i = 2; i < P.length; i += 3) hi = Math.max(hi, P[i]); return hi; });
    check(Math.abs(h - 25.4) < 0.01 && /Sized to 1 in tall/.test(await page.textContent('#status')), `Resize takes inches: ${h.toFixed(2)} mm tall (${await page.textContent('#status')})`);
    // and back to 20 mm, typed in inches
    await page.fill('#size-height', String(20 / 25.4));
    await page.dispatchEvent('#size-height', 'change');
    await page.$eval('#size-height', (b) => b.blur());
    await page.waitForTimeout(200);
    // Measure in inches: 20 mm across the front
    await lookFrom(page, 'front');
    await settle(page);
    await page.keyboard.press('m');
    await page.evaluate(() => { document.getElementById('status').textContent = ''; });
    const height = await page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions; let hi = -Infinity; for (let i = 2; i < P.length; i += 3) hi = Math.max(hi, P[i]); return hi; });
    const a = await onPage(page, [-10, -15, height / 2]), b = await onPage(page, [10, -15, height / 2]);
    await page.mouse.click(a[0], a[1]);
    await page.mouse.click(b[0], b[1]);
    const said = await page.textContent('#status');
    check(/Straight: 0\.787 in/.test(said), `Measure in inches: ${said}`);
    await page.keyboard.press('Escape');
  }

  // ---------- the theme ----------
  await page.keyboard.press('Control+,');
  await choose(page, 'theme', 'light');
  const light = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: window.modelPainter.stage.scene.background.getHexString() }));
  await page.emulateMedia({ colorScheme: 'dark' });
  await choose(page, 'theme', 'system');
  const sysDark = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(100);
  const sysLight = await page.evaluate(() => document.documentElement.dataset.theme);
  check(light.theme === 'light' && sysDark === 'dark' && sysLight === 'light', `the theme: light, then as the system has it (dark, light): ${JSON.stringify([light, sysDark, sysLight])}`);
  await page.keyboard.press('Escape');
  // View → Dark theme still works, and Preferences shows what it chose
  await page.click('#menu-view-button');
  await page.click('#theme');
  const viaMenu = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, kept: JSON.parse(localStorage.getItem('model-painter-preferences')).theme }));
  check(viaMenu.theme === 'dark' && viaMenu.kept === 'dark', `View, Dark theme still switches it, kept as the choice: ${JSON.stringify(viaMenu)}`);
  await page.emulateMedia({ colorScheme: null });

  // ---------- the printer ----------
  await page.keyboard.press('Control+,');
  await page.selectOption('#pref-printer', 'prusa-mk4');
  await page.keyboard.press('Escape');
  const bedNow = await page.evaluate(() => ({ review: document.getElementById('bed').value, kept: JSON.parse(localStorage.getItem('model-painter-printer') ?? '{}').bed }));
  check(bedNow.review === 'prusa-mk4' && bedNow.kept === 'prusa-mk4', `the printer chosen in Preferences is the one on Print Review: ${JSON.stringify(bedNow)}`);

  // ---------- kept over a reload ----------
  await page.keyboard.press('Control+,');
  await page.selectOption('#pref-mouse', 'blender');
  await choose(page, 'camera', 'orthographic');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForFunction(() => !!window.modelPainter?.stage);
  const kept = await page.evaluate(() => {
    const st = window.modelPainter.stage;
    return { ortho: st.orthographic, pressed: document.getElementById('view-ortho').getAttribute('aria-pressed'), preset: st.mousePreset.id, theme: document.documentElement.dataset.theme, bed: document.getElementById('bed')?.value };
  });
  check(kept.ortho && kept.pressed === 'true' && kept.preset === 'blender' && kept.theme === 'dark' && kept.bed === 'prusa-mk4', `the preferences are kept over a reload: ${JSON.stringify(kept)}`);
  const stats = await open(['prefs-box.obj']);
  check(/1\.575 × 1\.181 × 0\.787 in$/.test(await page.textContent('#model-stats')), `inches too: ${stats} / ${await page.textContent('#model-stats')}`);
  // back to the defaults for whatever runs after
  await page.evaluate(() => localStorage.removeItem('model-painter-preferences'));
}
