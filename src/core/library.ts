// The library of saved projects, apart from where it is kept (the page keeps
// it in IndexedDB, the desktop app as a folder of plain files): what is known
// of each project to list it, search and tags, and the history of its saves.
// After Gus Gus Goose's library. Pure.
//
// A project in the library is a folder: meta.json (below), project.mpaint
// (its latest save), thumb.png, and history/<when>/project.mpaint for the
// saves before it. Saving over a project keeps the save before it in its
// history, up to HISTORY_LIMIT of them. Autosave saves the work open every so
// often: over its own last autosave (so history holds what was saved by hand,
// and the autosave before it), and into a project of its own while the work
// was never saved by hand; at most AUTOSAVE_LIMIT of those are kept.

/** A save of a project as the library lists it. */
export interface ProjectVersion {
  /** when it was saved, ms; it also names its folder */
  at: number;
  /** saved by autosave, not by hand */
  auto: boolean;
  triangles: number;
  colours: string[];
  /** bytes of its project file */
  size: number;
}

export interface ProjectMeta {
  version: 1;
  id: string;
  name: string;
  description: string;
  tags: string[];
  /** the model file the work started from */
  sourceName: string;
  created: number;
  updated: number;
  /** the latest save is an autosave */
  auto: boolean;
  /** the person saved it by hand at least once (else it is only an autosave of work never saved) */
  named: boolean;
  triangles: number;
  /** the palette, '#rrggbb' */
  colours: string[];
  watertight: boolean;
  pieces: number;
  /** bytes of its project file */
  size: number;
  /** the files in its folder */
  files: string[];
  /** earlier saves, oldest first */
  history: ProjectVersion[];
  /** the project it was saved from with Save as */
  origin?: { id: string; name: string };
}

/** Earlier saves kept for each project. */
export const HISTORY_LIMIT = 20;
/** Projects kept that only autosave made. */
export const AUTOSAVE_LIMIT = 20;
export const PROJECT_FILE = 'project.mpaint';
export const THUMB_FILE = 'thumb.png';
export const META_FILE = 'meta.json';
/** Where an earlier save's project file is kept, inside the project's folder. */
export const historyPath = (at: number) => `history/${at}/${PROJECT_FILE}`;

/**
 * A project saved over: whether its latest save is kept in its history (not
 * when an autosave replaces an autosave), the history after, and the folders
 * of saves dropped past the limit.
 */
export function pushVersion(prev: ProjectMeta, nextAuto: boolean, limit = HISTORY_LIMIT): { keep: boolean; history: ProjectVersion[]; dropped: string[] } {
  const keep = prev.files.includes(PROJECT_FILE) && !(prev.auto && nextAuto);
  const history = prev.history.slice();
  if (keep) history.push({ at: prev.updated, auto: prev.auto, triangles: prev.triangles, colours: prev.colours.slice(), size: prev.size });
  const dropped = history.splice(0, Math.max(0, history.length - limit)).map((v) => `history/${v.at}`);
  return { keep, history, dropped };
}

/** The projects only autosave made, past the newest `limit`: to remove. The one open (`keep`) is never among them. */
export function staleAutosaves(list: ProjectMeta[], keep: string | null, limit = AUTOSAVE_LIMIT): ProjectMeta[] {
  return list.filter((m) => !m.named && m.id !== keep).sort((a, b) => b.updated - a.updated).slice(limit);
}

/** Tags typed as "dragon, red" → ['dragon', 'red'], without repeats (ignoring case). */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const t of text.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t.slice(0, 40));
  }
  return out;
}

/** Whether a project matches a search: every word somewhere in its name, description, tags or model file. */
export function matches(m: ProjectMeta, query: string): boolean {
  const hay = [m.name, m.description, m.tags.join(' '), m.sourceName].join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** A new project id: the time first, so folders sort by age, then a random tail. Letters, digits and '-' only. */
export function newId(now = Date.now(), random: () => number = Math.random): string {
  let tail = '';
  for (let i = 0; i < 8; i++) tail += Math.floor(random() * 16).toString(16);
  return `${now.toString(36)}-${tail}`;
}

/** Whether a meta read back from storage is one this app wrote (a damaged or foreign one is left out of the list). */
export function validMeta(v: unknown): v is ProjectMeta {
  const m = v as ProjectMeta;
  return !!m && typeof m === 'object' && typeof m.id === 'string' && /^[A-Za-z0-9-]+$/.test(m.id) && typeof m.name === 'string'
    && Array.isArray(m.files) && Array.isArray(m.history) && Array.isArray(m.tags) && typeof m.updated === 'number';
}
