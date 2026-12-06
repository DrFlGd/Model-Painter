// Model Workshop's page: open a model in any of the formats it reads, with
// its textures; size and turn it for printing; make it watertight (with a
// flat bottom or a base) keeping its paint; cut it into pieces with joints
// (cut-tab.ts); paint it from its textures (Prepare texture) or by hand
// (brush, fill, corners, and text, picture, icon and emoji stamps kept as
// stamps until baked: stamp-tool.ts, stamps-panel.ts; Measure); save
// a painted 3MF, a 3MF split by colour, or an STL, of the whole model or of
// each piece. The same page runs in a browser and in the desktop app.

import * as THREE from 'three';
import { Stage, VIEWS, type ViewName } from './stage.ts';
import { PaintView } from './paint-view.ts';
import { Picker } from './pick.ts';
import { TexturedView, type MaterialLook } from './textured.ts';
import { TextureJobs, Cancelled, type FinishOutput } from './texture-jobs.ts';
import { CutTab, type CutAsMade, type CutPlanesState, type CutSource, type PieceFormat } from './cut-tab.ts';
import { colourChips, defaultMix, mixSourceText, prepareTexture, planNames, planPalette, spoolList, type MixPlan, type TexturePlan } from './prepare-texture.ts';
import { planTexture, withEntries } from './texture-plan.ts';
import { mixRecipes } from './mix-recipes.ts';
import { DEFAULT_MIXES, MIN_MIXES } from '../core/mixing/palette.ts';
import { materialFaces, mergedFaces, mergePaint, PaintMergeError } from '../core/paint-merge.ts';
import { prepareImage, tracedPreview, dialog, h, hex, type ImageSettings } from './prepare-image.ts';
import { joinPieces, normalOfTurn } from '../core/cut-parts.ts';
import { absolutePoint, boxOf } from '../core/recipe.ts';
import { JOINT_DEFAULTS, type CutSettings } from '../core/cut.ts';
import { registerThreeImporters } from './import-three.ts';
import { browserDecoder } from './decode.ts';
import { droppedFiles, givenSource, inputFiles, modelsAmong, diskSource, type GivenFile } from './files.ts';
import { desktop, onDrop, pickFile, readFile, saveFile, startupFile, listFiles, pathKind } from './desktop.ts';
import { importModel, modelExtensions } from '../core/import/index.ts';
import { decodePicture, setBrowserDecoder } from '../core/images/index.ts';
import { baseName, carried, isPicture, PICTURE_EXTENSIONS, stem, type FileSource, type ImportedModel, type TextureRef } from '../core/model.ts';
import { DEFAULT_SETTINGS, MANY_LEAVES, type ColourSource, type PaintInput, type PaintResult, type Picture, type TextureSettings } from '../core/texpaint.ts';
import { MAX_COLOURS, MAX_PAINT, PaintModel, type FaceState } from '../core/paint-model.ts';
import { untouched } from '../core/working.ts';
import { isPosed } from '../core/pose/rig.ts';
import { isMixPalette, mixing3mf, painted3mf, parts3mf, stl, type MixLayer } from '../core/export.ts';
import { DEFAULT_SPOOLS, MAX_MIXES, parseRecipeId } from '../core/mixing/recipes.ts';
import { filamentName } from '../core/colour-name.ts';
import { join } from '../core/zip-write.ts';
import { insidePolygon, type FillMode, type FillRule } from '../core/paint-fill.ts';
import { FINISH_DEFAULTS, type FinishSettings, type RepairOp } from '../core/finish.ts';
import { repairDone } from '../core/repairs.ts';
import { openEdges, type IndexedMesh } from '../core/mesh.ts';
import type { StampView } from '../core/paint-model.ts';
import { oklab, type RGB } from '../core/colour.ts';
import type { TextStampSettings } from '../core/text-stamp.ts';
import { parseSvg } from '../vendor/svg.ts';
import { bounds as contourBounds, type Contour } from '../vendor/contour.ts';
import { downscale, type Raster } from '../vendor/trace.ts';
import { isProjectName, readProject, writeProject, PROJECT_EXTENSION, PROJECT_VERSION, type Project, type ProjectModel } from '../core/project.ts';
import { projectFiles, projectFromFiles } from '../core/project.ts';
import { VariantsPanel } from './variants-view.ts';
import { stepLabel, type CleanOp } from '../core/clean/steps.ts';
import { Timeline, checkSavedSteps, stepsFromFacts, SAVED_STEPS, type SavedStep } from '../core/history.ts';
import type { SourceState } from '../core/working.ts';
import type { ProjectMeta, ProjectVersion } from '../core/library.ts';
import { Library } from './library-view.ts';
import { StampTool, type StampDraft } from './stamp-tool.ts';
import { renderStampsPanel } from './stamps-panel.ts';
import { MeasureTool, type MeasureMode } from './measure-tool.ts';
import { LayFlatTool } from './lay-flat-tool.ts';
import { Section } from './section.ts';
import { TriangleIndex } from '../core/bvh.ts';
import { faceAdjacency } from '../core/paint-fill.ts';
import { carryStamps, mirrorStamps, readStamp, type StampKind, type StampLayer as RecordLayer, type StampRecord } from '../core/stamps.ts';
import { PartHandles, HANDLE_HINTS } from './part-handles.ts';
import { freshSession, homePositions, projectOf, sessionFromProject, SourceControl, type SourceSession } from './source.ts';
import { PoseTab } from './pose-tab.ts';
import { CleanTab, stepIcon } from './clean-tab.ts';
import { SelectTool } from './select-tool.ts';
import { ReliefTab, type ReliefState } from './relief-tab.ts';
import type { FinishedModel } from '../core/finish-map.ts';
import type { FacePaint } from '../core/clean/paint.ts';
import { readInputs, writeInputs, type InputValues } from './inputs.ts';
import { PaintTools } from './tools/paint-tools.ts';
import { DabQueue } from './stroke.ts';
import { HistoryPanel, paintStepIcon, type HistoryRow } from './history-view.ts';
import { installGlbExport } from './glb-export.ts';
import { RecipePanel } from './recipes.ts';
import { LookPanel } from './look.ts';
import { showFormats } from './formats.ts';
import { installPrintSmarts, type PrintSmarts } from './print-smarts.ts';
import { mirror as mirrorOf, multiply, type Axis, type M3 } from '../core/orient.ts';
import { mirrorModel } from '../core/mirror.ts';
import { PhotoTool } from './photo-tool.ts';
import { openGenerate } from './ai-generate.ts';
import { changedFaces } from '../core/photo/paint.ts';
import type { PictureKind } from '../core/ai/images.ts';
import { foldSections, openSection, setupPanels, setupViewTools, tabList, arrowKeys, VIEW_TOOLS_TABS } from './shell.ts';
import { icon, isIcon, type IconName } from './icons.ts';
import { DisplaceView } from './displace-view.ts';
import { applyBar } from './apply-bar.ts';
import { setupWorkbench } from './workbench.ts';
import { StatsLine } from './statusbar.ts';
import type { Rail } from './rail.ts';
import { AxisGizmo } from './axes.ts';
import { ViewCube } from './view-cube.ts';
import { DisplayAids } from './display-aids.ts';
import { SideBySide } from './side-by-side.ts';
import { ScenePanel } from './scene-panel.ts';
import type { BadgeGo, SceneFacts } from './scene-badges.ts';
import { bed, onPrinter } from './printer.ts';
import { installPreferences, showPreferences, startPreferences, toggleDarkTheme, toggleOrthographic } from './preferences.ts';
import { formatLength, lengthNumber, lengthUnit, sizeLengths } from './units.ts';
import { mouseHint } from './mouse-presets.ts';
import { notify, notifyFailure, setNoticeHost } from './notices.ts';
import { setupLengthBoxes } from './length-boxes.ts';
import { onRightClick, openContextMenu } from './context-menu.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string) => Number($<HTMLInputElement>(id).value);

registerThreeImporters();
// number boxes of lengths show and take the unit chosen in Preferences (length-boxes.ts)
setupLengthBoxes();
setBrowserDecoder(browserDecoder);
// every section of the tabs a fold (shell.ts), before anything keeps hold of the sections
foldSections($('panel'));

// ---------- theme, and the other preferences (preferences.ts) ----------
// dark unless light (or the system's theme) was chosen in Preferences or with View → Dark theme
startPreferences((dark) => stage?.setTheme(dark));
$('theme').onclick = () => toggleDarkTheme();

const stage = new Stage($('stage'));
const jobs = new TextureJobs();
const view = stage.renderer.domElement;
// Original pressed under the view shows the model as opened to compare, and nothing changes it: a click that would
// paint or pick on the model goes back to Edited first (and does nothing else)
view.addEventListener('pointerdown', (e) => {
  if (!latched || e.button !== 0 || moving()) return;
  if (tab !== 'paint' && !view.classList.contains('picking-faces')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  backToEdited();
}, { capture: true });
// Paint from photos and Generate a picture (photo-tool.ts, ai-generate.ts), on the Textures tab
const photoTool = new PhotoTool({
  stage, jobs,
  mesh: () => loaded?.model.mesh ?? null,
  modelKey: () => {
    if (!loaded) return '';
    // the model's own vertices (a few of them), so posing or cleaning it counts as a change too
    const P = loaded.model.mesh.positions, step = Math.max(3, Math.floor(P.length / 48 / 3) * 3);
    let sum = 0;
    for (let i = 0; i < P.length; i += step) sum += P[i] * (1 + (i % 7));
    return `${loaded.id}:${loaded.version}:${loaded.model.mesh.triangles.length}:${sum.toFixed(3)}`;
  },
  palette: () => palette,
  painted: () => !!paint && (paint.codes.size > 0 || paint.faceMaterial.some((m) => m !== 0)),
  apply: (r, colours) => {
    ensurePaint();
    const p = paint!;
    p.snapshot('Paint from photos');
    const n = p.writeFaces(changedFaces(p, r));
    // the photos' colours added to the palette come off again with the paint on undo
    const same = colours.length === palette.length && colours.every((c, i) => c.every((v, d) => v === palette[i][d]));
    if (!same) {
      palette = colours.map((c) => [c[0], c[1], c[2]] as RGB);
      names = palette.map((_, i) => names[i] ?? '');
      p.usePalette(palette, names, true);
      edited();
    }
    setLook('painted');
    renderPalette();
    updatePaintInfo();
    updateHistory();
    stage.render();
    return n;
  },
  status: (t) => status(t),
  progress: (t, f, stop) => progress(t, f, stop),
  decode: (name, bytes) => jobs.decode(name, bytes),
  generate: () => openGenerateDialog('front'),
});
function openGenerateDialog(kind: PictureKind) {
  void openGenerate({
    materials: () => loaded ? loaded.model.materials.map((m, i) => ({ index: i, name: m.name })) : [],
    hasUvs: () => !!loaded?.model.uvs,
    useAsTexture: async (i, name, bytes) => {
      choosingFor = i;
      await textureFromBytes(name, bytes);
      setTab('textures');
      updateButtons();
      if (canEditMaterial(i)) void editMaterial(i);
    },
    projectAsPhoto: async (name, bytes) => {
      setTab('textures');
      photoTool.show();
      await photoTool.addBytes(name, bytes);
    },
    status,
  }, kind);
}
// the paint's drawn triangles catch up once a frame, however many dabs came in it
PaintView.deferSync = true;
stage.beforeDraw = () => PaintView.flushAll();
// History on the right: every step done, in order, each with its icon (history-view.ts; the steps: historyRows)
const historyPanel = new HistoryPanel($('history'), $('history-info'), {
  rows: () => historyRows(),
  info: () => historyInfo(),
  // the paint shown only for the picture, which is drawn before the first wait in it: `look` is never changed, so a
  // look chosen (or a Remesh preview discarded) while the picture is read is not undone when it comes back
  picture: () => {
    const flip = !!paint && !!loaded && look !== 'painted' && !comparing && !modelHidden;
    if (flip) { paint!.object.visible = true; loaded!.textured.object.visible = false; }
    const pending = stage.thumbnail(96);
    if (flip) { paint!.object.visible = false; loaded!.textured.object.visible = true; stage.render(); }
    return pending;
  },
  thumbTarget: () => {
    const s = timeline.lastDone();
    if (s?.kind !== 'paint' || s.paint !== paint || !paint || paint.historyHead !== s.id) return null;
    const info = paint.stepInfo(s.id!);
    if (!info || info.thumb) return null;
    const p = paint, id = s.id!;
    return { key: `${s.n}`, set: (url) => p.setThumb(url, id) };
  },
  busy: () => !!stroke,
});
// the realistic preview and the too-thin view mode (look.ts)
const lookPanel = new LookPanel($('look-panel'), $<HTMLButtonElement>('view-look'), {
  stage, paint: () => paint, palette: () => palette, showingPaint: () => look === 'painted' && !!paint,
});
// recipes: record what is done, do it again to other models (recipes.ts); made at the start below
let recipePanel: RecipePanel | null = null;

// ---------- status and progress ----------
function status(text: string) { $('status').textContent = text; }
let stopping: (() => void) | null = null;
function progress(text: string | null, fraction?: number, stop?: () => void) {
  const box = $('progress');
  box.classList.toggle('hidden', text === null);
  if (text === null) { stopping = null; return; }
  $('progress-text').textContent = text;
  $('progress-bar').style.width = `${Math.round((fraction ?? 0) * 100)}%`;
  if (stop !== undefined) stopping = stop;
  $('progress-stop').classList.toggle('hidden', !stopping);
}
$('progress-stop').onclick = () => stopping?.();
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// notices over the view (notices.ts) write the status bar too, and their "Go to" changes workspace
setNoticeHost({ status, go: (t) => setTab(t) });
/**
 * Undo for a result's notice: takes back the step the job just kept (once
 * the job is done, whichever way it was kept), if it is still the last one.
 */
/** Undo for a notice about paint: one History now, so the same as any step's */
function undoPaintNext(): () => void { return undoNext(); }
function undoNext(): () => void {
  let step: unknown;
  queueMicrotask(() => { step = timeline.lastDone(); });
  return () => {
    if (step && timeline.lastDone() === step) undoAny();
    else status('That is not the last step any more: undo it from History.');
  };
}

// ---------- the open model ----------
type Use = 'texture' | 'colour' | 'vertex' | 'none';
interface Loaded {
  /** this model, among those opened or made (the original and its watertight model are two) */
  id: number;
  /** changes to its size or turn: the solid cut from it is made again after one */
  version: number;
  model: ImportedModel;
  /** the vertices as they came */
  original: Float32Array;
  /** 3 × 3, row-major: the quarter turns made */
  turn: number[];
  /** millimetres per unit of the file */
  scale: number;
  pictures: (Picture | null)[];
  use: Use[];
  textured: TexturedView;
  /** how far it is from a closed solid, once the Finish tab has looked */
  check?: { open: number; overused: number };
  /** what the Pose and Clean tabs made it from (the model as imported, the pose, the clean-up), once either is used */
  source?: SourceSession;
}
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const UNIT_MM: Record<ImportedModel['units'], number> = { mm: 1, cm: 10, m: 1000, in: 25.4, unknown: 1 };
const DEFAULT_PALETTE: RGB[] = [[236, 236, 232], [32, 32, 34], [200, 44, 44], [40, 92, 196], [246, 190, 40], [56, 150, 72], [240, 120, 30], [130, 70, 160]];
const SPARE: RGB[] = [[236, 236, 232], [32, 32, 34], [200, 44, 44], [40, 92, 196], [246, 190, 40], [56, 150, 72], [240, 120, 30], [130, 70, 160], [120, 200, 220], [230, 140, 180], [120, 80, 50], [150, 150, 150], [250, 230, 160], [20, 60, 40], [90, 20, 30], [60, 60, 120]];

let loaded: Loaded | null = null;
/** History: every step done to the work, in order (see HistoryStep, below) */
const timeline = new Timeline<HistoryStep>();
/** the steps a project kept from before it was opened, or too far back to undo: listed by name */
let savedSteps: (SavedStep & { ops?: CleanOp[] })[] = [];
let stepSerial = 0;
/** whether Edited was lit when the bar under the view was last drawn */
let litShown = false;
let paint: PaintView | null = null;
let picker: Picker | null = null;
let palette: RGB[] = DEFAULT_PALETTE.slice(0, 4);
/** each colour's name ('' for one named from its colour), beside the palette */
let names: string[] = [];
/** colour i's name, as shown and written into a 3MF */
const nameOf = (i: number) => filamentName(palette[i] ?? [128, 128, 128], names[i]);
let active = 1;
let look: 'original' | 'painted' = 'original';
let tab = 'model';
/** the Paint tab's tool in use ('extra': one of tools/paint-tools.ts's) */
type Tool = 'brush' | 'bucket' | 'corners' | 'text' | 'image' | 'pick' | 'extra' | 'measure';
let tool: Tool = 'brush';
let plan: TexturePlan | null = null;
let lastPaint: PaintResult | null = null;
let models = 0;
/** changes to any model's paint, so pieces cut before one show as out of date */
let paintEdits = 0;
/** turning, mirrors, the printer, the Print tab, filaments and plates (print-smarts.ts), once the page is set up */
let smarts: PrintSmarts | null = null;
/** Resize, Rotate, Flip and Mirror over the view (shell.ts), once the page is set up */
let viewTools: ReturnType<typeof setupViewTools> | null = null;
/** The tool rail (rail.ts), once the page is set up */
let rail: Rail | null = null;
/** The model's numbers in the status bar (statusbar.ts) */
const stats = new StatsLine($('model-stats'));
function renderStats() {
  const m = loaded?.model;
  stats.show(m ? { positions: m.mesh.positions, triangles: m.mesh.triangles, materials: m.materials.length, faceGroup: m.faceGroup } : null, loaded ? `${loaded.id}:${loaded.version}:${loaded.turn.join()}:${loaded.scale}` : null);
}

/** Wireframe and Overhangs under the view, and the Scene tab on the right, once the page is set up */
let aids: DisplayAids | null = null;
let sideBySide: SideBySide | null = null;
/** Section under the view and Measure by the view's buttons (section.ts, measure-tool.ts), once the page is set up */
let section: Section | null = null;
let measurer: MeasureTool | null = null;
/** Lay flat on Model's rail (lay-flat-tool.ts), once the page is set up */
let layFlat: LayFlatTool | null = null;
/** handles on the parts selected in Scene (part-handles.ts), once the page is set up */
let handles: PartHandles | null = null;
/** counts every time the model shown is placed again (moved, resized, posed): what was worked out on its vertices is stale */
let placed = 0;
/** Measure's triangle index and neighbours of the model shown, when the paint has none of its own */
let measureIndex: { mesh: IndexedMesh; index: TriangleIndex; placed: number } | null = null;
let measureAdjacency: { mesh: IndexedMesh; adjacency: Int32Array } | null = null;
let scenePanel: ScenePanel | null = null;
/** Variants in the Scene tab: named states of the work kept with the project (variants-view.ts), once the page is set up */
let variants: VariantsPanel | null = null;
/** the model (id and version) the last Thin walls check on Print Review was run on */
let wallsAt = '';

/** the size and parts of the model shown, kept until it changes (counted once, not on every redraw of the panel) */
let measured: { key: string; size: [number, number, number]; parts: number } | null = null;
/** What the Scene tab's Model section says of the model shown (scene-badges.ts). */
function sceneFacts(): SceneFacts | null {
  if (!loaded) return null;
  const m = loaded.model, P = m.mesh.positions;
  const key = `${loaded.id}:${loaded.version}:${P.length}:${m.mesh.triangles.length}`;
  if (measured?.key !== key) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { const v = P[i + d]; if (v < lo[d]) lo[d] = v; if (v > hi[d]) hi[d] = v; }
    const parts = new Set<number>();
    for (let f = 0; f < m.faceGroup.length; f++) parts.add(m.faceGroup[f]);
    measured = { key, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], parts: Math.max(1, parts.size) };
  }
  // how far it is from a closed solid, looked at once (as the Repair tab does)
  loaded.check ??= openEdges(m.mesh);
  const w = smarts?.print.walls;
  return {
    size: measured.size,
    triangles: m.mesh.triangles.length / 3, materials: m.materials.length, parts: measured.parts,
    closed: loaded.check, edited: shown === 'finished', bed: bed(),
    walls: w && w.mesh === m.mesh && wallsAt === `${loaded.id}:${loaded.version}` ? { red: w.red, amber: w.amber, nozzle: w.nozzle } : null,
  };
}

/** A badge pressed: to where its finding is fixed. */
function goFix(where: BadgeGo) {
  if ($('app').classList.contains('left-collapsed')) $('panel-collapse').click();
  const at = where === 'watertight' ? $('finish-run') : where === 'walls' ? document.getElementById('check-walls') : null;
  setTab(where === 'watertight' ? 'repair' : where === 'walls' ? 'print' : 'cut');
  if (at) { openSection(at); at.scrollIntoView({ block: 'center' }); at.focus(); }
}

$('model-kinds').textContent = [...new Set(modelExtensions().map((e) => e.slice(1).toUpperCase()))].join(', ');
$<HTMLInputElement>('model-file').accept = modelExtensions().concat(PICTURE_EXTENSIONS, ['.mtl', '.bin', PROJECT_EXTENSION]).join(',');

/** How the model is shown when not painted: in its textures, bare, or in its vertex colours (the bar under the view). */
let surface: 'textured' | 'untextured' | 'vertex' = 'textured';
function looks(l: Loaded): MaterialLook[] {
  if (surface === 'untextured') return l.model.materials.map(() => ({ picture: null, colour: [205, 205, 205], vertex: false }));
  if (surface === 'vertex' && l.model.vertexColours) return l.model.materials.map(() => ({ picture: null, colour: null, vertex: true }));
  return l.model.materials.map((m, i) => ({
    picture: l.use[i] === 'texture' ? l.pictures[i] : null,
    colour: l.use[i] === 'texture' ? m.tint ?? null : l.use[i] === 'colour' ? m.colour ?? null : l.use[i] === 'none' ? [205, 205, 205] : null,
    vertex: l.use[i] === 'vertex',
  }));
}

function sourceOf(l: Loaded, i: number): ColourSource {
  const m = l.model.materials[i];
  switch (l.use[i]) {
    case 'texture': return l.pictures[i] ? { kind: 'texture', picture: l.pictures[i]!, tint: m.tint } : { kind: 'none' };
    case 'colour': return { kind: 'colour', rgb: m.colour ?? [255, 255, 255] };
    case 'vertex': return { kind: 'vertex' };
    default: return { kind: 'none' };
  }
}

/** Tells the texture worker about the model as it is now. */
function modelChanged() {
  if (!loaded) return;
  const l = loaded;
  const input: PaintInput = {
    mesh: l.model.mesh, uvs: l.model.uvs, faceMaterial: l.model.faceMaterial, vertexColours: l.model.vertexColours,
    sources: new Map(l.model.materials.map((_, i) => [i, sourceOf(l, i)])),
  };
  jobs.setModel(input);
  planJobs.setModel(input);
}

const anyPaintSource = () => !!loaded && loaded.use.some((u, i) => u !== 'none' && (u !== 'texture' || !!loaded!.pictures[i]));

/** Puts away the model open and the one made watertight from it, before another opens. */
function closeModel(keepHistory = false) {
  compare(false);
  // its History goes with it (a variant opened keeps it: opening it is a step itself), and the model as opened
  if (!keepHistory) { timeline.clear(); heldWork.clear(); savedSteps = []; dropOpened(); openedModel = null; }
  dropOther();
  if (loaded) dropSlot({ loaded, paint, picker, look, palette, names });
  paint = null; picker = null;
  loaded = null;
  shown = 'original'; finishInfo = null; changes = 0; finishedWork = 0;
  plan = null; lastPaint = null;
  // a new model is planned for afresh, and painted on its own
  opened++; planKey = ''; materialPlans = new Map(); mixUsed = null;
  dropPlanRun();
  $('tex-custom-result').textContent = '';
  dropRelief();
  sweep();
  reliefTab?.reset();
  // Section and Measure start afresh for the next model
  section?.reset();
  measurer?.reset();
  measureIndex = null;
  measureAdjacency = null;
}

/** A model's textures, read (at most MAX_TEXTURE across); a material whose texture can't be read says why. */
async function readPictures(model: ImportedModel, at: number, span: number): Promise<(Picture | null)[]> {
  const pictures: (Picture | null)[] = model.materials.map(() => null);
  const withTexture = model.materials.map((m, i) => [m, i] as const).filter(([m]) => m.texture?.bytes);
  let done = 0;
  for (const [m, i] of withTexture) {
    progress(`Reading ${m.texture!.name}…`, at + (span * done++) / withTexture.length);
    try { pictures[i] = await jobs.decode(m.texture!.name, m.texture!.bytes!); } catch (e) { m.note = `${m.texture!.name} couldn't be read: ${errorText(e)}`; }
  }
  return pictures;
}

async function openSource(src: FileSource) {
  if (isProjectName(src.name)) { await openProjectBytes(src.bytes, src.name); return; }
  if (jobs.busy) jobs.cancel();
  progress(`Opening ${src.name}…`, 0.05);
  status(`Opening ${src.name}…`);
  await frame();
  let model: ImportedModel;
  try {
    model = await importModel(src);
  } catch (e) {
    progress(null);
    notifyFailure(`${src.name} couldn't be opened.`, e, { text: 'This file could not be read as a model.' });
    return;
  }
  await openModel(model, src.name);
}

/**
 * Whether the work open may be closed for `what`: it is when nothing changed
 * since it was saved, or autosave keeps it in the library now; else it asks.
 */
async function mayClose(what: string): Promise<boolean> {
  if (!loaded || edits === savedEdits) return true;
  if (autosaveOn) {
    // an autosave under way finishes first (else this one would be skipped, and it would ask for nothing)
    for (let i = 0; saving && i < 600; i++) await new Promise((r) => setTimeout(r, 50));
    await autosave(true);
    if (edits === savedEdits) return true;
  }
  return ask('Close the open model?', `${loaded.model.name} has changes that aren't saved${autosaveOn ? '' : ' (autosave is off)'}. ${what} closes it, and they're lost.`, 'Close it', 'close-unsaved');
}

/** Opens a model read from a file, in place of the one open. */
async function openModel(model: ImportedModel, fileName: string) {
  if (!(await mayClose(`Opening ${fileName}`))) { progress(null); status(`${fileName} not opened: the open model is kept.`); return; }
  // the old model goes, and the one made watertight from it
  closeModel();
  project = { id: null, name: '', description: '', tags: [], named: false, keepLast: false };
  variants?.load(null);
  const use: Use[] = model.materials.map(() => 'none');
  const pictures = await readPictures(model, 0.1, 0.6);
  const l: Loaded = { id: ++models, version: 0, model, original: model.mesh.positions.slice(), turn: IDENTITY.slice(), scale: 1, pictures, use, textured: null as unknown as TexturedView };
  const tinted = (c: RGB | undefined) => !!c && c.some((v) => v < 250);
  const vertexColoured = !!model.vertexColours && model.vertexColours.some((v) => v < 250);
  model.materials.forEach((m, i) => {
    use[i] = pictures[i] ? 'texture' : vertexColoured && !tinted(m.colour) ? 'vertex' : m.colour ? 'colour' : vertexColoured ? 'vertex' : 'none';
  });
  // kept aside as it came, for Original under the view
  keepOpened(model, l.original, pictures, use);
  // the size it prints at
  const sized = defaultScale(model);
  l.scale = sized.scale;
  l.textured = new TexturedView(model, looks(l));
  stage.content.add(l.textured.object);
  loaded = l;
  // paint the file already had
  if (model.paint) {
    // all its colours: a colour-mixing palette holds more than a slicer's 16
    let colours = model.paint.palette.slice(0, MAX_PAINT);
    let most = 0;
    for (const m of model.paint.faceMaterial) most = Math.max(most, m);
    while (colours.length <= most && colours.length < MAX_PAINT) colours.push(SPARE[colours.length] ?? [150, 150, 150]);
    if (!colours.length) colours = DEFAULT_PALETTE.slice(0, 4);
    palette = colours;
    names = colours.map((_, i) => model.paint!.names?.[i] ?? '');
    ensurePaint();
    paint!.restore(model.paint.faceMaterial, model.paint.codes);
    setLook('painted');
  } else {
    palette = DEFAULT_PALETTE.slice(0, 4);
    names = [];
    setLook('original');
  }
  active = Math.min(palette.length - 1, 1);
  applyTransform();
  stage.frame(new THREE.Box3().setFromObject(stage.content));
  $<HTMLInputElement>('export-name').value = model.name || stem(fileName);
  $('export-info').textContent = '';
  $('paint-result').textContent = 'Each triangle is split where the texture\'s colours change across it, as the slicers paint, so the model needs no more triangles.';
  $('empty').classList.add('hidden');
  progress(null);
  // what came in
  const tris = model.mesh.triangles.length / 3;
  const found = model.materials.filter((m) => m.texture?.bytes).length, named = model.materials.filter((m) => m.texture).length;
  $('model-info').textContent = `${model.name}, ${model.format}: ${plural(tris, 'triangle')}, ${plural(model.materials.length, 'material')}`
    + (named ? `, ${found} of ${plural(named, 'texture')} found.` : '.') + (model.paint ? ' It is painted already: the paint is kept.' : '');
  const notes = [...model.notes];
  if (sized.note) notes.push(sized.note);
  $('model-notes').replaceChildren(...notes.map((n) => h('li', null, n)));
  for (const id of ['size-height', 'size-width', 'turn-x', 'turn-y', 'turn-z', 'turn-reset']) $<HTMLInputElement>(id).disabled = false;
  renderMaterials();
  schedulePlan(0);
  renderPalette();
  updatePaintInfo();
  renderFinish();
  cut.reset();
  sources.reset();
  poseTab.reset();
  updateButtons();
  setMouse();
  savedEdits = edits;
  status(model.paint ? `${model.name} is open with its paint.` : anyPaintSource()
    ? `${model.name} is open. Texture paints it from its ${found ? 'textures' : 'colours'}; Paint paints it by hand.`
    : `${model.name} is open. It has no textures or colours to paint from: paint it by hand on Paint${named ? ', or choose its textures on Texture' : ''}.`);
}

/** What the model prints at when it comes in: its own size when it says it is in millimetres (or a sensible size in its unit), else 150 mm tall. */
function defaultScale(model: ImportedModel): { scale: number; note?: string } {
  const P = model.mesh.positions;
  let z0 = Infinity, z1 = -Infinity, big = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
  z0 = lo[2]; z1 = hi[2];
  big = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  let unit = UNIT_MM[model.units];
  if (model.printSize) return { scale: unit };
  let units = model.units;
  // a file in metres more than 10 m across is a print model in millimetres (OBJ and glTF files say nothing of it)
  if (units === 'm' && big > 10) { unit = 1; units = 'mm'; }
  const height = (z1 - z0) * unit, size = big * unit;
  const mmFile = units === 'mm' || units === 'unknown';
  if (mmFile ? size >= 1 && size <= 1000 : height >= 20 && height <= 300) return { scale: unit };
  const target = 150;
  const k = target / Math.max(1e-9, z1 - z0 > big * 0.05 ? z1 - z0 : big);
  // in the unit chosen in Preferences (metres for a big one in millimetres)
  const real = lengthUnit() === 'in' ? formatLength(height, height < 10 ? 2 : 0) : height >= 1000 ? `${(height / 1000).toFixed(2)} m` : `${height.toFixed(height < 10 ? 2 : 0)} mm`;
  return { scale: k, note: `It is ${real} tall in its file${mmFile && model.units !== 'mm' ? ' (taking its numbers as millimetres)' : ''}, so it was sized to ${formatLength(target, 0)} tall. Set the size with Resize, at the top left of the view.` };
}

/** Puts the model at its print size and turn, standing on the plate, centred. `changed`: the person changed it (not only shown again). */
function applyTransform(changed = true) {
  if (!loaded) return;
  if (changed && shown === 'original') changes++;
  if (changed) { loaded.version++; edited(); }
  const { lo, hi } = place(loaded);
  loaded.textured.moved();
  paint?.moved();
  faceMapCache = null;
  modelChanged();
  poseTab.moved();
  cleanTab.moved();
  selectTool.moved();
  handles?.refresh();
  const w = hi[0] - lo[0], d = hi[1] - lo[1], ht = hi[2] - lo[2];
  stage.setPlate(Math.max(w, d));
  sizeNow = [w, d, ht];
  writeSizes();
  smarts?.moved();
  aids?.refresh(true);
  placed++;
  section?.refresh(true);
  scenePanel?.render();
  const brushMax = Math.max(1, Math.min(50, Math.round(Math.max(w, d, ht) / 4)));
  $<HTMLInputElement>('brush').max = String(brushMax);
  $<HTMLInputElement>('brush-num').max = String(brushMax);
  fillSlider($<HTMLInputElement>('brush'));
  stage.render();
}

/** Where each model's vertices would be had no part been moved by the handles, worked out once a model (part-handles.ts). */
const homes = new WeakMap<Loaded, Float32Array | null>();
function homeOf(l: Loaded): Float32Array | null {
  if (!l.source) return null;
  if (!homes.has(l)) homes.set(l, homePositions(l.source, l.original));
  return homes.get(l) ?? null;
}

/**
 * Sets a model's vertices from those it came with, its turn and its size:
 * standing on the plate, centred. A model with parts moved by the handles is
 * centred as it was before they moved, so moving one part leaves the others
 * where they are; it still stands on the plate.
 */
function place(l: Loaded): { lo: number[]; hi: number[] } {
  const { model, original: O, turn: R, scale: k } = l;
  const P = model.mesh.positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < O.length; i += 3) {
    const x = O[i], y = O[i + 1], z = O[i + 2];
    for (let d = 0; d < 3; d++) {
      const v = (R[d * 3] * x + R[d * 3 + 1] * y + R[d * 3 + 2] * z) * k;
      P[i + d] = v;
      if (v < lo[d]) lo[d] = v;
      if (v > hi[d]) hi[d] = v;
    }
  }
  const home = homeOf(l), mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
  if (home) {
    const hl = [Infinity, Infinity], hh = [-Infinity, -Infinity];
    for (let i = 0; i < home.length; i += 3) for (let d = 0; d < 2; d++) {
      const v = (R[d * 3] * home[i] + R[d * 3 + 1] * home[i + 1] + R[d * 3 + 2] * home[i + 2]) * k;
      if (v < hl[d]) hl[d] = v;
      if (v > hh[d]) hh[d] = v;
    }
    if (hl[0] <= hh[0]) { mid[0] = (hl[0] + hh[0]) / 2; mid[1] = (hl[1] + hh[1]) / 2; }
  }
  const shift = [-mid[0], -mid[1], -lo[2]];
  for (let i = 0; i < P.length; i += 3) { P[i] += shift[0]; P[i + 1] += shift[1]; P[i + 2] += shift[2]; }
  return { lo, hi };
}

/** The model's size as placed (mm), for Resize's boxes. */
let sizeNow: [number, number, number] | null = null;
/** Resize's boxes and line in the unit chosen (Preferences), and the popover over the view after them. */
function writeSizes() {
  // (the boxes show the unit themselves: length-boxes.ts)
  if (sizeNow) {
    const [w, d, ht] = sizeNow;
    // a tenth of a millimetre, or finer in inches so the box agrees with the note under it
    const dp = lengthUnit() === 'in' ? 2 : 1;
    $<HTMLInputElement>('size-height').value = ht.toFixed(dp);
    $<HTMLInputElement>('size-width').value = w.toFixed(dp);
    $('size-info').textContent = `${sizeLengths([w, d, ht])} (width × depth × height).`;
  }
}

