import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownUp, Repeat2, Navigation, ArrowLeft, ArrowRight, Bell, BookmarkPlus, Bus, CalendarClock, Clock, Footprints, LocateFixed, MapPin, Plus, Search, Shuffle, TrainFront, TrainFrontTunnel, TramFront, X } from 'lucide-react';
import { isRail, lineName, railMeta, vehicleWord } from '../lib/lines';
import { NEUTRAL } from '../lib/colour';
import { colourAt, isTram, lineLabel, TRAM_COLOUR, tone, type Data } from '../lib/data';
import { busInk, busLine, isBusDark } from '../lib/busPalette';
import { useStore, type Place, type Trip } from '../store/store';
import type { LatLon } from './api';
import { LiveIcon } from './NearbySheet';
import { planTrip, warmPlanner } from '../router/client';
import type { Plan } from '../router/raptor';
import { DAY_NAMES, countdown, nextOccurrence, londonClockAt, londonDate, londonEpoch, londonTime, issueKind, upsertPlan, useIssues, type Issue, type SavedPlan } from './plans';
import { enableReminders } from './reminders';
import { useOperator } from './screens';
import { pathKm, pushRecent, recordTrip } from './favs';
import { loadTrack, railPath } from '../lib/track';

function OperatorLine({ line }: { line: string | null }) {
  const op = useOperator(line);
  return op ? <span className="muted">Run by {op}</span> : null;
}
import { START, track, view, type Progress } from './onboard';

// ---------------------------------------------------------------- display model
interface UStop { id: string; name: string; letter: string; lat: number; lon: number }
interface UStopLite { id: string; name: string; lat: number; lon: number }
interface ULeg {
  stopList: UStopLite[]; // every stop ridden through (bus/tram legs)
  mode: 'bus' | 'walk'; minutes: number; dep: Date; line: string | null; towards: string;
  from: UStop; to: UStop; stops: number; path: [number, number][]; waitMin: number; everyMin: number; metres: number;
  /** trains/trams: mode, TfL direction, minutes from street to platform */
  m?: string; dir?: string; entryMin?: number;
  /** trains: stations after you get off (a train to any of them goes your way) */
  ahead?: string[];
}
interface UJourney { minutes: number; start: Date; arrive: Date; rides: number; walkMetres: number; legs: ULeg[] }

const MIN_SEARCH_MS = 2400; // long enough to see the network light up
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const time = (d: Date) => fmt.format(d);
const londonClock = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second);
};

function toUi(plan: Plan, st: { id: string[]; name: string[]; letter: string[]; lat: number[]; lon: number[] }, now: number): UJourney {
  const stop = (i: number | undefined, fallback: { name: string; lat: number; lon: number }): UStop =>
    i === undefined ? { id: '', name: fallback.name, letter: '', lat: fallback.lat, lon: fallback.lon }
      : { id: st.id[i], name: st.name[i], letter: st.letter[i], lat: st.lat[i], lon: st.lon[i] };
  const legs: ULeg[] = plan.legs.map((l) => {
    if (l.mode === 'walk') {
      const from = stop(l.from.stop, l.from), to = stop(l.to.stop, l.to);
      return { stopList: [], mode: 'walk', minutes: Math.max(1, Math.round(l.seconds / 60)), dep: new Date(now + l.start * 1000), line: null, towards: '', from, to, stops: 0,
        path: [[from.lon, from.lat], [to.lon, to.lat]], waitMin: 0, everyMin: 0, metres: Math.round(l.metres) };
    }
    return {
      stopList: l.stops.map((s) => ({ id: st.id[s], name: st.name[s], lat: st.lat[s], lon: st.lon[s] })),
      mode: 'bus', minutes: Math.max(1, Math.round(l.ride / 60)), dep: new Date(now + (l.start + l.entry + l.wait) * 1000), line: l.route, towards: l.towards,
      m: l.m, dir: l.dir, entryMin: Math.round(l.entry / 60), ahead: l.ahead,
      from: stop(l.board, { name: '', lat: 0, lon: 0 }), to: stop(l.alight, { name: '', lat: 0, lon: 0 }), stops: l.stops.length - 1,
      path: ((pts: [number, number][]) => (l.m ? railPath(l.stops.map((s) => st.id[s]), pts) : pts))(l.stops.map((s) => [st.lon[s], st.lat[s]])), waitMin: Math.round(l.wait / 60), everyMin: Math.round(l.headway / 60), metres: 0,
    };
  });
  return { minutes: Math.round(plan.seconds / 60), start: new Date(now), arrive: new Date(now + plan.seconds * 1000), rides: plan.rides, walkMetres: Math.round(plan.walkMetres), legs };
}

/** Colour of a bus leg: the route's colour at the hub nearest where you board. */
function legColour(data: Data, l: ULeg): string {
  if (isTram(l.line)) return TRAM_COLOUR;
  const rm = railMeta(l.line);
  if (rm) return rm.colour;
  const r = l.line ? data.routes.get(l.line) : undefined;
  if (!r) return NEUTRAL;
  let best = '', bd = Infinity;
  for (const id of r.path) {
    const h = data.hubs.get(id)!;
    const d = (h.lat - l.from.lat) ** 2 + ((h.lon - l.from.lon) * 0.62) ** 2;
    if (d < bd) { bd = d; best = id; }
  }
  return best ? colourAt(r, best, data.hubs) : NEUTRAL;
}

/** A leg's colour as drawn in the current theme: official for trains and trams; for buses,
 *  the pale fill (badges) or the deeper line tone (route lines). */
const isBusLeg = (l: ULeg) => !railMeta(l.line) && !isTram(l.line);
const legFill = (data: Data, l: ULeg) => (isBusLeg(l) ? tone(legColour(data, l)) : legColour(data, l));
const legLine = (data: Data, l: ULeg) => (isBusLeg(l) ? busLine(legColour(data, l), isBusDark()) : legColour(data, l));

/** Everything to draw: the chosen journey of each leg of the trip, numbered stops, the destination. */
function toTrip(data: Data, js: UJourney[], vias: { lat: number; lon: number; label: string }[]): Trip {
  const legs = js.flatMap((j) => j.legs);
  if (!legs.length) return { legs: [], points: [] };
  const last = legs[legs.length - 1].to;
  return {
    legs: legs.map((l) => ({ mode: l.mode, c: l.mode === 'bus' ? legLine(data, l) : '#6F7C78', path: l.path })),
    points: [
      ...legs.filter((l) => l.mode === 'bus').map((l) => ({ lon: l.from.lon, lat: l.from.lat, kind: 'change' as const, c: legLine(data, l) })),
      ...vias.map((v) => ({ lon: v.lon, lat: v.lat, kind: 'via' as const, c: '#0B6E69', label: v.label })),
      { lon: last.lon, lat: last.lat, kind: 'end', c: '#0B6E69' },
    ],
  };
}

