// Trains and trams: names, modes and TfL's official line colours (so a badge looks
// like the signs at the station). Buses keep Busline's own colours.
export type Mode = 'bus' | 'tram' | 'tube' | 'dlr' | 'overground' | 'elizabeth-line' | 'national-rail';
export interface LineMeta { id: string; name: string; short: string; mode: Mode; colour: string; ink: string }

const DARK = '#16201E', WHITE = '#FFFFFF';
const L = (id: string, name: string, short: string, mode: Mode, colour: string, ink = WHITE): LineMeta => ({ id, name, short, mode, colour, ink });

export const RAIL: Record<string, LineMeta> = Object.fromEntries([
  L('bakerloo', 'Bakerloo line', 'Bakerloo', 'tube', '#A45A2A'),
  L('central', 'Central line', 'Central', 'tube', '#DA291C'),
  L('circle', 'Circle line', 'Circle', 'tube', '#FFCD00', DARK),
  L('district', 'District line', 'District', 'tube', '#007A33'),
  L('hammersmith-city', 'Hammersmith & City line', 'H&C', 'tube', '#E89CAE', DARK),
  L('jubilee', 'Jubilee line', 'Jubilee', 'tube', '#7C878E', DARK),
  L('metropolitan', 'Metropolitan line', 'Met', 'tube', '#840B55'),
  L('northern', 'Northern line', 'Northern', 'tube', '#000000'),
  L('piccadilly', 'Piccadilly line', 'Piccadilly', 'tube', '#10069F'),
  L('victoria', 'Victoria line', 'Victoria', 'tube', '#00A3E0', DARK),
  L('waterloo-city', 'Waterloo & City line', 'W&C', 'tube', '#6ECEB2', DARK),
  L('dlr', 'DLR', 'DLR', 'dlr', '#00AFAD', DARK),
  L('elizabeth', 'Elizabeth line', 'Elizabeth', 'elizabeth-line', '#6950A1'),
  L('liberty', 'Liberty line', 'Liberty', 'overground', '#676767'),
  L('lioness', 'Lioness line', 'Lioness', 'overground', '#FAA61A', DARK),
  L('mildmay', 'Mildmay line', 'Mildmay', 'overground', '#006FE6'),
  L('suffragette', 'Suffragette line', 'Suffragette', 'overground', '#18A95D', DARK),
  L('weaver', 'Weaver line', 'Weaver', 'overground', '#9B0058'),
  L('windrush', 'Windrush line', 'Windrush', 'overground', '#DC241F'),
  L('TRAM', 'tram', 'Tram', 'tram', '#2F7A22'),
  ...([
    ['c2c', 'c2c'], ['chiltern-railways', 'Chiltern'], ['greater-anglia', 'Greater Anglia'], ['great-northern', 'Great Northern'],
    ['great-western-railway', 'GWR'], ['southeastern', 'Southeastern'], ['southern', 'Southern'], ['south-western-railway', 'SWR'],
    ['thameslink', 'Thameslink'], ['gatwick-express', 'Gatwick Express'], ['heathrow-express', 'Heathrow Express'],
  ] as const).map(([id, short]) => L(id, `${short} (National Rail)`, short, 'national-rail', '#3D4A47')),
].map((m) => [m.id, m]));

export const railMeta = (id: string | null | undefined): LineMeta | undefined => (id ? RAIL[id] ?? (id.toUpperCase() === 'TRAM' ? RAIL.TRAM : undefined) : undefined);
export const isRail = (id: string | null | undefined) => { const m = railMeta(id); return !!m && m.mode !== 'tram'; };

/** What a vehicle is called: "bus", "tram", "train". */
export const vehicleWord = (id: string | null | undefined) => { const m = railMeta(id)?.mode; return !m ? 'bus' : m === 'tram' ? 'tram' : 'train'; };
/** "Victoria line", "Mildmay line", "Southern", "bus 25". */
export const lineName = (id: string) => railMeta(id)?.name.replace(' (National Rail)', '') ?? `bus ${id}`;
export const MODE_NAME: Record<Mode, string> = {
  bus: 'Bus', tram: 'Tram', tube: 'Underground', dlr: 'DLR', overground: 'Overground', 'elizabeth-line': 'Elizabeth line', 'national-rail': 'National Rail',
};
