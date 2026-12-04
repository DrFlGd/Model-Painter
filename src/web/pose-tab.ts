// The Pose tab (Dark STL's Pose tab, core/pose): a rigged model's bones
// turned with rings on the model or with sliders, picked from a tree or by
// clicking the model, mirrored to the other side by their names, and reset;
// the file's animations played at any frame, a frame used as the pose; poses
// saved by name for the skeleton (in the browser and the project) and used on
// any model with it; and other models attached to bones, each a part of the
// model with its own paint. While a bone turns or an animation plays the
// model only moves; when it stops, the model is made again (posed, then
// cleaned), and every later step uses it.

import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { h } from './prepare-image.ts';
import { FaceFinder } from './face-overlay.ts';
import { boneAt, previewOf, type SourceControl } from './source.ts';
import { importModel } from '../core/import/index.ts';
import type { ImportedModel } from '../core/model.ts';
import {
  boneAxes, boneWorld, cleanBones, frameCount, mirrorBones, mirrorName, sideOf, skeletonSignature, turnAngles, turnFrame, turnMatrix,
  type Pose, type Rig,
} from '../core/pose/rig.ts';
import { mul3, quatOf3, transpose3 } from '../core/pose/mat4.ts';
import { checkPlace, emptyPlace, fitOf, MAX_ATTACHMENTS, type Attachment, type Place } from '../core/pose/attach.ts';
import { checkSavedList, deletePose, mergeSaved, poseOf, posesFor, savePose, type SavedPose } from '../core/pose/saved.ts';
import type { SourceState } from '../core/working.ts';
import { lengthUnit } from './units.ts';
import { lengthBox } from './length-boxes.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const POSES_KEY = 'model-painter-poses';
const AXES = ['x', 'y', 'z'] as const;

function storedPoses(): SavedPose[] {
  try { return checkSavedList(JSON.parse(localStorage.getItem(POSES_KEY) ?? '[]')); } catch { return []; }
}
function storePoses(list: SavedPose[]) {
  try { localStorage.setItem(POSES_KEY, JSON.stringify(list)); } catch { /* not kept */ }
}

