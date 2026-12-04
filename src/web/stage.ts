// The 3D view: renderer, camera (Z up, as printers and slicers have it),
// orbit controls, light, the build plate, and drawing only when something
// changed. The model is in millimetres at print size, standing on Z = 0.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { applySection, sectionPlane } from './section-clip.ts';
import { MOUSE_PRESETS, orbitControlsButton, viewAction, type MouseContext, type MousePreset } from './mouse-presets.ts';

/**
 * The ways to look at the model, as directions from it towards the camera
 * (Z up, the front facing −Y as the slicers have it). Straight down is tipped
 * a hair towards the front, so the view keeps the front at the bottom.
 */
export const VIEWS = {
  iso: new THREE.Vector3(0.45, -1, 0.6),
  front: new THREE.Vector3(0, -1, 0),
  back: new THREE.Vector3(0, 1, 0),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, -0.002, 1),
  /** straight up from under the plate, tipped a hair towards the front, so the front shows at the top */
  bottom: new THREE.Vector3(0, -0.002, -1),
} as const;
export type ViewName = keyof typeof VIEWS;

/**
 * The view drawn in two halves (side-by-side.ts): the scene twice from the
 * same camera, `left` and `right` each setting what shows before its side is
 * drawn (scissored to the left or the right of `at`, in CSS pixels from the
 * view's left), and `restore` putting it back after.
 */
export interface SplitDraw { at(): number; left(): void; right(): void; restore(): void }

