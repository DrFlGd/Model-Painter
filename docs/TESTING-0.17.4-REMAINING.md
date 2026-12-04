# Remaining work from the 0.17.4 testing list

Jerred tested Model Workshop 0.17.4 and sent a list of bugs, issues and
features (items 1 to 24). This file is the handoff for any agent picking the
work up, so it can carry on without the original conversation. Last updated
2026-12-04, with main and the latest published release at 0.18.4.

The full list, with Jerred's own words, how each thing worked and the agreed
suggestion, is a Claude Doc (https://claude.ai/artifact/QM8oNSXhSyRSe4FBMAAqfG)
with a Markdown copy at `/mnt/project-files/testing-0.17.4/testing-list.md`.
His screenshots are in `/mnt/project-files/testing-0.17.4/`. A copy of
`testing-list.md` was also supplied in the ChatGPT conversation. Read an
item's section there if available; the agreed requirements for the remaining
items are reproduced below so the next agent can proceed without that chat.

## Ground rules from Jerred

- He gave the go-ahead to build the list and to "merge and release as ready":
  each piece may be squash-merged and released once reviewed and green. That
  approval covers this list only.
- The earlier pause (2026-12-04, 6:42 AM ET) was lifted by his explicit
  go-ahead to build the remaining items in order. No additional approval
  is needed for the listed releases when reviewed and green. His later
  instruction to pause if the 0.18.4 release failed did not trigger:
  the release succeeded. He has requested a handoff to another agent.
  Do not expand the scope beyond the remaining items.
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
| 0.18.2 | 13 (second half), 20 | One History list with Ctrl+Z for every kind of step, Edited lit after any step, Original always the model as opened, projects keep their steps |
| 0.18.3 | 24, 5 (Orientation half) | Notices over the view with Undo, Details and Go to, a Messages list in the status bar, Rotate/Flip/Mirror as pictures, inches everywhere, Displace names its materials |
| 0.18.4 | 19 | Model and Scene right-click menus, right-drag preserved, keyboard shortcuts, stable Scene and History interactions |

## In progress

None. 0.18.4 was squash-merged in PR [#48](https://github.com/DrFlGd/Model-Painter/pull/48)
after [all checks passed](https://github.com/DrFlGd/Model-Painter/actions/runs/47425625906).
The [release workflow](https://github.com/DrFlGd/Model-Painter/actions/runs/47428074523)
succeeded and [v0.18.4](https://github.com/DrFlGd/Model-Painter/releases/tag/v0.18.4)
contains both the Windows installer and portable ZIP. Feature merge commit:
`309cd1fd05ef05149c31a0f2b63f711f387cb496`.
No open PRs and no committed implementation of 0.18.5 as of this handoff.
The next agent should start from current main, not the old 0.18.4 branch.

During 0.18.4 testing, delayed History rendering could scroll the shared
Scene sidebar away from a hovered row or interfere with a click. History
now follows its current row only when History is in use; unchanged rows
are preserved, Rename cancellation restores the label, and global shortcuts
work from the context menu. The full smoke suite passed with these fixes.
Keep these regression checks.

## Not started (approved; build in this order)

Versions below assume main remains at 0.18.4; check main before each merge.

### 0.18.5: Tools on selection (item 10, step 2)

The agreed rule is one shared selection in every workspace. With something
selected, the tool works on the selection only; with nothing selected, it
works on the whole model. The action button says which ("Displace selection"
or "Displace"). Item 10 step 1 (the shared selection, icons and Paint) was
released in 0.18.1; do not rebuild it.

- Texture's Paint from textures paints only the selected area and leaves
  the rest as it is.
- Remesh's Bump and Displace change only the selected area. The edge stays
  joined to the rest, and Bump and Displace fade out towards it so no step
  shows.
- The Displace map view should show the area chosen for displacing (item 14).
- Preserve the no-selection behaviour, existing paint and material data
  outside the selection, and normal History/Undo/Redo and project behaviour.
- Inspect `src/web/select-tool.ts`, `src/web/main.ts`,
  `src/web/relief-tab.ts`, `src/web/texture-jobs.ts`,
  `src/web/texture-worker.ts`, and `src/core/relief/` as starting points.
  `texture-relief.ts` already has area/region weighting helpers; examine
  their suitability rather than assuming all selection work is implemented.
- Add unit and browser smoke coverage for the selected and unselected cases,
  boundary continuity, preserved outside geometry/paint and Undo/Redo.

### 0.18.6: Refine and Simplify on selection (item 10, step 3)

Refine and Simplify change only the selected area, with the edge staying
joined to its surroundings. These are the harder operations because mesh
topology changes while the border must stay matched. With no selection,
retain the whole-model behaviour. Name the action buttons accordingly.
Test boundary connectivity, unchanged outside geometry and face data, the
resulting triangle counts, and Undo/Redo and saved-project behaviour.

### 0.18.7: Plain-language pass (item 16)

- Change the Colour relief / Bump note to exactly "Colour relief and Bump
  need a watertight model." Add a "Make watertight" button beside it that
  runs that step and returns here, without a trip to Repair.
- Review every hint, note, tooltip, warning and status message in the app.
  Say what to do in a short sentence, name things exactly as on screen,
  avoid internal terminology, and offer a button where one click would
  solve it. No em-dashes.
- Write a before-and-after wording file for Jerred to review.
- Do this last, after the geometry/selection releases, since it touches
  strings everywhere.

## How to finish

Read `docs/RELEASING.md`. Use a separate branch, PR and release per
remaining stage. Implement the feature and tests, run `npm run typecheck`,
`npm test`, and `npm run smoke` without skipping tests, review the diff,
and confirm CI is green before squash-merging. Verify that the main workflow
publishes the expected release and both Windows assets. Update this handoff
after each confirmed release, moving its item to Done. Report results and
any blockers to Jerred; ask only for decisions genuinely needed. If checks
fail, do not merge or release; diagnose the failure and report any blocker.
Use an agent with a working checkout and Node version matching the repo so
it can run tests directly. The prior ChatGPT environment could not clone
the repo or run the full tests locally and had to rely on GitHub Actions.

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
