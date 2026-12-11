// LPJ Tournament Desk — página do gestor da plataforma (o Luís): lista de torneios, criar um torneio, ligar e
// desligar módulos e dar o código ao diretor de prova. Cada torneio vive na sua própria base de dados; aqui só se
// guarda a lista (nome e endereço) e as sessões do gestor.
//
//   POST  /api/gestor/login                 { code }  (código do gestor: segredo PLATFORM_CODE na Cloudflare)
//   GET   /api/gestor/torneios              lista, com a configuração e os números de cada um
//   POST  /api/gestor/torneios              { slug, name, from, to, courts, ... } cria e devolve o código do diretor
//   PATCH /api/gestor/torneios/:slug        altera configuração e módulos
//   POST  /api/gestor/torneios/:slug/codigo código novo para o diretor de prova
//   POST  /api/gestor/torneios/:slug/endereco { slug } muda o endereço (só sem jogadoras, reservas nem equipa)
//   POST  /api/gestor/torneios/:slug/arquivar tira da lista e o link deixa de abrir (nada é apagado)
//   POST  /api/gestor/importar              { slug, config, dados } cria o torneio com os dados de uma prova exportada do MLO
//   POST  /api/gestor/torneios/:slug/ficheiro { itemId, name, file } fotografia ou PDF de uma fatura importada
//   GET   /api/gestor/pedidos               pedidos da loja (planos comprados na página inicial)
//   /api/conta/*                            contas dos clubes, com entrada por link no email (server/contas.js)
//   /api/loja/*                             loja pública: planos, checkout e criação do torneio depois de pago (server/loja.js)
import { sameText, newToken } from './db.js';
import { isoNow } from './time.js';
import { aggregate } from './circuito.js';
import { makeLoja } from './loja.js';
import { makeContas } from './contas.js';

const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/;
// endereços que não podem ser nome de torneio
const RESERVADOS = new Set(['api', 'gestor', 'staff', 'equipa', 'fotos', 'photos', 'img', 'admin', 'mlo-2026', 'teste-interno']);

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const refuse = (status, code, params = {}) => json(status, { error: { code, params } });
// dados públicos que o site lpjsports.pt vai buscar (por isso podem ser lidos de outro endereço)
const pub = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' },
});
const cache = new Map();

