// Bug reports from the app (issue #8): validation and the GitHub issue they become.
// Pure functions, shared by api/report.ts and its tests. No secrets here.

export const SEVERITIES = ['Broken', 'Annoying', 'Cosmetic'] as const;
export type Severity = (typeof SEVERITIES)[number];
/** Screenshots arrive already shrunk by the app; this caps what the server accepts. */
export const MAX_SCREENSHOT_BYTES = 3_500_000;
export const LIMITS = { what: 2000, expected: 1000, screen: 120 };

export interface ReportContext {
  commit?: string; builtAt?: string;
  device?: string; os?: string; browser?: string;
  theme?: string; viewport?: string; time?: string; timeZone?: string;
  /** rounded, and only when the reporter ticked the box */
  location?: { lat: number; lon: number } | null;
}
export interface Report {
  what: string;
  expected?: string;
  screen?: string;
  severity: Severity;
  context: ReportContext;
  /** data:image/jpeg;base64,… */
  screenshot?: string;
  /** a random id per device, for rate limiting */
  device?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');

/** Check and tidy a report from the app; returns an error message instead when it's unusable. */
export function parseReport(body: unknown): Report | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Expected a JSON object.' };
  const b = body as Record<string, unknown>;
  const what = str(b.what, LIMITS.what);
  if (what.length < 3) return { error: 'Please say what happened.' };
  const severity = SEVERITIES.includes(b.severity as Severity) ? (b.severity as Severity) : 'Annoying';
  const c = (b.context && typeof b.context === 'object' ? b.context : {}) as Record<string, unknown>;
  const loc = c.location as { lat?: unknown; lon?: unknown } | null | undefined;
  const location = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lon)
    // never more precise than ~100 m, whatever the app sent
    ? { lat: Math.round(Number(loc.lat) * 1000) / 1000, lon: Math.round(Number(loc.lon) * 1000) / 1000 }
    : null;
  let screenshot: string | undefined;
  if (typeof b.screenshot === 'string' && b.screenshot) {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.screenshot)) return { error: 'The screenshot must be a JPEG, PNG or WebP image.' };
    if (b.screenshot.length * 0.75 > MAX_SCREENSHOT_BYTES) return { error: 'The screenshot is too big.' };
    screenshot = b.screenshot;
  }
  const ctx = (k: string, max = 80) => str(c[k], max) || undefined;
  return {
    what, expected: str(b.expected, LIMITS.expected) || undefined, screen: str(b.screen, LIMITS.screen) || undefined, severity,
    context: {
      commit: ctx('commit', 40), builtAt: ctx('builtAt', 40), device: ctx('device'), os: ctx('os'), browser: ctx('browser'),
      theme: ctx('theme', 20), viewport: ctx('viewport', 40), time: ctx('time', 40), timeZone: ctx('timeZone', 40), location,
    },
    screenshot, device: str(b.device, 64) || undefined,
  };
}

/** Text a reporter typed, made safe for an issue: no @-mentions (they'd notify people),
 *  no raw HTML, and quoted so it can't pose as part of the template. */
export function quote(text: string): string {
  return text
    .replace(/@(?=[A-Za-z0-9-])/g, '@\u200b')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .split('\n').map((l) => `> ${l}`).join('\n');
}
const cell = (s: string | undefined) => (s ? s.replace(/\|/g, '\\|').replace(/@/g, '@\u200b').replace(/[<>\n]/g, ' ') : '—');

export const labelsFor = (r: Report) => ['bug', 'claude-code', 'from-app', `severity:${r.severity.toLowerCase()}`];

/** The issue title and body. */
export function formatIssue(r: Report, screenshotUrl?: string | null): { title: string; body: string; labels: string[] } {
  const first = r.what.split('\n')[0].replace(/@/g, '@\u200b');
  const title = `Bug: ${first.length > 80 ? first.slice(0, 77) + '…' : first}`;
  const c = r.context;
  const rows: [string, string | undefined][] = [
    ['Severity', r.severity],
    ['Screen', r.screen],
    ['App version', c.commit ? `${c.commit}${c.builtAt ? ` (built ${c.builtAt.slice(0, 16).replace('T', ' ')} UTC)` : ''}` : undefined],
    ['Device', [c.device, c.os].filter(Boolean).join(' · ') || undefined],
    ['Browser', c.browser],
    ['Theme', c.theme],
    ['Viewport', c.viewport],
    ['Time', c.time ? `${c.time}${c.timeZone ? ` (${c.timeZone})` : ''}` : undefined],
    ['Location', c.location ? `${c.location.lat}, ${c.location.lon} (rough, shared by the reporter)` : 'not shared'],
  ];
  const body = [
    '### What happened',
    quote(r.what),
    '',
    '### What I expected',
    r.expected ? quote(r.expected) : '_Not given._',
    '',
    '### Details',
    '| | |',
    '|---|---|',
    ...rows.map(([k, v]) => `| ${k} | ${cell(v)} |`),
    '',
    '### Screenshot',
    screenshotUrl ? `![Screenshot from the app](${screenshotUrl})` : r.screenshot ? '_A screenshot was sent but couldn’t be attached._' : '_None._',
    '',
    '---',
    '_Sent from Busline’s **Report a bug** sheet. Claude Code: see `BUGS.md`._',
  ].join('\n');
  return { title, body, labels: labelsFor(r) };
}
