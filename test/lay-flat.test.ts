import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, DOWN, flatRegion, regionDirection, turnTo } from '../src/core/lay-flat.ts';
import { Selector } from '../src/core/clean/select.ts';
import { determinant } from '../src/core/orient.ts';

const near = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const unit = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / l); };
/** a proper turn: Rᵀ R = I and det R = 1 */
function isTurn(R: number[]) {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const d = R[i] * R[j] + R[3 + i] * R[3 + j] + R[6 + i] * R[6 + j];
    assert.ok(Math.abs(d - (i === j ? 1 : 0)) < 1e-9, `not orthonormal: ${R}`);
  }
  assert.ok(Math.abs(determinant(R) - 1) < 1e-9, `not a turn: det ${determinant(R)}`);
}

test('turnTo: any direction to straight down, the least turn, round a level axis', () => {
  for (const n of [[1, 0, 0], [0, -1, 0], [1, 2, 3], [-0.3, 0.2, -0.9], [0.001, 0, 1], [0, 0.001, -1], [5, -7, 0.5]]) {
    const R = turnTo(n);
    isTurn(R);
    assert.ok(near(apply(R, unit(n)), DOWN), `${n} → ${apply(R, unit(n))}`);
    // nothing spins round Z: the level axis it turns round stays where it is
    const axis = [n[1], -n[0], 0];
    if (Math.hypot(axis[0], axis[1]) > 1e-9) assert.ok(near(apply(R, axis), axis), `turned round ${axis}`);
  }
});

test('turnTo: already down is no turn; exactly up is half a turn round X', () => {
  assert.deepEqual(turnTo([0, 0, -1]), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(turnTo([0, 0, -7]), [1, 0, 0, 0, 1, 0, 0, 0, 1], 'any length');
  const up = turnTo([0, 0, 1]);
  assert.deepEqual(up, [1, 0, 0, 0, -1, 0, 0, 0, -1]);
  isTurn(up);
  // a quarter turn stays exact
  assert.deepEqual(turnTo([1, 0, 0]), [0, 0, 1, 0, 1, 0, -1, 0, 0]);
  // to another direction, and the opposite of one lying along X
  assert.ok(near(apply(turnTo([0, 1, 0], [1, 0, 0]), [0, 1, 0]), [1, 0, 0]));
  const back = turnTo([-1, 0, 0], [1, 0, 0]);
  isTurn(back);
  assert.ok(near(apply(back, [-1, 0, 0]), [1, 0, 0]));
  assert.deepEqual(turnTo([0, 0, 0]), [1, 0, 0, 0, 1, 0, 0, 0, 1], 'no direction: no turn');
});

/** A box 20 × 10 × 6 from the origin, each side split in two triangles facing out. */
function box() {
  const C = [[0, 0, 0], [20, 0, 0], [20, 10, 0], [0, 10, 0], [0, 0, 6], [20, 0, 6], [20, 10, 6], [0, 10, 6]];
  const Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  return { positions: Float64Array.from(C.flat()), triangles: Uint32Array.from(Q.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]])) };
}

test('regionDirection: the faces\' way on average, by their areas', () => {
  const m = box();
  assert.ok(near(regionDirection(m, [0, 1])!, [0, 0, -1]), 'the bottom');
  assert.ok(near(regionDirection(m, [2, 3])!, [0, 0, 1]), 'the top');
  // the bottom (200 mm²) and the front (120 mm²): weighted towards the bigger
  const d = regionDirection(m, [0, 1, 4, 5])!;
  assert.ok(near(d, unit([0, -120, -200])), `${d}`);
  assert.equal(regionDirection(m, []), null, 'no faces');
  assert.equal(regionDirection(m, [0, 1, 2, 3]), null, 'top and bottom cancel out');
});

test('flatRegion: the side clicked, not round the corner; laid flat it faces down', () => {
  const m = box();
  const sel = new Selector(m);
  assert.deepEqual([...flatRegion(sel, 4)].sort(), [4, 5], 'the front side, both its triangles');
  // turned off true, the side still lies flat once turned by its direction
  const R = turnTo([0.3, 0.2, -0.9]);
  const P = m.positions;
  for (let i = 0; i < P.length; i += 3) { const v = apply(R, [P[i], P[i + 1], P[i + 2]]); P.set(v, i); }
  const sel2 = new Selector(m);
  const faces = flatRegion(sel2, 6);
  assert.deepEqual([...faces].sort(), [6, 7]);
  const n = regionDirection(m, faces)!;
  assert.ok(near(apply(turnTo(n), n), DOWN));
});
