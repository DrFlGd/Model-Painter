# Model Painter

Paint 3D models for multi-colour printing, from their textures or by hand,
into a painted 3MF that Bambu Studio, OrcaSlicer and PrusaSlicer read.

It brings together things built for other projects: Dark STL's painting of a
model from its textures (each triangle split where the texture's colours
change across it, the way the slicers' own paint brushes split them, so the
model needs no extra triangles), its finishing (making a game model one
watertight solid) and its cutting (into pieces with pegs, dowels, magnets or
a key), and the hand-painting tools of Print Factory and Gus Gus Goose
(brush, fill, corners, text and picture stamps, with the Prepare image
dialog).

## Using it

1. **Model**: open a model, with its textures. Drop the model's whole folder
   on the window (or, in a browser, choose the model and its textures
   together) so the textures are found; the desktop app finds them beside the
   model by itself. Set the print height or width and turn it a quarter at a
   time, by any angle round X, Y or Z, or by hand with **Turn in the view**
   (rings round it, in 5° steps); it always stands on the plate. **Mirror**
   flips it left to right, front to back or upside down, its paint, textures
   and colours with it. **Least support** stands it the way that needs the
   least support, painted faces counting most, as supports leave marks.
   Choose your **printer** (Bambu Lab, Prusa, Voron, Creality and others, or
   your own size) and its nozzle: its bed is drawn round the model, and the
   tab says whether the model (and each cut piece, laid flat) fits on it.
2. **Finish** (optional): make it watertight for printing, as Dark STL's
   Finish tab does. Game models are parts pushed into each other and open
   sheets; each part is made solid (closed as it is, small openings closed
   flat, open sheets such as capes thickened, broken parts rebuilt from
   voxels) and they are joined into one solid with only the outside left.
   Hollows sealed inside it are filled; narrow gaps (a sleeve round an arm)
   can be bridged under the surface, and loose bits removed. The bottom can
   be cut flat and a round or square base added under the feet. **Hollow it
   out** leaves walls as thick as you set (2 mm) with the inside empty, and
   drain holes up through the bottom into each hollow, for less filament and
   time; the outside and its paint stay as they are, the inside is colour 1.
   The paint,
   UVs and materials come along: what is still the model's surface keeps
   them exactly, and what finishing made takes them from the nearest surface
   facing the same way. The original and the watertight model are both kept,
   each with its own paint; the one shown is the one painted and saved.
3. **Cut** (optional): cut the model shown into pieces that fit your printer,
   as Dark STL's Cut tab does. Add a cut **across X, Y or Z** or **facing
   me**; each is a see-through square in the view: drag it to slide it, drag
   its round handle to tilt it, or **Pick a point** on the model for it to go
   through (the tab has the position, tilt and turn too). Each cut has its
   own joint and clearance: **flat** (to glue), **pegs** (holes wider by the
   clearance), **dowels** (holes both sides, the dowels as pieces too or not,
   for pins or filament), **magnets** (pockets both sides) or a **key** (a
   tongue in the shape of the cut face into a groove). Pegs, dowels and
   magnets go on each separate area of the cut face as far from its edge as
   they can, keeping the **wall around joints** (1.6 mm); one that would
   break through the far side of a piece is made shorter or left out, and the
   tab says where. **Place them by hand…** lays the cut flat: green is where
   one fits with the wall round it; click to add one, click one to take it
   away, drag one to move it. A cut turned to another direction forgets the
   ones placed by hand. The original is made solid first (as Make watertight does);
   the watertight model is cut as it is. The pieces show in colours or in
   their paint, spread apart by a slider, with their size, triangles and
   volume; they keep the model's paint, UVs and materials, the cut faces and
   joints colour 1. Moving a cut only cuts again: the solid is kept.
4. **Textures**: every material shows its texture (or why it was not found,
   with **Choose texture…**), and what it is painted from: its texture, its
   colour, the model's vertex colours, or nothing. **Prepare texture…** shows
   a texture beside what painting will make of it: the number of colours,
   merging similar ones, leaving out ones that cover little, a chip per colour
   with how much of the model it covers (click to drop it, or change it to
   the filament you have), smoothing, specks, exposure, contrast, saturation
   and the smallest feature kept. **Paint the model** paints every triangle.
