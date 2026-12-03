// The page's frame around the tabs: each section of a tab a fold (its
// heading the summary, open or shut as it was left), the side panels shut and
// opened again (both remembered; the settings panel's button is at the foot
// of the tool rail, which stays), the right panel's History and Export tabs,
// the Texture tab's Basic and Advanced, and the Model tools on the rail
// (Resize, Rotate, Flip, Mirror), each a small popover beside its button with
// the Model tab's controls, kept in step with them.

import { decorateIcons } from './icons.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- sections as folds ----------
const FOLDS_KEY = 'model-workshop-folds';
let folds: Record<string, boolean> = {};
try { folds = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? '{}') ?? {}; } catch { /* all as they start */ }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Each `.step` under `root` that starts with its heading becomes a fold: a
 * `<details class="step section">` with the heading as its summary, keeping
 * the step's id, classes and title. Open unless it says `data-closed`, or
 * as it was last left.
 */
export function foldSections(root: ParentNode): void {
  for (const step of root.querySelectorAll<HTMLElement>('div.step')) {
    const head = step.firstElementChild;
    if (!head || head.tagName !== 'H2') continue;
    const tab = step.closest('.tab')?.id.replace(/^tab-/, '') ?? 'panel';
    const key = step.dataset.fold || step.id || `${tab}-${slug(head.textContent ?? '')}`;
    const d = document.createElement('details');
    for (const a of [...step.attributes]) d.setAttribute(a.name, a.value);
    d.classList.add('section');
    d.removeAttribute('data-closed');
    d.dataset.fold = key;
    const summary = document.createElement('summary');
    summary.append(head);
    d.append(summary, ...step.childNodes);
    d.open = folds[key] ?? !step.hasAttribute('data-closed');
    d.addEventListener('toggle', () => {
      folds[key] = d.open;
      try { localStorage.setItem(FOLDS_KEY, JSON.stringify(folds)); } catch { /* not kept */ }
    });
    step.replaceWith(d);
  }
}

/** Opens the fold `el` is in (to show something in it). */
export function openSection(el: Element | null): void {
  for (let d = el?.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
}

// ---------- the side panels: shut to a rail and opened again ----------
const PANELS_KEY = 'model-workshop-panels';
/** Narrower than this the settings panel lies over the view, and starts shut unless it was left open. */
export const NARROW = 1100;

export function setupPanels(): void {
  let state: { left?: boolean; right?: boolean } = {};
  try { state = JSON.parse(localStorage.getItem(PANELS_KEY) ?? '{}') ?? {}; } catch { /* both open */ }
  if (state.left === undefined && innerWidth < NARROW) state.left = true;
  const app = $('app');
  const sides = [
    { key: 'left' as const, button: $<HTMLButtonElement>('panel-collapse'), what: 'the settings panel' },
    { key: 'right' as const, button: $<HTMLButtonElement>('right-collapse'), what: 'the history and export panel' },
  ];
  const show = () => {
    for (const s of sides) {
      const shut = !!state[s.key];
      app.classList.toggle(`${s.key}-collapsed`, shut);
      s.button.setAttribute('aria-expanded', String(!shut));
      const label = `${shut ? 'Show' : 'Hide'} ${s.what}`;
      s.button.setAttribute('aria-label', label);
      s.button.title = label;
    }
    // the settings panel's button, at the foot of the rail: its arrow points the way the panel goes
    const left = sides[0].button, arrow = state.left ? 'chevronRight' : 'chevronLeft';
    if (left.dataset.icon !== arrow) { left.dataset.icon = arrow; decorateIcons(left.parentElement!); }
  };
  for (const s of sides) s.button.addEventListener('click', () => {
    state[s.key] = !state[s.key];
    try { localStorage.setItem(PANELS_KEY, JSON.stringify(state)); } catch { /* not kept */ }
    show();
  });
  show();
}

// ---------- tab lists: one panel shown at a time ----------
/** Buttons with `data-<attr>` in `list` show the panel each controls; returns a function that shows one by name. */
export function tabList(list: HTMLElement, attr: string, onShow?: (name: string) => void): (name: string) => void {
  const buttons = [...list.querySelectorAll<HTMLButtonElement>(`button[data-${attr}]`)];
  const showTab = (name: string) => {
    for (const b of buttons) {
      const on = b.dataset[attr] === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(b.getAttribute('aria-controls') ?? '');
      panel?.classList.toggle('hidden', !on);
    }
    onShow?.(name);
  };
  for (const b of buttons) b.addEventListener('click', () => showTab(b.dataset[attr]!));
  arrowKeys(list);
  return showTab;
}

/** Left and right arrows (and Home and End) move between the tabs of a tab list, as a tab list's keys do. */
export function arrowKeys(list: HTMLElement): void {
  list.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter((b) => !b.classList.contains('hidden') && !b.disabled);
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = e.key === 'ArrowRight' ? (at + 1) % all.length : e.key === 'ArrowLeft' ? (at - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    all[to].focus();
    all[to].click();
  });
}

