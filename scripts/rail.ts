// Trains and trams for the journey planner: Tube, DLR, Overground, Elizabeth line,
// London Trams and the National Rail lines that serve London.
//
// Stop sequences come from TfL (/Line/{id}/Route/Sequence/{dir}). Running times and
// frequencies come from TfL timetables where TfL publishes them (Tube, DLR, Trams);
// elsewhere they're estimated from track distance and a typical service pattern.
import { existsSync, readFileSync } from 'node:fs';
import { cachePath } from './lib/http.ts';

export type RailMode = 'tube' | 'dlr' | 'overground' | 'elizabeth-line' | 'tram' | 'national-rail';
/** TfL line id → mode. National Rail: only operators with frequent London services. */
export const RAIL_LINES: [string, RailMode][] = [
  ...['bakerloo', 'central', 'circle', 'district', 'hammersmith-city', 'jubilee', 'metropolitan', 'northern', 'piccadilly', 'victoria', 'waterloo-city'].map((id) => [id, 'tube'] as [string, RailMode]),
  ['dlr', 'dlr'],
  ...['liberty', 'lioness', 'mildmay', 'suffragette', 'weaver', 'windrush'].map((id) => [id, 'overground'] as [string, RailMode]),
  ['elizabeth', 'elizabeth-line'],
  ['tram', 'tram'],
  ...['c2c', 'chiltern-railways', 'greater-anglia', 'great-northern', 'great-western-railway', 'southeastern', 'southern', 'south-western-railway', 'thameslink', 'gatwick-express', 'heathrow-express'].map((id) => [id, 'national-rail'] as [string, RailMode]),
];
/** Lines with published TfL timetables (others answer 404). */
export const HAS_TIMETABLE = new Set<RailMode>(['tube', 'dlr', 'tram']);
export const seqPath = (id: string, dir: string) => `/Line/${id}/Route/Sequence/${dir}`;
export const ttPath = (id: string, from: string) => `/Line/${id}/Timetable/${from}`;

/** Roughly Greater London plus the commuter edge (inside the M25 and a bit). */
const BOX = { s: 51.25, n: 51.72, w: -0.56, e: 0.34 };
const inBox = (p: { lat: number; lon: number }) => p.lat >= BOX.s && p.lat <= BOX.n && p.lon >= BOX.w && p.lon <= BOX.e;

const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
};
/** Track is ~20% longer than the straight line; speed (m/s along track) and dwell (s), fitted to Tube timetables. */
const MOTION: Record<RailMode, { v: number; dwell: number }> = {
  tube: { v: 13, dwell: 30 }, dlr: { v: 10.5, dwell: 25 }, overground: { v: 12.5, dwell: 35 },
  'elizabeth-line': { v: 19, dwell: 45 }, 'national-rail': { v: 16, dwell: 60 }, tram: { v: 7.8, dwell: 25 },
};
/** Typical minutes between services: weekday / Saturday / Sunday × night, early, am peak, day, pm peak, evening. */
const TYPICAL: Partial<Record<RailMode, number[]>> = {
  overground: [0, 15, 8, 10, 8, 12, 0, 15, 10, 10, 10, 12, 0, 20, 15, 12, 12, 15],
  'elizabeth-line': [0, 10, 5, 5, 5, 8, 0, 10, 6, 6, 6, 8, 0, 15, 8, 8, 8, 10],
  'national-rail': [0, 30, 15, 15, 15, 20, 0, 30, 20, 20, 20, 30, 0, 30, 30, 30, 30, 30],
  tram: [0, 15, 10, 10, 10, 15, 0, 15, 10, 10, 10, 15, 0, 20, 15, 12, 12, 15],
  tube: [0, 8, 3, 4, 3, 6, 0, 8, 4, 5, 5, 6, 0, 10, 6, 6, 6, 8],
  dlr: [0, 10, 5, 6, 5, 8, 0, 10, 6, 6, 6, 8, 0, 12, 8, 8, 8, 10],
};

export const stationName = (n: string) => n
  .replace(/-Underground$/i, '')
  .replace(/ (Underground|DLR|Rail|Overground|Elizabeth line) Station$/i, '')
  .replace(/\bSt\. /g, 'St ')
  .replace(/ LL$/, '')
  .replace(/ Tram Stop$/i, '')
  .replace(/ \((?:London|Elizabeth line|Dist&Picc lines?|H&C Line|Circle Line|Bakerloo|Central|Jubilee|Northern|Victoria)[^)]*\)$/i, '')
  .trim();

