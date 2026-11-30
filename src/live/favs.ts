// On-device personal data: Home/Work and saved places, favourite routes and stops,
// recent trips, and the CO2 you've saved by taking the bus. Stored in localStorage only.
import { useEffect, useState } from 'react';
import type { Place } from '../store/store';

export interface SavedPlace { id: string; label: string; place: Place }
export interface FavStop { hub: string; name: string }
export interface Recent { to: Place; routes: string[]; minutes: number; at: number }
export interface Stats { trips: number; km: number; co2g: number }
interface Favs { home?: Place; work?: Place; places: SavedPlace[]; routes: string[]; stops: FavStop[]; recents: Recent[]; stats: Stats }

const KEY = 'busline.favs.v1';
const empty = (): Favs => ({ places: [], routes: [], stops: [], recents: [], stats: { trips: 0, km: 0, co2g: 0 } });
const read = (): Favs => { try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); } };
const listeners = new Set<() => void>();
function write(f: Favs) { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* private mode */ } listeners.forEach((l) => l()); }
const update = (fn: (f: Favs) => void) => { const f = read(); fn(f); write(f); };

export function useFavs(): Favs {
  const [f, setF] = useState(read);
  useEffect(() => { const on = () => setF(read()); listeners.add(on); window.addEventListener('storage', on); return () => { listeners.delete(on); window.removeEventListener('storage', on); }; }, []);
  return f;
}

export const setHome = (p: Place | undefined) => update((f) => { f.home = p; });
export const setWork = (p: Place | undefined) => update((f) => { f.work = p; });
export const addPlace = (label: string, place: Place) => update((f) => { f.places = [...f.places.filter((x) => x.place.name !== place.name), { id: `pl${Date.now().toString(36)}`, label, place }]; });
export const removePlace = (id: string) => update((f) => { f.places = f.places.filter((x) => x.id !== id); });
export const toggleRoute = (id: string) => update((f) => { f.routes = f.routes.includes(id) ? f.routes.filter((x) => x !== id) : [...f.routes, id]; });
export const toggleStop = (s: FavStop) => update((f) => { f.stops = f.stops.some((x) => x.hub === s.hub) ? f.stops.filter((x) => x.hub !== s.hub) : [...f.stops, s]; });

/** Remember a planned trip (most recent first, one per destination). */
export const pushRecent = (r: Omit<Recent, 'at'>) => update((f) => {
  f.recents = [{ ...r, at: Date.now() }, ...f.recents.filter((x) => x.to.name !== r.to.name)].slice(0, 6);
});
export const removeRecent = (name: string) => update((f) => { f.recents = f.recents.filter((x) => x.to.name !== name); });

// ---------------------------------------------------------------- CO2
// UK Government GHG conversion factors (DESNZ, passenger transport, kg CO2e per
// passenger-km): average car 0.170 (per vehicle-km, one occupant), London bus 0.079,
// light rail and tram 0.029. Saving = what the same distance would emit by car.
// Underground 0.028 and National Rail 0.035: trains use 0.032 as a blend.
const CAR = 0.170, BUS = 0.079, TRAM = 0.029, TRAIN = 0.032;
/** Record a completed trip: distance ridden by bus, tram and train, in km. */
export const recordTrip = (busKm: number, tramKm: number, trainKm = 0) => update((f) => {
  const km = busKm + tramKm + trainKm;
  if (km < 0.2) return;
  f.stats = { trips: f.stats.trips + 1, km: f.stats.km + km, co2g: f.stats.co2g + Math.round(((CAR - BUS) * busKm + (CAR - TRAM) * tramKm + (CAR - TRAIN) * trainKm) * 1000) };
});
export const formatCo2 = (g: number) => (g >= 1000 ? `${(g / 1000).toFixed(g >= 10000 ? 0 : 1)} kg` : `${Math.round(g)} g`);

/** Length of a [lon, lat] path in km. */
export function pathKm(path: [number, number][]) {
  let m = 0;
  for (let i = 1; i < path.length; i++) {
    const [lo1, la1] = path[i - 1], [lo2, la2] = path[i];
    m += Math.hypot((lo2 - lo1) * 111320 * Math.cos(((la1 + la2) / 2) * Math.PI / 180), (la2 - la1) * 110540);
  }
  return m / 1000;
}

// ---------------------------------------------------------------- sharing
/** Share a link (native share sheet, or copy to clipboard). Returns what happened. */
export async function share(title: string, params: Record<string, string>): Promise<'shared' | 'copied' | 'failed'> {
  const url = `${location.origin}/?${new URLSearchParams(params).toString()}`;
  try {
    if (navigator.share) { await navigator.share({ title, url }); return 'shared'; }
    await navigator.clipboard.writeText(url); return 'copied';
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'shared';
    try { await navigator.clipboard.writeText(url); return 'copied'; } catch { return 'failed'; }
  }
}
