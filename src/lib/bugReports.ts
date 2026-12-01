// Sending bug reports (issue #8): POST /api/report, or keep them on the device until the
// app is back online. At most 10 reports an hour from one device.
import { useStore } from '../store/store';

export type Severity = 'Broken' | 'Annoying' | 'Cosmetic';
export interface BugReport {
  what: string; expected?: string; screen?: string; severity: Severity;
  context: Record<string, unknown>;
  screenshot?: string;
  device?: string;
}

const QUEUE = 'busline.bugQueue.v1';
const SENT = 'busline.bugSent.v1';
const DEVICE = 'busline.deviceId.v1';
export const PER_HOUR = 10;
/** Pick-a-file limit; the picture is shrunk before it's sent. */
export const MAX_PICK_BYTES = 5 * 1024 * 1024;

const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/** A random id for this device (not linked to the person), so the server can rate-limit. */
export function deviceId(): string {
  let id = read<string>(DEVICE, '');
  if (!id) { id = crypto.randomUUID(); write(DEVICE, id); }
  return id;
}

/** Reports sent (or queued) in the last hour from this device. */
export function sentLastHour(): number {
  return read<number[]>(SENT, []).filter((t) => Date.now() - t < 3_600_000).length;
}
const noteSent = () => write(SENT, [...read<number[]>(SENT, []).filter((t) => Date.now() - t < 3_600_000), Date.now()]);

export type SendResult = { status: 'sent'; number?: number; url?: string } | { status: 'queued' } | { status: 'error'; message: string };

async function post(r: BugReport): Promise<Response> {
  return fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r), signal: AbortSignal.timeout(20_000) });
}

/** Send now; if the network is down, keep it and send later. */
export async function sendReport(r: BugReport): Promise<SendResult> {
  if (sentLastHour() >= PER_HOUR) return { status: 'error', message: `That’s ${PER_HOUR} reports in an hour from this phone. Please try again later.` };
  const report = { ...r, device: deviceId() };
  if (!navigator.onLine) return queue(report);
  try {
    const res = await post(report);
    if (res.ok) { noteSent(); const d = await res.json().catch(() => ({})); return { status: 'sent', number: d.number, url: d.url }; }
    // the server is up but said no (or isn't set up for reports): say why rather than retrying forever
    if ((res.status >= 400 && res.status < 500) || res.status === 503) {
      const d = await res.json().catch(() => ({}));
      return { status: 'error', message: d.error ?? `The server said ${res.status}.` };
    }
    return queue(report); // 5xx: try again later
  } catch {
    return queue(report);
  }
}

function queue(r: BugReport): SendResult {
  const q = read<BugReport[]>(QUEUE, []);
  // a screenshot can be too big for this phone's storage: keep the words at least
  if (!write(QUEUE, [...q, r]) && !write(QUEUE, [...q, { ...r, screenshot: undefined }])) return { status: 'error', message: 'Couldn’t save the report on this phone.' };
  noteSent();
  return { status: 'queued' };
}

export const queuedCount = () => read<BugReport[]>(QUEUE, []).length;

let flushing = false;
/** Send anything saved while offline. Safe to call often. */
export async function flushQueue(): Promise<number> {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (;;) {
      const q = read<BugReport[]>(QUEUE, []);
      if (!q.length) break;
      let res: Response;
      try { res = await post(q[0]); } catch { break; } // still offline
      if (!res.ok && res.status >= 500) break; // server trouble: later
      // sent, or refused for good (4xx): either way it leaves the queue
      write(QUEUE, read<BugReport[]>(QUEUE, []).slice(1));
      if (res.ok) sent++;
    }
  } finally {
    flushing = false;
  }
  return sent;
}

/** Retry saved reports when the app starts and whenever the connection comes back. */
export function startReportQueue(): () => void {
  const go = () => { void flushQueue(); };
  go();
  window.addEventListener('online', go);
  return () => window.removeEventListener('online', go);
}

/** Shrink a picked image to at most 1600 px and JPEG, so it fits in a request. */
export async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('not an image')); i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Words for the screen the person was on, to pre-fill the report. */
export function describeScreen(): string {
  const s = useStore.getState();
  if (s.mode === 'schematic') return 'Schematic map';
  const top = s.stack[s.stack.length - 1];
  switch (top?.type) {
    case 'route': return `Route ${top.id}${top.dir ? ` (${top.dir})` : ''}`;
    case 'place': return `Stop page: ${top.hub}`;
    case 'station': return `Station board: ${top.st.name}`;
    case 'vehicle': return `Bus ${top.id} on route ${top.line}`;
    case 'journey': return `Journey to ${top.to.name}`;
    case 'updates': return 'Service updates';
    case 'routes': return 'All routes';
    case 'places': return 'Places';
    default: return 'Map and Nearby';
  }
}

/** What the app can tell about itself and the device, with nothing personal. */
export function captureContext(dark: boolean, location: { lat: number; lon: number } | null): Record<string, unknown> {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) ? `iOS ${(/OS (\d+[_\d]*)/.exec(ua)?.[1] ?? '').replace(/_/g, '.')}`
    : /Android (\d+(\.\d+)?)/.test(ua) ? `Android ${/Android (\d+(\.\d+)?)/.exec(ua)![1]}`
    : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown';
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/;\s*([^;)]+)\s+Build\//.exec(ua)?.[1] ?? 'Android phone') : 'Computer';
  const browser = /CriOS|Chrome\/(\d+)/.test(ua) && !/Edg/.test(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)?.[1] ?? ''}`.trim()
    : /Edg\/(\d+)/.test(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`
    : /Firefox\/(\d+)/.test(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}`
    : /Version\/(\d+[.\d]*).*Safari/.test(ua) ? `Safari ${/Version\/(\d+[.\d]*)/.exec(ua)![1]}` : 'unknown';
  const standalone = matchMedia('(display-mode: standalone)').matches ? ' (installed app)' : '';
  return {
    commit: __BUILD__.commit, builtAt: __BUILD__.at,
    device, os, browser: browser + standalone,
    theme: dark ? 'dark' : 'light',
    viewport: `${innerWidth} × ${innerHeight}, ${devicePixelRatio}x pixels`,
    time: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    location: location ? { lat: Math.round(location.lat * 1000) / 1000, lon: Math.round(location.lon * 1000) / 1000 } : null,
  };
}
