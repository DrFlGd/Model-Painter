// The view's inspecting tools, in the built app (called from smoke.mjs). Section (section.ts): a hollow box cut by a
// plane under the view, so its walls show: on, the model's materials clipped and the view changed where it cut; the
// axis, the place and Flip move the plane; it stays through the ways of showing the model, Wireframe, and every
// workspace; with it on, the brush, the fill, Select and Measure act on what shows (the cut-away front wall is passed
// through to the wall behind it, and nothing on the cut-away side is painted, a dab's mirror image with symmetry
// included); with side by side both halves are cut; another model opened turns it off.
// Measure (measure-tool.ts), from the Model workspace: two corners of the box clicked (near enough to snap) give its
// edge and its diagonal exactly, with their X, Y and Z parts; a wall's thickness; the angle between two faces; Clear
// and Escape; M takes it up and puts it down in any workspace; Paint's rail button is the same tool.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A box from `lo` to `hi`, each side in n × n squares of two triangles; `inward` faces it into a hollow. */
function boxObj(lines, base, lo, hi, n, inward) {
  const corner = (d, s) => (s ? hi[d] : lo[d]);
  let v = base;
  // each side: the axis it faces along, which end, and the two axes across it
  for (const [a, s] of [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]]) {
    const u = (a + 1) % 3, w = (a + 2) % 3;
    const start = v;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const p = [0, 0, 0];
      p[a] = corner(a, s);
      p[u] = lo[u] + ((hi[u] - lo[u]) * i) / n;
      p[w] = lo[w] + ((hi[w] - lo[w]) * j) / n;
      lines.push(`v ${p.join(' ')}`);
      v++;
    }
    // facing out along +a at the high end (u × w = a), along −a at the low end; the other way round for a hollow
    const flip = (s === 0) !== inward;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const q = (ii, jj) => start + ii * (n + 1) + jj + 1;
      const [p0, p1, p2, p3] = [q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1)];
      lines.push(flip ? `f ${p0} ${p2} ${p1}` : `f ${p0} ${p1} ${p2}`, flip ? `f ${p0} ${p3} ${p2}` : `f ${p0} ${p2} ${p3}`);
    }
  }
  return v;
}

