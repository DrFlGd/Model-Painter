// The dabs of a brush stroke, painted a frame's worth at a time. A fast
// pointer move asks for many dabs between its points; painting them all
// inside the move handler held the page up for as long as they took. Here
// they wait in a queue and each frame paints as many as fit in a budget of
// milliseconds, the rest the next frame, so the view keeps drawing while a
// stroke on a big model catches up. The stroke's end paints what is left.

export class DabQueue {
  private xs: number[] = [];
  private ys: number[] = [];
  private head = 0;
  private scheduled = false;
  /** dabs painted, and the time they took, since the counts were last read */
  painted = 0;
  spent = 0;

  /** `dab` paints at a pixel of the view; `after` runs after each frame's dabs (the view draws again). */
  constructor(private dab: (x: number, y: number) => void, private after: () => void = () => {}, private budget = 10) {}

  get waiting(): number { return this.xs.length - this.head; }

  /** A dab to paint at pixel (x, y). */
  add(x: number, y: number): void {
    this.xs.push(x); this.ys.push(y);
    if (!this.scheduled) { this.scheduled = true; requestAnimationFrame(() => this.run()); }
  }

  /** Paints every dab still waiting, now. */
  flush(): void { this.drain(Infinity); }

  /** Forgets the dabs waiting. */
  clear(): void { this.xs = []; this.ys = []; this.head = 0; }

  private run() {
    this.scheduled = false;
    this.drain(this.budget);
    if (this.waiting) { this.scheduled = true; requestAnimationFrame(() => this.run()); }
  }

  private drain(budget: number) {
    if (!this.waiting) return;
    const t0 = performance.now();
    let n = 0;
    // at least one a frame, however slow
    while (this.head < this.xs.length && (n === 0 || performance.now() - t0 < budget)) {
      const i = this.head++;
      this.dab(this.xs[i], this.ys[i]);
      n++;
    }
    if (this.head >= this.xs.length) this.clear();
    this.painted += n;
    this.spent += performance.now() - t0;
    this.after();
  }
}
