// Checks on the calm theme (src/styles/calm.css): text contrast in light and dark, the
// system dark setting matching the manual dark toggle, and line badges staying readable
// after the dark-mode desaturation. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, hexToRgb, rgbToHex, NEUTRAL } from '../src/lib/colour.ts';
import { RAIL } from '../src/lib/lines.ts';
import { TRAM_COLOUR } from '../src/lib/data.ts';
import { BUS_INK_DARK, busTone } from '../src/lib/busPalette.ts';
import { mix } from '../src/lib/colour.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'src', 'styles', 'calm.css'), 'utf8');
const hubs: { colour?: string }[] = JSON.parse(readFileSync(join(root, 'public', 'data', 'hubs.json'), 'utf8'));

/** The custom properties declared in the first block after `selector`. */
function tokens(selector: string): Record<string, string> {
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `${selector} not found in calm.css`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const light = tokens(':root {');
const dark = tokens(':root[data-theme="dark"]');
const systemDark = tokens(':root:not([data-theme="light"])');

for (const [name, t] of [['light', light], ['dark', dark]] as const) {
  test(`${name}: text is at least 4.5:1 on every background`, () => {
    for (const fg of ['ink', 'muted', 'accent']) for (const bg of ['paper', 'surface', 'row']) {
      const c = contrast(t[fg], t[bg]);
      assert.ok(c >= 4.5, `${name} ${fg} ${t[fg]} on ${bg} ${t[bg]}: ${c.toFixed(2)}`);
    }
    assert.ok(contrast(t['on-accent'], t.accent) >= 4.5, `${name} on-accent`);
    assert.ok(contrast(t.live, t.surface) >= 3, `${name} live icon`);
  });
}

test('system dark mode and the dark toggle give the same colours', () => {
  assert.deepEqual(systemDark, dark);
});

// CSS filter: saturate(s), applied to the badge and its text alike
const saturate = (hex: string, s: number) => {
  const [r, g, b] = hexToRgb(hex);
  const m = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
  return rgbToHex(m.map((row) => Math.min(1, Math.max(0, row[0] * r + row[1] * g + row[2] * b))) as [number, number, number]);
};

test('dark mode: softened line badges keep 4.5:1 text', () => {
  const s = Number(/saturate\(([\d.]+)\)/.exec(css)?.[1] ?? 1);
  const pairs: [string, string, string][] = [
    ...Object.values(RAIL).map((m) => [m.name, m.colour, m.ink] as [string, string, string]),
    ...[...new Set(hubs.map((h) => h.colour).filter(Boolean) as string[])].map((c) => ['bus', busTone(c, true), BUS_INK_DARK] as [string, string, string]),
    ['neutral', NEUTRAL, '#FFFFFF'], ['tram', TRAM_COLOUR, '#FFFFFF'],
  ];
  const bad = pairs.filter(([, bg, fg]) => contrast(saturate(bg, s), saturate(fg, s)) < 4.5)
    .map(([n, bg, fg]) => `${n} ${bg}/${fg} ${contrast(saturate(bg, s), saturate(fg, s)).toFixed(2)}`);
  assert.deepEqual(bad, []);
});

test('dark mode: warning chips are readable', () => {
  const m = /\.issuechip \{ background: (#\w+); color: (#\w+); \}/.exec(css);
  assert.ok(m, 'dark issuechip rule');
  assert.ok(contrast(m[1], m[2]) >= 4.5, `issuechip ${contrast(m[1], m[2]).toFixed(2)}`);
});

test('Set Home tint and the diversions banner keep normal ink text readable', () => {
  for (const [name, t] of [['light', light], ['dark', dark]] as const) {
    // .sc.main: accent 20% over surface (color-mix in sRGB ≈ OKLab mix for these tones)
    const tint = mix(t.surface, t.accent, 0.2);
    assert.ok(contrast(t.ink, tint) >= 4.5, `${name} Set Home ${contrast(t.ink, tint).toFixed(2)}`);
    assert.ok(contrast(t.ink, t.notice) >= 4.5, `${name} banner text`);
    assert.ok(contrast(t['notice-icon'], t.notice) >= 3, `${name} banner icon`);
  }
});
