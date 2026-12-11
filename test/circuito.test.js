// Circuito Social de Níveis: pontos por etapa (tabela da ATMAD), classificação geral e o endereço público para o site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';
import { koResults, rrResults, aggregate, stagePoints, POINTS } from '../server/circuito.js';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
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
  const call = async (handler, method, path, body, token) => {
    const r = await handler(new Request(`https://desk.example${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    return { ...(await r.json().catch(() => ({}))), status: r.status, cors: r.headers.get('access-control-allow-origin') };
  };
  return {
    gestor: (method, path, body, token) => call((r) => plat.handle(r), method, path, body, token),
    t: (slug, method, path, body, token) => call((r) => torneioDO(`t:${slug}`).handle(r), method, path, body, token),
  };
}

const ko = (round, idx, e1, e2, winner, outcome = 'score') => ({ round, idx, e1, e2, winner, outcome });

test('pontos: ronda em que perdeu; bye e derrota = 1.ª ronda; falta de comparência = 0; em prova', () => {
  // quadro de 8: 1 ganha tudo; 2 perde nos quartos; 3 passa por bye e perde nas meias sem ganhar jogos; 4 falta ao 1.º jogo
  const ms = [
    ko(1, 0, 1, 2, 1), ko(1, 1, 3, null, 3, 'bye'), ko(1, 2, 4, 5, 5, 'wo'), ko(1, 3, 6, 7, 6),
    ko(2, 0, 1, 3, 1), ko(2, 1, 5, 6, null, ''),
    ko(3, 0, 1, null, null, ''),
  ];
  const r = koResults(8, ms);
  assert.deepEqual(r.get(2), { code: 'QF', live: false });
  assert.deepEqual(r.get(3), { code: 'QF', live: false }); // só byes antes de perder: pontos da 1.ª ronda (quartos num quadro de 8)
  assert.deepEqual(r.get(4), { code: '0', live: false });
  assert.deepEqual(r.get(5), { code: 'QF', live: true }); // ganhou por W.O. e ainda está em prova, sem jogos ganhos a jogar: 1.ª ronda
  assert.deepEqual(r.get(6), { code: 'SF', live: true });
  assert.deepEqual(r.get(1), { code: 'F', live: true }); // está na final, ainda por jogar
  const fim = koResults(8, [...ms.slice(0, 6), ko(3, 0, 1, 6, 1)]);
  assert.deepEqual(fim.get(1), { code: 'W', live: false });
  assert.deepEqual(fim.get(6), { code: 'F', live: false });
  // grupos: quem jogou fica com 16 avos de final
  const g = rrResults([1, 2, 3], [{ e1: 1, e2: 2, winner: 1, outcome: 'score' }, { e1: 3, e2: 1, winner: 1, outcome: 'wo' }]);
  assert.equal(g.get(2).code, 'R32');
  assert.equal(g.get(3).code, '0');
  assert.equal(POINTS.N1.W, 3000); assert.equal(POINTS.N2.QF, 480); assert.equal(POINTS.N3.R32, 80);
});

test('geral: soma das etapas, Masters para os 8 primeiros com pelo menos 2 etapas, o Masters não soma', () => {
  const row = (name, level, points, code = 'W') => ({ key: name.toLowerCase(), name, club: 'CT', level, points, code, live: false });
  const out = aggregate(2027, [
    { stage: 'E2', slug: 'e2', name: 'Etapa 2', venue: 'Porto Santo', days: ['2027-06-10'], players: [row('Ana', 'N1', 2000, 'F'), row('Rui', 'N1', 3000)] },
    { stage: 'E1', slug: 'e1', name: 'Etapa 1', venue: 'QM', days: ['2027-03-06'], players: [row('Ana', 'N1', 3000), row('Rui', 'N2', 1200)] },
    { stage: 'M', slug: 'm', name: 'Masters', venue: 'QM', days: ['2027-12-11'], players: [row('Ana', 'N1', 3000)] },
  ]);
  assert.deepEqual(out.stages.map((s) => s.stage), ['E1', 'E2', 'M']);
  assert.deepEqual(out.ranking.N1.map((r) => [r.name, r.total, r.n, r.masters]), [['Ana', 5000, 2, true], ['Rui', 3000, 1, false]]);
  assert.equal(out.ranking.N2[0].name, 'Rui');
  assert.deepEqual(out.athletes.find((a) => a.name === 'Rui').levels, ['N1', 'N2']);
  // dois quadros do mesmo nível na mesma etapa: fica o melhor
  const two = stagePoints([
    { level: 'N1', kind: 'ko', size: 2, entries: [{ id: 1, p1: { name: 'Ana' } }, { id: 2, p1: { name: 'Rui' } }], matches: [ko(1, 0, 1, 2, 1)] },
    { level: 'N1', kind: 'ko', size: 2, entries: [{ id: 9, p1: { name: 'Ana' } }, { id: 8, p1: { name: 'Zé' } }], matches: [ko(1, 0, 9, 8, 8)] },
    { level: '', kind: 'ko', size: 2, entries: [{ id: 7, p1: { name: 'Quadro B' } }], matches: [] },
  ]);
  assert.equal(two.find((p) => p.name === 'Ana').points, 3000);
  assert.equal(two.length, 3);
});

test('endereço público: só as etapas do circuito da época, com os quadros com nível que estão públicos', async () => {
  const w = mundo();
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const base = { kind: 'social', from: '2027-03-06', to: '2027-03-07', courts: 4, tz: 'Atlantic/Madeira', modules: {} };
  const e1 = await w.gestor('POST', '/api/gestor/torneios', { ...base, slug: 'csn-2027-e1', name: '1.ª Etapa CSN 2027', venue: 'Quinta Magnólia', circuit: { season: 2027, stage: 'E1' } }, g);
  assert.equal(e1.status, 201);
  assert.deepEqual(e1.torneio.config.circuit, { season: 2027, stage: 'E1' });
  // outro torneio social, fora do circuito: não aparece
  await w.gestor('POST', '/api/gestor/torneios', { ...base, slug: 'outro-social', name: 'Torneio de Natal' }, g);
  // um torneio profissional não pode ser etapa
  const pro = await w.gestor('POST', '/api/gestor/torneios', { ...base, kind: 'pro', slug: 'um-pro', name: 'Pro', circuit: { season: 2027, stage: 'E2' } }, g);
  assert.equal(pro.torneio.config.circuit, null);

  const st = (await w.t('csn-2027-e1', 'POST', '/api/staff/login', { code: e1.code })).token;
  let s = await w.t('csn-2027-e1', 'POST', '/api/staff/comp/people', { lines: ['Ana Silva; CT Funchal', 'Rui Sousa; Ludens', 'Zé Lima', 'Eva Reis'] }, st);
  const ids = s.people.map((p) => p.id);
  s = await w.t('csn-2027-e1', 'POST', '/api/staff/comp/draws', { name: 'Nível 1', kind: 'ko', level: 'N1' }, st);
  const d = s.draws[0].id;
  assert.equal(s.draws[0].level, 'N1');
  await w.t('csn-2027-e1', 'POST', `/api/staff/comp/draws/${d}/entries`, { players: ids }, st);
  await w.t('csn-2027-e1', 'POST', `/api/staff/comp/draws/${d}/auto`, {}, st);
  s = await w.t('csn-2027-e1', 'POST', `/api/staff/comp/draws/${d}/confirm`, {}, st);
  const [m1, m2] = s.draws[0].matches.filter((m) => m.round === 1);
  await w.t('csn-2027-e1', 'POST', `/api/staff/comp/matches/${m1.id}/result`, { winner: 1, score: '6-2 6-3' }, st);
  await w.t('csn-2027-e1', 'POST', `/api/staff/comp/matches/${m2.id}/result`, { winner: 2, score: '6-2 6-3' }, st);

  const pub = await w.gestor('GET', '/api/circuito/2027');
  assert.equal(pub.status, 200);
  assert.equal(pub.cors, '*');
  assert.deepEqual(pub.stages.map((x) => [x.stage, x.slug]), [['E1', 'csn-2027-e1']]);
  const n1 = pub.byStage.E1.N1;
  assert.equal(n1.length, 4);
  assert.deepEqual(n1.filter((r) => r.result === 'SF').length, 2); // quem perdeu nas meias: 1500 pontos
  assert.equal(n1.find((r) => r.result === 'SF').points, 1500);
  assert.equal(n1.filter((r) => r.result === 'F' && r.live).length, 2); // os finalistas estão em prova
  assert.equal(pub.ranking.N1.length, 4);
  assert.equal(pub.athletes.find((a) => a.name === 'Ana Silva').club, 'CT Funchal');
  // outra época: vazio
  assert.deepEqual((await w.gestor('GET', '/api/circuito/2028')).stages, []);
});
