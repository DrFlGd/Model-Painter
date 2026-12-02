// Makes public/filament-catalogue.json, the "All filaments" list, from
// SpoolmanDB (https://github.com/Donkie/SpoolmanDB, MIT, Copyright (c) 2024
// Donkie): every brand's filaments in 1.75 mm, one entry per brand, material,
// name and colour (the spool sizes left out), packed small.
//
//   node scripts/refresh-filaments.mjs [path to a SpoolmanDB checkout]
//
// Without a path it clones the repository (git must be installed) into a
// temporary folder first. The file is read by src/core/filaments.ts
// (readCatalogue); its credit is in public/NOTICE.txt.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'https://github.com/Donkie/SpoolmanDB';
let dir = process.argv[2];
let temp = null;
if (!dir) {
  temp = mkdtempSync(join(tmpdir(), 'spoolmandb-'));
  dir = join(temp, 'SpoolmanDB');
  execFileSync('git', ['clone', '--depth', '1', SOURCE, dir], { stdio: 'inherit' });
}
let commit = '', date = '';
try {
  commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim();
  date = execFileSync('git', ['-C', dir, 'log', '-1', '--format=%cs']).toString().trim();
} catch { /* not a checkout: no commit noted */ }

/** flags: what the colour looks like (src/core/filaments.ts FLAGS) */
const FLAG = { matte: 1, glossy: 2, translucent: 4, glow: 8, marble: 16, sparkle: 32, multi: 64 };
const brands = [], materials = [];
const indexOf = (list, v) => { let i = list.indexOf(v); if (i < 0) { i = list.length; list.push(v); } return i; };
const seen = new Set();
const items = [];
const files = readdirSync(join(dir, 'filaments')).filter((f) => f.endsWith('.json')).sort();
for (const file of files) {
  const data = JSON.parse(readFileSync(join(dir, 'filaments', file), 'utf8'));
  const brand = String(data.manufacturer ?? '').trim();
  if (!brand) continue;
  for (const f of data.filaments ?? []) {
    if (Array.isArray(f.diameters) && f.diameters.length && !f.diameters.some((d) => Math.abs(d - 1.75) < 0.01)) continue;
    const material = String(f.material ?? 'Other').trim() || 'Other';
    for (const c of f.colors ?? []) {
      const hexes = (c.hexes ?? (c.hex ? [c.hex] : [])).map((x) => String(x).replace(/^#/, '').toUpperCase()).filter((x) => /^[0-9A-F]{6}$/.test(x));
      if (!hexes.length) continue;
      const name = String(f.name ?? '{color_name}').replace('{color_name}', c.name ?? '').replace(/\s+/g, ' ').trim();
      const finish = c.finish ?? f.finish;
      const pattern = c.pattern ?? f.pattern;
      let flags = 0;
      if (finish === 'matte') flags |= FLAG.matte;
      if (finish === 'glossy') flags |= FLAG.glossy;
      if (c.translucent ?? f.translucent) flags |= FLAG.translucent;
      if (c.glow ?? f.glow) flags |= FLAG.glow;
      if (pattern === 'marble') flags |= FLAG.marble;
      if (pattern === 'sparkle') flags |= FLAG.sparkle;
      if (hexes.length > 1) flags |= FLAG.multi;
      const key = `${brand}|${material}|${name}|${hexes.join(',')}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const item = [indexOf(brands, brand), indexOf(materials, material), name, hexes[0]];
      if (flags || hexes.length > 1) item.push(flags);
      if (hexes.length > 1) item.push(hexes.slice(1).join(','));
      items.push(item);
    }
  }
}
const out = { source: 'SpoolmanDB', url: SOURCE, licence: 'MIT, Copyright (c) 2024 Donkie', commit, date, brands, materials, items };
const path = new URL('../public/filament-catalogue.json', import.meta.url);
writeFileSync(path, JSON.stringify(out));
console.log(`${items.length} filaments from ${brands.length} brands in ${materials.length} materials: ${readFileSync(path).length} bytes`);
if (temp) rmSync(temp, { recursive: true, force: true });
