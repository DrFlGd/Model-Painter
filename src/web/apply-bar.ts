// One Apply and Cancel bar over the view, for every tool that makes a
// preview (Remesh's tools first; Cut and Repair can take it up the same way).
// It names the tool and what the preview is, with Apply (Enter) and Cancel
// (Esc); while the tool's job runs it shows its progress with Stop. While a
// preview is up, Original | Preview under the view compares the two (main.ts
// asks `state` and `comparing`, and calls `compare`).
//
// A tool says which it is (`using`) when its job starts, passes its progress
// to `busy`, then `show`s its preview with what Apply, Cancel and the compare
// do; it calls `hide` when the preview goes another way (applied, put away).

import { h } from './prepare-image.ts';
import { decorateIcons, icon as svgIcon, type IconName } from './icons.ts';

/** What a tool does from the bar. */
export interface PreviewActions {
  /** keeps the preview: the model becomes it */
  apply(): void;
  /** puts the preview away: the model stays as it was */
  cancel(): void;
  /** shows the model as it was before the tool (`before`), or the preview again */
  compare?(before: boolean): void;
}

export type ApplyState = 'idle' | 'busy' | 'preview';

/** Whether keys pressed in `t` are typed into it (a box, a list), so Enter is not Apply. */
const typing = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'INPUT') return !['radio', 'checkbox', 'range', 'button', 'color', 'file'].includes((el as HTMLInputElement).type);
  return el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
};

export class ApplyBar {
  /** called whenever the state, or what is shown, changes */
  onChange: (() => void) | null = null;
  private el: HTMLElement | null = null;
  private parts!: { icon: HTMLElement; name: HTMLElement; text: HTMLElement; bar: HTMLElement; fill: HTMLElement; stop: HTMLButtonElement; apply: HTMLButtonElement; cancel: HTMLButtonElement; notes: HTMLElement };
  private now: ApplyState = 'idle';
  private actions: PreviewActions | null = null;
  private before = false;
  private stopping: (() => void) | null = null;
  private tool: { name: string; icon: IconName | null } = { name: '', icon: null };

