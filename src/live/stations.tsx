// Trains on the home screen:
//   • StationsNearby: stations within 800 m with live departures, platforms and status
//     (Tube, DLR, Overground, Elizabeth line; National Rail when the live boards are set up)
//   • LineStatusStrip: Tube, DLR, Overground and Elizabeth line status at a glance
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, TrainFront, TrainFrontTunnel } from 'lucide-react';
import { RAIL, railMeta, type LineMeta } from '../lib/lines';
import { useArrivals, type Arrival, type NearbyStation } from './api';
import { LiveIcon } from './NearbySheet';
import { issueKind, useIssues } from './plans';
import { Header } from './screens';
import { loadRailData, stationsNear } from '../lib/rail';
import { useStore, type StationRef } from '../store/store';

const fmt = (s: number) => (s < 60 ? 'Due' : `${Math.floor(s / 60)}`);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
/** Lines whose departures (and platforms) come from TfL's departures feed or National Rail. */
const needsLines = (lines: string[]) => lines.filter((l) => { const m = railMeta(l)?.mode; return m === 'overground' || m === 'elizabeth-line' || m === 'national-rail'; });

/** "Northbound - Platform 3" → "Northbound" and "Plat. 3". */
const bound = (p: string | null) => (p ? /^(\w+bound)/i.exec(p)?.[1] ?? '' : '');
const platShort = (p: string) => `Plat. ${p.replace(/^.*Platform\s*/i, '')}`;

interface Row { line: LineMeta; platform: string | null; dest: string; etas: number[]; status: string | null; sched: string | null; /** shown greyed: cancelled or not stopping here */ grey?: string }

function rowsFor(st: StationRef, arrivals: Arrival[], trams = false): Row[] {
  const ids = new Set(st.ids);
  const groups = new Map<string, Row>();
  for (const a of arrivals) {
    if (!ids.has(a.stop)) continue;
    const line = railMeta(a.line);
    if (!line || (line.mode === 'tram' && !trams)) continue;
    // never hide a train people can see on the board: show it greyed, with why
    if (a.status === 'Cancelled' || a.status === 'Not stopping') {
      groups.set(`x|${a.line}|${a.dest}|${a.sched ?? a.at}`, { line, platform: a.platform ?? null, dest: a.dest, etas: [a.eta], status: a.status, sched: a.sched ?? null, grey: a.status === 'Cancelled' ? 'Cancelled' : 'Doesn’t stop here' });
      continue;
    }
    // one row per line + destination (+ platform); platforms borrowed within the group
    const k = `${a.line}|${a.dest}|${a.platform ?? ''}`;
    const g = groups.get(k) ?? groups.set(k, { line, platform: a.platform ?? null, dest: a.dest, etas: [], status: a.status ?? null, sched: a.sched ?? null }).get(k)!;
    if (g.etas.length < 3) g.etas.push(a.eta);
  }
  return [...groups.values()].sort((a, b) => a.etas[0] - b.etas[0]);
}

/** Live departures for some stations (with the per-line feeds they need for platforms). */
export function useStationArrivals(list: StationRef[]) {
  const ids = list.flatMap((s) => s.ids).slice(0, 12);
  const lines = useMemo(() => [...new Set(needsLines(list.flatMap((s) => s.lines)))].slice(0, 8), [list]);
  return useArrivals(ids, ids.length > 0, lines).arrivals;
}

/** A station and its next departures. Tap the name for the full board.
 *  `board`: the full departure board (station screen). */
