// A Google-Maps-like look on free OpenFreeMap data: restyle the Liberty style's
// layers with a soft grey/white palette (day) or a blue-grey night palette.
import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';

interface Palette {
  land: string; residential: string; park: string; wood: string; water: string; waterLabel: string;
  building: string; minor: string; minorCase: string; secondary: string; secondaryCase: string;
  primary: string; primaryCase: string; motorway: string; motorwayCase: string; rail: string;
  path: string; roadLabel: string; placeLabel: string; poiLabel: string; halo: string; hospital: string; school: string;
}

// Day: warm paper to match the app (#F4F1EC); soft amber main roads.
const DAY: Palette = {
  land: '#F4F1EC', residential: '#F0EDE7', park: '#D3E7D2', wood: '#CAE1C8', water: '#B3D4E8', waterLabel: '#3F6F94',
  building: '#E7E3DC', minor: '#FDFCFA', minorCase: '#DDD8CF', secondary: '#FDFCFA', secondaryCase: '#D6D0C6',
  primary: '#F5E4B5', primaryCase: '#E2CB8E', motorway: '#F0CE8C', motorwayCase: '#D3AF68', rail: '#CBC6BE', path: '#FDFCFA',
  roadLabel: '#5F6A66', placeLabel: '#3B4542', poiLabel: '#66706C', halo: '#FBFAF7', hospital: '#F4E3DF', school: '#EEEAE1',
};
// Night: charcoal-green to match the app (#1B2120), not black or blue-grey; quiet roads.
const NIGHT: Palette = {
  land: '#1E2524', residential: '#212827', park: '#223029', wood: '#212E28', water: '#18282D', waterLabel: '#7C9BA1',
  building: '#272F2D', minor: '#2D3634', minorCase: '#1B2120', secondary: '#343E3B', secondaryCase: '#1B2120',
  primary: '#45473B', primaryCase: '#1B2120', motorway: '#555140', motorwayCase: '#1B2120', rail: '#38423F', path: '#2F3836',
  roadLabel: '#9AA5A1', placeLabel: '#CBD3D0', poiLabel: '#8D9894', halo: '#1B2120', hospital: '#2D2F2D', school: '#283030',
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
export function stopIcon(hex: string): { width: number; height: number; data: Uint8ClampedArray } {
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
  // white rim so the marker reads on any base map and over route lines
  g.fillStyle = '#FFFFFF';
  g.beginPath(); g.roundRect(1, 1, s - 2, s - 2, 12); g.fill();
  g.fillStyle = hex;
  g.beginPath(); g.roundRect(4.5, 4.5, s - 9, s - 9, 9); g.fill();
  // bus glyph: body, windscreen, wheels
  g.fillStyle = '#FFFFFF';
  g.beginPath(); g.roundRect(13, 10.5, 22, 24, 5); g.fill();
  g.fillStyle = hex;
  g.beginPath(); g.roundRect(16, 14, 16, 8.5, 1.5); g.fill();
  g.beginPath(); g.arc(18, 28.5, 2.1, 0, Math.PI * 2); g.arc(30, 28.5, 2.1, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#FFFFFF';
  g.beginPath(); g.roundRect(14.5, 33.5, 4.5, 4, 1.2); g.roundRect(29, 33.5, 4.5, 4, 1.2); g.fill();
  const img = g.getImageData(0, 0, s, s);
  return { width: s, height: s, data: img.data };
}
