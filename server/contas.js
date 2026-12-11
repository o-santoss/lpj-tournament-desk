// Contas dos clubes (quem compra torneios na página inicial). Não há palavra-passe: entra-se com um link enviado por
// email, que vale 15 minutos e só serve uma vez. A conta é o email: todos os torneios comprados com esse email
// (também os de antes de haver contas) aparecem lá, com os pagamentos e o código do diretor de prova.
// As/os jogadores/as e a equipa continuam sem conta (entram com o código do torneio, como sempre).
// Vive no Durable Object «Plataforma» (server/plataforma.js), ao lado da loja (server/loja.js).
//
//   POST /api/conta/link    { email, lang }  envia o link de entrada (em modo de teste devolve-o para aparecer no ecrã)
//   POST /api/conta/entrar  { token }        troca o link por uma sessão de 30 dias → { token, email }
//   GET  /api/conta                          email, torneios, pagamentos e identidade do clube guardada
//   GET  /api/conta/marca                    a última identidade do clube (cores e logótipo), para uma compra nova
//   POST /api/conta/torneios/:slug/codigo    código novo do diretor de prova (o anterior deixa de servir)
//   POST /api/conta/sair                     termina a sessão
//
// Envio de email: Resend (https://resend.com). Segredo RESEND_API_KEY na Cloudflare e MAIL_FROM (remetente de um
// domínio verificado no Resend). Sem chave, em modo de demonstração (CHECKOUT_DEMO=1) o link aparece no ecrã; sem
// chave nem demonstração não há entrada na conta. Os links e as sessões guardam-se só como hash (SHA-256).
import { newToken } from './db.js';
import { isoNow } from './time.js';
import { planoDoPedido } from './planos.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const refuse = (status, code, params = {}) => json(status, { error: { code, params } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LINK_MIN = 15;
const SESSAO_DIAS = 30;
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const depois = (ms) => new Date(Date.now() + ms).toISOString();

export async function hashDe(token) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