export async function smokeInspect({ page, check, out, png }) {
  // a hollow box: 40 mm outside, 30 mm inside (5 mm walls), and a solid box 40 × 30 × 20 to measure
  {
    const lines = ['o hollow'];
    const v = boxObj(lines, 0, [-20, -20, 0], [20, 20, 40], 8, false);
    boxObj(lines, v, [-15, -15, 5], [15, 15, 35], 6, true);
    writeFileSync(join(out, 'hollow-box.obj'), lines.join('\n'));
    const solid = ['o block'];
    boxObj(solid, 0, [0, 0, 0], [40, 30, 20], 2, false);
    writeFileSync(join(out, 'block.obj'), solid.join('\n'));
    // a textured box, for side by side: 40 mm, each side the whole of a picture in two colours
    const tex = ['mtllib textured-box.mtl', 'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1', 'usemtl Skin'];
    const C = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
    tex.push(...C.map((p) => `v ${p.map((v) => v * 20).join(' ')}`));
    for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) tex.push(`f ${q.map((v, k) => `${v + 1}/${k + 1}`).join(' ')}`);
    writeFileSync(join(out, 'textured-box.obj'), tex.join('\n'));
    writeFileSync(join(out, 'textured-box.mtl'), 'newmtl Skin\nKd 1 1 1\nmap_Kd textured-box.png\n');
    writeFileSync(join(out, 'textured-box.png'), png(16, 16, (x, y) => ((x >> 2) + (y >> 2)) % 2 ? [200, 60, 40, 255] : [240, 220, 120, 255]));
  }
  const open = async (file) => {
    await page.click('#tabs button[data-tab="model"]');
    await page.evaluate(() => { document.getElementById('model-info').textContent = ''; document.getElementById('status').textContent = ''; });
    await page.setInputFiles('#model-file', [].concat(file).map((f) => join(out, f)));
    await page.waitForFunction(() => /triangle/.test(document.getElementById('model-info').textContent) || /:/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
    await page.click('#views button[data-view="iso"]');
    await page.waitForTimeout(200);
    return page.textContent('#model-info');
  };
  const goTab = async (t) => { await page.click(`#tabs button[data-tab="${t}"]`); await page.waitForTimeout(150); };
  const section = () => page.evaluate(() => window.modelPainter.section.state);
  /** the planes each material of the model shown is clipped by (its textured view and its paint), as [nx, ny, nz, constant] */
  const clipping = () => page.evaluate(() => {
    const out = [];
    window.modelPainter.stage.content.traverse((o) => {
      if (!o.material) return;
      for (const m of [].concat(o.material)) out.push(m.clippingPlanes?.length ? [...m.clippingPlanes[0].normal.toArray(), m.clippingPlanes[0].constant].map((v) => Math.round(v * 100) / 100) : null);
    });
    return out;
  });
  const canvasBox = await page.evaluate(() => { const r = window.modelPainter.stage.renderer.domElement.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
  const mid = [canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2];
  const pixels = async () => page.screenshot({ clip: canvasBox });
  const differ = (a, b) => { let n = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++; return n; };

  // ---------- Section ----------
  const info = await open('hollow-box.obj');
  check(/triangles/.test(info), `the hollow box opens: ${info}`);
  check(await page.isVisible('#aid-section') && !(await page.isVisible('#section-bar')) && (await section()).on === false, 'Section is under the view beside the other aids, off at the start');
  check((await clipping()).every((c) => c === null), 'nothing is clipped while it is off');
  await page.mouse.move(mid[0], canvasBox.y + 10);
  const before = await pixels();
  await page.click('#aid-section');
  await page.waitForTimeout(300);
  let s = await section();
  check(s.on && s.axis === 'y' && await page.isVisible('#section-bar') && (await page.getAttribute('#aid-section', 'aria-pressed')) === 'true',
    `Section on: across Y, its strip shown over the bars: ${JSON.stringify(s)}`);
  let c = await clipping();
  // from the usual view (in front, at −Y) the side away from you is kept: y ≥ the middle
  check(c.length > 0 && c.every((p) => p && p[1] === 1 && Math.abs(p[3] + s.at) < 0.01), `every material of the model is clipped by the plane, keeping the far side: ${JSON.stringify(c)} at ${s.at}`);
  const after = await pixels();
  check(differ(before, after) > 1000, `the view changes where it cuts (${differ(before, after)} bytes of the view differ)`);
  // the axis, the place and Flip
  await page.click('#section-axis button[data-axis="x"]');
  await page.waitForTimeout(100);
  s = await section();
  c = await clipping();
  check(s.axis === 'x' && c.every((p) => p && Math.abs(p[0]) === 1 && p[1] === 0 && p[2] === 0), `X cuts across X: ${JSON.stringify(c[0])}`);
  await page.click('#section-axis button[data-axis="z"]');
  await page.fill('#section-pos-num', '30');
  await page.dispatchEvent('#section-pos-num', 'change');
  await page.waitForTimeout(100);
  s = await section();
  c = await clipping();
  check(s.axis === 'z' && Math.abs(s.at - 30) < 0.01 && s.keep === -1 && c.every((p) => p && p[2] === -1 && Math.abs(p[3] - 30) < 0.01),
    `Z at 30 mm, from above keeping what is below: ${JSON.stringify(s)} ${JSON.stringify(c[0])}`);
  check(Math.abs(Number(await page.inputValue('#section-pos')) - 30) < 0.01 && Number(await page.getAttribute('#section-pos', 'min')) === 0 && Number(await page.getAttribute('#section-pos', 'max')) === 40,
    `the slider runs across the model's height and shows the place: ${await page.inputValue('#section-pos')} of ${await page.getAttribute('#section-pos', 'min')} to ${await page.getAttribute('#section-pos', 'max')}`);
  await page.click('#section-flip');
  await page.waitForTimeout(100);
  c = await clipping();
  check((await section()).keep === 1 && c.every((p) => p && p[2] === 1 && Math.abs(p[3] + 30) < 0.01), `Flip keeps the other side: ${JSON.stringify(c[0])}`);
  // dragging its handle moves it along Z
  const knob = await page.evaluate(() => {
    const st = window.modelPainter.stage;
    let at = null;
    st.extras.traverse((o) => { if (o.name === 'section' ) at = o.children[2].position.clone(); });
    const p = at.clone().project(st.camera), r = st.renderer.domElement.getBoundingClientRect();
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  });
  await page.mouse.move(knob[0], knob[1]);
  await page.mouse.down();
  await page.mouse.move(knob[0], knob[1] + 40, { steps: 4 });
  await page.mouse.up();
  s = await section();
  check(s.at < 29 && s.at >= 0 && Math.abs(Number(await page.inputValue('#section-pos-num')) - s.at) < 0.06, `dragging the round handle down moves the cut down: ${s.at.toFixed(2)} mm`);
  // the cut face
  const capOf = () => page.evaluate(() => { let n = 0; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'section-cap') n++; }); return n; });
  check(await capOf() === 1, 'the cut face is shown');
  await page.click('#section-cap');
  check(await capOf() === 0, 'and taken off with Show the cut face');
  await page.click('#section-cap');
  // back to across Y in the middle for the rest
  await page.click('#section-axis button[data-axis="y"]');
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(150);
  s = await section();
  check(s.axis === 'y' && Math.abs(s.at) < 0.01 && s.keep === 1, `across Y again, in the middle: ${JSON.stringify(s)}`);
  // through the ways of showing it, Wireframe, and the workspaces
  for (const look of ['untextured', 'original']) {
    await page.click(`#look button[data-look="${look}"]`);
    await page.waitForTimeout(100);
    c = await clipping();
    check(c.every((p) => p && p[1] === 1), `still clipped shown ${look}`);
  }
  await page.click('#aid-wireframe');
  await page.waitForTimeout(150);
  const wire = await page.evaluate(() => { let p = null; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'wireframe') p = o.material.clippingPlanes?.length ?? 0; }); return p; });
  check(wire === 1, `the wireframe is clipped with the model: ${wire}`);
  await page.screenshot({ path: join(out, 'section-wireframe.png') });
  await page.click('#aid-wireframe');
  for (const t of ['repair', 'cut', 'print', 'paint', 'model']) {
    await goTab(t);
    s = await section();
    check(s.on && s.axis === 'y' && await page.isVisible('#section-bar') && (await clipping()).every((p) => p && p[1] === 1), `the section stays on in ${t}`);
  }

  // what the tools pick: through the cut-away front wall (y −20 to −15) to the back wall's inside (y = 15)
  const P = () => page.evaluate(() => Array.from(window.modelPainter.loaded.model.mesh.positions));
  const pos = await P();
  const T = await page.evaluate(() => Array.from(window.modelPainter.loaded.model.mesh.triangles));
  const corners = (f) => [0, 1, 2].map((k) => pos.slice(T[f * 3 + k] * 3, T[f * 3 + k] * 3 + 3));
  const kept = (f) => corners(f).some((p) => p[1] >= -1e-4);
  await page.click('#views button[data-view="front"]');
  await page.waitForTimeout(200);
  const hit = await page.evaluate(([x, y]) => {
    const mp = window.modelPainter, st = mp.stage, r = st.renderer.domElement.getBoundingClientRect();
    return mp.selectTool.faceAt(x - r.left, y - r.top);
  }, mid);
  check(hit >= 0 && corners(hit).every((p) => Math.abs(p[1] - 15) < 1e-3), `a click in the middle from the front lands on the back wall's inside, past the cut: face ${hit} at y ${hit >= 0 ? corners(hit)[0][1] : '-'}`);
  // Select on Model, a face: the one that shows
  await page.click('#view-select-tools [data-select-mode="face"]');
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(150);
  const selected = await page.evaluate(() => { const m = window.modelPainter.selectTool.mask, out = []; for (let f = 0; f < m.length; f++) if (m[f]) out.push(f); return out; });
  check(selected.length > 0 && selected.every(kept) && selected.every((f) => corners(f).every((p) => p[1] > 14)), `Select picks the face that shows, not the cut-away wall in front of it: ${selected.join(', ')}`);
  await page.click('#view-select-tools [data-select-mode="face"]');
  // the selection is cleared, or Paint below would keep to it
  await page.click('#clean-pick-clear');
  // Measure: the point it measures from is the one that shows
  await page.keyboard.press('m');
  await page.click('#measure-modes button[data-measure="thickness"]');
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(150);
  const wall = await page.evaluate(() => window.modelPainter.measurer.text);
  check(/Wall: 5\.00 mm thick/.test(wall), `Measure's wall from the inside of the back wall, past the cut: ${wall}`);
  await page.click('#measure-bar-clear');
  await page.click('#measure-modes button[data-measure="distance"]');
  await page.keyboard.press('Escape');
  // painting: only what shows
  await goTab('paint');
  const state = () => page.evaluate(() => { const p = window.modelPainter.paint; return { m: Array.from(p.faceMaterial), codes: [...p.codes.keys()] }; });
  const changedFaces = (a, b) => { const out = new Set(b.codes.filter((f) => !a.codes.includes(f))); a.m.forEach((v, f) => { if (b.m[f] !== v) out.add(f); }); return [...out]; };
  const s0 = await state();
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.evaluate(() => { const r = document.getElementById('brush'); r.value = '4'; r.dispatchEvent(new Event('input')); });
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(150);
  const s1 = await state();
  const brushed = changedFaces(s0, s1);
  check(brushed.length > 0 && brushed.every(kept) && brushed.every((f) => corners(f).some((p) => p[1] > 14)), `the brush paints the back wall that shows, nothing cut away: ${brushed.length} triangles`);
  // a dab at the cut's edge: a wall the plane runs through is painted only up to it
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(200);
  // the hollow's floor near the front of the cut (z = 5, y just over 0), seen from above in front
  const edge = await page.evaluate(() => {
    const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect();
    const p = st.camera.position.clone().set(0, 1.5, 5).project(st.camera);
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  });
  await page.mouse.click(edge[0], edge[1]);
  await page.waitForTimeout(150);
  const s2 = await state();
  const atEdge = changedFaces(s1, s2);
  check(atEdge.length > 0 && atEdge.every(kept), `a dab by the cut paints the floor up to it and no further: ${atEdge.length} triangles`);
  // the fill: the hollow's inside up to the cut
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.click('#views button[data-view="front"]');
  await page.waitForTimeout(200);
  await page.keyboard.press('3');
  // the inside of the back wall away from the brush's dab (which is a region of its own colour)
  const away = await page.evaluate(() => {
    const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect();
    const p = st.camera.position.clone().set(-10, 15, 28).project(st.camera);
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  });
  await page.mouse.click(away[0], away[1]);
  await page.waitForTimeout(200);
  const s3 = await state();
  const filled = changedFaces(s2, s3);
  check(filled.length > 10 && filled.every(kept) && /side the section shows/.test(await page.textContent('#status')), `the fill fills what shows: ${filled.length} triangles; ${await page.textContent('#status')}`);
  check(!filled.some((f) => corners(f).every((p) => p[1] < -1e-3)), 'nothing wholly on the cut-away side is filled');
  // with symmetry across X too: a dab on the floor by the cut and its mirror image both painted up to the cut, no further
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.click('#sym-x');
  await page.click('#views button[data-view="iso"]');
  await page.waitForTimeout(200);
  await page.evaluate(() => { const r = document.getElementById('brush'); r.value = '8'; r.dispatchEvent(new Event('input')); });
  await page.keyboard.press('2'); // not the fill's colour 3 (the palette may have only four)
  const floor = await page.evaluate(() => {
    const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect();
    const p = st.camera.position.clone().set(-8, 1, 5).project(st.camera);
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  });
  await page.mouse.click(floor[0], floor[1]);
  await page.waitForTimeout(200);
  const s4 = await state();
  const both = changedFaces(s3, s4);
  const side = (f, sign) => corners(f).every((p) => p[0] * sign > -1e-3);
  check(both.some((f) => side(f, -1)) && both.some((f) => side(f, 1)) && both.every(kept),
    `with symmetry, the dab and its mirror image are both painted, only on the side that shows: ${both.filter((f) => side(f, -1)).length} and ${both.filter((f) => side(f, 1)).length} triangles`);
  check(!both.some((f) => corners(f).every((p) => p[1] < -1e-3)), 'the mirrored dab is clipped by the section too: nothing wholly cut away painted');
  await page.click('#sym-off');
  await page.evaluate(() => { const r = document.getElementById('brush'); r.value = '4'; r.dispatchEvent(new Event('input')); });
  await page.screenshot({ path: join(out, 'section-paint.png') });

  // with side by side: a textured box, painted, its textures left of the divider and its paint right, both cut
  const sbsModel = await open(['textured-box.obj', 'textured-box.mtl', 'textured-box.png']);
  await goTab('paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('3');
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForTimeout(300);
  await page.click('#aid-side-by-side');
  await page.click('#views button[data-view="front"]');
  await page.waitForTimeout(200);
  // a pixel of the canvas (a share of the view's width and height), drawn now
  const pixel = (fx, fy) => page.evaluate(([fx, fy]) => {
    const st = window.modelPainter.stage, gl = st.renderer.getContext(), k = st.renderer.getPixelRatio();
    st.drawNow();
    const px = new Uint8Array(4);
    gl.readPixels(Math.round(fx * st.width * k), Math.round((1 - fy) * st.height * k), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Array.from(px.slice(0, 3));
  }, [fx, fy]);
  const L = [0.44, 0.5], R = [0.56, 0.5];
  const before2 = [await pixel(...L), await pixel(...R)];
  await page.click('#aid-section');
  await page.waitForTimeout(200);
  const after2 = [await pixel(...L), await pixel(...R)];
  const looks = await page.evaluate(() => {
    const mp = window.modelPainter, out = [];
    for (const o of [mp.loaded.textured.object, mp.paint.object]) {
      let all = true, n = 0;
      o.traverse((x) => { if (x.material) for (const m of [].concat(x.material)) { n++; if (!m.clippingPlanes?.length) all = false; } });
      out.push(n > 0 && all);
    }
    return { split: !!mp.stage.split, clipped: out };
  });
  const differs = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 12);
  check(looks.split && looks.clipped.every(Boolean) && differs(before2[0], after2[0]) && differs(before2[1], after2[1]),
    `with side by side, both halves are cut: ${JSON.stringify(looks)}, left ${before2[0]} → ${after2[0]}, right ${before2[1]} → ${after2[1]} (${sbsModel})`);
  await page.screenshot({ path: join(out, 'section-side-by-side.png') });
  await page.click('#aid-side-by-side');
  await page.click('#paint-tools button[data-tool="brush"]');

  // ---------- Measure ----------
  const block = await open('block.obj');
  s = await section();
  check(!s.on && !(await page.isVisible('#section-bar')) && (await page.getAttribute('#aid-section', 'aria-pressed')) === 'false' && (await clipping()).every((p) => p === null),
    `another model opened: the section is off and nothing clipped (${block})`);
  check(await page.isVisible('#view-measure') && !(await page.isVisible('#measure-bar')), 'Measure is by the view\'s own buttons, its strip shut');
  const m = () => page.evaluate(() => ({ on: window.modelPainter.measurer.active, n: window.modelPainter.measurer.count, last: window.modelPainter.measurer.measurement, text: window.modelPainter.measurer.text }));
  await page.click('#view-measure');
  check((await m()).on && await page.isVisible('#measure-bar') && (await page.getAttribute('#view-measure', 'aria-pressed')) === 'true', 'Measure taken up on Model: its strip opens');
  check(/Click two points/.test(await page.textContent('#view-hint')), `the status bar says what to click: ${await page.textContent('#view-hint')}`);
  // the block's corners on the screen, each clicked a few pixels off (it snaps to the corner)
  const box = await page.evaluate(() => {
    const P = window.modelPainter.loaded.model.mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    return { lo, hi };
  });
  const size = box.hi.map((v, d) => v - box.lo[d]);
  const screenOf = (p) => page.evaluate((p) => {
    const st = window.modelPainter.stage, r = st.renderer.domElement.getBoundingClientRect();
    const q = st.camera.position.clone().set(...p).project(st.camera);
    return [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height];
  }, p);
  // the front top edge, left to right, from just inside each corner
  const a = await screenOf([box.lo[0], box.lo[1], box.hi[2]]), b = await screenOf([box.hi[0], box.lo[1], box.hi[2]]);
  await page.mouse.click(a[0] + 3, a[1] + 3);
  await page.mouse.click(b[0] - 3, b[1] + 3);
  await page.waitForTimeout(150);
  let r = await m();
  check(r.n === 1 && r.last && Math.abs(r.last.straight - size[0]) < 1e-3 && Math.abs(Math.abs(r.last.delta[0]) - size[0]) < 1e-3 && Math.abs(r.last.delta[1]) < 1e-3 && Math.abs(r.last.delta[2]) < 1e-3,
    `two corners of the block's top front edge, snapped: ${r.last?.straight.toFixed(3)} mm (it is ${size[0].toFixed(3)}), X ${r.last?.delta.map((v) => v.toFixed(2)).join(' ')}`);
  // corner to corner across the top
  // (front right to back left: the back right corner may be under Measure's strip)
  const c2 = await screenOf([box.lo[0], box.hi[1], box.hi[2]]);
  await page.mouse.click(b[0] - 3, b[1] + 3);
  await page.mouse.click(c2[0] + 3, c2[1] + 3);
  await page.waitForTimeout(150);
  r = await m();
  const diag = Math.hypot(size[0], size[1]);
  check(r.n === 2 && Math.abs(r.last.straight - diag) < 1e-3 && /Straight: .* mm \(X /.test(r.text), `and across the top, corner to corner: ${r.last.straight.toFixed(3)} mm (it is ${diag.toFixed(3)}); ${r.text}`);
  // a wall: the block is solid, so straight through it
  await page.click('#measure-modes button[data-measure="thickness"]');
  const top = await screenOf([(box.lo[0] + box.hi[0]) / 2 + 3, (box.lo[1] + box.hi[1]) / 2, box.hi[2]]);
  await page.mouse.click(top[0], top[1]);
  await page.waitForTimeout(150);
  r = await m();
  check(r.n === 3 && new RegExp(`Wall: ${size[2].toFixed(1)}\\d* mm thick`).test(r.text), `a wall's thickness, through the solid block from its top: ${r.text}`);
  // the angle between the top and the front
  await page.click('#measure-modes button[data-measure="angle"]');
  const front = await screenOf([(box.lo[0] + box.hi[0]) / 2, box.lo[1], (box.lo[2] + box.hi[2]) / 2]);
  await page.mouse.click(top[0], top[1]);
  await page.mouse.click(front[0], front[1]);
  await page.waitForTimeout(150);
  r = await m();
  check(r.n === 4 && /Angle: the faces are 90\.0° apart/.test(r.text), `the angle between the top and the front: ${r.text}`);
  await page.screenshot({ path: join(out, 'measure-block.png') });
  check(await page.textContent('#measure-count') === '4 measurements', `the strip counts them: ${await page.textContent('#measure-count')}`);
  // the measurements stay as the view turns, and nothing on the model changed
  check(/1 part/.test(await page.textContent('#model-stats')), 'measuring changes nothing on the model');
  await page.click('#measure-bar-clear');
  check((await m()).n === 0 && await page.textContent('#measure-count') === 'None yet', 'Clear takes them all off');
  await page.keyboard.press('Escape');
  check(!(await m()).on && !(await page.isVisible('#measure-bar')), 'Escape puts Measure down');
  // M, in another workspace
  await goTab('cut');
  await page.keyboard.press('m');
  check((await m()).on && (await page.getAttribute('#view-measure', 'aria-pressed')) === 'true', 'M takes Measure up on Cut');
  await page.keyboard.press('m');
  check(!(await m()).on, 'and M puts it down');
  // Paint's rail button is the same tool
  await goTab('paint');
  await page.click('#paint-tools-rare button[data-tool="measure"]');
  check((await m()).on && await page.isVisible('#measure-bar') && (await page.getAttribute('#view-measure', 'aria-pressed')) === 'true' && await page.isVisible('#tool-measure'),
    'Paint\'s Measure on the rail is the view\'s Measure: its button lit and its strip open');
  await page.click('#measure-modes button[data-measure="distance"]');
  await page.mouse.click(a[0] + 3, a[1] + 3);
  await page.mouse.click(b[0] - 3, b[1] + 3);
  await page.waitForTimeout(150);
  r = await m();
  check(Math.abs(r.last.straight - size[0]) < 1e-3 && /Straight: /.test(await page.textContent('#measure-info')), `measured on Paint too, said in its panel: ${await page.textContent('#measure-info')}`);
  await page.keyboard.press('Escape');
  check(!(await m()).on && (await page.getAttribute('#paint-tools button[data-tool="brush"]', 'aria-pressed')) === 'true', 'Escape on Paint puts it down and takes the brush up again');
  await page.keyboard.press('m');
  check((await m()).on && (await page.getAttribute('#paint-tools-rare button[data-tool="measure"]', 'aria-pressed')) === 'true', 'M on Paint takes it up, lit on the rail');
  await page.click('#view-measure');
  check(!(await m()).on && (await page.getAttribute('#paint-tools-rare button[data-tool="measure"]', 'aria-pressed')) === 'false', 'its button by the view puts it down there too');
  // the shortcuts and the View menu
  check(await page.$('#menu-view [data-press="view-measure"][data-key="M"]') && await page.$('#menu-view [data-press="aid-section"]'), 'the View menu has Section and Measure (M)');
  await goTab('model');
}
