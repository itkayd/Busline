// POST /api/report: a bug report from the app becomes a GitHub issue (issue #8).
//
// Needs, in Vercel's environment variables (never in the app or the repo):
//   GITHUB_TOKEN  a fine-grained token for the bug repo with Issues: read and write
//                 (and Contents: read and write, to attach screenshots)
//   BUG_REPO      optional, default "itkayd/Busline"
// Screenshots are committed to the "bug-reports" branch of that repo and linked from the issue.
import { formatIssue, labelsFor, parseReport, type Report } from './_report.js';

const REPO = () => process.env.BUG_REPO || 'itkayd/Busline';
const SHOTS_BRANCH = 'bug-reports';
const PER_HOUR = 10;

// Best effort: each serverless instance keeps its own counts. The app also limits itself.
const recent = new Map<string, number[]>();
function allowed(key: string): boolean {
  const now = Date.now(), list = (recent.get(key) ?? []).filter((t) => now - t < 3_600_000);
  if (list.length >= PER_HOUR) { recent.set(key, list); return false; }
  list.push(now);
  recent.set(key, list);
  return true;
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function gh(path: string, init: RequestInit = {}) {
  return fetch(`https://api.github.com/repos/${REPO()}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'busline-bug-reports',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
}

/** Commit the screenshot to the bug-reports branch; its raw URL, or null if that failed. */
async function uploadScreenshot(r: Report): Promise<string | null> {
  if (!r.screenshot) return null;
  try {
    const ref = await gh(`/git/ref/heads/${SHOTS_BRANCH}`);
    if (ref.status === 404) {
      const repo = await (await gh('')).json();
      const base = await (await gh(`/git/ref/heads/${repo.default_branch}`)).json();
      const made = await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${SHOTS_BRANCH}`, sha: base.object.sha }) });
      if (!made.ok) return null;
    } else if (!ref.ok) return null;
    const [, type, data] = /^data:image\/(\w+);base64,(.*)$/.exec(r.screenshot)!;
    const path = `screenshots/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}.${type === 'jpeg' ? 'jpg' : type}`;
    const put = await gh(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'Screenshot for an in-app bug report', content: data, branch: SHOTS_BRANCH }) });
    return put.ok ? `https://raw.githubusercontent.com/${REPO()}/${SHOTS_BRANCH}/${path}` : null;
  } catch {
    return null;
  }
}

/** Create the labels in Busline's colours the first time (GitHub answers 422 once they exist). */
async function ensureLabels(labels: string[]) {
  const colours: Record<string, string> = { bug: 'd73a4a', 'claude-code': '3F716C', 'from-app': '8CC3BB' };
  await Promise.all(labels.map((name) =>
    gh('/labels', { method: 'POST', body: JSON.stringify({ name, color: colours[name] ?? (name.includes('broken') ? 'b60205' : 'e3c07a') }) }).catch(() => null)));
}

export async function POST(request: Request): Promise<Response> {
  if (!process.env.GITHUB_TOKEN) return reply({ error: 'Bug reports aren’t set up on this server yet.' }, 503);
  let body: unknown;
  try { body = await request.json(); } catch { return reply({ error: 'Expected JSON.' }, 400); }
  const r = parseReport(body);
  if ('error' in r) return reply({ error: r.error }, 400);
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!allowed(`ip:${ip}`) || (r.device && !allowed(`dev:${r.device}`))) return reply({ error: 'Too many reports in the last hour. Please try again later.' }, 429);

  const shot = await uploadScreenshot(r);
  const issue = formatIssue(r, shot);
  await ensureLabels(labelsFor(r));
  const res = await gh('/issues', { method: 'POST', body: JSON.stringify(issue) });
  if (!res.ok) return reply({ error: `GitHub said ${res.status}. Please try again later.` }, 502);
  const made = await res.json();
  return reply({ ok: true, number: made.number, url: made.html_url });
}
