// Faces of the model shown over it in a colour (what the Clean tab found or
// selected, a part hovered), and the face under the pointer, by the model's own
// face numbers. Both read the model's vertices as they are placed now.

import * as THREE from 'three';
import type { IndexedMesh } from '../core/mesh.ts';
import { TriangleIndex } from '../core/bvh.ts';
import type { Stage } from './stage.ts';
import { rayRange } from './section-clip.ts';

export class FaceOverlay {
  private mesh: THREE.Mesh;
  private stage: Stage;

  constructor(stage: Stage, colour = 0xff5a36, opacity = 0.55) {
    this.stage = stage;
    const material = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, side: THREE.DoubleSide, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    stage.extras.add(this.mesh);
  }

  /** Shows `faces` of `mesh` (none: hides it). */
  show(mesh: IndexedMesh | null, faces: ArrayLike<number> | null): void {
    const g = new THREE.BufferGeometry();
    if (mesh && faces && faces.length) {
      const P = mesh.positions, T = mesh.triangles;
      const out = new Float32Array(faces.length * 9);
      for (let i = 0; i < faces.length; i++) for (let k = 0; k < 3; k++) { const v = T[faces[i] * 3 + k] * 3; out.set([P[v], P[v + 1], P[v + 2]], i * 9 + k * 3); }
      g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    }
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = !!(faces && faces.length);
    this.stage.render();
  }

  /** Draws in another colour (a CSS colour: the theme's, read when shown). */
  colour(css: string): void {
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    if (css && m.userData.css !== css) { m.color.setStyle(css); m.userData.css = css; }
  }

  dispose(): void {
    this.stage.extras.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Finds the face of the model under a point of the view (a ray into the model's triangle index, both sides). */
export class FaceFinder {
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private index: TriangleIndex | null = null;
  private made: { positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number } | null = null;

  /** The face under (x, y) of the view (pixels from its corner), its nearest corner, and where it was hit; null for none. */
  at(stage: Stage, mesh: IndexedMesh, stamp: number, x: number, y: number): { face: number; vertex: number; point: THREE.Vector3 } | null {
    if (!this.index || !this.made || this.made.positions !== mesh.positions || this.made.triangles !== mesh.triangles) this.index = new TriangleIndex(mesh);
    else if (this.made.stamp !== stamp) this.index.refit(); // the same arrays, moved (turned or resized)
    this.made = { positions: mesh.positions, triangles: mesh.triangles, stamp };
    this.ray.setFromCamera(this.ndc.set((x / stage.width) * 2 - 1, -(y / stage.height) * 2 + 1), stage.camera);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    // with the section on, past what it cuts away
    const range = rayRange([o.x, o.y, o.z], [d.x, d.y, d.z]);
    if (!range) return null;
    const hit = this.index.raycast(o.x, o.y, o.z, d.x, d.y, d.z, range[0], range[1]);
    if (!hit) return null;
    const f = hit.face, P = mesh.positions, T = mesh.triangles;
    const point = this.ray.ray.at(hit.t, new THREE.Vector3());
    let vertex = T[f * 3], best = Infinity;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      const d2 = point.distanceToSquared(new THREE.Vector3(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]));
      if (d2 < best) { best = d2; vertex = v; }
    }
    return { face: f, vertex, point };
  }

  dispose(): void { this.index = null; this.made = null; }
}
