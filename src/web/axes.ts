// The X, Y and Z arrows in the corner of the view (red, green, blue; Z up, as
// printers have it), turned as the camera looks: each frame the three axes
// are seen from the camera's angle and drawn as lines from the middle of an
// SVG, the ones pointing away dimmed and drawn first.

import * as THREE from 'three';
import type { Stage } from './stage.ts';

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) } as const;
/** how long an arrow is, in the SVG's units, when it lies across the view */
const LENGTH = 30;

export class AxisGizmo {
  private last = '';
  private v = new THREE.Vector3();
  private m = new THREE.Matrix4();

  constructor(private stage: Stage, private svg: SVGSVGElement) {}

  /** The arrows as the camera looks now (cheap when nothing turned). */
  update(): void {
    const cam = this.stage.camera;
    cam.updateMatrixWorld();
    const inv = this.m.copy(cam.matrixWorld).invert();
    const key = inv.elements.slice(0, 11).map((e) => e.toFixed(3)).join(',');
    if (key === this.last) return;
    this.last = key;
    const order: [SVGGElement, number][] = [];
    for (const [name, axis] of Object.entries(AXES)) {
      const g = this.svg.querySelector<SVGGElement>(`[data-axis="${name}"]`);
      if (!g) continue;
      // in the camera's frame: x right, y up, z towards the viewer
      const d = this.v.copy(axis).transformDirection(inv);
      const x = d.x * LENGTH, y = -d.y * LENGTH;
      const line = g.querySelector('line')!, dot = g.querySelector('circle')!, label = g.querySelector('text')!;
      line.setAttribute('x2', x.toFixed(1));
      line.setAttribute('y2', y.toFixed(1));
      dot.setAttribute('cx', x.toFixed(1));
      dot.setAttribute('cy', y.toFixed(1));
      label.setAttribute('x', x.toFixed(1));
      label.setAttribute('y', y.toFixed(1));
      g.classList.toggle('away', d.z < -0.05);
      order.push([g, d.z]);
    }
    // nearest last, so it is drawn over the others
    order.sort((a, b) => a[1] - b[1]);
    for (const [g] of order) this.svg.append(g);
  }
}
