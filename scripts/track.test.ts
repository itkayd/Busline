// Checks on the real-track shapes for train and tram legs. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from '../src/lib/polyline.ts';
import { loadTrack, railPath } from '../src/lib/track.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const net = JSON.parse(readFileSync(join(dir, 'network.json'), 'utf8'));
const track: Record<string, string> = JSON.parse(readFileSync(join(dir, 'track.json'), 'utf8'));
const st = net.stops;
const idx = new Map<string, number>(st.id.map((x: string, i: number) => [x, i]));
const K = Math.PI / 180;
const m = (a: number[], b: number[]) => Math.hypot((b[0] - a[0]) * K * Math.cos(((a[1] + b[1]) / 2) * K), (b[1] - a[1]) * K) * 6371000;

test('polyline round trip', () => {
  const pts: [number, number][] = [[-0.12345, 51.50123], [-0.12, 51.5], [0.00001, 51.49999], [-0.56, 51.72]];
  assert.deepEqual(decode(encode(pts)), pts);
  assert.deepEqual(decode(''), []);
});

test('almost every train and tram hop has a track shape', () => {
  const hops = new Set<string>();
  for (const p of net.patterns) if (p.m) for (let i = 1; i < p.s.length; i++) {
    const a = st.id[p.s[i - 1]], b = st.id[p.s[i]];
    hops.add(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  const have = [...hops].filter((h) => track[h]).length;
  assert.ok(have / hops.size >= 0.97, `only ${have} of ${hops.size} hops have a shape`);
});

test('every shape runs between its two stations without a big detour', () => {
  for (const [k, v] of Object.entries(track)) {
    const [a, b] = k.split('|').map((x) => idx.get(x));
    assert.ok(a !== undefined && b !== undefined, `${k}: unknown station`);
    const A = [st.lon[a], st.lat[a]], B = [st.lon[b], st.lat[b]], p = decode(v);
    assert.ok(p.length >= 2, `${k}: empty`);
    assert.ok(m(p[0], A) <= 300 && m(p[p.length - 1], B) <= 300, `${st.name[a]} – ${st.name[b]}: ends too far from the stations`);
    let len = 0;
    for (let i = 1; i < p.length; i++) len += m(p[i - 1], p[i]);
    assert.ok(len >= m(A, B) * 0.5 && len <= m(A, B) * 1.6 + 500, `${st.name[a]} – ${st.name[b]}: ${Math.round(len)} m of track for ${Math.round(m(A, B))} m`);
  }
});

test('railPath follows the track both ways and falls back to straight lines', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(track))) as typeof fetch;
  try { await loadTrack(); } finally { globalThis.fetch = real; }
  const [key] = Object.entries(track).sort((x, y) => y[1].length - x[1].length)[0];
  const [a, b] = key.split('|'), ia = idx.get(a)!, ib = idx.get(b)!;
  const A: [number, number] = [st.lon[ia], st.lat[ia]], B: [number, number] = [st.lon[ib], st.lat[ib]];
  const fwd = railPath([a, b], [A, B]), back = railPath([b, a], [B, A]);
  assert.ok(fwd.length > 2);
  assert.deepEqual(back, fwd.slice().reverse());
  assert.deepEqual(railPath(['nowhere', 'else'], [A, B]), [A, B]);
});

test('rail map: every train and tram line, in its official colour, with stations that know their ids', async () => {
  const { railMeta } = await import('../src/lib/lines.ts');
  const rail = JSON.parse(readFileSync(join(dir, 'rail.json'), 'utf8'));
  const lines = new Set(net.patterns.filter((p: any) => p.m).map((p: any) => p.r));
  for (const id of lines) {
    assert.ok(rail.lines[id]?.length, `${id} missing from the rail map`);
    if (id !== 'TRAM') assert.ok(railMeta(id), `${id} has no official colour`);
  }
  assert.ok(rail.stations.length > 500, `only ${rail.stations.length} stations`);
  for (const [name, lat, lon, ids, ls] of rail.stations) {
    assert.ok(name && ids.length && ls.length, `${name}: incomplete`);
    assert.ok(lat > 51 && lat < 52 && lon > -1 && lon < 1, `${name}: odd position`);
  }
});
