// The app's icons: one set, drawn on a 24 grid with a 1.75 stroke and round
// ends, in the colour of the text around them. An element with
// `data-icon="name"` gets its icon put in front of what it holds by
// `decorateIcons`; code that builds its own elements uses `icon(name)`.

const P = (d: string, more = '') => `<path d="${d}"${more ? ' ' + more : ''}/>`;
const SOFT = 'fill="currentColor" fill-opacity=".35"';
const DASH = 'stroke-dasharray="3 3"';

const ICONS = {
  // the app and its workspaces
  cube: P('M12 3l8 4.5v9L12 21l-8-4.5v-9z') + P('M12 12l8-4.5M12 12v9M12 12L4 7.5'),
  pose: '<circle cx="12" cy="5" r="2"/>' + P('M12 7v7M7 10h10M12 14l-4 6M12 14l4 6'),
  repair: P('M14.5 5.5a4 4 0 0 0 4 5.5L9 20.5 5.5 17 15 7.5') + P('M14.5 5.5L18 9'),
  texture: P('M4 4h16v16H4zM4 12h16M12 4v16') + P('M4 4h8v8H4z', SOFT),
  paint: P('M14 4l6 6-9 9H5v-6z') + P('M12 6l6 6'),
  remesh: P('M4 4h16v16H4zM4 4l16 16M12 4v16M4 12h16'),
  cut: P('M4 15l8-11 8 11-8 5z') + P('M2 15h20'),
  review: P('M4 7h16M4 12h16M4 17h10') + P('M17 16l2 2 3-4'),

  // the top bar
  undo: P('M8 6L3 11l5 5') + P('M3 11h11a5 5 0 0 1 0 10h-3'),
  redo: P('M16 6l5 5-5 5') + P('M21 11H10a5 5 0 0 0 0 10h3'),
  folder: P('M3 7h6l2 2h10v10H3z'),
  export: P('M12 15V3M8 7l4-4 4 4') + P('M5 14v6h14v-6'),
  save: P('M5 4h11l3 3v13H5z') + P('M8 4v5h7V4M8 20v-6h8v6'),
  file: P('M6 3h8l4 4v14H6z') + P('M14 3v4h4'),
  theme: '<circle cx="12" cy="12" r="8"/>' + P('M12 4a8 8 0 0 1 0 16z', 'fill="currentColor"'),
  help: '<circle cx="12" cy="12" r="8"/>' + P('M9.5 9.5a2.5 2.5 0 1 1 3.500 2.300c-.700.400-1 1-1 1.700M12 16.500v.5'),
  recipe: P('M6 4h12v16H6z') + P('M9 8h6M9 12h6M9 16h3'),
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',

  // place and turn
  pick: P('M5 3l14 8-6 2-2 6z'),
  move: P('M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'),
  rotate: P('M20 12a8 8 0 1 1-2.300-5.700') + P('M20 4v5h-5'),
  resize: P('M4 12h8v8H4z') + P('M14 4h6v6M20 4l-7 7'),
  flip: P('M4 20h7V9z') + P('M20 20h-7V4', DASH) + P('M13 20h7'),
  mirror: P('M12 3v18') + P('M9 7l-5 5 5 5zM15 7l5 5-5 5z'),
  layFlat: P('M3 19h18') + P('M6 15l6-9 6 9z'),
  reset: P('M4 12a8 8 0 1 0 2.300-5.700') + P('M4 4v5h5'),

  // select
  face: P('M12 4l8 15H4z'),
  surface: P('M3 17l5-10h13l-5 10z') + P('M8 17l5-10M5.500 12h13'),
  piece: P('M12 3l8 4.5v9L12 21l-8-4.5v-9z') + P('M12 12l8-4.5M12 12v9M12 12L4 7.5'),
  material: '<circle cx="12" cy="12" r="8"/>' + P('M8.500 10a4.500 4.500 0 0 1 4-3'),
  part: P('M12 4l9 5-9 5-9-5z') + P('M3 14l9 5 9-5'),
  seam: P('M4 4h7v7H4zM13 13h7v7h-7z') + P('M11 11l2 2', 'stroke-dasharray="2 2"'),
  grow: P('M8 8h8v8H8z') + P('M12 2v3M12 19v3M2 12h3M19 12h3'),
  shrink: P('M4 4h16v16H4z') + P('M12 8v3M12 13v3M8 12h3M13 12h3'),
  invert: '<circle cx="12" cy="12" r="8"/>' + P('M12 4a8 8 0 0 1 0 16z', 'fill="currentColor"'),
  clear: P('M6 6l12 12M18 6L6 18'),
  remove: P('M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13'),
  keepOnly: P('M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4') + P('M9 9h6v6H9z'),
  merge: P('M6 4v5a6 6 0 0 0 6 6v5M18 4v5a6 6 0 0 1-6 6'),

  // inspect and view
  measure: P('M3 17L17 3l4 4L7 21z') + P('M7 13l2 2M10 10l2 2M13 7l2 2'),
  section: P('M4 6h16v12H4z') + P('M4 12h16', DASH),
  eye: P('M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z') + '<circle cx="12" cy="12" r="3"/>',
  eyeOff: P('M3 3l18 18') + P('M6.500 7.500C3.800 9.300 2 12 2 12s4 7 10 7c1.600 0 3-.400 4.300-1M10 5.200c.600-.100 1.300-.200 2-.200 6 0 10 7 10 7s-.900 1.600-2.500 3.300'),
  fit: P('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'),
  hand: P('M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'),
  perspective: P('M3 7l9-3 9 3v10l-9 3-9-3z') + P('M12 4v16'),
  textured: P('M4 4h16v16H4zM4 12h16M12 4v16') + P('M4 4h8v8H4zM12 12h8v8h-8z', SOFT),
  clay: '<circle cx="12" cy="12" r="8"/>',
  wireframe: P('M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.500l16 9M20 7.500l-16 9M12 3v18'),
  vertexColours: '<circle cx="6" cy="7" r="2" fill="currentColor"/><circle cx="18" cy="7" r="2" fill="currentColor"/><circle cx="12" cy="18" r="2" fill="currentColor"/>' + P('M8 7h8M7 9l4 7M17 9l-4 7'),
  overhang: P('M4 18c3-9 5-9 8 0s5 9 8 0') + P('M4 21h16'),
  thickness: P('M4 5v14M20 5v14') + P('M8 12h8M8 12l2.500-2.500M8 12l2.500 2.500M16 12l-2.500-2.500M16 12l-2.500 2.500'),
  sideBySide: P('M12 4v16') + P('M4 6h6v12H4z') + P('M14 6h6v12h-6z', SOFT),
  search: '<circle cx="11" cy="11" r="6"/>' + P('M16 16l5 5'),
  chevronLeft: P('M14.500 5L8 12l6.500 7'),
  chevronRight: P('M9.500 5L16 12l-6.500 7'),
  chevronDown: P('M5 9.500L12 16l7-6.500'),
  plus: P('M12 5v14M5 12h14'),
  more: '<circle cx="5" cy="12" r="1.250" fill="currentColor"/><circle cx="12" cy="12" r="1.250" fill="currentColor"/><circle cx="19" cy="12" r="1.250" fill="currentColor"/>',

  // paint
  brush: P('M20 4l-9 9') + P('M11 13l-2-2c-3 1-4 3-4 7 4 0 6-1 7-4z'),
  fill: P('M11 3l8 8-7 7-8-8z') + P('M4 10h15') + P('M20 15c1 1.500 1.500 2.500 1.500 3.500a1.500 1.500 0 0 1-3 0c0-1 .500-2 1.500-3.500z'),
  wholePart: P('M12 4l9 5-9 5-9-5z', SOFT) + P('M3 14l9 5 9-5'),
  stamp: P('M9 4h6v5l3 3v3H6v-3l3-3z') + P('M5 20h14'),
  text: P('M5 6V4h14v2M12 4v16M9 20h6'),
  image: P('M4 5h16v14H4z') + P('M4 16l5-5 4 4 3-3 4 4') + '<circle cx="15.500" cy="9" r="1.500"/>',
  eyedropper: P('M14 6l4 4') + P('M16 4l4 4-3 3-4-4z') + P('M13 9l-8 8v3h3l8-8'),
  erase: P('M14 4l6 6-9 9H6l-3-3z') + P('M8 10l6 6M4 21h16'),
  corners: P('M5 6l13-1 1 12-12 2z', DASH) + '<circle cx="5" cy="6" r="1.500" fill="currentColor"/><circle cx="18" cy="5" r="1.500" fill="currentColor"/><circle cx="19" cy="17" r="1.500" fill="currentColor"/><circle cx="7" cy="19" r="1.500" fill="currentColor"/>',
  spool: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.500"/>',
  wand: P('M5 19l9-9M14 6l1-3 1 3 3 1-3 1-1 3-1-3-3-1zM18 14l.700 2 2 .700-2 .700-.700 2-.700-2-2-.700 2-.700z'),
  photo: P('M4 7h4l1.500-2h5L16 7h4v12H4z') + '<circle cx="12" cy="13" r="3.500"/>',

  // repair, remesh, cut, print
  watertight: P('M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z'),
  quick: P('M13 3L5 14h6l-1 7 8-11h-6z'),
  hidden: P('M12 3l8 4.5v9L12 21l-8-4.5v-9z', DASH) + P('M12 9l3 1.700v3.400L12 16l-3-1.900v-3.400z'),
  gap: P('M4 4h6v16H4zM14 4h6v16h-6z') + P('M10 12h4', 'stroke-dasharray="1.500 2"'),
  loose: P('M5 5h9v9H5z') + P('M17 16h3v3h-3zM16 6h2v2h-2z'),
  hollow: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.500" stroke-dasharray="3 3"/>',
  flatten: P('M3 17h18') + P('M6 17V9l6-4 6 4v8') + P('M3 20.500h18', DASH),
  base: P('M8 14V7l4-3 4 3v7') + P('M3 14h18v5H3z'),
  holes: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="15" r="3"/>' + P('M8 9l8 6', 'stroke-dasharray="2 2"'),
  refine: P('M4 4h16v16H4zM4 12h16M12 4v16') + P('M4 8h8M4 16h8M8 4v16', 'stroke-width="1"'),
  displace: P('M3 16c2 0 2-8 5-8s3 8 5 8 2-4 4-4 2 4 4 4') + P('M3 20h18'),
  simplify: P('M12 3l9 16H3z') + P('M12 3v16', DASH),
  relief: P('M3 18h5v-6h8v6h5') + P('M8 12V7h8v5', DASH),
  bump: P('M3 17h2l2-4 2 4h2l2-4 2 4h2l2-4 2 4') + P('M3 20h18'),
  plane: P('M3 16l6-9h12l-6 9z'),
  peg: P('M4 12h6V8h4v4h6v8H4z'),
  spread: P('M9 6L3 12l6 6M15 6l6 6-6 6M3 12h7M14 12h7'),
  printer: P('M5 20h14M7 20V5h10v15') + P('M7 9h10') + P('M12 9v3l-1.500 2h3L12 12'),
  plate: P('M3 15l5-6h8l5 6z') + P('M3 15v3h18v-3'),
  layers: P('M12 4l9 4-9 4-9-4z') + P('M3 12l9 4 9-4M3 16l9 4 9-4'),
  look: '<circle cx="12" cy="12" r="8"/>' + P('M7 9c2 2 8 2 10 0M5 13c3 2 11 2 14 0M7 17c2 1 8 1 10 0'),

  // history steps and status
  opened: P('M3 7h6l2 2h10v10H3z'),
  ok: P('M5 12l5 5 9-10'),
  warn: P('M12 4l9 16H3z') + P('M12 10v5M12 17.500v.5'),
  error: '<circle cx="12" cy="12" r="8"/>' + P('M9 9l6 6M15 9l-6 6'),
  pending: '<circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>',
  inProgress: P('M14 4l6 6-9 9H5v-6z'),
  info: '<circle cx="12" cy="12" r="8"/>' + P('M12 11v5M12 7.500v.5'),
  bed: P('M3 17h18') + P('M6 17V8h12v9') + P('M9 12h6'),
  ruler: P('M3 9h18v6H3z') + P('M7 9v3M11 9v3M15 9v3M19 9v0'),
  triangles: P('M4 19l8-14 8 14z') + P('M8 12h8l-4 7z'),
} as const;

export type IconName = keyof typeof ICONS;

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
