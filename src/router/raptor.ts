// Busline's own journey planner: RAPTOR (round-based public transit routing)
// adapted to a frequency-based bus network.
//
//   round 0  walk from the origin to nearby stops
//   round k  ride one more bus: scan every route pattern touched by a stop
//            improved in round k-1, then walk to nearby stops (transfers)
//
// Waiting uses half the headway (capped), riding uses each pattern's running
// times. Each round gives the best journey with exactly k buses, so the result
// is naturally a set of options: fastest, fewer changes, etc.

export interface Network {
  stops: { id: string[]; name: string[]; letter: string[]; lat: number[]; lon: number[] };
  /** w: 18 headways (s) = [weekday, saturday, sunday] × 6 periods; 0 = not running */
  /** m: train/tram mode (absent for buses) */
  patterns: { r: string; m?: string; d: string; to: string; n: 0 | 1; s: number[]; t: number[]; h: number; w?: number[] }[];
}

/** Seconds from the street to the platform (entry) and back out (exit), by mode. */
export const STATION_TIME: Record<string, { entry: number; exit: number }> = {
  tube: { entry: 120, exit: 90 }, 'elizabeth-line': { entry: 150, exit: 120 }, dlr: { entry: 60, exit: 45 },
  overground: { entry: 90, exit: 60 }, 'national-rail': { entry: 120, exit: 90 }, tram: { entry: 0, exit: 0 },
};
/** Walking further is worth it for a train: max walk to a station vs to a bus stop. */
const RAIL_ACCESS_M = 1200, RAIL_TRANSFER_M = 450;
/** s, getting off and finding the next stop */
const CHANGE_S = 90;
/** Choosing where to change: walking is worth 0.4 s extra per metre, and any walk at all
 *  (finding another stop, maybe crossing a road) costs 45 s more than staying put. */
const WALK_DISLIKE_PER_M = 0.4, WALK_CHANGE_DISLIKE_S = 45;
/** s, real time to find another stop (and often cross the road) when a change means a walk */
const FIND_STOP_S = 30;

export interface PlanOptions {
  /** seconds since London midnight, for picking day/night routes */
  clock: number;
  /** day of week (0 = Sunday … 6 = Saturday); defaults to a weekday */
  day?: number;
  maxRides?: number;
  walkSpeed?: number;   // m/s
  maxAccessM?: number;  // walk to the first stop / from the last
  transferM?: number;   // walk between stops when changing
  /** route ids not to use (for alternatives) */
  banned?: Set<string>;
  /** buses (and trams) only: no Tube, DLR, Overground, Elizabeth line or National Rail */
  noRail?: boolean;
}

export interface WalkLeg { mode: 'walk'; from: Pt; to: Pt; seconds: number; metres: number; start: number }
export interface BusLeg {
  mode: 'bus'; route: string; towards: string; pattern: number;
  /** train/tram mode (absent = bus); entry/exit: street ↔ platform seconds */
  m?: string; entry: number; exit: number;
  /** TfL direction of the pattern (outbound/inbound): picks the right platform */
  dir: string;
  /** trains: names of the stops after you get off, to recognise trains going your way */
  ahead?: string[];
  board: number; alight: number; // stop indices
  stops: number[];               // every stop ridden through, board → alight
  wait: number; ride: number; start: number; headway: number;
}
export type Leg = WalkLeg | BusLeg;
export interface Pt { name: string; lat: number; lon: number; stop?: number }
export interface Plan { seconds: number; rides: number; walkMetres: number; legs: Leg[] }

const R = 6371000, K = Math.PI / 180;
/** period starts in minutes; must match scripts/network.ts */
const PERIOD_STARTS = [0, 300, 420, 600, 960, 1140];
const dist = (la1: number, lo1: number, la2: number, lo2: number) =>
  Math.hypot((lo2 - lo1) * K * Math.cos(((la1 + la2) / 2) * K), (la2 - la1) * K) * R;

