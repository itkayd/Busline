// Recolour the generated bus data with the pale palette (issue #3), in place, without
// re-downloading anything from TfL. Stop colours are major-station colours, so they map
// one to one; each line piece is re-blended between the majors either side of it, the
// way geometry.ts does. build.ts uses the same assignPale() for future rebuilds.
// Run: npx tsx scripts/recolour.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEUTRAL, mix } from '../src/lib/colour.ts';
import { assignPale } from './lib/palette.ts';
import { BUS_NEUTRAL } from '../src/lib/busPalette.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const read = (f: string) => JSON.parse(readFileSync(join(OUT, f), 'utf8'));
const write = (f: string, v: unknown) => writeFileSync(join(OUT, f), JSON.stringify(v));
const override = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'majors.override.json'), 'utf8'));

const hubs: any[] = read('hubs.json');
const routes: any[] = read('routes.json');
const majors = hubs.filter((h) => h.major);
// consecutive majors along every route
const adjacent: [string, string][] = routes.flatMap((r) => (r.via as string[]).slice(1).map((v, i) => [r.via[i], v] as [string, string]));
const fixed: Record<string, string> = override.paleColours ?? {};
const res = assignPale(majors, adjacent, fixed);

const map = new Map<string, string>([[NEUTRAL, NEUTRAL]]);
for (const h of majors) {
  if (map.has(h.colour)) console.warn(`  two majors shared ${h.colour}`);
  map.set(h.colour, res.colours.get(h.id)!);
  h.colour = res.colours.get(h.id);
}
write('hubs.json', hubs);
const hubById = new Map(hubs.map((h) => [h.id, h]));

// stops: the colour of the nearest major (unchanged choice), or pale grey on routes with none
const stops: any[] = read('stops.json');
let fallback = 0;
for (const s of stops) { const n = map.get(s[4]); if (n) s[4] = n; else { s[4] = BUS_NEUTRAL; fallback++; } }
write('stops.json', stops);

// lines: re-blend each piece between the majors either side of the nearest hub on the route
const routeById = new Map(routes.map((r) => [r.id, r]));
const lines = read('lines.json');
const blends = new Map<string, { pts: [number, number][]; col: string[] }>();
const routeBlend = (id: string) => {
  let v = blends.get(id);
  if (v) return v;
  const path: string[] = routeById.get(id)?.path ?? [];
  const majorIdx = path.map((h, i) => (hubById.get(h)?.major ? i : -1)).filter((i) => i >= 0);
  const col = path.map((_, i) => {
    let before = -1, after = -1;
    for (const m of majorIdx) { if (m <= i) before = m; if (m >= i && after < 0) after = m; }
    const cb = before >= 0 ? hubById.get(path[before]).colour : undefined;
    const ca = after >= 0 ? hubById.get(path[after]).colour : undefined;
    if (cb && ca) return before === after ? cb : mix(cb, ca, (i - before) / (after - before));
    return cb ?? ca ?? BUS_NEUTRAL;
  });
  v = { pts: path.map((h) => [hubById.get(h)?.lon ?? 0, hubById.get(h)?.lat ?? 0]), col };
  blends.set(id, v);
  return v;
};
let pieces = 0;
for (const f of lines.features) {
  if (f.properties.m === 0) continue;
  const { pts, col } = routeBlend(f.properties.r);
  if (!pts.length) continue;
  const c = f.geometry.coordinates, [x, y] = c[Math.floor(c.length / 2)];
  let best = 0, bd = Infinity;
  pts.forEach(([px, py], i) => { const d = (px - x) ** 2 + ((py - y) / 0.62) ** 2; if (d < bd) { bd = d; best = i; } });
  f.properties.c = col[best];
  pieces++;
}
write('lines.json', lines);

console.log(`pale palette: ${majors.length} majors, ${res.pairs} route-adjacent pairs: ${res.same.length} share a colour, ${res.lookAlike.length} look alike, ${res.cvdAlike.length} look alike to colour-blind riders`);
console.log(`stops recoloured (${fallback} on routes with no major → pale grey), ${pieces} line pieces re-blended`);
