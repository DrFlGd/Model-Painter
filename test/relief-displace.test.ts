// Mesh and Displace from a model's own maps: a height map and a normal map on
// the top of a box, the result closed, displaced where the maps say and with
// the paint carried; the maps read from a glTF as docs/INTERCHANGE.md §4.2–4.4
// has them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box } from './helpers/relief.ts';
import { glb, fileOf } from './helpers/gltf.ts';
import { importGltf } from '../src/core/import/gltf.ts';
import { displaceModel, type DecodedMaps } from '../src/core/relief/displace.ts';
import { isClosed, faceNormals } from '../src/core/relief/rmesh.ts';
import { readableNormal } from '../src/core/relief/maps.ts';
import type { FinishSource } from '../src/core/finish-map.ts';
import type { Picture } from '../src/core/texpaint.ts';

/** A 20 × 20 × 10 box, UVs planar from above (u = x / 20, v = 1 − y / 20), its top material 0, the rest 1, painted: x > 10 colour 2. */
function boxModel(): FinishSource {
  const mesh = box(20, 20, 10, 2);
  const P = mesh.positions, T = mesh.triangles, n = T.length / 3;
  const N = faceNormals(P, T);
  const uvs = new Float32Array(n * 6), faceMaterial = new Uint16Array(n), colour = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    let cx = 0;
    for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; uvs[f * 6 + k * 2] = P[v * 3] / 20; uvs[f * 6 + k * 2 + 1] = 1 - P[v * 3 + 1] / 20; cx += P[v * 3] / 3; }
    faceMaterial[f] = N[f * 3 + 2] > 0.9 ? 0 : 1;
    colour[f] = cx > 10 ? 2 : 0;
  }
  return { mesh, uvs, vertexColours: null, faceMaterial, faceGroup: new Uint32Array(n), paint: { colour, codes: new Map() } };
}

const picture = (w: number, h: number, px: (x: number, y: number) => [number, number, number]): Picture => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = px(x, y); data.set([...c, 255], (y * w + x) * 4); }
  return { width: w, height: h, data };
};

test('a height map raises a disc on the top of a box; the box stays closed and its paint carries', () => {
  const src = boxModel();
  // white disc of radius 5 mm in the middle (u, v 0.25..0.75), mid grey elsewhere
  const pic = picture(64, 64, (x, y) => (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 16 ? [255, 255, 255] : [128, 128, 128]));
  const maps = new Map<number, DecodedMaps>([[0, { height: { pic, midLevel: 128 / 255, depth: 1 } }]]);
  const out = displaceModel(src, maps, { targetVertices: 12_000, thinParts: true });
  const m = out.model.mesh, P = m.positions, n = m.triangles.length / 3;
  assert.equal(out.vertices, 12_000);
  assert.ok(isClosed(m.triangles, P.length / 3), 'closed');
  near(out.most, 1 - 128 / 255, 0.02);
  let inside = 0, outside = 0;
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (z < 9.5) continue;
    const r = Math.hypot(x - 10, y - 10);
    if (r < 3.5) { assert.ok(Math.abs(z - (10 + 1 - 128 / 255)) < 0.03, `raised: ${z}`); inside++; }
    if (r > 7 && x > 1 && x < 19 && y > 1 && y < 19) { assert.ok(Math.abs(z - 10) < 0.03, `flat: ${z}`); outside++; }
  }
  assert.ok(inside > 50 && outside > 200);
  // the paint: every triangle right of the middle colour 2, the materials as they were
  for (let f = 0; f < n; f++) {
    const cx = (P[m.triangles[f * 3] * 3] + P[m.triangles[f * 3 + 1] * 3] + P[m.triangles[f * 3 + 2] * 3]) / 3;
    if (Math.abs(cx - 10) > 0.6) assert.equal(out.model.paint!.colour[f], cx > 10 ? 2 : 0);
  }
  assert.ok(out.model.uvs && out.model.uvs.length === n * 6);
  // simplified: fewer triangles, still closed, the paint border kept
  const small = displaceModel(src, maps, { targetVertices: 12_000, simplifyTo: 6000 });
  const sm = small.model.mesh;
  assert.ok(sm.triangles.length / 3 <= 6000, `${sm.triangles.length / 3} triangles`);
  assert.ok(isClosed(sm.triangles, sm.positions.length / 3), 'simplified closed');
});

