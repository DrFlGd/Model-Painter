// The page's settings as they stand, for a project: every input with an id
// in the panels given (a box's text or number, a tick, a choice from a list)
// and the choice in each group of radio buttons, by its name. As Gus Gus
// Goose keeps a build's settings; a setting added later is kept with no more
// work, and one a project does not have keeps its value.

export type InputValues = Record<string, string | boolean>;

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const SKIPPED = new Set(['file', 'button', 'submit', 'reset', 'image', 'color', 'search']);

function fields(roots: Element[], skip: Set<string>): Field[] {
  const out: Field[] = [];
  for (const root of roots) {
    for (const el of root.querySelectorAll<Field>('input, select, textarea')) {
      if (el instanceof HTMLInputElement && SKIPPED.has(el.type)) continue;
      if (el.id && skip.has(el.id)) continue;
      out.push(el);
    }
  }
  return out;
}

/** Each input by id, and each radio group's choice as `name=<group>`. */
export function readInputs(roots: Element[], skip: Set<string> = new Set()): InputValues {
  const out: InputValues = {};
  for (const el of fields(roots, skip)) {
    if (el instanceof HTMLInputElement && el.type === 'radio') { if (el.checked && el.name) out[`name=${el.name}`] = el.value; }
    else if (!el.id) continue;
    else if (el instanceof HTMLInputElement && el.type === 'checkbox') out[el.id] = el.checked;
    else out[el.id] = el.value;
  }
  return out;
}

/**
 * Settings a project saved under an older form, and what each is now:
 * Refine mesh's "Smooth" (0 to 1) became the tick "Round off curved
 * surfaces", ticked for any amount over 0.
 */
const OLDER: Record<string, (v: string | boolean) => [string, string | boolean]> = {
  'relief-d-smooth': (v) => ['relief-d-round', Number(v) > 0],
};

/** `values` with settings under older names given as they are now (a setting saved as it is now wins). */
export function upgradeInputs(values: InputValues): InputValues {
  const out: InputValues = { ...values };
  for (const [old, now] of Object.entries(OLDER)) {
    if (!(old in values)) continue;
    const [id, v] = now(values[old]);
    if (!(id in values)) out[id] = v;
    delete out[old];
  }
  return out;
}

/** Puts values read by `readInputs` back (older ones as they are now); inputs it does not name keep theirs. No events are sent. */
export function writeInputs(roots: Element[], given: InputValues, skip: Set<string> = new Set()): void {
  const values = upgradeInputs(given);
  for (const el of fields(roots, skip)) {
    if (el instanceof HTMLInputElement && el.type === 'radio') {
      const v = values[`name=${el.name}`];
      if (typeof v === 'string') el.checked = el.value === v;
      continue;
    }
    if (!el.id || !(el.id in values)) continue;
    const v = values[el.id];
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = !!v;
    else if (typeof v === 'string') {
      if (el instanceof HTMLSelectElement && ![...el.options].some((o) => o.value === v)) continue;
      el.value = v;
    }
  }
}
