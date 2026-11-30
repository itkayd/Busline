// GET /api/nearby?lat=51.5&lon=-0.12  → bus stops within 400 m, nearest first.
import { clean, json, stationName, tfl } from './_tfl.js';

interface TflStop {
  modes?: string[];
  naptanId: string; commonName: string; stopLetter?: string; indicator?: string;
  lat: number; lon: number; distance: number;
  lines?: { id: string }[];
  additionalProperties?: { key: string; value: string }[];
}

export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const lat = Number(q.get('lat')), lon = Number(q.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat - 51.5) > 1 || Math.abs(lon + 0.12) > 1.5)
    return json({ error: 'lat/lon must be in Greater London' }, 400);
  // ~100 m grid so nearby users share the edge cache
  const rlat = lat.toFixed(3), rlon = lon.toFixed(3);
  try {
    // bus/tram stops within 400 m, and train stations within 800 m (people walk further for a train)
    const [data, st] = await Promise.all([
      tfl<{ stopPoints: TflStop[] }>('/StopPoint', {
        lat: rlat, lon: rlon, stopTypes: 'NaptanPublicBusCoachTram,NaptanMetroStation', radius: '400', modes: 'bus,tram', returnLines: 'true',
      }),
      tfl<{ stopPoints: TflStop[] }>('/StopPoint', {
        lat: rlat, lon: rlon, stopTypes: 'NaptanMetroStation,NaptanRailStation', radius: '800',
        modes: 'tube,dlr,overground,elizabeth-line,national-rail', returnLines: 'true',
      }).catch(() => ({ stopPoints: [] as TflStop[] })),
    ]);
    const RAIL_MODES = new Set(['tube', 'dlr', 'overground', 'elizabeth-line', 'national-rail']);
    const stationMap = new Map<string, { ids: string[]; name: string; lat: number; lon: number; distance: number; lines: Set<string>; modes: Set<string> }>();
    for (const s of st.stopPoints) {
      const modes = (s.modes ?? []).filter((m) => RAIL_MODES.has(m));
      if (!modes.length) continue;
      const name = stationName(s.commonName);
      const e = stationMap.get(name) ?? stationMap.set(name, { ids: [], name, lat: s.lat, lon: s.lon, distance: s.distance, lines: new Set(), modes: new Set() }).get(name)!;
      e.ids.push(s.naptanId);
      e.distance = Math.min(e.distance, s.distance);
      modes.forEach((m) => e.modes.add(m));
      // train lines only (bus route ids have digits; c2c is the one train line that does)
      for (const l of s.lines ?? []) if ((!/\d/.test(l.id) || l.id === 'c2c') && l.id !== 'tram') e.lines.add(l.id);
    }
    const stations = [...stationMap.values()].sort((a, b) => a.distance - b.distance).slice(0, 4)
      .map((x) => ({ ids: x.ids.slice(0, 3), name: x.name, lat: x.lat, lon: x.lon, distance: Math.round(x.distance), lines: [...x.lines], modes: [...x.modes] }));
    const stops = data.stopPoints
      // metro stations only count when they are tram stops
      .filter((s) => !s.naptanId.startsWith('940') || (s.modes ?? []).includes('tram'))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 14)
      .map((s) => ({
        id: s.naptanId,
        name: clean(s.commonName.replace(/ Tram Stop$/, '')),
        tram: (s.modes ?? []).includes('tram'),
        letter: (s.stopLetter ?? s.indicator ?? '').replace(/^Stop\s+/i, '').replace(/^->/, '→'),
        towards: clean(s.additionalProperties?.find((p) => p.key === 'Towards')?.value),
        lat: s.lat, lon: s.lon,
        lines: (s.lines ?? []).filter((l) => (s.modes ?? []).includes('tram') || l.id !== 'tram').map((l) => l.id.toUpperCase()),
      }));
    return json({ lat: Number(rlat), lon: Number(rlon), stops, stations });
  } catch (e) {
    return json({ error: String((e as Error).message) }, 502);
  }
}