function resize(axis: 'height' | 'width') {
  if (!loaded) return;
  // typed in the unit chosen (Preferences), read in mm (length-boxes.ts)
  const want = num(axis === 'height' ? 'size-height' : 'size-width');
  const P = loaded.model.mesh.positions;
  let lo = Infinity, hi = -Infinity;
  const d = axis === 'height' ? 2 : 0;
  for (let i = d; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
  if (!(want > 0) || !(hi > lo)) return;
  // (the size it is already, as near as the numbers go: no step)
  if (Math.abs(want - (hi - lo)) <= want * 1e-5) return;
  const words = `${+lengthNumber(want, 1)} ${lengthUnit()} ${axis === 'height' ? 'tall' : 'wide'}`;
  placeStep({ label: `Resized to ${words}`, icon: 'resize' }, (l) => { l.scale *= want / (hi - lo); });
  stage.frame(new THREE.Box3().setFromObject(stage.content), true);
  status(`Sized to ${words}.`);
}
$('size-height').addEventListener('change', () => resize('height'));
$('size-width').addEventListener('change', () => resize('width'));

const QUARTER: Record<string, number[]> = {
  x: [1, 0, 0, 0, 0, -1, 0, 1, 0],
  y: [0, 0, 1, 0, 1, 0, -1, 0, 0],
  z: [0, -1, 0, 1, 0, 0, 0, 0, 1],
};
function turn(axis: 'x' | 'y' | 'z') {
  if (!loaded) return;
  const A = QUARTER[axis], B = loaded.turn, C = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
  placeStep({ label: `Flipped round ${axis.toUpperCase()}`, icon: 'flip' }, (l) => { l.turn = C; });
  stage.frame(new THREE.Box3().setFromObject(stage.content), true);
}
$('turn-x').onclick = () => turn('x');
$('turn-y').onclick = () => turn('y');
$('turn-z').onclick = () => turn('z');
$('turn-reset').onclick = () => { if (loaded) { placeStep({ label: 'Turned back the way it came', icon: 'reset' }, (l) => { l.turn = IDENTITY.slice(); }); stage.frame(new THREE.Box3().setFromObject(stage.content), true); } };

$('view-fit').onclick = () => stage.frame(cut.frameBox() ?? new THREE.Box3().setFromObject(stage.content), true);

/**
 * Zoom to selected (numpad . or Z, View menu): the faces selected under
 * Select on Model, else the parts selected in Scene, else all of the model,
 * framed from where the view looks now.
 */
function frameSelected() {
  const m = loaded?.model;
  let box: THREE.Box3 | null = null;
  const faces = selectTool.selectedFaces();
  if (m && faces) box = facesBox(m.mesh.positions, m.mesh.triangles, (f) => faces[f] === 1);
  const parts = cleanTab.parts.selected;
  if (m && !box && parts.length && shown === 'original') {
    const on = new Set(parts), G = m.faceGroup;
    box = facesBox(m.mesh.positions, m.mesh.triangles, (f) => on.has(G[f]));
  }
  if (box && !box.isEmpty()) {
    // a single face or a thin part still fills the view sensibly: at least a little of the model round it
    const min = Math.max(2, new THREE.Box3().setFromObject(stage.content).getSize(new THREE.Vector3()).length() * 0.02);
    const size = box.getSize(new THREE.Vector3());
    if (size.length() < min) box.expandByScalar((min - size.length()) / 2);
    stage.frame(box, true);
    status(faces ? 'Zoomed to the faces selected.' : 'Zoomed to the parts selected.');
  } else $('view-fit').click();
}
/** The box round the faces `keep` says (positions as placed in the view, mm), or null when none. */
function facesBox(P: ArrayLike<number>, T: ArrayLike<number>, keep: (f: number) => boolean): THREE.Box3 | null {
  const box = new THREE.Box3(), v = new THREE.Vector3();
  let any = false;
  for (let f = 0; f < T.length / 3; f++) {
    if (!keep(f)) continue;
    any = true;
    for (let k = 0; k < 3; k++) { const i = T[f * 3 + k] * 3; box.expandByPoint(v.set(P[i], P[i + 1], P[i + 2])); }
  }
  return any ? box : null;
}
$('view-zoom-selected').onclick = () => frameSelected();
$('preferences').onclick = () => showPreferences();

/** Looks at the model (or the pieces, while they show) from a side, all of it in view. */
function lookFrom(view: ViewName) {
  stage.frame(cut.frameBox() ?? new THREE.Box3().setFromObject(stage.content), VIEWS[view]);
}
for (const b of $('views').querySelectorAll<HTMLButtonElement>('button[data-view]')) b.onclick = () => lookFrom(b.dataset.view as ViewName);
/** The numeric keypad's views, as Blender has them: 1 front, 3 right, 7 top (with Ctrl the opposite side), 0 the slanted view. */
const NUMPAD_VIEWS: Record<string, [ViewName, ViewName]> = { Numpad1: ['front', 'back'], Numpad3: ['right', 'left'], Numpad7: ['top', 'bottom'], Numpad0: ['iso', 'iso'] };

// ---------- opening files ----------
async function chooseModel(models: GivenFile[]): Promise<GivenFile | null> {
  if (models.length <= 1) return models[0] ?? null;
  return new Promise((resolve) => {
    let picked: GivenFile | null = null;
    const d = dialog('Which model?', false, () => resolve(picked));
    d.body.append(h('p', { class: 'small muted' }, `${models.length} models are among these files.`),
      h('div', { class: 'export' }, ...models.slice(0, 60).map((m) => h('button', { type: 'button', class: 'export-btn', onclick: () => { picked = m; d.close(); } }, m.path))));
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'));
  });
}

async function openGiven(files: GivenFile[]) {
  const saved = files.find((f) => isProjectName(f.path));
  if (saved) { await openProjectBytes(new Uint8Array(await saved.file.arrayBuffer()), baseName(saved.path)); return; }
  const models = modelsAmong(files);
  if (!models.length) {
    // pictures alone: a texture for a material that has none
    if (loaded && files.length && files.every((f) => isPicture(f.path))) { await textureFromFile(files[0].file); return; }
    status(files.length ? `None of these is a model this app reads (${[...new Set(modelExtensions())].join(' ')}).` : 'Nothing to open.');
    return;
  }
  const model = await chooseModel(models);
  if (model) await openSource(await givenSource(model, files));
}

async function openPath(path: string) {
  try {
    const kind = await pathKind(path);
    if (kind === 'dir') {
      const files = (await listFiles(path)).filter((f) => !f.startsWith('../'));
      const models = modelsAmong(files.map((f) => ({ path: f, file: null as unknown as File })));
      const pick = await chooseModel(models);
      if (pick) await openSource(await diskSource(`${path.replace(/[\\/]+$/, '')}/${pick.path}`));
      else if (!models.length) status(`No model this app reads is in ${baseName(path)}.`);
      return;
    }
    if (loaded && isPicture(path)) { await textureFromBytes(baseName(path), await readFile(path)); return; }
    if (isProjectName(path)) { await openProjectBytes(await readFile(path), baseName(path)); return; }
    await openSource(await diskSource(path));
  } catch (e) {
    progress(null);
    notifyFailure(`${baseName(path)} couldn't be opened.`, e);
  }
}

const modelFilter = () => [{ name: 'Models and projects', extensions: modelExtensions().concat(PROJECT_EXTENSION).map((e) => e.slice(1)) }];
async function openDesktop() {
  const path = await pickFile('Open a model', modelFilter());
  if (path) await openPath(path);
}
$<HTMLInputElement>('model-file').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const files = inputFiles(input);
  input.value = '';
  await openGiven(files);
};
$<HTMLInputElement>('model-folder').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const files = inputFiles(input);
  input.value = '';
  await openGiven(files);
};
if (desktop) {
  // the desktop opens files where they are, so the textures beside them are found
  $('open-model').addEventListener('click', (e) => { e.preventDefault(); void openDesktop(); });
  $('open-folder-label').classList.add('hidden');
  $('model-info').textContent = 'Its textures are found beside it, in its folder or the folders near it.';
  void onDrop((paths) => { if (paths[0]) void openPath(paths[0]); }, (on) => $('stage').classList.toggle('drop', on));
  void startupFile().then((p) => { if (p) void openPath(p); }).catch(() => {});
} else {
  const st = $('stage');
  st.addEventListener('dragover', (e) => { e.preventDefault(); st.classList.add('drop'); });
  st.addEventListener('dragleave', () => st.classList.remove('drop'));
  st.addEventListener('drop', async (e) => {
    e.preventDefault();
    st.classList.remove('drop');
    if (!e.dataTransfer) return;
    status('Reading the dropped files…');
    await openGiven(await droppedFiles(e.dataTransfer));
  });
}

// ---------- materials and textures ----------
const USE_LABEL: Record<Use, string> = { texture: 'Its texture', colour: 'Its colour', vertex: 'Vertex colours', none: 'Not painted (colour 1)' };
let choosingFor = -1;
function renderMaterials() {
  const box = $('materials');
  if (!loaded) { box.replaceChildren(h('p', { class: 'small muted' }, 'Open a model first.')); return; }
  const l = loaded;
  // the colour textures the file lists for the model (docs/INTERCHANGE.md §4.5): any of them for any material
  // (those it couldn't tell the role of come after: a skin whose name doesn't say it is a colour texture is among them)
  const { listed, unsure } = listedTextures(l);
  const painted = paintedMaterials();
  box.replaceChildren(...l.model.materials.map((m, i) => {
    const thumb = materialThumb(l, i, 'material-thumb');
    const pic = l.pictures[i];
    const options: Use[] = ['texture', 'colour', 'vertex', 'none'];
    const select = h('select', { 'aria-label': `What ${m.name} is painted from` }, ...options
      .filter((u) => u === 'none' || u === l.use[i] || (u === 'texture' && pic) || (u === 'colour' && m.colour) || (u === 'vertex' && l.model.vertexColours))
      .map((u) => h('option', { value: u, selected: u === l.use[i] ? true : undefined }, USE_LABEL[u])));
    select.value = l.use[i];
    select.onchange = () => { l.use[i] = select.value as Use; surface = 'textured'; l.textured.setLooks(looks(l)); modelChanged(); renderMaterials(); schedulePlan(0); updateButtons(); stage.render(); };
    const tex = m.texture
      ? h('div', { class: `material-tex ${m.texture.bytes && pic ? '' : 'missing'}` }, m.texture.bytes && pic ? `${m.texture.name}, ${pic.width} × ${pic.height}${m.texture.path && m.texture.path.includes('/') ? ` (${m.texture.path})` : ''}` : `${m.texture.name}: ${m.note ?? 'not found'}`)
      : h('div', { class: 'material-tex' }, m.colour ? `No texture; colour ${hex(m.colour).toUpperCase()}` : 'No texture');
    const note = m.note && pic ? h('div', { class: 'material-tex missing' }, m.note) : null;
    const choose = textureChooser(l, i, listed, unsure);
    // Edit material: Paint custom texture for this material alone (prepare-texture.ts)
    const edit = h('button', { type: 'button', class: 'material-edit', 'data-material': String(i), onclick: () => void editMaterial(i) }, icon('wand', 16), 'Edit material');
    const done = painted.has(i);
    return h('div', { class: 'material', 'data-material': String(i) }, thumb,
      h('div', { class: 'material-name', title: m.name }, m.name),
      tex, note,
      h('div', { class: 'material-row' }, select, choose),
      h('div', { class: 'material-row material-edit-row' }, edit, h('small', { class: `material-state ${done ? 'done' : ''}` }, paintedWords(done))));
  }));
  markEditable();
}

/** Whether material `i` can be edited (Paint custom texture): it is painted from its texture, and one was found. */
const canEditMaterial = (i: number) => !!loaded && loaded.use[i] === 'texture' && !!loaded.pictures[i] && !jobs.busy;
/** Each material's Edit material button, on or off, saying why when off. */
function markEditable() {
  if (!loaded) return;
  const l = loaded;
  for (const b of $('materials').querySelectorAll<HTMLButtonElement>('button.material-edit')) {
    const i = Number(b.dataset.material), name = l.model.materials[i]?.name ?? `Material ${i + 1}`;
    b.disabled = !canEditMaterial(i);
    b.title = !l.pictures[i] ? `${name} has no texture to paint from: choose one for it above`
      : l.use[i] !== 'texture' ? `${name} is painted from ${USE_LABEL[l.use[i]].toLowerCase()}: choose Its texture above to edit it`
        : jobs.busy ? 'Wait for the work going on to finish'
          : `Choose the colours, clean-up and detail for ${name}, with its texture and the result side by side, then paint it alone`;
  }
}

/** The colour textures the file lists for the model (docs/INTERCHANGE.md §4.5), and the pictures it couldn't tell the role of. */
function listedTextures(l: Loaded): { listed: TextureRef[]; unsure: TextureRef[] } {
  const withBytes = (l.model.textures ?? []).filter((t) => t.texture.bytes);
  return { listed: withBytes.filter((t) => t.role === 'colour').map((t) => t.texture), unsure: withBytes.filter((t) => t.role === 'other').map((t) => t.texture) };
}

/** each texture drawn small once (the lists are drawn again often, and a texture can be 4096 across) */
const thumbs = new WeakMap<Picture, HTMLCanvasElement>();
/** A small picture of material `i`: its texture, else its colour. */
function materialThumb(l: Loaded, i: number, cls: string, size = 44): HTMLElement {
  const thumb = h('div', { class: cls });
  const m = l.model.materials[i], pic = l.pictures[i];
  if (pic) {
    let small = thumbs.get(pic);
    if (!small) {
      small = h('canvas', { width: '88', height: '88' });
      const full = document.createElement('canvas');
      full.width = pic.width; full.height = pic.height;
      const data = new Uint8ClampedArray(pic.data.length); data.set(pic.data);
      for (let k = 3; k < data.length; k += 4) data[k] = 255;
      full.getContext('2d')!.putImageData(new ImageData(data, pic.width, pic.height), 0, 0);
      small.getContext('2d')!.drawImage(full, 0, 0, 88, 88);
      thumbs.set(pic, small);
    }
    const c = h('canvas', { width: String(size), height: String(size) });
    c.getContext('2d')!.drawImage(small, 0, 0, size, size);
    thumb.append(c);
  } else if (m.colour) thumb.style.background = hex(m.colour);
  else thumb.textContent = 'none';
  return thumb;
}

/** A way to give material `i` another texture: the model's listed textures and a file, or a file alone. */
function textureChooser(l: Loaded, i: number, listed: TextureRef[], unsure: TextureRef[]): HTMLElement {
  const m = l.model.materials[i], pic = l.pictures[i];
  return listed.length + unsure.length ? textureMenu(i, m.name, listed, unsure, pic ? 'Other texture…' : 'Choose texture…')
    : h('button', { type: 'button', title: 'Pick the picture this material is coloured with', onclick: () => chooseTexture(i) }, pic ? 'Other texture…' : 'Choose texture…');
}

/** A material's other texture: one of the model's listed colour textures, by name, or a picture from a file. */
function textureMenu(i: number, name: string, listed: TextureRef[], unsure: TextureRef[], label: string): HTMLSelectElement {
  const all = [...listed, ...unsure];
  const select = h('select', { 'aria-label': `Another texture for ${name}`, title: 'Pick the picture this material is coloured with: one the model came with, or one from a file' },
    h('option', { value: '', selected: true }, label),
    ...listed.map((t, k) => h('option', { value: String(k) }, t.name)),
    ...(unsure.length ? [h('optgroup', { label: 'Other pictures in the file' }, ...unsure.map((t, k) => h('option', { value: String(listed.length + k) }, t.name)))] : []),
    h('option', { value: 'file' }, 'From a file…'));
  select.onchange = () => {
    const v = select.value;
    select.value = '';
    if (v === 'file') { void chooseTexture(i); return; }
    const t = all[Number(v)];
    if (!t?.bytes) return;
    choosingFor = i;
    void textureFromBytes(t.name, t.bytes);
  };
  return select;
}

/** A material's state beside its Edit material: said only once it is painted. */
const paintedWords = (yes: boolean) => (yes ? 'Painted' : '');
/** The materials some of whose faces are painted other than colour 1 everywhere. */
function paintedMaterials(): Set<number> {
  const out = new Set<number>();
  if (!loaded || !paint) return out;
  const fm = loaded.model.faceMaterial, n = Math.min(fm.length, paint.faceMaterial.length);
  for (let f = 0; f < n; f++) if (!out.has(fm[f]) && (paint.faceMaterial[f] !== 0 || paint.codes.has(f))) out.add(fm[f]);
  return out;
}
/** Each material's Painted or Not painted yet, after the paint changed. */
function markPainted() {
  if (!loaded) return;
  const painted = paintedMaterials();
  for (const card of $('materials').querySelectorAll<HTMLElement>('.material[data-material]')) {
    const yes = painted.has(Number(card.dataset.material));
    const st = card.querySelector('.material-state');
    if (st) { st.textContent = paintedWords(yes); st.classList.toggle('done', yes); }
  }
}

async function chooseTexture(i: number) {
  choosingFor = i;
  if (desktop) {
    const path = await pickFile(`Texture for ${loaded?.model.materials[i].name ?? 'the material'}`, [{ name: 'Pictures', extensions: PICTURE_EXTENSIONS.map((e) => e.slice(1)) }]);
    if (path) await textureFromBytes(baseName(path), await readFile(path));
    return;
  }
  const input = h('input', { type: 'file', accept: PICTURE_EXTENSIONS.join(',') + ',image/*' });
  input.onchange = () => { const f = input.files?.[0]; if (f) void textureFromFile(f); };
  input.click();
}

async function textureFromFile(file: File) { await textureFromBytes(file.name, new Uint8Array(await file.arrayBuffer())); }

/** A picture the person chose, as the texture of the material asked for (or the first without one). */
async function textureFromBytes(name: string, bytes: Uint8Array) {
  if (!loaded) return;
  const l = loaded;
  let i = choosingFor;
  if (i < 0) i = l.model.materials.findIndex((_, k) => !l.pictures[k]);
  if (i < 0) i = 0;
  choosingFor = -1;
  try {
    status(`Reading ${name}…`);
    const pic = await jobs.decode(name, bytes);
    const m = l.model.materials[i];
    m.texture = { name, path: '', bytes };
    m.note = undefined;
    l.pictures[i] = pic;
    l.use[i] = 'texture';
    surface = 'textured';
    l.textured.setLooks(looks(l));
    modelChanged();
    renderMaterials(); schedulePlan(0); updateButtons();
    setLook('original');
    status(`${name} is the texture of ${m.name} now.`);
  } catch (e) {
    status(`${name}: ${errorText(e)}`);
  }
}

// ---------- painting from the textures ----------
// Basic paints every material from its source in colours chosen from them
// all: a plain palette of so many colours, or so many colour mixes. The
// colours are planned as soon as a model with something to paint from is
// open (texture-plan.ts) and shown as chips, to change or leave out before
// Paint the model paints in exactly them. They are chosen again when the
// model, a material's source, the count or the mode changes, in a worker of
// their own (planJobs), so choosing them never holds up, or is stopped with,
// the work in the other. Edit material paints one material at a time in Paint
// custom texture, merged into the paint already on the model (paint-merge.ts).

/** The worker the planned colours are chosen in: put away when idle, as it holds a copy of the model. */
const planJobs = new TextureJobs();
let planIdle = 0;
/** A material's texture, as the plan knows it: a few of its texels, so the same picture read again counts as the same. */
const pictureKeys = new WeakMap<Picture, string>();
function pictureKey(p: Picture): string {
  let k = pictureKeys.get(p);
  if (k) return k;
  let sum = 0;
  const step = Math.max(4, Math.floor(p.data.length / 4 / 509) * 4);
  for (let i = 0; i < p.data.length; i += step) sum = (sum * 31 + p.data[i] + p.data[i + 1] * 7 + p.data[i + 2] * 13) % 1e9;
  k = `${p.width}x${p.height}:${sum}`;
  pictureKeys.set(p, k);
  return k;
}
/** models opened (or projects): a new one is planned for afresh */
let opened = 0;
const texMode = (): 'palette' | 'mixing' => ($<HTMLInputElement>('tex-basic-mode-mixing').checked ? 'mixing' : 'palette');
/** What a plan is made for now: the model, each material's source, the mode and the count ('' with nothing to paint from). */
function planWanted(): string {
  if (!loaded || !anyPaintSource()) return '';
  const l = loaded;
  const sources = l.use.map((u, i) => {
    if (u === 'texture') return l.pictures[i] ? `${i}t${pictureKey(l.pictures[i]!)}` : '';
    if (u === 'colour') return `${i}c${hex(l.model.materials[i].colour ?? [255, 255, 255])}`;
    return u === 'vertex' ? `${i}v` : '';
  }).filter(Boolean).join(',');
  const mode = texMode();
  return `${opened}|${sources}|${mode}|${mode === 'mixing' ? `${num('tex-mix-count')}|${mixRecipes().name}` : num('tex-count')}`;
}
/** what the plan shown (`plan`) was made for */
let planKey = '';
/** the plan being made, and what for */
let planRun: Promise<void> | null = null;
let planRunKey = '';
let planGen = 0;
let planTimer = 0;
/** why the last plan could not be made */
let planError = '';
/** the plan of each material painted with Edit material, to open Paint custom texture with again */
let materialPlans = new Map<number, TexturePlan>();
/** the colour mixes painted last (their spools are the mixing 3MF's) */
let mixUsed: MixPlan | null = null;

const planReady = () => !!plan && !!planKey && planKey === planWanted();

/** The plan to be made again for what is wanted now, after a pause (so typing a count or dragging is never held up). */
function schedulePlan(delay = 250) {
  clearTimeout(planTimer);
  const want = planWanted();
  // a plan being made for something no longer wanted is stopped
  if (planRunKey && planRunKey !== want) dropPlanRun();
  if (!want || (plan && planKey === want)) { renderPlan(); return; }
  planError = '';
  renderPlan();
  if (planRunKey !== want) planTimer = window.setTimeout(() => void startPlan(), delay);
}

/** Stops the plan being made (its answer, should it come, is not taken). */
function dropPlanRun() {
  clearTimeout(planTimer);
  planGen++;
  planRun = null;
  planRunKey = '';
  if (planJobs.busy) planJobs.cancel();
}

/** Starts making the plan for what is wanted now (a plan still being made for something else is stopped). */
function startPlan(): Promise<void> {
  clearTimeout(planTimer);
  const want = planWanted();
  if (!want || !loaded) return Promise.resolve();
  if (planRun && planRunKey === want) return planRun;
  if (planJobs.busy) planJobs.cancel();
  clearTimeout(planIdle);
  const gen = ++planGen;
  planError = '';
  const mixing = texMode() === 'mixing' ? { ...defaultMix(), count: num('tex-mix-count') } : null;
  planRunKey = want;
  planRun = (async () => {
    try {
      const got = await planTexture(planJobs, { settings: { ...DEFAULT_SETTINGS, colours: num('tex-count') }, mixing, recipes: mixing ? mixRecipes().recipes : null });
      if (gen !== planGen) return;
      plan = got;
      planKey = want;
      planError = '';
    } catch (e) {
      if (gen !== planGen) return;
      planError = e instanceof Cancelled ? 'Choosing the colours was stopped: Choose afresh chooses them again.' : `The colours couldn't be chosen: ${errorText(e)}`;
    } finally {
      if (gen === planGen) {
        planRun = null; planRunKey = '';
        renderPlan();
        updateButtons();
        planIdle = window.setTimeout(() => { if (!planJobs.busy) planJobs.cancel(); }, 30000);
      }
    }
  })();
  return planRun;
}

/** The plan to paint with, made now if it isn't ready (null when it can't be). */
async function readyPlan(): Promise<TexturePlan | null> {
  // what is wanted may change while it is made (the count typed again): then it is made again
  for (let tries = 0; tries < 4; tries++) {
    if (planReady()) return plan;
    if (!planWanted()) return null;
    await startPlan();
    if (planError) return null;
  }
  return planReady() ? plan : null;
}

/** Basic's Colours: the mode, its count, the planned colours as chips, and what they are. */
function renderPlan() {
  const mixing = texMode() === 'mixing';
  $('tex-count-row').classList.toggle('hidden', mixing);
  $('tex-mix-count-row').classList.toggle('hidden', !mixing);
  $('tex-mix-info').classList.toggle('hidden', !mixing);
  if (mixing) {
    $('tex-basic-spools').replaceChildren(spoolList(plan?.mixing?.spools ?? defaultMix().spools));
    $('tex-basic-mix-source').textContent = mixSourceText();
  }
  const box = $('plan-colours');
  const want = planWanted();
  const ready = planReady();
  const changed = ready && plan!.entries.some((e) => e.edited || !e.keep);
  $<HTMLButtonElement>('plan-afresh').disabled = !want || (!changed && !planError);
  const help = $('plan-help');
  help.classList.toggle('hidden', !ready);
  help.textContent = mixing
    ? 'Click a mix to leave it out (its texels take the nearest mix kept). Each is named for its recipe: the spools and their shares.'
    : 'Click a colour to leave it out (its texels take the nearest colour kept). Click its swatch to change it to the filament you have.';
  const info = $('plan-info');
  if (!loaded) { box.replaceChildren(); info.textContent = 'Open a model first: its colours are planned here.'; return; }
  if (!want) { box.replaceChildren(); info.textContent = 'There is nothing to paint from: choose a texture for a material above, or paint it by hand on Paint.'; return; }
  if (!ready) {
    box.replaceChildren(h('span', { class: 'small muted plan-choosing' }, planError ? '' : mixing ? `Choosing ${num('tex-mix-count')} mixes…` : 'Choosing colours…'));
    info.textContent = planError || 'The colours are chosen from the textures, by how much of the model each covers.';
    return;
  }
  box.replaceChildren(...colourChips({
    entries: () => (planReady() ? plan!.entries : null),
    change: (next, done) => {
      if (!plan) return;
      if (!next.some((e) => e.keep)) { renderPlan(); $('plan-info').textContent = 'Keep at least one colour.'; return; }
      plan = withEntries(plan, next);
      edited();
      if (done) renderPlan(); else renderPlanInfo();
    },
  }));
  renderPlanInfo();
}

/** What the planned colours are, in words. */
function renderPlanInfo() {
  if (!plan || !planReady()) return;
  const kept = planPalette(plan.entries).length, out = plan.entries.length - kept;
  const changed = plan.entries.filter((e) => e.edited).length;
  const edits = [out ? `${out} left out` : '', changed ? `${changed} changed` : ''].filter(Boolean).join(', ');
  $('plan-info').textContent = plan.mixing
    ? `${plural(kept, 'colour mix', 'colour mixes')} of cyan, magenta, yellow, black and white${edits ? ` (${edits})` : ''}, chosen from the textures (recipes from Bambu Studio). Paint the model, then save it as a Bambu mixing 3MF (P3C). Changing the count or the mode chooses afresh.`
    : `${plural(kept, 'colour')}${edits ? ` (${edits})` : ''}, chosen from the textures by how much of the model each covers. Paint the model paints in exactly these. Changing the count or the mode chooses afresh.`;
}

function setCount(v: number) {
  const n = Math.max(1, Math.min(MAX_COLOURS, Math.round(v) || 1));
  $<HTMLInputElement>('tex-count').value = String(n);
  $<HTMLInputElement>('tex-count-num').value = String(n);
  fillSlider($<HTMLInputElement>('tex-count'));
}
function setMixCount(v: number) {
  const n = Math.max(MIN_MIXES, Math.min(MAX_MIXES, Math.round(v) || DEFAULT_MIXES));
  $<HTMLInputElement>('tex-mix-count').value = String(n);
  $<HTMLInputElement>('tex-mix-count-num').value = String(n);
  fillSlider($<HTMLInputElement>('tex-mix-count'));
}
$('tex-count').addEventListener('input', () => { setCount(num('tex-count')); schedulePlan(); });
$('tex-count-num').addEventListener('change', () => { setCount(num('tex-count-num')); schedulePlan(); });
$('tex-mix-count').addEventListener('input', () => { setMixCount(num('tex-mix-count')); schedulePlan(); });
$('tex-mix-count-num').addEventListener('change', () => { setMixCount(num('tex-mix-count-num')); schedulePlan(); });
for (const r of $('tex-basic-mode').querySelectorAll<HTMLInputElement>('input[type="radio"]')) r.addEventListener('change', () => schedulePlan(0));
// shown again: the colours brought up to date (a plan stopped, or recipes loaded since, are planned now)
$('textures-tab-button').addEventListener('click', () => schedulePlan(0));
$('plan-afresh').onclick = () => {
  // the changes dropped: chosen from the textures again
  plan = null; planKey = ''; planError = '';
  edited();
  schedulePlan(0);
};

/** The plan a project kept for Basic, shown again as it was (with the mode and count it was made for). */
function restorePlan(page: Partial<PageState>) {
  plan = page.plan && !page.plan.only?.length ? page.plan : null;
  planKey = ''; planError = '';
  if (plan) {
    $<HTMLInputElement>(plan.mixing ? 'tex-basic-mode-mixing' : 'tex-basic-mode-palette').checked = true;
    if (plan.mixing) setMixCount(plan.mixing.count); else setCount(plan.settings.colours);
    planKey = planWanted();
  }
  materialPlans = new Map((page.materialPlans ?? []).filter(([m, p]) => Number.isInteger(m) && !!p?.entries));
  mixUsed = page.mixUsed ?? plan?.mixing ?? null;
  schedulePlan(0);
}

/** paint edits as they stood after the last painting from the textures */
let texturePaintEdits = -1;
/** Basic: the whole model painted from its textures in the colours planned. */
async function paintFromTextures() {
  if (!loaded || !anyPaintSource()) return;
  const l = loaded;
  const selection = selectTool.selection()?.slice();
  const t0 = performance.now();
  $<HTMLButtonElement>('paint-textures').disabled = true;
  try {
    if (!planReady()) progress('Choosing the colours…', 0.01, () => planJobs.cancel());
    const p = await readyPlan();
    if (loaded !== l) return;
    if (!p) { status(planError || 'There is nothing to paint from.'); return; }
    if (selection) { await paintTextureArea(p, selection); return; }
    progress('Painting from the textures…', 0.02, () => jobs.cancel());
    const r = await jobs.paint(p.settings, null, (f, m) => progress(m, f));
    if (loaded !== l) return;
    progress('Showing the paint…', 0.98);
    await frame();
    palette = r.palette.slice(0, MAX_PAINT);
    // painted in mixes: each colour is named for its recipe, which is how it is saved for colour mixing
    names = p.mixing ? planNames(p.entries).slice(0, palette.length) : [];
    if (p.mixing) mixUsed = { ...p.mixing, spools: { ...p.mixing.spools } };
    // paint and stamps this replaces (changed since the last painting from the textures): said after, Undo brings them back
    const handWork = !!paint && paintEdits !== texturePaintEdits;
    const stampsGone = stamps.stackOf(paint)?.records.length ?? 0;
    ensurePaint();
    // the paint before and its colours come back together on undo
    paint!.restore(r.faceMaterial, r.codes, true);
    stamps.stackOf(paint)?.drop(); // the stamps go: the paint under them is the texture's now
    paint!.usePalette(palette, names, true);
    lastPaint = r;
    active = Math.min(active, palette.length - 1);
    setLook('painted');
    renderPalette();
    const secs = (performance.now() - t0) / 1000;
    const total = r.faceMaterial.length;
    let text = `Painted in ${plural(r.palette.length, p.mixing ? 'colour mix' : 'colour', p.mixing ? 'colour mixes' : 'colours')}: ${plural(r.splitFaces, 'triangle')} of ${total.toLocaleString()} split where colours meet, into ${plural(r.leaves, 'piece')} (${secs.toFixed(1)} s).`;
    if (r.leaves > MANY_LEAVES) text += ` That is a lot of paint for a slicer to read; a bigger smallest feature (Edit material, under Materials) makes less.`;
    if (r.unpainted) text += ` ${plural(r.unpainted, 'triangle')} had nothing to paint from and took colour 1.`;
    if (r.notes.length) text += ' ' + r.notes.join(' ');
    $('paint-result').textContent = text;
    const replaced = handWork || stampsGone ? ` It replaced ${handWork ? 'the paint that was on it' : ''}${handWork && stampsGone ? ' and ' : ''}${stampsGone ? plural(stampsGone, 'stamp') : ''}: Undo brings ${handWork && !stampsGone ? 'it' : 'them'} back.` : '';
    notify(p.mixing ? 'Painted from the textures in colour mixes.' : 'Painted from the textures.', {
      text: (p.mixing ? 'Save it as a Bambu mixing 3MF (P3C), or touch it up on Paint.' : 'Save it as a painted 3MF, or touch it up on Paint.') + replaced,
      undo: undoPaintNext(),
    });
    texturePaintEdits = paintEdits;
  } catch (e) {
    if (e instanceof Cancelled) status('Painting stopped.');
    else notifyFailure('Painting from the textures failed.', e, { text: 'Nothing was painted.' });
  } finally {
    progress(null);
    updateButtons();
    markPainted();
  }
}
$('paint-textures').onclick = () => void paintFromTextures();

// Edit material: Paint custom texture for one material, painted on its own and merged into the paint on the model
async function editMaterial(m: number) {
  if (!loaded || !canEditMaterial(m)) return;
  const l = loaded;
  const mat = l.model.materials[m], pic = l.pictures[m];
  if (!mat || !pic || l.use[m] !== 'texture') return;
  // the dialog starts as this material was last painted; but on a model painted in colour mixes already in colour
  // mixing, which can join them, and on one painted in plain colours in plain colours
  const saved = materialPlans.get(m);
  const mixes = paintedAtAll() ? isMixPalette(palette, names) : null;
  const initial: TexturePlan = !saved ? { settings: { ...DEFAULT_SETTINGS, colours: num('tex-count') }, entries: [], mixing: mixes ? defaultMix() : null }
    : mixes === null || mixes === !!saved.mixing ? saved
    : { settings: saved.settings, entries: [], mixing: mixes ? defaultMix() : null };
  const got = await prepareTexture(jobs, [{ material: m, name: `${mat.name}${mat.texture ? `: ${mat.texture.name}` : ''}`, picture: pic }], initial, l.textured, [m]);
  // the recipes may have been changed in it: Basic's mixes are chosen from them too
  schedulePlan(0);
  if (!got) { status('Edit material: nothing changed.'); return; }
  if (loaded !== l) return;
  materialPlans.set(m, got);
  edited();
  await paintTextureArea(got, materialFaces(l.model.faceMaterial, [m]), m);
}

/** True when the paint on the model is more than colour 1 everywhere. */
const paintedAtAll = () => !!paint && (paint.codes.size > 0 || paint.faceMaterial.some((v) => v !== 0));

/**
 * Edit material: material `m` painted from its texture as planned, its faces
 * alone, merged into the paint on the model (the other faces keep theirs
 * exactly, the palettes merged): one step of undo.
 */
