// The importers on small files made here: glTF (with its .bin and picture
// beside it, and as GLB), OBJ with its MTL, and ActorX PSK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importModel } from '../src/core/import/index.ts';
import { usedVertices } from '../src/core/import/gltf.ts';
import { mapFile } from '../src/core/import/obj.ts';
import { materialTextures, readPsk, textureName } from '../src/core/import/psk.ts';
import { bounds } from '../src/core/mesh.ts';
import { memorySource } from './helpers/files.ts';
import { readFileSync } from 'node:fs';

const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]); // only its name matters here

/** A quad (two triangles) as glTF buffers: positions, UVs, colours and indices, little-endian. */
function quadBuffers() {
  const pos = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const uv = Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1]);
  const col = Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1]); // linear
  const idx = Uint16Array.from([0, 1, 2, 0, 2, 3]);
  const parts = [pos, uv, col, idx];
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  const views = parts.map((p) => { const v = { buffer: 0, byteOffset: o, byteLength: p.byteLength }; bytes.set(new Uint8Array(p.buffer), o); o += p.byteLength; return v; });
  return { bytes, views };
}

function gltfJson(uri?: string, image: Record<string, unknown> = { uri: 'tex/skin.png' }) {
  const { bytes, views } = quadBuffers();
  return {
    bytes,
    json: {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      // the node scales by 1000 and moves 2 m along glTF's Y (up)
      nodes: [{ mesh: 0, scale: [1000, 1000, 1000], translation: [0, 2000, 0] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
      materials: [{ name: 'Skin', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, baseColorFactor: [0.5, 1, 1, 1] } }],
      textures: [{ source: 0 }],
      images: [image],
      buffers: [uri === undefined ? { byteLength: bytes.length } : { uri, byteLength: bytes.length }],
      bufferViews: views,
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 2, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
    },
  };
}

function glb(json: unknown, bin: Uint8Array): Uint8Array {
  const pad = (b: Uint8Array, fill: number) => { const n = (b.length + 3) & ~3; const o = new Uint8Array(n).fill(fill); o.set(b); return o; };
  const j = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20), b = pad(bin, 0);
  const out = new Uint8Array(12 + 8 + j.length + 8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  dv.setUint32(20 + j.length, b.length, true); dv.setUint32(24 + j.length, 0x004e4942, true); out.set(b, 28 + j.length);
  return out;
}

test('glTF with its .bin and texture beside it: Z up, placed by its node, texture, tint and vertex colours', async () => {
  const { bytes, json } = gltfJson('quad.bin');
  const m = await importModel(memorySource('quad.gltf', { 'quad.gltf': JSON.stringify(json), 'quad.bin': bytes, 'tex/skin.png': PNG }));
  assert.equal(m.format, 'glTF');
  assert.equal(m.units, 'm');
  assert.equal(m.mesh.triangles.length / 3, 2);
  const b = bounds(m.mesh);
  // glTF (x, y, z) → (x, −z, y): the quad stands in X–Z, 2000 up
  assert.deepEqual(b.min.map((v) => Math.round(v)), [0, 0, 2000]);
  assert.deepEqual(b.max.map((v) => Math.round(v)), [1000, 0, 3000]);
  assert.equal(m.materials.length, 1);
  assert.equal(m.materials[0].name, 'Skin');
  assert.equal(m.materials[0].texture?.name, 'skin.png');
  assert.equal(m.materials[0].texture?.path, 'tex/skin.png');
  assert.ok(m.materials[0].texture?.bytes);
  assert.deepEqual(m.materials[0].tint, [188, 255, 255], 'the factor in sRGB');
  assert.ok(m.uvs && m.uvs.length === 12);
  assert.ok(m.vertexColours);
  // the first corner is red
  assert.deepEqual([...m.vertexColours!.subarray(0, 3)], [255, 0, 0]);
});

test('glTF: a missing texture and data file are noted, a compressed one refused', async () => {
  const { bytes, json } = gltfJson('quad.bin', { uri: 'gone.png' });
  const m = await importModel(memorySource('quad.gltf', { 'quad.gltf': JSON.stringify(json), 'quad.bin': bytes }));
  assert.equal(m.materials[0].texture?.bytes, null);
  assert.match(m.materials[0].note ?? '', /wasn't found/);
  await assert.rejects(importModel(memorySource('quad.gltf', { 'quad.gltf': JSON.stringify(json) })), /data file is missing/);
  const draco = { ...json, extensionsRequired: ['KHR_draco_mesh_compression'] };
  await assert.rejects(importModel(memorySource('d.gltf', { 'd.gltf': JSON.stringify(draco) })), /compressed/);
  await assert.rejects(importModel(memorySource('x.gltf', { 'x.gltf': '{"nope": 1}' })), /isn't a glTF file/);
});

test('GLB with the picture inside it, a triangle strip, and a material with no texture', async () => {
  const { bytes, json } = gltfJson(undefined);
  // the picture in the binary chunk, after the geometry
  const bin = new Uint8Array(bytes.length + PNG.length);
  bin.set(bytes); bin.set(PNG, bytes.length);
  const j = structuredClone(json) as typeof json & { bufferViews: object[]; meshes: { primitives: object[] }[]; materials: object[] };
  j.bufferViews.push({ buffer: 0, byteOffset: bytes.length, byteLength: PNG.length });
  j.images = [{ bufferView: 4, mimeType: 'image/png', name: 'inside' }];
  // a second primitive: the same corners as a strip, in a plain red material
  j.accessors.push({ bufferView: 3, componentType: 5123, count: 4, type: 'SCALAR' });
  j.meshes[0].primitives.push({ attributes: { POSITION: 0 }, indices: 4, mode: 5, material: 1 });
  j.materials.push({ name: 'Red', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } });
  const m = await importModel(memorySource('quad.glb', { 'quad.glb': glb(j, bin) }));
  assert.equal(m.format, 'glTF (GLB)');
  assert.equal(m.mesh.triangles.length / 3, 4, 'two from the list and two from the strip');
  assert.equal(m.materials[0].texture?.name, 'inside');
  assert.deepEqual([...(m.materials[0].texture?.bytes ?? [])], [...PNG]);
  assert.deepEqual(m.materials[1].colour, [255, 0, 0]);
  assert.equal(m.materials[1].texture, undefined);
  assert.deepEqual([...new Set(m.faceMaterial)].sort(), [0, 1]);
});

test('glTF marked as at print size (INTERCHANGE.md §2) says so; one without the marker does not', async () => {
  const { bytes, json } = gltfJson(undefined);
  const plain = await importModel(memorySource('quad.glb', { 'quad.glb': glb(json, bytes) }));
  assert.equal(plain.printSize, undefined);
  const marked = { ...json, asset: { version: '2.0', generator: 'test', extras: { modelWorkshop: { version: 1, printSize: true } } } };
  const m = await importModel(memorySource('quad.glb', { 'quad.glb': glb(marked, bytes) }));
  assert.equal(m.printSize, true);
  assert.equal(m.units, 'm');
});

test('GLB parts named on primitives (INTERCHANGE.md §3.1) and every texture listed on the asset with its role (§4.5)', async () => {
  // two quads in one vertex list; a node whose primitives name parts 5 (two materials) and 7, and a second node
  // placing the first quad again with an unnamed primitive
  const pos = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 3, 0, 0, 4, 0, 0, 4, 1, 0, 3, 1, 0]);
  const uv = Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const pics = [0, 1, 2].map((k) => Uint8Array.from([...PNG, k]));
  const parts: ArrayBufferView[] = [pos, uv, Uint32Array.from([0, 1, 2]), Uint32Array.from([0, 2, 3]), Uint32Array.from([4, 5, 6, 4, 6, 7]), Uint32Array.from([0, 1, 2, 0, 2, 3]), ...pics];
  const bin = new Uint8Array(parts.reduce((n, p) => n + ((p.byteLength + 3) & ~3), 0));
  let o = 0;
  const bufferViews = parts.map((p) => { const v = { buffer: 0, byteOffset: o, byteLength: p.byteLength }; bin.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), o); o += (p.byteLength + 3) & ~3; return v; });
  const index = (view: number, count: number) => ({ bufferView: view, componentType: 5125, count, type: 'SCALAR' });
  const part = (i: number, name: string) => ({ modelWorkshop: { part: { index: i, name } } });
  const attributes = { POSITION: 0, TEXCOORD_0: 1 };
  const json = {
    asset: { version: '2.0', generator: 'test', extras: { modelWorkshop: { version: 1, textures: [
      { index: 0, name: 'blade_a', role: 'colour' }, { index: 2, name: 'skin2', role: 'colour' },
      { index: 1, name: 'blade_n', role: 'normal' }, { index: 9, name: 'gone', role: 'colour' }, { index: 0, name: 'again', role: 'colour' },
      { index: 2, name: 'gloss', role: 'roughness' },
    ] } } },
    scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 1, translation: [10, 0, 0] }],
    meshes: [
      { primitives: [
        { attributes, indices: 2, material: 0, extras: part(5, 'Blade') },
        { attributes, indices: 4, material: 0, extras: part(7, 'Guard') },
        { attributes, indices: 3, material: 1, extras: part(5, 'Blade') },
      ] },
      { primitives: [{ attributes, indices: 5, material: 1 }] },
    ],
    materials: [{ name: 'Steel', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }, { name: 'Leather' }],
    textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
    images: pics.map((_, k) => ({ bufferView: 6 + k, mimeType: 'image/png' })),
    buffers: [{ byteLength: bin.length }], bufferViews,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0, 0, 0], max: [4, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 8, type: 'VEC2' },
      index(2, 3), index(3, 3), index(4, 6), index(5, 6),
    ],
  };
  const m = await importModel(memorySource('parts.glb', { 'parts.glb': glb(json, bin) }));
  assert.equal(m.mesh.triangles.length / 3, 6);
  // parts in the order they first appear: node 0's part 5 and part 7, then node 1 as a part of its own
  assert.deepEqual([...m.faceGroup], [0, 1, 1, 0, 2, 2]);
  assert.deepEqual(m.groupNames, ['Blade', 'Guard', '']);
  assert.deepEqual([...m.faceMaterial], [0, 0, 0, 1, 1, 1]);
  // each primitive took only the vertices it uses: the second node's quad is the first moved 10 m, nothing more
  assert.equal(m.mesh.positions.length / 3, 12);
  const b = bounds(m.mesh);
  assert.deepEqual([b.min[0], b.max[0]].map((v) => Math.round(v)), [0, 11]);
  // the textures listed, each once, in order, by the name given, with their roles; roles not known here and
  // missing pictures left out
  assert.deepEqual(m.textures?.map((t) => [t.texture.name, t.role, t.texture.bytes?.at(-1)]), [['blade_a', 'colour', 0], ['skin2', 'colour', 2], ['blade_n', 'normal', 1]]);
  assert.equal(m.textures![0].texture.bytes, m.materials[0].texture?.bytes, 'the material\'s own picture, read once');
  // a file without the keys: a part per mesh, no names, no list
  const plain = structuredClone(json) as typeof json;
  delete (plain.asset as { extras?: unknown }).extras;
  for (const mesh of plain.meshes) for (const p of mesh.primitives as { extras?: unknown }[]) delete p.extras;
  const q = await importModel(memorySource('plain.glb', { 'plain.glb': glb(plain, bin) }));
  assert.deepEqual([...q.faceGroup], [0, 0, 0, 0, 1, 1]);
  assert.equal(q.groupNames, undefined);
  assert.equal(q.textures, undefined);
});