function near(a: number, b: number, tol: number) { assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`); }

test('a normal map is integrated on the mesh into the relief it was drawn from', () => {
  const src = boxModel();
  // h (texels) = A sin(2π x / 32) sin(2π y / 32) over a 64-texel map: slopes drawn as an OpenGL normal map
  const W = 64, A = 3;
  const hOf = (x: number, y: number) => A * Math.sin((2 * Math.PI * x) / 32) * Math.sin((2 * Math.PI * y) / 32);
  const pic = picture(W, W, (x, y) => {
    const p = (hOf(x + 0.5 + 0.01, y + 0.5) - hOf(x + 0.5 - 0.01, y + 0.5)) / 0.02, q = (hOf(x + 0.5, y + 0.5 + 0.01) - hOf(x + 0.5, y + 0.5 - 0.01)) / 0.02;
    const inv = 1 / Math.sqrt(1 + p * p + q * q);
    return [Math.round((-p * inv * 0.5 + 0.5) * 255), Math.round((q * inv * 0.5 + 0.5) * 255), Math.round((inv * 0.5 + 0.5) * 255)];
  });
  const out = displaceModel(src, new Map([[0, { normal: { pic } }]]), { targetVertices: 20_000, thinParts: false, detailFraction: 0.5 });
  const P = out.model.mesh.positions;
  const texel = 20 / W;
  // (relief much larger than detailFraction × the picture is left to the mesh: here it's 32 of 64 texels)
  // compare with the height drawn, in mm, on the top away from its edges
  let sxy = 0, sxx = 0, syy = 0;
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (z < 9 || x < 3 || x > 17 || y < 3 || y > 17) continue;
    const want = hOf(x / texel, (20 - y) / texel) * texel, got = z - 10;
    sxy += want * got; sxx += want * want; syy += got * got;
  }
  const corr = sxy / Math.sqrt(sxx * syy), gain = sxy / sxx;
  assert.ok(corr > 0.95, `correlation ${corr}`);
  assert.ok(gain > 0.75 && gain < 1.1, `gain ${gain}`);
});

test('a glTF material\'s normal, height and detail normal maps are read with their repeats', async () => {
  const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
  const bytes = glb({
    extensionsUsed: ['KHR_texture_transform'],
    images: [{ uri: png, name: 'normal.png' }, { uri: png, name: 'height.png' }, { uri: png, name: 'detail.png' }],
    textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
    materials: [{
      name: 'Skin', normalTexture: { index: 0, scale: 0.8, extensions: { KHR_texture_transform: { scale: [2, 3], offset: [0.1, 0] } } },
      extras: { modelWorkshop: { height: { index: 1, texCoord: 0, midLevel: 1, depth: 0.6, repeat: [2, 2] }, detailNormal: { index: 2, repeat: [8, 8], strength: 0.5 } } },
    }, { name: 'Second set', normalTexture: { index: 0, texCoord: 1 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: { $: 0 } }, material: 0 }, { attributes: { POSITION: { $: 0 } }, material: 1 }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  }, [{ data: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), type: 'VEC3' }]);
  const model = await importGltf(fileOf('m.glb', bytes));
  const maps = model.materials[0].maps!;
  assert.equal(maps.normal!.texture.name, 'normal.png');
  assert.deepEqual(maps.normal!.repeat, [2, 3]);
  assert.deepEqual(maps.normal!.offset, [0.1, 0]);
  assert.equal(maps.normal!.scale, 0.8);
  assert.equal(maps.height!.texture.name, 'height.png');
  assert.deepEqual(maps.height!.repeat, [2, 2]);
  assert.equal(maps.height!.midLevel, 1);
  assert.equal(maps.height!.depth, 0.6);
  assert.deepEqual(maps.detailNormal!.repeat, [8, 8]);
  assert.equal(maps.detailNormal!.strength, 0.5);
  // a map on the second UV set isn't read
  assert.equal(model.materials[1].maps, undefined);
});

test('paint split inside a triangle (a slicer code) carries by where each new triangle lies', async () => {
  const { PaintModel } = await import('../src/core/paint-model.ts');
  const { carry, engineMesh, evenOut } = await import('../src/core/relief/displace.ts');
  // one big square of two triangles, its left half brushed colour 2
  const mesh = { positions: Float32Array.from([0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0]), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]) };
  const paint = new PaintModel(mesh);
  for (let y = 1; y < 20; y += 2) paint.brush({ x: 4, y, z: 0 }, 4.5, 2);
  assert.ok(paint.codes.size > 0, 'painted in part');
  const src: FinishSource = { mesh, uvs: null, vertexColours: null, faceMaterial: new Uint16Array(2), faceGroup: new Uint32Array(2), paint: { colour: paint.faceMaterial.slice(), codes: new Map(paint.codes) } };
  const even = evenOut(engineMesh(src), 3000, 0);
  const out = carry(src, even.mesh);
  const P = out.mesh.positions, T = out.mesh.triangles;
  let right = 0, wrong = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const cx = (P[T[f * 3] * 3] + P[T[f * 3 + 1] * 3] + P[T[f * 3 + 2] * 3]) / 3;
    if (cx < 2 || (cx > 10 && cx < 18)) { const want = cx < 2 ? 2 : 0; if (out.paint!.colour[f] === want) right++; else wrong++; }
  }
  assert.ok(wrong === 0 && right > 100, `${right} right, ${wrong} wrong`);
});

/** The box as a model opens: an open top (no lid), every triangle with corners of its own (a triangle soup). */
function openSoup(): FinishSource {
  const src = boxModel();
  const P = src.mesh.positions, T = src.mesh.triangles, n = T.length / 3;
  const keep: number[] = [];
  for (let f = 0; f < n; f++) if (src.faceMaterial[f] !== 0) keep.push(f);
  const pos = new Float32Array(keep.length * 9), tris = new Uint32Array(keep.length * 3);
  keep.forEach((f, i) => { for (let k = 0; k < 3; k++) { pos.set(P.subarray(T[f * 3 + k] * 3, T[f * 3 + k] * 3 + 3), (i * 3 + k) * 3); tris[i * 3 + k] = i * 3 + k; } });
  const pick = <A extends Float32Array | Uint8Array | Uint16Array | Uint32Array>(d: A, w: number): A => { const o = new (d.constructor as new (n: number) => A)(keep.length * w); keep.forEach((f, i) => { for (let k = 0; k < w; k++) o[i * w + k] = d[f * w + k]; }); return o; };
  const codes = new Map<number, string>([[3, 'X']]);
  return { mesh: { positions: pos, triangles: tris }, uvs: pick(src.uvs!, 6), vertexColours: null, faceMaterial: pick(Uint16Array.from(src.faceMaterial), 1), faceGroup: pick(Uint32Array.from(src.faceGroup), 1), paint: { colour: pick(src.paint!.colour, 1), codes } };
}

test('a model as opened (open, its triangles apart) is welded with its paint, UVs and materials following', async () => {
  const { weldSource } = await import('../src/core/relief/displace.ts');
  const soup = openSoup();
  const n = soup.mesh.triangles.length / 3;
  const w = weldSource(soup);
  assert.equal(w.mesh.triangles.length / 3, n, 'no triangle lost');
  assert.ok(w.mesh.positions.length < soup.mesh.positions.length / 3, `corners joined: ${w.mesh.positions.length / 3} vertices from ${soup.mesh.positions.length / 3}`);
  assert.deepEqual(Array.from(w.uvs!), Array.from(soup.uvs!));
  assert.deepEqual(Array.from(w.paint!.colour), Array.from(soup.paint!.colour));
  assert.equal(w.paint!.codes.get(3), 'X');
  // a watertight model comes back as it is
  const b = boxModel();
  assert.equal(weldSource(b), b);
});

test('Mesh only evens out a model as opened, with no maps: the surface stays where it was, its paint and materials carried', () => {
  const soup = openSoup();
  const out = displaceModel(soup, new Map(), { targetVertices: 3000, smooth: 0 });
  const m = out.model, n = m.mesh.triangles.length / 3;
  assert.ok(out.vertices >= 2900, `evened out to ${out.vertices} vertices`);
  assert.equal(out.most, 0, 'nothing moved off the surface');
  assert.ok(!out.notes.some((t) => /map/.test(t)), `no word of maps: ${out.notes.join(' ')}`);
  // every vertex still on the box's sides or bottom (none above the open top)
  const P = m.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    const on = Math.min(Math.abs(P[i]), Math.abs(P[i] - 20), Math.abs(P[i + 1]), Math.abs(P[i + 1] - 20), Math.abs(P[i + 2]));
    assert.ok(on < 1e-3 && P[i + 2] <= 10 + 1e-3, `vertex ${i / 3} on the surface`);
  }
  assert.ok(m.faceMaterial.every((x) => x === 1) && m.uvs && m.paint, 'materials, UVs and paint kept');
  // the paint: x > 10 colour 2
  for (let f = 0; f < n; f++) {
    let cx = 0;
    for (let k = 0; k < 3; k++) cx += P[m.mesh.triangles[f * 3 + k] * 3] / 3;
    if (Math.abs(cx - 10) > 1.5) assert.equal(m.paint!.colour[f], cx > 10 ? 2 : 0, `triangle ${f} at x ${cx.toFixed(2)}`);
  }
  // a strength of 0 with maps is Mesh alone too
  const flat = picture(8, 8, () => [255, 255, 255]);
  const zero = displaceModel(soup, new Map([[1, { height: { pic: flat } }]]), { targetVertices: 3000, smooth: 0, strength: 0 });
  assert.equal(zero.most, 0);
});

test('Simplify works on a model as opened: its corners joined first, the open edge kept', async () => {
  const { carry, weldSource } = await import('../src/core/relief/displace.ts');
  const { fromIndexed } = await import('../src/core/relief/rmesh.ts');
  const soup = weldSource(openSoup());
  const n = soup.mesh.triangles.length / 3;
  const out = carry(soup, fromIndexed(soup.mesh, { uvs: soup.uvs, material: soup.faceMaterial, group: soup.faceGroup }), Math.round(n / 3), undefined, 45);
  const k = out.mesh.triangles.length / 3;
  assert.ok(k < n / 2, `simplified: ${k} triangles from ${n}`);
  let top = 0;
  for (let i = 2; i < out.mesh.positions.length; i += 3) top = Math.max(top, out.mesh.positions[i]);
  assert.ok(Math.abs(top - 10) < 1e-3, `the open top's rim kept at 10 mm: ${top}`);
  assert.ok(out.paint && out.uvs && out.faceMaterial.every((x) => x === 1));
});