/** Live wait for the first bus of a journey, from the stop you board at. */
function useFirstBusLive(j: UJourney | undefined) {
  const first = j?.legs.find((l) => l.mode === 'bus');
  const [eta, setEta] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!first?.from.id || !first.line) return;
    let live = true;
    setEta(undefined);
    fetch(arrivalsUrl(first.from.id, first.line)).then((r) => r.json())
      .then((d) => { if (!live) return; const a = pickArrivals(d.arrivals ?? [], first)[0]; setEta(a ? a.eta : null); })
      .catch(() => live && setEta(null));
    return () => { live = false; };
  }, [first?.from.id, first?.line]);
  return eta;
}

// ---------------------------------------------------------------- trains: platforms
interface LiveArr { line: string; dir: string; dest: string; eta: number; platform?: string | null; status?: string | null; sched?: string | null; calls?: string[] }
/** Live times for a stop; trains also need the line (Overground, Elizabeth line, National Rail). */
const arrivalsUrl = (stop: string, line: string | null | undefined) => `/api/arrivals?ids=${stop}${isRail(line) ? `&lines=${line}` : ''}`;
const normStation = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/\(.*?\)/g, '').replace(/^london /, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Departures for this leg's line going your way: TfL's direction where it gives one, else a
 *  train whose destination (or calling points) is where you get off or beyond. */
function pickArrivals(all: LiveArr[], l: ULeg): LiveArr[] {
  const same = all.filter((a) => a.line === l.line && a.status !== 'Cancelled' && a.status !== 'Not stopping');
  if (!railMeta(l.line) || isTram(l.line)) return same;
  const byDir = same.filter((a) => a.dir && a.dir === l.dir);
  if (byDir.length) return byDir;
  const goes = new Set([l.to.name, ...(l.ahead ?? [])].map(normStation));
  const fits = (a: LiveArr) => [a.dest, ...(a.calls ?? [])].some((x) => x.split(' & ').some((d) => goes.has(normStation(d))));
  const ours = same.filter(fits);
  if (ours.length) return ours;
  const towards = l.towards.toLowerCase();
  return same.filter((a) => !a.dir && towards && a.dest.toLowerCase().includes(towards.split(' ')[0]));
}
/** Live platform for a train leg ("Northbound - Platform 3"), if TfL publishes one. */
function usePlatform(l: ULeg | undefined, on: boolean) {
  const [p, setP] = useState<{ platform: string | null; eta: number | null; dest: string; status: string | null; sched: string | null; board: BoardRow[] } | null | undefined>(undefined);
  useEffect(() => {
    if (!on || !l || !isRail(l.line) || !l.from.id) return;
    let live = true;
    // the train you'll catch: the first one going your way after you can reach the platform
    const reach = Math.max(0, (l.dep.getTime() - Date.now()) / 1000 - (l.waitMin ?? 0) * 60);
    fetch(arrivalsUrl(l.from.id, l.line)).then((r) => r.json()).then((d) => {
      if (!live) return;
      const xs = pickArrivals(d.arrivals ?? [], l);
      const next = xs.find((a) => a.eta >= reach) ?? xs[0];
      // platforms rarely change by train: borrow one from another train going the same way
      const plat = next?.platform ?? xs.find((a) => a.platform)?.platform ?? null;
      const board = departureBoard(d.arrivals ?? [], l, next, reach);
      setP(next ? { platform: plat, eta: next.eta, dest: next.dest, status: next.status ?? null, sched: next.sched ?? null, board } : board.length ? { platform: null, eta: null, dest: '', status: null, sched: null, board } : null);
    }).catch(() => live && setP(null));
    return () => { live = false; };
  }, [on, l?.from.id, l?.line, l?.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  return p;
}
// ---------------------------------------------------------------- departure board for a leg
/** Every departure on this line from your station, marked: your train, also works, too early
 *  to catch, not your train (goes elsewhere), doesn't stop here, cancelled. Nothing is hidden. */
type BoardKind = 'yours' | 'also' | 'early' | 'other' | 'nostop' | 'cancelled';
interface BoardRow { a: LiveArr; kind: BoardKind }
function departureBoard(all: LiveArr[], l: ULeg, next: LiveArr | undefined, reach: number): BoardRow[] {
  const ours = new Set(pickArrivals(all, l));
  // trains going the other way on the Tube only matter as context; keep this line, this station
  const rows = all.filter((a) => a.line === l.line && a.eta >= -30).slice(0, 40).map((a): BoardRow => {
    if (a.status === 'Cancelled') return { a, kind: 'cancelled' };
    if (a.status === 'Not stopping') return { a, kind: 'nostop' };
    if (!ours.has(a)) return { a, kind: 'other' };
    if (a === next) return { a, kind: 'yours' };
    return { a, kind: a.eta < reach ? 'early' : 'also' };
  });
  // the Tube lists both directions: drop the far side once there are enough of ours
  return rows.filter((r) => !(r.kind === 'other' && r.a.dir && r.a.dir !== l.dir && rows.filter((x) => x.kind !== 'other').length >= 3));
}
const BOARD_LABEL: Record<BoardKind, string> = {
  yours: 'Your train', also: 'Also works', early: 'Too soon to reach', other: 'Not your train', nostop: 'Doesn’t stop here', cancelled: 'Cancelled',
};
function DepartureBoard({ rows, l }: { rows: BoardRow[]; l: ULeg }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  // always include your train (and the one after) even at a busy station
  const yi = rows.findIndex((r) => r.kind === 'yours');
  const shown = all ? rows.slice(0, 14) : rows.slice(0, Math.max(5, yi + 2));
  return (
    <details className="depboard">
      <summary>Departures on the {railMeta(l.line) && !isTram(l.line) ? lineName(l.line!) : 'line'} from {l.from.name}</summary>
      <ul>
        {shown.map((r, k) => {
          const grey = r.kind !== 'yours' && r.kind !== 'also';
          const why = r.kind === 'other' ? `doesn’t call at ${l.to.name}` : r.kind === 'early' ? 'leaves before you get there' : '';
          return (
            <li key={k} className={`dep ${r.kind}${grey ? ' grey' : ''}`}>
              <span className="dep-time">{r.a.sched ? time(new Date(r.a.sched)) : r.a.eta < 60 ? 'Due' : `${Math.floor(r.a.eta / 60)} min`}</span>
              <span className="dep-main">
                <b>{r.a.dest || l.towards}</b>
                <small><span className={`dep-tag ${r.kind}`}>{BOARD_LABEL[r.kind]}</span>{why ? <><span className="dot" aria-hidden="true" />{why}</> : ''}{r.a.status && !grey ? <><span className="dot" aria-hidden="true" /><TrainStatus status={r.a.status} /></> : ''}</small>
              </span>
              <span className="dep-right">
                {r.a.platform ? <span className={`platchip${grey ? ' quiet' : ''}`}>{`Plat. ${r.a.platform.replace(/^.*Platform\s*/i, '')}`}</span> : <span className="platchip quiet">Plat. TBC</span>}
                {r.kind !== 'cancelled' && <small>{r.a.eta < 60 ? 'due' : `in ${Math.floor(r.a.eta / 60)} min`}</small>}
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length > shown.length && !all && <button className="st-more" onClick={() => setAll(!all)}>All departures ({Math.min(14, rows.length)})</button>}
      {all && <button className="st-more" onClick={() => setAll(false)}>Show fewer</button>}
    </details>
  );
}

/** "On time" (green), "Delayed" / "Expected 21:27" / "Cancelled" (red). */
function TrainStatus({ status, sched }: { status?: string | null; sched?: string | null }) {
  if (!status) return null;
  const bad = status !== 'On time';
  return <span className={`tstatus${bad ? ' bad' : ''}`}>{sched ? `${time(new Date(sched))} ` : ''}{status}</span>;
}
function PlatformLine({ l }: { l: ULeg }) {
  const p = usePlatform(l, true);
  if (p === undefined) return <span className="platform muted">Checking the platform…</span>;
  const board = p?.board ?? [];
  let head: React.ReactNode;
  if (p?.platform) head = (
    <span className="platform"><span className="platchip">{`Plat. ${p.platform.replace(/^.*Platform\s*/i, '')}`}</span>{/^(\w+bound)/i.exec(p.platform)?.[1] && <span className="muted">{/^(\w+bound)/i.exec(p.platform)![1]}</span>}
      <TrainStatus status={p.status} sched={p.sched} />
      {p.eta !== null && p.eta < 3600 ? <span className="muted"><LiveIcon /> {p.eta < 60 ? 'due' : `in ${Math.floor(p.eta / 60)} min`}</span> : ''}
    </span>
  );
  else if (p && p.eta !== null) head = <span className="platform"><TrainStatus status={p.status} sched={p.sched} /><span className="muted">Platform not announced yet: it shows on the boards shortly before the train</span></span>;
  else if (board.length) head = <span className="platform muted">None of the trains listed right now go to {l.to.name}: check the boards for <b>{l.towards}</b></span>;
  else head = <span className="platform muted">{l.m === 'national-rail' ? 'National Rail platform shows on the station boards' : 'Platform shows on the station boards'}: look for <b>{l.towards}</b></span>;
  return <>{head}<DepartureBoard rows={board} l={l} /></>;
}
const ModeIcon = ({ line, size = 15 }: { line: string | null; size?: number }) => {
  const m = railMeta(line)?.mode;
  const Icon = !m ? Bus : m === 'tram' ? TramFront : m === 'tube' ? TrainFrontTunnel : TrainFront;
  return <Icon size={size} aria-hidden="true" />;
};
/** Route/line badge: Busline colours for buses, TfL line colours for trains. */
function LineBadge({ data, l }: { data: Data; l: ULeg }) {
  const rm = railMeta(l.line);
  return (
    <span className={`cbadge${rm ? ' rail' : ''}`} style={{ background: legFill(data, l), color: rm?.ink ?? busInk(isBusDark()) }}>
      {rm && <ModeIcon line={l.line} size={13} />}{lineLabel(l.line!)}
    </span>
  );
}

// ---------------------------------------------------------------- changes
const stopLabel = (u: UStop) => `${u.name}${u.letter ? ` (Stop ${u.letter})` : ''}`;
/** Live check of the connection: when the next one leaves after you get to the change point. */
function useConnection(to: ULeg, arriveAt: Date) {
  const [c, setC] = useState<{ gap: number; next: number | null } | null | undefined>(undefined);
  const soon = arriveAt.getTime() - Date.now() < 45 * 60_000; // live times only help for trips starting now
  useEffect(() => {
    if (!soon || !to.from.id || !to.line) return;
    let live = true;
    fetch(arrivalsUrl(to.from.id, to.line)).then((r) => r.json()).then((d) => {
      if (!live) return;
      const reach = (arriveAt.getTime() - Date.now()) / 1000 + (to.entryMin ?? 0) * 60;
      const xs = pickArrivals(d.arrivals ?? [], to).map((a) => a.eta).filter((e) => e >= reach + 20).sort((a, b) => a - b);
      setC(xs.length ? { gap: Math.round((xs[0] - reach) / 60), next: xs[1] !== undefined ? Math.round((xs[1] - reach) / 60) : null } : null);
    }).catch(() => live && setC(null));
    return () => { live = false; };
  }, [soon, to.from.id, to.line]); // eslint-disable-line react-hooks/exhaustive-deps
  return soon ? c : null;
}
/** One step that says how to change: stay put, cross to another stop, or change platforms. */
function ChangeStep({ from, walk, to }: { from: ULeg; walk?: ULeg; to: ULeg }) {
  const arriveAt = walk ? new Date(walk.dep.getTime() + walk.minutes * 60_000) : new Date(from.dep.getTime() + from.minutes * 60_000);
  const conn = useConnection(to, arriveAt);
  const toRail = isRail(to.line), fromRail = isRail(from.line);
  const word = vehicleWord(to.line);
  const toName = railMeta(to.line) && !isTram(to.line) ? lineName(to.line!) : isTram(to.line) ? 'tram' : `bus ${to.line}`;
  // "the Victoria line", "the tram", but "bus 25"
  const the = word === 'bus' ? toName : `the ${toName}`;
  const The = the[0].toUpperCase() + the.slice(1);
  let how: React.ReactNode;
  if (!walk && fromRail && toRail) how = <>Same station: follow the signs for <b>{the}</b>{to.towards ? <> towards {to.towards}</> : ''}</>;
  else if (!walk) how = <>Stay at the same stop{to.from.letter ? <> (Stop {to.from.letter})</> : ''} for <b>{the}</b></>;
  else if (toRail) how = <>Walk {walk.metres} m into {to.from.name} station for <b>{the}</b></>;
  else if (fromRail) how = <>Leave the station and walk {walk.metres} m to <b>{stopLabel(to.from)}</b></>;
  else how = <>Walk {walk.metres} m to <b>{stopLabel(to.from)}</b>{walk.metres > 60 ? ', it may be across the road' : ''}</>;
  return (
    <li className="leg change">
      <span className="leg-time">{time(arriveAt)}</span>
      <span className="leg-rail" aria-hidden="true" />
      <div className="leg-body">
        <b><Repeat2 size={15} aria-hidden="true" /> Change at {from.to.name}{walk ? <span className="muted"> · {walk.minutes} min</span> : ''}</b>
        <span>{how}</span>
        {conn
          ? <span className={`conn${conn.gap <= 1 ? ' tight' : ''}`}><LiveIcon /> {conn.gap <= 1 ? `Tight: ${the} leaves about when you get there` : `Next ${toName} about ${conn.gap} min after you get there`}{conn.next !== null ? `, then ${conn.next} min` : ''}</span>
          : to.everyMin > 0 && <span className="muted">{The} runs every {to.everyMin} min here{to.everyMin <= 12 ? ', so no need to rush' : ''}</span>}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- pieces
/** The "searching" view: route badges in their colours light up one after another. */
function Searching({ data, to }: { data: Data; to: Place }) {
  const sample = useMemo(() => {
    const coloured = [...data.routes.values()].filter((r) => r.via.length > 1 && !r.night && !r.school);
    return Array.from({ length: 18 }, (_, i) => coloured[Math.floor((i * 37.3) % coloured.length)]);
  }, [data]);
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setTick((n) => n + 1), 140); return () => clearInterval(t); }, []);
  return (
    <div className="searching" role="status" aria-live="polite">
      <div className="searching-title">Finding the quickest way to {to.name}…</div>
      <div className="searching-bar"><span /></div>
      <div className="searching-badges" aria-hidden="true">
        {sample.map((r, i) => (
          <span key={i} className={`cbadge${(tick + i) % 6 === 0 ? ' on' : ''}`} style={{ background: tone(data.hubs.get(r.via[0])!.colour!) }}>{r.id}</span>
        ))}
      </div>
      <p className="searching-note">Checking {data.meta.routeCount} bus routes, every Tube, DLR, Overground and Elizabeth line train, trams and National Rail, with the changes and short walks between them.</p>
    </div>
  );
}

function LegChips({ data, j }: { data: Data; j: UJourney }) {
  return (
    <span className="legchips">
      {j.legs.map((l, i) => (
        <span key={i} className="legchip">
          {i > 0 && <ArrowRight size={12} className="sep-arrow" aria-hidden="true" />}
          {l.mode === 'bus'
            ? <LineBadge data={data} l={l} />
            : <span className="walkchip"><Footprints size={14} aria-hidden="true" />{l.minutes}</span>}
        </span>
      ))}
    </span>
  );
}

function LegList({ data, j, liveEta, issues }: { data: Data; j: UJourney; liveEta: number | null | undefined; issues: Issue[] }) {
  const firstBus = j.legs.findIndex((l) => l.mode === 'bus');
  return (
    <ol className="legs">
      {j.legs.map((l, i) => (
        <Fragment key={i}>
        {l.mode === 'bus' && j.legs[i - 1]?.mode === 'bus' && <ChangeStep from={j.legs[i - 1]} to={l} />}
        {l.mode === 'walk' && j.legs[i - 1]?.mode === 'bus' && j.legs[i + 1]?.mode === 'bus' ? <ChangeStep from={j.legs[i - 1]} walk={l} to={j.legs[i + 1]} /> : (
        <li className={`leg ${l.mode}`} style={{ ['--c' as string]: l.mode === 'bus' ? legLine(data, l) : '#8A9692' }}>
          <span className="leg-time">{time(l.dep)}</span>
          <span className="leg-rail" aria-hidden="true" />
          <div className="leg-body">
            {l.mode === 'bus' ? (
              <>
                <b><LineBadge data={data} l={l} /> {railMeta(l.line) && !isTram(l.line) ? `${lineName(l.line!)} ` : ''}towards {l.towards}</b>
                <span>{isRail(l.line) ? 'From' : 'Board at'} {l.from.name}{l.from.letter ? ` (Stop ${l.from.letter})` : ''}</span>
                {isRail(l.line) && <PlatformLine l={l} />}
                {!railMeta(l.line) && <OperatorLine line={l.line} />}
                {i === firstBus && typeof liveEta === 'number' && !isRail(l.line)
                  ? <span className="livewait"><LiveIcon /> Next {isTram(l.line) ? 'tram' : l.line} {liveEta < 60 ? 'due now' : `in ${Math.floor(liveEta / 60)} min`}</span>
                  : <span className="muted">Every {l.everyMin} min{l.entryMin ? <><span className="dot" />allow {l.entryMin} min to reach the platform</> : l.waitMin ? <><span className="dot" />allow {l.waitMin} min to wait</> : ''}</span>}
                <span className="muted">{l.stops === 1 ? '1 stop' : `${l.stops} stops`}<span className="dot" />{l.minutes} min<span className="dot" />get off at {l.to.name}</span>
                {issues.filter((x) => x.line === l.line).slice(0, 2).map((x, k) => (
                  <details key={k} className="issue">
                    <summary><AlertTriangle size={14} aria-hidden="true" /> {issueKind(x)} on the {railMeta(l.line) ? lineName(l.line!) : l.line}</summary>
                    <p>{x.reason}</p>
                  </details>
                ))}
              </>
            ) : (
              <>
                <b><Footprints size={15} aria-hidden="true" /> Walk {l.minutes} min</b>
                <span className="muted">{l.metres} m to {l.to.name}</span>
              </>
            )}
          </div>
        </li>
        )}
        </Fragment>
      ))}
      <li className="leg end"><span className="leg-time">{time(j.arrive)}</span><span className="leg-rail" aria-hidden="true" /><div className="leg-body"><b><MapPin size={15} aria-hidden="true" /> Arrive</b></div></li>
    </ol>
  );
}

function JourneyCard({ data, j, active, fastest, fewest, leastWalk, busOnly, onSelect, issues }: { data: Data; j: UJourney; active: boolean; fastest: boolean; fewest: boolean; leastWalk?: boolean; busOnly?: boolean; onSelect: () => void; issues: Issue[] }) {
  const liveEta = useFirstBusLive(active ? j : undefined);
  const first = j.legs.find((l) => l.mode === 'bus');
  const lines = new Set(j.legs.filter((l) => l.mode === 'bus').map((l) => l.line));
  const mine = issues.filter((i) => lines.has(i.line) && i.now);
  return (
    <article className={`jcard${active ? ' active' : ''}`}>
      <button className="jcard-head" onClick={onSelect} aria-pressed={active}>
        <span className="jdur"><b>{j.minutes}</b><small>min</small></span>
        <span className="jmain">
          <LegChips data={data} j={j} />
          <span className="muted">
            {time(j.start)} → {time(j.arrive)}
            {fastest && <span className="fast">Fastest</span>}
            {fewest && !fastest && <span className="fast alt">Fewest changes</span>}
            {leastWalk && !fastest && !fewest && <span className="fast alt">Least walking</span>}
            {busOnly && <span className="fast bus">Bus only</span>}
          </span>
          {mine.length > 0 && <span className="issuechip"><AlertTriangle size={13} aria-hidden="true" /> {[...new Set(mine.map((i) => (railMeta(i.line) ? lineName(i.line) : i.line)))].join(', ')}: service change</span>}
          {first && <span className="muted"><ModeIcon line={first.line} size={13} /> From {first.from.name}{first.from.letter ? ` (${first.from.letter})` : ''}{j.rides > 1 ? <><span className="dot" />{j.rides - 1} change{j.rides > 2 ? 's' : ''}</> : ''}<span className="dot" />{j.walkMetres} m walk</span>}
        </span>
      </button>
      {active && <LegList data={data} j={j} liveEta={liveEta} issues={mine} />}
    </article>
  );
}

/** Pick a place: your location (if allowed) or any stop or station. */
export function PlacePicker({ data, title, allowMe, onPick, onClose }: { data: Data; title: string; allowMe: boolean; onPick: (p: Place | null) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const ql = q.trim().toLowerCase();
  const places = ql.length < 2 ? [] : [...data.hubs.values()].filter((h) => h.name.toLowerCase().includes(ql))
    .sort((a, b) => Number(b.major) - Number(a.major) || b.routes.length - a.routes.length).slice(0, 8);
  return (
    <div className="frompicker">
      <div className="nsearch">
        <Search size={20} aria-hidden="true" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={title} aria-label={title} />
        <button className="iconbtn ghost" onClick={onClose}>Cancel</button>
      </div>
      <div className="results" data-vaul-no-drag>
        {allowMe && <button className="result" onClick={() => onPick(null)}><span className="pdot go"><LocateFixed size={16} /></span><span className="result-text">Your location</span></button>}
        {places.map((h) => (
          <button key={h.id} className="result" onClick={() => onPick({ name: h.name, lat: h.lat, lon: h.lon })}>
            <span className="pdot" style={{ background: h.major && h.colour ? tone(h.colour) : 'var(--surface)', boxShadow: h.major ? undefined : 'inset 0 0 0 3px #8A9692' }} />
            <span className="result-text">{h.name}<small>{h.routes.length} routes</small></span>
          </button>
        ))}
        {ql.length >= 2 && !places.length && <p className="empty">No stops or places match “{q}”.</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- when, save, countdown
export interface When { mode: 'now' | 'leave' | 'arrive'; date: string; time: string }

function WhenBar({ when, onChange }: { when: When; onChange: (w: When) => void }) {
  const days = Array.from({ length: 7 }, (_, k) => {
    const date = londonDate(Date.now() + k * 86_400_000);
    const d = londonClockAt(londonEpoch(date, '12:00')).day;
    return { date, label: k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : DAY_NAMES[d] };
  });
  return (
    <div className="whenbar">
      <div className="seg" role="radiogroup" aria-label="When">
        {([['now', 'Leave now'], ['leave', 'Leave at'], ['arrive', 'Arrive by']] as const).map(([m, label]) => (
          <button key={m} role="radio" aria-checked={when.mode === m} aria-pressed={when.mode === m}
            onClick={() => onChange({ ...when, mode: m, ...(m !== 'now' && when.mode === 'now' ? { time: londonTime(Date.now() + 15 * 60_000) } : {}) })}>{label}</button>
        ))}
      </div>
      {when.mode !== 'now' && (
        <div className="whenrow">
          <select value={when.date} onChange={(e) => onChange({ ...when, date: e.target.value })} aria-label="Day">
            {days.map((d) => <option key={d.date} value={d.date}>{d.label}</option>)}
          </select>
          <input type="time" value={when.time} onChange={(e) => e.target.value && onChange({ ...when, time: e.target.value })} aria-label="Time" />
        </div>
      )}
    </div>
  );
}

function SavePanel({ defaultTitle, when, onSave, onClose }: { defaultTitle: string; when: When; onSave: (title: string, days: number[], remind: number) => void; onClose: () => void }) {
  const [title, setTitle] = useState(defaultTitle);
  const [days, setDays] = useState<number[]>([]);
  const [remind, setRemind] = useState(10);
  const toggle = (d: number) => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort()));
  return (
    <div className="savepanel" role="dialog" aria-label="Save this trip">
      <h4><BookmarkPlus size={16} aria-hidden="true" /> Save this trip</h4>
      <label className="field"><span>Name</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="field"><span>Repeat</span>
        <div className="daychips">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => <button key={d} aria-pressed={days.includes(d)} onClick={() => toggle(d)}>{DAY_NAMES[d]}</button>)}
        </div>
        <small className="muted">{days.length ? 'Every ' + [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => DAY_NAMES[d]).join(', ') : `Once, ${when.mode === 'now' ? 'today' : when.date}`}, {when.mode === 'arrive' ? 'arrive by' : 'leave at'} {when.mode === 'now' ? londonTime() : when.time}</small>
      </div>
      <div className="field"><span>Remind me</span>
        <div className="seg">
          {[0, 5, 10, 15, 30].map((m) => <button key={m} aria-pressed={remind === m} onClick={() => setRemind(m)}>{m ? `${m} min` : 'Off'}</button>)}
        </div>
        <small className="muted">A notification before it’s time to leave.</small>
      </div>
      <div className="saverow">
        <button className="ghostbtn" onClick={onClose}>Cancel</button>
        <button className="retry" onClick={() => onSave(title.trim() || defaultTitle, days, remind)}>Save</button>
      </div>
    </div>
  );
}

/** "Leave in 6 min": counts down every second; within 45 min it follows the live
 *  prediction for your first bus (walk + 1 min margin), so it gets more accurate as you get close. */
export function LeaveCountdown({ leaveAt, j }: { leaveAt: number; j: UJourney | undefined }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const first = j?.legs.find((l) => l.mode === 'bus');
  const walkSec = j ? j.legs.slice(0, j.legs.indexOf(first!)).reduce((t, l) => t + l.minutes * 60, 0) : 0;
  const near = leaveAt - now < 45 * 60_000;
  const [live, setLive] = useState<{ eta: number; at: number } | null>(null);
  useEffect(() => {
    if (!near || !first?.from.id || !first.line) return;
    let on = true;
    const load = () => fetch(arrivalsUrl(first.from.id, first.line)).then((r) => r.json()).then((d) => {
      if (!on) return;
      // first bus of this route you can still reach on foot
      const a = pickArrivals(d.arrivals ?? [], first).filter((x) => x.eta >= walkSec + 60 + (first.entryMin ?? 0) * 60)[0];
      setLive(a ? { eta: a.eta, at: Date.now() } : null);
    }).catch(() => {});
    load();
    const t = window.setInterval(load, 30_000);
    return () => { on = false; clearInterval(t); };
  }, [near, first?.from.id, first?.line, walkSec]);
  const target = live ? live.at + (live.eta - walkSec - 60) * 1000 : leaveAt;
  const ms = target - now;
  const mins = Math.max(0, Math.ceil(ms / 60_000));
  return (
    <section className={`countdown${ms < 3 * 60_000 ? ' soon' : ''}`} aria-live="polite" aria-atomic="true">
      <CalendarClock size={22} aria-hidden="true" />
      <div>
        <b>{ms <= 30_000 ? 'Leave now' : ms < 60 * 60_000 ? `Leave in ${mins} min` : `Leave at ${time(new Date(target))}`}</b>
        <span className="muted">
          {first ? <>to catch the {railMeta(first.line) ? lineName(first.line!) : first.line} from {first.from.name}{first.from.letter ? ` (${first.from.letter})` : ''}</> : 'walking'}
          {live ? <><span className="dot" /><LiveIcon /> live: bus in {Math.max(0, Math.round((live.eta - (now - live.at) / 1000) / 60))} min</> : near ? <><span className="dot" />timetable</> : ms >= 60 * 60_000 ? <><span className="dot" />in {countdown(ms)}</> : ''}
        </span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- live trip
/** Follows you along the chosen journey using your phone's location. */
function LiveTrip({ legs, onStop }: { legs: ULeg[]; onStop: () => void }) {
  const me = useStore((x) => x.me);
  const setFocus = useStore((x) => x.setFocus);
  const followed = useRef<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    if (!me) return;
    const f = followed.current;
    if (!f || Math.hypot((me.lon - f.lon) * 69400, (me.lat - f.lat) * 111200) > 80) { followed.current = me; setFocus({ lat: me.lat, lon: me.lon, zoom: 16 }); }
  }, [me, setFocus]);
  const [p, setP] = useState<Progress>(START);
  useEffect(() => { if (me) setP((prev) => track(legs, me, prev)); }, [me, legs]);
  const v = me ? view(legs, p, me) : null;
  // count the trip towards "CO2 saved" once, when you arrive
  const counted = useRef(false);
  useEffect(() => {
    if (v?.phase !== 'arrived' || counted.current) return;
    counted.current = true;
    const km = (f: (l: ULeg) => boolean) => legs.filter((l) => l.mode === 'bus' && f(l)).reduce((s, l) => s + pathKm(l.path), 0);
    recordTrip(km((l) => !railMeta(l.line)), km((l) => isTram(l.line)), km((l) => isRail(l.line)));
  }, [v?.phase, legs]);
  // live wait for the bus/tram you're walking to
  const nextLeg = legs.slice(p.leg).find((l) => l.mode === 'bus');
  const [eta, setEta] = useState<number | null>(null);
  useEffect(() => {
    if (!nextLeg || (v && v.phase !== 'walk' && v.phase !== 'wait')) return;
    let on = true;
    const load = () => fetch(arrivalsUrl(nextLeg.stopList[0].id, nextLeg.line)).then((r) => r.json())
      .then((d) => { if (on) { const a = pickArrivals(d.arrivals ?? [], nextLeg)[0]; setEta(a ? a.eta : null); } }).catch(() => {});
    load();
    const t = window.setInterval(load, 30_000);
    return () => { on = false; clearInterval(t); };
  }, [nextLeg?.stopList[0]?.id, nextLeg?.line, v?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // tell you once per ride when to get off
  const warned = useRef<number>(-1);
  useEffect(() => {
    if (v?.phase !== 'alight' || warned.current === p.leg) return;
    warned.current = p.leg;
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
    if ('Notification' in window && Notification.permission === 'granted') {
      navigator.serviceWorker?.getRegistration().then((r) => r?.showNotification('Get off at the next stop', { body: v.next ?? '', tag: 'alight' })).catch(() => {});
    }
  }, [v?.phase, p.leg, v?.next]);
  const name = (l: string | null) => (isTram(l) ? 'tram' : railMeta(l) ? lineName(l!) + ' train' : `${l}`);
  return (
    <section className={`livetrip ${v?.phase ?? ''}`} aria-live={v?.phase === 'alight' ? 'assertive' : 'polite'}>
      <div className="lt-head"><span className="lt-dot" aria-hidden="true" /><b>Live trip</b><button className="ghostbtn lt-stop" onClick={onStop}>End</button></div>
      {!me && <p>Turn on location so Busline can follow your trip.</p>}
      {v && v.phase === 'walk' && (
        <>
          <p className="lt-big">Walk to {v.target}</p>
          <p className="muted">{v.distanceM} m{v.line ? <><span className="dot" />{eta !== null ? `next ${name(v.line)} in ${Math.max(0, Math.round(eta / 60))} min` : `then the ${name(v.line)}`}</> : ''}</p>
        </>
      )}
      {v && v.phase === 'wait' && (
        <>
          <p className="lt-big">Wait here for the {name(v.line)}</p>
          <p className="muted">{eta !== null ? <><LiveIcon /> due in {Math.max(0, Math.round(eta / 60))} min</> : 'checking live times…'}<span className="dot" />get off at {v.alightAt}</p>
        </>
      )}
      {v && (v.phase === 'ride' || v.phase === 'alight') && (
        <>
          <p className="lt-big">{v.phase === 'alight' ? `Get off at the next stop: ${v.next}` : `Next stop: ${v.next}`}</p>
          <p className="muted">Now near {v.now}<span className="dot" />{v.stopsLeft} stop{v.stopsLeft === 1 ? '' : 's'} to {v.alightAt}<span className="dot" />about {v.minutesLeft} min</p>
          <div className="lt-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v.fraction * 100)}><span style={{ width: `${Math.round(v.fraction * 100)}%` }} /></div>
        </>
      )}
      {v && v.phase === 'arrived' && <p className="lt-big">You’ve arrived</p>}
      {p.offRoute && <p className="lt-warn">You seem to be away from this route. Re-plan from here?</p>}
    </section>
  );
}

// ---------------------------------------------------------------- screen
interface Point { place: Place | null; stay: number } // place null = your location; stay in minutes
const STAYS = [0, 10, 15, 30, 45, 60, 90];
const MAX_STOPS = 6;

const planNext = (p: SavedPlan) => nextOccurrence(p) ?? Date.now();

interface Result { incomplete?: boolean; order: number[]; optimised: boolean; tried: number; totalMin: number; arrive: Date; segments: { from: number; to: number; journeys: UJourney[] }[] }

export function JourneyScreen({ data, pos, to: initialTo, plan }: { data: Data; pos: LatLon | null; to: Place; plan?: SavedPlan }) {
  const { back, setSearching, setTrip } = useStore();
  const [points, setPoints] = useState<Point[]>(plan?.points ?? [{ place: null, stay: 0 }, { place: initialTo, stay: 0 }]);
  const [optimise, setOptimise] = useState(plan?.optimise ?? true);
  const [when, setWhen] = useState<When>(() => {
    if (plan) {
      const occ = (plan.when.days.length || plan.when.date) ? plan.when : null;
      const next = occ ? (plan.when.days.length ? undefined : plan.when.date) : undefined;
      return { mode: plan.when.mode === 'arrive' ? 'arrive' : 'leave', date: next ?? londonDate(planNext(plan)), time: plan.when.time };
    }
    return { mode: 'now', date: londonDate(), time: londonTime() };
  });
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [departAt, setDepartAt] = useState<number>(Date.now());
  const [tracking, setTracking] = useState(false);
  useEffect(() => { trackingRef.current = tracking; }, [tracking]);
  const [picking, setPicking] = useState<{ index: number; insert: boolean } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<number[]>([]);

  // "Your location" is taken once and only refreshed if you move > 400 m (never during a live trip),
  // so a moving phone doesn't keep replacing the journey you're following
  const [startPos, setStartPos] = useState<LatLon | null>(pos);
  useEffect(() => {
    if (!pos) return;
    if (!startPos) { setStartPos(pos); return; }
    const moved = Math.hypot((pos.lon - startPos.lon) * 69400, (pos.lat - startPos.lat) * 111200);
    if (moved > 400 && !trackingRef.current) setStartPos(pos);
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps
  const trackingRef = useRef(false);
  const resolved = points.map((p) => p.place ?? (startPos ? { name: 'Your location', lat: startPos.lat, lon: startPos.lon } : null));
  const to = points[points.length - 1].place!;
  const ready = resolved.every((p) => p && p.lat !== undefined && p.lon !== undefined);
  const vias = points.length - 2;
  useEffect(() => { warmPlanner(); }, []);

  // postcodes: look up their position (postcodes.io: free, no key)
  useEffect(() => {
    points.forEach((p, i) => {
      if (!p.place || p.place.lat !== undefined || !p.place.query) return;
      fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(p.place.query)}`).then((r) => r.json())
        .then((d) => {
          if (d.result) setPoints((ps) => ps.map((x, j) => (j === i ? { ...x, place: { name: d.result.postcode, lat: d.result.latitude, lon: d.result.longitude } } : x)));
          else setError('that postcode wasn’t found');
        })
        .catch(() => setError('couldn’t look up that postcode'));
    });
  }, [points]);

  const key = JSON.stringify([resolved.map((p) => p && [p.lat, p.lon]), points.map((p) => p.stay), optimise, when]);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setResult(null); setError(null);
    const pts = resolved.map((p) => ({ lat: p!.lat!, lon: p!.lon!, name: p!.name }));
    setSearching({ from: { lat: pts[0].lat, lon: pts[0].lon }, to: { name: to.name, lat: pts[pts.length - 1].lat, lon: pts[pts.length - 1].lon } });
    const t0 = Date.now();
    const at = when.mode === 'now' ? Date.now() : londonEpoch(when.date, when.time);
    const { clock, day } = londonClockAt(at);
    Promise.all([planTrip(pts, points.map((p) => p.stay * 60), optimise, clock, day, when.mode === 'arrive'), loadTrack()])
      .then(async ([res]) => {
        await new Promise((r) => setTimeout(r, Math.max(0, MIN_SEARCH_MS - (Date.now() - t0))));
        if (!live) return;
        if (res.error || !res.tour || !res.stops) throw new Error(res.error ?? 'no result');
        const now = at + (res.departOffset ?? 0) * 1000; // departure time
        setDepartAt(now);
        const segs = res.tour.segments.map((s) => ({ from: s.from, to: s.to, journeys: s.plans.map((p) => toUi(p, res.stops!, now + s.start * 1000)) }));
        setResult({ incomplete: res.tour.incomplete, order: res.tour.order, optimised: res.tour.optimised, tried: res.tour.tried, totalMin: Math.round(res.tour.seconds / 60), arrive: new Date(now + res.tour.seconds * 1000), segments: segs });
        setSel(segs.map(() => 0));
        const dest = points[points.length - 1]?.place;
        const best = segs.map((sg) => sg.journeys[0]).filter(Boolean);
        if (dest && best.length) pushRecent({ to: dest, routes: [...new Set(best.flatMap((j) => j.legs.filter((l) => l.mode === 'bus').map((l) => l.line!)))], minutes: Math.round(res.tour.seconds / 60) });
      })
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => { if (live) setSearching(null); });
    return () => { live = false; setSearching(null); };
  }, [key, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // map: chosen journey of each leg, numbered stops
  useEffect(() => {
    if (!result) { setTrip(null); return; }
    const chosen = result.segments.map((s, i) => s.journeys[sel[i] ?? 0]).filter(Boolean);
    const stopsInOrder = result.order.slice(1, -1).map((idx, n) => ({ lat: resolved[idx]!.lat!, lon: resolved[idx]!.lon!, label: String(n + 1) }));
    setTrip(toTrip(data, chosen, stopsInOrder));
  }, [result, sel, data, setTrip]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setTrip(null), [setTrip]);

  const pick = (p: Place | null) => {
    if (!picking) return;
    setPoints((ps) => {
      const next = ps.slice();
      if (picking.insert) next.splice(picking.index, 0, { place: p, stay: 15 });
      else next[picking.index] = { ...next[picking.index], place: p };
      return next;
    });
    setPicking(null);
  };
  const remove = (i: number) => setPoints((ps) => ps.filter((_, j) => j !== i));
  const cycleStay = (i: number) => setPoints((ps) => ps.map((p, j) => (j === i ? { ...p, stay: STAYS[(STAYS.indexOf(p.stay) + 1) % STAYS.length] } : p)));
  const swap = () => setPoints((ps) => [{ ...ps[1], stay: 0 }, { place: ps[0].place ?? (startPos ? { name: 'Your location', lat: startPos.lat, lon: startPos.lon } : null), stay: 0 }]);
  const nameOf = (i: number) => (points[i].place ? points[i].place!.name : 'Your location');


  const orderChanged = result?.optimised && result.order.some((v, i) => v !== i);
  const firstJourney = result?.segments[0]?.journeys[sel[0] ?? 0];
  const routesUsed = result ? [...new Set(result.segments.flatMap((s) => s.journeys.flatMap((j) => j.legs.filter((l) => l.mode === 'bus').map((l) => l.line!))))] : [];
  const issues = useIssues(routesUsed);
  const showCountdown = !!result && departAt - Date.now() < 3 * 3600_000 && departAt - Date.now() > -10 * 60_000;

  const save = (title: string, days: number[], remind: number) => {
    const j = firstJourney;
    const b = j?.legs.find((l) => l.mode === 'bus');
    const p: SavedPlan = {
      id: plan?.id ?? `p${Date.now().toString(36)}`, title, points, optimise,
      when: { mode: when.mode === 'arrive' ? 'arrive' : 'leave', time: when.mode === 'now' ? londonTime() : when.time, days, ...(days.length ? {} : { date: when.mode === 'now' ? londonDate() : when.date }) },
      remind, created: plan?.created ?? Date.now(),
      last: result ? { minutes: result.totalMin, routes: routesUsed, ...(b && j ? { board: { id: b.from.id, name: b.from.name, letter: b.from.letter, line: b.line!, walkSec: j.legs.slice(0, j.legs.indexOf(b)).reduce((t, l) => t + l.minutes * 60, 0) } } : {}) } : undefined,
    };
    upsertPlan(p);
    if (remind) enableReminders();
    setSaving(false);
    setSavedNote(`Saved “${title}”${remind ? `, with a reminder ${remind} min before you leave` : ''}.`);
  };
  // (after every hook: an early return above them breaks React's hook order)
  if (picking) {
    return <PlacePicker data={data} title={picking.insert ? 'Add a stop on the way' : picking.index === 0 ? 'Start from' : 'Go to'} allowMe={!picking.insert && picking.index === 0} onPick={pick} onClose={() => setPicking(null)} />;
  }
  return (
    <>
      <div className="shead">
        <button className="iconbtn ghost" aria-label="Back" onClick={back}><ArrowLeft size={22} /></button>
        <div className="shead-main"><span className="shead-text"><b>{vias ? 'Trip with stops' : `To ${to.name}`}</b><small>Buses, trains, trams and walking</small></span></div>
        {vias === 0 && <button className="iconbtn ghost" aria-label="Swap start and destination" onClick={swap}><ArrowDownUp size={20} /></button>}
      </div>
      {result && tracking && (
        <div className="livepin"><LiveTrip legs={result.segments.flatMap((sg, i) => sg.journeys[sel[i] ?? 0]?.legs ?? [])} onStop={() => setTracking(false)} /></div>
      )}
      <div className="nlist" data-vaul-no-drag>
        {!tracking && <>
        <ol className="stopedit" aria-label="Trip stops">
          {points.map((p, i) => {
            const first = i === 0, last = i === points.length - 1;
            return (
              <li key={i} className={`se-row${first ? ' first' : last ? ' last' : ' via'}`}>
                <span className="se-mark" aria-hidden="true">{first ? '' : last ? '' : i}</span>
                <button className="se-name" onClick={() => setPicking({ index: i, insert: false })}>
                  <small>{first ? 'From' : last ? 'To' : `Stop ${i}`}</small><b>{nameOf(i)}</b>
                </button>
                {!first && !last && (
                  <>
                    <button className="se-stay" onClick={() => cycleStay(i)} aria-label={`Stay ${p.stay} minutes at ${nameOf(i)}. Change`}>
                      <Clock size={13} aria-hidden="true" />{p.stay ? `${p.stay} min` : 'No stop'}
                    </button>
                    <button className="iconbtn ghost se-x" aria-label={`Remove ${nameOf(i)}`} onClick={() => remove(i)}><X size={18} /></button>
                  </>
                )}
              </li>
            );
          })}
        </ol>
        <WhenBar when={when} onChange={setWhen} />
        <div className="se-actions">
          {vias < MAX_STOPS && (
            <button className="se-add" onClick={() => setPicking({ index: points.length - 1, insert: true })}><Plus size={17} aria-hidden="true" /> Add a stop on the way</button>
          )}
          {vias >= 2 && (
            <label className="se-opt">
              <input type="checkbox" checked={optimise} onChange={(e) => setOptimise(e.target.checked)} />
              <Shuffle size={15} aria-hidden="true" /> Best order for the quickest trip
            </label>
          )}
        </div>
        </>}

        {saving && <SavePanel defaultTitle={plan?.title ?? (vias ? `Trip to ${to.name}` : `To ${to.name}`)} when={when} onSave={save} onClose={() => setSaving(false)} />}
        {savedNote && <p className="notice okbox" role="status">{savedNote}</p>}
        {result && !saving && (
          <button className="ghostbtn savebtn" onClick={() => { setSaving(true); setSavedNote(null); }}>
            {plan ? <><Bell size={16} aria-hidden="true" /> Update saved trip</> : <><BookmarkPlus size={16} aria-hidden="true" /> Save trip and remind me</>}
          </button>
        )}
        {showCountdown && !tracking && <LeaveCountdown leaveAt={departAt} j={firstJourney} />}
        {result && !tracking && result.segments[0]?.journeys.length > 0 && (
          <button className="retry starttrip" onClick={() => setTracking(true)}><Navigation size={17} aria-hidden="true" /> Start live trip</button>
        )}
        {!ready && !error && <p className="empty">{resolved.some((x) => !x) ? 'Getting your location…' : 'Finding that place…'}</p>}
        {ready && !result && !error && <Searching data={data} to={to} />}
        {error && <div className="notice errbox"><span>Couldn’t plan this trip: {error}.</span></div>}

        {result && vias > 0 && (
          <section className="tripsum">
            {result.incomplete && <div className="issuechip">Part of this trip has no bus at that time, so the total is missing that part</div>}
            <div><b>{result.totalMin}</b> min in total<span className="dot" />arrive {time(result.arrive)}</div>
            <div className="muted">Includes {points.slice(1, -1).reduce((t, p) => t + p.stay, 0)} min at your stops
              {orderChanged ? <><span className="dot" />reordered for the quickest trip</> : result.optimised ? <><span className="dot" />your order is already the quickest</> : ''}
            </div>
            <div className="tripsum-order">
              {result.order.map((idx, n) => (
                <span key={n} className="tso">{n > 0 && <ArrowRight size={12} aria-hidden="true" />}{n > 0 && n < result.order.length - 1 && <i>{n}</i>}{nameOf(idx)}</span>
              ))}
            </div>
          </section>
        )}

        {result?.segments.map((seg, si) => {
          const fastest = Math.min(...seg.journeys.map((j) => j.minutes));
          const rideCounts = seg.journeys.filter((j) => j.rides > 0).map((j) => j.rides);
          const fewest = rideCounts.length ? Math.min(...rideCounts) : 0;
          const leastWalk = Math.min(...seg.journeys.filter((j) => j.rides > 0).map((j) => j.walkMetres));
          const anyRail = seg.journeys.some((j) => j.legs.some((l) => isRail(l.line)));
          const isStop = si < result.segments.length - 1;
          return (
            <section key={si} className="tripseg">
              {vias > 0 && <h4 className="sec">{si + 1}. To {nameOf(seg.to)}</h4>}
              {!seg.journeys.length && <p className="empty">No journey found for this part. Try a nearby stop or station.</p>}
              {seg.journeys.map((j, i) => (
                <JourneyCard key={i} data={data} j={j} issues={issues} active={i === (sel[si] ?? 0)} fastest={j.minutes === fastest}
                  fewest={j.rides === fewest && seg.journeys.filter((x) => x.rides === fewest).indexOf(j) === 0}
                  leastWalk={j.rides > 0 && j.walkMetres === leastWalk && seg.journeys.length > 2}
                  busOnly={anyRail && j.rides > 0 && !j.legs.some((l) => isRail(l.line))}
                  onSelect={() => setSel((s) => s.map((v, k) => (k === si ? i : v)))} />
              ))}
              {isStop && points[seg.to]?.stay > 0 && (
                <div className="staybar"><Clock size={15} aria-hidden="true" /> Stay {points[seg.to].stay} min at {nameOf(seg.to)}</div>
              )}
            </section>
          );
        })}
        {result && <p className="fineprint">Planned by Busline from bus timetables and typical waits. Live times shown for the first bus of each option.</p>}
      </div>
    </>
  );
}
