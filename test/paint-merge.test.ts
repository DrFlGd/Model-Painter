import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paintModel } from '../src/core/texpaint.ts';
import { materialFaces, mergedFaces, mergePaint, mergePalettes, PaintMergeError, type PaintLayer } from '../src/core/paint-merge.ts';
import { CodeWriter, walkCode } from '../src/core/paint-tree.ts';
import { PaintModel } from '../src/core/paint-model.ts';
import { parseHex, type RGB } from '../src/core/colour.ts';
import { picture, twoSquares } from './helpers/texture.ts';

const RED: RGB = [200, 30, 30], BLUE: RGB = [30, 30, 200], GREEN: RGB = [30, 190, 40], YELLOW: RGB = [230, 210, 40], WHITE: RGB = [240, 240, 240];

/** Every leaf of a face as [its corners, its colour], or the whole face's colour: the paint as it looks. */
function looks(layer: { faceMaterial: ArrayLike<number>; codes: Map<number, string>; palette: RGB[] }, f: number): string[] {
  const code = layer.codes.get(f);
  if (!code) return [`whole ${layer.palette[layer.faceMaterial[f]]}`];
  const out: string[] = [];
  walkCode(code, (w, s) => out.push(`${Array.from(w, (v) => v.toFixed(6)).join(',')} ${layer.palette[Math.max(0, s - 1)]}`));
  return out;
}

/** A model, painted whole in red, blue and white; and material 1 painted on its own in green, yellow and blue. */
function setup() {
  const input = twoSquares(
    picture(64, 64, (u, v) => (u < 0.6 ? RED : v < 0.5 ? BLUE : WHITE)),
    picture(64, 64, (u) => (u < 0.3 ? GREEN : u < 0.7 ? YELLOW : BLUE)),
  );
  // the whole model in red, blue and white: material 1's green and yellow come out in those
  const whole = paintModel(input, { palette: [RED, BLUE, WHITE].map((c) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('')), feature: 0.5 });
  const base: PaintLayer = { faceMaterial: whole.faceMaterial, codes: whole.codes, palette: whole.palette, names: ['Red PLA', '', ''] };
  const one = paintModel(input, { palette: ['#1ebe28', '#e6d228', '#1e1ec8'], feature: 0.5 }, null, undefined, [1]);
  const part: PaintLayer = { faceMaterial: one.faceMaterial, codes: one.codes, palette: one.palette };
  return { input, base, part, chosen: materialFaces(input.faceMaterial, [1]) };
}

test('merging one material\'s paint: its faces take it, the others keep theirs bit for bit', () => {
  const { base, part, chosen } = setup();
  assert.deepEqual(Array.from(chosen), [0, 0, 1, 1]);
  assert.ok(base.codes.has(0) || base.codes.has(1), 'the paint kept has codes to keep');
  assert.ok(part.codes.has(2) && part.codes.has(3), 'the new paint has codes to rewrite');
  const m = mergePaint(base, part, chosen);
  // the palette: the model's in their places with their names, blue shared, green and yellow after
  assert.deepEqual(m.palette, [RED, BLUE, WHITE, GREEN, YELLOW]);
  assert.deepEqual(m.names, ['Red PLA', '', '', '', '']);
  assert.deepEqual(m.map, [3, 4, 1]);
  assert.deepEqual(m.reused, [2]);
  assert.deepEqual(m.added, [0, 1]);
  assert.deepEqual(m.squeezed, []);
  assert.deepEqual(m.notes, []);
  assert.equal(m.faces, 2);
  assert.equal(m.mixing, false);
  // material 0's faces: colour and code exactly as they were
  for (const f of [0, 1]) {
    assert.equal(m.faceMaterial[f], base.faceMaterial[f]);
    assert.equal(m.codes.get(f), base.codes.get(f));
  }
  // material 1's: every leaf the colour it was in the new paint, in the same place
  for (const f of [2, 3]) {
    assert.deepEqual(looks(m, f), looks(part, f));
    assert.notEqual(m.codes.get(f), part.codes.get(f), 'the code is rewritten for the merged palette');
    assert.notDeepEqual(looks(m, f), looks(base, f));
  }
  // a whole face's colour is mapped too
  const whole: PaintLayer = { faceMaterial: Uint8Array.from([0, 0, 1, 0]), codes: new Map(), palette: [GREEN, BLUE] };
  const w = mergePaint(base, whole, chosen);
  assert.equal(w.faceMaterial[2], 1, 'blue is the model\'s colour 2');
  assert.equal(w.faceMaterial[3], 3, 'green comes after the model\'s colours');
  assert.equal(w.codes.has(2) || w.codes.has(3), false);
});

