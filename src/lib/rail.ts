// Trains and trams for the map and station pages: public/data/rail.json (scripts/track.ts).
import type { StationRef } from '../store/store';

export interface RailData {
  /** line id → encoded polylines, one per hop between stations */
  lines: Record<string, string[]>;
  stations: StationRef[];
}
let loading: Promise<RailData> | null = null;
export const loadRailData = (): Promise<RailData> =>
  (loading ??= fetch('/data/rail.json')
    .then((r) => { if (!r.ok) throw new Error(`rail map ${r.status}`); return r.json(); })
    .then((d: { lines: Record<string, string[]>; stations: [string, number, number, string[], string[], string[]][] }) => ({
      lines: d.lines,
      stations: d.stations.map(([name, lat, lon, ids, lines, modes]) => ({ name, lat, lon, ids, lines, modes })),
    }))
    .catch((e) => { loading = null; throw e; }));

/** Stations within `m` metres of a point, nearest first, with their distance. */
export function stationsNear(all: StationRef[], p: { lat: number; lon: number }, m: number): StationRef[] {
  const K = Math.PI / 180;
  return all
    .map((s) => ({ ...s, distance: Math.round(Math.hypot((s.lon - p.lon) * K * Math.cos(p.lat * K), (s.lat - p.lat) * K) * 6371000) }))
    .filter((s) => s.distance <= m)
    .sort((a, b) => a.distance - b.distance);
}
