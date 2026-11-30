// Shared helper for the serverless functions. TFL_APP_KEY stays on the server.
const BASE = 'https://api.tfl.gov.uk';

export async function tfl<T>(path: string, params: Record<string, string> = {}, timeoutMs = 8000): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const key = process.env.TFL_APP_KEY;
  if (key) url.searchParams.set('app_key', key);
  const res = await fetch(url, { headers: { 'User-Agent': 'busline-london/0.2' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw Object.assign(new Error(`TfL ${res.status}`), { status: res.status });
  return res.json() as Promise<T>;
}

/** JSON response, cached at the edge for 20 s (spec: 20 s caching). */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? 'public, s-maxage=20, stale-while-revalidate=10' : 'no-store',
    },
  });
}

/** Map a TfL failure to our status: TfL 404 → 404 (unknown route/bus/stop), else 502. */
export const failStatus = (e: unknown) => ((e as { status?: number }).status === 404 ? 404 : (e as { status?: number }).status === 400 ? 400 : 502);

export const clean = (s: string | undefined) =>
  (s ?? '').replace(/\bSt\./g, 'St').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N})]+$/u, '').trim();

/** "Walthamstow Central Underground Station" → "Walthamstow Central". */
export const stationName = (n: string) => clean(n
  .replace(/ (Underground|DLR|Rail|Overground|Elizabeth line) Station$/i, '')
  .replace(/ \((?:London|Elizabeth line)[^)]*\)$/i, ''));
