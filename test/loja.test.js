// Loja da página inicial: escolher um plano, pagar (Stripe ou demonstração) e receber o torneio com os módulos do plano.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';
import { assinaturaStripeValida, slugDe } from '../server/loja.js';
import { PLANOS } from '../server/planos.js';
import { setNowOverride } from '../server/time.js';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: { exec(q, ...a) { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}

function mundo(loja) {
  const dos = new Map();
  const torneioDO = (nome) => {
    if (!dos.has(nome)) dos.set(nome, makeTorneio({ sql: doSql(fakeStorage()), slug: nome.replace(/^t:/, ''), legacy: false }));
    return dos.get(nome);
  };
  const plat = makePlataforma({
    sql: doSql(fakeStorage()), adminCode: 'GESTOR-LUIS', loja,
    torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
  });
  const call = async (handler, method, path, body, token, headers = {}, raw = null) => {
    const r = await handler(new Request(`https://desk.example${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    }));
    return { ...(await r.json().catch(() => ({}))), status: r.status };
  };
  return {
    p: (method, path, body, token, headers, raw) => call((r) => plat.handle(r), method, path, body, token, headers, raw),
    t: (slug, method, path, body, token) => call((r) => torneioDO(`t:${slug}`).handle(r), method, path, body, token),
  };
}

const PEDIDO = { plan: 'pro', club: 'Clube de Ténis do Funchal', name: 'Funchal Open 2027', email: 'Org@Clube.pt', from: '2027-03-10', to: '2027-03-14', courts: 6, lang: 'pt' };
const q = (url) => Object.fromEntries(new URL(url, 'https://desk.example').searchParams);

test('planos: três, com preços e módulos; endereço a partir do nome', async () => {
  const w = mundo({ demo: true });
  const r = await w.p('GET', '/api/loja/planos');
  assert.equal(r.pagamento, 'demo');
  assert.deepEqual(r.planos.map((x) => x.id), ['starter', 'pro', 'business']);
  assert.deepEqual(r.planos.map((x) => x.price), PLANOS.map((x) => x.price));
  assert.equal(slugDe('Ténis Açores Open 2027!'), 'tenis-acores-open-2027');
  assert.equal(slugDe('A'), 'torneio-a');
});

test('sem Stripe nem demonstração a loja não aceita pedidos', async () => {
  const w = mundo({});
  assert.equal((await w.p('POST', '/api/loja/checkout', PEDIDO)).error.code, 'loja_fechada');
});

test('demonstração: pedido → pagamento simulado → torneio criado com os módulos do plano e código do diretor', async () => {
  setNowOverride('2027-03-01T08:00');
  const w = mundo({ demo: true });
  // validações antes de pagar
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'gold' })).error.code, 'loja_plano');
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, email: 'x' })).error.code, 'loja_email');
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, courts: 9 })).error.code, 'loja_campos');
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, to: '2027-03-01' })).error.code, 'cfg_days');
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, name: '' })).error.code, 'cfg_name');

  const c = await w.p('POST', '/api/loja/checkout', PEDIDO);
  assert.equal(c.status, 201);
  const { pedido, k } = q(c.url);
  // sem a chave do pedido não se vê nada
  assert.equal((await w.p('GET', `/api/loja/pedidos/${pedido}?k=errada`)).status, 404);
  const antes = await w.p('GET', `/api/loja/pedidos/${pedido}?k=${encodeURIComponent(k)}`);
  assert.equal(antes.status, 200);
  assert.equal(antes.code, undefined);

  const s = await w.p('POST', `/api/loja/pedidos/${pedido}/simular`, { k });
  assert.equal(s.status, 200);
  assert.equal(s.slug, 'funchal-open-2027');
  assert.match(s.code, /^DIR-[A-Z2-9]{8}$/);
  assert.equal(s.links.staff, '/t/funchal-open-2027/staff');
  assert.equal(s.links.team, '/t/funchal-open-2027/equipa');
  // pagar outra vez não cria outro torneio
  const s2 = await w.p('POST', `/api/loja/pedidos/${pedido}/simular`, { k });
  assert.equal(s2.slug, 'funchal-open-2027');
  assert.equal(s2.code, s.code);

  // o torneio existe, com os módulos do Pro e o diretor entra com o código
  const cf = await w.t('funchal-open-2027', 'GET', '/api/config');
  assert.equal(cf.torneio.name, 'Funchal Open 2027');
  assert.deepEqual(cf.courts, [1, 2, 3, 4, 5, 6]);
  const mods = cf.torneio.modules;
  for (const k2 of ['campos', 'avisos', 'fotos', 'equipa', 'shuttle', 'caixa', 'desafio', 'sugestoes']) assert.equal(mods[k2], true, k2);
  assert.equal(mods.contas, false);
  assert.equal(mods.comp, false);
  assert.ok((await w.t('funchal-open-2027', 'POST', '/api/staff/login', { code: s.code })).token);

  // o mesmo nome noutra compra fica com outro endereço
  const c2 = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'starter', courts: 2 });
  const s3 = await w.p('POST', `/api/loja/pedidos/${q(c2.url).pedido}/simular`, { k: q(c2.url).k });
  assert.equal(s3.slug, 'funchal-open-2027-2');
  const m3 = (await w.t('funchal-open-2027-2', 'GET', '/api/config')).torneio.modules;
  assert.deepEqual(Object.keys(m3).filter((x) => m3[x]).sort(), ['avisos', 'campos', 'fotos']);
  assert.equal(s3.links.team, undefined);

  // Business social: competição ligada
  const c3 = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'business', kind: 'social', name: 'Social de Níveis', courts: 10 });
  const s4 = await w.p('POST', `/api/loja/pedidos/${q(c3.url).pedido}/simular`, { k: q(c3.url).k });
  const m4 = (await w.t(s4.slug, 'GET', '/api/config')).torneio;
  assert.equal(m4.kind, 'social');
  assert.equal(m4.modules.comp, true);
  assert.equal(m4.modules.contas, true);
  assert.equal(s4.links.prova, `/t/${s4.slug}/prova`);

  // o gestor vê os pedidos (sem códigos) e os torneios na lista
  const g = (await w.p('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const ped = await w.p('GET', '/api/gestor/pedidos', null, g);
  assert.equal(ped.pedidos.length, 3);
  assert.ok(ped.pedidos.every((x) => x.status === 'criado' && !('code' in x) && !('token' in x)));
  assert.equal((await w.p('GET', '/api/gestor/torneios', null, g)).torneios.length, 3);
  assert.equal((await w.p('GET', '/api/gestor/pedidos')).status, 401);
  setNowOverride(null);
});

test('Stripe: sessão de checkout, regresso à página e aviso assinado criam o torneio uma só vez', async () => {
  setNowOverride('2027-03-01T08:00');
  const chamadas = [];
  let pago = false;
  const fetchImpl = async (url, init) => {
    chamadas.push({ url, init });
    if (init.method === 'POST' && url.endsWith('/checkout/sessions')) return new Response(JSON.stringify({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' }), { status: 200 });
    if (init.method === 'GET' && url.endsWith('/checkout/sessions/cs_test_123')) return new Response(JSON.stringify({ id: 'cs_test_123', payment_status: pago ? 'paid' : 'unpaid' }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  const w = mundo({ stripeKey: 'sk_test_x', webhookSecret: 'whsec_teste', fetchImpl });
  assert.equal((await w.p('GET', '/api/loja/planos')).pagamento, 'stripe');
  const c = await w.p('POST', '/api/loja/checkout', PEDIDO);
  assert.equal(c.url, 'https://checkout.stripe.com/c/pay/cs_test_123');
  const corpo = new URLSearchParams(chamadas[0].init.body);
  assert.equal(corpo.get('mode'), 'payment');
  assert.equal(corpo.get('line_items[0][price_data][currency]'), 'eur');
  assert.equal(corpo.get('line_items[0][price_data][unit_amount]'), '44900');
  assert.equal(corpo.get('customer_email'), 'org@clube.pt');
  const id = corpo.get('metadata[pedido]');
  const { k } = q(corpo.get('success_url'));
  // simular não existe com Stripe
  assert.equal((await w.p('POST', `/api/loja/pedidos/${id}/simular`, { k })).error.code, 'loja_sem_demo');
  // ainda sem pagar
  assert.equal((await w.p('GET', `/api/loja/pedidos/${id}?k=${encodeURIComponent(k)}`)).status, 200);
  assert.equal((await w.p('GET', `/api/loja/pedidos/${id}?k=${encodeURIComponent(k)}`)).slug, undefined);

  // aviso com assinatura errada é recusado
  const ev = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_123', metadata: { pedido: id }, payment_status: 'paid' } } });
  const bad = await w.p('POST', '/api/loja/webhook', null, null, { 'Stripe-Signature': `t=${Math.floor(Date.now() / 1000)},v1=00` }, ev);
  assert.equal(bad.status, 400);
  // aviso certo: cria o torneio
  const t = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('whsec_teste'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${ev}`))), (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(await assinaturaStripeValida(ev, `t=${t},v1=${sig}`, 'whsec_teste'), true);
  assert.equal(await assinaturaStripeValida(ev, `t=${t - 1000},v1=${sig}`, 'whsec_teste'), false);
  const ok = await w.p('POST', '/api/loja/webhook', null, null, { 'Stripe-Signature': `t=${t},v1=${sig}` }, ev);
  assert.equal(ok.status, 200);
  pago = true;
  const st = await w.p('GET', `/api/loja/pedidos/${id}?k=${encodeURIComponent(k)}`);
  assert.equal(st.status, 200);
  assert.equal(st.slug, 'funchal-open-2027');
  assert.match(st.code, /^DIR-/);
  // aviso repetido: nada muda
  await w.p('POST', '/api/loja/webhook', null, null, { 'Stripe-Signature': `t=${t},v1=${sig}` }, ev);
  const g = (await w.p('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  assert.equal((await w.p('GET', '/api/gestor/torneios', null, g)).torneios.length, 1);
  setNowOverride(null);
});

test('Stripe: quem volta da página de pagamento antes do aviso recebe o torneio na mesma', async () => {
  setNowOverride('2027-03-01T08:00');
  const fetchImpl = async (url, init) => (init.method === 'POST'
    ? new Response(JSON.stringify({ id: 'cs_test_9', url: 'https://checkout.stripe.com/x' }), { status: 200 })
    : new Response(JSON.stringify({ id: 'cs_test_9', payment_status: 'paid' }), { status: 200 }));
  let corpo;
  const w = mundo({ stripeKey: 'sk_test_x', fetchImpl: async (u, i) => { if (i.method === 'POST') corpo = new URLSearchParams(i.body); return fetchImpl(u, i); } });
  await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'starter', courts: 3 });
  const { pedido, k } = q(corpo.get('success_url'));
  const st = await w.p('GET', `/api/loja/pedidos/${pedido}?k=${encodeURIComponent(k)}`);
  assert.equal(st.slug, 'funchal-open-2027');
  assert.equal(st.planName, 'Starter');
  setNowOverride(null);
});

test('Custom: o cliente escolhe os módulos, o preço é calculado no servidor e o torneio fica só com esses', async () => {
  setNowOverride('2027-03-01T08:00');
  let corpo;
  const fetchImpl = async (u, i) => { corpo = new URLSearchParams(i.body); return new Response(JSON.stringify({ id: 'cs_test_c', url: 'https://checkout.stripe.com/c' }), { status: 200 }); };
  const w = mundo({ stripeKey: 'sk_test_x', fetchImpl });
  const pl = await w.p('GET', '/api/loja/planos');
  assert.equal(pl.custom.id, 'custom');
  // sem módulos nem competição não há torneio
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'custom', modules: [] })).error.code, 'loja_modulos');
  // preço do browser é ignorado; caixa traz a equipa
  await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'custom', courts: 12, modules: ['campos', 'caixa', 'inventado'], price: 1 });
  assert.equal(corpo.get('line_items[0][price_data][unit_amount]'), String(9900 + 6000 + 3000 + 6000));
  assert.equal(corpo.get('metadata[plan]'), 'custom');
  setNowOverride(null);
});