test('a model with no paint yet takes the new paint, the other faces its first colour', () => {
  const { part, chosen } = setup();
  const m = mergePaint(null, part, chosen);
  assert.deepEqual(m.palette, part.palette);
  assert.deepEqual(m.map, [0, 1, 2]);
  assert.deepEqual(Array.from(m.faceMaterial.subarray(0, 2)), [0, 0]);
  for (const f of [2, 3]) { assert.equal(m.codes.get(f), part.codes.get(f)); assert.equal(m.faceMaterial[f], part.faceMaterial[f]); }
  assert.equal(m.codes.size, part.codes.size);
});

/** Four faces: face 0 and 1 whole, faces 2 and 3 split in two (states a and b). */
function split(a: number, b: number): string {
  const w = new CodeWriter();
  w.split(1, 0);
  w.leaf(b); w.leaf(a);
  return w.toString();
}

test('past 16 colours a new colour takes the nearest already there, and the merge says so', () => {
  // fifteen greys and a red on the model
  const palette: RGB[] = Array.from({ length: 15 }, (_, i) => [i * 17, i * 17, i * 17] as RGB);
  palette.push([250, 0, 0]);
  const base: PaintLayer = { faceMaterial: Uint8Array.from([3, 15, 0, 0]), codes: new Map([[1, split(16, 1)]]), palette };
  // new: a near red, a near grey and a near black; on face 2 the near red beside the near black, on face 3 the near red beside red itself
  const part: PaintLayer = {
    faceMaterial: Uint8Array.from([0, 0, 0, 0]),
    codes: new Map([[2, split(1, 3)], [3, split(1, 4)]]),
    palette: [[240, 10, 10], [100, 101, 100], [0, 0, 1], [250, 0, 0]],
  };
  const m = mergePaint(base, part, [0, 0, 1, 1]);
  assert.equal(m.palette.length, 16, 'no room: the palette stays at 16');
  assert.deepEqual(m.map, [15, 6, 0, 15]);
  assert.deepEqual(m.reused, [3]);
  assert.deepEqual(m.added, []);
  assert.deepEqual(m.squeezed, [{ from: 0, into: 15 }, { from: 1, into: 6 }, { from: 2, into: 0 }]);
  assert.equal(m.notes.length, 1);
  assert.match(m.notes[0], /3 colours did not fit in the 16 colours a slicer holds/);
  assert.match(m.notes[0], /#F00A0A took colour 16 \(#FA0000\)/);
  // face 2: two colours still, rewritten; face 3: both halves red now, so red whole
  assert.equal(m.codes.get(2), split(16, 1));
  assert.equal(m.codes.has(3), false);
  assert.equal(m.faceMaterial[3], 15);
  // face 1 kept exactly
  assert.equal(m.codes.get(1), base.codes.get(1));
  assert.equal(m.faceMaterial[1], 15);
  // with one place free, the first new colour takes it and the rest the nearest
  const roomy = mergePaint({ ...base, palette: palette.slice(0, 15) }, part, [0, 0, 1, 1]);
  assert.deepEqual(roomy.added, [0]);
  assert.deepEqual(roomy.map.slice(0, 2), [15, 6]);
  assert.deepEqual(roomy.palette[15], [240, 10, 10]);
  // a smaller limit asked for
  assert.equal(mergePalettes({ palette: [] }, part, { limit: 2 }).palette.length, 2);
});

test('colour mixes merge by recipe, within the 64 mixes; plain colours and mixes do not merge', () => {
  const hex = (h: string) => parseHex(h);
  const base = { palette: [hex('#00A0E0'), hex('#009179')], names: ['C100', 'C80-Y20'] };
  const part = { palette: [hex('#009179'), hex('#00957C'), hex('#FFFFFF')], names: ['C80-Y20', 'C75-Y20-W5', 'W100'] };
  const m = mergePalettes(base, part);
  assert.equal(m.mixing, true);
  assert.equal(m.limit, 64);
  assert.deepEqual(m.names, ['C100', 'C80-Y20', 'C75-Y20-W5', 'W100']);
  assert.deepEqual(m.map, [1, 2, 3]);
  // past the limit of mixes a mix takes the nearest (CIEDE2000); a spool always fits
  const tight = mergePalettes(base, part, { limit: 1 });
  assert.deepEqual(tight.names, ['C100', 'C80-Y20', 'W100']);
  assert.deepEqual(tight.map, [1, 1, 2]);
  assert.deepEqual(tight.squeezed, [{ from: 1, into: 1 }]);
  // one mix with the same colour as another but another recipe is a mix of its own
  const twin = mergePalettes(base, { palette: [hex('#009179')], names: ['C75-Y25'] });
  assert.deepEqual(twin.map, [2]);
  // a plain palette and a mixing one
  assert.throws(() => mergePalettes({ palette: [RED, BLUE], names: [] }, part), (e: unknown) => e instanceof PaintMergeError && /plain colours and this texture in colour mixes/.test(e.message));
  assert.throws(() => mergePalettes(base, { palette: [RED] }), (e: unknown) => e instanceof PaintMergeError && /colour mixes and this texture in plain colours/.test(e.message));
  // a model with no colours yet takes either
  assert.deepEqual(mergePalettes({ palette: [] }, part).names, part.names);
  // paint in mixes: the codes rewritten as for plain colours
  const layer: PaintLayer = { faceMaterial: Uint8Array.from([0, 1]), codes: new Map([[0, split(1, 2)]]), ...base };
  const next: PaintLayer = { faceMaterial: Uint8Array.from([0, 0]), codes: new Map([[1, split(2, 3)]]), ...part };
  const p = mergePaint(layer, next, [0, 1]);
  assert.equal(p.codes.get(0), layer.codes.get(0));
  assert.equal(p.codes.get(1), split(3, 4));
  assert.deepEqual(looks(p, 1), looks(next, 1));
});

test('merged paint put on the model is one step of undo, its colours with it', () => {
  const { input, base, part, chosen } = setup();
  const model = new PaintModel(input.mesh);
  model.usePalette(base.palette, base.names);
  model.restore(base.faceMaterial, base.codes);
  const m = mergePaint({ faceMaterial: model.faceMaterial, codes: model.codes, palette: model.palette.colours, names: model.palette.names }, part, chosen);
  // as the app paints from the textures: the paint, then its colours, in the same step
  model.restore(m.faceMaterial, m.codes, true);
  model.usePalette(m.palette, m.names, true);
  assert.deepEqual(model.palette.colours, m.palette);
  for (const f of [2, 3]) assert.deepEqual(looks({ faceMaterial: model.faceMaterial, codes: model.codes, palette: model.palette.colours }, f), looks(part, f));
  assert.ok(model.undo());
  assert.deepEqual(model.palette.colours, base.palette);
  assert.deepEqual(Array.from(model.faceMaterial), Array.from(base.faceMaterial));
  assert.deepEqual([...model.codes], [...base.codes]);
  assert.equal(model.canUndo, false);
});

test('or only the chosen faces written, as painting from photos does: the same paint, one step', () => {
  const { input, base, part, chosen } = setup();
  const model = new PaintModel(input.mesh);
  model.usePalette(base.palette, base.names);
  model.restore(base.faceMaterial, base.codes);
  const m = mergePaint({ faceMaterial: model.faceMaterial, codes: model.codes, palette: model.palette.colours, names: model.palette.names }, part, chosen);
  model.snapshot('Paint from textures');
  assert.equal(model.writeFaces(mergedFaces(m, chosen)), 2);
  model.usePalette(m.palette, m.names, true);
  assert.deepEqual(Array.from(model.faceMaterial), Array.from(m.faceMaterial));
  assert.deepEqual([...model.codes].sort(), [...m.codes].sort());
  assert.ok(model.undo());
  assert.deepEqual(model.palette.colours, base.palette);
  assert.deepEqual([...model.codes].sort(), [...base.codes].sort());
  assert.equal(model.canUndo, false);
});
