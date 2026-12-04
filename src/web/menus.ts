// The top bar's menus: File, Edit, View and Help. Each is a button opening a
// list of items, and an item presses one of the app's own buttons (its
// `data-press` id, or `data-press-sel` selector), so a menu does exactly what
// that button does. An item is shown disabled when its button is disabled or
// hidden, and ticked as its button shows (pressed, open, the dark theme),
// worked out each time its menu opens. One menu is open at a time; once one
// is, pointing at another opens that one. Arrow keys move through the items
// and between the menus, Escape or a click outside shuts it. Help's Keyboard
// shortcuts and About open small dialogs.

import pkg from '../../package.json?raw';
import { dialog, h } from './prepare-image.ts';
import { icon } from './icons.ts';
import { hiddenByClass, nextIndex } from './menu-nav.ts';
import { mouseShortcuts, presetById } from './mouse-presets.ts';
import { preferences } from './preferences.ts';

/** The button an item presses (null: none, or the item is its own button). */
function targetOf(item: HTMLElement): HTMLElement | null {
  const id = item.dataset.press, sel = item.dataset.pressSel;
  if (id) return document.getElementById(id);
  if (sel) return document.querySelector<HTMLElement>(sel);
  return null;
}
const presses = (item: HTMLElement) => !!(item.dataset.press || item.dataset.pressSel);

/** Disabled and ticked as its button is now. */
function refresh(item: HTMLElement): void {
  const target = targetOf(item);
  const off = presses(item) && (!target || (target as HTMLButtonElement).disabled === true || hiddenByClass(target));
  item.setAttribute('aria-disabled', String(off));
  item.classList.toggle('disabled', off);
  const check = item.dataset.check;
  if (!check) return;
  const on = check === 'dark' ? document.documentElement.dataset.theme === 'dark'
    : check === 'hints' ? document.documentElement.classList.contains('show-hints')
    : check === 'pressed' ? target?.getAttribute('aria-pressed') === 'true'
    : check === 'expanded' ? target?.getAttribute('aria-expanded') === 'true' : false;
  item.setAttribute('aria-checked', String(on));
}

export function setupMenus(): { close(): void } {
  const bar = document.getElementById('menubar')!;
  const wraps = [...bar.querySelectorAll<HTMLElement>('.menu-wrap')];
  const parts = (w: HTMLElement) => ({ button: w.querySelector<HTMLButtonElement>('.menu-button')!, menu: w.querySelector<HTMLElement>('.menu')! });
  const itemsOf = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  let open: HTMLElement | null = null;

  // each item: its words, a tick for one that is ticked, and its shortcut on the right
  for (const w of wraps) {
    const { menu } = parts(w);
    menu.tabIndex = -1;
    for (const item of itemsOf(menu)) {
      item.tabIndex = -1;
      const words = h('span', { class: 'menu-text' }, ...[...item.childNodes]);
      const tick = h('span', { class: 'menu-tick', 'aria-hidden': 'true' }, item.hasAttribute('aria-checked') ? icon('ok', 16) : null);
      item.replaceChildren(tick, words);
      if (item.dataset.key) item.append(h('span', { class: 'menu-key' }, item.dataset.key));
    }
  }

  const close = (focusButton = false) => {
    if (!open) return;
    const { button, menu } = parts(open);
    menu.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
    button.classList.remove('open');
    open = null;
    if (focusButton) button.focus();
  };
  const show = (w: HTMLElement, focus: 'first' | 'last' | 'menu') => {
    if (open !== w) close();
    const { button, menu } = parts(w);
    for (const item of itemsOf(menu)) refresh(item);
    menu.classList.remove('hidden');
    button.setAttribute('aria-expanded', 'true');
    button.classList.add('open');
    open = w;
    // kept inside the window
    menu.style.left = '';
    const r = menu.getBoundingClientRect();
    if (r.right > innerWidth - 8) menu.style.left = `${Math.min(0, innerWidth - 8 - r.right)}px`;
    if (focus === 'menu') { menu.focus(); return; }
    const items = itemsOf(menu), enabled = items.map((i) => i.getAttribute('aria-disabled') !== 'true');
    const at = nextIndex(enabled, -1, focus === 'first' ? 'Home' : 'End');
    (at >= 0 ? items[at] : menu).focus();
  };
  const step = (w: HTMLElement, by: number) => wraps[(wraps.indexOf(w) + by + wraps.length) % wraps.length];

  for (const w of wraps) {
    const { button, menu } = parts(w);
    button.addEventListener('click', () => (open === w ? close() : show(w, 'menu')));
    // once a menu is open, pointing at another opens that one
    button.addEventListener('pointerenter', () => { if (open && open !== w) show(w, 'menu'); });
    button.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(w, 'first'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); show(w, 'last'); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const to = step(w, e.key === 'ArrowRight' ? 1 : -1);
        if (open) show(to, 'first'); else parts(to).button.focus();
      } else if (e.key === 'Escape' && open) { e.preventDefault(); close(true); }
    });
    menu.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      // the keys are the menu's while it is open, not the page's shortcuts
      e.stopPropagation();
      const items = itemsOf(menu), enabled = items.map((i) => i.getAttribute('aria-disabled') !== 'true');
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const to = nextIndex(enabled, at, e.key);
        if (to >= 0) items[to].focus();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        show(step(w, e.key === 'ArrowRight' ? 1 : -1), 'first');
      } else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') close();
      else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); items[at].click(); }
    });
    menu.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[role^="menuitem"]');
      if (!item || !menu.contains(item)) return;
      if (item.getAttribute('aria-disabled') === 'true') { e.preventDefault(); e.stopImmediatePropagation(); return; }
      close();
      const target = targetOf(item);
      if (presses(item) && target) target.click();
      // the focus back where a keyboard user can carry on, unless the item opened something that took it
      if (document.activeElement === document.body || !document.activeElement) parts(w).button.focus({ preventScroll: true });
    });
    // a disabled item does nothing, even pressed before its own handler (Help's items are their own buttons)
    for (const item of itemsOf(menu)) item.addEventListener('click', (e) => { if (item.getAttribute('aria-disabled') === 'true') e.stopImmediatePropagation(); }, { capture: true });
    menu.addEventListener('pointermove', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[role^="menuitem"]');
      if (item && item.getAttribute('aria-disabled') !== 'true' && document.activeElement !== item) item.focus({ preventScroll: true });
    });
  }
  document.addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target as Node)) close(); }, { capture: true });
  window.addEventListener('blur', () => close());
  window.addEventListener('resize', () => close());
  return { close: () => close() };
}

