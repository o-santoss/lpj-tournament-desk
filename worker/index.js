// Cloudflare Worker da LPJ Tournament Desk: serve o ecrã (pasta public/) e envia os pedidos /api para a base de dados
// certa. Cada torneio tem o seu Durable Object (base de dados própria); a lista de torneios e a página do gestor da
// plataforma vivem noutro (Plataforma). O MLO 2026 continua no Durable Object «mlo-2026», nos endereços de sempre.
import { DurableObject } from 'cloudflare:workers';
import { SECURITY } from '../server/core.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';
import { doSql } from './sql-do.js';
import { makeMail } from './mail.js';

const LEGADO = 'mlo-2026';
const HDR = 'x-tdesk-torneio'; // posto pelo worker em cada pedido; o que vier de fora é substituído

export class Reservas extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = doSql(ctx.storage);
    this.guardado = { lidas: 0, escritas: 0, em: 0 };
  }

  // O torneio só se monta no primeiro pedido, quando o worker diz qual é (nome do Durable Object)
  montar(nome) {
    if (this.t || this.bootError) return;
    try {
      const legacy = nome === LEGADO;
      this.t = makeTorneio({
        sql: this.sql, slug: legacy ? LEGADO : nome.replace(/^t:/, ''), legacy,
        staffCode: legacy ? this.env.STAFF_CODE : null, seed: legacy, mail: legacy ? makeMail(this.env, this.ctx) : null,
      });
    } catch (e) {
      this.bootError = String((e && e.message) || e);
      console.error('arranque falhou', this.bootError);
    }
  }

  // Consumo da base de dados por dia (UTC, como a Cloudflare conta): soma-se em memória e grava-se no máximo uma vez
  // por minuto numa linha «uso_AAAA-MM-DD». /api/uso mostra os últimos dias; são só contagens, sem dados de ninguém.
  gravarUso(forcar = false) {
    const u = this.sql.uso;
    const dl = u.lidas - this.guardado.lidas; const de = u.escritas - this.guardado.escritas;
    if ((!dl && !de) || (!forcar && Date.now() - this.guardado.em < 60000)) return;
    const k = `uso_${new Date().toISOString().slice(0, 10)}`;
    let t = { lidas: 0, escritas: 0 };
    try { t = JSON.parse((this.sql.get('SELECT value FROM settings WHERE key = ?', k) || {}).value || '{}'); } catch { t = {}; }
    const novo = { lidas: (t.lidas || 0) + dl, escritas: (t.escritas || 0) + de, ate: new Date().toISOString() };
    this.sql.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(novo));
    this.guardado = { lidas: this.sql.uso.lidas, escritas: this.sql.uso.escritas, em: Date.now() };
  }

  async fetch(request) {
    this.montar(request.headers.get(HDR) || '');
    if (!this.t) return falha(503, 'arranque', this.bootError);
    try {
      if (new URL(request.url).pathname === '/api/uso') {
        this.gravarUso(true);
        const dias = this.sql.all("SELECT key, value FROM settings WHERE key LIKE 'uso_%' ORDER BY key DESC LIMIT 10").map((r) => ({ dia: r.key.slice(4), ...JSON.parse(r.value) }));
        return new Response(JSON.stringify({ agora: new Date().toISOString(), dias }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      const res = await this.t.handle(request);
      try { this.gravarUso(); } catch (e) { console.error('uso não gravado', String(e)); }
      return res;
    } catch (e) {
      console.error('pedido falhou', String((e && e.stack) || e));
      return falha(500, 'pedido', String((e && e.message) || e));
    }
  }
}

function falha(status, onde, msg) {
  return new Response(JSON.stringify({ error: { code: 'server_error', params: {}, onde, detalhe: String(msg || '').slice(0, 400) } }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function withSecurity(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) r.headers.set(k, v);
  return r;
}

// Lista de torneios e sessões do gestor da plataforma
export class Plataforma extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.p = makePlataforma({
      sql: doSql(ctx.storage),
      adminCode: env.PLATFORM_CODE,
      // loja da página inicial: Stripe Checkout (segredos na Cloudflare); CHECKOUT_DEMO=1 só em ensaios, sem pagamento
      loja: { stripeKey: env.STRIPE_SECRET_KEY || null, webhookSecret: env.STRIPE_WEBHOOK_SECRET || null, demo: env.CHECKOUT_DEMO === '1' },
      // contas dos clubes: link de entrada por email (Resend). Sem RESEND_API_KEY, em demonstração o link aparece no ecrã
      conta: { resendKey: env.RESEND_API_KEY || null, emailFrom: env.MAIL_FROM || null },
      torneio: (slug, method, path, body) => paraTorneio(env, `t:${slug}`, new Request(`https://interno${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      })),
    });
  }
  async fetch(request) {
    try { return await this.p.handle(request); } catch (e) { return falha(500, 'plataforma', String((e && e.message) || e)); }
  }
}

// Envia um pedido ao Durable Object de um torneio, com o nome do torneio no cabeçalho interno
function paraTorneio(env, nome, request, path) {
  const u = new URL(request.url);
  if (path) u.pathname = path;
  const r = new Request(u, request);
  r.headers.set(HDR, nome);
  return env.RESERVAS.get(env.RESERVAS.idFromName(nome)).fetch(r);
}

// «/prova»: quadros, ordem de jogos, jogadores/as e informação (público); «/arbitragem»: juiz-árbitro e árbitros
const PAGINA = /^\/(staff|equipa|fotos|photos|prova|arbitragem)?\/?$/;
const pagina = async (env, request, url) => withSecurity(await env.ASSETS.fetch(new Request(new URL('/', url), request)));

// O index.html traz o título e a descrição do MLO (é o que o WhatsApp mostra na pré-visualização da ligação).
// Nos endereços da plataforma (/t/<endereço>/… e /gestor) trocam-se pelos do torneio, ou pelos da plataforma.
const MARCA = 'LPJ Tournament Desk';
const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
async function comTitulo(res, title, description) {
  const html = (await res.text())
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`);
  const h = new Headers(res.headers);
  h.delete('Content-Length'); h.delete('ETag');
  return new Response(html, { status: res.status, headers: h });
}
async function paginaTorneio(env, request, url, slug, resto) {
  const res = await env.ASSETS.fetch(new Request(new URL('/', url), request));
  let c = null;
  try {
    const r = await paraTorneio(env, `t:${slug}`, new Request(new URL(`/t/${slug}/api/config`, url)), '/api/config');
    if (r.ok) c = (await r.json()).torneio || null;
  } catch { c = null; }
  if (!c || !c.name) return withSecurity(await comTitulo(res, MARCA, `${MARCA}, plataforma de torneios da LPJSPORTS.PT.`));
  const onde = /^\/staff/.test(resto) ? 'Painel do diretor do torneio · ' : /^\/equipa/.test(resto) ? 'Equipa · ' : /^\/(fotos|photos)/.test(resto) ? 'Fotografias · '
    : /^\/prova/.test(resto) ? 'Quadros e ordem de jogos · ' : /^\/arbitragem/.test(resto) ? 'Arbitragem · ' : '';
  return withSecurity(await comTitulo(res, `${onde}${c.name}`, `${c.name}${c.venue ? `, ${c.venue}` : ''}. Desenvolvido por LPJSPORTS.PT.`));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (p === '/healthz') return new Response('ok');
    try {
      // Página e API do gestor da plataforma
      if (p === '/gestor' || p === '/gestor/') {
        const res = await env.ASSETS.fetch(new Request(new URL('/', url), request));
        return withSecurity(await comTitulo(res, `Gestor da plataforma · ${MARCA}`, `${MARCA}, plataforma de torneios da LPJSPORTS.PT.`));
      }
      // Conta do clube (quem compra torneios): página da plataforma
      if (p === '/conta' || p === '/conta/') {
        const res = await env.ASSETS.fetch(new Request(new URL('/', url), request));
        return withSecurity(await comTitulo(res, `A minha conta · ${MARCA}`, `${MARCA}, plataforma de torneios da LPJSPORTS.PT.`));
      }
      if (p.startsWith('/api/gestor/') || p.startsWith('/api/circuito/') || p.startsWith('/api/loja/') || p === '/api/conta' || p.startsWith('/api/conta/')) {
        const stub = env.PLATAFORMA.get(env.PLATAFORMA.idFromName('plataforma'));
        return await stub.fetch(request);
      }
      // Torneios: /t/<endereço>/ (jogadoras), /t/<endereço>/staff (diretor de prova), /t/<endereço>/equipa ...
      const t = p.match(/^\/t\/([a-z0-9][a-z0-9-]{2,39})(\/.*)?$/);
      if (t) {
        const resto = t[2] || '/';
        if (resto.startsWith('/api/')) return await paraTorneio(env, `t:${t[1]}`, request, resto);
        if (PAGINA.test(resto)) return paginaTorneio(env, request, url, t[1], resto);
        if (!t[2]) return Response.redirect(new URL(`/t/${t[1]}/`, url), 301);
        return withSecurity(await env.ASSETS.fetch(new Request(new URL(resto, url), request)));
      }
      // Endereços de sempre (sem /t/): o torneio por omissão (no MLO, o Madeira Ladies Open 2026)
      if (p.startsWith('/api/')) {
        if (!env.DEFAULT_TOURNAMENT) return falha(404, 'worker', 'sem torneio neste endereço');
        return await paraTorneio(env, env.DEFAULT_TOURNAMENT, request);
      }
      if (PAGINA.test(p)) {
        if (env.DEFAULT_TOURNAMENT) return pagina(env, request, url);
        // endereço de teste da plataforma: sem torneio por omissão, a página leva o nome da plataforma
        const res = await env.ASSETS.fetch(new Request(new URL('/', url), request));
        return withSecurity(await comTitulo(res, MARCA, `${MARCA}, plataforma de torneios da LPJSPORTS.PT.`));
      }
    } catch (e) {
      return falha(503, 'worker', String((e && e.message) || e));
    }
    return withSecurity(await env.ASSETS.fetch(request));
  },
};
