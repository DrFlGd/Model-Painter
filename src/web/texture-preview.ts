// Prepare texture's view of the model: the model in a small 3D view of its
// own inside the dialog, the texture being prepared shown as it will be
// painted (reduced to the colours kept, cleaned up) on the model's UVs, live
// as the settings change. Drag to turn it, scroll to zoom.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { TexturedView } from './textured.ts';
import type { Picture } from '../core/texpaint.ts';

export class ModelPreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100000);
  private controls: OrbitControls;
  private copy: ReturnType<TexturedView['preview']>;
  private frameAsked = false;
  private resize: ResizeObserver;
  /** pictures shown so far (on the host as data-shown too, for the smoke test) */
  shown = 0;

  constructor(private host: HTMLElement, model: TexturedView) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.append(this.renderer.domElement);
    this.copy = model.preview();
    this.camera.up.set(0, 0, 1);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.4);
    hemi.position.set(0, 0, 1);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-0.6, -1, 1.4);
    this.camera.add(key);
    this.scene.add(hemi, this.camera, this.copy.mesh);
    const dark = document.documentElement.dataset.theme === 'dark';
    this.scene.background = new THREE.Color(dark ? 0x1e2228 : 0xf1f3f6);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.draw());
    // from the front right, above, the whole model in view
    const box = new THREE.Box3().setFromObject(this.copy.mesh);
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(15)) * 1.05;
    this.camera.position.copy(centre).addScaledVector(new THREE.Vector3(0.45, -1, 0.6).normalize(), dist);
    this.camera.near = dist / 100; this.camera.far = dist * 10;
    this.controls.target.copy(centre);
    this.controls.update();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  private fit() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private draw() {
    if (this.frameAsked) return;
    this.frameAsked = true;
    requestAnimationFrame(() => { this.frameAsked = false; this.renderer.render(this.scene, this.camera); });
  }

  /** Material `material`'s texture as it will be painted. */
  show(material: number, picture: Picture): void {
    this.copy.setPicture(material, picture);
    this.shown++;
    this.host.dataset.shown = String(this.shown);
    this.draw();
  }

  dispose(): void {
    this.resize.disconnect();
    this.controls.dispose();
    this.copy.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
