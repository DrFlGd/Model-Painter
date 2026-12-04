// Preferences (Edit → Preferences…, Ctrl+,): how the app works for the
// person, kept between runs in the page's own storage (the same store the
// theme and the printer always used; the desktop app keeps it the same way):
// the mouse controls of the program they come from (mouse-presets.ts), the
// camera in perspective or flat (orthographic), turning round the point under
// the pointer, zooming to the pointer, millimetres or inches (units.ts), the
// theme (dark, light, or as the system has it), and the printer (printer.ts,
// also set on Print Review). Each change applies at once.
//
// The flat view is also switched by the button beside the view cube and the
// numpad 5 key; the View menu's Dark theme still switches the theme.

import { BEDS } from '../core/beds.ts';
import { dialog, h } from './prepare-image.ts';
import { decorateIcons } from './icons.ts';
import { DEFAULT_PRESET, MOUSE_PRESETS, presetById, type PresetId } from './mouse-presets.ts';
import { printer, setPrinter, onPrinter } from './printer.ts';
import { fromUnit, lengthUnit, onLengthUnit, setLengthUnit, toUnit, type LengthUnit } from './units.ts';
import type { Stage } from './stage.ts';

export type ThemeChoice = 'dark' | 'light' | 'system';
export type CameraChoice = 'perspective' | 'orthographic';

export interface Preferences {
  mouse: PresetId;
  camera: CameraChoice;
  /** turn the view round the point under the pointer, not the middle of the view */
  orbitAtCursor: boolean;
  /** the wheel zooms towards the pointer, not the middle of the view */
  zoomToCursor: boolean;
  units: LengthUnit;
  theme: ThemeChoice;
}

export const PREFERENCES_KEY = 'model-painter-preferences';
/** where the theme was kept before Preferences (View → Dark theme): read once, for a theme chosen then */
const OLD_THEME_KEY = 'model-painter-theme';

export const DEFAULT_PREFERENCES: Preferences = {
  mouse: DEFAULT_PRESET, camera: 'perspective', orbitAtCursor: false, zoomToCursor: true, units: 'mm', theme: 'dark',
};

/** The preferences kept, each value checked (an unknown one is the default). */
export function readPreferences(saved: unknown, oldTheme: string | null = null): Preferences {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof Preferences, unknown>>;
  const one = <T>(v: unknown, ok: readonly T[], fallback: T): T => (ok.includes(v as T) ? (v as T) : fallback);
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const d = DEFAULT_PREFERENCES;
  return {
    mouse: one(s.mouse, MOUSE_PRESETS.map((p) => p.id), d.mouse),
    camera: one(s.camera, ['perspective', 'orthographic'] as const, d.camera),
    orbitAtCursor: bool(s.orbitAtCursor, d.orbitAtCursor),
    zoomToCursor: bool(s.zoomToCursor, d.zoomToCursor),
    units: one(s.units, ['mm', 'in'] as const, d.units),
    theme: one(s.theme, ['dark', 'light', 'system'] as const, oldTheme === 'light' ? 'light' : d.theme),
  };
}

let current: Preferences = { ...DEFAULT_PREFERENCES };
const listeners = new Set<(p: Preferences) => void>();

function load(): Preferences {
  let saved: unknown = null, old: string | null = null;
  try { saved = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null'); } catch { /* the defaults */ }
  try { old = localStorage.getItem(OLD_THEME_KEY); } catch { /* none */ }
  return readPreferences(saved, old);
}

export const preferences = (): Readonly<Preferences> => current;

export function setPreferences(patch: Partial<Preferences>): void {
  const next = { ...current, ...patch };
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(current)); } catch { /* not kept (a private window) */ }
  for (const f of listeners) f(current);
}

export function onPreferences(f: (p: Preferences) => void): void { listeners.add(f); }

// ---------- the theme ----------

const systemDark = () => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return true; } };
/** Whether the theme shown is dark: as chosen, or as the system has it. */
export const darkTheme = (p: Preferences = current): boolean => (p.theme === 'system' ? systemDark() : p.theme === 'dark');

/**
 * Reads the preferences and puts the theme on the page, before anything is
 * drawn (main.ts calls it first); `onTheme` is told each time the theme
 * shown changes after (the view's ground and grid).
 */
export function startPreferences(onTheme: (dark: boolean) => void): void {
  current = load();
  setLengthUnit(current.units);
  let dark = darkTheme();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const follow = () => {
    const now = darkTheme();
    if (now === dark && document.documentElement.dataset.theme === (now ? 'dark' : 'light')) return;
    dark = now;
    document.documentElement.dataset.theme = now ? 'dark' : 'light';
    onTheme(now);
  };
  onPreferences(follow);
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', follow); } catch { /* no system theme */ }
}

