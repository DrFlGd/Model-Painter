// The colour mixes Prepare texture chooses from: Bambu Studio's measured
// CMYKW recipes, built in, or a set loaded from a file (Bambu Studio's
// standard_color_recipes.json, or a P3C catalogue with calibrated colours),
// kept in the app's storage so it is set up once.

import { builtInRecipes, parseRecipes, type RecipeSet } from '../core/mixing/recipes.ts';
import { desktop, pickFile, readFile } from './desktop.ts';
import { h } from './prepare-image.ts';

const KEY = 'model-workshop-mix-recipes';
let current: RecipeSet | null = null;
let loaded = false;

/** The recipe set in use: the one loaded last, or the built-in one. */
export function mixRecipes(): RecipeSet {
  if (current) return current;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) { current = JSON.parse(saved) as RecipeSet; loaded = true; }
  } catch { current = null; }
  if (!current?.recipes?.length) { current = builtInRecipes(); loaded = false; }
  return current;
}

/** True when the set in use was loaded from a file (not the built-in one). */
export const recipesLoaded = () => { mixRecipes(); return loaded; };

/** Reads a recipe file's text and keeps it as the set in use. */
export function useRecipes(text: string, name: string): RecipeSet {
  const set = parseRecipes(text, name);
  current = set;
  loaded = true;
  try { localStorage.setItem(KEY, JSON.stringify(set)); } catch { /* kept for this session only */ }
  return set;
}

/** Back to the built-in recipes. */
export function useBuiltInRecipes(): RecipeSet {
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  current = builtInRecipes();
  loaded = false;
  return current;
}

/** Asks for a recipe file and keeps it; null when none was picked. Throws when it isn't one. */
export async function pickRecipes(): Promise<RecipeSet | null> {
  if (desktop) {
    const path = await pickFile('Colour mixing recipes', [{ name: 'Recipes', extensions: ['json'] }]);
    if (!path) return null;
    return useRecipes(new TextDecoder().decode(await readFile(path)), `Recipes from ${path.split(/[\\/]/).pop()}`);
  }
  const input = h('input', { type: 'file', accept: '.json,application/json', id: 'mix-recipes-file', class: 'hidden' });
  document.body.append(input);
  try {
    const file = await new Promise<File | null>((resolve) => {
      input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
      input.addEventListener('cancel', () => resolve(null), { once: true });
      input.click();
    });
    return file ? useRecipes(await file.text(), `Recipes from ${file.name}`) : null;
  } finally { input.remove(); }
}
