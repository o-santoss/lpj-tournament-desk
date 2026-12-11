// Importar a prova do MLO para a LPJ Tournament Desk (9/12/2026): o ficheiro que tools/exportar-mlo.js tira do painel
// do staff do MLO entra num torneio novo, com os mesmos códigos das jogadoras e da equipa, as reservas, o shuttle,
// a equipa, o desafio, as opiniões e as contas (com as fotografias das faturas, uma a uma).
// O ficheiro de ensaio (test/fixtures/mlo-export.json) foi tirado de uma cópia local do MLO com dados inventados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';

const EXPORT = JSON.parse(readFileSync(new URL('./fixtures/mlo-export.json', import.meta.url), 'utf8'));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  return {
    sql: { exec(q, ...a) { const st = db.prepare(q); const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
function mundo() {
  const dos = new Map();
  const torneioDO = (nome) => {
    if (!dos.has(nome)) { const sql = doSql(fakeStorage()); dos.set(nome, makeTorneio({ sql, slug: nome.replace(/^t:/, ''), legacy: false })); }
    return dos.get(nome);
  };
  const plat = makePlataforma({
    sql: doSql(fakeStorage()), adminCode: 'GESTOR-LUIS',
    torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
  });
  const call = async (handler, method, path, body, headers = {}) => {
    const r = await handler(new Request(`https://desk.example${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));
    const body2 = await r.json().catch(() => ({}));
    return { ...body2, status: r.status, body: body2 };
  };
  const bearer = (tok) => (tok ? { Authorization: `Bearer ${tok}` } : {});
  return {
    gestor: (method, path, body, tok) => call((r) => plat.handle(r), method, path, body, bearer(tok)),
    t: (slug, method, path, body, headers) => call((r) => torneioDO(`t:${slug}`).handle(r), method, path, body, headers),
  };
}

const CONFIG = {
  kind: 'pro', name: 'Madeira Ladies Open 2026', venue: 'Quinta Magnólia · Funchal', from: '2026-11-13', to: '2026-11-22', staffFrom: '2026-11-10', staffTo: '2026-11-24',
  courts: 4, courtNames: { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' }, tz: 'Atlantic/Madeira',
  modules: { campos: true, avisos: true, fotos: true, equipa: true, caixa: true, shuttle: true, contas: true, desafio: true, sugestoes: true }, itf: { cat: 'W50' },
};

async function gestorTok(w) {
  const r = await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' });
  return r.token;
}

test('importar: cria o torneio com os dados do MLO, os mesmos códigos e as fotografias das faturas', async () => {
  const w = mundo();
  const tok = await gestorTok(w);
  // sem sessão do gestor não importa
  assert.equal((await w.gestor('POST', '/api/gestor/importar', { slug: 'madeiraladiesopen2026', config: CONFIG, dados: EXPORT })).status, 401);
  const r = await w.gestor('POST', '/api/gestor/importar', { slug: 'madeiraladiesopen2026', config: CONFIG, dados: EXPORT }, tok);
  assert.equal(r.status, 201, JSON.stringify(r));
  assert.ok(r.code, 'código novo do diretor');
  const nb = Object.values(EXPORT.days).reduce((n, d) => n + d.bookings.length, 0);
  assert.deepEqual(
    [r.counts.players, r.counts.bookings, r.counts.trips, r.counts.requests, r.counts.team, r.counts.shifts, r.counts.cash, r.counts.invoices, r.counts.feedback],
    [EXPORT.overview.players.length, nb, EXPORT.shuttle.trips.length, EXPORT.shuttle.requests.length, EXPORT.team.people.length, EXPORT.team.shifts.length, EXPORT.team.cash.length, EXPORT.acc.items.length, EXPORT.feedback.items.length],
  );
  const s = 'madeiraladiesopen2026';
  // o diretor entra com o código novo e vê o mesmo que o staff do MLO via
  const st = await w.t(s, 'POST', '/api/staff/login', { code: r.code });
  assert.equal(st.status, 200);
  const H = { Authorization: `Bearer ${st.token}` };
  const pl = await w.t(s, 'GET', '/api/staff/players', null, H);
  assert.deepEqual(pl.players.map((x) => [x.name, x.code, !!x.active]).sort(), EXPORT.overview.players.map((x) => [x.name, x.code, !!x.active]).sort());
  for (const [day, v] of Object.entries(EXPORT.days)) {
    const d = await w.t(s, 'GET', `/api/staff/day/${day}`, null, H);
    assert.equal(d.status, 200, day);
    assert.equal(d.bookings.length, v.bookings.length, `reservas de ${day}`);
    assert.equal(d.slots.length, v.slots.length, `horários de ${day}`);
    assert.equal(d.body.status, v.status);
    assert.deepEqual(d.fixed, v.fixed);
    for (const b of v.bookings) {
      const x = d.bookings.find((y) => y.id === b.id);
      assert.deepEqual([x.p1.name, x.p2 && x.p2.name, x.court, x.start, x.kind, x.coach, x.by.role, x.by.name], [b.p1.name, b.p2 && b.p2.name, b.court, b.start, b.kind, b.coach, b.by.role, b.by.name]);
    }
  }
  const sh = await w.t(s, 'GET', '/api/shuttle', null, H);
  assert.equal(sh.trips.length, EXPORT.shuttle.trips.length);
  for (const t of EXPORT.shuttle.trips) {
    const x = sh.trips.find((y) => y.id === t.id);
    assert.deepEqual([x.day, x.time, x.origin, x.dest, x.seats, x.used], [t.day, t.time, t.origin, t.dest, t.seats, t.used], `viagem ${t.id}`);
    assert.deepEqual(x.passengers.map((p) => p.player.name).sort(), t.passengers.map((p) => p.player.name).sort());
  }
  assert.deepEqual(sh.requests.map((q) => [q.id, q.status, q.player.name]).sort(), EXPORT.shuttle.requests.map((q) => [q.id, q.status, q.player.name]).sort());
  assert.deepEqual(sh.info, EXPORT.shuttle.info);
  assert.deepEqual((await w.t(s, 'GET', '/api/staff/notices', null, H)).body, EXPORT.notices);
  // equipa: as pessoas, os turnos, a caixa e o desafio
  const tm = await w.t(s, 'GET', '/api/staff/team', null, H);
  assert.equal(tm.code, EXPORT.team.code);
  assert.deepEqual(tm.people.map((x) => [x.name, x.area, x.code, x.active]).sort(), EXPORT.team.people.map((x) => [x.name, x.area, x.code, x.active]).sort());
  assert.deepEqual(tm.shifts.map((x) => [x.id, x.personId, x.day, x.start, x.end, x.court]), EXPORT.team.shifts.map((x) => [x.id, x.personId, x.day, x.start, x.end, x.court]));
  assert.deepEqual(tm.cash.map((x) => [x.id, x.kind, x.totalCents]), EXPORT.team.cash.map((x) => [x.id, x.kind, x.totalCents]));
  assert.deepEqual([tm.pick.winner, tm.pick.picks.length, tm.pick.orgPicks.length], [EXPORT.team.pick.winner, EXPORT.team.pick.picks.length, EXPORT.team.pick.orgPicks.length]);
  // as jogadoras e a equipa entram com os códigos de sempre
  const p0 = EXPORT.overview.players.find((x) => x.active);
  assert.equal((await w.t(s, 'POST', '/api/login', { code: p0.code })).status, 200);
  assert.equal((await w.t(s, 'GET', '/api/team', null, { 'X-Team-Code': EXPORT.team.code })).status, 200);
  // contas (código da contabilidade de sempre: 1234) e as fotografias, uma a uma
  const A = { ...H, 'x-acc-code': '1234' };
  const acc = await w.t(s, 'GET', '/api/staff/acc', null, A);
  assert.deepEqual(acc.items.map((x) => [x.id, x.amountCents, x.category, x.pay]).sort(), EXPORT.acc.items.map((x) => [x.id, x.amountCents, x.category, x.pay]).sort());
  assert.deepEqual(acc.cash, EXPORT.acc.cash);
  const comFoto = EXPORT.acc.items.filter((x) => x.hasFile);
  for (const it of comFoto) {
    const f = await w.gestor('POST', `/api/gestor/torneios/${s}/ficheiro`, { itemId: it.id, name: `recibo-${it.id}.png`, file: PNG }, tok);
    assert.equal(f.status, 200, JSON.stringify(f));
  }
  assert.equal((await w.gestor('POST', `/api/gestor/torneios/${s}/ficheiro`, { itemId: 9999, name: 'x', file: PNG }, tok)).status, 404);
  assert.equal((await w.gestor('POST', `/api/gestor/torneios/${s}/ficheiro`, { itemId: comFoto[0].id, name: 'x', file: 'data:text/html;base64,AAAA' }, tok)).status, 400);
  const f1 = await w.t(s, 'GET', `/api/staff/acc/${comFoto[0].id}/file`, null, A);
  assert.equal(f1.file, PNG);
  assert.equal((await w.t(s, 'GET', '/api/staff/acc', null, A)).items.filter((x) => x.hasFile).length, comFoto.length);
  // opiniões
  const fb = await w.t(s, 'GET', '/api/staff/feedback', null, H);
  assert.equal(fb.items.length, EXPORT.feedback.items.length);
  // na lista do gestor aparece com os números
  const lst = await w.gestor('GET', '/api/gestor/torneios', null, tok);
  const x = lst.torneios.find((y) => y.slug === s);
  assert.equal(x.counts.players, EXPORT.overview.players.filter((p) => p.active).length);
});

test('importar: o máximo de treino de cada dia (até 120 min) passa como estava', async () => {
  const w = mundo();
  const tok = await gestorTok(w);
  const dados = JSON.parse(JSON.stringify(EXPORT));
  dados.days['2026-11-13'].maxMinutes = 120;
  dados.days['2026-11-14'].maxMinutes = 90;
  const r = await w.gestor('POST', '/api/gestor/importar', { slug: 'mlo-minutos', config: CONFIG, dados }, tok);
  assert.equal(r.status, 201);
  const st = await w.t('mlo-minutos', 'POST', '/api/staff/login', { code: r.code });
  const H = { Authorization: `Bearer ${st.token}` };
  assert.equal((await w.t('mlo-minutos', 'GET', '/api/staff/day/2026-11-13', null, H)).maxMinutes, 120);
  assert.equal((await w.t('mlo-minutos', 'GET', '/api/staff/day/2026-11-14', null, H)).maxMinutes, 90);
});

test('importar: nunca escreve por cima; ficheiro errado não deixa torneio a meio', async () => {
  const w = mundo();
  const tok = await gestorTok(w);
  // ficheiro errado: o torneio novo fica arquivado (nada se apaga) e o gestor vê o motivo
  const bad = await w.gestor('POST', '/api/gestor/importar', { slug: 'mlo-mau', config: CONFIG, dados: { tipo: 'outra-coisa' } }, tok);
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, 'import_bad_file');
  assert.equal((await w.gestor('GET', '/api/gestor/torneios', null, tok)).torneios.length, 0);
  // endereço já usado
  assert.equal((await w.gestor('POST', '/api/gestor/importar', { slug: 'mlo-mau', config: CONFIG, dados: EXPORT }, tok)).status, 409);
  // importar outra vez para um torneio que já tem dados: recusado
  const ok = await w.gestor('POST', '/api/gestor/importar', { slug: 'mlo-bom', config: CONFIG, dados: EXPORT }, tok);
  assert.equal(ok.status, 201);
  const again = await w.t('mlo-bom', 'POST', '/__plataforma/importar', EXPORT);
  assert.equal(again.status, 409);
  assert.equal(again.error.code, 'import_not_empty');
  // ficheiros só para torneios importados
  await w.gestor('POST', '/api/gestor/torneios', { slug: 'outro-torneio', ...CONFIG }, tok);
  assert.equal((await w.gestor('POST', '/api/gestor/torneios/outro-torneio/ficheiro', { itemId: 1, file: PNG }, tok)).status, 404);
});
