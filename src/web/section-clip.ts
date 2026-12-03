// The section's plane as the view and the tools see it (section.ts sets it):
// every material drawn in the view's content and helpers is clipped by it
// (three.js's own clipping; the app's own shaders get its few lines put in),
// except what is marked `userData.noSection` (handles and gizmos, which must
// stay whole to be used), and the rays the tools pick with start past the
// cut-away side, so a click lands on the surface that shows.

import * as THREE from 'three';
import { keptInterval, type HalfSpace } from '../core/section.ts';

/** The plane while the section is on (points with normal · p + constant < 0 are cut away), else null. */
let plane: THREE.Plane | null = null;
let planes: THREE.Plane[] = [];
/** materials given the plane, to take it off again */
const clipped = new Set<THREE.Material>();
const PATCHED = 'sectionClip';

export function sectionPlane(): THREE.Plane | null { return plane; }

/** The plane as core/section.ts has it, or null. */
export function sectionHalfSpace(): HalfSpace | null {
  return plane ? { normal: [plane.normal.x, plane.normal.y, plane.normal.z], constant: plane.constant } : null;
}

export function setSectionPlane(p: THREE.Plane | null): void {
  if (p && plane) { plane.copy(p); return; }
  plane = p ? p.clone() : null;
  planes = plane ? [plane] : [];
}

/** Whether a point (world) shows: on the kept side, or no section. */
export function keeps(p: THREE.Vector3): boolean {
  return !plane || plane.distanceToPoint(p) >= 0;
}

/**
 * The part of a ray (world, or in the space `toLocal` takes the plane to)
 * the tools may hit: [near, far], or null where all of it is cut away.
 */
export function rayRange(origin: ArrayLike<number>, direction: ArrayLike<number>, near = 0, far = Infinity, toLocal?: THREE.Matrix4): [number, number] | null {
  if (!plane) return [near, far];
  const p = toLocal ? plane.clone().applyMatrix4(toLocal) : plane;
  return keptInterval({ normal: [p.normal.x, p.normal.y, p.normal.z], constant: p.constant }, origin, direction, near, far);
}

/**
 * The few lines three.js's clipping needs, put into one of the app's own
 * shaders (built-in materials have them already): the point's place in the
 * camera's space passed on, and the fragment discarded on the cut-away side.
 */
export function clipShader(vertex: string, fragment: string): { vertex: string; fragment: string } {
  const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
  const end = vertex.lastIndexOf('}');
  const v = `#include <clipping_planes_pars_vertex>\n${vertex.slice(0, end)}\n#if NUM_CLIPPING_PLANES > 0\n  vClipPosition = -(modelViewMatrix * vec4(position, 1.0)).xyz;\n#endif\n${vertex.slice(end)}`;
  const f = `#include <clipping_planes_pars_fragment>\n${fragment.replace(main, (m) => `${m}\n#include <clipping_planes_fragment>\n`)}`;
  return { vertex: v, fragment: f };
}

function clip(m: THREE.Material) {
  if (m.clippingPlanes === planes) return;
  if ((m as THREE.ShaderMaterial).isShaderMaterial && !m.userData[PATCHED]) {
    const s = m as THREE.ShaderMaterial;
    const { vertex, fragment } = clipShader(s.vertexShader, s.fragmentShader);
    s.vertexShader = vertex;
    s.fragmentShader = fragment;
    s.clipping = true;
    s.userData[PATCHED] = true;
    s.needsUpdate = true;
  }
  m.clippingPlanes = planes;
  clipped.add(m);
}

/**
 * Gives every material under `roots` the plane (or takes it off when the
 * section is off): called before each frame is drawn, so what is added to
 * the view later is clipped too. Cheap: a walk over the few objects there.
 */
export function applySection(roots: THREE.Object3D[]): void {
  if (!plane) {
    if (!clipped.size) return;
    for (const m of clipped) m.clippingPlanes = null;
    clipped.clear();
    return;
  }
  const walk = (o: THREE.Object3D) => {
    if (o.userData.noSection) return;
    const material = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (material) for (const m of Array.isArray(material) ? material : [material]) clip(m);
    for (const c of o.children) walk(c);
  };
  for (const r of roots) walk(r);
}
