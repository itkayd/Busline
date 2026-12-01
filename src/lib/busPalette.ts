// Pale bus colours (issue #3): calm, and never mistakable for a tube or train colour.
// The data (hubs, stops, lines) stores the light palette; the dark-mode tone and the
// deeper map-line tone are worked out here, for palette colours and blends of them alike.
import { hexToRgb, oklabToRgb, rgbToHex, rgbToOklab, type Lab } from './colour';

export const BUS_PALETTE = ['#D9C9A8', '#A9C3D6', '#BEB6D6', '#B5C8AE', '#E3C3A0', '#C4C2BA', '#A8C6C0'];
export const BUS_INK = '#26302E';
export const BUS_PALETTE_DARK = ['#B9A982', '#8FA9BC', '#A29BBF', '#98AE90', '#C6A57F', '#A7A59D', '#8DAAA4'];
export const BUS_INK_DARK = '#1B2120';
/** Routes with no major station on them. */
export const BUS_NEUTRAL = BUS_PALETTE[5];
export const busColour = (i: number, dark: boolean) => (dark ? BUS_PALETTE_DARK : BUS_PALETTE)[i % BUS_PALETTE.length];

const lab = (hex: string) => rgbToOklab(hexToRgb(hex));
const hex = (l: Lab) => rgbToHex(oklabToRgb(l));
const chroma = (l: Lab) => Math.hypot(l[1], l[2]);
// the average change from the light palette to the dark one, for colours in between
const SHIFT = (() => {
  let dl = 0, k = 0;
  BUS_PALETTE.forEach((c, i) => { const a = lab(c), b = lab(BUS_PALETTE_DARK[i]); dl += b[0] - a[0]; k += chroma(b) / Math.max(chroma(a), 1e-6); });
  return { dl: dl / BUS_PALETTE.length, k: k / BUS_PALETTE.length };
})();
const EXACT = new Map(BUS_PALETTE.map((c, i) => [c.toUpperCase(), BUS_PALETTE_DARK[i]]));
const darkCache = new Map<string, string>();
const lineCache = new Map<string, string>();

/** A bus colour as shown in the current theme: the light palette, or its dark-mode tone. */
export function busTone(c: string, dark: boolean): string {
  if (!dark) return c;
  const key = c.toUpperCase();
  let v = EXACT.get(key) ?? darkCache.get(key);
  if (!v) {
    const l = lab(c);
    v = hex([l[0] + SHIFT.dl, l[1] * SHIFT.k, l[2] * SHIFT.k]);
    darkCache.set(key, v);
  }
  return v;
}

/** A bus route line on the map. Pale lines vanish on the light map, so they go a little
 *  deeper there (still well clear of train colours); on the dark map the dark tone reads well. */
export function busLine(c: string, dark: boolean): string {
  if (dark) return busTone(c, true);
  const key = c.toUpperCase();
  let v = lineCache.get(key);
  if (!v) {
    const l = lab(c);
    v = hex([l[0] - 0.13, l[1] * 1.35, l[2] * 1.35]);
    lineCache.set(key, v);
  }
  return v;
}

export const busInk = (dark: boolean) => (dark ? BUS_INK_DARK : BUS_INK);

// The theme the app is drawn in, set by the app root before its children render.
let DARK = false;
export const setBusDark = (dark: boolean) => { DARK = dark; };
export const isBusDark = () => DARK;
/** Shorthand for display code: this bus colour in the current theme. */
export const tone = (c: string) => busTone(c, DARK);
