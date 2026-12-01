// In-app bug reports (issue #8): validation, the issue they become, and no secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatIssue, parseReport, type Report } from '../api/_report.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const ok = (b: unknown) => { const r = parseReport(b); assert.ok(!('error' in r), JSON.stringify(r)); return r as Report; };

test('a report needs to say what happened', () => {
  assert.ok('error' in parseReport({}));
  assert.ok('error' in parseReport({ what: '  ' }));
  assert.ok('error' in parseReport('nope'));
  assert.equal(ok({ what: 'Map is blank' }).severity, 'Annoying');
  assert.equal(ok({ what: 'Map is blank', severity: 'Broken' }).severity, 'Broken');
  assert.equal(ok({ what: 'Map is blank', severity: 'Catastrophic' }).severity, 'Annoying');
});

test('location is never more precise than ~100 m, and absent unless sent', () => {
  assert.equal(ok({ what: 'x x x' }).context.location, null);
  assert.deepEqual(ok({ what: 'x x x', context: { location: { lat: 51.4627123, lon: -0.1145678 } } }).context.location, { lat: 51.463, lon: -0.115 });
});

test('screenshots: images only, and not too big', () => {
  assert.ok('error' in parseReport({ what: 'x x x', screenshot: 'data:text/html;base64,PGgxPg==' }));
  assert.ok('error' in parseReport({ what: 'x x x', screenshot: 'data:image/jpeg;base64,' + 'A'.repeat(5_000_000) }));
  assert.ok(ok({ what: 'x x x', screenshot: 'data:image/jpeg;base64,/9j/AAAA' }).screenshot);
});

test('the issue: title from the first line, labels Claude Code filters on, every detail', () => {
  const r = ok({
    what: 'No live times on the 25\nat Holborn since this morning', expected: 'Live times', screen: 'Route 25', severity: 'Broken',
    context: { commit: 'abc1234', builtAt: '2026-11-30T12:00:00Z', device: 'Pixel 8', os: 'Android 15', browser: 'Chrome 131', theme: 'dark', viewport: '390 × 844, 3x pixels', time: '2026-11-30 09:12 UTC', timeZone: 'Europe/London' },
  });
  const { title, body, labels } = formatIssue(r, 'https://raw.githubusercontent.com/itkayd/Busline/bug-reports/screenshots/x.jpg');
  assert.equal(title, 'Bug: No live times on the 25');
  assert.deepEqual(labels, ['bug', 'claude-code', 'from-app', 'severity:broken']);
  for (const s of ['Route 25', 'abc1234', 'Pixel 8', 'Android 15', 'Chrome 131', 'dark', '390 × 844, 3x pixels', 'Europe/London', 'not shared', '![Screenshot'])
    assert.ok(body.includes(s), `body lacks ${s}`);
});

test('reporters can’t ping people or inject HTML into the issue', () => {
  const r = ok({ what: 'Hey @itkayd look <img src=x onerror=alert(1)>', context: { device: 'Phone | @someone' } });
  const { title, body } = formatIssue(r);
  assert.ok(!body.includes('@itkayd') && !title.includes('@itkayd'));
  assert.ok(!body.includes('<img'));
  assert.ok(!body.includes('@someone'));
});

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const TOKEN = /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,})/;

test('no GitHub token in the source, and the app never reads one', () => {
  for (const f of [...walk(join(root, 'src')), ...walk(join(root, 'api'))]) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!TOKEN.test(s), `${f} contains something that looks like a GitHub token`);
    if (f.includes(`${join(root, 'src')}`)) assert.ok(!s.includes('GITHUB_TOKEN'), `${f} mentions GITHUB_TOKEN`);
  }
});

test('the built app (if built) carries no token', { skip: !existsSync(join(root, 'dist')) }, () => {
  for (const f of walk(join(root, 'dist'))) if (/\.(js|html|css|json)$/.test(f)) {
    const s = readFileSync(f, 'utf8');
    assert.ok(!TOKEN.test(s) && !s.includes('GITHUB_TOKEN'), `${f}`);
  }
});

test('POST /api/report: screenshot to the bug-reports branch, labels, then the issue (GitHub mocked)', async () => {
  const { POST } = await import('../api/report.ts');
  const calls: { url: string; method: string; body?: any; auth?: string }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method: init.method ?? 'GET', body, auth: (init.headers as Record<string, string>)?.Authorization });
    const u = String(url);
    const res = (status: number, b: unknown) => new Response(JSON.stringify(b), { status });
    if (u.endsWith('/git/ref/heads/bug-reports')) return res(200, { object: { sha: 'abc' } });
    if (u.includes('/contents/screenshots/')) return res(201, {});
    if (u.endsWith('/labels')) return res(422, {});
    if (u.endsWith('/issues')) return res(201, { number: 42, html_url: 'https://github.com/itkayd/Busline/issues/42' });
    return res(404, {});
  }) as typeof fetch;
  const req = (b: unknown, ip = '1.2.3.4') => new Request('http://x/api/report', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(b) });
  try {
    delete process.env.GITHUB_TOKEN;
    assert.equal((await POST(req({ what: 'Map is blank' }))).status, 503, 'not set up without a token');
    process.env.GITHUB_TOKEN = 'test-token';
    const r = await POST(req({ what: 'Map is blank', severity: 'Broken', screenshot: 'data:image/jpeg;base64,/9j/AAAA', device: 'dev-1' }));
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, number: 42, url: 'https://github.com/itkayd/Busline/issues/42' });
    const issue = calls.find((c) => c.url.endsWith('/issues'))!;
    assert.ok(issue.url.startsWith('https://api.github.com/repos/itkayd/Busline/'));
    assert.equal(issue.auth, 'Bearer test-token');
    assert.deepEqual(issue.body.labels, ['bug', 'claude-code', 'from-app', 'severity:broken']);
    assert.ok(issue.body.body.includes('https://raw.githubusercontent.com/itkayd/Busline/bug-reports/screenshots/'));
    const put = calls.find((c) => c.url.includes('/contents/screenshots/'))!;
    assert.equal(put.body.branch, 'bug-reports');
    assert.equal((await POST(req({ what: '' }))).status, 400);
    // 10 an hour per address
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await POST(req({ what: `report ${i}` }, '9.9.9.9'))).status;
    assert.equal(last, 429);
  } finally {
    globalThis.fetch = real;
    delete process.env.GITHUB_TOKEN;
  }
});