export class Router {
  readonly net: Network;
  private stopPatterns: { p: number; i: number }[][];
  private grid = new Map<string, number[]>();
  private foot: { to: number; m: number }[][];
  /** 1 = a train station (not a tram stop): people walk further to reach one */
  private railStop: Uint8Array;
  private entry: Float64Array;
  private exit: Float64Array;
  private readonly CELL = 0.004; // ≈ 280–450 m
  /** headways used by the last plan() call, for describing its legs */
  private headwayNow: number[] = [];

  constructor(net: Network, transferM = 300) {
    this.net = net;
    const n = net.stops.id.length;
    this.stopPatterns = Array.from({ length: n }, () => []);
    net.patterns.forEach((pt, p) => pt.s.forEach((s, i) => this.stopPatterns[s].push({ p, i })));
    for (let s = 0; s < n; s++) {
      const k = this.cell(net.stops.lat[s], net.stops.lon[s]);
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(s);
    }
    this.railStop = new Uint8Array(n);
    net.patterns.forEach((pt) => { if (pt.m && pt.m !== 'tram') pt.s.forEach((s) => { this.railStop[s] = 1; }); });
    this.entry = Float64Array.from(net.patterns, (pt) => STATION_TIME[pt.m ?? '']?.entry ?? 0);
    this.exit = Float64Array.from(net.patterns, (pt) => STATION_TIME[pt.m ?? '']?.exit ?? 0);
    // changing on foot: a bit further when a station is involved (big stations, several entrances)
    this.foot = Array.from({ length: n }, (_, s) => this.near(net.stops.lat[s], net.stops.lon[s], RAIL_TRANSFER_M)
      .filter((x) => x.to !== s && (x.m <= transferM || this.railStop[s] || this.railStop[x.to])));
  }

  private cell(lat: number, lon: number) { return `${Math.floor(lat / this.CELL)},${Math.floor(lon / (this.CELL * 1.6))}`; }

  /** Stops within `m` metres of a point. */
  near(lat: number, lon: number, m: number): { to: number; m: number }[] {
    const out: { to: number; m: number }[] = [];
    const ci = Math.floor(lat / this.CELL), cj = Math.floor(lon / (this.CELL * 1.6));
    const span = Math.ceil(m / 280) + 1;
    for (let i = ci - span; i <= ci + span; i++)
      for (let j = cj - span; j <= cj + span; j++)
        for (const s of this.grid.get(`${i},${j}`) ?? []) {
          const d = dist(lat, lon, this.net.stops.lat[s], this.net.stops.lon[s]);
          if (d <= m) out.push({ to: s, m: d });
        }
    return out;
  }

