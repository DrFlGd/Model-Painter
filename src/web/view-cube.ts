// The view cube in the top right corner of the view: a small cube turned as
// the camera looks (as axes.ts turns the X, Y and Z arrows), each face one of
// the `#views [data-view]` buttons, so a click on a face looks from that
// side. The faces are the real buttons (the keys, the View menu and the
// smoke tests press them too): each is placed on the cube by a CSS matrix
// from the camera's turn. Only the faces turned towards the viewer show; a
// cube is convex, so those never overlap and each takes its own clicks.
// The home button beside it (`data-view="iso"`) looks from the front right,
// above.

import * as THREE from 'three';
import type { Stage } from './stage.ts';

type V3 = readonly [number, number, number];
/**
 * Each face: its outward normal and the directions its label's right and
 * down point, in the model's space (Z up, the front towards −Y), as the
 * face is seen from straight in front of it (as its view looks).
 */
const FACES: Record<string, { n: V3; x: V3; y: V3 }> = {
  front: { n: [0, -1, 0], x: [1, 0, 0], y: [0, 0, -1] },
  back: { n: [0, 1, 0], x: [-1, 0, 0], y: [0, 0, -1] },
  left: { n: [-1, 0, 0], x: [0, -1, 0], y: [0, 0, -1] },
  right: { n: [1, 0, 0], x: [0, 1, 0], y: [0, 0, -1] },
  top: { n: [0, 0, 1], x: [1, 0, 0], y: [0, -1, 0] },
  bottom: { n: [0, 0, -1], x: [1, 0, 0], y: [0, 1, 0] },
};
/** a face turned further away than this (towards edge-on) is not shown */
const EDGE_ON = 0.06;

export class ViewCube {
  private last = '';
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private faces: [HTMLButtonElement, (typeof FACES)[string]][] = [];

  /** `root`: the element holding the face buttons (`button[data-view]` for each side); `size`: a face's width, px. */
  constructor(private stage: Stage, root: HTMLElement, private size = 54) {
    for (const b of root.querySelectorAll<HTMLButtonElement>('button[data-view]')) {
      const f = FACES[b.dataset.view ?? ''];
      if (f) this.faces.push([b, f]);
    }
  }

  /** The cube as the camera looks now (cheap when nothing turned). */
  update(): void {
    const cam = this.stage.camera;
    cam.updateMatrixWorld();
    const inv = this.m.copy(cam.matrixWorld).invert();
    const key = inv.elements.slice(0, 11).map((e) => e.toFixed(3)).join(',');
    if (key === this.last) return;
    this.last = key;
    const half = this.size / 2;
    // a direction in the model's space as the page draws it: x right, y down, z towards the viewer
    const page = (d: V3): [number, number, number] => {
      const c = this.v.set(d[0], d[1], d[2]).transformDirection(inv);
      return [c.x, -c.y, c.z];
    };
    for (const [b, f] of this.faces) {
      const x = page(f.x), y = page(f.y), n = page(f.n);
      const facing = n[2];
      const shown = facing > EDGE_ON;
      b.classList.toggle('away', !shown);
      b.tabIndex = shown ? 0 : -1;
      b.style.setProperty('--lit', facing.toFixed(2));
      // column-major: the face's right, its down, its normal, and its middle pushed out half the cube
      const m = [...x, 0, ...y, 0, ...n, 0, n[0] * half, n[1] * half, n[2] * half, 1];
      b.style.transform = `matrix3d(${m.map((e) => (Math.abs(e) < 1e-6 ? 0 : +e.toFixed(5))).join(',')})`;
    }
  }
}
