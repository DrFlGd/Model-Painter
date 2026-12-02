import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deltaE2000, labOfRgb, rgbOfLab, type Lab } from '../src/core/mixing/cielab.ts';
import { builtInRecipes, parseRecipeId, parseRecipes, recipeId, sublayerRatios, DEFAULT_SPOOLS, MAX_SLOTS, type Recipe } from '../src/core/mixing/recipes.ts';
import { chooseMixes, mixPalette, suggestMixes, type Target } from '../src/core/mixing/palette.ts';
import { paintModel, type PaintInput, type Picture } from '../src/core/texpaint.ts';
import { parseHex, toHex, type RGB } from '../src/core/colour.ts';

test('CIEDE2000 matches Sharma\'s published pairs', () => {
  const pairs: [Lab, Lab, number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
    [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  ];
  for (const [p, q, want] of pairs) assert.ok(Math.abs(deltaE2000(...p, ...q) - want) < 1e-4, `${p} / ${q}: ${deltaE2000(...p, ...q)}`);
  assert.equal(deltaE2000(40, 10, 10, 40, 10, 10), 0);
});

test('CIELAB from sRGB and back', () => {
  const grey = labOfRgb([0x7a, 0x7e, 0x82]);
  // Bambu's K40-W60 shows as #7A7E82 for L 52.67, a −0.7, b −2.44
  assert.ok(Math.abs(grey[0] - 52.67) < 0.3 && Math.abs(grey[1] + 0.7) < 0.5 && Math.abs(grey[2] + 2.44) < 0.5, `${grey}`);
  for (const c of [[0, 0, 0], [255, 255, 255], [0, 144, 218], [226, 69, 133], [252, 227, 0]] as RGB[]) assert.deepEqual(rgbOfLab(labOfRgb(c)), c);
});

test('a recipe id says its spools and shares', () => {
  assert.deepEqual(parseRecipeId('C40-Y45-W15'), { roles: ['C', 'Y', 'W'], weights: [40, 45, 15] });
  assert.deepEqual(parseRecipeId('K40-W60'), { roles: ['K', 'W'], weights: [40, 60] });
  assert.deepEqual(parseRecipeId('M100'), { roles: ['M'], weights: [100] });
  for (const bad of ['', 'C40', 'C40-C60', 'X40-W60', 'C0-W100', 'Cyan', '#FF0000', 'C10-M10-Y10-K70']) assert.equal(parseRecipeId(bad), null, bad);
  assert.equal(recipeId(['C', 'Y', 'W'], [40, 45, 15]), 'C40-Y45-W15');
});

test('the built-in recipes: Bambu Studio\'s 290 measured CMYKW mixes', () => {
  const set = builtInRecipes();
  assert.equal(set.recipes.length, 290);
  assert.equal(new Set(set.recipes.map((r) => r.id)).size, 290);
  assert.deepEqual(set.spools, { C: '#0090DA', M: '#E24585', Y: '#FCE300', K: '#000000', W: '#FFFFFF' });
  const first = set.recipes[0];
  assert.deepEqual(first, { id: 'K40-W60', roles: ['K', 'W'], weights: [40, 60], hex: '#7A7E82', lab: [52.67, -0.7, -2.44] });
  for (const r of set.recipes) {
    assert.ok(r.roles.length === 2 || r.roles.length === 3, r.id);
    assert.equal(r.weights.reduce((a, b) => a + b, 0), 100, r.id);
    assert.match(r.hex, /^#[0-9A-F]{6}$/);
    // its colour is (to rounding) its CIELAB
    assert.ok(deltaE2000(...labOfRgb(parseHex(r.hex)), ...r.lab) < 3, `${r.id} ${r.hex} ${r.lab}`);
  }
  assert.ok(MAX_SLOTS === 69);
});

// a few entries in the shape of Bambu Studio's standard_color_recipes.json (made up, not Bambu's numbers)
const BAMBU_RAW = {
  _comment: 'test',
  entries: [
    { mode: 'CMYW', material: 'PLA Basic', components: [{ key: 'Cyan', rgb: '#0086D6' }, { key: 'Magenta', rgb: '#EC008C' }], ratios: [20, 80], measured_lab: [48, 33, -25], measured_rgb: '#965E9E', source: 'measured' },
    { mode: 'CMYKW', material: 'PLA Palette', components: [{ key: 'Black', rgb: '#101010' }, { key: 'White', rgb: '#FAFAFA' }], ratios: [30, 70], measured_lab: [60, 0, -1], measured_rgb: '#909295', source: 'measured' },
    { mode: 'CMYKW', material: 'PLA Palette', components: [{ key: 'Cyan', rgb: '#0090DA' }, { key: 'Yellow', rgb: '#FCE300' }, { key: 'White', rgb: '#FFFFFF' }], ratios: [40, 45, 15], measured_lab: [63, -35, 43], measured_rgb: '#70A848', source: 'measured' },
    { mode: 'CMYKW', material: 'PLA Palette', components: [{ key: 'Magenta', rgb: '#E24585' }, { key: 'Yellow', rgb: '#FCE300' }], ratios: [50, 50], measured_lab: [62, 40, 40], measured_rgb: '#E07050', source: 'interpolated' },
    { mode: 'CMYKW', material: 'PLA Palette', components: [{ key: 'Cyan', rgb: '#0090DA' }, { key: 'Black', rgb: '#101010' }], ratios: [50, 50], measured_lab: [30, -10, -20], measured_rgb: '#204060', source: 'measured' },
    { mode: 'RYBW', material: 'PLA Basic', components: [{ key: 'Red', rgb: '#C12E1F' }, { key: 'White', rgb: '#FFFFFF' }], ratios: [50, 50], measured_lab: [60, 40, 20], measured_rgb: '#E08080', source: 'measured' },
  ],
};

test('Bambu Studio\'s recipe file: its CMYKW mixes, with the spools they were measured with', () => {
  const set = parseRecipes(JSON.stringify(BAMBU_RAW));
  assert.deepEqual(set.recipes.map((r) => r.id), ['K30-W70', 'C40-Y45-W15', 'M50-Y50', 'C50-K50']);
  assert.deepEqual(set.recipes[1], { id: 'C40-Y45-W15', roles: ['C', 'Y', 'W'], weights: [40, 45, 15], hex: '#70A848', lab: [63, -35, 43] });
  assert.deepEqual(set.spools, { C: '#0090DA', M: '#E24585', Y: '#FCE300', K: '#101010', W: '#FAFAFA' });
  assert.throws(() => parseRecipes(JSON.stringify({ entries: [BAMBU_RAW.entries[0]] })), /no CMYKW/);
  assert.throws(() => parseRecipes('not json'), /not JSON/);
});

test('the P3C catalogue\'s format: in its coverage ranking, measured CIELAB first', () => {
  const kit = {
    name: 'Test catalogue',
    physical: { C: '#0090DA', M: '#E24585', Y: '#FCE300', K: '#000000', W: '#FFFFFF' },
    recipes: [
      { id: 'M30-Y70', roles: ['M', 'Y'], weights: [30, 70], preview_hex: '#DC833A', bambu_reference_lab: [63, 28.5, 52], coverage_rank: 2, p3c_measured_lab: { '0.16': null, '0.20': [62, 30, 50] } },
      { id: 'K40-W60', roles: ['K', 'W'], weights: [40, 60], preview_hex: '#7a7e82', bambu_reference_lab: [52.67, -0.7, -2.44], coverage_rank: 1, p3c_measured_lab: { '0.16': null, '0.20': null } },
      { id: 'bad', roles: ['Q', 'W'], weights: [40, 60], preview_hex: '#7a7e82', bambu_reference_lab: [52, 0, 0], coverage_rank: 3 },
      { id: 'K40-W60', roles: ['K', 'W'], weights: [40, 60], preview_hex: '#7a7e82', bambu_reference_lab: [52.67, -0.7, -2.44], coverage_rank: 4 },
    ],
  };
  const set = parseRecipes(JSON.stringify(kit));
  assert.equal(set.name, 'Test catalogue');
  assert.deepEqual(set.recipes.map((r) => r.id), ['K40-W60', 'M30-Y70']);
  assert.equal(set.recipes[0].hex, '#7A7E82');
  assert.deepEqual(set.recipes[1].lab, [62, 30, 50]);
  assert.deepEqual(set.spools, kit.physical);
  // a bare list of recipes, one with a colour and no CIELAB
  const list = parseRecipes(JSON.stringify([{ id: 'C50-W50', preview_hex: '#80C8EC' }]));
  assert.deepEqual(list.recipes[0].roles, ['C', 'W']);
  assert.ok(deltaE2000(...list.recipes[0].lab, ...labOfRgb([0x80, 0xc8, 0xec])) < 1e-6);
  assert.equal(list.spools, null);
});

test('sublayer shares are fractions to 4 places summing to exactly 1', () => {
  assert.deepEqual(sublayerRatios([40, 60]), [0.4, 0.6]);
  assert.deepEqual(sublayerRatios([1, 1, 1]), [0.3333, 0.3333, 0.3334]);
  assert.deepEqual(sublayerRatios([2, 1]).map((v) => v.toFixed(4)), ['0.6667', '0.3333']);
  assert.throws(() => sublayerRatios([1, 100000]), /too small/);
});

const lab = (L: number, a = 0, b = 0): Lab => [L, a, b];

test('choosing mixes: greedy, then swaps while they help', () => {
  // two dark and light colours: greedy takes the middle grey first (nearest both), the swap gives each its own
  const targets: Target[] = [{ lab: lab(20), weight: 1 }, { lab: lab(80), weight: 1 }];
  const got = chooseMixes(targets, [lab(20), lab(50), lab(80)], 2);
  assert.deepEqual(got.sort(), [0, 2]);
  // no more than help: three candidates asked for, two colours to match
  assert.equal(chooseMixes(targets, [lab(20), lab(50), lab(80)], 3).length, 2);
  // a forced candidate stays, whatever it costs
  const forced = chooseMixes(targets, [lab(20), lab(50), lab(80)], 2, [1]);
  assert.ok(forced.includes(1) && forced.length === 2, `${forced}`);
  // weight counts: one colour heavy, the budget one: the heavy one's match
  const heavy = chooseMixes([{ lab: lab(30, 20, 0), weight: 10 }, { lab: lab(70, -20, 0), weight: 1 }], [lab(30, 20, 0), lab(70, -20, 0)], 1);
  assert.deepEqual(heavy, [0]);
});

const RECIPES: Recipe[] = [
  { id: 'K40-W60', roles: ['K', 'W'], weights: [40, 60], hex: '#7A7E82', lab: [52.67, -0.7, -2.44] },
  { id: 'C80-Y20', roles: ['C', 'Y'], weights: [80, 20], hex: '#009179', lab: [53.41, -40.59, 3.14] },
  { id: 'M70-Y15-W15', roles: ['M', 'Y', 'W'], weights: [70, 15, 15], hex: '#CD4565', lab: [49.8, 56.02, 11.67] },
  { id: 'Y85-W15', roles: ['Y', 'W'], weights: [85, 15], hex: '#F4D200', lab: [84.52, -4, 87.67] },
  { id: 'C85-W15', roles: ['C', 'W'], weights: [85, 15], hex: '#0093C5', lab: [55.9, -19.86, -36.84] },
];

test('a mixing palette: picked colours bring their mix in, spools on their own when allowed, coverage over the surface', () => {
  const targets: Target[] = [{ lab: labOfRgb([0, 0x91, 0x79]), weight: 3 }, { lab: labOfRgb([0xf4, 0xd2, 0]), weight: 1 }, { lab: labOfRgb([0, 0, 0]), weight: 1 }];
  const area = [0.6, 0.2, 0.2];
  const opts = { count: 8, pure: false, spools: DEFAULT_SPOOLS, keep: [] as string[] };
  const plain = mixPalette(targets, area, RECIPES, opts);
  assert.equal(plain[0].id, 'C80-Y20');
  assert.ok(Math.abs(plain.reduce((a, e) => a + e.coverage, 0) - 1) < 1e-9);
  assert.ok(!plain.some((e) => e.id === 'K100'));
  // the spools too: black is printed as black
  const pure = mixPalette(targets, area, RECIPES, { ...opts, pure: true });
  assert.ok(pure.some((e) => e.id === 'K100' && e.hex === '#000000'), pure.map((e) => e.id).join());
  // a magenta picked: its nearest mix is in, and marked
  const kept = mixPalette(targets, area, RECIPES, { ...opts, keep: ['#cc4466'] });
  const m = kept.find((e) => e.id === 'M70-Y15-W15');
  assert.ok(m && m.picked, kept.map((e) => e.id).join());
});

/** A flat 10 mm square of two triangles with UVs over all of a texture. */
function square(pic: Picture): PaintInput {
  return {
    mesh: { positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]) },
    uvs: Float32Array.from([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]),
    faceMaterial: [0, 0],
    sources: new Map([[0, { kind: 'texture' as const, picture: pic }]]),
  };
}