  plan(from: { lat: number; lon: number; name?: string }, to: { lat: number; lon: number; name?: string }, o: PlanOptions): Plan[] {
    const { stops, patterns } = this.net;
    const n = stops.id.length;
    // outer-London cross trips can need 5-6 buses
    const walk = o.walkSpeed ?? 1.3, maxRides = o.maxRides ?? 6, access = o.maxAccessM ?? 800;
    const TRANSFER_PENALTY = CHANGE_S;
    const night = o.clock < 5 * 3600 || o.clock > 24 * 3600 - 1800;
    // how often each pattern runs at this day and time (0 = not running)
    const dayType = o.day === 6 ? 1 : o.day === 0 ? 2 : 0;
    let period = 0;
    for (let i = 0; i < PERIOD_STARTS.length; i++) if (o.clock / 60 >= PERIOD_STARTS[i]) period = i;
    const headway = patterns.map((p) => {
      if (o.banned?.has(p.r)) return 0;
      if (o.noRail && p.m && p.m !== 'tram') return 0;
      if (p.w) return p.w[dayType * 6 + Math.max(0, Math.min(5, period))];
      return (night ? true : p.n === 0) ? p.h : 0; // no timetable: old day/night rule
    });
    const active = headway.map((h) => h > 0);
    this.headwayNow = headway;

    const INF = 1e12;
    // per round: arrival time, and how we got there
    const arr: Float64Array[] = [], ptype: Uint8Array[] = [], pa: Int32Array[] = [], pb: Int32Array[] = [], pc: Int32Array[] = [];
    const best = new Float64Array(n).fill(INF);
    const newRound = () => { arr.push(new Float64Array(n).fill(INF)); ptype.push(new Uint8Array(n)); pa.push(new Int32Array(n).fill(-1)); pb.push(new Int32Array(n)); pc.push(new Int32Array(n)); };

    // round 0: walk to stops near the origin
    newRound();
    let marked = new Set<number>();
    const reach = (lat: number, lon: number) => this.near(lat, lon, Math.max(access, o.noRail ? 0 : RAIL_ACCESS_M))
      .filter((x) => x.m <= access || (this.railStop[x.to] && !o.noRail));
    for (const { to: s, m } of reach(from.lat, from.lon)) {
      const t = m / walk;
      if (t < arr[0][s]) { arr[0][s] = t; best[s] = Math.min(best[s], t); ptype[0][s] = 1; pb[0][s] = Math.round(m); marked.add(s); }
    }
    const egress = new Map<number, number>();
    for (const { to: s, m } of reach(to.lat, to.lon)) egress.set(s, m);
    const direct = dist(from.lat, from.lon, to.lat, to.lon);

    const results: Plan[] = [];
    let bestTotal = direct < 2000 ? direct / walk : INF;

    for (let k = 1; k <= maxRides && marked.size; k++) {
      newRound();
      const A = arr[k], prev = arr[k - 1];
      // which patterns to scan, from which position
      const queue = new Map<number, number>();
      for (const s of marked) for (const { p, i } of this.stopPatterns[s]) {
        if (!active[p]) continue;
        const q = queue.get(p);
        if (q === undefined || i < q) queue.set(p, i);
      }
      const improved = new Set<number>();
      for (const [p, start] of queue) {
        const P = patterns[p];
        const wait = Math.min(headway[p] / 2, 15 * 60);
        const entry = this.entry[p], exit = this.exit[p];
        let boardPos = -1, boardTime = INF;
        for (let i = start; i < P.s.length; i++) {
          const s = P.s[i];
          if (boardPos >= 0) {
            const t = boardTime + (P.t[i] - P.t[boardPos]) + exit;
            // target pruning: no point arriving later than the best journey found
            if (t < A[s] && t < best[s] && t < bestTotal) {
              A[s] = t; best[s] = t; ptype[k][s] = 2; pa[k][s] = p; pb[k][s] = boardPos; pc[k][s] = i; improved.add(s);
            }
          }
          // (re)board here if waiting at this stop beats staying on from earlier
          if (prev[s] < INF) {
            const dep = prev[s] + (k > 1 ? TRANSFER_PENALTY : 0) + entry + wait;
            const ridingAt = boardPos >= 0 ? boardTime + (P.t[i] - P.t[boardPos]) : INF;
            if (dep < ridingAt) { boardPos = i; boardTime = dep; }
          }
        }
      }
      // transfers on foot from stops reached by bus this round
      marked = new Set(improved);
      // walk only from where you got off a bus (never chain walk → walk → walk),
      // earliest arrivals first so the best sources win
      const sources = [...improved].sort((u, v) => A[u] - A[v]);
      for (const s of sources) for (const { to: x, m } of this.foot[s]) {
        if (ptype[k][s] !== 2) break;
        const t = A[s] + m / walk + (m > 15 ? FIND_STOP_S : 0);
        if (t < A[x] && t < best[x]) { A[x] = t; best[x] = t; ptype[k][x] = 3; pa[k][x] = s; pb[k][x] = Math.round(m); marked.add(x); }
      }
      // best way to finish with k rides
      let bestStop = -1, bestT = INF;
      for (const [s, m] of egress) {
        if (A[s] >= INF) continue;
        const t = A[s] + m / walk;
        if (t < bestT) { bestT = t; bestStop = s; }
      }
      // keep it only if it beats fewer rides by a worthwhile margin
      if (bestStop >= 0 && bestT < bestTotal - (results.length ? 120 : 0)) {
        bestTotal = Math.min(bestTotal, bestT);
        results.push(this.betterChanges(this.backtrack(k, bestStop, bestT, egress.get(bestStop)!, from, to, arr, ptype, pa, pb, pc, walk), walk));
      }
    }
    if (direct < 2000) {
      results.push({ seconds: direct / walk, rides: 0, walkMetres: direct, legs: [{ mode: 'walk', from: { name: from.name ?? 'Start', ...from }, to: { name: to.name ?? 'Destination', ...to }, seconds: direct / walk, metres: direct, start: 0 }] });
    }
    return results.sort((a, b) => a.seconds - b.seconds);
  }

