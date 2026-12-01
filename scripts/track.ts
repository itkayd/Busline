// Real track shapes for train and tram legs on the map.
//   public/data/track.json  { "<stopA>|<stopB>": encoded polyline }, one entry per pair of
//                           consecutive stations on any train/tram pattern (A < B; reverse
//                           it for the other direction). Hops we can't match stay out, and
//                           the app draws those as straight lines.
//
// Sources, both OpenStreetMap (© OpenStreetMap contributors, ODbL):
//   1. oobrien/vis tfl_lines.json: TfL lines cut into station-to-station pieces, keyed by
//      NaPTAN id (Tube, DLR, Overground, Elizabeth line, Trams). Best for TfL lines.
//   2. OpenFreeMap z14 vector tiles: every railway, for National Rail and anything (1) misses.
//
// Run after network.ts:  npx tsx scripts/track.ts
// Behind a proxy (this sandbox) set NODE_USE_ENV_PROXY=1.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Pbf from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { CACHE_DIR } from './lib/http.ts';
import { encode } from '../src/lib/polyline.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'public', 'data');
const CACHE = join(CACHE_DIR, 'track');
const LINES_URL = 'https://raw.githubusercontent.com/oobrien/vis/master/tubecreature/data/tfl_lines.json';
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const Z = 14;

type Pt = [number, number]; // lon, lat
/** Which track a mode can use: the Tube runs on main-line track in places, trains never use Tube tunnels. */
type Family = 'tube' | 'rail' | 'dlr' | 'tram';
const FAMILIES: Family[] = ['tube', 'rail', 'dlr', 'tram'];
const familyOf = (mode: string): Family => (mode === 'tram' || mode === 'dlr' || mode === 'tube' ? mode : 'rail');
/** oobrien line names → our line group (the six Overground lines are one group there). */
const GROUP: Record<string, string> = {
  Bakerloo: 'bakerloo', Central: 'central', Circle: 'circle', District: 'district', 'Hammersmith & City': 'hammersmith-city',
  Jubilee: 'jubilee', Metropolitan: 'metropolitan', Northern: 'northern', Piccadilly: 'piccadilly', Victoria: 'victoria',
  'Waterloo & City': 'waterloo-city', DLR: 'dlr', Tramlink: 'TRAM', 'Elizabeth line': 'elizabeth',
  'London Overground': 'overground', 'East London': 'overground', 'Thameslink 6tph line': 'thameslink',
};
const groupOf = (line: string, mode: string) => (mode === 'overground' ? 'overground' : line);

// ---------------------------------------------------------------- geometry helpers
const K = Math.PI / 180;
const metres = (a: Pt, b: Pt) => {
  const x = (b[0] - a[0]) * K * Math.cos(((a[1] + b[1]) / 2) * K), y = (b[1] - a[1]) * K;
  return Math.hypot(x, y) * 6371000;
};
const pathLength = (p: Pt[]) => p.reduce((s, q, i) => (i ? s + metres(p[i - 1], q) : 0), 0);

function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
    let worst = -1, wd = 0;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > wd) { wd = d; worst = i; }
    }
    if (wd > tol) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** A path is believable if it starts and ends at the stations and isn't much longer than the straight line. */
const plausible = (path: Pt[], a: Pt, b: Pt) => {
  const len = pathLength(path), straight = metres(a, b);
  return path.length >= 2 && metres(path[0], a) <= END_M && metres(path[path.length - 1], b) <= END_M && len >= straight * 0.5 && len <= straight * 1.6 + 500;
};
const END_M = 300;

// ---------------------------------------------------------------- downloads (cached)
async function get(url: string, file: string): Promise<Buffer> {
  const f = join(CACHE, file);
  if (existsSync(f)) return readFileSync(f);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'busline-london-data/0.1' } });
      if (res.status === 404 || res.status === 204) { writeFileSync(f, ''); return Buffer.alloc(0); }
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, buf);
      return buf;
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