async function paintTextureArea(p: TexturePlan, chosen: Uint8Array, m?: number) {
  if (!loaded) return;
  const l = loaded;
  const what = m === undefined ? 'Selection' : l.model.materials[m]?.name || `Material ${m + 1}`;
  const result = $(m === undefined ? 'paint-result' : 'tex-custom-result');
  const t0 = performance.now();
  progress(`Painting ${what} from its texture…`, 0.02, () => jobs.cancel());
  try {
    const r = await jobs.paint(p.settings, null, (f, msg) => progress(msg, f), m === undefined ? null : [m]);
    if (loaded !== l) return;
    const part = { faceMaterial: r.faceMaterial, codes: r.codes, palette: r.palette, names: p.mixing ? planNames(p.entries).slice(0, r.palette.length) : [] };
    // nothing painted yet: the other faces keep the colour they show (colour 1), or with mixes take the first mix
    const base = paint && (m === undefined || paintedAtAll())
      ? { faceMaterial: paint!.faceMaterial, codes: paint!.codes, palette, names }
      : p.mixing && m !== undefined ? null : { faceMaterial: new Uint8Array(chosen.length), codes: new Map<number, string>(), palette: [palette[0]], names: [names[0] ?? ''] };
    let merged: ReturnType<typeof mergePaint>;
    try {
      merged = mergePaint(base, part, chosen);
    } catch (e) {
      if (!(e instanceof PaintMergeError)) throw e;
      result.textContent = `${what} was not painted. ${e.message}`;
      status(`${what} was not painted: ${e.message}`);
      return;
    }
    progress('Showing the paint…', 0.98);
    await frame();
    ensurePaint();
    const pv = paint!;
    pv.snapshot(`Paint ${what} from its texture`);
    // stamps on its faces go, as painting the whole model takes them all; the others stay stamps
    const stampsGone = stamps.stackOf(pv)?.dropOn(chosen) ?? 0;
    pv.writeFaces(mergedFaces(merged, chosen));
    palette = merged.palette.map((c) => [c[0], c[1], c[2]] as RGB);
    names = merged.names.slice();
    pv.usePalette(palette, names, true);
    if (p.mixing) mixUsed = { ...p.mixing, spools: { ...p.mixing.spools } };
    active = Math.min(active, palette.length - 1);
    setLook('painted');
    renderPalette();
    updatePaintInfo();
    updateHistory();
    const secs = (performance.now() - t0) / 1000;
    const colours = merged.mixing ? plural(r.palette.length, 'colour mix', 'colour mixes') : plural(r.palette.length, 'colour');
    let text = `${what} painted in ${colours} (${secs.toFixed(1)} s): ${plural(merged.faces, 'triangle')}, the surrounding paint stayed as it was. `
      + `The palette has ${plural(palette.length, merged.mixing ? 'colour mix' : 'colour', merged.mixing ? 'colour mixes' : 'colours')} now${merged.added.length ? `, ${merged.added.length} of them new` : ''}${merged.reused.length ? `; ${plural(merged.reused.length, 'colour')} already on the model ${merged.reused.length === 1 ? 'was' : 'were'} shared` : ''}.`;
    if (merged.notes.length) text += ' ' + merged.notes.join(' ');
    if (stampsGone) text += ` ${plural(stampsGone, 'stamp')} on it went: Undo brings ${stampsGone === 1 ? 'it' : 'them'} back.`;
    if (r.notes.length) text += ' ' + r.notes.join(' ');
    result.textContent = text;
    notify(`${what} painted from its texture.`, { text: merged.mixing ? 'Save it as a Bambu mixing 3MF (P3C).' : undefined, undo: undoPaintNext() });
  } catch (e) {
    if (e instanceof Cancelled) status('Painting stopped.');
    else notifyFailure(`Painting ${what} failed.`, e, { text: 'Nothing was painted.' });
  } finally {
    progress(null);
    updateButtons();
    markPainted();
  }
}
$('photo-paint').onclick = () => photoTool.show();
$('ai-generate').onclick = () => openGenerateDialog('texture');

// ---------- making it watertight ----------
// The Finish tab makes the original into a watertight model (finish.ts, in
// the worker), its paint, UVs and materials carried over (finish-map.ts).
// Both are kept, each with its own paint, colours, view and size; the one
// shown is the one painted and saved. Making it again always starts from the original.
interface Slot { loaded: Loaded; paint: PaintView | null; picker: Picker | null; look: 'original' | 'painted'; palette: RGB[]; names: string[] }
let shown: 'original' | 'finished' = 'original';
/** the model not shown just now */
let other: Slot | null = null;
/** what the last finishing did, and from which state of the original */
type FinishInfo = { request: string; from: number; out: Omit<FinishOutput, 'model'>; triangles: number; before: number };
let finishInfo: FinishInfo | null = null;
/** changes to the original's shape or paint so far, so a watertight model made before them shows as out of date */
let changes = 0;
/** while one model is swapped for the other (its paint shown again is no change) */
let switching = false;
/** changes made on the watertight model itself since it was made (its paint, stamps, size, relief): making it again loses them */
let finishedWork = 0;
const FINISH_KEY = 'model-painter-finish';

/** A slot no longer shown or held: out of the view, and let go once no step of undo keeps it either. */
function dropSlot(s: Slot | null) {
  if (!s) return;
  stage.content.remove(s.loaded.textured.object);
  if (s.paint) stage.content.remove(s.paint.object);
  retired.add(s);
  sweep();
}

// ---------- History: one list, one Undo ----------
// Every change to the work is a step in History, in the order it was done
// (core/history.ts): a step of the paint (core/paint-model.ts keeps what it
// changed), a change to the model's size or turn, or a shape step (Pose,
// Repair, Mirror, Make watertight, a remesh, a cut, a variant opened) that put
// new models in place of the ones shown. The ones before a shape step are
// kept, with their paint and its own steps, so Undo puts them back and goes on
// undoing what was done before. Ctrl+Z and Ctrl+Y walk the list, whatever the
// step; a click on a step in History goes back (or forward) to it. Only the
// last shape steps keep their models (SHAPE_MOST, and fewer for big models);
// older steps stay listed by name.
interface WorkState {
  shown: 'original' | 'finished';
  cur: Slot;
  other: Slot | null;
  finishInfo: FinishInfo | null;
  finishedWork: number;
  changes: number;
  relief: ModelStep[];
  /** the Pose and Clean session of the original, as it was */
  source: { session: SourceSession; state: SourceSession['state']; faces: SourceSession['faces']; vsrc: Int32Array; stash: SourceSession['stash'] } | null;
  /** where the paint was in its own history */
  head: object | null;
  /** the last step of History when it was taken */
  serial: number;
}
/** A shape step: the work before and after it, and the Cut tab's planes or the variant open with it. */
interface ShapeStep {
  what: string; before: WorkState; after: WorkState;
  planes?: { before: CutPlanesState; after: CutPlanesState };
  variant?: { before: { id: string | null; changed: boolean }; after: string | null };
}
/** A step made on the model as opened or the edited one that put a new model in its place: a remesh step, or (`repair`) a repair on Repair; `before`: the model it replaced, while kept. */
interface ModelStep { what: string; on: 'original' | 'finished'; before: Slot | null; repair?: boolean; cut?: boolean }
/** a model's size and turn */
interface Placing { turn: number[]; scale: number }
/** A step of History. */
interface HistoryStep {
  /** its place in the order steps were made (never reused) */
  n: number;
  /** when it was made, ms since 1970 */
  at: number;
  kind: 'paint' | 'shape' | 'place';
  /** its name and icon in History (a paint step's come from the paint, as it may be named after it starts) */
  label: string;
  icon: IconName;
  /** the full words, when the label is short */
  title?: string;
  /** the words for Undone: … and Redone: … */
  what?: string;
  /** a paint step: the paint and its step */
  paint?: PaintView;
  id?: number;
  shape?: ShapeStep;
  /** a change of size or turn: the model and its size and turn before and after */
  place?: { model: Loaded; from: Placing; to: Placing };
  /** the repairs (clean-up steps) it added, which its × takes away */
  ops?: CleanOp[];
  /** the remesh or repair step it made, while History can still take it back */
  relief?: ModelStep;
}
/** shape steps whose models are kept, at most */
const SHAPE_MOST = 20;
/** and at least, however big the models */
const SHAPE_LEAST = 5;
/** past SHAPE_LEAST, the triangles their models may hold in all */
const SHAPE_TRIANGLES = 6_000_000;
/** slots that left the view or the work: disposed once nothing keeps them */
const retired = new Set<Slot>();
const disposed = new WeakSet<object>();

function workNow(): WorkState | null {
  if (!loaded) return null;
  const s = (shown === 'original' ? loaded : other?.loaded)?.source;
  return {
    shown, cur: { loaded, paint, picker, look, palette, names }, other, finishInfo, finishedWork, changes,
    relief: reliefSteps.map((x) => ({ ...x })),
    source: s ? { session: s, state: s.state, faces: s.faces, vsrc: s.vsrc, stash: new Map(s.stash) } : null,
    head: paint?.position ?? null,
    serial: stepSerial,
  };
}

/**
 * The work as it is before a shape step, held (its models not disposed when
 * the step puts them away) until recordStep keeps it in History. Only the
 * last few are held, for a step that ends up changing nothing.
 */
const heldWork = new Set<WorkState>();
function holdWork(): WorkState | null {
  const w = workNow();
  if (!w) return null;
  heldWork.add(w);
  if (heldWork.size > 4) heldWork.delete(heldWork.values().next().value!);
  return w;
}

/** A step just done, put at the end of History (the steps undone before it let go). */
function pushStep(step: Omit<HistoryStep, 'n' | 'at'>): HistoryStep {
  const s: HistoryStep = { ...step, n: ++stepSerial, at: Date.now() };
  letGo(timeline.push(s));
  trimHistory();
  sweep();
  updateHistory();
  return s;
}
/** Steps undone and let go: their paint steps too, so the paint keeps no more than History lists. */
function letGo(gone: HistoryStep[]) {
  const paints = new Set<PaintView>();
  for (const g of gone) if (g.paint) paints.add(g.paint);
  for (const p of paints) if (!disposed.has(p)) p.forgetAhead();
}
/** Past the shape steps History keeps models for, the oldest (and every step before it) is listed by name only. */
function trimHistory() {
  for (;;) {
    const shapes = timeline.steps.filter((s) => s.kind === 'shape');
    if (shapes.length <= SHAPE_LEAST) return;
    const held = new Set<Loaded>();
    for (const s of shapes) for (const w of [s.shape!.before, s.shape!.after]) { held.add(w.cur.loaded); if (w.other) held.add(w.other.loaded); }
    let triangles = 0;
    for (const l of held) triangles += l.model.mesh.triangles.length / 3;
    if (shapes.length <= SHAPE_MOST && triangles <= SHAPE_TRIANGLES) return;
    const first = timeline.steps.indexOf(shapes[0]);
    savedSteps.push(...timeline.dropOldest(first + 1).map(savedOf));
    if (savedSteps.length > 400) savedSteps.splice(0, savedSteps.length - 400);
  }
}
/** A step as History lists it by name. */
function savedOf(s: HistoryStep): SavedStep & { ops?: CleanOp[] } {
  const look = stepLook(s);
  return { label: look.label, icon: look.icon, at: s.at, ...(s.ops?.length ? { ops: s.ops } : {}) };
}
/** A step's name and icon as History shows them now. */
function stepLook(s: HistoryStep): { label: string; icon: IconName; title?: string } {
  if (s.kind !== 'paint') return { label: s.label, icon: s.icon, title: s.title };
  const info = s.paint?.stepInfo(s.id!);
  const label = info?.label ?? s.label ?? 'Paint';
  return { label, icon: paintStepIcon(label) };
}

/**
 * Keeps a shape step that changed the work since `before`, for Undo, named
 * `look` in History. Paint steps started meanwhile on the models it made
 * (the stamps laid on them afresh) are part of it.
 */
function recordStep(what: string, before: WorkState | null, look?: { label: string; icon: IconName; title?: string; ops?: CleanOp[]; relief?: ModelStep }): HistoryStep | null {
  if (before) heldWork.delete(before);
  const after = workNow();
  if (!before || !after) return null;
  if (before.cur.loaded === after.cur.loaded && before.other?.loaded === after.other?.loaded && before.shown === after.shown && before.relief.length === after.relief.length) return null;
  for (const st of timeline.steps.slice()) if (st.n > before.serial && st.kind === 'paint' && st.paint !== before.cur.paint) timeline.remove(st);
  for (const w of [before, after]) { retired.add(w.cur); if (w.other) retired.add(w.other); }
  const label = look?.label ?? upperFirst(what);
  return pushStep({ kind: 'shape', label, icon: look?.icon ?? 'repair', title: look?.title, what, shape: { what, before, after }, ops: look?.ops, relief: look?.relief });
}
const upperFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Disposes the retired slots nothing holds now: not the work, its relief steps, nor a step of History. */
function sweep() {
  const used = new Set<object>();
  const use = (s: Slot | null) => { if (s) { used.add(s.loaded); if (s.paint) used.add(s.paint); } };
  if (loaded) { used.add(loaded); if (paint) used.add(paint); }
  use(other);
  for (const r of reliefSteps) use(r.before);
  for (const w of heldWork) { use(w.cur); use(w.other); for (const r of w.relief) use(r.before); }
  for (const st of timeline.steps) {
    if (st.paint) used.add(st.paint);
    const sh = st.shape;
    if (sh) for (const w of [sh.before, sh.after]) { use(w.cur); use(w.other); for (const r of w.relief) use(r.before); }
  }
  for (const s of [...retired]) {
    const l = s.loaded, p = s.paint;
    if (!used.has(l) && !disposed.has(l)) { disposed.add(l); stage.content.remove(l.textured.object); l.textured.dispose(); }
    if (p && !used.has(p) && !disposed.has(p)) { disposed.add(p); stage.content.remove(p.object); p.dispose(); s.picker?.dispose(); }
    if (!used.has(l) && !(p && used.has(p))) retired.delete(s);
  }
}

/** Puts the work back as `w` keeps it (for Undo and Redo of a shape step). */
function restoreWork(w: WorkState) {
  compare(false);
  endPreview();
  if (loaded) { stage.content.remove(loaded.textured.object); retired.add({ loaded, paint, picker, look, palette, names }); }
  if (paint) stage.content.remove(paint.object);
  if (other) retired.add(other);
  other = w.other; shown = w.shown; finishInfo = w.finishInfo; finishedWork = w.finishedWork; changes = w.changes;
  reliefSteps = w.relief.map((x) => ({ ...x }));
  if (w.source) Object.assign(w.source.session, { state: w.source.state, faces: w.source.faces, vsrc: w.source.vsrc, stash: new Map(w.source.stash) });
  loaded = w.cur.loaded; paint = w.cur.paint; picker = w.cur.picker; palette = w.cur.palette; names = w.cur.names;
  active = Math.min(active, palette.length - 1);
  stage.content.add(loaded.textured.object);
  if (paint) { stage.content.add(paint.object); paint.setPalette(palette, names); }
  loaded.textured.setLooks(looks(loaded));
  faceMapCache = null;
  lastPaint = null;
  switching = true;
  try { applyTransform(false); setLook(paint ? w.cur.look : 'original'); edited(); } finally { switching = false; }
  takePalette();
  sources.reset();
  poseTab.reset();
  reliefTab.render();
  renderMaterials();
  renderPalette();
  updatePaintInfo();
  renderFinish();
  cut.render();
  updateButtons();
  setMouse();
  sweep();
}

/** A model's size and turn put back (a step of History undone or done again). */
function setPlace(l: Loaded, p: Placing) {
  l.turn = p.turn.slice();
  l.scale = p.scale;
  if (l !== loaded) return;
  applyTransform();
  stage.frame(new THREE.Box3().setFromObject(stage.content), true);
}

/** Whether a step was undone (`done`), can't be (`stuck`: too far back), or is no longer there to undo (`gone`: let it go). */
type StepResult = 'done' | 'stuck' | 'gone';
function undoStep(s: HistoryStep): StepResult {
  if (s.kind === 'paint') {
    const p = s.paint!;
    if (p !== paint || disposed.has(p)) return 'gone';
    if (!p.goTo(s.id!)) return 'gone';
    if (!p.stepInfo(s.id!)?.undoable) return 'stuck';
    p.undo();
    takePalette();
    updatePaintInfo();
    return 'done';
  }
  if (s.kind === 'place') { setPlace(s.place!.model, s.place!.from); return 'done'; }
  const sh = s.shape!;
  restoreWork(sh.before);
  if (sh.planes) cut.setPlanes(sh.planes.before);
  if (sh.variant) variants?.markOpen(sh.variant.before.id, sh.variant.before.changed);
  return 'done';
}
function redoStep(s: HistoryStep): StepResult {
  if (s.kind === 'paint') {
    const p = s.paint!;
    if (p !== paint || disposed.has(p)) return 'gone';
    if (!p.goTo(s.id!)) return 'gone';
    takePalette();
    updatePaintInfo();
    return 'done';
  }
  if (s.kind === 'place') { setPlace(s.place!.model, s.place!.to); return 'done'; }
  const sh = s.shape!;
  restoreWork(sh.after);
  if (sh.planes) cut.setPlanes(sh.planes.after);
  if (sh.variant) variants?.markOpen(sh.variant.after, false);
  return 'done';
}
/** The words for a step in Undone: … and Redone: … */
const stepWhat = (s: HistoryStep) => s.what ?? lowerFirst(stepLook(s).label);

/** Undoes the last step done, whatever it was; `quiet`: says nothing (a click in History says where it went). */
function undoAny(quiet = false): boolean {
  backToEdited();
  for (;;) {
    const s = timeline.lastDone();
    if (!s) {
      if (!quiet) status(savedSteps.length ? 'Nothing more to undo: the steps above were done before the project was opened, or are too far back.' : 'Nothing to undo.');
      return false;
    }
    const r = undoStep(s);
    if (r === 'gone') { timeline.remove(s); continue; }
    if (r === 'stuck') { if (!quiet) status('That step is too far back to undo: the paint keeps its last 100 steps.'); updateHistory(); return false; }
    timeline.back();
    updateHistory();
    if (!quiet && s.kind !== 'paint') status(`Undone: ${stepWhat(s)}. Redo puts it back.`);
    return true;
  }
}
function redoAny(quiet = false): boolean {
  backToEdited();
  for (;;) {
    const s = timeline.nextUndone();
    if (!s) { if (!quiet) status('Nothing to redo.'); return false; }
    const r = redoStep(s);
    if (r === 'gone') { timeline.remove(s); continue; }
    timeline.forward();
    updateHistory();
    if (!quiet && s.kind !== 'paint') status(`Redone: ${stepWhat(s)}.`);
    return true;
  }
}
/** Goes back or forward to just after `target` (null: the model as opened, or as the project was opened), a click in History. */
function historyGo(target: HistoryStep | null) {
  if (applyBar.open || jobs.busy || stroke) { status('Finish what is under way first (Apply or Cancel over the view).'); return; }
  let guard = timeline.length + 2;
  const at = () => (target ? timeline.steps.indexOf(target) + 1 : 0);
  while (guard-- > 0) {
    const want = at();
    if (target && want === 0) break;
    const k = timeline.moveTo(want);
    if (k === 0) break;
    if (!(k < 0 ? undoAny(true) : redoAny(true))) break;
  }
  const now = timeline.lastDone();
  status(now ? `Back to: ${stepLook(now).label}. Redo, or a click on a later step, goes forward again.` : timeline.length ? 'Back to the model as it was opened. Redo, or a click on a later step, goes forward again.' : 'Nothing to go back to.');
}
function dropOther() { dropSlot(other); other = null; }

/** Shows the original or the watertight model. */
function show(which: 'original' | 'finished') {
  compare(false);
  if (which === shown || !loaded || !other) return;
  switching = true;
  try { swap(which); } finally { switching = false; }
}
function swap(which: 'original' | 'finished') {
  if (!loaded || !other) return;
  const now: Slot = { loaded, paint, picker, look, palette, names };
  const s = other;
  other = now;
  takeIn(s, which);
}
/** Shows `s` in place of the slot shown (which the caller keeps or drops) as the original or the watertight model. */
function takeIn(s: Slot, which: 'original' | 'finished') {
  if (!loaded) return;
  stage.content.remove(loaded.textured.object);
  if (paint) stage.content.remove(paint.object);
  loaded = s.loaded; paint = s.paint; picker = s.picker;
  palette = s.palette;
  names = s.names;
  active = Math.min(active, palette.length - 1);
  stage.content.add(loaded.textured.object);
  if (paint) { stage.content.add(paint.object); paint.setPalette(palette, names); }
  loaded.textured.setLooks(looks(loaded));
  shown = which;
  faceMapCache = null;
  applyTransform(false);
  setLook(paint ? s.look : 'original');
  if (tab === 'paint') { ensurePaint(); setLook('painted'); }
  renderMaterials();
  renderPalette();
  updatePaintInfo();
  renderFinish();
  cut.render();
  updateButtons();
  setMouse();
}

/** a number box on the Repair tab, kept in range (`d` when empty or not above 0) */
function finishNumber(id: string, lo: number, hi: number, d: number) { const v = Number($<HTMLInputElement>(id).value); return Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, v)) : d; }

/** Make watertight's own settings; the repairs below it (gaps, loose bits, hollow, a flat bottom, a base) are made on the edited model on their own (repairOf). */
function finishSettings(): FinishSettings {
  return {
    ...FINISH_DEFAULTS,
    sheet: finishNumber('finish-sheet', 0.2, 20, FINISH_DEFAULTS.sheet),
    fillHollows: $<HTMLInputElement>('finish-hollows').checked,
    capBottoms: $<HTMLInputElement>('finish-bottoms').checked,
  };
}
/** Make watertight's own settings in `s` (a FinishSettings, or one kept as JSON), to tell whether the edited model was made with others. */
function watertightKey(s: Partial<FinishSettings> | string): string {
  let o: Partial<FinishSettings> = {};
  try { o = typeof s === 'string' ? JSON.parse(s) : s; } catch { /* none */ }
  return JSON.stringify([o.sheet, o.fillHollows, o.capBottoms]);
}
const madeWithOthers = (info: FinishInfo) => watertightKey(info.request) !== watertightKey(finishSettings());

/** The base chosen under Add a base. */
const baseShape = (): 'round' | 'square' => ($('finish-base').querySelector<HTMLButtonElement>('button.active')?.dataset.base === 'square' ? 'square' : 'round');
function setBaseShape(shape: unknown) {
  if (shape !== 'round' && shape !== 'square') return;
  for (const b of $('finish-base').querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('active', b.dataset.base === shape);
}

/** The repair a section of the Repair tab makes, with its values as they are. */
function repairOf(kind: string | undefined): RepairOp | null {
  switch (kind) {
    case 'closeGaps': return { kind, width: finishNumber('finish-gap-mm', 0.1, 20, 1) };
    case 'removeLoose': return { kind, percent: finishNumber('finish-loose-pct', 0.1, 100, 1) };
    case 'hollow': return {
      kind, wall: finishNumber('finish-hollow-wall', 0.4, 20, 2),
      drainHoles: Math.round(Math.max(0, Math.min(2, Number($<HTMLInputElement>('finish-drain-holes').value) || 0))),
      drainDiameter: finishNumber('finish-drain-d', 0.5, 20, FINISH_DEFAULTS.drainDiameter),
    };
    case 'flatten': return { kind, depth: finishNumber('finish-flatten-mm', 0.1, 50, 0.6) };
    case 'base': return { kind, shape: baseShape(), height: finishNumber('finish-base-height', 0.4, 30, FINISH_DEFAULTS.baseHeight), margin: Math.max(0, Math.min(50, Number($<HTMLInputElement>('finish-base-margin').value) || 0)) };
    default: return null;
  }
}

/** The Finish tab's settings as they were last time. */
function loadFinishSettings() {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(localStorage.getItem(FINISH_KEY) ?? '{}'); } catch { /* the defaults */ }
  for (const [id, v] of Object.entries(saved)) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el || el.tagName !== 'INPUT') continue;
    if (el.type === 'checkbox') el.checked = !!v; else if (typeof v === 'string' || typeof v === 'number') el.value = String(v);
  }
  setBaseShape(saved.base);
}
function saveFinishSettings() {
  const out: Record<string, unknown> = {};
  for (const el of $('tab-finish').querySelectorAll<HTMLInputElement>('input')) out[el.id] = el.type === 'checkbox' ? el.checked : el.value;
  out.base = baseShape();
  try { localStorage.setItem(FINISH_KEY, JSON.stringify(out)); } catch { /* not kept */ }
}
for (const el of $('tab-finish').querySelectorAll<HTMLInputElement>('input')) el.addEventListener('change', () => { saveFinishSettings(); renderFinish(); });
for (const b of $('finish-base').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => { setBaseShape(b.dataset.base); saveFinishSettings(); renderFinish(); };
for (const b of $('tab-finish').querySelectorAll<HTMLButtonElement>('button[data-repair]')) b.onclick = () => { const op = repairOf(b.dataset.repair); if (op) void applyRepair(op); };
holdToCompare($('finish-compare'));
$('finish-back').onclick = () => void workFromOriginal();
// Original | Edited under the view: Original shows the model as opened, to compare (until Edited, or any change)
$('show-original').onclick = () => {
  if (applyBar.state === 'preview') { applyBar.compare(true); return; }
  if (hasSteps() && !latched) { compare(true, true); if (comparing) status('Showing the model as you opened it, to compare.'); }
};
$('show-edited').onclick = () => {
  if (applyBar.state === 'preview') { applyBar.compare(false); return; }
  if (comparing) { compare(false); status('Showing the model after every step so far.'); }
};

// ---------- the model as opened, for Original ----------
// Original under the view shows the model as it was opened: its shape and
// textures before any step in History (no pose, paint, repair, remesh or
// cut). It is kept aside when the model opens (from a project: the model as
// imported, which the project keeps once it was posed or repaired, or the
// model before its first remesh step) and drawn only while it shows, at the
// size and turn of the model now, so the two line up. Nothing is ever done
// on it: the work stays on the models History holds.
/** the model as opened: its vertices as they came, and what each material shows */
let openedModel: { model: ImportedModel; original: Float32Array; pictures: (Picture | null)[]; use: Use[] } | null = null;
/** it drawn, while kept (`key`: the size, turn and look it was drawn with) */
let openedView: { loaded: Loaded; key: string } | null = null;
/** Keeps the model as opened aside, for Original: copies of what the work may change in place. */
function keepOpened(model: ImportedModel, original: Float32Array, pictures: (Picture | null)[], use: Use[]) {
  dropOpened();
  const { paint: _paint, ...rest } = model;
  openedModel = {
    model: { ...rest, materials: model.materials.map((m) => ({ ...m })), mesh: { positions: new Float32Array(0), triangles: model.mesh.triangles } },
    original: original.slice(), pictures: pictures.slice(), use: use.slice(),
  };
}
function dropOpened() {
  if (!openedView) return;
  stage.content.remove(openedView.loaded.textured.object);
  openedView.loaded.textured.dispose();
  openedView = null;
}
/** The model as opened, placed at the size and turn of the model shown (the watertight one's own on top of the original's), drawn as the bar under the view says. */
function openedNow(): Loaded | null {
  const m = openedModel, o = originalSlot();
  if (!m || !o) return null;
  const f = shown === 'finished' ? loaded : null;
  const turn = f ? multiply(f.turn, o.turn) : o.turn.slice(), scale = (f ? f.scale : 1) * o.scale;
  const key = `${turn.join()}:${scale}:${surface}`;
  if (openedView?.key === key) return openedView.loaded;
  if (!openedView) {
    const model: ImportedModel = { ...m.model, mesh: { positions: new Float32Array(m.original.length), triangles: m.model.mesh.triangles } };
    const l: Loaded = { id: 0, version: 0, model, original: m.original, turn, scale, pictures: m.pictures, use: m.use, textured: null as unknown as TexturedView };
    place(l);
    l.textured = new TexturedView(model, looks(l));
    openedView = { loaded: l, key };
  } else {
    const l = openedView.loaded;
    l.turn = turn; l.scale = scale;
    place(l);
    l.textured.moved();
    l.textured.setLooks(looks(l));
    openedView.key = key;
  }
  return openedView.loaded;
}

/**
 * Comparing: the model as opened is shown in place of the work, which stays
 * as it is (nothing else changes, so nothing can be painted on the model as
 * opened by mistake). Held (Hold to compare), it lasts while the button is
 * down; latched (Original under the view), until Edited is pressed or
 * something would change the model.
 */
let comparing = false;
/** Original is pressed under the view: the compare stays until Edited or a change */
let latched = false;
function compare(on: boolean, latch = false) {
  if (!on) latched = false;
  if (on && (!loaded || !hasSteps())) return;
  if (on === comparing) { if (on && latch) latched = true; renderShowBar(); return; }
  const o = on ? openedNow() : openedView?.loaded ?? null;
  if (on && !o) { status('The model as opened is not kept for this project, so there is nothing to compare with.'); return; }
  if (on && latch) latched = true;
  comparing = on;
  if (o) {
    if (on) { stage.content.add(o.textured.object); o.textured.object.visible = true; } else stage.content.remove(o.textured.object);
  }
  if (on) { loaded!.textured.object.visible = false; if (paint) { paint.object.visible = false; paint.showBrush(null, 0); } }
  view.classList.toggle('comparing', on);
  $('compare-note').classList.toggle('hidden', !on);
  $('compare-note').textContent = latched
    ? 'The model as you opened it, to compare: nothing can be changed on it. Edited shows it after every step again.'
    : 'The model as you opened it. Let go to see it after every step again.';
  renderShowBar();
  if (on) stage.render(); else setLook(look);
}
/** Lets go of a compare that is held, not one latched by Original. */
function releaseHold() { if (!latched) compare(false); }
/** Before a change while the original is shown to compare: the edited model shown again, and said so. */
function backToEdited(): boolean {
  if (!comparing) return false;
  compare(false);
  status('Back to Edited: Original is only for comparing, so changes go on the model as it is now.');
  return true;
}
/** A button that shows the original while it is held down (by the mouse, a finger, or Space or Enter). */
function holdToCompare(b: HTMLElement) {
  b.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); compare(true); } });
  b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); compare(true); } });
  b.addEventListener('keyup', releaseHold);
  b.addEventListener('blur', releaseHold);
}
for (const ev of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(ev, releaseHold);
// a change asked for in the panels or with the tools over the view (not going to another tab or opening a fold)
// goes back to the edited model first, so it is seen where it lands
for (const id of ['panel-body', 'view-tools', 'rtab-history']) for (const ev of ['click', 'change'] as const) $(id).addEventListener(ev, (e) => {
  if (!latched) return;
  const t = e.target as HTMLElement;
  if (t.closest('summary, [role="tab"], .tool-button, #finish-compare, #view-look') || !t.closest('button, input, select, textarea, label')) return;
  backToEdited();
}, { capture: true });

/** The edited model put away (asking first), so the original is the one worked on again. */
async function workFromOriginal() {
  if (!loaded || !other || shown !== 'finished' || jobs.busy) return;
  const lost = finishedWorkLost();
  const text = `The edited model is put away${lost ? `, and with it what you did on it: ${lost}` : ''}. You can then pose, repair or change the original, and Make watertight makes it again. Undo brings the edited model back.`;
  if (!(await ask('Start from original?', text, 'Start from original', 'work-original'))) return;
  if (!loaded || !other || shown !== 'finished') return;
  const before = holdWork();
  compare(false);
  show('original');
  dropOther();
  dropRelief('finished');
  finishInfo = null;
  finishedWork = 0;
  changes++;
  edited();
  renderFinish();
  updateButtons();
  recordStep('starting from the original', before, { label: 'Started from original', icon: 'reset' });
  status('Working on the original again: the watertight model is put away. Make watertight on Repair makes it again, or Undo brings it back.');
}

/** The original: the one shown, or the one put aside while the edited one is. */
const originalSlot = (): Loaded | null => (shown === 'original' ? loaded : other?.loaded ?? null);

function renderFinish() {
  renderChain();
  renderRepairs();
  const o = originalSlot();
  if (!o) { $('finish-check').textContent = 'Open a model first.'; $('finish-result').classList.add('hidden'); return; }
  // how far the original is from a closed solid (looked at once)
  o.check ??= openEdges(o.model.mesh);
  const { open, overused } = o.check;
  $('finish-check').textContent = !open && !overused
    ? 'Its surface is closed already, though parts may still cross inside it: making it watertight joins them into one solid.'
    : `It has ${open ? plural(open, 'open edge') : ''}${open && overused ? ' and ' : ''}${overused ? plural(overused, 'edge') + ' where more than two triangles meet' : ''}: slicers may print it with walls inside or holes.`;
  const box = $('finish-result');
  box.classList.toggle('hidden', !finishInfo);
  if (!finishInfo) return;
  const changed = finishInfo.from !== changes;
  const stale = changed || madeWithOthers(finishInfo);
  $('finish-stale').classList.toggle('hidden', !stale);
  $('finish-stale').textContent = changed
    ? 'The original changed since this was made (its size, rotation or paint): make it again to take that in.'
    : 'Made with other settings than these: make it again to see the change.';
  if (finishedWork) $('finish-stale').textContent += ' What you did on the edited model itself would be lost.';
  const f = shown === 'finished' ? loaded : other?.loaded;
  const P = f?.model.mesh.positions;
  let size = '';
  if (P) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    size = sizeLengths([hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]);
  }
  const r = finishInfo.out;
  const cm3 = (mm3: number) => (mm3 / 1000 >= 100 ? Math.round(mm3 / 1000).toLocaleString() : (mm3 / 1000).toPrecision(3));
  const rows: [string, string][] = [
    ['Triangles', `${finishInfo.triangles.toLocaleString()} (from ${finishInfo.before.toLocaleString()})`],
    ['Size', size],
    ['Volume', `${cm3(r.volume)} cm³`],
    ['Separate pieces', String(r.shells)],
  ];
  if (r.hollows) rows.push(['Hollows filled', String(r.hollows)]);
  if (r.gapVolume) rows.push(['Gaps closed', `${cm3(r.gapVolume)} cm³`]);
  if (r.looseRemoved) rows.push(['Loose bits removed', String(r.looseRemoved)]);
  $('finish-stats').replaceChildren(...rows.map(([k, v]) => h('li', null, h('span', null, k), h('b', null, v))));
  $('finish-notes').replaceChildren(...r.notes.map((n) => h('li', null, n)));
}

/** Asks a yes-or-no question in a dialog; resolves true for yes. */
function ask(title: string, text: string, yes: string, id: string): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const d = dialog(title, false, () => resolve(answer));
    d.element.id = id;
    d.body.append(h('p', null, text));
    d.footer.append(
      h('button', { type: 'button', id: `${id}-no`, onclick: () => d.close() }, 'Cancel'),
      h('button', { type: 'button', id: `${id}-yes`, class: 'primary', onclick: () => { answer = true; d.close(); } }, yes),
    );
  });
}

