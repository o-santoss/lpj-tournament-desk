// Contas dos clubes: entrar com um link no email (sem palavra-passe), ver os torneios e pagamentos do email,
// pedir um código novo do diretor de prova e reutilizar a identidade do clube.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: { exec(q, ...a) { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}

function mundo(loja, conta) {
  const dos = new Map();
  const torneioDO = (nome) => {
    if (!dos.has(nome)) dos.set(nome, makeTorneio({ sql: doSql(fakeStorage()), slug: nome.replace(/^t:/, ''), legacy: false }));
    return dos.get(nome);
  };
  const plat = makePlataforma({
    sql: doSql(fakeStorage()), adminCode: 'GESTOR-LUIS', loja, conta,
    torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
  });
  const call = async (handler, method, path, body, auth) => {
    const r = await handler(new Request(`https://desk.example${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }));
    return { ...(await r.json().catch(() => ({}))), status: r.status };
  };
  return {
    p: (method, path, body, auth) => call((r) => plat.handle(r), method, path, body, auth),
    t: (slug, method, path, body, auth) => call((r) => torneioDO(`t:${slug}`).handle(r), method, path, body, auth),
  };
}

const PEDIDO = { plan: 'pro', club: 'Clube de Ténis do Funchal', name: 'Funchal Open 2027', email: 'Org@Clube.pt', from: '2027-03-10', to: '2027-03-14', courts: 6, lang: 'pt' };
const q = (url) => Object.fromEntries(new URL(url, 'https://desk.example').searchParams);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
async function comprar(w, extra = {}, auth) {
  const c = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, ...extra }, auth);
  return w.p('POST', `/api/loja/pedidos/${q(c.url).pedido}/simular`, { k: q(c.url).k });
}
async function entrar(w, email) {
  const l = await w.p('POST', '/api/conta/link', { email });
  const s = await w.p('POST', '/api/conta/entrar', { token: q(l.link).entrar });
  return `Conta ${s.token}`;
}

test('conta: entra com o link (uma vez só) e vê os torneios comprados antes com o mesmo email', async () => {
  const w = mundo({ demo: true });
  const s1 = await comprar(w);
  const s2 = await comprar(w, { name: 'Funchal Indoor 2027', plan: 'custom', modules: ['campos'], brand: { accent: '#2f80ed', fundo: 'noite', logo: PNG } });
  await comprar(w, { name: 'Outro Clube Open', email: 'outro@clube.pt' });
  assert.equal((await w.p('GET', '/api/conta')).status, 401);
  assert.equal((await w.p('GET', '/api/conta/modo')).envio, 'demo');

  const l = await w.p('POST', '/api/conta/link', { email: ' ORG@clube.pt ' });
  assert.equal(l.demo, true);
  assert.match(l.link, /^https:\/\/desk\.example\/conta\?entrar=/);
  const tok = q(l.link).entrar;
  assert.equal((await w.p('POST', '/api/conta/entrar', { token: 'x' + tok })).error.code, 'conta_link_invalido');
  const s = await w.p('POST', '/api/conta/entrar', { token: tok });
  assert.equal(s.email, 'org@clube.pt');
  assert.equal((await w.p('POST', '/api/conta/entrar', { token: tok })).error.code, 'conta_link_invalido'); // só uma vez
  const auth = `Conta ${s.token}`;

  const c = await w.p('GET', '/api/conta', null, auth);
  assert.equal(c.email, 'org@clube.pt');
  assert.deepEqual(c.torneios.map((x) => x.slug).sort(), [s1.slug, s2.slug].sort());
  assert.equal(c.torneios.find((x) => x.slug === s1.slug).code, s1.code);
  assert.equal(c.pagamentos.length, 2);
  assert.deepEqual(c.marca, { accent: '#2f80ed', fundo: 'noite', logo: true });
  const mk = await w.p('GET', '/api/conta/marca', null, auth);
  assert.equal(mk.marca.logo, PNG);

  // código novo do diretor: o antigo deixa de servir, o novo entra; torneios de outros não
  const n = await w.p('POST', `/api/conta/torneios/${s1.slug}/codigo`, null, auth);
  assert.match(n.code, /^DIR-/);
  assert.notEqual(n.code, s1.code);
  assert.equal((await w.t(s1.slug, 'POST', '/api/staff/login', { code: s1.code })).status, 401);
  assert.ok((await w.t(s1.slug, 'POST', '/api/staff/login', { code: n.code })).token);
  assert.equal((await w.p('GET', '/api/conta', null, auth)).torneios.find((x) => x.slug === s1.slug).code, n.code);
  assert.equal((await w.p('POST', '/api/conta/torneios/outro-clube-open/codigo', null, auth)).status, 404);

  // com a sessão aberta, a compra fica na conta mesmo que o formulário traga outro email
  const s3 = await comprar(w, { name: 'Terceiro Open', email: 'engano@x.pt' }, auth);
  assert.ok((await w.p('GET', '/api/conta', null, auth)).torneios.some((x) => x.slug === s3.slug));

  // sair
  assert.equal((await w.p('POST', '/api/conta/sair', null, auth)).ok, true);
  assert.equal((await w.p('GET', '/api/conta', null, auth)).status, 401);
});

test('conta: limites, email inválido e sem envio configurado', async () => {
  const w = mundo({ demo: true });
  assert.equal((await w.p('POST', '/api/conta/link', { email: 'nada' })).error.code, 'loja_email');
  for (let i = 0; i < 5; i += 1) assert.equal((await w.p('POST', '/api/conta/link', { email: 'a@b.pt' })).ok, true);
  assert.equal((await w.p('POST', '/api/conta/link', { email: 'a@b.pt' })).status, 429);
  // sem demonstração nem Resend: não há links
  const w2 = mundo({});
  assert.equal((await w2.p('POST', '/api/conta/link', { email: 'a@b.pt' })).error.code, 'conta_sem_email');
  // com o Stripe ligado o link nunca aparece no ecrã, mesmo que a demonstração tenha ficado ligada
  const w3 = mundo({ demo: true, stripeKey: 'sk_test_x', fetchImpl: async () => new Response('{}') });
  assert.equal((await w3.p('POST', '/api/conta/link', { email: 'a@b.pt' })).error.code, 'conta_sem_email');
});

test('conta com Resend: o link vai por email (não aparece) e a compra manda o email do torneio pronto', async () => {
  const enviados = [];
  const fetchImpl = async (u, o) => { enviados.push({ u, ...JSON.parse(o.body), auth: o.headers.Authorization }); return new Response('{"id":"e1"}'); };
  const w = mundo({ demo: true, fetchImpl }, { resendKey: 're_teste', emailFrom: 'LPJ <contas@lpj.pt>', fetchImpl });
  assert.equal((await w.p('GET', '/api/conta/modo')).envio, 'email');
  const s = await comprar(w);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].u, 'https://api.resend.com/emails');
  assert.equal(enviados[0].auth, 'Bearer re_teste');
  assert.deepEqual(enviados[0].to, ['org@clube.pt']);
  assert.match(enviados[0].subject, /Funchal Open 2027/);
  assert.ok(!enviados[0].html.includes(s.code), 'o código do diretor não vai no email');
  const l = await w.p('POST', '/api/conta/link', { email: 'org@clube.pt' });
  assert.equal(l.ok, true);
  assert.equal(l.link, undefined);
  assert.equal(enviados.length, 2);
  const link = enviados[1].text.match(/https:\/\/\S+/)[0];
  const ss = await w.p('POST', '/api/conta/entrar', { token: q(link).entrar });
  assert.equal(ss.email, 'org@clube.pt');
  // o link do email do torneio pronto também entra
  const link0 = enviados[0].text.match(/https:\/\/desk\.example\/conta\S+/)[0];
  assert.equal((await w.p('POST', '/api/conta/entrar', { token: q(link0).entrar })).email, 'org@clube.pt');
  assert.equal((await w.p('GET', '/api/conta', null, `Conta ${ss.token}`)).torneios[0].slug, s.slug);
  void entrar;
});
