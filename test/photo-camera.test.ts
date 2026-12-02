import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraCentre, cameraMatrix, decompose, dlt, project, rotation, solveCamera, viewCamera, viewOf, type Pinhole, type PointPair, type Vec3 } from '../src/core/photo/camera.ts';

/** A camera at `eye` looking at `at`, Z up, with OpenCV's axes. */
function lookAt(eye: Vec3, at: Vec3, f: number, cx: number, cy: number, roll = 0): Pinhole {
  const fw = norm(sub(at, eye));
  const right = norm(cross(fw, [0, 0, 1]));
  const down = cross(fw, right);
  let R = [...right, ...down, ...fw];
  if (roll) R = mul(rotation([0, 0, roll]), R);
  const t: Vec3 = [-(R[0] * eye[0] + R[1] * eye[1] + R[2] * eye[2]), -(R[3] * eye[0] + R[4] * eye[1] + R[5] * eye[2]), -(R[6] * eye[0] + R[7] * eye[1] + R[8] * eye[2])];
  return { R, t, f, cx, cy };
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const mul = (A: number[], B: number[]) => { const o: number[] = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]); return o; };

/** Points spread over a 40 mm box, and where a camera sees them. */
function pairsFor(cam: Pinhole, points: Vec3[], noise = 0): PointPair[] {
  const M = cameraMatrix(cam);
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  return points.map((w) => { const [u, v] = project(M, w); return { world: w, image: [u + noise * rnd(), v + noise * rnd()] }; });
}
const BOX: Vec3[] = [[-20, -20, 0], [20, -20, 0], [20, 20, 0], [-20, 20, 0], [-20, -20, 40], [20, -20, 40], [20, 20, 40], [-20, 20, 40], [0, -20, 20], [10, 5, 33]];

test('a camera takes points onto the picture, depth in mm in front of it', () => {
  const cam = lookAt([0, -200, 20], [0, 0, 20], 800, 320, 240);
  const M = cameraMatrix(cam);
  const [u, v, w] = project(M, [0, 0, 20]);
  assert.ok(Math.abs(u - 320) < 1e-9 && Math.abs(v - 240) < 1e-9, `middle ${u}, ${v}`);
  assert.ok(Math.abs(w - 200) < 1e-9, `depth ${w}`);
  // up the model is up the picture (y down), right is right
  assert.ok(project(M, [0, 0, 40])[1] < 240 && project(M, [10, 0, 20])[0] > 320);
  cameraCentre(cam).forEach((v, i) => assert.ok(Math.abs(v - [0, -200, 20][i]) < 1e-9));
});

test('the DLT finds the camera from 6 or more points, and splits into a real camera', () => {
  const cam = lookAt([120, -180, 90], [0, 0, 20], 1100, 500, 380);
  const M = dlt(pairsFor(cam, BOX));
  const want = cameraMatrix(cam);
  // the same up to scale
  const k = want[11] / M[11];
  for (let i = 0; i < 12; i++) assert.ok(Math.abs(M[i] * k - want[i]) < 1e-6 * Math.max(1, Math.abs(want[i])), `entry ${i}: ${M[i] * k} vs ${want[i]}`);
  const back = decompose(M)!;
  assert.ok(Math.abs(back.f - 1100) < 1e-6 && Math.abs(back.cx - 500) < 1e-6 && Math.abs(back.cy - 380) < 1e-6, `K ${back.f} ${back.cx} ${back.cy}`);
  cameraCentre(back).forEach((v, i) => assert.ok(Math.abs(v - [120, -180, 90][i]) < 1e-6, `centre ${cameraCentre(back)}`));
});

test('solving from 6 noisy points lands them within a pixel or so', () => {
  const cam = lookAt([-150, -170, 60], [0, 0, 20], 900, 410, 300, 0.2);
  const s = solveCamera(pairsFor(cam, BOX, 1.5), null);
  assert.ok(s.rms < 1.5, `rms ${s.rms}`);
  cameraCentre(s.camera).forEach((v, i) => assert.ok(Math.abs(v - [-150, -170, 60][i]) < 8, `centre ${cameraCentre(s.camera)}`));
});

