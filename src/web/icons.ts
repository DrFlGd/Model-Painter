// The app's icons: one set, drawn on a 24 grid with a 1.75 stroke and round
// ends, in the colour of the text around them. An element with
// `data-icon="name"` gets its icon put in front of what it holds by
// `decorateIcons`; code that builds its own elements uses `icon(name)`.
//
// The rules the set keeps (scripts/icon-sheet.mjs draws them all to check):
// - 24 grid, 2 units of air all round: nothing's stroke edge goes past 2..22.
// - Keylines for the stroke's centre: circle r 9, square 4..20, wide 3..21 by
//   5..19, tall 5..19 by 3..21, triangle 3.5..20.5. Round caps and joins.
// - Corners: rx 2 on frames and containers, rx 1 to 1.5 on small parts.
// - Whole and half units; one decimal only where a curve or a diagonal needs
//   it (the wrench's jaw radius, the gear's teeth).
// - The soft tint (35%) marks what is chosen, filled or affected, nothing else.
// - Dots are filled without a stroke: r 1.25 inside a glyph, r 1.5 standing
//   alone (more, drag).
// Nothing here touches the DOM until a function is called, so Node can import
// the data (the tests and the contact sheet do).

const at = (more: string) => (more ? ' ' + more : '');
const n = (v: number) => String(v).replace(/^(-?)0\./, '$1.');
const P = (d: string, more = '') => `<path d="${d}"${at(more)}/>`;
const C = (cx: number, cy: number, r: number, more = '') => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"${at(more)}/>`;
const R = (x: number, y: number, w: number, h: number, rx: number, more = '') =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''}${at(more)}/>`;
const SOFT = 'fill="currentColor" fill-opacity=".35"';
const TINT = SOFT + ' stroke="none"';
const SOLID = 'fill="currentColor"';
const DOT = (x: number, y: number, r = 1.25) => C(x, y, r, 'fill="currentColor" stroke="none"');
const DASH = 'stroke-dasharray="1 3"';

// shapes more than one icon is built on
const HEX = 'M12 3l8 4.5v9L12 21l-8-4.5v-9z';
const CUBE_EDGES = 'M4 7.5l8 4.5 8-4.5M12 12v9';
const RING = C(12, 12, 9);
const ARC_CW = 'M18 18A8.5 8.5 0 1 1 18 6l2 2M20 3.5V8h-4.5';
const ARC_CCW = 'M6 18A8.5 8.5 0 1 0 6 6L4 8M4 3.5V8h4.5';
// a small box low on the left: the model, in Flip's buttons
const CUBE_LOW = P('M4 13l4-2 4 2v4.5l-4 2-4-2z') + P('M4 13l4 2 4-2M8 15v4.5');
const GLASS = C(10.5, 10.5, 6.5) + P('M15.5 15.5L20 20');

const ICONS = {
  // the app and its workspaces
  cube: P(HEX) + P(CUBE_EDGES),
  pose: C(13, 5, 2) + P('M12.5 8l-2 6M5.5 7L8 10l4-.5 4 2 2 3M6 20.5l1-4.5 3.5-2 2.5 3 2 3.5'),
  repair: P('M20 6.5L17.5 9a1.75 1.75 0 0 1-2.5-2.5L17.5 4A5.5 5.5 0 0 0 10 11.5L4.5 17a1.75 1.75 0 0 0 2.5 2.5l5.5-5.5A5.5 5.5 0 0 0 20 6.5z'),
  texture: P('M12 4H6a2 2 0 0 0-2 2v6h8zM12 20h6a2 2 0 0 0 2-2v-6h-8z', TINT) + R(4, 4, 16, 16, 2) + P('M4 12h16M12 4v16'),
  paint: P('M12 3a9 9 0 0 0 0 18c1.5 0 2-1 1.5-2l-.5-1a1.5 1.5 0 0 1 1.5-2H17a4 4 0 0 0 4-4c0-5-4-9-9-9z') + DOT(7.5, 12.5) + DOT(8.5, 8) + DOT(12.5, 6.5) + DOT(16.5, 8.5),
  remesh: P('M3 12l4.5-8h9l4.5 8-4.5 8h-9z') + P('M3 12h18M7.5 4l9 16M16.5 4l-9 16'),
  cut: P('M10.5 3.5v17l-7-4v-9z') + P('M3.5 7.5l7 4') + P('M13.5 3.5v17l7-4v-9z') + P('M20.5 7.5l-7 4'),
  review: P('M8.5 4.5H7a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2h-1.5') + R(8.5, 3, 7, 3, 1) + P('M9 13.5l2 2 4-4'),

  // the top bar
  undo: P('M9 5.5L4.5 10 9 14.5') + P('M4.5 10H15a4.5 4.5 0 0 1 0 9h-4'),
  redo: P('M15 5.5l4.5 4.5-4.5 4.5') + P('M19.5 10H9a4.5 4.5 0 0 0 0 9h4'),
  folder: P('M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'),
  export: P('M12 15V4M7.5 8.5L12 4l4.5 4.5') + P('M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4'),
  save: P('M4 6a2 2 0 0 1 2-2h10l4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z') + P('M8 4v4h6V4M7.5 20v-5.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1V20'),
  file: P('M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z') + P('M14 3v5h5'),
  theme: RING + P('M12 3a9 9 0 0 1 0 18z', SOLID),
  help: RING + P('M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.5-2.5 1.75-2.5 3.5') + DOT(12, 16.5),
  recipe: R(5, 3, 14, 18, 2) + P('M11 8h5M11 12h5M11 16h5') + DOT(8.5, 8) + DOT(8.5, 12) + DOT(8.5, 16),
  record: RING + C(12, 12, 4, SOLID),

  // place and turn
  pick: P('M4 4l6.5 16 2.5-7 7-2.5z'),
  move: P('M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'),
  rotate: P(ARC_CW),
  resize: R(4, 13, 7, 7, 1.5) + P('M13 11l7-7M14 4h6v6'),
  flip: R(4, 10.5, 8, 8, 1.5) + P('M8 5.5a9 9 0 0 1 9 9M14.5 12l2.5 2.5 2.5-2.5'),
  mirror: P('M9.5 5L3 19h6.5z') + P('M14.5 5L21 19h-6.5z', SOFT) + P('M12 3v18', DASH),
  layFlat: P('M3 20h18') + P('M8 19.5l6-3.5-3.5-6-6 3.5z') + P('M13 4.5a7 7 0 0 1 6 7.5M16.5 10.5l2.5 2 2-2.5'),
  reset: P(ARC_CCW),
  // Rotate's buttons: an arrow round each axis (X across, Y away from you: a dot, Z up), drawn in the axis's colour
  turnX: P('M3 12h4.5M16.5 12H21') + P('M12 3.5a3.5 8.5 0 1 1 0 17 3.5 8.5 0 0 1-3.5-8.5') + P('M6.5 9.5l2 2.5 2-2.5'),
  turnY: P(ARC_CW) + DOT(12, 12, 1.5),
  turnZ: P('M12 3v4.5M12 16.5V21') + P('M3.5 12a8.5 3.5 0 1 1 8.5 3.5 8.5 3.5 0 0 1-8.5-3.5') + P('M9.5 13.5l2.5 2-2.5 2'),
  // Flip's buttons: the model (a box) tipped a quarter turn round each axis
  flipX: CUBE_LOW + P('M10 4.5a8 4 0 0 1 8 3 4 8 0 0 1 0 9') + P('M15.5 15l2.5 2 1.5-2.5'),
  flipY: CUBE_LOW + P('M8 7.5a9 9 0 0 1 9 9') + P('M14.5 14l2.5 2.5 2.5-2.5'),
  flipZ: P('M8 5l4-2 4 2v4.5l-4 2-4-2z') + P('M8 5l4 2 4-2M12 7v4.5') + P('M7 13.5a8 3.5 0 1 0 10 0') + P('M18.5 16L17 13.5l-3 .5'),
  // Mirror's buttons: a shape and its mirror image across a line, side to side (`mirror` itself), front to back (the line going away), top to bottom
  mirrorY: P('M4 6v8l7-8z') + P('M18 20h-8l8-7z', SOFT) + P('M3 21L21 3', DASH),
  mirrorZ: P('M5 9.5L19 3v6.5z') + P('M5 14.5L19 21v-6.5z', SOFT) + P('M3 12h18', DASH),
  // Rotate in the view: the rings that show round the model
  rings: '<ellipse cx="12" cy="12" rx="9" ry="3.5"/><ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(-60 12 12)"/>',

  // select
  face: P('M12 4.5l8.5 15h-17z', SOFT),
  surface: P('M3 18.5L8 6h8l5 12.5z', SOFT) + P('M8 6l4 12.5L16 6'),
  piece: P('M4 8h4a2.5 2.5 0 1 1 4 0h4v4a2.5 2.5 0 1 1 0 4v4H4z', SOFT),
  material: P('M3 12a9 3.5 0 0 0 18 0 9 9 0 0 1-18 0z', TINT) + RING + P('M3 12a9 3.5 0 0 0 18 0'),
  part: P(HEX, SOFT) + P(CUBE_EDGES),
  seam: P('M5 19L19 5') + P('M6.5 14.5l3 3M10.5 10.5l3 3M14.5 6.5l3 3'),
  grow: R(8.5, 8.5, 7, 7, 1.5, SOFT) + P('M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5'),
  shrink: R(9.5, 9.5, 5, 5, 1, SOFT) + P('M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5M3.5 9.5L6 12l-2.5 2.5M20.5 9.5L18 12l2.5 2.5'),
  invert: P('M18 4H6a2 2 0 0 0-2 2v12z', TINT) + R(4, 4, 16, 16, 2) + P('M4.5 19.5l15-15'),
  clear: R(4, 4, 16, 16, 2, 'pathLength="32" stroke-dasharray="2 2"') + P('M9.5 9.5l5 5M14.5 9.5l-5 5'),
  remove: P('M4 6.5h16M9.5 6.5V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5') + P('M6 6.5l1 12.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5l1-12.5') + P('M10 10.5v6M14 10.5v6'),
  keepOnly: R(7, 7, 10, 10, 0, TINT) + P('M7 3v12a2 2 0 0 0 2 2h12') + P('M3 7h12a2 2 0 0 1 2 2v12'),
  merge: P('M6 4v2.5a5.5 5.5 0 0 0 5.5 5.5h1A5.5 5.5 0 0 0 18 6.5V4') + P('M12 12v8.5M8.5 17l3.5 3.5 3.5-3.5'),
  selectFaces: P('M10 3l6.5 3.5v7.5L10 17.5 3.5 14V6.5z', SOFT) + P('M3.5 6.5l6.5 3.5 6.5-3.5M10 10v7.5') + P('M14 14l2.5 7 1.5-3 3-1.5z'),
  // a part selected put down on the bed: its lowest point onto Z = 0 (the handles, part-handles.ts)
  dropToBed: R(7.5, 3, 9, 6, 1.5, SOFT) + P('M12 11.5v6M9 14.5l3 3 3-3') + P('M4 21h16'),

  // inspect and view
  measure: P('M3 17L17 3l4 4L7 21z') + P('M6.5 13.5L8 15M10 10l2 2M13.5 6.5L15 8'),
  section: P('M3 14.5a9 9 0 0 1 18 0') + P('M3 14.5a9 3.5 0 0 0 18 0 9 3.5 0 0 0-18 0z', SOFT),
  eye: P('M3 12c2-4 5.5-6.5 9-6.5s7 2.5 9 6.5c-2 4-5.5 6.5-9 6.5S5 16 3 12z') + C(12, 12, 3),
  eyeOff: P('M3 8c2 3.5 5.5 5.5 9 5.5s7-2 9-5.5') + P('M12 13.5v3M7 12l-1.5 2.5M17 12l1.5 2.5'),
  fit: P('M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5'),
  hand: P('M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10.5V5a1.5 1.5 0 0 1 3 0v6M14 10.5V6a1.5 1.5 0 0 1 3 0v5M17 11V8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.5a6 6 0 0 1-4.5-2l-3-3.5a1.5 1.5 0 0 1 2.5-2L8 15'),
  perspective: P('M7 5h10l4 14H3z') + P('M12 5v14M5 12h14'),
  // the flat view: the same box, its sides parallel (no vanishing point)
  orthographic: R(4, 5, 16, 14, 2) + P('M12 5v14M4 12h16'),
  textured: P('M12 3a9 9 0 0 0-9 9h9zM12 21a9 9 0 0 0 9-9h-9z', TINT) + RING + P('M3 12h18M12 3v18'),
  clay: C(12, 12, 9, SOFT) + P('M7.5 10a5 5 0 0 1 2.5-3'),
  wireframe: RING + '<ellipse cx="12" cy="12" rx="4" ry="9"/><ellipse cx="12" cy="12" rx="9" ry="3.5"/>',
  vertexColours: P('M12 5l7 13.5H5z') + C(12, 5, 2, SOLID) + C(5, 18.5, 2, SOLID) + C(19, 18.5, 2, SOLID),
  painted: P('M3.5 9a8.5 3 0 0 0 17 0A9 9 0 0 1 20.5 15a8.5 3 0 0 1-17 0A9 9 0 0 1 3.5 9z', TINT) + RING + P('M3.5 9a8.5 3 0 0 0 17 0M3.5 15a8.5 3 0 0 0 17 0'),
  overhang: P('M3 20h18') + P('M5 20V5h14v6H10v9') + P('M10 5h9v6h-9z', TINT),
  thickness: P('M4 4v16M20 4v16') + P('M8 12h8M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5'),
  sideBySide: R(3, 5, 8, 14, 2) + R(13, 5, 8, 14, 2, SOFT),
  search: GLASS,
  chevronLeft: P('M15 6l-6 6 6 6'),
  chevronRight: P('M9 6l6 6-6 6'),
  chevronDown: P('M6 9l6 6 6-6'),
  plus: P('M12 5v14M5 12h14'),
  more: DOT(5.5, 12, 1.5) + DOT(12, 12, 1.5) + DOT(18.5, 12, 1.5),

  // paint
  brush: P('M10.5 11.5l7-7a2 2 0 0 1 3 3l-7 7') + P('M8.5 13a3 3 0 0 0-3 3c0 1.5-1 2.5-2.5 3 1 .5 2.5 1 3.5 1a4 4 0 0 0 4-4 3 3 0 0 0-2-3z'),
  fill: P('M9 5l9 9-6 6a2 2 0 0 1-3 0L4 15a2 2 0 0 1 0-3z') + P('M9 5L7 3M4.5 12.5h13') + P('M19.5 16s-1.5 2-1.5 3a1.5 1.5 0 0 0 3 0c0-1-1.5-3-1.5-3z'),
  wholePart: P('M10 7l6 3.5v7L10 21l-6-3.5v-7z', SOFT) + P('M4 10.5l6 3.5 6-3.5M10 14v7') + P('M18.5 3.5s-2 2.5-2 4a2 2 0 0 0 4 0c0-1.5-2-4-2-4z', SOFT),
  stamp: P('M9.5 10.5V7a2.5 2.5 0 0 1 5 0v3.5') + P('M5 14a3.5 3.5 0 0 1 3.5-3.5h7A3.5 3.5 0 0 1 19 14v2H5z') + P('M5 20h14'),
  text: P('M5 7V5h14v2M12 5v14M9 19h6'),
  image: R(3, 4, 18, 16, 2) + P('M3 17l5.5-5.5L16 19M13.5 16.5L16 14l5 5') + C(15.5, 9, 2),
  eyedropper: P('M13.5 9.5L5 18v2.5h2.5l8.5-8.5') + P('M12 8l5 5') + P('M14.5 10.5l3.5-3.5a2 2 0 0 0-3-3L11.5 7.5'),
  erase: P('M4 14.5l9-9 6 6-7 7H8z') + P('M4 14.5L8.5 10l6 6-2.5 2.5H8z', TINT) + P('M12 18.5h8'),
  corners: P('M5 5l14 1-1 13-12-1z') + R(3.5, 3.5, 3, 3, .5, SOLID) + R(17.5, 4.5, 3, 3, .5, SOLID) + R(16.5, 17.5, 3, 3, .5, SOLID) + R(4.5, 16.5, 3, 3, .5, SOLID),
  spool: RING + C(12, 12, 6, TINT) + C(12, 12, 2.5),
  wand: P('M3.5 20l10-10') + P('M17 3.5v4M15 5.5h4M19 11.5v2M18 12.5h2M8 4.5v2M7 5.5h2'),
  photo: P('M3 8.5a2 2 0 0 1 2-2h2.5L9 4.5h6l1.5 2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z') + C(12, 12.5, 3.5),
  // the rarer paint tools (under More)
  pathLine: C(5, 18.5, 2) + C(10.5, 9, 2) + C(19, 6, 2) + P('M6.3 16.3l3-5.1M12.9 8.2l3.7-1.4'),
  shapes: R(10, 10, 10, 10, 1.5, SOFT) + C(9, 9, 5.5),
  band: P('M8 5v14a4 1.75 0 0 0 8 0V5') + '<ellipse cx="12" cy="5" rx="4" ry="1.75"/>' + P('M3 12a9 3 0 0 0 18 0M3 12a9 3 0 0 1 5-2.7M16 9.3a9 3 0 0 1 5 2.7'),
  height: P('M9.5 7l2.6 4H7.4zM5.6 14.5h12.8l2.6 5H3z', TINT) + P('M3 19.5L9.5 7l3.5 5.5L15.5 9 21 19.5z') + P('M5.6 14.5h12.8'),
  pattern: R(4, 4, 16, 16, 2) + P('M4 11l7-7M4 18L18 4M11 20l9-9'),
  splitParts: P('M3 12c3-2 6 2 9 0s6-2 9 0a9 9 0 0 1-18 0z', TINT) + P('M12 3a9 9 0 0 1 9 9c-3-2-6-2-9 0z', SOLID) + RING + P('M3 12c3-2 6 2 9 0s6-2 9 0M12 3v9'),
  cleanUp: P('M20.5 3.5L14 10') + P('M11.5 8.5l4 4-1 1.5c-1 2-2.5 4-4.5 5.5-2-1-4.5-3.5-5.5-5.5 1.5-2 3.5-3.5 5.5-4.5z') + P('M9 15l-2-2') + DOT(4, 19.5) + DOT(7.5, 21) + DOT(3, 16),

  // repair, remesh, cut, print
  watertight: P(HEX) + P('M12 8c2 2.5 3.5 4 3.5 6a3.5 3.5 0 0 1-7 0c0-2 1.5-3.5 3.5-6z', SOFT),
  quick: P('M13 3L5.5 13.5H12L11 21l7.5-10.5H12z'),
  hidden: P(HEX, 'stroke-dasharray="2 3"') + P('M12 8l3.5 2v4L12 16l-3.5-2v-4z', SOFT),
  gap: R(3, 5, 7, 14, 1.5) + R(14, 5, 7, 14, 1.5) + DOT(12, 8.5) + DOT(12, 12) + DOT(12, 15.5),
  loose: R(3, 3, 11, 11, 2) + R(16.5, 5.5, 3, 3, 1) + R(15, 15, 5, 5, 1) + R(5, 17, 3, 3, 1),
  hollow: P('M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 8h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z', SOFT + ' fill-rule="evenodd"'),
  flatten: P('M6 16.5a7.5 7.5 0 1 1 12 0') + P('M3 16.5h18') + P('M6 16.5a7.5 7.5 0 0 0 12 0', DASH),
  base: C(12, 9, 4.5) + R(3.5, 14.5, 17, 4.5, 1.5, SOFT),
  holes: P('M3 17.5l4-11h14l-4 11z') + '<ellipse cx="12" cy="12" rx="3.5" ry="2.5" ' + SOFT + '/>',
  refine: P('M12 3.5l9 16H3z') + P('M7.5 11.5h9L12 19.5z'),
  displace: P('M3 19.5V12c2.5 0 3-7 5.5-7s3 6 5 6 2-3 3.5-3 2.5 3 4 3v8.5z'),
  simplify: P('M12 3.5l9 16H3z') + P('M12 3.5v16'),
  relief: P('M3 18v-5h4.5V6h9v7H21v5z'),
  bump: P('M3 17v-6.5a3 3 0 0 1 6 0 3 3 0 0 1 6 0 3 3 0 0 1 6 0V17z'),
  plane: P('M3 16l5-8h13l-5 8z', SOFT),
  cutList: P('M3 10.5l3.5-5.5H21l-3.5 5.5z', SOFT) + P('M3 15h18M3 19h18'),
  peg: P('M3 18.5v-6h6.5V8a2.5 2.5 0 0 1 5 0v4.5H21v6z'),
  spread: P('M12 5v14') + P('M9 12H3.5M6 9.5L3.5 12 6 14.5M15 12h5.5M18 9.5l2.5 2.5-2.5 2.5'),
  printer: P('M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16') + P('M5 8h14') + R(9.5, 8, 5, 3.5, 1) + P('M12 11.5V13M3 21h18'),
  plate: P('M3 13l3.5-5h11l3.5 5z') + P('M3 13v2.5a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V13'),
  layers: P('M12 4l9 4.5-9 4.5-9-4.5z', SOFT) + P('M3 12.5l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5'),
  look: RING + P('M4.5 7.5h15M3 12h18M4.5 16.5h15'),
  notWatertight: P('M13.5 20.2L12 21l-8-4.5v-9L12 3l8 4.5v7') + P('M12 8c2 2.5 3.5 4 3.5 6a3.5 3.5 0 0 1-7 0c0-2 1.5-3.5 3.5-6z', SOFT) + DOT(18, 19.5, 1.5),

  // history steps and status
  opened: P('M3 17V7a2 2 0 0 1 2-2h4l2 2.5h6a2 2 0 0 1 2 2v1.5') + P('M3 17l2.5-6.5H21L18.5 19H5a2 2 0 0 1-2-2z'),
  ok: RING + P('M8 12.5l2.5 2.5 5.5-6'),
  warn: P('M12 3.5L21 19.5H3z') + P('M12 9.5V14') + DOT(12, 17),
  error: P('M8.5 3.5h7l5 5v7l-5 5h-7l-5-5v-7z') + P('M9.5 9.5l5 5M14.5 9.5l-5 5'),
  pending: C(12, 12, 9, 'pathLength="24" stroke-dasharray="1 2"'),
  inProgress: RING + P('M12 7a5 5 0 0 1 5 5h-5z', SOLID),
  info: RING + P('M12 11v5.5') + DOT(12, 8),
  bed: P('M3 16l3.5-5h11l3.5 5z') + P('M3 16v2.5h18V16') + R(9, 5, 6, 6, 1, SOFT),
  ruler: R(3, 8, 18, 8, 1.5) + P('M7 8v3M12 8v4.5M17 8v3'),
  triangles: P('M3 19L8.5 5h12.5l-5.5 14z') + P('M8.5 5l7 14'),

  // added with the redesign
  check: P('M4.5 12.5l5 5 10-11'),
  close: P('M6 6l12 12M18 6L6 18'),
  chevronUp: P('M6 15l6-6 6 6'),
  arrowLeft: P('M19 12H5M11 6l-6 6 6 6'),
  arrowRight: P('M5 12h14M13 6l6 6-6 6'),
  arrowUp: P('M12 19V5M6 11l6-6 6 6'),
  arrowDown: P('M12 5v14M6 13l6 6 6-6'),
  expand: P('M8 8l4-4 4 4M8 16l4 4 4-4'),
  collapse: P('M8 4l4 4 4-4M8 20l4-4 4 4'),
  drag: DOT(9, 6, 1.5) + DOT(15, 6, 1.5) + DOT(9, 12, 1.5) + DOT(15, 12, 1.5) + DOT(9, 18, 1.5) + DOT(15, 18, 1.5),
  download: P('M12 4v11M7.5 10.5L12 15l4.5-4.5') + P('M5 20h14'),
  upload: P('M12 20V9M7.5 13.5L12 9l4.5 4.5') + P('M5 4h14'),
  history: P(ARC_CCW) + P('M12 7.5V12l3 2'),
  duplicate: P('M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3') + R(9, 9, 11, 11, 2),
  rename: R(3, 7, 18, 10, 2) + P('M7 12h5M15.5 9.5v5'),
  edit: P('M15.5 4.5l4 4L9 19H5v-4z') + P('M13 7l4 4'),
  lock: R(5, 10.5, 14, 10, 2) + P('M8 10.5v-3a4 4 0 0 1 8 0v3M12 14.5v2'),
  unlock: R(5, 10.5, 14, 10, 2) + P('M8 10.5V7a4 4 0 0 1 8 0M12 14.5v2'),
  link: P('M9 8H7a4 4 0 0 0 0 8h2M15 8h2a4 4 0 0 1 0 8h-2M8 12h8'),
  settings: P('M10 6.1L10.1 3.2A9 9 0 0 1 13.9 3.2L14 6.1A6.3 6.3 0 0 1 16.1 7.3L18.7 6A9 9 0 0 1 20.6 9.2L18.1 10.8A6.3 6.3 0 0 1 18.1 13.2L20.6 14.8A9 9 0 0 1 18.7 18L16.1 16.7A6.3 6.3 0 0 1 14 17.9L13.9 20.8A9 9 0 0 1 10.1 20.8L10 17.9A6.3 6.3 0 0 1 7.9 16.7L5.3 18A9 9 0 0 1 3.4 14.8L5.9 13.2A6.3 6.3 0 0 1 5.9 10.8L3.4 9.2A9 9 0 0 1 5.3 6L7.9 7.3A6.3 6.3 0 0 1 10 6.1z') + C(12, 12, 2.75),
  keyboard: R(3, 6, 18, 12, 2) + DOT(7, 10) + DOT(10.5, 10) + DOT(14, 10) + DOT(17.5, 10) + P('M8 14h8'),
  palette: R(3, 4, 18, 16, 2) + P('M7 9l2.5 2.5L7 14M12 14h5'),
  home: P('M4 10.5L12 4l8 6.5V18a2 2 0 0 1-2 2h-3.5v-5.5h-5V20H6a2 2 0 0 1-2-2z'),
  zoomIn: GLASS + P('M8 10.5h5M10.5 8v5'),
  zoomOut: GLASS + P('M8 10.5h5'),
  grid: R(4, 4, 16, 16, 2) + P('M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16'),
  light: C(12, 12, 3.5) + P('M12 3v2M12 19v2M3 12h2M19 12h2M5.5 5.5L7 7M17 17l1.5 1.5M5.5 18.5L7 17M17 7l1.5-1.5'),
  dark: P('M20 14.5A8.5 8.5 0 1 1 9.5 4a7.5 7.5 0 0 0 10.5 10.5z'),
  play: P('M7.5 4.5v15l12-7.5z'),
  pause: R(6, 5, 4, 14, 1) + R(14, 5, 4, 14, 1),
  stop: R(5, 5, 14, 14, 2),
  bone: C(6, 18, 2.5) + C(18.5, 5.5, 1.5) + P('M8 16V12l9-5-5 9z'),
  attach: P('M16 7v9a4 4 0 0 1-8 0V6a2.5 2.5 0 0 1 5 0v9'),
  magnet: P('M4 4v8a8 8 0 0 0 16 0V4h-4.5v8a3.5 3.5 0 0 1-7 0V4z') + P('M4 8h4.5M15.5 8H20'),
  dowel: P('M3 20v-6h6.5v2h5v-2H21v6z') + R(9.5, 3.5, 5, 9, 2.5, SOFT),
  key: P('M3 18v-6h5.5L7 6.5h10L15.5 12H21v6z'),
  autoOrient: P(ARC_CW) + P('M12 8.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5L8.5 12l2.5-1z'),
  support: P('M3 20h18') + P('M5 20V5h14v6H10v9') + P('M13 11v9M16.5 11v9', DASH),
  nozzle: R(6.5, 5.5, 11, 6, 1.5) + P('M12 3.5v2M9.5 11.5l1.5 4h2l1.5-4M6 20h12'),
  colourChange: P('M7 3.5h10a2 2 0 0 1 2 2V12H5V5.5a2 2 0 0 1 2-2z', SOFT) + P('M5 12v6.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V12') + P('M3 12h18'),
  compare: P('M12 5h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-6z', TINT) + R(4, 5, 16, 14, 2) + P('M12 3v18'),
  scene: R(3.5, 13.5, 7, 7, 1.5) + C(17, 17, 3.5) + P('M12 3.5l4.5 7.5h-9z'),
  stats: R(4, 12, 4, 8, 1) + R(10, 4, 4, 16, 1) + R(16, 8, 4, 12, 1),
  symmetry: P('M12 3v18', DASH) + C(6, 12, 3, SOFT) + C(18, 12, 3, SOFT),
  mix: C(9, 12, 5) + C(15, 12, 5) + P('M12 8a5 5 0 0 1 0 8 5 5 0 0 1 0-8z', TINT),
  library: R(3.5, 4, 4, 16, 1) + R(9, 4, 4, 16, 1) + P('M14.5 6.5l3.5-1 3 13.5-3.5 1z'),
  emoji: RING + P('M8.5 14.5c1 1.5 2 2 3.5 2s2.5-.5 3.5-2') + DOT(9, 9.5) + DOT(15, 9.5),
  projection: RING + R(6.5, 7.5, 11, 9, 1, SOFT),
  wrap: RING + P('M7 8.5c3.5-1.5 6.5-1.5 10 0v7c-3.5-1.5-6.5-1.5-10 0z', SOFT),
  sheet: P('M4 7c3-2 5 2 8 0s5-2 8 0v10c-3-2-5 2-8 0s-5-2-8 0z', SOFT),
  normals: P('M3 18.5l5-6h13l-5 6z', SOFT) + P('M12 15.5v-10M9.5 8L12 5.5 14.5 8'),
  duplicates: P('M9.5 3.5l6.5 11.5H3z') + P('M14.5 8.5L21 20H8z', SOFT),

  weld: P('M4 6.5l6 5.5-6 5.5M20 6.5L14 12l6 5.5') + C(12, 12, 2, SOLID),

  // variants: named states of the work, kept with the project (Scene, 0.17.4)
  variants: R(3, 11, 10, 10, 2) + P('M6.5 11V9.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H13') + P('M10 7.5V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1.5'),
  variantAdd: R(3, 9, 12, 12, 2) + P('M7 9V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4') + P('M9 12v6M6 15h6'),

  // Select in every workspace (item 10), Box and Lasso, hiding (item 21)
  boxSelect: R(3, 3, 14, 14, 2, DASH) + P('M13 13l3 8 1.5-3.5 3.5-1.5z', SOFT),
  lasso: P('M12 3.5c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6z', DASH) + P('M7.5 14.5c-1.5 1.5-1 3.5 1 4s1.5 2.5-.5 3'),
  compareClicked: P('M12 9.5l3 5H9z', SOFT) + P('M9 14.5L5 19M15 14.5l4 4.5M12 9.5V5', DASH) + DOT(4, 20, 1.5) + DOT(20, 20, 1.5) + DOT(12, 4, 1.5),
  compareNeighbour: P('M3 16l3-5 3 5zM9 11l3 5 3-5zM15 16l3-5 3 5z', SOFT) + P('M4.5 8.5c4-3 11-3 15 0'),
  stopMaterial: R(3, 7, 7, 10, 1.5, SOFT) + R(14, 7, 7, 10, 1.5) + P('M12 4v16'),
  showOnly: R(3, 3, 18, 18, 2, DASH) + P('M6.5 12c1.3-2.5 3.3-4 5.5-4s4.2 1.5 5.5 4c-1.3 2.5-3.3 4-5.5 4s-4.2-1.5-5.5-4z') + C(12, 12, 1.5),

  // the view's inspecting tools
  angle: P('M20 19H4l11-14') + P('M11 19a7 7 0 0 0-2.7-5.5'),

} as const;

export type IconName = keyof typeof ICONS;

/** The markup inside each icon's `<svg>`, by name. */
export { ICONS };

/** Whether `name` is one of the icons. */
export const isIcon = (name: string | undefined | null): name is IconName => !!name && Object.prototype.hasOwnProperty.call(ICONS, name);

/** The icon's markup: an `<svg class="ic">` of `size` px, hidden from screen readers (the control's own name says what it is). */
export function iconSvg(name: IconName, size = 20): string {
  return `<svg class="ic" data-ic="${name}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

/** The icon as an element. */
export function icon(name: IconName, size = 20): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, size);
  return t.content.firstElementChild as SVGSVGElement;
}

/**
 * Every element under `root` with `data-icon="name"` gets that icon in front
 * of what it holds (once: an element that has its icon is left as it is).
 * `data-icon-size` gives a size other than 20.
 */
export function decorateIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-icon]')) {
    const name = el.dataset.icon;
    if (!isIcon(name)) continue;
    const first = el.firstElementChild;
    if (first?.classList.contains('ic') && first.getAttribute('data-ic') === name) continue;
    if (first?.classList.contains('ic')) first.remove();
    el.prepend(icon(name, Number(el.dataset.iconSize) || 20));
  }
}

/** The names of every icon (for the tests). */
export const ICON_NAMES = Object.keys(ICONS) as IconName[];
