// A Google-Maps-like look on free OpenFreeMap data: restyle the Liberty style's
// layers with a soft grey/white palette (day) or a blue-grey night palette.
import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';
import { busInk, busTone } from '../lib/busPalette';

interface Palette {
  land: string; residential: string; park: string; wood: string; water: string; waterLabel: string;
  building: string; minor: string; minorCase: string; secondary: string; secondaryCase: string;
  primary: string; primaryCase: string; motorway: string; motorwayCase: string; rail: string;
  path: string; roadLabel: string; placeLabel: string; poiLabel: string; halo: string; hospital: string; school: string;
}

// Quiet base maps (issue #6): the routes and stops are the content, so roads stay muted
// warm greys (no bright yellow) and nothing is blue-tinted except water, softly.
// Day: warm paper #EAE6DE, roads #DDD8CE, parks #DEE3D6.
const DAY: Palette = {
  land: '#EAE6DE', residential: '#E7E3DA', park: '#DEE3D6', wood: '#D8DFCF', water: '#CCD8DC', waterLabel: '#4F6A73',
  building: '#E1DCD3', minor: '#E2DDD4', minorCase: '#DDD8CE', secondary: '#DDD8CE', secondaryCase: '#D3CDC1',
  primary: '#D7D0C3', primaryCase: '#CCC4B5', motorway: '#D0C8B8', motorwayCase: '#C3BAA8', rail: '#D0CABF', path: '#E4E0D8',
  roadLabel: '#5F6A66', placeLabel: '#3B4542', poiLabel: '#5F6A66', halo: '#EAE6DE', hospital: '#E9DEDA', school: '#E6E1D7',
};
// Night: charcoal-green #1B2120, roads #2B3331, parks #202C28, muted labels #7F8B87.
const NIGHT: Palette = {
  land: '#1B2120', residential: '#1D2322', park: '#202C28', wood: '#1F2A26', water: '#17241F', waterLabel: '#7F8B87',
  building: '#222927', minor: '#262E2C', minorCase: '#1B2120', secondary: '#2B3331', secondaryCase: '#1B2120',
  primary: '#313936', primaryCase: '#1B2120', motorway: '#363E3A', motorwayCase: '#1B2120', rail: '#2C3432', path: '#252C2A',
  roadLabel: '#7F8B87', placeLabel: '#A3AEAA', poiLabel: '#7F8B87', halo: '#1B2120', hospital: '#242827', school: '#222927',
};

type Rule = [RegExp, (p: Palette) => Record<string, unknown>];
const RULES: Rule[] = [
  [/^background$/, (p) => ({ 'background-color': p.land })],
  // residential sits above parks in Liberty, so keep it see-through
  [/^landuse_residential$/, (p) => ({ 'fill-color': p.residential, 'fill-opacity': 0.5 })],
  [/^(park|landcover_grass|landuse_pitch|landuse_track|landuse_cemetery)$/, (p) => ({ 'fill-color': p.park, 'fill-opacity': 1 })],
  [/^park_outline$/, (p) => ({ 'line-color': p.park })],
  [/^landcover_wood$/, (p) => ({ 'fill-color': p.wood, 'fill-opacity': 1 })],
  [/^landuse_hospital$/, (p) => ({ 'fill-color': p.hospital })],
  [/^landuse_school$/, (p) => ({ 'fill-color': p.school })],
  [/^water$/, (p) => ({ 'fill-color': p.water })],
  [/^waterway_/, (p) => ({ 'line-color': p.water })],
  [/^(waterway_line_label|water_name_)/, (p) => ({ 'text-color': p.waterLabel, 'text-halo-color': p.halo })],
  // pedestrian areas are a white hatch pattern in Liberty: far too loud at night
  [/^road_area_pattern$/, (p) => ({ 'fill-opacity': p === NIGHT ? 0.08 : 0.45 })],
  [/^building$/, (p) => ({ 'fill-color': p.building, 'fill-outline-color': p.building })],
  [/_(motorway|motorway_link)_casing$/, (p) => ({ 'line-color': p.motorwayCase })],
  [/_(motorway|motorway_link)$/, (p) => ({ 'line-color': p.motorway })],
  [/_(trunk_primary|link)_casing$/, (p) => ({ 'line-color': p.primaryCase })],
  [/_(trunk_primary|link)$/, (p) => ({ 'line-color': p.primary })],
  [/_secondary_tertiary_casing$/, (p) => ({ 'line-color': p.secondaryCase })],
  [/_secondary_tertiary$/, (p) => ({ 'line-color': p.secondary })],
  [/_(minor|street|service_track)_casing$/, (p) => ({ 'line-color': p.minorCase })],
  [/_(minor|street|service_track)$/, (p) => ({ 'line-color': p.minor })],
  [/_(major_rail|transit_rail)(_hatching)?$/, (p) => ({ 'line-color': p.rail })],
  [/_path_pedestrian(_casing)?$/, (p) => ({ 'line-color': p.path })],
  [/^highway-name/, (p) => ({ 'text-color': p.roadLabel, 'text-halo-color': p.halo, 'text-halo-width': 1.5 })],
  [/^poi_/, (p) => ({ 'text-color': p.poiLabel, 'text-halo-color': p.halo })],
  [/^(label_|airport)/, (p) => ({ 'text-color': p.placeLabel, 'text-halo-color': p.halo, 'text-halo-width': 1.5 })],
];