test('Custom em demonstração: torneio social só com a competição e os módulos escolhidos', async () => {
  setNowOverride('2027-03-01T08:00');
  const w = mundo({ demo: true });
  const c = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'custom', kind: 'social', name: 'Social Custom', modules: { avisos: true, fotos: false } });
  assert.equal(c.status, 201);
  const s = await w.p('POST', `/api/loja/pedidos/${q(c.url).pedido}/simular`, { k: q(c.url).k });
  assert.equal(s.planName, 'Custom');
  assert.equal(s.amount, Math.round((9900 + 2000 + 9000) * 0.6 / 100) * 100); // social: 60% do preço
  const m = (await w.t(s.slug, 'GET', '/api/config')).torneio;
  assert.equal(m.kind, 'social');
  assert.deepEqual(Object.keys(m.modules).filter((x) => m.modules[x]).sort(), ['avisos', 'comp']);
  assert.equal(s.links.team, undefined);
  assert.equal(s.links.prova, `/t/${s.slug}/prova`);
  setNowOverride(null);
});

test('preço conforme a duração e o tipo: fim de semana mais barato, mais dias mais caro, social 60%', async () => {
  setNowOverride('2027-03-01T08:00');
  const w = mundo({ demo: true });
  const valor = async (extra) => {
    const c = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, name: `Prova ${Math.random().toString(36).slice(2, 8)}`, ...extra });
    return (await w.p('GET', `/api/loja/pedidos/${q(c.url).pedido}?k=${encodeURIComponent(q(c.url).k)}`)).amount;
  };
  assert.equal(await valor({ from: '2027-03-13', to: '2027-03-14' }), 35900); // Pro, 2 dias: ×0,8
  assert.equal(await valor({ from: '2027-03-10', to: '2027-03-16' }), 44900); // 7 dias: preço do plano
  assert.equal(await valor({ from: '2027-03-10', to: '2027-03-19' }), 62900); // 10 dias: ×1,4
  assert.equal(await valor({ from: '2027-03-01', to: '2027-03-31' }), 80800); // 31 dias: ×1,8
  assert.equal(await valor({ plan: 'business', kind: 'social' }), 53900); // social: ×0,6
  // a identidade do clube soma-se sem multiplicar
  assert.equal(await valor({ from: '2027-03-13', to: '2027-03-14', brand: { accent: '#2f80ed' } }), 35900 + 7900);
  setNowOverride(null);
});

