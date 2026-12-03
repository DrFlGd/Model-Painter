import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paintModel, suggestPalette, type PaintInput } from '../src/core/texpaint.ts';
import { suggestMixes } from '../src/core/mixing/palette.ts';
import { builtInRecipes, DEFAULT_SPOOLS } from '../src/core/mixing/recipes.ts';
import { parseHex, type RGB } from '../src/core/colour.ts';
import { picture, twoSquares } from './helpers/texture.ts';
import {
  hexOf, keepEntry, planPalette, planNames, planTexture, sameMaterials, setEntryColour, suggestEntries, suggestSettings, withEntries,
  type MixPlan, type PlanJobs,
} from '../src/web/texture-plan.ts';

const RED: RGB = [200, 30, 30], BLUE: RGB = [30, 30, 200], GREEN: RGB = [30, 190, 40], YELLOW: RGB = [230, 210, 40];
const near = (a: RGB, b: RGB, tol = 10) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

const model = () => twoSquares(
  picture(64, 64, (u) => (u < 0.6 ? RED : BLUE)),
  picture(64, 64, (u) => (u < 0.3 ? GREEN : YELLOW)),
);

/** The jobs as the worker answers them, run here. */
const jobsFor = (input: PaintInput): PlanJobs => ({
  suggest: async (s, progress, only) => suggestPalette(input, s, progress, only),
  mixSuggest: async (s, recipes, o, progress, only) => suggestMixes(input, s, recipes, o, progress, only),
}) as PlanJobs;

const MIX: MixPlan = { count: 8, pure: false, spools: { ...DEFAULT_SPOOLS }, source: 'built in' };

test('the plan made without the dialog: the colours the dialog suggests first, all kept, ready to paint', async () => {
  const input = model();
  const jobs = jobsFor(input);
  const plan = await planTexture(jobs, { settings: { colours: 3, feature: 0.8 } });
  // what Prepare texture built from the suggestion before it used suggestEntries (the same function now)
  const sug = suggestPalette(input, suggestSettings({ colours: 3, feature: 0.8 }));
  assert.deepEqual(plan.entries, sug.palette.map((rgb, i) => ({ rgb, coverage: sug.coverage[i], keep: true, edited: null, picked: false })));
  assert.deepEqual(plan.entries, await suggestEntries(jobs, { colours: 3, feature: 0.8 }, null, null));
  // the settings: the palette given, as the dialog's Paint button hands it back
  assert.deepEqual(plan.settings.palette, sug.palette.map(hexOf));
  assert.equal(plan.settings.labs, null);
  assert.equal(plan.settings.feature, 0.8);
  assert.equal(plan.mixing, null);
  assert.equal(plan.only, null);
  // and it paints in exactly those colours
  const r = paintModel(input, plan.settings);
  assert.deepEqual(r.palette, sug.palette);
});

test('a colour mixing plan: the mixes the dialog suggests first, named for their recipes, their CIELAB to paint by', async () => {
  const input = model();
  const recipes = builtInRecipes().recipes;
  const plan = await planTexture(jobsFor(input), { settings: { vivid: 0.6 }, mixing: MIX, recipes });
  const sug = suggestMixes(input, suggestSettings({ vivid: 0.6 }), recipes, { count: 8, pure: false, spools: DEFAULT_SPOOLS, keep: [] });
  assert.deepEqual(plan.entries, sug.map((e) => ({ rgb: parseHex(e.hex), coverage: e.coverage, keep: true, edited: null, picked: e.picked, mix: e.id, lab: e.lab })));
  assert.deepEqual(planNames(plan.entries), sug.map((e) => e.id));
  assert.deepEqual(plan.settings.labs, sug.map((e) => e.lab));
  assert.deepEqual(plan.settings.palette, sug.map((e) => hexOf(parseHex(e.hex))));
  assert.deepEqual(plan.mixing, MIX);
  assert.notEqual(plan.mixing!.spools, MIX.spools, 'the spools are copied');
  await assert.rejects(planTexture(jobsFor(input), { mixing: MIX }), /No colour mixes/);
});

