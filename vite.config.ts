import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { execSync } from 'node:child_process';

/** Which build this is, for bug reports: the commit Vercel built, or the local one. */
const commit = (() => {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7);
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'unknown'; }
})();

/** Serve /api/*.ts (Vercel functions, Web signature: GET, POST, …) from the dev and preview servers. */
function vercelApi(): Plugin {
  let load: (path: string) => Promise<Record<string, unknown>>;
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const m = req.url?.match(/^\/api\/([a-z-]+)/);
    if (!m) return next();
    try {
      const mod = await load(`/api/${m[1]}.ts`);
      const method = (req.method ?? 'GET').toUpperCase();
      const fn = mod[method] as ((r: Request) => Promise<Response>) | undefined;
      if (!fn) { res.statusCode = 405; res.end('method not allowed'); return; }
      const chunks: Buffer[] = [];
      if (method !== 'GET' && method !== 'HEAD') for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r = await fn(new Request(`http://localhost${req.url}`, { method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
      res.statusCode = r.status;
      r.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(await r.text());
    } catch (e) {
      res.statusCode = 500;
      res.end(String(e));
    }
  };
  return {
    name: 'vercel-api',
    configureServer(server: ViteDevServer) {
      load = (p) => server.ssrLoadModule(p);
      server.middlewares.use(handler);
    },
    async configurePreviewServer(server: PreviewServer) {
      const { createServer } = await import('vite');
      const dev = await createServer({ server: { middlewareMode: true }, appType: 'custom', configFile: false });
      load = (p) => dev.ssrLoadModule(p);
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  plugins: [react(), vercelApi()],
  define: { __BUILD__: JSON.stringify({ commit, at: new Date().toISOString() }) },
});