/** View → Dark theme: the other of dark and light, chosen outright. */
export function toggleDarkTheme(): void {
  setPreferences({ theme: darkTheme() ? 'light' : 'dark' });
}

// ---------- the view ----------

export interface PreferencesHost {
  stage: Stage;
  /** something the status bar, Help or the view says changed (the mouse, the units) */
  changed(): void;
}

let host: PreferencesHost | null = null;

/** The view as the preferences say, and the button by the view cube that switches the flat view. */
export function installPreferences(h0: PreferencesHost): void {
  host = h0;
  const { stage } = h0;
  const apply = (p: Preferences) => {
    stage.setMousePreset(presetById(p.mouse));
    stage.orbitAtCursor = p.orbitAtCursor;
    stage.controls.zoomToCursor = p.zoomToCursor;
    stage.setOrthographic(p.camera === 'orthographic');
    setLengthUnit(p.units);
    stage.setPlateInches(p.units === 'in');
    renderToggle();
    h0.changed();
  };
  // the view went flat or back by itself (a photo is lined up in perspective): kept as the choice too
  stage.onCamera(() => {
    const camera: CameraChoice = stage.orthographic ? 'orthographic' : 'perspective';
    renderToggle();
    if (camera !== current.camera) setPreferences({ camera });
  });
  onPreferences(apply);
  onLengthUnit(() => h0.changed());
  const toggle = document.getElementById('view-ortho');
  toggle?.addEventListener('click', () => toggleOrthographic());
  apply(current);
}

/** Numpad 5, the button by the view cube, View → Orthographic: the flat view on or off. */
export function toggleOrthographic(): void {
  setPreferences({ camera: current.camera === 'orthographic' ? 'perspective' : 'orthographic' });
}

function renderToggle() {
  const b = document.getElementById('view-ortho') as HTMLButtonElement | null;
  if (!b || !host) return;
  const flat = host.stage.orthographic;
  b.setAttribute('aria-pressed', String(flat));
  b.classList.toggle('on', flat);
  b.dataset.icon = flat ? 'orthographic' : 'perspective';
  b.title = flat ? 'Orthographic view: flat, sizes the same near and far. Press for perspective (numpad 5)' : 'Perspective view. Press for a flat orthographic view, which makes lining things up easier (numpad 5)';
  decorateIcons(b.parentElement ?? b);
}

// ---------- the window ----------

/** A row of choices, one picked (radio buttons drawn as a segmented control). */
function choices<T extends string>(name: string, label: string, options: [T, string][], value: T, onPick: (v: T) => void): HTMLElement {
  return h('div', { class: 'segmented radios', role: 'radiogroup', 'aria-label': label, id: `pref-${name}` },
    ...options.map(([v, words]) => {
      const input = h('input', { type: 'radio', name: `pref-${name}`, id: `pref-${name}-${v}`, value: v, checked: v === value });
      input.addEventListener('change', () => { if (input.checked) onPick(v); });
      return h('label', null, input, h('span', null, words));
    }));
}