// ---------------------------------------------------------------- a routable track graph
class Graph {
  xy: Pt[] = [];
  adj: { to: number; m: number; via: Pt[] }[][] = [];
  private cells = new Map<string, number[]>();
  private coarse = new Map<string, number[]>();
  constructor(private snapM: number) {}
  private cell(p: Pt, size: number) { return [Math.floor(p[0] / (size * 1.6e-5)), Math.floor(p[1] / (size * 0.9e-5))]; }
  /** The node at p, merging with one already within snapM. */
  node(p: Pt): number {
    const [cx, cy] = this.cell(p, this.snapM);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const n of this.cells.get(`${cx + dx},${cy + dy}`) ?? []) if (metres(this.xy[n], p) <= this.snapM) return n;
    const n = this.xy.length;
    this.xy.push(p);
    this.adj.push([]);
    const k = `${cx},${cy}`;
    (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(n);
    const c = this.cell(p, 100).join(',');
    (this.coarse.get(c) ?? this.coarse.set(c, []).get(c)!).push(n);
    return n;
  }
  edge(a: number, b: number, via: Pt[] = []) {
    if (a === b) return;
    const m = pathLength([this.xy[a], ...via, this.xy[b]]);
    this.adj[a].push({ to: b, m, via });
    this.adj[b].push({ to: a, m, via: via.slice().reverse() });
  }
  /** Add a polyline, with a node every ≤ stepM metres so stations can find it. */
  line(pts: Pt[], stepM = 120) {
    let prev = this.node(pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(metres(a, b) / stepM));
      for (let k = 1; k <= n; k++) {
        const t = k / n, cur = this.node([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        this.edge(prev, cur);
        prev = cur;
      }
    }
  }
  near(p: Pt, r: number): [number, number][] {
    const [cx, cy] = this.cell(p, 100), span = Math.ceil(r / 100), out: [number, number][] = [];
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++)
      for (const n of this.coarse.get(`${cx + dx},${cy + dy}`) ?? []) { const d = metres(this.xy[n], p); if (d <= r) out.push([n, d]); }
    return out;
  }
  /** Shortest track path between any node near a and any node near b. */
  route(a: Pt, b: Pt, r: number): Pt[] | null {
    const from = this.near(a, r), to = new Map(this.near(b, r).map(([n, d]) => [n, d]));
    if (!from.length || !to.size) return null;
    const limit = metres(a, b) * 1.6 + 500;
    const dist = new Map<number, number>(), prev = new Map<number, { n: number; via: Pt[] }>();
    const heap = new Heap();
    // getting on and off the track away from the station costs double, so the nearest track wins
    for (const [n, d] of from) { dist.set(n, d * 2); heap.push(n, d * 2 + metres(this.xy[n], b)); }
    let best = -1, bestCost = Infinity;
    while (heap.size) {
      const [n, f] = heap.pop();
      if (f >= bestCost || f > limit * 2 + 2 * r) break;
      const g = dist.get(n)!;
      if (f - metres(this.xy[n], b) > g + 1e-6) continue; // stale entry
      const off = to.get(n);
      if (off !== undefined && g + off * 2 < bestCost) { bestCost = g + off * 2; best = n; }
      for (const e of this.adj[n]) {
        const ng = g + e.m;
        if (ng < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, ng); prev.set(e.to, { n, via: e.via }); heap.push(e.to, ng + metres(this.xy[e.to], b)); }
      }
    }
    if (best < 0) return null;
    const out: Pt[] = [this.xy[best]];
    for (let n = best; prev.has(n);) { const p = prev.get(n)!; out.push(...p.via.slice().reverse(), this.xy[p.n]); n = p.n; }
    return out.reverse();
  }
}

