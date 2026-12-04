# Remaining work from the 0.17.4 testing list

Jerred tested Model Workshop 0.17.4 and sent a list of bugs, issues and
features (items 1 to 24). This file is the handoff for any agent picking the
work up, so it can carry on without the original conversation. Last updated
2026-12-04, with main at 0.18.1.

The full list, with Jerred's own words, how each thing worked and the agreed
suggestion, is a Claude Doc (https://claude.ai/artifact/QM8oNSXhSyRSe4FBMAAqfG)
with a Markdown copy at `/mnt/project-files/testing-0.17.4/testing-list.md`.
His screenshots are in `/mnt/project-files/testing-0.17.4/`. Read an item's
section there before building it.

## Ground rules from Jerred

- He gave the go-ahead to build the list and to "merge and release as ready":
  each piece may be squash-merged and released once reviewed and green. That
  approval covers this list only.
- On 2026-12-04 at 6:42 AM ET he said "Pause after the currently being
  developed features release". So: finish and release the two pieces under
  "In progress" below, then **stop and wait for his word** before starting
  anything under "Not started".
- Item 23 (printer bed as the floor) is skipped at his request.
- Face, Surface and Piece stay as selection modes (he asked, and it was
  confirmed). Box and Lasso are added ways to pick, not replacements.
- Each release has its own version: raise it above main's when you merge
  (see `docs/RELEASING.md`), write `docs/releases/<version>.md` for him in
  plain words, and delete any `docs/releases/NEXT-*.md` you fold in.
- House style for text in the app: short plain sentences that say what to do,
  names exactly as the screen shows them, no inner workings ("the edited
  model", "slot", "clean step"), no em-dashes.
- Model changes that belong in History and in a saved project go through the
  clean step list (`src/core/clean/steps.ts`) and the recipe. Keep
  `src/core` free of DOM code.
- Checks: `npm run typecheck`, `npm test`, `npm run smoke` (Playwright, about
  10 minutes). Extend the smoke checks for what you build; never skip or delete
  a check to get green.

## Done

| Version | Items | What |
| --- | --- | --- |
| 0.17.5 | 7, 8, 13 (first half), 15 | Rotate rings go down with another tool, Pose bones after Undo, Remesh preview follows the display buttons, Displace on big meshes |
| 0.17.6 | 9, 14 | Texture as one view with Edit material, Show on the model for displace maps |
| 0.17.7 | 22 | Preferences, mouse presets, orthographic view, inches |
| 0.17.8 | 1, 2, 4 | Cut as a History step, Cut list and card, free cuts with rings; autosave on big projects |
| 0.18.0 | 3, 6, 11, 12, 17, 18 | One tool at a time, turning tools on a bar over the view, Apply or Cancel bar, Round off curved surfaces tick, hints as hover tips |
| 0.18.1 | 10 (step 1), 21, 5 (Select half) | Select icons in every workspace, Box and Lasso, one shared selection that Paint respects, Hide (V), Show only (Shift+V), Show all (Alt+V) |

## In progress (release these, then pause)

These were being built on 2026-12-04 in local worktrees. Copies are saved in
`/mnt/project-files/testing-0.17.4/build/wip/` in case the worktrees are lost.

1. **Notices on the view, graphical Flip/Rotate/Mirror, inches everywhere**
   (items 24 and the Orientation half of 5, plus two leftovers: lengths still
   shown in mm when inches is picked, and Show on the model naming
   "material 2" instead of the material's name). Built and committed on top of
   0.18.1; saved as patches in `wip/notes-stage1/` (apply with `git am`).
   Screenshots in `/mnt/project-files/testing-0.17.4/build/r2-notes/`.
2. **Edited after any step, one History** (item 13 second half and item 20).
   One History list in the order things happened with icons; Ctrl+Z / Ctrl+Y
   undo and redo whatever was last; Edited lights up after any step,
   including pose and paint; Original is always the model as opened; opening a
   variant and Rotate after Lay flat no longer break Undo; projects keep their
   History. Written on 0.18.0 and not yet committed or fitted onto 0.18.1
   (which changed Paint's selection); saved as `wip/history-wip.diff`. This
   touches undo in every workspace, so check it carefully.

## Not started (wait for Jerred's word)

- **Right-click menus** (item 19). On the model: select this surface or
  piece, hide it, lay this face flat, measure from here, cut here, fill with
  the current colour on Paint. On a Scene part: rename, hide, show only this,
  merge, delete, make a variant. A right-click without a drag opens the menu;
  a right-drag still does what the mouse preset says.
- **Tools that work on the selection** (item 10, steps 2 and 3). With
  something selected, Texture's paint from textures, then Remesh's Bump and
  Displace, then Refine and Simplify change only the selection, and the action
  button says so ("Displace selection"). The edge stays joined to the rest;
  Bump and Displace fade out towards it. Refine and Simplify are the hardest
  part and can follow later.
- **Plain-language pass** (item 16). The Colour relief / Bump note becomes
  "Colour relief and Bump need a watertight model." with a Make watertight
  button beside it. Then one pass over every hint, note, tooltip and status
  message with the house style above, offering a button where one click would
  solve it. Write the before and after wording to a file for Jerred to check.
  Do this after the pieces above are merged, since it touches strings
  everywhere.

## Known leftovers

- The Command Center test model (`/mnt/project-files/CommandCenterEx1_for_workshop.glb`)
  stays flat on two materials under Displace, because its normal maps carry a
  mask in the red channel (from Dark STL before 0.63.1). Re-exporting from
  Dark STL 0.63.1 or later fixes it.
- A smoke run once hung for over an hour around saving and reopening a project
  after Displace (`scripts/smoke.mjs`, near `projectFile` / `openProject`). It
  has not come back, and its cause is not known.
- A remesh or repair that joins the whole model may merge pieces that only
  touch after a cut.