/** What making the watertight model again would throw away, in words, or '' when nothing. */
function finishedWorkLost(): string {
  const f = finishedSlot();
  if (!f || !finishedWork) return '';
  const stampCount = stamps.stackOf(f.paint)?.records.length ?? 0;
  const steps = stepsOn('finished');
  const repairs = steps.filter((x) => x.repair && !x.cut).map((x) => lowerFirst(x.what));
  const cuts = steps.filter((x) => x.cut).map((x) => lowerFirst(x.what));
  const relief = steps.length - repairs.length - cuts.length;
  const parts = [
    ...(repairs.length ? [`${repairs.length === 1 ? 'the repair' : `${repairs.length} repairs`} (${repairs.join('; ')})`] : []),
    ...(cuts.length ? [`${cuts.length === 1 ? 'the cut' : `${cuts.length} cuts`} (${cuts.join('; ')})`] : []),
    ...(relief ? [plural(relief, 'relief step')] : []),
    ...(stampCount ? [plural(stampCount, 'stamp')] : []),
    'the paint and changes made on it',
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
}

async function runFinish() {
  if (!loaded || jobs.busy) return;
  // it is made again from the original: what was done on the watertight model goes
  const lost = finishedWorkLost();
  if (lost && !(await ask('Make it watertight again?', `The edited model is made again from the original, so what you did on the edited model is replaced: ${lost}. Undo brings it back.`, 'Make it again', 'finish-again'))) return;
  if (!loaded || jobs.busy) return;
  const before = holdWork();
  const t0 = performance.now();
  progress('Making it watertight…', 0.01, () => jobs.cancel());
  status(`Making ${(originalSlot() ?? loaded).model.name} watertight…`);
  $<HTMLButtonElement>('finish-run').disabled = true;
  try {
    const out = await watertightNow((f, m) => progress(m, f));
    recordStep('making it watertight', before, { label: 'Made watertight', icon: 'watertight' });
    const secs = (performance.now() - t0) / 1000;
    notify('Made watertight.', {
      text: `${plural(loaded!.model.mesh.triangles.length / 3, 'triangle')}${out.shells > 1 ? `, ${out.shells} separate pieces` : ''} (${secs.toFixed(1)} s). Original under the view shows the model as opened.`,
      log: `Watertight in ${secs.toFixed(1)} s: ${plural(loaded!.model.mesh.triangles.length / 3, 'triangle')}${out.shells > 1 ? `, ${out.shells} separate pieces` : ''}. Original under the view shows the model as you opened it, to compare.`,
      undo: undoNext(),
    });
  } catch (e) {
    if (e instanceof Cancelled) status('Making it watertight stopped.');
    else notifyFailure("It couldn't be made watertight.", e, { text: 'The model is as it was.' });
  } finally {
    // the edited model made before stays the one worked on
    if (shown === 'original' && other) show('finished');
    progress(null);
    updateButtons();
  }
}

/**
 * Makes the edited model from the original, with Make watertight's settings
 * as they are (Make watertight, and a repair asked for before there is an
 * edited model), and shows it; throws when it can't be made. `at`: its
 * progress. The caller keeps the step for Undo and shows the edited model
 * again should it fail.
 */
async function watertightNow(at: (fraction: number, text: string) => void): Promise<FinishOutput> {
  // it is always made from the original
  if (shown === 'finished') show('original');
  const l = loaded!;
  const settings = finishSettings();
  const request = JSON.stringify(settings);
  const from = changes;
  // the paint under the stamps goes, and the stamps are laid on the watertight model afresh
  const stamped = stamps.stackOf(paint);
  const sent = paint ? (stamped?.records.length ? unstamped(paint, stamped.under) : { colour: paint.faceMaterial.slice(), codes: new Map(paint.codes) }) : null;
  const out = await jobs.finish(l.model.faceGroup, sent, settings, l.model.materials.length, at);
  at(0.99, 'Showing it…');
  await frame();
  dropOther();
  const m = out.model;
  dropRelief('finished');
  other = makeSlot(m, { name: l.model.name, format: `${l.model.format}, made watertight`, materials: l.model.materials.slice(), pictures: l.pictures.slice(), use: l.use.slice(), palette, names, look, from: l.model });
  // the original's stamps stay stamps on it
  if (stamped?.records.length && other.paint) carryStamps(stamped, stamps.stackOf(other.paint)!, { painted: 'under' });
  const model = other.loaded.model;
  const { model: _model, ...rest } = out;
  finishInfo = { request, from, out: rest, triangles: model.mesh.triangles.length / 3, before: l.model.mesh.triangles.length / 3 };
  show('finished');
  edited();
  finishedWork = 0;
  recipePanel?.watertight();
  return out;
}

// ---------- repairs on the edited model, one at a time ----------
// Close narrow gaps, Remove loose bits, Hollow it out, Cut the bottom flat
// and Add a base each make their repair on the edited model as it is now
// (finish.ts repairSolid, in the worker, its paint, stamps, UVs, materials
// and parts carried over by finish-map.ts) and put the result in its place,
// as a remesh step does: one step of Undo, listed under Model steps on
// History (after Made watertight, in order, with the remesh steps made on
// it), and kept by a project. With no edited model yet, it is made first.

/** what each repair does once the model is made watertight, for its section's text */
const REPAIR_THEN: Record<string, string> = { closeGaps: 'closes the gaps', removeLoose: 'removes the loose bits', hollow: 'hollows it out', flatten: 'cuts the bottom flat', base: 'adds the base' };
/** each repair while it is made, for the progress line */
/** each repair's icon in History */
const REPAIR_ICON: Partial<Record<RepairOp['kind'], IconName>> = { closeGaps: 'gap', removeLoose: 'loose', hollow: 'hollow', flatten: 'flatten', base: 'base', fillHollows: 'hollow', closeUnderside: 'flatten' };
/** a remesh step's icon in History, from its words */
function remeshIcon(what: string): IconName {
  const w = what.toLowerCase();
  return w.startsWith('refine') ? 'refine' : w.startsWith('displace') ? 'displace' : w.startsWith('simplif') ? 'simplify' : w.startsWith('bump') ? 'bump' : /relief|raised|sunk|colour/.test(w) ? 'relief' : 'remesh';
}
const REPAIR_DOING: Record<RepairOp['kind'], string> = { closeGaps: 'Closing narrow gaps', removeLoose: 'Removing loose bits', hollow: 'Hollowing it out', flatten: 'Cutting the bottom flat', base: 'Adding a base', fillHollows: 'Filling hollows', closeUnderside: 'Closing the underside' };
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** The repair buttons, and what they do first when there is no edited model yet. */
function renderRepairs() {
  const fin = !!finishedSlot();
  for (const b of $('tab-finish').querySelectorAll<HTMLButtonElement>('button[data-repair]')) {
    b.disabled = !loaded || jobs.busy;
    const when = $(b.id.replace(/-run$/, '-when'));
    when.classList.toggle('hidden', !loaded || fin);
    when.textContent = `There is no edited model yet: this first makes it watertight, with the settings under Make watertight, then ${REPAIR_THEN[b.dataset.repair ?? ''] ?? 'repairs it'}, in one go.`;
  }
}

/**
 * Makes a repair on the edited model (making it first, when there is none)
 * and puts the result in its place. Whether it changed the model: false when
 * the repair found nothing to do (said so, and nothing replaced or kept) or
 * failed.
 */
async function applyRepair(op: RepairOp): Promise<boolean> {
  if (!loaded || jobs.busy) return false;
  // the worker repairs the model shown: the edited one, not the original shown to compare
  backToEdited();
  if (shown === 'original' && other) show('finished');
  const before = holdWork();
  const what = repairDone(op);
  const first = !finishedSlot();
  const t0 = performance.now();
  progress(first ? 'Making it watertight…' : `${REPAIR_DOING[op.kind]}…`, 0.01, () => jobs.cancel());
  status(first ? `Making ${loaded.model.name} watertight, then ${lowerFirst(REPAIR_DOING[op.kind])}…` : `${REPAIR_DOING[op.kind]}…`);
  for (const b of $('tab-finish').querySelectorAll<HTMLButtonElement>('button[data-repair], #finish-run')) b.disabled = true;
  let made = false, applied = false;
  try {
    if (first) { await watertightNow((f, m) => progress(m, f * 0.5)); made = true; }
    const lo = made ? 0.5 : 0;
    const cur = finishedSlot()!;
    const l = cur.loaded;
    modelChanged();
    // a base or a hollow's inside is a material of its own (Base, Inside), painted colour 1
    const materials = l.model.materials.slice(), pictures = l.pictures.slice(), use = l.use.slice();
    const newName = op.kind === 'base' ? 'Base' : op.kind === 'hollow' ? 'Inside' : '';
    let baseMaterial = newName ? materials.findIndex((x) => x.name === newName) : 0;
    if (baseMaterial < 0) baseMaterial = materials.length;
    // the paint under the stamps goes, and the stamps are laid on the repaired model afresh
    const stamped = stamps.stackOf(cur.paint);
    const sent = cur.paint ? (stamped?.records.length ? unstamped(cur.paint, stamped.under) : { colour: cur.paint.faceMaterial.slice(), codes: new Map(cur.paint.codes) }) : null;
    const out = await jobs.repair(l.model.faceGroup, op, sent, baseMaterial, (f, m) => progress(m, lo + f * (1 - lo)), finishSettings().sheet);
    if (!out.changed) {
      notify('Nothing to change.', { text: `${made ? 'Made watertight. ' : ''}${out.notes.join(' ')}`, log: `${made ? 'Made watertight. ' : ''}Nothing to change: ${out.notes.join(' ')} The edited model is as it was.` });
      return false;
    }
    progress('Showing it…', 0.99);
    await frame();
    if (baseMaterial === materials.length && out.model.faceMaterial.includes(baseMaterial)) { materials.push({ name: newName, colour: [205, 205, 205] }); pictures.push(null); use.push('none'); }
    const next = makeSlot(out.model, { name: l.model.name, format: l.model.format, materials, pictures, use, palette: cur.palette, names: cur.names, look: cur.look, from: l.model });
    if (stamped?.records.length && next.paint) carryStamps(stamped, stamps.stackOf(next.paint)!, { painted: 'under' });
    const replaced = putFinished(next);
    reliefSteps.push({ what, on: 'finished', before: replaced, repair: true });
    // keep the model before the first step and the last few
    const mine = stepsOn('finished');
    for (let i = 1; i < mine.length - RELIEF_KEEP; i++) if (mine[i].before) { dropSlot(mine[i].before); mine[i].before = null; }
    edited();
    applied = true;
    recipePanel?.repaired(op);
    const secs = (performance.now() - t0) / 1000;
    notify(`${what}${made ? ', after making it watertight' : ''}.`, {
      text: `${out.notes.join(' ')} (${secs.toFixed(1)} s)`.trim(),
      log: `${what}${made ? ', after making it watertight' : ''} (${secs.toFixed(1)} s). ${out.notes.join(' ')} Ctrl+Z or Undo takes it back.`,
      undo: undoNext(),
    });
    return true;
  } catch (e) {
    const why = errorText(e);
    if (e instanceof Cancelled) status(first && !made ? 'Making it watertight stopped.' : made ? 'Made watertight; the repair stopped.' : 'The repair stopped: the edited model is as it was.');
    else notifyFailure(first && !made ? "It couldn't be made watertight." : made ? "Made watertight, but the repair couldn't be made." : "The repair couldn't be made.", e, { text: made ? undefined : 'The model is as it was.', log: first && !made ? `It couldn't be made watertight: ${why}` : made ? `Made watertight, but the repair couldn't be made: ${why}` : `The repair couldn't be made: ${why}` });
    return false;
  } finally {
    // the edited model stays the one worked on
    if (shown === 'original' && other) show('finished');
    if (made || applied) {
      const r = reliefSteps.at(-1);
      recordStep(applied ? (made ? `making it watertight, then ${lowerFirst(what)}` : lowerFirst(what)) : 'making it watertight', before,
        applied ? { label: made ? `Made watertight, ${lowerFirst(what.split(',')[0])}` : what.split(',')[0], title: made ? `Made watertight, then ${lowerFirst(what)}` : what, icon: REPAIR_ICON[op.kind] ?? 'repair', relief: r }
          : { label: 'Made watertight', icon: 'watertight' });
    }
    progress(null);
    updateButtons();
  }
}
$('finish-run').onclick = () => void runFinish();

// ---------- a cut, a step on the edited model ----------
// Cut it on Cut cuts the edited model as it is now (making it watertight
// first when there is none, as a repair does) into watertight pieces in the
// worker (cut.ts, their paint, stamps, UVs and materials carried over by
// finish-map.ts), joins them in place as one model, each piece a part named
// after it (cut-parts.ts), and puts it in the edited model's place, as a
// repair does: one step of Undo (its planes back on Cut with it), listed
// under Model steps on History with its own icon, kept by a project, and
// recorded by a recipe. Painting, texturing, remeshing and repairing then go
// on on the cut model; Original | Edited compares it with the model as
// opened, and Export's Each piece saves the pieces one by one.

const lastWords = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
/** The step's words: what it cut the model into. */
function cutWords(pieces: { kind: string }[], cuts: CutAsMade[]): string {
  const n = pieces.filter((p) => p.kind === 'piece').length, dowels = pieces.length - n;
  const joints = [...new Set(cuts.map((c) => ({ flat: 'flat', pegs: 'pegs', dowels: 'dowels', magnets: 'magnets', key: 'a key' })[c.joint.kind]))];
  return `Cut into ${plural(n, 'piece')}${dowels ? ` and ${plural(dowels, 'dowel')}` : ''}, ${plural(cuts.length, 'plane')}, ${joints.join(' and ')}`;
}

/**
 * Cuts the edited model (making it first, when there is none) with these
 * planes and puts the cut model in its place. What the cut noted, or null
 * when it failed or was stopped.
 */
async function applyCut(settings: CutSettings, cuts: CutAsMade[]): Promise<string[] | null> {
  if (!loaded || jobs.busy || !cuts.length) return null;
  backToEdited();
  if (shown === 'original' && other) show('finished');
  const before = holdWork();
  const planesBefore = cut.planesState();
  const first = !finishedSlot();
  const t0 = performance.now();
  progress(first ? 'Making it watertight…' : 'Cutting…', 0.01, () => jobs.cancel());
  status(first ? `Making ${loaded.model.name} watertight, then cutting it with ${plural(cuts.length, 'plane')}…` : `Cutting ${loaded.model.name} with ${plural(cuts.length, 'plane')}…`);
  $<HTMLButtonElement>('cut-run').disabled = true;
  let made = false, applied = false, what = '';
  try {
    if (first) { await watertightNow((f, m) => progress(m, f * 0.4)); made = true; }
    const lo = made ? 0.4 : 0;
    const cur = finishedSlot()!;
    const l = cur.loaded;
    modelChanged();
    // the cut faces and joints are a material of their own (Cut faces), painted colour 1
    const materials = l.model.materials.slice(), pictures = l.pictures.slice(), use = l.use.slice();
    let baseMaterial = materials.findIndex((x) => x.name === 'Cut faces');
    if (baseMaterial < 0) baseMaterial = materials.length;
    // the paint under the stamps goes, and the stamps are laid on the cut model afresh
    const stamped = stamps.stackOf(cur.paint);
    const sent = cur.paint ? (stamped?.records.length ? unstamped(cur.paint, stamped.under) : { colour: cur.paint.faceMaterial.slice(), codes: new Map(cur.paint.codes) }) : null;
    // a model cut before: each piece cut on its own
    const pieces = l.model.pieces?.length ? l.model.pieces : null;
    const out = await jobs.cut(`${l.id}:${l.version}:${pieces ? 'pieces' : 'solid'}`, l.model.faceGroup, true, finishSettings().sheet, settings, sent, baseMaterial,
      (f, m) => progress(m, lo + f * (1 - lo)), pieces);
    if (!out.pieces.some((p) => p.kind === 'piece')) throw new Error('nothing came out of it');
    progress('Showing it…', 0.99);
    await frame();
    const joined = joinPieces(out.pieces);
    if (baseMaterial === materials.length && joined.model.faceMaterial.includes(baseMaterial)) { materials.push({ name: 'Cut faces', colour: [205, 205, 205] }); pictures.push(null); use.push('none'); }
    const next = makeSlot(joined.model, { name: l.model.name, format: l.model.format, materials, pictures, use, palette: cur.palette, names: cur.names, look: cur.look, from: l.model });
    next.loaded.model.groupNames = joined.names;
    next.loaded.model.pieces = joined.info;
    if (stamped?.records.length && next.paint) carryStamps(stamped, stamps.stackOf(next.paint)!, { painted: 'under' });
    what = cutWords(out.pieces, cuts);
    const replaced = putFinished(next);
    reliefSteps.push({ what, on: 'finished', before: replaced, repair: true, cut: true });
    // keep the model before the first step and the last few
    const mine = stepsOn('finished');
    for (let i = 1; i < mine.length - RELIEF_KEEP; i++) if (mine[i].before) { dropSlot(mine[i].before); mine[i].before = null; }
    edited();
    applied = true;
    recipePanel?.cut(next.loaded.model.mesh.positions, cuts, settings.wall);
    cut.cutDone(out.notes);
    const secs = (performance.now() - t0) / 1000;
    const skipped = out.joints.reduce((a, j) => a + j.skipped, 0);
    notify(`${what.split(',')[0]}${made ? ', after making it watertight' : ''}.`, {
      tone: skipped ? 'warn' : 'done',
      text: `${skipped ? `${plural(skipped, 'joint')} left flat: there was no room for ${skipped === 1 ? 'it' : 'them'}. ` : ''}The pieces are listed in Scene; Each piece under Export saves them.`,
      log: `${what.split(',')[0]} in ${secs.toFixed(1)} s${made ? ', after making it watertight' : ''}${skipped ? `; ${plural(skipped, 'place')} left flat (see Cut)` : ''}. The pieces are parts of the model now, listed in Scene; Undo takes the cut back, and Each piece under Export saves them.`,
      undo: undoNext(),
    });
    return out.notes;
  } catch (e) {
    const why = errorText(e);
    if (e instanceof Cancelled) status(first && !made ? 'Making it watertight stopped.' : made ? 'Made watertight; cutting stopped.' : 'Cutting stopped: the model is as it was.');
    else notifyFailure(first && !made ? "It couldn't be made watertight." : "It couldn't be cut.", e, { text: 'The model is as it was.', log: first && !made ? `It couldn't be made watertight: ${why}` : `It couldn't be cut: ${why}` });
    return null;
  } finally {
    if (shown === 'original' && other) show('finished');
    if (made || applied) {
      const step = recordStep(applied ? (made ? `making it watertight, then ${lastWords(what)}` : lastWords(what)) : 'making it watertight', before,
        applied ? { label: made ? `Made watertight, ${lastWords(what.split(',')[0])}` : what.split(',')[0], title: what, icon: 'cut', relief: reliefSteps.at(-1) } : { label: 'Made watertight', icon: 'watertight' });
      if (applied && step?.shape) step.shape.planes = { before: planesBefore, after: cut.planesState() };
    }
    progress(null);
    updateButtons();
  }
}

/** A watertight model as a slot to show: its view, paint (in `palette`) and picker. */
function makeSlot(m: FinishedModel, o: { name: string; format: string; materials: ImportedModel['materials']; pictures: (Picture | null)[]; use: Use[]; palette: RGB[]; names: string[]; look: 'original' | 'painted'; from: ImportedModel }): Slot {
  const model: ImportedModel = {
    name: o.name, format: o.format, mesh: m.mesh, uvs: m.uvs, vertexColours: m.vertexColours,
    faceMaterial: m.faceMaterial, faceGroup: m.faceGroup, materials: o.materials, units: 'mm', notes: [], ...carried(o.from),
  };
  const fl: Loaded = { id: ++models, version: 0, model, original: model.mesh.positions.slice(), turn: IDENTITY.slice(), scale: 1, pictures: o.pictures, use: o.use, textured: null as unknown as TexturedView };
  fl.textured = new TexturedView(model, looks(fl));
  let fp: PaintView | null = null, fpick: Picker | null = null;
  if (m.paint) {
    fp = new PaintView(model.mesh, o.palette, o.names);
    fp.groups = model.faceGroup;
    fp.restore(m.paint.colour, m.paint.codes);
    fp.onChange = onPaintChange;
    fpick = new Picker(stage.renderer, fp);
  }
  return { loaded: fl, paint: fp, picker: fpick, look: fp ? o.look : 'original', palette: o.palette.slice(), names: o.names.slice() };
}

// ---------- the Relief tab (relief-tab.ts) ----------
// Each relief applied puts a new model in place of the one shown: the
// watertight model, or the model as opened (Refine mesh, Displace, Simplify);
// History keeps the models before them for Undo, and the one before the
// first is kept here too (and by a project), so the model can go back before
// them when History can't. Each step belongs to the one it was made on.
const RELIEF_KEEP = 0;
type ReliefOn = 'original' | 'finished';
/** the remesh steps, and the repairs made on the edited model (Repair tab), in the order made */
let reliefSteps: ModelStep[] = [];
/** The relief steps made on `on` (both when not given) forgotten. */
function dropRelief(on?: ReliefOn) {
  for (const s of reliefSteps) if (!on || s.on === on) dropSlot(s.before);
  reliefSteps = on ? reliefSteps.filter((s) => s.on !== on) : [];
}
const stepsOn = (on: ReliefOn) => reliefSteps.filter((s) => s.on === on);
/** The model as opened replaced by `next` (shown); returns the one it replaces. */
function putOriginal(next: Slot): Slot {
  const before: Slot = { loaded: loaded!, paint, picker, look, palette, names };
  switching = true;
  try { takeIn(next, 'original'); } finally { switching = false; }
  // a watertight model made before shows as out of date
  changes++;
  lastPaint = null;
  renderFinish();
  return before;
}
/** The watertight slot now (shown or put aside). */
const finishedSlot = (): Slot | null => (shown === 'finished' && loaded ? { loaded, paint, picker, look, palette, names } : other);
function putFinished(next: Slot): Slot | null {
  if (shown === 'finished') show('original');
  const before = other;
  other = next;
  show('finished');
  return before;
}
/** the model is hidden while a Remesh preview shows in its place */
let modelHidden = false;
function hideModel(hidden: boolean) {
  modelHidden = hidden;
  if (!loaded) return;
  if (hidden) {
    loaded.textured.object.visible = false;
    if (paint) paint.object.visible = false;
    stage.render();
  } else setLook(look);
}
/** A paint's colours with what is under its stamps in their place: for a model made again, the stamps laid on it afresh. */
function unstamped(p: PaintView, under: Map<number, FaceState>): { colour: Uint8Array; codes: Map<number, string> } {
  const colour = p.faceMaterial.slice(), codes = new Map(p.codes);
  for (const [f, s] of under) { colour[f] = s.m; if (s.code) codes.set(f, s.code); else codes.delete(f); }
  return { colour, codes };
}
/** Whether a stamp is raised or sunk (its layers or border), so relief made it part of the shape. */
const hasRelief = (r: StampRecord) => !!r.relief?.some((x) => x !== 0) || !!r.border?.relief;
const reliefTab: ReliefTab = new ReliefTab({
  selection: () => selectTool.selection(),
  undoNext,
  stage, jobs,
  target: () => (loaded ? { id: loaded.id, model: loaded.model, paint, stamps: stamps.stackOf(paint), watertight: shown === 'finished' } : null),
  hasWatertight: () => !!finishedSlot(),
  showWatertight: () => { show('finished'); reliefTab.render(); },
  goFinish: () => setTab('repair'),
  palette: () => palette,
  nameOf,
  replace: (m, what) => {
    const on: ReliefOn = shown;
    const work = holdWork();
    const cur: Slot = on === 'finished' ? finishedSlot()! : { loaded: loaded!, paint, picker, look, palette, names };
    const l = cur.loaded;
    const next = makeSlot(m, { name: l.model.name, format: l.model.format.includes('relief') ? l.model.format : `${l.model.format}, with relief`, materials: l.model.materials, pictures: l.pictures, use: l.use, palette: cur.palette, names: cur.names, look: cur.paint ? 'painted' : cur.look, from: l.model });
    // stamps stay stamps on it, but those raised or sunk are part of its shape now
    const from = stamps.stackOf(cur.paint);
    if (from?.records.length && next.paint) carryStamps(from, stamps.stackOf(next.paint)!, { keep: (r) => !hasRelief(r) });
    hideModel(false);
    const before = on === 'finished' ? putFinished(next) : putOriginal(next);
    reliefSteps.push({ what, on, before });
    // keep the first model and the last few
    const mine = stepsOn(on);
    for (let i = 1; i < mine.length - RELIEF_KEEP; i++) if (mine[i].before) { dropSlot(mine[i].before); mine[i].before = null; }
    edited();
    updateButtons();
    recordStep(what, work, { label: what.replace(/ \(.*$/, ''), title: what, icon: remeshIcon(what), relief: reliefSteps.at(-1) });
    return next.loaded.id;
  },
  addTexture: (t) => {
    // the models it may be displaced on: the one shown, the other, and those before their relief steps
    const models = [loaded?.model, other?.loaded.model, ...reliefSteps.map((s) => s.before?.loaded.model)].filter((m): m is ImportedModel => !!m);
    const all = models.flatMap((m) => m.textures ?? []);
    // a name of its own: another picture by that name gets a number
    const given = t.texture.name;
    let name = given;
    for (let k = 2; all.some((x) => x.texture.name === name); k++) name = `${given} (${k})`;
    const entry = { ...t, texture: { ...t.texture, name } };
    for (const m of new Set(models)) m.textures = [...(m.textures ?? []), entry];
    return name;
  },
  hideModel,
  // side by side shows the paint on the preview
  look: () => ({ kind: sideBySide?.enabled || look === 'painted' ? 'painted' : surface === 'textured' ? 'textured' : surface, materials: loaded ? looks(loaded) : [] }),
  status,
  // on Remesh a job's progress shows in the Apply bar over the view, with Stop
  progress: (t, f, stop) => (tab === 'relief' || applyBar.state === 'busy' ? applyBar.busy(t, f, stop) : progress(t, f, stop)),
});
/**
 * The model shown put back as it was before its first remesh or repair step
 * (kept with it, and by a project), as a step of History: for when History
 * can't reach back that far (a project opened, or the step too far back).
 */
function reliefRestart(): boolean {
  const on: ReliefOn = shown;
  const first = stepsOn(on)[0];
  if (!first?.before || applyBar.open || jobs.busy) return false;
  const work = holdWork();
  reliefTab.discard();
  hideModel(false);
  dropSlot(on === 'finished' ? putFinished(first.before) : putOriginal(first.before));
  first.before = null;
  dropRelief(on);
  edited();
  updateButtons();
  const what = `back to before ${lowerFirst(first.what.replace(/ \(.*$/, ''))}`;
  recordStep(what, work, { label: upperFirst(what), icon: 'reset' });
  status(`${upperFirst(what)}. Undo takes you forward again.`);
  return true;
}
$('history-restart').onclick = () => void reliefRestart();
/** The first remesh or repair step of the model shown, when History can't take it back but its model before is kept. */
function restartable(): ModelStep | null {
  const first = stepsOn(shown)[0];
  if (!first?.before) return null;
  return timeline.steps.slice(0, timeline.done).some((s) => s.relief?.before === first.before) ? null : first;
}
// Displace's Show on the model: the maps, or the relief they make, drawn on the model shown (displace-view.ts)
const displaceView = new DisplaceView({
  selection: () => selectTool.selection(),
  stage,
  shown: () => (loaded ? { id: loaded.id, model: loaded.model, geometry: loaded.textured.geometry, order: loaded.textured.order } : null),
  inputs: () => reliefTab.displaceInputs(),
  hideModel,
});
reliefTab.displaceView = displaceView;
// a preview up or put away, or a job started or done: Original | Preview, and the tools that wait for it
applyBar.onChange = () => updateButtons();
loadFinishSettings();

// ---------- cutting it into pieces ----------
/** The model shown, as the Cut tab cuts it. */
function cutSource(): CutSource | null {
  if (!loaded) return null;
  // the edited model is the one cut; while the original is shown to compare, it is still the one
  return {
    key: `${loaded.id}:${loaded.version}`, edits: paintEdits, watertight: shown === 'finished',
    model: loaded.model, target: loaded.textured.object,
    paint: paint ? { faceMaterial: paint.faceMaterial, codes: paint.codes } : null,
    palette, names: palette.map((_, i) => names[i] ?? ''), looks: looks(loaded), sheet: finishSettings().sheet,
  };
}
const cut = new CutTab({ stage, jobs, source: cutSource, status, progress, changed: () => { edited(); updateButtons(); }, cut: (settings, cuts) => applyCut(settings, cuts) });
// the extra paint tools and rules (symmetry, protect, tips, line, shape, band, height, pattern, parts, clean up): tools/paint-tools.ts
const tools = new PaintTools({
  stage, paint: () => paint, picker: () => picker, active: () => active, palette: () => palette, colourName: (i) => nameOf(i), status,
  canPaint: (e) => tab === 'paint' && !!paint && !!picker && e.button === 0 && !moving() && !selectTool.selecting(),
  stepAside: () => setTool('extra'),
  painted: () => { updatePaintInfo(); updateHistory(); },
  paletteChanged: () => { takePalette(); renderPalette(); updatePaintInfo(); updateHistory(); },
  symmetryChanged: () => { renderHint(); updateHover(); },
  selection: () => selectTool.selection(),
  hidden: () => selectTool.hiddenFaces(),
  select: (faces, text) => selectTool.setSelection(faces, text),
});

// ---------- posing and cleaning ----------
// The Pose and Clean tabs (pose-tab.ts, clean-tab.ts) make the original model
// again from the model as imported (source.ts): posed, models attached, the
// clean-up's steps done. It then takes the place of the one open, its paint
// carried onto the faces that remain, and the watertight model and pieces
// made before show as out of date.
const sources = new SourceControl({
  stage, view, status, progress: (text, fraction) => progress(text, fraction),
  model: () => (loaded && shown === 'original' ? loaded : null),
  blocked: () => (!loaded ? 'Open a model first.' : shown !== 'original' ? 'Pose, Repair and leaving parts out change the original, and the edited model is made from it: use Start from original under History, on the right, first, then make it watertight again.' : null),
  original: () => originalSlot()?.source ?? null,
  cutModel: () => (loaded && shown === 'finished' && loaded.model.pieces?.length ? { model: loaded.model, pieces: loaded.model.pieces } : null),
  session: () => (loaded && shown === 'original' ? (loaded.source ??= freshSession(loaded.model, loaded.original)) : null),
  paint: () => (paint ? { faceMaterial: paint.faceMaterial, codes: paint.codes } : null),
  apply: (model, p, faceMap) => replaceModel(model, p, faceMap),
  preview: (positions) => previewModel(positions),
  before: (what) => { poseCleanBefore = { what, work: holdWork() }; },
});
const poseTab = new PoseTab(sources);
const cleanTab = new CleanTab(sources);
// Select, in every workspace with the bar over the view: one selection of the model shown, which Paint, Texture and
// Remesh keep to; on the original removed, made a part or kept (select-tool.ts). Faces hidden in the view.
const selectTool = new SelectTool(sources, {
  moving: () => moving(), mouseChanged: () => { setMouse(); cleanTab.parts.showPicked(); },
  partPicked: (g, how) => cleanTab.parts.mark(g, how),
  shown: () => loaded,
  changed: () => selectionChanged(),
  hiddenChanged: (hidden) => applyHidden(hidden),
  takeOver: () => {
    // one tool on the model at a time: Measure, Lay flat, the part handles and the rings put down
    if (measurer?.active) setMeasuring(false);
    if (layFlat?.active) void layFlat.setActive(false);
    handles?.setMode(null);
    if (smarts?.orient.free) smarts.orient.setFree(false);
    paint?.showBrush(null, 0);
  },
});
/** The selection changed: its size in the status bar, Paint's Fill the selection, the view's hint. */
function selectionChanged() {
  const n = selectTool.countText(), hid = selectTool.hiddenCount();
  const el = $('select-stats');
  const text = [n ? `${n} selected` : '', hid ? `${plural(hid, 'face')} hidden` : ''].filter(Boolean).join(' · ');
  el.textContent = text;
  el.title = text ? `${text}. Paint, Texture and Remesh keep to the selection.` : '';
  el.classList.toggle('hidden', !text);
  $('bucket-selection-row').classList.toggle('hidden', !n);
  $('relief-refine-run').textContent = n ? 'Refine selection' : 'Preview refined mesh';
  $('relief-simplify-run').textContent = n ? 'Simplify selection' : 'Preview simplified';
  $('relief-displace-run').textContent = n ? 'Displace selection' : 'Preview displace';
  $('relief-texture-run').textContent = n ? 'Bump selection' : 'Preview bump mesh';
  if (displaceView.shown) displaceView.changed(false);
  $('paint-textures').textContent = n ? 'Paint selection from textures' : 'Paint from textures';
  renderHint();
}
/** The faces hidden in the view (null: none): the textured and painted views, and what Measure can click, leave them out. */
function applyHidden(hidden: Uint8Array | null) {
  if (loaded) loaded.textured.setHidden(hidden);
  paint?.setHidden(hidden);
  faceMapCache = null;
  cleanTab.parts.render();
  selectionChanged();
  stage.render();
}
// Scene's parts: their faces selected under Select on Model; renames and merges recorded by a recipe (scene-parts.ts)
cleanTab.parts.faceSelecting = () => selectTool.selecting();
cleanTab.parts.onSelectFaces = async (faces, what) => { if (!VIEW_TOOLS_TABS.includes(tab)) setTab('model'); await selectTool.selectFaces(faces, what); };
// the eye on each row of Scene: the part hidden in the view, or shown again (the model keeps it)
cleanTab.parts.hiddenGroups = (groups) => selectTool.groupHidden(groups);
cleanTab.parts.onHide = (groups, hide, name) => selectTool.setGroupHidden(groups, hide, name);
cleanTab.parts.onShowOnly = (groups) => selectTool.showOnlyGroups(groups);
cleanTab.parts.onVariant = () => void variants?.keep();
cleanTab.parts.onRecipe = (step) => recipePanel?.partStep(step);
// handles on the parts selected in Scene: move, turn, size, drop to the bed, each a step on the original (part-handles.ts)
handles = new PartHandles({
  stage, parts: cleanTab.parts,
  model: () => (loaded && shown === 'original' ? loaded : null),
  status,
  changed: () => renderHint(),
  takeOver: () => {
    if (measurer?.active) setMeasuring(false);
    if (layFlat?.active) void layFlat.setActive(false);
    variants?.endCompare();
    // the rings of Rotate in the view go down by themselves (see checkRings)
  },
});

/** Words in the doing (Turning Hips) as done (Turned Hips), for History. */
function done(what: string): string {
  const past: [RegExp, string][] = [
    [/^Posing it /, 'Posed '], [/^Turning /, 'Turned '], [/^Mirroring /, 'Mirrored '], [/^Putting (.*) back$/, 'Put $1 back'], [/^Attaching /, 'Attached '],
    [/^Taking (.*) off$/, 'Took $1 off'], [/^Taking a step away$/, 'Step taken away'], [/^Moving /, 'Moved '], [/^Placing /, 'Placed '], [/^Leaving /, 'Left '],
    [/^Putting /, 'Put '], [/^Removing /, 'Removed '], [/^Finding /, 'Found '], [/^Renaming /, 'Renamed '], [/^Merging /, 'Merged '], [/^Keeping /, 'Kept '], [/^Showing /, 'Showed '],
  ];
  for (const [re, to] of past) if (re.test(what)) return what.replace(re, to);
  return what;
}

/** A Pose or Repair step's name and icon in History, from what it changed: the repair it added (with its × there), the pose, a part shown or left out. */
function sourceStepLook(what: string, was: SourceState | undefined, now: SourceState | undefined): { label: string; icon: IconName; ops?: CleanOp[] } {
  const a = was?.clean.steps ?? [], b = now?.clean.steps ?? [];
  const added = b.filter((op) => !a.includes(op)), removed = a.filter((op) => !b.includes(op));
  if (added.length === 1 && !removed.length) return { label: stepLabel(added[0]), icon: stepIcon(added[0]), ops: added };
  if (added.length > 1 && !removed.length) return { label: done(what), icon: 'quick', ops: added };
  if (removed.length && !added.length) return { label: `Taken away: ${removed.length === 1 ? stepLabel(removed[0]) : plural(removed.length, 'repair')}`, icon: 'close' };
  if (was && now && JSON.stringify(was.pose) !== JSON.stringify(now.pose)) return { label: done(what), icon: 'pose' };
  if (was && now && was.attachments !== now.attachments) return { label: done(what), icon: 'attach' };
  if (was && now && was.clean.partsOff.join() !== now.clean.partsOff.join()) return { label: done(what), icon: now.clean.partsOff.length > was.clean.partsOff.length ? 'eyeOff' : 'eye' };
  return { label: done(what), icon: 'repair' };
}

/** the work before the Pose or Clean tab makes the model again, for Undo */
let poseCleanBefore: { what: string; work: WorkState | null } | null = null;

/** The original model made again by the Pose or Clean tab, shown in place of the one open with `p` (its paint carried) on it. */
async function replaceModel(model: ImportedModel, p: FacePaint | null, faceMap?: Int32Array) {
  if (!loaded) return;
  const l = loaded;
  // the stamps, to put back on the faces they lie on (moved with the pose, renumbered by the clean-up)
  const stack = stamps.stackOf(paint);
  const kept = stack && stack.records.length ? { records: stack.records.slice(), under: stack.under } : null;
  // relief made on the model before it was posed or cleaned can't be undone into it
  dropRelief('original');
  // the textures read already, and how each material was painted, kept; an attached model's read now
  const read = new Map<Uint8Array, Picture | null>();
  l.model.materials.forEach((m, i) => { if (m.texture?.bytes) read.set(m.texture.bytes, l.pictures[i]); });
  const useOf = new Map(l.model.materials.map((m, i) => [m.name, l.use[i]]));
  const pictures: (Picture | null)[] = [];
  for (const m of model.materials) {
    const bytes = m.texture?.bytes;
    if (bytes && !read.has(bytes)) {
      try { read.set(bytes, await jobs.decode(m.texture!.name, bytes)); } catch (e) { read.set(bytes, null); m.note = `${m.texture!.name} couldn't be read: ${errorText(e)}`; }
    }
    pictures.push(bytes ? read.get(bytes) ?? null : null);
  }
  if (loaded !== l) return;
  const use = model.materials.map((m, i): Use => useOf.get(m.name) ?? (pictures[i] ? 'texture' : m.colour ? 'colour' : 'none'));
  const painted = !!paint;
  // the model before is kept as it was, for Undo: not as the last preview left it
  if (previewed?.l === l) endPreview();
  const step = poseCleanBefore;
  poseCleanBefore = null;
  dropSlot({ loaded: l, paint, picker, look, palette, names });
  paint = null; picker = null;
  const nl: Loaded = { ...l, id: ++models, version: 0, model, original: model.mesh.positions.slice(), turn: l.turn.slice(), pictures, use, check: undefined, textured: null as unknown as TexturedView };
  // the selection and the faces hidden follow the faces onto the model made again
  selectTool.carry(l.model.mesh.triangles, model.mesh.triangles, faceMap);
  loaded = nl;
  place(nl);
  nl.textured = new TexturedView(model, looks(nl));
  stage.content.add(nl.textured.object);
  let baked = 0;
  if (painted && p) {
    ensurePaint();
    switching = true;
    try { paint!.restore(p.faceMaterial, p.codes); } finally { switching = false; }
    if (kept) {
      // a stamp whose face went (or turned its corners round) stays as paint
      const to = (f: number) => (faceMap && f >= 0 && f < faceMap.length ? faceMap[f] : -1);
      const records = kept.records.filter((r) => to(r.at.face) >= 0).map((r) => ({ ...r, at: { face: to(r.at.face), weights: r.at.weights } }));
      const under = new Map<number, FaceState>();
      for (const [f, st] of kept.under) if (to(f) >= 0) under.set(to(f), st);
      stamps.stackOf(paint)!.restore(records, under);
      baked = kept.records.length - records.length;
    }
  }
  lastPaint = null;
  if (baked) status(`${plural(baked, 'stamp')} became paint: ${baked === 1 ? 'the face it lay on was' : 'the faces they lay on were'} taken out or changed.`);
  setLook(paint ? look : 'original');
  applyTransform();
  renderMaterials();
  updatePaintInfo();
  renderFinish();
  cut.render();
  updateButtons();
  if (step) {
    const what = step.what.replace(/…$/, '');
    recordStep(what, step.work, sourceStepLook(what, step.work?.source?.state, nl.source?.state));
  }
}

/**
 * The model whose vertices a preview moved, and its vertices as they were:
 * put back when the preview ends, so the model kept for Undo is the model as
 * it stood (Undo showed the last preview of a bone turned, and the bone
 * lines, placed by its vertices, floated away from it).
 */
let previewed: { l: Loaded; original: Float32Array } | null = null;
/** Puts back the vertices a preview moved (the model is placed again from them where it is shown). */
function endPreview() {
  const p = previewed;
  previewed = null;
  if (p && p.l.original.length === p.original.length) p.l.original.set(p.original);
}

/** The original model's vertices moved for a moment (a bone being turned, an animation playing). */
function previewModel(positions: Float32Array) {
  if (!loaded || positions.length !== loaded.original.length) return;
  if (previewed?.l !== loaded) { endPreview(); previewed = { l: loaded, original: loaded.original.slice() }; }
  loaded.original.set(positions);
  place(loaded);
  loaded.textured.moved();
  paint?.moved();
  faceMapCache = null;
  placed++;
  section?.refresh(true);
  stage.render();
}

// ---------- the paint ----------
// each step of the paint shown is a step of History, in order with the others (the paint names it as it ends)
PaintModel.stepped = (m, id) => {
  if (m !== paint || !loaded) return;
  pushStep({ kind: 'paint', label: '', icon: 'paint', paint, id });
};
function ensurePaint() {
  if (paint || !loaded) return;
  paint = new PaintView(loaded.model.mesh, palette, names);
  paint.groups = loaded.model.faceGroup;
  paint.object.visible = look === 'painted';
  paint.onChange = onPaintChange;
  stage.content.add(paint.object);
  picker = new Picker(stage.renderer, paint);
  faceMapCache = null;
  const hidden = selectTool.hiddenFaces();
  if (hidden) paint.setHidden(hidden);
}

let infoTimer = 0;
function onPaintChange() {
  if (shown === 'original' && !switching) changes++;
  if (!switching) { paintEdits++; edited(); }
  stage.render();
  updateHistory();
  clearTimeout(infoTimer);
  infoTimer = window.setTimeout(updatePaintInfo, 250);
}

function setLook(l: 'original' | 'painted') {
  look = l;
  // while the original is shown to compare, the edited model stays hidden (compare(false) shows it as `look` says); so it does under a Remesh preview
  if (!comparing && !modelHidden) {
    if (loaded) loaded.textured.object.visible = l === 'original';
    if (paint) paint.object.visible = l === 'painted';
  }
  renderViewBar();
  stage.render();
  lookPanel.schedule();
}
/** Whether History holds a step past Opened: the work is not the model as opened (Edited lights up under the view). */
const hasSteps = () => !!loaded && (timeline.done > 0 || savedSteps.length > 0 || !!finishedSlot());

/** History's list: Opened, the steps a project kept, then every step in the order it was done (history-view.ts). */
function historyRows(): HistoryRow[] {
  if (!loaded) return [];
  const done = timeline.done;
  const o = openedModel?.model ?? originalSlot()?.model ?? loaded.model;
  const rows: HistoryRow[] = [];
  const atStart = done === 0;
  rows.push({
    key: 'opened', icon: 'opened', label: 'Opened', title: `${o.name}, ${o.format}`,
    state: savedSteps.length ? 'saved' : atStart ? 'current' : 'done',
    go: savedSteps.length ? undefined : () => historyGo(null),
  });
  savedSteps.forEach((st, i) => {
    const last = i === savedSteps.length - 1;
    rows.push({
      key: `saved-${i}`, icon: isIcon(st.icon) ? st.icon : 'history', label: st.label, at: st.at, note: didOf(st.ops),
      state: last ? (atStart ? 'current' : 'done') : 'saved',
      go: last ? () => historyGo(null) : undefined,
      remove: removal(st.ops),
    });
  });
  timeline.steps.forEach((st, i) => {
    let thumb: string | undefined;
    if (st.kind === 'paint') {
      const info = st.paint?.stepInfo(st.id!);
      if (!info) return;
      thumb = info.thumb;
    }
    const look = stepLook(st);
    rows.push({
      key: `step-${st.n}`, icon: look.icon, label: look.label, title: look.title, at: st.at, thumb, note: i < done ? didOf(st.ops) : undefined,
      state: i < done - 1 ? 'done' : i === done - 1 ? 'current' : 'undone',
      go: () => historyGo(st),
      remove: i < done ? removal(st.ops) : undefined,
    });
  });
  return rows;
}
/** What the repairs a step added did when the model was last made (a part removed, holes filled), while they are on it. */
function didOf(ops: CleanOp[] | undefined): string | undefined {
  const state = originalSlot()?.source?.state, rows = sources.rows;
  if (!ops?.length || !state || !rows) return undefined;
  const words = ops.map((op) => rows[state.clean.steps.indexOf(op)]?.text).filter((t): t is string => !!t);
  return words.length ? words.join('; ') : undefined;
}
/** The × of a step that added repairs, while they are all still on the model: it takes them away, keeping what came after. */
function removal(ops: CleanOp[] | undefined): HistoryRow['remove'] {
  const state = originalSlot()?.source?.state;
  if (!ops?.length || !state || !ops.every((op) => state.clean.steps.includes(op))) return undefined;
  return {
    blocked: sources.host.blocked(),
    run: () => {
      const s = sources.host.session()?.state;
      if (!s || !ops.every((op) => s.clean.steps.includes(op))) return;
      const kept = s.clean.steps.filter((op) => !ops.includes(op));
      // a part made by the step goes with it, left out or not
      const gone = ops.filter((op) => op.op === 'part' && !kept.some((k) => k.op === 'part' && k.group === op.group)).map((op) => op.group);
      void cleanTab.setClean({ partsOff: s.clean.partsOff.filter((g) => !gone.includes(g)), steps: kept }, 'Taking a step away');
    },
  };
}
/** The line under History's list. */
function historyInfo(): string {
  const listed = timeline.steps.filter((s) => s.kind !== 'paint' || !!s.paint?.stepInfo(s.id!)).length;
  const undone = timeline.length - timeline.done;
  const paints = new Set<PaintView>();
  for (const s of timeline.steps) if (s.paint && !disposed.has(s.paint)) paints.add(s.paint);
  let bytes = 0;
  for (const p of paints) bytes += p.historySize;
  const mb = bytes / (1024 * 1024);
  return `${plural(listed, 'step')} to undo${undone ? `, ${undone} undone (Redo brings ${undone === 1 ? 'it' : 'them'} back)` : ''}; the paint's take ${mb < 1 ? '< 1' : mb.toFixed(0)} MB. Undo reaches back 100 paint steps and the last ${SHAPE_LEAST} to ${SHAPE_MOST} changes to the shape.`;
}

/**
 * History's buttons and words: Hold to compare and Start from original, and
 * Back to before the first remesh or repair step when History can't reach it.
 * The list itself is drawn by the History panel.
 */
function renderChain() {
  const fin = finishedSlot();
  cleanTab.renderLists();
  selectTool.render();
  // comparing with the model as opened once there is a step; starting from the original again once there is an edited model
  $<HTMLButtonElement>('finish-compare').disabled = !hasSteps();
  $<HTMLButtonElement>('finish-back').disabled = !fin || !loaded;
  $('compare-info').textContent = !loaded ? 'Open a model first.'
    : `Original under the view shows the model as you opened it; Edited shows it after every step below.${fin ? ' Start from original puts the watertight model away, to pose or repair the model it was made from; Make watertight makes it again.' : ''}`;
  const back = restartable(), b = $<HTMLButtonElement>('history-restart');
  b.classList.toggle('hidden', !back);
  if (back) {
    const name = back.what.replace(/ \(.*$/, '');
    b.querySelector('.history-restart-name')!.textContent = `Back to before ${lowerFirst(name)}`;
    b.title = `Puts the ${shown === 'finished' ? 'watertight' : ''} model back as it was before ${lowerFirst(name)} and the steps after it, which Undo can no longer reach. Undo takes you forward again.`.replace('the  model', 'the model');
  }
  historyPanel.changed();
  scenePanel?.render();
}

/** Original | Edited under the view: which is shown. */
function renderShowBar() {
  const lit = hasSteps();
  litShown = lit;
  $('show-which').classList.toggle('hidden', !loaded);
  // while a tool's preview is up: Original | Preview, the model before it and the preview, to compare
  const previewing = !!loaded && applyBar.state === 'preview';
  $('show-edited').querySelector('.bar-name')!.textContent = previewing ? 'Preview' : 'Edited';
  if (previewing) {
    const o = $<HTMLButtonElement>('show-original'), e = $<HTMLButtonElement>('show-edited');
    const before = applyBar.comparing;
    o.classList.toggle('active', before);
    o.setAttribute('aria-pressed', String(before));
    e.classList.toggle('active', !before);
    e.setAttribute('aria-pressed', String(!before));
    e.disabled = false;
    o.title = 'The model as it is, before this tool: to compare with the preview';
    e.title = `The preview of ${applyBar.name}: Apply over the view keeps it`;
    return;
  }
  $('show-edited').title = lit ? 'Edited: the model after every step in History so far' : 'Edited lights up after the first step in History';
  const orig = !lit || comparing;
  const o = $<HTMLButtonElement>('show-original'), e = $<HTMLButtonElement>('show-edited');
  o.classList.toggle('active', orig);
  o.setAttribute('aria-pressed', String(orig));
  e.classList.toggle('active', !orig);
  e.setAttribute('aria-pressed', String(!orig));
  e.disabled = !lit;
  o.title = lit ? 'Original: the model as you opened it, to compare. Nothing can be changed on it while it shows' : 'Original: the model as you opened it. Nothing has been done to it yet';
}

/** The bar under the view: Textured, Untextured, Vertex colours (when the model has them) and Painted (when painted). */
function renderViewBar() {
  $('look').classList.toggle('hidden', !loaded);
  $('view-aids').classList.toggle('hidden', !loaded);
  const shownAs = look === 'painted' ? 'painted' : surface === 'textured' ? 'original' : surface;
  // side by side shows both: the textures and the paint
  const both = !!sideBySide?.enabled;
  for (const b of document.querySelectorAll<HTMLButtonElement>('#look button')) {
    const on = both ? b.dataset.look === 'original' || b.dataset.look === 'painted' : b.dataset.look === shownAs;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    if (b.dataset.look === 'vertex') b.disabled = !loaded?.model.vertexColours;
    if (b.dataset.look === 'painted') b.disabled = !paint;
  }
  renderShowBar();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#look button')) b.onclick = () => {
  const want = b.dataset.look!;
  // one look chosen: that look alone, not side by side
  if (sideBySide?.enabled) sideBySide.setOn(false);
  if (want === 'painted') { setLook('painted'); reliefTab.restyle(); return; }
  const next = want === 'original' ? 'textured' : (want as 'untextured' | 'vertex');
  if (next !== surface) {
    surface = next;
    if (loaded) loaded.textured.setLooks(looks(loaded));
    if (other) other.loaded.textured.setLooks(looks(other.loaded));
    // the model as opened, while Original shows it, takes the look too
    if (comparing) { openedNow(); stage.render(); }
  }
  setLook('original');
  reliefTab.restyle();
};

function updatePaintInfo() {
  historyPanel.changed();
  sideBySide?.update();
  markPainted();
  lookPanel.apply();
  if (!$('look-panel').classList.contains('hidden')) lookPanel.renderFinishes();
  const box = $('paint-info');
  const list = $('filaments');
  if (!paint) {
    box.textContent = loaded ? `${plural(loaded.model.mesh.triangles.length / 3, 'triangle')}, nothing painted yet.` : '';
    list.replaceChildren(h('li', { class: 'muted small' }, 'Nothing painted yet.'));
    return;
  }
  const leaves = paint.leafCount();
  box.textContent = `${plural(paint.count, 'triangle')}, ${paint.paintedFaces.toLocaleString()} painted other than colour 1`
    + (paint.codes.size ? `, ${paint.codes.size.toLocaleString()} split into ${plural(leaves - (paint.count - paint.codes.size), 'piece')}.` : '.')
    + (leaves > MANY_LEAVES ? ' That is a lot of paint for a slicer to read.' : '');
  const areas = paint.colourAreas(palette.length);
  const total = areas.reduce((a, b) => a + b, 0) || 1;
  list.replaceChildren(...palette.map((c, i) => {
    // the name written into the 3MF: typed here, or the colour in words
    const name = h('input', { type: 'text', class: 'filament-name', value: names[i] ?? '', placeholder: filamentName(c), 'aria-label': `Name of filament ${i + 1}`, title: 'The name written into the 3MF for this filament; empty: its colour in words', maxlength: '40' });
    name.addEventListener('change', () => {
      while (names.length < palette.length) names.push('');
      names[i] = name.value.trim();
      paint?.setPalette(palette, names);
      edited();
      renderPalette();
    });
    return h('li', null,
      h('i', { style: { background: hex(c) } }), h('b', null, `Filament ${i + 1}`), h('span', null, hex(c).toUpperCase()),
      h('span', { class: 'share' }, `${((areas[i] / total) * 100).toFixed(areas[i] / total < 0.01 ? 2 : 1)} %`), name);
  }));
}

function updateHistory() {
  $<HTMLButtonElement>('undo').disabled = !timeline.lastDone();
  $<HTMLButtonElement>('redo').disabled = !timeline.nextUndone();
  historyPanel.changed();
  // Edited under the view (and Hold to compare) light up with the first step
  const lit = hasSteps();
  if (lit !== litShown) { litShown = lit; renderShowBar(); $<HTMLButtonElement>('finish-compare').disabled = !lit; }
}

function updateButtons() {
  const has = !!loaded;
  markEditable();
  $<HTMLButtonElement>('paint-textures').disabled = !has || !anyPaintSource() || jobs.busy;
  $<HTMLButtonElement>('photo-paint').disabled = !has;
  for (const id of ['export-3mf', 'export-stl', 'export-glb']) $<HTMLButtonElement>(id).disabled = !has;
  $<HTMLButtonElement>('finish-run').disabled = !has || jobs.busy;
  $<HTMLButtonElement>('view-measure').disabled = !has;
  renderRepairs();
  const pieces = !!cut.pieces;
  if (!pieces && exportWhat === 'pieces') setExportWhat('model');
  const what = $<HTMLButtonElement>('export-what-pieces');
  what.disabled = !pieces;
  what.title = pieces ? 'Every piece of the cut model: each in its own file in a new folder, or all in one file' : 'Cut it first (on Cut)';
  $<HTMLButtonElement>('export-split').disabled = exportWhat === 'pieces' ? !cut.painted : !paint;
  updateMixExport();
  // the tools over the view need a model, and wait while a preview is up (Apply or Cancel first)
  const placing = has && !applyBar.open;
  for (const id of ['tool-resize', 'tool-rotate', 'tool-flip', 'tool-mirror', 'turn-auto', 'turn-lay-flat']) $<HTMLButtonElement>(id).disabled = !placing;
  if (!placing) void layFlat?.setActive(false);
  if (!placing) viewTools?.close();
  renderTabs();
  renderStats();
  renderHint();
  sideBySide?.update();
  renderChain();
  renderShowBar();
  updateHistory();
  recipePanel?.update();
}

// ---------- palette ----------
function renderPalette() {
  const box = $('palette');
  box.replaceChildren(...palette.map((c, i) => {
    // the colour itself picks it to paint with; its arrow changes it
    const colour = h('span', { class: 'swatch-colour' });
    const pick = h('button', { type: 'button', class: 'swatch-pick', 'aria-pressed': String(i === active) }, colour, h('span', { class: 'swatch-n' }, String(i + 1)));
    const input = h('input', { type: 'color', value: hex(c), tabindex: '-1', 'aria-hidden': 'true' });
    const edit = h('button', { type: 'button', class: 'swatch-edit', title: `Change colour ${i + 1}`, 'aria-label': `Change colour ${i + 1}` },
      h('span', { 'aria-hidden': 'true' }, '\u25be'));
    const show = () => {
      colour.style.background = hex(palette[i]);
      pick.title = `Paint with colour ${i + 1}, ${nameOf(i)} (${hex(palette[i]).toUpperCase()}), filament ${i + 1}${i < 9 ? `: key ${i + 1}` : i === 9 ? ': key 0' : `: Shift + ${i - 9}`}`;
    };
    show();
    pick.addEventListener('click', () => { if (active !== i) { active = i; renderPalette(); updateHover(); } });
    edit.addEventListener('click', () => {
      input.value = hex(palette[i]);
      try { input.showPicker(); } catch { input.click(); }
    });
    input.addEventListener('input', () => {
      palette[i] = parseColour(input.value);
      edited();
      show();
      paint?.setPalette(palette, names);
      stage.render();
      updatePaintInfo();
      if (tab === 'paint') updateHover();
    });
    return h('div', { class: `swatch ${i === active ? 'active' : ''}` }, pick, edit, input);
  }));
  renderOutlineColours();
  tools.renderPalette();
  renderBorderColours();
  renderStamps();
  $<HTMLButtonElement>('palette-add').disabled = palette.length >= MAX_COLOURS;
  $<HTMLButtonElement>('palette-remove').disabled = palette.length <= 1;
  updateMixExport();
}
const parseColour = (s: string): RGB => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

$('palette-add').onclick = () => {
  if (palette.length >= MAX_COLOURS) return;
  edited();
  const used = new Set(palette.map(hex));
  palette.push(SPARE.find((c) => !used.has(hex(c))) ?? [128, 128, 128]);
  while (names.length < palette.length) names.push('');
  active = palette.length - 1;
  paint?.setPalette(palette, names);
  renderPalette();
  updatePaintInfo();
};

$('palette-remove').onclick = () => {
  if (palette.length <= 1) return;
  const gone = active;
  const select = h('select', null, ...palette.map((c, i) => (i === gone ? null : h('option', { value: String(i) }, `Colour ${i + 1}, ${nameOf(i)} (${hex(c).toUpperCase()})`))));
  const d = dialog(`Remove colour ${gone + 1}, ${nameOf(gone)}`, false, () => {});
  d.body.append(h('p', null, `What is painted in colour ${gone + 1} is painted in:`), select);
  d.footer.append(
    h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
    h('button', {
      type: 'button', class: 'primary', onclick: () => {
        const into = Number(select.value);
        const map = palette.map((_, i) => (i === gone ? into : i));
        // close up the palette: the colours after the one removed move down one
        for (let i = 0; i < map.length; i++) if (map[i] > gone) map[i]--;
        const colours = palette.filter((_, i) => i !== gone), left = palette.map((_, i) => names[i] ?? '').filter((_, i) => i !== gone);
        // the paint and the palette change in one step, so undo brings both back
        if (paint) { paint.snapshot(); paint.remap(map); stamps.stackOf(paint)?.remap(map); paint.usePalette(colours, left, true); }
        palette = colours;
        names = left;
        edited();
        active = Math.min(map[gone], palette.length - 1);
        renderPalette();
        updatePaintInfo();
        d.close();
      },
    }, 'Remove'));
};

// ---------- moving round the model ----------
// As the mouse controls chosen in Preferences have it (mouse-presets.ts; by
// default: the left button turns the view, the right or middle slides it, the
// wheel zooms to the point under the mouse, Shift or Ctrl with the turning
// button slides instead). Painting, selecting faces, Measure and Lay flat take
// the left button; where it turned the view, the right one turns it then. The
// Move button (H), or holding Space, makes the left button slide the view in
// every tab.
let moveOn = false;
let spaceHeld = false;
const moving = () => moveOn || spaceHeld;
function setMouse() {
  const slide = moving();
  // selecting (in any workspace): a click selects, and in Face, Box or Lasso a left drag does, as a brush paints
  const selecting = selectTool.selecting();
  // Measure (in any workspace): a left click measures, so the view turns with the right button as in Paint
  // the buttons themselves are the mouse controls chosen in Preferences (mouse-presets.ts), set by the stage on each press
  stage.setMouseContext({ leftForTool: !!(tab === 'paint' || selecting || measurer?.active || layFlat?.active), leftMoves: slide });
  view.classList.toggle('moving', slide);
  const move = $<HTMLButtonElement>('view-move');
  move.classList.toggle('on', moveOn);
  move.setAttribute('aria-pressed', String(moveOn));
  renderHint();
  if (slide) { paint?.showBrush(null, 0); stage.render(); } else updateHover();
}
/** What the mouse and keys do on the view with the tool in use (Paint's per tool), in the status bar. */
const PAINT_HINTS: Record<string, string> = {
  brush: 'Drag: paint · [ and ]: brush size · E: eraser · 1 to 9: colour',
  bucket: 'Click: fill · 1 to 9: colour',
  corners: 'Click: a corner · Double-click or Enter: fill inside · Esc: start over',
  text: 'Click: place the text · Drag a placed stamp: move it · Shift or Alt + scroll over it: size or turn it',
  image: 'Click: place the picture · Drag a placed stamp: move it · Shift or Alt + scroll over it: size or turn it',
  pick: 'Click: paint with the colour under the pointer',
  line: 'Click: a point · Double-click or Enter: paint the line · Backspace: take the last point off · Esc: start over',
  shape: 'Click: lay the shape there',
  band: 'Click: a band right round the model there',
  pattern: 'Click: the pattern over the area or part there',
  parts: 'Click: pick a part · Esc: clear the selection',
  clean: 'Click: the colour to clean up',
};
/** Select's presses, by how it selects. */
const SELECT_HINTS: Record<string, string> = {
  face: 'Click or drag: select faces',
  click: 'Click: select',
  box: 'Drag a box: select what shows inside it',
  lasso: 'Draw a loop: select what shows inside it',
};
/** Measure's clicks, by what it measures. */
const MEASURE_HINTS: Record<MeasureMode, string> = {
  distance: 'Click two points: the distance between them, snapped to a corner near one',
  thickness: 'Click a point: the wall\'s thickness there',
  angle: 'Click two faces: the angle between them',
};
/**
 * One tool holds the view at a time. What holds it now, part by part ('' for
 * a part not in use): the workspace, Measure, Lay flat, the part handles,
 * Section, a select mode on Model, a Paint tool.
 */
function viewHolder(): Record<string, string> {
  const extra = tool === 'extra' ? document.querySelector<HTMLElement>('#paint-tools-more button.active')?.dataset.tool : undefined;
  return {
    tab,
    measure: measurer?.active ? measurer.mode : '',
    layFlat: layFlat?.active ? 'on' : '',
    handles: handles?.mode ?? '',
    section: section?.active ? 'on' : '',
    select: selectTool.selecting() ? `${selectTool.mode()}:${selectTool.how}` : '',
    paint: tab === 'paint' && !selectTool.selecting() ? extra ?? tool : '',
  };
}
/** what held the view when the rings of Rotate in the view went up (null: they are down) */
let ringsHeld: Record<string, string> | null = null;
/**
 * The rings of Rotate in the view go down as soon as another tool is taken up
 * or the workspace changes (a tool put down leaves them up). Run whenever the
 * tool in use changes: renderHint, which says what the tool in use does, runs it.
 */
function checkRings() {
  if (!ringsHeld) return;
  const now = viewHolder();
  for (const k of Object.keys(now)) {
    if (now[k] === ringsHeld[k]) continue;
    if (now[k]) { smarts?.orient.setFree(false); return; }
    ringsHeld[k] = '';
  }
}
function renderHint() {
  checkRings();
  // the mouse as the controls chosen in Preferences have it: with a tool's left button, and without
  const turnRight = mouseHint(stage.mousePreset, { leftForTool: true, leftMoves: false });
  const turnLeft = mouseHint(stage.mousePreset, { leftForTool: false, leftMoves: false });
  // the section's handle, where the view's own drags are left free for it
  const cut = section?.active ? 'Drag the section\'s round handle: move the cut · ' : '';
  const extra = tool === 'extra' ? document.querySelector<HTMLElement>('#paint-tools-more button.active')?.dataset.tool : undefined;
  const paintHint = PAINT_HINTS[extra ?? tool];
  // the symmetry on, for the tool in use: a marker in front ("Symmetry: X")
  const sym = tab === 'paint' && loaded && !moving() && tools.symmetryApplies() ? tools.symmetryLabel() : '';
  const marker = sym ? h('span', { class: 'hint-marker', id: 'symmetry-marker' }, `Symmetry: ${sym}`) : null;
  const text = !loaded ? 'Ctrl+O: open a model · Or drop a model, its folder or a project on the view'
    : moving() ? 'Drag: move the view · Scroll: zoom · Esc or H: stop moving'.replace(moveOn ? '' : ' · Esc or H: stop moving', '')
    : measurer?.active ? `${MEASURE_HINTS[measurer.mode]} · Esc or M: put Measure down · ${turnRight}`
    : layFlat?.active ? `Click a face: turn the model so it lies on the bed · Esc: put Lay flat down · ${turnRight}`
    : handles?.mode ? `${HANDLE_HINTS[handles.mode]} · Enter a number under the view · Esc: put the handles down · ${tab === 'paint' ? turnRight : turnLeft}`
    : tab === 'cut' ? `Drag a plane or its arrow: slide it · A free cut's ring: turn it round that axis, its yellow middle: slide it · ${turnLeft}`
    : selectTool.selecting() ? `${SELECT_HINTS[selectTool.how === 'click' && selectTool.mode() === 'face' ? 'face' : selectTool.how]} · Shift: add · Alt: take away · Esc: stop selecting · ${turnRight}`
    : tab === 'paint' ? `${paintHint ? `${paintHint} · ` : ''}${turnRight}${sideBySide?.hint() ?? ''}`
    : document.activeElement?.id === 'clean-parts' ? 'Up and Down: move · Space: select · Shift: a range · F2: rename · Delete: leave out or put back · Esc: clear'
    : document.activeElement?.closest?.('#variants') ? 'Enter: open the variant · F2: rename it · Delete: delete it · Tab: its buttons'
    : `${cut}${turnLeft} · F: fit${sideBySide?.hint() ?? ''}`;
  $('view-hint').replaceChildren(...(marker ? [marker] : []), text);
}
for (const t of ['focusin', 'focusout']) $('clean-parts').addEventListener(t, () => setTimeout(renderHint, 0));
function setMoveOn(on: boolean) { moveOn = on; setMouse(); }
$('view-move').onclick = () => setMoveOn(!moveOn);
// a middle-button drag moves the view; it must not start the browser's own scrolling
view.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
/** Whether keys pressed in `t` are typed into it (a text or number box, a list), so they are not shortcuts. */
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !['radio', 'checkbox', 'range', 'button', 'color', 'file'].includes((el as HTMLInputElement).type);
  return el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
};
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || typing(e.target) || document.querySelector('dialog[open]')) return;
  e.preventDefault(); // not a click on the focused button, nor a scroll
  if (!spaceHeld) { spaceHeld = true; setMouse(); }
});
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Space' || !spaceHeld) return;
  e.preventDefault();
  spaceHeld = false;
  setMouse();
});
window.addEventListener('blur', () => { if (spaceHeld) { spaceHeld = false; setMouse(); } });

