// Google's encoded polyline format (precision 5) for [lon, lat] points: about a
// quarter of the size of the same points as JSON numbers.
type Pt = [number, number];

export function encode(pts: Pt[]): string {
  let out = '', plat = 0, plon = 0;
  const put = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    while (x >= 0x20) { out += String.fromCharCode((0x20 | (x & 0x1f)) + 63); x >>= 5; }
    out += String.fromCharCode(x + 63);
  };
  for (const [lon, lat] of pts) {
    const la = Math.round(lat * 1e5), lo = Math.round(lon * 1e5);
    put(la - plat); put(lo - plon);
    plat = la; plon = lo;
  }
  return out;
}

export function decode(s: string): Pt[] {
  const out: Pt[] = [];
  let i = 0, lat = 0, lon = 0;
  const get = () => {
    let shift = 0, x = 0, b: number;
    do { b = s.charCodeAt(i++) - 63; x |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    return x & 1 ? ~(x >> 1) : x >> 1;
  };
  while (i < s.length) { lat += get(); lon += get(); out.push([lon / 1e5, lat / 1e5]); }
  return out;
}