/** Remove the base map's own bus-stop icons and names: our coloured markers replace them.
 *  Rail stations and airports stay. */
export function dropBaseBusStops(style: StyleSpecification): StyleSpecification {
  const layers = style.layers
    .filter((l) => l.id !== 'symbol-transit-bus') // VersaTiles
    .map((l) => (l.id === 'poi_transit' // OpenFreeMap Liberty
      ? ({ ...l, filter: ['match', ['get', 'class'], ['airport', 'rail'], true, false] } as LayerSpecification)
      : /^poi_r\d+$/.test(l.id) && Array.isArray((l as { filter?: unknown }).filter)
        // OpenFreeMap's general POI layers also draw bus stops (class "bus"); drop just those
        ? ({ ...l, filter: ['all', (l as { filter: unknown }).filter, ['!=', ['get', 'class'], 'bus']] } as LayerSpecification)
        : l));
  return { ...style, layers };
}

export function googleLike(style: StyleSpecification, mode: 'light' | 'dark'): StyleSpecification {
  const p = mode === 'dark' ? NIGHT : DAY;
  const layers = style.layers
    // no 3D blocks or relief raster: keep it flat and calm like Google's default view
    .filter((l) => l.type !== 'fill-extrusion' && l.type !== 'raster')
    .map((l) => {
      const rule = RULES.find(([re]) => re.test(l.id));
      if (!rule) return l;
      // only keep properties that belong to this layer type (e.g. text-* for symbols)
      const prefix = l.type === 'symbol' ? 'text-' : `${l.type}-`;
      const paint = Object.fromEntries(Object.entries(rule[1](p)).filter(([k]) => k.startsWith(prefix)));
      return { ...l, paint: { ...(l as { paint?: object }).paint, ...paint } } as LayerSpecification;
    });
  return { ...style, layers };
}

/** Rounded-square bus-stop marker in a given colour with a white bus glyph.
 *  48 px canvas, added at pixelRatio 2 → 24 css px at icon-size 1. */
/** A bus-stop marker: the route's pale colour with a dark bus glyph, rimmed in the map's
 *  surface colour (issue #3: pale fills carry dark ink). */
export function stopIcon(stored: string, dark = false): { width: number; height: number; data: Uint8ClampedArray } {
  const hex = busTone(stored, dark), ink = busInk(dark), rim = dark ? '#232A29' : '#FBFAF7';
  const s = 48, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  if (!('roundRect' in g)) {
    // older Safari: plain rounded path
    (g as CanvasRenderingContext2D & { roundRect: unknown }).roundRect = function (this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
      this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
    };
  }
  // a rim so the marker reads on any base map and over route lines
  g.fillStyle = rim;
  g.beginPath(); g.roundRect(1, 1, s - 2, s - 2, 12); g.fill();
  g.fillStyle = hex;
  g.beginPath(); g.roundRect(4.5, 4.5, s - 9, s - 9, 9); g.fill();
  // bus glyph: body, windscreen, wheels
  g.fillStyle = ink;
  g.beginPath(); g.roundRect(13, 10.5, 22, 24, 5); g.fill();
  g.fillStyle = hex;
  g.beginPath(); g.roundRect(16, 14, 16, 8.5, 1.5); g.fill();
  g.beginPath(); g.arc(18, 28.5, 2.1, 0, Math.PI * 2); g.arc(30, 28.5, 2.1, 0, Math.PI * 2); g.fill();
  g.fillStyle = ink;
  g.beginPath(); g.roundRect(14.5, 33.5, 4.5, 4, 1.2); g.roundRect(29, 33.5, 4.5, 4, 1.2); g.fill();
  const img = g.getImageData(0, 0, s, s);
  return { width: s, height: s, data: img.data };
}