// ---------- tabs ----------
/** The left panel's tabs, in order (Pose shows only for a model with a skeleton). */
const TABS = ['model', 'pose', 'repair', 'textures', 'paint', 'relief', 'cut', 'print'];
/** Tabs that were two before Repair took them in, as projects and older code name them. */
const TAB_NAMES: Record<string, string> = { clean: 'repair', finish: 'repair' };
/** Whether the model open has a skeleton to pose (the Pose tab shows only then). */
const rigged = () => !!loaded && !!(loaded.source?.base.rig ?? loaded.model.rig);
function renderTabs() {
  for (const x of document.querySelectorAll<HTMLButtonElement>('#tabs button[data-tab]')) {
    const on = x.dataset.tab === tab;
    x.classList.toggle('active', on);
    x.setAttribute('aria-selected', String(on));
    x.tabIndex = on ? 0 : -1;
    x.classList.toggle('hidden', x.dataset.tab === 'pose' && !rigged() && tab !== 'pose');
  }
}
function setTab(want: string) {
  const name = TAB_NAMES[want] ?? (TABS.includes(want) ? want : 'model');
  if (name !== tab) $('panel').scrollTop = 0;
  // another workspace: selecting is put down (the selection stays)
  if (name !== tab && selectTool.selecting()) void selectTool.setPicking(false);
  tab = name;
  renderTabs();
  for (const t of TABS) $(`tab-${t}`).classList.toggle('hidden', t !== name);
  if (name === 'repair') renderFinish();
  if (name !== 'textures') photoTool.close();
  reliefTab.setActive(name === 'relief', name === 'print');
  smarts?.setTab(name);
  cut.setActive(name === 'cut');
  poseTab.setActive(name === 'pose');
  // the Repair tab picks faces on the model; the parts are listed in Scene, on the right
  cleanTab.setActive(name === 'repair');
  selectTool.setActive(VIEW_TOOLS_TABS.includes(name));
  placeSelectSettings(name);
  if (!VIEW_TOOLS_TABS.includes(name)) void layFlat?.setActive(false);
  if (name === 'model') cleanTab.renderLists();
  if (name === 'paint' && loaded) { ensurePaint(); setLook('painted'); renderPalette(); updatePaintInfo(); }
  // Measure is one tool in every workspace: on Paint it is the Paint tool in use while it is up
  if (name === 'paint' && measurer?.active && tool !== 'measure') setTool('measure');
  else if (name === 'paint' && !measurer?.active && tool === 'measure') setTool(toolBeforeMeasure);
  if (name !== 'paint') { paint?.showBrush(null, 0); clearCorners(); }
  tools.setShown(name === 'paint');
  view.classList.toggle('painting', name === 'paint');
  rail?.setTab(name);
  setMouse();
  updateButtons();
  drawOverlay();
  stage.render();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#tabs button[data-tab]')) b.onclick = () => setTab(b.dataset.tab!);
arrowKeys($('tabs'));

/** Select's settings: in its panel on Model, and in a menu on the bar over the view in the other workspaces. */
function placeSelectSettings(name: string) {
  const settings = $('select-settings');
  const home = name === 'model' ? $('select-step') : $('select-settings-slot');
  if (name === 'model') $('select-mode').after(settings); else if (settings.parentElement !== home) home.append(settings);
  $('select-settings-wrap').dataset.model = String(name === 'model');
}
// a way to select pressed on Model: Select's settings in the panel
for (const b of document.querySelectorAll<HTMLButtonElement>('#view-select-tools [data-select-mode], #view-select-tools [data-select-how]')) {
  b.addEventListener('click', () => { if (tab === 'model' && selectTool.selecting()) rail?.show('model-select'); });
}

// ---------- paint tools ----------
/** the Paint tool to go back to when Measure is put down there */
let toolBeforeMeasure: Tool = 'brush';
function setTool(t: Tool) {
  if (t === 'measure' && tool !== 'measure') toolBeforeMeasure = tool === 'extra' ? 'brush' : tool;
  tool = t;
  tools.mainTool(t);
  // the tools on the rail (rail.ts names the one in use over its settings)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#paint-tools button, #paint-tools-rare button')) {
    b.classList.toggle('active', b.dataset.tool === t);
    b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  }
  renderHint();
  for (const x of ['brush', 'bucket', 'corners', 'text', 'image', 'pick', 'measure']) $(`tool-${x}`).classList.toggle('hidden', x !== t);
  $('stamp-place').classList.toggle('hidden', t !== 'text' && t !== 'image');
  // Paint's Measure is the view's Measure (measure-tool.ts), taken up or put down with it
  measurer?.setActive(t === 'measure');
  if (t !== 'corners') clearCorners();
  if (t !== 'brush') paint?.showBrush(null, 0);
  if (t === 'text') void textShapeNow();
  drawOverlay();
  stage.render();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#paint-tools button, #paint-tools-rare button')) b.onclick = () => { void selectTool.setPicking(false); setTool(b.dataset.tool as Tool); };
// a tool under More taken up: the left button paints again
$('paint-tools-more').addEventListener('click', (e) => { if ((e.target as Element).closest('button[data-tool]')) void selectTool.setPicking(false); }, { capture: true });

/** The coloured part of a slider's track. */
function fillSlider(r: HTMLInputElement) {
  const min = Number(r.min), max = Number(r.max);
  r.style.setProperty('--fill', `${((Number(r.value) - min) / (max - min || 1)) * 100}%`);
}

// ---------- number boxes (from Gus Gus Goose) ----------
// A typed or pasted value is held to the box's min and max and rounded to
// 0.01 (counts to whole numbers) when it is entered, before anything reads
// it; no minus sign goes in where the box cannot go below zero; PageUp and
// PageDown move ten steps.
const COUNT_BOXES = new Set(['tex-count-num', 'tex-mix-count-num']);
/** A value to two places, without float dust (2.1300000001 → "2.13"). */
const fine = (v: number) => String(Number((Math.round(v * 100) / 100).toFixed(2)));
const within = (el: HTMLInputElement, v: number) => {
  if (el.min !== '') v = Math.max(Number(el.min), v);
  if (el.max !== '') v = Math.min(Number(el.max), v);
  return v;
};
/** PageUp and PageDown on a slider or a box: ten steps up or down. */
function pageKeys(el: HTMLInputElement) {
  el.addEventListener('keydown', (e) => {
    const dir = e.key === 'PageUp' ? 1 : e.key === 'PageDown' ? -1 : 0;
    if (!dir || el.disabled) return;
    e.preventDefault();
    const step = Number(el.step) || 1;
    el.value = fine(within(el, (Number(el.value) || 0) + dir * 10 * step));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function setupNumberBoxes() {
  for (const box of document.querySelectorAll<HTMLInputElement>('input[type="number"]')) {
    const count = COUNT_BOXES.has(box.id);
    box.addEventListener('keydown', (e) => { if (e.key === '-' && box.min !== '' && Number(box.min) >= 0) e.preventDefault(); });
    pageKeys(box);
    // in the capture phase, so it runs before the box's other change handlers and they read the clamped value
    box.addEventListener('change', () => {
      if (box.value === '' || !Number.isFinite(Number(box.value))) {
        // text the box can't read (a lone minus): back to its floor
        if (box.validity.badInput && box.min !== '') box.value = box.min;
        return;
      }
      const v = within(box, Number(box.value));
      box.value = count ? String(Math.round(v)) : fine(v);
    }, { capture: true });
  }
  for (const r of document.querySelectorAll<HTMLInputElement>('input[type="range"]')) pageKeys(r);
}
setupNumberBoxes();

/** A slider and its number box kept together: typing moves the slider, and the box takes the slider's value. */
function pair(slider: string, box: string, onChange?: () => void) {
  const r = $<HTMLInputElement>(slider), n = $<HTMLInputElement>(box);
  n.value = r.value;
  fillSlider(r);
  r.addEventListener('input', () => { n.value = r.value; fillSlider(r); onChange?.(); });
  const typed = () => { if (n.value !== '' && Number.isFinite(Number(n.value))) { r.value = String(within(r, Number(n.value))); fillSlider(r); onChange?.(); } };
  n.addEventListener('input', typed);
  n.addEventListener('change', typed);
}
pair('brush', 'brush-num', () => updateHover());
pair('bucket-angle', 'bucket-angle-num');

/** How the fill spreads: the mode picked (remembered between runs) and its angle. */
const FILL_KEY = 'model-painter-fill';
const fillMode = (): FillMode => ($<HTMLInputElement>('fill-modes').querySelector<HTMLInputElement>('input:checked')?.value ?? 'colour') as FillMode;
const fillRule = (): FillRule => ({ mode: fillMode(), angle: Math.max(1, Math.min(180, Number($<HTMLInputElement>('bucket-angle-num').value) || num('bucket-angle'))) });
function showFillMode() {
  const m = fillMode();
  $('bucket-angle-row').classList.toggle('hidden', m !== 'crease' && m !== 'flat');
  $('bucket-angle-label').textContent = m === 'flat' ? 'Stop where it turns more than' : 'Stop at edges sharper than';
}
try {
  const saved = localStorage.getItem(FILL_KEY);
  const r = saved && $('fill-modes').querySelector<HTMLInputElement>(`input[value="${saved}"]`);
  if (r) r.checked = true;
} catch { /* no storage: the default */ }
for (const r of $('fill-modes').querySelectorAll<HTMLInputElement>('input')) r.addEventListener('change', () => {
  showFillMode();
  try { localStorage.setItem(FILL_KEY, fillMode()); } catch { /* not kept */ }
});
showFillMode();
pair('text-size', 'text-size-num', () => textChanged());
pair('text-angle', 'text-angle-num', () => drawOverlay());
pair('text-spacing', 'text-spacing-num', () => textChanged());
pair('text-lines', 'text-lines-num', () => textChanged());
pair('text-radius', 'text-radius-num', () => textChanged());
pair('text-outline-width', 'text-outline-width-num', () => textChanged());
pair('stamp-width', 'stamp-width-num', () => drawOverlay());
pair('stamp-angle', 'stamp-angle-num', () => drawOverlay());
pair('tex-count', 'tex-count-num');
pair('tex-mix-count', 'tex-mix-count-num');
$('text-value').addEventListener('input', () => textChanged());

const brushRadius = () => Math.max(0.1, Number($<HTMLInputElement>('brush-num').value) || num('brush'));
const local = (e: { clientX: number; clientY: number }): [number, number] => { const r = view.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

let hover: [number, number] | null = null;
let hoverQueued = false;
function updateHover() {
  if (hoverQueued) return;
  hoverQueued = true;
  requestAnimationFrame(() => {
    hoverQueued = false;
    if (!paint || !picker || tab !== 'paint') return;
    if (tool === 'brush' && hover && !orbiting && !selectTool.selecting()) {
      const hit = picker.hit(stage.camera, hover[0], hover[1], stage.width, stage.height);
      // with symmetry, a ring too where the mirrored dab lands
      paint.showBrush(hit ? hit.point : null, brushRadius(), palette[active], hit ? tools.otherSides(hit, brushRadius()) : []);
    } else paint.showBrush(null, 0);
    drawOverlay();
    stage.render();
  });
}

let orbiting = false;
let stroke: { last: [number, number] } | null = null;

function pixelsPerMm(point: THREE.Vector3 | null): number {
  return stage.pixelsPerMm(point);
}

function brushAt(x: number, y: number): THREE.Vector3 | null {
  if (!paint || !picker) return null;
  const hit = picker.hit(stage.camera, x, y, stage.width, stage.height);
  if (!hit) return null;
  let facing: [number, number, number] | undefined;
  if ($<HTMLInputElement>('brush-facing').checked) {
    const dir = stage.lookTowards(hit.point);
    if (!hit.front) dir.negate();
    facing = [dir.x, dir.y, dir.z];
  }
  tools.dab(hit, brushRadius(), active, facing);
  return hit.point;
}
const dabs = new DabQueue((x, y) => { if (stroke) brushAt(x, y); }, () => stage.render());

view.addEventListener('pointerdown', (e) => {
  if (tab !== 'paint' || !paint || !picker) return;
  // selecting: the left button selects, not paints
  if (e.button === 0 && selectTool.selecting()) return;
  if (e.button === 2 || e.button === 1 || (e.button === 0 && moving())) { orbiting = true; paint.showBrush(null, 0); return; }
  if (e.button !== 0) return;
  const [x, y] = local(e);
  if (stamps.pointerDown(x, y)) { view.setPointerCapture(e.pointerId); return; }
  if (tool === 'brush') {
    view.setPointerCapture(e.pointerId);
    paint.snapshot();
    stroke = { last: [x, y] };
    brushAt(x, y);
  } else if (tool === 'bucket') {
    const hit = picker.hit(stage.camera, x, y, stage.width, stage.height);
    if (!hit) { status('Click the model to fill a region of it.'); return; }
    // with something selected, Fill fills the selection
    const sel = selectTool.selection();
    if (sel) {
      if (sel[hit.face]) tools.fillSelection();
      else status('Click inside the selection to fill it, or clear the selection to fill by area.');
      return;
    }
    if (tools.fill(hit, active, fillRule())) return;
    paint.snapshot();
    const t0 = performance.now();
    const rule = fillRule();
    const was = rule.mode === 'part' ? -1 : paint.colourAt(hit.face, hit.weights);
    const n = paint.bucket(hit.face, hit.weights, active, rule);
    const ms = `${(performance.now() - t0).toFixed(0)} ms`;
    if (!n) status(rule.mode === 'part' ? `That part is all colour ${active + 1} already.` : `That area is colour ${active + 1} already.`);
    else status(rule.mode === 'part' ? `The part (${plural(paint.part(hit.face).length, 'triangle')}) is colour ${active + 1} now (${ms}).` : `Colour ${was + 1} there is colour ${active + 1} now: ${plural(n, 'triangle')} (${ms}).`);
  } else if (tool === 'pick') {
    const hit = picker.hit(stage.camera, x, y, stage.width, stage.height);
    if (!hit) return;
    active = paint.colourAt(hit.face, hit.weights);
    renderPalette();
    status(`Painting with colour ${active + 1} (${hex(palette[active]).toUpperCase()}).`);
    setTool('brush');
  } else if (tool === 'corners') {
    corners.push([x, y]);
    $<HTMLButtonElement>('corners-apply').disabled = corners.length < 3;
    $('corners-info').textContent = `${plural(corners.length, 'corner')}. ${corners.length < 3 ? 'At least three.' : 'Double-click or Fill inside to paint.'}`;
    drawOverlay();
  } else if (tool === 'text') void stampText(x, y);
  else if (tool === 'image') stampImage(x, y);
  // (Measure's clicks are its own: measure-tool.ts takes them before they come here)
});

view.addEventListener('pointermove', (e) => {
  if (tab !== 'paint') return;
  hover = local(e);
  if (stamps.pointerMove(hover[0], hover[1])) return;
  if (stroke && paint) {
    const [x, y] = hover, [lx, ly] = stroke.last;
    const at = picker?.hit(stage.camera, x, y, stage.width, stage.height)?.point ?? null;
    // a fast stroke: the brush also at points between, painted a frame's worth at a time (stroke.ts)
    const rpx = brushRadius() * pixelsPerMm(at);
    const d = Math.hypot(x - lx, y - ly);
    const steps = Math.max(1, Math.min(24, Math.floor(d / Math.max(2, rpx * 0.4))));
    for (let s = 1; s <= steps; s++) dabs.add(lx + ((x - lx) * s) / steps, ly + ((y - ly) * s) / steps);
    stroke.last = [x, y];
  }
  updateHover();
});
const endStroke = () => { stamps.pointerUp(); if (stroke) { dabs.flush(); stroke = null; updatePaintInfo(); updateHistory(); } orbiting = false; updateHover(); };
view.addEventListener('pointerup', endStroke);
view.addEventListener('pointercancel', endStroke);
view.addEventListener('pointerleave', () => { hover = null; paint?.showBrush(null, 0); drawOverlay(); stage.render(); });
// Right click on the model: use the same picking and operations as the tools.
const canContextModel = () => !!loaded && !comparing && !latched && !modelHidden &&
  stage.content.visible && !stage.split && !applyBar.open && !jobs.busy && !moving() && !reliefTab.previewMesh();
onRightClick(view, (cx, cy) => {
  if (!canContextModel()) return;
  const [x, y] = local({ clientX: cx, clientY: cy });
  const hit = selectTool.hitAt(x, y);
  if (!hit) return;
  const model = loaded, stamp = placed, workspace = tab;
  const action = (run: () => void) => () => {
    if (canContextModel() && loaded === model && placed === stamp && tab === workspace) run();
  };
  const stopTools = () => {
    void selectTool.setPicking(false);
    if (measurer?.active) setMeasuring(false);
    if (layFlat?.active) void layFlat.setActive(false);
    handles?.setMode(null);
    if (smarts?.orient.free) smarts.orient.setFree(false);
  };
  openContextMenu(cx, cy, 'Model', [
    { id: 'surface', label: 'Select this surface', run: action(() => { stopTools(); selectTool.selectAtFace(hit.face, 'surface'); }) },
    { id: 'piece', label: 'Select this piece', run: action(() => { stopTools(); selectTool.selectAtFace(hit.face, 'piece'); }) },
    { id: 'hide', label: 'Hide this piece', run: action(() => { stopTools(); selectTool.selectAtFace(hit.face, 'piece'); selectTool.hide(); }) },
    { id: 'lay-flat', label: 'Lay this face flat', disabled: !VIEW_TOOLS_TABS.includes(tab), run: action(() => { stopTools(); layFlat?.layFace(hit.face); }) },
    { id: 'measure', label: 'Measure from here', run: action(() => { stopTools(); setMeasuring(true); measurer?.setMode('distance'); measurer?.click(x, y); }) },
    { id: 'cut', label: 'Cut here', run: action(() => { stopTools(); setTab('cut'); cut.addAt(hit.point); }) },
    ...(tab === 'paint' ? [{ id: 'fill', label: 'Fill with current colour', run: action(() => {
      const selected = selectTool.selection();
      if (selected && !selected[hit.face]) { status('Click inside the selection to fill it, or clear the selection first.'); return; }
      stopTools();
      if (!selected) selectTool.selectAtFace(hit.face, 'surface');
      ensurePaint(); tools.fillSelection();
    }) }] : []),
  ]);
});
stage.controls.addEventListener('change', () => { faceMapCache = null; });
stage.controls.addEventListener('end', () => { orbiting = false; });
new ResizeObserver(() => { faceMapCache = null; drawOverlay(); }).observe($('stage'));

$('fill-all').onclick = () => { ensurePaint(); if (paint) { paint.snapshot(); paint.fillAll(active); updatePaintInfo(); status(`Everything is colour ${active + 1} now.`); } };
/** After undo or redo: the palette as the paint has it (a step that changed the colours puts the old ones back). */
function takePalette() {
  if (!paint) return;
  const p = paint.palette;
  if (JSON.stringify(p.colours) === JSON.stringify(palette) && JSON.stringify(p.names) === JSON.stringify(palette.map((_, i) => names[i] ?? ''))) return;
  palette = p.colours.map((c) => [c[0], c[1], c[2]] as RGB);
  names = p.names.slice();
  active = Math.min(active, palette.length - 1);
  renderPalette();
}
$('undo').onclick = () => undoAny();
$('redo').onclick = () => redoAny();

window.addEventListener('keydown', (e) => {
  if (typing(e.target) || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); $('redo').click(); return; }
  const side = NUMPAD_VIEWS[e.code];
  if (side && !e.altKey && !e.shiftKey) { e.preventDefault(); lookFrom(side[mod ? 1 : 0]); return; }
  // Preferences (Ctrl+, as most programs have it)
  if (mod && e.key === ',') { e.preventDefault(); showPreferences(); return; }
  if (mod) return;
  // numpad 5: perspective or the flat view; numpad . (Blender) or Z (PrusaSlicer): zoom to what is selected
  if (e.code === 'Numpad5' && !e.altKey) { e.preventDefault(); toggleOrthographic(); return; }
  if ((e.code === 'NumpadDecimal' || e.key === 'z' || e.key === 'Z') && !e.altKey) { e.preventDefault(); frameSelected(); return; }
  if (e.key === 'f' || e.key === 'F') { $('view-fit').click(); return; }
  if (e.key === 'h' || e.key === 'H') { setMoveOn(!moveOn); return; }
  if (e.key === 'Escape' && moveOn) { setMoveOn(false); return; }
  // Measure, in every workspace: M takes it up or puts it down, Escape puts it down
  if ((e.key === 'm' || e.key === 'M') && !e.altKey) { e.preventDefault(); setMeasuring(!measurer?.active); return; }
  if (e.key === 'Escape' && measurer?.active) { setMeasuring(false); return; }
  if (e.key === 'Escape' && layFlat?.active) { void layFlat.setActive(false); return; }
  if (e.key === 'Escape' && smarts?.orient.free) { smarts.orient.setFree(false); return; }
  // Hide (V), Show only this (Shift+V), Show all (Alt+V): H is Move the view's already
  if (e.code === 'KeyV' && !e.repeat) {
    e.preventDefault();
    if (e.altKey) selectTool.showAll(); else if (e.shiftKey) selectTool.showOnly(); else selectTool.hide();
    return;
  }
  if (e.key === 'Escape' && selectTool.selecting() && !e.defaultPrevented) { void selectTool.setPicking(false); return; }
  if (tab !== 'paint') return;
  if (stamps.key(e)) { e.preventDefault(); return; }
  const tools: Record<string, Tool> = { b: 'brush', g: 'bucket', l: 'corners', t: 'text', i: 'image', k: 'pick' };
  if (tools[e.key]) { void selectTool.setPicking(false); setTool(tools[e.key]); return; }
  if (e.key === '[' || e.key === ']') {
    const r = $<HTMLInputElement>('brush');
    const v = Math.max(Number(r.min), Math.min(Number(r.max), brushRadius() * (e.key === ']' ? 1.25 : 0.8)));
    r.value = String(Math.round(v * 10) / 10);
    r.dispatchEvent(new Event('input'));
    return;
  }
  if (tool === 'corners') {
    if (e.key === 'Escape') clearCorners();
    if (e.key === 'Enter') applyCorners();
  }
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] ?? (/^\d$/.test(e.key) ? e.key : undefined);
  if (digit !== undefined) {
    const d = Number(digit);
    const colour = e.shiftKey ? (d >= 1 && d <= 6 ? 10 + d : 0) : d === 0 ? 10 : d;
    if (colour >= 1 && colour <= palette.length) { e.preventDefault(); active = colour - 1; renderPalette(); updateHover(); }
  }
});

// ---------- stamps: corners, text and pictures, painted as the camera sees them ----------
const overlay = $<HTMLCanvasElement>('overlay');
let corners: [number, number][] = [];
let faceMapCache: { ids: Int32Array; w: number; h: number } | null = null;
/** Stamps are drawn at the screen's own pixels (two to a CSS pixel on a HiDPI screen), as fine as the view shows them. */
const stampScale = () => stage.renderer.getPixelRatio();
const stampSize = () => { const k = stampScale(); return { k, w: Math.max(1, Math.round(stage.width * k)), h: Math.max(1, Math.round(stage.height * k)) }; };
function faceMap() {
  if (!picker) return null;
  const { w, h } = stampSize();
  if (!faceMapCache || faceMapCache.w !== w || faceMapCache.h !== h) faceMapCache = { ids: picker.map(stage.camera, w, h), w, h };
  return faceMapCache;
}
/** A canvas the size of the stamp's pixels, drawn on in CSS pixels. */
function stampCanvas() {
  const { k, w, h } = stampSize();
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  return { ctx, w, h };
}
const faceAt = (x: number, y: number) => picker?.faceAt(stage.camera, x, y, stage.width, stage.height) ?? -1;
function centroidPoint(f: number): THREE.Vector3 | null {
  if (!paint || f < 0) return null;
  const c = paint.centroids;
  return new THREE.Vector3(c[f * 3], c[f * 3 + 1], c[f * 3 + 2]);
}

/**
 * Paints a screen stamp (a palette index per pixel, −1 for none) onto the
 * triangles that show under it, splitting them where its colours change.
 */
function paintStamp(labels: Int16Array, what: string, colours?: RGB[]) {
  const map = faceMap();
  if (!map || !paint) return;
  const { ids, w, h } = map;
  const p = paint;
  const seen = new Set<number>();
  for (let i = 0; i < w * h; i++) {
    if (labels[i] < 0) continue;
    for (const j of [i, i - 1, i + 1, i - w, i + w]) { if (j < 0 || j >= w * h) continue; const f = ids[j]; if (f >= 0 && f < p.count) seen.add(f); }
  }
  // the triangles round those seen, facing the camera the same way, so pieces too small to own a pixel come along
  // (the flat view: an eye far back, so every face is judged by the view's own direction)
  const cam = stage.eye(), N = p.faceNormals, C = p.centroids;
  const side = (f: number) => Math.sign(N[f * 3] * (C[f * 3] - cam.x) + N[f * 3 + 1] * (C[f * 3 + 1] - cam.y) + N[f * 3 + 2] * (C[f * 3 + 2] - cam.z));
  const adj = p.faceAdjacency;
  const candidates = new Set<number>(seen);
  for (const f of seen) {
    const s = side(f);
    for (let k = 0; k < 3; k++) { const g = adj[f * 3 + k]; if (g >= 0 && !seen.has(g) && side(g) === s) candidates.add(g); }
  }
  const v = new THREE.Vector3();
  const stampView: StampView = {
    project: (x, y, z) => { v.set(x, y, z).project(stage.camera); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; },
    visible: (f, x, y) => { const g = ids[Math.floor(y) * w + Math.floor(x)]; return g === f || (g >= 0 && p.touches(f, g)); },
  };
  paint.snapshot();
  const t0 = performance.now();
  const n = tools.stamp({ labels, width: w, height: h }, { project: stampView.project, ids, eye: [cam.x, cam.y, cam.z] }, candidates) ?? paint.paintLabels({ labels, width: w, height: h }, stampView, candidates);
  if (n && colours) {
    // the stamp's new colours join the palette in its step: undo takes them off again
    while (names.length < colours.length) names.push('');
    palette = colours;
    paint.usePalette(palette, names, true);
    renderPalette();
  }
  updatePaintInfo();
  const ms = performance.now() - t0;
  status(n ? `${what}: ${plural(n, 'triangle')} painted (${ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(1)} s`}).` : `${what}: nothing under it. Point at the model, or zoom in.`);
}

/** The active colour wherever `inMask` (in CSS pixels) holds, at the stamp's pixels. */
function maskLabels(inMask: (x: number, y: number) => boolean): Int16Array {
  const { k, w, h } = stampSize(), labels = new Int16Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inMask((x + 0.5) / k, (y + 0.5) / k)) labels[y * w + x] = active;
  return labels;
}
function canvasLabels(ctx: CanvasRenderingContext2D, labels: Int16Array, colour: number) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 127) labels[i] = colour;
}

// ---------- text: laid out in a bundled font or one of the person's own (text-engine.ts, loaded when first used) ----------
interface TextLayer { role: 'outline' | 'letters'; path: Path2D }
interface TextShape { key: string; layers: TextLayer[]; cx: number; cy: number; empty: boolean; missing: string[]; turn: number; letters: Contour[]; outline: Contour[] }
let textFont = 'montserrat-700'; // the old default, bold sans
let textEngine: Promise<typeof import('./text-engine.ts')> | null = null;
const engine = () => (textEngine ??= import('./text-engine.ts').catch((err) => { textEngine = null; throw err; }));
let textShape: TextShape | null = null;
let textBuilding: { key: string; done: Promise<TextShape | null> } | null = null;
let outlineColourSet = false;

const segmentValue = (id: string, key: string) => $(id).querySelector<HTMLButtonElement>('button.active')?.dataset[key] ?? '';
function textSettings(): TextStampSettings {
  const n = (box: string, slider: string, min: number, max: number) => {
    const v = Number($<HTMLInputElement>(box).value);
    return Math.max(min, Math.min(max, $<HTMLInputElement>(box).value !== '' && Number.isFinite(v) ? v : num(slider)));
  };
  return {
    text: $<HTMLTextAreaElement>('text-value').value,
    capHeight: n('text-size-num', 'text-size', 0.2, 300),
    letterSpacing: n('text-spacing-num', 'text-spacing', -50, 100),
    lineHeight: n('text-lines-num', 'text-lines', 0.3, 10),
    align: (segmentValue('text-align', 'align') || 'center') as TextStampSettings['align'],
    curve: (segmentValue('text-curve', 'curve') || 'none') as TextStampSettings['curve'],
    radius: n('text-radius-num', 'text-radius', 1, 2000),
    outline: (segmentValue('text-outline', 'outline') || 'none') as TextStampSettings['outline'],
    outlineWidth: n('text-outline-width-num', 'text-outline-width', 0.05, 50),
  };
}
const contoursPath = (contours: Contour[]) => {
  const path = new Path2D();
  for (const c of contours) { for (let i = 0; i < c.length; i += 2) (i ? path.lineTo(c[i], c[i + 1]) : path.moveTo(c[i], c[i + 1])); path.closePath(); }
  return path;
};
/** The text's shape for the settings as they are now: made again (in the text engine) when they change. */
function textShapeNow(): Promise<TextShape | null> {
  const s = textSettings();
  const key = JSON.stringify([textFont, s]);
  if (textShape?.key === key) return Promise.resolve(textShape);
  if (textBuilding?.key === key) return textBuilding.done;
  const font = textFont;
  const done = engine().then((e) => e.buildText(font, s)).then((t): TextShape => {
    const all = [...t.letters, ...t.outline];
    const b = all.length ? contourBounds(all) : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const layers: TextLayer[] = [];
    if (t.outline.length) layers.push({ role: 'outline', path: contoursPath(t.outline) });
    layers.push({ role: 'letters', path: contoursPath(t.letters) });
    return { key, layers, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, empty: !t.letters.length, missing: t.missing, turn: t.turn, letters: t.letters, outline: t.outline };
  }).then((shape) => {
    if (textBuilding?.key === key) { textShape = shape; textBuilding = null; showTextInfo(shape); drawOverlay(); }
    return shape;
  }, (err) => {
    if (textBuilding?.key === key) textBuilding = null;
    status(`The text couldn't be made: ${errorText(err)}`);
    return null;
  });
  textBuilding = { key, done };
  return done;
}
function textChanged() {
  $('text-radius-row').classList.toggle('hidden', segmentValue('text-curve', 'curve') === 'none');
  $('text-outline-rows').classList.toggle('hidden', segmentValue('text-outline', 'outline') === 'none');
  if (tool === 'text') void textShapeNow();
}
function showTextInfo(t: TextShape) {
  const notes: string[] = [];
  if (t.missing.length) notes.push(`This font has no ${t.missing.join(' ')}; ${t.missing.length > 1 ? 'they are' : 'it is'} left out.`);
  if (t.turn > 360) notes.push('The text goes more than once round the circle: make the radius bigger or the letters smaller.');
  $('text-info').textContent = notes.length ? notes.join(' ') : 'Move over the model to see where it goes, click to place it. Letter height is the height of a capital.';
}
for (const id of ['text-align', 'text-curve', 'text-outline']) for (const b of $(id).querySelectorAll<HTMLButtonElement>('button')) b.addEventListener('click', () => {
  for (const o of $(id).querySelectorAll('button')) o.classList.toggle('active', o === b);
  textChanged();
});
$('text-font').onclick = async () => {
  try {
    const e = await engine();
    const id = await e.pickFont(textFont, $<HTMLTextAreaElement>('text-value').value);
    if (!id) return;
    textFont = id;
    $('text-font').textContent = e.fontLabel(id);
    textChanged();
  } catch (err) {
    status(`The fonts couldn't be loaded: ${errorText(err)}`);
  }
};
/** The colour the outline is painted in: the one chosen, else one other than the highlighted colour. */
function outlineColour(): number {
  const v = Number($<HTMLSelectElement>('text-outline-colour').value);
  return Number.isInteger(v) && v >= 0 && v < palette.length ? v : 0;
}
function renderOutlineColours() {
  const sel = $<HTMLSelectElement>('text-outline-colour');
  const keep = outlineColour();
  sel.replaceChildren(...palette.map((c, i) => h('option', { value: String(i), title: hex(c).toUpperCase() }, `Colour ${i + 1}`)));
  sel.value = String(outlineColourSet && keep < palette.length ? keep : palette.length > 1 && active === 0 ? 1 : 0);
  $('text-outline-swatch').style.background = hex(palette[outlineColour()]);
}
$('text-outline-colour').addEventListener('change', () => { outlineColourSet = true; renderOutlineColours(); drawOverlay(); });
/** Draws the text's layers at (x, y), `pxPerMm` screen pixels to the mm, turned by the angle set. */
function placeText(ctx: CanvasRenderingContext2D, x: number, y: number, pxPerMm: number, draw: (layer: TextLayer, scale: number) => void) {
  const t = textShape;
  if (!t || t.empty) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(THREE.MathUtils.degToRad(-(Number($<HTMLInputElement>('text-angle-num').value) || 0)));
  ctx.scale(pxPerMm, -pxPerMm); // the letters' y is up
  ctx.translate(-t.cx, -t.cy);
  for (const layer of t.layers) draw(layer, pxPerMm);
  ctx.restore();
}
async function stampText(x: number, y: number) {
  const s = textSettings();
  if (!s.text.trim()) { status('Type some text first.'); return; }
  if (faceAt(x, y) < 0) { status('Point at the model to stamp the text on it.'); return; }
  const t = await textShapeNow();
  if (!t) return;
  if (t.empty) { status(`This font has none of the letters in "${s.text.trim()}".`); return; }
  if (t !== textShape) return; // the settings changed while it was made
  await stamps.place(x, y);
}
function applyCorners() {
  if (corners.length < 3) { status('Click at least three corners first.'); return; }
  const poly = corners;
  paintStamp(maskLabels((x, y) => insidePolygon(poly, x, y)), plural(poly.length, 'corner'));
  clearCorners();
}
function clearCorners() {
  corners = [];
  $<HTMLButtonElement>('corners-apply').disabled = true;
  $('corners-info').textContent = 'No corners yet.';
  drawOverlay();
}
$('corners-apply').onclick = applyCorners;
$('corners-clear').onclick = clearCorners;
view.addEventListener('dblclick', (e) => {
  if (tab !== 'paint' || tool !== 'corners') return;
  e.preventDefault();
  corners.pop(); // the double-click's second click added one more
  applyCorners();
});