const read = (path: string) => { const f = cachePath(path); if (!existsSync(f)) return null; try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

export interface RailPattern { r: string; m: RailMode; d: string; to: string; n: 0; s: number[]; t: number[]; h: number; w: number[]; src: 'tt' | 'est' }
type AddStop = (row: [string, string, string, number, number]) => number;

export function buildRail(addStop: AddStop, frequencies: (tt: any) => number[] | null): { patterns: RailPattern[]; report: string[] } {
  const patterns: RailPattern[] = [];
  const report: string[] = [];
  for (const [id, mode] of RAIL_LINES) {
    const seen = new Set<string>();
    let n = 0, timed = 0;
    for (const dir of ['outbound', 'inbound']) {
      const seq = read(seqPath(id, dir));
      if (!seq) continue;
      // big interchanges are listed under a HUB id; match on the station's own id too
      const byId = new Map<string, any>();
      for (const x of seq.stations ?? []) byId.set(x.id, x);
      for (const sps of seq.stopPointSequences ?? []) for (const x of sps.stopPoint ?? []) byId.set(x.id, x);
      for (const r of seq.orderedLineRoutes ?? []) {
        let st = (r.naptanIds as string[]).map((x) => { const v = byId.get(x); return v && { ...v, id: x }; }).filter(Boolean);
        if (mode === 'national-rail') st = st.filter(inBox);
        if (st.length < 2) continue;
        const key = st.map((x: any) => x.id).join('>');
        if (seen.has(key)) continue;
        seen.add(key);
        const s = st.map((x: any) => addStop([x.id, stationName(x.name), '', x.lat, x.lon]));
        // estimate first, then pin to timetable minutes where TfL has them
        const { v, dwell } = MOTION[mode];
        const est = [0];
        for (let i = 1; i < st.length; i++) est.push(est[i - 1] + (metres(st[i - 1], st[i]) * 1.2) / v + dwell);
        let t = est, freq: number[] | null = null, src: 'tt' | 'est' = 'est';
        if (HAS_TIMETABLE.has(mode)) {
          const tt = read(ttPath(id, st[0].id));
          const sets: any[] = tt?.timetable?.routes?.flatMap((x: any) => x.stationIntervals ?? []) ?? [];
          // the interval set that covers most of this route's stations
          let bestSet: Map<string, number> | null = null, bestHits = 0;
          for (const set of sets) {
            const m = new Map<string, number>((set.intervals ?? []).map((iv: any) => [iv.stopId, Number(iv.timeToArrival) * 60]));
            const hits = st.filter((x: any) => m.has(x.id)).length;
            if (hits > bestHits) { bestHits = hits; bestSet = m; }
          }
          if (bestSet && bestHits >= Math.max(2, (st.length - 1) * 0.6)) {
            t = pin(est, st.map((x: any, i: number) => (i === 0 ? 0 : bestSet!.get(x.id))));
            src = 'tt';
            timed++;
          }
          freq = frequencies(tt);
        }
        const w = freq && freq.some((x) => x > 0) ? freq : (TYPICAL[mode] ?? TYPICAL.overground!).map((m) => m * 60);
        const day = w.slice(0, 6).filter((x) => x > 0);
        patterns.push({ r: id === 'tram' ? 'TRAM' : id, m: mode, d: dir, to: stationName(st[st.length - 1].name), n: 0, s, t: t.map(Math.round), h: day.length ? Math.min(...day) : 600, w, src });
        n++;
      }
    }
    report.push(`${id}: ${n} patterns${HAS_TIMETABLE.has(mode) ? `, ${timed} timed from TfL timetables` : ' (estimated times)'}`);
  }
  return { patterns, report };
}

/** Use known values (seconds from the first stop), stretch the estimate in between. */
function pin(est: number[], known: (number | undefined)[]): number[] {
  const anchors: [number, number][] = known.map((v, i) => [i, v] as [number, number | undefined]).filter(([, v]) => v !== undefined) as [number, number][];
  if (!anchors.length || anchors[0][0] !== 0) anchors.unshift([0, 0]);
  const t = est.slice();
  for (let a = 0; a < anchors.length; a++) {
    const [i0, v0] = anchors[a];
    const [i1, v1] = anchors[a + 1] ?? [est.length - 1, v0 + (est[est.length - 1] - est[i0])];
    const span = est[i1] - est[i0] || 1;
    for (let i = i0; i <= i1; i++) t[i] = v0 + ((est[i] - est[i0]) / span) * Math.max(0, v1 - v0);
  }
  for (let i = 1; i < t.length; i++) if (t[i] <= t[i - 1]) t[i] = t[i - 1] + 30;
  return t;
}
