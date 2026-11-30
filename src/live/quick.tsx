// Home quick panel (Home/Work/Places shortcuts, quick tiles, recent trips, favourites,
// your impact) and the All routes and Places screens.
import { useMemo, useState } from 'react';
import { ArrowLeft, Briefcase, ChevronRight, Clock, Home, Leaf, Map as MapIcon, MapPin, Moon, Network, Plus, Search, Star, TriangleAlert, X } from 'lucide-react';
import { NEUTRAL } from '../lib/colour';
import { badgeStyle, lineLabel, routeSort, type Data } from '../lib/data';
import { useStore, type Place } from '../store/store';
import { addPlace, formatCo2, removePlace, removeRecent, setHome, setWork, toggleRoute, useFavs } from './favs';
import { PlacePicker } from './journey';
import { recentRoutes, useIssues, usePlans } from './plans';

const badge = (data: Data, id: string) => { const r = data.routes.get(id); return r?.via[0] ? data.hubs.get(r.via[0])!.colour! : NEUTRAL; };
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/** "Set Home" / "Set Work" picker shown in place of the panel. */
function useSetter(data: Data) {
  const [setting, setSetting] = useState<null | 'home' | 'work' | 'place'>(null);
  const [label, setLabel] = useState('');
  const picker = setting && (
    <div className="pickwrap">
      {setting === 'place' && (
        <input className="labelin" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name it, e.g. Gym, Mum’s, Office" aria-label="Place name" />
      )}
      <PlacePicker data={data} title={setting === 'home' ? 'Set Home: search a stop or place' : setting === 'work' ? 'Set Work: search a stop or place' : 'Search a stop or place to save'}
        allowMe={false}
        onClose={() => setSetting(null)}
        onPick={(p) => {
          if (p) { if (setting === 'home') setHome(p); else if (setting === 'work') setWork(p); else addPlace(label.trim() || p.name, p); }
          setSetting(null); setLabel('');
        }} />
    </div>
  );
  return { picker, setSetting };
}

export function QuickShortcuts({ data }: { data: Data }) {
  const f = useFavs();
  const { openJourney, openPlaces } = useStore();
  const { picker, setSetting } = useSetter(data);
  if (picker) return picker;
  const go = (p: Place | undefined, which: 'home' | 'work') => (p ? openJourney(p) : setSetting(which));
  return (
    <nav className="shortcuts" aria-label="Shortcuts">
        <button className="sc main" onClick={() => go(f.home, 'home')}>
          <span className="sc-ico"><Home size={20} aria-hidden="true" /></span>
          <span className="sc-text"><b>{f.home ? 'Get me home' : 'Set Home'}</b><small>{f.home ? f.home.name : 'One tap home, any time'}</small></span>
        </button>
        <button className="sc" onClick={() => go(f.work, 'work')} aria-label={f.work ? `Go to work: ${f.work.name}` : 'Set Work'}>
          <span className="sc-ico"><Briefcase size={19} aria-hidden="true" /></span><b>Work</b>
        </button>
        <button className="sc" onClick={openPlaces}>
          <span className="sc-ico"><Star size={19} aria-hidden="true" /></span><b>Places</b>
        </button>
      </nav>
  );
}

