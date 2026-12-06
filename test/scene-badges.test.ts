import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneBadges, sceneNumbers, sizeText, type SceneFacts } from '../src/web/scene-badges.ts';
import { bedFromId } from '../src/core/beds.ts';
import { edgeIndex } from '../src/web/display-math.ts';

const facts = (more: Partial<SceneFacts> = {}): SceneFacts => ({
  size: [40, 40, 40], triangles: 8590, materials: 5, parts: 8, closed: { open: 0, overused: 0 }, edited: false, bed: bedFromId('bambu-a1-mini'), walls: null, ...more,
});
const said = (f: SceneFacts) => sceneBadges(f).map((b) => `${b.tone}:${b.text}${b.go ? `>${b.go}` : ''}`);

test('the numbers: size in mm, triangles, materials and parts', () => {
  assert.deepEqual(sceneNumbers(facts({ size: [170.44, 163.06, 108.5] })), [['Size', '170.4 × 163.1 × 108.5 mm'], ['Triangles', '8,590'], ['Materials', '5'], ['Parts', '8']]);
  assert.equal(sizeText([1, 2, 3]), '1.0 × 2.0 × 3.0 mm');
});

test('a closed model that fits: watertight and fits the bed, nothing to fix', () => {
  assert.deepEqual(said(facts()), ['ok:Watertight', "ok:Fits the printer's bed"]);
});

test('open or overused edges: not watertight yet, a button to Make watertight', () => {
  const b = sceneBadges(facts({ closed: { open: 4, overused: 2 } }))[0];
  assert.equal(b.text, 'Not watertight yet');
  assert.equal(b.tone, 'warn');
  assert.equal(b.go, 'watertight');
  assert.match(b.title, /^4 open edges and 2 edges where more than two triangles meet/);
  assert.match(sceneBadges(facts({ closed: { open: 1, overused: 0 } }))[0].title, /^1 open edge:/);
});

test('the edited model says it was made watertight; an unknown check says nothing', () => {
  assert.equal(sceneBadges(facts({ edited: true }))[0].title, 'Make watertight joined the model into a closed solid.');
  assert.deepEqual(said(facts({ closed: null })), ["ok:Fits the printer's bed"]);
});

test('too big for the bed, across or in height: a button to Cut; no bed, no badge', () => {
  assert.deepEqual(said(facts({ size: [200, 40, 40] })), ['ok:Watertight', 'err:Too big for the bed>cut']);
  const tall = sceneBadges(facts({ size: [40, 40, 200] }))[1];
  assert.match(tall.title, /200 mm tall, the printer 180/);
  // turned a quarter round it fits
  assert.match(sceneBadges(facts({ bed: { id: 'x', name: 'Long', size: [300, 100], height: 100 }, size: [50, 250, 20] }))[1].title, /turned a quarter round/);
  assert.deepEqual(said(facts({ bed: null })), ['ok:Watertight']);
});

test('the thin-wall check, once run: thinner than the nozzle, under two lines, or thick enough', () => {
  assert.deepEqual(said(facts({ walls: { red: 14, amber: 3, nozzle: 0.4 } })).at(-1), 'warn:14 triangles thinner than the nozzle>walls');
  assert.deepEqual(said(facts({ walls: { red: 0, amber: 1, nozzle: 0.4 } })).at(-1), 'warn:1 triangle under two lines>walls');
  assert.deepEqual(said(facts({ walls: { red: 0, amber: 0, nozzle: 0.4 } })).at(-1), 'ok:Walls thick enough');
});

test('the wireframe: three edges a triangle', () => {
  assert.deepEqual(Array.from(edgeIndex([0, 1, 2, 2, 1, 3])), [0, 1, 1, 2, 2, 0, 2, 1, 1, 3, 3, 2]);
});
