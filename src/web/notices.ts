// Notices over the view: a short note slides in at the bottom right of the view when
// something finishes or fails, with a button where one helps (Undo, Details,
// or "Go to …" when the fix is in another workspace). A failure stays until
// it is closed; a result fades after a few seconds (not while the pointer is
// on it). Every notice is written to the status bar too, which keeps the
// running log (statusbar.ts): the notice is for what matters now, the status
// bar for everything.
//
// Only long jobs and what goes wrong get a notice (a repair, Remesh's tools,
// a cut, saving and opening, autosave); small steps keep to the status bar.

import { h } from './prepare-image.ts';
import { icon, type IconName } from './icons.ts';

export type NoticeTone = 'done' | 'warn' | 'error';

/** A button on a notice: it runs, then the notice closes. */
export interface NoticeButton {
  label: string;
  icon?: IconName;
  run(): void;
}

export interface NoticeOptions {
  /** done: a result (it fades); warn: something to fix (it stays); error: it failed (it stays) */
  tone?: NoticeTone;
  /** one line under the title, in plain words */
  text?: string;
  /** the technical message, kept behind Details */
  details?: string;
  /** takes back what finished (an Undo button) */
  undo?: () => void;
  /** where the fix is: the workspace's name as the screen shows it, and its id ("Go to Repair") */
  go?: { name: string; tab: string };
  /** other buttons */
  buttons?: NoticeButton[];
  /** what the status bar says (by default the title and the text) */
  log?: string;
  /** stays until closed, even a result */
  stay?: boolean;
}

/** How long a result stays, ms. */
export const FADE_MS = 6000;
/** Notices shown at once: an older one goes when another comes. */
const MAX_SHOWN = 3;

const ICON: Record<NoticeTone, IconName> = { done: 'ok', warn: 'warn', error: 'error' };

let host: { status(text: string): void; go(tab: string): void } = {
  status: (t) => { const s = document.getElementById('status'); if (s) s.textContent = t; },
  go: () => {},
};

/** How notices write the status bar and change workspace (main.ts). */
export function setNoticeHost(h: Partial<typeof host>): void { host = { ...host, ...h }; }

/** The notices' place over the view (made the first time). */
function box(): HTMLElement {
  let el = document.getElementById('notices');
  if (el) return el;
  el = h('div', { id: 'notices', class: 'notices', role: 'region', 'aria-label': 'Notices' });
  (document.querySelector('#stage .stage-bottom') ?? document.getElementById('stage') ?? document.body).prepend(el);
  return el;
}

/** Closes a notice (sliding out). */
export function dismiss(n: HTMLElement): void {
  if (!n.isConnected || n.classList.contains('leaving')) return;
  n.classList.add('leaving');
  const gone = () => n.remove();
  n.addEventListener('animationend', gone, { once: true });
  // no animation (reduced motion, a hidden page): gone at once
  setTimeout(gone, 400);
}

/** Closes every notice (a model opened afresh). */
export function dismissAll(): void {
  for (const n of document.querySelectorAll<HTMLElement>('#notices .notice')) n.remove();
}

/**
 * Shows a notice over the view and writes it to the status bar. Returns the
 * notice (to close it early).
 */
export function notify(title: string, o: NoticeOptions = {}): HTMLElement {
  const tone = o.tone ?? 'done';
  host.status(o.log ?? (o.text ? `${title} ${o.text}` : title));
  const list = box();
  const close = h('button', { type: 'button', class: 'icon notice-close', 'aria-label': 'Close', title: 'Close' });
  close.append(icon('close', 16));
  const buttons: HTMLButtonElement[] = [];
  const button = (label: string, run: () => void, ic?: IconName, cls = '') => {
    const b = h('button', { type: 'button', class: `notice-btn ${cls}`.trim() }) as HTMLButtonElement;
    if (ic) b.append(icon(ic, 16));
    b.append(label);
    b.onclick = () => { dismiss(n); run(); };
    buttons.push(b);
    return b;
  };
  if (o.undo) button('Undo', o.undo, 'undo', 'notice-undo');
  if (o.go) { const g = o.go; button(`Go to ${g.name}`, () => host.go(g.tab), 'arrowRight', 'notice-go'); }
  for (const b of o.buttons ?? []) button(b.label, b.run, b.icon);
  const details = o.details
    ? h('details', { class: 'notice-details' }, h('summary', null, 'Details'), h('code', null, o.details))
    : null;
  const n = h('div', { class: `notice ${tone}`, role: tone === 'done' ? 'status' : 'alert', 'data-tone': tone },
    h('span', { class: 'notice-icon', 'aria-hidden': 'true' }, icon(ICON[tone], 18)),
    h('div', { class: 'notice-body' },
      h('p', { class: 'notice-title' }, title),
      o.text ? h('p', { class: 'notice-text' }, o.text) : null,
      details,
      buttons.length ? h('div', { class: 'notice-actions' }, ...buttons) : null),
    close);
  close.onclick = () => dismiss(n);
  // one result at a time: a new one takes the place of the last (failures and warnings stay until closed)
  if (tone === 'done') for (const old of list.querySelectorAll<HTMLElement>('.notice[data-tone="done"]')) old.remove();
  list.append(n);
  // the oldest go first when there are too many; a failure is kept over a result
  const shown = [...list.querySelectorAll<HTMLElement>('.notice:not(.leaving)')];
  while (shown.length > MAX_SHOWN) {
    const old = shown.find((x) => x.dataset.tone === 'done') ?? shown[0];
    shown.splice(shown.indexOf(old), 1);
    dismiss(old);
  }
  if (tone === 'done' && !o.stay) {
    // a result fades, unless the pointer is on it (or Details is open)
    let timer = 0;
    const start = () => { clearTimeout(timer); timer = window.setTimeout(() => { if (!n.matches(':hover') && !n.querySelector('details[open]')) dismiss(n); else start(); }, FADE_MS); };
    n.addEventListener('pointerenter', () => clearTimeout(timer));
    n.addEventListener('pointerleave', start);
    start();
  }
  return n;
}

/** A failure: what stopped, in plain words, the message itself under Details. It stays until closed. */
export function notifyFailure(title: string, error: unknown, o: Omit<NoticeOptions, 'tone' | 'details'> = {}): HTMLElement {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return notify(title, { ...o, tone: 'error', details: msg || undefined, log: o.log ?? `${title}${o.text ? ` ${o.text}` : ''}${msg ? ` (${msg})` : ''}` });
}