// PNG 1x1 transparente
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('identidade do clube: soma o preço, o torneio fica com as cores e o logótipo; o gestor não a apaga', async () => {
  setNowOverride('2027-03-01T08:00');
  let corpo;
  const w0 = mundo({ stripeKey: 'sk_test_x', fetchImpl: async (u, i) => { corpo = new URLSearchParams(i.body); return new Response(JSON.stringify({ id: 'cs_b', url: 'https://checkout.stripe.com/b' }), { status: 200 }); } });
  await w0.p('POST', '/api/loja/checkout', { ...PEDIDO, brand: { accent: '#2F80ED', fundo: 'noite', logo: PNG } });
  assert.equal(corpo.get('line_items[0][price_data][unit_amount]'), String(44900 + 7900));
  await w0.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'business', brand: { accent: '#2f80ed' } });
  assert.equal(corpo.get('line_items[0][price_data][unit_amount]'), '89900'); // incluída no Business

  const w = mundo({ demo: true });
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, brand: { accent: 'azul' } })).error.code, 'loja_marca_cor');
  assert.equal((await w.p('POST', '/api/loja/checkout', { ...PEDIDO, brand: { accent: '#2f80ed', logo: 'data:image/svg+xml;base64,PHN2Zz4=' } })).error.code, 'loja_marca_logo');
  const c = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, brand: { accent: '#2F80ED', fundo: 'noite', logo: PNG } });
  const s = await w.p('POST', `/api/loja/pedidos/${q(c.url).pedido}/simular`, { k: q(c.url).k });
  assert.equal(s.amount, 44900 + 7900);
  assert.equal(s.brand, true);
  const cf = (await w.t(s.slug, 'GET', '/api/config')).torneio;
  assert.deepEqual(cf.brand, { accent: '#2f80ed', fundo: 'noite', logo: true });
  const logo = await w.t(s.slug, 'GET', '/api/brand/logo');
  assert.equal(logo.status, 200);

  // o gestor muda a configuração sem mexer na identidade: fica igual; os pedidos não trazem a imagem
  const g = (await w.p('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const up = await w.p('PATCH', `/api/gestor/torneios/${s.slug}`, { name: 'Outro nome', from: '2027-03-10', to: '2027-03-14', courts: 6, modules: { campos: true } }, g);
  assert.equal(up.status, 200);
  assert.deepEqual(up.torneio.config.brand, { accent: '#2f80ed', fundo: 'noite', logo: true });
  const ped = (await w.p('GET', '/api/gestor/pedidos', null, g)).pedidos[0];
  assert.equal(ped.dados.brand.logo, true);
  // sem identidade: brand null e sem logótipo
  const c2 = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, name: 'Sem Marca' });
  const s2 = await w.p('POST', `/api/loja/pedidos/${q(c2.url).pedido}/simular`, { k: q(c2.url).k });
  assert.equal((await w.t(s2.slug, 'GET', '/api/config')).torneio.brand, null);
  assert.equal((await w.t(s2.slug, 'GET', '/api/brand/logo')).status, 404);
  setNowOverride(null);
});

