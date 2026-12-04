// Faces of the model shown over it in a colour (what the Clean tab found or
// selected, a part hovered), and the face under the pointer, by the model's own
// face numbers. Both read the model's vertices as they are placed now.

import * as THREE from 'three';
import type { IndexedMesh } from '../core/mesh.ts';
import { TriangleIndex } from '../core/bvh.ts';
import type { Stage } from './stage.ts';
import { applySection, rayRange } from './section-clip.ts';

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
  /** faces a ray passes through (hidden in the view: one byte a face, non-zero), or null */
  skip: ArrayLike<number> | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private index: TriangleIndex | null = null;
  private made: { positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number } | null = null;

  /** The face under (x, y) of the view (pixels from its corner), its nearest corner, and where it was hit; null for none. */
  at(stage: Stage, mesh: IndexedMesh, stamp: number, x: number, y: number): { face: number; vertex: number; point: THREE.Vector3 } | null {
    if (!this.index || !this.made || this.made.positions !== mesh.positions || this.made.triangles !== mesh.triangles) this.index = new TriangleIndex(mesh);
    else if (this.made.stamp !== stamp) this.index.refit(); // the same arrays, moved (turned or resized)
    this.made = { positions: mesh.positions, triangles: mesh.triangles, stamp };
    this.index.skip = this.skip;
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


const ID_VERTEX = /* glsl */ `
flat varying vec3 vId;
void main() {
  int id = gl_VertexID / 3 + 1;
  vId = vec3(float(id & 255), float((id >> 8) & 255), float((id >> 16) & 255)) / 255.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const ID_FRAGMENT = /* glsl */ `flat varying vec3 vId; void main() { gl_FragColor = vec4(vId, 1.0); }`;

/**
 * The faces of the model that show in a part of the view (Box and Lasso):
 * the model drawn once more off-screen, each face in a colour that is its
 * number, over that part of the view only, and read back. Hidden faces are
 * left out, and with the section on, what it cuts away.
 */
export class FaceIdMap {
  private scene = new THREE.Scene();
  private mesh: THREE.Mesh;
  private made: { positions: ArrayLike<number>; triangles: ArrayLike<number>; stamp: number; hidden: ArrayLike<number> | null; hiddenKey: number } | null = null;

  constructor() {
    const material = new THREE.ShaderMaterial({ vertexShader: ID_VERTEX, fragmentShader: ID_FRAGMENT, side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.scene.background = new THREE.Color(0, 0, 0);
  }

  private geometry(mesh: IndexedMesh, stamp: number, hidden: ArrayLike<number> | null, hiddenKey: number) {
    const m = this.made;
    if (m && m.positions === mesh.positions && m.triangles === mesh.triangles && m.stamp === stamp && m.hidden === hidden && m.hiddenKey === hiddenKey) return;
    const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
    const out = new Float32Array(n * 9);
    for (let f = 0; f < n; f++) {
      if (hidden && hidden[f]) continue; // a point at the origin: drawn as nothing
      for (let k = 0; k < 3; k++) { const v = T[f * 3 + k] * 3; out[f * 9 + k * 3] = P[v]; out[f * 9 + k * 3 + 1] = P[v + 1]; out[f * 9 + k * 3 + 2] = P[v + 2]; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.made = { positions: mesh.positions, triangles: mesh.triangles, stamp, hidden, hiddenKey };
  }

  /**
   * The faces showing at the pixels of the box (x, y, w, h in the view's
   * pixels) that `inside` keeps (every one when left out): each face once.
   * `hiddenKey` changes whenever the hidden faces do.
   */
  faces(stage: Stage, mesh: IndexedMesh, stamp: number, hidden: ArrayLike<number> | null, hiddenKey: number, box: { x: number; y: number; w: number; h: number }, inside?: (x: number, y: number) => boolean): number[] {
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const w = Math.min(stage.width - x, Math.ceil(box.w)), h = Math.min(stage.height - y, Math.ceil(box.h));
    if (w <= 0 || h <= 0) return [];
    this.geometry(mesh, stamp, hidden, hiddenKey);
    const renderer = stage.renderer, camera = stage.camera;
    const target = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    camera.setViewOffset(stage.width, stage.height, x, y, w, h);
    applySection([this.scene]);
    const prev = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(prev);
    renderer.setClearColor(clear, alpha);
    camera.clearViewOffset();
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, px);
    target.dispose();
    const seen = new Set<number>();
    for (let row = 0; row < h; row++) {
      const sy = y + (h - 1 - row); // GL rows start at the bottom
      for (let col = 0; col < w; col++) {
        const i = (row * w + col) * 4;
        const id = (px[i] | (px[i + 1] << 8) | (px[i + 2] << 16)) - 1;
        if (id < 0 || seen.has(id)) continue;
        if (inside && !inside(x + col, sy)) continue;
        seen.add(id);
      }
    }
    return [...seen];
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.made = null; }
}
