// Opens the built app in Chromium and walks it through every way in: a
// textured OBJ, glTF, Collada, FBX and PLY made here, each painted from its
// texture (or vertex colours) and saved as a painted 3MF, which is read back.
// Then a model of overlapping parts made watertight on the Repair tab (the
// original shown to compare by Original under the view, nothing painted on
// it, and Edited back), cut into pieces with joints on the Cut tab (a step
// in History, undone) and each piece saved, and the hand tools on a cube (and the extra ones: symmetry,
// protected colours, tips, line, shape, band, height and slope, pattern,
// parts, clean-up, replace and sort), with text in a bundled font and an icon
// stamped on it, stamps kept as stamps (wrapped, with a border, dragged,
// changed in the Stamps panel, baked), Noto emoji in colour and in one
// colour, the Measure tool, the views and the axes in the corner, and the
// Save choices (baked paint, every piece in one file); the work saved as a
// project file and to the library, and opened again as it was, after a
// reload too; then the print tools: filaments, a palette suggested, the
// colour-change plan and checks, turning and mirroring (and the same from the
// tools over the view), the side panels shut and opened, the printer's bed,
// joints placed by hand, a plate, and hollowing. A rigged GLB is posed on
// the Pose tab (an animation's frame, a bone turned, its paint kept), and a
// body in a coat with a cape repaired on the Repair tab. The cube is painted
// from a photo of itself, and Generate a picture asks a local generator the
// test answers (smoke-picture.mjs). The cube is painted in colour mixes and
// saved for the P3C (smoke-mixing.mjs), and the Texture tab's planned colours
// and one material painted on its own (smoke-texture.mjs). Last, the Remesh tab: colours raised
// and sunk (an inlay saved by Split by colour), undone, knurling,
// simplifying, and the walls measured on Print Review; Refine mesh by both
// methods, and Displace with its choices per material (smoke-remesh.mjs). Then Select on Model: faces selected by a
// click (a face, a surface, a piece, a material, a part), removed, made a part, kept alone (smoke-select.mjs); by a box and a lasso, kept
// over every workspace, painted inside, hidden and shown again (smoke-select-shared.mjs). Then the
// view's cube and aids and the Scene tab (smoke-scene.mjs), the parts in Scene selected, renamed and merged
// (smoke-parts.mjs), and painting both sides at once and side by side (smoke-paint2.mjs), then the
// view's Section and Measure, in every workspace (smoke-inspect.mjs), Lay flat on Model (smoke-flat.mjs),
// variants kept, switched and compared (smoke-variants.mjs), and handles on a part selected in Scene: moved,
// turned, sized and dropped to the bed, by numbers and by a drag (smoke-handles.mjs), the Cut tab: its directions
// and handles, the cut's card and the Cut list, and Cut it as a step in History, kept by a project (smoke-cut.mjs),
// History as one list of every step, undone in order whatever each was, Original the model as opened
// (smoke-history.mjs), notices over the view, the placement menus as pictures and lengths in inches (smoke-notes.mjs), and
// last Preferences: the mouse, the orthographic camera, Zoom to selected, inches, the theme and the printer, kept over a
// reload (smoke-prefs.mjs). Run with
// `npm run smoke` (it builds first); it needs Playwright's Chromium.

import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { deflateSync, inflateRawSync } from 'node:zlib';
import { smokeInfra } from './smoke-infra.mjs';
import { smokePicture } from './smoke-picture.mjs';
import { smokeMixing } from './smoke-mixing.mjs';
import { smokeTexture } from './smoke-texture.mjs';
import { smokeRemesh } from './smoke-remesh.mjs';
import { smokeDisplaceView } from './smoke-displace-view.mjs';
import { smokeSelect } from './smoke-select.mjs';
import { smokeSelectShared } from './smoke-select-shared.mjs';
import { smokeScene } from './smoke-scene.mjs';
import { smokePaint2 } from './smoke-paint2.mjs';
import { smokeParts } from './smoke-parts.mjs';
import { smokeInspect } from './smoke-inspect.mjs';
import { smokeFlat } from './smoke-flat.mjs';
import { smokeVariants } from './smoke-variants.mjs';
import { smokeHandles } from './smoke-handles.mjs';
import { smokeRings } from './smoke-rings.mjs';
import { smokePrefs } from './smoke-prefs.mjs';
import { smokeCut } from './smoke-cut.mjs';
import { smokeHistory } from './smoke-history.mjs';
import { smokeNotes } from './smoke-notes.mjs';

// the tabs down the left, by the names they had: Clean and Finish are parts of Repair now; Textures is the Texture
// tab (one view since the Basic and Advanced parts were joined); every fold opened, so the checks reach what is in them
const TAB_OF = { clean: 'repair', finish: 'repair' };
async function goTab(page, t) {
  await page.click(`#tabs button[data-tab="${TAB_OF[t] ?? t}"]`);
  await openFolds(page);
}
const openFolds = (page) => page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
// the right panel's Scene (data-rtab "history": the parts, the model's numbers, the compare, the model's steps, the
// paint history) or Export (the project, Save, filaments)
const goRight = (page, t) => page.click(`#right-tabs button[data-rtab="${t}"]`);
/** The rows of History: icon:name, the step the work is at marked * */
const historyRows = () => page.$$eval('#history li', (ls) => ls.map((l) => `${l.querySelector('.history-icon .ic')?.dataset.ic}:${l.querySelector('.history-label').textContent}${l.classList.contains('current') ? '*' : ''}`));
// a side to look from: the cube's face buttons, pressed as the View menu presses them (a face turned away can't be clicked)
const lookFrom = (page, view) => page.$eval(`#views button[data-view="${view}"]`, (b) => b.click());

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = new URL('../dist/', import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), 'model-painter-smoke-'));

// ---------- the test models ----------
function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// four quarters: red, green, blue, white (V down: the top rows are red and green)
const QUARTERS = [[220, 30, 30], [30, 180, 60], [30, 60, 220], [245, 245, 245]];
writeFileSync(join(out, 'quarters.png'), png(64, 64, (x, y) => [...QUARTERS[(y < 32 ? 0 : 2) + (x < 32 ? 0 : 1)], 255]));

// a 40 mm open plate as Dark STL exports one (GLB, Y up): one material with a height map in
// extras.modelWorkshop (docs/INTERCHANGE.md §4.3), a white disc in the middle on mid grey
{
  const disc = png(64, 64, (x, y) => { const v = Math.hypot(x - 31.5, y - 31.5) < 16 ? 255 : 128; return [v, v, v, 255]; });
  const pos = Float32Array.from([0, 0, 0, 40, 0, 0, 40, 0, -40, 0, 0, -40]);
  const uv = Float32Array.from([0, 1, 1, 1, 1, 0, 0, 0]);
  const idx = Uint16Array.from([0, 1, 2, 0, 2, 3, 0, 0]);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(uv.buffer), Buffer.from(idx.buffer)]);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 32 }, { buffer: 0, byteOffset: 80, byteLength: 12 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, -40], max: [40, 0, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    images: [{ uri: `data:image/png;base64,${disc.toString('base64')}`, name: 'disc-height.png' }],
    textures: [{ source: 0 }],
    materials: [{ name: 'Plate', extras: { modelWorkshop: { height: { index: 0, midLevel: 0.5, depth: 2 } } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const body = Buffer.concat([chunk(0x4e4f534a, text), chunk(0x004e4942, bin)]);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  writeFileSync(join(out, 'plate-height.glb'), Buffer.concat([head, body]));
}

// a 40 mm cube (in the units each format has), every face showing the whole texture
const C = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
const UV = [[0, 0], [1, 0], [1, 1], [0, 1]]; // V up, as these formats have it
const s = 20;
const obj = ['mtllib cube.mtl', ...C.map((p) => `v ${p.map((v) => v * s).join(' ')}`), ...UV.map((t) => `vt ${t.join(' ')}`), 'usemtl Body',
  ...QUADS.map((q) => `f ${q.map((v, k) => `${v + 1}/${k + 1}`).join(' ')}`)].join('\n');
writeFileSync(join(out, 'cube.obj'), obj);
writeFileSync(join(out, 'cube.mtl'), 'newmtl Body\nKd 1 1 1\nmap_Kd quarters.png\n');
// for Edit material on Texture: the cube with two textured materials, three sides each, the second in yellow and purple
// stripes (left and right halves), to paint one material on its own
writeFileSync(join(out, 'stripes.png'), png(64, 64, (x) => (x < 32 ? [240, 200, 30, 255] : [120, 40, 160, 255])));
writeFileSync(join(out, 'two.obj'), ['mtllib two.mtl', ...C.map((p) => `v ${p.map((v) => v * s).join(' ')}`), ...UV.map((t) => `vt ${t.join(' ')}`),
  'usemtl Body', ...QUADS.slice(0, 3).map((q) => `f ${q.map((v, k) => `${v + 1}/${k + 1}`).join(' ')}`),
  'usemtl Trim', ...QUADS.slice(3).map((q) => `f ${q.map((v, k) => `${v + 1}/${k + 1}`).join(' ')}`)].join('\n'));
writeFileSync(join(out, 'two.mtl'), 'newmtl Body\nKd 1 1 1\nmap_Kd quarters.png\nnewmtl Trim\nKd 1 1 1\nmap_Kd stripes.png\n');
// for the Repair tab: two textured cubes pushed into each other (each its own object) and an open sheet hanging off
// one (a cape), Y up as OBJ has it: 26 triangles, 4 open edges
{
  const lines = ['mtllib cube.mtl', ...UV.map((t) => `vt ${t.join(' ')}`), 'usemtl Body'];
  let base = 0;
  for (const [name, at] of [['a', [0, 0, 0]], ['b', [12, 14, 10]]]) {
    lines.push(`o ${name}`, ...C.map((p) => `v ${p.map((v, d) => v * 12 + at[d]).join(' ')}`), ...QUADS.map((q) => `f ${q.map((v, k) => `${v + base + 1}/${k + 1}`).join(' ')}`));
    base += 8;
  }
  lines.push('o cape', 'v -12 -14 13', 'v 12 -14 13', 'v 12 10 22', 'v -12 10 22', `f ${[1, 2, 3, 4].map((v, k) => `${base + v}/${k + 1}`).join(' ')}`);
  writeFileSync(join(out, 'parts.obj'), lines.join('\n'));
}

const tris = QUADS.flatMap((q) => [[q[0], q[1], q[2], 0, 1, 2], [q[0], q[2], q[3], 0, 2, 3]]);
const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
 <asset><unit name="millimetre" meter="0.001"/><up_axis>Z_UP</up_axis></asset>
 <library_images><image id="tex" name="tex"><init_from>quarters.png</init_from></image></library_images>
 <library_effects><effect id="fx"><profile_COMMON>
  <newparam sid="surf"><surface type="2D"><init_from>tex</init_from></surface></newparam>
  <newparam sid="samp"><sampler2D><source>surf</source></sampler2D></newparam>
  <technique sid="common"><lambert><diffuse><texture texture="samp" texcoord="UV"/></diffuse></lambert></technique>
 </profile_COMMON></effect></library_effects>
 <library_materials><material id="mat" name="Body"><instance_effect url="#fx"/></material></library_materials>
 <library_geometries><geometry id="geo"><mesh>
  <source id="pos"><float_array id="pos-a" count="24">${C.flat().map((v) => v * s).join(' ')}</float_array><technique_common><accessor source="#pos-a" count="8" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
  <source id="uv"><float_array id="uv-a" count="8">${UV.flat().join(' ')}</float_array><technique_common><accessor source="#uv-a" count="4" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
  <vertices id="vtx"><input semantic="POSITION" source="#pos"/></vertices>
  <triangles material="mat" count="12"><input semantic="VERTEX" source="#vtx" offset="0"/><input semantic="TEXCOORD" source="#uv" offset="1" set="0"/><p>${tris.map((t) => `${t[0]} ${t[3]} ${t[1]} ${t[4]} ${t[2]} ${t[5]}`).join(' ')}</p></triangles>
 </mesh></geometry></library_geometries>
 <library_visual_scenes><visual_scene id="scene"><node id="n"><instance_geometry url="#geo"><bind_material><technique_common><instance_material symbol="mat" target="#mat"><bind_vertex_input semantic="UV" input_semantic="TEXCOORD" input_set="0"/></instance_material></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
 <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`;
writeFileSync(join(out, 'cube.dae'), dae);

// FBX (ASCII, 7.4), Y up: the cube's z becomes y
const fbxPos = C.flatMap(([x, y, z]) => [x * s, z * s, -y * s]);
const fbxIdx = QUADS.flatMap((q) => q.map((v, k) => (k === 3 ? -v - 1 : v)));
const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",0.1
	}
}
Objects:  {
	Geometry: 100, "Geometry::Cube", "Mesh" {
		Vertices: *24 {
			a: ${fbxPos.join(',')}
		}
		PolygonVertexIndex: *24 {
			a: ${fbxIdx.join(',')}
		}
		GeometryVersion: 124
		LayerElementUV: 0 {
			Version: 101
			Name: "UVMap"
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "IndexToDirect"
			UV: *8 {
				a: ${UV.flat().join(',')}
			}
			UVIndex: *24 {
				a: ${QUADS.flatMap(() => [0, 1, 2, 3]).join(',')}
			}
		}
		LayerElementMaterial: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
				a: 0
			}
		}
		Layer: 0 {
			Version: 100
			LayerElement:  {
				Type: "LayerElementUV"
				TypedIndex: 0
			}
			LayerElement:  {
				Type: "LayerElementMaterial"
				TypedIndex: 0
			}
		}
	}
	Model: 200, "Model::Cube", "Mesh" {
		Version: 232
		Properties70:  {
		}
	}
	Material: 300, "Material::Body", "" {
		Version: 102
		ShadingModel: "lambert"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0.8,0.8,0.8
		}
	}
	Video: 500, "Video::quarters", "Clip" {
		Type: "Clip"
		Filename: "C:\\Users\\someone\\textures\\quarters.png"
		RelativeFilename: "textures\\quarters.png"
	}
	Texture: 400, "Texture::quarters", "" {
		Type: "TextureVideoClip"
		Version: 202
		TextureName: "Texture::quarters"
		FileName: "C:\\\\Users\\\\someone\\\\textures\\\\quarters.png"
		RelativeFilename: "textures\\\\quarters.png"
	}
}
Connections:  {
	C: "OO",200,0
	C: "OO",100,200
	C: "OO",300,200
	C: "OP",400,300, "DiffuseColor"
	C: "OO",500,400
}
`;
writeFileSync(join(out, 'cube.fbx'), fbx);

// PLY with vertex colours, no texture
const ply = ['ply', 'format ascii 1.0', 'element vertex 8', 'property float x', 'property float y', 'property float z', 'property uchar red', 'property uchar green', 'property uchar blue',
  'element face 12', 'property list uchar int vertex_indices', 'end_header',
  ...C.map((p) => `${p.map((v) => v * s).join(' ')} ${p[2] > 0 ? '220 30 30' : '30 60 220'}`),
  ...tris.map((t) => `3 ${t[0]} ${t[1]} ${t[2]}`)].join('\n');
writeFileSync(join(out, 'cube.ply'), ply);

// for the Pose tab: a GLB of a column 100 mm tall on two bones (the spine half way up holds the top half), with an
// animation bending the spine a quarter turn, as Dark STL's Export for Model Workshop writes them (TRS joints,
// inverse bind matrices of the pose shown, LINEAR tracks in seconds, extras.fps)
function glbOf(json, arrays) {
  const views = [], accessors = [], parts = [];
  let length = 0;
  for (const a of arrays) {
    const bytes = Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    const acc = { bufferView: views.length - 1, componentType: a.data instanceof Float32Array ? 5126 : a.data instanceof Uint16Array ? 5123 : 5121, count: a.count, type: a.type };
    if (a.min) Object.assign(acc, { min: a.min, max: a.max });
    accessors.push(acc);
    parts.push(bytes, Buffer.alloc(pad));
    length += bytes.length + pad;
  }
  let text = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, ...json, buffers: [{ byteLength: length }], bufferViews: views, accessors }));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(parts);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const ch = (len, kind) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(kind, 4); return b; };
  return Buffer.concat([head, ch(text.length, 0x4e4f534a), text, ch(bin.length, 0x004e4942), bin]);
}
{
  // Y up, metres: a 20 × 100 × 20 mm column in 10 rings
  const pos = [], idx = [], joints = [], weights = [];
  const ring = [[-0.01, -0.01], [0.01, -0.01], [0.01, 0.01], [-0.01, 0.01]];
  for (let r = 0; r <= 10; r++) for (const [x, z] of ring) { const y = r * 0.01; pos.push(x, y, z); joints.push(y > 0.05 ? 1 : 0, 0, 0, 0); weights.push(1, 0, 0, 0); }
  for (let r = 0; r < 10; r++) for (let k = 0; k < 4; k++) {
    const a = r * 4 + k, b = r * 4 + ((k + 1) % 4), c = a + 4, d = b + 4;
    idx.push(a, b, d, a, d, c);
  }
  idx.push(0, 2, 1, 0, 3, 2, 40, 41, 42, 40, 42, 43);
  const ibm = new Float32Array(32); [0, 5, 10, 15, 16, 21, 26, 31].forEach((i) => { ibm[i] = 1; }); ibm[16 + 13] = -0.05;
  const s = Math.SQRT1_2;
  const gltf = {
    scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0, name: 'column' }, { name: 'Hips', children: [2], translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, { name: 'Spine', translation: [0, 0.05, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, indices: 3 }] }],
    skins: [{ joints: [1, 2], inverseBindMatrices: 4 }],
    animations: [{ name: 'Bend', extras: { fps: 30 }, samplers: [{ input: 5, output: 6, interpolation: 'LINEAR' }, { input: 7, output: 8, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }, { sampler: 1, target: { node: 1, path: 'translation' } }] }],
  };
  writeFileSync(join(out, 'rigged.glb'), glbOf(gltf, [
    { data: Float32Array.from(pos), type: 'VEC3', count: pos.length / 3, min: [-0.01, 0, -0.01], max: [0.01, 0.1, 0.01] },
    { data: Uint8Array.from(joints), type: 'VEC4', count: joints.length / 4 },
    { data: Float32Array.from(weights), type: 'VEC4', count: weights.length / 4 },
    { data: Uint16Array.from(idx), type: 'SCALAR', count: idx.length },
    { data: ibm, type: 'MAT4', count: 2 },
    { data: Float32Array.from([0, 1]), type: 'SCALAR', count: 2, min: [0], max: [1] },
    { data: Float32Array.from([0, 0, 0, 1, 0, 0, s, s]), type: 'VEC4', count: 2 },
    { data: Float32Array.from([0]), type: 'SCALAR', count: 1, min: [0], max: [0] },
    { data: Float32Array.from([0, 0, 0]), type: 'VEC3', count: 1 },
  ]));
}
// for the Repair tab: a body inside a coat (each closed) with a cape hanging behind, in millimetres
{
  const lines = [];
  let base = 0;
  const boxOf = (name, lo, hi) => {
    lines.push(`o ${name}`, ...C.map((p) => `v ${p.map((v, d) => (v < 0 ? lo[d] : hi[d])).join(' ')}`), ...QUADS.map((q) => `f ${q.map((v) => v + base + 1).join(' ')}`));
    base += 8;
  };
  boxOf('body', [-10, -8, 10], [10, 8, 50]);
  boxOf('coat', [-15, -12, 5], [15, 12, 55]);
  lines.push('o cape');
  for (let r = 0; r <= 4; r++) for (let c = 0; c <= 4; c++) lines.push(`v ${-15 + c * 7.5} 20 ${10 + r * 10}`);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const a = base + r * 5 + c + 1; lines.push(`f ${a} ${a + 1} ${a + 6}`, `f ${a} ${a + 6} ${a + 5}`); }
  writeFileSync(join(out, 'coat.obj'), lines.join('\n'));
}

// ---------- a static server for dist ----------
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = existsSync(path) && !path.endsWith('/') ? path : join(root, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

// ---------- reading a saved 3MF back ----------
function unzip(buf) {
  const files = new Map();
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nl).toString();
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + packed);
    files.set(name, method === 8 ? inflateRawSync(data) : data);
    at += 46 + nl + xl + cl;
  }
  return files;
}

const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 880 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url);
// One tool at a time (rail.ts): a control in a tool not in the panel, or in a menu of the bar over the view, is
// brought into sight before it is clicked, filled or ticked, as a person presses its tool on the rail or opens its
// menu first (the rail's own checks below press the rail themselves)
{
  const reveal = (sel) => page.evaluate((s) => {
    let el = null;
    try { el = document.querySelector(s); } catch { return; }
    if (!el) return;
    const menu = el.closest('#view-tools-bar .popover.hidden');
    if (menu) menu.parentElement.querySelector('.tool-button')?.click();
    window.modelPainter?.rail?.reveal(el);
  }, sel).catch(() => {});
  for (const m of ['click', 'dblclick', 'fill', 'check', 'uncheck', 'setChecked', 'selectOption', 'hover', 'focus', 'press', 'type', 'tap']) {
    const real = page[m].bind(page);
    page[m] = async (sel, ...rest) => { if (typeof sel === 'string') await reveal(sel); return real(sel, ...rest); };
  }
}

