// The Texture tab in the built app (called from smoke.mjs). Colours: the
// colours planned as soon as a textured model is open, shown as chips; one
// changed and one left out, and the model painted in exactly those; Choose
// afresh; a new count choosing afresh; Colour mixing (CMYK + white) chosen
// here painting in mixes and saved as the mixing 3MF; a project keeping the
// mode, the count and the changed colours. One view, no Basic and Advanced:
// each material's Edit material on a model of two textured materials, one
// painted on its own (the other's paint left as it was, the palettes merged,
// one Undo), and a plain palette refused on a model painted in colour mixes,
// saying why; another texture chosen from a material's row and the colours
// planned again from it; From a picture, closed, at the end.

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

const ID = /^[CMYKW]\d+(-[CMYKW]\d+){0,2}$/;

export async function smokeTexture({ page, check, open, out, unzip }) {
  const chips = () => page.$$eval('#plan-colours .tex-chip', (els) => els.map((e) => ({ text: e.querySelector('.chip-toggle').textContent, on: e.classList.contains('on'), mix: e.dataset.mix ?? '' })));
  const planned = () => page.waitForFunction(() => document.querySelectorAll('#plan-colours .tex-chip').length > 0 && !document.querySelector('#plan-colours .plan-choosing'), null, { timeout: 60000 });
  const hexes = () => page.evaluate(() => window.modelPainter.palette.map((c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')));
  const paintBasic = async () => {
    await page.evaluate(() => { document.getElementById('paint-result').textContent = ''; });
    await page.click('#paint-textures');
    await page.waitForFunction(() => /Painted in|failed/.test(document.getElementById('paint-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
  };
  const setCount = (id, n) => page.evaluate(([id, n]) => { const r = document.getElementById(id); r.value = String(n); r.dispatchEvent(new Event('input', { bubbles: true })); }, [id, n]);
  const mode = (m) => page.click(`label:has(#tex-basic-mode-${m})`);

  // ---------- Basic: the colours planned as soon as the model is open ----------
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await goTab(page, 'textures');
  await mode('palette');
  await setCount('tex-count', 4);
  await planned();
  let shown = await chips();
  check(shown.length === 4 && shown.every((c) => c.on && /^#[0-9A-F]{6} · \d+ %$/.test(c.text)), `the colours are planned as chips without pressing anything: ${shown.map((c) => c.text).join(', ')}`);
  check(/4 colours, chosen from the textures/.test(await page.textContent('#plan-info')) && await page.isDisabled('#plan-afresh'), `and said in words: ${await page.textContent('#plan-info')}`);
  await page.locator('#tex-basic').screenshot({ path: join(out, 'texture-basic.png') });

  // a colour changed, one left out: painted in exactly those
  await page.evaluate(() => { const c = document.querySelectorAll('#plan-colours .tex-chip input[type="color"]')[0]; c.value = '#123456'; c.dispatchEvent(new Event('input')); c.dispatchEvent(new Event('change')); });
  await page.click('#plan-colours .tex-chip:nth-child(4) .chip-toggle');
  shown = await chips();
  const plan = await page.evaluate(() => window.modelPainter.plan.settings.palette);
  check(shown[0].text.startsWith('#123456') && !shown[3].on && (await page.locator('#plan-colours .tex-chip:nth-child(1) .chip-reset').count()) === 1 && plan.length === 3 && plan[0] === '#123456',
    `a chip's colour changed and another left out: ${shown.map((c) => `${c.text}${c.on ? '' : ' (out)'}`).join(', ')}; to paint: ${plan.join(', ')}`);
  check(/3 colours \(1 left out, 1 changed\)/.test(await page.textContent('#plan-info')) && !(await page.isDisabled('#plan-afresh')), `the words say so, and Choose afresh can drop it: ${await page.textContent('#plan-info')}`);
  await paintBasic();
  const painted = await hexes();
  const used = await page.evaluate(() => [...window.modelPainter.paint.materialsUsed()].sort());
  check(JSON.stringify(painted) === JSON.stringify(plan) && used.includes(0), `painted in exactly the colours shown, the changed one used: ${painted.join(', ')} (used ${used.join(', ')})`);
  await goTab(page, 'paint');
  check((await page.locator('#palette .swatch').count()) === 3, 'and the Paint tab shows those three colours');
  await goTab(page, 'textures');

  // Choose afresh drops the changes; a new count chooses afresh too
  await page.click('#plan-afresh');
  await planned();
  shown = await chips();
  check(shown.length === 4 && shown.every((c) => c.on) && !shown[0].text.startsWith('#123456') && await page.isDisabled('#plan-afresh'), `Choose afresh plans the colours again, the changes dropped: ${shown.map((c) => c.text).join(', ')}`);
  await setCount('tex-count', 3);
  await planned();
  check((await chips()).length === 3, 'and a new count plans that many');

  // ---------- Basic: colour mixing ----------
  await mode('mixing');
  check(await page.isVisible('#tex-mix-count') && await page.isHidden('#tex-count') && await page.isVisible('#tex-mix-info'), 'Colour mixing shows its own count and what the mixes are made of');
  await setCount('tex-mix-count', 8);
  await planned();
  const mixes = await chips();
  const spools = await page.$$eval('#tex-basic-spools .tex-spool', (els) => els.map((e) => e.textContent.trim()));
  const source = await page.textContent('#tex-basic-mix-source');
  check(mixes.length >= 3 && mixes.length <= 8 && mixes.every((c) => ID.test(c.mix)), `planned in colour mixes, each chip a recipe: ${mixes.map((c) => c.mix).join(', ')}`);
  check(spools.join(', ') === '1 Cyan, 2 Magenta, 3 Yellow, 4 Black, 5 White' && /mixes to choose from/.test(source) && /Bambu Studio/.test(source), `with the spools as filaments 1 to 5 and where the recipes come from: ${spools.join(', ')}; ${source}`);
  const title = await page.getAttribute('#plan-colours .tex-mix .chip-toggle', 'title');
  check(/\d+ % (cyan|magenta|yellow|black|white)|on its own/.test(title), `a mix says what it is made of: ${title}`);
  await page.locator('#tex-basic').screenshot({ path: join(out, 'texture-basic-mixing.png') });
  await page.click('#plan-colours .tex-chip:last-child .chip-toggle');
  const kept = (await chips()).filter((c) => c.on).map((c) => c.mix);
  await paintBasic();
  const inMixes = await page.evaluate(() => ({ names: window.modelPainter.names, n: window.modelPainter.palette.length, mixing: !!window.modelPainter.mixUsed }));
  check(inMixes.mixing && JSON.stringify(inMixes.names) === JSON.stringify(kept) && /colour mix/.test(await page.textContent('#paint-result')),
    `Paint the model paints in the mixes shown, each colour named for its recipe: ${inMixes.names.join(', ')}`);
  check(!(await page.isDisabled('#export-mixing')), 'and it can be saved as a Bambu mixing 3MF (P3C)');
  {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-mixing')]);
    const file = join(out, 'basic-mixing.3mf');
    await download.saveAs(file);
    const settings = JSON.parse(unzip(readFileSync(file)).get('Metadata/project_settings.config').toString());
    const n = 5 + kept.filter((x) => x.includes('-')).length;
    check(settings.filament_colour.length === n && settings.filament_is_mixed.join('') === '00000' + '1'.repeat(n - 5), `saved as the mixing 3MF: the five spools, then ${n - 5} mixed filaments`);
  }

  // a project keeps the mode, the count and the colours as changed
  await mode('palette');
  await setCount('tex-count', 5);
  await planned();
  await page.evaluate(() => { const c = document.querySelectorAll('#plan-colours .tex-chip input[type="color"]')[1]; c.value = '#abcdef'; c.dispatchEvent(new Event('input')); c.dispatchEvent(new Event('change')); });
  await page.click('#plan-colours .tex-chip:nth-child(3) .chip-toggle');
  const before = { entries: await page.evaluate(() => JSON.stringify(window.modelPainter.plan.entries)), chips: await chips() };
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await open(['cube.ply']);
  await goTab(page, 'textures');
  await mode('mixing');
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'texture.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'textures');
  const after = { entries: await page.evaluate(() => JSON.stringify(window.modelPainter.plan?.entries)), chips: await chips() };
  check(await page.isChecked('#tex-basic-mode-palette') && (await page.inputValue('#tex-count')) === '5' && after.entries === before.entries && JSON.stringify(after.chips) === JSON.stringify(before.chips) && !(await page.$('#plan-colours .plan-choosing')),
    `a project opened again has the mode, the count and the colours as changed: ${after.chips.map((c) => `${c.text}${c.on ? '' : ' (out)'}`).join(', ')}`);

  // ---------- one view: Edit material on each material, From a picture closed at the end ----------
  await open(['two.obj', 'two.mtl', 'quarters.png', 'stripes.png']);
  await goTab(page, 'textures');
  const layout = await page.evaluate(async () => {
    const tab = document.getElementById('tab-textures');
    const sections = [...tab.querySelectorAll('details.section')].map((d) => d.querySelector('summary h2').textContent.trim());
    const last = [...tab.querySelectorAll('details.section')].pop();
    const html = await (await fetch(location.href)).text();
    return {
      sections, switch: !!document.getElementById('tex-subtabs') || !!document.getElementById('tex-advanced') || !!document.getElementById('tex-pick'),
      lastHolds: !!last.querySelector('#photo-paint') && !!last.querySelector('#ai-generate'),
      closed: /data-fold="tex-picture" data-closed/.test(html),
      rail: [...document.querySelectorAll('#rail-map .rail-btn')].map((b) => b.textContent.trim()),
      seps: document.querySelectorAll('#rail-map .rail-sep').length,
    };
  });
  check(!layout.switch && layout.sections.join(', ') === 'Materials, Colours, Paint the model, From a picture' && layout.lastHolds && layout.closed,
    `Texture is one view: no Basic and Advanced, no second Materials list, Paint from a photo and Generate a texture in a closed From a picture group at the end: ${JSON.stringify(layout)}`);
  check(layout.rail.join(', ') === 'Materials, Colours, Paint it, From a picture' && layout.seps === 0, `the rail lists those sections and nothing else: ${layout.rail.join(', ')}`);
  const rows = () => page.$$eval('#materials .material[data-material]', (ls) => ls.map((l) => ({ name: l.querySelector('.material-name').textContent, state: l.querySelector('.material-state').textContent, thumb: !!l.querySelector('.material-thumb canvas'), choose: !!l.querySelector('.material-row select:nth-child(2), .material-row button:not(.material-edit)'), edit: l.querySelector('button.material-edit')?.textContent.trim(), on: !l.querySelector('button.material-edit').disabled })));
  let list = await rows();
  check(list.length === 2 && list.every((r) => r.thumb && r.choose && r.edit === 'Edit material' && r.on && r.state === ''),
    `each material under Materials has its texture, a way to choose another, an Edit material button, and nothing painted yet: ${JSON.stringify(list)}`);
  const editOf = (i) => `#materials .material[data-material="${i}"] button.material-edit`;
  await page.locator('#tex-basic').screenshot({ path: join(out, 'texture-one-view.png') });
  // each face's paint, Body's faces first, then Trim's
  const state = () => page.evaluate(() => {
    const mp = window.modelPainter, p = mp.paint, fm = mp.loaded.model.faceMaterial;
    if (!p) return null;
    const faces = Array.from({ length: p.count }, (_, f) => f);
    return [...faces.filter((f) => fm[f] === 0), ...faces.filter((f) => fm[f] === 1)].map((f) => `${p.faceMaterial[f]}:${p.codes.get(f) ?? ''}`);
  });
  const dialogPaint = async (material, setup) => {
    await page.evaluate(() => { document.getElementById('tex-custom-result').textContent = ''; document.getElementById('status').textContent = ''; });
    await page.click(editOf(material));
    await page.waitForSelector('dialog#prepare-texture');
    await page.waitForFunction(() => document.querySelectorAll('#tex-chips .tex-chip').length > 0 && !/Choosing/.test(document.getElementById('tex-status').textContent), null, { timeout: 60000 });
    await setup?.();
    await page.click('#tex-paint');
    await page.waitForFunction(() => /painted in|was not painted|failed/i.test(document.getElementById('tex-custom-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
    return page.textContent('#tex-custom-result');
  };
  // Trim alone, on the model painted nowhere yet
  let said = await dialogPaint(1, async () => {
    const one = await page.$$eval('#tex-which', (s) => s.length);
    const title = await page.textContent('dialog#prepare-texture .dialog-head h2');
    check(one === 0 && title === 'Edit material' && (await page.textContent('#tex-paint')) === 'Paint this material', `Edit material opens its window (${title}) for that material alone`);
  });
  let now = await state();
  list = await rows();
  check(/Trim painted in/.test(said) && now.slice(0, 6).every((s) => s === '0:') && now.slice(6).some((s) => s !== '0:') && list[0].state === '' && list[1].state === 'Painted',
    `Trim painted on its own, Body left as it was: ${said} ${JSON.stringify(list.map((r) => r.state))}`);
  await page.click('#undo');
  check((await state()).every((s) => s === '0:'), 'Undo takes it off in one step');

  // the whole model painted with Paint from textures, then Body alone in a colour of its own: Trim's paint as it was, the palettes merged
  await goTab(page, 'textures');
  await planned();
  await paintBasic();
  const whole = { state: await state(), palette: await hexes(), names: await page.evaluate(() => window.modelPainter.names.slice()) };
  await goTab(page, 'textures');
  said = await dialogPaint(0, () => page.evaluate(() => { const c = document.querySelector('#tex-chips .tex-chip input[type="color"]'); c.value = '#0a0b0c'; c.dispatchEvent(new Event('input')); c.dispatchEvent(new Event('change')); }));
  const merged = { state: await state(), palette: await hexes(), names: await page.evaluate(() => window.modelPainter.names.slice()) };
  check(/Body painted in/.test(said) && JSON.stringify(merged.state.slice(6)) === JSON.stringify(whole.state.slice(6)) && JSON.stringify(merged.state.slice(0, 6)) !== JSON.stringify(whole.state.slice(0, 6)),
    `Body painted on its own, Trim's paint exactly as it was: ${said}`);
  check(JSON.stringify(merged.palette.slice(0, whole.palette.length)) === JSON.stringify(whole.palette) && merged.palette.includes('#0a0b0c') && merged.names.length === merged.palette.length,
    `the palettes merged, the model's colours kept in their places: ${whole.palette.join(' ')} → ${merged.palette.join(' ')}`);
  await goTab(page, 'paint');
  check((await page.locator('#palette .swatch').count()) === merged.palette.length, `the Paint tab shows the merged palette (${merged.palette.length} colours)`);
  await goTab(page, 'textures');
  list = await rows();
  check(list.every((r) => r.state === 'Painted'), `both materials say Painted: ${JSON.stringify(list.map((r) => r.state))}`);
  await page.locator('#tex-basic').screenshot({ path: join(out, 'texture-edited.png') });
  await page.click('#undo');
  check(JSON.stringify(await state()) === JSON.stringify(whole.state) && JSON.stringify(await hexes()) === JSON.stringify(whole.palette), 'Undo puts the paint and the palette back as they were, in one step');

  // a model painted in colour mixes: a plain palette for one material is refused, saying what to do instead
  await goTab(page, 'textures');
  await mode('mixing');
  await setCount('tex-mix-count', 8);
  await planned();
  await paintBasic();
  const mixed = await state();
  await goTab(page, 'textures');
  said = await dialogPaint(1, async () => {
    check(await page.getAttribute('#tex-mode button.active', 'data-mode') === 'mixing', 'on a model painted in mixes, Edit material starts in colour mixing');
    await page.click('#tex-mode button[data-mode="palette"]');
    await page.waitForFunction(() => document.querySelectorAll('#tex-chips .tex-chip:not(.tex-mix)').length > 0 && !/Choosing/.test(document.getElementById('tex-status').textContent), null, { timeout: 60000 });
  });
  check(/Trim was not painted\. The model is painted in colour mixes and this texture in plain colours/.test(said) && /Prepare this texture in colour mixing too/.test(said) && JSON.stringify(await state()) === JSON.stringify(mixed),
    `a plain palette on a model painted in mixes is refused, saying why, the paint left alone: ${said}`);
  // in colour mixing it joins the mixes
  said = await dialogPaint(1, () => page.click('#tex-mode button[data-mode="mixing"]').then(() => page.waitForFunction(() => document.querySelectorAll('#tex-chips .tex-mix').length > 0 && !/Choosing/.test(document.getElementById('tex-status').textContent), null, { timeout: 60000 })));
  const joined = await page.evaluate(() => ({ names: window.modelPainter.names, n: window.modelPainter.palette.length }));
  check(/Trim painted in/.test(said) && joined.names.length === joined.n && joined.names.every((x) => ID.test(x)) && JSON.stringify((await state()).slice(0, 6)) === JSON.stringify(mixed.slice(0, 6)) && !(await page.isDisabled('#export-mixing')),
    `in colour mixing it is painted, its mixes joining the model's, still saved for mixing: ${joined.names.join(', ')}`);
  // a project keeps each material's plan, for Paint custom texture to open with again
  const plans = await page.evaluate(() => JSON.stringify([...window.modelPainter.materialPlans].map(([m, p]) => [m, !!p.mixing, p.entries.length])));
  const pb = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'two.mpaint'); }, pb);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  const plans2 = await page.evaluate(() => JSON.stringify([...window.modelPainter.materialPlans].map(([m, p]) => [m, !!p.mixing, p.entries.length])));
  check(plans2 === plans && plans !== '[]', `a project keeps each material's plan: ${plans2}`);
  // another texture chosen for a material from its row: the colours are planned again from it
  await goTab(page, 'textures');
  await mode('palette');
  await planned();
  const was = JSON.stringify(await chips());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#materials .material[data-material="1"] .material-row button:not(.material-edit)')]);
  await chooser.setFiles(join(out, 'quarters.png'));
  await page.waitForFunction(() => /quarters\.png/.test(document.querySelector('#materials .material[data-material="1"] .material-tex')?.textContent ?? ''), null, { timeout: 15000 });
  check(!(await page.isDisabled(editOf(1))), 'another texture is chosen for a material from its own row, and Edit material works on it');
  await planned();
  const replanned = JSON.stringify(await chips());
  check(replanned !== was, `and the colours are planned again from it: ${(await chips()).map((c) => c.text).join(', ')}`);
  // a material painted from something other than its texture can't be edited, and says why
  await page.selectOption('#materials .material[data-material="0"] select[aria-label^="What"]', 'none');
  const off = { disabled: await page.isDisabled(editOf(0)), title: await page.getAttribute(editOf(0), 'title') };
  check(off.disabled && /choose Its texture above/.test(off.title), `Edit material is off for a material not painted from its texture, saying why: ${off.title}`);
  await page.selectOption('#materials .material[data-material="0"] select[aria-label^="What"]', 'texture');
  check(!(await page.isDisabled(editOf(0))), 'and on again when it is');
}