  /** Best plans plus genuinely different alternatives: re-plan with each bus of the
   *  best journey taken out in turn. Distinct by the sequence of routes used. */
  options(from: { lat: number; lon: number; name?: string }, to: { lat: number; lon: number; name?: string }, o: PlanOptions, max = 4): Plan[] {
    const seen = new Map<string, Plan>();
    const key = (p: Plan) => p.legs.filter((l) => l.mode === 'bus').map((l) => (l as BusLeg).route).join('>') || 'walk';
    const add = (ps: Plan[]) => { for (const p of ps) { const k = key(p); if (!seen.has(k) || seen.get(k)!.seconds > p.seconds) seen.set(k, p); } };
    const base = this.plan(from, to, o);
    add(base);
    const fastest = base.find((p) => p.rides > 0);
    if (fastest) {
      for (const l of fastest.legs) if (l.mode === 'bus') add(this.plan(from, to, { ...o, banned: new Set([...(o.banned ?? []), l.route]) }));
    }
    // always offer a bus-only way if the best ones use trains (step-free, no stairs, cheaper)
    const usesRail = (p: Plan) => p.legs.some((l) => l.mode === 'bus' && l.m && l.m !== 'tram');
    let busOnly: Plan | undefined;
    if (!o.noRail && [...seen.values()].some(usesRail)) {
      const b = this.plan(from, to, { ...o, noRail: true }).filter((p) => p.rides > 0);
      add(b);
      busOnly = b[0];
    }
    const all = [...seen.values()].sort((a, b) => a.seconds - b.seconds);
    const top = all[0]?.seconds ?? 0;
    // drop options much slower than the best, unless they need fewer changes or are the bus-only way
    const minRides = Math.min(...all.map((p) => p.rides));
    const keep = all.filter((p) => p.seconds <= top * 1.5 + 600 || p.rides === minRides);
    const out = keep.slice(0, max);
    const bus = busOnly && seen.get(key(busOnly));
    if (bus && !out.some((p) => !usesRail(p) && p.rides > 0) && bus.seconds <= top * 2.2 + 900) out[Math.min(out.length, max - 1)] = bus;
    return [...new Set(out)].sort((a, b) => a.seconds - b.seconds);
  }