// torneio(slug, method, path, body) → Response do Durable Object desse torneio
// loja: { stripeKey, webhookSecret, demo, fetchImpl } (ver server/loja.js)
// conta: { resendKey, emailFrom } (ver server/contas.js)
export function makePlataforma({ sql, adminCode, torneio, loja: lojaOpts = {}, conta: contaOpts = {} }) {
  sql.exec(`CREATE TABLE IF NOT EXISTS torneios (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    archived_at TEXT
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS gestor_sessions (
    token TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS gestor_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT
  )`);
  const log = (action, detail) => sql.run('INSERT INTO gestor_log(at, action, detail) VALUES (?, ?, ?)', isoNow(), action, detail ? JSON.stringify(detail) : null);

  // códigos errados por IP: 10 em 15 minutos bloqueiam (o gestor é uma só pessoa)
  const erros = new Map();
  const bloqueado = (ip) => (erros.get(ip) || []).filter((t) => Date.now() - t < 15 * 60 * 1000).length >= 10;
  const falhou = (ip) => erros.set(ip, [...(erros.get(ip) || []).filter((t) => Date.now() - t < 15 * 60 * 1000), Date.now()]);

  function session(request) {
    const h = request.headers.get('authorization') || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!tok) return false;
    const s = sql.get('SELECT expires_at FROM gestor_sessions WHERE token = ?', tok);
    return !!s && s.expires_at > isoNow();
  }

  async function body(request, max = 50_000) {
    const t = await request.text();
    if (t.length > max) return null;
    try { return t ? JSON.parse(t) : {}; } catch { return null; }
  }
  const passa = async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) });

  // Cria um torneio (gestor ou loja): configuração, linha na lista e código do diretor → { status, data }
  async function criarTorneio(slug, b, quem = 'gestor') {
    if (!SLUG.test(slug) || RESERVADOS.has(slug)) return { status: 400, data: { error: { code: 'slug_invalid', params: {} } } };
    if (sql.get('SELECT slug FROM torneios WHERE slug = ?', slug)) return { status: 409, data: { error: { code: 'slug_taken', params: {} } } };
    const { logo, ...cfgB } = b;
    let r = await passa(await torneio(slug, 'POST', '/__plataforma/config', cfgB));
    if (r.status >= 400) return r;
    sql.run('INSERT INTO torneios(slug, name, created_at) VALUES (?, ?, ?)', slug, r.data.config.name, isoNow());
    // logótipo do clube (identidade do clube): fica na base de dados do torneio
    if (logo) { const l = await passa(await torneio(slug, 'POST', '/__plataforma/logo', { logo })); if (l.status < 400) r = l; }
    const c = await passa(await torneio(slug, 'POST', '/__plataforma/codigo'));
    log('torneio_criado', { slug, name: r.data.config.name, por: quem });
    return { status: 201, data: { torneio: r.data, code: c.data.code } };
  }

  const contas = makeContas({ sql, log, torneio, demo: !!lojaOpts.demo && !lojaOpts.stripeKey, fetchImpl: lojaOpts.fetchImpl, ...contaOpts });
  const loja = makeLoja({
    sql, log,
    contaDe: (request) => contas.sessao(request),
    aoCriar: (o, origin) => contas.torneioPronto(o, origin),
    criar: (slug, b) => criarTorneio(slug, b, 'loja'),
    existe: (slug) => !SLUG.test(slug) || RESERVADOS.has(slug) || !!sql.get('SELECT slug FROM torneios WHERE slug = ?', slug),
    ...lojaOpts,
  });

  async function handle(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    const ip = request.headers.get('cf-connecting-ip') || 'local';

    // Loja (página inicial): planos, checkout e torneio criado depois de pago — sem sessão do gestor
    if (p.startsWith('/api/loja/')) return (await loja.handle(request)) || refuse(404, 'not_found');
    if (p === '/api/conta' || p.startsWith('/api/conta/')) return (await contas.handle(request)) || refuse(404, 'not_found');

    // Público (site lpjsports.pt): Circuito Social de Níveis de uma época — etapas, pontos, classificação geral e atletas.
    // Junta os torneios que o gestor marcou como etapa do circuito dessa época; os outros torneios nunca aparecem aqui.
    let mc;
    if (m === 'GET' && (mc = p.match(/^\/api\/circuito\/(\d{4})$/))) {
      const season = Number(mc[1]);
      const hit = cache.get(season);
      if (hit && Date.now() - hit.at < 60000) return pub(hit.body);
      const stages = [];
      for (const t of sql.all('SELECT slug FROM torneios WHERE archived_at IS NULL')) {
        const r = await passa(await torneio(t.slug, 'GET', '/__plataforma/circuito'));
        if (r.status === 200 && r.data.circuit && r.data.circuit.season === season) stages.push({ ...r.data, stage: r.data.circuit.stage });
      }
      const out = aggregate(season, stages);
      cache.set(season, { at: Date.now(), body: out });
      return pub(out);
    }
    if (m === 'POST' && p === '/api/gestor/login') {
      if (!adminCode) return refuse(503, 'gestor_sem_codigo');
      if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
      const b = (await body(request)) || {};
      const code = String(b.code || '').trim();
      // sem distinguir maiúsculas (o campo do código escreve tudo em maiúsculas)
      if (!code || !sameText(code.toUpperCase(), String(adminCode).trim().toUpperCase())) { falhou(ip); return refuse(401, 'bad_code'); }
      const token = newToken();
      sql.run('INSERT INTO gestor_sessions(token, created_at, expires_at) VALUES (?, ?, ?)', token, isoNow(), new Date(Date.now() + 14 * 86400000).toISOString());
      sql.run('DELETE FROM gestor_sessions WHERE expires_at < ?', isoNow());
      log('login');
      return json(200, { token });
    }
    if (!session(request)) return refuse(401, 'login_required');
    if (m === 'POST' && p === '/api/gestor/logout') {
      const tok = (request.headers.get('authorization') || '').slice(7);
      sql.run('DELETE FROM gestor_sessions WHERE token = ?', tok);
      return json(200, { ok: true });
    }

    if (m === 'GET' && p === '/api/gestor/torneios') {
      const out = [];
      for (const t of sql.all('SELECT slug, name, created_at, archived_at FROM torneios WHERE archived_at IS NULL ORDER BY created_at DESC')) {
        const r = await passa(await torneio(t.slug, 'GET', '/__plataforma/estado'));
        out.push({ slug: t.slug, name: t.name, createdAt: t.created_at, ...(r.data.exists ? r.data : { exists: false }) });
      }
      return json(200, { torneios: out });
    }

    if (m === 'POST' && p === '/api/gestor/torneios') {
      const b = await body(request);
      if (!b) return refuse(400, 'bad_json');
      const r = await criarTorneio(String(b.slug || '').trim().toLowerCase(), b);
      return json(r.status, r.data);
    }
    if (m === 'GET' && p === '/api/gestor/pedidos') return json(200, { pedidos: loja.pedidos(), pagamento: loja.modo });

    // Importar uma prova exportada do MLO (tools/exportar-mlo.js): cria o torneio e põe lá os dados todos.
    // Se a importação falhar, o torneio novo fica arquivado (nada se apaga) e o gestor vê o motivo.
    if (m === 'POST' && p === '/api/gestor/importar') {
      const b = await body(request, 15_000_000);
      if (!b || !b.config || !b.dados) return refuse(400, 'bad_json');
      const slug = String(b.slug || '').trim().toLowerCase();
      if (!SLUG.test(slug) || RESERVADOS.has(slug)) return refuse(400, 'slug_invalid');
      if (sql.get('SELECT slug FROM torneios WHERE slug = ?', slug)) return refuse(409, 'slug_taken');
      const r = await passa(await torneio(slug, 'POST', '/__plataforma/config', b.config));
      if (r.status >= 400) return json(r.status, r.data);
      sql.run('INSERT INTO torneios(slug, name, created_at) VALUES (?, ?, ?)', slug, r.data.config.name, isoNow());
      const imp = await passa(await torneio(slug, 'POST', '/__plataforma/importar', b.dados));
      if (imp.status >= 400) {
        await torneio(slug, 'POST', '/__plataforma/arquivar');
        sql.run('UPDATE torneios SET archived_at = ? WHERE slug = ?', isoNow(), slug);
        log('importacao_falhou', { slug, erro: imp.data && imp.data.error });
        return json(imp.status, imp.data);
      }
      const c = await passa(await torneio(slug, 'POST', '/__plataforma/codigo'));
      log('prova_importada', { slug, name: r.data.config.name, counts: imp.data.counts });
      return json(201, { torneio: r.data, code: c.data.code, counts: imp.data.counts });
    }

    let mm;
    if ((mm = p.match(/^\/api\/gestor\/torneios\/([a-z0-9-]+)(\/codigo|\/endereco|\/arquivar|\/ficheiro)?$/))) {
      const t = sql.get('SELECT slug FROM torneios WHERE slug = ? AND archived_at IS NULL', mm[1]);
      if (!t) return refuse(404, 'not_found');
      if (m === 'PATCH' && !mm[2]) {
        const b = await body(request);
        if (!b) return refuse(400, 'bad_json');
        const r = await passa(await torneio(t.slug, 'POST', '/__plataforma/config', b));
        if (r.status >= 400) return json(r.status, r.data);
        sql.run('UPDATE torneios SET name = ? WHERE slug = ?', r.data.config.name, t.slug);
        log('torneio_configurado', { slug: t.slug, modules: r.data.config.modules });
        return json(200, { torneio: r.data });
      }
      // Mudar o endereço (gralhas): copia a configuração para o endereço novo, arquiva o antigo e dá um código novo
      if (m === 'POST' && mm[2] === '/endereco') {
        const b = await body(request);
        if (!b) return refuse(400, 'bad_json');
        const slug = String(b.slug || '').trim().toLowerCase();
        if (!SLUG.test(slug) || RESERVADOS.has(slug)) return refuse(400, 'slug_invalid');
        if (slug === t.slug || sql.get('SELECT slug FROM torneios WHERE slug = ?', slug)) return refuse(409, 'slug_taken');
        const e = await passa(await torneio(t.slug, 'GET', '/__plataforma/estado'));
        if (!e.data.exists) return refuse(404, 'not_found');
        const n = e.data.counts || {};
        if (n.players || n.bookings || n.team) return refuse(409, 'torneio_com_dados');
        const c0 = e.data.config;
        const same = c0.staffDays.join() === c0.days.join();
        const cfgBody = {
          kind: c0.kind, name: c0.name, venue: c0.venue, from: c0.days[0], to: c0.days.at(-1),
          staffFrom: same ? '' : c0.staffDays[0], staffTo: same ? '' : c0.staffDays.at(-1),
          courts: c0.courts.length, courtNames: c0.courtNames, tz: c0.tz, teamAreas: c0.teamAreas, modules: c0.modules, itf: c0.itf, show: c0.show, circuit: c0.circuit,
          ...(c0.brand ? { brand: { accent: c0.brand.accent, fundo: c0.brand.fundo } } : {}), // o logótipo volta a pôr-se no painel
        };
        const r = await passa(await torneio(slug, 'POST', '/__plataforma/config', cfgBody));
        if (r.status >= 400) return json(r.status, r.data);
        sql.run('INSERT INTO torneios(slug, name, created_at) VALUES (?, ?, ?)', slug, r.data.config.name, isoNow());
        await torneio(t.slug, 'POST', '/__plataforma/arquivar');
        sql.run('UPDATE torneios SET archived_at = ? WHERE slug = ?', isoNow(), t.slug);
        const c = await passa(await torneio(slug, 'POST', '/__plataforma/codigo'));
        // a compra (e a conta do clube) acompanha o torneio para o endereço novo
        sql.run("UPDATE loja_pedidos SET slug = ?, code = ? WHERE slug = ? AND status = 'criado'", slug, c.data.code, t.slug);
        log('torneio_endereco', { de: t.slug, para: slug });
        return json(200, { torneio: r.data, code: c.data.code });
      }
      if (m === 'POST' && mm[2] === '/arquivar') {
        await torneio(t.slug, 'POST', '/__plataforma/arquivar');
        sql.run('UPDATE torneios SET archived_at = ? WHERE slug = ?', isoNow(), t.slug);
        log('torneio_arquivado', { slug: t.slug });
        return json(200, { ok: true });
      }
      // fotografia ou PDF de uma fatura da prova importada (uma de cada vez)
      if (m === 'POST' && mm[2] === '/ficheiro') {
        const b = await body(request, 2_000_000);
        if (!b) return refuse(400, 'acc_file_invalid');
        const r = await passa(await torneio(t.slug, 'POST', '/__plataforma/importar-ficheiro', b));
        return json(r.status, r.data);
      }
      if (m === 'POST' && mm[2] === '/codigo') {
        const c = await passa(await torneio(t.slug, 'POST', '/__plataforma/codigo'));
        if (c.status >= 400) return json(c.status, c.data);
        sql.run("UPDATE loja_pedidos SET code = ? WHERE slug = ? AND status = 'criado'", c.data.code, t.slug); // a conta do clube mostra o código atual
        log('codigo_diretor', { slug: t.slug });
        return json(200, { code: c.data.code });
      }
    }
    return refuse(404, 'not_found');
  }

  return { handle };
}
