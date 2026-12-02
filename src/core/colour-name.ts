// Vendored from DrFlGd/Print-Factory (MIT, see src/vendor/LICENSE-print-factory), adapted to this repo's imports.
// Added here: `filamentName`, a palette colour's name as the app shows it and writes it into a 3MF.
/** A plain name for a colour, for screen readers and tooltips: "dark blue", "light grey". */
import type { RGB } from './colour.ts';

const HUES: [number, string][] = [
  [15, 'red'],
  [40, 'orange'],
  [65, 'yellow'],
  [160, 'green'],
  [195, 'teal'],
  [255, 'blue'],
  [290, 'purple'],
  [335, 'pink'],
  [360, 'red'],
];

export function colourName([r, g, b]: RGB): string {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < 0.15 || d < 0.08) {
    if (l < 0.12) return 'black';
    if (l > 0.93) return 'white';
    return l < 0.35 ? 'dark grey' : l > 0.7 ? 'light grey' : 'grey';
  }
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  let hue = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  hue = (hue * 60 + 360) % 360;
  let name = HUES.find(([top]) => hue < top)?.[1] ?? 'red';
  // Dark oranges and yellows read as brown, pale ones as cream or beige.
  if ((name === 'orange' || name === 'yellow') && l < 0.4) name = 'brown';
  else if ((name === 'orange' || name === 'yellow') && l > 0.82 && s < 0.7) name = 'cream';
  const shade = name === 'brown' || name === 'cream' ? '' : l < 0.3 ? 'dark ' : l > 0.75 ? 'light ' : '';
  return shade + name;
}

/** A palette colour's name: the one given it, else its colour in words ("Dark blue"). */
export function filamentName(colour: RGB, given?: string): string {
  const name = given?.trim();
  if (name) return name;
  const auto = colourName(colour);
  return auto[0].toUpperCase() + auto.slice(1);
}
