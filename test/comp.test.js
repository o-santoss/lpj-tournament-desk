// Torneios sociais: quadros, sorteio, ordem de jogos, resultados, arbitragem e inscrições de pares (server/comp.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeTorneio } from '../server/torneio.js';
import { makePlataforma } from '../server/plataforma.js';
import { setNowOverride } from '../server/time.js';
import { bracketRanks, koDraw, rrDraw, rrMatches, standings, parseScore, sizeFor, settle } from '../server/comp.js';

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
    if (!dos.has(nome)) { const sql = doSql(fakeStorage()); dos.set(nome, { sql, t: makeTorneio({ sql, slug: nome.replace(/^t:/, ''), legacy: nome === 'mlo-2026', staffCode: 'STAFF-MLO' }) }); }
    return dos.get(nome);
  };
  const plat = makePlataforma({
    sql: doSql(fakeStorage()), adminCode: 'GESTOR-LUIS',
    torneio: (slug, method, path, body) => torneioDO(`t:${slug}`).t.handle(new Request(`https://interno${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })),
  });
  const call = async (handler, method, path, body, token) => {
    const r = await handler(new Request(`https://desk.example${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    return { ...(await r.json().catch(() => ({}))), status: r.status };
  };
  return {
    gestor: (method, path, body, token) => call((r) => plat.handle(r), method, path, body, token),
    t: (slug, method, path, body, token) => call((r) => torneioDO(slug === 'mlo-2026' ? slug : `t:${slug}`).t.handle(r), method, path, body, token),
  };
}
const SOCIAL = { kind: 'social', slug: 'regional-sub14', name: 'Regional Sub-14', from: '2026-03-07', to: '2026-03-08', courts: 3, tz: 'Atlantic/Madeira', modules: {} };

async function social(w) {
  const g = (await w.gestor('POST', '/api/gestor/login', { code: 'GESTOR-LUIS' })).token;
  const c = await w.gestor('POST', '/api/gestor/torneios', SOCIAL, g);
  assert.equal(c.status, 201, JSON.stringify(c));
  const st = (await w.t(SOCIAL.slug, 'POST', '/api/staff/login', { code: c.code })).token;
  return { g, st, c };
}
const S = (w, method, path, body, tk) => w.t(SOCIAL.slug, method, path, body, tk);

test('sorteio: linhas, cabeças de série nas pontas, byes em frente aos melhores', () => {
  assert.deepEqual(bracketRanks(4), [1, 4, 3, 2]);
  assert.deepEqual(bracketRanks(8), [1, 8, 4, 5, 6, 3, 7, 2]);
  assert.equal(sizeFor(6), 8);
  assert.equal(sizeFor(17), 32);
  for (let k = 0; k < 30; k++) {
    const es = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, seed: i < 2 ? i + 1 : null }));
    const lines = koDraw(es);
    assert.equal(lines.length, 8);
    assert.equal(lines[0], 1); // 1.º cabeça de série na primeira linha
    assert.equal(lines[7], 2); // 2.º na última
    assert.equal(lines[1], 0); // byes em frente aos dois
    assert.equal(lines[6], 0);
    assert.deepEqual(lines.filter(Boolean).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  }
  // cabeças de série 3 e 4 sorteiam entre as linhas 9 e 24 (quadro de 32: posições 3 e 4)
  const es = Array.from({ length: 32 }, (_, i) => ({ id: i + 1, seed: i < 8 ? i + 1 : null }));
  const ranks = bracketRanks(32);
  const l = koDraw(es);
  const lineOfRank = (r) => ranks.indexOf(r);
  assert.equal(l[lineOfRank(1)], 1);
  assert.equal(l[lineOfRank(2)], 2);
  assert.deepEqual([l[lineOfRank(3)], l[lineOfRank(4)]].sort(), [3, 4]);
  assert.throws(() => koDraw(Array.from({ length: 8 }, (_, i) => ({ id: i + 1, seed: i + 1 }))), /comp_too_many_seeds/);
  // grupos: cabeças de série em grupos diferentes, grupos equilibrados
  const gr = rrDraw(Array.from({ length: 7 }, (_, i) => ({ id: i + 1, seed: i < 2 ? i + 1 : null })), 2);
  assert.ok(gr[0].includes(1) && gr[1].includes(2));
  assert.deepEqual(gr.map((x) => x.length).sort(), [3, 4]);
  assert.equal(rrMatches([1, 2, 3, 4]).length, 6);
  assert.equal(rrMatches([1, 2, 3]).length, 3);
  assert.deepEqual(parseScore('7-6(5) 3-6 10-8'), [[7, 6], [3, 6], [10, 8]]);
  const tab = standings([1, 2, 3], [{ e1: 1, e2: 2, winner: 1, score: '6-1 6-1' }, { e1: 2, e2: 3, winner: 2, score: '6-4 6-4' }, { e1: 3, e2: 1, winner: 3, score: '6-4 6-4' }]);
  assert.deepEqual(tab.map((x) => x.entry), [1, 3, 2]); // todos com 1 vitória: desempata a diferença de jogos
});