// ---------- Help: the keyboard shortcuts and About ----------

/** The shortcuts the app has (main.ts, apply-bar.ts, tools/paint-tools.ts, stamp-tool.ts, cut-tab.ts, shell.ts, measure-tool.ts, part-handles.ts), by where they work. */
export const SHORTCUTS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Anywhere',
    keys: [
      ['Ctrl+O', 'Open a model or a project'],
      ['Ctrl+S', 'Save to the library'],
      ['Ctrl+Shift+S', 'Save to the library as a new project'],
      ['Ctrl+,', 'Preferences'],
      ['Ctrl+Z', 'Undo'],
      ['Ctrl+Y or Ctrl+Shift+Z', 'Redo'],
      ['Left and Right', 'The workspace before or after, in the top bar'],
      ['Page Up and Page Down', 'Ten steps up or down, in a number box or on a slider'],
    ],
  },
  {
    title: 'The view',
    keys: [
      // the mouse's rows go first: those of the controls chosen in Preferences (shortcutGroups)
      ['F', 'Fit the model in the view'],
      ['Num . or Z', 'Zoom to what is selected: faces, or parts in Scene (else all of it)'],
      ['Num 5', 'Perspective or orthographic (flat)'],
      ['H', 'Move the view with a left drag, on or off (Esc: off)'],
      ['M', 'Measure, in every workspace: on or off (Esc: off)'],
      ['Space held', 'Move the view with a left drag'],
      ['Num 0', 'Look from the front right, above'],
      ['Num 1 / Ctrl+Num 1', 'Look from the front / the back'],
      ['Num 3 / Ctrl+Num 3', 'Look from the right / the left'],
      ['Num 7 / Ctrl+Num 7', 'Look from above / below'],
    ],
  },
  {
    title: 'A preview over the view (Remesh)',
    keys: [
      ['Enter', 'Apply: the model becomes the preview'],
      ['Esc', 'Cancel: the preview is put away'],
    ],
  },
  {
    title: 'Select on Model',
    keys: [
      ['Click', 'Select'],
      ['Shift+click', 'Add to the selection'],
      ['Alt+click', 'Take away from the selection'],
    ],
  },
  {
    title: 'Paint',
    keys: [
      ['B', 'Brush'],
      ['G', 'Fill'],
      ['T', 'Text'],
      ['I', 'Image'],
      ['K', 'Pick a colour'],
      ['L', 'Corners'],
      ['N', 'Line'],
      ['O', 'Shape'],
      ['J', 'Band'],
      ['P', 'Parts'],
      ['E', 'The brush\'s eraser, on or off'],
      ['[ and ]', 'A smaller or bigger brush'],
      ['1 to 9, 0', 'Paint with colour 1 to 10'],
      ['Shift+1 to 6', 'Paint with colour 11 to 16'],
      ['Enter', 'Corners: fill inside. Line: paint it'],
      ['Backspace', 'Line: take the last point off'],
      ['Esc', 'Corners and Line: start over. Parts: clear the selection'],
    ],
  },
  {
    title: 'The parts in Scene',
    keys: [
      ['Click', 'Select a part'],
      ['Ctrl+click', 'Add a part to the selection, or take it away'],
      ['Shift+click', 'Select the parts from the last one clicked'],
      ['Up and Down', 'Move through the list'],
      ['Space', 'Select the part, or take it away'],
      ['F2', 'Rename the part (or double-click its name)'],
      ['Delete', 'Leave the parts out, or put them back'],
      ['Esc', 'Clear the selection'],
      ['W', 'Move the parts selected: arrows in the view, on or off'],
      ['R', 'Turn them: rings in the view, on or off'],
      ['S', 'Size them: handles in the view, on or off'],
      ['Enter', 'Apply the numbers typed under the view'],
      ['Esc', 'Put the handles down'],
    ],
  },
  {
    title: 'Variants in Scene',
    keys: [
      ['Enter', 'Open the variant in place of the work'],
      ['F2', 'Rename it'],
      ['Delete', 'Delete it (asks first)'],
    ],
  },
  {
    title: 'A placed stamp',
    keys: [
      ['Shift+scroll', 'Size it, the pointer over it'],
      ['Alt+scroll', 'Turn it, the pointer over it'],
      ['Delete', 'Remove it'],
      ['Esc', 'Let it go'],
    ],
  },
  {
    title: 'Menus and popovers',
    keys: [
      ['Arrow keys', 'Move through a menu\'s items, and to the next menu'],
      ['Esc', 'Shut a menu, a popover or a dialog'],
      ['Esc', 'Cut: stop picking a point'],
    ],
  },
];

