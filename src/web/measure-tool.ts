// The Measure tool: click two points on the model for the distance between
// them, straight across and over the surface (core/measure.ts); a third click
// starts again. The points and the line show on the overlay as the view turns.

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { PaintView } from './paint-view.ts';
import type { Picker } from './pick.ts';
import { measure, mm, type Measurement } from '../core/measure.ts';
import type { Vec3 } from '../core/surface-map.ts';

interface Point { face: number; weights: [number, number, number]; at: Vec3 }

export class MeasureTool {
  private points: Point[] = [];
  private result: Measurement | null = null;
  private stage: Stage;
  private paint: () => PaintView | null;
  private picker: () => Picker | null;
  private show: (text: string) => void;

  constructor(stage: Stage, paint: () => PaintView | null, picker: () => Picker | null, show: (text: string) => void) {
    this.stage = stage; this.paint = paint; this.picker = picker; this.show = show;
  }

  get measurement(): Measurement | null { return this.result; }

  clear(): void {
    this.points = [];
    this.result = null;
    this.show('Click two points on the model.');
  }

  click(x: number, y: number): void {
    const p = this.picker(), paint = this.paint(), st = this.stage;
    const hit = p?.hit(st.camera, x, y, st.width, st.height);
    if (!hit || !paint) { this.show('Click the model to measure on it.'); return; }
    if (this.points.length >= 2) { this.points = []; this.result = null; }
    this.points.push({ face: hit.face, weights: hit.weights, at: hit.point.toArray() as Vec3 });
    if (this.points.length < 2) { this.show('Now click the second point.'); return; }
    const [a, b] = this.points;
    this.result = measure(paint.mesh, a.face, a.weights, b.face, b.weights, { adjacency: paint.faceAdjacency });
    const r = this.result;
    this.show(`Straight: ${mm(r.straight)} (X ${r.delta[0].toFixed(1)}, Y ${r.delta[1].toFixed(1)}, Z ${r.delta[2].toFixed(1)}). `
      + (r.surface === null ? 'Over the surface: the points are not joined near enough to follow it.' : `Over the surface: about ${mm(r.surface)}.`));
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.points.length) return;
    const st = this.stage, v = new THREE.Vector3();
    const scr = (p: Vec3): [number, number] => { v.set(p[0], p[1], p[2]).project(st.camera); return [((v.x + 1) / 2) * st.width, ((1 - v.y) / 2) * st.height]; };
    const s = this.points.map((p) => scr(p.at));
    ctx.save();
    ctx.strokeStyle = '#4ab3f2'; ctx.fillStyle = '#4ab3f2'; ctx.lineWidth = 2;
    if (s.length === 2) { ctx.beginPath(); ctx.moveTo(...s[0]); ctx.lineTo(...s[1]); ctx.stroke(); }
    for (const p of s) { ctx.beginPath(); ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2); ctx.fill(); }
    if (this.result && s.length === 2) {
      const text = `${mm(this.result.straight)}${this.result.surface !== null ? ` · over the surface ${mm(this.result.surface)}` : ''}`;
      ctx.font = '12px system-ui, sans-serif';
      const w = ctx.measureText(text).width;
      const mx = (s[0][0] + s[1][0]) / 2, my = (s[0][1] + s[1][1]) / 2 - 10;
      ctx.fillStyle = 'rgba(20,22,26,0.75)';
      ctx.fillRect(mx - w / 2 - 5, my - 12, w + 10, 17);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, mx - w / 2, my);
    }
    ctx.restore();
  }
}