class Heap {
  private n: number[] = []; private k: number[] = [];
  get size() { return this.n.length; }
  push(n: number, k: number) {
    let i = this.n.length; this.n.push(n); this.k.push(k);
    while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.n[i] = this.n[p]; this.k[i] = this.k[p]; i = p; }
    this.n[i] = n; this.k[i] = k;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.n[0], this.k[0]];
    const n = this.n.pop()!, k = this.k.pop()!;
    if (this.n.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= this.n.length) break;
        if (c + 1 < this.n.length && this.k[c + 1] < this.k[c]) c++;
        if (this.k[c] >= k) break;
        this.n[i] = this.n[c]; this.k[i] = this.k[c]; i = c;
      }
      this.n[i] = n; this.k[i] = k;
    }
    return top;
  }
}

// ---------------------------------------------------------------- source 1: TfL lines by station
interface Seg { a: string; b: string; group: string; pts: Pt[] }
async function tflSegments(): Promise<Seg[]> {
  const fc = JSON.parse((await get(LINES_URL, 'tfl_lines.json')).toString('utf8'));
  const out: Seg[] = [];
  for (const f of fc.features ?? []) {
    if (f.geometry?.type !== 'LineString') continue;
    const pts = (f.geometry.coordinates as number[][]).map((c) => [c[0], c[1]] as Pt);
    for (const l of f.properties?.lines ?? []) {
      const group = GROUP[l.name];
      if (!group || !l.start_sid || !l.end_sid || l.opened > new Date().getFullYear()) continue;
      out.push({ a: l.start_sid, b: l.end_sid, group, pts: pts.slice() });
    }
  }
  return out;
}

// ---------------------------------------------------------------- source 2: OpenFreeMap tiles
const tileOf = ([lon, lat]: Pt): [number, number] => {
  const n = 2 ** Z, r = lat * K;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};
const lonLat = (x: number, y: number, tx: number, ty: number, extent: number): Pt => {
  const n = 2 ** Z, X = (tx + x / extent) / n, Y = (ty + y / extent) / n;
  return [X * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) / K];
};

