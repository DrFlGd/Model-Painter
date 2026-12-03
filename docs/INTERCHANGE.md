# Model Workshop interchange, version 1

What a model file must hold for Model Workshop to paint it, displace its
textures into relief, and pose it, and what Model Workshop writes back out.
Any app that makes models for Model Workshop (Dark STL first) writes this,
and any later feature of Model Workshop reads it, so files made for one
version keep working in the next.

This page ships with every install of Model Workshop (`INTERCHANGE.md` in its
install folder or portable folder, and **Formats** in the app's header) and
is kept in the repository at `docs/INTERCHANGE.md`. The
version here is the version of the format, not of the app.

The words *must*, *should* and *may* mean what they do in RFC 2119: a file
that breaks a *must* may be refused or read wrongly; a *should* is what gives
the best result.

## 1. The file

- A **glTF 2.0 binary file** (`.glb`), with everything inside it: the
  buffers and every picture. This is the file that carries texture roles,
  heights and the rig.
- A `.gltf` with its `.bin` and pictures beside it is read the same way, but
  for handing a model from one app to another use `.glb`.
- Other formats (OBJ with MTL, FBX, PSK, STL, 3MF and the rest Model
  Workshop opens) bring geometry, UVs and colour textures only. Nothing on
  this page beyond §3 applies to them.

### The marker

A file written to this format says so in its `asset`:

```json
"asset": {
  "version": "2.0",
  "generator": "Dark STL 0.62.0",
  "extras": { "modelWorkshop": { "version": 1 } }
}
```

- `generator` should name the app and its version.
- `extras.modelWorkshop.version` is this format's version, a whole number.
- Every key this format adds lives in an `extras.modelWorkshop` object (on
  the asset, a material, a primitive or an animation), so it never collides
  with another app's extras.
- A reader ignores keys it does not know. A change that only adds keys keeps
  version 1; a change that alters what an existing key means makes it 2.
- A file without the marker is read as plain glTF: geometry, colour
  textures, normal maps and the rig, but not the keys in §3.1 and §4.3 to
  §4.5.

## 2. Units, axes and size

- **Metres, Y up, the front facing +Z**, as glTF says. Model Workshop turns
  it to millimetres, Z up, for printing.
- `asset.extras.modelWorkshop.printSize: true` says the model is already at
  the size it should print (a figure 60 mm tall is 0.06 tall in the file).
  Model Workshop then keeps that size as it opens.
- Without it, Model Workshop keeps the size when the model is between 20 mm
  and 300 mm tall, and otherwise sizes it to 150 mm tall, saying so. The size
  can always be changed on the Model tab.

## 3. Geometry

- Triangles only (`mode` 4, or no mode). Indexed, with `UNSIGNED_SHORT` or
  `UNSIGNED_INT` indices; unindexed primitives are read too.
- `POSITION` must be there. `NORMAL` should be; it is worked out when it is
  not.
- `TEXCOORD_0` must be there for any texture to be used. Vertices are split
  where the UVs are (a seam is two vertices), as glTF requires. Other UV sets
  are ignored.
- `TANGENT` may be there. When it is not, tangents are worked out the way
  glTF's normal maps assume (MikkTSpace).
- Each primitive is one material. Several meshes and nodes are fine: every
  mesh is placed where its node puts it.
- The model does not need to be closed: Finish makes it watertight. Small
  loose pieces, holes and overlapping shells are what Finish and Clean are
  for.

### 3.1 Parts

A model's parts (a game model's meshes, the pieces of an object) are what
Model Workshop lists as the model's elements, where any of them can be
left out.

- Each placed mesh (each node with a `mesh`) is a part of its own.
- A writer that keeps its parts in one mesh, so that one skin moves them
  all, names them on the primitives, one primitive per part and material:

```json
"primitives": [
  { "attributes": { "POSITION": 0 }, "indices": 3, "material": 0,
    "extras": { "modelWorkshop": { "part": { "index": 0, "name": "Blade" } } } },
  { "attributes": { "POSITION": 1 }, "indices": 4, "material": 1,
    "extras": { "modelWorkshop": { "part": { "index": 0, "name": "Blade" } } } },
  { "attributes": { "POSITION": 2 }, "indices": 5, "material": 0,
    "extras": { "modelWorkshop": { "part": { "index": 2, "name": "Guard" } } } }
]
```

- `index` is a whole number, the part's number in the source (it need not
  start at 0 or run without gaps); `name` is the source's name for the part.
- A reader takes the primitives of one node with the same `part.index` as
  one part, shown by its `name`, and lists the parts in the order they first
  appear. A primitive without the key is in its node's own part, as before.
- A part left out in the writer is not written at all.
- A writer should give each primitive its own vertices, so a reader that
  takes a primitive's whole vertex list takes only that part (Dark STL gives
  each a range of one buffer view, with its `byteStride`; a vertex where two
  parts or materials meet is in both). The primitives may share one list
  too: Model Workshop takes from it only the vertices each primitive's
  triangles use.