function drawOverlay() {
  const w = stage.width, h = stage.height;
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  const ctx = overlay.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  // Measure's measurements, in every workspace while it is up
  measurer?.draw(ctx);
  if (tab !== 'paint' || !paint) return;
  if (tool === 'corners' && corners.length) {
    ctx.beginPath();
    corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (hover) ctx.lineTo(hover[0], hover[1]);
    ctx.closePath();
    ctx.fillStyle = 'rgba(242,184,75,0.18)'; ctx.fill();
    ctx.strokeStyle = '#f2b84b'; ctx.lineWidth = 1.5; ctx.stroke();
    for (const [x, y] of corners) { ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fillStyle = '#f2b84b'; ctx.fill(); }
  }
  stamps.draw(ctx);
}

interface StampLayer { color: RGB; contours: Contour[]; rule: CanvasFillRule; path: Path2D }
let stamp: { name: string; width: number; cx: number; cy: number; layers: StampLayer[]; single: boolean; kind: StampKind } | null = null;
let stampIcon = '';
let stampRaster: Raster | null = null;
let stampSettings: Partial<ImageSettings> = {};

function setStamp(name: string, layers: Omit<StampLayer, 'path'>[], single = false, kind: StampKind = single ? 'icon' : 'picture') {
  const all = layers.flatMap((l) => l.contours);
  if (!all.length) throw new Error('nothing is left to stamp');
  const b = contourBounds(all);
  stamp = {
    kind, name, width: Math.max(1e-6, b.maxX - b.minX), cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, single,
    layers: layers.map((l) => ({ ...l, path: contoursPath(l.contours) })),
  };
  if (!single) stampIcon = '';
  $('stamp-preview').replaceChildren(tracedPreview({ width: stamp.width, height: b.maxY - b.minY, regions: stamp.layers }));
  $<HTMLButtonElement>('stamp-adjust').disabled = !stampRaster;
  const colours = new Set(stamp.layers.map((l) => hex(l.color))).size;
  $('stamp-info').textContent = single
    ? `${name}: painted in the highlighted colour. Move over the model to place it, click to paint. Right-drag turns the view.`
    : `${name}: ${plural(colours, 'colour')}. Move over the model to place it, click to paint. Right-drag turns the view.`;
  setTool('image');
}
function placeStamp(ctx: CanvasRenderingContext2D, x: number, y: number, pxPerMm: number, draw: (layer: StampLayer, scale: number) => void) {
  if (!stamp) return;
  const width = Number($<HTMLInputElement>('stamp-width-num').value) || num('stamp-width');
  const scale = (width * pxPerMm) / stamp.width;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(THREE.MathUtils.degToRad(-(Number($<HTMLInputElement>('stamp-angle-num').value) || 0)));
  ctx.scale(scale, -scale); // the picture's y is up
  ctx.translate(-stamp.cx, -stamp.cy);
  for (const layer of stamp.layers) draw(layer, scale);
  ctx.restore();
}
/**
 * The palette colour for a stamp's colour, in `colours` (the palette with the
 * stamp's new colours added): one already that colour, else a new one while
 * there is room, else the nearest (in Oklab, as the rest of the app measures).
 */
function paletteIndexOf(c: RGB, colours: RGB[]): number {
  const i = colours.findIndex((p) => p[0] === c[0] && p[1] === c[1] && p[2] === c[2]);
  if (i >= 0) return i;
  if (colours.length < MAX_COLOURS) { colours.push(c); return colours.length - 1; }
  const lab = (p: RGB) => oklab(p[0] / 255, p[1] / 255, p[2] / 255);
  const want = lab(c);
  let best = 0, bd = Infinity;
  colours.forEach((p, k) => { const q = lab(p); const d = (q[0] - want[0]) ** 2 + (q[1] - want[1]) ** 2 + (q[2] - want[2]) ** 2; if (d < bd) { bd = d; best = k; } });
  return best;
}
function stampImage(x: number, y: number) {
  if (!stamp) { status('Choose a picture first.'); return; }
  void stamps.place(x, y);
}
function cssColour(s: string): RGB {
  const g = document.createElement('canvas').getContext('2d')!;
  g.fillStyle = '#000';
  g.fillStyle = s;
  const v = String(g.fillStyle);
  if (v.startsWith('#')) return parseColour(v);
  const m = /rgba?\(([^)]+)\)/.exec(v);
  return m ? (m[1].split(/[\s,]+/).slice(0, 3).map(Number) as RGB) : [0, 0, 0];
}
async function loadStamp(file: File) {
  try {
    if (/\.svg$/i.test(file.name)) {
      const doc = parseSvg(await file.text());
      const shapes = doc.shapes.filter((sh) => sh.fill !== 'none');
      if (!shapes.length) throw new Error('there are no filled shapes in it');
      stampRaster = null; stampSettings = {};
      setStamp(file.name, shapes.map((sh) => ({ color: cssColour(sh.fill ?? '#000000'), contours: sh.contours, rule: sh.fillRule })));
    } else {
      status(`Opening ${file.name}…`);
      const pic = await decodePicture(file.name, new Uint8Array(await file.arrayBuffer()));
      const raster = downscale({ width: pic.width, height: pic.height, data: new Uint8ClampedArray(pic.data) }, 1024);
      const prepared = await prepareImage(raster, file.name, stampSettings, { title: 'Prepare image', maxColors: MAX_COLOURS });
      if (!prepared) { status(`${file.name} was not used.`); return; }
      stampRaster = raster; stampSettings = prepared.settings;
      setStamp(file.name, prepared.regions.map((r) => ({ color: r.color, contours: r.contours, rule: 'evenodd' as CanvasFillRule })));
    }
    status(`${file.name} is ready: click the model to paint it.`);
  } catch (err) {
    status(`${file.name}: ${errorText(err)}`);
  }
}
$<HTMLInputElement>('stamp-file').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) await loadStamp(file);
};
$('stamp-icon').onclick = async () => {
  try {
    const icons = await import('./symbol-picker.ts');
    const pick = await icons.pickSymbol(stampIcon);
    if (!pick) return;
    const shapes = await icons.symbolShapes(pick.id, 24);
    if (!shapes.length) throw new Error('it has no shapes');
    stampRaster = null; stampSettings = {};
    setStamp(`The ${pick.name} icon`, shapes.map((sh) => ({ color: palette[active], contours: sh.contours, rule: sh.fillRule })), true);
    stampIcon = pick.id;
    status(`The ${pick.name} icon is ready: click the model to paint it in colour ${active + 1}.`);
  } catch (err) {
    status(`The icons couldn't be loaded: ${errorText(err)}`);
  }
};
$('stamp-adjust').onclick = async () => {
  if (!stampRaster || !stamp) return;
  const prepared = await prepareImage(stampRaster, stamp.name, stampSettings, { title: 'Prepare image', maxColors: MAX_COLOURS });
  if (!prepared) return;
  stampSettings = prepared.settings;
  setStamp(stamp.name, prepared.regions.map((r) => ({ color: r.color, contours: r.contours, rule: 'evenodd' as CanvasFillRule })), false, stamp.kind);
};
$('stamp-emoji').onclick = async () => {
  try {
    const { pickEmoji, emojiRaster } = await import('./emoji-picker.ts');
    const pick = await pickEmoji();
    if (!pick) return;
    if (pick.style === 'outline') {
      const icons = await import('./symbol-picker.ts');
      const shapes = await icons.symbolShapes(pick.id, 24);
      if (!shapes.length) throw new Error('it has no shapes');
      stampRaster = null; stampSettings = {};
      setStamp(`The ${pick.name} emoji`, shapes.map((sh) => ({ color: palette[active], contours: sh.contours, rule: sh.fillRule })), true, 'emoji');
      status(`The ${pick.name} emoji is ready: click the model to paint it in colour ${active + 1}.`);
      return;
    }
    status(`Drawing the ${pick.name} emoji…`);
    const raster = await emojiRaster(pick.svg, 512);
    const prepared = await prepareImage(raster, pick.name, stampSettings, { title: 'Prepare image', maxColors: MAX_COLOURS });
    if (!prepared) { status(`The ${pick.name} emoji was not used.`); return; }
    stampRaster = raster; stampSettings = prepared.settings;
    setStamp(`The ${pick.name} emoji`, prepared.regions.map((r) => ({ color: r.color, contours: r.contours, rule: 'evenodd' as CanvasFillRule })), false, 'emoji');
    status(`The ${pick.name} emoji is ready: click the model to paint it.`);
  } catch (err) {
    status(`The emoji couldn't be loaded: ${errorText(err)}`);
  }
};

