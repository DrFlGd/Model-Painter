// The mouse controls for the view, as the programs people come from have
// them (Preferences, preferences.ts): which button and keys turn the view,
// move it across or zoom, and what that becomes while a tool holds the left
// button (Paint, selecting faces, Measure, Lay flat) or Move (H, Space held)
// gives the left button to moving the view. Pure: the stage (stage.ts) asks
// it on each press, the status bar and Help write it out.
//
// The programs' own bindings, as their documentation gives them:
// - Blender: middle drag orbits, Shift+middle pans, Ctrl+middle or the wheel
//   zooms (Blender manual, 3D Viewport > Navigation).
// - Fusion 360 (its default "Fusion" scheme): middle drag pans, Shift+middle
//   orbits, the wheel or Ctrl+Shift+middle zooms (Autodesk, "Pan, Zoom, Orbit
//   preferences").
// - Bambu Studio and PrusaSlicer: left drag rotates, right drag pans, the
//   wheel zooms (Bambu Lab wiki, 3D scene operations; Prusa help, View).

export type ViewAction = 'orbit' | 'pan' | 'zoom' | null;
export type PresetId = 'workshop' | 'blender' | 'fusion' | 'slicer';
export type ButtonName = 'left' | 'middle' | 'right';

/** What a button does, by the keys held (left out: as without them). */
export interface ButtonBinding { plain: ViewAction; shift?: ViewAction; ctrl?: ViewAction; ctrlShift?: ViewAction }

export interface MousePreset {
  id: PresetId;
  name: string;
  /** one line under the choice in Preferences */
  note: string;
  buttons: Record<ButtonName, ButtonBinding>;
}

export const MOUSE_PRESETS: readonly MousePreset[] = [
  {
    id: 'workshop', name: 'Model Workshop (default)',
    note: 'Left drag turns the view, right or middle drag moves it, the wheel zooms.',
    buttons: {
      left: { plain: 'orbit', shift: 'pan', ctrl: 'pan' },
      middle: { plain: 'pan', shift: 'orbit', ctrl: 'orbit' },
      right: { plain: 'pan', shift: 'orbit', ctrl: 'orbit' },
    },
  },
  {
    id: 'blender', name: 'Blender',
    note: 'Middle drag turns the view, Shift+middle moves it, Ctrl+middle or the wheel zooms. Needs a middle button.',
    buttons: {
      left: { plain: null },
      middle: { plain: 'orbit', shift: 'pan', ctrl: 'zoom' },
      right: { plain: null },
    },
  },
  {
    id: 'fusion', name: 'Fusion 360',
    note: 'Middle drag moves the view, Shift+middle turns it, the wheel or Ctrl+Shift+middle zooms. Needs a middle button.',
    buttons: {
      left: { plain: null },
      middle: { plain: 'pan', shift: 'orbit', ctrlShift: 'zoom' },
      right: { plain: null },
    },
  },
  {
    id: 'slicer', name: 'Bambu Studio / PrusaSlicer',
    note: 'Left drag turns the view, right drag moves it, the wheel zooms. Middle drag moves it too.',
    buttons: {
      left: { plain: 'orbit' },
      middle: { plain: 'pan' },
      right: { plain: 'pan' },
    },
  },
];

export const DEFAULT_PRESET: PresetId = 'workshop';

export function presetById(id: string | null | undefined): MousePreset {
  return MOUSE_PRESETS.find((p) => p.id === id) ?? MOUSE_PRESETS[0];
}

/** What else holds the mouse now. */
export interface MouseContext {
  /** a tool takes left clicks and drags (Paint, selecting faces, Measure, Lay flat) */
  leftForTool: boolean;
  /** Move (H) or Space held: a left drag moves the view */
  leftMoves: boolean;
}

export interface Keys { shift: boolean; ctrl: boolean }

/** The buttons as they are with `ctx`: a tool's left button handed over, and the turning moved to the right when the left turned. */
export function effectiveButtons(preset: MousePreset, ctx: MouseContext): Record<ButtonName, ButtonBinding> {
  const b = { ...preset.buttons };
  if (ctx.leftForTool) {
    // the left button is the tool's; where it turned the view, the right one turns it instead (Shift or Ctrl: moves it)
    if (b.left.plain === 'orbit') b.right = { plain: 'orbit', shift: 'pan', ctrl: 'pan' };
    b.left = { plain: null };
  }
  if (ctx.leftMoves) b.left = { plain: 'pan' };
  return b;
}