export class PoseTab {
  private control: SourceControl;
  private active = false;
  private selected = -1;
  /** the pose shown while a bone is turned or an animation plays, before the model is made again */
  private pending: Pose | null = null;
  private playing = 0;
  private gizmo: TransformControls;
  private handle = new THREE.Object3D();
  private bones = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x2f8cff, depthTest: false, transparent: true, opacity: 0.85 }));
  private drag: { q0: THREE.Matrix3; t0: number[]; frame: number[] } | null = null;
  private finder = new FaceFinder();
  private down: { x: number; y: number } | null = null;
  private filter = '';

  constructor(control: SourceControl) {
    this.control = control;
    const stage = control.host.stage;
    this.gizmo = new TransformControls(stage.camera, stage.renderer.domElement);
    stage.onCamera((c) => { this.gizmo.camera = c; }); // the flat view or perspective (Preferences)
    this.gizmo.setMode('rotate');
    this.gizmo.setSpace('local');
    this.gizmo.setSize(0.75);
    this.gizmo.enabled = false;
    this.bones.renderOrder = 10;
    this.bones.visible = false;
    stage.extras.add(this.handle, this.bones);
    // the bones and the rings stay whole under the section view
    this.handle.userData.noSection = this.bones.userData.noSection = this.gizmo.getHelper().userData.noSection = true;
    this.gizmo.addEventListener('dragging-changed', (e) => {
      stage.controls.enabled = !e.value;
      if (e.value) this.startDrag(); else void this.endDrag();
    });
    this.gizmo.addEventListener('objectChange', () => this.dragged());
    this.gizmo.addEventListener('change', () => stage.render());
    control.onChange(() => { this.pending = null; this.render(); });
    this.wire();
  }

  // ---------- what is open ----------
  private rig(): Rig | null { return this.control.host.blocked() ? null : this.control.host.session()?.base.rig ?? null; }
  private posable(): boolean { const r = this.rig(); return !!r?.joints && !!r.weights; }
  private state(): SourceState | null { return this.control.host.session()?.state ?? null; }
  private pose(): Pose { return this.pending ?? this.state()?.pose ?? { animation: null, bones: {} }; }

  /** The model's place in the view: its quarter turns, its size and where it stands (view = R · k · x + shift). */
  private placing(): { R: number[]; k: number; shift: number[] } | null {
    const m = this.control.host.model();
    if (!m || !m.original.length) return null;
    const R = m.turn, k = m.scale, O = m.original, P = m.model.mesh.positions;
    const shift = [0, 1, 2].map((d) => P[d] - k * (R[d * 3] * O[0] + R[d * 3 + 1] * O[1] + R[d * 3 + 2] * O[2]));
    return { R, k, shift };
  }

  // ---------- the controls ----------
  private wire() {
    $('pose-animation').onchange = () => {
      const name = $<HTMLSelectElement>('pose-animation').value;
      const p = this.pose();
      void this.commit({ animation: name ? { name, frame: 0 } : null, bones: p.bones }, name ? `Posing it at the start of ${name}` : 'Back to the bind pose');
    };
    const frameInput = (done: boolean) => (e: Event) => {
      const p = this.pose();
      if (!p.animation) return;
      const f = Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0));
      const next: Pose = { animation: { name: p.animation.name, frame: f }, bones: p.bones };
      if (done) void this.commit(next, `Posing it at frame ${f}`); else this.preview(next);
    };
    $('pose-frame').addEventListener('input', frameInput(false));
    $('pose-frame').addEventListener('change', frameInput(true));
    $('pose-frame-num').addEventListener('change', frameInput(true));
    $('pose-play').onclick = () => this.play();
    for (const a of AXES) {
      const turn = (done: boolean) => (e: Event) => {
        const name = this.rig()?.names[this.selected];
        if (!name) return;
        const p = this.pose();
        const deg = [...(p.bones[name] ?? [0, 0, 0])] as [number, number, number];
        deg[AXES.indexOf(a)] = Number((e.target as HTMLInputElement).value) || 0;
        const next: Pose = { animation: p.animation, bones: cleanBones({ ...p.bones, [name]: deg }) };
        if (done) void this.commit(next, `Turning ${name}`); else this.preview(next);
      };
      $(`pose-${a}`).addEventListener('input', turn(false));
      $(`pose-${a}`).addEventListener('change', turn(true));
      $(`pose-${a}-num`).addEventListener('change', turn(true));
    }
    $('pose-mirror').onclick = () => {
      const rig = this.rig(), name = rig?.names[this.selected];
      if (!rig || !name) return;
      const partner = mirrorName(name, rig.names);
      if (!partner) return;
      const p = this.pose();
      void this.commit({ animation: p.animation, bones: mirrorBones(rig, p.bones, [name]) }, `Mirroring ${name} onto ${partner}`);
    };
    $('pose-mirror-all').onclick = () => {
      const rig = this.rig(), side = $<HTMLSelectElement>('pose-mirror-side').value as 'left' | 'right';
      if (!rig) return;
      const p = this.pose();
      const names = rig.names.filter((n) => sideOf(n, rig.names) === side);
      void this.commit({ animation: p.animation, bones: mirrorBones(rig, p.bones, names) }, `Mirroring the ${side} side onto the other`);
    };
    $('pose-reset-bone').onclick = () => {
      const name = this.rig()?.names[this.selected];
      if (!name) return;
      const p = this.pose();
      const bones = { ...p.bones };
      delete bones[name];
      void this.commit({ animation: p.animation, bones }, `Putting ${name} back`);
    };
    $('pose-reset').onclick = () => void this.commit({ animation: null, bones: {} }, 'Back to the bind pose');
    $<HTMLInputElement>('pose-filter').oninput = (e) => { this.filter = (e.target as HTMLInputElement).value.trim().toLowerCase(); this.renderBones(); };
    $('pose-save').onclick = () => this.saveAs();
    $<HTMLInputElement>('attach-file').onchange = (e) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.attach(file);
    };
    // a click on the model picks the bone that holds it most
    const view = this.control.host.view;
    view.addEventListener('pointerdown', (e) => { if (this.active && e.button === 0) this.down = { x: e.clientX, y: e.clientY }; }, { capture: true });
    view.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || !this.active || this.drag || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
      const r = view.getBoundingClientRect();
      this.pickAt(e.clientX - r.left, e.clientY - r.top);
    }, { capture: true });
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) this.stop();
    this.render();
  }

  /** The model's vertices changed from outside (its size or turn): the bones and rings follow. */
  moved(): void { if (this.active) this.showBones(); }

  // ---------- posing ----------
  private preview(pose: Pose) {
    const s = this.control.host.session(), m = this.control.host.model();
    if (!s || !m || !this.posable()) return;
    this.pending = pose;
    this.control.host.preview(previewOf(s, pose, m.original));
    this.showBones();
    this.renderValues();
  }

  private async commit(pose: Pose, what: string) {
    const s = this.state();
    if (!s) return;
    this.pending = pose;
    const ok = await this.control.commit({ ...s, pose: { animation: pose.animation ?? null, bones: cleanBones(pose.bones) } }, what);
    this.pending = null;
    if (ok) this.control.host.status(`${what}.`);
    this.render();
  }

  private play() {
    if (this.playing) { this.stop(); return; }
    const rig = this.rig(), p = this.pose();
    const anim = rig?.animations.find((a) => a.name === p.animation?.name);
    if (!rig || !anim) return;
    const frames = frameCount(anim);
    let frame = p.animation!.frame, last = performance.now();
    const step = (now: number) => {
      if (!this.playing) return;
      if (now - last >= 1000 / anim.fps) {
        frame = (frame + Math.max(1, Math.round((now - last) / (1000 / anim.fps)))) % frames;
        last = now;
        this.preview({ animation: { name: anim.name, frame }, bones: this.pose().bones });
      }
      this.playing = requestAnimationFrame(step);
    };
    this.playing = requestAnimationFrame(step);
    $('pose-play').textContent = 'Stop';
  }

  /** Stops playing: the frame it stopped at is the pose. */
  private stop() {
    if (!this.playing) return;
    cancelAnimationFrame(this.playing);
    this.playing = 0;
    $('pose-play').textContent = 'Play';
    const p = this.pending;
    if (p?.animation) void this.commit(p, `Posing it at frame ${p.animation.frame}`);
  }

  private pickAt(x: number, y: number) {
    const s = this.control.host.session(), m = this.control.host.model();
    if (!s || !m || !this.rig()) return;
    const stamp = m.model.mesh.positions[0] + m.model.mesh.positions[m.model.mesh.positions.length - 1] * 3;
    const hit = this.finder.at(this.control.host.stage, m.model.mesh, stamp, x, y);
    if (!hit) return;
    const b = boneAt(s, hit.vertex);
    if (b >= 0) this.select(b);
  }

  private select(b: number) {
    this.selected = b;
    this.render();
    $('pose-bones').querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- the rings on the model ----------
  private startDrag() {
    const rig = this.rig(), name = rig?.names[this.selected];
    if (!rig || !name) return;
    const pose = this.pose();
    this.drag = {
      q0: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(this.handle.quaternion)),
      t0: turnMatrix(pose.bones[name] ?? [0, 0, 0]),
      frame: turnFrame(rig, pose, this.selected),
    };
  }

  private dragged() {
    const rig = this.rig(), name = rig?.names[this.selected], d = this.drag, place = this.placing();
    if (!rig || !name || !d || !place) return;
    // the turn the rings made, in the view, then in the model, then about the bone's own axes
    const q = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(this.handle.quaternion));
    const rowMajor = (m: THREE.Matrix3) => { const e = m.elements; return [e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]]; };
    const deltaView = mul3(rowMajor(q), transpose3(rowMajor(d.q0)));
    const deltaModel = mul3(mul3(transpose3(place.R), deltaView), place.R);
    const t = mul3(mul3(mul3(transpose3(d.frame), deltaModel), d.frame), d.t0);
    const p = this.pose();
    this.preview({ animation: p.animation, bones: cleanBones({ ...p.bones, [name]: turnAngles(t) }) });
  }

  private async endDrag() {
    if (!this.drag) return;
    this.drag = null;
    const name = this.rig()?.names[this.selected];
    if (this.pending) await this.commit(this.pending, `Turning ${name}`);
  }

  /** The skeleton drawn over the model, and the rings on the bone chosen. */
  private showBones() {
    const rig = this.rig(), place = this.placing();
    const show = this.active && !!rig && !!place;
    this.bones.visible = show;
    if (!show) { this.gizmo.detach(); this.gizmo.enabled = false; this.control.host.stage.extras.remove(this.gizmo.getHelper()); this.control.host.stage.render(); return; }
    const world = boneWorld(rig!, this.pose());
    const at = (i: number) => {
      const x = world[i * 16 + 12], y = world[i * 16 + 13], z = world[i * 16 + 14], R = place!.R;
      return [0, 1, 2].map((d) => place!.k * (R[d * 3] * x + R[d * 3 + 1] * y + R[d * 3 + 2] * z) + place!.shift[d]);
    };
    const lines: number[] = [];
    rig!.parents.forEach((p, i) => { if (p >= 0) lines.push(...at(p), ...at(i)); });
    this.bones.geometry.dispose();
    this.bones.geometry = new THREE.BufferGeometry();
    this.bones.geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    if (this.selected >= 0 && this.selected < rig!.names.length && this.posable()) {
      if (!this.drag) {
        this.handle.position.fromArray(at(this.selected));
        const axes = mul3(place!.R, boneAxes(world, this.selected));
        const q = quatOf3(axes);
        this.handle.quaternion.set(q[0], q[1], q[2], q[3]);
        this.handle.updateMatrixWorld(true);
      }
      if (this.gizmo.object !== this.handle) this.gizmo.attach(this.handle);
      this.gizmo.enabled = true;
      this.control.host.stage.extras.add(this.gizmo.getHelper());
    } else {
      this.gizmo.detach();
      this.gizmo.enabled = false;
      this.control.host.stage.extras.remove(this.gizmo.getHelper());
    }
    this.control.host.stage.render();
  }

  // ---------- saved poses ----------
  private signature(): string | null { const r = this.rig(); return r ? skeletonSignature(r.names) : null; }

  private savedList(): SavedPose[] {
    const s = this.control.host.session(), sig = this.signature();
    if (!s || !sig) return [];
    return posesFor(mergeSaved(storedPoses(), s.poses), sig);
  }

  private saveAs() {
    const s = this.control.host.session(), sig = this.signature(), m = this.control.host.model();
    if (!s || !sig || !m) return;
    const name = $<HTMLInputElement>('pose-name').value;
    try {
      const list = savePose(mergeSaved(storedPoses(), s.poses), name, this.pose(), sig, m.model.name);
      storePoses(list);
      s.poses = posesFor(list, sig);
      this.control.host.status(`Saved the pose as ${name.trim()}: any model with this skeleton can use it.`);
      $<HTMLInputElement>('pose-name').value = '';
    } catch (e) { this.control.host.status(errorText(e)); }
    this.renderSaved();
  }

  private renderSaved() {
    const rig = this.rig();
    const list = rig ? this.savedList() : [];
    $('pose-saved').replaceChildren(...list.map((p) => {
      const use = h('button', { type: 'button', title: 'Pose the model so' }, 'Use');
      use.onclick = () => void this.commit(poseOf(p, rig!.names, rig!.animations.map((a) => a.name)), `Posing it as ${p.name}`);
      const del = h('button', { type: 'button', title: 'Forget this pose', 'aria-label': 'Forget this pose' }, '×');
      del.onclick = () => {
        const s = this.control.host.session();
        storePoses(deletePose(storedPoses(), p.name, p.skeleton));
        if (s) s.poses = deletePose(s.poses, p.name, p.skeleton);
        this.renderSaved();
      };
      const what = [p.animation ? `${p.animation}, frame ${p.frame}` : 'bind pose', plural(Object.keys(p.bones).length, 'bone') + ' turned', p.label && p.label !== this.control.host.model()?.model.name ? `from ${p.label}` : ''].filter(Boolean).join('; ');
      return h('li', null, h('span', null, p.name, h('small', null, what)), use, del);
    }));
    $('pose-saved-none').classList.toggle('hidden', list.length > 0);
  }

  // ---------- attached models ----------
  private async attach(file: File) {
    const s = this.control.host.session(), st = this.state();
    if (!s || !st) return;
    if (st.attachments.length >= MAX_ATTACHMENTS) { this.control.host.status(`At most ${MAX_ATTACHMENTS} models can be attached.`); return; }
    let model: ImportedModel;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      model = await importModel({ name: file.name, bytes, read: async () => null, list: async () => [] });
    } catch (e) { this.control.host.status(`${file.name}: ${errorText(e)}`); return; }
    const { rig: _rig, paint: _paint, ...plain } = model;
    const used = new Set(st.attachments.map((a) => a.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const rig = this.rig();
    const place: Place = { ...emptyPlace(), bone: rig && this.selected >= 0 ? rig.names[this.selected] : null };
    const a: Attachment = { id: `a${Date.now().toString(36)}${slot}`, label: model.name || file.name, slot, place, model: plain, fit: fitOf(model, s.base) };
    await this.control.commit({ ...st, attachments: [...st.attachments, a] }, `Attaching ${a.label}`);
    this.control.host.status(`${a.label} is attached${place.bone ? ` to ${place.bone}` : ''}: move it with the numbers under Attached models.`);
  }

  private setPlace(id: string, place: Place, what: string) {
    const st = this.state();
    if (!st) return;
    void this.control.commit({ ...st, attachments: st.attachments.map((a) => (a.id === id ? { ...a, place: checkPlace(place) } : a)) }, what);
  }

  private renderAttachments() {
    const st = this.control.host.blocked() ? null : this.state(), rig = this.rig(), m = this.control.host.model();
    const k = m?.scale ?? 1;
    $('attach-list').replaceChildren(...(st?.attachments ?? []).map((a) => {
      const bone = h('select', { title: 'The bone it is on: it moves with it' }, h('option', { value: '' }, 'No bone (the model\'s origin)'), ...(rig?.names ?? []).map((n) => h('option', { value: n }, n)));
      bone.value = a.place.bone ?? '';
      bone.onchange = () => this.setPlace(a.id, { ...a.place, bone: bone.value || null }, `Putting ${a.label} on ${bone.value || 'the origin'}`);
      const number = (value: number, step: number, title: string, set: (v: number) => Place) => {
        const input = h('input', { type: 'number', step: String(step), value: String(Math.round(value * 1000) / 1000), title });
        input.onchange = () => this.setPlace(a.id, set(Number(input.value) || 0), `Moving ${a.label}`);
        return input;
      };
      const offsets = [0, 1, 2].map((d) => number(a.place.offset[d] * k, 1, `Along the bone's ${'XYZ'[d]} axis, in ${lengthUnit() === 'in' ? 'inches' : 'mm'}`, (v) => { const o = [...a.place.offset] as Place['offset']; o[d] = v / k; return { ...a.place, offset: o }; }));
      // the offsets shown and typed in the unit chosen in Preferences, kept in mm (length-boxes.ts)
      for (const o of offsets) lengthBox(o as HTMLInputElement);
      const turns = [0, 1, 2].map((d) => number(a.place.rotate[d], 5, `About the bone's ${'XYZ'[d]} axis, degrees`, (v) => { const r = [...a.place.rotate] as Place['rotate']; r[d] = v; return { ...a.place, rotate: r }; }));
      const scale = number(a.place.scale, 0.1, 'Its size, times', (v) => ({ ...a.place, scale: v > 0 ? v : 1 }));
      const remove = h('button', { type: 'button', title: 'Take it off', 'aria-label': 'Take it off' }, '×');
      remove.onclick = () => { const s = this.state(); if (s) void this.control.commit({ ...s, attachments: s.attachments.filter((x) => x.id !== a.id) }, `Taking ${a.label} off`); };
      return h('li', { class: 'attach' },
        h('div', { class: 'attach-head' }, h('b', null, a.label), h('small', { class: 'muted' }, plural(a.model.mesh.triangles.length / 3, 'face')), remove),
        bone,
        h('div', { class: 'attach-nums' }, h('span', null, `Offset ${lengthUnit()}`), ...offsets),
        h('div', { class: 'attach-nums' }, h('span', null, 'Turn °'), ...turns),
        h('div', { class: 'attach-nums' }, h('span', null, 'Scale'), scale));
    }));
    $('attach-none').classList.toggle('hidden', !!st?.attachments.length);
    $<HTMLInputElement>('attach-file').disabled = !st;
  }

  // ---------- showing it ----------
  render(): void {
    const host = this.control.host;
    const blocked = host.blocked();
    const s = blocked ? null : host.session();
    const rig = this.rig();
    const say = $('pose-what');
    if (blocked) say.textContent = blocked;
    else if (!s) say.textContent = 'Open a model first.';
    else if (!rig) say.textContent = 'This model has no skeleton, so it can\'t be posed. Models can still be attached to it below.';
    else if (!this.posable()) say.textContent = 'It has a skeleton but no bone weights, so it is shown as it is and can\'t be posed. (Dark STL gives the weights only to the original model: export that one for posing.)';
    else say.textContent = `${plural(rig.names.length, 'bone')}${rig.animations.length ? `, ${plural(rig.animations.length, 'animation')}` : ''}. Turn a bone with the rings on the model or the sliders; click the model to pick the bone that holds it.`;
    $('pose-controls').classList.toggle('hidden', !rig || !this.posable());
    if (this.selected >= (rig?.names.length ?? 0)) this.selected = -1;
    if (rig && this.posable()) {
      const select = $<HTMLSelectElement>('pose-animation');
      const p = this.pose();
      select.replaceChildren(h('option', { value: '' }, 'None: the bind pose'), ...rig.animations.map((a) => h('option', { value: a.name }, a.name)));
      select.value = p.animation?.name ?? '';
      $('pose-animation-row').classList.toggle('hidden', !rig.animations.length);
      this.renderBones();
    }
    this.renderValues();
    this.renderSaved();
    this.renderAttachments();
    this.showBones();
  }

  private renderValues() {
    const rig = this.rig(), p = this.pose();
    const anim = rig?.animations.find((a) => a.name === p.animation?.name);
    $('pose-frame-row').classList.toggle('hidden', !anim);
    if (anim) {
      const last = frameCount(anim) - 1;
      for (const id of ['pose-frame', 'pose-frame-num']) { const el = $<HTMLInputElement>(id); el.max = String(last); el.value = String(p.animation!.frame); }
      $('pose-frame-info').textContent = `of ${last} (${anim.fps} a second)`;
    }
    const name = rig?.names[this.selected];
    $('pose-bone').classList.toggle('hidden', !name);
    if (name && rig) {
      $('pose-bone-name').textContent = name;
      const deg = p.bones[name] ?? [0, 0, 0];
      AXES.forEach((a, k) => { $<HTMLInputElement>(`pose-${a}`).value = String(deg[k]); $<HTMLInputElement>(`pose-${a}-num`).value = String(deg[k]); });
      const partner = mirrorName(name, rig.names);
      $<HTMLButtonElement>('pose-mirror').disabled = !partner;
      $('pose-mirror').textContent = partner ? `Mirror onto ${partner}` : 'No bone on the other side';
    }
    for (const li of $('pose-bones').querySelectorAll<HTMLElement>('li')) {
      const b = Number(li.dataset.bone);
      li.classList.toggle('selected', b === this.selected);
      li.classList.toggle('turned', !!rig && !!p.bones[rig.names[b]]);
    }
  }

  private renderBones() {
    const rig = this.rig();
    if (!rig) { $('pose-bones').replaceChildren(); return; }
    const depth = (i: number) => { let d = 0; for (let p = rig.parents[i]; p >= 0 && d < 64; p = rig.parents[p]) d++; return d; };
    // in tree order: each bone after its parent
    const children = new Map<number, number[]>();
    rig.parents.forEach((p, i) => { const k = p >= 0 ? p : -1; (children.get(k) ?? children.set(k, []).get(k)!).push(i); });
    const order: number[] = [];
    const walk = (p: number) => { for (const c of children.get(p) ?? []) { order.push(c); if (order.length <= rig.names.length) walk(c); } };
    walk(-1);
    const shown = order.filter((i) => !this.filter || rig.names[i].toLowerCase().includes(this.filter));
    $('pose-bones').replaceChildren(...shown.map((i) => {
      const li = h('li', { 'data-bone': String(i), style: { paddingLeft: `${8 + Math.min(depth(i), 12) * 10}px` } }, rig.names[i]);
      li.onclick = () => this.select(i);
      return li;
    }));
    this.renderValues();
  }

  /** A new model or project is open. */
  reset(): void { this.stop(); this.selected = -1; this.pending = null; this.filter = ''; $<HTMLInputElement>('pose-filter').value = ''; this.render(); }
}