  /**
   * Best place to change. When two routes share a stretch (or run on parallel roads),
   * the search can hand over at any of several stops that are equally fast. For each
   * change, try every stop pair (same stop, or a short walk) and pick the quickest,
   * preferring no walk, then the shortest walk: never more than a minute slower.
   */
  private betterChanges(plan: Plan, walk: number): Plan {
    const { patterns, stops } = this.net;
    const legs = plan.legs.slice();
    const rideIdx = () => legs.map((l, i) => (l.mode === 'bus' ? i : -1)).filter((i) => i >= 0);
    for (let n = 0; n < rideIdx().length - 1; n++) {
      const ri = rideIdx(), i1 = ri[n], i2 = ri[n + 1];
      const L1 = legs[i1] as BusLeg, L2 = legs[i2] as BusLeg;
      const P = patterns[L1.pattern], Q = patterns[L2.pattern];
      const p0 = P.s.indexOf(L1.board), pOld = P.s.indexOf(L1.alight, p0 + 1);
      const q1 = Q.s.lastIndexOf(L2.alight), qOld = Q.s.lastIndexOf(L2.board, q1 - 1);
      if (p0 < 0 || pOld < 0 || q1 < 0 || qOld < 0) continue;
      const between = legs.slice(i1 + 1, i2).find((l) => l.mode === 'walk') as WalkLeg | undefined;
      const waitQ = Math.min((this.headwayNow[L2.pattern] || Q.h) / 2, 15 * 60);
      const limit = this.railStop[L1.alight] || this.railStop[L2.board] || P.m || Q.m ? RAIL_TRANSFER_M : 300;
      // time from boarding L1 to arriving at the end of L2, via change a → b
      const cost = (a: number, b: number, m: number) => (P.t[a] - P.t[p0]) + L1.exit + m / walk + (m > 15 ? FIND_STOP_S : 0) + CHANGE_S + L2.entry + waitQ + (Q.t[q1] - Q.t[b]);
      const score = (a: number, b: number, m: number) => cost(a, b, m) + m * WALK_DISLIKE_PER_M + (m > 15 ? WALK_CHANGE_DISLIKE_S : 0);
      const oldM = between?.metres ?? 0;
      const oldT = cost(pOld, qOld, oldM);
      let best = { a: pOld, b: qOld, m: oldM, sc: score(pOld, qOld, oldM) };
      for (let a = p0 + 1; a < P.s.length; a++) {
        const sa = P.s[a];
        for (let b = 0; b < q1; b++) {
          const sb = Q.s[b];
          const m = sa === sb ? 0 : dist(stops.lat[sa], stops.lon[sa], stops.lat[sb], stops.lon[sb]);
          if (m > limit) continue;
          if (cost(a, b, m) > oldT + 60) continue; // never more than a minute slower
          const sc = score(a, b, m);
          if (sc < best.sc - 1) best = { a, b, m, sc };
        }
      }
      if (best.a === pOld && best.b === qOld) continue;
      const delta = cost(best.a, best.b, best.m) - oldT;
      const sa = P.s[best.a], sb = Q.s[best.b];
      const nL1: BusLeg = { ...L1, alight: sa, stops: P.s.slice(p0, best.a + 1), ride: P.t[best.a] - P.t[p0] };
      const changeAt = L1.start + L1.entry + L1.wait + nL1.ride + L1.exit;
      const w: WalkLeg | null = best.m > 15 ? { mode: 'walk', from: this.pt(sa), to: this.pt(sb), seconds: best.m / walk + FIND_STOP_S, metres: best.m, start: changeAt } : null;
      const nL2: BusLeg = { ...L2, board: sb, stops: Q.s.slice(best.b, q1 + 1), ride: Q.t[q1] - Q.t[best.b], start: changeAt + (w ? w.seconds : 0), wait: CHANGE_S + waitQ };
      legs.splice(i1, i2 - i1 + 1, ...[nL1, ...(w ? [w] : []), nL2]);
      // later legs move by the time difference
      const after = legs.indexOf(nL2) + 1;
      for (let k = after; k < legs.length; k++) legs[k] = { ...legs[k], start: legs[k].start + delta } as Leg;
      plan = { ...plan, seconds: plan.seconds + delta };
    }
    return {
      ...plan, legs,
      rides: legs.filter((l) => l.mode === 'bus').length,
      walkMetres: legs.reduce((t, l) => t + (l.mode === 'walk' ? l.metres : 0), 0),
    };
  }

  private pt(s: number): Pt { const st = this.net.stops; return { name: st.name[s], lat: st.lat[s], lon: st.lon[s], stop: s }; }

