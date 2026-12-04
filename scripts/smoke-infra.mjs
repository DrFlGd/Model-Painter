// The 0.5 infrastructure in the built app (called from smoke.mjs): picking by
// ray against the GPU's answer, the brush on a bigger model, the History
// panel with its branches, and the other 0.5 views and exports as they come.

import { join } from 'node:path';
import { readFileSync } from 'node:fs';

// the tabs down the left, by the names they had: Clean and Finish are parts of Repair now; Textures is the Texture
// tab (one view since the Basic and Advanced parts were joined); every fold opened, so the checks reach what is in them
const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
// the right panel's History (the compare, the model's steps, the paint history) or Export (the project, Save, filaments)
const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);

export async function smokeInfra({ page, check, open, out, unzip }) {
  const statusText = () => page.textContent('#status');
  const paintState = () => page.evaluate(() => { const p = window.modelPainter.paint; return Array.from(p.faceMaterial).join('') + '|' + Array.from(p.codes.entries()).sort((a, b) => a[0] - b[0]).join('|'); });

  // ---------- picking: the ray agrees with the GPU ----------
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);

  // ---------- Paint custom texture (Edit material) shows the texture as it will be painted on the model ----------
  {
    await goTab(page, 'textures');
    await page.click('#materials .material[data-material="0"] button.material-edit');
    await page.waitForSelector('dialog#prepare-texture .prep-model canvas');
    await page.waitForFunction(() => Number(document.querySelector('dialog#prepare-texture .prep-model')?.dataset.shown) > 0, null, { timeout: 30000 });
    const seen = await page.evaluate(() => {
      const c = document.querySelector('dialog#prepare-texture .prep-model canvas');
      return { w: c.width, h: c.height, shown: Number(c.parentElement.dataset.shown) };
    });
    check(seen.w > 100 && seen.h > 100 && seen.shown >= 1, `Prepare texture shows the reduced texture on the model: ${JSON.stringify(seen)}`);
    const shot = await page.locator('dialog#prepare-texture .prep-model').screenshot({ path: join(out, 'prepare-on-model.png') });
    check(shot.length > 2000, `and draws it (${shot.length} byte screenshot)`);
    // a click on the texture picks the colour under it to keep; × lets it go again
    await page.waitForFunction(() => !!document.querySelector('#tex-chips .tex-chip'));
    const tex = await page.locator('#tex-original').boundingBox();
    await page.mouse.click(tex.x + tex.width * 0.25, tex.y + tex.height * 0.25);
    await page.waitForFunction(() => !!document.querySelector('#tex-chips .tex-chip.picked'), null, { timeout: 15000 });
    const picked = await page.textContent('#tex-chips .tex-chip.picked');
    check(/📌 #[0-9A-F]{6}/.test(picked), `clicking the texture keeps its colour: ${picked.trim()}`);
    await page.click('#tex-chips .chip-unpick');
    await page.waitForFunction(() => !document.querySelector('#tex-chips .tex-chip.picked'), null, { timeout: 15000 });
    check(true, 'and × lets it go');
    await page.click('#tex-cancel');
    check((await page.locator('dialog#prepare-texture').count()) === 0, 'and closes with the dialog');
  }
  await goTab(page, 'paint');
  const box = await page.locator('#stage > canvas').first().boundingBox();
  const mid = [box.x + box.width / 2, box.y + box.height / 2];
  const agree = await page.evaluate(() => {
    const m = window.modelPainter, st = m.stage;
    let same = 0, both = 0, hits = 0;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 16; j++) {
      const x = (i + 0.5) * st.width / 24, y = (j + 0.5) * st.height / 16;
      const a = m.picker.faceAt(st.camera, x, y, st.width, st.height), b = m.picker.faceAtGpu(st.camera, x, y, st.width, st.height);
      if (a >= 0 || b >= 0) both++;
      if (a === b) { same++; if (a >= 0) hits++; }
    }
    return { same, both, hits, total: 24 * 16 };
  });
  check(agree.hits > 20 && agree.same >= agree.total - 4, `picking by ray finds the triangle the GPU shows: ${agree.same} of ${agree.total} pixels agree (${agree.hits} on the model)`);

  // ---------- the steps, on the right panel's History ----------
  await goRight(page, 'history');
  check(await page.isVisible('#history-step') && await page.isHidden('#export-3mf'), 'History shows the list of steps in place of Export');
  const steps = () => page.locator('#history li').count();
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="flat"]');
  await page.keyboard.press('2');
  await page.mouse.click(...mid);
  await page.waitForTimeout(150);
  const afterFill = await paintState();
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('3');
  await page.mouse.move(mid[0] - 30, mid[1]);
  await page.mouse.down();
  for (let i = 0; i < 10; i++) await page.mouse.move(mid[0] - 30 + i * 6, mid[1] + i);
  await page.mouse.up();
  await page.waitForTimeout(500);
  const afterBrush = await paintState();
  const labels = await page.$$eval('#history .history-label', (els) => els.map((e) => e.textContent));
  check(labels.length === 3 && /Fill · colour 2/.test(labels[1]) && /Brush · colour 3/.test(labels[2]), `the History lists each step by name: ${labels.join(' / ')}`);
  await page.waitForFunction(() => document.querySelectorAll('#history li img').length >= 1, null, { timeout: 5000 }).catch(() => {});
  check((await page.locator('#history li img').count()) >= 1, 'with a small picture of the paint after it');
  // back to the fill by clicking it
  await page.click('#history li:nth-child(2) button');
  await page.waitForTimeout(200);
  check((await paintState()) === afterFill && (await page.locator('#history li.undone').count()) === 1, 'clicking a step goes back to it, the steps after it shown undone');
  // painting now lets the undone brush step go, as in any editor; Ctrl+Z goes back to after the fill
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.keyboard.press('4');
  await page.mouse.click(...mid);
  await page.waitForTimeout(400);
  const relabelled = await page.$$eval('#history .history-label', (els) => els.map((e) => e.textContent));
  check((await steps()) === 3 && (await page.locator('#history li.undone').count()) === 0 && /Fill · colour 4/.test(relabelled[2]) && (await paintState()) !== afterBrush,
    `painting after going back lets the undone step go: ${relabelled.join(' / ')}`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check((await paintState()) === afterFill && (await page.locator('#history li.undone').count()) === 1, 'and Ctrl+Z goes back to after the fill');
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(200);
  const afterRefill = await paintState();
  check(afterRefill !== afterFill && (await page.locator('#history li.undone').count()) === 0, 'and Ctrl+Y does the fill in colour 4 again');
  check(/step/.test(await page.textContent('#history-info')), `the panel says how much it keeps: ${await page.textContent('#history-info')}`);
  await page.screenshot({ path: join(out, 'history.png') });
  // a look chosen while a step's picture is still being read stays chosen (the picture used to put Painted back after)
  await page.evaluate(() => {
    const st = window.modelPainter.stage, own = st.thumbnail.bind(st);
    window.__thumbnail = own;
    st.thumbnail = (s, o) => { const p = own(s, o); return s === 96 ? p.then((r) => new Promise((ok) => setTimeout(() => ok(r), 800))) : p; };
  });
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.keyboard.press('2');
  await page.mouse.click(...mid);
  await page.waitForTimeout(1000);
  await page.click('#look button[data-look="original"]');
  await page.waitForTimeout(1000);
  const chosen = await page.evaluate(() => ({ textured: window.modelPainter.loaded.textured.object.visible, paint: !!window.modelPainter.paint?.object.visible, look: document.querySelector('#look button.active')?.dataset.look }));
  check(chosen.textured && !chosen.paint && chosen.look === 'original', `Textured chosen while a step's picture is read stays chosen: ${JSON.stringify(chosen)}`);
  await page.evaluate(() => { window.modelPainter.stage.thumbnail = window.__thumbnail; delete window.__thumbnail; });
  await page.click('#look button[data-look="painted"]');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check((await paintState()) === afterRefill, 'and that step undone');
  await goRight(page, 'export');

  // ---------- Save › Coloured GLB, with vertex colours and with a baked texture ----------
  {
    const glbJson = async (file) => {
      const b = readFileSync(file);
      if (b.readUInt32LE(0) !== 0x46546c67) return null;
      const len = b.readUInt32LE(12);
      return { json: JSON.parse(b.subarray(20, 20 + len).toString()), size: b.length };
    };
    await page.uncheck('#export-glb-texture');
    const [d1] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
    await d1.saveAs(join(out, 'cube.glb'));
    const a = await glbJson(join(out, 'cube.glb'));
    const prims = a?.json.meshes[0].primitives ?? [];
    check(!!a && prims.length >= 2 && prims.every((p) => p.attributes.COLOR_0 !== undefined) && a.json.materials.every((m) => /^Filament \d/.test(m.name)), `a coloured GLB: ${prims.length} colours, each a primitive with vertex colours (${a?.size} bytes)`);
    await page.check('#export-glb-texture');
    const [d2] = await Promise.all([page.waitForEvent('download'), page.click('#export-glb')]);
    await d2.saveAs(join(out, 'cube-texture.glb'));
    const t = await glbJson(join(out, 'cube-texture.glb'));
    check(!!t && t.json.images?.length === 1 && t.json.accessors[0].count === 36 && /texture/.test(await page.textContent('#export-info')), `a GLB with the paint baked into a texture on the cube's own 12 triangles: ${await page.textContent('#export-info')}`);
    await page.uncheck('#export-glb-texture');
  }

  // ---------- the realistic preview: smooth shading, a filament's look, layer lines, too thin to print ----------
  {
    await goTab(page, 'print');
    await page.evaluate(() => window.modelPainter.rail.reveal('#view-look'));
    check((await page.textContent('#view-look')).trim() === 'How the print will look…' && !!(await page.$('#tab-print #view-look, #panel-foot #view-look')) && !(await page.$('.stage-tools #view-look')) && await page.isVisible('#view-look'), 'How the print will look is on Print Review, not over the view');
    await page.click('#view-look');
    check(await page.isVisible('#look-panel') && (await page.locator('#look-finishes select').count()) >= 4, 'the Look panel opens with a look per filament');
    await page.check('#look-smooth');
    await page.selectOption('#look-finishes .look-finish:nth-child(2) select', '1');
    await page.check('#look-layers');
    await page.fill('#look-layer-height', '0.3');
    await page.dispatchEvent('#look-layer-height', 'change');
    const u = await page.evaluate(() => { const m = window.modelPainter.paint.material.uniforms; return { smooth: m.smoothNormals.value, finish: m.finish.value[1], layer: m.layerHeight.value, normals: !!window.modelPainter.paint.geometry.getAttribute('normal') }; });
    check(u.smooth === 1 && u.finish === 1 && Math.abs(u.layer - 0.3) < 1e-9 && u.normals, `smooth shading, filament 2 silk and 0.3 mm layer lines reach the paint view: ${JSON.stringify(u)}`);
    await page.screenshot({ path: join(out, 'look.png') });
    // a line 0.8 mm wide across the front, then the 2 mm nozzle's view of it
    await page.evaluate(() => {
      const p = window.modelPainter.paint;
      p.snapshot('Thin line');
      for (let i = 0; i <= 60; i++) p.brush({ x: -15 + i * 0.5, y: -20, z: 20 + Math.sin(i / 8) * 4 }, 0.4, 3);
      window.modelPainter.stage.render();
    });
    await page.check('#look-thin');
    await page.fill('#look-nozzle', '2');
    await page.dispatchEvent('#look-nozzle', 'change');
    await page.waitForTimeout(600);
    const said = await page.textContent('#look-thin-info');
    check(/Magenta/.test(said), `a painted line thinner than the nozzle is marked: ${said}`);
    await page.screenshot({ path: join(out, 'too-thin.png') });
    // all off again for what follows
    for (const id of ['#look-thin', '#look-layers', '#look-smooth']) await page.uncheck(id);
    await page.selectOption('#look-finishes .look-finish:nth-child(2) select', '0');
    await page.click('#view-look');
    check(await page.isHidden('#look-panel'), 'and shuts again from its button');
  }

  // ---------- recipes: record on one cube, apply to a fresh one and to files ----------
  {
    // a stamp as the page's tools paint one: a disc in the middle of the view
    const stampDisc = () => page.evaluate(() => {
      const m = window.modelPainter, st = m.stage, p = m.paint, cam = st.camera;
      const w = Math.round(st.width), h = Math.round(st.height);
      const labels = new Int16Array(w * h).fill(-1);
      const r = Math.min(w, h) / 8;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - w / 2) ** 2 + (y - h / 2) ** 2 < r * r) labels[y * w + x] = 3;
      const v = cam.position.clone();
      const ids = new Map();
      const view = {
        project: (x, y, z) => { v.set(x, y, z).project(cam); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; },
        visible: (f, x, y) => {
          const k = Math.floor(y) * w + Math.floor(x);
          if (!ids.has(k)) ids.set(k, m.picker.faceAt(cam, Math.floor(x), Math.floor(y), w, h));
          const g = ids.get(k);
          return g === f || (g >= 0 && p.touches(f, g));
        },
      };
      p.snapshot();
      return p.paintLabels({ labels, width: w, height: h }, view, [...Array(p.count).keys()]);
    });
    const state = () => page.evaluate(() => {
      const p = window.modelPainter.paint;
      return { faces: Array.from(p.faceMaterial).join(''), codes: p.codes.size, count: p.count, palette: window.modelPainter.palette.length, shown: window.modelPainter.shown };
    });
    await open(['cube.obj', 'cube.mtl', 'quarters.png']);
    await goTab(page, 'paint');
    await page.click('#recipe-record');
    check((await page.textContent('#recipe-record')) === 'Stop and save…', 'Record starts a recipe');
    await page.evaluate(() => {
      const m = window.modelPainter, p = m.paint;
      p.snapshot(); p.fillAll(1);
      const at = p.nearest(0, 0, 40);
      p.snapshot(); p.bucket(at.face, at.weights, 2, { mode: 'flat', angle: 30 });
      p.snapshot(); p.brush({ x: 20, y: -20, z: 0 }, 2, 0);
    });
    const stamped = await stampDisc();
    await goTab(page, 'finish');
    await page.click('#finish-run');
    await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
    const recorded = await page.textContent('#recipe-info');
    check(stamped > 0 && /Recording: 5 steps/.test(recorded), `the fills, a brush stroke, a stamp and making it watertight are recorded: ${recorded}`);
    const first = await state();
    await page.click('#recipe-record');
    await page.waitForSelector('#recipe-name-dialog');
    await page.fill('#recipe-name', 'Smoke recipe');
    await page.click('#recipe-name-ok');
    await page.waitForFunction(() => /Kept the recipe/.test(document.getElementById('recipe-info').textContent));
    check(/Smoke recipe: 4 steps/.test(await page.textContent('#recipe-info')), `it is kept by name: ${await page.textContent('#recipe-info')}`);

    // the same cube again, as it came, and the recipe applied to it
    await open(['cube.obj', 'cube.mtl', 'quarters.png']);
    await page.click('#recipes');
    await page.waitForSelector('#recipes-dialog .recipe');
    const listed = await page.textContent('#recipes-dialog .recipe');
    check(/Smoke recipe/.test(listed) && /not done again/.test(listed), `Recipes lists it, with the brush marked as not done again: ${listed.replace(/\s+/g, ' ').slice(0, 160)}`);
    await page.click('#recipes-dialog .recipe-apply');
    await page.waitForFunction(() => /steps? done|couldn't be applied/.test(document.getElementById('recipe-info').textContent), null, { timeout: 120000 });
    const said = await page.textContent('#recipe-info');
    const again = await state();
    const sameFaces = [...again.faces].filter((c, i) => c === first.faces[i]).length;
    check(/4 steps done/.test(said) && again.shown === 'finished' && again.count === first.count && again.palette === first.palette, `applied to a fresh cube: ${said}`);
    check(sameFaces >= again.count * 0.97 && Math.abs(again.codes - first.codes) <= Math.max(3, first.codes * 0.25), `and it is painted as the first, brush aside: ${sameFaces} of ${again.count} triangles the same colour, ${again.codes} split (first ${first.codes})`);

    // to files: each painted and its 3MF downloaded
    await page.click('#recipes');
    await page.waitForSelector('#recipes-dialog .recipe-batch');
    const chooser = page.waitForEvent('filechooser');
    await page.click('#recipes-dialog .recipe-batch');
    const fc = await chooser;
    const download = page.waitForEvent('download', { timeout: 120000 });
    await fc.setFiles(['cube.obj', 'cube.mtl', 'quarters.png'].map((f) => join(out, f)));
    const d = await download;
    await d.saveAs(join(out, 'recipe-batch.3mf'));
    const xml = unzip(readFileSync(join(out, 'recipe-batch.3mf'))).get('3D/3dmodel.model').toString();
    await page.waitForFunction(() => /applied to/.test(document.getElementById('recipe-info').textContent), null, { timeout: 120000 });
    check(d.suggestedFilename() === 'cube.3mf' && /paint_color="/.test(xml) && /applied to 1 model/.test(await page.textContent('#recipe-info')), `applied to files: ${d.suggestedFilename()}, ${await page.textContent('#recipe-info')}`);
    await goTab(page, 'paint');
  }

  // ---------- the brush on a bigger model: a sphere of about 200,000 triangles ----------
  {
    const n = await page.evaluate(async () => {
      const rows = 300, cols = 340, r = 40;
      const lines = ['solid s'];
      const P = (i, j) => { const th = (i / rows) * Math.PI, ph = (j / cols) * Math.PI * 2; return [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r + r * Math.cos(th)]; };
      const tris = [];
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { tris.push([P(i, j), P(i + 1, j), P(i, j + 1)], [P(i, j + 1), P(i + 1, j), P(i + 1, j + 1)]); }
      const buf = new ArrayBuffer(84 + tris.length * 50), dv = new DataView(buf);
      dv.setUint32(80, tris.length, true);
      tris.forEach((t, k) => t.forEach((p, c) => p.forEach((v, d) => dv.setFloat32(84 + k * 50 + 12 + c * 12 + d * 4, v, true))));
      await window.modelPainter.open({ name: 'sphere.stl', bytes: new Uint8Array(buf), read: async () => null, list: async () => [] });
      return tris.length;
    });
    await goTab(page, 'paint');
    await page.click('#paint-tools button[data-tool="brush"]');
    await page.keyboard.press('2');
    // the first dab builds the index
    const timing = await page.evaluate(async (n) => {
      const m = window.modelPainter, st = m.stage, p = m.paint;
      const t0 = performance.now();
      void p.spatial;
      const build = performance.now() - t0;
      const pts = [];
      for (let i = 0; i < 60; i++) pts.push([st.width / 2 - 120 + i * 4, st.height / 2 + Math.sin(i / 6) * 30]);
      // the old way: a GPU pick for each dab
      let gpu = 0;
      for (const [x, y] of pts) { const s = performance.now(); m.picker.faceAtGpu(st.camera, x, y, st.width, st.height); gpu += performance.now() - s; }
      let ray = 0, brush = 0, painted = 0;
      p.snapshot();
      for (const [x, y] of pts) {
        const s = performance.now();
        const hit = m.picker.hit(st.camera, x, y, st.width, st.height);
        ray += performance.now() - s;
        if (!hit) continue;
        const b = performance.now();
        painted += p.brush(hit.point, 2, 2);
        brush += performance.now() - b;
      }
      const f = performance.now();
      p.flush();
      const flush = performance.now() - f;
      const info = performance.now();
      p.leafCount(); p.colourAreas(4); void p.paintedFaces;
      return { n, build, gpu: gpu / pts.length, ray: ray / pts.length, brush: brush / pts.length, flush, info: performance.now() - info, painted };
    }, n);
    console.log(`     sphere of ${timing.n} triangles: index ${timing.build.toFixed(0)} ms; per dab: GPU pick ${timing.gpu.toFixed(2)} ms, ray pick ${timing.ray.toFixed(3)} ms, brush ${timing.brush.toFixed(2)} ms; drawn triangles caught up once ${timing.flush.toFixed(1)} ms; paint info ${timing.info.toFixed(1)} ms`);
    check(timing.painted > 0 && timing.ray < timing.gpu, `on ${timing.n.toLocaleString()} triangles a ray pick (${timing.ray.toFixed(3)} ms) is quicker than a GPU pick (${timing.gpu.toFixed(2)} ms)`);
    // a real stroke with the mouse: the frames keep coming
    const frames = await page.evaluate(() => { window.__frames = []; let last = performance.now(); const tick = (t) => { window.__frames.push(t - last); last = t; if (window.__frames.length < 400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; });
    void frames;
    await page.mouse.move(mid[0] - 150, mid[1]);
    await page.mouse.down();
    for (let i = 0; i < 40; i++) await page.mouse.move(mid[0] - 150 + i * 8, mid[1] + Math.sin(i / 5) * 40, { steps: 2 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const ft = await page.evaluate(() => { const f = window.__frames.slice(2).sort((a, b) => a - b); return { n: f.length, median: f[f.length >> 1], p95: f[Math.floor(f.length * 0.95)], worst: f[f.length - 1] }; });
    console.log(`     frames during a stroke: median ${ft.median.toFixed(1)} ms, 95th ${ft.p95.toFixed(1)} ms, worst ${ft.worst.toFixed(1)} ms (${ft.n} frames, headless Chromium with a software GPU)`);
    check(/split into/.test(await page.textContent('#paint-info')), `the stroke painted the sphere: ${await page.textContent('#paint-info')}`);
    // what drawing alone costs here, a frame drawn every frame with no painting
    const idle = await page.evaluate(() => new Promise((resolve) => {
      const f = []; let last = performance.now();
      const tick = (t) => { f.push(t - last); last = t; window.modelPainter.stage.render(); if (f.length < 40) requestAnimationFrame(tick); else { f.sort((a, b) => a - b); resolve(f[f.length >> 1]); } };
      requestAnimationFrame(tick);
    }));
    console.log(`     drawing the sphere alone, every frame: median ${idle.toFixed(1)} ms a frame`);
  }
  void statusText;
}
