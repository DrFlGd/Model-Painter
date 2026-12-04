// The panels hold controls; the explanations that were grey paragraphs under
// them are hints: each one is the hover tip of the control it follows, and
// all of a tool's hints are in its help (the ? at the panel's head). "Show
// hints" in the Help menu (remembered) brings them back into the panels.

import { h } from './prepare-image.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KEY = 'model-workshop-hints';

/** The explanation paragraphs: grey text with no id (one with an id is something the app writes as it goes). */
const PARAGRAPHS = 'p.small.muted:not([id]), p.relief-hint, p.tab-note';
/** The explanations under a tick box's words. */
const UNDER_TICKS = 'label.check small.block.muted';
/** What a hint paragraph explains when it comes straight after it. */
const CONTROLS = '.field, .slider, label.check, .segmented, .row, .fill-modes, select';

const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The control a hint paragraph explains: the one just before it (past other hints), if any. */
function controlOf(p: Element): HTMLElement | null {
  let e = p.previousElementSibling;
  while (e && e.classList.contains('hint')) e = e.previousElementSibling;
  return e?.matches(CONTROLS) ? (e as HTMLElement) : null;
}

/** A control's name, as its label shows it. */
function nameOf(control: Element): string {
  const words = control.querySelector(':scope > span:first-child, .slider-head > span:first-child, :scope > span');
  if (!words) return '';
  const own = [...words.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
  return own || text(words);
}

/** Marks the explanations under `root` as hints, each the hover tip of what it explains (unless that has a tip of its own). */
export function markHints(root: ParentNode | null): void {
  if (!root) return;
  for (const p of root.querySelectorAll<HTMLElement>(PARAGRAPHS)) {
    if (p.classList.contains('hint')) continue;
    const control = controlOf(p);
    p.classList.add('hint');
    if (control && !control.title && text(p)) control.title = text(p);
  }
  for (const s of root.querySelectorAll<HTMLElement>(UNDER_TICKS)) {
    if (s.classList.contains('hint')) continue;
    s.classList.add('hint');
    const label = s.closest('label');
    if (label && !label.title && text(s)) label.title = text(s);
  }
}

/** A tool's hints, in order: each with the name of what it explains where it has one. */
export function hintsIn(sections: readonly Element[]): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  for (const sec of sections) {
    for (const el of sec.querySelectorAll<HTMLElement>('.hint')) {
      const words = text(el);
      if (!words) continue;
      if (el.tagName === 'SMALL') {
        const label = el.closest('label');
        const span = label?.querySelector(':scope > span');
        const own = span ? [...span.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim() : '';
        out.push({ name: own, text: words });
      } else {
        const control = controlOf(el);
        out.push({ name: control ? nameOf(control) : '', text: words });
      }
    }
  }
  return out;
}

export function hintsShown(): boolean { return document.documentElement.classList.contains('show-hints'); }

function setShown(on: boolean): void {
  document.documentElement.classList.toggle('show-hints', on);
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* not kept */ }
  const item = document.getElementById('show-hints');
  item?.setAttribute('aria-checked', String(on));
  const box = document.getElementById('tool-help-hints') as HTMLInputElement | null;
  if (box) box.checked = on;
}

/**
 * Show hints in the Help menu, and the ? at the panel's head: a small page
 * with the tool shown's name, what it does and its hints (`tool` says which).
 */
export function setupHints(tool: () => { title: string; line: string; sections: HTMLElement[] }): { closeHelp(): void } {
  let on = false;
  try { on = localStorage.getItem(KEY) === '1'; } catch { /* off */ }
  setShown(on);
  $('show-hints').addEventListener('click', () => setShown(!hintsShown()));

  const button = $<HTMLButtonElement>('tool-help');
  const pop = $('tool-help-pop');
  // over everything, the view's bars too (the panel's head would keep it under them)
  document.body.append(pop);
  const close = () => {
    if (pop.classList.contains('hidden')) return;
    pop.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
    button.classList.remove('on');
  };
  const open = () => {
    const t = tool();
    const hints = hintsIn(t.sections);
    const box = h('input', { type: 'checkbox', id: 'tool-help-hints', checked: hintsShown() });
    box.addEventListener('change', () => setShown(box.checked));
    pop.replaceChildren(...([
      h('h3', { class: 'help-title' }, t.title || 'Help'),
      t.line ? h('p', { class: 'help-line' }, t.line) : null,
      ...hints.map((x) => h('p', { class: 'help-hint' }, x.name ? h('b', null, `${x.name}. `) : null, x.text)),
      hints.length || t.line ? null : h('p', { class: 'help-hint muted' }, 'Hover over a control to see what it does.'),
      h('label', { class: 'check help-toggle' }, box, h('span', null, 'Show hints in the panels')),
    ].filter((x) => !!x) as HTMLElement[]));
    pop.classList.remove('hidden');
    // beside the panel, level with its head (under the ? where there is no room)
    const r = button.getBoundingClientRect(), side = $('panel').getBoundingClientRect().right + 8;
    const beside = side + pop.offsetWidth <= innerWidth - 8;
    pop.style.left = `${Math.round(beside ? side : Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8)))}px`;
    pop.style.top = `${Math.round(Math.max(8, Math.min(beside ? r.top - 4 : r.bottom + 6, innerHeight - pop.offsetHeight - 8)))}px`;
    button.setAttribute('aria-expanded', 'true');
    button.classList.add('on');
  };
  button.addEventListener('click', () => (pop.classList.contains('hidden') ? open() : close()));
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || pop.classList.contains('hidden')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
    button.focus();
  }, { capture: true });
  document.addEventListener('pointerdown', (e) => { if (!pop.contains(e.target as Node) && !button.contains(e.target as Node)) close(); }, { capture: true });
  window.addEventListener('resize', close);
  return { closeHelp: close };
}
