// Servidor Node (para testes e para correr a app no computador). Na Cloudflare corre worker/index.js.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { makeCore, SECURITY } from './core.js';
import { nodeSql } from './sql-node.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
};

export function makeApp({ dbPath = process.env.DB_PATH || './data/mlo.db', publicDir = new URL('../public/', import.meta.url).pathname, staffCode = process.env.STAFF_CODE } = {}) {
  const core = makeCore({ sql: nodeSql(dbPath), staffCode });

  async function serveStatic(req, res, url) {
    let p = decodeURIComponent(url.pathname);
    if (p === '/' || /^\/(staff|equipa|fotos|photos)\/?$/.test(p)) p = '/index.html';
    const file = normalize(join(publicDir, p));
    if (!file.startsWith(normalize(publicDir))) { res.writeHead(403); return res.end(); }
    try {
      const st = await stat(file);
      if (!st.isFile()) throw new Error('não é ficheiro');
      const data = await readFile(file);
      const ext = extname(file);
      res.writeHead(200, { 'Content-Type': TIPOS[ext] || 'application/octet-stream', 'Cache-Control': p.startsWith('/img/') ? 'public, max-age=86400' : 'no-cache', ...SECURITY });
      return res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY });
      return res.end('Não encontrado');
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
      if (url.pathname.startsWith('/api/')) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        headers.set('x-forwarded-for', req.socket.remoteAddress || 'local');
        const r = await core.handle(new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }));
        res.writeHead(r.status, Object.fromEntries(r.headers));
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return await serveStatic(req, res, url);
    } catch (e) {
      console.error(e);
      res.writeHead(500);
      return res.end();
    }
  });
  return { server, staffCode: core.staffCode };
}