function check(id: string, words: string, note: string, on: boolean, onChange: (on: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', id, checked: on });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'check' }, input, h('span', null, words, h('small', { class: 'block muted' }, note)));
}

/** Edit → Preferences…: every choice, applied as it is made. */
export function showPreferences(): void {
  if (document.getElementById('preferences-dialog')) return;
  const d = dialog('Preferences', false, () => {});
  d.element.id = 'preferences-dialog';
  d.element.classList.add('preferences');
  const p = current;
  const section = (title: string, ...body: (Node | null)[]) => h('section', { class: 'pref-group' }, h('h3', null, title), ...body);

  // the mouse
  const mouse = h('select', { id: 'pref-mouse', 'aria-label': 'Mouse controls' }, ...MOUSE_PRESETS.map((m) => h('option', { value: m.id }, m.name)));
  mouse.value = p.mouse;
  const mouseNote = h('p', { class: 'small muted pref-note', id: 'pref-mouse-note' }, presetById(p.mouse).note);
  mouse.addEventListener('change', () => { setPreferences({ mouse: mouse.value as PresetId }); mouseNote.textContent = presetById(mouse.value).note; });

  // the printer: its bed, the size of one set by hand, the nozzle
  const pr = printer();
  const bedSelect = h('select', { id: 'pref-printer', 'aria-label': 'Printer' },
    ...BEDS.map((b) => h('option', { value: b.id }, b.name)), h('option', { value: 'custom' }, 'My printer (set its size)'));
  bedSelect.value = pr.bed;
  bedSelect.addEventListener('change', () => setPrinter({ bed: bedSelect.value }));
  const size = (i: 0 | 1 | 2, label: string) => {
    const box = h('input', { type: 'number', id: `pref-bed-${i}`, 'aria-label': label, min: '1', step: 'any' });
    box.addEventListener('change', () => {
      const c = printer().custom.slice() as [number, number, number];
      const v = fromUnit(Number(box.value));
      if (Number.isFinite(v) && v > 0) c[i] = Math.max(20, Math.min(2000, v));
      setPrinter({ custom: c });
    });
    return box;
  };
  const sizes = [size(0, 'Width'), size(1, 'Depth'), size(2, 'Height')];
  const sizeUnit = h('span', { class: 'unit' });
  const customRow = h('div', { class: 'field sub', id: 'pref-bed-custom' }, h('span', null, 'Width × depth × height'), h('span', { class: 'val bed-dims' }, sizes[0], '×', sizes[1], '×', sizes[2], sizeUnit));
  const nozzle = h('input', { type: 'number', id: 'pref-nozzle', min: '0.1', max: '2', step: '0.05', value: String(pr.nozzle), 'aria-label': 'Nozzle' });
  nozzle.addEventListener('change', () => setPrinter({ nozzle: Math.max(0.1, Math.min(2, Number(nozzle.value) || 0.4)) }));
  const showPrinter = () => {
    if (!d.element.isConnected) return; // the window was closed
    const now = printer();
    if (bedSelect.value !== now.bed) bedSelect.value = now.bed;
    customRow.classList.toggle('hidden', now.bed !== 'custom');
    const u = lengthUnit();
    sizes.forEach((box, i) => { if (document.activeElement !== box) box.value = String(+toUnit(now.custom[i], u).toFixed(u === 'in' ? 2 : 0)); });
    sizeUnit.textContent = u;
  };
  showPrinter();

  d.body.append(
    section('Mouse',
      h('div', { class: 'field' }, h('span', null, 'Mouse controls'), mouse),
      mouseNote,
      h('p', { class: 'small muted pref-note' }, 'Painting and selecting stay on the left button with every choice.')),
    section('View',
      h('span', { class: 'field-label' }, 'Camera'),
      choices('camera', 'Camera', [['perspective', 'Perspective'], ['orthographic', 'Orthographic']], p.camera, (camera) => setPreferences({ camera })),
      h('p', { class: 'small muted pref-note' }, 'Orthographic is flat: sizes stay the same near and far, which makes lining up cuts easier. Numpad 5 switches it.'),
      check('pref-orbit-cursor', 'Turn round the point under the pointer', 'Off: the view turns round the middle of what it shows.', p.orbitAtCursor, (on) => setPreferences({ orbitAtCursor: on })),
      check('pref-zoom-cursor', 'Zoom to the pointer', 'Off: the wheel zooms to the middle of the view.', p.zoomToCursor, (on) => setPreferences({ zoomToCursor: on }))),
    section('Units',
      choices('units', 'Units', [['mm', 'Millimetres'], ['in', 'Inches']], p.units, (units) => setPreferences({ units })),
      h('p', { class: 'small muted pref-note' }, 'For sizes and measurements. Models are still saved in millimetres, as slicers expect.')),
    section('Theme',
      choices('theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'Follow the system']], p.theme, (theme) => setPreferences({ theme }))),
    section('Printer',
      h('div', { class: 'field' }, h('span', null, 'Printer'), bedSelect),
      customRow,
      h('div', { class: 'field' }, h('span', null, 'Nozzle'), h('span', { class: 'val' }, nozzle, h('span', { class: 'unit' }, 'mm'))),
      h('p', { class: 'small muted pref-note' }, 'Used to check the model fits the bed, and for the checks on Print Review.')),
  );
  // kept in step with what changes elsewhere while the window is open (the View menu's theme, the flat view's button)
  const sync = (now: Preferences) => {
    for (const [name, v] of [['camera', now.camera], ['units', now.units], ['theme', now.theme]] as const) {
      const r = document.getElementById(`pref-${name}-${v}`) as HTMLInputElement | null;
      if (r && !r.checked) r.checked = true;
    }
    showPrinter();
  };
  onPreferences(sync);
  onPrinter(showPrinter);
  d.footer.append(h('button', { type: 'button', class: 'primary', id: 'pref-close', onclick: () => { listeners.delete(sync); d.close(); } }, 'Close'));
  d.element.addEventListener('close', () => listeners.delete(sync));
  mouse.focus();
}
