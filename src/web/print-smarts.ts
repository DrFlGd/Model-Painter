// What helps the model print, put into the page: the Model tab's rotating,
// mirrors and printer (orient-tools.ts), the Print Review tab (print-tab.ts), the
// Filaments buttons (filaments-view.ts, palette-view.ts), plates
// (plate-view.ts) and Open in slicer (slicer.ts). main.ts hands it the model
// and paint as closures and calls the hooks it returns.

import './print-smarts.css';
import type { Stage } from './stage.ts';
import type { PaintView } from './paint-view.ts';
import type { CutPieceOut } from './texture-jobs.ts';
import { VIEW_TOOLS_TABS } from './shell.ts';
import { h } from './prepare-image.ts';
import { desktop, pickFile } from './desktop.ts';
import { diskSource, givenSource, inputFiles, modelsAmong } from './files.ts';
import { OrientTools } from './orient-tools.ts';
import { PrintTab } from './print-tab.ts';
import { openFilaments, type FilamentsTab } from './filaments-view.ts';
import { suggestPalette } from './palette-view.ts';
import { openPlate } from './plate-view.ts';
import { explain, openInSlicer } from './slicer.ts';
import { bed } from './printer.ts';
import { printPose } from '../core/cut.ts';
import { join } from '../core/zip-write.ts';
import { importModel, modelExtensions } from '../core/import/index.ts';
import type { PlateItem } from '../core/plate.ts';
import type { Axis, M3 } from '../core/orient.ts';
import type { IndexedMesh } from '../core/mesh.ts';
import type { FileSource, ImportedModel } from '../core/model.ts';
import type { Picture } from '../core/texpaint.ts';
import type { RGB } from '../core/colour.ts';