5. **Paint**: up to 16 colours (click one to paint with it, its arrow to
   change it; keys 1 to 9 pick colours 1 to 9, 0 picks colour 10, and Shift
   with 1 to 6 colours 11 to 16). Each colour has a name, its colour in words
   ("Dark blue") unless you type another under Filaments; the name goes into
   the 3MF. Brush (only the side facing you, or both); fill over the same
   colour (to repaint one painted area), up to creases, over a flat area, or
   a whole part; corners, text, picture stamps (any picture goes through
   **Prepare image**: background removal, colours, cleanup), and pick a
   colour from the model.
   Undo and redo with Ctrl+Z and Ctrl+Y; undo also takes back what a step did
   to the colours (a colour removed, the colours of Paint the model, the new
   colours a picture stamp added). The undo steps are not kept in a project.

   **Text** is set in one of 64 fonts that come with the app (Print
   Factory's: sans, rounded, condensed, display, serif, stencil, pixel,
   script, handwriting and more), or a TTF, OTF or WOFF file of your own.
   **Font** opens a picker that shows every font with your text, by style,
   with a search and a filter for fonts that print well small. Letter height
   is the height of a capital letter. The text can have several lines (left,
   centred or right), letter and line spacing, and can **arch** up or down
   round a circle of the radius you set. An **outline** in a second colour
   goes round each letter or, as a **bubble**, round the whole text with its
   gaps and holes filled; set its width and colour. Characters the font lacks
   come from Noto Sans.

   **Icon…** beside Choose picture opens about 1,000 one-colour icons
   (Tabler's filled icons and Phosphor's hands), searchable by name; an icon
   is stamped like a picture, in the highlighted colour.
6. **Print** (optional): what printing the paint will take, and checks.
   **Plan the colour changes** slices the paint into layers as a slicer
   prints it (at the layer height you set) and counts the filament changes,
   in each layer and in all, the filament purged (at the volume you set per
   change) and the time they add, with a strip of the layers and the merges
   of two colours that would save the most changes (**Merge** paints one in
   the other, undone in one step). **By layer** is for a printer with one
   nozzle and no filament changer: each layer one colour, in bands up the
   model no thinner than you set, with the layers to pause at and a list to
   copy (each pause an M600 colour change); **Paint it in these bands**
   shows it on the model. **Thin walls** marks walls thinner than the nozzle
   (red) or two lines of it (amber); **Small details** marks painted areas
   narrower than the nozzle prints; the **overhang heatmap** shows what leans
   out past the angle you set and needs support. **Arrange a plate…** lays
   several models or cut pieces out on your printer's bed (arranged for you,
   dragged to move, turned a quarter round, copies added) and saves them as
   one 3MF, each its own object with its own paint, in one palette.
7. **Save**: a painted 3MF (filament *n* is colour *n*; colour 1 is the
   object's own filament), a 3MF split into one solid part per colour (for a
   closed model, such as the watertight one; **Colour depth** says how deep
   each colour goes), or an STL. **Each piece** saves every piece of the cut
   model to its own file in a new folder `<name>_pieces` (a zip of it in a
   browser), or with **All in one file** to one file with each piece its own
   object, side by side 5 mm apart on the plate. The pieces are laid flat on
   their biggest cut face without pegs or a tongue on it, dowels on end; or
   turned as they are in the model. In the desktop app **Open in slicer**
   writes the painted 3MF to a temporary folder and opens it in Bambu
   Studio, OrcaSlicer or PrusaSlicer, wherever they are installed (or you
   show it the program once); a browser can't start another program, so
   there save the 3MF and open it in the slicer.

### Filaments

Under the Filaments list on the right:

- **My filaments…**: the filaments you have, with brand, material, name,
  colour, notes, grams left and price. Type them in, add them from **All
  filaments** (thousands of filaments from many brands, searched by brand,
  material, name or nearest colour), or read them from your slicer: the
  desktop app reads the filament presets you made in Bambu Studio and
  OrcaSlicer, and **Preset files…** reads exported preset files. The desktop
  app keeps them in the library folder; a browser keeps them in the browser.
- **Match…**: each palette colour snapped to the nearest of your filaments
  (or of all filaments), with ΔE, how different two colours look (under 2 the
  same, over 10 plainly different), when within the ΔE you set. The colours
  take the filaments' names, so the 3MF names the filaments to load. Undo
  brings the palette back.
- **Shopping list…**: for each colour none of your filaments comes close to,
  the nearest filaments to buy, of the brands and materials you pick; copy it
  as text or CSV, or save it.
- **Suggest a palette…**: palettes of 4 to 8 filaments for the model, from
  its paint (or its textures, before it is painted): true to the texture,
  high contrast, and only filaments you have. Click one to see the model in
  it; **Use this palette** changes the palette and moves the paint to the
  nearest new colours, in one undo step.

