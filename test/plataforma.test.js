// LPJ Tournament Desk: vários torneios, cada um com a sua base de dados e só os módulos que o gestor ligou.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';
import { setNowOverride } from '../server/time.js';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: { exec(q, ...a) { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}

// Imitação do worker: um «Durable Object» por nome, montado no primeiro pedido
function mundo() {
  const dos = new Map();
  const torneioDO = (nome) => {
    if (!dos.has(nome)) {
      const sql = doSql(fakeStorage());
      dos.set(nome, { sql, t: makeTorneio({ sql, slug: nome.replace(/^t:/, ''), legacy: nome === 'mlo-2026', staffCode: 'STAFF-MLO' }) });
    }
    return dos.get(nome);
  };
  const plat = makePlataforma({
    sql: doSql(fakeStorage()), adminCode: 'GESTOR-LUIS',
    torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).t.handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
  });
  const call = async (handler, method, path, body, token, headers = {}) => {
    const r = await handler(new Request(`https://desk.example${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
    }));
    return { ...(await r.json().catch(() => ({}))), status: r.status };
  };
  return {
    dos,
    gestor: (method, path, body, token) => call((r) => plat.handle(r), method, path, body, token),
    t: (slug, method, path, body, token, headers) => call((r) => torneioDO(slug === 'mlo-2026' ? slug : `t:${slug}`).t.handle(r), method, path, body, token, headers),
  };
}

const NOVO = {
  slug: 'open-teste', name: 'Open de Teste 2026', from: '2026-11-25', to: '2026-11-29', courts: 3,
  courtNames: { 1: 'Central' }, tz: 'Europe/Lisbon', teamAreas: ['ball'],
  modules: { campos: true, avisos: true, equipa: true },
};

test('gestor: código certo entra, errado não; sem sessão não vê nada', async () => {
  const w = mundo();
  assert.equal((await w.gestor('POST', '/api/gestor/login', { code: 'errado' })).status, 401);
  assert.equal((await w.gestor('GET', '/api/gestor/torneios')).status, 401);
  const tk = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  assert.ok(tk);
  assert.deepEqual((await w.gestor('GET', '/api/gestor/torneios', null, tk)).torneios, []);
});

test('um torneio que não foi criado não responde e não cria base de dados', async () => {
  const w = mundo();
  const r = await w.t('nao-existe', 'GET', '/api/config');
  assert.equal(r.status, 404);
  assert.equal(r.error.code, 'torneio_inexistente');
  const sql = w.dos.get('t:nao-existe').sql;
  assert.equal(sql.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").n, 0);
});

test('criar torneio: configuração própria, código do diretor e só os módulos ligados', async () => {
  setNowOverride('2026-11-25T08:00');
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  // endereços inválidos ou reservados
  assert.equal((await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, slug: 'Mau Nome' }, g)).error.code, 'slug_invalid');
  assert.equal((await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, slug: 'gestor' }, g)).error.code, 'slug_invalid');
  assert.equal((await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, to: '2026-11-20' }, g)).error.code, 'cfg_days');
  const c = await w.gestor('POST', '/api/gestor/torneios', NOVO, g);
  assert.equal(c.status, 201);
  assert.match(c.code, /^DIR-[A-Z2-9]{8}$/);
  assert.deepEqual(c.torneio.config.days, ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal((await w.gestor('POST', '/api/gestor/torneios', NOVO, g)).error.code, 'slug_taken');

  // configuração pública do torneio
  const cf = await w.t('open-teste', 'GET', '/api/config');
  assert.equal(cf.torneio.name, 'Open de Teste 2026');
  assert.deepEqual(cf.courts, [1, 2, 3]);
  assert.equal(cf.tz, 'Europe/Lisbon');
  assert.equal(cf.torneio.modules.shuttle, false);

  // o diretor entra com o código; o código do MLO não serve aqui
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/login', { code: 'STAFF-MLO' })).status, 401);
  const st = (await w.t('open-teste', 'POST', '/api/staff/login', { code: c.code })).token;
  assert.ok(st);
  const ov = await w.t('open-teste', 'GET', '/api/staff/overview', null, st);
  assert.deepEqual(ov.days.map((d) => d.day), cf.days);

  // módulos desligados não respondem, nem ao diretor
  for (const path of ['/api/shuttle', '/api/staff/acc', '/api/staff/team/pick', '/api/photos']) {
    const r = path === '/api/staff/team/pick' ? await w.t('open-teste', 'POST', path, { open: true }, st) : await w.t('open-teste', 'GET', path, null, st);
    assert.equal(r.status, 404, path);
    assert.equal(r.error.code, 'module_off', path);
  }
  // campos de treino funcionam, com os campos deste torneio
  const pl = (await w.t('open-teste', 'POST', '/api/staff/players', { names: ['Ana Um', 'Bia Dois'] }, st)).players;
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/slots', { day: '2026-11-25', courts: [1, 2, 3], from: 600, to: 720, type: 'open' }, st)).status, 200);
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/slots', { day: '2026-11-25', courts: [4], from: 600, to: 720, type: 'open' }, st)).status >= 400, true);
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/day/2026-11-25/status', { status: 'published' }, st)).status, 200);
  const tk = (await w.t('open-teste', 'POST', '/api/login', { code: pl[0].code })).token;
  const bk = await w.t('open-teste', 'POST', '/api/bookings', { day: '2026-11-25', court: 1, start: 600, duration: 60, partners: [pl[1].id] }, tk);
  assert.equal(bk.status, 201, JSON.stringify(bk));
  // equipa: só as áreas escolhidas (mais o descanso)
  const tm = await w.t('open-teste', 'GET', '/api/staff/team', null, st);
  assert.deepEqual(tm.areas, ['ball', 'break']);
  assert.deepEqual(tm.courts, [1, 2, 3]);
  setNowOverride(null);
});

test('o gestor liga um módulo depois; o diretor esconde-o das jogadoras; os torneios não se misturam', async () => {
  setNowOverride('2026-11-25T08:00');
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const a = await w.gestor('POST', '/api/gestor/torneios', NOVO, g);
  const b = await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, slug: 'outro-open', name: 'Outro Open' }, g);
  const sa = (await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).token;
  // o código e a sessão de um torneio não valem no outro
  assert.equal((await w.t('outro-open', 'POST', '/api/staff/login', { code: a.code })).status, 401);
  assert.equal((await w.t('outro-open', 'GET', '/api/staff/overview', null, sa)).status, 401);
  const sb = (await w.t('outro-open', 'POST', '/api/staff/login', { code: b.code })).token;
  await w.t('open-teste', 'POST', '/api/staff/players', { names: ['Só Do A'] }, sa);
  assert.equal((await w.t('outro-open', 'GET', '/api/staff/players', null, sb)).players.length, 0);

  // ligar o shuttle no torneio A
  const up = await w.gestor('PATCH', '/api/gestor/torneios/open-teste', { ...NOVO, modules: { ...NOVO.modules, shuttle: true } }, g);
  assert.equal(up.status, 200);
  assert.equal(up.torneio.config.modules.shuttle, true);
  assert.equal((await w.t('open-teste', 'GET', '/api/shuttle', null, sa)).status, 200);
  assert.equal((await w.t('outro-open', 'GET', '/api/shuttle', null, sb)).status, 404);

  // o diretor esconde o shuttle da página das jogadoras: elas deixam de o ver, o painel continua
  const pl = (await w.t('open-teste', 'GET', '/api/staff/players', null, sa)).players;
  const tk = (await w.t('open-teste', 'POST', '/api/login', { code: pl[0].code })).token;
  assert.equal((await w.t('open-teste', 'GET', '/api/shuttle', null, tk)).status, 200);
  const pg = await w.t('open-teste', 'POST', '/api/staff/torneio', { show: { j: { shuttle: false } } }, sa);
  assert.equal(pg.torneio.show.j.shuttle, false);
  assert.equal(pg.torneio.show.j.campos, true);
  assert.equal((await w.t('open-teste', 'GET', '/api/shuttle', null, tk)).status, 404);
  assert.equal((await w.t('open-teste', 'GET', '/api/shuttle', null, sa)).status, 200);
  // só o diretor muda o que se vê
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/torneio', { show: {} }, tk)).status, 401);

  // código novo do diretor: o antigo e as sessões antigas deixam de valer
  const nc = await w.gestor('POST', '/api/gestor/torneios/open-teste/codigo', null, g);
  assert.notEqual(nc.code, a.code);
  assert.equal((await w.t('open-teste', 'GET', '/api/staff/overview', null, sa)).status, 401);
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).status, 401);
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/login', { code: nc.code })).status, 200);

  // a lista do gestor mostra os dois, com números
  const ls = (await w.gestor('GET', '/api/gestor/torneios', null, g)).torneios;
  assert.deepEqual(ls.map((x) => x.slug).sort(), ['open-teste', 'outro-open']);
  assert.equal(ls.find((x) => x.slug === 'open-teste').counts.players, 1);
  setNowOverride(null);
});

test('mudar as datas: dias novos entram, dias sem nada marcado saem', async () => {
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const a = await w.gestor('POST', '/api/gestor/torneios', NOVO, g);
  const st = (await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).token;
  await w.gestor('PATCH', '/api/gestor/torneios/open-teste', { ...NOVO, from: '2026-11-27', to: '2026-12-01' }, g);
  const ov = await w.t('open-teste', 'GET', '/api/staff/overview', null, st);
  assert.deepEqual(ov.days.map((d) => d.day), ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
});

test('o MLO 2026 (legado) fica igual: tudo ligado, código de sempre, e o gestor não lhe mexe', async () => {
  const w = mundo();
  const cf = await w.t('mlo-2026', 'GET', '/api/config');
  assert.equal(cf.torneio.name, 'Madeira Ladies Open 2026');
  assert.equal(cf.torneio.legacy, true);
  assert.ok(Object.values(cf.torneio.modules).every(Boolean));
  assert.ok((await w.t('mlo-2026', 'POST', '/api/staff/login', { code: 'STAFF-MLO' })).token);
});

test('categoria ITF: fica na configuração e o diretor marca as obrigações tratadas', async () => {
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const a = await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, itf: { cat: 'W15', draw: '32/32', hosp: true, clay: true, extra: 'x' } }, g);
  assert.deepEqual(a.torneio.config.itf, { cat: 'W15', draw: '32/32', hosp: true, comb: false, clay: true, indoor: false, novo: false });
  assert.equal((await w.t('open-teste', 'GET', '/api/config')).torneio.itf.cat, 'W15');
  const st = (await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).token;
  assert.equal((await w.t('open-teste', 'GET', '/api/staff/itf')).status, 401);
  let r = await w.t('open-teste', 'POST', '/api/staff/itf', { id: 'factsheet', done: true }, st);
  assert.ok(r.done.factsheet);
  r = await w.t('open-teste', 'POST', '/api/staff/itf', { id: 'factsheet', done: false }, st);
  assert.equal(r.done.factsheet, undefined);
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/itf', { id: '../mau' }, st)).status, 400);
  // categoria inválida fica sem ITF
  const b = await w.gestor('PATCH', '/api/gestor/torneios/open-teste', { ...NOVO, itf: { cat: 'W999' } }, g);
  assert.equal(b.torneio.config.itf, null);
});

test('mudar endereço (gralhas) só sem dados; arquivar tira da lista e o link deixa de abrir', async () => {
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const a = await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, slug: 'open-tste', itf: { cat: 'W15', draw: '32/32' } }, g);
  const st = (await w.t('open-tste', 'POST', '/api/staff/login', { code: a.code })).token;
  await w.t('open-tste', 'POST', '/api/staff/torneio', { show: { j: { avisos: false } } }, st);
  const m = await w.gestor('POST', '/api/gestor/torneios/open-tste/endereco', { slug: 'open-teste' }, g);
  assert.equal(m.status, 200, JSON.stringify(m));
  assert.match(m.code, /^DIR-/);
  assert.equal(m.torneio.config.name, NOVO.name);
  assert.deepEqual(m.torneio.config.days, ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(m.torneio.config.itf.cat, 'W15');
  assert.equal(m.torneio.config.show.j.avisos, false);
  assert.equal((await w.t('open-tste', 'GET', '/api/config')).error.code, 'torneio_arquivado');
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/login', { code: m.code })).status, 200);
  assert.deepEqual((await w.gestor('GET', '/api/gestor/torneios', null, g)).torneios.map((x) => x.slug), ['open-teste']);
  // com jogadoras já não muda
  const st2 = (await w.t('open-teste', 'POST', '/api/staff/login', { code: m.code })).token;
  await w.t('open-teste', 'POST', '/api/staff/players', { names: ['Ana'] }, st2);
  assert.equal((await w.gestor('POST', '/api/gestor/torneios/open-teste/endereco', { slug: 'open-outro' }, g)).error.code, 'torneio_com_dados');
  // o endereço antigo não volta a ser usado
  assert.equal((await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, slug: 'open-tste' }, g)).error.code, 'slug_taken');
  // arquivar
  assert.equal((await w.gestor('POST', '/api/gestor/torneios/open-teste/arquivar', null, g)).status, 200);
  assert.equal((await w.gestor('GET', '/api/gestor/torneios', null, g)).torneios.length, 0);
  assert.equal((await w.t('open-teste', 'GET', '/api/config')).status, 404);
});

test('módulos próprios: informação e pedidos; a equipa vê os campos (só ver); convites editáveis', async () => {
  setNowOverride('2026-11-25T08:00');
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const custom = [{ name: 'Hotel e restaurantes', type: 'info', pages: ['j', 'e'] }, { name: 'Toalhas', type: 'pedidos', pages: ['j'] }, { name: 'Toalhas', type: 'pedidos', pages: ['e'] }];
  const a = await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, custom }, g);
  assert.deepEqual(a.torneio.config.custom.map((m) => m.id), ['m-hotel-e-restaurantes', 'm-toalhas', 'm-toalhas-2']);
  const st = (await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).token;
  // o diretor escreve o texto e as opções
  let r = await w.t('open-teste', 'POST', '/api/staff/mod/m-toalhas', { text: 'Toalhas no welcome desk.', options: 'Toalha\nToalha grande\n' }, st);
  assert.deepEqual(r.options, ['Toalha', 'Toalha grande']);
  // a jogadora pede
  const pl = (await w.t('open-teste', 'POST', '/api/staff/players', { names: ['Ana Um', 'Bia Dois'] }, st)).players;
  const tk = (await w.t('open-teste', 'POST', '/api/login', { code: pl[0].code })).token;
  r = await w.t('open-teste', 'GET', '/api/mod/m-toalhas', null, tk);
  assert.equal(r.text, 'Toalhas no welcome desk.');
  assert.equal(r.canRequest, true);
  assert.equal((await w.t('open-teste', 'POST', '/api/mod/m-toalhas/requests', { option: 'Bola' }, tk)).error.code, 'mod_option_invalid');
  r = await w.t('open-teste', 'POST', '/api/mod/m-toalhas/requests', { option: 'Toalha', qty: 2, note: 'campo 1' }, tk);
  assert.equal(r.status, 201);
  assert.equal(r.mine[0].status, 'pending');
  // o módulo só da equipa não abre para a jogadora
  assert.equal((await w.t('open-teste', 'GET', '/api/mod/m-toalhas-2', null, tk)).status, 404);
  // o diretor trata
  r = await w.t('open-teste', 'GET', '/api/staff/mod/m-toalhas', null, st);
  assert.equal(r.requests.length, 1);
  r = await w.t('open-teste', 'POST', `/api/staff/mod/m-toalhas/requests/${r.requests[0].id}`, { status: 'done', reply: 'Já está no campo' }, st);
  assert.equal(r.requests[0].status, 'done');
  r = await w.t('open-teste', 'GET', '/api/mod/m-toalhas', null, tk);
  assert.deepEqual([r.mine[0].status, r.mine[0].reply], ['done', 'Já está no campo']);
  assert.equal((await w.t('open-teste', 'POST', `/api/mod/m-toalhas/requests/${r.mine[0].id}/cancel`, null, tk)).error.code, 'mod_not_pending');
  // só o diretor mexe nos textos
  assert.equal((await w.t('open-teste', 'POST', '/api/staff/mod/m-toalhas', { text: 'x' }, tk)).status, 401);

  // equipa: com o código individual vê os campos do dia (só ver) e o módulo de informação
  await w.t('open-teste', 'POST', '/api/staff/team/people', { people: [{ name: 'Rui Bolas', area: 'ball' }] }, st);
  const tm = await w.t('open-teste', 'GET', '/api/staff/team', null, st);
  const code = tm.people[0].code;
  assert.equal((await w.t('open-teste', 'GET', '/api/team/campos', null, null, { 'X-Team-Code': 'ERRADO' })).status, 401);
  r = await w.t('open-teste', 'GET', '/api/team/campos', null, null, { 'X-Team-Code': code });
  assert.deepEqual([r.days, r.view], [[], null]);
  await w.t('open-teste', 'POST', '/api/staff/slots', { day: '2026-11-25', courts: [1, 2], from: 600, to: 720, type: 'open' }, st);
  await w.t('open-teste', 'POST', '/api/staff/day/2026-11-25/status', { status: 'published' }, st);
  await w.t('open-teste', 'POST', '/api/bookings', { day: '2026-11-25', court: 1, start: 600, duration: 60, partners: [pl[1].id] }, tk);
  r = await w.t('open-teste', 'GET', '/api/team/campos', null, null, { 'X-Team-Code': code });
  assert.equal(r.view.day, '2026-11-25');
  assert.ok(r.view.bookings.some((b) => b.p1 === 'Ana Um' && b.court === 1 && b.start === 600));
  assert.equal((await w.t('open-teste', 'GET', '/api/mod/m-hotel-e-restaurantes', null, null, { 'X-Team-Code': code })).module.type, 'info');
  // o diretor esconde os campos da equipa
  await w.t('open-teste', 'POST', '/api/staff/torneio', { show: { e: { campos: false } } }, st);
  assert.equal((await w.t('open-teste', 'GET', '/api/team/campos', null, null, { 'X-Team-Code': code })).status, 404);

  // convites: texto do diretor; vazio volta ao pré-feito
  r = await w.t('open-teste', 'POST', '/api/staff/convites', { player: 'Olá {nome}: {link}' }, st);
  assert.deepEqual(r, { player: 'Olá {nome}: {link}', team: null, coach: null, status: 200 });
  r = await w.t('open-teste', 'POST', '/api/staff/convites', { player: null }, st);
  assert.equal(r.player, null);
  assert.equal((await w.t('open-teste', 'GET', '/api/staff/convites', null, tk)).status, 401);
  setNowOverride(null);
});

test('torneio novo não traz nada do MLO: sem álbuns de fotografias, sem avisos, desafio em nome da organização', async () => {
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const a = await w.gestor('POST', '/api/gestor/torneios', { ...NOVO, modules: { campos: true, avisos: true, fotos: true, equipa: true, desafio: true } }, g);
  const st = (await w.t('open-teste', 'POST', '/api/staff/login', { code: a.code })).token;
  assert.deepEqual((await w.t('open-teste', 'GET', '/api/photos', null, st)).albums, []);
  const n = await w.t('open-teste', 'GET', '/api/staff/notices', null, st);
  assert.equal(n.red.pt, '');
  assert.equal(n.blue.pt, '');
  assert.equal((await w.t('open-teste', 'GET', '/api/staff/team', null, st)).pick.orgName, 'Organização');
  // o MLO continua com os álbuns de sempre
  const mlo = await w.t('mlo-2026', 'POST', '/api/staff/login', { code: 'STAFF-MLO' });
  assert.ok((await w.t('mlo-2026', 'GET', '/api/photos', null, mlo.token)).albums.length > 0);
});

test('jogadoras: o diretor muda o nome sem mudar o código e exclui com os treinos futuros cancelados', async () => {
  setNowOverride('2026-11-20T09:00');
  const reg = new Map();
  const db = (slug) => { if (!reg.has(slug)) reg.set(slug, doSql(fakeStorage())); return reg.get(slug); };
  const t = makeTorneio({ sql: db('t:exc'), slug: 'exc' });
  const cr = await t.handle(new Request('https://x/__plataforma/config', { method: 'POST', body: JSON.stringify({ name: 'Open Excluir', from: '2026-11-20', to: '2026-11-22', courts: 2, tz: 'Europe/Lisbon', modules: { campos: true } }) }));
  assert.equal(cr.status, 201);
  const code = (await (await t.handle(new Request('https://x/__plataforma/codigo', { method: 'POST' }))).json()).code;
  const call = async (method, path, body, tok) => { const r = await t.handle(new Request(`https://x${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined })); return { ...(await r.json()), status: r.status }; };
  const st = (await call('POST', '/api/staff/login', { code })).token;
  const pl = (await call('POST', '/api/staff/players', { names: ['Ana Silva', 'Bia Costa', 'Cris Dias'] }, st)).players;
  const [ana, bia, cris] = ['Ana Silva', 'Bia Costa', 'Cris Dias'].map((n) => pl.find((p) => p.name === n));
  // mudar o nome: o código fica igual
  let r = await call('PATCH', `/api/staff/players/${ana.id}`, { name: 'Ana Silva Santos' }, st);
  const ana2 = r.players.find((p) => p.id === ana.id);
  assert.equal(ana2.name, 'Ana Silva Santos');
  assert.equal(ana2.code, ana.code);
  // treino da Ana com a Bia às 10:00 (ainda não aconteceu)
  await call('POST', '/api/staff/slots', { day: '2026-11-20', courts: [1, 2], from: 480, to: 1200, type: 'open' }, st);
  await call('POST', '/api/staff/day/2026-11-20/status', { status: 'published' }, st);
  const tk = (await call('POST', '/api/login', { code: ana.code })).token;
  const bk = await call('POST', '/api/bookings', { day: '2026-11-20', court: 1, start: 600, duration: 60, partners: [bia.id] }, tk);
  assert.ok(bk.status < 300, JSON.stringify(bk));
  // excluir a Ana: sai da lista, o código deixa de entrar, o treino é cancelado (também para a Bia)
  r = await call('DELETE', `/api/staff/players/${ana.id}`, null, st);
  assert.equal(r.status, 200);
  assert.equal(r.cancelled, 2);
  assert.ok(!r.players.some((p) => p.id === ana.id));
  assert.equal((await call('POST', '/api/login', { code: ana.code })).status, 401);
  assert.equal((await call('GET', '/api/me', null, tk)).status, 401);
  const tb = (await call('POST', '/api/login', { code: bia.code })).token;
  const me = await call('GET', '/api/me', null, tb);
  assert.equal(me.status, 200);
  assert.equal(db('t:exc').get('SELECT COUNT(*) AS n FROM bookings WHERE cancelled_at IS NULL').n, 0);
  assert.equal(db('t:exc').get("SELECT COUNT(*) AS n FROM bookings WHERE cancelled_by = 'staff'").n, 2);
  // a Cris não tinha nada: sai de vez da base de dados
  r = await call('DELETE', `/api/staff/players/${cris.id}`, null, st);
  assert.equal(r.status, 200);
  assert.equal(db('t:exc').get('SELECT COUNT(*) AS n FROM players WHERE id = ?', cris.id).n, 0);
  assert.equal(db('t:exc').get('SELECT COUNT(*) AS n FROM players WHERE id = ?', ana.id).n, 1);
  assert.equal((await call('DELETE', `/api/staff/players/${ana.id}`, null, st)).status, 404);
  setNowOverride(null);
});

test('contas: o código antigo (2305) passa a 1234 nas bases de dados que já existiam, uma só vez', async () => {
  const sql = doSql(fakeStorage());
  const t = makeTorneio({ sql, slug: 'acc' });
  await t.handle(new Request('https://x/__plataforma/config', { method: 'POST', body: JSON.stringify({ name: 'Open Contas', from: '2026-11-20', to: '2026-11-22', courts: 2, tz: 'Europe/Lisbon', modules: { campos: true, contas: true } }) }));
  // simula uma base de dados anterior, ainda com o código antigo
  sql.run("UPDATE settings SET value = '5870781ead78b109cf2a43b1938839dfe7738d202132abd2d2966688bfe7b332' WHERE key = 'acc_code_hash'");
  sql.run("DELETE FROM settings WHERE key = 'acc_code_1911'");
  const t2 = makeTorneio({ sql, slug: 'acc' });
  const code = (await (await t2.handle(new Request('https://x/__plataforma/codigo', { method: 'POST' }))).json()).code;
  const st = (await (await t2.handle(new Request('https://x/api/staff/login', { method: 'POST', body: JSON.stringify({ code }) }))).json()).token;
  const acc = (c) => t2.handle(new Request('https://x/api/staff/acc', { headers: { Authorization: `Bearer ${st}`, 'X-Acc-Code': c } })).then((r) => r.status);
  assert.equal(await acc('2305'), 403);
  assert.equal(await acc('1234'), 200);
});

test('treinadores: o diretor cria com as jogadoras; o treinador entra, escolhe a jogadora e marca por ela, com as regras dela', async () => {
  setNowOverride('2026-11-20T09:00');
  const sql = doSql(fakeStorage());
  const t = makeTorneio({ sql, slug: 'trein' });
  await t.handle(new Request('https://x/__plataforma/config', { method: 'POST', body: JSON.stringify({ name: 'Open Treinadores', from: '2026-11-20', to: '2026-11-22', courts: 2, tz: 'Europe/Lisbon', modules: { campos: true } }) }));
  const dcode = (await (await t.handle(new Request('https://x/__plataforma/codigo', { method: 'POST' }))).json()).code;
  const call = async (method, path, body, tok) => { const r = await t.handle(new Request(`https://x${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined })); return { ...(await r.json()), status: r.status }; };
  const st = (await call('POST', '/api/staff/login', { code: dcode })).token;
  const pl = (await call('POST', '/api/staff/players', { names: ['Ana Silva', 'Bia Costa', 'Cris Dias'] }, st)).players;
  const [ana, bia, cris] = ['Ana Silva', 'Bia Costa', 'Cris Dias'].map((n) => pl.find((p) => p.name === n));
  // sem jogadoras não se cria
  assert.equal((await call('POST', '/api/staff/coaches', { name: 'Luís Jasmins', players: [] }, st)).error.code, 'coach_players_required');
  let r = await call('POST', '/api/staff/coaches', { name: 'Luís Jasmins', players: [ana.id, bia.id] }, st);
  assert.equal(r.status, 201);
  const coach = r.coaches[0];
  assert.deepEqual(coach.players.map((x) => x.name), ['Ana Silva', 'Bia Costa']);
  assert.ok(!pl.some((p) => p.code === coach.code));
  // entra com o código de treinador: fica a marcar pela primeira jogadora
  const lg = await call('POST', '/api/login', { code: coach.code });
  assert.equal(lg.role, 'coach');
  const ct = lg.token;
  let me = await call('GET', '/api/me', null, ct);
  assert.equal(me.role, 'coach');
  assert.equal(me.player.id, ana.id);
  assert.deepEqual(me.coach.players.map((x) => x.id), [ana.id, bia.id]);
  // marca pela Ana (com a Cris como parceira): fica em nome da Ana, com a nota do treinador
  await call('POST', '/api/staff/slots', { day: '2026-11-20', courts: [1, 2], from: 480, to: 1200, type: 'open' }, st);
  await call('POST', '/api/staff/day/2026-11-20/status', { status: 'published', maxMinutes: 60 }, st);
  const bk = await call('POST', '/api/bookings', { day: '2026-11-20', court: 1, start: 600, duration: 60, partners: [cris.id] }, ct);
  assert.ok(bk.status < 300, JSON.stringify(bk));
  const row = sql.get('SELECT by_player, by_coach FROM bookings WHERE cancelled_at IS NULL ORDER BY id LIMIT 1');
  assert.deepEqual([row.by_player, row.by_coach], [ana.id, coach.id]);
  const anaTok = (await call('POST', '/api/login', { code: ana.code })).token;
  const anaMe = await call('GET', '/api/me', null, anaTok);
  const item = anaMe.bookings.flatMap((d) => d.items)[0];
  assert.equal(item.byCoach, 'Luís Jasmins');
  // as regras são as da Ana: com 60 min marcados, não marca mais nesse dia
  assert.ok((await call('POST', '/api/bookings', { day: '2026-11-20', court: 2, start: 720, duration: 30, partners: [bia.id] }, ct)).status >= 400);
  // muda para a Bia; a Cris não é dele
  assert.equal((await call('POST', '/api/coach/player', { player: bia.id }, ct)).status, 200);
  me = await call('GET', '/api/me', null, ct);
  assert.equal(me.player.id, bia.id);
  assert.equal((await call('POST', '/api/coach/player', { player: cris.id }, ct)).status, 404);
  // o diretor muda as jogadoras do treinador: a sessão passa para uma das que ficam
  await call('PATCH', `/api/staff/coaches/${coach.id}`, { players: [cris.id] }, st);
  me = await call('GET', '/api/me', null, ct);
  assert.equal(me.player.id, cris.id);
  // excluído: o código deixa de entrar e a sessão acaba
  r = await call('DELETE', `/api/staff/coaches/${coach.id}`, null, st);
  assert.equal(r.coaches.length, 0);
  assert.equal((await call('GET', '/api/me', null, ct)).status, 401);
  assert.equal((await call('POST', '/api/login', { code: coach.code })).status, 401);
  // o treino que ele marcou continua a dizer quem o marcou
  const anaMe2 = await call('GET', '/api/me', null, anaTok);
  assert.equal(anaMe2.bookings.flatMap((d) => d.items)[0].byCoach, 'Luís Jasmins');
  setNowOverride(null);
});

test('«Procuro parceiro/a» faz sempre parte dos campos de treino: o diretor liga-o nas Regras do torneio', async () => {
  setNowOverride('2026-11-20T09:00');
  const sql = doSql(fakeStorage());
  const t = makeTorneio({ sql, slug: 'parc' });
  await t.handle(new Request('https://x/__plataforma/config', { method: 'POST', body: JSON.stringify({ name: 'Open Parceiros', from: '2026-11-20', to: '2026-11-22', courts: 2, tz: 'Europe/Lisbon', modules: { campos: true } }) }));
  const dcode = (await (await t.handle(new Request('https://x/__plataforma/codigo', { method: 'POST' }))).json()).code;
  const call = async (method, path, body, tok) => { const r = await t.handle(new Request(`https://x${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined })); return { ...(await r.json()), status: r.status }; };
  const st = (await call('POST', '/api/staff/login', { code: dcode })).token;
  const pl = (await call('POST', '/api/staff/players', { names: ['Ana Silva', 'Bia Costa'] }, st)).players;
  const ta = (await call('POST', '/api/login', { code: pl[0].code })).token;
  // vem desligado; o diretor liga
  assert.equal((await call('GET', '/api/me', null, ta)).lfp, null);
  assert.equal((await call('GET', '/api/lfp', null, ta)).error.code, 'lfp_off');
  assert.equal((await call('POST', '/api/staff/day/2026-11-20/rules', { lfp: true }, st)).rules.lfp, true);
  assert.equal((await call('POST', '/api/lfp', {}, ta)).status, 200);
  assert.deepEqual((await call('GET', '/api/me', null, ta)).lfp, { open: 0, unread: 0, mine: true });
});
