import { test } from 'node:test';
import assert from 'node:assert/strict';
import { box } from './helpers/relief.ts';
import type { FinishSource } from '../src/core/finish-map.ts';
import { displaceModel, simplifyFaces } from '../src/core/relief/displace.ts';
import { faceNormals, isClosed } from '../src/core/relief/rmesh.ts';

function source() {
  const mesh = box(20, 20, 8, 2);
  const n = mesh.triangles.length / 3, normals = faceNormals(mesh.positions, mesh.triangles);
  const selection = Uint8Array.from({ length: n }, (_, f) => +(normals[3*f+2] > 0.9));
  const model = { mesh, uvs: null, vertexColours: new Uint8Array(n*9),
    faceMaterial: new Uint16Array(n), faceGroup: new Uint32Array(n),
    paint: { colour: new Uint8Array(n), codes: new Map<number, string>() } } satisfies FinishSource;
  for (let f = 0; f < n; f++) {
    model.faceGroup[f] = selection[f] ? 0 : f + 1;
    if (!selection[f]) model.paint!.codes.set(f, '4');
    model.vertexColours!.fill(f % 251, 9*f, 9*f+9);
  }
  return { model, selection };
}

for (const tool of ['subdivide', 'isotropic', 'simplify'] as const) {
  test(tool + ' changes only selected topology, with the same connected boundary and face data', () => {
    const { model, selection } = source();
    const result = tool === 'simplify' ? simplifyFaces(model, 400, selection)
      : displaceModel(model, new Map(), { method: tool, source: 'none', smooth: 0.5, targetVertices: 7000, selection, countSelected: true }).model;
    assert.ok(isClosed(result.mesh.triangles, result.mesh.positions.length / 3));
    const selected = result.faceGroup.filter((g) => g === 0).length;
    const before = selection.reduce((a,b) => a+b,0);
    if (tool === 'simplify') assert.ok(selected <= 400 && selected < before);
    else {
      assert.ok(selected > before);
      const vertices = new Set<number>();
      result.faceGroup.forEach((group, f) => {
        if (!group) for (let k = 0; k < 3; k++) vertices.add(result.mesh.triangles[3*f+k]);
      });
      assert.equal(vertices.size, 7000);
    }
    const outside = new Set<number>();
    result.faceGroup.forEach((g, f) => {
      if (!g) return;
      const original = g-1;
      assert.ok(!selection[original] && !outside.has(g));
      outside.add(g);
      assert.equal(result.paint!.codes.get(f), '4');
      assert.deepEqual(result.vertexColours!.subarray(9*f,9*f+9), model.vertexColours!.subarray(9*original,9*original+9));
      for (let k = 0; k < 3; k++) {
        const v = result.mesh.triangles[3*f+k]*3, u = model.mesh.triangles[3*original+k]*3;
        assert.deepEqual(result.mesh.positions.subarray(v,v+3), model.mesh.positions.subarray(u,u+3));
      }
    });
    assert.equal(outside.size, selection.length - before);
  });
}
