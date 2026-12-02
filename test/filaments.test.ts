import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanFilament, deltaE, filamentFromPreset, filamentLabel, filterCatalogue, materialFamily, mergeFilaments, nearest, readCatalogue,
  readFilaments, shoppingCsv, shoppingList, shoppingText, snapPalette, writeFilaments, type Filament, type PackedCatalogue,
} from '../src/core/filaments.ts';
import { remapTo, samplesFromPalette, samplesFromPixels, suggestPalettes, paletteError } from '../src/core/palette-suggest.ts';
import type { RGB } from '../src/core/colour.ts';

const mine: Filament[] = [
  cleanFilament({ brand: 'Bambu Lab', material: 'PLA', name: 'Jade White', hex: '#FFFFFF' })!,
  cleanFilament({ brand: 'Bambu Lab', material: 'PLA', name: 'Black', hex: '#000000' })!,
  cleanFilament({ brand: 'Polymaker', material: 'PLA', name: 'Red', hex: '#C12E1F', price: 22, weight: 800 })!,
];
const catalogue = readCatalogue(JSON.parse(readFileSync(new URL('../public/filament-catalogue.json', import.meta.url), 'utf8')) as PackedCatalogue);

test('colour difference is in Oklab, ×100', () => {
  assert.equal(deltaE('#FFFFFF', '#FFFFFF'), 0);
  assert.ok(deltaE([255, 255, 255], [0, 0, 0]) > 99 && deltaE([255, 255, 255], [0, 0, 0]) < 101);
  assert.ok(deltaE('#C12E1F', '#C42F20') < 2, 'nearly the same red');
  const [m] = nearest([250, 250, 250], mine, 1);
  assert.equal(m.item.name, 'Jade White');
});

test('my filaments are kept as a file and read back, bad ones left out, the same one not added twice', () => {
  const text = writeFilaments(mine);
  const back = readFilaments(text);
  assert.deepEqual(back, mine);
  assert.equal(back[2].price, 22);
  assert.deepEqual(readFilaments('{"filaments":[{"hex":"nope"},{"hex":"#00ff00","name":"Green"}]}').map((f) => f.hex), ['#00FF00']);
  assert.deepEqual(readFilaments('not json'), []);
  const { list, added } = mergeFilaments(mine, [{ ...mine[0], id: 'other' }, cleanFilament({ brand: 'Elegoo', material: 'PETG', name: 'Blue', hex: '#1144AA' })!]);
  assert.equal(added, 1);
  assert.equal(list.length, 4);
});