/** The sine relief of the test above, drawn as an OpenGL normal map (64 texels, h = 3 texels at most). */
function sineNormalMap(): Picture {
  const W = 64, A = 3;
  const hOf = (x: number, y: number) => A * Math.sin((2 * Math.PI * x) / 32) * Math.sin((2 * Math.PI * y) / 32);
  return picture(W, W, (x, y) => {
    const p = (hOf(x + 0.5 + 0.01, y + 0.5) - hOf(x + 0.5 - 0.01, y + 0.5)) / 0.02, q = (hOf(x + 0.5, y + 0.5 + 0.01) - hOf(x + 0.5, y + 0.5 - 0.01)) / 0.02;
    const inv = 1 / Math.sqrt(1 + p * p + q * q);
    return [Math.round((-p * inv * 0.5 + 0.5) * 255), Math.round((q * inv * 0.5 + 0.5) * 255), Math.round((inv * 0.5 + 0.5) * 255)];
  });
}

/**
 * A normal map whose red channel holds a mask, not X, with blue worked out
 * from red and green: as Dark STL before 0.63.1 exported StarCraft II maps
 * (the Command Center's). Mostly red 255, green the Y of some grooves.
 */
function maskInRed(): Picture {
  return picture(64, 64, (x, y) => {
    const r = x > 4 && x < 12 && y > 4 && y < 12 ? 90 : 250, g = y % 16 === 0 ? 200 : y % 16 === 1 ? 60 : 128;
    const nx = r / 127.5 - 1, ny = g / 127.5 - 1, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    return [r, g, Math.round((nz * 0.5 + 0.5) * 255)];
  });
}