test('a texture painted in the mixes nearest its colours', () => {
  // three bands in three of Bambu's mix colours
  const bands: RGB[] = [parseHex('#009179'), parseHex('#CD4565'), parseHex('#F4D200')];
  const w = 96, h = 96, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = bands[Math.min(2, Math.floor((x / w) * 3))]; data.set([...c, 255], (y * w + x) * 4); }
  const input = square({ width: w, height: h, data });
  const set = builtInRecipes();
  const mixes = suggestMixes(input, { vivid: 0.6 }, set.recipes, { count: 8, pure: false, spools: DEFAULT_SPOOLS, keep: [] });
  const ids = mixes.map((e) => e.id);
  for (const id of ['C80-Y20', 'M70-Y15-W15']) assert.ok(ids.includes(id), `${id} in ${ids}`);
  // each band has a mix within a just-noticeable difference or so (the yellow has two mixes about as close)
  for (const c of bands) assert.ok(mixes.some((e) => deltaE2000(...labOfRgb(c), ...e.lab) < 3), `${toHex(c)} in ${ids}`);
  // one mix a colour: no more than the three bands need
  assert.equal(mixes.length, 3);
  // painted with them: CIELAB matching, the palette as given
  const r = paintModel(input, { palette: mixes.map((e) => e.hex), labs: mixes.map((e) => e.lab), feature: 0.5 });
  assert.equal(r.palette.length, mixes.length);
  const used = new Set<number>();
  r.coverage.forEach((c, i) => { if (c > 0.01) used.add(i); });
  assert.equal(used.size, 3);
});

test('a palette of more than 16 mixes paints with all of them', () => {
  const set = builtInRecipes().recipes.slice(0, 40);
  const w = 40, h = 8, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...parseHex(set[x].hex), 255], (y * w + x) * 4);
  const r = paintModel(square({ width: w, height: h, data }), { palette: set.map((e) => e.hex), labs: set.map((e) => e.lab), smoothing: 0, speck: 0, feature: 0.05, maxDepth: 16 });
  assert.equal(r.palette.length, 40);
  const used = r.coverage.filter((c) => c > 0).length;
  assert.ok(used >= 36, `${used} of 40 used`);
});