/** Clip a polyline (tile units) to the tile square exactly, so neighbouring tiles meet. */
function clip(line: { x: number; y: number }[], e: number): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    let { x: x0, y: y0 } = line[i - 1], { x: x1, y: y1 } = line[i];
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    let ok = true;
    for (const [p, q] of [[-dx, x0], [dx, e - x0], [-dy, y0], [dy, e - y0]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    const a = { x: x0 + dx * t0, y: y0 + dy * t0 }, b = { x: x0 + dx * t1, y: y0 + dy * t1 };
    if (!cur.length) cur.push(a);
    cur.push(b);
    if (t1 < 1) { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

const KEEP: Record<string, Family[]> = { rail: ['rail', 'tube'], subway: ['tube'], light_rail: ['dlr'], tram: ['tram'] };

async function tileGraphs(tiles: Set<string>): Promise<Record<Family, Graph>> {
  const tj = JSON.parse((await get(TILEJSON, 'tilejson.json')).toString('utf8'));
  const tmpl: string = tj.tiles[0];
  const g = Object.fromEntries(FAMILIES.map((f) => [f, new Graph(3)])) as Record<Family, Graph>;
  let done = 0;
  const list = [...tiles];
  const worker = async () => {
    for (let k; (k = list.pop());) {
      const [tx, ty] = k.split('/').map(Number);
      let buf = await get(tmpl.replace('{z}', String(Z)).replace('{x}', String(tx)).replace('{y}', String(ty)), `z${Z}/${tx}/${ty}.pbf`);
      if (++done % 100 === 0) console.log(`  tiles ${done}/${tiles.size}`);
      if (!buf.length) continue;
      if (buf[0] === 0x1f) buf = gunzipSync(buf);
      const L = new VectorTile(new Pbf(buf)).layers.transportation;
      if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i), p = f.properties;
        const fams = (p.class === 'rail' || p.class === 'transit') ? KEEP[String(p.subclass)] : undefined;
        if (!fams || /^(yard|siding|spur)$/.test(String(p.service ?? ''))) continue;
        for (const part of f.loadGeometry()) for (const piece of clip(part, L.extent)) {
          const pts = piece.map((q) => lonLat(q.x, q.y, tx, ty, L.extent));
          for (const fam of fams) g[fam].line(pts);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return g;
}

// ---------------------------------------------------------------- main
async function main() {
  mkdirSync(CACHE, { recursive: true });
  const net = JSON.parse(readFileSync(join(OUT, 'network.json'), 'utf8'));
  const st = net.stops;
  const at = (i: number): Pt => [st.lon[i], st.lat[i]];

  // every hop between consecutive stations, both directions as one, with the lines that use it
  interface Hop { key: string; a: number; b: number; fams: Set<Family>; groups: Set<string> }
  const hops = new Map<string, Hop>();
  for (const p of net.patterns) {
    if (!p.m) continue;
    for (let i = 1; i < p.s.length; i++) {
      let a = p.s[i - 1], b = p.s[i];
      if (st.id[a] > st.id[b]) [a, b] = [b, a];
      const key = `${st.id[a]}|${st.id[b]}`;
      const h = hops.get(key) ?? hops.set(key, { key, a, b, fams: new Set(), groups: new Set() }).get(key)!;
      h.fams.add(familyOf(p.m));
      h.groups.add(groupOf(p.r, p.m));
    }
  }
  const out: Record<string, string> = {};
  const save = (key: string, path: Pt[]) => { out[key] = encode(simplify(path, 0.00003)); };
  const count: Record<string, number> = { tfl: 0, tiles: 0, straight: 0 };
  /** The shortest believable path among the candidates. */
  const pick = (paths: (Pt[] | null)[], A: Pt, B: Pt) =>
    paths.filter((p): p is Pt[] => !!p && plausible(p, A, B)).sort((x, y) => pathLength(x) - pathLength(y))[0];

  // 1. TfL lines: for each line, a graph whose nodes are its stations
  const segs = await tflSegments();
  const sg = new Map<string, { G: Graph; ids: Map<string, number> }>();
  const byId = new Map<string, Pt>(st.id.map((x: string, i: number) => [x, at(i)]));
  for (const s of segs) {
    const { G, ids } = sg.get(s.group) ?? sg.set(s.group, { G: new Graph(1), ids: new Map() }).get(s.group)!;
    // some pieces are drawn end to start: turn them round using our station positions
    const A = byId.get(s.a), B = byId.get(s.b), p0 = s.pts[0], p1 = s.pts[s.pts.length - 1];
    if (A && B ? metres(p0, B) + metres(p1, A) < metres(p0, A) + metres(p1, B) : A ? metres(p1, A) < metres(p0, A) : B ? metres(p0, B) < metres(p1, B) : false) s.pts.reverse();
    const na = ids.get(s.a) ?? (ids.set(s.a, G.node(s.pts[0])), ids.get(s.a)!);
    const nb = ids.get(s.b) ?? (ids.set(s.b, G.node(s.pts[s.pts.length - 1])), ids.get(s.b)!);
    G.edge(na, nb, s.pts.slice(1, -1));
  }
  const left: Hop[] = [];
  for (const h of hops.values()) {
    const A = at(h.a), B = at(h.b);
    const path = pick([...h.groups].flatMap((g) => {
      const line = sg.get(g);
      if (!line) return [];
      const { G, ids } = line, na = ids.get(st.id[h.a]), nb = ids.get(st.id[h.b]);
      // same NaPTAN ids, or else the station nodes nearest each stop
      return [na !== undefined && nb !== undefined ? G.route(G.xy[na], G.xy[nb], 1) : null, G.route(A, B, 250)];
    }), A, B);
    if (path) { save(h.key, path); count.tfl++; } else left.push(h);
  }

  // 2. everything else from the OpenFreeMap rail network
  const tiles = new Set<string>();
  for (const h of left) {
    const A = at(h.a), B = at(h.b), n = Math.ceil(metres(A, B) / 400) + 1;
    for (let k = 0; k <= n; k++) {
      const [x, y] = tileOf([A[0] + ((B[0] - A[0]) * k) / n, A[1] + ((B[1] - A[1]) * k) / n]);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) tiles.add(`${x + dx}/${y + dy}`);
    }
  }
  console.log(`track: ${count.tfl} hops from TfL lines; ${left.length} left, fetching ${tiles.size} map tiles`);
  const tg = left.length ? await tileGraphs(tiles) : null;
  for (const h of left) {
    const A = at(h.a), B = at(h.b);
    const path = pick([...h.fams].map((f) => tg![f].route(A, B, END_M)), A, B);
    if (path) { save(h.key, path); count.tiles++; } else { count.straight++; console.log(`  straight: ${st.name[h.a]} – ${st.name[h.b]}`); }
  }

  writeFileSync(join(OUT, 'track.json'), JSON.stringify(out));
  const kb = Math.round(JSON.stringify(out).length / 1024);
  console.log(`track: ${hops.size} hops — ${count.tfl} TfL lines, ${count.tiles} rail map, ${count.straight} left straight (${kb} KB)`);
  writeRailMap(net, out);
}

/**
 * public/data/rail.json: trains and trams for the live map (issue #9).
 *   lines:    { <line id>: [encoded polyline, ...] }   one per hop, on the real track where known
 *   stations: [[name, lat, lon, ids[], lines[], modes[]], ...]   stops grouped by name within 300 m
 */
function writeRailMap(net: any, track: Record<string, string>) {
  const st = net.stops;
  const at = (i: number): Pt => [st.lon[i], st.lat[i]];
  const lines: Record<string, Set<string>> = {};
  const hopPath = new Map<string, string>();
  interface Station { name: string; lat: number; lon: number; n: number; ids: Set<string>; lines: Set<string>; modes: Set<string> }
  const stations: Station[] = [];
  const byName = new Map<string, Station[]>();
  const station = (i: number) => {
    const name = st.name[i] as string, p = at(i);
    let s = (byName.get(name) ?? []).find((x) => metres([x.lon, x.lat], p) < 300);
    if (!s) {
      s = { name, lat: 0, lon: 0, n: 0, ids: new Set(), lines: new Set(), modes: new Set() };
      stations.push(s);
      (byName.get(name) ?? byName.set(name, []).get(name)!).push(s);
    }
    if (!s.ids.has(st.id[i])) { s.lat = (s.lat * s.n + p[1]) / (s.n + 1); s.lon = (s.lon * s.n + p[0]) / (s.n + 1); s.n++; }
    s.ids.add(st.id[i]);
    return s;
  };
  for (const p of net.patterns) {
    if (!p.m) continue;
    const set = lines[p.r] ?? (lines[p.r] = new Set());
    p.s.forEach((i: number) => { const s = station(i); s.lines.add(p.r); s.modes.add(p.m); });
    for (let k = 1; k < p.s.length; k++) {
      let a = p.s[k - 1], b = p.s[k];
      if (st.id[a] > st.id[b]) [a, b] = [b, a];
      const key = `${st.id[a]}|${st.id[b]}`;
      if (!hopPath.has(key)) hopPath.set(key, track[key] ?? encode([at(a), at(b)]));
      set.add(key);
    }
  }
  const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
  const json = JSON.stringify({
    lines: Object.fromEntries(Object.entries(lines).map(([id, keys]) => [id, [...keys].map((k) => hopPath.get(k)!)])),
    stations: stations.map((s) => [s.name, r5(s.lat), r5(s.lon), [...s.ids], [...s.lines], [...s.modes]]),
  });
  writeFileSync(join(OUT, 'rail.json'), json);
  console.log(`rail map: ${Object.keys(lines).length} lines, ${stations.length} stations (${Math.round(json.length / 1024)} KB)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