// ---------- stamps kept as stamps (stamp-tool.ts, stamps-panel.ts) and the Measure tool ----------
let textLayers: { key: string; layers: RecordLayer[]; width: number } | null = null;
let imageLayers: { key: string; of: object; layers: RecordLayer[]; palette?: RGB[] } | null = null;
/** The stamp the text or picture tool would place now: its layers in palette colours. */
function stampDraft(): StampDraft | null {
  if (tool === 'text') {
    const t = textShape;
    if (!t || t.empty) return null;
    const key = `${t.key}|${outlineColour()}|${active}`;
    if (textLayers?.key !== key) {
      const layers: RecordLayer[] = [];
      if (t.outline.length) layers.push({ contours: t.outline, rule: 'nonzero', colour: outlineColour() });
      layers.push({ contours: t.letters, rule: 'nonzero', colour: active });
      const b = contourBounds([...t.letters, ...t.outline]);
      textLayers = { key, layers, width: Math.max(0.1, b.maxX - b.minX) };
    }
    const text = $<HTMLTextAreaElement>('text-value').value.trim().replace(/\s*\n\s*/g, ' / ');
    return { name: `"${text}"`, kind: 'text', layers: textLayers.layers, width: textLayers.width, angle: Number($<HTMLInputElement>('text-angle-num').value) || 0 };
  }
  if (tool === 'image' && stamp) {
    const one = stamp.single || $<HTMLInputElement>('stamp-one').checked;
    const key = `${one}|${active}|${JSON.stringify(palette)}`;
    if (imageLayers?.of !== stamp || imageLayers.key !== key) {
      const next = palette.slice();
      const layers = stamp.layers.map((l): RecordLayer => ({ contours: l.contours, rule: l.rule === 'evenodd' ? 'evenodd' : 'nonzero', colour: one ? active : paletteIndexOf(l.color, next) }));
      imageLayers = { key, of: stamp, layers, palette: next.length > palette.length ? next : undefined };
    }
    const width = Number($<HTMLInputElement>('stamp-width-num').value) || num('stamp-width');
    return { name: stamp.name, kind: stamp.kind, layers: imageLayers.layers, width, angle: Number($<HTMLInputElement>('stamp-angle-num').value) || 0, palette: imageLayers.palette };
  }
  return null;
}
const stamps = new StampTool({
  stage,
  paint: () => paint,
  picker: () => picker,
  palette: () => palette,
  status,
  draft: stampDraft,
  placing: () => tab === 'paint' && (tool === 'text' || tool === 'image'),
  hover: () => hover,
  changed: () => { updatePaintInfo(); updateHistory(); },
  usePalette: (colours) => {
    while (names.length < colours.length) names.push('');
    palette = colours.slice();
    paint?.usePalette(palette, names, true);
    renderPalette();
  },
  redraw: () => { drawOverlay(); stage.render(); },
});
function renderStamps() {
  renderStampsPanel($('stamps-panel'), stamps, {
    palette: () => palette,
    status,
    useStampTool: (r) => { if (tool !== 'text' && tool !== 'image') setTool(r.kind === 'text' ? 'text' : 'image'); },
    changed: () => { renderStamps(); updatePaintInfo(); updateHistory(); drawOverlay(); stage.render(); },
  });
}
stamps.onList = renderStamps;
function renderBorderColours() {
  const sel = $<HTMLSelectElement>('stamp-border-colour');
  const keep = Number(sel.value);
  sel.replaceChildren(...palette.map((c, i) => h('option', { value: String(i), title: hex(c).toUpperCase() }, `Colour ${i + 1}`)));
  sel.value = String(Number.isInteger(keep) && keep >= 0 && keep < palette.length && sel.dataset.set ? keep : palette.length > 1 && active === 0 ? 1 : 0);
  $('stamp-border-swatch').style.background = hex(palette[Number(sel.value)] ?? palette[0]);
}
$('stamp-border-colour').addEventListener('change', () => { $('stamp-border-colour').dataset.set = '1'; renderBorderColours(); drawOverlay(); });
$('stamp-border').addEventListener('change', () => { $('stamp-border-rows').classList.toggle('hidden', !$<HTMLInputElement>('stamp-border').checked); drawOverlay(); });
pair('stamp-border-width', 'stamp-border-width-num', () => drawOverlay());
pair('stamp-border-round', 'stamp-border-round-num', () => drawOverlay());
for (const b of $('stamp-mode').querySelectorAll<HTMLButtonElement>('button')) b.addEventListener('click', () => {
  for (const o of $('stamp-mode').querySelectorAll('button')) o.classList.toggle('active', o === b);
  drawOverlay();
});
// Shift + wheel and Alt + wheel over the chosen stamp size and turn it, before the view would zoom
$('stage').addEventListener('wheel', (e) => {
  if (tab !== 'paint') return;
  const [x, y] = local(e);
  if (stamps.wheel(e, x, y)) { e.preventDefault(); e.stopPropagation(); }
}, { capture: true, passive: false });
// the chosen stamp's handles and the measurements (measure-tool.ts) follow the view as it turns
stage.onFrame = () => { if ((tab === 'paint' && stamps.selected) || measurer?.active) drawOverlay(); };


// ---------- saving ----------
function exportName(): string {
  return ($<HTMLInputElement>('export-name').value.trim() || loaded?.model.name || 'model').replace(/[\\/:*?"<>|]+/g, '_');
}

async function save(name: string, parts: Uint8Array[]): Promise<boolean> {
  if (desktop) {
    const where = await saveFile(name, join(parts));
    if (where) notify(`Saved ${baseName(where)}.`, { log: `Saved ${where}.` });
    return !!where;
  }
  const url = URL.createObjectURL(new Blob(parts as BlobPart[]));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  notify(`Saved ${name}.`);
  return true;
}

async function thumbnail(): Promise<Uint8Array | null> {
  if (!$<HTMLInputElement>('export-thumb').checked) return null;
  return unCompared(async () => {
    const was = look;
    if (paint) setLook('painted');
    try { return await stage.thumbnail(512); } finally { setLook(was); }
  });
}
/** `make` run with the edited model shown, not the original shown to compare (the picture is drawn at once, so the view doesn't flicker). */
async function unCompared<T>(make: () => Promise<T>): Promise<T> {
  const was = comparing, held = latched;
  if (was) compare(false);
  const pending = make();
  if (was) compare(true, held);
  return pending;
}

// ---------- the whole model, or each piece of it cut ----------
let exportWhat: 'model' | 'pieces' = 'model';
function setExportWhat(w: 'model' | 'pieces') {
  exportWhat = w;
  for (const b of $('export-what').querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('active', b.dataset.what === w);
  $('export-flat-row').classList.toggle('hidden', w !== 'pieces');
  $('export-one-row').classList.toggle('hidden', w !== 'pieces');
  $<HTMLButtonElement>('export-split').disabled = w === 'pieces' ? !cut.painted : !paint;
}
for (const b of $('export-what').querySelectorAll<HTMLButtonElement>('button')) b.onclick = () => setExportWhat(b.dataset.what as 'model' | 'pieces');

/** Saves each piece when Each piece is chosen; false when the whole model is to be saved. */
async function savePieces(format: PieceFormat): Promise<boolean> {
  if (exportWhat !== 'pieces' || !cut.pieces) return false;
  try {
    const done = await cut.save(format, exportName(), { thumbnail: $<HTMLInputElement>('export-thumb').checked, depth: splitDepth(), baked: !$<HTMLInputElement>('export-keep').checked, oneFile: $<HTMLInputElement>('export-one').checked });
    if (done) { $('export-info').textContent = done; notify('The pieces are saved.', { text: done }); }
  } catch (e) {
    const msg = errorText(e);
    if (format === 'split' && /manifold|closed|NotManifold|wound/i.test(msg)) notifyFailure('Split by colour failed on a piece.', e, { text: 'A piece has holes or loose edges. The painted 3MF works for any piece.', log: `Split by colour failed on a piece: ${msg}` });
    else notifyFailure("The pieces couldn't be saved.", e, { log: `The pieces couldn't be saved: ${msg}` });
  }
  updateButtons();
  return true;
}

/** The painted 3MF of the model shown, as the Save panel's choices say. */
async function model3mf(name: string): Promise<{ parts: Uint8Array[]; baked: ReturnType<PaintView['baked']> | null }> {
  if (!loaded) throw new Error('No model is open');
  const bake = !!paint && !$<HTMLInputElement>('export-keep').checked;
  const baked = bake ? paint!.baked() : null;
  const model = baked
    ? { mesh: baked.mesh, codes: [], faceMaterial: baked.faceMaterial }
    : { mesh: loaded.model.mesh, codes: paint ? paint.paintCodes() : [], faceMaterial: paint?.faceMaterial };
  return { parts: await painted3mf({ name, ...model, palette, names, thumbnail: await thumbnail() }), baked };
}

/** The painted 3MF of the model open, named for saving, with the colours it uses. */
async function make3mf() {
  const name = exportName();
  const used = paint ? [...paint.materialsUsed()].sort((a, b) => a - b) : [0];
  const { parts, baked } = await model3mf(name);
  return { name, parts, used, baked };
}

$('export-3mf').onclick = async () => {
  if (!loaded || await savePieces('3mf')) return;
  progress('Writing the painted 3MF…', 0.3);
  await frame();
  try {
    const { name, parts, used, baked } = await make3mf();
    progress(null);
    if (await save(`${name}.3mf`, parts)) {
      $('export-info').textContent = `${name}.3mf: ${plural(palette.length, 'filament')} in the palette, ${used.length} used (${used.map((u) => u + 1).join(', ')}). `
        + (baked
          ? `The paint is cut into ${plural(baked.mesh.triangles.length / 3, 'triangle')} of its own colours: any 3MF reader shows them, and Bambu Studio asks which filament prints each colour.`
          : 'In the slicer give filament n the colour shown under Filaments (the file says it, but the slicers keep their own filament colours).');
    }
  } catch (e) {
    notifyFailure("The 3MF couldn't be saved.", e, { log: `The 3MF couldn't be written: ${errorText(e)}` });
  } finally { progress(null); }
};

// ---------- colour mixing: a Bambu Studio project for the P3C ----------
// Painted in colour mixes (Colour mixing on Texture, or in Paint custom
// texture opened by Edit material), each colour is named for its recipe: saved as
// a project whose five spools are filaments 1 to 5 and whose mixes follow,
// the paint renumbered to them (export.ts).
let wasMixing = false;
function updateMixExport() {
  const b = $<HTMLButtonElement>('export-mixing');
  const ok = !!loaded && !!paint && isMixPalette(palette, names);
  // colours that aren't mixes in a palette that otherwise is (added, matched or renamed since)
  const mixed = palette.map((_, i) => !!parseRecipeId(names[i] ?? ''));
  const notMixes = mixed.some((m) => m) ? mixed.map((m, i) => (m ? 0 : i + 1)).filter((i) => i) : [];
  const which = notMixes.length === 1 ? `Colour ${notMixes[0]} isn't` : `Colours ${notMixes.slice(0, -1).join(', ')} and ${notMixes[notMixes.length - 1]} aren't`;
  b.disabled = !ok;
  // the main Save button: the mixing 3MF when painted in mixes, else the painted 3MF
  const mixing = mixed.some((m) => m);
  b.classList.toggle('hidden', !mixing);
  b.classList.toggle('primary', ok);
  $('export-3mf').classList.toggle('primary', !ok);
  $('export-mix-layer-row').classList.toggle('hidden', !mixing);
  b.title = ok ? 'A Bambu Studio project for the P3C: the five spools, then a mixed filament per colour (the whole model)'
    : notMixes.length ? `${which} a colour mix (added, matched or renamed since): remove ${notMixes.length === 1 ? 'it' : 'them'}, or paint in mixes again on Texture (Colour mixing under Colours, or in Edit material), to save for colour mixing`
    : 'Paint the model in colour mixes first: on Texture, choose Colour mixing (CMYK + white) under Colours, or in Edit material';
  if (wasMixing && !ok && loaded && paint && notMixes.length) status(`${which} a colour mix, so the Bambu mixing 3MF (P3C) can't be saved until ${notMixes.length === 1 ? 'it is' : 'they are'} removed or made mixes again.`);
  wasMixing = ok;
}

$('export-mixing').onclick = async () => {
  if (!loaded || !paint) return;
  const name = exportName();
  const layer = ($<HTMLSelectElement>('export-mix-layer').value === '0.16' ? '0.16' : '0.20') as MixLayer;
  progress('Writing the colour mixing 3MF…', 0.3);
  await frame();
  try {
    const spools = mixUsed?.spools ?? plan?.mixing?.spools ?? DEFAULT_SPOOLS;
    const parts = await mixing3mf({ name, mesh: loaded.model.mesh, codes: paint.paintCodes(), faceMaterial: paint.faceMaterial, palette, names, spools, layer, thumbnail: await thumbnail() });
    progress(null);
    if (await save(`${name} P3C mixing.3mf`, parts)) {
      const mixes = new Set(names.filter((n) => /-/.test(n))).size;
      $('export-info').textContent = `${name} P3C mixing.3mf: a Bambu Studio project for the P3C at ${layer} mm, 5 spools (cyan, magenta, yellow, black, white as filaments 1 to 5) and ${plural(mixes, 'mixed filament')}. `
        + 'Open it as a project, check the five spools match yours, then slice. Mix recipes from Bambu Studio.';
    }
  } catch (e) {
    notifyFailure("The colour mixing 3MF couldn't be saved.", e, { log: `The colour mixing 3MF couldn't be written: ${errorText(e)}` });
  } finally { progress(null); }
};

$('export-stl').onclick = async () => {
  if (!loaded || await savePieces('stl')) return;
  const name = exportName();
  await save(`${name}.stl`, [stl(loaded.model.mesh, name)]);
};

installGlbExport($<HTMLButtonElement>('export-glb'), $<HTMLInputElement>('export-glb-texture'), {
  paint: () => paint, mesh: () => loaded?.model.mesh ?? null, palette: () => palette, names: () => names,
  exportName, save, status, progress, info: (t) => { $('export-info').textContent = t; },
});

/** How deep each colour reaches into a split by colour, mm. */
const splitDepth = () => { const v = num('split-depth'); return Number.isFinite(v) && v > 0 ? Math.max(0.2, Math.min(10, v)) : 1.2; };

// the Save column's choices, kept between runs
const SAVE_KEY = 'model-painter-save';
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Record<string, unknown>;
  for (const id of ['export-keep', 'export-one', 'export-thumb']) if (typeof saved[id] === 'boolean') $<HTMLInputElement>(id).checked = saved[id] as boolean;
  if (typeof saved['split-depth'] === 'string' && saved['split-depth']) $<HTMLInputElement>('split-depth').value = saved['split-depth'] as string;
} catch { /* the defaults */ }
for (const id of ['export-keep', 'export-one', 'export-thumb', 'split-depth']) $(id).addEventListener('change', () => {
  const out: Record<string, unknown> = {};
  for (const k of ['export-keep', 'export-one', 'export-thumb']) out[k] = $<HTMLInputElement>(k).checked;
  out['split-depth'] = $<HTMLInputElement>('split-depth').value;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(out)); } catch { /* not kept */ }
});
$('export-split').onclick = async () => {
  if (await savePieces('split') || !paint) return;
  const name = exportName();
  progress('Splitting the model by colour…', 0.2, () => jobs.cancel());
  await frame();
  try {
    const baked = paint.baked();
    // in the worker: manifold on a big model would hold the page up
    const split = await jobs.split(baked.mesh, baked.faceMaterial, palette.length, { depth: splitDepth() });
    progress('Writing the 3MF…', 0.8);
    await frame();
    const parts = split.parts.map((p) => ({ name: `Colour ${p.material + 1}`, mesh: p.mesh, colour: p.material }));
    // inlays the Relief tab made for the sunk colours of this model
    const inlays = loaded ? reliefTab.inlays(loaded.id) : [];
    inlays.forEach((p, i) => parts.push({ name: `Inlay ${i + 1} (colour ${p.colour + 1})`, mesh: p.mesh, colour: p.colour }));
    const bytes = await parts3mf(name, parts, palette, await thumbnail(), names);
    progress(null);
    if (await save(`${name} by colour.3mf`, bytes)) {
      $('export-info').textContent = `${plural(parts.length, 'part')}, one per colour, each ${formatLength(splitDepth(), 2)} deep under its paint.` + (split.warnings.length ? ` ${split.warnings.join('; ')}.` : '');
    }
  } catch (e) {
    const msg = errorText(e);
    if (e instanceof Cancelled) status('Split by colour stopped.');
    else if (/manifold|closed|NotManifold|wound/i.test(msg)) notify('Split by colour needs a watertight model.', { tone: 'warn', text: 'The model has holes or loose edges. Make watertight on Repair closes them; the painted 3MF works for any model.', go: { name: 'Repair', tab: 'repair' }, log: 'Split by colour needs a closed model (no holes or loose edges). The painted 3MF works for any model.' });
    else notifyFailure('Split by colour failed.', e, { log: `Split by colour failed: ${msg}` });
  } finally { progress(null); }
};

// ---------- projects: the work saved and opened again, and the library ----------
// A project (core/project.ts) keeps the model as it came, its textures, the
// watertight model, the cuts and pieces, the paint and palette of each, and
// the settings of every tab and tool. Save to library (Ctrl+S) keeps it in the
// library (library-view.ts), Save file writes its .mpaint; opening one, from
// the library, a file, a drop or the desktop's Open with, puts it all back.
// Autosave keeps the work in the library every so often once it changes.

/** changes to the work, and how many there were when it was last saved or opened */
let edits = 0;
let savedEdits = 0;
let lastEdit = 0;
let lastSave = 0;
let saving = false;
/** the project open: where it is in the library (null when it is not there yet) and what was typed when it was saved */
let project: ProjectInfo = { id: null, name: '', description: '', tags: [], named: false, keepLast: false };
/** `keepLast`: an earlier save of it was opened, so its last save is kept in its history when it is saved over, autosave or not */
interface ProjectInfo { id: string | null; name: string; description: string; tags: string[]; named: boolean; keepLast: boolean }
function edited() { edits++; lastEdit = performance.now(); if (shown === 'finished' && !switching) finishedWork++; }

/** What the page keeps with a project besides the models. */
interface PageState {
  tab: string;
  tool: Tool;
  active: number;
  inputs: InputValues;
  finishBase: FinishSettings['base'];
  cutWall: string;
  cutSpread: string;
  plan: TexturePlan | null;
  finishInfo: { request: string; out: Omit<FinishOutput, 'model'>; triangles: number; before: number; stale: boolean } | null;
  stamp: { name: string; layers: { color: RGB; contours: Contour[]; rule: CanvasFillRule }[] } | null;
  stampSettings: Partial<ImageSettings>;
  exportWhat: 'model' | 'pieces';
  camera: { position: number[]; target: number[] };
  paintResult: string;
  /** the picture stamp is one colour (an icon), painted in the highlighted colour */
  stampSingle?: boolean;
  /** what the picture stamp is: a picture, an icon or an emoji */
  stampKind?: StampKind;
  /** the text tool's font and its button choices (alignment, curve, outline) */
  text?: { font: string; label: string; align: string; curve: string; outline: string };
  /** the Relief tab's colour heights (its other settings are among the inputs) */
  relief?: ReliefState;
  /** Texture, Edit material: each material's plan as Paint custom texture last painted it */
  materialPlans?: [number, TexturePlan][];
  /** the colour mixes painted last, whose spools the mixing 3MF has */
  mixUsed?: MixPlan | null;
  /** History's steps done, by name, oldest first (absent in older files: made from what the project holds) */
  history?: SavedStep[];
}

/** The panels whose inputs a project keeps (the Cut tab's own are kept with each cut). */
const inputRoots = () => [$('tab-paint'), $('tab-textures'), $('tab-finish'), $('tab-relief'), $('thickness-step'), $('export-panel')];
const NOT_KEPT = new Set(['autosave']);

function pageState(): PageState {
  return {
    tab, tool, active,
    inputs: readInputs(inputRoots(), NOT_KEPT),
    finishBase: baseShape(),
    cutWall: $<HTMLInputElement>('cut-wall').value,
    cutSpread: $<HTMLInputElement>('cut-spread').value,
    plan,
    finishInfo: finishInfo && { request: finishInfo.request, out: finishInfo.out, triangles: finishInfo.triangles, before: finishInfo.before, stale: finishInfo.from !== changes },
    stamp: stamp && { name: stamp.name, layers: stamp.layers.map((l) => ({ color: l.color, contours: l.contours, rule: l.rule })) },
    stampSettings,
    exportWhat,
    camera: { position: stage.camera.position.toArray(), target: stage.controls.target.toArray() },
    paintResult: $('paint-result').textContent ?? '',
    stampSingle: stamp?.single ?? false,
    stampKind: stamp?.kind,
    text: { font: textFont, label: $('text-font').textContent ?? '', align: segmentValue('text-align', 'align'), curve: segmentValue('text-curve', 'curve'), outline: segmentValue('text-outline', 'outline') },
    relief: reliefTab.getState(),
    materialPlans: [...materialPlans],
    mixUsed,
    history: historyToKeep(),
  };
}

/** History's steps done, by name, for a project: those it kept and those done since; a repair still on the model by its place in the list. */
function historyToKeep(): SavedStep[] {
  const ops = originalSlot()?.source?.state.clean.steps ?? [];
  const clean = (list: CleanOp[] | undefined) => {
    const at = (list ?? []).map((op) => ops.indexOf(op));
    return at.length && at.every((i) => i >= 0) ? { clean: at } : {};
  };
  const done: SavedStep[] = timeline.steps.slice(0, timeline.done).flatMap((st) => {
    if (st.kind === 'paint' && !st.paint?.stepInfo(st.id!)) return [];
    const look = stepLook(st);
    return [{ label: look.label, icon: look.icon, at: st.at, ...clean(st.ops) }];
  });
  const kept: SavedStep[] = savedSteps.map((st) => ({ label: st.label, icon: st.icon, ...(st.at ? { at: st.at } : {}), ...clean(st.ops) }));
  return [...kept, ...done].slice(-SAVED_STEPS);
}

/** A model and its paint as a project keeps them: copies of what changes, so painting on while it is written changes nothing in it. */
function slotProject(s: Slot): ProjectModel {
  const l = s.loaded;
  const { paint: _paint, ...model } = l.model;
  return {
    model: { ...model, materials: model.materials.map((m) => ({ ...m })), mesh: { positions: l.original, triangles: l.model.mesh.triangles } },
    turn: l.turn.slice(), scale: l.scale, use: l.use.slice(),
    paint: s.paint ? { faceMaterial: s.paint.faceMaterial.slice(), codes: new Map(s.paint.codes) } : null,
    palette: s.palette.map((c) => c.slice() as RGB), names: s.palette.map((_, i) => s.names[i] ?? ''), look: s.look,
    ...(() => { const st = stamps.stackOf(s.paint); return st && st.records.length ? { stamps: { records: st.records.slice(), under: st.under } } : {}; })(),
  };
}

/** What the original was made from, for the project: when it was posed or cleaned, or has a skeleton to pose it by later. */
function madeFrom(l: Loaded): Pick<ProjectModel, 'source'> {
  if (!l.source && !l.model.rig) return {};
  return { source: projectOf(l.source ??= freshSession(l.model, l.original)) };
}

/** The relief steps made on a model, for the project: their names, the model before the first (so Back to it still works) and its inlays. */
function reliefOf(on: ReliefOn, s: Slot): Pick<ProjectModel, 'relief'> {
  const steps = stepsOn(on);
  if (!steps.length) return {};
  const first = steps[0].before;
  const inlays = reliefTab.inlays(s.loaded.id);
  return {
    relief: {
      steps: steps.map((x) => x.what),
      ...(steps.some((x) => x.repair) ? { repairs: steps.flatMap((x, i) => (x.repair ? [i] : [])) } : {}),
      ...(steps.some((x) => x.cut) ? { cuts: steps.flatMap((x, i) => (x.cut ? [i] : [])) } : {}),
      ...(first ? { before: { ...slotProject(first), ...(on === 'original' ? madeFrom(first.loaded) : {}) } } : {}),
      ...(inlays.length ? { inlays } : {}),
    },
  };
}

/** The work as it is now. */
function projectNow(thumbnail: Uint8Array | null): Project {
  if (!loaded) throw new Error('No model is open');
  const now: Slot = { loaded, paint, picker, look, palette, names };
  const original = shown === 'original' ? now : other!;
  const finished = shown === 'finished' ? now : other;
  return {
    version: PROJECT_VERSION, name: exportName(), saved: Date.now(), app: 'Model Workshop',
    original: { ...slotProject(original), ...madeFrom(original.loaded), ...reliefOf('original', original) },
    finished: finished ? { ...slotProject(finished), ...reliefOf('finished', finished) } : null, shown,
    cut: cut.state(), page: pageState() as unknown as Record<string, unknown>,
    images: stampRaster ? { stamp: stampRaster } : {},
    thumbnail,
  };
}

/** A picture of the work for the library and the project: its paint when it has any. The view never shows the paint for it. */
async function projectThumbnail(): Promise<Uint8Array | null> {
  return unCompared(projectPicture);
}
async function projectPicture(size = 384): Promise<Uint8Array | null> {
  const flip = !!paint && !!loaded && look !== 'painted';
  if (flip) { paint!.object.visible = true; loaded!.textured.object.visible = false; }
  // the picture is drawn before the first wait in it, so the view is as it was before it is shown again
  const pending = stage.thumbnail(size);
  if (flip) { paint!.object.visible = false; loaded!.textured.object.visible = true; stage.render(); }
  try { return await pending; } catch { return null; }
}

/** What the library lists of the work. */
function summary() {
  const sourceName = (shown === 'original' ? loaded : other?.loaded)?.model.name ?? loaded?.model.name ?? '';
  return {
    sourceName, triangles: loaded ? loaded.model.mesh.triangles.length / 3 : 0, colours: palette.map((c) => hex(c)),
    watertight: shown === 'finished' || !!other, pieces: cut.pieces?.length ?? 0,
  };
}

/** The project's file, as bytes. */
async function projectBytes(thumbnail: Uint8Array | null): Promise<Uint8Array> {
  // with the variants kept (variants-view.ts)
  return join(await writeProject({ ...projectNow(thumbnail), variants: variants?.forProject() }));
}

/** Saves the work to the library: over the project open, or (Save as, or never named) as one named in the dialog. */
async function saveToLibrary(asNew: boolean): Promise<boolean> {
  if (!loaded) { status('Open a model first.'); return false; }
  if (saving) { status('Saving already…'); return false; }
  saving = true;
  try {
    const thumb = await projectThumbnail();
    let details = { name: project.name || exportName(), description: project.description, tags: project.tags };
    if (asNew || !project.id || !project.named) {
      const d = await library.details(asNew ? 'Save as a new project' : 'Save to library', details, thumb);
      if (!d) { status('Not saved.'); return false; }
      details = d;
    }
    const at = edits;
    progress('Saving to the library…', 0.3);
    await frame();
    const bytes = await projectBytes(thumb);
    progress('Saving to the library…', 0.8);
    const origin = asNew && project.id ? { id: project.id, name: project.name } : undefined;
    const was = project;
    const meta = await library.save({ id: asNew ? null : project.id, ...details, auto: false, keepLast: project.keepLast, origin, project: bytes, thumbnail: thumb, ...summary() });
    // (unless other work was opened meanwhile)
    if (project === was) {
      project = { id: meta.id, name: meta.name, description: meta.description, tags: meta.tags, named: true, keepLast: false };
      savedEdits = at;
    }
    lastSave = performance.now();
    notify(`Saved ${meta.name} to the library.`, { log: `Saved ${meta.name} to the library (${(bytes.length / 1e6).toFixed(1)} MB).` });
    return true;
  } catch (e) {
    notifyFailure("It couldn't be saved to the library.", e, { text: 'Save project as a file under Export keeps it instead.', log: `It couldn't be saved to the library: ${errorText(e)}` });
    return false;
  } finally {
    saving = false;
    progress(null);
    renderProject();
  }
}

/** Saves the project as a .mpaint file (a download in a browser). */
async function saveProjectFile() {
  if (!loaded) return;
  progress('Writing the project…', 0.3);
  await frame();
  try {
    const bytes = await projectBytes(await projectThumbnail());
    progress(null);
    await save(`${exportName()}${PROJECT_EXTENSION}`, [bytes]);
  } catch (e) {
    notifyFailure("The project couldn't be saved.", e, { log: `The project couldn't be written: ${errorText(e)}` });
  } finally { progress(null); }
}

// ---------- autosave ----------
const AUTOSAVE_KEY = 'model-painter-autosave';
let autosaveOn = true;
try { autosaveOn = localStorage.getItem(AUTOSAVE_KEY) !== 'off'; } catch { /* on */ }
$<HTMLInputElement>('autosave').checked = autosaveOn;
$('autosave').addEventListener('change', () => {
  autosaveOn = $<HTMLInputElement>('autosave').checked;
  try { localStorage.setItem(AUTOSAVE_KEY, autosaveOn ? 'on' : 'off'); } catch { /* not kept */ }
  renderProject();
});

/** Whether the last autosave failed (its notice is shown once until one works). */
let autosaveFailed = false;
/** Saves the work to the library when it changed: after a pause in the changes, or at least every two minutes while they go on (`now`: at once). */
async function autosave(now = false) {
  if (!autosaveOn || !loaded || saving || jobs.busy || stroke || edits === savedEdits) return;
  const t = performance.now();
  if (!now && t - lastEdit < 8000 && t - lastSave < 120_000) return;
  saving = true;
  const at = edits, was = project;
  try {
    const thumb = await projectThumbnail();
    const bytes = await projectBytes(thumb);
    if (project !== was) return; // other work was opened meanwhile
    const meta = await library.save({
      id: project.id, name: project.name || exportName(), description: project.description, tags: project.tags,
      auto: true, keepLast: project.keepLast, project: bytes, thumbnail: thumb, ...summary(),
    });
    if (project === was) {
      project = { ...project, id: meta.id, name: meta.name, keepLast: false };
      savedEdits = at;
    }
    lastSave = performance.now();
    autosaveFailed = false;
    renderProject();
  } catch (e) {
    lastSave = performance.now(); // not again at once
    // said once, until an autosave works again
    if (!autosaveFailed) notifyFailure('Autosave failed.', e, { text: 'Your work is not kept in the library. Save it as a project file to be safe.', buttons: [{ label: 'Save project file', icon: 'save', run: () => void saveProjectFile() }], log: `Autosave failed: ${errorText(e)}` });
    else status(`Autosave failed: ${errorText(e)}`);
    autosaveFailed = true;
  } finally { saving = false; }
}
setInterval(() => void autosave(), 4000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void autosave(true); });

/** The Project group: where the work is saved. */
function renderProject() {
  const has = !!loaded;
  for (const id of ['project-save', 'project-save-as', 'project-file']) $<HTMLButtonElement>(id).disabled = !has;
  const unsaved = edits !== savedEdits;
  $('project-info').textContent = !has ? 'Open a model, or a project from the library.'
    : project.id && project.named ? `In the library as ${project.name}${unsaved ? ', with changes since it was saved' : ''}.`
    : project.id ? `Autosaved to the library${unsaved ? '; changed since' : ''}. Save to library names it.`
    : unsaved ? (autosaveOn ? 'Not saved yet: autosave keeps it in the library when you pause.' : 'Not saved yet.') : 'Not saved yet.';
}
setInterval(renderProject, 5000);

// ---------- opening a project ----------
/** A model of a project, made ready to show (its textures read, its paint on it). */
async function slotOf(pm: ProjectModel, at: number, span: number): Promise<Slot> {
  const pictures = await readPictures(pm.model, at, span);
  const l: Loaded = { id: ++models, version: 0, model: pm.model, original: pm.model.mesh.positions.slice(), turn: pm.turn.slice(), scale: pm.scale, pictures, use: pm.use.slice() as Use[], textured: null as unknown as TexturedView };
  if (pm.source) l.source = sessionFromProject(pm.source);
  place(l);
  l.textured = new TexturedView(l.model, looks(l));
  let p: PaintView | null = null, pick: Picker | null = null;
  // all its colours: a colour-mixing palette holds more than a slicer's 16
  const colours = pm.palette.slice(0, MAX_PAINT);
  const named = colours.map((_, i) => pm.names?.[i] ?? '');
  if (pm.paint) {
    p = new PaintView(l.model.mesh, colours, named);
    p.groups = l.model.faceGroup;
    p.restore(pm.paint.faceMaterial, pm.paint.codes);
    if (pm.stamps?.records.length) {
      const view = p;
      stamps.stackOf(view)!.restore(pm.stamps.records.map((r) => readStamp(r, view.count)).filter((r) => !!r), pm.stamps.under);
    }
    p.onChange = onPaintChange;
    pick = new Picker(stage.renderer, p);
  }
  return { loaded: l, paint: p, picker: pick, look: p ? pm.look : 'original', palette: colours.length ? colours : DEFAULT_PALETTE.slice(0, 4), names: colours.length ? named : [] };
}

