// Select in every workspace, in the built app (called from smoke.mjs, after
// smoke-select.mjs has written its house): Box and Lasso with the way chosen
// (Face, Piece, Part), what shows only, Shift adding and Alt taking away; the
// one selection kept as the workspace changes, its size in the status bar and
// the bar over the view; selecting in Paint without painting, the brush kept
// inside the selection, the Parts tool's pick becoming the selection; Hide (V),
// Show only this (Shift+V) and Show all (Alt+V), hidden faces neither drawn
// nor picked, the model keeping them; H still Move the view; Escape putting
// selecting down.

const TAB_OF = { clean: 'repair', finish: 'repair' };
const goTab = (page, t) => page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
const lookFrom = (page, view) => page.$eval(`#views button[data-view="${view}"]`, (b) => b.click());

export async function smokeSelectShared({ page, check, open }) {
  const info = await open(['house.obj', 'house.mtl']);
  check(/60 triangles/.test(info), `the house opens again: ${info}`);
  const st = (f, arg) => page.evaluate(f, arg);
  const camAt = () => st(() => window.modelPainter.stage.camera.position.toArray().map((v) => v.toFixed(4)).join());
  // the view turned to the front, and still (it swings there)
  await lookFrom(page, 'front');
  for (let last = '', i = 0; i < 40; i++) { await page.waitForTimeout(100); const now = await camAt(); if (now === last) break; last = now; }
  const selected = () => st(() => window.modelPainter.selectTool.count());
  const selecting = () => st(() => window.modelPainter.selectTool.selecting());
  const canvas = await page.locator('#stage > canvas').first().boundingBox();
  // where a point of the model (mm, as placed) is on the page
  const onPage = (p) => page.evaluate((p) => {
    const mp = window.modelPainter, cam = mp.stage.camera, r = document.querySelector('#stage > canvas').getBoundingClientRect();
    cam.updateMatrixWorld();
    const v = new (mp.stage.camera.position.constructor)(p[0], p[1], p[2]).project(cam);
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, p);
  // the house and the shed, as placed: the middle of each, and the front wall's face numbers
  const where = await st(() => {
    const m = window.modelPainter.loaded.model, P = m.mesh.positions, T = m.mesh.triangles, n = T.length / 3;
    const box = (keep) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let f = 0; f < n; f++) if (keep(f)) for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) { const v = P[T[f * 3 + k] * 3 + d]; lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v); }
      return { lo, hi, mid: lo.map((v, d) => (v + hi[d]) / 2) };
    };
    return { house: box((f) => m.faceGroup[f] === 0), shed: box((f) => m.faceGroup[f] === 1), all: box(() => true) };
  });
  const drag = async (from, to, opts = {}) => {
    if (opts.keys) for (const k of opts.keys) await page.keyboard.down(k);
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(to[0], to[1], { steps: 4 });
    await page.mouse.up();
    if (opts.keys) for (const k of opts.keys) await page.keyboard.up(k);
    await page.waitForTimeout(150);
  };
  const mode = async (m) => { if (!(await st((m) => window.modelPainter.selectTool.selecting() && window.modelPainter.selectTool.mode() === m, m))) await page.click(`#view-select-${m}`); };
  const how = async (h) => { if ((await st(() => window.modelPainter.selectTool.how)) !== h || !(await selecting())) await page.click(`#view-select-${h}`); };

  // ---------- Box: what shows inside it, with the way chosen ----------
  await goTab(page, 'model');
  await mode('face');
  await how('box');
  check((await page.getAttribute('#view-select-box', 'aria-pressed')) === 'true' && (await page.getAttribute('#view-select-face', 'aria-pressed')) === 'true' && await st(() => document.querySelector('#stage > canvas').classList.contains('picking-box')),
    'Box lights beside Face, and the view takes a drag for it');
  // round the whole house from the front: the faces that show (the front wall, 8), not the back wall behind it
  const h = where.house, s = where.shed;
  const hl = await onPage([h.lo[0], h.lo[1], h.hi[2]]), hr = await onPage([h.hi[0], h.lo[1], h.lo[2]]);
  const cam0 = await camAt();
  await drag([hl[0] - 6, hl[1] - 6], [hr[0] + 6, hr[1] + 6]);
  const boxed = await st(() => {
    const mp = window.modelPainter, m = mp.loaded.model, P = m.mesh.positions, T = m.mesh.triangles, mask = mp.selectTool.mask;
    const out = { n: 0, back: 0, groups: new Set() };
    let minY = Infinity;
    for (let v = 0; v < P.length / 3; v++) minY = Math.min(minY, P[v * 3 + 1]);
    for (let f = 0; f < mask.length; f++) if (mask[f]) {
      out.n++;
      out.groups.add(m.faceGroup[f]);
      // a face not on the front (the lowest Y, as placed: the view looks from the front)
      if ([0, 1, 2].some((k) => P[T[f * 3 + k] * 3 + 1] > minY + 1e-3)) out.back++;
    }
    return { n: out.n, back: out.back, groups: [...out.groups].join() };
  });
  check(boxed.n === 8 && boxed.back === 0 && boxed.groups === '0' && cam0 === await camAt(),
    `a box round the house from the front selects the faces that show (the front wall), the view still: ${JSON.stringify({ ...boxed, still: cam0 === await camAt() })}`);
  check(/^8 faces selected/.test(await page.textContent('#select-stats')) && await page.isVisible('#select-bar') && (await page.textContent('#select-bar-count')) === '8 faces',
    `its size in the status bar and on the bar over the view: ${await page.textContent('#select-stats')}`);
  // with Piece: each face's piece (the house, all 48)
  await mode('piece');
  const hm = await onPage(h.mid);
  await drag([hm[0] - 10, hm[1] - 10], [hm[0] + 10, hm[1] + 10]);
  check((await selected()) === 48, `a small box on the house with Piece selects the whole house: ${await selected()}`);
  // Shift adds the shed (Part), Alt takes it away again
  await mode('part');
  const sm = await onPage(s.mid);
  await drag([sm[0] - 8, sm[1] - 8], [sm[0] + 8, sm[1] + 8], { keys: ['Shift'] });
  check((await selected()) === 60, `Shift and a box round the shed with Part adds it: ${await selected()}`);
  await drag([sm[0] - 8, sm[1] - 8], [sm[0] + 8, sm[1] + 8], { keys: ['Alt'] });
  check((await selected()) === 48, `Alt takes it away: ${await selected()}`);

  // ---------- Lasso ----------
  await how('lasso');
  check((await page.getAttribute('#view-select-lasso', 'aria-pressed')) === 'true' && (await page.getAttribute('#view-select-box', 'aria-pressed')) === 'false', 'Lasso takes the place of Box');
  await page.mouse.move(sm[0] - 30, sm[1] - 30);
  await page.mouse.down();
  for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 12) await page.mouse.move(sm[0] + Math.cos(a) * 30, sm[1] + Math.sin(a) * 30);
  check(await page.isVisible('.select-marquee'), 'the loop shows as it is drawn');
  await page.mouse.up();
  await page.waitForTimeout(150);
  const lassoed = await st(() => { const mp = window.modelPainter, m = mp.loaded.model, mask = mp.selectTool.mask; let n = 0, shed = 0; mask.forEach((x, f) => { n += x; if (x && m.faceGroup[f] === 1) shed++; }); return { n, shed }; });
  check(lassoed.n === 12 && lassoed.shed === 12 && await page.isHidden('.select-marquee'), `a loop round the shed with Part selects the shed alone: ${JSON.stringify(lassoed)}`);
  // Lasso pressed again: back to clicking, still selecting
  await page.click('#view-select-lasso');
  check(await st(() => window.modelPainter.selectTool.how === 'click' && window.modelPainter.selectTool.selecting()) && (await page.getAttribute('#view-select-lasso', 'aria-pressed')) === 'false',
    'Lasso pressed again goes back to clicking');

  // ---------- one selection, kept in every workspace ----------
  for (const t of ['repair', 'textures', 'paint', 'relief', 'print']) {
    await goTab(page, t);
    const here = await st(() => ({ n: window.modelPainter.selectTool.count(), bar: document.getElementById('view-select-tools').getBoundingClientRect().width > 0, tint: window.modelPainter.selectTool.overlay.mesh.visible, selecting: window.modelPainter.selectTool.selecting() }));
    check(here.n === 12 && here.bar && here.tint && !here.selecting, `${t}: the selection is kept and tinted, the Select icons on the bar, selecting put down with the workspace: ${JSON.stringify(here)}`);
  }

  // ---------- Paint: selecting does not paint; the brush stays inside the selection ----------
  await goTab(page, 'paint');
  const paintState = () => st(() => { const p = window.modelPainter.paint; return { codes: p.codes.size, faces: Array.from(p.faceMaterial).join('') }; });
  const before = await paintState();
  await mode('surface');
  const front = await onPage([h.mid[0], h.lo[1], h.mid[2]]);
  await page.mouse.click(front[0], front[1]);
  await page.waitForTimeout(150);
  check((await selected()) === 8 && JSON.stringify(await paintState()) === JSON.stringify(before), `selecting on Paint selects the front wall and paints nothing: ${await selected()}`);
  check(/Click: select/.test(await page.textContent('#view-hint')), `the status bar says a click selects: ${await page.textContent('#view-hint')}`);
  await page.click('#paint-tools button[data-tool="brush"]');
  check(!(await selecting()), 'taking up the Brush puts selecting down');
  await page.keyboard.press('3');
  const brushWas = await page.inputValue('#brush-num');
  await page.fill('#brush-num', '12');
  await page.dispatchEvent('#brush-num', 'change');
  // a stroke along the front wall's bottom edge and past its corner: only the wall is painted
  const a = await onPage([h.lo[0] + 4, h.lo[1], h.lo[2] + 2]), b = await onPage([h.hi[0] + 15, h.lo[1], h.lo[2] + 2]);
  await drag(a, b);
  const painted = await st(() => {
    const p = window.modelPainter.paint, sel = window.modelPainter.selectTool.mask;
    let inside = 0, outside = 0;
    for (let f = 0; f < p.count; f++) { const touched = p.codes.has(f) || p.faceMaterial[f] !== 0; if (touched) { if (sel[f]) inside++; else outside++; } }
    return { inside, outside };
  });
  check(painted.inside > 0 && painted.outside === 0, `the brush paints inside the selection only: ${JSON.stringify(painted)}`);
  await page.click('#undo');
  // the brush as it was, for the checks after these
  await page.fill('#brush-num', brushWas);
  await page.dispatchEvent('#brush-num', 'change');
  // the Parts tool's pick is the selection
  await page.click('#clean-pick-clear');
  await page.click('#rail-paint-more');
  await page.click('#paint-tools-more button[data-tool="parts"]');
  await page.click('#parts-mode button[data-value="creases"]');
  await page.mouse.click(front[0], front[1]);
  await page.waitForTimeout(200);
  const parts = await st(() => ({ tools: window.modelPainter.tools.selected, shared: window.modelPainter.selectTool.count() }));
  check(parts.shared > 0 && parts.tools === parts.shared && !(await page.$('#parts-limit')), `a part picked with Parts is the selection every tool keeps to: ${JSON.stringify(parts)}`);
  await page.click('#parts-clear');
  check((await selected()) === 0, 'Clear under Parts clears the selection');
  await page.click('#paint-tools button[data-tool="brush"]');

  // ---------- Hide, Show only this, Show all ----------
  await goTab(page, 'model');
  await mode('surface');
  await page.mouse.click(front[0], front[1]);
  await page.waitForTimeout(100);
  check((await selected()) === 8, 'the front wall selected');
  const moveBefore = await page.getAttribute('#view-move', 'aria-pressed');
  await page.keyboard.press('v');
  const hidden = await st(() => {
    const mp = window.modelPainter, idx = mp.loaded.textured.geometry.getIndex().array;
    let collapsed = 0;
    for (let i = 0; i < idx.length; i += 3) if (idx[i] === idx[i + 1] && idx[i] === idx[i + 2]) collapsed++;
    return { hidden: mp.selectTool.hiddenCount(), n: mp.selectTool.count(), tris: mp.loaded.model.mesh.triangles.length / 3, collapsed, stats: document.getElementById('select-stats').textContent };
  });
  check(hidden.hidden === 8 && hidden.n === 0 && hidden.tris === 60 && hidden.collapsed === 8 && /8 faces hidden/.test(hidden.stats) && (await page.getAttribute('#view-move', 'aria-pressed')) === moveBefore,
    `V hides the selection in the view (not drawn), the model keeping it; H's Move the view untouched: ${JSON.stringify(hidden)}`);
  // a click where the front wall was passes it: it lands on the back wall's inside
  const through = await st(([x, y]) => {
    const mp = window.modelPainter, r = document.querySelector('#stage > canvas').getBoundingClientRect(), f = mp.selectTool.faceAt(x - r.left, y - r.top);
    return { f, hidden: f >= 0 ? mp.selectTool.hiddenFaces()[f] : -1 };
  }, front);
  check(through.f >= 0 && through.hidden === 0, `a click where the hidden wall was lands behind it: ${JSON.stringify(through)}`);
  await page.mouse.click(front[0], front[1]);
  check((await selected()) > 0 && await st(() => { const mp = window.modelPainter, hid = mp.selectTool.hiddenFaces(); return mp.selectTool.mask.every((x, f) => !x || !hid[f]); }), 'and selects what is behind, never a hidden face');
  // the painted view leaves them out too
  await goTab(page, 'paint');
  const paintHidden = await st(() => { const p = window.modelPainter.paint, hid = window.modelPainter.selectTool.hiddenFaces(); const pos = p.geometry.getAttribute('position').array; let zero = 0; for (let f = 0; f < p.count; f++) if (hid[f] && pos.subarray(f * 9, f * 9 + 9).every((v) => v === 0)) zero++; return zero; });
  check(paintHidden === 8, `the painted view leaves the hidden faces out: ${paintHidden}`);
  await goTab(page, 'model');
  // Show only this: the shed selected, everything else hidden
  await mode('part');
  const shedAt = await onPage(s.mid);
  await page.mouse.click(shedAt[0], shedAt[1]);
  await page.keyboard.press('Shift+V');
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 48 && (await selected()) === 12, `Shift+V shows only the shed: ${await st(() => window.modelPainter.selectTool.hiddenCount())} faces hidden`);
  // the eye on the house's row: hidden, so shut; pressed, the house shows again
  const houseEye = '#clean-parts li[data-part="0"] .eye';
  check((await page.getAttribute(houseEye, 'aria-pressed')) === 'false', 'the house\'s eye in Scene is shut');
  await page.click(houseEye);
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 0, 'its eye opened, the house shows again');
  await page.click(houseEye);
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 48 && (await page.getAttribute(houseEye, 'aria-pressed')) === 'false', 'shut again, the house is hidden');
  await page.keyboard.press('Alt+V');
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 0 && await page.isHidden('#select-stats') === false && !/hidden/.test(await page.textContent('#select-stats')), 'Alt+V shows all');
  // the View menu has them
  await page.click('#menu-view-button');
  const items = await page.$$eval('#menu-view [id^="view-hide"], #menu-view [id^="view-show"]', (bs) => bs.map((b) => `${b.querySelector('.menu-text').textContent}:${b.querySelector('.menu-key')?.textContent}`));
  check(items.join('|') === 'Hide the selection:V|Show only the selection:Shift+V|Show all:Alt+V', `the View menu has Hide, Show only and Show all with their keys: ${items.join(' | ')}`);
  await page.keyboard.press('Escape');

  // ---------- Escape puts selecting down; the selection stays ----------
  await mode('surface');
  await page.locator('#stage > canvas').first().hover({ position: { x: canvas.width / 2, y: canvas.height / 2 } });
  await page.keyboard.press('Escape');
  check(!(await selecting()) && (await selected()) > 0, 'Escape puts selecting down and keeps the selection');
  await page.click('#clean-pick-clear');

  // Context menus: a click opens, Escape closes, a right drag does not open.
  const modelPoint = await onPage([h.mid[0], h.lo[1], h.mid[2]]);
  const context = '#context-menu';
  const item = (id) => context + ' button[data-action="' + id + '"]';
  const right = async (p) => { await page.mouse.click(p[0], p[1], { button: 'right' }); await page.waitForSelector(context); };
  await right(modelPoint);
  check(await page.isVisible(item('surface')) && await page.isVisible(item('piece')) && await page.isHidden(item('fill')), 'model menu offers selection but not Paint outside Paint');
  await page.keyboard.press('Escape');
  check(await page.isHidden(context), 'Escape closes the context menu');
  await page.mouse.move(modelPoint[0], modelPoint[1]);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(modelPoint[0] + 35, modelPoint[1] + 20, { steps: 8 });
  await page.mouse.move(modelPoint[0], modelPoint[1], { steps: 8 });
  await page.mouse.up({ button: 'right' });
  check(await page.isHidden(context), 'a right drag, even back to its start, does not open a menu');
  await lookFrom(page, 'front');
  for (let last = '', i = 0; i < 40; i++) { await page.waitForTimeout(100); const now = await camAt(); if (now === last) break; last = now; }
  const frontPoint = await onPage([h.mid[0], h.lo[1], h.mid[2]]);
  await right(frontPoint);
  await page.click(item('surface'));
  check((await selected()) > 0 && (await selected()) < 60, 'context menu selects the clicked surface');
  await right(frontPoint);
  await page.click(item('piece'));
  check((await selected()) > 0 && (await selected()) < 60, 'context menu selects the clicked piece');
  await right(frontPoint);
  await page.click(item('hide'));
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) > 0, 'Hide this piece hides faces');
  await page.keyboard.press('Alt+V');
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 0, 'Show all restores the hidden piece');
  const houseRow = '#clean-parts li[data-part="0"]';
  await page.click(houseRow, { button: 'right' });
  check(await page.isVisible(item('rename')) && await page.isDisabled(item('merge')), 'Scene menu offers Rename; Merge needs two parts');
  await page.click(item('show-only'));
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 12, 'Scene Show only this leaves the house visible');
  await page.keyboard.press('Alt+V');
  await page.click(houseRow, { button: 'right' });
  await page.click(item('hide'));
  check((await st(() => window.modelPainter.selectTool.hiddenCount())) === 48, 'Scene Hide hides the house');
  await page.keyboard.press('Alt+V');
  await page.click(houseRow, { button: 'right' });
  await page.click(item('rename'));
  check(await page.isVisible('#scene-part-name'), 'Scene Rename opens the existing name editor');
  const oldName = await page.inputValue('#scene-part-name');
  await page.fill('#scene-part-name', 'A name not to keep');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#scene-part-name', { state: 'detached' });
  check(await page.textContent(houseRow + ' .part-label') === oldName, 'Escape cancels Rename and restores the original label');
  await page.click(houseRow, { button: 'right' });
  await page.click(item('variant'));
  check(await page.isVisible('#variant-name-no'), 'Scene Keep as a variant opens the variant name dialog');
  await page.click('#variant-name-no');

  // Measure starts with the point clicked, rather than waiting for another first point.
  await right(frontPoint);
  await page.click(item('measure'));
  check(await st(() => window.modelPainter.measurer.active) && /second point/.test(await page.textContent('#measure-info')), 'Measure from here starts a distance at the clicked point');
  await page.keyboard.press('Escape');

  // Paint fills only the surface chosen, in a step that Undo takes back.
  await goTab(page, 'paint');
  check((await selected()) === 0, 'no selection remains after hiding and showing the piece');
  await page.keyboard.press('3');
  const paintWas = await paintState();
  const paintPoint = await onPage([h.mid[0], h.lo[1], h.mid[2]]);
  await right(paintPoint);
  check(await page.isVisible(item('fill')), 'Paint adds Fill with current colour');
  await page.click(item('fill'));
  const filled = await st(() => {
    const p = window.modelPainter.paint, sel = window.modelPainter.selectTool.mask;
    let inside = 0, outside = 0;
    for (let f = 0; f < p.count; f++) if (p.codes.has(f) || p.faceMaterial[f] !== 0) { if (sel[f]) inside++; else outside++; }
    return { inside, outside };
  });
  check(filled.inside > 0 && filled.outside === 0, 'context Fill paints only the clicked surface');
  await page.click('#undo');
  check(JSON.stringify(await paintState()) === JSON.stringify(paintWas), 'Undo takes the context Fill back');
  await goTab(page, 'model');
  if (await selected()) await page.click('#clean-pick-clear');
  check((await selected()) === 0, 'selection is clear before placing a cut');

  // Cut here adds a free plane at the point, without cutting the model yet.
  const cutWas = await st(() => window.modelPainter.cut.planesState().cuts.length);
  const hitZ = await st(([x, y]) => {
    const mp = window.modelPainter, r = document.querySelector('#stage > canvas').getBoundingClientRect();
    return mp.selectTool.hitAt(x - r.left, y - r.top)?.point.z;
  }, frontPoint);
  await right(frontPoint);
  await page.click(item('cut'));
  const cuts = await st(() => window.modelPainter.cut.planesState().cuts);
  check(cuts.length === cutWas + 1 && cuts.at(-1).dir === 'free' && Math.abs(cuts.at(-1).point[2] - hitZ) < 0.001, 'Cut here adds a level free cut through the clicked point');
  await st((n) => { const cut = window.modelPainter.cut; const state = cut.planesState(); cut.setPlanes({ cuts: state.cuts.slice(0, n), selected: -1 }); }, cutWas);
  await goTab(page, 'model');

  // Lay flat uses the ordinary orientation step and is undoable.
  const stepsWas = await st(() => window.modelPainter.shapeSteps);
  const layPoint = await onPage([h.mid[0], h.lo[1], h.mid[2]]);
  await right(layPoint);
  await page.click(item('lay-flat'));
  check((await st(() => window.modelPainter.shapeSteps)) === stepsWas + 1, 'Lay this face flat adds an orientation step');
  await page.click('#undo');
  check((await st(() => window.modelPainter.shapeSteps)) === stepsWas, 'Undo takes Lay flat back');
}
