// Acceptance checks on the generated data. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME_OK, cleanName } from '../src/lib/names.ts';
import { formatModes } from '../src/lib/modes.ts';
import { MAP_BG_LIGHT, NEUTRAL, VISIONS, contrast, deltaOk, hexToRgb, rgbToOklab, simulate } from '../src/lib/colour.ts';
import { TRAM_COLOUR } from '../src/lib/data.ts';
import { MIN_SEP } from './lib/spread.ts';
import { BUS_INK, BUS_INK_DARK, BUS_PALETTE, BUS_PALETTE_DARK, busLine, busTone } from '../src/lib/busPalette.ts';
import { distM } from './lib/geo.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const hubs: any[] = JSON.parse(readFileSync(join(dir, 'hubs.json'), 'utf8'));
const routes: any[] = JSON.parse(readFileSync(join(dir, 'routes.json'), 'utf8'));
const majors = hubs.filter((h) => h.major);
const hubById = new Map(hubs.map((h) => [h.id, h]));

test('cleanName', () => {
  assert.equal(cleanName('.Russell Square'), 'Russell Square');
  assert.equal(cleanName('  St. Paul\'s   Cathedral, '), "St Paul's Cathedral");
  assert.equal(cleanName('St.Mary\'s'), "St Mary's");
  assert.equal(cleanName('Whitechapel Stn  /Royal London Hosp'), 'Whitechapel Stn / Royal London Hosp');
  assert.equal(cleanName("Queen's Park (Kilburn)"), "Queen's Park (Kilburn)");
});

test('no stop, station or terminus name starts with a non-letter/digit', () => {
  const names = [...hubs.map((h) => h.name), ...routes.flatMap((r) => [r.a, r.b])];
  const bad = names.filter((n) => !NAME_OK.test(n) || /\s{2}|\bSt\./.test(n));
  assert.deepEqual(bad, []);
});

test('interchange modes format as display names', () => {
  assert.equal(
    formatModes(['national-rail', 'dlr', 'tube', 'overground', 'elizabeth-line']),
    'Elizabeth line · Tube · Overground · DLR · National Rail',
  );
});

test('every major station on a route is on its line', () => {
  for (const r of routes) for (const v of r.via) assert.ok(r.path.includes(v) && hubById.get(v)?.major, `${r.id} via ${v}`);
});

test('no two major markers overlap at Fit on a 390 px phone', () => {
  let worst = Infinity, pair = '';
  for (let i = 0; i < majors.length; i++)
    for (let j = i + 1; j < majors.length; j++) {
      const d = Math.hypot(majors[i].x - majors[j].x, majors[i].y - majors[j].y);
      if (d < worst) { worst = d; pair = `${majors[i].name} / ${majors[j].name}`; }
    }
  assert.ok(worst >= MIN_SEP - 0.2, `closest majors ${pair}: ${worst.toFixed(1)} < ${MIN_SEP.toFixed(1)}`);
});

// ---------------------------------------------------------------- pale bus palette (issue #3)
const lineColours: string[] = [...new Set<string>(JSON.parse(readFileSync(join(dir, 'lines.json'), 'utf8')).features
  .filter((f: any) => f.properties.m === 1).map((f: any) => f.properties.c))];
const stopColours: string[] = [...new Set<string>(JSON.parse(readFileSync(join(dir, 'stops.json'), 'utf8')).map((s: any[]) => s[4]))];
const adjacentMajors = [...new Set(routes.flatMap((r) => (r.via as string[]).slice(1).map((v, i) => [r.via[i], v].sort().join('|'))))]
  .filter((p) => { const [a, b] = p.split('|'); return a !== b; });

test('every major station uses the pale bus palette', () => {
  for (const m of majors) assert.ok(BUS_PALETTE.includes(m.colour), `${m.name} ${m.colour}`);
  for (const c of stopColours) assert.ok(BUS_PALETTE.includes(c), `stop colour ${c}`);
});