About the colours in a 3MF: every 3MF this app writes has the slicers' paint
on its triangles (Bambu Studio and OrcaSlicer read `paint_color`,
PrusaSlicer `mmu_segmentation`) and also a standard 3MF colour list with each
colour's name and each triangle's main colour, for other programs that show
3MF colours. The slicers paint with filament *n*, but they keep the colours
of your own filaments: give filament *n* the colour shown under Filaments.
Untick **Paint inside triangles stays slicer paint** to cut the paint into
triangles of their own, each one colour: any 3MF reader then shows the
colours, and Bambu Studio asks which of your filaments prints each one.
OrcaSlicer and PrusaSlicer read only slicer paint, so leave it ticked for
them.

### Projects and the library

**Save to library** (Ctrl+S) keeps the work as it is, to open again later:
the model as it came with its textures, its size and turn, the watertight
model, the cuts with their joints and the pieces, the paint and palette of
each model, the Prepare texture colours, the picture stamp and the settings of
every tab and tool. The first time it asks for a name, tags and notes;
after that Ctrl+S saves over it, and the save before is kept with it (the
last 20). **Save as** (Ctrl+Shift+S) saves it as a new project.

**Library** (at the top) shows the projects saved, newest first, each with a
picture of it, a search over names, tags, notes and model names, and the
project picked: open it, rename it, change its tags and notes, save its file,
delete it, or open one of its earlier saves instead.

**Autosave** keeps the work in the library by itself when you pause (at
least every two minutes while you work), so it is not lost if the app or
the page closes: work never saved has a project of its own, marked
Autosave in the library (the last 20 such are kept), and a project saved
before is saved over. Turn it off in the Project group on the right.

**Save file** writes the project as a `.mpaint` file to keep or pass on.
Open it like a model: choose it (Ctrl+O), drop it on the window, or open it
with the desktop app. The desktop app keeps its library as files, a folder
per project, in a `Model Painter Library` folder beside the app (in the
app's data folder when it can't write there); in a browser the library is
kept in the browser, and clearing the site's data clears it.

Moving round the model: the right button turns it while painting (the left
elsewhere), the middle button, Shift with the turning button, Space with the
left button, or the Move button (H) slides it, and the wheel zooms towards the
mouse. Fit (F) brings all of it into view; **Iso**, **Front**, **Back**,
**Left**, **Right** and **Top** look at it from that side (on the number pad:
1 front, 3 right, 7 top, with Ctrl the opposite side, 0 Iso).

Models it reads: glTF and GLB, OBJ (with MTL), FBX, Collada (DAE), 3DS, PLY,
PSK and PSKX (UModel and FModel exports of Unreal games), STL and 3MF (a
painted 3MF from this app, Dark STL, Bambu Studio, OrcaSlicer or PrusaSlicer
comes back with its paint). Textures: DDS (BC1 to BC7 and plain), PNG, TGA,
JPEG, WebP, BMP and GIF.

## Licences

The fonts, icons and code that come from elsewhere are listed in
`public/NOTICE.txt` (`NOTICE.txt` in the app), with their licence texts beside
it: the fonts are under the SIL Open Font License 1.1 or the Apache License
2.0 (`fonts/licenses/`), the icons and opentype.js under MIT, and the code
ported from Print Factory under MIT (`src/vendor/LICENSE-print-factory`).
The list of all filaments is from SpoolmanDB (MIT, `LICENSE-SpoolmanDB.txt`),
compacted into `public/filament-catalogue.json` by
`node scripts/refresh-filaments.mjs` (run it again to bring it up to date).

## Desktop app

Windows releases carry an installer (`ModelPainter_<version>_x64-setup.exe`)
and a portable zip (`ModelPainter_<version>_x64-portable.zip`): unzip it
anywhere and run `Model Painter.exe`. Nothing else is needed.

## Building

```sh
npm install
npm run dev          # the page at http://localhost:5174
npm test             # the core: painting, textures, finishing, text, pictures, importers, 3MF, projects
npm run typecheck
npm run smoke        # builds, then opens every kind of model in Chromium and paints it
npm run desktop      # the desktop app (needs Rust)
npx tauri build      # the Windows installer
```

The code: `src/core` is the app without a page (painting, texture painting,
finishing, picture readers, importers, 3MF and STL writing, the project file
and the library's bookkeeping), tested under
Node; `src/web` is the page (the 3D view, the paint view, picking, the
worker for textures and finishing, the dialogs); `src-tauri` is the desktop shell. Releases are made by
the workflow when a new version reaches `main` (see `docs/RELEASING.md`).
