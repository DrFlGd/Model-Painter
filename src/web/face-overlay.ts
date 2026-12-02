// Faces of the model shown over it in a colour (what the Clean tab found or
// picked, a part hovered), and the face under the pointer, by the model's own
// face numbers. Both read the model's vertices as they are placed now.

import * as THREE from 'three';
import type { IndexedMesh } from '../core/mesh.ts';
import type { Stage } from './stage.ts';

export class FaceOverlay {
  private mesh: THREE.Mesh;
  private stage: Stage;

  constructor(stage: Stage, colour = 0xff5a36) {
    this.stage = stage;
    const material = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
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

  dispose(): void {
    this.stage.extras.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Finds the face of the model under a point of the view. */
export class FaceFinder {
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  private ray = new THREE.Raycaster();
  private made: { positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number } | null = null;

  /** The face under (x, y) of the view (pixels from its corner), its nearest corner, and where it was hit; null for none. */
  at(stage: Stage, mesh: IndexedMesh, stamp: number, x: number, y: number): { face: number; vertex: number; point: THREE.Vector3 } | null {
    if (!this.made || this.made.positions !== mesh.positions || this.made.triangles !== mesh.triangles || this.made.stamp !== stamp) {
      const P = mesh.positions, T = mesh.triangles;
      const out = new Float32Array(T.length * 3);
      for (let i = 0; i < T.length; i++) out.set([P[T[i] * 3], P[T[i] * 3 + 1], P[T[i] * 3 + 2]], i * 3);
      this.mesh.geometry.dispose();
      this.mesh.geometry = new THREE.BufferGeometry();
      this.mesh.geometry.setAttribute('position', new THREE.BufferAttribute(out, 3));
      this.mesh.geometry.computeBoundingSphere();
      this.mesh.geometry.computeBoundingBox();
      this.made = { positions: mesh.positions, triangles: mesh.triangles, stamp };
    }
    this.ray.setFromCamera(new THREE.Vector2((x / stage.width) * 2 - 1, -(y / stage.height) * 2 + 1), stage.camera);
    const hit = this.ray.intersectObject(this.mesh, false)[0];
    if (!hit || hit.faceIndex === undefined || hit.faceIndex === null) return null;
    const f = hit.faceIndex;
    let vertex = mesh.triangles[f * 3], best = Infinity;
    for (let k = 0; k < 3; k++) {
      const v = mesh.triangles[f * 3 + k];
      const d = hit.point.distanceToSquared(new THREE.Vector3(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]));
      if (d < best) { best = d; vertex = v; }
    }
    return { face: f, vertex, point: hit.point };
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
