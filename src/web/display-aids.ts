// The display aids beside the ways to show the model, under the view:
// Wireframe draws the model's triangle edges over whatever is shown, and
// Overhangs shades each face by how far it leans out over empty space (the
// heatmap Print Review's checks draw, from core/orient.ts), green to red past
// the overhang the printer is set to take. Both are drawn as helpers of the
// view (left out of pictures and saved files) and follow the model as it
// changes.

import * as THREE from 'three';
import type { Stage } from './stage.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import { overhangAngles } from '../core/orient.ts';
import { heat, Overlay } from './print-tab.ts';
import { onPrinter, printer } from './printer.ts';
import { edgeIndex } from './display-math.ts';

/** above this many triangles the wireframe is not drawn: too many lines to see anything, and slow to make */
export const WIREFRAME_LIMIT = 1_500_000;

export interface AidsHost {
  stage: Stage;
  /** the model shown, to draw over (null: none, or not shown as itself now, such as while cut pieces show) */
  mesh(): IndexedMesh | null;
  status(text: string): void;
}

/** Lines along every triangle's edges, drawn a hair in front of the surface so they win over it. */
export const WIRE_MATERIAL = () => new THREE.ShaderMaterial({
  uniforms: { colour: { value: new THREE.Color(0x14171c) }, opacity: { value: 0.55 } },
  // pulled towards the camera by a fraction of its distance: the same place on the screen, nearer in depth
  // (in the flat view only the depth is pulled in: scaling across would move it on the screen)
  vertexShader: 'void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); if (isOrthographic) mv.z *= 0.998; else mv.xyz *= 0.998; gl_Position = projectionMatrix * mv; }',
  fragmentShader: 'uniform vec3 colour; uniform float opacity; void main() { gl_FragColor = vec4(colour, opacity); }',
  transparent: true,
  depthWrite: false,
});

export class DisplayAids {
  private wire: THREE.LineSegments | null = null;
  private wireOn = false;
  private overhangOn = false;
  private overlay: Overlay;
  private drawnFor: { wire: IndexedMesh | null; heat: IndexedMesh | null; limit: number } = { wire: null, heat: null, limit: 0 };
  private buttons: { wire: HTMLButtonElement; overhang: HTMLButtonElement };
  /** after either is turned on or off */
  onChange: (() => void) | null = null;

  constructor(private host: AidsHost, wire: HTMLButtonElement, overhang: HTMLButtonElement) {
    this.overlay = new Overlay(host.stage);
    this.buttons = { wire, overhang };
    wire.addEventListener('click', () => this.setWireframe(!this.wireOn));
    overhang.addEventListener('click', () => this.setOverhangs(!this.overhangOn));
    // the overhang the printer takes is set on Print Review
    onPrinter(() => { if (this.overhangOn && this.drawnFor.limit !== printer().overhang) this.refresh(true); });
    this.renderButtons();
  }

  get wireframe(): boolean { return this.wireOn; }
  get overhangs(): boolean { return this.overhangOn; }

  setWireframe(on: boolean): void {
    const mesh = this.host.mesh();
    if (on && mesh && mesh.triangles.length / 3 > WIREFRAME_LIMIT) {
      this.host.status(`The wireframe isn't drawn for ${(mesh.triangles.length / 3).toLocaleString()} triangles: over ${WIREFRAME_LIMIT.toLocaleString()} the lines fill the view. Simplify on Remesh makes fewer.`);
      on = false;
    }
    this.wireOn = on;
    this.refresh(true);
    if (on) this.host.status('Wireframe: every triangle\'s edges drawn over the model.');
    this.onChange?.();
  }

  setOverhangs(on: boolean): void {
    this.overhangOn = on;
    this.refresh(true);
    this.onChange?.();
  }

  /**
   * Draws them again for the model as it is: `force` after its vertices
   * moved in place (resized, turned); otherwise only when another model or
   * mesh is shown, so it is cheap to call often (after every frame).
   */
  refresh(force = false): void {
    const mesh = this.host.mesh();
    let changed = force;
    // the wireframe
    const wantWire = this.wireOn && mesh && mesh.triangles.length / 3 <= WIREFRAME_LIMIT ? mesh : null;
    if (force || wantWire !== this.drawnFor.wire) {
      this.dropWire();
      if (wantWire) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(wantWire.positions, 3));
        g.setIndex(new THREE.BufferAttribute(edgeIndex(wantWire.triangles), 1));
        this.wire = new THREE.LineSegments(g, WIRE_MATERIAL());
        this.wire.name = 'wireframe';
        this.wire.renderOrder = 2;
        this.wire.frustumCulled = false;
        this.host.stage.extras.add(this.wire);
      }
      this.drawnFor.wire = wantWire;
      changed = true;
    }
    // the overhangs
    const wantHeat = this.overhangOn ? mesh : null;
    const limit = printer().overhang;
    if (force || wantHeat !== this.drawnFor.heat || (wantHeat && limit !== this.drawnFor.limit)) {
      this.overlay.clear();
      if (wantHeat) {
        const angles = overhangAngles(wantHeat);
        let past = 0;
        for (let f = 0; f < angles.length; f++) if (angles[f] > limit) past++;
        this.overlay.show(wantHeat, (f) => (angles[f] > 0 ? heat(angles[f], limit) : null));
        if (force) this.host.status(past
          ? `Overhangs: ${past.toLocaleString()} triangle${past === 1 ? '' : 's'} lean out more than ${limit}° (red) and need support; yellow is close, green is fine. The limit is set on Print Review.`
          : `Overhangs: nothing leans out more than ${limit}°, so it needs no support. The limit is set on Print Review.`);
      }
      this.drawnFor.heat = wantHeat;
      this.drawnFor.limit = limit;
      changed = true;
    }
    if (!changed) return;
    this.renderButtons();
    this.host.stage.render();
  }

  private dropWire() {
    if (!this.wire) return;
    this.host.stage.extras.remove(this.wire);
    this.wire.geometry.dispose();
    (this.wire.material as THREE.Material).dispose();
    this.wire = null;
  }

  private renderButtons() {
    for (const [b, on] of [[this.buttons.wire, this.wireOn], [this.buttons.overhang, this.overhangOn]] as const) {
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }
}
