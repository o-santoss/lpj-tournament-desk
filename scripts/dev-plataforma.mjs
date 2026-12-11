// Servidor local da LPJ Tournament Desk, para programar e ver as páginas no browser sem a Cloudflare.
// Imita o worker (gestor + torneios), com tudo em memória: ao parar, os dados de ensaio desaparecem.
//
//   node build.js                                  (gera public/app.js a partir de client/)
//   GESTOR_CODE=um-codigo-local node scripts/dev-plataforma.mjs
//   → http://localhost:3999/        (planos e checkout; sem STRIPE_SECRET_KEY o pagamento é de demonstração)
//   → http://localhost:3999/gestor  (entra com o código que puseste em GESTOR_CODE)
//
// Só serve para ensaios no próprio computador: os torneios a sério estão nos Durable Objects da Cloudflare.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';

const R = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT || 3999);
const CODE = process.env.GESTOR_CODE;
if (!CODE) {
  console.error('Falta GESTOR_CODE (o código do gestor só para este servidor local). Ex.: GESTOR_CODE=teste-local node scripts/dev-plataforma.mjs');
  process.exit(1);
}

// O mesmo «storage» que a Cloudflare dá a cada Durable Object, mas com SQLite em memória
function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  return {
    sql: { exec(q, ...a) { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
const dos = new Map();
const torneioDO = (nome) => {
  if (!dos.has(nome)) dos.set(nome, makeTorneio({ sql: doSql(fakeStorage()), slug: nome.replace(/^t:/, ''), legacy: false }));
  return dos.get(nome);
};
const plat = makePlataforma({
  sql: doSql(fakeStorage()), adminCode: CODE,
  // loja: com STRIPE_SECRET_KEY (chave de teste, sk_test_…) usa o Stripe; sem ela, checkout de demonstração
  loja: { stripeKey: process.env.STRIPE_SECRET_KEY || null, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null, demo: !process.env.STRIPE_SECRET_KEY },
  torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const send = async (r) => { res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); };
    const mk = (path) => new Request(new URL(path + url.search, url), { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    let p = url.pathname;
    if (p.startsWith('/api/gestor/') || p.startsWith('/api/circuito/') || p.startsWith('/api/loja/') || p.startsWith('/api/conta')) return send(await plat.handle(mk(p)));
    const t = p.match(/^\/t\/([a-z0-9][a-z0-9-]{2,39})(\/.*)?$/);
    if (t) {
      const resto = t[2] || '/';
      if (resto.startsWith('/api/')) return send(await torneioDO(`t:${t[1]}`).handle(mk(resto)));
      p = /^\/(staff|equipa|fotos|prova|arbitragem)?\/?$/.test(resto) ? '/index.html' : resto;
    } else if (p === '/gestor' || p === '/' || p === '/conta') p = '/index.html';
    const data = await readFile(join(R, 'public', p));
    res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('404');
  }
}).listen(PORT, () => console.log(`LPJ Tournament Desk (local) em http://localhost:${PORT}/gestor`));