test('a primitive keeps only the vertices its triangles use', () => {
  assert.equal(usedVertices([0, 1, 2, 2, 1, 3], 4), null, 'all of them: nothing to pick');
  const u = usedVertices([5, 3, 4, 9, 3, 5], 6)!;
  assert.deepEqual([...u.vertices], [3, 4, 5]);
  assert.deepEqual([...u.indices], [2, 0, 1, 0xffffffff, 0, 2], 'an index past the list stays past it');
});

test('OBJ with its MTL: faces fanned, negative indices, V flipped, textures with options, colours and groups', async () => {
  const obj = [
    'mtllib parts.mtl',
    '# 1000 units per metre',
    'v 0 0 0', 'v 10 0 0', 'v 10 10 0', 'v 0 10 0',
    'v 0 0 5 1 0 0', // a vertex colour (the others white)
    'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1',
    'o first', 'usemtl Wood',
    'f 1/1 2/2 3/3 4/4', // a quad: two triangles
    'o second', 'usemtl Paint',
    'f -1/1 -4/2 -3/3', // the last vertex and the first two, counted back
  ].join('\n');
  const mtl = 'newmtl Wood\nKd 0.5 0.25 1\nmap_Kd -s 1 1 1 -bm 0.5 textures/wood grain.png\n\nnewmtl Paint\nKd 1 0 0\nmap_Kd missing.tga\n';
  const m = await importModel(memorySource('parts.obj', { 'parts.obj': obj, 'parts.mtl': mtl, 'textures/wood grain.png': PNG }));
  assert.equal(m.format, 'Wavefront OBJ');
  assert.equal(m.units, 'mm', 'from the units-per-metre comment');
  assert.equal(m.mesh.triangles.length / 3, 3);
  assert.deepEqual([...m.faceMaterial], [0, 0, 1]);
  assert.deepEqual([...m.faceGroup], [0, 0, 1]);
  assert.equal(m.materials[0].name, 'Wood');
  assert.deepEqual(m.materials[0].colour, [128, 64, 255]);
  assert.equal(m.materials[0].texture?.path, 'textures/wood grain.png');
  assert.ok(m.materials[0].texture?.bytes);
  assert.equal(m.materials[1].texture?.bytes, null);
  assert.match(m.materials[1].note ?? '', /wasn't found/);
  // Y up → Z up: (x, y, z) → (x, −z, y)
  const b = bounds(m.mesh);
  assert.deepEqual(b.min, [0, -5, 0]);
  assert.deepEqual(b.max.map((v) => v + 0), [10, 0, 10]);
  // V up → V down: the first corner's vt (0, 0) is (0, 1)
  assert.deepEqual([...m.uvs!.subarray(0, 2)], [0, 1]);
  assert.ok(m.vertexColours, 'one vertex has a colour, so all do');
  assert.deepEqual([...m.vertexColours!.subarray(18, 21)], [255, 0, 0], 'the last triangle starts at the red vertex');
  assert.equal(mapFile('-o 0.5 0.5 -clamp on a b.png'), 'a b.png');
  await assert.rejects(importModel(memorySource('e.obj', { 'e.obj': 'v 0 0 0\n' })), /no faces/);
});

test('OBJ without a library line finds one of its own name, and notes a library it cannot find', async () => {
  const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl Red\nf 1 2 3\n';
  const a = await importModel(memorySource('tri.obj', { 'tri.obj': obj, 'tri.mtl': 'newmtl Red\nKd 1 0 0\n' }));
  assert.deepEqual(a.materials[0].colour, [255, 0, 0]);
  const b = await importModel(memorySource('tri.obj', { 'tri.obj': `mtllib gone.mtl\n${obj}` }));
  assert.ok(b.notes.some((n) => /gone\.mtl wasn't found/.test(n)));
});

/** An ActorX file: chunks of a 32-byte header (id, type, size, count) and their data. */
function psk(chunks: { id: string; size: number; count: number; data: Uint8Array }[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + 32 + c.data.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let o = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.id.length; i++) out[o + i] = c.id.charCodeAt(i);
    dv.setInt32(o + 24, c.size, true); dv.setInt32(o + 28, c.count, true);
    out.set(c.data, o + 32);
    o += 32 + c.data.length;
  }
  return out;
}

function quadPsk(normalsDown = false) {
  const points = new Float32Array([0, 0, 0, 100, 0, 0, 100, 100, 0, 0, 100, 0]); // cm
  const wedges = new Uint8Array(4 * 16);
  const wv = new DataView(wedges.buffer);
  [[0, 0, 0], [1, 1, 0], [2, 1, 1], [3, 0, 1]].forEach(([p, u, v], i) => { wv.setUint16(i * 16, p, true); wv.setFloat32(i * 16 + 4, u, true); wv.setFloat32(i * 16 + 8, v, true); wedges[i * 16 + 12] = i < 2 ? 0 : 1; });
  const faces = new Uint8Array(2 * 12);
  const fv = new DataView(faces.buffer);
  [[0, 1, 2, 0], [0, 2, 3, 1]].forEach(([a, b, c, m], i) => { fv.setUint16(i * 12, a, true); fv.setUint16(i * 12 + 2, b, true); fv.setUint16(i * 12 + 4, c, true); faces[i * 12 + 6] = m; });
  const mats = new Uint8Array(2 * 88);
  ['MI_Body', 'MI_Eyes'].forEach((n, i) => { for (let k = 0; k < n.length; k++) mats[i * 88 + k] = n.charCodeAt(k); });
  const normals = new Float32Array(12).map((_, i) => (i % 3 === 2 ? (normalsDown ? -1 : 1) : 0));
  return psk([
    { id: 'ACTRHEAD', size: 0, count: 0, data: new Uint8Array() },
    { id: 'PNTS0000', size: 12, count: 4, data: new Uint8Array(points.buffer) },
    { id: 'VTXW0000', size: 16, count: 4, data: wedges },
    { id: 'FACE0000', size: 12, count: 2, data: faces },
    { id: 'MATT0000', size: 88, count: 2, data: mats },
    { id: 'VTXNORMS', size: 12, count: 4, data: new Uint8Array(normals.buffer) },
  ]);
}

test('PSK: centimetres, mirrored in Y, its materials and their textures found by name', async () => {
  const bytes = quadPsk();
  const raw = readPsk(bytes, 'quad.pskx');
  assert.deepEqual(raw.materials, ['MI_Body', 'MI_Eyes']);
  assert.equal(raw.faces.length, 6);
  const m = await importModel(memorySource('quad.pskx', {
    'quad.pskx': bytes,
    'MI_Body.mat': 'Diffuse=T_Body_D\nNormal=T_Body_N\n',
    'Textures/T_Body_D.tga': PNG,
    'Textures/T_Body_N.tga': PNG,
    'T_Eyes.png': PNG,
  }));
  assert.equal(m.format, 'ActorX static mesh');
  assert.equal(m.units, 'cm');
  assert.equal(m.mesh.triangles.length / 3, 2);
  const b = bounds(m.mesh);
  assert.deepEqual(b.min, [0, -100, 0], 'Y mirrored');
  assert.deepEqual(b.max, [100, 0, 0]);
  assert.equal(m.materials[0].texture?.path, 'Textures/T_Body_D.tga', 'the diffuse parameter, not the normal map');
  assert.equal(m.materials[0].note, 'from its material file');
  assert.equal(m.materials[1].texture?.path, 'T_Eyes.png', 'no material file: a picture named like the material');
  assert.deepEqual([...m.faceMaterial], [0, 1]);
});

test('PSK faces are wound to agree with the stored normals', async () => {
  const up = await importModel(memorySource('q.psk', { 'q.psk': quadPsk(false) }));
  const down = await importModel(memorySource('q.psk', { 'q.psk': quadPsk(true) }));
  const normalZ = (m: typeof up) => {
    const P = m.mesh.positions, T = m.mesh.triangles;
    const [a, b, c] = [T[0] * 3, T[1] * 3, T[2] * 3];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1];
    return Math.sign(ux * vy - uy * vx);
  };
  assert.equal(normalZ(up), 1);
  assert.equal(normalZ(down), -1);
  assert.match(up.notes.join(' '), /Not found beside the model|^$/);
  assert.throws(() => readPsk(new Uint8Array(40), 'x.psk'), /isn't an ActorX model/);
});

test('material files name their textures in every way the exporters write them', () => {
  assert.equal(textureName("Texture2D'/Game/Chars/T_Hero_D.T_Hero_D'"), 'T_Hero_D');
  assert.equal(textureName('C:\\export\\T_Hero_N.png'), 'T_Hero_N');
  assert.equal(textureName({ ObjectName: "Texture2D'T_Cape_D'" }), 'T_Cape_D');
  assert.deepEqual(materialTextures('m.json', JSON.stringify({ Textures: { Diffuse: "Texture2D'/Game/T_A.T_A'" }, Parameters: { TextureParameterValues: [{ ParameterInfo: { Name: 'Normal' }, ParameterValue: "Texture2D'T_B'" }] } })), [['Diffuse', 'T_A'], ['Normal', 'T_B']]);
  assert.deepEqual(materialTextures('m.props.txt', 'TextureParameterValues[0] = { ParameterInfo = { Name=BaseColor }, ParameterValue=Texture2D\'/Game/T_C.T_C\' }'), [['BaseColor', 'T_C']]);
  assert.deepEqual(materialTextures('m.mat', 'Diffuse=T_D\nSpecular=None\n'), [['Diffuse', 'T_D']]);
});

test('Dark STL\'s Export for Model Workshop (fixtures/darkstl-painter.glb): its parts by name and its textures listed', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/darkstl-painter.glb', import.meta.url)));
  const m = await importModel(memorySource('c2000_for_workshop.glb', { 'c2000_for_workshop.glb': bytes }));
  assert.deepEqual(m.groupNames, ['Mesh 0', 'Mesh 1']);
  assert.deepEqual([...new Set(m.faceGroup)], [0, 1]);
  assert.deepEqual(m.textures?.map((t) => [t.texture.name, t.role]), [['c2000_a', 'colour']]);
  assert.equal(m.textures![0].texture.bytes, m.materials[0].texture?.bytes, 'the material\'s own picture');
  assert.ok(m.rig?.joints, 'still weighted to its skeleton, each part its own vertices');
});