export interface SmartsHost {
  stage: Stage;
  /** the model shown, at print size, standing on the plate */
  mesh(): IndexedMesh | null;
  name(): string;
  pictures(): (Picture | null)[];
  paint(): PaintView | null;
  palette(): RGB[];
  names(): string[];
  nameOf(i: number): string;
  /** a new palette and the paint's colours moved by `map[old] = new` (null: as they are), in one undo step */
  usePalette(colours: RGB[], names: string[], map: number[] | null): void;
  /** new paint on the model, in one undo step */
  applyPaint(faceMaterial: Uint8Array, codes: Map<number, string>, what: string): void;
  turnBy(R: M3, what: string): void;
  mirror(axis: Axis): void;
  /** the cut pieces, when cut */
  pieces(): CutPieceOut[] | null;
  /** millimetres per unit of a model opened for a plate */
  scaleOf(model: ImportedModel): number;
  /** the painted 3MF of the model shown, as the Save panel writes it */
  model3mf(name: string): Promise<Uint8Array[]>;
  save(file: string, parts: Uint8Array[]): Promise<boolean>;
  setTab(name: string): void;
  /** opens the fold a control is in */
  openSection(el: Element | null): void;
  status(text: string): void;
  progress(text: string | null, fraction?: number): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A model opened for a plate, at print size, with the paint it came with. */
function itemOf(model: ImportedModel, scale: number): PlateItem {
  const P = model.mesh.positions, out = new Float32Array(P.length);
  for (let i = 0; i < P.length; i++) out[i] = P[i] * scale;
  const n = model.mesh.triangles.length / 3;
  const p = model.paint;
  return {
    name: model.name, mesh: { positions: out, triangles: model.mesh.triangles },
    faceMaterial: p ? p.faceMaterial : new Uint8Array(n), codes: p ? p.codes : null,
    palette: p?.palette.length ? p.palette : [[236, 236, 232]], names: p?.names ?? [],
  };
}

export function installPrintSmarts(host: SmartsHost) {
  const painted = () => {
    const mesh = host.mesh();
    if (!mesh) return null;
    const p = host.paint();
    return p ? { mesh, faceMaterial: p.faceMaterial, codes: p.codes } : { mesh, faceMaterial: new Uint8Array(mesh.triangles.length / 3), codes: new Map<number, string>() };
  };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); host.status(`Copied ${what}.`); } catch { host.status(`${what[0].toUpperCase()}${what.slice(1)} couldn't be copied: select the text and copy it.`); }
  };
  /** the pieces as they print: laid flat, with their paint */
  const flatPieces = (): PlateItem[] => (host.pieces() ?? []).map((p) => {
    const mesh = { positions: printPose({ mesh: p.model.mesh, kind: p.kind, faces: p.faces, axis: p.axis }), triangles: p.model.mesh.triangles };
    const n = mesh.triangles.length / 3;
    return { name: p.name, mesh, faceMaterial: p.model.paint?.colour ?? new Uint8Array(n), codes: p.model.paint?.codes ?? null, palette: host.palette(), names: host.names() };
  });

  // ---------- the Model tab ----------
  const orient = new OrientTools({
    stage: host.stage,
    mesh: host.mesh,
    weights: () => {
      const p = host.paint();
      if (!p || !p.painted) return null;
      const w = new Float32Array(p.count);
      for (let f = 0; f < p.count; f++) w[f] = p.faceMaterial[f] !== 0 || p.codes.has(f) ? 4 : 1;
      return w;
    },
    turnBy: host.turnBy,
    mirror: host.mirror,
    status: host.status,
    pieceSizes: () => {
      const pieces = flatPieces();
      if (!pieces.length) return null;
      return pieces.map((p) => {
        const P = p.mesh.positions;
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
        return { name: p.name, size: hi.map((v, d) => v - lo[d]) };
      });
    },
  });
  // Rotate's and Mirror's menus over the view, and Least support and Lay flat on that bar
  $('orient-slot').replaceWith(orient.element);
  $('mirror-slot').replaceWith(orient.mirrorElement);
  $('which-way-slot').replaceWith(...orient.whichWayUp);

  // ---------- plates and the slicer ----------
  const plate = () => openPlate({
    bed,
    current: () => {
      const p = painted();
      if (!p) return null;
      return { name: host.name(), mesh: { positions: p.mesh.positions.slice(), triangles: p.mesh.triangles }, faceMaterial: p.faceMaterial.slice(), codes: new Map(p.codes), palette: host.palette().slice(), names: host.names().slice() };
    },
    pieces: flatPieces,
    pick: pickForPlate,
    name: host.name,
    save: async (file, bytes) => ((await host.save(file, [bytes])) ? file : null),
    openInSlicer: (file, make) => openInSlicer(file, make),
    status: host.status,
  });
  async function pickForPlate(): Promise<PlateItem[]> {
    let sources: FileSource[] = [];
    if (desktop) {
      const path = await pickFile('Add a model to the plate', [{ name: 'Models', extensions: modelExtensions().map((e) => e.slice(1)) }]);
      if (path) sources = [await diskSource(path)];
    } else {
      const files = await new Promise<ReturnType<typeof inputFiles>>((resolve) => {
        const input = h('input', { type: 'file', multiple: true, accept: modelExtensions().join(',') });
        input.onchange = () => resolve(inputFiles(input));
        input.addEventListener('cancel', () => resolve([]));
        input.click();
      });
      sources = await Promise.all(modelsAmong(files).map((m) => givenSource(m, files)));
    }
    const out: PlateItem[] = [];
    for (const s of sources) {
      host.progress(`Opening ${s.name}…`, 0.3);
      try {
        const m = await importModel(s);
        out.push(itemOf(m, host.scaleOf(m)));
      } finally { host.progress(null); }
    }
    return out;
  }

  const slicerBtn = h('button', {
    type: 'button', class: 'export-btn', id: 'export-slicer',
    title: desktop ? 'The painted 3MF opened in Bambu Studio, OrcaSlicer or PrusaSlicer' : 'Only the desktop app can start a slicer',
    onclick: async () => {
      if (!desktop) { explain(); return; }
      if (!host.mesh()) return;
      const name = host.name();
      try {
        const where = await openInSlicer(`${name}.3mf`, async () => join(await host.model3mf(name)));
        if (where) host.status(`Opened ${where} in the slicer.`);
      } catch (e) { host.status(`It couldn't be opened in the slicer: ${e instanceof Error ? e.message : String(e)}`); }
    },
  }, 'Open in slicer', h('small', null, desktop ? 'The painted 3MF straight into Bambu Studio, OrcaSlicer or PrusaSlicer' : 'In the desktop app; here, save the painted 3MF and open it there'));
  $('export-3mf').closest('.export')!.append(slicerBtn);

  // ---------- the Print tab ----------
  const print = new PrintTab({
    stage: host.stage,
    painted,
    baked: () => {
      const p = host.paint(), mesh = host.mesh();
      if (!mesh) return null;
      return p ? p.baked() : { mesh, faceMaterial: new Uint8Array(mesh.triangles.length / 3) };
    },
    palette: host.palette,
    nameOf: host.nameOf,
    applyPaint: host.applyPaint,
    merge: (from, into) => {
      const map = host.palette().map((_, i) => (i === from ? into : i));
      host.usePalette(host.palette(), host.names(), map);
      host.status(`What was colour ${from + 1} is colour ${into + 1} now. Undo brings it back.`);
    },
    status: host.status,
    progress: host.progress,
    hollow: () => {
      host.setTab('repair');
      const wall = $<HTMLInputElement>('finish-hollow-wall');
      host.openSection(wall);
      $('repair-hollow-run').scrollIntoView({ block: 'nearest' });
      wall.focus();
      host.status('Set the walls and drain holes, then Hollow it out: the inside of the edited model comes out hollow.');
    },
    openPlate: plate,
    copy: (text, what) => void copy(text, what),
  });
  // the printer leads Print Review (its bed and nozzle matter for the checks, cuts and plates), the wall thickness and the look after
  $('tab-print').prepend(orient.printerElement, print.element);

  // ---------- the Filaments panel ----------
  const filamentsHost = {
    palette: host.palette,
    names: () => host.palette().map((_, i) => host.names()[i] ?? ''),
    used: () => { const p = host.paint(); return p && p.painted ? p.materialsUsed() : null; },
    setPalette: (colours: RGB[], names: string[]) => host.usePalette(colours, names, null),
    status: host.status,
    save: (name: string, data: Uint8Array) => host.save(name, [data]),
  };
  const open = (t: FilamentsTab) => () => void openFilaments(filamentsHost, t);
  let previewing = false;
  const suggest = () => void suggestPalette({
    palette: host.palette,
    names: () => host.palette().map((_, i) => host.names()[i] ?? ''),
    areas: () => { const p = host.paint(); return p && p.painted ? p.colourAreas(host.palette().length) : null; },
    pictures: host.pictures,
    preview: (colours) => {
      const p = host.paint();
      if (!p) return;
      if (colours) { previewing = true; p.setPalette(colours, host.names()); } else if (previewing) { previewing = false; p.setPalette(host.palette(), host.names()); }
      host.stage.render();
    },
    apply: (colours, names, map) => host.usePalette(colours, names, map),
    status: host.status,
  });
  $('filaments').after(h('div', { class: 'row filament-tools', id: 'filament-tools' },
    h('button', { type: 'button', id: 'fil-open', title: 'The filaments you have: typed in, from the catalogue, or read from Bambu Studio and OrcaSlicer', onclick: open('mine') }, 'My filaments…'),
    h('button', { type: 'button', id: 'fil-open-match', title: 'Each palette colour snapped to its nearest filament, its name going into the 3MF', onclick: open('match') }, 'Match…'),
    h('button', { type: 'button', id: 'fil-open-shop', title: 'Filaments to buy for colours none of yours comes close to', onclick: open('shop') }, 'Shopping list…'),
    h('button', { type: 'button', id: 'pal-open', title: 'Palettes of 4 to 8 filaments for this model, shown on it before you choose', onclick: suggest }, 'Suggest a palette…')));

  return {
    orient, print,
    /** the model moved, turned or changed size */
    moved(): void { orient.moved(); print.changed(); },
    /** a tab is shown */
    setTab(name: string): void {
      // the bed shows where the printer is set (Model and Print Review); the rings wherever the bar over the view is
      orient.setActive(name === 'model' || name === 'print', VIEW_TOOLS_TABS.includes(name));
      if (name === 'print') print.refresh(); else print.clear();
    },
    openPlate: plate,
  };
}

export type PrintSmarts = ReturnType<typeof installPrintSmarts>;