test('the catalogue is bundled, credited and has many brands', () => {
  assert.equal(catalogue.source, 'SpoolmanDB');
  assert.match(catalogue.licence, /MIT/);
  assert.ok(catalogue.brands.length > 50, `${catalogue.brands.length} brands`);
  assert.ok(catalogue.entries.length > 3000, `${catalogue.entries.length} filaments`);
  assert.ok(catalogue.brands.includes('Bambu Lab') && catalogue.brands.includes('Polymaker'));
  for (const e of catalogue.entries.slice(0, 200)) assert.match(e.hex, /^#[0-9A-F]{6}$/);
  assert.equal(materialFamily('PLA+'), 'PLA');
  assert.equal(materialFamily('PETG-CF'), 'PETG');
  assert.equal(materialFamily('TPU-95A'), 'TPU');
  assert.equal(materialFamily('PA6-CF'), 'PA');
  const petg = filterCatalogue(catalogue.entries, { families: ['PETG'], brands: ['Bambu Lab'] });
  assert.ok(petg.length > 5 && petg.every((e) => e.brand === 'Bambu Lab' && materialFamily(e.material) === 'PETG'));
});

test('the palette snaps to the nearest owned filament, taking its colour and name', () => {
  const palette: RGB[] = [[240, 240, 240], [8, 8, 8], [40, 200, 60]];
  const s = snapPalette(palette, ['', '', 'Leaf'], mine, 15);
  assert.deepEqual(s.colours[0], [255, 255, 255]);
  assert.equal(s.names[0], 'Bambu Lab PLA Jade White');
  assert.deepEqual(s.colours[1], [0, 0, 0]);
  // nothing owned is near green: it keeps its own colour and name
  assert.deepEqual(s.colours[2], [40, 200, 60]);
  assert.equal(s.names[2], 'Leaf');
  assert.equal(s.snaps[2].match, null);
  assert.equal(filamentLabel({ brand: 'Bambu Lab', material: 'PLA', name: 'Matte PLA Ivory' }), 'Bambu Lab Matte PLA Ivory');
});

test('the shopping list has the best catalogue filaments for colours none of mine are close to, filtered, and exports', () => {
  const palette: RGB[] = [[255, 255, 255], [40, 200, 60], [20, 60, 200]];
  const rows = shoppingList(palette, mine, catalogue.entries, { perColour: 3, families: ['PLA'] });
  assert.deepEqual(rows.map((r) => r.colour), [1, 2], 'white is owned');
  for (const r of rows) {
    assert.equal(r.buy.length, 3);
    assert.ok(r.buy[0].dE <= r.buy[1].dE && r.buy[1].dE <= r.buy[2].dE);
    assert.ok(r.buy.every((m) => materialFamily(m.item.material) === 'PLA'));
    assert.ok(r.buy[0].dE < 10, `a close green or blue: ${r.buy[0].dE}`);
  }
  const only = shoppingList(palette, mine, catalogue.entries, { brands: ['Polymaker'] }, [2]);
  assert.deepEqual(only.map((r) => r.colour), [2]);
  assert.ok(only[0].buy.every((m) => m.item.brand === 'Polymaker'));
  const csv = shoppingCsv(rows);
  assert.match(csv.split('\n')[0], /^Colour,Colour hex,Choice,Brand,Material,Name/);
  assert.equal(csv.trim().split('\n').length, 1 + 6);
  assert.match(shoppingText(rows), /Colour 2 \(#28C83C\)/);
  assert.match(shoppingText([]), /Nothing to buy/);
});

test('filaments come in from Bambu Studio and OrcaSlicer user presets', () => {
  const bambu = JSON.stringify({ filament_settings_id: ['Bambu PLA Basic @BBL X1C - Copy'], filament_colour: ['#FF6A13'], filament_type: ['PLA'], filament_vendor: ['Bambu Lab'], filament_cost: ['24.99'], from: 'User', inherits: 'Bambu PLA Basic @BBL X1C', name: 'Bambu PLA Basic @BBL X1C - Copy', version: '1.9.0.2' });
  const f = filamentFromPreset(bambu, 'Bambu PLA Basic @BBL X1C - Copy.json', 'bambu')!;
  assert.equal(f.brand, 'Bambu Lab');
  assert.equal(f.material, 'PLA');
  assert.equal(f.name, 'PLA Basic');
  assert.equal(f.hex, '#FF6A13');
  assert.equal(f.price, 24.99);
  assert.equal(f.from, 'bambu');
  // Orca keeps only what changed: the brand and material come from the preset it inherits
  const orca = JSON.stringify({ inherits: 'Polymaker PETG @System', name: 'My Polymaker PETG Blue', from: 'User', default_filament_colour: ['#2050C0'] });
  const g = filamentFromPreset(orca, 'My Polymaker PETG Blue.json', 'orca')!;
  assert.equal(g.brand, 'Polymaker');
  assert.equal(g.material, 'PETG');
  assert.equal(g.hex, '#2050C0');
  // no colour: from its name, or grey to be set
  const named = filamentFromPreset(JSON.stringify({ name: 'Generic PLA Red', filament_type: ['PLA'] }), 'x.json', 'orca')!;
  assert.equal(named.hex, '#C12E1F');
  assert.match(named.notes!, /from its name/);
  assert.equal(filamentFromPreset('{"printer_model":"X1"}', 'machine.json', 'bambu'), null);
  assert.equal(filamentFromPreset('nope', 'x.json', 'bambu'), null);
});

test('palettes are suggested from the colours a model shows, and the paint maps onto them', () => {
  // a texture: mostly skin, some dark hair, a red shirt, a little blue and two near-whites
  const px: number[] = [];
  const add = (c: RGB, n: number) => { for (let i = 0; i < n; i++) px.push(c[0], c[1], c[2], 255); };
  add([230, 190, 160], 500); add([60, 40, 30], 300); add([200, 30, 40], 250); add([30, 60, 200], 60); add([250, 250, 250], 40); add([235, 235, 240], 30);
  add([0, 0, 0], 0);
  const samples = samplesFromPixels(px);
  const options = suggestPalettes(samples, mine, catalogue.entries, { min: 4, max: 8 });
  assert.deepEqual(options.map((o) => o.key), ['true', 'contrast', 'owned']);
  const truthful = options[0];
  assert.ok(truthful.colours.length >= 4 && truthful.colours.length <= 8, `${truthful.colours.length} colours`);
  assert.ok(truthful.error < 3, `close to the texture: ${truthful.error}`);
  assert.ok(deltaE(truthful.colours[0], [230, 190, 160]) < 3, 'the commonest colour comes first');
  const owned = options[2];
  assert.equal(owned.colours.length, 3, 'only as many as I own');
  assert.ok(owned.names.every((n) => n.startsWith('Bambu Lab') || n.startsWith('Polymaker')));
  assert.ok(paletteError(samples, owned.colours) >= truthful.error);
  // from painted areas
  const fromPaint = suggestPalettes(samplesFromPalette([[255, 0, 0], [0, 0, 255], [0, 255, 0], [255, 255, 0], [0, 0, 0]], [10, 5, 3, 1, 0]), [], [], { count: 4 });
  assert.equal(fromPaint.length, 2, 'no owned option without filaments');
  assert.equal(fromPaint[0].colours.length, 4);
  // the old palette's colours go to the nearest new one
  assert.deepEqual(remapTo([[250, 0, 0], [0, 0, 250], [10, 10, 10]], [[0, 0, 0], [255, 0, 0], [0, 0, 255]]), [1, 2, 0]);
});