  /** The bar, built into `host` (over the view) the first time. */
  private build(): HTMLElement {
    if (this.el) return this.el;
    const icon = h('span', { class: 'apply-icon', id: 'apply-bar-icon', 'aria-hidden': 'true' });
    const name = h('b', { class: 'apply-name', id: 'apply-bar-name' });
    const text = h('span', { class: 'apply-text', id: 'apply-bar-text' });
    const fill = h('div', { id: 'apply-bar-progress' });
    const bar = h('div', { class: 'progress-bar apply-progress', role: 'progressbar', 'aria-label': 'Progress' }, fill);
    const stop = h('button', { type: 'button', id: 'apply-bar-stop', title: 'Stop the job: the model stays as it was' }, 'Stop');
    const cancel = h('button', { type: 'button', id: 'apply-bar-cancel', 'data-icon': 'close', 'data-icon-size': '16', title: 'Cancel: put the preview away, the model stays as it was (Esc)' }, 'Cancel');
    const apply = h('button', { type: 'button', id: 'apply-bar-apply', class: 'primary', 'data-icon': 'check', 'data-icon-size': '16', title: 'Apply: the model becomes the preview, as one step Undo takes back (Enter)' }, 'Apply');
    const notes = h('ul', { class: 'notes info apply-notes', id: 'apply-bar-notes' });
    stop.onclick = () => this.stopping?.();
    cancel.onclick = () => this.actions?.cancel();
    apply.onclick = () => this.actions?.apply();
    this.el = h('div', { class: 'apply-bar hidden', id: 'apply-bar', role: 'region', 'aria-label': 'Apply or cancel', 'aria-live': 'polite', 'data-state': 'idle' },
      h('div', { class: 'apply-main' }, icon, h('div', { class: 'apply-what' }, name, text, bar), stop, cancel, apply),
      notes);
    this.parts = { icon, name, text, bar, fill, stop, apply, cancel, notes };
    decorateIcons(this.el);
    // over the view, in the middle between the bar on the left and the view's own tools on the right, over the notices
    const centre = document.getElementById('view-centre');
    const tools = document.querySelector('.stage-tools');
    const corner = document.getElementById('views');
    if (centre) { centre.prepend(this.el); clearOfSelectBar(centre, this.el); }
    else if (tools && corner && corner.parentElement === tools) tools.insertBefore(this.el, corner); else (tools ?? document.body).append(this.el);
    window.addEventListener('keydown', (e) => {
      if (this.now !== 'preview' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (e.key === 'Enter' && !typing(e.target) && !(e.target as HTMLElement)?.closest?.('button, a, summary, [role^="menuitem"]')) { e.preventDefault(); this.actions?.apply(); }
      else if (e.key === 'Escape' && !typing(e.target)) { e.preventDefault(); this.actions?.cancel(); }
    });
    return this.el;
  }

  get state(): ApplyState { return this.now; }
  /** a preview is up, or a job is making one: the model waits for Apply or Cancel */
  get open(): boolean { return this.now !== 'idle'; }
  /** the model before the tool is shown in place of the preview (Original under the view) */
  get comparing(): boolean { return this.now === 'preview' && this.before; }
  /** the tool's name, as the bar shows it */
  get name(): string { return this.tool.name; }

  /** The tool whose job starts next: its name and icon over the progress and the preview. */
  using(name: string, icon: IconName | null = null): void { this.tool = { name, icon }; }

  /** A job's progress (`text` null: it is done), with what stops it. */
  busy(text: string | null, fraction = 0, stop?: () => void): void {
    this.build();
    if (text === null) {
      if (this.now !== 'busy') return;
      this.stopping = null;
      this.set('idle');
      return;
    }
    if (stop !== undefined) this.stopping = stop;
    this.parts.text.textContent = text;
    this.parts.fill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    this.parts.stop.classList.toggle('hidden', !this.stopping);
    if (this.now !== 'busy') this.set('busy');
  }

  /** A preview is up: what it is, the notes the job left, and what the bar's buttons do. */
  show(actions: PreviewActions, text: string, notes: readonly string[] = []): void {
    this.build();
    this.actions = actions;
    this.before = false;
    this.stopping = null;
    this.parts.text.textContent = text;
    this.parts.notes.replaceChildren(...notes.map((n) => h('li', null, n)));
    this.set('preview');
  }

  /** The preview is gone (applied or put away) or the job ended without one. */
  hide(): void {
    if (this.now === 'idle') return;
    this.actions = null;
    this.before = false;
    this.stopping = null;
    this.set('idle');
  }

  /** Original | Preview: the model as it was before the tool, or the preview. */
  compare(before: boolean): void {
    if (this.now !== 'preview' || !this.actions?.compare || before === this.before) return;
    this.before = before;
    this.actions.compare(before);
    this.el?.classList.toggle('comparing', before);
    this.onChange?.();
  }

  private set(state: ApplyState): void {
    const el = this.build();
    this.now = state;
    el.dataset.state = state;
    el.classList.toggle('hidden', state === 'idle');
    el.classList.remove('comparing');
    const { icon, name, bar, stop, apply, cancel, notes } = this.parts;
    name.textContent = this.tool.name || (state === 'busy' ? 'Working' : 'Preview');
    icon.replaceChildren(...(this.tool.icon ? [svgIcon(this.tool.icon, 18)] : []));
    bar.classList.toggle('hidden', state !== 'busy');
    if (state !== 'busy') stop.classList.add('hidden');
    for (const b of [apply, cancel]) b.classList.toggle('hidden', state !== 'preview');
    notes.classList.toggle('hidden', state !== 'preview' || !notes.childElementCount);
    this.onChange?.();
  }
}

/** The one bar over the view. */
export const applyBar = new ApplyBar();

/**
 * The selection's bar hangs under the tools at the top left of the view; when
 * the Apply bar would sit over it, the Apply bar moves down under it.
 */
function clearOfSelectBar(centre: HTMLElement, applyBar: HTMLElement): void {
  const bar = document.getElementById('select-bar');
  if (!bar) return;
  const place = () => {
    centre.style.marginTop = '';
    if (bar.classList.contains('hidden') || applyBar.classList.contains('hidden')) return;
    const a = bar.getBoundingClientRect(), c = centre.getBoundingClientRect();
    if (!a.width || c.left >= a.right || c.right <= a.left) return;
    const push = a.bottom + 8 - c.top;
    if (push > 0) centre.style.marginTop = `${Math.ceil(push)}px`;
  };
  const seen = new MutationObserver(place);
  for (const el of [bar, applyBar]) seen.observe(el, { attributes: true, attributeFilter: ['class'] });
  // neither changes size when the Apply bar moves, so this never loops
  const sized = new ResizeObserver(place);
  for (const el of [bar, document.querySelector('.view-tools-bar'), document.getElementById('stage')]) if (el) sized.observe(el);
}