/** The camera the view is drawn with: in perspective, or orthographic (flat, no vanishing point). */
export type ViewCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** the camera in perspective, and the flat one (Preferences, or the toggle by the view cube): one of them draws */
  readonly perspectiveCamera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);
  readonly orthographicCamera = new THREE.OrthographicCamera(-100, 100, 100, -100, 0.1, 100000);
  private active: ViewCamera = this.perspectiveCamera;
  readonly controls: OrbitControls;
  /** the lights that come from the viewer, moved to whichever camera draws */
  private viewerLights: THREE.Object3D[] = [];
  private cameraListeners = new Set<(camera: ViewCamera) => void>();
  /** the mouse: the preset chosen (mouse-presets.ts) and what holds the left button now */
  private preset: MousePreset = MOUSE_PRESETS[0];
  private mouse: MouseContext = { leftForTool: false, leftMoves: false };
  /** turn round the point under the pointer (Preferences) */
  orbitAtCursor = false;
  /** the point the view turns round while a turn started on the model goes on (its damping too), else null */
  private pivot: THREE.Vector3 | null = null;
  private lastTurn = new THREE.Quaternion();
  readonly content = new THREE.Group();
  /** helpers drawn in the view but not part of the model (the cut planes): left out of pictures and framing */
  readonly extras = new THREE.Group();
  private plate = new THREE.Group();
  private wanted = false;
  private host: HTMLElement;
  /** called after each frame (the overlay redraws then) */
  onFrame: (() => void) | null = null;
  /** called before anything is drawn (the paint catches up then, once a frame) */
  beforeDraw: (() => void) | null = null;
  /** set: the view is drawn split in two (side by side) */
  split: SplitDraw | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true; // the section view (section-clip.ts)
    host.prepend(this.renderer.domElement);
    for (const c of [this.perspectiveCamera, this.orthographicCamera]) c.up.set(0, 0, 1);
    this.camera.position.set(160, -220, 140);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.18;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true; // the wheel zooms towards what is under the mouse
    this.controls.addEventListener('change', () => { this.followPivot(); this.render(); });
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.4);
    hemi.position.set(0, 0, 1);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-0.6, -1, 1.4);
    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(1, 0.6, 0.4);
    this.viewerLights = [key, fill];
    this.camera.add(key, fill); // the light comes from the viewer, so every side shows its colours
    this.scene.add(hemi, this.camera, this.plate, this.content, this.extras);
    this.wireMouse(host);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.setTheme(document.documentElement.dataset.theme === 'dark');
    const loop = () => {
      requestAnimationFrame(loop);
      if (this.controls.enableDamping && this.controls.update()) this.wanted = true;
      if (!this.wanted) return;
      this.drawNow();
    };
    loop();
  }

  get width(): number { return this.host.clientWidth; }
  get height(): number { return this.host.clientHeight; }

  /** Draws again on the next frame. */
  render(): void { this.wanted = true; }

  /** Draws now (whole, or in two halves when split), rather than on the next frame. */
  drawNow(): void {
    this.wanted = false;
    this.beforeDraw?.();
    const s = this.split;
    // the section's plane on every material shown (section-clip.ts), again for each side of a split as it shows its look
    applySection([this.content, this.extras]);
    if (!s) this.renderer.render(this.scene, this.camera);
    else {
      const r = this.renderer, w = this.width, h = this.height;
      const x = Math.max(0, Math.min(w, Math.round(s.at())));
      r.setScissorTest(true);
      try {
        s.left();
        applySection([this.content, this.extras]);
        r.setScissor(0, 0, x, h);
        r.render(this.scene, this.camera);
        s.right();
        applySection([this.content, this.extras]);
        r.setScissor(x, 0, w - x, h);
        r.render(this.scene, this.camera);
      } finally {
        s.restore();
        r.setScissor(0, 0, w, h);
        r.setScissorTest(false);
      }
    }
    this.onFrame?.();
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.perspectiveCamera.aspect = w / h;
    this.perspectiveCamera.updateProjectionMatrix();
    const o = this.orthographicCamera, half = (o.top - o.bottom) / 2;
    o.left = -half * (w / h); o.right = half * (w / h);
    o.updateProjectionMatrix();
    this.render();
  }

  // ---------- the camera: perspective or orthographic ----------

  /** The camera the view is drawn with now. */
  get camera(): ViewCamera { return this.active; }
  get orthographic(): boolean { return this.active === this.orthographicCamera; }

  /** Called with the camera each time the view changes to the other one (the handles follow it). */
  onCamera(f: (camera: ViewCamera) => void): void { this.cameraListeners.add(f); }

  /** Half the height the view shows at the point it turns round, mm. */
  private halfHeight(): number {
    const c = this.active;
    if (c instanceof THREE.OrthographicCamera) return (c.top - c.bottom) / 2 / c.zoom;
    return c.position.distanceTo(this.controls.target) * Math.tan(THREE.MathUtils.degToRad(c.fov / 2));
  }

  /** The flat camera showing `half` mm above and below the middle, `dist` mm back from what it looks at. */
  private setOrtho(half: number, dist: number) {
    const o = this.orthographicCamera, aspect = this.perspectiveCamera.aspect;
    o.zoom = 1;
    o.top = half; o.bottom = -half;
    o.left = -half * aspect; o.right = half * aspect;
    o.near = Math.max(0.01, dist / 1000);
    o.far = dist * 100;
    o.updateProjectionMatrix();
  }

  /** How far back the flat camera stands so all of the model is in front of it, from the point it looks at. */
  private safeDistance(): number {
    const box = new THREE.Box3().setFromObject(this.content);
    if (box.isEmpty()) return 100;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    return sphere.center.distanceTo(this.controls.target) + sphere.radius * 1.5 + 1;
  }

  /**
   * Draws the view in perspective or orthographic, looking from where it
   * looks now with the model the same size on the screen.
   */
  setOrthographic(on: boolean): void {
    if (on === this.orthographic) return;
    const from = this.active, to: ViewCamera = on ? this.orthographicCamera : this.perspectiveCamera;
    const target = this.controls.target;
    const back = from.position.clone().sub(target);
    const dist = back.length();
    if (dist < 1e-9) back.set(0, -1, 0); else back.divideScalar(dist);
    const half = this.halfHeight();
    if (on) {
      const d = Math.max(dist, this.safeDistance());
      to.position.copy(target).addScaledVector(back, d);
      this.setOrtho(half, d);
    } else {
      const p = this.perspectiveCamera;
      const d = half / Math.tan(THREE.MathUtils.degToRad(p.fov / 2));
      p.position.copy(target).addScaledVector(back, d);
      p.near = Math.max(0.01, d / 1000);
      p.far = d * 100;
      p.updateProjectionMatrix();
    }
    to.up.copy(from.up);
    to.quaternion.copy(from.quaternion);
    for (const l of this.viewerLights) to.add(l);
    this.scene.remove(from);
    this.scene.add(to);
    this.active = to;
    this.controls.object = to;
    this.pivot = null;
    this.controls.update();
    this.lastTurn.copy(to.quaternion);
    for (const f of this.cameraListeners) f(to);
    this.render();
  }

  /** Screen pixels to the mm at `point` (the point the view turns round when none). */
  pixelsPerMm(point?: THREE.Vector3 | null): number {
    const c = this.active;
    if (c instanceof THREE.OrthographicCamera) return this.height / Math.max(1e-9, (c.top - c.bottom) / c.zoom);
    const d = Math.max(1e-3, c.position.distanceTo(point ?? this.controls.target));
    return this.height / 2 / (d * Math.tan(THREE.MathUtils.degToRad(c.fov / 2)));
  }

  /**
   * Where the line of sight to `point` starts: the camera in perspective;
   * orthographic, the point moved straight back to the camera's plane (every
   * line of sight is parallel there).
   */
  eyeFor(point: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    const c = this.active;
    if (!(c instanceof THREE.OrthographicCamera)) return out.copy(c.position);
    const look = c.getWorldDirection(new THREE.Vector3());
    return out.copy(point).addScaledVector(look, -point.clone().sub(c.position).dot(look));
  }

  /** The way the camera looks at `point` (unit length): from the camera in perspective, the view's own direction when flat. */
  lookTowards(point: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    const c = this.active;
    if (c instanceof THREE.OrthographicCamera) return c.getWorldDirection(out);
    return out.copy(point).sub(c.position).normalize();
  }

  /**
   * One eye for the whole view, for what tests which way faces turn: the
   * camera in perspective; orthographic, a point far back along the view, so
   * the lines from it are as good as parallel.
   */
  eye(out = new THREE.Vector3()): THREE.Vector3 {
    const c = this.active;
    if (!(c instanceof THREE.OrthographicCamera)) return out.copy(c.position);
    const far = Math.max(1e6, c.position.distanceTo(this.controls.target) * 1e4);
    return out.copy(this.controls.target).addScaledVector(c.getWorldDirection(new THREE.Vector3()), -far);
  }

  /**
   * The view as a camera in perspective would see it, for what is kept as an
   * eye and an angle (a recipe's stamp): the camera itself, or for the flat
   * view an eye far back with a narrow angle showing the same height.
   */
  perspectiveView(): { eye: THREE.Vector3; fov: number } {
    const c = this.active;
    if (!(c instanceof THREE.OrthographicCamera)) return { eye: c.position.clone(), fov: c.fov };
    const half = this.halfHeight(), far = half * 400;
    const eye = this.controls.target.clone().addScaledVector(c.getWorldDirection(new THREE.Vector3()), -far);
    return { eye, fov: THREE.MathUtils.radToDeg(2 * Math.atan(half / far)) };
  }

  // ---------- the mouse ----------

  /** The mouse controls chosen (Preferences). */
  setMousePreset(p: MousePreset): void { this.preset = p; this.applyMouse({ shift: false, ctrl: false }); }
  get mousePreset(): MousePreset { return this.preset; }

  /** What holds the left button now (a tool, or Move): the buttons follow. */
  setMouseContext(ctx: MouseContext): void { this.mouse = { ...ctx }; this.applyMouse({ shift: false, ctrl: false }); }
  get mouseContext(): MouseContext { return this.mouse; }

  /** Each button of the orbit controls set for the keys held (OrbitControls swaps turning and moving itself with them). */
  private applyMouse(keys: { shift: boolean; ctrl: boolean }) {
    const held = keys.shift || keys.ctrl;
    const value = (b: number) => orbitControlsButton(viewAction(this.preset, b, keys, this.mouse), held) as THREE.MOUSE;
    this.controls.mouseButtons = { LEFT: value(0), MIDDLE: value(1), RIGHT: value(2) };
  }

  private wireMouse(host: HTMLElement) {
    const canvas = this.renderer.domElement;
    // before the orbit controls see the press (on the canvas itself): its buttons as the preset and the keys held say,
    // and the point it turns round when that is the point under the pointer
    host.addEventListener('pointerdown', (e) => {
      this.pivot = null;
      if (e.target !== canvas) return;
      const keys = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
      this.applyMouse(keys);
      const button = e.pointerType === 'mouse' ? e.button : 0;
      if (!this.orbitAtCursor || viewAction(this.preset, button, keys, this.mouse) !== 'orbit') return;
      const r = canvas.getBoundingClientRect();
      this.pivot = this.pointAt(e.clientX - r.left, e.clientY - r.top);
      this.lastTurn.copy(this.camera.quaternion);
    }, { capture: true });
    // anything else moving the view (the wheel, a key, a button) ends turning round the point
    host.addEventListener('wheel', () => { this.pivot = null; }, { capture: true, passive: true });
    window.addEventListener('keydown', () => { this.pivot = null; }, { capture: true });
  }

  /**
   * The orbit controls turned the camera round the point it looks at; while
   * a turn round the point under the pointer goes on, the camera and that
   * point are slid so the turn was round that point instead.
   */
  private followPivot() {
    const q = this.camera.quaternion;
    if (this.pivot) {
      const turn = q.clone().multiply(this.lastTurn.clone().invert());
      const arm = this.pivot.clone().sub(this.controls.target);
      const shift = arm.clone().sub(arm.clone().applyQuaternion(turn));
      if (shift.lengthSq() > 1e-18) {
        this.camera.position.add(shift);
        this.controls.target.add(shift);
      }
    }
    this.lastTurn.copy(q);
  }

  private depthTarget: THREE.WebGLRenderTarget | null = null;
  private depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  private depthPixel = new Uint8Array(4);

  /**
   * The point of what shows under pixel (x, y) of the view (CSS pixels, y
   * down), or null over empty space: the scene's depth drawn at that one
   * pixel and read back, so it is right for anything drawn (the model, its
   * pieces, the section's cut).
   */
  pointAt(x: number, y: number): THREE.Vector3 | null {
    const w = this.width, h = this.height;
    if (!(x >= 0 && y >= 0 && x < w && y < h)) return null;
    const cam = this.active, r = this.renderer;
    this.depthTarget ??= new THREE.WebGLRenderTarget(1, 1);
    const plane = sectionPlane();
    this.depthMaterial.clippingPlanes = plane ? [plane] : null;
    const plate = this.plate.visible, extras = this.extras.visible, background = this.scene.background;
    const before = r.getRenderTarget(), clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    this.plate.visible = false;
    this.extras.visible = false;
    this.scene.background = null;
    this.scene.overrideMaterial = this.depthMaterial;
    cam.setViewOffset(w, h, Math.floor(x), Math.floor(y), 1, 1);
    try {
      r.setClearColor(0xffffff, 1);
      r.setRenderTarget(this.depthTarget);
      r.clear();
      r.render(this.scene, cam);
      r.readRenderTargetPixels(this.depthTarget, 0, 0, 1, 1, this.depthPixel);
    } finally {
      cam.clearViewOffset();
      this.scene.overrideMaterial = null;
      this.scene.background = background;
      this.plate.visible = plate;
      this.extras.visible = extras;
      r.setRenderTarget(before);
      r.setClearColor(clear, alpha);
    }
    const [pr, pg, pb, pa] = this.depthPixel;
    if (pr === 255 && pg === 255 && pb === 255 && pa === 255) return null;
    // three.js's packDepthToRGBA undone (packing.glsl)
    const down = 255 / 256;
    const depth = (pr / 255) * down + (pg / 255) * (down / 256) + (pb / 255) * (down / 65536) + (pa / 255) / 16777216;
    if (!(depth < 0.99999)) return null;
    return new THREE.Vector3(((Math.floor(x) + 0.5) / w) * 2 - 1, -((Math.floor(y) + 0.5) / h) * 2 + 1, depth * 2 - 1).unproject(cam);
  }

  /** The build plate's squares in inches (25.4 mm) rather than 10 mm (Preferences, Units). */
  setPlateInches(on: boolean): void {
    if (this.plateInches === on) return;
    this.plateInches = on;
    this.setPlate(this.plateSize);
  }
  private plateInches = false;

  setTheme(dark: boolean): void {
    // the view's ground is the theme's --view when it has one
    let ground: THREE.Color | null = null;
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--view').trim();
      if (/^(#[0-9a-f]{3,8}|rgba?\()/i.test(v)) ground = new THREE.Color(v);
    } catch { /* the colour below */ }
    this.scene.background = ground ?? new THREE.Color(dark ? 0x16191e : 0xeef0f3);
    this.plateColours = dark ? [0x2c323b, 0x22272e] : [0xc9ced6, 0xdde1e6];
    this.setPlate(this.plateSize);
    this.render();
  }

  private plateColours: [number, number] = [0xc9ced6, 0xdde1e6];
  private plateSize = 200;

  /** The build plate under the model: a grid of 10 mm squares, a little bigger than the model's footprint. */
  setPlate(size: number): void {
    this.plateSize = size;
    for (const c of [...this.plate.children]) { this.plate.remove(c); (c as THREE.LineSegments).geometry?.dispose(); }
    const step = this.plateInches ? (size * 1.4 > 600 ? 127 : 25.4) : size * 1.4 > 600 ? 50 : 10;
    const squares = Math.max(2, Math.ceil(Math.max(50, size * 1.4) / (step * 2)) * 2);
    const s = squares * step;
    const grid = new THREE.GridHelper(s, squares, this.plateColours[0], this.plateColours[1]);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.01;
    (grid.material as THREE.Material).depthWrite = false;
    this.plate.add(grid);
    this.render();
  }

  /** Shows or hides the build plate (pieces spread apart go below it). */
  setPlateVisible(on: boolean): void {
    if (this.plate.visible === on) return;
    this.plate.visible = on;
    this.render();
  }

  /**
   * Points the camera at a box with all of it in view: from `direction` (from
   * the box towards the camera; `true` keeps the way it looks now), else from
   * the front right, above.
   */
  frame(box: THREE.Box3, direction: boolean | THREE.Vector3 = false): void {
    if (box.isEmpty()) return;
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
    const p = this.perspectiveCamera;
    const vfov = THREE.MathUtils.degToRad(p.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * p.aspect);
    const dist = radius / Math.sin(Math.min(vfov, hfov) / 2) * 1.05;
    const dir = direction instanceof THREE.Vector3 ? direction.clone().normalize()
      : direction ? this.camera.position.clone().sub(this.controls.target).normalize() : VIEWS.iso.clone().normalize();
    this.pivot = null;
    this.camera.position.copy(centre).addScaledVector(dir, dist);
    if (this.camera instanceof THREE.OrthographicCamera) this.setOrtho(dist * Math.tan(vfov / 2), dist);
    else {
      p.near = Math.max(0.01, dist / 1000);
      p.far = dist * 100;
      p.updateProjectionMatrix();
    }
    this.controls.target.copy(centre);
    this.controls.update();
    this.render();
  }

  /**
   * A square picture of the content (the plate left out), as PNG bytes: the
   * slicers show it in their file lists. `object`: that alone instead (one
   * not in the view, such as a piece laid flat to print).
   */
  async thumbnail(size = 512, object?: THREE.Object3D): Promise<Uint8Array> {
    this.beforeDraw?.();
    let scene = this.scene;
    if (object) {
      scene = new THREE.Scene();
      const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.4);
      hemi.position.set(0, 0, 1);
      scene.add(hemi, object);
    }
    const box = new THREE.Box3().setFromObject(object ?? this.content);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100000);
    cam.up.set(0, 0, 1);
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(15)) * 1.02;
    cam.position.copy(centre).addScaledVector(new THREE.Vector3(0.45, -1, 0.55).normalize(), dist);
    cam.near = dist / 100; cam.far = dist * 10;
    cam.lookAt(centre);
    cam.updateProjectionMatrix();
    const light = new THREE.DirectionalLight(0xffffff, 1.6);
    light.position.set(-0.6, -1, 1.4);
    cam.add(light);
    const target = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    const background = this.scene.background;
    this.scene.background = null;
    const plate = this.plate.visible, content = this.content.visible;
    this.plate.visible = false;
    this.extras.visible = false;
    this.content.visible = true;
    scene.add(cam);
    const clear = this.renderer.getClearAlpha();
    this.renderer.setClearAlpha(0);
    // the whole model, not the section shown in the view
    this.renderer.localClippingEnabled = false;
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(scene, cam);
    const px = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, size, size, px);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearAlpha(clear);
    this.renderer.localClippingEnabled = true;
    scene.remove(cam);
    if (object) scene.remove(object);
    this.scene.background = background;
    this.plate.visible = plate;
    this.extras.visible = true;
    this.content.visible = content;
    target.dispose();
    this.render();
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const g = canvas.getContext('2d')!;
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    g.putImageData(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array();
  }
}
