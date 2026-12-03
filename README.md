# Model Workshop

Get a 3D model ready to print: make it watertight, cut it into pieces, paint
it for multi-colour printing from its textures or by hand, check and plan the
print, and save a painted 3MF that Bambu Studio, OrcaSlicer and PrusaSlicer
read. It was called Model Painter until 0.9.0.

What a model file must hold for its textures, relief and posing, and what
Model Workshop writes, is set out in [docs/INTERCHANGE.md](docs/INTERCHANGE.md)
(`INTERCHANGE.md` in the app's folder), so other apps (Dark STL first) can
make files for it.

It brings together things built for other projects: Dark STL's painting of a
model from its textures (each triangle split where the texture's colours
change across it, the way the slicers' own paint brushes split them, so the
model needs no extra triangles), its posing of rigged models, its clean-up
(parts hidden inside others, thin sheets, small holes), its finishing
(making a game model one watertight solid) and its cutting (into pieces with
pegs, dowels, magnets or a key), and the hand-painting tools of Print Factory and Gus Gus Goose
(brush, fill, corners, text and picture stamps, with the Prepare image
dialog).

## Using it

The tabs down the left are in the order you work: **Model** (open it, its
elements, size and orientation), **Pose** (only for a model with a
skeleton), **Repair** (Quick repair and the other surface repairs, then
**Make watertight**, which makes the edited model, then repairs made on it
one at a time: narrow gaps closed, loose bits removed, hollowing, a flat
bottom and a base), **Texture** (Basic: paint it from its
textures; Advanced: a material's texture, Paint custom texture, a photo or a
generated picture), **Paint**, **Remesh** (optional), **Cut** and **Print
Review** (the printer, colour changes, checks, wall thickness, plates and
how the print will look). Each section folds away under its heading, and
both side panels shut to a thin rail. The right panel's **History** has the
compare with the original, **Start from original**, the model's steps and the
paint history; **Export** has the project, Save and the filaments. Over the
view: **Resize**, **Rotate**, **Flip** and **Mirror** (the Model tab's
controls), the sides to look from, and the X, Y and Z axes in the corner.
Under it: **Original** or **Edited** (the original only to compare, once
there is an edited model) and the model **Textured**, **Untextured** (plain
grey), in its **Vertex colours**, or **Painted**. The parts are described
below in their old order.

1. **Model**: open a model, with its textures. Drop the model's whole folder
   on the window (or, in a browser, choose the model and its textures
   together) so the textures are found; the desktop app finds them beside the
   model by itself. Set the print height or width and turn it a quarter at a
   time, by any angle round X, Y or Z, or by hand with **Turn in the view**
   (rings round it, in 5° steps); it always stands on the plate. **Mirror**
   flips it left to right, front to back or upside down, its paint, textures
   and colours with it. **Least support** stands it the way that needs the
   least support, painted faces counting most, as supports leave marks.
   **Lay flat** lets you choose instead: point at a flat face (it is tinted)
   and click, and the model turns so that face lies on the bed (Undo takes
   it back). Choose your **printer** (Bambu Lab, Prusa, Voron, Creality and others, or
   your own size) and its nozzle: its bed is drawn round the model, and the
   tab says whether the model (and each cut piece, laid flat) fits on it.
2. **Pose** (optional, for a model with a skeleton): as Dark STL's Pose tab
   does. Pick a bone from the list or click the model where the bone holds
   it, then turn it with the rings on the model or the three sliders. Bones
   pair up by their names (L_Hand and R_Hand, hand_l and hand_r, Bip01 L
   Hand, LeftHand), so **Mirror onto** copies a turn to the other side, the
   same motion mirrored; **Reset** puts a bone, or all of them, back. A
   file's animations play at any frame: **Play**, stop where you like, and
   that frame is the pose (bones can be turned on top). **Saved poses** keep
   a pose by name for the skeleton, in the browser and the project, so any
   model with the same bones can use it (the same as Dark STL's). **Attach a
   model** puts another model on a bone (a sword in a hand) with an offset,
   a turn and a scale: it moves with the bone and is a part of the model,
   painted like the rest. Skeletons are read from glTF and GLB (Dark STL's
   *Export for Model Workshop* is the one to use: it carries the game's
   animations), FBX, Collada and PSK. Dark STL's enhanced models have no bone
   weights and can't be posed: export the original for that.
3. **Clean** (optional): tidy a game model before it is finished, as Dark
   STL's Clean tab does. Switch parts off; **remove parts hidden inside
   others** (a body under armour), **hidden faces** deeper than a depth,
   **thin sheets** (open shells, two-sided cloth, thin layers: listed biggest
   first, shown on the model when you point at one, removed when ticked) and
   faces you **pick** (a click takes the faces joined to it across edges
   bending less than an angle; Shift adds, Alt takes away); **fill small
   holes**, **drop duplicate faces**, **weld vertices** and **fix flipped
   faces**. Each is a step in a list, done again in order on the model as it
   came in (and as posed) whenever the list changes, so any step can be taken
   away with its ×, and each says what it did.

   The model posed and cleaned is the one every later step uses. Its paint,
   UVs and materials stay on the faces that remain (faces taken out keep
   their paint for when they come back; holes filled take the colour beside
   them), and a watertight model or pieces made before show as out of date.
4. **Finish** (optional): make it watertight for printing, as Dark STL's
   Finish tab does. Game models are parts pushed into each other and open
   sheets; each part is made solid (closed as it is, openings facing down
   such as the open undersides of game buildings capped flat along their
   outline, small openings closed flat, open sheets such as capes thickened,
   broken parts rebuilt from voxels) and they are joined into one solid with
   only the outside left. A building made of shells that only close up
   together (a dome, plates and towers, each open along the ground) gets a
   floor, and the space under its roof is filled; a piece that stops just
   short of the ground is carried down to it.
   Hollows sealed inside it are filled. Then each repair below Make
   watertight is a button of its own, made on the edited model as it is
   (painted and changed since), one Undo step, listed in order under Model
   steps on History and kept by a project; with no edited model yet, it is
   made watertight first, in the same run. Narrow gaps (a sleeve round an
   arm) can be bridged under the surface, and loose bits removed. The bottom
   can be cut flat and a round or square base added under the feet. **Hollow
   it out** leaves walls as thick as you set (2 mm) with the inside empty, and
   drain holes up through the bottom into each hollow, for less filament and
   time; the outside and its paint stay as they are, the inside is colour 1.
   The paint,
   UVs and materials come along: what is still the model's surface keeps
   them exactly, and what finishing made takes them from the nearest surface
   facing the same way. The original and the watertight model are both kept,
   each with its own paint; the one shown is the one painted and saved.
5. **Cut** (optional): cut the model shown into pieces that fit your printer,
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
6. **Textures**: every material shows its texture (or why it was not found,
   with **Choose texture…**), and what it is painted from: its texture, its
   colour, the model's vertex colours, or nothing. **Prepare texture…** shows
   a texture beside what painting will make of it: the number of colours,
   merging similar ones, leaving out ones that cover little, **Vivid
   colours** (how much small, colourful areas such as eyes or markings count
   against big shaded ones, so a mostly brown model with green eyes gets a
   green), a chip per colour with how much of the model it covers (click to
   drop it, or change it to the filament you have; click the texture to pick
   a colour that has to stay, 📌, and the rest are chosen round it), smoothing, specks, exposure, contrast, saturation
   and the smallest feature kept. Under them the model itself shows the
   texture as it will be painted, following the settings; drag to turn it,
   scroll to zoom. **Paint the model** paints every triangle.

   **Colour mixing (CMYK + white)** in Prepare texture is for a printer that
   mixes cyan, magenta, yellow, black and white layer by layer (Bambu Lab's
   P3C): the textures are matched to 8 to 64 colours (32 to start), each a
   mix of the five spools, chosen from the 290 mixes Bambu Studio has
   measured so they stand closest to the texture over the model's surface
   (CIEDE2000, by area, with Vivid colours and picked colours as above). Each
   chip shows its recipe, such as C40-Y45-W15; the spools on their own can
   be chosen too, and the five spool colours set to yours. **Load recipes…**
   uses Bambu Studio's own `standard_color_recipes.json` or a calibrated
   catalogue instead, remembered until **Built-in recipes**. Save it with
   **Bambu mixing 3MF (P3C)**. The recipes and their colours are Bambu
   Studio's.

   **Paint from a photo…** paints the model from photos of the real thing
   (or concept art) instead of its textures, so it needs no UVs. Add a
   photo and line it up with the model: it lies over the view, see-through;
   turn and zoom the view, and move, size and turn the photo (sliders, or
   **Drag the photo**: drag to move it, Shift-drag to turn it, scroll to size
   it) until they agree, then **Use this line-up**. Or **Match points**:
   click a point on the photo, then the same point on the model, at least 3
   times (6 or more, spread about, find the camera outright; with fewer the
   photo needs to be roughly lined up first), and **Solve the camera**: the
   view goes to where the photo was taken from, and each point says how far
   it lands from where you clicked. Add photos from other sides the same
   way. **Paint from the photos** paints every part of the model a photo
   sees (not what is hidden behind something nearer, nor faces turned away),
   splitting triangles where the colours change as painting from textures
   does; where two photos see the same part, the one facing it more squarely
   wins. The colours are suggested from the photos (with the number of
   colours, **Vivid colours** and colours you pick from the photo to keep,
   as in Prepare texture), joined to the colours the model is painted in
   already, or are the model's own colours. One undo takes it off. A photo
   with a see-through background (a PNG) paints only where it has the
   model; with a plain one, line it up closely, as what is round the model
   in the photo paints its edges. The photos are not kept in the project.

   **Generate a texture…** makes a picture from words with a picture
   generator you set up in its **Settings**: OpenAI or Stability AI with your
   own API key (each picture is paid from your account with them), or Stable
   Diffusion on your own computer or network (Automatic1111 started with
   `--api`, or ComfyUI). Make a texture to repeat over the model's UVs (it
   becomes a material's texture and opens in Prepare texture), or a front or
   side view of the model to project as a photo. The key is kept on your
   computer only (the desktop app keeps it in its data folder; a browser in
   its storage for this page) and sent only to the generator you chose; the
   desktop app sends the requests itself, and only to those providers or a
   generator on your computer or network.
7. **Paint**: up to 16 colours (click one to paint with it, its arrow to
   change it; keys 1 to 9 pick colours 1 to 9, 0 picks colour 10, and Shift
   with 1 to 6 colours 11 to 16). Each colour has a name, its colour in words
   ("Dark blue") unless you type another under Filaments; the name goes into
   the 3MF. Brush (only the side facing you, or both); fill over the same
   colour (to repaint one painted area), up to creases, over a flat area, or
   a whole part; corners, text, picture stamps (any picture goes through
   **Prepare image**: background removal, colours, cleanup), and pick a
   colour from the model.
   The brush has a **tip**: round, square (square to the screen), soft (it
   fades out towards its edge in dots that print as a blend) or sponge (a
   speckled dab). **Eraser** (E) paints colour 1, the object's own filament.
   With a pen, pressing harder paints bigger, up to the radius.

   **Symmetry** (with the tool's settings) paints both sides at once: Off, or
   mirrored across X (left and right), Y (front and back) or Z, about the
   model's middle, with a box to move the plane in mm; the plane shows in the
   view and the status bar says "Symmetry: X". What the brush paints at a
   point is painted where the mirror image of that point meets the surface
   (the nearest surface facing the mirrored way); where the model has no
   surface there, nothing is painted on that side. Shift+click adds a mirror
   to the others; More symmetry turns copies round an axis (2 to 24) through
   the middle or a point you pick. It works for the brush, Fill (each way it
   spreads), Corners, Line, Shape and Band, each stroke or click one undo
   step. Text and pictures are not mirrored (mirrored text reads backwards).

   **Side by side** (under the view, beside Wireframe and Overhangs) splits
   the view with a divider: the model in its own textures on the left, its
   paint on the right, from the same camera, to see how the paint matches the
   game texture. Drag the divider to wipe between them, double-click it for
   the middle, or move it with the arrow keys on its handle. You can paint on
   either side. It is there for a model with textures once something is
   painted.

   **Protect** a colour (the chips under the palette) and no tool paints over
   it (stamps are the exception for now: they sit on top until baked); **Paint only on** a colour and the tools change that colour and
   nothing else.

   More tools, under the first ones:
   - **Line** (N): click points; the line runs the shortest way over the
     surface between them, as wide as you set. Double-click or Enter paints
     it, Backspace takes the last point off, Esc starts over.
   - **Shape** (O): a circle, rectangle, hexagon, star or heart laid on the
     surface where you click, filled or just its outline, at any angle.
   - **Band** (J): a band right round the model where you click, level (Z),
     round X or Y, or square to the way you look, tilted if you like; on the
     part you click or through every part it passes.
   - **Height**: colour everything above a height, or in bands of height,
     each its own colour; or everything facing up (or down, the overhangs)
     within an angle. A soft edge mixes the two colours in dots over a band.
     **Preview** shows it on the model and follows the settings; **Apply**
     keeps it, **Cancel** takes it off.
   - **Pattern**: stripes, checks, hexagons, dots, camouflage or cells in
     two or more colours (in the order you click them), with size, angle and
     shift, over the whole model, a region or a part you click, or the
     selection. The flat patterns are laid on from the three sides the
     surface faces, mixed where it turns between two.
   - **Parts** (P): click the model to pick the part round the click that a
     fold closes off (an eye, a hand, a belt); Smaller and Bigger step
     through the parts round it. Or cut the whole model at its creases and
     click a piece; **Colour them** shows every piece in its own colour.
     **Fill it** paints the selection; **Paint only inside the selection**
     keeps every tool inside it.
   - **Clean up**: grow or shrink a colour by a distance, smooth jagged
     borders, and remove specks smaller than an area.

   Under the palette, **Replace…** paints one colour as another (or swaps
   two), **Merge…** paints one as another and takes it off the palette, and
   **Sort by use** puts the colours in order of how much each covers.

   Undo and redo with Ctrl+Z and Ctrl+Y; undo also takes back what a step did
   to the colours (a colour removed, the colours of Paint the model, the new
   colours a picture stamp added). The undo steps are not kept in a project.
   **History** lists every step with a picture of the paint after it: click
   one to go back to it. Painting after going back starts a branch; the steps
   you went back from stay in the list (indented) and come back with a click.
   The last 100 steps are kept, fewer on a big model.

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

   **Emoji…** opens Google's Noto emoji, searchable by name and tag, by
   category, a page at a time. **Colour** emoji (about 1,900, with a skin
   tone for the ones that have them) go through Prepare image like any
   picture; **One colour** emoji (about 1,900 outlines) are stamped like an
   icon, in the highlighted colour.

   **Stamps stay stamps.** Text, pictures, icons and emoji are placed as
   stamps that can be changed until you bake them. **Lay it on** by
   **Projection** (straight on from where you look, like a light through a
   slide) or **Wrap** (laid over the surface from the point you click, like a
   sticker or a decal, so it follows a curve or goes round an edge without
   stretching). **Border** puts a sticker outline under it: the stamp's shape
   grown by the width you set, its corners rounded, in a colour of its own.
   With **Snap to the model's middle** a stamp near the model's centre line
   jumps onto it, and a ruler under the stamp shows its size and where it is.
   Click a placed stamp to choose it: drag it to move it, its corners to size
   it, its round handle to turn it (or Shift and Alt with the mouse wheel over
   it); Delete removes it and Esc lets it go. The **Stamps** list shows every
   stamp with a picture, its name and colours: hide one, move it over or
   under the others, remove it, or change its width, angle, projection or
   wrap, the colour of each of its parts and its border. **Bake into paint**
   keeps the paint as it is and forgets the stamps. Undo covers all of it.
   Painting by hand where a stamp is stays under the stamp when it moves.

   **Measure** (key M): click two points on the model for the distance
   between them, straight across (with how far apart they are along X, Y and
   Z) and over the surface. A third click starts again.
8. **Remesh** (optional): real relief, each step shown first as a preview
   and then **Applied** in place of the model shown (**Undo last** and
   **Back to the model as opened** or **Back to the edited model**, under
   Model steps on History, take it back; the settings stay in the tab and
   the project, so a step can be made again). Refine mesh, Displace and
   Simplify work on the model as you opened it, or on the edited model when
   that is shown; Colour-based texture and Bump mesh need the edited model
   (Make watertight on Repair).
   - **Colour-based texture**: each colour raised (+) or sunk (−) by its
     height in mm, its walls square to the surface in its own colour; the
     colour borders can be straightened first. A stamp's layers and its
     sticker border can have heights of their own (in the stamp's panel on
     the Paint tab), the border following the surface or laid flat; those
     win over the colours'. A sunk colour can be an **inlay**: its pocket
     made as a part of its own, the clearance smaller, which **3MF split by
     colour** saves with the other parts.
   - **Bump mesh**: a pattern made real over the model, or on one colour,
     material or part of it, fading in at the edge: knurling, diamond plate,
     hexagons, bricks, dots, ribs, basket weave, sand, hammered, stone,
     leather and wood grain (drawn by the app, repeating without a seam), or
     any picture (light is high). It is laid on from three sides, along an
     axis, round an axis (fitted a whole number of times round, so no seam),
     round the middle or by the model's UVs, at a tile size, depth and angle,
     raised or cut in.
   - **Refine mesh**: the vertices of any model, maps or not, spread evenly to
     the number you set, as Dark STL's Mesh does: by **adaptive subdivision**
     (only adds vertices, keeps sharp edges and the UVs exact, quick) or by
     **isotropic remeshing** (evenly spaced, and it can go below the model's
     count; tens of seconds at 300 thousand), bent onto the curve the shading
     describes as far as Smooth says.
   - **Displace**: as Dark STL's Displace does, for a model whose materials
     have normal, height or detail normal maps (a glTF from Dark STL brings
     them, and every texture it found for the model, see
     `docs/INTERCHANGE.md`): each material's maps are listed with a small
     picture and can be changed to another of the model's pictures (those of
     the same kind first), a picture from a file, or none, and each material
     has a strength of its own (0 leaves it flat). The surface is refined
     first with Refine mesh's settings (unless it has about that many
     vertices already) and moved by the heights the maps give (a normal map's
     slopes worked out on the mesh itself, so UV seams don't tear; its green
     channel read as the file says, as the picture shows, or as you choose),
     thin parts kept from being pushed through themselves. More settings:
     detail normal maps and their strength, the detail radius, edge keeping,
     blurring maps finer than the vertices, the room thin parts leave, the
     most displacement and simplifying the result. What the job noticed is
     listed under the preview.
   - **Simplify** to a number of triangles, keeping paint borders, UV seams
     and sharp edges. **Show thickness** (Wall thickness, on Print Review)
     colours walls thinner than you set.
9. **Print** (optional): what printing the paint will take, and checks.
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
10. **Save**: a painted 3MF (filament *n* is colour *n*; colour 1 is the
   object's own filament), a 3MF split into one solid part per colour (for a
   closed model, such as the watertight one; **Colour depth** says how deep
   each colour goes), a **Bambu mixing 3MF (P3C)** for a model painted in
   colour mixes (a Bambu Studio project for the P3C at 0.16 or 0.20 mm: the
   five spools as filaments 1 to 5, then a mixed filament per colour), an STL, or a **coloured GLB** for viewers and other 3D
   programs: the paint cut into triangles of their own, each one colour, as
   vertex colours, with a material per filament named after it; or, with
   **GLB: paint baked into a texture** ticked, the model's own triangles with
   the paint drawn into a picture on them. **Each piece** saves every piece of the cut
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
the model as it came with its textures (and its skeleton and animations),
its pose, the models attached to it and the clean-up steps, its size and
turn, the watertight model, the cuts with their joints and the pieces, the
paint and palette of each model, the stamps not yet baked, the Prepare
texture colours, the picture stamp and the settings of every tab and tool.
The first time it asks for a name, tags and notes;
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
per project, in a `Model Workshop Library` folder beside the app (in the
app's data folder when it can't write there); in a browser the library is
kept in the browser, and clearing the site's data clears it.

**Variants** (Scene, on the right) keep named states of the same work in
one project, such as "Full detail", "Simplified to 200,000 triangles" and
"Hollowed, cut in two": Keep as a variant (also under File) keeps the work as
it is now; a click on one opens it in place of the work (asking first what
to do with changes made since), and Undo starts again from there. Compare
shows two of them, or one and the work now, either side of a divider in the
view, turning together, with their triangles, size, parts, whether they are
watertight, thin walls, the area needing support and the material in a table
under the list, the better one ticked. They are saved in the project file;
what they share with each other and with the work (the model as imported,
its textures, a model a step left unchanged) is kept once.

### Recipes

A recipe does again to another model what you did to one. Press **Record**
in the Project group, do the work, then **Stop and save…** and name it.
It keeps the Finish and Save settings as they are then, and these steps in
order: the colours, fill everything, fills (over a colour, up to creases,
a flat area, a part), stamps (text, pictures, icons, corners), swapping or
removing colours, and making it watertight. Brush strokes and painting from
a model's own textures are listed but not done again: they belong to that
model. **Recipes…** lists them: **Apply** does one to the model open,
**Apply to a folder…** (desktop) does it to every model in a folder and
saves each painted 3MF in a new folder beside them (**Apply to files…** in
a browser, each 3MF downloaded). **Save file…** writes a recipe to pass on,
and **Open recipe file…** takes one in. Fills and stamps land where they
did against the model's box, so a recipe suits models of a similar shape
and pose; a fill whose place is far from the other model is reported and
left out. Recipes are kept by the app (in the browser's storage in a
browser), not in the library folder.

### How the print will look

**Look** (over the view) has smooth shading for curved models, a finish per
filament (matte, silk, metallic or translucent), layer lines at the layer
height you print at, and **Too thin to print**: painted areas narrower than
the nozzle (as seen from where you look, at the middle of the view) show in
magenta. Turn the view to check the other sides.

Moving round the model: the right button turns it while painting (the left
elsewhere), the middle button, Shift with the turning button, Space with the
left button, or the Move button (H) slides it, and the wheel zooms towards the
mouse. Fit (F) brings all of it into view; **Iso**, **Front**, **Back**,
**Left**, **Right** and **Top** look at it from that side (on the number pad:
1 front, 3 right, 7 top, with Ctrl the opposite side, 0 Iso).

Models it reads: glTF and GLB, OBJ (with MTL), FBX, Collada (DAE), 3DS, PLY,
PSK and PSKX (UModel and FModel exports of Unreal games), STL and 3MF (a
painted 3MF from this app, Dark STL, Bambu Studio, OrcaSlicer or PrusaSlicer
comes back with its paint). Skeletons, bone weights and animations come from
glTF and GLB, FBX, Collada and PSK. Textures: DDS (BC1 to BC7 and plain), PNG, TGA,
JPEG, WebP, BMP and GIF.

## Licences

The fonts, icons, emoji and code that come from elsewhere are listed in
`public/NOTICE.txt` (`NOTICE.txt` in the app), with their licence texts beside
it: the fonts are under the SIL Open Font License 1.1 or the Apache License
2.0 (`fonts/licenses/`), the icons and opentype.js under MIT, the code
ported from Print Factory under MIT (`src/vendor/LICENSE-print-factory`). The
emoji (`emoji/`) are Google's Noto: the colour artwork under the Apache
License 2.0, its flags in the public domain, the one-colour outlines under
the SIL Open Font License 1.1, with names and tags from emojibase (MIT).
The colour mixing recipes (290 CMYKW mixes and their measured colours) are
from Bambu Studio (AGPL-3.0), `resources/filament_mixing/standard_color_recipes.json`
at v02.09.02.62, in `src/core/mixing/cmykw-290.ts`.
The list of all filaments is from SpoolmanDB (MIT, `LICENSE-SpoolmanDB.txt`),
compacted into `public/filament-catalogue.json` by
`node scripts/refresh-filaments.mjs` (run it again to bring it up to date).

## Desktop app

Windows releases carry an installer (`ModelWorkshop_<version>_x64-setup.exe`)
and a portable zip (`ModelWorkshop_<version>_x64-portable.zip`): unzip it
anywhere and run `Model Workshop.exe`. Nothing else is needed. Both carry
`INTERCHANGE.md`, the file formats Model Workshop reads.

Coming from Model Painter (0.8 and before): the installer moves the library
from the Model Painter folder into Model Workshop's and removes Model
Painter. A portable copy unzipped next to the old `Model Painter` folder (or
inside it) moves the library over the first time it starts. Settings,
filaments and slicer choices carry over, since the app's identifier
(`com.drflgd.modelpainter`) is unchanged; so do projects (`.mpaint`) and
recipes.

## Building

```sh
npm install
npm run dev          # the page at http://localhost:5174
npm test             # the core: painting, textures, finishing, text, pictures, importers, 3MF, projects
npm run typecheck
npm run smoke        # builds, then opens every kind of model in Chromium and paints it
npm run bench        # the brush on a sphere of 1.5 million triangles, timed
npm run desktop      # the desktop app (needs Rust)
npx tauri build      # the Windows installer
```

The code: `src/core` is the app without a page (painting, texture painting,
finishing, picture readers, importers, 3MF and STL writing, the project file
and the library's bookkeeping), tested under
Node; `src/web` is the page (the 3D view, the paint view, picking, the
worker for textures and finishing, the dialogs); `src-tauri` is the desktop shell. Releases are made by
the workflow when a new version reaches `main` (see `docs/RELEASING.md`).
