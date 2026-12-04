# Model Workshop plan

Called Model Painter until 0.9.0.

## 0.1 (built)

- Core: compact paint (slicer codes per split triangle), brush, stamp, fill,
  undo; texture painting ported from Dark STL (palette by k-means in Oklab
  over the surface, reduce, clean, per-piece sampling); DDS/PNG/TGA readers;
  importers for glTF, OBJ, PSK, STL and 3MF, and FBX, Collada, 3DS and PLY
  through three.js; painted 3MF, split-by-colour 3MF and STL writers.
- Page: Model (open, size, turn), Textures (materials, Prepare texture,
  paint), Paint (palette, brush, fill, corners, text, picture stamps with
  Prepare image, pick), Save; the texture work in a worker.
- Desktop: Tauri shell (open and save dialogs, textures found beside the
  model, drag and drop, the file it was opened with); Windows installer and
  portable zip from the workflow.

## 0.1.1 (built)

- Move round the model (middle drag, Shift + right drag, Space + drag, the
  Move button); click a colour to use it, the arrow beside it to edit it;
  four fill modes (up to creases, same colour, flat area, whole part).

## 0.2 (built)

- Finish tab, ported from Dark STL's finishing: each part made solid (closed,
  openings closed flat, sheets thickened, broken parts rebuilt from voxels),
  joined into one solid with manifold-3d; hollows filled, narrow gaps
  bridged, loose bits removed; bottom cut flat; round or square base.
- Provenance through manifold-3d (faceID per model triangle) carries paint,
  UVs and materials onto the watertight model (finish-map.ts); new surfaces
  take them from the nearest of the model facing their way.
- Original and watertight models both kept, each with its own paint and
  palette.

## 0.3 (built)

- Cut tab, ported from Dark STL's cut.py (core/cut.ts): planes split the solid
  one after another (manifold-3d `splitByPlane`); each cut's joint is flat,
  pegs, dowels, magnets or a key, with its own clearance. The cut face is
  sliced (`CrossSection`) and features placed per island on a grid of
  candidates inset by radius + wall, at the deepest spot or spread apart;
  each is probed against the far side of both pieces and shortened, centred
  alone or left out (the tab counts the places left flat). A plane lying on a
  face of the model is nudged 1.3 µm so it doesn't leave a sheet.
