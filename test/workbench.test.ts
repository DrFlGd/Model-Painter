import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenByClass, nextIndex } from '../src/web/menu-nav.ts';
import { LINES, RAIL_LINE, SHORT, paintSections, pickTool, railLines } from '../src/web/rail.ts';
import { upgradeInputs } from '../src/web/inputs.ts';
import { countParts, sizeOf, statsText } from '../src/web/statusbar.ts';

test('menus: arrows skip disabled items and go round; Home and End take the first and last that can', () => {
  const on = [false, true, true, false, true, false];
  assert.equal(nextIndex(on, 1, 'ArrowDown'), 2);
  assert.equal(nextIndex(on, 2, 'ArrowDown'), 4, 'over a disabled one');
  assert.equal(nextIndex(on, 4, 'ArrowDown'), 1, 'from the last round to the first');
  assert.equal(nextIndex(on, 1, 'ArrowUp'), 4, 'from the first round to the last');
  assert.equal(nextIndex(on, -1, 'ArrowDown'), 1, 'nothing focused yet: the first');
  assert.equal(nextIndex(on, -1, 'ArrowUp'), 4, 'nothing focused yet: the last');
  assert.equal(nextIndex(on, 2, 'Home'), 1);
  assert.equal(nextIndex(on, 2, 'End'), 4);
  assert.equal(nextIndex(on, 2, 'x'), 2, 'any other key stays');
  assert.equal(nextIndex([false, false], 0, 'ArrowDown'), -1, 'none can take the focus');
  assert.equal(nextIndex([true], 0, 'ArrowDown'), 0, 'one alone stays');
});

/** A stand-in for an element: its classes, attributes and parent. */
function el(classes: string[], attrs: Record<string, string> = {}, parent: Element | null = null): Element {
  return {
    classList: { contains: (c: string) => classes.includes(c) },
    hasAttribute: (a: string) => a in attrs,
    getAttribute: (a: string) => attrs[a] ?? null,
    parentElement: parent,
  } as unknown as Element;
}

test('menus: a button hidden by its own or a parent\'s class is hidden; a tab not shown is not', () => {
  const page = el([]);
  assert.equal(hiddenByClass(el(['primary'], {}, page)), false);
  assert.equal(hiddenByClass(el(['hidden'], {}, page)), true);
  assert.equal(hiddenByClass(el([], { hidden: '' }, page)), true);
  assert.equal(hiddenByClass(el([], {}, el(['row', 'hidden'], {}, page))), true, 'its row hidden');
  const tab = el(['tab', 'hidden'], { role: 'tabpanel' }, page);
  assert.equal(hiddenByClass(el([], {}, tab)), false, 'in a workspace not shown: it still works');
  assert.equal(hiddenByClass(el([], {}, el(['hidden'], {}, tab))), true, 'hidden inside that workspace');
});

test('rail: labels break at spaces into lines of at most ten letters, a soft hyphen splitting a long word', () => {
  assert.deepEqual(railLines('Colour relief'), ['Colour', 'relief']);
  assert.deepEqual(railLines('Least support'), ['Least', 'support']);
  assert.deepEqual(railLines('By layer'), ['By layer']);
  assert.deepEqual(railLines('Water­tightness'), ['Water-', 'tightness']);
  assert.deepEqual(railLines('Hol­low'), ['Hollow'], 'a short word is not split');
});

test('rail: every short section name fits in two lines on the rail', () => {
  for (const [key, label] of Object.entries(SHORT)) {
    const lines = railLines(label);
    assert.ok(lines.length <= 2, `${key}: "${label}" takes ${lines.length} lines`);
    for (const line of lines) assert.ok(line.length <= RAIL_LINE, `${key}: "${line}" is too long`);
  }
});

test('rail: a workspace shows the tool chosen there last, or its first', () => {
  const keys = ['remesh-refine', 'remesh-simplify', 'remesh-displace'];
  assert.equal(pickTool(keys, 'remesh-displace'), 'remesh-displace');
  assert.equal(pickTool(keys, 'remesh-preview'), 'remesh-refine', 'one that is gone: the first');
  assert.equal(pickTool(keys, null), 'remesh-refine');
  assert.equal(pickTool([], 'remesh-refine'), '', 'no tools: none');
});

test('rail: a paint tool shows its settings first, with the colours; Text and Image, or stamps placed, with the stamps', () => {
  assert.deepEqual(paintSections('brush'), ['paint-tool', 'paint-colours', 'paint-paint']);
  assert.deepEqual(paintSections('text'), ['paint-tool', 'paint-colours', 'paint-stamps', 'paint-paint']);
  assert.deepEqual(paintSections('image'), ['paint-tool', 'paint-colours', 'paint-stamps', 'paint-paint']);
  assert.deepEqual(paintSections('brush', true), ['paint-tool', 'paint-colours', 'paint-stamps', 'paint-paint'], 'stamps placed: shown with every tool');
});

test('rail: every tool says in one short line what it does', () => {
  for (const key of Object.keys(SHORT)) {
    assert.ok(LINES[key], `${key} has a line`);
    assert.ok(LINES[key].length <= 90, `${key}: "${LINES[key]}" is too long for a line`);
    assert.ok(!/\u2014/.test(LINES[key]), `${key}: no em-dash`);
  }
});

test('inputs: a project saved with Refine mesh\'s Smooth number opens with Round off curved surfaces as it was', () => {
  assert.deepEqual(upgradeInputs({ 'relief-d-smooth': '0.5', 'relief-d-vertices': '300' }), { 'relief-d-round': true, 'relief-d-vertices': '300' });
  assert.deepEqual(upgradeInputs({ 'relief-d-smooth': '0.2' }), { 'relief-d-round': true }, 'any amount over 0 rounds off');
  assert.deepEqual(upgradeInputs({ 'relief-d-smooth': '0' }), { 'relief-d-round': false });
  assert.deepEqual(upgradeInputs({ 'relief-d-smooth': '0.5', 'relief-d-round': false }), { 'relief-d-round': false }, 'the tick as saved wins');
  assert.deepEqual(upgradeInputs({ 'relief-d-round': true }), { 'relief-d-round': true });
});

test('status bar: parts, size and the line it shows', () => {
  assert.equal(countParts(null), 1);
  assert.equal(countParts(new Uint32Array(0)), 1);
  assert.equal(countParts(Uint32Array.from([0, 0, 3, 3, 7])), 3);
  assert.deepEqual(sizeOf([]), [0, 0, 0]);
  assert.deepEqual(sizeOf(Float32Array.from([-10, 0, 5, 30, 20, 5, 0, -4, 12])), [40, 24, 7]);
  assert.equal(statsText(null), '');
  assert.equal(statsText({ triangles: 12, materials: 1, parts: 1, size: [40, 40, 40] }), '12 triangles · 1 material · 1 part · 40.0 × 40.0 × 40.0 mm');
  assert.equal(statsText({ triangles: 1234567, materials: 4, parts: 2, size: [12.345, 6, 0.04] }), '1,234,567 triangles · 4 materials · 2 parts · 12.3 × 6.0 × 0.0 mm');
  assert.equal(statsText({ triangles: 1, materials: 0, parts: 1, size: [1, 1, 1] }), '1 triangle · 0 materials · 1 part · 1.0 × 1.0 × 1.0 mm');
});
