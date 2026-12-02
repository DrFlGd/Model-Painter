// The History panel: every undo step of the paint (core/paint-model.ts keeps
// them as a tree) with its name and a small picture of the model after it.
// Click a step to go back (or forward) to it. Painting after going back
// starts a branch; the steps left behind stay in the list, indented under the
// step they branched from, and a click brings them back too. The pictures
// are taken a moment after the paint stops changing.

import type { PaintModel } from '../core/paint-model.ts';
import { h } from './prepare-image.ts';
import './infra.css';

export interface HistoryHost {
  paint(): PaintModel | null;
  /** a small picture of the paint as it shows now (PNG bytes), or null */
  picture(): Promise<Uint8Array | null>;
  /** after a click moved the paint to another step (the palette and the numbers catch up) */
  went(): void;
  /** whether a stroke is under way (no pictures then) */
  busy(): boolean;
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export class HistoryPanel {
  private timer = 0;
  private shotTimer = 0;
  private urls: string[] = [];
  private shooting = false;

  constructor(private list: HTMLElement, private info: HTMLElement | null, private host: HistoryHost) {}

  /** The paint changed (a step, undo, redo, another model): the list again soon, and a picture of the step once it settles. */
  changed(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.render(), 120);
    clearTimeout(this.shotTimer);
    this.shotTimer = window.setTimeout(() => void this.shoot(), 700);
  }

  private async shoot() {
    const paint = this.host.paint();
    if (!paint || this.shooting) return;
    if (this.host.busy()) { this.changed(); return; }
    const head = paint.historyHead;
    const entry = paint.history().find((e) => e.id === head);
    if (!entry || entry.thumb) return;
    this.shooting = true;
    try {
      const png = await this.host.picture();
      if (!png || paint !== this.host.paint() || paint.historyHead !== head) return;
      const url = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
      this.urls.push(url);
      paint.setThumb(url, head);
      this.render();
    } catch { /* no picture this time */ } finally { this.shooting = false; }
  }

  render(): void {
    const paint = this.host.paint();
    if (!paint) {
      this.list.replaceChildren(h('li', { class: 'muted small' }, 'Paint something and each step shows here.'));
      if (this.info) this.info.textContent = '';
      return;
    }
    const steps = paint.history();
    this.list.replaceChildren(...steps.map((e, i) => {
      const button = h('button', {
        type: 'button', class: 'history-step', 'aria-current': e.current ? 'step' : 'false',
        title: e.current ? 'The paint as it is now' : e.undone ? `Bring back the paint after this step (${e.depth ? 'a branch left behind' : 'undone'})` : 'Go back to the paint after this step',
        onclick: () => { if (!e.current && paint.goTo(e.id)) { this.host.went(); this.render(); } },
      },
      e.thumb ? h('img', { src: e.thumb, alt: '', width: '40', height: '40' }) : h('span', { class: 'history-blank' }),
      h('span', { class: 'history-label' }, i === 0 ? (e.label === 'Start' ? 'Start' : `${e.label} (oldest kept)`) : e.label),
      h('span', { class: 'history-time small muted' }, time(e.at)));
      const li = h('li', { class: `${e.current ? 'current' : ''} ${e.undone ? 'undone' : ''} ${e.depth ? 'branch' : ''}`.trim() }, button);
      li.style.setProperty('--depth', String(e.depth));
      return li;
    }));
    const mb = paint.historySize / (1024 * 1024);
    const branches = steps.filter((e) => e.depth > 0).length;
    if (this.info) this.info.textContent = `${steps.length - 1} step${steps.length === 2 ? '' : 's'}${branches ? `, ${branches} on branches left behind` : ''}, ${mb < 1 ? '< 1' : mb.toFixed(0)} MB. The oldest go first past 100 steps back.`;
    this.list.querySelector('li.current')?.scrollIntoView({ block: 'nearest' });
  }

  /** Forgets the pictures (another model). */
  clear(): void {
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
    this.render();
  }
}