- The original is made solid with finish.ts (as Dark STL's `make_solid`);
  the watertight model is cut as it is. The solid is kept in the worker
  under the model's id and version, so moving a cut only cuts again.
- Provenance: every piece triangle knows the model triangle it is a piece of,
  or BASE for the cut faces, pegs and holes, so finish-map.ts carries paint,
  UVs and materials onto the pieces and the cut faces take colour 1.
- In the view: a translucent square per cut through the model's middle,
  dragged along its normal, tilted by its round handle, or moved through a
  picked point; the pieces in colours or their paint, spread apart.
- Save › Each piece: every piece in its own painted 3MF, split 3MF or STL in
  a new `<name>_pieces` folder (desktop commands pick_folder, make_folder,
  write_file; a zip in a browser), laid flat on its biggest cut face without
  pegs or tongue (printPose), dowels on end, or where it is in the model.
- Checked against Dark STL: its test figure cut with pegs, dowels and a key
  gives the same pieces and volumes (to 0.1 mm³); a Bloodborne model of 30
  parts cut across Z with pegs gives the same piece count, joints placed and
  places left flat, volumes within 0.6 %, except a piece holding a part
  rebuilt from voxels, where Dark STL itself gives that part 941 or 1035 mm³
  depending on its random seed (here 1035).

## 0.4 (built)

Parity with Gus Gus Goose and Print Factory:
- Views: Iso, Front, Back, Left, Right and Top buttons over the view and on
  the number pad (1, 3, 7, Ctrl for the opposite side, 0), framing the model
  or the pieces from that side (`Stage.frame` takes a direction, as Gus Gus
  Goose's `frameView`).
- 3MF colours: every 3MF carries the palette as a standard colour list
  (`basematerials`, a name and display colour per filament) and each
  triangle its main colour (`pid`/`p1`), beside the slicer paint codes, as
  Gus Gus Goose writes it. Colours are named with Print Factory's colour
  names unless named under Filaments; the names read back in. No Bambu
  project settings are written (Print Factory found Bambu Studio then
  replaces the person's presets); read from the slicers' source: Bambu
  Studio and OrcaSlicer take a painted 3MF from another app as geometry and
  paint and add any filaments it needs in their own default colours, and
  Bambu Studio reads the colour list (with a dialog mapping colours to
  filaments) only when the file has no paint.
- Save › Paint inside triangles stays slicer paint: unticked, the paint is
  baked into triangles of its own (`paint.baked()`), each tagged with its
  colour and no slicer paint, as Gus Gus Goose's `#export-subtri`.
- Save › Each piece › All in one file: every piece its own object in one 3MF
  (painted, baked or split by colour) or one STL, laid out side by side 5 mm
  apart (`layOut`), as Gus Gus Goose's `write3mfParts(…, separate)`.
- Number boxes, from Gus Gus Goose: typed values held to the box's range and
  rounded to 0.01 (counts to whole numbers) before anything reads them, no
  minus sign where a box can't go below zero, PageUp and PageDown ten steps.
- Fixes: undo after Remove colour, after Paint the model, and after a stamp
  that added colours brings back the palette with the paint (the palette is
  part of an undo step); the text's letter height is the capitals' height;
  stamps are drawn at the screen's own pixels (sharper on HiDPI screens);
  split by colour frees its manifold solids; the colour depth is always shown;
  keys 0 and Shift + 1 to 6 pick colours 10 to 16; a stamp's colours that do
  not fit are matched in Oklab.
- Text and icons from Print Factory. Its 64 bundled fonts (OFL-1.1 and
  Apache-2.0, in public/fonts with their licences, fetched when first used)
  and its text layout (vendor/text.ts: opentype.js 1.3.4, letter height as
  cap height, letter spacing, lines, alignment, Noto Sans for missing
  characters, fonts of the person's own); the font picker with previews in
  the person's text. The letters are outlines drawn into the stamp canvas,
  so they paint as before; on an arch round a circle (laser-studio's
  arcText, each line on its own circle); with an outline or bubble in a
  second colour grown with manifold-3d's CrossSection offset, as the name
  keychain grows its plate (core/text-stamp.ts). Icons: Tabler's filled set
  and Phosphor's hands (MIT) in a searchable picker, stamped as one-colour
  pictures. NOTICE.txt lists what is bundled.
- Projects (core/project.ts): a `.mpaint` file is a zip of the whole work.
  project.json (format, version 1, the page's settings, the cut planes and
  joints, what finishing did) and a thumbnail; each model as its arrays
  (positions as they came before turn and size, triangles, UVs, vertex
  colours, materials, parts) in little-endian files; its paint as a byte per
  triangle and its slicer codes packed two digits a byte, written a piece at
  a time; the textures as they came, once each; the cut pieces with their
  paint; the picture stamp as RGBA. Opening one makes nothing again: the
  watertight model and the pieces are read back as they were. A later
  version is refused. Tested: paint codes, palettes and cuts come back
  exactly.
- Library (core/library.ts, web/library-store.ts, web/library-view.ts), after
  Gus Gus Goose's: a folder per project (meta.json, project.mpaint,
  thumb.png, history/<when>/project.mpaint), in IndexedDB in a browser and
  as files beside the app on the desktop (Rust commands in library.rs, app
  data when the app's folder can't be written). Cards with thumbnails, a
  search, rename, tags, notes, delete, save file, the last 20 earlier saves.
- Save to library (Ctrl+S), Save as (Ctrl+Shift+S), Save file, Open (Ctrl+O,
  models and projects); drag and drop and the desktop's Open with take a
  project too.
- Autosave to the library after a pause in the changes (at most two
  minutes apart, and when the page is hidden): over its own last autosave,
  so a project's history holds what was saved by hand; work never saved gets
  a project of its own, and the last 20 of those are kept.
- Not kept in a project: the undo history.

## 0.5 (built)

Paint tools, the first piece of the improvement menu (Jerred, 2026-12-02):
- One engine for tools that paint by place (core/paint-ops/field.ts): a field
  gives each point of the surface a colour or leaves it; `paintField` paints
  it like the brush, splitting triangles only where the field's edge crosses
  them (fields that know their distance to their edge answer for whole
  pieces at once). It never paints over a protected colour and can be held
  to a set of triangles. PaintModel gained `editFace`/`editDone`,
  `paintFace`, `touched` and `stepFaces` for tools outside it.
- B1 Symmetry (symmetry.ts): mirrors across X, Y, Z and N-fold turns about
  an axis, through the model's middle or a picked point; a field becomes the
  union of its copies. Fill seeds its copies at the nearest surface point of
  each mirrored click (within 3 % of the model's size); screen stamps
  (corners, text, pictures) paint each copy through its mirrored place
  (labels.ts, a copy of paintLabels: a copy shows where the stamp's pixel
  shows a surface within a hair of it). Wrap stamps (feat/stamps) would
  need the same hook.
- B2 Height and slope (height.ts): bands of height, each a colour; faces up
  or down within an angle; soft edges by 8 × 8 ordered dithering in the
  plane the surface faces most. Preview is a real undo step undone again.
- B3 Lines, shapes, bands (geodesic.ts, shapes.ts): a path over the surface
  by A* over corners and edge middles, painted as a tube; shapes as prisms
  over the surface (outlines from Print Factory); bands as slabs.
- B4 Tips: round, square to the screen, soft (dithered falloff), sponge
  (noise); the eraser paints colour 1; pen pressure scales the radius.
- B5 Protect and "paint only on" for every tool here, the fill and the
  screen stamps.
- B6 Pattern fill (pattern.ts): stripes, checks, hexagons, dots (2D,
  triplanar with a dithered blend), camouflage and cells (3D); a fill region
  is found by the bucket in a stand-in colour, then patterned.
- B7 Clean-up (cleanup.ts): grow and shrink measure from the colour's
  border segments (sub-triangle); smoothing (Gus Gus Goose's smoothBorders
  and modeFilter on the leaves made real, border triangles split finer near
  the borders first) and speck removal. Auto-segment (segment.ts) cuts at
  inward folds (and optionally sharp ridges), merging small pieces.
- D2 Smart parts: a minimax flood from the click (each triangle gets the
  weakest "strongest fold crossed" to reach it); where the flood breaks
  through a fold the area before it is a part, nested small to big. About
  0.2 s on half a million triangles; stops at 60 % of the model.
- B8 Replace, swap, merge and sort by use, each one undo step with the
  palette (palette-ops.ts).
- Not yet: the brush's own BVH (feat/infra) is not used by these tools; the
  symmetric fill finds mirrored clicks by a linear search; the selection is
  whole triangles.

## 0.6 (built)

Stamps, the second piece of the improvement menu:
- Stamps kept as stamps (core/stamps.ts, web/stamp-tool.ts,
  web/stamps-panel.ts): each placed text, picture, icon or emoji is a record
  of its shapes (layers, each a palette colour, with room for a relief in mm
  per layer for raised or sunk stamps later), size, angle, mode and place (a
  triangle and its weights, its up and look kept in that triangle's own
  frame so they turn with the model). The paint is the paint under the
  stamps with the stamps painted over it in order; a change paints again
  only the triangles the stamp covered and covers. Hand paint over a stamp
  is kept under it. Bake makes them paint. Undo steps carry the stamps.
  Remove colour remaps them; Paint the model drops them.
- Projection is flat along the direction the stamp was placed from (with a
  depth test of its own, so it does not depend on the view any more); Wrap
  unrolls the surface round the point (core/surface-map.ts: a discrete
  exponential map by unfolding triangles, Dijkstra by distance, each corner
  at the mean of the unfoldings that agree with the nearest), out to the
  stamp's radius and only over the surface joined to the point. Tested: a
  square keeps its sides on a cylinder (within 0.4 mm) and a sphere (4 %),
  and goes exactly round a box's corner.
- Border: the stamp's shapes joined and grown by CrossSection offset (grow
  by width + rounding, shrink by rounding), as Print Factory's clicker and
  magnet outlines; painted under the stamp, its outline kept on the record.
- Stamps panel: picture, name, colours; choose, hide, up, down, remove,
  width, angle, projection or wrap, layer colours, border width, rounding
  and colour; Bake into paint. On the model: drag to move, corner handles to
  size, a round handle to turn, Shift / Alt + wheel, Delete, Esc.
- Projects: version 2 lists each model's stamps in project.json and keeps
  the paint under them in stamps-faces.u32, stamps-paint.u8 and
  stamps-codes.bin; version 1 files open as before.
- Google Noto emoji (src/vendor/emoji.ts, web/emoji-picker.ts, public/emoji/):
  1,915 colour SVGs (Apache 2.0, flags public domain) in a file per
  category, 1,884 one-colour outlines (OFL 1.1), names and tags from
  emojibase (MIT); a picker with search, categories, skin tones and pages,
  fetched only when it opens. Colour emoji are drawn at 512 px and go through
  Prepare image; outlines stamp like icons. The 3D renders are left out.
- Measure (core/measure.ts, web/measure-tool.ts): two points, straight and
  over the surface (on the unrolled map, up to three times the straight
  distance). Placing a stamp snaps to the model's centre planes and shows a
  ruler of its size and place.

## 0.7 (built)

Speed, history, recipes, tests and previews:
- Fast brush (E1): a triangle index (core/bvh.ts: a bounding volume
  hierarchy in flat typed arrays, refitted when the model turns or scales)
  for the brush's sphere, picking by a ray instead of reading a GPU face-id
  picture, dabs queued and painted within 10 ms a frame (web/stroke.ts), the
  paint view's triangles caught up once a frame, and the paint info counted
  a triangle at a time. Split by colour runs in the worker. On a sphere of
  1.5 million triangles (`npm run bench`, Node) a 3 mm dab went from 12.3 ms
  to 1.6 ms (median 11.4 to 1.2) and the paint info from 511 ms to 3 ms;
  building the index takes 0.6 s.
- History panel (E3): the undo steps are a tree; each has a label and a
  picture, click one to go there, painting after going back starts a branch
  (the old one stays). At most 100 steps on the line, 300 in all and 384 MB.
- Recipes (E5, core/recipe.ts, web/recipes.ts): PaintModel.observe tells of
  each undoable change; a recorder turns them into steps, points relative to
  the model's box (per axis for fills, from its middle in diagonals for a
  stamp's camera), stamps as run-length label pictures. Done again: palette,
  colour swaps, fill all, fills by rule, stamps (the camera rebuilt as a
  pinhole, what shows found by rays into the triangle index), making it
  watertight, with the Finish and Save settings. Listed only: brush
  strokes, paint from textures, colour per triangle. Kept in IndexedDB (the
  desktop's too), passed on as .mprecipe.json; applied to the model open, a
  folder of models on the desktop, or chosen files in a browser.
  Limits: stamps scale with the box and assume a similar pose; a stamp
  painted by another tool that does not go through paintLabels is not
  recorded.
- Tests and CI (E7): Node tests for the glTF, OBJ with MTL and PSK
  importers and the vendored picture code; Playwright pinned as a dev
  dependency; the smoke test runs on pull requests.
- Prepare texture shows the reduced texture on the model (D4).
- Coloured GLB (D5, core/glb.ts): vertex colours as 16-bit linear values,
  one primitive and material per filament; optionally the paint baked into a
  texture atlas (two triangles a cell, nearest sampling) on the model's own
  triangles.
- Look (B9): smooth shading (corner normals, creases over 50 degrees kept
  sharp), a finish per filament, layer lines in the shader, and the too-thin
  view: the paint seen from the camera, measured with two exact distance
  transforms (core/thin.ts: an opening by a disc the nozzle's width).
  Approximate: measured in the view's pixels at the orbit target's depth.

## 0.8 (built)

Print smarts:

- Filaments (core/filaments.ts, web/filaments-view.ts, web/filament-store.ts):
  My filaments (brand, material, name, hex, notes, grams left, price), kept as
  `my-filaments.json` in the library folder on the desktop (the library's
  own Rust commands) and in localStorage in a browser; read from Bambu Studio
  and OrcaSlicer user presets (`%APPDATA%\BambuStudio|OrcaSlicer\user\*\filament`,
  and the macOS and Linux equivalents; slicers.rs `slicer_presets`) or from
  preset files picked by hand, brand and material taken from `inherits` or
  the name when the preset doesn't say. All filaments: SpoolmanDB (MIT,
  checked), 1.75 mm only, compacted by scripts/refresh-filaments.mjs into
  public/filament-catalogue.json (6,592 filaments, 87 brands; 229 kB, 60 kB
  gzipped) and fetched when the dialog first needs it. Match snaps palette
  colours to the nearest owned or catalogue filament within a ΔE (Oklab ×
  100), the filament's name becoming the colour's name in the 3MF; one undo
  step. Shopping list: catalogue filaments for colours no owned filament is
  within reach of, by brand and material, copied or saved as text or CSV.
- Suggest a palette (core/palette-suggest.ts, web/palette-view.ts): weighted
  k-means in Oklab over the paint's areas, or the textures' pixels before
  painting; true to the texture, high contrast (spread clusters, a little
  more chroma) and only owned filaments (greedy pick with swaps); 4 to 8
  colours or as many as suit it; shown on the paint before Use, which
  remaps the paint in one undo step.
- Colour changes (core/layers.ts, the Print tab): the paint's leaves sliced
  at the layer height into a colour mask per layer; changes per layer with
  the inside in colour 1, purge grams and time, and the merges that save
  most. By layer: bands no thinner than a minimum, the layers to pause at and
  an M600 list, and the bands painted on the model to see it.
- Checks (core/print-checks.ts, core/orient.ts): walls thinner than the
  nozzle (a ray in from each face, a BVH, on the page's thread in chunks),
  painted details narrower than the nozzle, an overhang heatmap; drawn over
  the model. Hollowing (core/hollow.ts, a Finish setting): voxel distance,
  level set of the cavity, drain-hole cylinders from the bottom to each
  cavity's lowest point, subtracted as finishing faces so the inside is
  colour 1 and the outside keeps its paint.
- Turning (web/orient-tools.ts): any angle, TransformControls rings in 5°
  steps (previewed, then baked into the turn), mirrors (core/mirror.ts: the
  triangles turned round and the paint mapped through finish-map), and
  least support (core/orient.ts: the six sides, the biggest flats and 64
  directions all round, painted faces weighted). Printers (core/beds.ts,
  after Print Factory's plates): 18 beds and your own size, the bed drawn
  round the model, whether it and each cut piece fit.
- Joints placed by hand (web/cut-view.ts, after Gus Gus Goose's cut view):
  the cut laid flat in the worker (Cutter.section), the room where a feature
  has its wall, sites clicked, dragged and removed; cut.ts takes them in
  place of placeFeatures, keeping its depth and break-through checks.
- Plates (core/plate.ts, web/plate-view.ts): models, cut pieces and models
  from files on the chosen bed, arranged (a shelf packer, quarter turns) or
  dragged, saved as one 3MF through objects3mf with one shared palette
  (colours within ΔE 1.5 merged, past 16 the nearest), placed in the bed's
  own coordinates.
- Open in slicer (src-tauri/src/slicers.rs, web/slicer.ts): Bambu Studio,
  OrcaSlicer and PrusaSlicer found in their install folders, the Windows
  registry (App Paths, Uninstall) or PATH, or picked by hand once; the 3MF
  written to `%TEMP%\Model Workshop` and opened. A browser explains instead.
- Not yet tried on a real Windows install: the registry and default-path
  detection, opening the slicers and reading their presets (the Rust is
  checked for the Windows target only). Whether the slicers keep a plate's
  positions on their own beds is not checked.

## 0.9 (built)

- Renamed Model Workshop (Jerred, 2026-12-02): productName, window, header,
  installer and download names, the crate (model-workshop) and npm package,
  the library folder ("Model Workshop Library"). Kept: the identifier
  com.drflgd.modelpainter (WebView data, app data folder), the repository
  name, .mpaint and its format id, the recipe format id, the 3MF
  ModelPainter:Palette key, storage keys and window.modelPainter.
- The move: the NSIS pre-install hook (src-tauri/installer-hooks.nsh)
  renames the old install's library into the new install folder and runs
  the old uninstaller silently (it deletes only its own files and keeps app
  data when silent). library.rs moves a library under the old name from
  beside the app, a "Model Painter" folder next to it, its parent or the app
  data folder, else uses it where it is.
- docs/INTERCHANGE.md, version 1 of the file formats (agreed with Dark STL's
  Export for Model Workshop): GLB, metres, Y up; normalTexture in glTF's
  convention; height and detail normals under material
  extras.modelWorkshop; skins, rest pose and animations; the outputs.
  Shipped as a Tauri resource and in the portable zip, and in the app under
  Formats (imported raw). asset.extras.modelWorkshop.printSize is read.

## 0.10 (built)

- Prepare texture's colours (Jerred, 2026-12-02: a purple and green model
  came out all browns). suggestPalette gains `vivid` (default 0.6): areas
  flattened to area^(1 − 0.5v) and weighted up by Oklab chroma (1 + 6v·C);
  colours compared in a "vivid space" (vividSpace: L × (1 − 0.5v), a and b ×
  (1 + 3v)·(0.6 / max(L, 0.2))^v, so shading counts for less than the
  surface's colour), used for k-means, the shares and reducing the textures
  (lutFor) alike; the texels that aren't flat counted by v; each centre moved
  v of the way to the brightest 30 % of its colours. `keep`: colours picked
  from the texture, fixed centres in k-means (never merged, moved or left
  out), marked in the suggestion's `kept`.

## 0.11 (built)

Clean and Pose (from Dark STL):

The Clean and Pose tabs come from Dark STL (its Clean tab, `clean.py`;
its Pose tab, `posing.py`; attached models, `attach.py`), ported to
TypeScript in `src/core/clean/` and `src/core/pose/`, so the work Dark STL
did before Finish happens here and Dark STL can hand over the model as
imported.

- **Clean** (`clean/topology.ts`, `spatial.ts`, `solid.ts`, `finders.ts`,
  `steps.ts`): Dark STL's list of steps (`{op, ...}` JSON: `remove` with its
  kind, `fill_holes`, `dedupe`, `weld`, `fix_normals`), done again in order
  on the model as imported and posed whenever the list changes; parts
  switched off; faces named by stable ids (part × 2³² + index in the part)
  so a step finds the same faces in another pose or with parts left out. The
  finders as Dark STL has them: parts hidden inside others (winding numbers,
  small openings closed first), hidden faces deeper than a depth, thin
  sheets (open shells, two-sided cloth, thin layers; regions biggest first),
  a click's flood across edges bending less than an angle, holes up to a
  size. Each step keeps `scale` (the print's mm per model unit when it was
  made), so it does the same at any print size. Dark STL's `transform` step
  is the Model tab's size and turn here, not repeated.
  Compared with Dark STL's own code on the same models
  (`test/fixtures/clean_darkstl.py` writes `clean-darkstl.json`): the same
  faces hidden at 0 and 30 mm on a body under a cuirass (2,880 and 2,592),
  the same sheet regions, kinds and areas, and on a 17,478-face figure (a
  body in a coat with a lining, a cape, a two-sided scarf, a head with a
  hole) the same hidden part, hidden faces, sheets, hole, flood and, after a
  whole list of seven steps, the same rows and the same 11,298 faces and
  5,980 vertices. Dark STL's thickness sampling uses numpy's random numbers;
  here a seeded generator of its own, so a borderline face could differ.
- **Paint follows the faces** (`clean/paint.ts`): a face still there keeps
  its colour and slicer code; one turned round by Fix flipped faces has its
  code painted again for its new corner order; a face a filled hole added
  takes the colour of the face beside it; a face taken out has its paint put
  aside and gets it back when the step is taken away (kept in the project).
- **Pose** (`pose/rig.ts`, `mat4.ts`): Dark STL's posing: an animation's
  frame (or the bind pose), bones turned on top about their own axes (X, Y,
  Z degrees as three.js's XYZ order, so the rings and the numbers agree),
  linear blend skinning; left and right paired by name and a turn mirrored
  through the plane between the sides; saved poses known by the skeleton's
  signature (sha1 of the sorted bone names, the same as Dark STL's, so a
  pose saved in one app fits the other's models).
- **Skeletons read** (`import/skin.ts`, `web/three-rig.ts`, `import/psk.ts`):
  glTF and GLB skins (joints, inverse bind matrices, weights, a mesh hung on
  a bone following it whole) and animations (translation, rotation, scale;
  LINEAR and STEP, CUBICSPLINE at its keys and straight between them;
  `extras.fps`, else 30); FBX and Collada through
  three.js's SkinnedMesh and clips, checked against three.js's own skinning
  and AnimationMixer; PSK and PSKX bones and raw weights. Dark STL's Export
  for Model Workshop GLB (Dark-STL#98, its PLAN's "The GLB Model Painter
  reads") is read as written: its rest pose is the pose it was exported in
  (the inverse bind matrices that pose's), each clip's still tracks a single
  key, a bone a clip doesn't move at the game's bind pose through that key;
  `test/fixtures/darkstl-painter.glb` is written by Dark STL's own export
  and each frame of each animation puts the mesh where Dark STL's Pose tab
  does (within 0.05 mm). Its enhanced model (a skeleton, no skin) opens as it
  is and says it can't be posed.
- **Attached models** (`pose/attach.ts`): another model put on a bone with an
  offset, turn and scale, placed on the bone as it stands in the bind pose
  and weighted whole to it (as Dark STL does), its faces a part of their own
  with its materials after the model's.
- **The working model** (`working.ts`, `web/source.ts`): attached, posed,
  cleaned; it takes the place of the original, its paint carried, the
  watertight model and the pieces out of date. A bone turning or an
  animation playing only moves the vertices (each keeps the vertex it came
  from); the model is made again when it stops.
- **Projects**: an original posed, attached to, cleaned or with a skeleton
  also keeps `original/source/` (the model as imported, with its skeleton,
  animations and the models attached), the pose, the steps, its faces' ids
  and the paint of faces taken out. Older projects open as before; the
  version stays 1.
- Not done yet: the finders run on the page's thread (a big model waits for
  them); skin weights are welded per vertex (where vertices in one place had
  different weights, the first is kept); PSK bone rotations are read the way
  ActorX keeps them, chosen by which reading puts the bones nearer their
  vertices, unchecked against a real file; no undo for posing or cleaning
  (the steps' × and Reset do it).

## 0.12 (built)

Painting the model from pictures other than its own textures: photos of
the real object (or concept art) projected onto it, and pictures made from
words by a picture generator the person sets up.

- **Reference photo projection** (`src/core/photo/`, `src/web/photo-tool.ts`):
  - A photo's camera (`camera.ts`) is a pinhole in the photo's pixels
    (OpenCV axes; [u v w] = K (R X + t), w the depth in mm). Lined up by
    hand, it is the 3D view's camera composed with the photo's place, size
    and turn over the view (`viewCamera`; `viewOf` is its inverse, to put the
    view back where a camera was, the photo over it, no roll on the view:
    the camera's roll becomes the photo's turn). Matched points: with 6 or
    more, Hartley's normalised DLT (the null vector of the 2n × 12 system by
    Jacobi on AᵀA), split into K R t by an RQ split (skew dropped), then
    tidied by Levenberg–Marquardt; with 3 to 5 (or points near a plane), LM
    from the camera as lined up: turn (a rotation vector on top) and place
    from 3 points, focal length too from 4, middle too from 6. The better
    answer (RMS reprojection error) is kept; each point's error is shown.
  - Each photo becomes a layer (`project.ts`): a depth pass (a software
    rasteriser over every triangle, perspective-correct depth, at most 1024
    px across), a point counting as seen when it is within a tolerance
    (0.4 % of the model's size, plus two depth pixels' footprint) of the
    nearest depth, inside the picture and not on a see-through pixel
    (see-through pixels within 2 px of the photo's solid ones take their
    colour, so the very edge of the model keeps one). Each triangle's weight
    in a photo is how squarely it faces the camera (the cosine to the
    camera, squared, nothing under 0.1) times the share of four points of it
    that the photo sees.
  - Painting goes through `texpaint.ts` as a new colour source, `photos`:
    the palette suggestion (k-means over the colours the photos show of the
    surface, each sample weighted by area × the photo's share of the
    triangle's weight; flat-texel and vivid handling as for textures), the
    reduction of each photo to the palette (with its smoothing and specks),
    and the splitting of triangles where colours change. A piece's colour is
    a vote of every photo that sees each sample point (projected through the
    camera, so perspective is exact, and depth-tested per sample), weighted
    by the photo's weight on the triangle; so where photos from two sides
    meet, the one facing the surface more squarely wins it. Only the
    triangles some photo sees change; the rest keep their paint
    (`paint.ts`: `changedFaces`).
  - The palette is the model's own, or the suggestion joined to it
    (`joinPalettes`: a suggested colour within 0.05 of one there, in Oklab
    with lightness counting half since photos are shaded, is that one; the
    rest are added up to 16). One undo step: the triangles written and the
    palette in the same step.
  - In the texture worker (`photo-suggest`, `photo-paint`), the layers kept
    while the photos, cameras and model are the same.
- **Pictures from words** (`src/core/ai/images.ts`, `src/web/ai-generate.ts`,
  `ai-http.ts`, `src-tauri/src/ai.rs`): one `ImageProvider` interface with
  OpenAI Images (gpt-image-1, or dall-e-3 asked for b64_json), Stability AI
  (Stable Image Core, multipart), Automatic1111 (`/sdapi/v1/txt2img`, its
  `tiling` for a texture) and ComfyUI (a plain text-to-picture workflow
  queued at `/prompt`, `/history` polled, `/view` fetched). The person's
  words get a suffix for a seamless texture or a plain front or side view.
  All requests go through one `Http` function: the desktop app's Rust
  `ai_request` (reqwest with native TLS, no redirects followed, only
  https to api.openai.com and api.stability.ai, or http(s) to localhost,
  loopback, private IPv4/IPv6 or `.local` hosts), or the browser's fetch
  (the same check first). Settings and key: `ai-settings.json` in the app
  data folder (desktop, `ai_settings_read`/`ai_settings_write`), or
  localStorage with a warning (browser). The picture is used as a material's
  texture (then Prepare texture) or added as a photo to line up.
- Tests: the camera (DLT, decomposition, 3/4/6-point fits, a plane of
  points, the view and overlay both ways), the depth pass and weights, a
  photo of a cube painting it split along the photo's colour border, two
  photos from two sides, a rolled camera, palettes joined; the providers'
  requests and answers on fixtures in the documented shapes (no key or
  network), the allowed addresses. Smoke: the cube painted from a picture
  of itself rendered from the view comes back as it was (one undo step),
  its camera solved from 8 matched corners is the view's, colours
  suggested, and Generate a picture explains itself with no generator and
  makes a picture with a local Automatic1111 answered by the test.

Not verified yet:
- Real provider calls: the request and answer shapes follow the providers'
  documentation; no live call has been made (no key here). Stability's
  `aspect_ratio` 2:3 for views, OpenAI's sizes per model, ComfyUI's default
  checkpoint name (`sd_xl_base_1.0.safetensors`) and Automatic1111's CORS in
  a browser are the likely places to need a change.
- The Rust side compiles and its address check passes in a scratch crate
  with the same reqwest; the Windows build (native TLS, SChannel) has not
  been run, nor `ai_settings_*` on a real app data folder.
- Real photos: lighting, lens distortion (not modelled) and backgrounds that
  are not see-through, which paint the model's edges when the line-up is a
  little off. Partly hidden triangles take their visible part's colours per
  sample, but the triangles' weights use four points each.
- The photos and their cameras are not saved in the project, and not a step
  of a recipe.

## 0.13 (built): colour mixing

For printers that mix their spools layer by layer (Bambu Lab's P3C: cyan,
magenta, yellow, black and white, a "mixed filament" being a recipe of two
or three of them): paint a model from its textures in 8 to 64 colours, each
a mix, and save it as a Bambu Studio project that prints them.

- Recipes (`core/mixing/recipes.ts`, data in `core/mixing/cmykw-290.ts`):
  the 290 CMYKW mixes Bambu Studio v02.09.02.62 lists as measured for Bambu
  PLA Palette (`resources/filament_mixing/standard_color_recipes.json`),
  bundled as id, display colour and measured CIELAB, in the P3C reference
  catalogue's coverage order. A mix's id is its spools in Bambu's order with
  their percentages (`C40-Y45-W15`); a spool alone is `C100`. **Load
  recipes…** in Prepare texture reads Bambu Studio's own file (its CMYKW
  entries) or the P3C catalogue (`P3C-CMYKW-290.json`, measured CIELAB
  preferred when filled in), kept in the app's storage until **Built-in
  recipes** (`web/mix-recipes.ts`).
- Choosing (`core/mixing/palette.ts`): the surface colours as the normal
  palette sees them (`surfaceColours` in texpaint.ts: area-weighted, flat
  texels first, Vivid colours raising small colourful areas), gathered into
  at most ~1,200 cells, in CIELAB. K mixes minimise Σ weight × CIEDE2000 to
  the nearest chosen: greedy, then swaps while the cost falls, then any mix
  nothing is nearest dropped (so a 4-colour texture takes 4). Each colour
  picked on the texture forces its nearest mix in. The five spools on their
  own can be candidates too (their CIELAB from the colours set for them).
- Painting: the normal pipeline with the mixes as the palette; with
  `settings.labs` the texels go to the nearest mix by CIEDE2000 (three
  nearest by CIELAB distance, then CIEDE2000 among them) and the palette may
  hold 69 colours (`MAX_PAINT`; the viewer's palette uniforms and the paint
  statistics grew with it). Each colour is named for its recipe id, so the
  names carry the mixing through hand painting, undo and projects. Prepare
  texture's plan keeps the mode, the count, the spools and the recipe set's
  name, and a project keeps the plan.
- Prepare texture: **Palette** or **Colour mixing (CMYK + white)**; with
  mixing, Colours (mixes) 8–64 (32), the spools on their own, the five spool
  colours (from the recipe set, else Bambu PLA Palette: C #0090DA,
  M #E24585, Y #FCE300, K #000000, W #FFFFFF), chips showing the recipe id
  and share, Load recipes… and the credit to Bambu Studio.
- Saving (`mixing3mf` in core/export.ts): **Bambu mixing 3MF (P3C)**, the
  whole model, at 0.16 or 0.20 mm. Laid out as the P3C kit's example
  projects: `Application` BambuStudio-2.9.2.62 and `3mfVersion` 1,
  `Metadata/model_settings.config` (object 1, extruder 1, one normal part,
  plate 1), `Metadata/project_settings.config` with the P3C printer and
  process (`0.16mm High Quality @BBL P3C` / `0.20mm Standard @BBL P3C`),
  `enable_mixed_color_sublayer` on (and listed as changed from the
  process), Bambu PLA Palette @BBL P3C 0.4 nozzle (GFA20) for every
  filament, the five spools as filaments 1–5 then one mixed filament per mix
  (`filament_is_mixed`, `filament_mixed_components` as one-based spool
  numbers, `filament_mixed_sublayer_ratios` to 4 places summing to 1, the
  gradient arrays off). Every triangle has `paint_color`: split triangles
  keep their splits with each leaf renumbered (`remapCode`), whole ones
  `leafCode(filament)`, correct past 16 (17 `EC`, 18 `0FC`, 33 `0FFC`, 37
  `4FFC`, 69 `6FFFFC`). The object is moved to the plate's middle
  (128, 128) standing on it.
- Tests: CIEDE2000 on Sharma's pairs, CIELAB both ways, ids, the built-in
  set, both file formats (made-up entries), sublayer shares, greedy and
  swap, picked colours and spools, a texture painted in mixes, 40 mixes at
  once; codes up to 69 against the kit's generator and renumbering a split
  code; the project settings' keys and arrays, and a mixing 3MF read back
  with its paint on the right filaments. Smoke: Colour mixing in Prepare
  texture on the built-in set, a recipe file in Bambu Studio's format
  loaded, the cube painted and saved as a P3C project at 0.16 mm, and a
  project opened again with its mixes.

Not verified yet (only Bambu Studio can say):
- That Bambu Studio 2.9.2 opens the file as a project with its 5 + K
  filaments and slices the mixes; the layout copies the kit's examples,
  which were not checked in Bambu Studio here either. The `Application`
  metadata says BambuStudio because Bambu Studio treats other apps' files
  as geometry only; a model at the plate's middle assumes a 256 mm P3C bed.
- The filament profile and id (the kit's examples use `Bambu PLA Palette
  @BBL P3C 0.4 nozzle`, GFA20; its generator script used PLA Basic, GFA00).
- How a mix prints: Bambu's CIELAB is for its PLA Palette spools at an
  unstated layer height; other spools shift every mix.
- Only CMYKW (5 spools); other sets (CMYW, RYBW in Bambu's file) are read
  past. Cut pieces are not saved for mixing, and paint touched up by hand in
  a colour that is not a mix stops the mixing save until it is removed.

## 0.14 (built): relief

A Relief tab after Paint, working on the watertight model (`src/core/relief/`,
the heavy steps in the texture worker; `src/web/relief-tab.ts`).

- Raised and sunk colours (A2): a height per palette colour; each stamp's
  layers and sticker border with heights of their own over them (A3), the
  border following the surface or laid flat. Slabs along the surface's
  normal (mitred at creases) joined on or taken out with manifold-3d, the
  walls in the raised colour, UVs and materials carried (finish-map.ts).
  Colour borders straightened first.
- Inlays (A5): a sunk colour's pocket as a part of its own, shrunk by the
  clearance, saved by 3MF split by colour.
- Texture relief (C1): twelve patterns drawn in code (no pictures shipped:
  the CC0 and CC BY sources could not be fetched here, and copies in other
  projects carry those projects' licences), or a picture; triplanar, planar,
  cylinder, sphere and UV projections, the UV seams made to agree; the
  relief fades in at the edge of a colour, material or part.
- Mesh and Displace from the model's own maps, ported from Dark STL
  (subdivide, integrate, seams, room; compared with Dark STL's own output in
  `test/relief-darkstl.test.ts`). glTF normal maps, `modelWorkshop.height`,
  `modelWorkshop.detailNormal` and `KHR_texture_transform` are read and kept
  in projects. Dark STL's isotropic remeshing (pyacvd) and its upscaling and
  edge clean-up of normal maps are not ported.
- QEM simplification keeping paint borders, UV seams and sharp edges (C6).
- Thickness view; lithophanes, flat or curved, framed (C2).
- Each step previewed, then applied in place of the watertight model; Undo
  and Back to the watertight model; the settings kept in projects.
- 0.14.1: Mesh and Displace, Simplify and Show thickness work on the model
  as opened too (no Finish needed; its vertices at the same place joined
  first, `weldSource`), applied in its place with its paint, UVs and
  materials and undone by the tab's own steps for it; **Mesh only** (or a
  strength of 0) evens out any model, maps or not; Displace says beside its
  button why it is off. Only raised colours and texture ask for the
  watertight model.
- Tests: Mesh and Displace against Dark STL's own numbers (a Python
  fixture), displacing by each kind of map, the patterns and projections,
  lithophanes, raised and sunk colours (stamps, creases, inlays) and paint
  carried through simplifying. Smoke: colours raised with an inlay saved by
  Split by colour, undone, knurling, simplifying, thickness, a lithophane;
  on a model as opened, Mesh only, Simplify and thickness, the result painted
  from its texture, by hand, saved and made watertight, then undone; a GLB
  plate with a height map displaced as opened and kept by a project.

Not verified yet:
- Displace on a real Dark STL export in the app (the smoke's plate is made
  up), and inlays printed for fit. Inlays are not kept in projects, and an inlay's pocket
  takes colour 1.
- Relief on a model painted in colour mixes saved as a P3C project.

Still to do: a selection to texture (painted areas stand in for it today),
colour lithophanes printed in CMY layers, relief made again automatically
when the paint changes.

## Next

- The rest of Jerred's 0.17.4 testing list, with what is in progress and what
  waits for his word: see `docs/TESTING-0.17.4-REMAINING.md`.

- Stamps: symmetry and
  protected colours for stamps kept as stamps (today they apply to the brush,
  fill, corners, line, shape, band and pattern).

- Dark STL retires its Finish, Cut and Paint tabs now that Model Workshop has
  them (Jerred, 2026-11-09).

- Library: move the library folder (Gus Gus Goose's Settings), duplicate a
  project, a file association for `.mpaint` in the installer.