test('editing a plan: a colour changed, one left out, the settings made from what is left', async () => {
  const input = model();
  const plan = await planTexture(jobsFor(input), { settings: { colours: 4 } });
  assert.equal(plan.entries.length, 4);
  const changed = setEntryColour(plan.entries, 1, [1, 2, 3]);
  assert.deepEqual(changed[1].edited, [1, 2, 3]);
  assert.equal(plan.entries[1].edited, null, 'the plan itself is left as it was');
  const dropped = keepEntry(changed, 2, false);
  const next = withEntries(plan, dropped);
  assert.deepEqual(planPalette(next.entries), [plan.entries[0].rgb, [1, 2, 3], plan.entries[3].rgb]);
  assert.deepEqual(next.settings.palette, [hexOf(plan.entries[0].rgb), '#010203', hexOf(plan.entries[3].rgb)]);
  // a change taken back, and a colour left out kept again
  const back = keepEntry(setEntryColour(dropped, 1, null), 2, true);
  assert.deepEqual(withEntries(plan, back).settings.palette, plan.settings.palette);
  // a colour changed is kept, even one left out before
  assert.equal(setEntryColour(dropped, 2, [9, 9, 9])[2].keep, true);
  assert.throws(() => withEntries(plan, plan.entries.map((e) => ({ ...e, keep: false }))), /Keep at least one colour/);
  // a mix's colour is its recipe's
  const mixes = await planTexture(jobsFor(input), { mixing: MIX, recipes: builtInRecipes().recipes });
  assert.throws(() => setEntryColour(mixes.entries, 0, [1, 2, 3]), /colour mix/);
  const fewer = withEntries(mixes, keepEntry(mixes.entries, 0, false));
  assert.deepEqual(fewer.settings.labs, mixes.entries.slice(1).map((e) => e.lab));
  assert.deepEqual(planNames(fewer.entries), mixes.entries.slice(1).map((e) => e.mix));
});

test('a plan for one material: its colours alone, by its own surface, and marked as its', async () => {
  const input = model();
  const plan = await planTexture(jobsFor(input), { settings: { colours: 2 }, only: [1] });
  assert.deepEqual(plan.only, [1]);
  assert.equal(plan.entries.length, 2);
  assert.ok(near(plan.entries[0].rgb, YELLOW), `${plan.entries.map((e) => e.rgb)}`);
  assert.ok(near(plan.entries[1].rgb, GREEN));
  assert.ok(Math.abs(plan.entries[0].coverage - 0.7) < 0.03, `${plan.entries[0].coverage}`);
  assert.ok(!plan.entries.some((e) => near(e.rgb, RED) || near(e.rgb, BLUE)));
  // the whole model's has the other material's colours
  const all = await planTexture(jobsFor(input), { settings: { colours: 4 } });
  assert.ok(all.entries.some((e) => near(e.rgb, RED)));
  // mixes for one material: chosen from its colours alone
  const recipes = builtInRecipes().recipes;
  const mixes = await planTexture(jobsFor(input), { mixing: MIX, recipes, only: [0] });
  const want = suggestMixes(input, suggestSettings(), recipes, { count: 8, pure: false, spools: DEFAULT_SPOOLS, keep: [] }, undefined, [0]);
  assert.deepEqual(planNames(mixes.entries), want.map((e) => e.id));
  assert.notDeepEqual(want.map((e) => e.id), suggestMixes(input, suggestSettings(), recipes, { count: 8, pure: false, spools: DEFAULT_SPOOLS, keep: [] }).map((e) => e.id));
  assert.ok(sameMaterials([1, 0], [0, 1]) && sameMaterials(null, []) && !sameMaterials([0], null) && !sameMaterials([0], [1]));
});

test('painting one material paints its faces alone; the others are left colour 0, uncounted', () => {
  const input = model();
  const palette = ['#c81e1e', '#1e1ec8', '#1ebe28', '#e6d228'];
  const whole = paintModel(input, { palette, feature: 0.5 });
  const one = paintModel(input, { palette, feature: 0.5 }, null, undefined, [1]);
  assert.equal(one.unpainted, 0);
  assert.deepEqual(one.notes, []);
  for (const f of [0, 1]) { assert.equal(one.faceMaterial[f], 0); assert.equal(one.codes.has(f), false); }
  // the faces painted are painted as painting the whole model paints them
  for (const f of [2, 3]) { assert.equal(one.faceMaterial[f], whole.faceMaterial[f]); assert.equal(one.codes.get(f), whole.codes.get(f)); }
  assert.ok(one.codes.size > 0, 'the green and yellow border splits its triangles');
  // its coverage is of its own faces: no red or blue
  assert.equal(one.coverage[0] + one.coverage[1], 0);
  assert.ok(Math.abs(one.coverage[2] - 0.3) < 0.03, `${one.coverage}`);
  // with no palette given, the colours are chosen from it alone
  const chosen = paintModel(input, { colours: 2 }, null, undefined, [0]);
  assert.ok(chosen.palette.some((c) => near(c, RED)) && chosen.palette.some((c) => near(c, BLUE)));
  // a material with nothing to paint from
  input.sources.set(1, { kind: 'none' });
  assert.throws(() => paintModel(input, { colours: 2 }, null, undefined, [1]), /that material/);
  assert.throws(() => suggestPalette(input, { colours: 2 }, undefined, [1]), /that material/);
});