## 4. Materials and textures

Pictures are embedded PNG or JPEG (`image/png`, `image/jpeg`). Every texture
below is a glTF `textureInfo`: `{ "index": <texture>, "texCoord": 0 }`, its
`index` naming an entry of `textures`, which names an entry of `images`. A
texture may be repeated across the UVs with `KHR_texture_transform` on its
`textureInfo` (`scale` and `offset`; `rotation` 0), listed in
`extensionsUsed` but never in `extensionsRequired`.

The material's `name` should be its name in the source (the game's material
name), as Model Workshop shows it and recipes refer to it.

### 4.1 Colour

`pbrMetallicRoughness.baseColorTexture` in sRGB, times `baseColorFactor`. A
material with no texture is its factor's colour. This is what the Textures
tab paints from. `KHR_materials_pbrSpecularGlossiness` `diffuseTexture` is
read in its place for older files.

Metallic, roughness, occlusion and emissive maps may be there and are
ignored. Alpha is ignored: printing has no see-through.

### 4.2 Normal map

`normalTexture`, as glTF defines it:

- **Tangent space, OpenGL convention**: red is +X (right along U), green is
  +Y (up along V), blue is out of the surface. A writer whose source is
  DirectX style (green down) flips green before writing.
- **Three channels**. A two-channel source (BC5, red and green only) has its
  blue rebuilt as `sqrt(1 − x² − y²)` before writing.
- `normalTexture.scale` scales X and Y, as glTF says.
- Linear, not sRGB.

### 4.3 Height map

```json
"extras": { "modelWorkshop": { "height": {
  "index": 3, "texCoord": 0,
  "midLevel": 0.5,
  "depth": 0.6,
  "repeat": [1, 1]
} } }
```

on the material:

- A grey PNG, 8 or 16 bits, linear (not sRGB). Only red is read.
- `midLevel` (0 to 1, default 0.5): the grey that stays on the surface.
  Lighter grey pushes out, darker grey sinks in. A parallax map, where white
  is the surface and darker is deeper, has `midLevel` 1.
- `depth` (mm at print size, optional): how far the whole range from black
  to white should go, as a starting point; the person sets it in the end. A
  grey moves the surface by `depth` × (grey − `midLevel`), so with
  `midLevel` 0.5 white goes out half of `depth` and black in the other half.
- `repeat` (optional, default `[1, 1]`): how many times the map repeats
  across the UVs, in U and V.

### 4.4 Detail normal map

```json
"extras": { "modelWorkshop": { "detailNormal": {
  "index": 4, "texCoord": 0, "repeat": [8, 8], "strength": 1
} } }
```

on the material: a fine normal map repeated across the UVs (`repeat`), in
the same convention as §4.2, its X and Y times `strength` (default 1).

### 4.5 Every texture found for the model

```json
"asset": {
  "version": "2.0",
  "generator": "Dark STL 0.63.2",
  "extras": { "modelWorkshop": { "version": 1, "textures": [
    { "index": 0, "name": "WP_A_0300_a", "role": "colour" },
    { "index": 1, "name": "WP_A_0300_n", "role": "normal" },
    { "index": 4, "name": "WP_A_0302_a", "role": "colour" },
    { "index": 5, "name": "WP_A_0300_r", "role": "other" }
  ] } }
}
```

- `textures` lists every texture the writer found for the model: those a
  material uses (the same texture `index` its `baseColorTexture`,
  `normalTexture`, `height` or `detailNormal` names, its picture written
  once) and those no material uses, such as alternative skins and
  variants, or maps for them.
- `index` names an entry of `textures`. `name` is the picture's file or game
  name, which Model Workshop shows; the writer should give it as the image's
  `name` too.
- `role` says what the texture is for:
  - `"colour"`: a colour texture (§4.1), in sRGB;
  - `"normal"`: a normal map, in §4.2's convention (OpenGL, three channels,
    Z rebuilt), as a material's own would be written;
  - `"detailNormal"`: a fine normal map for repeating (§4.4), in the same
    convention;
  - `"height"`: a grey height map as §4.3 has it (`midLevel` 0.5);
  - `"other"`: anything else, or a texture the writer cannot tell (masks,
    specular, metallic and roughness maps among them).
  A texture a material uses has the role that material gives it. Other
  roles may be added later; a reader ignores roles it does not know.
