// History, under Scene on the right: every step done to the work in one list,
// in the order it was done (main.ts keeps them: core/history.ts), each with
// its tool's icon, a short name and when it was done; paint steps with a
// small picture of the paint after them. The step the work is at is marked;
// steps undone stay listed below it, faded, until something new is done.
// Click a step to go back (or forward) to it. A repair listed has a × that
// takes it away on its own, leaving what came after. Steps a project kept
// from before it was opened are listed above, by name, and can't be gone to.

import { h } from './prepare-image.ts';
import { icon, type IconName } from './icons.ts';
import './infra.css';

/** One step of History as listed. */
export interface HistoryRow {
  /** the same for the same step from one listing to the next */
  key: string;
  icon: IconName;
  label: string;
  /** more words for its tip (the full name of a step listed short) */
  title?: string;
  /** when it was done, ms since 1970 */
  at?: number;
  /** what it did, in a few words, under its name (a repair: what it found) */
  note?: string;
  /** a small picture of the work after it */
  thumb?: string;
  /** the step the work is at now; done before it; undone (Redo brings it back); or kept by a project from before it was opened */
  state: 'current' | 'done' | 'undone' | 'saved';
  /** goes to it; absent when it can't be gone to */
  go?: () => void;
  /** the × that takes it away on its own (a repair), and why it can't be used now, when it can't */
  remove?: { run: () => void; blocked?: string | null };
}

export interface HistoryHost {
  rows(): HistoryRow[];
  /** the line under the list */
  info(): string;
  /** a small picture of the work as it shows now (PNG bytes), or null */
  picture(): Promise<Uint8Array | null>;
  /** the step the work is at, to keep a picture with, when it is the paint's and has none yet */
  thumbTarget(): { key: string; set(url: string): void } | null;
  /** whether a stroke is under way (no pictures then) */
  busy(): boolean;
}

/** The icon of a paint step, from its name (Brush · colour 3, Fill part · colour 2, Stamp…). */
export function paintStepIcon(label: string): IconName {
  const l = label.toLowerCase();
  if (l === 'start') return 'opened';
  if (l.startsWith('brush')) return 'brush';
  if (l.startsWith('fill part') || l.startsWith('whole part')) return 'wholePart';
  if (l.startsWith('fill')) return 'fill';
  if (l.startsWith('stamp')) return 'stamp';
  if (l.startsWith('text')) return 'text';
  if (l.includes('photo')) return 'photo';
  if (l.includes('texture')) return 'texture';
  if (l.startsWith('colour') || l.includes('palette') || l.includes('merge')) return 'spool';
  if (l.includes('erase') || l.includes('clean')) return 'erase';
  if (l.includes('band') || l.includes('layer')) return 'layers';
  return 'paint';
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const STATE_TIP: Record<HistoryRow['state'], string> = {
  current: 'The work is at this step now',
  done: 'Go back to the work right after this step',
  undone: 'Undone: go forward to the work after this step again',
  saved: 'Done before the project was opened: Undo reaches back to when it was opened',
};

export class HistoryPanel {
  private timer = 0;
  private shotTimer = 0;
  private urls: string[] = [];
  private shooting = false;
  private currentRows = new Map<string, HistoryRow>();

  constructor(private list: HTMLElement, private info: HTMLElement | null, private host: HistoryHost) {}

  /** The work changed (a step, an Undo, a Redo, another model): the list again soon, and a picture of a paint step once it settles. */
  changed(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.render(), 120);
    clearTimeout(this.shotTimer);
    this.shotTimer = window.setTimeout(() => void this.shoot(), 700);
  }

  private async shoot() {
    const target = this.host.thumbTarget();
    if (!target || this.shooting) return;
    if (this.host.busy()) { this.changed(); return; }
    this.shooting = true;
    try {
      const png = await this.host.picture();
      if (!png || this.host.thumbTarget()?.key !== target.key) return;
      const url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
      this.urls.push(url);
      target.set(url);
      this.render();
    } catch { /* no picture this time */ } finally { this.shooting = false; }
  }

  render(): void {
    clearTimeout(this.timer);
    const rows = this.host.rows();
    this.currentRows = new Map(rows.map((r) => [r.key, r]));
    if (!rows.length) {
      this.list.replaceChildren(h('li', { class: 'muted small' }, 'Open a model and each step you take shows here.'));
      if (this.info) this.info.textContent = '';
      return;
    }
    const items = rows.map((r) => {
      const go = r.go;
      const button = h('button', {
        type: 'button', class: 'history-step', 'aria-current': r.state === 'current' ? 'step' : 'false', 'data-key': r.key,
        title: `${r.title ? `${r.title}. ` : ''}${STATE_TIP[r.state]}`,
        'aria-disabled': !go && r.state !== 'current' ? 'true' : undefined,
        onclick: () => { const live = this.currentRows.get(r.key); if (live && live.state !== 'current') live.go?.(); },
      },
      h('span', { class: 'history-icon', 'aria-hidden': 'true' }, icon(r.icon, 16)),
      h('span', { class: 'history-text' },
        h('span', { class: 'history-label' }, r.label),
        h('span', { class: 'history-time small muted' }, [r.note, r.state === 'current' ? (r.at ? `now, ${time(r.at)}` : 'now') : r.at ? time(r.at) : r.state === 'saved' ? 'before it was opened' : ''].filter(Boolean).join(' · '))),
      r.thumb ? h('img', { src: r.thumb, alt: '', width: '32', height: '32' }) : h('span', { class: 'history-blank' }));
      const remove = r.remove;
      const x = remove ? h('button', {
        type: 'button', class: 'history-x', title: remove.blocked ?? 'Take this step away, keeping what came after it', 'aria-label': 'Take this step away',
        disabled: remove.blocked ? true : undefined, onclick: () => { const live = this.currentRows.get(r.key)?.remove; if (live && !live.blocked) live.run(); },
      }, icon('close', 14)) : null;
      return h('li', { class: `${r.state}${x ? ' removable' : ''}`, 'data-icon-name': r.icon }, button, x);
    });
    // A delayed update with the same rows must not remove a button under the pointer or keyboard focus.
    const unchanged = this.list.children.length === items.length && items.every((item, i) => item.isEqualNode(this.list.children[i]));
    if (!unchanged) {
      this.list.replaceChildren(...items);
      // Scene, Model and Variants share the scrolling panel with History.
      // Do not scroll them out from under the pointer when a delayed update
      // adds a step. Follow the current row only while History is in use.
      if (this.list.closest('#scene-history')?.matches(':hover, :focus-within')) {
        this.list.querySelector('li.current')?.scrollIntoView({ block: 'nearest' });
      }
    }
    if (this.info) this.info.textContent = this.host.info();
  }

  /** Forgets the pictures (another model). */
  clear(): void {
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
    this.render();
  }
}