export function QuickPanel({ data, nearbyLines }: { data: Data; nearbyLines: string[] }) {
  const f = useFavs();
  const plans = usePlans();
  const { openJourney, openRoutes, openUpdates, openPlaces, openRoute, openPlace, setMode } = useStore();
  const { picker, setSetting } = useSetter(data);
  const yourLines = useMemo(() => [...new Set([...plans.flatMap((p) => p.last?.routes ?? []), ...recentRoutes(), ...f.routes])], [plans, f.routes]);
  const issues = useIssues([...new Set([...yourLines, ...nearbyLines])]).filter((i) => i.now);
  const issueLines = new Set(issues.map((i) => i.line)).size;
  if (picker) return picker;
  return (
    <>
      <h4 className="sec qexplore">Explore</h4>
      <div className="tiles">
        <button className="tile" onClick={() => openRoutes('day')}><MapIcon size={22} aria-hidden="true" /><span>All routes</span></button>
        <button className="tile" onClick={() => openRoutes('night')}><Moon size={22} aria-hidden="true" /><span>Night buses</span></button>
        <button className="tile" onClick={() => openRoutes('fav')}><Star size={22} aria-hidden="true" /><span>Favourites</span>{f.routes.length + f.stops.length > 0 && <i className="tile-n quiet">{f.routes.length + f.stops.length}</i>}</button>
        <button className="tile" onClick={openUpdates}><TriangleAlert size={22} aria-hidden="true" /><span>Issues</span>{issueLines > 0 && <i className="tile-n">{issueLines}</i>}</button>
        <button className="tile" onClick={() => setMode('schematic')}><Network size={22} aria-hidden="true" /><span>Schematic</span></button>
        <button className="tile" onClick={() => setSetting('place')}><Plus size={22} aria-hidden="true" /><span>Save a place</span></button>
      </div>

      {f.recents.length > 0 && (
        <section className="qsec">
          <h4 className="sec"><Clock size={15} aria-hidden="true" /> Recent trips</h4>
          {f.recents.slice(0, 3).map((r) => (
            <div key={r.to.name} className="recent">
              <button className="recent-main" onClick={() => openJourney(r.to)}>
                <span className="recent-text"><b>To {r.to.name}</b>
                  <span className="rbadges">{r.routes.slice(0, 5).map((x) => <span key={x} className="cbadge" style={badgeStyle(data, x)}>{lineLabel(x)}</span>)}<small>about {r.minutes} min</small></span>
                </span>
                <span className="recent-when">{ago(r.at)}<ChevronRight size={17} aria-hidden="true" /></span>
              </button>
              <button className="iconbtn ghost" aria-label={`Forget trip to ${r.to.name}`} onClick={() => removeRecent(r.to.name)}><X size={16} /></button>
            </div>
          ))}
        </section>
      )}

      {(f.routes.length > 0 || f.stops.length > 0) && (
        <section className="qsec">
          <h4 className="sec"><Star size={15} aria-hidden="true" /> Favourites</h4>
          <div className="favrow">
            {f.routes.sort(routeSort).map((r) => <button key={r} className="cbadge big" style={{ background: badge(data, r) }} onClick={() => openRoute(r)}>{r}</button>)}
            {f.stops.map((s) => <button key={s.hub} className="favstop" onClick={() => openPlace(s.hub)}><MapPin size={14} aria-hidden="true" />{s.name}</button>)}
          </div>
        </section>
      )}

      {f.stats.trips > 0 && (
        <section className="impact" aria-label="Your impact">
          <span className="impact-ico"><Leaf size={22} aria-hidden="true" /></span>
          <span><b>{formatCo2(f.stats.co2g)} CO₂ saved</b><small>{f.stats.trips} live trip{f.stats.trips === 1 ? '' : 's'}, {f.stats.km.toFixed(1)} km by public transport instead of a car</small></span>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- All routes
export function RoutesScreen({ data, filter: initial }: { data: Data; filter?: 'day' | 'night' | 'tram' | 'fav' }) {
  const { back, openRoute } = useStore();
  const f = useFavs();
  const [tab, setTab] = useState<'day' | 'night' | 'fav'>(initial === 'night' ? 'night' : initial === 'fav' ? 'fav' : 'day');
  const [q, setQ] = useState('');
  const all = useMemo(() => [...data.routes.values()].sort((a, b) => routeSort(a.id, b.id)), [data]);
  const qq = q.trim().toLowerCase();
  const list = all.filter((r) => (tab === 'night' ? r.night : tab === 'fav' ? f.routes.includes(r.id) : !r.night && !r.school))
    .filter((r) => !qq || r.id.toLowerCase().startsWith(qq) || r.a.toLowerCase().includes(qq) || r.b.toLowerCase().includes(qq));
  return (
    <>
      <div className="shead">
        <button className="iconbtn ghost" aria-label="Back" onClick={back}><ArrowLeft size={22} /></button>
        <div className="shead-main"><span className="shead-text"><b>All routes</b><small>{all.length} bus routes in London</small></span></div>
      </div>
      <div className="dirtabs" role="tablist" aria-label="Route type">
        {([['day', 'Day'], ['night', 'Night'], ['fav', `Starred (${f.routes.length})`]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="nsearch slim">
        <Search size={18} aria-hidden="true" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Route number or place" aria-label="Filter routes" />
      </div>
      <div className="nlist" data-vaul-no-drag>
        {tab === 'fav' && !f.routes.length && <p className="empty">Tap the star on any route to keep it here.</p>}
        {list.slice(0, 200).map((r) => (
          <div key={r.id} className="routerow">
            <button className="result" onClick={() => openRoute(r.id)}>
              <span className="cbadge" style={{ background: badge(data, r.id) }}>{r.id}</span>
              <span className="result-text">{r.a} ↔ {r.b}</span>
            </button>
            <button className={`starbtn${f.routes.includes(r.id) ? ' on' : ''}`} aria-pressed={f.routes.includes(r.id)} aria-label={`Star route ${r.id}`} onClick={() => toggleRoute(r.id)}><Star size={18} /></button>
          </div>
        ))}
        {list.length > 200 && <p className="fineprint">Showing 200 of {list.length}. Type to narrow down.</p>}
        {qq && !list.length && <p className="empty">No routes match “{q}”.</p>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Places
export function PlacesScreen({ data }: { data: Data }) {
  const { back, openJourney } = useStore();
  const f = useFavs();
  const { picker, setSetting } = useSetter(data);
  if (picker) return picker;
  const Row = ({ icon, label, p, onSet, onRemove }: { icon: React.ReactNode; label: string; p?: Place; onSet: () => void; onRemove?: () => void }) => (
    <div className="placerow">
      <button className="result" onClick={() => (p ? openJourney(p) : onSet())}>
        <span className="sc-ico">{icon}</span>
        <span className="result-text">{label}<small>{p ? p.name : 'Not set: tap to choose'}</small></span>
      </button>
      {p && <button className="ghostbtn" onClick={onSet}>Change</button>}
      {p && onRemove && <button className="iconbtn ghost" aria-label={`Remove ${label}`} onClick={onRemove}><X size={17} /></button>}
    </div>
  );
  return (
    <>
      <div className="shead">
        <button className="iconbtn ghost" aria-label="Back" onClick={back}><ArrowLeft size={22} /></button>
        <div className="shead-main"><span className="shead-text"><b>Your places</b><small>Tap one to plan the way there</small></span></div>
      </div>
      <div className="nlist" data-vaul-no-drag>
        <Row icon={<Home size={19} />} label="Home" p={f.home} onSet={() => setSetting('home')} onRemove={() => setHome(undefined)} />
        <Row icon={<Briefcase size={18} />} label="Work" p={f.work} onSet={() => setSetting('work')} onRemove={() => setWork(undefined)} />
        {f.places.map((x) => <Row key={x.id} icon={<Star size={18} />} label={x.label} p={x.place} onSet={() => setSetting('place')} onRemove={() => removePlace(x.id)} />)}
        <button className="se-add" onClick={() => setSetting('place')}><Plus size={17} aria-hidden="true" /> Save a place</button>
        <p className="fineprint">Saved on this device only.</p>
      </div>
    </>
  );
}
