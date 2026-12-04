import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOUSE_PRESETS, mouseHint, mouseShortcuts, orbitControlsButton, presetById, viewAction } from '../src/web/mouse-presets.ts';
import { areaWords, formatLength, fromUnit, lengthNumber, lengthWords, measureLength, sizeLengths, toUnit } from '../src/web/units.ts';
import { DEFAULT_PREFERENCES, readPreferences } from '../src/web/preferences.ts';
import { statsText } from '../src/web/statusbar.ts';

const free = { leftForTool: false, leftMoves: false };
const tool = { leftForTool: true, leftMoves: false };
const none = { shift: false, ctrl: false }, shift = { shift: true, ctrl: false }, ctrl = { shift: false, ctrl: true }, both = { shift: true, ctrl: true };

test('the default mouse is the one the app always had', () => {
  const p = presetById('workshop');
  assert.equal(viewAction(p, 0, none, free), 'orbit');
  assert.equal(viewAction(p, 0, shift, free), 'pan');
  assert.equal(viewAction(p, 2, none, free), 'pan');
  assert.equal(viewAction(p, 1, none, free), 'pan');
  // a tool holds the left button: the right turns the view, the middle moves it
  assert.equal(viewAction(p, 0, none, tool), null);
  assert.equal(viewAction(p, 2, none, tool), 'orbit');
  assert.equal(viewAction(p, 1, none, tool), 'pan');
  // Move (H, Space): the left moves it
  assert.equal(viewAction(p, 0, none, { leftForTool: true, leftMoves: true }), 'pan');
  assert.equal(mouseHint(p, free), 'Left drag: turn the view · Right or middle drag: move it · Scroll: zoom');
  assert.equal(mouseHint(p, tool), 'Right drag: turn the view · Middle drag: move it · Scroll: zoom');
  assert.deepEqual(mouseShortcuts(p, 'Zoom to the point under the pointer'), [
    ['Left drag', 'Turn the view (Paint, and selecting faces: right drag)'],
    ['Right or middle drag', 'Move the view'],
    ['Scroll', 'Zoom to the point under the pointer'],
  ]);
});

test('Blender: middle turns, Shift+middle moves, Ctrl+middle zooms; the left is free for the tools', () => {
  const p = presetById('blender');
  assert.equal(viewAction(p, 1, none, free), 'orbit');
  assert.equal(viewAction(p, 1, shift, free), 'pan');
  assert.equal(viewAction(p, 1, ctrl, free), 'zoom');
  assert.equal(viewAction(p, 0, none, free), null);
  assert.equal(viewAction(p, 2, none, free), null);
  // a tool takes the left: nothing else changes
  assert.equal(viewAction(p, 1, none, tool), 'orbit');
  assert.equal(viewAction(p, 2, none, tool), null);
  assert.equal(mouseHint(p, tool), 'Middle drag: turn the view · Shift+middle drag: move it · Scroll or Ctrl+middle drag: zoom');
});

test('Fusion 360: middle moves, Shift+middle turns, Ctrl+Shift+middle zooms', () => {
  const p = presetById('fusion');
  assert.equal(viewAction(p, 1, none, free), 'pan');
  assert.equal(viewAction(p, 1, shift, free), 'orbit');
  assert.equal(viewAction(p, 1, both, free), 'zoom');
  assert.equal(viewAction(p, 0, none, free), null);
  assert.equal(mouseHint(p, free), 'Shift+middle drag: turn the view · Middle drag: move it · Scroll or Ctrl+Shift+middle drag: zoom');
});

test('Bambu Studio and PrusaSlicer: left turns, right moves', () => {
  const p = presetById('slicer');
  assert.equal(viewAction(p, 0, none, free), 'orbit');
  assert.equal(viewAction(p, 0, shift, free), 'orbit');
  assert.equal(viewAction(p, 2, none, free), 'pan');
  assert.equal(viewAction(p, 2, none, tool), 'orbit');
  assert.equal(presetById('nothing').id, 'workshop');
  assert.equal(MOUSE_PRESETS.length, 4);
});

test('the orbit controls are given what makes them do the action, its own key swap allowed for', () => {
  // three.js MOUSE: 0 rotate, 1 dolly, 2 pan; Shift, Ctrl or Cmd swap rotate and pan inside OrbitControls
  assert.equal(orbitControlsButton('orbit', false), 0);
  assert.equal(orbitControlsButton('orbit', true), 2);
  assert.equal(orbitControlsButton('pan', false), 2);
  assert.equal(orbitControlsButton('pan', true), 0);
  assert.equal(orbitControlsButton('zoom', true), 1);
  assert.equal(orbitControlsButton(null, false), -1);
});

test('lengths in millimetres or inches', () => {
  assert.equal(toUnit(25.4, 'in'), 1);
  assert.equal(fromUnit(2, 'in'), 50.8);
  assert.equal(fromUnit(2, 'mm'), 2);
  assert.equal(formatLength(40, 1, 'mm'), '40.0 mm');
  assert.equal(formatLength(40, 1, 'in'), '1.575 in');
  assert.equal(lengthNumber(12.345, 1, 'mm'), '12.3');
  assert.equal(measureLength(3.14159, 'mm'), '3.14 mm');
  assert.equal(measureLength(31.4159, 'mm'), '31.4 mm');
  assert.equal(measureLength(25.4, 'in'), '1.000 in');
  assert.equal(sizeLengths([25.4, 50.8, 12.7], 1, 'in'), '1.000 × 2.000 × 0.500 in');
  assert.equal(statsText({ triangles: 12, materials: 1, parts: 1, size: [40, 40, 40] }), '12 triangles · 1 material · 1 part · 40.0 × 40.0 × 40.0 mm');
});

test('lengths and areas in words: millimetres as each place writes them, else inches', () => {
  assert.equal(lengthWords(12.3, '12.3'), '12.3 mm');
  assert.equal(lengthWords(0.2, '0.20', 2, 'mm'), '0.20 mm');
  assert.equal(lengthWords(25.4, 25.4, 1, 'in'), '1.000 in');
  assert.equal(lengthWords(5, 5, 0, 'in'), '0.20 in');
  assert.equal(areaWords(800, 800, 'mm'), '800 mm²');
  assert.equal(areaWords(645.16, 645.16, 'in'), '1.00 in²');
  assert.equal(areaWords(64.516, 64.516, 'in'), '0.100 in²');
});

test('preferences read back as kept, anything unknown the default', () => {
  assert.deepEqual(readPreferences(null), DEFAULT_PREFERENCES);
  assert.deepEqual(readPreferences({ mouse: 'blender', camera: 'orthographic', orbitAtCursor: true, zoomToCursor: false, units: 'in', theme: 'system' }),
    { mouse: 'blender', camera: 'orthographic', orbitAtCursor: true, zoomToCursor: false, units: 'in', theme: 'system' });
  assert.deepEqual(readPreferences({ mouse: 'maya', camera: 'fisheye', orbitAtCursor: 'yes', units: 'cm', theme: 'pink' }), DEFAULT_PREFERENCES);
  // the light theme chosen before Preferences existed is kept
  assert.equal(readPreferences(null, 'light').theme, 'light');
  assert.equal(readPreferences({ theme: 'dark' }, 'light').theme, 'dark');
});
