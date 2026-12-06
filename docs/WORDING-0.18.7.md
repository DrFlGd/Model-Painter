# Wording review for 0.18.7

Make watertight runs directly from Colour relief or Bump using the current Repair settings. If the project already has a watertight model, Show watertight model reopens it. Fill with current colour offers Clear selection when used outside selected faces.

The table lists wording changes to panels, tooltips, notices and messages from geometry tools. Names and measurements in braces vary with the model.

| Location | Before | After |
| --- | --- | --- |
| index.html | Choose the model with its textures (select them together), or the folder they are in, so the textures are found. | Open the model and its textures together, or choose their folder. |
| index.html | A surface is the faces joined to the one clicked across edges that bend less than this. | Increase the angle to select faces around sharper bends. |
| index.html | Pick a way to select on the bar over the view: Face (click, or drag over faces), Surface, Piece (everything joined), Material or Part. Box and Lasso select with that way inside a box or a loop you drag. Shift adds, Alt takes away. The selection stays as you change workspace, and Paint, Texture and Remesh keep to it. | Choose Face, Surface, Piece, Material or Part above the view. Click to select, or use Box or Lasso. Hold Shift to add faces or Alt to remove them. Your selection follows you between workspaces. |
| index.html | Remove, Make it a part and Keep only this are on the bar at the top left of the view while something is selected. Each is a step on History, where you can take it away; the faces that remain keep their textures, UVs and maps. | Select faces to show Remove, Make part and Keep only above the view. History records each change. |
| index.html | Bones pair up by their names (L_Hand and R_Hand, hand_l and hand_r, Bip01 L Hand, LeftHand). Repair, Cut and Paint use the model as posed; its paint stays on it. | Matching left and right bone names let you mirror a pose. Paint stays in place when you pose the model. |
| index.html | None saved for this skeleton yet. A pose saved here can be used on any model with the same bones. | Save a pose to reuse it on any model with the same bones. |
| index.html | A sword in a hand, a lantern on a belt: put another model on a bone and it moves with it. It is a part of the model, painted like the rest. | Attach a model to a bone to move them together. You can paint the attachment. |
| index.html | The usual repair in one go: parts hidden inside others and hidden faces removed, small holes filled, duplicate faces dropped. Each becomes a step under Model steps on History, where you can take it away. | Remove hidden parts and duplicate faces, and fill small holes. You can undo each repair in History. |
| index.html | Parts entirely inside others, like a body under armour. To leave out a part you choose, shut its eye in Scene, on the right. | Remove parts hidden inside other parts, such as a body under armour. To leave out a specific part, click its eye in Scene. |
| index.html | Game models are made of parts pushed into each other and open sheets, which slicers print as walls inside it or not at all. This wraps it into one closed solid, keeping its surface, paint and textures as they are: the edited model. | Join overlapping parts and close open surfaces for printing. Your paint and textures stay on the surface. |
| index.html | Openings facing down, like the underside of a game building, capped flat along their outline, and a floor under shells that only close up together. Openings facing sideways or up stay open. | Add a flat floor across openings that face down. Side and top openings stay open. |
| index.html | The repairs below are each made on the edited model on their own. | Choose a repair below to apply it on its own. |
| index.html | Made from the model as it was before: make it again to take in what changed since. | Choose Make watertight again to include your latest changes. |
| index.html | From here on you paint, stamp and save the edited model. Original under the view shows the model as opened, to compare; to pose, repair or change it, use Start from original on History. | Choose Original to compare with the model you opened. Choose Start from original in History to change its pose or parts. |
| index.html | Slits between parts, like a sleeve and the arm in it, bridged under the surface. | Bridge small gaps, such as the space between a sleeve and an arm. |
| index.html | Close gaps before hollowing it out: closed after, its drain holes can close too. | Close gaps before hollowing to keep the drain holes open. |
| index.html | Separate pieces too small to print on their own. | Remove pieces too small to print on their own. |
| index.html | Less filament and time for a big model: the outside and its paint stay as they are, the inside is empty. | Hollow the model to save filament. Its outer shape and paint stay the same. |
| index.html | Hollow it once the bottom is cut flat and the base added: either, done after, cuts into its walls or covers its drain holes. | Cut the bottom flat and add a base before hollowing. This keeps the walls and drain holes intact. |
| index.html | So uneven feet stand on a flat face. | Give uneven feet a flat surface to stand on. |
| index.html | It is painted colour 1; paint it like the rest of the model. | The base starts in colour 1. You can paint it. |
| index.html | Add the base after removing loose bits and cutting the bottom flat: done after it, those work on the base too. | Remove loose pieces and flatten the bottom before adding a base. |
| index.html | Split the model with planes so it prints in pieces that fit your printer, joined by pegs, dowels, magnets or a key. A cut across X, Y or Z slides along that axis; a free cut also turns on its rings. Each piece comes out watertight, with its paint. | Cut the model into pieces that fit your printer. Slide a cut into place or turn a free cut with its rings. Choose a joint to connect the pieces. |
| index.html | Cut it is a step in History: the pieces become parts of the model, so you can still paint, texture, remesh and repair it. Undo takes it back. | Choose Cut it to make each piece a part you can paint or repair. Undo restores the uncut model. |
| index.html | To save the pieces, choose Each piece under Export: every piece goes in its own file, laid on a cut face to print. | Choose Each piece under Export to save a file for each piece, flat on a cut face. |
| index.html | The colours are chosen from the textures, by how much of the model each covers. | Larger areas of the texture have more influence on the palette. |
| index.html | Each triangle is split where the texture's colours change across it, as the slicers paint, so the model needs no more triangles. | Paint follows colour changes in the texture, even within a triangle. |
| index.html | Photos of the real thing (or concept art) from any side, lined up with the model, paint every part they see. A generated picture can be a texture or a view to project. | Line up a photo or drawing with the model to paint the surfaces visible from that angle. |
| index.html | Click a colour to paint with it, or its arrow to change it. Colour 1 is the object's own filament; colour n prints with filament n. | Click a colour to paint with it. Click its arrow to edit it. The colour number matches the filament number in your slicer. |
| index.html | Click the corners of an area; double-click or Fill inside to colour everything you can see inside them. Esc or Clear starts over. | Click around the area. Double-click or choose Fill inside to paint its visible faces. Choose Clear or press Esc to start again. |
| index.html | Move over the model to see where it goes, click to place it. Letter height is the height of a capital. | Move the pointer to preview the text. Click to place it. Letter height sets the height of a capital letter. |
| index.html | Choose a picture, an icon or an emoji, move over the model to see where it goes, click to place it. Its colours are added to the palette. | Choose a picture, icon or emoji. Move the pointer to preview it, then click to place it. Its colours join the palette. |
| index.html | A placed stamp stays a stamp until you bake it: drag it to move it, its corners to size it, its round handle to turn it (or Shift + wheel, Alt + wheel over it). Delete removes it, Esc lets it go. | Drag a stamp to move it, a corner to resize it or the round handle to turn it. Delete removes it. Esc releases it. Choose Bake into paint to turn stamps into paint. |
| index.html | Distance, a wall's thickness or an angle: choose by the Measure button over the view, where Measure is in every workspace (M). The measurements stay until Clear. | Open Measure above the view to choose distance, wall thickness or angle. Choose Clear to remove the measurements. |
| index.html | The surface remade with its vertices spread evenly over it, without moving it: no maps needed. It works on the model shown: the model as opened, or the edited model once it is made. | Add detail before applying relief. Select faces to refine one area or clear the selection to refine the whole model. |
| index.html | Adaptive subdivision only adds vertices, keeping sharp edges and the UVs exact, and is quick. Isotropic remeshing spaces the vertices evenly and can go below the model's count; it takes tens of seconds at 300 thousand. | Adaptive subdivision only adds vertices and keeps sharp edges. Isotropic remeshing spreads vertices evenly and can reduce their number. |
| index.html | New vertices follow the curve the model's shading describes, so low-poly cylinders and blades print round instead of faceted. Flat-shaded parts stay flat. | Smooth curved surfaces such as cylinders when adding detail. Flat faces stay flat. |
| index.html | The surface moved in and out by each material's normal, height and detail normal maps, as Dark STL does: the model's own, or others chosen here. | Use each material’s height or normal map to raise and lower its surface. |
| index.html | Times the relief the maps describe, for every material (each material's own strength above comes on top). | Adjust the relief for every material. Each material also has its own Strength. |
| index.html | For a height map that doesn't give its own: how far white stands above black. | Set the distance from black to white when the height map has no depth setting. |
| index.html | Which way a normal map's green channel points. Auto takes what the file says, else reads it from the picture; if the relief comes out inside out, choose the other. | Start with Auto. If bumps look like dents, switch between OpenGL (green up) and DirectX (green down). |
| index.html | A fine tiled normal map (leather grain, cloth weave) added on top as extra relief. | Add fine details such as leather grain or woven cloth. |
| index.html | Times the detail normal maps' relief. | Adjust the height of detail such as grain or weave. |
| index.html | A normal map's relief broader than this share of the picture is left to the mesh. Larger keeps broader shapes; 0 keeps everything (and may bulge). | Increase the value to keep broader shapes. Use 0 to keep all detail, including large bulges. |
| index.html | 0 to 1: keeps slopes no real surface could have (hand-painted detail, compression noise) from smearing into their surroundings. Slower. | Increase this to keep rough patches from spreading into nearby surfaces. Higher values take longer. |
| index.html | Detail smaller than the space between vertices can't be carried by the mesh: blurred first, it doesn't turn into noise. | Smooth details too fine for the mesh to show. |
| index.html | Where a part is thin (a blade's edge, a cape close to the body), its relief is lowered so it can't push through the surface behind it. | Reduce relief on thin parts to prevent it from breaking through the other side. |
| index.html | How close relief may come to the surface behind or beside it: lower keeps thin parts thicker. | Lower this value to leave thicker walls behind the relief. |
| index.html | Triangles of the result, simplified keeping paint borders, UV seams and sharp edges; 0 keeps every triangle. | Set the final triangle count. Use 0 to keep all triangles. |
| index.html | Each colour raised (+) or sunk (−) by its height, its walls standing square to the surface in its own colour. | Use a positive height to raise a colour or a negative height to sink it. |
| index.html | A pattern laid over the surface and made real: knurling for grip, stone, wood, leather… | Add a raised or recessed pattern, such as knurling, stone or wood. |
| index.html | What was applied is listed under Model steps on History, with Undo last. | Open History to review or undo a change. |
| index.html | The model's walls coloured by how thick they are: red under the thinnest wall set, amber up to twice it. | Red marks walls below the minimum thickness. Amber marks walls up to twice that thickness. |
| index.html | Smooth shading, each filament's finish, layer lines, and what is too thin to print, shown in the view. | Preview filament finishes and layer lines, or check for details too small to print. |
| index.html | It always stands on the plate. Paint stays where it is when the model is rotated, flipped or resized. | The model stays on the plate. Paint follows it when you turn, flip or resize it. |
| index.html | Original under the view shows the model as you opened it; Edited shows it after every step below. | Choose Original to see the model you opened. Choose Edited to see your changes. |
| index.html | Every step, in the order you took it. Click a step to go back to it; Ctrl+Z and Ctrl+Y undo and redo the last one, whatever it was. | Click a History step to return to it. Press Ctrl+Z to undo or Ctrl+Y to redo. |
| index.html | Everything as it is, to open again: the model and its textures, the edited model, the cuts, the paint and the settings (Ctrl+S) | Save the model, textures, paint, cuts and settings together. Press Ctrl+S to save again. |
| src/web/cut-tab.ts | Cut it is a step in History: the pieces become parts of the model, so you can still paint, texture, remesh and repair it. Undo takes it back. | Choose Cut it to make each piece a part you can paint or repair. Undo restores the uncut model. |
| src/web/main.ts | The colours are chosen from the textures, by how much of the model each covers. | Larger areas of the texture have more influence on the palette. |
| src/web/main.ts | Move over the model to see where it goes, click to place it. Letter height is the height of a capital. | Move the pointer to preview the text. Click to place it. Letter height sets the height of a capital letter. |
| src/web/main.ts | Original under the view shows the model as you opened it; Edited shows it after every step below. | Choose Original to see the model you opened. Choose Edited to see your changes. |
| select-tool | Select something to hide first: a way to select is on the bar over the view. | Select the faces you want to hide. |
| select-tool | Select what to show first: a way to select is on the bar over the view. | Select the faces you want to show. |
| select-tool | Remove, Make it a part and Keep only this change the original model: use Start from original under History, on the right, first. | Choose Start from original in History before using Remove, Make part or Keep only. |
| tools/paint-tools | Select something first: a way to select is on the bar over the view, or pick a part. | Select faces above the view or pick a part in Scene. |
| tools/paint-tools | The colours are in order of how much each covers (colour 1 stays first). | Colours are sorted by painted area. Colour 1 stays first. |
| photo-tool | Line a photo up with the model first: Use this line-up, or match points and Solve. | Align the photo and choose Use this line-up, or match points and choose Solve. |
| stamps-panel | Keep the paint as it is and stop keeping the stamps as stamps | Keep the paint and stop editing stamps individually |
| stamps-panel | The stamps are part of the paint now (Ctrl+Z keeps them as stamps again). | Stamps are now paint. Press Ctrl+Z to edit them as stamps again. |
| stamps-panel | The border raised (+) or sunk (−) as a patch by Colour-based texture on Remesh | Set the border height for Colour relief. Negative values sink the border. |
| print-smarts | Set the walls and drain holes, then Hollow it out: the inside of the edited model comes out hollow. | Set the wall thickness and drain holes, then choose Hollow it out. |
| print-smarts | The filaments you have: typed in, from the catalogue, or read from Bambu Studio and OrcaSlicer | Add filaments by hand, choose from the catalogue or import slicer presets |
| print-smarts | Each palette colour snapped to its nearest filament, its name going into the 3MF | Match each colour to a filament and save its name in the 3MF |
| print-smarts | Filaments to buy for colours none of yours comes close to | Find filaments for colours you cannot match |
| print-smarts | Palettes of 4 to 8 filaments for this model, shown on it before you choose | Preview 4 to 8 filaments on the model |
| scene-badges | The edited model, made watertight on Repair: one closed solid. | Make watertight joined the model into a closed solid. |
| scene-badges | Its surface is closed. Make watertight on Repair still joins parts that cross inside it into one solid. | The surface is closed. Use Make watertight to join overlapping parts. |
| cut-tab | Hidden in the view: click to show its plane (it is still cut) | Show the cut plane. The cut stays active. |
| cut-tab | Hide its plane in the view (it is still cut) | Hide the cut plane. The cut stays active. |
| library-view | Save its .mpaint file, to keep or pass on | Save a project file to keep or share |
| library-view | — | Unknown |
| plate-view | Nothing on the plate yet: add the model shown, its cut pieces or models from files. | Add the current model, cut pieces or a model file to the plate. |
| plate-view | Another one | Add a copy |
| pose-tab | Pose the model so | Apply this pose |
| pose-tab | The bone it is on: it moves with it | Choose the bone this attachment follows |
| pose-tab | It has a skeleton but no bone weights, so it is shown as it is and can't be posed. (Dark STL gives the weights only to the original model: export that one for posing.) | The bones are not linked to the surface. For a Dark STL model, export the original to adjust its pose. |
| pose-tab | : move it with the numbers under Attached models. | . Use Attached models to adjust its position. |
| history-view | Go back to the work right after this step | Return to this step |
| history-view | Undone: go forward to the work after this step again | Redo through this step |
| history-view | Done before the project was opened: Undo reaches back to when it was opened | Saved with the project. Undo covers changes since opening it. |
| history-view | Open a model and each step you take shows here. | Open a model to start its History. |
| history-view | Take this step away, keeping what came after it | Remove this step and keep later changes |
| scene-parts | Shown: click to hide it in the view (the model keeps it) | Hide this part in the view |
| scene-parts | Hidden in the view: click to show it again | Show this part again |
| variants-view | Keep a variant first: Keep as a variant keeps the work as it is, to compare with what you do next. | Choose Keep as a variant to save this version for comparison. |
| side-by-side | Drag to wipe between the textured model and its paint · Double-click: back to the middle · Arrow keys move it | Drag or use the arrow keys to compare texture and paint. Double-click to centre the divider. |
| main | Finish what is under way first (Apply or Cancel over the view). | Choose Apply or Cancel above the view to finish the current tool. |
| main |  What you did on the edited model itself would be lost. |  Making it again replaces your changes to the watertight model. |
| main | The repair stopped: the edited model is as it was. | Repair cancelled. Your model is unchanged. |
| main | Making it watertight stopped. | Make watertight cancelled. |
| main | Cutting stopped: the model is as it was. | Cut cancelled. Your model is unchanged. |
| Colour relief | Colour-based texture and Bump mesh are made on the edited model. | Colour relief and Bump need a watertight model. |
| Bump | Made on the edited model too (see Colour-based texture). | Colour relief and Bump need a watertight model. |
| Remesh action | To Repair | Make watertight |
| Fill | Click inside the selection to fill it, or clear the selection first. | Click inside the selection to fill it. The notice offers Clear selection. |
| Hollow it out | There is no edited model yet: this first makes it watertight, with the settings under Make watertight, then hollows it out, in one go. | This uses your Make watertight settings, then hollows it out. |
| src/web/library-view.ts | The library keeps the model as it came, its textures, the edited model, the cuts and pieces, all the paint and the settings, so it opens again as it is now. The picture is the view as it is. | Save your model, textures, paint, cuts and settings together. The current view becomes the project thumbnail. |
| src/web/library-view.ts | Save to library (Ctrl+S) keeps the model, its textures, the edited model, the cuts, the paint and every setting, to open again here. Autosave keeps the work open here too, every so often, so it is not lost. | Choose Save to library or press Ctrl+S to save a project here. Autosave also keeps recent work. |
| src/web/cut-tab.ts | It cuts the edited model (made watertight on Repair), keeping its paint. | Cut the watertight model into pieces. Each piece keeps its paint. |
| src/web/cut-tab.ts | There is no edited model yet: Cut it makes it watertight first, with the settings on Repair, then cuts it. | Cut it uses your Make watertight settings before cutting the pieces. |
| src/web/main.ts | The original changed since this was made (its size, rotation or paint): make it again to take that in. | The original has changed. Choose Make watertight again to include those changes. |
| src/web/main.ts | Made with other settings than these: make it again to see the change. | Choose Make watertight again to use these settings. |
| src/web/main.ts | The edited model is made again from the original, so what you did on the edited model is replaced: ${lost}. Undo brings it back. | Making the original watertight again replaces ${lost}. Undo restores your work. |
| src/web/main.ts | Pose, Repair and leaving parts out change the original, and the edited model is made from it: use Start from original under History, on the right, first, then make it watertight again. | Choose Start from original in History before changing the pose or parts. Then choose Make watertight again. |
| src/core/hollow.ts | The model is big for a ${wall} mm wall: the hollow is made on ${h.toFixed(2)} mm cells, so the wall may be up to ${(h / 2).toFixed(1)} mm off. | On a model this large, wall thickness can vary by up to ${(h / 2).toFixed(1)} mm from the requested ${wall} mm. |
| src/core/relief/displace.ts | ${what} doesn't read as a normal map: most of it leans steeply one way, where a normal map is mostly flat. Its red channel likely holds something else (models exported by Dark STL before 0.63.1 can have this). ${left} Choose another map for it, or export the model again from a newer Dark STL. | ${what} doesn't read as a normal map. ${left} Choose another map or export the model again with Dark STL 0.63.1 or later. |
| src/core/relief/displace.ts | Thin parts: the relief of ${thin.capped.toLocaleString('en')} vertices was lowered (by up to ${thin.maxReduction.toFixed(2)} mm) to keep it from passing through the surface behind or beside it. | Relief was reduced by up to ${thin.maxReduction.toFixed(2)} mm to protect thin walls. |
| src/core/relief/texture-relief.ts | Thin parts: the relief of ${thin.capped.toLocaleString('en')} vertices was lowered (by up to ${thin.maxReduction.toFixed(2)} mm) to keep it from passing through the surface behind. | Relief was reduced by up to ${thin.maxReduction.toFixed(2)} mm to protect thin walls. |
| Refine and Displace | Remeshing: reading the surface | Reading the surface |
| Refine and Displace | The model's UV seams are too many to follow at ${want.toLocaleString('en')} vertices, so triangles may cross them; each corner's UV is read on its own triangle's side. | Some triangles may cross texture seams. Increase the vertex count to keep more seams. |
| Refine and Displace | The model's sharp edges are too many to keep at ${want.toLocaleString('en')} vertices, so they may be rounded off; more vertices keep them. | Some sharp edges may become rounded. Increase the vertex count to keep more edges. |
| Refine and Displace | Remeshing: round ${r + 1} of ${rounds}, ${work.count.toLocaleString('en')} vertices | Reshaping the surface (pass ${r + 1} of ${rounds}, ${work.count.toLocaleString('en')} vertices) |
| Refine and Displace | Remeshing: ${work.count.toLocaleString('en')} vertices to ${want.toLocaleString('en')} | Adjusting the vertex count from ${work.count.toLocaleString('en')} to ${want.toLocaleString('en')} |
| Refine and Displace | Remeshing: carrying the UVs and materials | Restoring textures and materials |
| Refine and Displace | Remeshing came to ${work.count.toLocaleString('en')} vertices of the ${want.toLocaleString('en')} asked for: the model's borders and corners hold it there. | Keeping the borders and corners gave ${work.count.toLocaleString('en')} vertices. You requested ${want.toLocaleString('en')}. |