test('a normal map with X in alpha is read as an ordinary one; one with a mask in red is not read at all', () => {
  const plain = readableNormal(sineNormalMap());
  assert.ok(!plain.unreadable && !plain.swizzled, 'an ordinary normal map is read as it is');
  assert.ok(readableNormal(maskInRed()).unreadable, 'a mask in red (most of it leaning steeply) is not a normal map');
  // DXT5nm: X in alpha, Y in green, red flat, blue black
  const src = sineNormalMap(), d = src.data, nm = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i += 4) { nm[i] = 255; nm[i + 1] = d[i + 1]; nm[i + 2] = 0; nm[i + 3] = d[i]; }
  const r = readableNormal({ width: 64, height: 64, data: nm });
  assert.ok(r.swizzled && !r.unreadable, 'X in alpha is found');
  let worst = 0;
  for (let i = 0; i < d.length; i += 4) worst = Math.max(worst, Math.abs(r.pic.data[i] - d[i]), Math.abs(r.pic.data[i + 2] - d[i + 2]));
  assert.ok(worst <= 2, `turned back into the ordinary map (worst channel off by ${worst})`);
});

test('a normal map that is not one leaves its material flat and says why', () => {
  const out = displaceModel(boxModel(), new Map([[0, { normal: { pic: maskInRed() } }]]), { targetVertices: 20_000, thinParts: false, materialNames: ['Top', 'Sides'] });
  assert.equal(out.most, 0);
  assert.ok(out.notes.some((n) => /^The normal map of Top doesn't read as a normal map/.test(n)), out.notes.join(' | '));
});

test('relief from a normal map is sized by the model: the same box 40 times bigger gets 40 times the relief', () => {
  const most = (k: number) => {
    const src = boxModel();
    src.mesh = { positions: Float32Array.from(src.mesh.positions, (v) => v * k), triangles: src.mesh.triangles };
    const out = displaceModel(src, new Map([[0, { normal: { pic: sineNormalMap() } }]]), { targetVertices: 20_000, thinParts: false, detailFraction: 0.5 });
    return out.most;
  };
  const small = most(1), big = most(40);
  // 3 texels of a 64-texel map over 20 mm: about 0.94 mm at most
  assert.ok(small > 0.6 && small < 1.3, `the 20 mm box: up to ${small} mm`);
  assert.ok(Math.abs(big / small - 40) < 4, `40 times bigger: ${big} mm, ${big / small} times`);
});

test('Displace keeps adjacent faces, split paint and UVs exactly, with a connected fading border', () => {
  const src = boxModel();
  const selection = Uint8Array.from(src.faceMaterial, (m) => +(m === 0));
  const pic = picture(8, 8, () => [255, 255, 255]);
  const height = { pic, midLevel: 0, depth: 1 };
  const maps = new Map([[0, { height }], [1, { height }]]);
  const outside = Array.from(selection.keys()).filter((f) => !selection[f]);
  outside.forEach((f) => src.paint!.codes.set(f, '4'));
  const { model, most } = displaceModel(src, maps, { selection, targetVertices: 12000, thinParts: false, simplifyTo: 6000 });
  assert.ok(isClosed(model.mesh.triangles, model.mesh.positions.length / 3));
  assert.ok(most > 0.9);
  assert.equal(model.faceMaterial.filter((v) => v === 1).length, outside.length);
  outside.forEach((f, i) => {
    assert.equal(model.paint!.codes.get(i), '4');
    assert.deepEqual(model.uvs!.subarray(6*i,6*i+6), src.uvs!.subarray(6*f,6*f+6));
    for (let k = 0; k < 3; k++) {
      const a = model.mesh.triangles[3*i+k]*3, b = src.mesh.triangles[3*f+k]*3;
      assert.deepEqual(model.mesh.positions.subarray(a,a+3), src.mesh.positions.subarray(b,b+3));
    }
  });
  assert.ok(model.mesh.positions.some((v,i) => i%3 === 2 && v > 10.01 && v < 10.99));
});