test('identidade do clube sem logótipo: o diretor de prova põe-no depois no painel', async () => {
  setNowOverride('2027-02-01T10:00:00Z');
  const w = mundo({ demo: true });
  const c = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, plan: 'custom', modules: ['campos'], brand: { accent: '#2f80ed', fundo: 'noite' } });
  const s = await w.p('POST', `/api/loja/pedidos/${q(c.url).pedido}/simular`, { k: q(c.url).k });
  assert.deepEqual((await w.t(s.slug, 'GET', '/api/config')).torneio.brand, { accent: '#2f80ed', fundo: 'noite' });
  // sem sessão não dá; com imagem inválida não dá
  assert.equal((await w.t(s.slug, 'POST', '/api/staff/brand/logo', { logo: PNG })).status, 401);
  const tok = (await w.t(s.slug, 'POST', '/api/staff/login', { code: s.code })).token;
  assert.equal((await w.t(s.slug, 'POST', '/api/staff/brand/logo', { logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, tok)).error.code, 'loja_marca_logo');
  const r = await w.t(s.slug, 'POST', '/api/staff/brand/logo', { logo: PNG }, tok);
  assert.equal(r.status, 200);
  assert.equal(r.torneio.brand.logo, true);
  assert.equal((await w.t(s.slug, 'GET', '/api/config')).torneio.brand.logo, true);
  assert.equal((await w.t(s.slug, 'GET', '/api/brand/logo')).status, 200);
  // num torneio sem identidade do clube o diretor não pode pôr logótipo
  const c2 = await w.p('POST', '/api/loja/checkout', { ...PEDIDO, name: 'Sem Marca' });
  const s2 = await w.p('POST', `/api/loja/pedidos/${q(c2.url).pedido}/simular`, { k: q(c2.url).k });
  const tok2 = (await w.t(s2.slug, 'POST', '/api/staff/login', { code: s2.code })).token;
  assert.equal((await w.t(s2.slug, 'POST', '/api/staff/brand/logo', { logo: PNG }, tok2)).status, 404);
  setNowOverride(null);
});