// sql, log, torneio(slug, method, path, body), demo, resendKey, emailFrom, fetchImpl
export function makeContas({ sql, log = () => {}, torneio, demo = false, resendKey = null, emailFrom = null, fetchImpl = (...a) => fetch(...a) }) {
  sql.exec(`CREATE TABLE IF NOT EXISTS contas (
    email TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS conta_links (
    hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS conta_sessoes (
    hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`);
  const envio = resendKey ? 'email' : demo ? 'demo' : 'off';
  const from = emailFrom || 'LPJ Tournament Desk <onboarding@resend.dev>';

  // limites: 5 links por email e 20 por IP em cada hora
  const pedidos = new Map();
  const demais = (k, max) => {
    const l = (pedidos.get(k) || []).filter((t) => Date.now() - t < 3600000);
    pedidos.set(k, [...l, Date.now()]);
    return l.length >= max;
  };

  async function enviar(to, subject, html, text) {
    const r = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    if (!r.ok) throw new Error(`resend ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  }

  // Link de entrada novo para este email → endereço completo
  async function novoLink(email, origin, minutos = LINK_MIN) {
    const token = newToken(32);
    sql.run('INSERT INTO conta_links(hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)', await hashDe(token), email, isoNow(), depois(minutos * 60000));
    sql.run('DELETE FROM conta_links WHERE expires_at < ?', depois(-7 * 86400000));
    return `${origin}/conta?entrar=${encodeURIComponent(token)}`;
  }

  const caixa = (titulo, corpo, botao, link, nota) => `<!doctype html><html><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1c1a17">
<div style="max-width:520px;margin:0 auto;padding:32px 20px"><p style="font-size:12px;letter-spacing:.12em;color:#9a6b45;font-weight:bold">LPJ SPORTS · TOURNAMENT DESK</p>
<h1 style="font-size:22px;margin:8px 0 16px">${titulo}</h1>${corpo}
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#c8895a;color:#14110d;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:999px;display:inline-block">${botao}</a></p>
<p style="font-size:13px;color:#6b645b">${nota}</p></div></body></html>`;

  async function emailEntrada(email, link, lang) {
    const pt = lang !== 'en';
    const assunto = pt ? 'Entrar na tua conta · LPJ Tournament Desk' : 'Sign in to your account · LPJ Tournament Desk';
    const nota = pt ? `O link vale ${LINK_MIN} minutos e só serve uma vez. Se não pediste para entrar, ignora este email.` : `The link works for ${LINK_MIN} minutes and only once. If you did not ask to sign in, ignore this email.`;
    await enviar(email, assunto,
      caixa(pt ? 'Entrar na tua conta' : 'Sign in to your account', `<p>${pt ? 'Carrega no botão para veres os teus torneios, pagamentos e acessos.' : 'Tap the button to see your tournaments, payments and access.'}</p>`, pt ? 'Entrar na conta' : 'Sign in', link, nota),
      `${pt ? 'Entrar na conta' : 'Sign in'}: ${link}\n\n${nota}`);
  }

  // Depois de uma compra: o torneio está pronto (endereços) e um link para a conta, onde está o código do diretor
  async function torneioPronto(o, origin) {
    if (envio !== 'email') return;
    try {
      const d = JSON.parse(o.dados);
      const pt = d.lang !== 'en';
      const link = await novoLink(o.email, origin, 24 * 60);
      const pag = `${origin}/t/${o.slug}/`;
      const nota = pt ? 'O link da conta vale 24 horas. Depois disso, entra em «A minha conta» na página inicial com este email.' : 'The account link works for 24 hours. After that, sign in from “My account” on the home page with this email.';
      await enviar(o.email, pt ? `${d.name} está pronto · LPJ Tournament Desk` : `${d.name} is ready · LPJ Tournament Desk`,
        caixa(pt ? `${esc(d.name)} está pronto` : `${esc(d.name)} is ready`,
          `<p>${pt ? 'Página dos/as jogadores/as' : 'Players page'}: <a href="${esc(pag)}">${esc(pag)}</a><br>${pt ? 'Painel do diretor de prova' : 'Tournament director panel'}: <a href="${esc(pag)}staff">${esc(pag)}staff</a></p><p>${pt ? 'O código do diretor de prova está na tua conta.' : 'The tournament director code is in your account.'}</p>`,
          pt ? 'Abrir a minha conta' : 'Open my account', link, nota),
        `${pag}\n${pag}staff\n\n${pt ? 'Conta' : 'Account'}: ${link}\n\n${nota}`);
    } catch (e) { console.error('email do torneio pronto falhou', String((e && e.message) || e)); }
  }

  async function sessao(request) {
    const h = request.headers.get('authorization') || '';
    const tok = h.startsWith('Conta ') ? h.slice(6) : '';
    if (!tok) return null;
    const s = sql.get('SELECT email, expires_at FROM conta_sessoes WHERE hash = ?', await hashDe(tok));
    return s && s.expires_at > isoNow() ? s.email : null;
  }

  // Torneios e pagamentos da conta: os pedidos da loja com este email (os mais recentes primeiro)
  const pedidosDe = (email) => sql.all('SELECT * FROM loja_pedidos WHERE email = ? AND status != ? ORDER BY created_at DESC', email, 'pendente');
  function resumo(email) {
    const ps = pedidosDe(email);
    const arquivados = new Set(sql.all('SELECT slug FROM torneios WHERE archived_at IS NOT NULL').map((x) => x.slug));
    const torneios = []; const pagamentos = []; let marca = null;
    for (const o of ps) {
      const d = JSON.parse(o.dados);
      const p = planoDoPedido(o.plan, d);
      pagamentos.push({ id: o.id, at: o.paid_at || o.created_at, amount: o.amount, currency: o.currency, plan: o.plan, planName: p ? p.name : o.plan, brand: !!d.brand, name: d.name, status: o.status });
      if (o.status === 'criado' && o.slug) {
        torneios.push({
          slug: o.slug, name: d.name, club: d.club, from: d.from, to: d.to, kind: d.kind, plan: o.plan, planName: p ? p.name : o.plan,
          code: o.code, archived: arquivados.has(o.slug),
          links: { players: `/t/${o.slug}/`, staff: `/t/${o.slug}/staff`, ...(p && p.modules.equipa ? { team: `/t/${o.slug}/equipa` } : {}), ...(d.kind === 'social' ? { prova: `/t/${o.slug}/prova` } : {}) },
        });
      }
      if (!marca && d.brand) marca = { accent: d.brand.accent, fundo: d.brand.fundo, logo: !!d.brand.logo };
    }
    return { email, torneios, pagamentos, marca };
  }

  async function body(request, max = 4_000) {
    const t = await request.text();
    if (t.length > max) return null;
    try { return t ? JSON.parse(t) : {}; } catch { return null; }
  }

  async function handle(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    const ip = request.headers.get('cf-connecting-ip') || 'local';

    if (m === 'GET' && p === '/api/conta/modo') return json(200, { envio });

    if (m === 'POST' && p === '/api/conta/link') {
      if (envio === 'off') return refuse(503, 'conta_sem_email');
      const b = (await body(request)) || {};
      const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
      if (!EMAIL.test(email)) return refuse(400, 'loja_email');
      if (demais(`ip:${ip}`, 20) || demais(`e:${email}`, 5)) return refuse(429, 'too_many_attempts');
      const link = await novoLink(email, url.origin);
      log('conta_link', { envio });
      if (envio === 'demo') return json(200, { ok: true, demo: true, link });
      try { await emailEntrada(email, link, b.lang); } catch (e) {
        console.error('email de entrada falhou', String((e && e.message) || e));
        return refuse(502, 'conta_email_falhou');
      }
      return json(200, { ok: true });
    }

    if (m === 'POST' && p === '/api/conta/entrar') {
      const b = (await body(request)) || {};
      const h = await hashDe(String(b.token || ''));
      const l = b.token && sql.get('SELECT * FROM conta_links WHERE hash = ?', h);
      if (!l || l.used_at || l.expires_at < isoNow()) return refuse(400, 'conta_link_invalido');
      sql.run('UPDATE conta_links SET used_at = ? WHERE hash = ? AND used_at IS NULL', isoNow(), h);
      if (!sql.get('SELECT email FROM contas WHERE email = ?', l.email)) sql.run('INSERT INTO contas(email, created_at) VALUES (?, ?)', l.email, isoNow());
      sql.run('UPDATE contas SET last_login_at = ? WHERE email = ?', isoNow(), l.email);
      const token = newToken(32);
      sql.run('INSERT INTO conta_sessoes(hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)', await hashDe(token), l.email, isoNow(), depois(SESSAO_DIAS * 86400000));
      sql.run('DELETE FROM conta_sessoes WHERE expires_at < ?', isoNow());
      log('conta_entrou', {});
      return json(200, { token, email: l.email });
    }

    if (!p.startsWith('/api/conta')) return null;
    const email = await sessao(request);
    if (!email) return refuse(401, 'conta_sessao');

    if (m === 'GET' && p === '/api/conta') return json(200, resumo(email));
    if (m === 'GET' && p === '/api/conta/marca') {
      for (const o of pedidosDe(email)) {
        const d = JSON.parse(o.dados);
        if (d.brand) return json(200, { marca: { accent: d.brand.accent, fundo: d.brand.fundo, logo: d.brand.logo || null } });
      }
      return json(200, { marca: null });
    }
    if (m === 'POST' && p === '/api/conta/sair') {
      const h = request.headers.get('authorization').slice(6);
      sql.run('DELETE FROM conta_sessoes WHERE hash = ?', await hashDe(h));
      return json(200, { ok: true });
    }
    const mm = p.match(/^\/api\/conta\/torneios\/([a-z0-9-]{3,40})\/codigo$/);
    if (m === 'POST' && mm) {
      const o = sql.get("SELECT id FROM loja_pedidos WHERE email = ? AND slug = ? AND status = 'criado'", email, mm[1]);
      if (!o) return refuse(404, 'not_found');
      const r = await torneio(mm[1], 'POST', '/__plataforma/codigo');
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.code) return refuse(r.status >= 400 ? r.status : 500, (data.error && data.error.code) || 'server_error');
      sql.run('UPDATE loja_pedidos SET code = ? WHERE id = ?', data.code, o.id);
      log('conta_codigo_diretor', { slug: mm[1] });
      return json(200, { code: data.code });
    }
    return refuse(404, 'not_found');
  }

  return { handle, sessao, torneioPronto, envio };
}