test('torneio social: tipo, competição ligada; profissional e MLO sem competição', async () => {
  const w = mundo();
  const { g } = await social(w);
  const cf = await S(w, 'GET', '/api/config');
  assert.equal(cf.torneio.kind, 'social');
  assert.equal(cf.torneio.modules.comp, true);
  assert.equal((await S(w, 'GET', '/api/pub/comp')).status, 200);
  // profissional: sem competição (nem que a peçam)
  await w.gestor('POST', '/api/gestor/torneios', { ...SOCIAL, kind: 'pro', slug: 'open-pro', modules: { comp: true, campos: true } }, g);
  const pro = await w.t('open-pro', 'GET', '/api/config');
  assert.equal(pro.torneio.kind, 'pro');
  assert.equal(pro.torneio.modules.comp, false);
  assert.equal((await w.t('open-pro', 'GET', '/api/pub/comp')).error.code, 'module_off');
  const mlo = await w.t('mlo-2026', 'GET', '/api/config');
  assert.equal(mlo.torneio.modules.comp, undefined);
  assert.equal((await w.t('mlo-2026', 'GET', '/api/pub/comp')).status, 404);
});

test('quadro de eliminatória: inscritos, sorteio, byes, resultados e o vencedor passa à ronda seguinte', async () => {
  setNowOverride('2026-03-07T08:00');
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['João Resende; CE Levada', 'Vadzim Lyhach; CD Nacional', 'Martim Nunes; Roberto Costa TC', 'Tomás Velosa; Roberto Costa TC', 'Yuri Dias; Ludens CM', 'Rodrigo Chaves; Ludens CM'] }, st);
  assert.equal(s.status, 201);
  assert.equal(s.people.length, 6);
  assert.equal(s.people.find((p) => p.name === 'João Resende').club, 'CE Levada');
  const id = (n) => s.people.find((p) => p.name === n).id;
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Sub-14 Masculinos', kind: 'ko' }, st);
  const d = s.draws[0];
  assert.equal(d.status, 'draft');
  s = await S(w, 'POST', `/api/staff/comp/draws/${d.id}/entries`, { players: s.people.map((p) => p.id) }, st);
  assert.equal(s.draws[0].entries.length, 6);
  // a mesma pessoa não entra duas vezes no mesmo quadro
  assert.equal((await S(w, 'POST', `/api/staff/comp/draws/${d.id}/entries`, { players: [id('Yuri Dias')] }, st)).error.code, 'comp_already_in_draw');
  const ent = (n) => s.draws[0].entries.find((e) => e.p1.name === n).id;
  await S(w, 'PATCH', `/api/staff/comp/entries/${ent('João Resende')}`, { seed: 1 }, st);
  s = await S(w, 'PATCH', `/api/staff/comp/entries/${ent('Martim Nunes')}`, { seed: 2 }, st);
  assert.equal((await S(w, 'PATCH', `/api/staff/comp/entries/${ent('Yuri Dias')}`, { seed: 2 }, st)).error.code, 'comp_seed_taken');
  // o público ainda não vê nada
  assert.deepEqual((await S(w, 'GET', '/api/pub/comp')).draws, []);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d.id}/auto`, {}, st);
  const lines = s.draws[0].layout.lines;
  assert.equal(lines.length, 8);
  assert.equal(lines[0], ent('João Resende'));
  assert.equal(lines[7], ent('Martim Nunes'));
  s = await S(w, 'POST', `/api/staff/comp/draws/${d.id}/confirm`, {}, st);
  const dd = s.draws[0];
  assert.equal(dd.status, 'drawn');
  assert.equal(dd.matches.length, 7);
  // os cabeças de série com bye já estão na 2.ª ronda
  const r2 = dd.matches.filter((m) => m.round === 2);
  assert.equal(r2[0].e1, ent('João Resende'));
  assert.equal(r2[1].e2, ent('Martim Nunes'));
  assert.equal(dd.matches.filter((m) => m.outcome === 'bye').length, 2);
  // o público já vê o quadro e os/as jogadores/as com o clube
  const pub = await S(w, 'GET', '/api/pub/comp');
  assert.equal(pub.draws.length, 1);
  assert.equal(pub.players.length, 6);
  assert.equal(pub.players.find((p) => p.name === 'Yuri Dias').club, 'Ludens CM');
  // resultado: o vencedor passa
  const m1 = dd.matches.find((m) => m.round === 1 && m.idx === 1);
  assert.equal((await S(w, 'POST', `/api/staff/comp/matches/${m1.id}/result`, { winner: 1, score: 'seis' }, st)).error.code, 'comp_score_invalid');
  s = await S(w, 'POST', `/api/staff/comp/matches/${m1.id}/result`, { winner: 1, score: '6-3 6-1' }, st);
  const after = s.draws[0].matches;
  assert.equal(after.find((m) => m.round === 2 && m.idx === 0).e2, m1.e1);
  // byes não levam resultado
  const bye = after.find((m) => m.outcome === 'bye');
  assert.equal((await S(w, 'POST', `/api/staff/comp/matches/${bye.id}/result`, { winner: 1, score: '6-0 6-0' }, st)).error.code, 'comp_match_bye');
  // jogo da 2.ª ronda: depois de jogado, o da 1.ª já não pode mudar de vencedor
  const sf = after.find((m) => m.round === 2 && m.idx === 0);
  s = await S(w, 'POST', `/api/staff/comp/matches/${sf.id}/result`, { winner: 2, outcome: 'wo' }, st);
  assert.equal(s.draws[0].matches.find((m) => m.round === 3).e1, m1.e1);
  assert.equal((await S(w, 'POST', `/api/staff/comp/matches/${m1.id}/result`, { winner: 2, score: '6-3 6-1' }, st)).error.code, 'comp_next_played');
  // com resultados, o sorteio não se desfaz
  assert.equal((await S(w, 'POST', `/api/staff/comp/draws/${d.id}/undo`, {}, st)).error.code, 'comp_has_results');
  // apagar o resultado da meia-final tira o vencedor da final
  s = await S(w, 'POST', `/api/staff/comp/matches/${sf.id}/result`, { clear: true }, st);
  assert.equal(s.draws[0].matches.find((m) => m.round === 3).e1, null);
  setNowOverride(null);
});

test('ordem de jogos: hora de início e duração, os seguintes ajustam-se, ninguém em dois jogos ao mesmo tempo, publicar o dia', async () => {
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['A Um', 'B Dois', 'C Três', 'D Quatro'] }, st);
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Nível 1', kind: 'ko' }, st);
  const d = s.draws[0].id;
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/entries`, { players: s.people.map((p) => p.id) }, st);
  await S(w, 'POST', `/api/staff/comp/draws/${d}/auto`, {}, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/confirm`, {}, st);
  assert.equal(s.oopDur, 90);
  assert.deepEqual([s.oop['2026-03-07'].from, s.oop['2026-03-07'].to], [540, 1260]);
  const [a, b] = s.draws[0].matches.filter((m) => m.round === 1);
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop', { match: a.id, day: '2026-03-07', court: 1, start: 543 }, st)).error.code, 'comp_time_invalid');
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop', { match: a.id, day: '2026-03-07', court: 9, start: 540 }, st)).error.code, 'comp_court_invalid');
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: a.id, day: '2026-03-07', court: 1, start: 540 }, st);
  assert.equal(s.draws[0].matches.find((m) => m.id === a.id).dur, 90);
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: b.id, day: '2026-03-07', court: 2, start: 555 }, st);
  // a pré-definição passa a 1 hora: os próximos jogos que se põem duram 1 hora (os já marcados mantêm a sua)
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop/dur', { dur: 50 }, st)).error.code, 'comp_dur_invalid');
  s = await S(w, 'POST', '/api/staff/comp/oop/dur', { dur: 60 }, st);
  assert.equal(s.oopDur, 60);
  // pôr o jogo b às 9:00 no campo 1, onde já está o a: o b fica às 9:00 e o a passa para depois (10:30)
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: b.id, day: '2026-03-07', court: 1, start: 540 }, st);
  let ms = s.draws[0].matches;
  assert.deepEqual([ms.find((m) => m.id === b.id).court, ms.find((m) => m.id === b.id).start, ms.find((m) => m.id === b.id).dur], [1, 540, 90]);
  assert.deepEqual([ms.find((m) => m.id === a.id).court, ms.find((m) => m.id === a.id).start], [1, 630]);
  // mudar a duração do b para 1 hora não mexe no a (que já começa depois)
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: b.id, day: '2026-03-07', court: 1, start: 540, dur: 60 }, st);
  ms = s.draws[0].matches;
  assert.equal(ms.find((m) => m.id === b.id).dur, 60);
  assert.equal(ms.find((m) => m.id === a.id).start, 630);
  // a final: os/as finalistas jogam das 9:00 às 10:00 e das 10:30 às 12:00, por isso não pode ser às 11:00
  await S(w, 'POST', `/api/staff/comp/matches/${a.id}/result`, { winner: 1, score: '6-0 6-0' }, st);
  s = await S(w, 'POST', `/api/staff/comp/matches/${b.id}/result`, { winner: 1, score: '6-0 6-0' }, st);
  const f = s.draws[0].matches.find((m) => m.round === 2);
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop', { match: f.id, day: '2026-03-07', court: 3, start: 660 }, st)).error.code, 'comp_player_busy');
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: f.id, day: '2026-03-07', court: 3, start: 720 }, st);
  assert.equal(s.draws[0].matches.find((m) => m.id === f.id).dur, 60);
  // num quadro de 8 com byes: a meia-final só depois dos quartos de onde vem
  s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['E Cinco', 'F Seis', 'G Sete', 'H Oito', 'I Nove'] }, st);
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Nível 2', kind: 'ko' }, st);
  const d2 = s.draws.find((x) => x.name === 'Nível 2').id;
  const novos = s.people.filter((p) => ['E Cinco', 'F Seis', 'G Sete', 'H Oito', 'I Nove'].includes(p.name)).map((p) => p.id);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d2}/entries`, { players: novos }, st);
  await S(w, 'POST', `/api/staff/comp/draws/${d2}/auto`, {}, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d2}/confirm`, {}, st);
  const q = s.draws.find((x) => x.id === d2).matches.filter((x) => x.round === 1 && x.outcome !== 'bye')[0];
  const sf = s.draws.find((x) => x.id === d2).matches.find((x) => x.round === 2 && x.idx === Math.floor(q.idx / 2));
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: q.id, day: '2026-03-08', court: 2, start: 600 }, st);
  const no = await S(w, 'POST', '/api/staff/comp/oop', { match: sf.id, day: '2026-03-08', court: 3, start: 630 }, st);
  assert.equal(no.error.code, 'comp_order_clash');
  assert.equal(no.error.params.b, `QF${q.idx + 1}`);
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop', { match: sf.id, day: '2026-03-07', court: 3, start: 1080 }, st)).error.code, 'comp_order_clash'); // dia antes
  s = await S(w, 'POST', '/api/staff/comp/oop', { match: sf.id, day: '2026-03-08', court: 3, start: 660 }, st);
  assert.equal(s.draws.find((x) => x.id === d2).matches.find((x) => x.id === sf.id).start, 660);
  // horário do dia no calendário
  assert.equal((await S(w, 'POST', '/api/staff/comp/oop/hours', { day: '2026-03-08', from: 600, to: 630 }, st)).error.code, 'comp_hours_invalid');
  s = await S(w, 'POST', '/api/staff/comp/oop/hours', { day: '2026-03-08', from: 600, to: 1200 }, st);
  assert.deepEqual([s.oop['2026-03-08'].from, s.oop['2026-03-08'].to], [600, 1200]);
  // o público só vê os dias publicados
  assert.deepEqual(Object.keys((await S(w, 'GET', '/api/pub/comp')).oop), []);
  await S(w, 'POST', '/api/staff/comp/oop/publish', { day: '2026-03-07', on: true }, st);
  const pub = await S(w, 'GET', '/api/pub/comp');
  assert.deepEqual(Object.keys(pub.oop), ['2026-03-07']);
  assert.equal(pub.oop['2026-03-07'].matches.length, 3);
  // informação por baixo da ordem de jogos do dia (organização e arbitragem)
  s = await S(w, 'POST', '/api/staff/comp/oop/note', { day: '2026-03-07', text: 'Os jogos podem começar mais cedo.' }, st);
  assert.equal(s.oop['2026-03-07'].note, 'Os jogos podem começar mais cedo.');
  assert.equal((await S(w, 'GET', '/api/pub/comp')).oop['2026-03-07'].note, 'Os jogos podem começar mais cedo.');
});

test('ordem de jogos: arrumar um campo (os jogados não mexem)', () => {
  const dur = (m) => m.dur;
  // novo jogo 5 às 9:00 à frente do 1 (9:00, 90 min) e do 2 (10:30): ambos passam para a seguir
  assert.deepEqual(settle([{ id: 1, start: 540, dur: 90 }, { id: 2, start: 630, dur: 90 }, { id: 5, start: 540, dur: 60 }], 5, dur), [{ id: 1, start: 600 }, { id: 2, start: 690 }]);
  // um jogo já jogado fica onde está
  assert.deepEqual(settle([{ id: 1, start: 540, dur: 90, outcome: 'score' }, { id: 5, start: 540, dur: 60 }], 5, dur), []);
  // há folga entre os jogos: nada muda
  assert.deepEqual(settle([{ id: 1, start: 540, dur: 60 }, { id: 2, start: 720, dur: 60 }], 1, dur), []);
});

test('arbitragem: código próprio, faz quadros, ordem de jogos e resultados; inscritos e informação só o diretor', async () => {
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/refs', { name: 'Ana Juiz', role: 'ja' }, st);
  const ref = s.refs[0];
  assert.match(ref.code, /^ARB-[A-Z2-9]{6}$/);
  assert.equal((await S(w, 'POST', '/api/comp/arb/login', { code: 'ARB-ERRADO' })).status, 401);
  const lg = await S(w, 'POST', '/api/comp/arb/login', { code: ref.code.toLowerCase() });
  assert.equal(lg.ref.role, 'ja');
  const at = lg.token;
  const v = await S(w, 'GET', '/api/staff/comp', null, at);
  assert.equal(v.role, 'ja');
  assert.deepEqual(v.refs, []); // não vê os códigos dos outros
  assert.equal((await S(w, 'POST', '/api/staff/comp/people', { lines: ['X'] }, at)).error.code, 'comp_director_only');
  assert.equal((await S(w, 'POST', '/api/staff/comp/info', { rules: 'x' }, at)).error.code, 'comp_director_only');
  // o código de arbitragem não abre o resto do painel
  assert.equal((await S(w, 'GET', '/api/staff/overview', null, at)).status, 401);
  await S(w, 'POST', '/api/staff/comp/people', { lines: ['A Um', 'B Dois'] }, st);
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Final', kind: 'ko' }, at);
  assert.equal(s.status, 201);
  const d = s.draws[0].id;
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/entries`, { players: s.people.map((p) => p.id) }, at);
  await S(w, 'POST', `/api/staff/comp/draws/${d}/auto`, {}, at);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/confirm`, {}, at);
  s = await S(w, 'POST', `/api/staff/comp/matches/${s.draws[0].matches[0].id}/result`, { winner: 2, score: '6-4 6-4' }, at);
  assert.equal(s.draws[0].matches[0].score, '6-4 6-4');
  // o diretor desativa o código: deixa de entrar
  await S(w, 'PATCH', `/api/staff/comp/refs/${ref.id}`, { active: false }, st);
  assert.equal((await S(w, 'GET', '/api/staff/comp', null, at)).status, 401);
  assert.equal((await S(w, 'POST', '/api/comp/arb/login', { code: ref.code })).status, 401);
});

test('pares: o/a jogador/a inscreve-se com a dupla, anula, e depois do sorteio já não dá', async () => {
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['A Um', 'B Dois', 'C Três', 'D Quatro', 'E Cinco'] }, st);
  const code = (n) => { const ov = s.people.find((p) => p.name === n); return ov.id; };
  const players = (await S(w, 'GET', '/api/staff/players', null, st)).players;
  const tk = async (n) => (await S(w, 'POST', '/api/login', { code: players.find((p) => p.name === n).code })).token;
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Pares Nível 1', kind: 'ko', pairs: true, signup: true }, st);
  const d = s.draws[0].id;
  const a = await tk('A Um');
  let me = await S(w, 'GET', '/api/comp/me', null, a);
  assert.equal(me.signup.length, 1);
  assert.equal(me.signup[0].free.length, 4);
  me = await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('B Dois') }, a);
  assert.equal(me.status, 201);
  assert.equal(me.signup[0].mine.p2.name, 'B Dois');
  // a dupla já não pode entrar com outra pessoa
  const b = await tk('B Dois');
  assert.equal((await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('C Três') }, b)).error.code, 'comp_already_in_draw');
  const c = await tk('C Três');
  assert.equal((await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('C Três') }, c)).error.code, 'comp_entry_invalid');
  me = await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('D Quatro') }, c);
  assert.equal(me.status, 201);
  // B anula a inscrição (é da dupla dele/a) e volta a inscrever-se com A
  const id = (await S(w, 'GET', '/api/comp/me', null, b)).signup[0].mine.id;
  assert.equal((await S(w, 'DELETE', `/api/comp/pairs/${id}`, null, b)).signup[0].mine, null);
  await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('A Um') }, b);
  // o diretor sorteia: a inscrição fecha e os jogos aparecem a quem joga (a hora só com o dia publicado)
  await S(w, 'POST', `/api/staff/comp/draws/${d}/auto`, {}, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/confirm`, {}, st);
  assert.equal((await S(w, 'POST', '/api/comp/pairs', { draw: d, partner: code('E Cinco') }, await tk('E Cinco'))).error.code, 'comp_signup_closed');
  await S(w, 'POST', '/api/staff/comp/oop', { match: s.draws[0].matches[0].id, day: '2026-03-07', court: 2, start: 630 }, st);
  me = await S(w, 'GET', '/api/comp/me', null, a);
  assert.equal(me.signup.length, 0);
  assert.equal(me.matches.length, 1);
  assert.equal(me.matches[0].day, null);
  await S(w, 'POST', '/api/staff/comp/oop/publish', { day: '2026-03-07', on: true }, st);
  me = await S(w, 'GET', '/api/comp/me', null, a);
  assert.equal(me.matches[0].start, 630);
});