// the workspaces across the top bar (Pose only for a rigged model), Scene and Export on the right, the rarer settings folded away
{
  const tabs = await page.$$eval('#tabs button[data-tab]', (bs) => bs.filter((b) => !b.classList.contains('hidden')).map((b) => b.textContent.trim()).join(', '));
  const right = await page.$$eval('#right-tabs button[data-rtab]', (bs) => bs.map((b) => b.textContent.trim()).join(', '));
  const folded = await page.evaluate(() => [...document.querySelectorAll('details.more')].filter((d) => !d.open).map((d) => d.id).join(', '));
  check(tabs === 'Model, Repair, Texture, Paint, Remesh, Cut, Print Review' && right === 'Scene, Export' && /tools-more/.test(folded) && /save-more/.test(folded), `the tabs: ${tabs}; on the right: ${right}; folded: ${folded}`);
  // the right panel opens on Scene; the checks below start on Export, as the panel did before 0.17
  check(await page.isVisible('#rtab-history') && await page.isHidden('#rtab-export') && (await page.getAttribute('#history-tab-button', 'aria-selected')) === 'true', 'the right panel opens on Scene');
  await goRight(page, 'export');
  check(!(await page.$('#steps')) && !(await page.$('#chain')) && !(await page.$('#subtabs')), 'no steps in the header, chain over the view or second row of tabs');
  const numbered = await page.$$eval('#panel h2', (hs) => hs.filter((h) => /^\s*\d/.test(h.textContent)).length);
  const sections = await page.evaluate(() => [...document.querySelectorAll('#tab-model details.section > summary h2')].map((h) => h.textContent).join(', '));
  check(numbered === 0 && sections === 'Open a model, Select', `the Model tab's tools, unnumbered (Resize and Orientation are on the bar over the view): ${sections}`);
  const bar = await page.evaluate(() => [...document.querySelectorAll('#view-tools > .pop-wrap > .tool-button, #view-tools > .tool-button')].map((b) => b.getAttribute('aria-label')).join(', '));
  check(bar === 'Resize, Rotate, Flip, Mirror, Least support, Lay flat' && await page.isVisible('#view-tools') && !(await page.$('#rail #tool-resize, #rail #turn-auto, #rail #turn-lay-flat')),
    `Resize, Rotate, Flip, Mirror, Least support and Lay flat are on the bar over the view, not the rail: ${bar}`);
  check(await page.isVisible('#export-3mf') && await page.isHidden('#export-stl') && await page.isHidden('#export-mixing'), 'one main Save button, the other formats folded, mixing only for a mixing palette');
  check(await page.isDisabled('#tool-resize') && await page.isDisabled('#tool-flip') && await page.isHidden('#show-which'), 'the tools over the view wait for a model, and so does Original | Edited');
}

// the workbench's frame (workbench.ts, menus.ts, rail.ts, statusbar.ts) before a model: the dark theme by default,
// a menu item shown disabled while its button is, the workspace switcher, a section map on the rail, Help's shortcuts
{
  const look = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, stored: localStorage.getItem('model-painter-theme'), bg: getComputedStyle(document.body).backgroundColor }));
  check(look.theme === 'dark' && !look.stored && look.bg === 'rgb(22, 24, 29)', `with no theme stored the app is dark: ${JSON.stringify(look)}`);
  check((await page.textContent('#model-stats')) === '' && /Ctrl\+O/.test(await page.textContent('#view-hint')), `the status bar: no model numbers yet, and how to open one: ${await page.textContent('#view-hint')}`);
  // a menu: its items checked as it opens, a disabled one doing nothing, Escape shutting it and giving the focus back
  await page.click('#menu-edit-button');
  const undoItem = '#menu-edit [data-press="undo"]';
  check(await page.isVisible('#menu-edit') && await page.isDisabled('#undo') && (await page.getAttribute(undoItem, 'aria-disabled')) === 'true' && (await page.getAttribute('#menu-edit-button', 'aria-expanded')) === 'true',
    'Edit opens, its Undo shown disabled with nothing to undo');
  await page.click(undoItem, { force: true }); // forced: it is aria-disabled, which Playwright would wait out
  check(await page.isVisible('#menu-edit'), 'a disabled item does nothing (the menu stays open)');
  await page.hover('#menu-view-button');
  check(await page.isHidden('#menu-edit') && await page.isVisible('#menu-view'), 'with one menu open, pointing at another opens that one instead');
  await page.keyboard.press('Escape');
  check(await page.isHidden('#menu-view') && (await page.evaluate(() => document.activeElement?.id)) === 'menu-view-button', 'Escape shuts it, the focus back on its button');
  await page.keyboard.press('ArrowDown');
  const first = await page.evaluate(() => document.activeElement?.textContent);
  await page.keyboard.press('ArrowRight');
  const next = await page.evaluate(() => ({ open: !document.getElementById('menu-help').classList.contains('hidden'), focus: document.activeElement?.closest('[role="menu"]')?.id }));
  await page.keyboard.press('Escape');
  check(/Fit in view/.test(first) && next.open && next.focus === 'menu-help', `the arrow keys: down into View's first item (${first}), right to Help: ${JSON.stringify(next)}`);
  // the switcher: the workspace chosen lit and named over the panel, its tools down the rail
  await page.click('#tabs button[data-tab="relief"]');
  const ws = await page.evaluate(() => ({
    selected: document.querySelector('#tabs button[aria-selected="true"]')?.dataset.tab,
    name: document.getElementById('panel-ws-name').textContent,
    rail: [...document.querySelectorAll('#rail [data-rail]')].filter((g) => !g.classList.contains('hidden')).map((g) => g.dataset.rail).join(),
    map: [...document.querySelectorAll('#rail-map .rail-btn, #rail-map .rail-sep')].map((b) => (b.classList.contains('rail-sep') ? '|' : b.textContent.trim())).join(', '),
  }));
  check(ws.selected === 'relief' && ws.name === 'Remesh' && ws.rail === 'map' && ws.map === 'Refine, Simplify, |, Displace, Colour relief, Bump' && await page.isVisible('#tab-relief'),
    `the switcher shows Remesh, its tools down the rail in two groups: ${JSON.stringify(ws)}`);
  // one tool at a time: a rail button shows that tool alone, named at the head, its main button at the panel's foot
  const toolShown = () => page.evaluate(() => ({
    shown: [...document.querySelectorAll('#tab-relief details.section')].filter((d) => d.getBoundingClientRect().height > 0).map((d) => d.dataset.fold).join(),
    title: document.getElementById('panel-tool-title').textContent,
    line: document.getElementById('panel-tool-line').textContent,
    foot: [...document.querySelectorAll('#panel-foot button')].map((b) => b.id).join(),
    lit: [...document.querySelectorAll('#rail-map .rail-btn[aria-pressed="true"]')].map((b) => b.dataset.section).join(),
  }));
  await page.click('#rail-map .rail-btn[data-section="remesh-bump"]');
  const bump = await toolShown();
  check(bump.shown === 'remesh-bump' && bump.title === 'Bump mesh' && /pattern/.test(bump.line) && bump.foot === 'relief-texture-run' && bump.lit === 'remesh-bump',
    `Bump on the rail shows Bump alone, its run button at the foot: ${JSON.stringify(bump)}`);
  await page.click('#rail-map .rail-btn[data-section="remesh-refine"]');
  const refine = await toolShown();
  check(refine.shown === 'remesh-refine' && refine.title === 'Refine mesh' && refine.foot === 'relief-refine-run' && refine.lit === 'remesh-refine' && await page.isVisible('#relief-d-round') && !(await page.$('#relief-d-smooth')),
    `Refine shows Refine alone, with Round off curved surfaces for Smooth: ${JSON.stringify(refine)}`);
  const foot = await page.evaluate(() => { const f = document.getElementById('panel-foot').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect(); return Math.abs(f.bottom - p.bottom); });
  check(foot < 2, `the main button sits at the bottom of the panel (${foot.toFixed(1)} px off)`);
  // the workspace remembers its tool
  await page.click('#tabs button[data-tab="repair"]');
  await page.click('#tabs button[data-tab="relief"]');
  check((await toolShown()).shown === 'remesh-refine', 'back on Remesh, Refine is still the tool shown');
  await page.waitForFunction(() => [...document.querySelectorAll('#rail-map .rail-name')].every((n) => n.getBoundingClientRect().height > 0), null, { timeout: 5000 }).catch(() => {});
  // queried and measured in one go: the rail may be redrawn between a query and a later measure, which leaves the queried labels detached
  const labels = await page.evaluate(() => [...document.querySelectorAll('#rail-map .rail-name')].map((n) => { const cs = getComputedStyle(n), h = n.getBoundingClientRect().height; return { t: n.textContent, lines: Math.round(h / parseFloat(cs.lineHeight)), clipped: n.scrollWidth > n.clientWidth + 1, h: +h.toFixed(1), lh: cs.lineHeight, in: n.isConnected && !!n.closest('.rail-btn') }; }));
  check(labels.every((l) => l.lines <= 2 && !l.clipped), `the rail's labels take two lines at most, none cut short: ${JSON.stringify(labels)}`);
  // the explanations: hidden in the panel, the tip of what they explain, all in the tool's help; Show hints brings them back
  const hint = await page.evaluate(() => {
    const p = document.querySelector('#tab-relief details[data-fold="remesh-refine"] .relief-hint');
    return { hint: p.classList.contains('hint'), shown: p.getBoundingClientRect().height > 0, tip: document.getElementById('relief-d-method').closest('.field').title };
  });
  check(hint.hint && !hint.shown && /Adaptive subdivision only adds vertices/.test(hint.tip), `Refine's explanations are hidden in the panel and are the tips of their controls: ${JSON.stringify(hint)}`);
  await page.click('#tool-help');
  const help = await page.textContent('#tool-help-pop');
  check(await page.isVisible('#tool-help-pop') && /^Refine mesh/.test(help) && /Method\. Adaptive subdivision only adds vertices/.test(help) && /Round off curved surfaces\. Smooth curved surfaces/.test(help) && !/Cut the model into pieces that fit|Remove hidden parts and duplicate faces/.test(help) && (await page.evaluate(() => document.getElementById("tool-help-pop").parentElement === document.body)), `the ? shows Refine's help alone, over the view's bars: ${help.slice(0, 160)}`);
  await page.keyboard.press('Escape');
  check(await page.isHidden('#tool-help-pop'), 'Escape shuts the help');
  await page.click('#menu-help-button');
  await page.click('#show-hints');
  const shown = await page.evaluate(() => ({ on: document.documentElement.classList.contains('show-hints'), kept: localStorage.getItem('model-workshop-hints'), visible: document.querySelector('#tab-relief details[data-fold="remesh-refine"] .relief-hint').getBoundingClientRect().height > 0 }));
  await page.click('#menu-help-button');
  const ticked = await page.getAttribute('#show-hints', 'aria-checked');
  await page.click('#show-hints');
  check(shown.on && shown.kept === '1' && shown.visible && ticked === 'true' && !(await page.evaluate(() => document.documentElement.classList.contains('show-hints'))),
    `Show hints in the Help menu brings the explanations back into the panel, ticked and remembered, and takes them away again: ${JSON.stringify(shown)}`);
  await page.click('#tabs button[data-tab="model"]');
  check(await page.isVisible('#rail-model-select') && (await page.textContent('#panel-ws-name')) === 'Model', 'back on Model, its tools on the rail');
  // Help: the keyboard shortcuts
  await page.click('#menu-help-button');
  await page.click('#shortcuts');
  const keys = await page.textContent('#shortcuts-dialog');
  check(/Ctrl\+O/.test(keys) && /Ctrl\+Shift\+S/.test(keys) && /Num 7/.test(keys) && /Brush/.test(keys), 'Help, Keyboard shortcuts lists them');
  await page.keyboard.press('Escape');
  check(!(await page.$('#shortcuts-dialog')), 'Escape closes it');
}

// the file formats (docs/INTERCHANGE.md) under Help, File formats in the top bar
{
  await page.click('#menu-help-button');
  await page.click('#formats');
  const spec = await page.textContent('#formats-dialog .spec');
  check(/Model Workshop interchange, version 1/.test(spec) && /normalTexture/.test(spec), 'Formats shows the interchange spec');
  await page.keyboard.press('Escape');
  check(!(await page.$('#formats-dialog')), 'Escape closes it');
}