  private backtrack(k: number, stop: number, total: number, egressM: number, from: { lat: number; lon: number; name?: string }, to: { lat: number; lon: number; name?: string },
    arr: Float64Array[], ptype: Uint8Array[], pa: Int32Array[], pb: Int32Array[], pc: Int32Array[], walk: number): Plan {
    const legs: Leg[] = [];
    const end: Pt = { name: to.name ?? 'Destination', lat: to.lat, lon: to.lon };
    legs.push({ mode: 'walk', from: this.pt(stop), to: end, seconds: egressM / walk, metres: egressM, start: arr[k][stop] });
    let s = stop, r = k;
    while (r >= 0) {
      const type = ptype[r][s];
      if (type === 3) { // walked from another stop this round
        const from = pa[r][s];
        legs.push({ mode: 'walk', from: this.pt(from), to: this.pt(s), seconds: pb[r][s] / walk + (pb[r][s] > 15 ? FIND_STOP_S : 0), metres: pb[r][s], start: arr[r][from] });
        s = from; continue;
      }
      if (type === 2) { // rode a bus
        const p = pa[r][s], P = this.net.patterns[p], bi = pb[r][s], ai = pc[r][s];
        const board = P.s[bi];
        const ride = P.t[ai] - P.t[bi];
        const reachBoard = arr[r - 1][board];
        const entry = this.entry[p], exit = this.exit[p];
        const wait = Math.max(0, arr[r][s] - ride - entry - exit - reachBoard);
        legs.push({ mode: 'bus', route: P.r, m: P.m, entry, exit, dir: P.d, towards: P.to, pattern: p, board, alight: s, stops: P.s.slice(bi, ai + 1), wait, ride, start: reachBoard, headway: this.headwayNow[p] || P.h });
        s = board; r--; continue;
      }
      if (type === 1) { // walked from the origin
        legs.push({ mode: 'walk', from: { name: from.name ?? 'Start', lat: from.lat, lon: from.lon }, to: this.pt(s), seconds: pb[r][s] / walk, metres: pb[r][s], start: 0 });
      }
      break;
    }
    legs.reverse();
    // merge back-to-back walks into one; drop walks under 15 m only when they connect
    // nothing (a change across the same stop pole keeps the bus legs adjacent)
    const merged: Leg[] = [];
    for (const l of legs) {
      const prev = merged[merged.length - 1];
      if (l.mode === 'walk' && prev?.mode === 'walk') {
        merged[merged.length - 1] = { ...prev, to: l.to, seconds: prev.seconds + l.seconds, metres: prev.metres + l.metres };
        continue;
      }
      if (l.mode === 'walk' && l.metres < 15 && prev?.mode === 'bus') {
        // tiny hop between two stop poles: treat as changing at the same stop
        continue;
      }
      merged.push(l);
    }
    return {
      seconds: total,
      rides: merged.filter((l) => l.mode === 'bus').length,
      walkMetres: merged.reduce((t, l) => t + (l.mode === 'walk' ? l.metres : 0), 0),
      legs: merged,
    };
  }
}

// ---------------------------------------------------------------- multi-stop trips
export interface TourPoint { lat: number; lon: number; name?: string }
export interface TourSegment { from: number; to: number; plans: Plan[]; start: number }
export interface Tour { order: number[]; segments: TourSegment[]; seconds: number; optimised: boolean; tried: number; /** a part of the trip had no bus journey */ incomplete?: boolean }

/**
 * Plan start → stops → destination. `dwell[i]` is how long you stay at point i (s).
 * With `optimise`, the in-between stops are re-ordered for the quickest overall trip:
 * travel times between every pair of points come from the planner, then every order
 * of the stops is tried (exact for up to 6 stops; nearest-neighbour + 2-opt above).
 */