- Model Workshop offers each `"colour"` texture for any material's colour
  (the material's *Other texture…*), as if it had been chosen from a file,
  and keeps the normal, detail normal and height maps with the model for
  Displace to offer per material.

### How Displace uses them

Displace evens out the mesh (vertices about as far apart as the detail
needs), then moves each vertex along the surface's smoothed normal by the
height map. A material with a normal map and no height map is given heights
worked out from its normal map. Detail normals add fine relief on top. The
moved mesh is then simplified back to a sensible size. Where materials meet,
the heights are blended so the surface does not tear.

## 5. Rig and poses

Only a model with a skin can be posed.

### 5.1 Skin

- One `skin`, on the node of the mesh it moves. Other meshes in the file may
  carry no skin; they are not posable.
- `JOINTS_0` and `WEIGHTS_0`: up to 4 joints a vertex, the weights adding
  up to 1. A vertex with no weight in its source gets weight 1 on the first
  root joint. Joints and weights past the first set are ignored.
- **The rest pose is the pose the vertices are in**: the pose chosen when
  the file was written. The `inverseBindMatrices` match it, so the model
  with no animation playing looks exactly as it was written, and it opens
  that way.
- A joint that an animation targets uses `translation`, `rotation` and
  `scale`. Other joints may use `matrix`, which glTF allows; readers handle
  both. Joint names should be the source's bone names, each used once.

### 5.2 Animations

- glTF `animations`, their channels on joint nodes' `translation`,
  `rotation` and `scale`.
- `LINEAR` or `STEP` interpolation (not `CUBICSPLINE`). Times in seconds,
  from 0. Tracks in one animation may have different numbers of keys: a
  track that does not move is one key, at time 0.
- A joint an animation keys is moved by it; a joint it does not key stays in
  the rest pose. A writer that wants a joint somewhere other than the rest
  pose in an animation keys it there (Dark STL keys every bone whose value
  differs from the rest, including bones a game's animation leaves at its
  bind pose).
- The model opens in its rest pose. The first animation is the one that
  pose was taken from, if there is one; a reader must not apply it on
  opening, since the rest pose may be a frame of it with joints turned by
  hand, and neither the frame nor the turns are in the animation.
- `extras` on an animation:
  `{ "fps": 30, "source": "the game's name for it" }`. `fps` is the frame
  rate it was made at and should always be there; `source` is optional.
- A writer may leave animations out to keep the file small. Dark STL keeps
  to 1,000,000 bone-frames (counted before tracks that do not move are
  shrunk to one key): the posed animation first, then the rest in the
  game's order, skipping any that do not fit, and it tells the person how
  many it left out.

## 6. What Model Workshop writes

For slicers, viewers and other apps to read:

- **Painted 3MF**: the model in millimetres, each triangle's paint in
  `paint_color` (Bambu Studio, OrcaSlicer) and `slic3rpe:mmu_segmentation`
  (PrusaSlicer), the slicers' own subdivided paint codes. Filament *n* is
  colour *n*; colour 1 is the object's own filament. The palette is in the
  file as base materials, with the colours' names, and again as
  `<metadata name="ModelPainter:Palette">` (hex colours joined by `;`,
  which keeps its old name so earlier versions read it). `Application` is
  `Model Workshop`.
- **Split 3MF**: one closed part per colour, in one object.
- **Coloured GLB**: glTF in metres, Y up; one primitive per filament with
  its colour in `COLOR_0` (16-bit, linear) and a material named
  `Filament n …` with `extras.colour` its sRGB colour; or the paint baked
  into one texture.
- **Plates**: several objects in one 3MF, each with its own paint, in one
  shared palette, placed on the bed.

The project file (`.mpaint`) is Model Workshop's own and may change between
versions; hand models between apps as `.glb` or `.3mf`.

## 7. Who reads and writes what

| | Dark STL | Model Workshop |
| --- | --- | --- |
| §1 and §3: geometry, materials | writes (Export for Model Workshop) | reads |
| §3.1 parts | writes (0.63.2) | reads, to leave parts out (0.15.8) |
| §1 marker, §2 `printSize` | writes (Dark-STL#98) | reads (0.9.0) |
| §4.1 colour | writes | reads (Texture tab) |
| §4.2 normal map | writes (Dark-STL#98) | reads for Displace (Remesh tab) |
| §4.3 height, §4.4 detail normal | writes (Dark-STL#98) | reads for Displace (Remesh tab) |
| §4.5 every texture, with its role | writes (0.63.2) | reads; colour ones for any material (0.15.8) |
| §5 skin and animations | writes | reads for Pose (0.11.0) |
| §6 outputs | | writes |

This table is kept up to date as each app's releases add to it.

## 8. Checking a file

- It opens in any glTF viewer (for example the Khronos glTF validator shows
  no errors; a texture or image used only by an `extras` key, such as an
  alternative skin listed in §4.5, may be listed as unused, which is fine).
- `asset.extras.modelWorkshop.version` is 1.
- Every material with a texture has `TEXCOORD_0` on its primitives.
- Normal maps look blue-purple with lighter green on surfaces that face up
  in the picture (OpenGL style).
- A skinned model shows in its rest pose with no animation playing, and its
  first animation is the pose it was exported in.