test('quadro à mão (Quadro B) e grupos: linhas escolhidas, byes, classificação', async () => {
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['A Um', 'B Dois', 'C Três', 'D Quatro', 'E Cinco', 'F Seis'] }, st);
  const ids = s.people.map((p) => p.id);
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Quadro B', kind: 'ko', size: 4 }, st);
  const b = s.draws[0].id;
  s = await S(w, 'POST', `/api/staff/comp/draws/${b}/entries`, { players: ids.slice(0, 3) }, st);
  const e = s.draws[0].entries.map((x) => x.id);
  assert.deepEqual(s.draws[0].layout.lines, [null, null, null, null]);
  // incompleto não se confirma
  await S(w, 'POST', `/api/staff/comp/draws/${b}/layout`, { lines: [e[0], null, e[1], e[2]] }, st);
  assert.equal((await S(w, 'POST', `/api/staff/comp/draws/${b}/confirm`, {}, st)).error.code, 'comp_layout_incomplete');
  assert.equal((await S(w, 'POST', `/api/staff/comp/draws/${b}/layout`, { lines: [e[0], e[0], e[1], e[2]] }, st)).error.code, 'comp_entry_twice');
  await S(w, 'POST', `/api/staff/comp/draws/${b}/layout`, { lines: [e[0], 'bye', e[1], e[2]] }, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${b}/confirm`, {}, st);
  const qb = s.draws.find((x) => x.id === b);
  assert.equal(qb.matches.find((m) => m.round === 2).e1, e[0]);
  // grupos: 2 grupos de 3, todos contra todos, classificação
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Sub-14 Femininos', kind: 'rr', groups: 2 }, st);
  const g = s.draws.find((x) => x.name === 'Sub-14 Femininos').id;
  s = await S(w, 'POST', `/api/staff/comp/draws/${g}/entries`, { players: ids }, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${g}/auto`, {}, st);
  assert.deepEqual(s.draws.find((x) => x.id === g).layout.groups.map((x) => x.length), [3, 3]);
  s = await S(w, 'POST', `/api/staff/comp/draws/${g}/confirm`, {}, st);
  const gd = s.draws.find((x) => x.id === g);
  assert.equal(gd.matches.length, 6);
  const m0 = gd.matches.find((m) => m.grp === 0);
  s = await S(w, 'POST', `/api/staff/comp/matches/${m0.id}/result`, { winner: 2, score: '6-2 6-2' }, st);
  const tab = s.draws.find((x) => x.id === g).standings[0];
  assert.equal(tab[0].entry, m0.e2);
  assert.equal(tab[0].won, 1);
  // o sorteio desfaz-se enquanto não houver resultados (os jogos antigos ficam guardados, anulados)
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Extra', kind: 'ko' }, st);
  const x = s.draws.find((y) => y.name === 'Extra').id;
  await S(w, 'POST', `/api/staff/comp/draws/${x}/entries`, { players: ids.slice(0, 2) }, st);
  await S(w, 'POST', `/api/staff/comp/draws/${x}/auto`, {}, st);
  await S(w, 'POST', `/api/staff/comp/draws/${x}/confirm`, {}, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${x}/undo`, {}, st);
  assert.equal(s.draws.find((y) => y.id === x).status, 'draft');
  assert.equal(s.draws.find((y) => y.id === x).matches.length, 0);
  // arquivar tira do público (nada se apaga)
  s = await S(w, 'POST', `/api/staff/comp/draws/${b}/archive`, {}, st);
  assert.equal(s.draws.some((y) => y.id === b), false);
});

test('quadro à mão com bye dos dois lados: o jogo seguinte passa sozinho', async () => {
  const w = mundo();
  const { st } = await social(w);
  let s = await S(w, 'POST', '/api/staff/comp/people', { lines: ['A Um', 'B Dois', 'C Três'] }, st);
  s = await S(w, 'POST', '/api/staff/comp/draws', { name: 'Q', kind: 'ko', size: 8 }, st);
  const d = s.draws[0].id;
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/entries`, { players: s.people.map((p) => p.id) }, st);
  const e = s.draws[0].entries.map((x) => x.id);
  // linhas: A bye | bye bye | B C | bye bye  → A passa duas vezes; B–C jogam
  await S(w, 'POST', `/api/staff/comp/draws/${d}/layout`, { lines: [e[0], 0, 0, 0, e[1], e[2], 0, 0] }, st);
  s = await S(w, 'POST', `/api/staff/comp/draws/${d}/confirm`, {}, st);
  let ms = s.draws[0].matches;
  assert.equal(ms.find((m) => m.round === 3).e1, e[0]); // A já na final
  const bc = ms.find((m) => m.round === 1 && m.idx === 2);
  s = await S(w, 'POST', `/api/staff/comp/matches/${bc.id}/result`, { winner: 2, score: '6-1 6-1' }, st);
  ms = s.draws[0].matches;
  assert.equal(ms.find((m) => m.round === 3).e2, e[2]); // C passa a meia-final sozinho/a (do outro lado não há ninguém)
  // apagar o resultado desfaz também a passagem
  s = await S(w, 'POST', `/api/staff/comp/matches/${bc.id}/result`, { clear: true }, st);
  assert.equal(s.draws[0].matches.find((m) => m.round === 3).e2, null);
});
