// Real track shapes for train and tram legs (public/data/track.json, built by
// scripts/track.ts from OpenStreetMap). Hops without a shape stay straight.
import { decode } from './polyline';

type Pt = [number, number]; // lon, lat
let table: Record<string, string> | null = null;
let loading: Promise<void> | null = null;

/** Fetch the track shapes once; never rejects (the map just draws straight lines). */
export const loadTrack = (): Promise<void> =>
  (loading ??= fetch('/data/track.json')
    .then((r) => (r.ok ? r.json() : {}))
    .then((t) => { table = t; })
    .catch(() => { loading = null; }));

/** The path through stations `ids` (positions `pts`), along the track where we know it. */
export function railPath(ids: string[], pts: Pt[]): Pt[] {
  if (!table || ids.length < 2) return pts;
  const out: Pt[] = [];
  for (let i = 1; i < ids.length; i++) {
    const a = ids[i - 1], b = ids[i];
    const enc = a < b ? table[`${a}|${b}`] : table[`${b}|${a}`];
    if (!enc) { out.push(pts[i - 1], pts[i]); continue; }
    const seg = decode(enc);
    out.push(...(a < b ? seg : seg.reverse()));
  }
  return out;
}