/** The shortcuts, the view's mouse rows as the mouse controls chosen in Preferences have them. */
export function shortcutGroups(): { title: string; keys: [string, string][] }[] {
  const p = preferences(), preset = presetById(p.mouse);
  const zoom = p.zoomToCursor ? 'Zoom to the point under the pointer' : 'Zoom to the middle of the view';
  return SHORTCUTS.map((g) => (g.title !== 'The view' ? g : {
    title: `The view (mouse: ${preset.name.replace(' (default)', '')})`,
    keys: [...mouseShortcuts(preset, zoom), ...g.keys],
  }));
}

/** Help → Keyboard shortcuts. */
export function showShortcuts(): void {
  const d = dialog('Keyboard shortcuts', false, () => {});
  d.element.id = 'shortcuts-dialog';
  d.element.classList.add('shortcuts');
  const kbd = (k: string) => h('span', { class: 'keys' }, ...k.split(/( or | \/ | and | to |, )/).map((p) => (/^( or | \/ | and | to |, )$/.test(p) ? p : h('kbd', null, p))));
  d.body.append(...shortcutGroups().map((g) => h('section', { class: 'shortcut-group' },
    h('h3', null, g.title),
    h('dl', { class: 'shortcut-list' }, ...g.keys.flatMap(([k, what]) => [h('dt', null, kbd(k)), h('dd', null, what)])))));
  d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
}

/** Help → About Model Workshop. */
export function showAbout(): void {
  let version = '';
  try { version = (JSON.parse(pkg) as { version?: string }).version ?? ''; } catch { /* no version */ }
  const d = dialog('About Model Workshop', false, () => {});
  d.element.id = 'about-dialog';
  d.element.classList.add('about');
  d.body.append(h('div', { class: 'about-head' },
    h('span', { class: 'about-mark' }, icon('cube', 40)),
    h('div', null, h('p', { class: 'about-name' }, 'Model Workshop'), h('p', { class: 'muted', id: 'about-version' }, `Version ${version}`))),
  h('p', null, 'Gets 3D models ready to print in many colours: it repairs them, makes them watertight, cuts them into pieces and paints them, and saves a painted 3MF for the slicer.'));
  d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
}
