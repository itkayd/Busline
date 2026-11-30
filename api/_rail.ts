// Departures with platforms for trains TfL's plain arrivals feed doesn't cover well:
//   • Overground and Elizabeth line: TfL /StopPoint/{id}/ArrivalDepartures (platform,
//     scheduled and expected time, on time / delayed / cancelled), hours ahead.
//   • National Rail: the National Rail live departure boards (Darwin, via the Rail Data
//     Marketplace). Needs a free key in NR_API_KEY; without one these are skipped.
import { stationName, tfl } from './_tfl.js';
import { cached } from './_cache.js';
import { CRS } from './_crs.js';

export interface RailDeparture {
  stop: string; line: string; mode: string; dir: string; dest: string; destId: string | null;
  eta: number; at: string; vehicle: string; platform: string | null;
  /** scheduled departure (ISO) and status: "On time", "Delayed", "Cancelled", or the expected "21:27" */
  sched: string | null; status: string | null;
  /** stations the train calls at after this one (National Rail), to match your journey */
  calls?: string[];
}

export const TFL_DEP_LINES = new Set(['liberty', 'lioness', 'mildmay', 'suffragette', 'weaver', 'windrush', 'elizabeth']);

const platform = (p?: string | null): string | null => {
  if (!p || /unknown|^null$|^\s*$/i.test(p)) return null;
  return /platform/i.test(p) ? p.trim() : `Platform ${p.trim()}`;
};

interface TflDep {
  platformName?: string; destinationNaptanId?: string; destinationName?: string; naptanId: string;
  scheduledTimeOfDeparture?: string; estimatedTimeOfDeparture?: string; departureStatus?: string;
}
const TFL_STATUS: Record<string, string> = { OnTime: 'On time', Delayed: 'Delayed', Cancelled: 'Cancelled', NotStoppingAtStation: 'Not stopping' };

/** One TfL line at one station (TfL leaves the line out of each departure, so ask per line). */
export async function tflDepartures(stop: string, line: string): Promise<RailDeparture[]> {
  const list = await cached(`dep:${stop}:${line}`, 30_000, () => tfl<TflDep[]>(`/StopPoint/${stop}/ArrivalDepartures`, { lineIds: line }));
  const now = Date.now();
  return list
    .filter((d) => d.estimatedTimeOfDeparture || d.scheduledTimeOfDeparture)
    .map((d) => {
      const at = d.estimatedTimeOfDeparture ?? d.scheduledTimeOfDeparture!;
      return {
        stop: d.naptanId, line, mode: line === 'elizabeth' ? 'elizabeth-line' : 'overground', dir: '',
        dest: stationName(d.destinationName ?? ''), destId: d.destinationNaptanId ?? null,
        eta: Math.round((Date.parse(at) - now) / 1000), at, vehicle: '',
        platform: platform(d.platformName), sched: d.scheduledTimeOfDeparture ?? null,
        status: TFL_STATUS[d.departureStatus ?? ''] ?? null,
      };
    })
    .filter((d) => d.eta > -60)
    .sort((a, b) => a.eta - b.eta)
    .slice(0, 30);
}

// ---------------------------------------------------------------- National Rail
/** Darwin operator codes → our line ids. */
const TOC: Record<string, string> = {
  SN: 'southern', TL: 'thameslink', SE: 'southeastern', SW: 'south-western-railway', CC: 'c2c', CH: 'chiltern-railways',
  LE: 'greater-anglia', GN: 'great-northern', GW: 'great-western-railway', GX: 'gatwick-express', HX: 'heathrow-express',
  LO: 'overground', XR: 'elizabeth',
};
const LDB_URL = process.env.NR_LDB_URL ?? 'https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120/GetDepBoardWithDetails';
export const hasNationalRail = () => Boolean(process.env.NR_API_KEY);
export const crsOf = (naptan: string) => CRS[naptan];

interface LdbLoc { locationName: string; crs: string }
interface LdbService {
  std?: string; etd?: string; platform?: string; operatorCode?: string; serviceID?: string; isCancelled?: boolean;
  destination?: LdbLoc[]; subsequentCallingPoints?: { callingPoint?: LdbLoc[] }[];
}

/** "20:51" (London time, today or just after midnight) → ISO. */
function londonIso(hhmm: string): string | null {
  const m = /^(\d\d):(\d\d)$/.exec(hhmm);
  if (!m) return null;
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' }).formatToParts(now).map((p) => [p.type, p.value]));
  const offsetH = Number((parts.timeZoneName ?? 'GMT').replace('GMT', '') || 0);
  const nowMin = Number(parts.hour) * 60 + Number(parts.minute);
  let diff = Number(m[1]) * 60 + Number(m[2]) - nowMin;
  if (diff < -720) diff += 1440; // past midnight
  if (diff > 720) diff -= 1440;
  void offsetH;
  return new Date(now.getTime() + diff * 60_000 - now.getSeconds() * 1000).toISOString();
}

/** National Rail departures at a station (all operators), with platforms and calling points. */
export async function nationalRail(stop: string): Promise<RailDeparture[]> {
  const crs = CRS[stop], key = process.env.NR_API_KEY;
  if (!crs || !key) return [];
  const board = await cached(`ldb:${crs}`, 30_000, async () => {
    const res = await fetch(`${LDB_URL}/${crs}?numRows=20&timeWindow=120`, { headers: { 'x-apikey': key, 'User-Agent': 'busline-london/0.3' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw Object.assign(new Error(`National Rail ${res.status}`), { status: res.status });
    return res.json() as Promise<{ trainServices?: LdbService[] }>;
  });
  const now = Date.now();
  const out: RailDeparture[] = [];
  for (const s of board.trainServices ?? []) {
    const line = TOC[s.operatorCode ?? ''];
    if (!line || line === 'overground' || line === 'elizabeth') continue; // TfL covers these
    const sched = s.std ? londonIso(s.std) : null;
    const etd = s.etd ?? '';
    const expected = /^\d\d:\d\d$/.test(etd) ? londonIso(etd) : sched;
    if (!expected) continue;
    const status = s.isCancelled || /cancel/i.test(etd) ? 'Cancelled' : /on time/i.test(etd) ? 'On time' : /^\d\d:\d\d$/.test(etd) ? `Expected ${etd}` : /delay/i.test(etd) ? 'Delayed' : null;
    out.push({
      stop, line, mode: 'national-rail', dir: '',
      dest: s.destination?.map((d) => d.locationName).join(' & ') ?? '', destId: null,
      eta: Math.round((Date.parse(expected) - now) / 1000), at: expected, vehicle: s.serviceID ?? '',
      platform: platform(s.platform), sched, status,
      calls: (s.subsequentCallingPoints?.[0]?.callingPoint ?? []).map((c) => c.locationName),
    });
  }
  return out.filter((d) => d.eta > -60).sort((a, b) => a.eta - b.eta);
}