async function open(files) {
  await goTab(page, 'model');
  // the status cleared too: a line left from before (with a colon) mustn't count as this one opening
  await page.evaluate(() => { document.getElementById('model-info').textContent = ''; document.getElementById('status').textContent = ''; });
  await page.setInputFiles('#model-file', files.map((f) => join(out, f)));
  await page.waitForFunction(() => /triangle/.test(document.getElementById('model-info').textContent) || /:/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  await openFolds(page);
  return page.textContent('#model-info');
}

async function paintAndSave(name, colours = 4) {
  await goTab(page, 'textures');
  await page.evaluate((n) => { document.getElementById('paint-result').textContent = ''; const r = document.getElementById('tex-count'); r.value = String(n); r.dispatchEvent(new Event('input')); }, colours);
  await page.click('#paint-textures');
  await page.waitForFunction(() => /Painted in|failed/.test(document.getElementById('paint-result').textContent + document.getElementById('status').textContent), null, { timeout: 60000 });
  const result = await page.textContent('#paint-result');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-3mf')]);
  const file = join(out, `${name}.3mf`);
  await download.saveAs(file);
  const xml = unzip(readFileSync(file)).get('3D/3dmodel.model').toString();
  const palette = /ModelPainter:Palette">([^<]*)</.exec(xml)?.[1] ?? '';
  return { result, palette, xml, painted: (xml.match(/paint_color="/g) ?? []).length, thumbnail: unzip(readFileSync(file)).has('Metadata/thumbnail.png') };
}

const { smokeSelectionTools, smokeSelectedTopology } = await import('./smoke-selection-tools.mjs');
await smokeSelectionTools({ page, check, open, goTab });
await smokeSelectedTopology({ page, check, open, goTab });

for (const [label, files] of [['OBJ', ['cube.obj', 'cube.mtl', 'quarters.png']], ['Collada', ['cube.dae', 'quarters.png']], ['FBX', ['cube.fbx', 'quarters.png']]]) {
  const info = await open(files);
  check(/12 triangles/.test(info) && /1 of 1 texture found/.test(info), `${label} opens with its texture: ${info}`);
  const size = await page.textContent('#size-info');
  check(/40\.0 × 40\.0 × 40\.0/.test(size), `${label} is 40 mm: ${size}`);
  const r = await paintAndSave(label);
  const colours = r.palette.split(';');
  check(colours.length === 4, `${label} painted in 4 colours: ${r.palette} (${r.result})`);
  check(r.painted > 0 && r.thumbnail, `${label} 3MF has paint on ${r.painted} triangles and a thumbnail`);
  const bases = [...r.xml.matchAll(/<base name="([^"]+)" displaycolor="(#[0-9A-F]{8})"\/>/g)];
  check(bases.length === 4 && bases.every((b) => b[1].length > 0) && /<triangle [^>]*pid="1" p1="\d+"/.test(r.xml), `${label} 3MF names its colours in a colour list: ${bases.map((b) => `${b[1]} ${b[2]}`).join(', ')}`);
}
{
  const info = await open(['cube.ply']);
  check(/12 triangles/.test(info), `PLY opens: ${info}`);
  const r = await paintAndSave('PLY', 2);
  check(r.palette.split(';').length === 2, `PLY painted from its vertex colours in 2 colours: ${r.palette}`);
}

// the workbench's frame with a model open: its numbers in the status bar, a menu item pressing its button,
// the rail's select modes in step with Select, the paint tools on the rail, Export in the top bar
{
  const stats = await page.textContent('#model-stats');
  check(/^12 triangles · \d+ materials? · 1 part · 40\.0 × 40\.0 × 40\.0 mm$/.test(stats), `the status bar has the model's numbers: ${stats}`);
  await goTab(page, 'model');
  await page.fill('#size-height', '20');
  await page.dispatchEvent('#size-height', 'change');
  await page.waitForTimeout(300);
  const smaller = await page.textContent('#model-stats');
  check(/20\.0 × 20\.0 × 20\.0 mm$/.test(smaller), `and keeps up as it is resized: ${smaller}`);
  await page.fill('#size-height', '40');
  await page.dispatchEvent('#size-height', 'change');
  // View, Fit in view presses the Fit button
  await page.evaluate(() => { let n = 0; document.getElementById('view-fit').addEventListener('click', () => n++); window.__fits = () => n; });
  await page.click('#menu-view-button');
  await page.click('#menu-view [data-press="view-fit"]');
  check((await page.evaluate(() => window.__fits())) === 1 && await page.isHidden('#menu-view'), 'View, Fit in view presses Fit and shuts the menu');
  // Model's rail: Select shows its settings alone and turns selecting on, in the way chosen on the bar over the view
  const selState = () => page.evaluate(() => ({
    rail: document.getElementById('rail-model-select').getAttribute('aria-pressed'), selecting: window.modelPainter.selectTool.selecting(),
    mode: document.querySelector('input[name="select-mode"]:checked')?.value, tool: document.getElementById('panel-tool-title').textContent,
    open: document.getElementById('open-model').getBoundingClientRect().height > 0,
    lit: [...document.querySelectorAll('#view-select-tools [aria-pressed="true"]')].map((b) => b.dataset.selectMode ?? b.dataset.selectHow).join(),
  }));
  await page.click('#rail-model-select');
  const lit = await selState();
  check(lit.rail === 'true' && lit.selecting && lit.tool === 'Select' && !lit.open && lit.lit === lit.mode, `the rail's Select shows Select alone and turns selecting on, the way chosen lit over the view: ${JSON.stringify(lit)}`);
  const ways = await page.evaluate(() => [...document.querySelectorAll('#view-select-tools > .tool-button, #view-select-tools > .pop-wrap > .tool-button')].map((b) => b.getAttribute('aria-label')).join(', '));
  check(ways === 'Face, Surface, Piece, Material, Part, Box, Lasso, Select settings' && !(await page.$('#rail [data-select-mode]')) && await page.isHidden('#select-mode'),
    `the five ways to select, Box and Lasso are on the bar over the view, not the rail or the panel: ${ways}`);
  await page.click('#view-select-piece');
  const piece = await selState();
  check(piece.selecting && piece.mode === 'piece' && piece.lit === 'piece', `Piece on the bar selects by pieces: ${JSON.stringify(piece)}`);
  await page.click('#view-select-box');
  check((await selState()).lit === 'piece,box' && /Drag a box/.test(await page.textContent('#view-hint')), 'Box lights beside the way chosen, and the status bar says to drag a box');
  await page.click('#view-select-box');
  await page.click('#view-select-piece');
  const off = await selState();
  check(!off.selecting && off.lit === '', `pressing the lit way again turns selecting off: ${JSON.stringify(off)}`);
  await page.click('#view-select-surface');
  // in another workspace the same bar, Select's settings in a menu on it; on Model they are in the panel
  await goTab(page, 'relief');
  const away = await page.evaluate(() => ({ bar: document.getElementById('view-select-tools').getBoundingClientRect().width > 0, settingsIn: document.getElementById('select-settings').parentElement.id, selecting: window.modelPainter.selectTool.selecting() }));
  check(away.bar && away.settingsIn === 'select-settings-slot' && !away.selecting, `Remesh has the Select icons too, the settings in their menu, selecting put down with the workspace: ${JSON.stringify(away)}`);
  await goTab(page, 'cut');
  check(await page.isHidden('#view-select-tools'), 'Cut leaves the bar out, Select with it');
  await goTab(page, 'model');
  check((await page.evaluate(() => document.getElementById('select-settings').parentElement.id)) === 'select-step', 'back on Model, the settings are in the Select panel');
  // Paint's rail: the tools switch, the Tool section named after the one in use
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  const fill = await page.evaluate(() => ({ bucket: document.querySelector('#paint-tools [data-tool="bucket"]').getAttribute('aria-pressed'), brush: document.querySelector('#paint-tools [data-tool="brush"]').getAttribute('aria-pressed'), name: document.getElementById('paint-tool-name').textContent }));
  await page.click('#rail-paint-more');
  await page.click('#paint-tools-more button[data-tool="line"]');
  const line = await page.evaluate(() => ({ more: document.getElementById('rail-paint-more').getAttribute('aria-pressed'), name: document.getElementById('paint-tool-name').textContent, bucket: document.querySelector('#paint-tools [data-tool="bucket"]').getAttribute('aria-pressed') }));
  await page.click('#paint-tools button[data-tool="brush"]');
  const brush = await page.evaluate(() => ({ brush: document.querySelector('#paint-tools [data-tool="brush"]').getAttribute('aria-pressed'), more: document.getElementById('rail-paint-more').getAttribute('aria-pressed'), name: document.getElementById('paint-tool-name').textContent }));
  const head = await page.evaluate(() => ({ title: document.getElementById('panel-tool-title').textContent, colours: document.getElementById('palette').getBoundingClientRect().height > 0 }));
  check(fill.bucket === 'true' && fill.brush === 'false' && fill.name === 'Fill' && line.more === 'true' && line.name === 'Line' && line.bucket === 'false' && brush.brush === 'true' && brush.more === 'false' && brush.name === 'Brush' && head.title === 'Brush' && head.colours,
    `the paint tools switch on the rail, the panel named after the one in use, with the colours: ${JSON.stringify({ fill, line, brush, head })}`);
  // Export in the top bar: the right panel opened if shut, on its Export tab
  await goRight(page, 'history');
  await page.click('#right-collapse');
  await page.waitForTimeout(150);
  const shut = await page.isHidden('#right-body');
  await page.click('#top-export');
  await page.waitForTimeout(150);
  check(shut && await page.isVisible('#right-body') && await page.isVisible('#export-3mf') && (await page.getAttribute('#export-tab-button', 'aria-selected')) === 'true',
    'Export in the top bar opens the right panel at its Export tab');
  await goTab(page, 'model');
}

// the Repair tab: a model of parts made watertight, then a base added on its own, its paint carried over, saved, and the original back
{
  const info = await open(['parts.obj', 'cube.mtl', 'quarters.png']);
  check(/26 triangles/.test(info), `the model of parts opens: ${info}`);
  await paintAndSave('parts-painted');
  const before = await page.evaluate(() => { const p = window.modelPainter.paint; return { n: p.count, codes: p.codes.size }; });
  await goTab(page, 'finish');
  check(await page.isVisible('#show-which') && !(await page.isDisabled('#show-edited')) && (await page.getAttribute('#show-edited', 'aria-pressed')) === 'true',
    'under the view, Edited lights up once it is painted (a step in History), and shows');
  await goRight(page, 'history');
  await page.waitForTimeout(200);
  const rows0 = await historyRows();
  check(!(await page.isDisabled('#finish-compare')) && await page.isDisabled('#finish-back') && rows0[0] === 'opened:Opened' && rows0.length === 2 && /\*$/.test(rows0[1]),
    `History lists the paint, and the original can be compared: ${rows0.join(' | ')}`);
  await goRight(page, 'export');
  const check0 = await page.textContent('#finish-check');
  check(/4 open edges/.test(check0), `the Repair tab says what is wrong with it: ${check0}`);
  // the repairs under Make watertight are each a button of their own, their values always showing (no ticks)
  // (each its own tool: shown on the rail first)
  const inTool = async (sel) => { await page.evaluate((s) => window.modelPainter.rail.reveal(s), sel); return page.isVisible(sel); };
  check(!(await page.$('#finish-gaps, #finish-loose, #finish-flatten, #finish-hollow, #finish-base button[data-base="none"]'))
    && await inTool('#finish-gap-mm') && await inTool('#finish-loose-pct') && await inTool('#finish-hollow-wall') && await inTool('#finish-drain-holes') && await inTool('#finish-drain-d') && await inTool('#finish-flatten-mm') && await inTool('#finish-base-height')
    && (await page.locator('#panel button[data-repair]:not([disabled])').count()) === 5 && await inTool('#repair-base-when'),
    'Close narrow gaps, Remove loose bits, Hollow it out, Cut the bottom flat and Add a base each show their values and a button, saying they make it watertight first');
  await page.click('#finish-run');
  await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const done = await page.textContent('#status');
  check(/^Watertight in/.test(done), `made watertight: ${done}`);
  const stats = await page.textContent('#finish-stats');
  const notes = await page.textContent('#finish-notes');
  check(/Separate pieces1/.test(stats) && /2 parts joined|3 parts joined/.test(notes) && /thickened/.test(notes) && !/base/.test(notes), `what finishing did (and no more: a base is a repair of its own now): ${stats} / ${notes}`);
  const watertight = await page.evaluate(() => ({ n: window.modelPainter.paint.count, id: window.modelPainter.loaded.id }));
  check(await page.isHidden('#repair-base-when'), 'with an edited model, the repairs say nothing of making it first');
  const repairState = () => page.evaluate(() => {
    const mp = window.modelPainter, p = mp.paint, l = mp.loaded;
    return {
      id: l.id, n: p.count, codes: p.codes.size, used: [...p.materialsUsed()].length, materials: l.model.materials.length, uvs: !!l.model.uvs, shown: mp.shown,
      listed: window.modelPainter.modelSteps,
      camera: mp.stage.camera.position.toArray().map((v) => v.toFixed(3)).join(','),
    };
  });
  // nothing to do: one piece has no loose bits, so nothing is replaced, listed or kept for Undo
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  const undoSteps = await page.evaluate(() => window.modelPainter.shapeSteps);
  await page.click('#repair-loose-run');
  await page.waitForFunction(() => /Nothing to change|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const loose = await repairState();
  check(/^Nothing to change: No loose bits/.test(await page.textContent('#status')) && loose.id === watertight.id && loose.listed.length === 0 && (await page.evaluate(() => window.modelPainter.shapeSteps)) === undoSteps,
    `Remove loose bits with none to remove says so and changes nothing: ${await page.textContent('#status')}`);
  // a round base 2 mm thick, added to the edited model on its own: one step, listed under Made watertight, the view kept
  await page.click('#finish-base button[data-base="round"]');
  await page.fill('#finish-base-height', '2');
  await page.dispatchEvent('#finish-base-height', 'change');
  const camera0 = (await repairState()).camera;
  await page.click('#repair-base-run');
  await page.waitForFunction(() => /base added|couldn't|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const based = await page.textContent('#status');
  const after = await repairState();
  check(/^Round base added, 2 mm thick, 3 mm past the feet \(/.test(based) && /A round base [\d.]+ mm across and 2 mm thick added under it/.test(based), `a base added on its own: ${based}`);
  check(after.id !== watertight.id && after.shown === 'finished' && after.n > watertight.n && after.n > before.n && after.codes > 0 && after.used >= 3 && after.materials === 2 && after.uvs && after.camera === camera0,
    `the edited model keeps its paint and UVs, with a base in a material of its own, the view as it was: ${JSON.stringify(after)}`);
  await goRight(page, 'history');
  {
    await page.waitForTimeout(200);
    const msteps = (await historyRows()).join(' → ');
    check(/^opened:Opened → \w+:[^→]+ → watertight:Made watertight → base:Round base added\*$/.test(msteps) && JSON.stringify(after.listed) === '["Round base added, 2 mm thick, 3 mm past the feet"]' && !(await page.isDisabled('#undo')),
      `History lists the base after Made watertight, with its values: ${msteps}; ${after.listed}`);
  }
  // one Undo takes it back, Redo puts it back
  await page.click('#undo');
  const undone = await repairState();
  check(undone.id === watertight.id && undone.n === watertight.n && undone.listed.length === 0 && /Undone: round base added/.test(await page.textContent('#status')), `Undo takes the base back: ${await page.textContent('#status')}`);
  await page.click('#redo');
  const redone = await repairState();
  check(redone.id === after.id && JSON.stringify(redone.listed) === JSON.stringify(after.listed), `and Redo puts it back: ${await page.textContent('#status')}`);
  await goRight(page, 'export');
  // paint on the edited model itself: making it again asks first, naming the base as work lost, and Cancel keeps it
  const own = await page.evaluate(() => { const p = window.modelPainter.paint; p.paintFaces([0], 1); return Array.from(p.faceMaterial).join(''); });
  await page.evaluate(() => { document.getElementById('status').textContent = 'Base kept.'; });
  await page.click('#finish-run');
  await page.waitForSelector('dialog#finish-again', { timeout: 10000 });
  const asked = await page.textContent('dialog#finish-again');
  await page.click('#finish-again-no');
  const kept = await page.evaluate(() => Array.from(window.modelPainter.paint.faceMaterial).join(''));
  check(/Making the original watertight again replaces/.test(asked) && /the repair \(round base added, 2 mm thick, 3 mm past the feet\)/.test(asked) && kept === own && /Base kept/.test(await page.textContent('#status')), `making it watertight again asks before losing what was done on it, the base named, and Cancel keeps it: ${asked}`);
  // the model as opened, to compare: shown only while Compare is held; the model after every step stays the one painted and saved
  const seen = () => page.evaluate(() => {
    const mp = window.modelPainter;
    return {
      comparing: mp.comparing, shown: mp.shown, note: !document.getElementById('compare-note').classList.contains('hidden'),
      original: mp.opened.shown,
      watertight: mp.loaded.textured.object.visible || !!mp.paint?.object.visible,
    };
  });
  const hold = async (sel) => {
    // the Scene panel's Model fold draws again on the next frame (above History), so wait for it before measuring
    await page.locator(sel).first().scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const b = await page.locator(sel).first().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    const during = await seen();
    await page.mouse.up();
    return { during, after: await seen() };
  };
  await goRight(page, 'history');
  const held = await hold('#finish-compare');
  check(held.during.comparing && held.during.original && !held.during.watertight && held.during.note && held.during.shown === 'finished'
    && !held.after.comparing && !held.after.original && held.after.watertight && !held.after.note,
    `Hold to compare shows the original, and letting go the edited model: ${JSON.stringify(held)}`);
  // History: what was done, in order, the step the work is at marked
  const msteps = (await historyRows()).join(' → ');
  // (the paint laid on it above is a paint step after the base)
  check(/^opened:Opened → \w+:[^→]+ → watertight:Made watertight → base:Round base added → paint:Paint\*$/.test(msteps) && (await page.locator('#history li.current').count()) === 1,
    `History shows what was done, the step the work is at marked: ${msteps}`);
  await goRight(page, 'export');
  // Original | Edited under the view: Original stays (latched) to compare, nothing painted on it, and Edited goes back
  check(!(await page.isDisabled('#show-edited')) && (await page.getAttribute('#show-edited', 'aria-pressed')) === 'true', 'once made watertight, Edited is shown and can be chosen');
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('3');
  await page.click('#show-original');
  await page.mouse.move(10, 10);
  const latched = await seen();
  check(latched.comparing && latched.original && !latched.watertight && latched.note && (await page.evaluate(() => window.modelPainter.latched)) && (await page.getAttribute('#show-original', 'aria-pressed')) === 'true',
    `Original shows the original and stays when let go: ${JSON.stringify(latched)}`);
  {
    // (the tool is picked first: a button pressed in the panels goes back to the edited model too)
    const both = () => page.evaluate(() => { const mp = window.modelPainter; return [Array.from(mp.paint.faceMaterial).join(''), Array.from(mp.other.paint.faceMaterial).join('')]; });
    const was = await both();
    const box = await page.locator('#stage > canvas').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(200);
    const now = await both();
    check(now[1] === was[1] && now[0] === was[0] && !(await page.evaluate(() => window.modelPainter.comparing)) && /Back to Edited/.test(await page.textContent('#status')),
      `a stroke while the original shows lands on neither model, and goes back to Edited: ${await page.textContent('#status')}`);
    await page.click('#show-original');
    await page.click('#show-edited');
    const edited = await seen();
    check(!edited.comparing && !edited.original && edited.watertight && !edited.note && (await page.getAttribute('#show-edited', 'aria-pressed')) === 'true', `Edited shows the edited model again: ${JSON.stringify(edited)}`);
  }
  // Pose and Repair say how to change the original
  await goTab(page, 'clean');
  check(/Start from original/.test(await page.textContent('#tab-clean')), 'Repair says to start from the original first');
  await goTab(page, 'finish');
  const size = await page.textContent('#size-info');
  check(/× 37\.0 mm/.test(size) || /mm/.test(size), `its size: ${size}`);
  await page.screenshot({ path: join(out, 'finish.png') });
  await page.click('#look button[data-look="original"]');
  await page.screenshot({ path: join(out, 'finish-textures.png') });
  // the bar under the view: untextured shows the bare shape, back to its textures; no vertex colours to show here
  const textured = () => page.evaluate(() => window.modelPainter.loaded.textured.materials.some((m) => !!m.map));
  const withMaps = await textured();
  await page.click('#look button[data-look="untextured"]');
  const bare = await textured();
  await page.screenshot({ path: join(out, 'view-untextured.png') });
  await page.click('#look button[data-look="original"]');
  check(withMaps && !bare && await textured() && await page.isDisabled('#look button[data-look="vertex"]'), `the bar under the view shows it textured, untextured and back (vertex colours off for a model without them): ${withMaps} ${bare}`);
  await goTab(page, 'print');
  check(await page.isVisible('#look'), 'and it stays under the view on every tab');
  await goTab(page, 'finish');
  await page.click('#look button[data-look="painted"]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-3mf')]);
  const file = join(out, 'parts-watertight.3mf');
  await download.saveAs(file);
  const xml = unzip(readFileSync(file)).get('3D/3dmodel.model').toString();
  const triangles = (xml.match(/<triangle /g) ?? []).length;
  check(triangles === after.n && (xml.match(/paint_color="/g) ?? []).length > 0, `the saved 3MF is the edited model with its paint: ${triangles} triangles`);
  const back = await page.evaluate(() => { const p = window.modelPainter.other.paint; return { n: p.count, codes: p.codes.size }; });
  check(JSON.stringify(back) === JSON.stringify(before), `the original is kept as it was, with its own paint: ${JSON.stringify(back)}`);
  check((await page.evaluate(() => window.modelPainter.paint.count)) === after.n, 'and the edited model is the one worked on');
  // its paint can be changed like any model's
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('4');
  const view = await page.locator('#stage > canvas').first().boundingBox();
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await page.waitForTimeout(200);
  check(/is colour 4 now/.test(await page.textContent('#status')), `the edited model paints: ${await page.textContent('#status')}`);
  await goTab(page, 'finish');
  check(await page.isHidden('#finish-stale'), 'painting the edited model does not make it out of date');
  // a repair's values are not Make watertight's: changing one leaves it as made; Make watertight's own say it was made with others
  await page.fill('#finish-base-height', '4');
  await page.dispatchEvent('#finish-base-height', 'change');
  check(await page.isHidden('#finish-stale'), 'a repair\'s value changed does not make the edited model out of date');
  await page.fill('#finish-sheet', '2');
  await page.dispatchEvent('#finish-sheet', 'change');
  check(await page.isVisible('#finish-stale'), `other settings say it was made with others: ${await page.textContent('#finish-stale')}`);
  await page.fill('#finish-sheet', '1.2');
  await page.dispatchEvent('#finish-sheet', 'change');
  check(await page.isHidden('#finish-stale'), 'and its settings put back, it is not');
}

// the Cut tab: the painted watertight model cut across Z with pegs, a step in History; its paint carried onto the
// pieces, each piece saved laid flat; Undo puts the plane back; then dowels, which come out as pieces too (undone again,
// so the project below keeps the base alone), and a cut moved through a point picked on the model
{
  // where on the page a handle of the chosen cut is (the arrow's tip)
  const arrowAt = () => page.evaluate(() => {
    const st = window.modelPainter.stage;
    let best = null;
    st.extras.traverse((o) => { if (o.userData?.part === 'arrow' && o.type === 'Mesh' && (!best || o.position.z > best.position.z)) best = o; });
    const v = best.getWorldPosition(best.position.clone()).project(st.camera);
    const r = st.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  });
  const planes = () => page.evaluate(() => window.modelPainter.cut.planesState().cuts);
  const zOf = () => page.evaluate(() => {
    const P = window.modelPainter.loaded.model.mesh.positions;
    let lo = Infinity, hi = -Infinity;
    for (let i = 2; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
    return { lo, hi, mid: (lo + hi) / 2 };
  });
  const waitCut = () => page.waitForFunction(() => /^Cut into|couldn't|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  await goTab(page, 'cut');
  check((await page.textContent('#cut-what')) === 'Cut the watertight model into pieces. Each piece keeps its paint.', `the Cut tab cuts the edited model shown: ${await page.textContent('#cut-what')}`);
  const z = await zOf();
  await page.click('#cut-add button[data-axis="z"]');
  check((await page.locator('#cut-list li').count()) === 1 && new RegExp(`Z at ${z.mid.toFixed(1)} mm · Pegs, 0\\.20 mm clearance`).test(await page.textContent('#cut-list')),
    `a cut across Z through the middle, with pegs: ${await page.textContent('#cut-list')}`);
  // its arrow slides it up Z, and only along Z
  const [ax, ay] = await arrowAt();
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(ax + 30, ay - 40, { steps: 5 });
  await page.mouse.up();
  const slid = (await planes())[0];
  check(JSON.stringify(slid.normal) === '[0,0,1]' && slid.point[2] > z.mid + 0.5 && /Z at/.test(await page.textContent('#cut-list')), `dragging its arrow slides it along Z, still across Z: ${JSON.stringify(slid)}`);
  await page.fill('#cut-position-num', (z.mid + 2).toFixed(1));
  await page.dispatchEvent('#cut-position-num', 'change');
  check(new RegExp(`Z at ${(z.mid + 2).toFixed(1)} mm`).test(await page.textContent('#cut-list')), `the position box moves it: ${await page.textContent('#cut-list')}`);
  await page.click('#cut-run');
  await waitCut();
  const done = await page.textContent('#status');
  check(/^Cut into 2 pieces/.test(done), `cut: ${done}`);
  const pieces = await page.evaluate(() => window.modelPainter.cut.pieces.map((p) => {
    const c = p.model.paint.colour;
    let painted = 0;
    for (const v of c) if (v > 0) painted++;
    return { kind: p.kind, n: c.length, painted, codes: p.model.paint.codes.size, volume: p.volume, uvs: !!p.model.uvs };
  }));
  check(pieces.length === 2 && pieces.every((p) => p.painted > 0 && p.uvs && p.volume > 1000), `each piece keeps its paint and UVs: ${JSON.stringify(pieces)}`);
  check((await page.locator('#piece-list li[data-piece]').count()) === 2 && (await planes()).length === 0, `the pieces are listed, and the plane is used up: ${await page.textContent('#piece-list')}`);
  await page.click('#cut-show button[data-show="painted"]');
  await page.fill('#cut-spread', '0.4');
  await page.dispatchEvent('#cut-spread', 'input');
  await page.screenshot({ path: join(out, 'cut.png') });
  // each piece in its own painted 3MF, laid flat
  await page.click('#export-what button[data-what="pieces"]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-3mf')]);
  const file = join(out, 'pieces.zip');
  await download.saveAs(file);
  const saved = [...unzip(readFileSync(file))].map(([name, bytes]) => {
    const xml = unzip(bytes).get('3D/3dmodel.model').toString();
    const z = [...xml.matchAll(/<vertex x="[^"]*" y="[^"]*" z="([^"]*)"/g)].map((m) => Number(m[1]));
    return { name, triangles: (xml.match(/<triangle /g) ?? []).length, painted: (xml.match(/paint_color="/g) ?? []).length, bottom: Math.min(...z) };
  });
  check(saved.length === 2 && saved.every((f) => /^parts_pieces\/parts_piece[12]\.3mf$/.test(f.name) && f.painted > 0 && Math.abs(f.bottom) < 1e-3),
    `each piece saved in its own painted 3MF, on the plate: ${JSON.stringify(saved)}`);
  check(/2 files in parts_pieces\.zip, each laid flat/.test(await page.textContent('#export-info')), `the save says where: ${await page.textContent('#export-info')}`);
  const [stls] = await Promise.all([page.waitForEvent('download'), page.click('#export-stl')]);
  await stls.saveAs(join(out, 'pieces-stl.zip'));
  const stlNames = [...unzip(readFileSync(join(out, 'pieces-stl.zip'))).keys()];
  check(stlNames.length === 2 && stlNames.every((n) => n.endsWith('.stl')), `and as STLs: ${stlNames.join(', ')}`);
  // all in one file: each piece its own object, side by side
  await page.check('#export-one');
  const [one] = await Promise.all([page.waitForEvent('download'), page.click('#export-3mf')]);
  check(one.suggestedFilename() === 'parts_pieces.3mf', `all in one file: ${one.suggestedFilename()}`);
  await one.saveAs(join(out, 'parts_pieces.3mf'));
  {
    const xml = unzip(readFileSync(join(out, 'parts_pieces.3mf'))).get('3D/3dmodel.model').toString();
    const items = [...xml.matchAll(/<item objectid="\d+" transform="([^"]+)"/g)].map((m) => m[1].split(' ').slice(9).map(Number));
    check((xml.match(/<object /g) ?? []).length === 2 && items.length === 2 && Math.hypot(items[0][0] - items[1][0], items[0][1] - items[1][1]) > 5 && (xml.match(/paint_color="/g) ?? []).length > 0,
      `the pieces are two painted objects set apart: ${JSON.stringify(items)}`);
    check(/2 pieces in parts_pieces\.3mf, each its own object/.test(await page.textContent('#export-info')), `the save says so: ${await page.textContent('#export-info')}`);
  }
  await page.uncheck('#export-one');
  await page.click('#export-what button[data-what="model"]');
  // Undo takes the cut back: the model as it was, the plane where it was
  await page.click('#undo');
  const undone = await page.evaluate(() => ({ pieces: window.modelPainter.cut.pieces?.length ?? 0, cuts: window.modelPainter.cut.planesState().cuts.length, shown: window.modelPainter.shown }));
  check(undone.pieces === 0 && undone.cuts === 1 && undone.shown === 'finished' && new RegExp(`Z at ${(z.mid + 2).toFixed(1)} mm`).test(await page.textContent('#cut-list')),
    `Undo takes the cut back, its plane where it was: ${JSON.stringify(undone)} ${await page.textContent('#cut-list')}`);
  // dowels: the same plane cut again with them, then undone
  await page.click('#cut-list li[data-cut="0"]');
  await page.click('#cut-joint button[data-joint="dowels"]');
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.click('#cut-run');
  await waitCut();
  const dowels = await page.evaluate(() => window.modelPainter.cut.pieces.filter((p) => p.kind === 'dowel').length);
  check(dowels > 0 && /dowel/.test(await page.textContent('#piece-list')), `dowels come out as pieces: ${await page.textContent('#status')}`);
  await page.click('#undo');
  check((await page.evaluate(() => window.modelPainter.cut.pieces?.length ?? 0)) === 0 && /Dowels/.test(await page.textContent('#cut-list')), `and undone, the plane back with its dowels: ${await page.textContent('#cut-list')}`);
  // Pick a point moves the plane through where the model is clicked
  await page.click('#cut-list li[data-cut="0"]');
  await page.click('#cut-pick');
  const view = await page.locator('#stage > canvas').first().boundingBox();
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.4);
  check(/goes through the point picked/.test(await page.textContent('#status')), `Pick a point: ${await page.textContent('#status')}`);
}

// a project: the work saved as a .mpaint and opened again, with the edited model, both paints and the cuts (a cut model
// kept by a project: smoke-cut.mjs)
{
  const state = () => page.evaluate(() => {
    const m = window.modelPainter, p = m.paint;
    return {
      shown: m.shown, n: p.count, faces: Array.from(p.faceMaterial).join(''), codes: JSON.stringify([...p.codes].sort((a, b) => a[0] - b[0])), palette: JSON.stringify(m.palette),
      positions: Array.from(m.loaded.model.mesh.positions.slice(0, 30)).map((v) => v.toFixed(4)).join(','), materials: m.loaded.model.materials.length,
      pieces: (m.cut.pieces ?? []).map((x) => `${x.name}:${x.model.mesh.triangles.length}:${x.model.paint?.codes.size}`).join(';'),
      cuts: document.getElementById('cut-list').textContent, size: document.getElementById('size-info').textContent,
    };
  });
  await goTab(page, 'cut');
  const before = await state();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#project-file')]);
  const file = join(out, 'parts.mpaint');
  await download.saveAs(file);
  const parts = unzip(readFileSync(file));
  const head = JSON.parse(parts.get('project.json').toString());
  check(head.format === 'model-painter-project' && head.version === 2 && parts.has('finished/codes.bin') && [...parts.keys()].some((k) => k.startsWith('textures/')),
    `the project file keeps both models and the texture: ${[...parts.keys()].length} files`);
  await open(['cube.ply']);
  // work never saved, changed, is autosaved into a project of its own
  const auto = await page.evaluate(async () => {
    document.getElementById('fill-all').click();
    await window.modelPainter.autosave();
    const id = window.modelPainter.project.id;
    const m = (await window.modelPainter.library.list()).find((x) => x.id === id);
    return m && { name: m.name, named: m.named, auto: m.auto, triangles: m.triangles };
  });
  check(auto?.auto && !auto.named && auto.triangles === 12, `changed work never saved is autosaved to the library: ${JSON.stringify(auto)}`);
  // a project bigger than a browser keeps in one stored value (about 127 MB, as a million-vertex game model
  // with its refined copy makes) is kept in parts: saved, read back, moved into its history and removed whole
  const big = await page.evaluate(async () => {
    const store = window.modelPainter.library.store, id = 'smoke-big';
    const n = 140 * 1024 * 1024 + 123, data = new Uint8Array(n);
    for (let i = 0; i < n; i += 4093) data[i] = (i / 4093) & 255;
    data[n - 1] = 7;
    const same = (b) => !!b && b.length === n && b[n - 1] === 7 && b[4093 * 30000] === (30000 & 255) && b[4093 * 34000] === (34000 & 255);
    const keys = () => new Promise((res) => {
      const q = indexedDB.open('model-painter-library');
      q.onsuccess = () => { const r = q.result.transaction('files').objectStore('files').getAllKeys(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)); r.onsuccess = () => { q.result.close(); res(r.result.length); }; };
    });
    const meta = { version: 1, id, name: 'Big', created: 1, updated: 1, auto: true, named: false, triangles: 1, colours: [], watertight: false, pieces: 0, size: n, files: ['project.mpaint'], history: [] };
    const out = {};
    try { await store.save(meta, { 'project.mpaint': data }); out.saved = true; } catch (e) { out.saved = String(e.message ?? e); }
    out.read = same(await store.read(id, 'project.mpaint'));
    out.keys = await keys();
    await store.rename(id, 'project.mpaint', 'history/1.mpaint');
    out.moved = same(await store.read(id, 'history/1.mpaint')) && !(await store.read(id, 'project.mpaint'));
    await store.save(meta, { 'history/1.mpaint': new Uint8Array([1, 2, 3]) });
    out.smallOver = (await store.read(id, 'history/1.mpaint'))?.length === 3 && (await keys()) === 1;
    await store.removePath(id, 'history/1.mpaint');
    out.removed = !(await store.read(id, 'history/1.mpaint')) && (await keys()) === 0;
    await store.remove(id);
    return out;
  });
  check(big.saved === true && big.read && big.keys > 1 && big.moved && big.smallOver && big.removed,
    `a project over the browser's limit for one stored value is saved in parts, read back, moved and removed whole: ${JSON.stringify(big)}`);
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.setInputFiles('#model-file', file);
  await page.waitForFunction(() => /as it was saved|couldn't|:/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  check(/is open as it was saved\./.test(await page.textContent('#status')), `the project opens: ${await page.textContent('#status')}`);
  const after = await state();
  check(JSON.stringify(after) === JSON.stringify(before), `the edited model, its paint, the palette and the cuts come back as they were${JSON.stringify(after) === JSON.stringify(before) ? '' : `: ${JSON.stringify(before)} / ${JSON.stringify(after)}`}`);
  const kept = head.cut?.cuts?.[0];
  check(head.cut?.cuts?.length === 1 && kept.dir === 'z' && kept.joint.kind === 'dowels' && !head.cut.result, `the cut not made yet is kept with its direction and joint: ${JSON.stringify(kept)}`);
  await goTab(page, 'finish');
  check(await page.isHidden('#finish-stale'), 'the edited model is not out of date after opening');
  const original = await page.evaluate(() => ({ n: window.modelPainter.other.paint.count, codes: window.modelPainter.other.paint.codes.size }));
  check(original.n === 26 && original.codes > 0, `and the original, with its own paint: ${JSON.stringify(original)}`);
  // the base added on the edited model: kept as a repair, listed again on History after Made watertight, and History's Back to before it takes it off
  await goRight(page, 'history');
  await page.waitForTimeout(200);
  const listed = (await historyRows()).join(' → ');
  check(JSON.stringify(head.models.finished?.relief?.repairs) === '[0]' && /watertight:Made watertight → base:Round base added → paint:Paint → /.test(listed) && (await page.locator('#history li.saved').count()) >= 3
    && await page.isVisible('#history-restart') && /Back to before round base added/.test(await page.textContent('#history-restart')),
    `the project keeps the repair, listed on History with the steps before it: ${JSON.stringify(head.models.finished?.relief)} ${listed}`);
  const withBase = await page.evaluate(() => window.modelPainter.paint.count);
  await page.click('#history-restart');
  const without = await page.evaluate(() => ({ n: window.modelPainter.paint.count, materials: window.modelPainter.loaded.model.materials.length }));
  check(without.n < withBase && without.materials === 1 && /Back to before round base added/.test(await page.textContent('#status')) && await page.isHidden('#history-restart'),
    `Back to before round base added takes the base off the reopened project: ${JSON.stringify(without)}`);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => window.modelPainter.paint.count === n, withBase, { timeout: 30000 }).catch(() => {});
  check((await page.evaluate(() => window.modelPainter.paint.count)) === withBase, 'and Ctrl+Z puts it back');
  await goRight(page, 'export');
}

// the Pose tab: a rigged GLB posed by an animation's frame and a bone turned, its paint kept on the same faces;
// a pose saved; the project keeps the pose and the model as imported
{
  const info = await open(['rigged.glb']);
  check(/84 triangles/.test(info), `the rigged GLB opens: ${info}`);
  const extent = () => page.evaluate(() => {
    const P = window.modelPainter.loaded.model.mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    return hi.map((v, d) => Math.round(v - lo[d]));
  });
  check(JSON.stringify(await extent()) === '[20,20,100]', `it stands 100 mm tall: ${await extent()}`);
  // the top half painted colour 2
  await goTab(page, 'paint');
  const paint0 = await page.evaluate(() => {
    const l = window.modelPainter.loaded, p = window.modelPainter.paint;
    const P = l.model.mesh.positions, T = l.model.mesh.triangles, top = [];
    for (let f = 0; f < T.length / 3; f++) if ([0, 1, 2].every((k) => P[T[f * 3 + k] * 3 + 2] > 50)) top.push(f);
    p.paintFaces(top, 2);
    return Array.from(p.faceMaterial).join('');
  });
  await goTab(page, 'pose');
  const what = await page.textContent('#pose-what');
  check(/2 bones, 1 animation/.test(what), `the Pose tab reads its skeleton and animation: ${what}`);
  check(await page.isVisible('#pose-bones'), 'and lists its bones');
  const before = await page.evaluate(() => `${window.modelPainter.loaded.id}:${window.modelPainter.loaded.version}`);
  // the animation's last frame: the spine bent a quarter turn
  await page.selectOption('#pose-animation', 'Bend');
  await page.waitForFunction(() => !document.getElementById('pose-frame-row').classList.contains('hidden'));
  await page.evaluate(() => { const r = document.getElementById('pose-frame'); r.value = '30'; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.pose.animation?.frame === 30, null, { timeout: 20000 });
  const bent = await extent();
  check(bent[2] < 70 && bent[0] > 50, `frame 30 of Bend bends it over: ${bent} mm`);
  const paint1 = await page.evaluate(() => Array.from(window.modelPainter.paint.faceMaterial).join(''));
  check(paint1 === paint0, 'its paint stays on the same faces');
  check((await page.evaluate(() => `${window.modelPainter.loaded.id}:${window.modelPainter.loaded.version}`)) !== before, 'and what was made from it before is out of date');
  // a bone turned on top, picked from the tree, with the rings on it
  await page.click('#pose-bones li[data-bone="1"]');
  check(await page.evaluate(() => window.modelPainter.poseTab.gizmo.object === window.modelPainter.poseTab.handle), 'the rings sit on the bone picked');
  await page.selectOption('#pose-animation', '');
  await page.waitForFunction(() => !window.modelPainter.sources.host.session()?.state.pose.animation, null, { timeout: 20000 });
  check(JSON.stringify(await extent()) === '[20,20,100]', `None stands it in its bind pose again: ${await extent()}`);
  await page.evaluate(() => { const r = document.getElementById('pose-x'); r.value = '90'; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.pose.bones.Spine?.[0] === 90, null, { timeout: 20000 });
  const turned = await extent();
  check(turned[2] < 70 && turned[1] > 50, `Spine turned 90° round X leans it over: ${turned} mm`);
  check((await page.evaluate(() => Array.from(window.modelPainter.paint.faceMaterial).join(''))) === paint0, 'with its paint still on the same faces');
  // saved by name for the skeleton
  await page.fill('#pose-name', 'Leaning');
  await page.click('#pose-save');
  check(/Leaning/.test(await page.textContent('#pose-saved')), `the pose is saved: ${await page.textContent('#pose-saved')}`);
  // the project keeps the model as imported, its skeleton and the pose
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#project-file')]);
  const file = join(out, 'posed.mpaint');
  await download.saveAs(file);
  const files = unzip(readFileSync(file));
  const head = JSON.parse(files.get('project.json').toString());
  check(!!head.models.original.source?.base.rig && head.models.original.source.pose.bones.Spine?.[0] === 90 && files.has('original/source/rig/animation-0.f32'),
    `the project keeps the skeleton, the animation and the pose: ${JSON.stringify(head.models.original.source?.pose)}`);
  await open(['cube.ply']);
  await page.evaluate(() => { document.getElementById('status').textContent = ''; });
  await page.setInputFiles('#model-file', file);
  await page.waitForFunction(() => /as it was saved|couldn't|:/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'pose');
  const back = await page.evaluate(() => window.modelPainter.sources.host.session()?.state.pose.bones.Spine);
  check(JSON.stringify(back) === '[90,0,0]' && JSON.stringify(await extent()) === JSON.stringify(turned), `the project opens posed: ${back}, ${await extent()} mm`);
  check((await page.evaluate(() => Array.from(window.modelPainter.paint.faceMaterial).join(''))) === paint0, 'with its paint');
  await page.click('#pose-reset');
  await page.waitForFunction(() => Object.keys(window.modelPainter.sources.host.session()?.state.pose.bones ?? { x: 1 }).length === 0, null, { timeout: 20000 });
  check(JSON.stringify(await extent()) === '[20,20,100]', `and can be posed again: Reset every bone stands it up: ${await extent()}`);
  // the rings turned a twelfth of a turn round the bone's own X: the bone turns so
  await page.click('#pose-bones li[data-bone="1"]');
  const ringTurn = await page.evaluate(async () => {
    const t = window.modelPainter.poseTab;
    t.startDrag();
    t.handle.rotateX(Math.PI / 6);
    t.handle.updateMatrixWorld(true);
    t.dragged();
    await t.endDrag();
    return window.modelPainter.sources.host.session().state.pose.bones.Spine;
  });
  check(JSON.stringify(ringTurn) === '[30,0,0]', `turning the rings turns the bone about its own axes: ${JSON.stringify(ringTurn)}, ${await extent()} mm`);
  // a model attached to the spine: a part of the model with its own paint, moving with the bone
  const n0 = await page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  await page.setInputFiles('#attach-file', join(out, 'cube.ply'));
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n + 12, n0, { timeout: 20000 });
  check(/cube/.test(await page.textContent('#attach-list')), `a model is attached to the bone: ${await page.textContent('#attach-list')}`);
  const cubeAt = () => page.evaluate(() => {
    // a corner of it (its middle is on the bone's point, which the bone turns about)
    const l = window.modelPainter.loaded, P = l.original, T = l.model.mesh.triangles, v = T[T.length - 36];
    return [0, 1, 2].map((d) => Math.round(P[v * 3 + d] * 1000));
  });
  const held = await cubeAt();
  await page.evaluate(() => { const r = document.getElementById('pose-x'); r.value = '-60'; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.pose.bones.Spine?.[0] === -60, null, { timeout: 20000 });
  const moved = await cubeAt();
  check(JSON.stringify(held) !== JSON.stringify(moved) && (await page.evaluate(() => window.modelPainter.paint.faceMaterial.length)) === n0 + 12, `it moves with its bone (${held} → ${moved} mm) and is painted with the rest`);
}

// Pose with Undo and Redo: an animation chosen, a frame scrubbed and a bone turned by its rings (each previewed on the
// model while it moves), then undone to the start and redone: each time the model is the one it was at that step and
// every bone line lies inside it (Undo once brought back the model as the last preview left it, the lines placed by it
// floating away from where the pose put the bones)
{
  await open(['rigged.glb']);
  await goTab(page, 'pose');
  const look = () => page.evaluate(() => {
    const mp = window.modelPainter, P = mp.loaded.model.mesh.positions;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    const b = mp.poseTab.bones, L = b.geometry.getAttribute('position')?.array ?? [];
    let outside = 0;
    for (let i = 0; i < L.length; i += 3) for (let d = 0; d < 3; d++) if (L[i + d] < lo[d] - 0.5 || L[i + d] > hi[d] + 0.5) outside++;
    return { size: hi.map((v, d) => Math.round(v - lo[d])).join(), lines: L.length / 6, shown: b.visible, outside, pose: JSON.stringify(mp.sources.host.session()?.state.pose) };
  });
  const inside = (l) => l.shown && l.lines === 1 && l.outside === 0;
  const states = [await look()];
  await page.selectOption('#pose-animation', 'Bend');
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.pose.animation?.name === 'Bend', null, { timeout: 20000 });
  states.push(await look());
  await page.evaluate(() => { const r = document.getElementById('pose-frame'); for (const f of ['5', '10', '15']) { r.value = f; r.dispatchEvent(new Event('input')); } r.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => window.modelPainter.sources.host.session()?.state.pose.animation?.frame === 15, null, { timeout: 20000 });
  states.push(await look());
  await page.click('#pose-bones li[data-bone="1"]');
  await page.evaluate(async () => {
    const t = window.modelPainter.poseTab;
    t.startDrag();
    for (let k = 0; k < 3; k++) { t.handle.rotateX(Math.PI / 12); t.handle.updateMatrixWorld(true); t.dragged(); }
    await t.endDrag();
  });
  await page.waitForFunction(() => !!window.modelPainter.sources.host.session()?.state.pose.bones.Spine, null, { timeout: 20000 });
  states.push(await look());
  check(states.every(inside) && states[2].size !== states[1].size && states[3].size !== states[2].size, `each pose step draws the bone lines inside the model: ${JSON.stringify(states)}`);
  for (let k = states.length - 2; k >= 0; k--) {
    await page.click('#undo');
    await page.waitForFunction((p) => window.modelPainter.sources.host.session()?.state.pose && JSON.stringify(window.modelPainter.sources.host.session().state.pose) === p, states[k].pose, { timeout: 20000 });
    const now = await look();
    check(inside(now) && now.size === states[k].size, `Undo: the model as it was at that step, its bone lines inside it: ${JSON.stringify(now)} (was ${states[k].size})`);
  }
  for (let k = 1; k < states.length; k++) {
    await page.click('#redo');
    await page.waitForFunction((p) => JSON.stringify(window.modelPainter.sources.host.session()?.state.pose) === p, states[k].pose, { timeout: 20000 });
    const now = await look();
    check(inside(now) && now.size === states[k].size, `Redo: the model as it was at that step, its bone lines inside it: ${JSON.stringify(now)} (was ${states[k].size})`);
  }
}

// the Repair tab: a body inside a coat, with a cape: the hidden body and the open cape removed, the paint kept,
// and a step taken away brings its faces back with their paint
{
  const info = await open(['coat.obj']);
  check(/56 triangles/.test(info), `the body in a coat opens: ${info}`);
  await goTab(page, 'paint');
  await page.evaluate(() => { const p = window.modelPainter.paint; p.paintFaces(Array.from({ length: 12 }, (_, i) => i), 1); p.paintFaces(Array.from({ length: 12 }, (_, i) => 12 + i), 3); });
  await goTab(page, 'model');
  await goRight(page, 'history');
  check((await page.locator('#clean-parts li').count()) === 3 && await page.isVisible('#clean-parts'), `Scene, on the right, lists its 3 parts: ${await page.textContent('#clean-parts')}`);
  await goTab(page, 'clean');
  const faces = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  const colours = () => page.evaluate(() => { const c = {}; for (const m of window.modelPainter.paint.faceMaterial) c[m] = (c[m] ?? 0) + 1; return c; });
  await page.click('#clean-hidden-parts');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 1, null, { timeout: 30000 });
  const row1 = await page.textContent('#history li.removable');
  check(/removed 1 part, 12 faces/.test(row1) && (await faces()) === 44, `the body hidden in the coat is removed: ${row1} (${await faces()} faces)`);
  check(JSON.stringify(await colours()) === '{"0":32,"3":12}', `the coat keeps its paint: ${JSON.stringify(await colours())}`);
  await page.click('#clean-find-sheets');
  await page.waitForFunction(() => document.querySelectorAll('#clean-sheets li').length > 0, null, { timeout: 30000 });
  const sheets = await page.textContent('#clean-sheets');
  check(/Open sheet/.test(sheets) && /32 faces/.test(sheets), `the cape is found as an open sheet: ${sheets}`);
  await page.locator('#clean-sheets li input').first().check();
  await page.click('#clean-remove-sheets');
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 2, null, { timeout: 30000 });
  check((await faces()) === 12 && JSON.stringify(await colours()) === '{"3":12}', `the ticked sheet is removed: ${await faces()} faces, ${JSON.stringify(await colours())}`);
  // the first step taken away (its × in History): the body is back, painted as it was
  await goRight(page, 'history');
  {
    const listed = await page.$$eval('#history li', (ls) => ls.map((l) => `${l.querySelector('.history-icon .ic')?.dataset.ic}:${l.querySelector('.history-label').textContent}${l.querySelector('.history-x') ? ' ×' : ''}`));
    check(listed.length === 4 && listed[0] === 'opened:Opened' && /^paint:/.test(listed[1]) && /^hidden:.* ×$/.test(listed[2]) && /^sheet:.* ×$/.test(listed[3]) && /removed 1 part, 12 faces/.test(await page.locator('#history li').nth(2).textContent()),
      `the repairs are listed in History in order with the paint, each with what it did and its ×: ${listed.join(' | ')}`);
  }
  await page.locator('#history li.removable .history-x').first().click();
  await page.waitForFunction(() => document.querySelectorAll('#history li.removable').length === 1, null, { timeout: 30000 });
  await goRight(page, 'export');
  check((await faces()) === 24 && JSON.stringify(await colours()) === '{"1":12,"3":12}', `taking the first step away brings the body back with its paint: ${await faces()} faces, ${JSON.stringify(await colours())}`);
  const steps = await page.evaluate(() => JSON.stringify(window.modelPainter.sources.host.session().state.clean.steps.map((s) => [s.op, s.kind])));
  check(steps === '[["remove","sheets"]]', `the list keeps the other step: ${steps}`);
  // mirrored after cleaning: it asks, then keeps the cleaned model mirrored (a later Clean change no longer brings the unmirrored model back)
  const meanX = () => page.evaluate(() => { const P = window.modelPainter.loaded.model.mesh.positions; let i = 0; while (i < P.length && Math.abs(P[i]) < 1e-3) i += 3; return Math.round(P[i] * 100) / 100; });
  const x0 = await meanX(), c0 = JSON.stringify(await colours());
  await goTab(page, 'model');
  await page.click('#mirror-x');
  await page.waitForSelector('dialog#mirror-keep', { timeout: 10000 });
  await page.click('#mirror-keep-yes');
  await page.waitForFunction(() => /Mirrored left to right/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  const x1 = await meanX();
  await goTab(page, 'clean');
  const stepsAfter = await page.evaluate(() => JSON.stringify(window.modelPainter.sources.host.session().state.clean.steps));
  check(x0 !== 0 && x1 === -x0 && JSON.stringify(await colours()) === c0 && stepsAfter === '[]' && (await faces()) === 24, `mirroring a cleaned model asks first, then keeps it cleaned and mirrored, its paint with it: x ${x0} → ${x1}, steps ${stepsAfter}`);
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => !document.getElementById('finish-result').classList.contains('hidden') || /couldn't|failed/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  check(await page.isVisible('#finish-result'), `the cleaned model is made watertight: ${await page.textContent('#status')}`);
  await goTab(page, 'clean');
  check(/Start from original/.test(await page.textContent('#clean-what')), `Repair works on the original only: ${await page.textContent('#clean-what')}`);
}

// the hand tools on the cube
await open(['cube.obj', 'cube.mtl', 'quarters.png']);
await goTab(page, 'paint');
const box = await page.locator('#stage > canvas').first().boundingBox();
const mid = [box.x + box.width / 2, box.y + box.height / 2];
const statusText = () => page.textContent('#status');
const paintState = () => page.evaluate(() => { const p = window.modelPainter.paint; return { codes: p.codes.size, faces: Array.from(p.faceMaterial).join(''), paint: Array.from(p.codes.entries()).sort((a, b) => a[0] - b[0]).join('|') }; });
const target = () => page.evaluate(() => window.modelPainter.stage.controls.target.toArray().map((v) => Math.round(v * 100) / 100).join(','));
const fillMode = (m) => page.check(`#fill-modes input[value="${m}"]`);
const undo = async () => { await page.keyboard.press('Control+z'); await page.waitForTimeout(150); };

// the palette: a colour's box picks it, its arrow opens the colour picker
await page.evaluate(() => {
  window.__pickers = 0;
  HTMLInputElement.prototype.showPicker = function () { window.__pickers++; };
  document.addEventListener('click', (e) => { if (e.target instanceof HTMLInputElement && e.target.type === 'color') window.__pickers++; }, true);
});
await page.click('#palette .swatch:nth-child(3) .swatch-pick');
const chosen = await page.textContent('#palette .swatch.active .swatch-n');
check(chosen === '3' && (await page.evaluate(() => window.__pickers)) === 0, `clicking colour 3 paints with it and opens no picker (active ${chosen})`);
await page.click('#palette .swatch:nth-child(2) .swatch-edit');
check((await page.evaluate(() => window.__pickers)) === 1 && (await page.textContent('#palette .swatch.active .swatch-n')) === '3', 'the arrow beside colour 2 opens its picker and leaves colour 3 in use');
await page.click('#palette .swatch:nth-child(2) .swatch-pick');

// the fill's ways of spreading
await page.click('#paint-tools button[data-tool="bucket"]');
await fillMode('crease');
check(await page.isVisible('#bucket-angle-row'), 'the crease fill shows its angle');
await page.mouse.click(...mid);
await page.waitForTimeout(150);
check(/now: 2 triangles/.test(await statusText()), `up to creases fills one side: ${await statusText()}`);
await undo();
await fillMode('colour');
check(!(await page.isVisible('#bucket-angle-row')), 'the same-colour fill has no angle');
await page.mouse.click(...mid);
await page.waitForTimeout(150);
check(/now: 12 triangles/.test(await statusText()), `same colour crosses the creases: ${await statusText()}`);
await undo();
await fillMode('flat');
await page.mouse.click(...mid);
await page.waitForTimeout(150);
check(/now: 2 triangles/.test(await statusText()), `flat area fills one side: ${await statusText()}`);
// repaint that side only: a same-colour fill on it in colour 3 leaves the rest alone
await page.click('#palette .swatch:nth-child(3) .swatch-pick');
await fillMode('colour');
await page.mouse.click(...mid);
await page.waitForTimeout(150);
const repainted = await paintState();
check(/Colour 2 there is colour 3 now: 2 triangles/.test(await statusText()) && repainted.faces.split('').filter((c) => c === '2').length === 2, `same colour repaints just that area: ${await statusText()} (${repainted.faces})`);

await page.screenshot({ path: join(out, 'fill.png') });

// the brush, then a whole-part fill over its spot
await page.click('#paint-tools button[data-tool="brush"]');
await page.keyboard.press('4');
await page.mouse.move(mid[0] - 30, mid[1]);
await page.mouse.down();
for (let i = 0; i < 10; i++) await page.mouse.move(mid[0] - 30 + i * 6, mid[1] + i);
await page.mouse.up();
await page.waitForTimeout(400);
check(/split into/.test(await page.textContent('#paint-info')), `brush splits triangles: ${await page.textContent('#paint-info')}`);
await page.click('#paint-tools button[data-tool="bucket"]');
await fillMode('part');
await page.keyboard.press('1');
await page.mouse.click(...mid);
await page.waitForTimeout(300);
const part = await paintState();
check(/The part \(12 triangles\) is colour 1 now/.test(await statusText()) && part.codes === 0 && part.faces === '000000000000', `whole part fills every triangle: ${await statusText()} (${part.faces}, ${part.codes} split)`);
await undo();
check((await paintState()).codes > 0, 'undo brings the brushed spot back');

// moving the view: the middle button, the Move button, and Space, none of which paints
await page.click('#paint-tools button[data-tool="brush"]');
check(/Middle/.test(await page.textContent('#view-hint')), `the view says how to move it: ${await page.textContent('#view-hint')}`);
const drag = async (button, dx = 60, dy = 30) => {
  await page.mouse.move(...mid);
  await page.mouse.down({ button });
  for (let i = 1; i <= 6; i++) await page.mouse.move(mid[0] + (dx * i) / 6, mid[1] + (dy * i) / 6);
  await page.mouse.up({ button });
  await page.waitForTimeout(300);
};
let before = await paintState(), t0 = await target();
await drag('middle');
check((await target()) !== t0 && JSON.stringify(await paintState()) === JSON.stringify(before), 'a middle-button drag moves the view and paints nothing');
await page.click('#view-move');
t0 = await target();
await drag('left', -50, 20);
check((await target()) !== t0 && JSON.stringify(await paintState()) === JSON.stringify(before), 'with Move on, a left drag moves the view and paints nothing');
await page.keyboard.press('Escape');
check(!(await page.evaluate(() => document.querySelector('#stage > canvas').classList.contains('moving'))), 'Esc turns Move off');
t0 = await target();
await page.keyboard.down('Space');
await drag('left', 40, -40);
await page.keyboard.up('Space');
check((await target()) !== t0 && JSON.stringify(await paintState()) === JSON.stringify(before), 'Space + drag moves the view and paints nothing');
await page.keyboard.press('2');
await drag('left', 30, 0);
check(JSON.stringify(await paintState()) !== JSON.stringify(before), 'after Space is let go, a left drag paints again');
await undo();
await page.screenshot({ path: join(out, 'paint.png') });

// the views: each looks at the model from its side, by button and by the keypad
{
  const looking = () => page.evaluate(() => { const st = window.modelPainter.stage; const d = st.camera.position.clone().sub(st.controls.target).normalize(); return [d.x, d.y, d.z].map((v) => Math.round(v * 100) / 100); });
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.02);
  const want = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1] };
  for (const [view, dir] of Object.entries(want)) {
    await lookFrom(page, view);
    await page.waitForTimeout(100);
    const got = await looking();
    check(near(got, dir), `${view} looks from ${JSON.stringify(dir)}: ${JSON.stringify(got)}`);
  }
  await page.keyboard.press('Numpad1');
  await page.waitForTimeout(100);
  check(near(await looking(), want.front), 'numpad 1 looks from the front');
  await page.keyboard.press('Control+Numpad3');
  await page.waitForTimeout(100);
  check(near(await looking(), want.left), 'Ctrl + numpad 3 looks from the left');
  // the X, Y and Z arrows in the corner turn as the camera looks: Z up from the front, towards the viewer from the top
  const gizmo = () => page.evaluate(() => Object.fromEntries(['x', 'y', 'z'].map((a) => {
    const g = document.querySelector(`#axes [data-axis="${a}"]`), l = g.querySelector('line');
    return [a, [Number(l.getAttribute('x2')), Number(l.getAttribute('y2')), g.classList.contains('away')]];
  })));
  await lookFrom(page, 'front');
  await page.waitForTimeout(200);
  const front = await gizmo();
  await lookFrom(page, 'top');
  await page.waitForTimeout(200);
  const top = await gizmo();
  check(await page.isVisible('#axes') && front.z[1] < -20 && Math.abs(front.z[0]) < 2 && front.x[0] > 20 && Math.abs(top.z[0]) < 2 && Math.abs(top.z[1]) < 2 && top.y[1] < -20 && front.y[2],
    `the axes in the corner turn with the view: front ${JSON.stringify(front)}, top ${JSON.stringify(top)}`);
  await page.click('#views button[data-view="iso"]');
}

// number boxes: a typed value is held to the box's range and rounded
await page.fill('#brush-num', '999');
await page.dispatchEvent('#brush-num', 'change');
const brushMax = await page.getAttribute('#brush-num', 'max');
check((await page.inputValue('#brush-num')) === brushMax && (await page.inputValue('#brush')) === brushMax, `a brush of 999 mm is held to ${brushMax}: ${await page.inputValue('#brush-num')}`);
await page.fill('#brush-num', '2.3456');
await page.dispatchEvent('#brush-num', 'change');
check((await page.inputValue('#brush-num')) === '2.35', `typed values are rounded to 0.01: ${await page.inputValue('#brush-num')}`);
await page.fill('#brush-num', '');
await page.focus('#brush-num');
await page.keyboard.type('-3');
check((await page.inputValue('#brush-num')) === '3', `no minus sign where it cannot go below zero: ${await page.inputValue('#brush-num')}`);
await page.fill('#brush-num', '3');
await page.dispatchEvent('#brush-num', 'change');

// Remove colour, then undo: the palette and the paint come back together
{
  await page.click('#paint-tools button[data-tool="bucket"]');
  await fillMode('part');
  await page.keyboard.press('3');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  const palette0 = await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')).join(' '));
  const faces0 = (await paintState()).faces;
  await page.keyboard.press('2');
  await page.click('#palette-remove');
  await page.click('dialog[open] button.primary');
  await page.waitForTimeout(200);
  const removed = await page.evaluate(() => window.modelPainter.palette.length);
  await undo();
  const palette1 = await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')).join(' '));
  check(removed === palette0.split(' ').length - 1 && palette1 === palette0 && (await paintState()).faces === faces0 && (await page.locator('#palette .swatch').count()) === removed + 1,
    `undo after Remove brings the colour back with the paint: ${palette1} (${(await paintState()).faces})`);
}

// the extra paint tools (tools/paint-tools.ts) on the cube, each once, each one undo step
{
  const start = await paintState();
  const areasNow = () => page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a * 10) / 10));
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const back = async (what) => { await undo(); check(JSON.stringify(await paintState()) === JSON.stringify(start), `${what}: one undo takes it off`); };
  const dab = async (x, y) => { await page.mouse.click(x, y); await page.waitForTimeout(150); };
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('4');
  // a square tip, then symmetry: the dab mirrored across X lands on the other half of the front too
  await page.click('#brush-tip button[data-value="square"]');
  await dab(mid[0] - 50, mid[1]);
  const square = (await areasNow())[3];
  check(square > 1, `a square tip paints: ${square} mm² of colour 4`);
  await back('the square dab');
  await page.click('#brush-tip button[data-value="round"]');
  await dab(mid[0] - 50, mid[1]);
  const one = (await areasNow())[3];
  await undo();
  await page.click('#sym-x'); // the Symmetry control's X: mirrored left to right
  await dab(mid[0] - 50, mid[1]);
  const two = (await areasNow())[3];
  check(two > one * 1.6 && two < one * 2.4, `with Mirror across X one dab paints both sides: ${one} → ${two} mm²`);
  await page.screenshot({ path: join(out, 'symmetry.png') });
  await back('the mirrored dab');
  // the same mirrored, through Corners (a screen stamp)
  await page.click('#paint-tools-rare button[data-tool="corners"]');
  for (const [dx, dy] of [[-70, -20], [-40, -20], [-40, 10]]) await page.mouse.click(mid[0] + dx, mid[1] + dy);
  await page.click('#corners-apply');
  await page.waitForTimeout(300);
  const corners = (await areasNow())[3];
  check(corners > 1 && /Corners|painted/.test(await statusText()), `corners with symmetry: ${await statusText()} (${corners} mm²)`);
  await back('the mirrored corners');
  await page.click('#sym-off');
  // the eraser paints colour 1
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('e');
  check(await page.isChecked('#brush-eraser'), 'E turns the eraser on');
  await page.keyboard.press('e');
  // protect the colour under the middle: the brush and the fill leave it alone
  const under = await page.evaluate(([x, y]) => { const m = window.modelPainter; const r = m.stage.renderer.domElement.getBoundingClientRect(); const hit = m.picker.hit(m.stage.camera, x - r.left, y - r.top, m.stage.width, m.stage.height); return m.paint.colourAt(hit.face, hit.weights); }, mid);
  await page.click(`.pt-protect .chip[data-colour="${under}"]`);
  await dab(mid[0], mid[1]);
  check(JSON.stringify(await paintState()) === JSON.stringify(start), `a protected colour (${under + 1}) is not brushed over`);
  await page.click('#paint-tools button[data-tool="bucket"]');
  await fillMode('colour');
  await page.mouse.click(...mid);
  await page.waitForTimeout(150);
  check(/protected/.test(await statusText()) && JSON.stringify(await paintState()) === JSON.stringify(start), `nor filled: ${await statusText()}`);
  await page.click(`.pt-protect .chip[data-colour="${under}"]`);
  // a line along the surface
  await page.click('#paint-tools-more button[data-tool="line"]');
  await page.mouse.click(mid[0] - 60, mid[1] - 10);
  await page.mouse.click(mid[0] + 60, mid[1] + 20);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  check(/A line [\d.]+ mm long, [\d.]+ mm wide: \d+ triangles? painted/.test(await statusText()), `a line: ${await statusText()}`);
  await back('the line');
  // a shape, a band
  await page.click('#paint-tools-more button[data-tool="shape"]');
  await page.mouse.move(...mid);
  await page.waitForTimeout(100);
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  check(/Circle: \d+ triangles? painted/.test(await statusText()), `a circle: ${await statusText()}`);
  await back('the circle');
  await page.click('#paint-tools-more button[data-tool="band"]');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  const band = (await areasNow())[3];
  check(/A band 4 mm wide/.test(await statusText()) && band > 4 * 40 * 4 - 20, `a band right round: ${await statusText()} (${band} mm², 640 round four sides)`);
  await back('the band');
  // height: preview, cancel, then apply
  await page.click('#paint-tools-more button[data-tool="height"]');
  await page.click('#height-add');
  await page.click('#height-preview');
  await page.waitForTimeout(200);
  const shown = await areasNow();
  check(shown[3] > 1000, `the height preview shows on the model: ${shown[3]} mm² above half way`);
  await page.click('#height-cancel');
  check(JSON.stringify(await paintState()) === JSON.stringify(start), 'Cancel takes the preview off');
  await page.click('#height-mode button[data-value="slope"]');
  await page.selectOption('#slope-colour', '3');
  await page.click('#height-apply');
  await page.waitForTimeout(200);
  check(Math.abs((await areasNow())[3] - 1600) < 1, `the top, facing up, by slope: ${(await areasNow())[3]} mm²`);
  await back('paint by slope');
  // a pattern over the whole model
  await page.click('#paint-tools-more button[data-tool="pattern"]');
  await page.selectOption('#pattern-kind', 'checker');
  await page.click('#pattern-apply');
  await page.waitForTimeout(400);
  const checks = await areasNow();
  check(/Pattern: \d+ triangles painted/.test(await statusText()) && checks[0] > 3000 && checks[1] > 3000, `checks over the cube: ${await statusText()} (${checks.slice(0, 2).join(', ')} mm²)`);
  await back('the pattern');
  // parts: the front face cut off at its creases, filled, and painting kept inside it
  await page.click('#paint-tools-more button[data-tool="parts"]');
  await page.click('#parts-mode button[data-value="creases"]');
  await page.check('#parts-ridges');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  check((await page.evaluate(() => window.modelPainter.tools.selected)) === 2, `a part picked at the creases: ${await statusText()}`);
  await page.click('#parts-fill');
  await page.waitForTimeout(150);
  check(Math.abs((await areasNow())[3] - 1600) < 1, `Fill it paints that face: ${(await areasNow())[3]} mm²`);
  await back('filling the part');
  await page.click('#parts-mode button[data-value="smart"]');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  check(/Part 1 of \d+/.test(await statusText()), `a smart part: ${await statusText()}`);
  await page.click('#parts-clear');
  // clean up: a dab grown, shrunk, smoothed; specks removed
  await page.click('#paint-tools button[data-tool="brush"]');
  await dab(mid[0] - 30, mid[1]);
  const dot = await paintState();
  const dotArea = (await areasNow())[3];
  await page.click('#paint-tools-more button[data-tool="clean"]');
  await page.selectOption('#clean-colour', '3');
  await page.click('#clean-grow');
  await page.waitForTimeout(200);
  const grown = (await areasNow())[3];
  check(grown > dotArea && /grown by/.test(await statusText()), `Grow: ${dotArea} → ${grown} mm²`);
  await undo();
  check(JSON.stringify(await paintState()) === JSON.stringify(dot), 'Grow is one undo step');
  await page.click('#clean-shrink');
  await page.waitForTimeout(200);
  check((await areasNow())[3] < dotArea, `Shrink: ${(await areasNow())[3]} mm²`);
  await undo();
  await page.click('#clean-smooth-run');
  await page.waitForTimeout(200);
  check(/Borders smoothed/.test(await statusText()), `Smooth borders runs: ${await statusText()}`);
  if (JSON.stringify(await paintState()) !== JSON.stringify(dot)) await undo();
  await page.fill('#clean-speck-num', '50');
  await page.dispatchEvent('#clean-speck-num', 'change');
  await page.click('#clean-specks');
  await page.waitForTimeout(300);
  check(!(await areasNow())[3], `a dot under 50 mm² is a speck, removed: ${await statusText()}`);
  await undo();
  check(JSON.stringify(await paintState()) === JSON.stringify(dot), 'each clean-up is one undo step');
  await back('the dab');
  // the palette: replace a colour, undone; sort by use, undone
  const palette0 = await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')).join(' '));
  await page.click('#palette-replace');
  await page.selectOption('dialog[open] #colour-from', String(under));
  await page.selectOption('dialog[open] #colour-to', '3');
  await page.click('#colour-go');
  await page.waitForTimeout(150);
  check((await areasNow())[3] > 1500 && /is colour 4 now/.test(await statusText()), `Replace: ${await statusText()}`);
  await back('Replace');
  await page.click('#palette-sort');
  await page.waitForTimeout(150);
  const sorted = await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')).join(' '));
  await undo();
  check((sorted !== palette0 || /already/.test(await statusText())) && (await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')).join(' '))) === palette0 && JSON.stringify(await paintState()) === JSON.stringify(start),
    `Sort by use reorders the palette, and undo puts it back: ${sorted}`);
  await page.click('#paint-tools button[data-tool="brush"]');
}

// paint baked into triangles: a 3MF with no slicer paint, every triangle its colour from the colour list
{
  await page.click('#paint-tools button[data-tool="brush"]');
  await page.keyboard.press('4');
  await page.mouse.move(mid[0] - 20, mid[1]);
  await page.mouse.down();
  for (let i = 0; i < 6; i++) await page.mouse.move(mid[0] - 20 + i * 6, mid[1] + i);
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.uncheck('#export-keep');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-3mf')]);
  await download.saveAs(join(out, 'baked.3mf'));
  const xml = unzip(readFileSync(join(out, 'baked.3mf'))).get('3D/3dmodel.model').toString();
  const tris = (xml.match(/<triangle /g) ?? []).length;
  const colours = new Set([...xml.matchAll(/ p1="(\d+)"/g)].map((m) => m[1]));
  check(tris > 12 && !xml.includes('paint_color') && colours.has('3') && colours.has('2'), `baked: ${tris} triangles, colours ${[...colours].join(', ')}, no slicer paint`);
  check(/cut into .* triangles of its own colours/.test(await page.textContent('#export-info')), `the save says what baking did: ${await page.textContent('#export-info')}`);
  await page.check('#export-keep');
}

// text in a bundled font picked in the font picker, with a bubble in another colour, then on an arch; and an icon
{
  const areas = () => page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a * 10) / 10));
  const stamped = (what) => page.waitForFunction((w) => new RegExp(`${w}: \\d+ triangles? painted`).test(document.getElementById('status').textContent), what, { timeout: 30000 });
  await page.click('#paint-tools button[data-tool="text"]');
  await page.fill('#text-value', 'Hi');
  await page.fill('#text-size-num', '12');
  await page.dispatchEvent('#text-size-num', 'input');
  await page.click('#text-font');
  await page.waitForSelector('dialog .font-card[data-id="bebas-neue"]', { timeout: 15000 });
  await page.fill('dialog .font-search', 'bebas');
  await page.waitForSelector('dialog .font-card[data-id="bebas-neue"] .font-sample svg path', { timeout: 15000 });
  check((await page.locator('dialog .font-card').count()) === 1, `the font picker's search finds Bebas Neue: ${await page.locator('dialog .font-card').count()} card(s)`);
  await page.click('dialog .font-card[data-id="bebas-neue"]');
  check((await page.textContent('#text-font')) === 'Bebas Neue', `the font chosen: ${await page.textContent('#text-font')}`);
  await page.click('#text-outline button[data-outline="bubble"]');
  check(await page.isVisible('#text-outline-rows'), 'Bubble shows the outline width and colour');
  await page.keyboard.press('2');
  await page.selectOption('#text-outline-colour', '0');
  await page.mouse.move(...mid);
  await page.waitForTimeout(300);
  const ghost = await page.evaluate(() => { const c = document.getElementById('overlay'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  check(ghost > 200, `the text shows under the pointer before it is stamped (${ghost} pixels)`);
  const a0 = await areas();
  await page.mouse.click(...mid);
  await stamped('"Hi"');
  const a1 = await areas();
  await page.screenshot({ path: join(out, 'text.png') });
  check(a1[1] > a0[1] + 20 && a1[0] > a0[0] + 20, `"Hi" painted in colour 2 with its bubble in colour 1: ${await statusText()} (colour 2 ${a0[1]} → ${a1[1]} mm², colour 1 ${a0[0]} → ${a1[0]} mm²)`);
  // the letters are 12 mm capitals: Bebas Neue's H and I come to about 75 mm² (more where the face is seen at a slant)
  check(a1[1] - a0[1] > 50 && a1[1] - a0[1] < 200, `the letters' area fits 12 mm capitals: ${(a1[1] - a0[1]).toFixed(1)} mm²`);
  await undo();
  check(JSON.stringify(await areas()) === JSON.stringify(a0), 'one undo takes the text and its bubble off');
  await page.click('#text-outline button[data-outline="none"]');
  await page.fill('#text-value', 'ARCH');
  await page.fill('#text-size-num', '5');
  await page.dispatchEvent('#text-size-num', 'input');
  await page.click('#text-curve button[data-curve="top"]');
  check(await page.isVisible('#text-radius-row'), 'a curve shows its radius');
  await page.fill('#text-radius-num', '12');
  await page.dispatchEvent('#text-radius-num', 'input');
  await page.mouse.click(...mid);
  await stamped('"ARCH"');
  check((await areas())[1] > a0[1] + 5, `text on an arch: ${await statusText()}`);
  await undo();
  await page.click('#text-curve button[data-curve="none"]');

  await page.click('#paint-tools button[data-tool="image"]');
  await page.click('#stamp-icon');
  await page.waitForSelector('dialog .symbol-cell', { timeout: 15000 });
  await page.fill('dialog .font-search', 'heart');
  await page.waitForSelector('dialog .symbol-cell[data-id="tabler:heart"] svg', { timeout: 15000 });
  await page.click('dialog .symbol-cell[data-id="tabler:heart"]');
  check(/heart icon: painted in the highlighted colour/.test(await page.textContent('#stamp-info')), `an icon is a one-colour picture stamp: ${await page.textContent('#stamp-info')}`);
  await page.keyboard.press('2');
  await page.fill('#stamp-width-num', '15');
  await page.dispatchEvent('#stamp-width-num', 'input');
  const p0 = await page.evaluate(() => window.modelPainter.palette.length);
  const b0 = await areas();
  await page.mouse.click(...mid);
  await stamped('The heart icon');
  const b1 = await areas();
  const p1 = await page.evaluate(() => window.modelPainter.palette.length);
  // a 15 mm heart covers about 60 % of its square
  check(b1[1] - b0[1] > 60 && b1[1] - b0[1] < 225 && p1 === p0, `the heart painted in colour 2, the palette unchanged: ${await statusText()} (${(b1[1] - b0[1]).toFixed(1)} mm², ${p0} → ${p1} colours)`);
  await undo();
  await page.screenshot({ path: join(out, 'text-and-icon.png') });
}

// stamps kept as stamps: the heart wrapped round the cube with a border, moved by dragging it, sized, recoloured and
// hidden in the Stamps panel, then baked; a colour emoji through Prepare image and a one-colour one; and the Measure tool
{
  const areas = () => page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => Math.round(a * 10) / 10));
  const stamped = (what) => page.waitForFunction((w) => new RegExp(`${w}: \\d+ triangles? painted`).test(document.getElementById('status').textContent), what, { timeout: 30000 });
  const again = (what) => page.waitForFunction((w) => new RegExp(`${w}: \\d+ triangles? painted again`).test(document.getElementById('status').textContent), what, { timeout: 30000 });
  const records = () => page.evaluate(() => (window.modelPainter.stamps.stack?.records ?? []).map((r) => ({
    name: r.name, kind: r.kind, mode: r.mode, width: r.width, at: r.at.face + ':' + r.at.weights.map((w) => w.toFixed(3)).join(','),
    border: r.border ? { width: r.border.width, colour: r.border.colour, contours: r.border.contours.length } : null, hidden: !!r.hidden, colours: r.layers.map((l) => l.colour),
  })));
  const near = (a, b, k) => Math.abs(a - b) <= k * Math.max(Math.abs(a), Math.abs(b));
  const blur = () => page.evaluate(() => document.activeElement?.blur());

  // on a cube all in colour 4, so that each colour's area shows what the stamps paint
  const start = { paint: await paintState(), palette: await page.evaluate(() => window.modelPainter.palette.length) };
  await page.click('#paint-tools button[data-tool="bucket"]');
  await fillMode('part');
  await page.keyboard.press('4');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  await page.click('#paint-tools button[data-tool="image"]');
  check(await page.isVisible('#stamp-place'), 'the picture tool shows how the stamp is laid on');
  await page.click('#stamp-mode button[data-mode="wrap"]');
  await page.check('#stamp-border');
  check(await page.isVisible('#stamp-border-rows'), 'Border shows its width, rounding and colour');
  await page.fill('#stamp-border-width-num', '2');
  await page.dispatchEvent('#stamp-border-width-num', 'input');
  await blur();
  await page.keyboard.press('2');
  const c0 = await areas();
  const bc = 0;
  check(c0[3] > 9000 && c0[0] + c0[1] + c0[2] === 0, `the cube painted in colour 4: ${c0.join(', ')} mm²`);
  await page.selectOption('#stamp-border-colour', String(bc));
  await blur();
  await page.mouse.click(...mid);
  await stamped('The heart icon');
  const c1 = await areas();
  const [r1] = await records();
  check(r1 && r1.mode === 'wrap' && r1.kind === 'icon' && r1.border?.width === 2 && r1.border.colour === bc && r1.border.contours > 0,
    `the heart is kept as a wrapped stamp with a border: ${JSON.stringify(r1)}`);
  // wrapped, the 15 mm heart keeps its size on the face (about 60 % of its square); its 2 mm border shows round it
  check(c1[1] - c0[1] > 60 && c1[1] - c0[1] < 225 && c1[bc] - c0[bc] > 20, `wrapped with a border: heart ${(c1[1] - c0[1]).toFixed(1)} mm², border in colour ${bc + 1} ${(c1[bc] - c0[bc]).toFixed(1)} mm²`);
  check((await page.locator('#stamps-list .stamp-row').count()) === 1 && /heart/.test(await page.textContent('#stamps-list')), `the Stamps panel lists it: ${await page.textContent('#stamps-list')}`);
  await page.screenshot({ path: join(out, 'wrapped.png') });

  // drag it across the face
  await page.mouse.move(...mid);
  await page.mouse.down();
  await page.mouse.move(mid[0] + 25, mid[1] + 10, { steps: 4 });
  await page.mouse.move(mid[0] + 50, mid[1] + 20, { steps: 4 });
  await page.mouse.up();
  await again('The heart icon moved');
  const [r2] = await records();
  const c2 = await areas();
  check(r2.at !== r1.at && near(c2[1] - c0[1], c1[1] - c0[1], 0.2), `dragging it moves it, the same size: ${await statusText()} (${r1.at} → ${r2.at}, ${(c2[1] - c0[1]).toFixed(1)} mm²)`);

  // the panel: a new width, another colour, hidden, and undo
  await page.fill('#stamp-edit-width', '20');
  await page.dispatchEvent('#stamp-edit-width', 'change');
  await again('The heart icon now 20 mm wide');
  const c3 = await areas();
  check((await records())[0].width === 20 && c3[1] - c0[1] > (c2[1] - c0[1]) * 1.4, `20 mm wide in the panel: ${(c3[1] - c0[1]).toFixed(1)} mm²`);
  const rc = 2;
  await page.selectOption('#stamps-panel .stamp-edit select[aria-label="Colour of layer 1"]', String(rc));
  await again('The heart icon recoloured');
  const c4 = await areas();
  check(near(c4[1], c0[1], 0.02) && c4[rc] - c3[rc] > 60, `recoloured to colour ${rc + 1}: colour 2 ${c4[1]} mm², colour ${rc + 1} ${c3[rc]} → ${c4[rc]} mm²`);
  await page.click('#stamps-list button[data-act="hide"]');
  await again('The heart icon hidden');
  check(JSON.stringify(await areas()) === JSON.stringify(c0), 'hiding it shows the paint under it');
  await blur();
  await undo();
  check(JSON.stringify(await areas()) === JSON.stringify(c4) && !(await records())[0].hidden, 'undo shows it again');
  await undo();
  check(JSON.stringify(await areas()) === JSON.stringify(c3), 'and undo again gives it its colour back');

  // bake: the paint stays, the stamps go
  await page.click('#stamps-bake');
  await page.waitForTimeout(150);
  check((await records()).length === 0 && JSON.stringify(await areas()) === JSON.stringify(c3) && (await page.locator('#stamps-list').count()) === 0, `Bake keeps the paint and lets the stamps go: ${await statusText()}`);
  await blur();
  await undo();
  check((await records()).length === 1 && JSON.stringify(await areas()) === JSON.stringify(c3), 'undo keeps it as a stamp again');
  await undo(); await undo(); await undo();
  check((await records()).length === 0 && JSON.stringify(await areas()) === JSON.stringify(c0), 'and undo takes it off');
  await page.uncheck('#stamp-border');
  await page.click('#stamp-mode button[data-mode="projection"]');

  // a colour emoji: drawn, then Prepare image picks its colours
  await page.click('#stamp-emoji');
  await page.waitForSelector('dialog .emoji-cell', { timeout: 15000 });
  await page.click('dialog [data-style="colour"]');
  await page.fill('dialog .font-search', 'grinning face');
  await page.waitForSelector('dialog .emoji-cell[data-id="noto-color:1f600"] img', { timeout: 15000 });
  await page.click('dialog .emoji-cell[data-id="noto-color:1f600"]');
  await page.waitForSelector('#prep-use', { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.click('#prep-use');
  await page.waitForFunction(() => /grinning face emoji is ready/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  await page.fill('#stamp-width-num', '15');
  await page.dispatchEvent('#stamp-width-num', 'input');
  const e0 = await areas();
  const pal0 = await page.evaluate(() => window.modelPainter.palette.length);
  await page.mouse.click(...mid);
  await stamped('The grinning face emoji');
  const e1 = await areas();
  const changedColours = e1.map((a, i) => a - (e0[i] ?? 0)).filter((d) => Math.abs(d) > 1).length;
  const [em] = await records();
  check(em?.kind === 'emoji' && em.colours.length > 1 && changedColours > 1,
    `a colour emoji is stamped in its colours: ${await statusText()} (${em?.colours.length} layers, palette ${pal0} → ${await page.evaluate(() => window.modelPainter.palette.length)})`);
  await page.screenshot({ path: join(out, 'emoji.png') });
  await page.keyboard.press('Delete');
  await page.waitForTimeout(150);
  check((await records()).length === 0, `Delete removes the chosen stamp: ${await statusText()}`);

  // a one-colour emoji is stamped like an icon
  await page.click('#stamp-emoji');
  await page.waitForSelector('dialog .emoji-cell', { timeout: 15000 });
  await page.click('dialog [data-style="outline"]');
  await page.fill('dialog .font-search', 'grinning face');
  await page.waitForSelector('dialog .emoji-cell[data-id="noto:1f600"] svg', { timeout: 15000 });
  await page.click('dialog .emoji-cell[data-id="noto:1f600"]');
  await page.waitForFunction(() => /grinning face emoji is ready/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  await page.keyboard.press('2');
  const o0 = await areas();
  await page.mouse.click(...mid);
  await stamped('The grinning face emoji');
  const o1 = await areas();
  const [ol] = await records();
  check(ol?.kind === 'emoji' && ol.colours.every((c) => c === 1) && o1[1] - o0[1] > 20, `a one-colour emoji is stamped in colour 2: ${(o1[1] - o0[1]).toFixed(1)} mm²`);
  await page.keyboard.press('Escape');
  await undo();
  check((await records()).length === 0, 'undo takes it off');

  // the Measure tool: two points across the front face
  await page.click('#paint-tools-rare button[data-tool="measure"]');
  const before = await paintState();
  await page.mouse.click(mid[0] - 40, mid[1]);
  await page.mouse.click(mid[0] + 40, mid[1] + 15);
  await page.waitForTimeout(100);
  const m = await page.evaluate(() => window.modelPainter.measurer.measurement);
  const info = await page.textContent('#measure-info');
  check(m && m.straight > 1 && m.straight < 70 && m.surface !== null && m.surface >= m.straight - 1e-6 && m.surface < m.straight * 1.6 && /Straight: .* mm/.test(info),
    `Measure gives the distance straight and over the surface: ${info}`);
  check(JSON.stringify(await paintState()) === JSON.stringify(before), 'measuring paints nothing');
  await page.screenshot({ path: join(out, 'measure.png') });
  await page.click('#measure-clear');
  await page.click('#paint-tools button[data-tool="bucket"]');
  // undo the emoji's removal, the emoji (and the colours it brought) and the colour 4 all over
  await undo(); await undo(); await undo();
  const end = { paint: await paintState(), palette: await page.evaluate(() => window.modelPainter.palette.length) };
  check(JSON.stringify(end) === JSON.stringify(start), `undo goes back to the cube as it was, with ${end.palette} colours`);

  // a Clean step makes the model again: a stamp stays a stamp, on its face
  await page.click('#paint-tools button[data-tool="image"]');
  await page.keyboard.press('2');
  await page.mouse.click(...mid);
  await stamped('The grinning face emoji');
  await page.keyboard.press('Escape');
  const s0 = await areas();
  const stampsBefore = (await records()).length;
  await goTab(page, 'clean');
  await page.click('#clean-dedupe');
  await page.waitForFunction(() => /duplicate/i.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  await goTab(page, 'paint');
  check(stampsBefore === 1 && (await records()).length === 1 && JSON.stringify(await areas()) === JSON.stringify(s0), `a Clean step keeps the stamp a stamp: ${(await records()).length} (${await statusText()})`);
  // mirrored, it stays a stamp, painted the same
  void page.evaluate(() => window.modelPainter.mirror('x'));
  await page.waitForSelector('dialog#mirror-keep', { timeout: 10000 });
  await page.click('#mirror-keep-yes');
  await page.waitForFunction(() => /Mirrored left to right/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  const s1 = await areas();
  check((await records()).length === 1 && s1.every((a, i) => near(a, s0[i] ?? 0, 0.03)) && /stamps/.test(await statusText()), `mirrored, the stamp stays a stamp: ${s0.join(', ')} → ${s1.join(', ')} (${await statusText()})`);
  // made watertight, the edited model has it as a stamp too
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const s2 = await areas();
  check((await page.evaluate(() => window.modelPainter.shown)) === 'finished' && (await records()).length === 1 && near(s2[1], s1[1], 0.1), `made watertight, the stamp stays a stamp: ${s1.join(', ')} → ${s2.join(', ')} (${await statusText()})`);
  // one Undo: back through Make watertight, the mirror and the Clean step, then the stamp itself; Redo all the way back
  const where = () => page.evaluate(() => {
    const mp = window.modelPainter;
    return { shown: mp.shown, watertight: !!mp.other || mp.shown === 'finished', steps: mp.sources.host.session()?.state.clean.steps.length ?? -1, stamps: mp.stamps.stack?.records.length ?? 0 };
  });
  const trail = [JSON.stringify(await where())];
  for (let i = 0; i < 4; i++) { await page.click('#undo'); await page.waitForTimeout(150); trail.push(JSON.stringify(await where())); }
  const undone = await where(), u3 = JSON.parse(trail[3]);
  const sx = await areas();
  check(u3.shown === 'original' && !u3.watertight && u3.steps === 0 && u3.stamps === 1 && undone.stamps === 0 && sx[1] < s0[1],
    `Undo goes back through Make watertight, the mirror and the Clean step, then takes the stamp off: ${trail.join(' → ')}`);
  for (let i = 0; i < 4; i++) { await page.click('#redo'); await page.waitForTimeout(150); }
  const redone = await where(), s3 = await areas();
  check(redone.shown === 'finished' && redone.stamps === 1 && JSON.stringify(s3) === JSON.stringify(s2), `and Redo comes all the way back: ${JSON.stringify(redone)} ${await statusText()}`);
  await goTab(page, 'paint');
}

// the library: Ctrl+S names the work and keeps it; saving again keeps the save before; it opens again from the Library,
// and autosave keeps the work there too, through a reload
{
  const chooser = page.waitForEvent('filechooser', { timeout: 3000 }).then(() => true, () => false);
  await page.evaluate(() => 0); // a round trip, so Playwright is catching the file chooser before the key goes
  await page.keyboard.press('Control+o');
  check(await chooser, 'Ctrl+O asks for a model or a project');
  const first = await paintState();
  await page.keyboard.press('Control+s');
  await page.waitForSelector('#save-dialog');
  await page.fill('#save-name', 'Smoke cube');
  await page.fill('#save-tags', 'test, cube');
  await page.click('#save-confirm');
  await page.waitForFunction(() => /to the library|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  check(/Saved Smoke cube to the library/.test(await statusText()), `Ctrl+S saves to the library: ${await statusText()}`);
  await page.click('#paint-tools button[data-tool="bucket"]');
  await fillMode('part');
  await page.keyboard.press('2');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  const second = await paintState();
  check(second.faces !== first.faces, 'the cube painted again');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /Saved Smoke cube to the library/.test(document.getElementById('status').textContent) && !document.querySelector('dialog[open]'), null, { timeout: 30000 });
  await page.click('#library');
  await page.waitForSelector('#library .lib-card');
  await page.fill('#lib-search', 'smoke');
  check((await page.locator('#library .lib-card').count()) === 1, `the library finds it: ${await page.textContent('#library .lib-grid-wrap')}`);
  await page.click('#library .lib-card');
  check((await page.locator('#lib-history li').count()) === 1, `saving over it kept the save before: ${await page.textContent('#lib-history')}`);
  await page.screenshot({ path: join(out, 'library.png') });
  await page.click('#lib-history li button');
  await page.waitForFunction(() => /as it was saved/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  check(JSON.stringify(await paintState()) === JSON.stringify(first), `the earlier save opens with its paint: ${await statusText()}`);
  // a change, autosaved over the project, comes back after a reload
  await goTab(page, 'paint');
  await page.keyboard.press('4');
  await page.mouse.click(...mid);
  await page.waitForTimeout(200);
  const third = await paintState();
  await page.evaluate(() => window.modelPainter.autosave());
  // (autosave may have kept the other models opened above as well, each on its own)
  const listed = await page.evaluate(async () => (await window.modelPainter.library.list()).filter((m) => m.name === 'Smoke cube').map((m) => ({ name: m.name, auto: m.auto, history: m.history.length })));
  check(listed.length === 1 && listed[0].auto && listed[0].history === 2, `autosave saved it over the project, keeping the save before: ${JSON.stringify(listed)}`);
  await page.reload();
  await goRight(page, 'export');
  await page.click('#library');
  await page.waitForSelector('#library .lib-card');
  await page.fill('#lib-search', 'smoke');
  await page.dblclick('#library .lib-card');
  await page.waitForFunction(() => /as it was saved/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  check(JSON.stringify(await paintState()) === JSON.stringify(third), `after a reload the autosave opens from the Library with its paint: ${await statusText()}`);
  const name = await page.inputValue('#export-name');
  check(name === 'cube', `with its settings: ${name}`);
  check((await page.textContent('#text-font')) === 'Bebas Neue', `and the text tool's font: ${await page.textContent('#text-font')}`);
  await page.click('#library');
  await page.fill('#lib-search', 'smoke');
  await page.click('#library .lib-card');
  await page.click('#lib-delete');
  await page.click('#lib-delete-confirm');
  await page.waitForFunction(() => /Deleted/.test(document.getElementById('status').textContent));
  check((await page.locator('#library .lib-card').count()) === 0, 'Delete removes it from the library');
  await page.keyboard.press('Escape');
}

// 0.5: picking by ray, the brush on a bigger model, history, previews, exports and recipes (smoke-infra.mjs)
await smokeInfra({ page, check, open, out, unzip });

// picture colour: painting from a photo of the model rendered from itself, the camera solved from points, Generate a picture (smoke-picture.mjs)
await smokePicture({ page, check, open, out });

// colour mixing: Prepare texture choosing colour mixes, recipes loaded from a file, the Bambu mixing 3MF (P3C) and a project keeping them (smoke-mixing.mjs)
await smokeMixing({ page, check, open, out, unzip });

// the Texture tab: the colours planned as chips (changed, left out, chosen afresh, in colour mixing too, kept
// by a project), and Edit material painting one material of two on its own, merged into the paint there (smoke-texture.mjs)
await smokeTexture({ page, check, open, out, unzip });

// printing: My filaments, the palette matched to the catalogue and undone, the shopping list, a palette suggested;
// the Print tab's colour-change plan, bands by layer, checks and heatmap; turning by any angle, mirroring, least support
// and the printer's bed; joints placed by hand on a cut; a plate of the model and its pieces saved as one 3MF; Open in
// slicer explained in a browser; and the model hollowed on the Repair tab
{
  const say = () => page.textContent('#status');
  const pal = () => page.evaluate(() => JSON.stringify(window.modelPainter.palette));
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await paintAndSave('print-cube');
  await goTab(page, 'paint');
  // My filaments: one typed in, kept in the browser
  await page.click('#fil-open');
  await page.waitForSelector('#filaments-dialog #fil-mine');
  await page.click('#fil-add');
  await page.fill('#fil-mine tbody tr:last-child input[aria-label="Brand"]', 'Smoke');
  await page.dispatchEvent('#fil-mine tbody tr:last-child input[aria-label="Brand"]', 'change');
  await page.fill('#fil-mine tbody tr:last-child input[aria-label="Name"]', 'Test red');
  await page.dispatchEvent('#fil-mine tbody tr:last-child input[aria-label="Name"]', 'change');
  await page.waitForTimeout(500);
  const kept = await page.evaluate(() => localStorage.getItem('model-painter-filaments') ?? '');
  check(/Smoke/.test(kept) && /Test red/.test(kept), `a filament typed into My filaments is kept: ${kept.slice(0, 120)}`);
  // All filaments: the catalogue, searched
  await page.click('#filaments-dialog button[data-tab="all"]');
  await page.waitForSelector('#fil-all .fil-row', { timeout: 15000 });
  const credit = await page.textContent('#filaments-dialog .fil-credit');
  check(/from \d+ brands, from SpoolmanDB/.test(credit), `the catalogue of filaments reads: ${credit}`);
  await page.fill('#fil-search', 'PETG black');
  await page.waitForTimeout(100);
  const found = await page.locator('#fil-all .fil-row').count();
  check(found > 0, `searching it finds ${found} black PETG filaments`);
  // Match: the palette snapped to catalogue filaments, their names kept, undone in one step
  const before = await pal();
  await page.click('#filaments-dialog button[data-tab="match"]');
  await page.click('#filaments-dialog button[data-to="all"]');
  await page.fill('#fil-reach', '30');
  await page.dispatchEvent('#fil-reach', 'change');
  await page.click('#fil-snap');
  check(/colours snapped to catalogue filaments/.test(await say()), `Match snaps the palette: ${await say()}`);
  const named = await page.evaluate(() => window.modelPainter.paint.palette.names.filter(Boolean).length);
  check(named > 0 && (await pal()) !== before, `the colours take the filaments' names: ${named} named`);
  // the shopping list, saved as CSV
  await page.click('#filaments-dialog button[data-tab="shop"]');
  await page.waitForSelector('#fil-shop');
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#fil-shop-save')]);
  await csv.saveAs(join(out, 'shopping.csv'));
  const csvText = readFileSync(join(out, 'shopping.csv'), 'utf8');
  check(csv.suggestedFilename() === 'shopping list.csv' && csvText.split('\n').length > 1, `the shopping list saves as CSV: ${csvText.split('\n')[0]}`);
  await page.keyboard.press('Escape');
  await page.click('#undo');
  check((await pal()) === before, 'one undo brings the palette back as it was before Match');
  // Suggest a palette: options shown on the model, one used, undone
  await page.click('#pal-open');
  await page.waitForSelector('#palette-dialog .pal-option');
  const options = await page.locator('#palette-dialog .pal-option').count();
  check(options >= 2, `palettes are suggested: ${await page.textContent('#palette-dialog .pal-options')}`);
  await page.click('#palette-dialog .pal-option[data-key="contrast"]');
  await page.click('#pal-use');
  const suggested = await page.evaluate(() => window.modelPainter.palette.length);
  check(/The palette is now/.test(await say()) && suggested >= 4 && suggested <= 8, `a suggested palette is used: ${await say()}`);
  await page.click('#undo');
  check((await pal()) === before, 'and undone in one step');

  // the Print tab
  await goTab(page, 'print');
  await page.click('#plan-run');
  await page.waitForSelector('#plan-stats');
  const plan = await page.textContent('#plan-stats');
  check(/Layers200 of 0\.2 mm/.test(plan) && /Colour changes\d+/.test(plan) && /Filament purged/.test(plan), `the colour changes are planned: ${plan}`);
  await page.click('#bands-run');
  await page.waitForSelector('#bands-list li');
  const bands = await page.locator('#bands-list li').count();
  const pauses = await page.textContent('#bands-text');
  check(bands >= 2 && /M600/.test(pauses), `by layer: ${bands} bands, ${pauses.split('\n').slice(0, 3).join(' / ')}`);
  const painted0 = await paintState();
  await page.click('#bands-paint');
  check(/painted in bands by layer/.test(await say()) && JSON.stringify(await paintState()) !== JSON.stringify(painted0), `the bands painted on it: ${await say()}`);
  await page.click('#undo');
  check(JSON.stringify(await paintState()) === JSON.stringify(painted0), 'undo takes the bands off');
  await page.click('#check-walls');
  await page.waitForSelector('#walls-result');
  check(/No wall is thinner/.test(await page.textContent('#walls-result')), `a 40 mm cube has no thin walls: ${await page.textContent('#walls-result')}`);
  await page.click('#check-details');
  await page.waitForSelector('#details-result');
  check(/painted detail/.test(await page.textContent('#details-result')), `painted details measured: ${await page.textContent('#details-result')}`);
  await page.click('#check-overhangs');
  await page.waitForSelector('#overhang-result');
  const overlay = await page.evaluate(() => { let n = 0; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'print-check-overlay') n++; }); return n; });
  check(overlay === 1 && /cm²|no support/.test(await page.textContent('#overhang-result')), `the overhang heatmap shows: ${await page.textContent('#overhang-result')}`);
  await page.screenshot({ path: join(out, 'print-tab.png') });
  await page.click('#check-clear');

  // the Model tab: any angle, mirror, least support, the bed
  await goTab(page, 'model');
  await page.fill('#turn-angle', '45');
  await page.click('#turn-any-z');
  const turned = await page.textContent('#size-info');
  check(/^56\.6 × 56\.6 × 40\.0/.test(turned), `turned 45° round Z: ${turned}`);
  await page.click('#turn-reset');
  const areas0 = await page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => a.toFixed(1)).join(','));
  await page.click('#mirror-x');
  const areas1 = await page.evaluate(() => Array.from(window.modelPainter.paint.colourAreas()).map((a) => a.toFixed(1)).join(','));
  check(/Mirrored left to right/.test(await say()) && areas1 === areas0, `mirrored with its paint: ${areas1}`);
  await page.click('#turn-auto');
  check(/support/.test(await page.textContent('#orient-info')), `least support: ${await page.textContent('#orient-info')}`);
  // the bar over the view: each button opens its menu under it, which holds the controls themselves
  const quarterOf = async (flip) => {
    await page.click('#turn-reset');
    await page.fill('#turn-angle', '45');
    await page.click('#turn-any-z');
    await flip();
    return page.textContent('#size-info');
  };
  await page.mouse.click(5, 5);
  const byMenu = await quarterOf(async () => { await page.click('#tool-flip'); await page.click('#turn-x'); });
  check(/^56\.6 × 40\.0 × 56\.6/.test(byMenu) && await page.isVisible('#pop-flip') && (await page.getAttribute('#tool-flip', 'aria-expanded')) === 'true', `Flip opens its menu under its button, and Flip X there turns the model: ${byMenu}`);
  const menuAt = await page.evaluate(() => { const b = document.getElementById('tool-flip').getBoundingClientRect(), m = document.getElementById('pop-flip').getBoundingClientRect(); return { below: m.top >= b.bottom, near: Math.abs(m.left - b.left) < 12 }; });
  check(menuAt.below && menuAt.near, `the menu opens under its button: ${JSON.stringify(menuAt)}`);
  // one menu open at a time; Escape shuts it and gives the focus back to its button
  await page.click('#tool-rotate');
  check(await page.isVisible('#pop-rotate') && await page.isHidden('#pop-flip') && (await page.getAttribute('#tool-rotate', 'aria-expanded')) === 'true' && await page.isVisible('#turn-angle') && await page.isVisible('#turn-free'),
    'Rotate opens its menu (the angle, Rotate in the view, As it came) and shuts Flip');
  await page.keyboard.press('Escape');
  check(await page.isHidden('#pop-rotate') && (await page.evaluate(() => document.activeElement?.id)) === 'tool-rotate', 'Escape shuts it, the focus back on its button');
  await page.click('#turn-reset');
  // a height typed in Resize sizes the model
  await page.click('#tool-resize');
  check(await page.isVisible('#pop-resize') && Number(await page.inputValue('#size-height')) === 40, `Resize shows the height: ${await page.inputValue('#size-height')}`);
  await page.fill('#size-height', '30');
  await page.dispatchEvent('#size-height', 'change');
  const resized = await page.textContent('#size-info');
  check(/^30\.0 × 30\.0 × 30\.0/.test(resized) && await page.isVisible('#size-info'), `Resize over the view sizes the model: ${await page.inputValue('#size-height')} (${resized})`);
  await page.fill('#size-height', '40');
  await page.dispatchEvent('#size-height', 'change');
  await page.mouse.click(5, 5);
  check(await page.isHidden('#pop-resize') && Number(await page.inputValue('#size-height')) === 40, 'a click outside shuts it; back to 40 mm');
  // the bar is in every workspace that places the model, and works there as on Model; not on Cut, where the planes are placed on the model
  const barIn = {};
  for (const t of ['repair', 'textures', 'paint', 'relief', 'cut', 'print', 'model']) { await page.click(`#tabs button[data-tab="${t}"]`); barIn[t] = await page.isVisible('#view-tools'); }
  check(Object.entries(barIn).every(([t, on]) => on === (t !== 'cut')), `the bar over the view shows on Model, Repair, Texture, Paint, Remesh and Print Review, not on Cut: ${JSON.stringify(barIn)}`);
  await goTab(page, 'repair');
  await page.click('#tool-rotate');
  await page.fill('#turn-angle', '45');
  await page.click('#turn-any-z');
  const onRepair = await page.textContent('#size-info');
  await page.click('#turn-reset');
  await page.mouse.click(5, 5);
  check(/^56\.6 × 56\.6 × 40\.0/.test(onRepair), `Rotate works the same on Repair: ${onRepair}`);
  await goTab(page, 'model');
  // the side panels shut to a rail and open again, as they were
  {
    const width = () => page.evaluate(() => window.modelPainter.stage.renderer.domElement.getBoundingClientRect().width);
    const w0 = await width();
    await page.click('#panel-collapse');
    await page.click('#right-collapse');
    await page.waitForTimeout(200);
    const shut = { left: await page.isHidden('#panel-body') && await page.isVisible('#rail-model-select') && await page.isVisible('#panel-collapse') && await page.isVisible('#tabs'), right: await page.isHidden('#right-body') && await page.isHidden('#right-tabs'), w: await width() };
    await page.click('#panel-collapse');
    await page.click('#right-collapse');
    await page.waitForTimeout(200);
    const open = { left: await page.isVisible('#panel-body') && await page.isVisible('#tab-model'), right: await page.isVisible('#right-body') && await page.isVisible('#export-3mf'), w: await width() };
    check(shut.left && shut.right && shut.w > w0 + 300 && open.left && open.right && Math.abs(open.w - w0) < 2 && (await page.getAttribute('#panel-collapse', 'aria-expanded')) === 'true',
      `both panels shut to a rail, the view wider, and open again as they were: ${JSON.stringify({ w0, shut, open })}`);
  }
  // the printer is on the Print step
  await goTab(page, 'print');
  await page.click('#rail-map .rail-btn[data-section="printer-step"]');
  check(await page.isVisible('#printer-step') && (await page.textContent('#panel-tool-title')) === 'Printer', 'the printer leads the Print step, a tool of its own');
  await page.selectOption('#bed', 'bambu-a1-mini');
  check(/It fits on the Bambu Lab A1 mini/.test(await page.textContent('#bed-fit')), `the bed: ${await page.textContent('#bed-fit')}`);
  const outline = await page.evaluate(() => { let n = 0; window.modelPainter.stage.extras.traverse((o) => { if (o.name === 'bed-outline') n++; }); return n; });
  check(outline === 1, 'the bed is drawn round it');
  await page.screenshot({ path: join(out, 'model-tab.png') });
  await page.selectOption('#bed', 'custom');
  await page.fill('#bed-custom-0', '30');
  await page.dispatchEvent('#bed-custom-0', 'change');
  check(/Too big for/.test(await page.textContent('#bed-fit')), `on a 30 mm bed it doesn't fit: ${await page.textContent('#bed-fit')}`);
  await page.selectOption('#bed', 'bambu-a1');
  await goTab(page, 'model');
  await page.click('#turn-reset');

  // joints placed by hand: a cut across Z, two dowels put where they are clicked
  await goTab(page, 'cut');
  await page.click('#cut-add button[data-axis="z"]');
  await page.click('#cut-joint button[data-joint="dowels"]');
  await page.click('#cut-hand');
  await page.waitForSelector('#cut-view .feature', { timeout: 60000 });
  check(/placed for you/.test(await page.textContent('#cut-view-count')), `the cut laid flat: ${await page.textContent('#cut-view-count')}`);
  while (await page.locator('#cut-view .feature').count()) await page.locator('#cut-view .feature').first().click({ force: true });
  for (const [u, v] of [[10, -10], [-10, 10]]) {
    const [x, y] = await page.evaluate(([a, b]) => document.getElementById('cut-view').screenOf(a, b), [u, v]);
    await page.mouse.click(x, y);
  }
  check(/2 dowels, placed by hand/.test(await page.textContent('#cut-view-count')), `two dowels placed by hand: ${await page.textContent('#cut-view-count')}`);
  await page.screenshot({ path: join(out, 'cut-flat.png') });
  await page.click('#cut-view-use');
  check(/2 placed by hand/.test(await page.textContent('#cut-hand-note')), `the cut keeps them: ${await page.textContent('#cut-hand-note')}`);
  await page.click('#cut-run');
  await page.waitForFunction(() => /Cut into|couldn't|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const handDowels = await page.evaluate(() => window.modelPainter.cut.pieces.filter((p) => p.kind === 'dowel').length);
  check(/^Cut into 2 pieces and 2 dowels/.test(await say()) && handDowels === 2, `cut with the dowels where they were put: ${await say()}`);

  // a plate: the model and its pieces on one bed, saved as one 3MF
  await goTab(page, 'print');
  await page.click('#plate-open');
  await page.waitForSelector('#plate-dialog');
  await page.click('#plate-add-model');
  await page.click('#plate-add-pieces');
  const onPlate = await page.locator('#plate-list li').count();
  check(onPlate === 5 && /5 objects on the 256 × 256 mm bed/.test(await page.textContent('#plate-info')), `the model and its 4 pieces on the plate: ${await page.textContent('#plate-info')}`);
  await page.screenshot({ path: join(out, 'plate.png') });
  const [plate] = await Promise.all([page.waitForEvent('download'), page.click('#plate-save')]);
  await plate.saveAs(join(out, 'plate.3mf'));
  {
    const xml = unzip(readFileSync(join(out, 'plate.3mf'))).get('3D/3dmodel.model').toString();
    const items = [...xml.matchAll(/<item objectid="\d+" transform="([^"]+)"/g)].map((m) => m[1].split(' ').slice(9).map(Number));
    const onBed = items.every(([x, y]) => x > 0 && x < 256 && y > 0 && y < 256);
    check(plate.suggestedFilename() === 'cube_plate.3mf' && items.length === 5 && onBed && (xml.match(/paint_color="/g) ?? []).length > 0,
      `the plate saves as one painted 3MF, every object on the bed: ${JSON.stringify(items)}`);
  }
  await page.keyboard.press('Escape');
  // Open in slicer, in a browser: what to do instead
  await page.click('#export-slicer');
  check(/can't start another program/.test(await page.textContent('#slicer-dialog')), 'Open in slicer explains itself in a browser');
  await page.keyboard.press('Escape');
  // the cut undone (it made the edited model, a step with it): the cube as opened again, with no edited model
  await page.click('#undo');
  const uncut = await page.evaluate(() => ({ shown: window.modelPainter.shown, other: !!window.modelPainter.other, pieces: window.modelPainter.cut.pieces?.length ?? 0 }));
  check(uncut.shown === 'original' && !uncut.other && uncut.pieces === 0, `Undo takes back the cut and the watertight model it was made on, in one step: ${JSON.stringify(uncut)}`);

  // hollowed on the Repair tab: with no edited model yet, Hollow it out makes it watertight and hollows it in one go
  await page.click('#check-hollow');
  check((await page.getAttribute('#repair-tab-button', 'aria-selected')) === 'true' && await page.isVisible('#finish-hollow-wall') && await page.isVisible('#finish-drain-holes') && await page.isVisible('#finish-drain-d')
    && (await page.evaluate(() => document.activeElement?.id)) === 'finish-hollow-wall', 'Hollow it goes to Repair, its wall thickness, drain holes and their diameter showing');
  const hollowWhen = await page.textContent('#repair-hollow-when');
  check(await page.isVisible('#repair-hollow-when') && /^This uses your Make watertight settings, then hollows it out\.$/.test(hollowWhen), `with no edited model yet, the section says it is made watertight first: ${hollowWhen}`);
  await page.fill('#finish-hollow-wall', '3');
  await page.dispatchEvent('#finish-hollow-wall', 'change');
  // one progress line from start to end: it goes away once, at the end, and is past half way when the hollowing starts
  await page.evaluate(() => {
    const box = document.getElementById('progress'), bar = document.getElementById('progress-bar'), text = document.getElementById('progress-text');
    const seen = window.hollowProgress = { hidden: 0, shown: false, hollowingAt: -1 };
    new MutationObserver(() => {
      if (box.classList.contains('hidden')) { if (seen.shown) seen.hidden++; return; }
      seen.shown = true;
      if (seen.hollowingAt < 0 && /Hollowing it/.test(text.textContent)) seen.hollowingAt = parseFloat(bar.style.width) || 0;
    }).observe(box, { attributes: true, subtree: true, childList: true, characterData: true });
  });
  const steps0 = await page.evaluate(() => window.modelPainter.shapeSteps);
  await page.click('#repair-hollow-run');
  await page.waitForFunction(() => /^Hollowed|couldn't|stopped/.test(document.getElementById('status').textContent), null, { timeout: 180000 });
  const hollowSaid = await page.textContent('#status');
  const hollowed = await page.evaluate(() => ({
    shown: window.modelPainter.shown, inside: window.modelPainter.loaded.model.materials.map((m) => m.name).join(', '), steps: window.modelPainter.shapeSteps,
    listed: window.modelPainter.modelSteps, made: !document.getElementById('finish-result').classList.contains('hidden'),
    progress: window.hollowProgress,
  }));
  check(/^Hollowed, 3 mm wall, 1 drain hole 3 mm wide, after making it watertight/.test(hollowSaid) && /Hollowed with 3 mm walls/.test(hollowSaid) && /drain hole/.test(hollowSaid)
    && hollowed.shown === 'finished' && hollowed.made && /Inside/.test(hollowed.inside) && JSON.stringify(hollowed.listed) === '["Hollowed, 3 mm wall, 1 drain hole 3 mm wide"]',
    `made watertight, then hollowed: ${hollowSaid} (${JSON.stringify(hollowed)})`);
  check(hollowed.steps === steps0 + 1 && hollowed.progress.shown && hollowed.progress.hidden === 1 && hollowed.progress.hollowingAt >= 50, `as one run, with one progress line, and one step for Undo: ${JSON.stringify(hollowed)}`);
  await page.click('#undo');
  check(await page.evaluate(() => window.modelPainter.shown === 'original' && !window.modelPainter.other) && /Undone: making it watertight, then hollowed/.test(await page.textContent('#status')),
    `one Undo takes both back: ${await page.textContent('#status')}`);
  await page.click('#redo');
  check(await page.evaluate(() => window.modelPainter.shown === 'finished' && window.modelPainter.loaded.model.materials.some((m) => m.name === 'Inside')), 'and Redo puts both back');
}

// ---------- opening over unsaved work: autosave keeps it, or (autosave off) it asks first ----------
{
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await page.uncheck('#autosave');
  await paintAndSave('unsaved-cube', 3);
  const name0 = await page.evaluate(() => window.modelPainter.loaded.id);
  await goTab(page, 'model');
  await page.setInputFiles('#model-file', [join(out, 'cube.ply')]);
  await page.waitForSelector('dialog#close-unsaved', { timeout: 10000 });
  await page.click('#close-unsaved-no');
  await page.waitForFunction(() => /not opened/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  check(await page.evaluate(() => window.modelPainter.loaded.id) === name0, `opening a model over unsaved work (autosave off) asks first, and Cancel keeps it: ${await page.textContent('#status')}`);
  await page.evaluate(() => { document.getElementById('model-info').textContent = ''; });
  await page.setInputFiles('#model-file', [join(out, 'cube.ply')]);
  await page.waitForSelector('dialog#close-unsaved', { timeout: 10000 });
  await page.click('#close-unsaved-yes');
  await page.waitForFunction(() => /triangle/.test(document.getElementById('model-info').textContent), null, { timeout: 30000 });
  check(await page.evaluate(() => window.modelPainter.loaded.id) !== name0, 'and Close it opens the new one');
  await page.check('#autosave');
}

// ---------- repairs on Repair: recorded as steps of their own and made again by a recipe, a recipe of 0.16.0's ticks
// made as repairs, and Start from original naming them as work lost ----------
{
  const repaired = async () => (await page.waitForTimeout(200), page.evaluate(() => {
    const mp = window.modelPainter, P = mp.loaded.model.mesh.positions;
    let lo = Infinity, hi = -Infinity;
    for (let i = 2; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
    return {
      shown: mp.shown, height: Number((hi - lo).toFixed(2)), listed: window.modelPainter.modelSteps,
      steps: [...document.querySelectorAll('#history li')].map((li) => `${li.querySelector('.history-icon .ic')?.dataset.ic}:${li.querySelector('.history-label').textContent}`).join(' → '),
    };
  }));
  const applyRecipe = async (name) => {
    await page.evaluate(() => { document.getElementById('recipe-info').textContent = ''; });
    await page.click('#recipes');
    await page.waitForSelector('#recipes-dialog .recipe');
    await page.locator('#recipes-dialog .recipe').filter({ hasText: name }).first().locator('.recipe-apply').click();
    await page.waitForFunction(() => /steps? done|couldn't be applied/.test(document.getElementById('recipe-info').textContent), null, { timeout: 180000 });
    return page.textContent('#recipe-info');
  };
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await paintAndSave('repair-cube', 3);
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  // recorded: the bottom cut flat, 0.5 mm, on the edited model
  await page.click('#recipe-record');
  await page.fill('#finish-flatten-mm', '0.5');
  await page.dispatchEvent('#finish-flatten-mm', 'change');
  await page.click('#repair-flatten-run');
  await page.waitForFunction(() => /^Bottom cut flat|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const flat = await repaired();
  const recording = await page.textContent('#recipe-info');
  check(flat.height === 39.5 && JSON.stringify(flat.listed) === '["Bottom cut flat, 0.5 mm off"]' && /Recording: 1 step\. Cut 0\.5 mm off the bottom\./.test(recording),
    `the bottom cut flat on the edited model, listed, and recorded as a step of its own: ${JSON.stringify(flat)} ${recording}`);
  await page.click('#recipe-record');
  await page.waitForSelector('#recipe-name-dialog');
  await page.fill('#recipe-name', 'Flat bottom');
  await page.click('#recipe-name-ok');
  await page.waitForFunction(() => /Kept the recipe/.test(document.getElementById('recipe-info').textContent));
  // Start from original: the question names the repair as work lost, and it goes from History
  await goRight(page, 'history');
  await page.click('#finish-back');
  await page.waitForSelector('dialog#work-original', { timeout: 10000 });
  const lost = await page.textContent('dialog#work-original');
  await page.click('#work-original-yes');
  await page.waitForFunction(() => /Working on the original again/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  const fromOriginal = await repaired();
  check(/the repair \(bottom cut flat, 0\.5 mm off\)/.test(lost) && fromOriginal.shown === 'original' && fromOriginal.height === 40 && fromOriginal.listed.length === 0 && /reset:Started from original$/.test(fromOriginal.steps),
    `Start from original names the repair as lost, and drops it: ${lost} ${JSON.stringify(fromOriginal)}`);
  await goRight(page, 'export');
  // the recipe on a fresh cube: with no edited model yet, it is made watertight first, then cut flat, listed after Made watertight
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  const said = await applyRecipe('Flat bottom');
  const again = await repaired();
  check(/1 step done/.test(said) && again.shown === 'finished' && again.height === 39.5 && JSON.stringify(again.listed) === '["Bottom cut flat, 0.5 mm off"]' && /^opened:Opened → (watertight:Made watertight → flatten:Bottom cut flat|flatten:Made watertight, bottom cut flat)$/.test(again.steps),
    `the recipe makes the repair again: ${said} ${JSON.stringify(again)}`);
  // a recipe of 0.16.0: Make watertight with Cut the bottom flat (1 mm) ticked does the same, as Make watertight and then the repair
  const old = {
    format: 'model-painter-recipe', version: 1, name: 'Flat bottom of 0.16.0', created: Date.now(),
    settings: {
      finish: { 'finish-bottoms': true, 'finish-hollows': true, 'finish-sheet': '1.2', 'finish-gaps': false, 'finish-gap-mm': '1', 'finish-loose': false, 'finish-loose-pct': '1', 'finish-hollow': false, 'finish-hollow-wall': '2', 'finish-drain-holes': '1', 'finish-drain-d': '3', 'finish-flatten': true, 'finish-flatten-mm': '1', 'finish-base-height': '3', 'finish-base-margin': '3' },
      base: 'none', save: {},
    },
    steps: [{ kind: 'watertight' }],
  };
  writeFileSync(join(out, 'old.mprecipe.json'), JSON.stringify(old));
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await page.click('#recipes');
  await page.waitForSelector('#recipes-dialog .recipe');
  await page.setInputFiles('#recipe-file', join(out, 'old.mprecipe.json'));
  await page.waitForFunction(() => /Flat bottom of 0\.16\.0/.test(document.getElementById('recipes-dialog').textContent));
  await page.keyboard.press('Escape');
  const oldSaid = await applyRecipe('Flat bottom of 0.16.0');
  const oldDone = await repaired();
  check(/2 steps done/.test(oldSaid) && oldDone.shown === 'finished' && oldDone.height === 39 && JSON.stringify(oldDone.listed) === '["Bottom cut flat, 1 mm off"]' && (await page.inputValue('#finish-flatten-mm')) === '1',
    `an old recipe with Cut the bottom flat ticked still cuts it flat, now as a repair after Make watertight: ${oldSaid} ${JSON.stringify(oldDone)}`);
}

// ---------- the Remesh tab: raised and sunk colours, texture, simplify; the walls measured on Print Review ----------
{
  await open(['cube.obj', 'cube.mtl', 'quarters.png']);
  await paintAndSave('relief-cube', 4);
  await goTab(page, 'relief');
  await page.click('#rail-map .rail-btn[data-section="remesh-colours"]');
  check(await page.isVisible('#relief-need') && (await page.textContent('#relief-need-text')) === 'Colour relief and Bump need a watertight model.', `the Remesh tab asks for the edited model first: ${await page.textContent('#relief-need-text')}`);
  // on the model as opened, with no Finish: Mesh only, Simplify and the walls measured; Textures, Paint, Save and Finish on the result; undone
  const relief = () => page.evaluate(() => {
    const mp = window.modelPainter, m = mp.loaded.model;
    let lo = Infinity, hi = -Infinity;
    for (let i = 2; i < m.mesh.positions.length; i += 3) { lo = Math.min(lo, m.mesh.positions[i]); hi = Math.max(hi, m.mesh.positions[i]); }
    return { n: m.mesh.triangles.length / 3, id: mp.loaded.id, shown: mp.shown, painted: mp.paint ? mp.paint.count : 0, height: hi - lo, uvs: !!m.uvs, materials: m.materials.length, history: window.modelPainter.modelSteps.join(' ') };
  });
  const waitPreview = (timeout = 120000) => page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout });
  check(await page.isDisabled('#relief-colours-run') && await page.isDisabled('#relief-texture-run') && !(await page.isDisabled('#relief-simplify-run')) && !(await page.isDisabled('#relief-thickness-run')),
    'on the model as opened, Simplify and Show thickness work; raised colours and texture wait for the edited model');
  for (const [section, id] of [['remesh-colours', 'relief-go-finish'], ['remesh-bump', 'relief-bump-finish']]) {
    await page.click(`#rail-map .rail-btn[data-section="${section}"]`);
    check(await page.isVisible('#' + id) && await page.textContent('#' + id) === 'Make watertight', section + ' offers Make watertight');
    await page.click('#' + id);
    await page.waitForFunction(() => window.modelPainter.shown === 'finished');
    const action = section === 'remesh-colours' ? '#relief-colours-run' : '#relief-texture-run';
    check(await page.isVisible(action) && await page.isEnabled(action) && await page.isEnabled('#relief-texture-run'), section + ' stays open and ready after Make watertight');
    await page.click('#undo');
    await page.waitForFunction(() => window.modelPainter.shown === 'original');
  }
  const why = await page.textContent('#relief-displace-why');
  check(await page.isDisabled('#relief-displace-run') && /no normal or height maps/.test(why) && /Dark STL/.test(why) && /choose a picture/.test(why), `Displace says beside its button what is missing and how to get it: ${why}`);
  const opened = await relief();
  const vertices = () => page.evaluate(() => window.modelPainter.loaded.model.mesh.positions.length / 3);
  // Refine mesh is a section of its own and needs no maps: by adaptive subdivision, then by isotropic remeshing below that count
  check(!(await page.isDisabled('#relief-refine-run')) && (await page.textContent('#relief-refine-run')) === 'Preview refined mesh', 'Refine mesh needs no maps');
  await page.fill('#relief-d-vertices', '10');
  await page.selectOption('#relief-d-method', 'subdivide');
  await page.click('#relief-refine-run');
  await waitPreview();
  const meshText = await page.textContent('#apply-bar-text');
  const meshCount = Number(/^Refined mesh \(adaptive subdivision, ([\d,]+) vertices\): [\d,]+ triangles/.exec(meshText)?.[1].replace(/,/g, ''));
  check(Math.abs(meshCount - 10000) <= 500, `Refine mesh by adaptive subdivision reaches its count on the model as opened: ${meshText}`);
  await page.click('#apply-bar-apply');
  const meshed = await relief();
  check(meshed.shown === 'original' && meshed.id !== opened.id && meshed.n > 10000 && await vertices() === meshCount && meshed.painted === meshed.n && Math.abs(meshed.height - opened.height) < 0.05 && meshed.uvs && meshed.materials === opened.materials && /Refined mesh \(adaptive subdivision/.test(meshed.history),
    `applied in place of the model as opened, its paint, UVs and materials kept: ${JSON.stringify({ ...opened, history: undefined })} → ${JSON.stringify(meshed)}`);
  await page.fill('#relief-d-vertices', '4');
  await page.selectOption('#relief-d-method', 'isotropic');
  await page.click('#relief-refine-run');
  await waitPreview();
  const isoText = await page.textContent('#apply-bar-text');
  check(/^Refined mesh \(isotropic, 4,000 vertices\): [\d,]+ triangles/.test(isoText), `Refine mesh by isotropic remeshing goes below the model's count: ${isoText}`);
  await page.click('#apply-bar-apply');
  const iso = await relief();
  check(iso.shown === 'original' && await vertices() === 4000 && iso.n < meshed.n && iso.painted === iso.n && Math.abs(iso.height - opened.height) < 0.05 && iso.uvs && /Refined mesh \(isotropic, 4,000 vertices\)/.test(iso.history),
    `applied: 4,000 vertices, its paint, UVs and size kept: ${JSON.stringify(iso)}`);
  await page.selectOption('#relief-d-method', 'subdivide');
  await page.fill('#relief-simplify-to', '1');
  await page.click('#relief-simplify-run');
  await waitPreview();
  await page.click('#apply-bar-apply');
  const simple = await relief();
  check(simple.shown === 'original' && simple.n <= 1000 && simple.n > 12 && simple.painted === simple.n && simple.uvs && Math.abs(simple.height - opened.height) < 0.05, `Simplify works on it too: ${JSON.stringify(simple)}`);
  // the walls measured, on Print Review
  check(await page.isHidden('#relief-thickness-run'), 'Show thickness is not on Remesh');
  await goTab(page, 'print');
  await page.click('#relief-thickness-run');
  await page.waitForFunction(() => /thinnest/.test(document.getElementById('relief-thickness-info').textContent) || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  check(/thinnest is [\d.]+ mm/.test(await page.textContent('#relief-thickness-info')), `the walls of the model as opened measured on Print Review: ${await page.textContent('#relief-thickness-info')}`);
  await page.click('#relief-thickness-run');
  await goTab(page, 'relief');
  // the Textures tab paints the result, the Paint tab paints on it, and it saves
  const repainted = await paintAndSave('relief-simplified', 4);
  check(/Painted in 4 colours/.test(repainted.result) && repainted.painted > 0 && repainted.palette.split(';').length === 4, `the result paints from its texture and saves: ${repainted.result}`);
  await goTab(page, 'paint');
  await page.click('#paint-tools button[data-tool="bucket"]');
  await page.check('#fill-modes input[value="part"]');
  await page.keyboard.press('3');
  const rview = await page.locator('#stage > canvas').first().boundingBox();
  await page.mouse.click(rview.x + rview.width / 2, rview.y + rview.height / 2);
  await page.waitForTimeout(200);
  check(/is colour 3 now/.test(await page.textContent('#status')), `the result paints by hand: ${await page.textContent('#status')}`);
  await page.click('#paint-tools button[data-tool="brush"]');
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  check(/Watertight in/.test(await page.textContent('#status')), `and is made watertight: ${await page.textContent('#status')}`);
  // Start from original (on History) asks, then puts the edited model away
  await goRight(page, 'history');
  check((await page.textContent('#finish-back')) === 'Start from original', 'History has Start from original');
  await page.click('#finish-back');
  await page.waitForSelector('dialog#work-original', { timeout: 10000 });
  await page.click('#work-original-yes');
  await page.waitForFunction(() => /Working on the original again/.test(document.getElementById('status').textContent), null, { timeout: 10000 });
  check(await page.evaluate(() => window.modelPainter.shown === 'original' && !window.modelPainter.other), `Start from original puts the edited model away: ${await page.textContent('#status')}`);
  // every step on History in order: a click on one goes back to the model after it, the steps after it undone
  await goTab(page, 'relief');
  await page.waitForTimeout(200);
  const hist = await page.evaluate(() => window.modelPainter.history);
  const rowOf = (re) => hist.steps.findIndex((st) => re.test(st.title ?? st.label));
  const meshRow = rowOf(/adaptive subdivision/), isoRow = rowOf(/isotropic, 4,000/);
  check(meshRow >= 0 && isoRow === meshRow + 1 && hist.steps.at(-1).label === 'Started from original' && hist.steps.at(-2).label === 'Made watertight' && hist.done === hist.steps.length,
    `the steps on the model as opened are listed on History in order: ${hist.steps.map((st) => st.label).join(' | ')}`);
  await page.click(`#history .history-step[data-key="${hist.steps[isoRow].key}"]`);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, iso.n, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(300);
  const isoBack = { ...(await relief()), undone: await page.locator('#history li.undone').count() };
  check(isoBack.n === iso.n && isoBack.shown === 'original' && isoBack.undone >= 4, `clicking the isotropic step puts the remeshed model back, the steps after it undone: ${JSON.stringify(isoBack)}`);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, meshed.n, { timeout: 30000 }).catch(() => {});
  check((await relief()).n === meshed.n && (await page.evaluate(() => window.modelPainter.remeshSteps)) === 1, 'and Ctrl+Z the refined one');
  // the step before the first refine: the model as opened, as painted then
  await page.click(`#history .history-step[data-key="${hist.steps[meshRow - 1].key}"]`);
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, opened.n, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(200);
  const back = await relief();
  check(back.n === opened.n && back.shown === 'original' && (await page.evaluate(() => window.modelPainter.remeshSteps)) === 0 && back.painted === opened.painted && (await page.locator('#history li.undone').count()) >= 6,
    `the step before the first refine goes back to the model as opened: ${JSON.stringify(back)}`);
  await goRight(page, 'export');
  await goTab(page, 'finish');
  await page.click('#finish-run');
  await page.waitForFunction(() => /Watertight in|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  await goTab(page, 'relief');
  check(await page.isHidden('#relief-need') && (await page.locator('#relief-colours .relief-colour').count()) >= 4, 'the edited model shown: a height for each colour');
  const before = await page.evaluate(() => ({ n: window.modelPainter.loaded.model.mesh.triangles.length / 3, id: window.modelPainter.loaded.id }));
  // the red sunk 1 mm as an inlay, the green raised 1.5 mm
  const colours = await page.evaluate(() => window.modelPainter.palette.map((c) => c.join(',')));
  const red = colours.findIndex((c) => { const [r, g, b] = c.split(',').map(Number); return r > 150 && g < 100 && b < 100; });
  const green = colours.findIndex((c) => { const [r, g, b] = c.split(',').map(Number); return g > 120 && r < 100 && b < 120; });
  await page.fill(`#relief-colour-${red}`, '-1');
  await page.dispatchEvent(`#relief-colour-${red}`, 'change');
  await page.check(`#relief-inlay-${red}`);
  await page.fill(`#relief-colour-${green}`, '1.5');
  await page.dispatchEvent(`#relief-colour-${green}`, 'change');
  await page.click('#relief-colours-run');
  await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const previewText = await page.textContent('#apply-bar-text');
  check(/Raised and sunk colours: [\d,]+ triangles, 1 inlay/.test(previewText), `the colours raised and sunk, previewed: ${previewText}`);
  await page.screenshot({ path: join(out, 'relief-preview.png') });
  await page.click('#apply-bar-apply');
  const after = await page.evaluate(() => {
    const mp = window.modelPainter, m = mp.loaded.model.mesh;
    let lo = Infinity, hi = -Infinity;
    for (let i = 2; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]); hi = Math.max(hi, m.positions[i]); }
    return { n: m.triangles.length / 3, id: mp.loaded.id, painted: mp.paint ? mp.paint.count : 0, height: hi - lo, history: window.modelPainter.modelSteps.join(' ') };
  });
  check(after.n > before.n && after.id !== before.id && after.painted === after.n && Math.abs(after.height - 43) < 0.05 && /Raised and sunk colours/.test(after.history), `applied in place of the edited model, painted, 1.5 mm higher at the top and the bottom: ${JSON.stringify(after)}`);
  // Split by colour has the inlay as a part of its own
  const [split] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#export-split')]);
  await split.saveAs(join(out, 'relief-split.3mf'));
  const splitXml = unzip(readFileSync(join(out, 'relief-split.3mf'))).get('3D/3dmodel.model').toString();
  check(/Inlay 1/.test(splitXml), `Split by colour saves the inlay: ${(splitXml.match(/name="[^"]*"/g) ?? []).join(' ')}`);
  // a project keeps the step, the model before it (so Undo still works) and the inlay
  const rbytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'relief.mpaint'); }, rbytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  await goTab(page, 'relief');
  await goRight(page, 'history');
  await page.waitForTimeout(200);
  const kept = await page.evaluate(() => ({
    n: window.modelPainter.loaded.model.mesh.triangles.length / 3, history: window.modelPainter.modelSteps.join(' '), inlays: window.modelPainter.inlays(),
  }));
  kept.steps = (await historyRows()).join(' → ');
  await goRight(page, 'export');
  const [split2] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#export-split')]);
  await split2.saveAs(join(out, 'relief-split-2.3mf'));
  const split2Xml = unzip(readFileSync(join(out, 'relief-split-2.3mf'))).get('3D/3dmodel.model').toString();
  check(kept.n === after.n && /Raised and sunk colours/.test(kept.history) && /^opened:Opened → .* → watertight:Made watertight → \w+:Raised and sunk colours\*$/.test(kept.steps) && kept.inlays === 1 && /Inlay 1/.test(split2Xml), `a project keeps the relief step and its inlay: ${JSON.stringify(kept)}`);
  // taken back on History (the steps before it was opened are listed by name, not undone): the watertight model as it was
  await goTab(page, 'relief');
  await goRight(page, 'history');
  check(/Back to before raised and sunk colours/.test(await page.textContent('#history-restart')), `History offers to go back to before the step the project kept: ${await page.textContent('#history-restart')}`);
  await page.click('#history-restart');
  check((await page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3)) === before.n, 'Back to before it puts the watertight model back');
  // knurling all over, simplified
  await page.selectOption('#relief-pattern', 'knurl');
  await page.fill('#relief-scale', '4');
  await page.fill('#relief-depth', '0.6');
  await page.fill('#relief-vertices', '60');
  await page.fill('#relief-texture-simplify', '40');
  await page.click('#relief-texture-run');
  await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout: 180000 });
  const knurl = await page.textContent('#apply-bar-text');
  check(/Bump mesh: knurling, 4 mm, 0\.6 mm deep: [\d,]+ triangles/.test(knurl), `knurling previewed: ${knurl}`);
  await page.screenshot({ path: join(out, 'relief-knurl.png') });
  await page.click('#apply-bar-apply');
  const knurled = await page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3);
  check(knurled > before.n && knurled <= 40000, `knurled and simplified: ${knurled} triangles`);
  // simplified further, then the walls measured
  await page.fill('#relief-simplify-to', '10');
  await page.click('#relief-simplify-run');
  await page.waitForFunction(() => document.getElementById('apply-bar').dataset.state === 'preview' || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  check(/Simplified to [\d,]+ triangles/.test(await page.textContent('#apply-bar-text')), `simplified: ${await page.textContent('#apply-bar-text')}`);
  await page.click('#apply-bar-cancel');
  await goTab(page, 'print');
  await page.click('#relief-thickness-run');
  await page.waitForFunction(() => /thinnest/.test(document.getElementById('relief-thickness-info').textContent) || /failed/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  const thick = await page.textContent('#relief-thickness-info');
  const least = Number(/thinnest is ([\d.]+) mm/.exec(thick)?.[1]);
  check(least > 30 && least < 45, `the walls measured: ${thick}`);
  await page.click('#relief-thickness-run');
  await goTab(page, 'relief');
  await page.click('#undo');
  await page.waitForFunction((n) => window.modelPainter.loaded.model.mesh.triangles.length / 3 === n, before.n, { timeout: 30000 }).catch(() => {});
  check((await page.evaluate(() => window.modelPainter.loaded.model.mesh.triangles.length / 3)) === before.n && (await page.evaluate(() => window.modelPainter.remeshSteps)) === 0, 'Undo takes the knurling off: the watertight model as it was');
  await goRight(page, 'export');
  // Displace on a model as opened with a height map: no Finish needed
  const plate = await open(['plate-height.glb']);
  await goTab(page, 'relief');
  const mapsText = await page.textContent('#relief-maps');
  check(/Plate: height map/.test(mapsText) && !(await page.isDisabled('#relief-displace-run')) && (await page.textContent('#relief-displace-run')) === 'Preview displace', `the plate's height map is read, Displace on: ${plate} ${mapsText}`);
  await page.fill('#relief-d-vertices', '20');
  await page.click('#relief-displace-run');
  await waitPreview();
  const dispText = await page.textContent('#apply-bar-text');
  check(/^Displaced by its maps \([\d,]+ vertices, up to (0\.[5-9]|1\.\d)\d* mm\)/.test(dispText), `Displace raises the disc on the plate as opened: ${dispText}`);
  await page.click('#apply-bar-apply');
  const displaced = await relief();
  check(displaced.shown === 'original' && displaced.n > 20000 && displaced.height > 0.5 && displaced.height < 1.5 && /Displaced by its maps/.test(displaced.history), `applied in place of the plate: ${JSON.stringify(displaced)}`);
  // a project keeps the model as displaced
  const pbytes = await page.evaluate(async () => Array.from(await window.modelPainter.projectFile()));
  await page.evaluate(async (b) => { await window.modelPainter.openProject(Uint8Array.from(b), 'plate.mpaint'); }, pbytes);
  await page.waitForFunction(() => /as it was saved|couldn't/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
  const reopened = await relief();
  check(reopened.n === displaced.n && Math.abs(reopened.height - displaced.height) < 1e-3 && reopened.uvs, `a project keeps the displaced model: ${JSON.stringify(reopened)}`);
  // Refine mesh and Displace on a plate of two materials as Dark STL exports one (smoke-remesh.mjs)
  await smokeRemesh({ page, check, open, out, png });
  // Displace's Show on the model: the maps, or the relief they make, drawn on the plate (smoke-displace-view.mjs)
  await smokeDisplaceView({ page, check, open, out });
  // no lithophane maker in the app any more (core/lithophane.ts and its worker job stay, with their unit test)
  check(!(await page.$('#relief-litho-run')) && !(await page.$('#litho-more')), 'no lithophane maker on any tab');
}

// Select on the Model tab: each way a click selects, and the selection removed, made a part or kept alone (smoke-select.mjs)
await smokeSelect({ page, check, open, out, png });
await smokeSelectShared({ page, check, open });

// the view's cube, the display aids, and the Scene tab on the right: the parts' eyes, the model's numbers and badges,
// History's list of steps, and Export (smoke-scene.mjs)
await smokeScene({ page, check, open, out });

// the parts in Scene: rows selected (a click, Ctrl, Shift, the keys) and tinted on the model, renamed, merged and the
// merge taken away, Select its faces, a project reopened, and each refusing once the edited model exists (smoke-parts.mjs)
await smokeParts({ page, check, open, out });
// painting both sides at once (the Symmetry control, the mirrored point found on the surface) and Side by side under
// the view, the textures left of a divider and the paint right of it (smoke-paint2.mjs)
await smokePaint2({ page, check, open, out });
// Section (the model cut by a plane, the tools working on what shows) and Measure in every workspace (smoke-inspect.mjs)
await smokeInspect({ page, check, out, png });
// Lay flat on Model: a side of a turned box clicked lies on the bed, Escape, Undo and Redo (smoke-flat.mjs)
await smokeFlat({ page, check, open, out });
// Variants in Scene: the work kept under names, switched between, two compared side by side with their numbers, and
// kept in the project file (smoke-variants.mjs)
await smokeVariants({ page, check, open, out });
// handles on the parts selected in Scene: moved by numbers and by a drag, turned, sized, dropped to the bed, each a step
// taken away on History, the other parts staying where they were, a project reopened (smoke-handles.mjs)
await smokeHandles({ page, check, open, out });
// one tool holds the view: the rings of Rotate in the view go down when another tool is taken up, the workspace changes
// or Escape is pressed (smoke-rings.mjs)
await smokeRings({ page, check, open });

// the Cut tab on a box: X, Y, Z and Free cut, the arrow, the rings and the yellow middle, the cut's card at the top left
// and the Cut list; Cut it as a step in History (Scene, Original | Edited, paint, a repair, Each piece, Undo and Redo, a
// project, a recipe) (smoke-cut.mjs)
await smokeCut({ page, check, open, out });

// History as one list: Edited lit after a pose and a stroke, Original the model as opened, a mixed sequence (paint,
// pose, resize, a repair, paint) undone with Ctrl+Z step by step and done again, a step clicked, a repair's × and a
// project reopened with its steps (smoke-history.mjs)
await smokeHistory({ page, check, open, out });
// notices over the view (a failure that stays, a result with Undo that fades, Go to another workspace), Rotate, Flip and
// Mirror's menus as pictures that still turn the model the right way, and lengths in inches (smoke-notes.mjs)
await smokeNotes({ page, check, open, out });

// Preferences: the mouse controls of other programs, the orthographic camera (and the tools working in it), turning round
// and zooming to the pointer, Zoom to selected, inches, the theme and the printer, kept over a reload; last, as it
// reloads the page (smoke-prefs.mjs)
await smokePrefs({ page, check, open, out });

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`);
await browser.close();
server.close();
console.log(`\n${failures.length ? `${failures.length} failed` : 'all passed'} (files in ${out})`);
process.exit(failures.length ? 1 : 0);
