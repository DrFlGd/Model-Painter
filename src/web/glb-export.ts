// Save › Coloured GLB: the painted model for Blender and other 3D apps
// (core/glb.ts), with the paint as vertex colours on triangles of their own,
// or baked into a texture on the model's own triangles.

import { colouredGlb, texturedGlb } from '../core/glb.ts';
import type { PaintModel } from '../core/paint-model.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { RGB } from '../core/colour.ts';

export interface GlbHost {
  paint(): PaintModel | null;
  mesh(): IndexedMesh | null;
  palette(): RGB[];
  names(): string[];
  exportName(): string;
  save(name: string, parts: Uint8Array[]): Promise<boolean>;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
  info(text: string): void;
}

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function installGlbExport(button: HTMLButtonElement, texture: HTMLInputElement, host: GlbHost): void {
  const KEY = 'model-painter-glb-texture';
  try { texture.checked = localStorage.getItem(KEY) === '1'; } catch { /* the default */ }
  texture.addEventListener('change', () => { try { localStorage.setItem(KEY, texture.checked ? '1' : '0'); } catch { /* not kept */ } });
  button.addEventListener('click', async () => {
    const mesh = host.mesh();
    if (!mesh) return;
    const paint = host.paint(), palette = host.palette(), name = host.exportName();
    const faces = mesh.triangles.length / 3;
    host.progress(texture.checked ? 'Baking the paint into a texture…' : 'Writing the coloured GLB…', 0.3);
    await frame();
    try {
      let bytes: Uint8Array, said: string;
      if (texture.checked) {
        const out = await texturedGlb({
          name, mesh, faceMaterial: paint?.faceMaterial ?? new Uint8Array(faces), code: (f) => paint?.codes.get(f),
          palette, names: host.names(),
        });
        bytes = out.glb;
        said = `${faces.toLocaleString()} triangles with the paint in a ${out.size} × ${out.size} texture (each triangle its own place in it, so it is for looking at, not for painting further).`;
      } else {
        const baked = paint ? paint.baked() : { mesh, faceMaterial: new Uint8Array(faces) };
        bytes = colouredGlb({ name, mesh: baked.mesh, faceMaterial: baked.faceMaterial, palette, names: host.names() });
        said = `${(baked.mesh.triangles.length / 3).toLocaleString()} triangles, each one colour as vertex colours and a material per filament.`;
      }
      host.progress(null);
      if (await host.save(`${name}.glb`, [bytes])) host.info(`${name}.glb: ${said} In metres, Y up, as glTF has it.`);
    } catch (e) {
      host.status(`The GLB couldn't be written: ${e instanceof Error ? e.message : String(e)}`);
    } finally { host.progress(null); }
  });
}
