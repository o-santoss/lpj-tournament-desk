// Loja da LPJ Tournament Desk: a página inicial mostra os planos (server/planos.js); quem escolhe um plano preenche os
// dados do torneio, paga no Stripe Checkout e, com o pagamento confirmado, o torneio é criado sozinho com os módulos
// do plano. A página final mostra o endereço do torneio e o código do diretor de prova.
// Vive no Durable Object «Plataforma» (server/plataforma.js), ao lado da lista de torneios.
//
//   GET  /api/loja/planos                     planos e modo de pagamento ('stripe', 'demo' ou 'off')
//   POST /api/loja/checkout                   { plan, club, name, email, from, to, courts, kind, venue, lang }
//                                             guarda o pedido e devolve { url } (página do Stripe, ou a de demonstração)
//   GET  /api/loja/pedidos/:id?k=…            estado do pedido; se ainda não estava pago pergunta ao Stripe e, se já
//                                             estiver, cria o torneio. Pago e criado: endereço e código do diretor
//   POST /api/loja/pedidos/:id/simular { k }  só em modo de demonstração (CHECKOUT_DEMO=1): faz de conta que pagou
//   POST /api/loja/webhook                    aviso do Stripe (checkout.session.completed), com assinatura verificada
//
// Segredos (na Cloudflare, nunca no código): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. Sem STRIPE_SECRET_KEY nem
// CHECKOUT_DEMO=1 a loja não aceita pedidos (para ninguém ficar com um torneio sem pagar).
// Nada se apaga: pedidos que não chegam a ser pagos ficam «pendente».
import { newToken, sameText } from './db.js';
import { isoNow } from './time.js';
import { normalizeConfig } from './ctx.js';
import { PLANOS, CUSTOM, MARCA, FUNDOS, CORES, planoDoPedido, marcaLimpa } from './planos.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const refuse = (status, code, params = {}) => json(status, { error: { code, params } });
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const STRIPE = 'https://api.stripe.com/v1';

// «Funchal Open 2027» → «funchal-open-2027» (endereço do torneio)
export function slugDe(nome) {
  const s = String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34).replace(/-+$/, '');
  return s.length >= 3 ? s : `torneio-${s || 'novo'}`.replace(/-+$/, '');
}

// Planos como o ecrã os mostra (sem nada interno)
export const planosPublicos = () => PLANOS.map((p) => ({ id: p.id, name: p.name, price: p.price, currency: 'eur', maxCourts: p.maxCourts, kinds: p.kinds, featured: !!p.featured, modules: p.modules, pt: p.pt, en: p.en }));
export const customPublico = () => ({ ...CUSTOM, currency: 'eur' });
export const marcaPublica = () => ({ ...MARCA, fundos: FUNDOS, cores: CORES });
// Logótipo do clube: imagem PNG, JPEG ou WebP em «data:» (o browser já a reduz), até ~300 KB
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const LOGO_MAX = 960_000;