// ---------- the tools over the view ----------
export interface ViewToolsHost {
  /** the Resize popover's height or width typed: the Model tab's box set to it and the model sized */
  resize(axis: 'height' | 'width', mm: number): void;
}

/**
 * Resize, Rotate, Flip and Mirror over the view: each opens a popover under
 * its button (one at a time; Escape or a click outside shuts it) with the
 * Model tab's controls, which its buttons press, so both do the same and
 * show the same values.
 */
export function setupViewTools(host: ViewToolsHost): { sync(): void; close(): void } {
  const wraps = [...document.querySelectorAll<HTMLElement>('#view-tools .pop-wrap')];
  let open: HTMLElement | null = null;
  const parts = (w: HTMLElement) => ({ button: w.querySelector<HTMLButtonElement>('.tool-button')!, pop: w.querySelector<HTMLElement>('.popover')! });
  const close = (focus = false) => {
    if (!open) return;
    const { button, pop } = parts(open);
    pop.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
    button.classList.remove('on');
    open = null;
    if (focus) button.focus();
  };
  /** Beside its button, to the right of the rail, kept inside the window. */
  const place = (w: HTMLElement) => {
    const { button, pop } = parts(w);
    const r = button.getBoundingClientRect();
    pop.style.left = `${Math.round(r.right + 8)}px`;
    pop.style.top = `${Math.round(Math.max(8, Math.min(r.top - 4, innerHeight - pop.offsetHeight - 8)))}px`;
  };
  const openOne = (w: HTMLElement) => {
    close();
    const { button, pop } = parts(w);
    sync();
    pop.classList.remove('hidden');
    place(w);
    button.setAttribute('aria-expanded', 'true');
    button.classList.add('on');
    open = w;
    pop.querySelector<HTMLElement>('input, button')?.focus();
  };
  window.addEventListener('resize', () => { if (open) place(open); });
  $('rail').addEventListener('scroll', () => { if (open) place(open); }, { passive: true });
  for (const w of wraps) {
    const { button, pop } = parts(w);
    button.addEventListener('click', () => (open === w ? close() : openOne(w)));
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } });
  }
  // Escape anywhere, or a click outside the popover and its button, shuts it
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close(open.contains(document.activeElement));
  }, { capture: true });
  document.addEventListener('pointerdown', (e) => { if (open && !open.contains(e.target as Node)) close(); }, { capture: true });

  // the Model tab's controls, pressed by the popovers' buttons
  const press = (from: string, to: string) => $(from).addEventListener('click', () => $(to).click());
  for (const a of ['x', 'y', 'z']) {
    press(`pop-flip-${a}`, `turn-${a}`);
    press(`pop-mirror-${a}`, `mirror-${a}`);
    press(`pop-turn-${a}`, `turn-any-${a}`);
  }
  press('pop-turn-free', 'turn-free');
  // the angle, the same in both places
  const twin = (a: string, b: string) => {
    const x = $<HTMLInputElement>(a), y = $<HTMLInputElement>(b);
    x.addEventListener('input', () => { y.value = x.value; });
    y.addEventListener('input', () => { x.value = y.value; });
    x.addEventListener('change', () => { y.value = x.value; });
    y.addEventListener('change', () => { x.value = y.value; });
  };
  twin('pop-turn-angle', 'turn-angle');
  for (const axis of ['height', 'width'] as const) {
    const box = $<HTMLInputElement>(`pop-size-${axis}`);
    box.addEventListener('change', () => { const v = Number(box.value); if (v > 0) host.resize(axis, v); });
  }
  // Rotate in the view: on or off as the Model tab's button is
  const free = $('turn-free'), popFree = $('pop-turn-free');
  new MutationObserver(() => {
    const on = free.getAttribute('aria-pressed') === 'true';
    popFree.setAttribute('aria-pressed', String(on));
    popFree.classList.toggle('active', on);
  }).observe(free, { attributes: true, attributeFilter: ['aria-pressed'] });

  /** The popovers' values from the Model tab's. */
  function sync() {
    for (const axis of ['height', 'width'] as const) {
      const box = $<HTMLInputElement>(`pop-size-${axis}`);
      if (document.activeElement !== box) box.value = $<HTMLInputElement>(`size-${axis}`).value;
    }
    $('pop-size-info').textContent = $('size-info').textContent;
    $<HTMLInputElement>('pop-turn-angle').value = $<HTMLInputElement>('turn-angle').value;
  }
  return { sync, close: () => close() };
}