async function openProjectBytes(bytes: Uint8Array, name: string, from?: { meta: ProjectMeta; version?: ProjectVersion }) {
  if (jobs.busy) jobs.cancel();
  if (!(await mayClose(`Opening ${name}`))) { status(`${name} not opened: the open model is kept.`); return; }
  progress(`Opening ${name}…`, 0.03);
  status(`Opening ${name}…`);
  await frame();
  let p: Project;
  try { p = await readProject(bytes); } catch (e) { progress(null); notifyFailure(`${name} couldn't be opened.`, e, { text: 'It is not a project this app can read.', log: `${name}: ${errorText(e)}` }); return; }
  try {
    await openProject(p);
  } catch (e) {
    progress(null);
    notifyFailure(`${name} couldn't be opened.`, e, { log: `${name} couldn't be opened: ${errorText(e)}` });
    return;
  }
  project = from
    ? { id: from.meta.id, name: from.meta.name, description: from.meta.description, tags: from.meta.tags, named: from.meta.named, keepLast: !!from.version }
    : { id: null, name: p.name, description: '', tags: [], named: false, keepLast: false };
  variants?.load(p.variants ?? null);
  savedEdits = edits;
  lastSave = performance.now();
  renderProject();
  const what = from?.version ? `${from.meta.name} as saved ${new Date(from.version.at).toLocaleString()}` : from ? from.meta.name : name;
  const log = `${what} is open as it was saved${p.finished?.model.pieces?.length ? ', cut into its pieces' : p.cut?.result ? '. Its pieces were cut by an older Model Workshop: Cut it on Cut makes them again, as a step in History' : ''}.`;
  // pieces an older version cut are not kept: Cut it makes them again
  if (!p.finished?.model.pieces?.length && p.cut?.result) notify(`${what} is open as it was saved.`, { tone: 'warn', text: 'Its pieces were cut by an older Model Workshop. Cut it on Cut makes them again.', go: { name: 'Cut', tab: 'cut' }, log });
  else status(log);
}

/**
 * Puts a project's work back: its models, paint, palettes, the tab and tool,
 * settings, cuts and pieces, the stamp and the view. `variant`: a variant of
 * the work open, opened as a step of History (which stays, with the model as
 * opened); else History starts again with the steps the project kept.
 */
async function openProject(p: Project, variant = false) {
  const page = p.page as Partial<PageState>;
  closeModel(variant);
  const o = await slotOf(p.original, 0.1, 0.5);
  const f = p.finished ? await slotOf(p.finished, 0.6, 0.3) : null;
  // the models before their relief, for Remesh's Back
  const ob = p.original.relief?.before ? await slotOf(p.original.relief.before, 0.9, 0.02) : null;
  const fb = p.finished?.relief?.before ? await slotOf(p.finished.relief.before, 0.92, 0.02) : null;
  progress('Showing it…', 0.95);
  await frame();
  loaded = o.loaded; paint = o.paint; picker = o.picker; palette = o.palette; names = o.names;
  stage.content.add(loaded.textured.object);
  if (paint) stage.content.add(paint.object);
  other = f;
  // the relief steps made on each, and the inlays they made
  reliefSteps = [];
  const sides: [ReliefOn, ProjectModel | null, Slot | null, Slot | null][] = [['original', p.original, o, ob], ['finished', p.finished, f, fb]];
  for (const [on, pm, slot, before] of sides) {
    pm?.relief?.steps.forEach((what, i) => reliefSteps.push({ what, on, before: i === 0 ? before : null, ...(pm.relief!.repairs?.includes(i) ? { repair: true } : {}), ...(pm.relief!.cuts?.includes(i) ? { cut: true } : {}) }));
    if (slot && pm?.relief?.inlays) reliefTab.setInlays(slot.loaded.id, pm.relief.inlays);
  }
  // what was done on its edited model before it was saved isn't known: making it again asks first
  finishedWork = f ? 1 : 0;
  // the model as opened, for Original, and the steps the project kept, for History
  if (!variant) {
    keepOpenedOf(p, o, ob);
    savedSteps = projectSteps(p, page, o, f);
  }
  faceMapCache = null;
  setLook(o.look);
  applyTransform(false);
  // the settings, after the size (which sets how big the brush can be)
  if (page.inputs) writeInputs(inputRoots(), page.inputs, NOT_KEPT);
  for (const root of inputRoots()) for (const r of root.querySelectorAll<HTMLInputElement>('input[type="range"]')) fillSlider(r);
  // (None, kept by a project of 0.16.0 or before, meant no base made with Make watertight: the choice stays)
  setBaseShape(page.finishBase);
  showFillMode();
  if (page.cutWall) $<HTMLInputElement>('cut-wall').value = page.cutWall;
  if (page.cutSpread) $<HTMLInputElement>('cut-spread').value = page.cutSpread;
  finishInfo = f && page.finishInfo ? { request: page.finishInfo.request, out: page.finishInfo.out, triangles: page.finishInfo.triangles, before: page.finishInfo.before, from: page.finishInfo.stale ? -1 : changes } : null;
  // with an edited model, that is the one worked on (older projects may have saved the original shown)
  if (other) show('finished');
  // Basic's colours as they were planned and changed (after the inputs: the mode and count they were made for)
  restorePlan(page);
  active = Math.max(0, Math.min(palette.length - 1, page.active ?? 1));
  if (p.cut) cut.restore(p.cut); else cut.reset();
  if (page.stamp?.layers.length) {
    const raster = p.images.stamp;
    stampRaster = raster ? { width: raster.width, height: raster.height, data: new Uint8ClampedArray(raster.data) } : null;
    stampSettings = page.stampSettings ?? {};
    try { setStamp(page.stamp.name, page.stamp.layers, !!page.stampSingle, page.stampKind ?? (page.stampSingle ? 'icon' : 'picture')); } catch { stamp = null; }
  }
  if (page.text) {
    if (page.text.font) { textFont = page.text.font; textShape = null; if (page.text.label) $('text-font').textContent = page.text.label; }
    const seg: [string, string, string][] = [['text-align', 'align', page.text.align], ['text-curve', 'curve', page.text.curve], ['text-outline', 'outline', page.text.outline]];
    for (const [id, key, v] of seg) if (v) for (const b of $(id).querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('active', b.dataset[key] === v);
    textChanged();
  }
  setExportWhat(page.exportWhat === 'pieces' && cut.pieces ? 'pieces' : 'model');
  $<HTMLInputElement>('export-name').value = p.name || loaded.model.name;
  $('export-info').textContent = '';
  $('paint-result').textContent = page.paintResult ?? '';
  $('empty').classList.add('hidden');
  const model = (shown === 'original' ? loaded : other!.loaded).model;
  $('model-info').textContent = `${p.name}, a project of ${model.name} (${model.format}): ${plural(model.mesh.triangles.length / 3, 'triangle')}, ${plural(model.materials.length, 'material')}.`;
  $('model-notes').replaceChildren(...model.notes.map((n) => h('li', null, n)));
  for (const id of ['size-height', 'size-width', 'turn-x', 'turn-y', 'turn-z', 'turn-reset']) $<HTMLInputElement>(id).disabled = false;
  sources.reset();
  poseTab.reset();
  reliefTab.setState(page.relief);
  setTab(page.tab ?? 'model');
  if (page.tool) setTool(page.tool);
  if (page.camera?.position?.length === 3 && page.camera.target?.length === 3) {
    stage.camera.position.fromArray(page.camera.position);
    stage.controls.target.fromArray(page.camera.target);
    stage.controls.update();
  } else stage.frame(new THREE.Box3().setFromObject(stage.content));
  renderMaterials();
  renderPalette();
  updatePaintInfo();
  renderFinish();
  updateButtons();
  setMouse();
  stage.render();
  // Replace callbacks bound to the previous project before input resumes.
  historyPanel.render();
  progress(null);
}

/** The model as opened, from a project: the model as imported (kept once it was posed or repaired), else the model before its first remesh step, else its model. */
function keepOpenedOf(p: Project, o: Slot, ob: Slot | null) {
  const base = p.original.source?.base;
  if (!base) {
    const s = ob ?? o;
    keepOpened(s.loaded.model, s.loaded.original, s.loaded.pictures, s.loaded.use);
    return;
  }
  // its textures as the original's, by the same picture (or the same material)
  const l = o.loaded, byBytes = new Map<Uint8Array, Picture | null>(), byName = new Map(l.model.materials.map((m, i) => [m.name, i]));
  l.model.materials.forEach((m, i) => { if (m.texture?.bytes) byBytes.set(m.texture.bytes, l.pictures[i]); });
  const pictures = base.materials.map((m) => (m.texture?.bytes && byBytes.get(m.texture.bytes)) || (byName.has(m.name) ? l.pictures[byName.get(m.name)!] : null) || null);
  const use = base.materials.map((m, i): Use => (byName.has(m.name) ? l.use[byName.get(m.name)!] : pictures[i] ? 'texture' : m.colour ? 'colour' : 'none'));
  keepOpened(base, base.mesh.positions, pictures, use);
}

/** The steps a project kept, for History: as it listed them, or (a project from before it kept them) made from what it holds. */
function projectSteps(p: Project, page: Partial<PageState>, o: Slot, f: Slot | null): (SavedStep & { ops?: CleanOp[] })[] {
  const ops = o.loaded.source?.state.clean.steps ?? [];
  const withOps = (st: SavedStep) => {
    const mine = st.clean?.map((i) => ops[i]).filter((op): op is CleanOp => !!op);
    return mine?.length ? { ...st, ops: mine } : st;
  };
  if (page.history) return checkSavedSteps(page.history).map(withOps);
  const relief = (pm: ProjectModel | null) => (pm?.relief?.steps ?? []).map((what, i) => ({
    label: what.replace(/ \(.*$/, ''), icon: pm!.relief!.cuts?.includes(i) ? 'cut' : pm!.relief!.repairs?.includes(i) ? 'repair' : remeshIcon(what),
  }));
  const state = o.loaded.source?.state;
  const shownSlot = f ?? o;
  return stepsFromFacts({
    posed: !!state && isPosed(state.pose),
    repairs: ops.map((op) => ({ label: stepLabel(op), icon: stepIcon(op) })),
    before: relief(p.original), watertight: !!p.finished, after: relief(p.finished),
    painted: !!shownSlot.paint && (shownSlot.paint.codes.size > 0 || shownSlot.paint.faceMaterial.some((m) => m !== 0)),
  }).map(withOps);
}

const library = new Library({
  open: (meta, bytes, version) => openProjectBytes(bytes, meta.name, { meta, version }),
  status,
  saveFile: (name, bytes) => save(name, [bytes]),
  currentId: () => project.id,
});

/** Ctrl+O: a model or a project, from the open dialog. */
function chooseToOpen() {
  if (desktop) void openDesktop();
  else $<HTMLInputElement>('model-file').click();
}

$('project-save').onclick = () => void saveToLibrary(false);
$('project-save-as').onclick = () => void saveToLibrary(true);
$('project-file').onclick = () => void saveProjectFile();
for (const id of ['library-open', 'library']) $(id).onclick = () => void library.show();
$('formats').onclick = () => showFormats();
// every setting changed is a change to the work (the Cut tab says when its cuts change)
$('app').addEventListener('change', (e) => { if (e.target !== $('autosave') && !(e.target as Element).closest?.('#scene-variants')) edited(); });
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k !== 's' && k !== 'o') return;
  e.preventDefault(); // not the browser's own Save page or Open file
  if (document.querySelector('dialog[open]')) return;
  if (k === 's') void saveToLibrary(e.shiftKey);
  else chooseToOpen();
});

recipePanel = new RecipePanel($<HTMLButtonElement>('recipe-record'), $<HTMLButtonElement>('recipes'), $('recipe-info'), {
  hasModel: () => !!loaded,
  paint: () => { ensurePaint(); return paint; },
  view: () => {
    if (!paint) return null;
    const inv = paint.object.matrixWorld.clone().invert();
    // the flat view kept as a far eye with a narrow angle, which sees it the same
    const seen = stage.perspectiveView();
    const eye = seen.eye.applyMatrix4(inv), target = stage.controls.target.clone().applyMatrix4(inv);
    const up = stage.camera.up.clone().transformDirection(inv);
    return { eye: eye.toArray(), target: target.toArray(), up: up.toArray(), fov: seen.fov };
  },
  palette: (colours, given) => {
    if (!paint) return;
    names = colours.map((_, i) => given[i] ?? '');
    palette = colours.map((c) => c.slice() as RGB);
    paint.usePalette(palette, names, true);
    renderPalette();
  },
  watertight: async () => { await runFinish(); return shown === 'finished' && !!finishInfo; },
  repair: (op) => applyRepair(op),
  parts: (step) => cleanTab.parts.replay(step),
  cut: async (step) => {
    if (!loaded) return 'no model is open';
    // the planes placed on the box of the model to be cut: the edited one, or the original it is made from
    const box = boxOf((finishedSlot()?.loaded ?? loaded).model.mesh.positions);
    const cuts: CutAsMade[] = step.cuts.map((c) => ({
      dir: c.dir, normal: (c.dir === 'free' && c.turn ? normalOfTurn(c.turn) : c.normal) as [number, number, number], point: absolutePoint(box, c.at) as [number, number, number],
      ...(c.turn ? { turn: [...c.turn] as [number, number, number] } : {}), joint: { ...JOINT_DEFAULTS, ...c.joint },
    }));
    const notes = await applyCut({ cuts: cuts.map((c) => ({ normal: c.normal, point: c.point, joint: c.joint })), wall: step.wall }, cuts);
    return notes ? true : 'it could not be cut';
  },
  applied: () => { if (paint) setLook('painted'); updatePaintInfo(); updateButtons(); stage.render(); },
  open: async (src) => { const was = loaded; await openSource(src); return !!loaded && loaded !== was; },
  make3mf: async () => { const { name, parts } = await make3mf(); return { name, parts }; },
  save, status, progress: (t, f) => progress(t, f),
});

// ---------- printing: turning, mirrors, the printer, the Print tab, filaments, plates, the slicer ----------
/** Turns the model by R after its own turn, a step of History (`step`: its name there; `icon`: its icon). */
function turnBy(R: M3, what: string, step?: { label: string; icon: IconName; what?: string }) {
  if (!loaded) return;
  placeStep(step ?? { label: what ? what.replace(/\.$/, '') : 'Stood the way up that needs least support', icon: what ? 'rotate' : 'autoOrient' }, (l) => { l.turn = multiply(R, l.turn); });
  stage.frame(new THREE.Box3().setFromObject(stage.content), true);
  if (what) status(what);
}

/** Turns the model by R as a step Undo takes back (Lay flat). */
function turnStep(R: M3, what: string, step: string) {
  turnBy(R, what, { label: 'Laid flat', icon: 'layFlat', what: step });
}

/**
 * Changes the model's size or turn (`change`) as a step of History: Undo puts
 * back its size and turn as they were, and only those, so a Rotate after Lay
 * flat is undone on its own.
 */
function placeStep(look: { label: string; icon: IconName; what?: string }, change: (l: Loaded) => void) {
  if (!loaded) return;
  const model = loaded, from: Placing = { turn: model.turn.slice(), scale: model.scale };
  change(model);
  applyTransform();
  const to: Placing = { turn: model.turn.slice(), scale: model.scale };
  if (to.scale === from.scale && to.turn.every((v, i) => v === from.turn[i])) return;
  pushStep({ kind: 'place', label: look.label, icon: look.icon, what: look.what, place: { model, from, to } });
}

/** Mirrors the model shown across a plane of the view (its paint, UVs and colours mirrored with it). */
async function mirrorShown(axis: Axis) {
  if (!loaded || jobs.busy) return;
  // the Pose and Clean tabs make the model again from it as imported, unmirrored: mirroring keeps their work as it is now
  const src = loaded.source, rigged = !!(src?.base.rig ?? loaded.model.rig);
  if ((src && !untouched(src.state)) || rigged) {
    if (!(await ask('Mirror the model?', 'Mirroring keeps the model as it is posed and repaired now. Afterwards its pose and Repair steps can no longer be changed or taken away, unless you undo the mirror.', 'Mirror', 'mirror-keep'))) return;
    if (!loaded || jobs.busy) return;
  }
  const l = loaded, R = l.turn;
  const before = holdWork();
  // the stamps, to lay on the mirrored model where they were
  const st = stamps.stackOf(paint);
  const keptStamps = st?.records.length ? { records: st.records.slice(), mesh: { positions: l.model.mesh.positions, triangles: l.model.mesh.triangles } } : null;
  // the mirror in the model's own frame: Rᵀ M R
  const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
  const m = mirrorModel({
    original: l.original, triangles: l.model.mesh.triangles, uvs: l.model.uvs, vertexColours: l.model.vertexColours,
    faceMaterial: l.model.faceMaterial, faceGroup: l.model.faceGroup, paint: paint ? (st && keptStamps ? unstamped(paint, st.under) : { colour: paint.faceMaterial.slice(), codes: new Map(paint.codes) }) : null,
  }, multiply(Rt, multiply(mirrorOf(axis), R)));
  // a new model in its place (the one before kept for Undo); its skeleton (unmirrored) and the Pose and Clean work
  // stay behind: what they made is the model now
  const painted = !!paint;
  dropSlot({ loaded: l, paint, picker, look, palette, names });
  paint = null; picker = null;
  const model: ImportedModel = { ...l.model, mesh: m.mesh, uvs: m.uvs, vertexColours: m.vertexColours, faceMaterial: m.faceMaterial, faceGroup: m.faceGroup, paint: undefined, rig: undefined };
  const nl: Loaded = { ...l, id: ++models, version: 0, model, original: m.original, turn: l.turn.slice(), source: undefined, check: undefined, textured: null as unknown as TexturedView };
  loaded = nl;
  place(nl);
  nl.textured = new TexturedView(model, looks(nl));
  stage.content.add(nl.textured.object);
  if (painted) {
    ensurePaint();
    if (m.paint) paint!.restore(m.paint.colour, m.paint.codes);
  }
  setLook(look);
  applyTransform();
  // in the view's frame the mirror is M itself (the model's turn and size cancel)
  const M = mirrorOf(axis);
  if (keptStamps && paint) mirrorStamps(keptStamps.records, keptStamps.mesh, stamps.stackOf(paint)!, (v) => [0, 1, 2].map((d) => M[d * 3] * v[0] + M[d * 3 + 1] * v[1] + M[d * 3 + 2] * v[2]) as [number, number, number]);
  updatePaintInfo();
  updateHistory();
  sources.reset();
  poseTab.reset();
  recordStep('the mirror', before, { label: `Mirrored ${axis === 'x' ? 'left to right' : axis === 'y' ? 'front to back' : 'top to bottom'}`, icon: 'mirror' });
  status(`Mirrored ${axis === 'x' ? 'left to right' : axis === 'y' ? 'front to back' : 'top to bottom'}, its paint${keptStamps ? ' and stamps (still reading the right way round)' : ''} with it. Undo takes it back.`);
}

/** A new palette, and the paint's colours moved by `map` (null: as they are), undone in one step. */
function usePalette(colours: RGB[], given: string[], map: number[] | null) {
  if (paint) { paint.snapshot(); if (map) paint.remap(map); paint.usePalette(colours, given, true); }
  palette = colours.map((c) => [c[0], c[1], c[2]] as RGB);
  names = palette.map((_, i) => given[i] ?? '');
  active = Math.min(active, palette.length - 1);
  edited();
  renderPalette();
  updatePaintInfo();
  updateHistory();
  stage.render();
}

smarts = installPrintSmarts({
  stage,
  mesh: () => loaded?.model.mesh ?? null,
  name: exportName,
  pictures: () => loaded?.pictures ?? [],
  paint: () => paint,
  palette: () => palette,
  names: () => names,
  nameOf,
  usePalette,
  applyPaint: (fm, codes, what) => {
    if (!loaded) return;
    ensurePaint();
    paint!.snapshot();
    paint!.restore(fm, codes, true);
    setLook('painted');
    updatePaintInfo();
    updateHistory();
    status(`${what} Undo takes it off.`);
  },
  turnBy,
  mirror: mirrorShown,
  pieces: () => cut.pieces,
  scaleOf: (m) => defaultScale(m).scale,
  model3mf: async (name) => (await model3mf(name)).parts,
  save,
  setTab,
  openSection,
  status,
  progress,
});
// Rotate in the view takes the view: the other tools are put down, and it goes down when another is taken up (checkRings)
smarts.orient.onFree = (on) => {
  if (on) {
    handles?.setMode(null);
    if (measurer?.active) setMeasuring(false);
    if (layFlat?.active) void layFlat.setActive(false);
    if (selectTool.selecting()) void selectTool.setPicking(false);
    ringsHeld = viewHolder();
  } else ringsHeld = null;
  renderHint();
};

// ---------- the frame: folds, side panels, the right panel's and Texture's tabs, the tools and axes over the view (shell.ts, axes.ts) ----------
// the sections print-smarts.ts made are folds too
foldSections($('tab-print'));
setupPanels();
const showRight = tabList($('right-tabs'), 'rtab');
showRight('history');
viewTools = setupViewTools();
// Preferences (preferences.ts): the mouse, the camera, the units, the theme and the printer, applied to the view now and
// each time one changes (the status bar's words for the mouse, the sizes in the unit chosen, Measure's labels)
installPreferences({
  stage,
  changed: () => {
    renderHint();
    writeSizes();
    renderStats();
    scenePanel?.render();
    if (loaded) drawOverlay();
    stage.render();
  },
});
const axes = new AxisGizmo(stage, document.getElementById('axes') as unknown as SVGSVGElement);
// the view cube in the corner, its faces the Look from buttons (view-cube.ts)
const viewCube = new ViewCube(stage, $('views'));
const drawn = stage.onFrame;
stage.onFrame = () => { drawn?.(); axes.update(); viewCube.update(); aids?.refresh(); sideBySide?.refresh(); section?.refresh(); renderStats(); };
axes.update();
viewCube.update();
// Wireframe and Overhangs beside the ways to show the model (display-aids.ts)
aids = new DisplayAids({
  stage,
  // drawn over the model shown as itself (or the Remesh preview in its place): not over the original shown to compare, nor while cut pieces show
  mesh: () => (loaded && !comparing && stage.content.visible ? reliefTab.previewMesh() ?? loaded.model.mesh : null),
  status,
}, $<HTMLButtonElement>('aid-wireframe'), $<HTMLButtonElement>('aid-overhangs'));
// Side by side beside them: the textures left of a divider, the paint right of it (side-by-side.ts)
sideBySide = new SideBySide({
  stage,
  textured: () => (loaded && !comparing ? loaded.textured.object : null),
  painted: () => (paint && !comparing ? paint.object : null),
  unavailable: () => (!loaded ? 'open a model first.'
    : !loaded.pictures.some(Boolean) ? 'this model has no textures to compare the paint with.'
    : !paint || (!paint.paintedFaces && !paint.codes.size) ? 'nothing is painted yet. Paint it (on Texture, or by hand) to compare the paint with the textures.' : ''),
  blocked: () => (comparing ? 'the original is shown to compare' : !stage.content.visible ? 'the cut pieces show' : ''),
  rings: (on) => !!paint && paint.ringsOnly(on) && on,
  wantTextures: () => {
    if (surface !== 'textured') { surface = 'textured'; if (loaded) loaded.textured.setLooks(looks(loaded)); }
    renderViewBar();
  },
  changed: () => { renderViewBar(); renderHint(); stage.render(); },
  status,
}, $<HTMLButtonElement>('aid-side-by-side'), $('stage'));
// Section beside them (section.ts): the model cut by a plane, to see inside it
/** the model shown as itself (not the original shown to compare, nor while cut pieces show) */
const shownMesh = () => (loaded && !comparing && stage.content.visible ? loaded.model.mesh : null);
section = new Section({ stage, mesh: shownMesh, status });
section.onChange = () => { renderHint(); faceMapCache = null; };
// Measure by the view's own buttons (measure-tool.ts): the same tool as Paint's
measurer = new MeasureTool({
  stage,
  mesh: shownMesh,
  index: () => {
    const mesh = shownMesh();
    if (!mesh) return null;
    // the paint's own triangle index when it is of this model, else one kept for Measure
    if (paint && paint.mesh === mesh) return paint.spatial;
    if (!measureIndex || measureIndex.mesh !== mesh) measureIndex = { mesh, index: new TriangleIndex(mesh), placed };
    else if (measureIndex.placed !== placed) { measureIndex.index.refit(); measureIndex.placed = placed; }
    // faces hidden in the view are not measured
    measureIndex.index.skip = loaded && mesh === loaded.model.mesh ? selectTool.hiddenFaces() : null;
    return measureIndex.index;
  },
  adjacency: () => {
    const mesh = shownMesh();
    if (!mesh) return null;
    if (paint && paint.mesh === mesh) return paint.faceAdjacency;
    if (measureAdjacency?.mesh !== mesh) measureAdjacency = { mesh, adjacency: faceAdjacency(mesh) };
    return measureAdjacency.adjacency;
  },
  version: () => (loaded ? `${loaded.id}:${placed}` : ''),
  blocked: () => moving(),
  show: (text) => { $('measure-info').textContent = text; status(text); },
  changed: renderMeasure,
});
/** Measure's button, its strip and the Paint tool, as Measure is now. */
function renderMeasure() {
  const on = !!measurer?.active;
  if (on) void layFlat?.setActive(false);
  const b = $<HTMLButtonElement>('view-measure');
  b.classList.toggle('active', on);
  b.setAttribute('aria-pressed', String(on));
  b.disabled = !loaded;
  $('measure-bar').classList.toggle('hidden', !on);
  for (const m of $('measure-modes').querySelectorAll<HTMLButtonElement>('button[data-measure]')) {
    const is = m.dataset.measure === measurer?.mode;
    m.classList.toggle('active', is);
    m.setAttribute('aria-pressed', String(is));
  }
  const n = measurer?.count ?? 0;
  $('measure-count').textContent = n ? `${n} measurement${n === 1 ? '' : 's'}` : 'None yet';
  $<HTMLButtonElement>('measure-bar-clear').disabled = !n;
  // put down on Paint: the tool before it again
  if (!on && tab === 'paint' && tool === 'measure') setTool(toolBeforeMeasure);
  setMouse();
  drawOverlay();
  stage.render();
}
/** Takes Measure up or puts it down, in whichever workspace is shown (on Paint, as its tool). */
function setMeasuring(on: boolean) {
  if (on && !loaded) return;
  if (on) { handles?.setMode(null); void selectTool.setPicking(false); }
  if (tab === 'paint') { setTool(on ? 'measure' : tool === 'measure' ? toolBeforeMeasure : tool); return; }
  measurer?.setActive(on);
}
$('view-measure').onclick = () => setMeasuring(!measurer?.active);
// Lay flat on Model (lay-flat-tool.ts): a click on a face turns the model so that face lies on the bed
layFlat = new LayFlatTool({
  stage,
  mesh: () => (VIEW_TOOLS_TABS.includes(tab) && !applyBar.open ? shownMesh() : null),
  stamp: () => placed,
  blocked: () => moving(),
  lay: (R, what) => turnStep(R, what, 'laying a face flat'),
  status,
  progress: (t, f) => progress(t, f),
  changed: () => {
    const on = !!layFlat?.active;
    const b = $('turn-lay-flat');
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    // one tool on the model at a time: Measure, Select on the model and the part handles put down
    if (on && measurer?.active) setMeasuring(false);
    if (on && selectTool.selecting()) void selectTool.setPicking(false);
    if (on) handles?.setMode(null);
    setMouse();
  },
});
$('turn-lay-flat').onclick = () => void layFlat?.setActive(!layFlat.active);
$('view-hide').onclick = () => selectTool.hide();
$('view-show-only').onclick = () => selectTool.showOnly();
$('view-show-all').onclick = () => selectTool.showAll();
$('fill-selection').onclick = () => { ensurePaint(); tools.fillSelection(); };
for (const m of $('measure-modes').querySelectorAll<HTMLButtonElement>('button[data-measure]')) m.onclick = () => measurer?.setMode(m.dataset.measure as MeasureMode);
for (const id of ['measure-clear', 'measure-bar-clear']) $(id).onclick = () => measurer?.clear();
renderMeasure();
// the Scene tab on the right: the parts, the model's numbers and badges, the history (scene-panel.ts)
scenePanel = new ScenePanel({ facts: sceneFacts, go: goFix });
cleanTab.onParts = (n) => scenePanel?.parts(n);
if (smarts) smarts.print.onChecked = () => { wallsAt = loaded ? `${loaded.id}:${loaded.version}` : ''; scenePanel?.render(); };
cleanTab.renderLists();
scenePanel.render();
// another printer: whether it fits its bed
onPrinter(() => scenePanel?.render());
// Variants in the Scene tab: the work kept under names, opened again and compared side by side (variants-view.ts)
variants = new VariantsPanel({
  stage,
  // one thing in the view at a time: the part handles and Lay flat are put down when two variants are compared
  comparing: () => { handles?.setMode(null); void layFlat?.setActive(false); },
  sideBySide: () => sideBySide,
  facts: sceneFacts,
  mesh: () => loaded?.model.mesh ?? null,
  pieces: () => cut.pieces?.length ?? 0,
  key: () => (loaded ? `${loaded.id}:${loaded.version}:${placed}:${wallsAt}:${shown}:${cut.pieces?.length ?? 0}` : ''),
  busy: () => (jobs.busy ? 'a job is running' : stroke ? 'a stroke is being painted' : ''),
  files: async () => projectFiles(projectNow(await unCompared(() => projectPicture(128)))),
  open: async (files, name, id) => {
    if (jobs.busy) jobs.cancel();
    let p: Project;
    try { p = projectFromFiles(files); } catch (e) { notifyFailure(`${name} couldn't be opened.`, e, { log: `${name} couldn't be opened: ${errorText(e)}` }); return false; }
    // the view stays where it is, to see what changed
    const eye = stage.camera.position.clone(), target = stage.controls.target.clone();
    progress(`Opening ${name}…`, 0.05);
    await frame();
    // a step of History: Undo puts back the work left, the variant open before and the Cut tab's planes
    const before = holdWork(), planes = cut.planesState();
    const was = { id: variants?.open ?? null, changed: !!variants?.changed };
    try { await openProject(p, true); } catch (e) { progress(null); notifyFailure(`${name} couldn't be opened.`, e, { log: `${name} couldn't be opened: ${errorText(e)}` }); return false; }
    const step = recordStep(`opening ${name}`, before, { label: `Opened ${name}`, icon: 'variants' });
    if (step?.shape) { step.shape.planes = { before: planes, after: cut.planesState() }; step.shape.variant = { before: was, after: id ?? null }; }
    stage.camera.position.copy(eye);
    stage.controls.target.copy(target);
    stage.controls.update();
    renderProject();
    return true;
  },
  build: async (files) => {
    const p = projectFromFiles(files);
    // the model it shows: the edited one when there is one, as opening it shows
    const s = await slotOf(p.finished ?? p.original, 0.2, 0.6);
    s.picker?.dispose();
    if (s.paint) s.paint.onChange = null;
    const object = s.paint && s.look === 'painted' ? s.paint.object : s.loaded.textured.object;
    return { object, mesh: s.loaded.model.mesh, dispose: () => { s.loaded.textured.dispose(); s.paint?.dispose(); } };
  },
  edits: () => edits,
  // the project changed, not the model: saved with it, and no work on the edited model
  edited: () => { edits++; lastEdit = performance.now(); },
  lastStep: () => {
    if (cut.pieces?.length) return `Cut into ${cut.pieces.length} pieces`;
    const r = reliefSteps.at(-1);
    if (r) return r.what;
    if (shown === 'finished') return 'Made watertight';
    const op = loaded?.source?.state.clean.steps.at(-1);
    return op ? stepLabel(op) : '';
  },
  aids: () => ({ wireframe: !!aids?.wireframe, overhangs: !!aids?.overhangs }),
  status,
  progress: (t, f) => progress(t, f),
});
{
  const framed = stage.onFrame;
  stage.onFrame = () => { framed?.(); variants?.refresh(); };
  for (const t of ['focusin', 'focusout']) $('variants').addEventListener(t, () => setTimeout(renderHint, 0));
  (window as unknown as { modelVariants: VariantsPanel }).modelVariants = variants;
}
// the top bar's menus, the tool rail, the status bar (workbench.ts)
rail = setupWorkbench(() => void selectTool.setPicking(true));
// a tool under More tools taken up or put down: the status bar says what it does
new MutationObserver(() => { if (tool === 'extra') renderHint(); }).observe($('paint-tools-more'), { attributes: true, subtree: true, attributeFilter: ['class'] });

// ---------- start ----------
setTab('model');
renderPalette();
updateButtons();
setCount(4);
setMixCount(DEFAULT_MIXES);
renderPlan();
renderProject();
(window as unknown as { modelPainter: unknown }).modelPainter = {
  get loaded() { return loaded; }, get paint() { return paint; }, get picker() { return picker; }, get palette() { return palette; }, get names() { return names; }, get plan() { return plan; }, get materialPlans() { return materialPlans; }, get mixUsed() { return mixUsed; }, displaceView, stage, jobs, cut, tools,
  sources, poseTab, cleanTab, selectTool, reliefTab,
  get shown() { return shown; }, get project() { return project; }, library,
  /** the model put aside (the original, while the watertight one is worked on), and whether it is shown to compare */
  get other() { return other; }, get comparing() { return comparing; }, get latched() { return latched; },
  /** how many shape steps (Make watertight, a repair, a remesh step…) Undo can take back */
  get shapeSteps() { return timeline.steps.slice(0, timeline.done).filter((s) => s.kind !== 'paint').length; },
  /** the model as opened, while Original shows it: whether it is in the view, and its size (mm) */
  get opened() {
    const v = openedView?.loaded;
    if (!v) return null;
    const P = v.model.mesh.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[i + d]); hi[d] = Math.max(hi[d], P[i + d]); }
    return { shown: v.textured.object.visible && stage.content.children.includes(v.textured.object), size: hi.map((x, d) => x - lo[d]), triangles: v.model.mesh.triangles.length / 3 };
  },
  /** the remesh and repair steps made on the model shown (those a project keeps by name) */
  get remeshSteps() { return stepsOn(shown).length; },
  /** the remesh, repair and cut steps on the model shown, in words */
  get modelSteps() { return stepsOn(shown).map((s) => s.what); },
  /** History: every step listed, as named there, and how many are done */
  get history() { return { steps: timeline.steps.map((s) => ({ kind: s.kind, key: `step-${s.n}`, ...stepLook(s) })), done: timeline.done, saved: savedSteps.map((s) => s.label) }; },
  /** the History or Export tab of the right panel */
  showRight,
  /** Paint from photos */
  photoTool,
  /** the stamps kept as stamps, the Measure tool and the Section view */
  stamps, measurer, section,
  /** Lay flat on Model */
  get layFlat() { return layFlat; },
  /** the tool rail: the tool shown in the panel, and showing the one a control is in (rail.ts) */
  get rail() { return rail; },
  /** the Apply and Cancel bar over the view (apply-bar.ts) */
  applyBar,
  /** the handles on the parts selected in Scene */
  handles,
  /** Side by side under the view */
  get sideBySide() { return sideBySide; },
  /** Wireframe and Overhangs under the view */
  get displayAids() { return aids; },
  open: (src: FileSource) => openSource(src),
  /** the project file of the work open */
  projectFile: () => projectBytes(null),
  /** the inlays the Relief tab made for the model shown */
  inlays: () => (loaded ? reliefTab.inlays(loaded.id).length : 0),
  openProject: (bytes: Uint8Array, name = 'project.mpaint') => openProjectBytes(bytes, name),
  autosave: () => autosave(true),
  smarts,
  turnBy,
  mirror: mirrorShown,
  usePalette,
};