test('majors next to each other along a route never look alike (same colour, or ΔE < 3.5)', () => {
  const bad = adjacentMajors.filter((p) => { const [a, b] = p.split('|'); return deltaOk(hubById.get(a).colour, hubById.get(b).colour) < 0.035; });
  assert.deepEqual(bad, []);
});

test('colour-blind riders: route-adjacent majors that look alike stay rare', () => {
  // pale colours differ mostly by hue, which colour-blind riders lose; the route number
  // on every badge carries the meaning. Guard against it getting worse (40 of 348 today).
  const alike = adjacentMajors.filter((p) => {
    const [a, b] = p.split('|');
    return Math.min(...VISIONS.map((v) => deltaOk(simulate(hubById.get(a).colour, v), simulate(hubById.get(b).colour, v)))) < 0.02;
  });
  assert.ok(alike.length <= adjacentMajors.length * 0.13, `${alike.length} of ${adjacentMajors.length}`);
});

test('dark route numbers are readable on every bus colour, light and dark (WCAG AA 4.5:1)', () => {
  for (const c of [...new Set([...BUS_PALETTE, ...lineColours, ...stopColours])]) {
    assert.ok(contrast(c, BUS_INK) >= 4.5, `${c} light`);
    assert.ok(contrast(busTone(c, true), BUS_INK_DARK) >= 4.5, `${c} dark → ${busTone(c, true)}`);
  }
  for (const c of [NEUTRAL, TRAM_COLOUR, '#C9362A', '#1F62D3']) assert.ok(contrast(c, '#FFFFFF') >= 4.5, `${c} white text`);
});

test('no bus colour looks like a tube, train or tram colour (OKLab ΔE ≥ 5)', async () => {
  const { RAIL } = await import('../src/lib/lines.ts');
  const rail = [...Object.values(RAIL).map((m) => [m.name, m.colour]), ['tram', TRAM_COLOUR]];
  const bad: string[] = [];
  for (const c of new Set([...BUS_PALETTE, ...lineColours]))
    for (const dark of [false, true]) for (const shown of [busTone(c, dark), busLine(c, dark)])
      for (const [n, rc] of rail) if (deltaOk(shown, rc) < 0.05) bad.push(`${c} (${dark ? 'dark' : 'light'} ${shown}) ~ ${n} ${rc}`);
  assert.deepEqual(bad, []);
});

test('every train, tram and Overground badge is readable (WCAG AA 4.5:1)', async () => {
  const { RAIL } = await import('../src/lib/lines.ts');
  const bad = Object.values(RAIL).filter((m) => contrast(m.colour, m.ink) < 4.5).map((m) => `${m.id} ${m.colour}/${m.ink} ${contrast(m.colour, m.ink).toFixed(2)}`);
  assert.deepEqual(bad, []);
});

test('the planner network has trains and trams, with sane running times', () => {
  const net = JSON.parse(readFileSync(join(dir, 'network.json'), 'utf8'));
  const modes = new Set(net.patterns.map((p: any) => p.m).filter(Boolean));
  for (const m of ['tube', 'dlr', 'overground', 'elizabeth-line', 'tram', 'national-rail']) assert.ok(modes.has(m), `no ${m}`);
  for (const p of net.patterns) for (let i = 1; i < p.t.length; i++) assert.ok(p.m ? p.t[i] > p.t[i - 1] : p.t[i] >= p.t[i - 1], `${p.r} ${p.d} times go backwards at ${i}`);
});

test('every National Rail / Overground / Elizabeth line station has a National Rail code (for live platforms)', async () => {
  const { CRS } = await import('../api/_crs.ts');
  const net = JSON.parse(readFileSync(join(dir, 'network.json'), 'utf8'));
  const missing = new Set<string>();
  for (const p of net.patterns) if (p.m === 'national-rail') for (const s of p.s) { const id = net.stops.id[s]; if (id.startsWith('910G') && !CRS[id]) missing.add(`${id} ${net.stops.name[s]}`); }
  assert.deepEqual([...missing], []);
});
