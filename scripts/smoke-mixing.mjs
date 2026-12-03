// Colour mixing in the built app (called from smoke.mjs): Paint custom
// texture's Colour mixing (CMYK + white), on Texture's Advanced part, choosing
// from the built-in recipes, then from a made-up recipe file in Bambu Studio's
// format given to Load recipes…, the cube's material painted in those mixes
// and saved as a Bambu mixing 3MF (P3C), and the project saved and opened
// again with its mixes. (Colour mixing chosen on Basic: smoke-texture.mjs.)

import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

// the tabs down the left, by the names they had: Clean and Finish are parts of Repair now; Textures is the Texture
// tab's Basic part ('textures-advanced' its Advanced part); every fold opened, so the checks reach what is in them
const TAB_OF = { clean: 'repair', finish: 'repair', 'textures-advanced': 'textures' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  if (t === 'textures' || t === 'textures-advanced') await page.click(`#tex-subtabs button[data-sub="${t === 'textures' ? 'basic' : 'advanced'}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });

const ID = /^[CMYKW]\d+(-[CMYKW]\d+){1,2}$/;

// a few mixes in Bambu Studio's standard_color_recipes.json shape (made up for the test, colours only)
const comp = { C: ['Cyan', '#0090DA'], M: ['Magenta', '#E24585'], Y: ['Yellow', '#FCE300'], K: ['Black', '#000000'], W: ['White', '#FFFFFF'] };
const MIXES = [
  ['M70-Y30', '#D83C2A'], ['C55-Y45', '#2CB040'], ['C75-M25', '#2848D0'], ['Y5-W95', '#F6F4EC'],
  ['K50-W50', '#787878'], ['C50-K50', '#204060'], ['M50-W50', '#E8A0C0'], ['Y50-K50', '#707030'], ['C30-M30-K40', '#403850'], ['M20-Y20-W60', '#F0D0C0'],
];
const RAW = {
  _comment: 'smoke test recipes',
  entries: [
    { mode: 'RYBW', material: 'PLA Basic', components: [{ key: 'Red', rgb: '#C12E1F' }, { key: 'White', rgb: '#FFFFFF' }], ratios: [50, 50], measured_rgb: '#E08080', source: 'measured' },
    ...MIXES.map(([id, rgb]) => {
      const parts = id.split('-').map((p) => [p[0], Number(p.slice(1))]);
      return { mode: 'CMYKW', material: 'PLA Palette', components: parts.map(([r]) => ({ key: comp[r][0], rgb: comp[r][1] })), ratios: parts.map(([, w]) => w), measured_rgb: rgb, source: 'measured' };
    }),
  ],
};

export async function smokeMixing({ page, check, open, out, unzip }) {
  const recipeFile = join(out, 'standard_color_recipes.json');
  writeFileSync(recipeFile, JSON.stringify(RAW));
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await goTab(page, 'textures-advanced');
  await page.click('#prepare-texture');
  await page.waitForSelector('dialog#prepare-texture');
  await page.click('#tex-mode button[data-mode="mixing"]');
  await page.waitForFunction(() => document.querySelectorAll('#tex-chips .tex-mix').length > 0, null, { timeout: 30000 });
  const builtIn = await page.$$eval('#tex-chips .tex-mix', (els) => els.map((e) => e.dataset.mix));
  const source = await page.textContent('#tex-mix-source');
  check(builtIn.length >= 3 && builtIn.length <= 32 && builtIn.every((id) => ID.test(id)), `Colour mixing chooses from the built-in recipes, each chip a recipe id: ${builtIn.join(', ')}`);
  check(/290 mixes/.test(source) && /Bambu Studio/.test(source), `and credits Bambu Studio for them: ${source}`);
  await page.locator('dialog#prepare-texture').screenshot({ path: join(out, 'prepare-mixing.png') });
  check(await page.isHidden('#tex-colours') && await page.isVisible('#tex-mixes') && (await page.$$('.tex-spool input')).length === 5, 'its own controls: the number of mixes and the five spools');

  // a recipe file of Bambu Studio's format, through Load recipes…
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#tex-mix-load')]);
  await chooser.setFiles(recipeFile);
  await page.waitForFunction(() => /10 mixes/.test(document.getElementById('tex-mix-source').textContent), null, { timeout: 15000 });
  await page.waitForFunction((ids) => {
    const chips = [...document.querySelectorAll('#tex-chips .tex-mix')].map((e) => e.dataset.mix);
    return chips.length > 0 && chips.every((id) => ids.includes(id)) && !/Choosing/.test(document.getElementById('tex-status').textContent);
  }, MIXES.map((m) => m[0]), { timeout: 30000 });
  const mixes = await page.$$eval('#tex-chips .tex-mix', (els) => els.map((e) => e.dataset.mix));
  check(['M70-Y30', 'C55-Y45', 'C75-M25', 'Y5-W95'].every((id) => mixes.includes(id)), `the loaded recipes are chosen from, one for each colour of the texture: ${mixes.join(', ')}`);
  check(await page.isVisible('#tex-mix-builtin'), 'with a way back to the built-in recipes');
  await page.click('#tex-paint');
  await page.waitForFunction(() => /painted in|was not painted|failed/i.test(document.getElementById('tex-custom-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
  const painted = await page.evaluate(() => ({ names: window.modelPainter.names, palette: window.modelPainter.palette.length, mixing: !!window.modelPainter.mixUsed && !!window.modelPainter.materialPlans.get(0)?.mixing, codes: window.modelPainter.paint.codes.size }));
  check(painted.mixing && painted.names.length === painted.palette && painted.names.every((n) => ID.test(n)) && painted.codes > 0, `the cube is painted in the mixes, each colour named for its recipe: ${JSON.stringify(painted)}`);
  check(/colour mix/.test(await page.textContent('#tex-custom-result')) && (await page.textContent('#tex-pick li[data-material="0"] .pick-state')) === 'Painted', `the Texture tab says so: ${await page.textContent('#tex-custom-result')}`);
  check(!(await page.isDisabled('#export-mixing')), 'Bambu mixing 3MF (P3C) can be saved');

  // saved as a P3C project
  await page.selectOption('#export-mix-layer', '0.16');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-mixing')]);
  const file = join(out, 'cube-mixing.3mf');
  await download.saveAs(file);
  const files = unzip(readFileSync(file));
  const settings = JSON.parse(files.get('Metadata/project_settings.config').toString());
  const xml = files.get('3D/3dmodel.model').toString();
  const n = 5 + new Set(painted.names.filter((x) => x.includes('-'))).size;
  check(settings.filament_colour.length === n && settings.filament_is_mixed.join('') === '00000' + '1'.repeat(n - 5)
    && settings.filament_mixed_components.slice(5).every((c) => /^[1-5](,[1-5]){1,2}$/.test(c))
    && settings.filament_mixed_sublayer_ratios.slice(5).every((r) => Math.abs(r.split(',').reduce((a, v) => a + Number(v), 0) - 1) < 1e-9),
  `the mixing 3MF has 5 spools then ${n - 5} mixed filaments: ${settings.filament_mixed_components.slice(5).join(' / ')}`);
  check(settings.print_settings_id === '0.16mm High Quality @BBL P3C' && settings.layer_height === '0.16' && settings.enable_mixed_color_sublayer === '1', `at the layer height chosen, mixed sublayers on: ${settings.print_settings_id}`);
  const codes = [...xml.matchAll(/paint_color="([0-9A-F]+)"/g)].map((m) => m[1]);
  check(codes.length === 12 && /BambuStudio:3mfVersion/.test(xml) && files.has('Metadata/model_settings.config'), `every triangle painted, as a Bambu Studio project: ${codes.length} codes`);
  check(/P3C mixing\.3mf: a Bambu Studio project for the P3C at 0\.16 mm/.test(await page.textContent('#export-info')), `the Save panel says what it is: ${await page.textContent('#export-info')}`);

  // a project keeps the mixes
  const before = await page.evaluate(() => JSON.stringify({ names: window.modelPainter.names, palette: window.modelPainter.palette, mixing: window.modelPainter.mixUsed, plan: window.modelPainter.materialPlans.get(0)?.mixing }));
  const bytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await open(['cube.ply']);
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'mixing.mpaint'); }, bytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  const after = await page.evaluate(() => JSON.stringify({ names: window.modelPainter.names, palette: window.modelPainter.palette, mixing: window.modelPainter.mixUsed, plan: window.modelPainter.materialPlans.get(0)?.mixing }));
  check(after === before && !(await page.isDisabled('#export-mixing')), `a project opened again keeps its mixes and their recipes${after === before ? '' : `: ${before} / ${after}`}`);
  // more mixes than a slicer's 16 colours come back too (they were cut to 16, and the P3C printed the rest as colour 1)
  const many = await page.evaluate(async () => {
    const mp = window.modelPainter;
    const ids = ['C100', 'M100', 'Y100', 'K100', 'W100', 'C50-W50', 'M50-W50', 'Y50-W50', 'C50-M50', 'C50-Y50', 'M50-Y50', 'K50-W50', 'C25-W75', 'M25-W75', 'Y25-W75', 'K25-W75', 'C75-W25', 'M75-W25', 'Y75-W25', 'K75-W25'];
    mp.usePalette(ids.map((_, i) => [(i * 37) % 255, (i * 91) % 255, (i * 53) % 255]), ids, null);
    for (let f = 0; f < mp.paint.count; f++) mp.paint.paintFaces([f], 8 + f);
    return Array.from(await mp.projectFile());
  });
  await open(['cube.ply']);
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'many.mpaint'); }, many);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  const reopened = await page.evaluate(() => ({ palette: window.modelPainter.palette.length, most: Math.max(...window.modelPainter.paint.faceMaterial) }));
  check(reopened.palette === 20 && reopened.most === 19 && !(await page.isDisabled('#export-mixing')), `a project with 20 mixes opens again with all 20: ${JSON.stringify(reopened)}`);
  await goTab(page, 'textures-advanced');
  await page.click('#prepare-texture');
  await page.waitForSelector('dialog#prepare-texture #tex-mode button.active');
  check(await page.getAttribute('#tex-mode button.active', 'data-mode') === 'mixing', 'and Prepare texture opens in Colour mixing');
  // back to the built-in recipes, for what follows
  await page.click('#tex-mix-builtin');
  await page.waitForFunction(() => /290 mixes/.test(document.getElementById('tex-mix-source').textContent));
  await page.click('#tex-cancel');
}