test('from 3 or 4 points the camera is fitted from the photo as lined up', () => {
  const truth = lookAt([30, -220, 50], [0, 0, 20], 1000, 400, 300);
  // lined up by hand: a little off in place, turn and focal length
  const rough = lookAt([45, -205, 40], [3, 0, 24], 900, 400, 300, 0.03);
  const three = solveCamera(pairsFor(truth, [BOX[0], BOX[5], BOX[7]]), rough);
  assert.equal(three.method, 'fit');
  assert.ok(three.rms < 1e-3, `3 points: rms ${three.rms}`);
  const four = solveCamera(pairsFor(truth, [BOX[0], BOX[2], BOX[5], BOX[7]]), rough);
  assert.ok(four.rms < 1e-3, `4 points: rms ${four.rms}`);
  // with the focal length free, 4 points well spread find the camera itself
  const many = solveCamera(pairsFor(truth, BOX.slice(0, 5)), rough);
  assert.ok(Math.abs(many.camera.f - 1000) < 5, `focal ${many.camera.f}`);
  assert.throws(() => solveCamera(pairsFor(truth, BOX.slice(0, 2)), rough), /at least 3/);
  assert.throws(() => solveCamera(pairsFor(truth, BOX.slice(0, 4)), null), /Line the photo up/);
});

test('points on one plane need the photo lined up, then solve', () => {
  const truth = lookAt([20, -200, 80], [0, 0, 0], 1000, 400, 300);
  const flat: Vec3[] = [[-20, -20, 0], [20, -20, 0], [20, 20, 0], [-20, 20, 0], [0, 0, 0], [10, -5, 0], [-12, 8, 0]];
  const rough = lookAt([25, -190, 85], [2, 1, 3], 950, 400, 300);
  const s = solveCamera(pairsFor(truth, flat), rough);
  assert.ok(s.rms < 0.01, `rms ${s.rms} by ${s.method}`);
});

test('a photo laid over the view is the view\'s camera, and the view can be put back from a camera', () => {
  // three.js's view matrix for a camera at (100, -300, 80) looking at (0, 0, 30), Z up
  const eye: Vec3 = [100, -300, 80], at: Vec3 = [0, 0, 30];
  const back = norm(sub(eye, at)); // three's camera z
  const xr = norm(cross([0, 0, 1], back)), yu = cross(back, xr);
  const R3 = [...xr, ...yu, ...back];
  const t3 = [-(xr[0] * eye[0] + xr[1] * eye[1] + xr[2] * eye[2]), -(yu[0] * eye[0] + yu[1] * eye[1] + yu[2] * eye[2]), -(back[0] * eye[0] + back[1] * eye[1] + back[2] * eye[2])];
  const view = [R3[0], R3[3], R3[6], 0, R3[1], R3[4], R3[7], 0, R3[2], R3[5], R3[8], 0, t3[0], t3[1], t3[2], 1];
  const v = { view, fov: 35, width: 1000, height: 700 };
  const photo = { width: 640, height: 480 };
  // the photo's middle at the view's middle, 1:1: a point at the view's middle is at the photo's
  const plain = viewCamera(v, { x: 500, y: 350, scale: 1, angle: 0 }, photo);
  const [u, w] = project(cameraMatrix(plain), at);
  assert.ok(Math.abs(u - 320) < 1e-6 && Math.abs(w - 240) < 1e-6, `${u}, ${w}`);
  // moved, scaled and turned: a world point at view pixel p is at the photo pixel under p
  const o = { x: 430, y: 390, scale: 1.7, angle: 0.3 };
  const cam = viewCamera(v, o, photo);
  const viewCam = viewCamera(v, { x: 500, y: 350, scale: 1, angle: 0 }, { width: 1000, height: 700 });
  for (const p of BOX) {
    const [sx, sy] = project(cameraMatrix(viewCam), p);
    const dx = (sx - o.x) / o.scale, dy = (sy - o.y) / o.scale;
    const px = 320 + Math.cos(-o.angle) * dx - Math.sin(-o.angle) * dy, py = 240 + Math.sin(-o.angle) * dx + Math.cos(-o.angle) * dy;
    const [qx, qy] = project(cameraMatrix(cam), p);
    assert.ok(Math.abs(qx - px) < 1e-6 && Math.abs(qy - py) < 1e-6, `${qx},${qy} vs ${px},${py}`);
  }
  // and back: the view and overlay that camera came from
  const again = viewOf(cam, photo, v);
  eye.forEach((e, i) => assert.ok(Math.abs(again.position[i] - e) < 1e-6, `position ${again.position}`));
  assert.ok(Math.abs(again.overlay.x - o.x) < 1e-6 && Math.abs(again.overlay.y - o.y) < 1e-6 && Math.abs(again.overlay.scale - o.scale) < 1e-9 && Math.abs(again.overlay.angle - o.angle) < 1e-9, JSON.stringify(again.overlay));
});