export function StationCard({ st, arrivals, board = false }: { st: StationRef; arrivals: Arrival[] | null; board?: boolean }) {
  const [more, setMore] = useState(false);
  const openStation = useStore((x) => x.openStation);
  // trams show on Nearby as their own cards; at a station (or a tram stop) they're on its board
  const trams = board || st.lines.every((l) => railMeta(l)?.mode === 'tram');
  const rows = rowsFor(st, arrivals ?? [], trams);
  const lines = st.lines.map((l) => railMeta(l)).filter((x): x is LineMeta => !!x && (trams || x.mode !== 'tram'));
  const nrOnly = lines.length > 0 && lines.every((l) => l.mode === 'national-rail');
  const Icon = st.modes.includes('tube') ? TrainFrontTunnel : TrainFront;
  const shown = board ? rows.slice(0, 16) : more ? rows.slice(0, 10) : rows.slice(0, 4);
  const walk = st.distance !== undefined ? <small>{Math.max(1, Math.round(st.distance / 80))} min walk<span className="dot" aria-hidden="true" />{st.distance} m</small> : <small>{lines.map((l) => l.name).join(', ')}</small>;
  return (
    <article className="stcard">
      {board ? null : (
        <button className="st-head" onClick={() => openStation({ ids: st.ids, name: st.name, lat: st.lat, lon: st.lon, lines: st.lines, modes: st.modes, distance: st.distance })} aria-label={`${st.name}: departure board`}>
          <span className="st-ico"><Icon size={19} aria-hidden="true" /></span>
          <span className="st-name"><b>{st.name}</b>{walk}</span>
          <ChevronRight size={18} className="st-go" aria-hidden="true" />
        </button>
      )}
      <div className="st-lines" aria-label="Lines">
        {lines.map((l) => <span key={l.id} className="cbadge rail" style={{ background: l.colour, color: l.ink }}>{l.short}</span>)}
      </div>
      {shown.map((r, k) => (
        <div key={k} className={`st-row${r.grey ? ' grey' : ''}`}>
          <span className="st-rail" style={{ background: r.line.colour }} aria-hidden="true" />
          <span className="st-text">
            <b>{r.dest || r.line.name}</b>
            <small>{r.line.short}{bound(r.platform) ? <><span className="dot" aria-hidden="true" />{bound(r.platform)}</> : ''}{r.sched ? <><span className="dot" aria-hidden="true" />{hhmm(r.sched)}</> : ''}{r.grey ? <>{'\u00a0'}<span className="greytag">{r.grey}</span></> : r.status ? <>{'\u00a0'}<span className={`tstatus${r.status === 'On time' ? '' : ' bad'}`}>{r.status}</span></> : ''}</small>
          </span>
          <span className="st-right">
            <span className="st-eta"><LiveIcon /><b>{r.etas.map(fmt).join(', ')}</b>{r.etas[0] >= 60 && <small>min</small>}</span>
            {r.platform ? <span className="platchip">{platShort(r.platform)}</span> : <span className="platchip quiet">Plat. TBC</span>}
          </span>
        </div>
      ))}
      {!board && rows.length > 4 && <button className="st-more" onClick={() => setMore(!more)}>{more ? 'Fewer departures' : `More departures (${Math.min(10, rows.length) - 4})`}</button>}
      {!rows.length && arrivals !== null && (
        <p className="st-note">{nrOnly ? 'National Rail departures and platforms are on the station boards.' : 'No live departures listed right now. Check the boards at the station.'}</p>
      )}
      {!rows.length && arrivals === null && <p className="st-note">Loading departures…</p>}
    </article>
  );
}

export function StationsNearby({ stations, limit = 3 }: { stations: NearbyStation[]; limit?: number }) {
  const list = useMemo(() => stations.slice(0, limit), [stations, limit]);
  const arrivals = useStationArrivals(list);
  if (!list.length) return null;
  return (
    <section className="qsec" aria-label="Trains near you">
      <h4 className="sec"><TrainFront size={15} aria-hidden="true" /> Trains near you</h4>
      {list.map((st) => <StationCard key={st.name} st={st} arrivals={arrivals} />)}
    </section>
  );
}

// ---------------------------------------------------------------- line status
const STATUS_LINES = Object.values(RAIL).filter((l) => l.mode === 'tube' || l.mode === 'dlr' || l.mode === 'overground' || l.mode === 'elizabeth-line' || l.mode === 'tram');