function pick(b: ButtonBinding, keys: Keys): ViewAction {
  if (keys.ctrl && keys.shift) return b.ctrlShift !== undefined ? b.ctrlShift : b.ctrl !== undefined ? b.ctrl : b.shift !== undefined ? b.shift : b.plain;
  if (keys.ctrl) return b.ctrl !== undefined ? b.ctrl : b.plain;
  if (keys.shift) return b.shift !== undefined ? b.shift : b.plain;
  return b.plain;
}

/** What a press of `button` (0 left, 1 middle, 2 right) does to the view. */
export function viewAction(preset: MousePreset, button: number, keys: Keys, ctx: MouseContext): ViewAction {
  const name: ButtonName | null = button === 0 ? 'left' : button === 1 ? 'middle' : button === 2 ? 'right' : null;
  if (!name) return null;
  return pick(effectiveButtons(preset, ctx)[name], keys);
}

/**
 * The value three.js's OrbitControls wants for that button so it does
 * `action` (its MOUSE: 0 rotate, 1 dolly, 2 pan; −1 nothing). OrbitControls
 * swaps rotate and pan itself while Shift, Ctrl or Cmd is held, so with one
 * of them held the swapped value is given.
 */
export function orbitControlsButton(action: ViewAction, keysHeld: boolean): number {
  if (action === 'zoom') return 1;
  if (action === 'orbit') return keysHeld ? 2 : 0;
  if (action === 'pan') return keysHeld ? 0 : 2;
  return -1;
}

const BUTTON_WORD: Record<ButtonName, string> = { left: 'left', right: 'right', middle: 'middle' };
const ORDER: ButtonName[] = ['left', 'right', 'middle'];
const KEY_WORD: Record<'shift' | 'ctrl' | 'ctrlShift', string> = { shift: 'Shift+', ctrl: 'Ctrl+', ctrlShift: 'Ctrl+Shift+' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The ways to do `action` with a drag: the plain buttons, else the buttons with keys. */
function dragsFor(b: Record<ButtonName, ButtonBinding>, action: Exclude<ViewAction, null>, withKeys = false): string[] {
  const plain = ORDER.filter((n) => b[n].plain === action).map((n) => BUTTON_WORD[n]);
  if (plain.length && !withKeys) return plain;
  const keyed: string[] = [];
  for (const n of ORDER) for (const k of ['shift', 'ctrl', 'ctrlShift'] as const) if (b[n][k] === action && b[n].plain !== action) keyed.push(`${KEY_WORD[k]}${BUTTON_WORD[n]}`);
  return withKeys ? keyed : keyed.slice(0, 1);
}

const either = (ways: string[]) => ways.map((w, i) => (i ? w : cap(w))).join(' or ');

/** The status bar's words for moving round the model: "Left drag: turn the view · Right or middle drag: move it · Scroll: zoom". */
export function mouseHint(preset: MousePreset, ctx: MouseContext): string {
  const b = effectiveButtons(preset, ctx);
  const parts: string[] = [];
  const turn = dragsFor(b, 'orbit'), move = dragsFor(b, 'pan'), zoom = dragsFor(b, 'zoom', true);
  if (turn.length) parts.push(`${either(turn)} drag: turn the view`);
  if (move.length) parts.push(`${either(move)} drag: move it`);
  parts.push(zoom.length ? `Scroll or ${zoom[0]} drag: zoom` : 'Scroll: zoom');
  return parts.join(' · ');
}

/** Help's rows for the mouse with this preset (nothing held by a tool), and with Paint's left button. */
export function mouseShortcuts(preset: MousePreset, zoomWhat = 'Zoom'): [string, string][] {
  const b = preset.buttons, tool = effectiveButtons(preset, { leftForTool: true, leftMoves: false });
  const drags = (ways: string[]) => `${either(ways)} drag`;
  const rows: [string, string][] = [];
  const turn = dragsFor(b, 'orbit'), move = dragsFor(b, 'pan'), zoom = dragsFor(b, 'zoom', true);
  const paint = b.left.plain === 'orbit' ? ` (Paint, and selecting faces: ${dragsFor(tool, 'orbit').join(' or ')} drag)` : '';
  if (turn.length) rows.push([drags(turn), `Turn the view${paint}`]);
  if (move.length) rows.push([drags(move), 'Move the view']);
  rows.push([['Scroll', ...zoom.map((w) => `${cap(w)} drag`)].join(' or '), zoomWhat]);
  return rows;
}