export function planTour(router: Router, points: TourPoint[], dwell: number[], o: PlanOptions & { optimise?: boolean }): Tour {
  const n = points.length;
  const mids = Array.from({ length: Math.max(0, n - 2) }, (_, i) => i + 1);
  let order = [0, ...mids, n - 1];
  let tried = 1;
  if (o.optimise && mids.length >= 2) {
    // pairwise fastest door-to-door times (seconds); clock shift is small, ignore it here
    const T: number[][] = Array.from({ length: n }, () => new Array(n).fill(Infinity));
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      if (a === b || b === 0 || a === n - 1) continue;
      const best = router.plan(points[a], points[b], o)[0];
      T[a][b] = best ? best.seconds : Infinity;
    }
    const cost = (ord: number[]) => ord.slice(1).reduce((t, p, i) => t + T[ord[i]][p], 0);
    let bestOrd = order, bestCost = cost(order);
    // shortlist of the cheapest orders by the start-time matrix, re-checked below with real clock times
    const shortlist: { ord: number[]; c: number }[] = [];
    const keep = (ord: number[], c: number) => {
      if (!Number.isFinite(c)) return;
      shortlist.push({ ord, c }); shortlist.sort((x, y) => x.c - y.c); if (shortlist.length > 4) shortlist.pop();
    };
    if (mids.length <= 6) {
      const permute = (arr: number[], k: number) => {
        if (k === arr.length) { tried++; const ord = [0, ...arr, n - 1], c = cost(ord); keep(ord, c); if (c < bestCost) { bestCost = c; bestOrd = ord; } return; }
        for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; permute(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
      };
      permute(mids.slice(), 0);
    } else {
      // greedy, then 2-opt improvement
      const left = new Set(mids); const ord = [0];
      while (left.size) { const last = ord[ord.length - 1]; let nx = -1, bc = Infinity; for (const m of left) if (T[last][m] < bc) { bc = T[last][m]; nx = m; } ord.push(nx); left.delete(nx); }
      ord.push(n - 1);
      let improved = true;
      while (improved) {
        improved = false;
        for (let i = 1; i < ord.length - 2; i++) for (let j = i + 1; j < ord.length - 1; j++) {
          const cand = [...ord.slice(0, i), ...ord.slice(i, j + 1).reverse(), ...ord.slice(j + 1)];
          tried++;
          if (cost(cand) < cost(ord) - 1) { ord.splice(0, ord.length, ...cand); improved = true; }
        }
      }
      bestOrd = ord;
      keep(ord, cost(ord));
    }
    // Times change through the day (fewer buses in the evening, none at some hours), so
    // simulate each shortlisted order — and the order you gave — with the clock moving on,
    // and keep the truly quickest. The result can never be slower than your own order.
    const simulate = (ord: number[]) => {
      let t = 0;
      for (let i = 0; i < ord.length - 1; i++) {
        const abs = o.clock + t;
        const day = o.day === undefined ? undefined : (o.day + Math.floor(abs / 86400)) % 7;
        const best = router.plan(points[ord[i]], points[ord[i + 1]], { ...o, clock: abs % 86400, day })[0];
        if (!best) return Infinity;
        t += best.seconds + (i + 1 < ord.length - 1 ? dwell[ord[i + 1]] ?? 0 : 0);
      }
      return t;
    };
    const given = [0, ...mids, n - 1];
    let pick = given, pickT = simulate(given);
    for (const { ord } of shortlist) {
      if (ord.join() === given.join()) continue;
      const t = simulate(ord);
      if (t < pickT - 60) { pick = ord; pickT = t; }
    }
    void bestOrd;
    order = pick;
  }
  // full plans (with alternatives) for each leg of the chosen order, advancing the clock
  const segments: TourSegment[] = [];
  let t = 0;
  for (let i = 0; i < order.length - 1; i++) {
    const a = order[i], b = order[i + 1];
    const abs = o.clock + t;
    const clock = abs % 86400;
    const day = o.day === undefined ? undefined : (o.day + Math.floor(abs / 86400)) % 7; // past midnight → next day
    const plans = router.options(points[a], points[b], { ...o, clock, day }, 5);
    segments.push({ from: a, to: b, plans, start: t });
    t += (plans[0]?.seconds ?? 0) + (i + 1 < order.length - 1 ? dwell[b] ?? 0 : 0);
  }
  return { order, segments, seconds: t, optimised: !!o.optimise && mids.length >= 2, tried, incomplete: segments.some((sg) => !sg.plans.length) };
}

/** Arrive by `target` (clock seconds): work backwards to the latest departure that makes it. */
export function planTourArriveBy(router: Router, points: TourPoint[], dwell: number[], o: PlanOptions & { optimise?: boolean }): Tour & { departOffset: number } {
  const target = o.clock;
  let dep = target - 45 * 60;
  let tour = planTour(router, points, dwell, { ...o, ...at(dep, o.day) });
  for (let i = 0; i < 3; i++) {
    const next = target - tour.seconds - 120; // aim to arrive 2 min early
    if (Math.abs(next - dep) < 60) break;
    dep = next;
    tour = planTour(router, points, dwell, { ...o, ...at(dep, o.day) });
  }
  return { ...tour, departOffset: dep - target };
}
function at(clock: number, day?: number) {
  let c = clock, d = day;
  while (c < 0) { c += 86400; if (d !== undefined) d = (d + 6) % 7; }
  return { clock: c % 86400, day: d };
}