export function LineStatusStrip({ only }: { only?: string[] } = {}) {
  const shown = useMemo(() => (only ? STATUS_LINES.filter((l) => only.includes(l.id)) : STATUS_LINES), [only]);
  const ids = useMemo(() => shown.map((l) => l.id), [shown]);
  const issues = useIssues(ids).filter((i) => i.now);
  const [open, setOpen] = useState<string | null>(null);
  const bad = new Set(issues.map((i) => i.line));
  // lines with problems first, then the usual order
  const ordered = [...shown].sort((a, b) => Number(bad.has(b.id)) - Number(bad.has(a.id)));
  const sel = open ? issues.filter((i) => i.line === open) : [];
  if (!shown.length) return null;
  return (
    <section className="qsec" aria-label="Tube and rail status">
      <h4 className="sec"><TrainFrontTunnel size={15} aria-hidden="true" /> Tube &amp; rail status
        <span className="sec-note">{bad.size ? `${bad.size} line${bad.size === 1 ? '' : 's'} with problems` : 'Good service on all lines'}</span>
      </h4>
      <div className="lstrip" data-vaul-no-drag>
        {ordered.map((l) => {
          const has = bad.has(l.id);
          return (
            <button key={l.id} className={`lpill${has ? ' bad' : ''}${open === l.id ? ' on' : ''}`} style={{ ['--lc' as string]: l.colour }}
              aria-expanded={has ? open === l.id : undefined} aria-label={`${l.name}: ${has ? 'problems, show details' : 'good service'}`}
              onClick={() => has && setOpen(open === l.id ? null : l.id)}>
              <span className="lpill-bar" aria-hidden="true" />
              <span className="lpill-name">{l.short}</span>
              {has ? <CircleAlert size={15} aria-hidden="true" className="lp-bad" /> : <CircleCheck size={15} aria-hidden="true" className="lp-ok" />}
            </button>
          );
        })}
      </div>
      {sel.length > 0 && (
        <div className="lstatus" role="region" aria-label={`${railMeta(open)?.name} status`}>
          {sel.slice(0, 3).map((i, k) => (
            <p key={k}><b>{issueKind(i)}</b>{i.reason ? `: ${i.reason}` : ''}</p>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- a station's departure board
/** Every departure at a station (never hides a train: cancelled and non-stopping ones are
 *  greyed with why), its lines and their status. */
export function StationScreen({ st }: { st: StationRef }) {
  const back = useStore((x) => x.back);
  const list = useMemo(() => [st], [st]);
  const arrivals = useStationArrivals(list);
  const lines = st.lines.map((l) => railMeta(l)).filter((x): x is LineMeta => !!x);
  const Icon = st.modes.includes('tube') ? TrainFrontTunnel : TrainFront;
  return (
    <>
      <Header onBack={back}>
        <span className="st-ico big"><Icon size={22} aria-hidden="true" /></span>
        <span className="shead-text"><b>{st.name}</b><small>{lines.length} line{lines.length === 1 ? '' : 's'}{st.distance !== undefined ? <><span className="dot" aria-hidden="true" />{Math.max(1, Math.round(st.distance / 80))} min walk</> : null}</small></span>
      </Header>
      <div className="nlist" data-vaul-no-drag>
        <h4 className="sec"><LiveIcon /> Departures</h4>
        <StationCard st={st} arrivals={arrivals} board />
        <LineStatusStrip only={st.lines} />
      </div>
    </>
  );
}

/** Trains at (or right next to) a bus place: its stations' next departures (issue #9). */
export function TrainsHere({ at }: { at: { lat: number; lon: number } }) {
  const [near, setNear] = useState<StationRef[]>([]);
  useEffect(() => {
    let live = true;
    loadRailData().then((d) => { if (live) setNear(stationsNear(d.stations, at, 350).slice(0, 2)); }).catch(() => {});
    return () => { live = false; };
  }, [at]);
  const arrivals = useStationArrivals(near);
  if (!near.length) return null;
  return (
    <>
      <h4 className="sec"><TrainFront size={15} aria-hidden="true" /> Trains here</h4>
      {near.map((st) => <StationCard key={st.name} st={st} arrivals={arrivals} />)}
    </>
  );
}
