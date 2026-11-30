// GET /api/arrivals?ids=490007670N,490007670S  → live predictions, soonest first.
import { clean, json, stationName, tfl } from './_tfl.js';
import { cached } from './_cache.js';
import { TFL_DEP_LINES, nationalRail, tflDepartures, type RailDeparture } from './_rail.js';

interface TflArrival {
  naptanId: string; lineId: string; lineName: string; direction: string;
  destinationName: string; towards: string; timeToStation: number; vehicleId: string; expectedArrival: string;
  platformName?: string; destinationNaptanId?: string; modeName?: string;
}
/** "Northbound - Platform 3" → keep; "Platform Unknown" / "null" → none; "14A" → "Platform 14A". */
function platform(p?: string): string | null {
  if (!p || /unknown|^null$|^\s*$/i.test(p)) return null;
  return /platform/i.test(p) ? p.trim() : `Platform ${p.trim()}`;
}

const ID = /^[0-9A-Z]{6,16}$/i;

const LINE = /^[a-z-]{2,30}$/;

export async function GET(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const ids = (q.get('ids') ?? '').split(',').filter((s) => ID.test(s)).slice(0, 14);
  if (!ids.length) return json({ error: 'ids required' }, 400);
  // train lines asked for at rail stations (910G…): Overground/Elizabeth via TfL departures,
  // National Rail via the live departure boards
  const lines = (q.get('lines') ?? '').split(',').filter((s) => LINE.test(s)).slice(0, 8);
  const railIds = ids.filter((id) => id.startsWith('910G')).slice(0, 4);
  const depJobs: Promise<RailDeparture[]>[] = [];
  for (const id of railIds) {
    for (const l of lines) if (TFL_DEP_LINES.has(l)) depJobs.push(tflDepartures(id, l));
    if (lines.some((l) => !TFL_DEP_LINES.has(l))) depJobs.push(nationalRail(id));
  }
  const arrP = Promise.allSettled(ids.map((id) => cached(`arr:${id}`, 15_000, () => tfl<TflArrival[]>(`/StopPoint/${id}/Arrivals`))));
  const depResults = await Promise.allSettled(depJobs);
  // a station with several codes (Paddington: 910GPADTON, 910GPADTLL) lists the same train for each
  const seen = new Set<string>();
  const deps = depResults.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((d) => { const k = `${d.line}|${d.dest}|${d.sched ?? d.at}`; if (seen.has(k)) return false; seen.add(k); return true; });
  // lines the departures feed covers replace TfL's plain predictions at every rail code asked for
  // (that feed repeats each Elizabeth line train many times under a station's second code)
  const coveredLines = new Set(deps.map((d) => d.line));
  const results = await arrP;
  const arrivals = results
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .map((a) => ({
      stop: a.naptanId,
      line: a.modeName === 'bus' ? a.lineName.toUpperCase() : a.lineId === 'tram' ? 'TRAM' : a.lineId,
      mode: a.modeName,
      platform: a.modeName === 'bus' ? null : platform(a.platformName),
      destId: a.destinationNaptanId ?? null,
      dir: a.direction,
      dest: a.modeName === 'bus' ? clean(a.destinationName) : stationName(a.destinationName ?? ''),
      eta: a.timeToStation,
      at: a.expectedArrival,
      vehicle: a.vehicleId,
    }))
    .filter((a) => !(a.stop.startsWith('910G') && coveredLines.has(a.line)))
    .concat(deps as never[])
    .sort((a, b) => a.eta - b.eta);
  const failed = results.filter((r) => r.status === 'rejected').length + depResults.filter((r) => r.status === 'rejected').length;
  return json({ generatedAt: new Date().toISOString(), failed, arrivals });
}