// Corpo «x-www-form-urlencoded» com chaves encaixadas, como a API do Stripe pede
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
// Assinatura do Stripe: cabeçalho «t=…,v1=…»; HMAC-SHA256 de «t.corpo» com o segredo do webhook; até 5 minutos
export async function assinaturaStripeValida(corpo, cabecalho, segredo, agoraSeg = Math.floor(Date.now() / 1000)) {
  if (!cabecalho || !segredo) return false;
  let t = null; const v1 = [];
  for (const p of String(cabecalho).split(',')) {
    const [k, v] = p.split('=');
    if (k === 't') t = v; else if (k === 'v1' && v) v1.push(v);
  }
  if (!t || !v1.length || Math.abs(agoraSeg - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const esperado = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${corpo}`)));
  return v1.some((s) => s.length === esperado.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ esperado.charCodeAt(i)), 0) === 0);
}

// criar(slug, cfgBody) → { status, data } (cria o torneio e dá o código do diretor; ver server/plataforma.js)
// existe(slug) → true se o endereço já está usado ou é reservado
// contaDe(request) → email da conta com sessão (ou null); aoCriar(pedido, origin) → depois de o torneio ser criado
export function makeLoja({ sql, criar, existe, log = () => {}, contaDe = async () => null, aoCriar = async () => {}, stripeKey = null, webhookSecret = null, demo = false, fetchImpl = (...a) => fetch(...a) }) {
  sql.exec(`CREATE TABLE IF NOT EXISTS loja_pedidos (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL,
    plan TEXT NOT NULL,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    email TEXT NOT NULL,
    dados TEXT NOT NULL,
    status TEXT NOT NULL,
    stripe_session TEXT,
    slug TEXT,
    code TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    paid_at TEXT,
    done_at TEXT
  )`);
  const modo = stripeKey ? 'stripe' : demo ? 'demo' : 'off';

  // pedidos por IP: 20 por hora chegam para quem compra a sério
  const pedidosIp = new Map();
  const demais = (ip) => {
    const l = (pedidosIp.get(ip) || []).filter((t) => Date.now() - t < 3600000);
    pedidosIp.set(ip, [...l, Date.now()]);
    return l.length >= 20;
  };

  async function stripe(method, path, body) {
    const r = await fetchImpl(`${STRIPE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${stripeKey}`, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: body ? form(body).toString() : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`stripe ${r.status}: ${(data.error && data.error.message) || ''}`.slice(0, 300));
    return data;
  }

  // Dados do torneio que chegam do formulário → corpo da configuração (o mesmo que a página do gestor envia)
  function cfgBody(p, d) {
    return {
      kind: d.kind, name: d.name, venue: d.venue, from: d.from, to: d.to, courts: d.courts, tz: 'Europe/Lisbon',
      modules: p.modules, // a competição liga-se sozinha nos torneios sociais (server/ctx.js)
      ...(d.brand ? { brand: { accent: d.brand.accent, fundo: d.brand.fundo }, logo: d.brand.logo || undefined } : {}),
    };
  }

  // Paga e ainda sem torneio: cria-o (uma só vez, mesmo que o Stripe avise duas vezes e a página pergunte ao mesmo tempo)
  const aCriar = new Set();
  async function entregar(id, origin) {
    const o = sql.get('SELECT * FROM loja_pedidos WHERE id = ?', id);
    if (!o || o.status !== 'pago' || aCriar.has(id)) return;
    aCriar.add(id);
    try {
      const d = JSON.parse(o.dados);
      const p = planoDoPedido(o.plan, d);
      const base = slugDe(d.name);
      let r = null; let slug = base;
      for (let k = 1; k <= 50; k += 1) {
        slug = k === 1 ? base : `${base.slice(0, 36)}-${k}`;
        if (existe(slug)) continue;
        r = await criar(slug, cfgBody(p, d));
        if (!(r.status === 409 && r.data?.error?.code === 'slug_taken')) break;
      }
      if (!r || r.status >= 400) {
        const err = (r && r.data && r.data.error && r.data.error.code) || 'sem_endereco';
        sql.run("UPDATE loja_pedidos SET status = 'falhou', error = ? WHERE id = ?", err, id);
        log('loja_falhou', { pedido: id, erro: err });
        return;
      }
      sql.run("UPDATE loja_pedidos SET status = 'criado', slug = ?, code = ?, done_at = ? WHERE id = ? AND status = 'pago'", slug, r.data.code, isoNow(), id);
      log('torneio_comprado', { pedido: id, slug, plan: o.plan, club: d.club });
      if (origin) await aoCriar(sql.get('SELECT * FROM loja_pedidos WHERE id = ?', id), origin);
    } finally {
      aCriar.delete(id);
    }
  }

  function marcarPago(id) {
    sql.run("UPDATE loja_pedidos SET status = 'pago', paid_at = ? WHERE id = ? AND status = 'pendente'", isoNow(), id);
  }

  function estado(o) {
    const d = JSON.parse(o.dados);
    const p = planoDoPedido(o.plan, d);
    const out = { id: o.id, status: o.status, plan: o.plan, planName: p ? p.name : o.plan, amount: o.amount, currency: o.currency, name: d.name, club: d.club, email: o.email, brand: !!d.brand };
    if (o.status === 'criado') {
      const c = JSON.parse(o.dados);
      out.slug = o.slug;
      out.code = o.code;
      out.links = {
        players: `/t/${o.slug}/`, staff: `/t/${o.slug}/staff`,
        ...(p && p.modules.equipa ? { team: `/t/${o.slug}/equipa` } : {}),
        ...(c.kind === 'social' ? { prova: `/t/${o.slug}/prova`, arbitragem: `/t/${o.slug}/arbitragem` } : {}),
      };
    }
    if (o.status === 'falhou') out.error = o.error;
    return out;
  }

  async function body(request, max = 20_000) {
    const t = await request.text();
    if (t.length > max) return null;
    try { return t ? JSON.parse(t) : {}; } catch { return null; }
  }

  async function handle(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    const ip = request.headers.get('cf-connecting-ip') || 'local';

    if (m === 'GET' && p === '/api/loja/planos') return json(200, { planos: planosPublicos(), custom: customPublico(), marca: marcaPublica(), pagamento: modo });

    if (m === 'POST' && p === '/api/loja/checkout') {
      if (modo === 'off') return refuse(503, 'loja_fechada');
      const b = await body(request, 1_200_000);
      if (!b) return refuse(400, 'bad_json');
      // Identidade do clube (opção): cor de destaque, fundo e logótipo
      let brand = null;
      if (b.brand) {
        brand = marcaLimpa(b.brand);
        if (!brand) return refuse(400, 'loja_marca_cor');
        const logo = b.brand.logo ? String(b.brand.logo) : '';
        if (logo && (logo.length > LOGO_MAX || !LOGO.test(logo))) return refuse(400, 'loja_marca_logo');
        if (logo) brand.logo = logo;
      }
      const base = planoDoPedido(b.plan, { modules: b.modules, kind: b.kind, brand });
      if (!base) return refuse(400, 'loja_plano');
      const d = {
        club: clean(b.club, 80), name: clean(b.name, 80), venue: clean(b.venue, 80), from: clean(b.from, 10), to: clean(b.to, 10),
        courts: Number(b.courts), kind: base.kinds.includes(b.kind) ? b.kind : base.kinds[0], lang: b.lang === 'en' ? 'en' : 'pt',
      };
      // Custom: guardam-se os módulos escolhidos (o preço calcula-se aqui, nunca vem do browser)
      if (brand) d.brand = brand;
      // preço final: plano × duração (datas) × tipo (os sociais são mais baratos); calcula-se sempre aqui
      const pl = planoDoPedido(base.id, { modules: b.modules, kind: d.kind, brand, from: d.from, to: d.to });
      if (pl.id === 'custom') {
        d.modules = Object.keys(pl.modules);
        if (!d.modules.length && d.kind !== 'social') return refuse(400, 'loja_modulos');
      }
      // a conta é o email: com sessão aberta, o torneio fica na conta de quem está a comprar
      const email = (await contaDe(request)) || clean(b.email, 120).toLowerCase();
      if (!d.club) return refuse(400, 'loja_clube');
      if (!EMAIL.test(email)) return refuse(400, 'loja_email');
      if (!Number.isInteger(d.courts) || d.courts < 1 || d.courts > pl.maxCourts) return refuse(400, 'loja_campos', { max: pl.maxCourts });
      const v = normalizeConfig(cfgBody(pl, d), 'validar');
      if (v.error) return refuse(400, v.error);
      if (demais(ip)) return refuse(429, 'too_many_attempts');
      const id = `p_${newToken().slice(0, 20)}`;
      const k = newToken();
      sql.run('INSERT INTO loja_pedidos(id, token, plan, amount, currency, email, dados, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, k, pl.id, pl.price, 'eur', email, JSON.stringify(d), 'pendente', isoNow());
      log('loja_pedido', { pedido: id, plan: pl.id, modo });
      const volta = `${url.origin}/?pedido=${encodeURIComponent(id)}&k=${encodeURIComponent(k)}`;
      if (modo === 'demo') return json(201, { id, url: volta, demo: true });
      try {
        const s = await stripe('POST', '/checkout/sessions', {
          mode: 'payment',
          client_reference_id: id,
          customer_email: email,
          locale: d.lang,
          line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: pl.price, product_data: { name: `LPJ Tournament Desk · ${pl.name}${pl.brand ? ' + identidade do clube' : ''}`, description: d.name } } } },
          metadata: { pedido: id, plan: pl.id },
          payment_intent_data: { metadata: { pedido: id, plan: pl.id } },
          success_url: volta,
          cancel_url: `${url.origin}/?checkout=${pl.id}`,
        });
        sql.run('UPDATE loja_pedidos SET stripe_session = ? WHERE id = ?', s.id, id);
        return json(201, { id, url: s.url });
      } catch (e) {
        console.error('checkout stripe falhou', String((e && e.message) || e));
        sql.run("UPDATE loja_pedidos SET error = 'stripe' WHERE id = ?", id);
        return refuse(502, 'loja_pagamento');
      }
    }

    let mm;
    if ((mm = p.match(/^\/api\/loja\/pedidos\/(p_[A-Za-z0-9_-]{4,40})(\/simular)?$/))) {
      const id = mm[1];
      const k = m === 'GET' ? url.searchParams.get('k') : ((await body(request)) || {}).k;
      const o = sql.get('SELECT * FROM loja_pedidos WHERE id = ?', id);
      if (!o || !k || !sameText(String(k), o.token)) return refuse(404, 'not_found');
      if (m === 'POST' && mm[2]) {
        if (modo !== 'demo') return refuse(403, 'loja_sem_demo');
        marcarPago(id);
        await entregar(id, url.origin);
        return json(200, estado(sql.get('SELECT * FROM loja_pedidos WHERE id = ?', id)));
      }
      if (m !== 'GET' || mm[2]) return refuse(404, 'not_found');
      // quem volta do Stripe pode chegar antes do aviso: pergunta-se ao Stripe se já está pago
      if (o.status === 'pendente' && o.stripe_session && stripeKey) {
        try {
          const s = await stripe('GET', `/checkout/sessions/${encodeURIComponent(o.stripe_session)}`);
          if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') marcarPago(id);
        } catch (e) { console.error('stripe: estado do pedido', String((e && e.message) || e)); }
      }
      await entregar(id, url.origin);
      return json(200, estado(sql.get('SELECT * FROM loja_pedidos WHERE id = ?', id)));
    }

    if (m === 'POST' && p === '/api/loja/webhook') {
      const corpo = await request.text();
      if (corpo.length > 500_000) return refuse(400, 'bad_json');
      if (!(await assinaturaStripeValida(corpo, request.headers.get('stripe-signature'), webhookSecret))) return refuse(400, 'assinatura');
      let ev;
      try { ev = JSON.parse(corpo); } catch { return refuse(400, 'bad_json'); }
      if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
        const s = ev.data && ev.data.object;
        const id = s && ((s.metadata && s.metadata.pedido) || s.client_reference_id);
        const o = id && sql.get('SELECT id, stripe_session FROM loja_pedidos WHERE id = ?', id);
        if (o && o.stripe_session === s.id && (s.payment_status === 'paid' || s.payment_status === 'no_payment_required')) {
          marcarPago(id);
          await entregar(id, url.origin);
        }
      }
      return json(200, { received: true });
    }
    return null;
  }

  // Para o gestor da plataforma: os pedidos mais recentes (sem o código do diretor nem a chave do pedido)
  const pedidos = () => sql.all('SELECT id, plan, amount, currency, email, dados, status, slug, error, created_at, paid_at, done_at FROM loja_pedidos ORDER BY created_at DESC LIMIT 200')
    .map((o) => { const d = JSON.parse(o.dados); if (d.brand) d.brand = { ...d.brand, logo: !!d.brand.logo }; return { ...o, dados: d }; });

  return { handle, pedidos, modo };
}
