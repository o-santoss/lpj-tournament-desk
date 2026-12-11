// Testa o adaptador da Cloudflare (Durable Object) com um armazenamento de imitação feito sobre SQLite,
// com a mesma forma da API real: sql.exec(...).toArray() e transactionSync(fn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSql } from '../worker/sql-do.js';
import { makeCore } from '../server/core.js';
import { setNowOverride } from '../server/time.js';

function fakeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: {
      exec(q, ...a) {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT)/i.test(q)) throw new Error('A Cloudflare não aceita BEGIN/COMMIT em exec()');
        const st = db.prepare(q);
        const rows = /^\s*(SELECT|WITH)/i.test(q) || /RETURNING/i.test(q) ? st.all(...a) : (st.run(...a), []);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const req = (core, method, path, body, token) => core.handle(new Request(`https://mlo.example${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
})).then(async (r) => ({ ...(await r.json()), status: r.status }));

test('a app funciona com o armazenamento da Cloudflare: staff, jogadoras, publicar dia e reservar 60 min', async () => {
  setNowOverride('2026-11-14T07:00');
  const core = makeCore({ sql: doSql(fakeStorage()), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  assert.ok(st);
  const pl = (await req(core, 'POST', '/api/staff/players', { names: ['Uma Teste', 'Duas Teste', 'Tres Teste'] }, st)).players;
  assert.equal(pl.length, 3);
  assert.equal((await req(core, 'POST', '/api/staff/slots', { day: '2026-11-14', courts: [1, 2, 3, 4], from: 480, to: 600, type: 'open' }, st)).status, 200);
  assert.equal((await req(core, 'POST', '/api/staff/day/2026-11-14/status', { status: 'published' }, st)).status, 200);
  const [a, b, c] = pl;
  const ta = (await req(core, 'POST', '/api/login', { code: a.code })).token;
  const r = await req(core, 'POST', '/api/bookings', { day: '2026-11-14', court: 2, start: 480, duration: 60, partners: [b.id, c.id] }, ta);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.ids.length, 2);
  assert.equal(r.view.myMinutes, 60);
  const again = await req(core, 'POST', '/api/bookings', { day: '2026-11-14', court: 3, start: 540, duration: 30, partners: [b.id] }, ta);
  assert.equal(again.error.code, 'daily_limit');
  setNowOverride(null);
});

test('a lista inicial da equipa entra uma só vez (6 juízes de linha, 12 apanha-bolas e 16 voluntários com disponibilidade) e funciona na Cloudflare', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  let v = await req(core, 'GET', '/api/staff/team', null, st);
  assert.equal(v.people.filter((p) => p.area === 'line').length, 7); // 6 iniciais + Afonso Alves (pedido de 14/11)
  assert.equal(v.people.filter((p) => p.area === 'ball' && !p.volunteer).length, 11);
  assert.ok(v.people.some((p) => p.name === 'Carolina') && !v.people.some((p) => p.name === 'Namorada Afonso'));
  const vols = v.people.filter((p) => p.volunteer);
  assert.equal(vols.length, 16);
  assert.ok(vols.every((p) => p.area === 'ball' && /^[A-Z2-9]{6}$/.test(p.code)));
  // totais da folha: manhã / tarde por dia
  const count = (day, from, to) => vols.filter((p) => v.avail.some((a) => a.personId === p.id && a.day === day && a.start <= from && a.end >= to)).length;
  const manha = (d) => count(`2026-11-${d}`, 600, 720);
  const tarde = (d) => count(`2026-11-${d}`, 900, 1020);
  assert.deepEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23].map((d) => [manha(d), tarde(d)]),
    [[7, 2], [1, 1], [3, 1], [2, 2], [5, 3], [0, 6], [2, 1], [4, 2], [0, 1], [3, 2], [1, 1], [2, 2]]);
  const nuno = v.people.find((p) => p.name === 'Nuno Bernardino');
  assert.equal((await req(core, 'POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'line', personId: nuno.id, start: 540, end: 600, court: 1 }, st)).status, 201);
  assert.equal((await req(core, 'PATCH', `/api/staff/team/people/${nuno.id}`, { active: false }, st)).status, 200);
  // a app reinicia: a lista não volta a entrar nem reativa ninguém
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/staff/team', null, st);
  assert.equal(v.people.length, 35);
  assert.equal(v.people.find((p) => p.id === nuno.id).active, 0);
});

test('a contabilidade funciona na Cloudflare, com o código próprio', async () => {
  const core = makeCore({ sql: doSql(fakeStorage()), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const acc = (method, path, body, code) => core.handle(new Request(`https://mlo.example${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${st}`, ...(code ? { 'X-Acc-Code': code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })).then(async (r) => ({ ...(await r.json()), status: r.status }));
  assert.equal((await acc('GET', '/api/staff/acc', null, '1111')).status, 403);
  const r = await acc('POST', '/api/staff/acc', { items: [{ date: '2026-11-12', amountCents: 2500, category: 'Alimentação' }] }, '1234');
  assert.equal(r.status, 201);
  assert.equal(r.items[0].amountCents, 2500);
});

test('as faturas enviadas ao Claude entram uma só vez, com o anexo', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const acc = (c, method, path) => c.handle(new Request(`https://mlo.example${path}`, { method, headers: { Authorization: `Bearer ${st}`, 'X-Acc-Code': '1234' } })).then((r) => r.json());
  let v = await acc(core, 'GET', '/api/staff/acc');
  const x = v.items.find((i) => i.amountCents === 61692);
  assert.deepEqual([x.date, x.category, x.hasFile], ['2026-11-13', 'Alimentação', true]);
  assert.match(x.note, /^Pago pela ATMAD · Empresa de Cervejas da Madeira/);
  assert.ok(x.note.length <= 200);
  const f = await acc(core, 'GET', `/api/staff/acc/${x.id}/file`);
  assert.match(f.file, /^data:image\/jpeg;base64,\/9j\//);
  assert.ok(f.file.length < 1_900_000);
  await acc(core, 'DELETE', `/api/staff/acc/${x.id}`);
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await acc(core, 'GET', '/api/staff/acc');
  assert.equal(v.items.filter((i) => i.amountCents === 61692).length, 0, 'depois de retirada, não volta a entrar');
  const dec = v.items.find((i) => i.amountCents === 23110);
  assert.deepEqual([dec.date, dec.category, dec.pay, dec.hasFile], ['2026-11-16', 'Outros', 'cash', true]);
  assert.ok(dec.note.length <= 200);
});

test('sábado 14: abre das 08:30 às 21:00, 60 min, publicado, e marca as quatro jogadoras no campo 2 uma só vez', async () => {
  setNowOverride('2026-11-13T18:10');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  await req(core, 'POST', '/api/staff/players', { names: ['Madalena Fernandes', 'Gabriela AMORIM', 'Beatriz Castro', 'Milana Itzevav', 'Outra Qualquer'] }, st);
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  let v = await req(core, 'GET', '/api/staff/day/2026-11-14', null, st);
  assert.equal(v.maxMinutes, 60);
  assert.equal((await req(core, 'GET', '/api/staff/overview', null, st)).days.find((d) => d.day === '2026-11-14').status, 'published');
  // sem nada definido antes para os campos 3 e 4, a correção de sábado deixa-os como estavam (sem blocos)
  assert.equal(v.slots.length, 25 * 2);
  assert.deepEqual([...new Set(v.slots.map((x) => x.court))].sort(), [1, 2]);
  assert.deepEqual([Math.min(...v.slots.map((s) => s.start)), Math.max(...v.slots.map((s) => s.start))], [510, 1230]);
  assert.equal(v.bookings.length, 6);
  assert.deepEqual([...new Set(v.bookings.map((b) => b.court))], [2]);
  assert.deepEqual([...new Set(v.bookings.map((b) => b.start))].sort((a, b) => a - b), [630, 660, 690]);
  assert.deepEqual([...new Set(v.bookings.flatMap((b) => [b.p1.name, b.p2.name]))].sort(), ['Beatriz Castro', 'Gabriela AMORIM', 'Madalena Fernandes', 'Milana Itzevav']);
  assert.match((await req(core, 'GET', '/api/staff/notice', null, st)).pt, /^Jogadoras que jogam no dia seguinte/);
  // o aviso do aquecimento entra uma só vez: se a organização o tirar, não volta
  await req(core, 'POST', '/api/staff/notice', { pt: '', en: '' }, st);
  assert.equal((await req(makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true }), 'GET', '/api/staff/notice', null, st)).pt, '');
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/staff/day/2026-11-14', null, st);
  assert.equal(v.bookings.length, 6, 'não repete');
});

test('a driver Cindi Neves entra na equipa uma só vez, com código próprio', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  let v = await req(core, 'GET', '/api/staff/team', null, st);
  const c = v.people.filter((p) => p.name === 'Cindi Neves');
  assert.equal(c.length, 1);
  assert.equal(c[0].area, 'driver');
  assert.ok(c[0].code);
  assert.ok(v.peopleAreas.includes('driver'));
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/staff/team', null, st);
  assert.equal(v.people.filter((p) => p.name === 'Cindi Neves').length, 1);
});

test('shuttle da semana: 16 a 22 nov, Dorisol → Quinta Magnólia, 2 carros até às 09:20 e 1 às 09:40 e 10:00, uma só vez', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  await req(core, 'POST', '/api/staff/shuttle', { day: '2026-11-16', time: 480, origin: 'Hotel Dorisol', dest: 'Quinta Magnólia', seats: 4 }, st);
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  let v = await req(core, 'GET', '/api/shuttle', null, st);
  const ida = (x) => x.day >= '2026-11-16' && x.day <= '2026-11-22' && x.time !== 940 && x.time !== 1005; // sem o regresso das 15:40 de segunda
  const wk = v.trips.filter(ida);
  assert.equal(wk.length, 51);
  assert.deepEqual(wk.filter((x) => x.day === '2026-11-16').map((x) => [x.time, x.seats]), [[480, 4], [500, 8], [520, 8], [540, 8], [560, 8], [580, 4], [600, 4], [620, 4], [640, 4]], 'segunda 16 ganha as 10:20 e as 10:40, como no domingo');
  assert.ok(wk.every((x) => x.origin === 'Hotel Dorisol' && x.dest === 'Quinta Magnólia'), 'usa o nome da paragem que já existia e não cria regressos');
  const sun = wk.filter((x) => x.day === '2026-11-22');
  assert.deepEqual(sun.map((x) => [x.time, x.seats]), [[480, 8], [500, 8], [520, 8], [540, 8], [560, 8], [580, 4], [600, 4]]);
  assert.equal(wk.find((x) => x.day === '2026-11-16' && x.time === 480).seats, 4, 'a viagem que já existia fica como estava');
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/shuttle', null, st);
  assert.equal(v.trips.filter(ida).length, 51);
  assert.equal(v.trips.filter((x) => x.time === 940).length, 1);
});

test('shuttle de sábado 14: 08:40 com 8 lugares e 09:00 a 10:00 com 4, uma só vez', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/shuttle', null, st);
  assert.deepEqual(v.trips.filter((x) => x.day === '2026-11-14').map((x) => [x.time, x.seats, x.origin, x.dest]),
    [[520, 8, 'Dorisol', 'Quinta Magnólia'], [540, 4, 'Dorisol', 'Quinta Magnólia'], [560, 4, 'Dorisol', 'Quinta Magnólia'], [580, 4, 'Dorisol', 'Quinta Magnólia'], [600, 4, 'Dorisol', 'Quinta Magnólia']]);
});

test('pedido de teste da Francisca Marote entra uma só vez e aparece à driver', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  await req(core, 'POST', '/api/staff/players', { names: ['Francisca MAROTE', 'Outra Francisca'] }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const team = await req(core, 'GET', '/api/staff/team', null, st);
  const cindi = team.people.find((p) => p.name === 'Cindi Neves');
  const v = await core.handle(new Request('https://mlo.example/api/team', { headers: { 'X-Team-Code': cindi.code } })).then((r) => r.json());
  assert.deepEqual(v.shuttle.requests.map((r) => [r.player.name, r.day, r.time, r.origin, r.dest]), [['Francisca MAROTE', '2026-11-14', 530, 'Dorisol', 'Quinta Magnólia']]);
});

test('entradas de sábado: 09:30 passa a 10:00, Carolina e Afonso às 08:45, Rodrigo Costa e quem não entrou hoje ficam de fora', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['Ana Um', 'Carolina', 'Afonso Dois', 'Rodrigo Costa', 'Zé Cedo', 'Não Veio'];
  const v = await req(core, 'POST', '/api/staff/team/people', { people: names.map((name) => ({ name, area: 'ball' })) }, st);
  const id = (n) => v.people.find((p) => p.name === n).id;
  await req(core, 'POST', '/api/staff/team/entry', { day: '2026-11-13', time: 570, personIds: ['Ana Um', 'Carolina', 'Afonso Dois', 'Rodrigo Costa'].map(id) }, st);
  await req(core, 'POST', '/api/staff/team/entry', { day: '2026-11-13', time: 510, personIds: [id('Zé Cedo')] }, st);
  await req(core, 'POST', '/api/staff/team/entry', { day: '2026-11-14', time: 480, personIds: [id('Não Veio')] }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const t = await req(core, 'GET', '/api/staff/team', null, st);
  const got = Object.fromEntries(t.entries.filter((e) => e.day === '2026-11-14').map((e) => [t.people.find((p) => p.id === e.personId).name, e.time]));
  assert.deepEqual(got, { 'Ana Um': 600, Carolina: 525, 'Afonso Dois': 525, 'Zé Cedo': 510 });
});

test('correção de sábado: campos 3 e 4 voltam ao que estava; treinos marcados entretanto passam para o 1 ou 2, ou são retirados com aviso', async () => {
  setNowOverride('2026-11-13T17:00');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['Um A', 'Um B', 'Dois A', 'Dois B', 'Tres A', 'Tres B', 'Quatro A', 'Quatro B'];
  const all = (await req(core, 'POST', '/api/staff/players', { names }, st)).players;
  const P = Object.fromEntries(names.map((n) => [n, all.find((x) => x.name === n)]));
  // antes: campos 1 e 2 abertos 09:00–18:00 com almoço fechado no campo 1; campos 3 e 4 fechados o dia todo (sub-10)
  await req(core, 'POST', '/api/staff/slots', { day: '2026-11-14', courts: [1, 2], from: 540, to: 1080, type: 'open' }, st);
  await req(core, 'POST', '/api/staff/slots', { day: '2026-11-14', courts: [1], from: 780, to: 840, type: 'closed' }, st);
  await req(core, 'POST', '/api/staff/slots', { day: '2026-11-14', courts: [3, 4], from: 540, to: 1080, type: 'closed' }, st);
  // a abertura automática (o engano)
  const sqlA = doSql(storage);
  const { seedSaturday, fixSaturdayCourts } = await import('../server/day-seed.js');
  seedSaturday(sqlA, null);
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  setNowOverride('2026-11-13T19:00');
  await new Promise((r) => setTimeout(r, 5));
  const tk = async (p) => (await req(core, 'POST', '/api/login', { code: p.code })).token;
  const book = async (a, b, court, start, duration = 30) => { const r = await req(core, 'POST', '/api/bookings', { day: '2026-11-14', court, start, duration, partners: [b.id] }, await tk(a)); assert.equal(r.status, 201, JSON.stringify(r.error)); };
  await book(P['Um A'], P['Um B'], 3, 600, 60); // cabe no campo 1
  await book(P['Dois A'], P['Dois B'], 1, 780); // almoço do campo 1 volta a fechar → campo 2
  await book(P['Tres A'], P['Tres B'], 2, 780); // enche o campo 2 às 13:00 (com a dupla acima)
  await book(P['Quatro A'], P['Quatro B'], 4, 1200); // 20:00: campos 1 e 2 abertos pela abertura → campo 1
  fixSaturdayCourts(sqlA);
  fixSaturdayCourts(sqlA);
  const v = await req(core, 'GET', '/api/staff/day/2026-11-14', null, st);
  const typ = (c, s) => v.slots.find((x) => x.court === c && x.start === s)?.type;
  assert.deepEqual([typ(3, 600), typ(4, 600), typ(3, 1200), typ(1, 780), typ(1, 510), typ(2, 1200)], ['closed', 'closed', undefined, 'closed', 'open', 'open']);
  const where = (n) => v.bookings.filter((b) => b.p1.name === n).map((b) => [b.court, b.start]);
  assert.deepEqual(where('Um A'), [[1, 600], [1, 630]]);
  assert.deepEqual(where('Dois A'), [[2, 780]]);
  assert.deepEqual(where('Quatro A'), [[1, 1200]]);
  const me = await req(core, 'GET', '/api/me', null, await tk(P['Um B']));
  assert.match(me.personal.pt, /10:00–10:30 → Campo 1 \(Dori Limpa\)/);
  assert.equal((await req(core, 'GET', '/api/me', null, await tk(P['Tres A']))).personal, null);
});

test('correção de sábado: sem lugar nos campos 1 e 2, o treino é retirado e a jogadora vê o aviso', async () => {
  setNowOverride('2026-11-13T17:00');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2'];
  const all = (await req(core, 'POST', '/api/staff/players', { names }, st)).players;
  const P = Object.fromEntries(names.map((n) => [n, all.find((x) => x.name === n)]));
  const { seedSaturday, fixSaturdayCourts } = await import('../server/day-seed.js');
  const sqlA = doSql(storage);
  seedSaturday(sqlA, null);
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  setNowOverride('2026-11-13T19:00');
  await new Promise((r) => setTimeout(r, 5));
  const tk = async (p) => (await req(core, 'POST', '/api/login', { code: p.code })).token;
  let i = 0;
  for (const court of [1, 1, 2, 2, 3]) { const [a, b] = [P[names[i]], P[names[i + 1]]]; i += 2; const r = await req(core, 'POST', '/api/bookings', { day: '2026-11-14', court, start: 600, duration: 30, partners: [b.id] }, await tk(a)); assert.equal(r.status, 201, JSON.stringify(r.error)); }
  fixSaturdayCourts(sqlA);
  const v = await req(core, 'GET', '/api/staff/day/2026-11-14', null, st);
  assert.equal(v.bookings.filter((b) => b.p1.name === 'E1').length, 0);
  assert.equal(v.slots.filter((x) => x.court >= 3).length, 0);
  const me = await req(core, 'GET', '/api/me', null, await tk(P.E2));
  assert.match(me.personal.pt, /torneio de sub-10/);
  assert.match(me.personal.pt, /10:00–10:30/);
  assert.equal(me.bookings.length, 0);
});

test('e-mail à driver: sai um aviso por cada reserva ou pedido de shuttle feito pela jogadora, e só se estiver configurado', async () => {
  setNowOverride('2026-11-13T19:00');
  const sent = [];
  const storage = fakeStorage();
  const core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', mail: (subject, text) => sent.push({ subject, text }) });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const pl = (await req(core, 'POST', '/api/staff/players', { names: ['Maria Shuttle'] }, st)).players.find((x) => x.name === 'Maria Shuttle');
  const v = await req(core, 'POST', '/api/staff/shuttle', { day: '2026-11-14', time: 520, origin: 'Dorisol', dest: 'Quinta Magnólia', seats: 8 }, st);
  await req(core, 'POST', '/api/staff/shuttle/day/2026-11-14/status', { status: 'published' }, st);
  const tk = (await req(core, 'POST', '/api/login', { code: pl.code })).token;
  assert.equal((await req(core, 'POST', '/api/shuttle/bookings', { trip: v.trips[0].id, plus: true }, tk)).status, 201);
  assert.equal((await req(core, 'POST', '/api/shuttle/requests', { day: '2026-11-14', time: 900, origin: 'Quinta Magnólia', dest: 'Dorisol' }, tk)).status, 201);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].subject, 'Shuttle reservado · 08:40 · Maria Shuttle');
  assert.match(sent[0].text, /Dia: sábado, 14 de novembro\nHora: 08:40\nPercurso: Dorisol → Quinta Magnólia\nPessoas: 2/);
  assert.match(sent[1].subject, /^PEDIDO de shuttle por responder · 15:00/);
});

test('domingo 15: jogos nos campos 1, 2 e 4, campos abertos depois, e os 32 aquecimentos com treinador', async () => {
  setNowOverride('2026-11-14T19:30');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['Ida Wobker', 'Mia WAINWRIGHT', 'Aleksandra Iankovskaia', 'Ada Kumru', 'Ella Haavisto', 'Zainab Williams', 'Francisca Marote', 'Barbora Michalkova',
    'Alba Rey Garcia', 'Madalena Sousa', 'Min Liu', 'Aliesia Reva', 'Madalena Fernandes', 'Emma van Poppel', 'Natalia Klys', 'Romane Longueville',
    'Nellie Taraba Wallberg', 'Emily Webley-Smith', 'Kristina Novak', 'Beatriz Angélico', 'Giulia Pereira de Aguiar', 'Stefaniya Pushkar', 'Jenna DeFalco', 'Lois Newberry',
    'Dune Vaissaud', 'Georgina Hays', 'Polina Isakova', 'Katarina Kujovic', 'Milla Sequeira', 'Carlotta Moccia', 'Valentina Losciale', 'Beatriz Castro'];
  await req(core, 'POST', '/api/staff/players', { names }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/day/2026-11-15', null, st);
  const typ = (c, s) => v.slots.find((x) => x.court === c && x.start === s)?.type;
  assert.deepEqual([typ(1, 540), typ(1, 600), typ(1, 1110), typ(1, 1140), typ(1, 1230), typ(4, 570), typ(4, 630), typ(4, 960), typ(4, 990), typ(3, 660), typ(3, 720), typ(3, 600)],
    ['open', 'match', 'match', 'open', 'open', 'open', 'match', 'match', 'open', 'open', 'open', 'open']);
  assert.deepEqual([typ(1, 510), typ(2, 510), typ(4, 510), typ(4, 540), typ(1, 480)], ['open', 'open', 'open', 'open', undefined]);
  // campo 3 aberto das 08:30 às 21:00, e os blocos de aquecimento são blocos normais (não ficam fechados)
  const c3 = v.slots.filter((x) => x.court === 3);
  assert.deepEqual([c3.length, c3.filter((x) => x.type !== 'open').length, Math.min(...c3.map((x) => x.start)), Math.max(...c3.map((x) => x.start))], [25, 0, 510, 1230]);
  assert.equal(v.bookings.length, 30);
  assert.ok(v.bookings.every((b) => b.by.role === 'staff'));
  const at = (n) => v.bookings.filter((b) => b.p1.name === n).map((b) => [b.court, b.start]);
  assert.deepEqual(at('Madalena Fernandes'), [[3, 660]]);
  assert.deepEqual(at('Min Liu'), [[4, 600]]);
  assert.deepEqual(at('Francisca Marote'), [[2, 570]]);
  assert.deepEqual(at('Emma van Poppel'), [[3, 690]]);
  assert.deepEqual(at('Beatriz Angélico'), [[3, 780]]);
  // a Novak passou das 13:00 para as 11:30, em dupla com a Defalco, que mantém o aquecimento das 14:00
  assert.deepEqual(at('Kristina Novak'), [[3, 690]]);
  assert.deepEqual(v.bookings.filter((b) => b.court === 3 && b.start === 690).map((b) => [b.kind, b.p1.name, b.p2 && b.p2.name]), [['warmup', 'Emma van Poppel', null], ['pair', 'Kristina Novak', 'Jenna DeFalco']]);
  assert.deepEqual(at('Jenna DeFalco'), []);
  assert.deepEqual(v.bookings.filter((b) => b.court === 3 && b.start === 840).map((b) => b.p1.name), ['Lois Newberry']);
  assert.deepEqual(at('Beatriz Castro'), []);
  assert.equal(v.bookings.filter((b) => b.court === 3 && b.start === 660).length, 1);
  assert.equal(v.bookings.filter((b) => b.court === 3 && b.start === 780).length, 1);
  const ov = await req(core, 'GET', '/api/staff/overview', null, st);
  assert.match(ov.report, /31 de 32 aquecimentos/);
  assert.match(ov.report, /Não encontrei na lista de jogadoras[^\n]*Kate Gardiner/);
  assert.equal(ov.days.find((d) => d.day === '2026-11-15').status, 'draft');
  await req(core, 'POST', '/api/staff/report/clear', {}, st);
  assert.equal((await req(core, 'GET', '/api/staff/overview', null, st)).report, '');
});

test('domingo 15: a jogadora vê o aviso do aquecimento, pode cancelá-lo e marcar outro com treinador', async () => {
  setNowOverride('2026-11-14T19:40');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const pl = (await req(core, 'POST', '/api/staff/players', { names: ['Emma Van Poppel', 'Sem Aquecimento'] }, st)).players;
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const tk = (await req(core, 'POST', '/api/login', { code: pl.find((x) => x.name === 'Emma Van Poppel').code })).token;
  // com o domingo offline, a jogadora não vê o aquecimento nem o aviso
  let me = await req(core, 'GET', '/api/me', null, tk);
  assert.deepEqual([me.personal, me.bookings.filter((d) => d.day === '2026-11-15').length], [null, 0]);
  await req(core, 'POST', '/api/staff/day/2026-11-15/status', { status: 'published' }, st);
  me = await req(core, 'GET', '/api/me', null, tk);
  assert.match(me.personal.pt, /11:30–12:00, Campo 3 \(Buganvília\), com treinador\. Podes alterá-lo, mediante disponibilidade/);
  const tk2 = (await req(core, 'POST', '/api/login', { code: pl.find((x) => x.name === 'Sem Aquecimento').code })).token;
  assert.equal((await req(core, 'GET', '/api/me', null, tk2)).personal, null);
  const it = me.bookings.find((d) => d.day === '2026-11-15').items[0];
  assert.equal(it.canCancel, true);
  assert.equal((await req(core, 'DELETE', `/api/bookings/${it.id}`, null, tk2)).status, 403);
  assert.equal((await req(core, 'DELETE', `/api/bookings/${it.id}`, null, tk)).cancelled, 1);
  const r = await req(core, 'POST', '/api/bookings', { day: '2026-11-15', court: 3, start: 600, duration: 30, partners: [], withCoach: true }, tk);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  // o bloco que ela deixou fica com lugar: outra jogadora pode marcar lá
  assert.equal((await req(core, 'POST', '/api/bookings', { day: '2026-11-15', court: 3, start: 690, duration: 30, partners: [], withCoach: true }, tk2)).status, 201);
  setNowOverride('2026-11-16T08:00');
  assert.equal((await req(core, 'GET', '/api/me', null, tk)).personal, null);
});

test('shuttle de domingo 15: 8 lugares das 08:00 às 09:40 e 4 lugares das 10:00 às 10:40, uma só vez', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/shuttle', null, st);
  const d = v.trips.filter((x) => x.day === '2026-11-15');
  assert.deepEqual(d.map((x) => [x.time, x.seats]), [[480, 8], [500, 8], [520, 8], [540, 8], [560, 8], [580, 8], [600, 4], [620, 4], [640, 4]]);
  assert.ok(d.every((x) => x.origin === 'Dorisol' && x.dest === 'Quinta Magnólia'));
});

test('equipa: Afonso Alves passa a juiz de linha e Diogo Freitas fica apanha-bolas', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/team', null, st);
  const area = (n) => v.people.find((p) => p.name === n).area;
  assert.deepEqual([area('Afonso Alves'), area('Diogo Freitas')], ['line', 'ball']);
});

test('juízes de linha: os turnos de sábado 14 passam para domingo 15, uma só vez', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  let v = await req(core, 'POST', '/api/staff/team/people', { people: [{ name: 'Juiz Um', area: 'line' }, { name: 'Juiz Dois', area: 'line' }, { name: 'Bola Um', area: 'ball' }] }, st);
  const id = (n) => v.people.find((p) => p.name === n).id;
  const mk = (day, area, n, start, court) => req(core, 'POST', '/api/staff/team/shifts', { day, area, personId: id(n), start, end: start + 60, court }, st);
  await mk('2026-11-14', 'line', 'Juiz Um', 600, 1);
  await mk('2026-11-14', 'line', 'Juiz Dois', 600, 2);
  await mk('2026-11-14', 'line', 'Juiz Um', 660, 2);
  await mk('2026-11-14', 'ball', 'Bola Um', 600, 1);
  await mk('2026-11-15', 'line', 'Juiz Um', 600, 1); // já lá estava: não fica a dobrar
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/staff/team', null, st);
  const of = (day, area) => v.shifts.filter((s) => s.day === day && s.area === area).map((s) => [s.personId, s.start, s.court]).sort();
  assert.deepEqual(of('2026-11-14', 'line'), []);
  assert.deepEqual(of('2026-11-15', 'line'), [[id('Juiz Um'), 600, 1], [id('Juiz Dois'), 600, 2], [id('Juiz Um'), 660, 2]].sort());
  assert.equal(of('2026-11-14', 'ball').length, 1);
});

test('equipa: o que estava no campo 3 passa para o campo 4 (grelha, horário próprio e turnos), uma só vez', async () => {
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  let v = await req(core, 'POST', '/api/staff/team/people', { people: [{ name: 'Juiz Três', area: 'line' }] }, st);
  const pid = v.people.find((p) => p.name === 'Juiz Três').id;
  await req(core, 'POST', '/api/staff/team/grid', { area: 'line', from: 600, to: 1080, courts: [1, 2, 3], seats: 1, step: 60, per: { 3: { from: 630, step: 30 } } }, st);
  assert.equal((await req(core, 'POST', '/api/staff/team/shifts', { day: '2026-11-15', area: 'line', personId: pid, start: 630, end: 660, court: 3 }, st)).status, 201);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/staff/team', null, st);
  assert.deepEqual(v.grid.line.courts, [1, 2, 4]);
  assert.deepEqual(v.grid.line.per, { 4: { from: 630, step: 30 } });
  assert.deepEqual(v.shifts.filter((s) => s.personId === pid).map((s) => [s.day, s.start, s.court]), [['2026-11-15', 630, 4]]);
  assert.deepEqual(v.grid.ball.courts, [1, 2]);
});

test('segunda 16: jogos nos campos 1 e 2 das 10:00 às 16:00 e 15 aquecimentos com treinador, uma só vez', async () => {
  setNowOverride('2026-11-15T19:00');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['Ida Wobker', 'Ada Kumru', 'Ella Haavisto', 'Min Liu', 'Alba Rey Garcia', 'Madalena Fernandes', 'Nellie Taraba Wallberg', 'Barbora Michalkova',
    'Kristina Novak', 'Stefaniya Pushkar', 'Jenna DeFalco', 'Romane Longueville', 'Carlotta Moccia', 'Dune Vaissaud', 'Polina Isakova', 'Madalena Sousa', 'Valentina Losciale'];
  const pl = (await req(core, 'POST', '/api/staff/players', { names }, st)).players;
  // já havia um horário de tarde no campo 1, fechado às 17:00: não é mexido
  await req(core, 'POST', '/api/staff/slots', { day: '2026-11-16', courts: [1], from: 1020, to: 1050, type: 'closed' }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/day/2026-11-16', null, st);
  const typ = (c, s) => v.slots.find((x) => x.court === c && x.start === s)?.type;
  assert.deepEqual([typ(1, 540), typ(2, 570), typ(1, 600), typ(2, 930), typ(2, 960), typ(1, 1020), typ(4, 690), typ(4, 780), typ(4, 750), typ(3, 720)],
    ['open', 'open', 'match', 'match', 'open', 'closed', 'open', 'open', 'open', 'open']);
  assert.deepEqual([typ(3, 510), typ(4, 1230), typ(3, 480), typ(4, 1260)], ['open', 'open', undefined, undefined]);
  assert.equal(v.bookings.length, 15);
  assert.deepEqual(v.bookings.filter((b) => b.p1.name === 'Valentina Losciale').map((b) => [b.court, b.start, b.kind]), [[4, 780, 'warmup']]);
  const at = (n) => v.bookings.filter((b) => b.p1.name === n).map((b) => [b.court, b.start, b.kind]);
  assert.deepEqual(at('Madalena Fernandes'), [[1, 540, 'pair']]);
  assert.equal(v.bookings.find((b) => b.kind === 'pair').p2.name, 'Min Liu');
  assert.deepEqual(at('Min Liu'), []);
  assert.deepEqual(at('Ella Haavisto'), [[1, 540, 'warmup']]);
  assert.deepEqual(at('Alba Rey Garcia'), [[2, 570, 'warmup']]);
  assert.deepEqual(at('Stefaniya Pushkar'), [[4, 690, 'warmup']]);
  assert.deepEqual(at('Jenna DeFalco'), [[4, 630, 'warmup']]);
  assert.deepEqual(at('Romane Longueville'), [[4, 720, 'warmup']]);
  assert.deepEqual(at('Carlotta Moccia'), [[4, 780, 'warmup']]);
  assert.deepEqual(at('Polina Isakova'), [[4, 810, 'warmup']]);
  assert.deepEqual(at('Madalena Sousa'), []);
  assert.match((await req(core, 'GET', '/api/staff/overview', null, st)).report, /Segunda 16:[^\n]*15 de 15 aquecimentos/);
  // a jogadora só vê o aquecimento e o aviso quando o dia estiver online
  const tk = (await req(core, 'POST', '/api/login', { code: pl.find((x) => x.name === 'Ada Kumru').code })).token;
  assert.equal((await req(core, 'GET', '/api/me', null, tk)).personal, null);
  await req(core, 'POST', '/api/staff/day/2026-11-16/status', { status: 'published' }, st);
  assert.match((await req(core, 'GET', '/api/me', null, tk)).personal.pt, /09:00–09:30, Campo 2 \(Dorisol\), com treinador/);
});

test('shuttle de segunda 16: ficam só as 9 idas; o resto sai (com cópia), menos as que têm inscrições', async () => {
  setNowOverride('2026-11-15T20:20');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const pl = (await req(core, 'POST', '/api/staff/players', { names: ['Ana Teste'] }, st)).players;
  const mk = (time, origin, dest) => req(core, 'POST', '/api/staff/shuttle', { day: '2026-11-16', time, origin, dest, seats: 4 }, st);
  await mk(720, 'Quinta Magnólia', 'Dorisol');
  await mk(780, 'Quinta Magnólia', 'Dorisol');
  await mk(660, 'Dorisol', 'Quinta Magnólia');
  let v = await req(core, 'GET', '/api/shuttle', null, st);
  const volta = v.trips.find((x) => x.time === 780);
  await req(core, 'POST', '/api/staff/shuttle/book', { trip: volta.id, player: pl[0].id }, st);
  const sql = doSql(storage);
  if (!sql.get('SELECT COUNT(*) AS n FROM shuttle_bookings').n) sql.run("INSERT INTO shuttle_bookings(trip_id, player_id, by_role, created_at) VALUES (?, ?, 'staff', 'x')", volta.id, pl[0].id);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  v = await req(core, 'GET', '/api/shuttle', null, st);
  const seg = v.trips.filter((x) => x.day === '2026-11-16');
  assert.deepEqual(seg.map((x) => x.time), [480, 500, 520, 540, 560, 580, 600, 620, 640, 780, 940, 1005]);
  const t1645 = seg.find((x) => x.time === 1005);
  assert.deepEqual([t1645.origin, t1645.dest, t1645.seats, t1645.used, t1645.passengers.map((q) => q.player.name)], ['Dorisol', 'Quinta Magnólia', 4, 1, ['Pedro Couto']]);
  const t1540 = seg.find((x) => x.time === 940);
  assert.deepEqual([t1540.origin, t1540.dest, t1540.seats, t1540.used, t1540.passengers.map((q) => q.player.name)], ['Quinta Magnólia', 'Dorisol', 4, 1, ['Pedro Couto']]);
  assert.equal(JSON.parse(sql.get("SELECT value FROM settings WHERE key = 'shuttle_arquivo_seg16'").value).length, 2);
  assert.equal(v.trips.filter((x) => x.day === '2026-11-17').length, 7);
  const t840 = seg.find((x) => x.time === 520);
  assert.deepEqual([t840.seats, t840.used, t840.free, t840.guests], [8, 2, 6, undefined]);
  assert.deepEqual(t840.passengers.map((q) => [q.player.name, q.guest]), [['Paulo Cardoso', true], ['Pedro Couto', true]]);
  sql.run("UPDATE shuttle SET guests = ? WHERE id = ?", JSON.stringify(['Paulo Cardoso', 'Pedro Couto']), seg.find((x) => x.time === 540).id);
  const t900 = (await req(core, 'GET', '/api/shuttle', null, st)).trips.find((x) => x.day === '2026-11-16' && x.time === 540);
  assert.deepEqual([t900.used, t900.free, t900.passengers.map((q) => [q.player.name, q.guest])], [2, 6, [['Paulo Cardoso', true], ['Pedro Couto', true]]]);
  await req(core, 'POST', '/api/staff/shuttle/days', { day: '2026-11-16', status: 'published' }, st);
  const tk = (await req(core, 'POST', '/api/login', { code: pl[0].code })).token;
  const pv = (await req(core, 'GET', '/api/shuttle', null, tk)).trips.find((x) => x.day === '2026-11-16' && x.time === 520);
  if (pv) assert.deepEqual([pv.free, pv.passengers, pv.guests], [6, undefined, undefined]);
});

test('equipa, segunda 16: Paulo Pessoa e Tiago Câmara entram às 08:45 e quem tinha hora no domingo às 09:15, uma só vez', async () => {
  setNowOverride('2026-11-15T20:45');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const v = await req(core, 'POST', '/api/staff/team/people', { people: ['Paulo Pessoa', 'Tiago Câmara', 'Rita Sol', 'Hugo Mar', 'Sem Hora'].map((name) => ({ name, area: 'ball' })) }, st);
  const id = (n) => v.people.find((p) => p.name === n).id;
  await req(core, 'POST', '/api/staff/team/entry', { day: '2026-11-15', time: 600, personIds: [id('Paulo Pessoa'), id('Rita Sol'), id('Hugo Mar')] }, st);
  await req(core, 'POST', '/api/staff/team/entry', { day: '2026-11-16', time: 480, personIds: [id('Sem Hora'), id('Rita Sol')] }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const e = (await req(core, 'GET', '/api/staff/team', null, st)).entries.filter((x) => x.day === '2026-11-16');
  const at = (n) => e.find((x) => x.personId === id(n))?.time;
  assert.deepEqual([at('Paulo Pessoa'), at('Tiago Câmara'), at('Rita Sol'), at('Hugo Mar'), at('Sem Hora')], [525, 525, 555, 555, 480]);
});

test('terça 17: jogos 10:00–20:30, aquecimentos, campo 3 só com 1 hora certa, uma só vez', async () => {
  setNowOverride('2026-11-16T20:00');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const names = ['Valentina Losciale', 'Carlotta Moccia', 'Dune Vaissaud', 'Polina Isakova', 'Gabriela Amorim', 'Charo Esquiva Banuls', 'Jenny Lim', 'Dunja Maric',
    'Milana Ivantsiv', 'Arantxa Rus', 'Kristina Novak', 'Anita Wagner', 'Aliesia Reva', 'Ilzie Reva', 'Francisca Jorge', 'Min Liu', 'Madalena Fernandes', 'Madalena Sousa',
    'Beatriz Castro', 'Beatriz Angelico', 'Ana Teste', 'Rita Teste', 'Matilde Jorge'];
  const pl = (await req(core, 'POST', '/api/staff/players', { names }, st)).players;
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/day/2026-11-17', null, st);
  const typ = (c, s) => v.slots.find((x) => x.court === c && x.start === s)?.type;
  assert.deepEqual([typ(1, 540), typ(2, 570), typ(1, 600), typ(2, 1200), typ(2, 1230), typ(3, 510), typ(3, 1140), typ(3, 1170), typ(4, 1170), typ(4, 1200)],
    ['open', 'open', 'match', 'match', undefined, 'open', 'open', undefined, 'open', undefined]);
  assert.equal(v.maxMinutes, 60);
  const at = (n) => v.bookings.filter((b) => b.p1.name === n).map((b) => [b.court, b.start, b.kind]);
  assert.deepEqual(at('Carlotta Moccia'), [[2, 540, 'warmup']], 'singulares e pares: só aquece uma vez');
  assert.deepEqual(at('Gabriela Amorim'), [[2, 570, 'warmup']], 'nome mais curto na aplicação do que na ordem de jogos');
  assert.deepEqual(at('Milana Ivantsiv'), [], 'campo 4 todo disponível: saem os aquecimentos da organização');
  assert.deepEqual(at('Min Liu'), []);
  assert.deepEqual(at('Francisca Jorge'), [[4, 690, 'warmup'], [4, 750, 'warmup']]);
  assert.deepEqual(at('Matilde Jorge'), [[4, 720, 'warmup'], [4, 750, 'warmup']]);
  assert.deepEqual(at('Madalena Fernandes'), []);
  assert.deepEqual(v.bookings.filter((b) => b.court === 4).map((b) => [b.p1.name, b.start]).sort(), [['Francisca Jorge', 690], ['Francisca Jorge', 750], ['Matilde Jorge', 720], ['Matilde Jorge', 750]]);
  assert.match((await req(core, 'GET', '/api/staff/overview', null, st)).report, /Terça 17:[^\n]*aquecimentos marcados[^\n]*\n[^\n]*Não encontrei[^\n]*Celia Cervino Ruiz/);
  // campo 3: só 1 hora certa (08:30, 09:30…); campo 4: 30 min também
  await req(core, 'POST', '/api/staff/day/2026-11-17/status', { status: 'published' }, st);
  const id = (n) => pl.find((x) => x.name === n).id;
  const tk = (await req(core, 'POST', '/api/login', { code: pl.find((x) => x.name === 'Ana Teste').code })).token;
  const pv = await req(core, 'GET', '/api/day/2026-11-17', null, tk);
  assert.deepEqual(pv.fixed, { 3: { dur: 60, anchor: 510 } });
  const book = (court, start, duration) => req(core, 'POST', '/api/bookings', { day: '2026-11-17', court, start, duration, partners: [id('Rita Teste')] }, tk);
  assert.equal((await book(3, 510, 30)).error.code, 'fixed_only');
  assert.equal((await book(3, 540, 60)).error.code, 'fixed_only');
  assert.equal((await book(4, 750, 30)).error.code, 'block_full');
  assert.equal((await book(3, 570, 60)).error, undefined);
  assert.equal(typ(4, 630), 'open');
  // a organização também só marca 1 hora certa no campo 3
  const sb = (start, duration) => req(core, 'POST', '/api/staff/bookings', { day: '2026-11-17', court: 3, start, duration, kind: 'pair', p1: id('Beatriz Castro'), p2: id('Beatriz Angelico') }, st);
  assert.equal((await sb(630, 30)).error.code, 'fixed_only');
  assert.equal((await sb(630, 90)).error.code, 'fixed_only');
  assert.equal((await sb(660, 60)).error.code, 'fixed_only');
  assert.equal((await sb(630, 60)).error, undefined);
  assert.deepEqual((await req(core, 'GET', '/api/staff/day/2026-11-17', null, st)).fixed, { 3: { dur: 60, anchor: 510 } });
  // a organização escolhe a duração obrigatória de cada campo no painel
  const fx = (b) => req(core, 'POST', '/api/staff/day/2026-11-17/fixed', b, st);
  assert.deepEqual((await fx({ court: 4, dur: 30, anchor: 510 })).fixed, { 3: { dur: 60, anchor: 510 }, 4: { dur: 30, anchor: 510 } });
  assert.equal((await fx({ court: 4, dur: 45, anchor: 510 })).error.code, 'duration_invalid');
  const tk2 = (await req(core, 'POST', '/api/login', { code: pl.find((x) => x.name === 'Matilde Jorge').code })).token;
  const b2 = (court, start, duration) => req(core, 'POST', '/api/bookings', { day: '2026-11-17', court, start, duration, partners: [], withCoach: true }, tk2);
  assert.equal((await b2(4, 840, 60)).error.code, 'fixed_only');
  assert.equal((await b2(4, 840, 30)).error, undefined);
  assert.deepEqual((await fx({ court: 4, dur: null })).fixed, { 3: { dur: 60, anchor: 510 } });
  assert.deepEqual((await fx({ court: 3, dur: null })).fixed, {});
});

test('terça 17: quem está no campo 4 às 11:00 passa para as 10:00, uma só vez', async () => {
  setNowOverride('2026-11-16T20:14');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const pl = (await req(core, 'POST', '/api/staff/players', { names: ['Ana Teste', 'Rita Teste', 'Eva Teste'] }, st)).players;
  await req(core, 'POST', '/api/staff/slots', { day: '2026-11-17', courts: [4], from: 600, to: 720, type: 'open' }, st);
  await req(core, 'POST', '/api/staff/bookings', { day: '2026-11-17', court: 4, start: 660, duration: 30, kind: 'pair', p1: pl[0].id, p2: pl[1].id }, st);
  await req(core, 'POST', '/api/staff/bookings', { day: '2026-11-17', court: 4, start: 690, duration: 30, kind: 'warmup', p1: pl[2].id }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/day/2026-11-17', null, st);
  assert.deepEqual(v.bookings.filter((b) => b.court === 4).map((b) => [b.p1.name, b.start]).sort(), [['Ana Teste', 600]]);
});

test('fotografias: álbuns iniciais à vista de todos e editáveis pela organização', async () => {
  const core = makeCore({ sql: doSql(fakeStorage()), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  let r = await req(core, 'GET', '/api/photos');
  assert.deepEqual(r.albums.map((a) => a.label), ['Dia 1', 'Dia 1 extra', 'Dia 2', 'Cerimónia de abertura']);
  assert.equal((await req(core, 'POST', '/api/staff/photos', { albums: [{ label: 'Dia 3', url: 'http://x.pt' }] }, st)).error.code, 'photos_invalid');
  assert.equal((await req(core, 'POST', '/api/staff/photos', { albums: [{ label: 'Dia 3', url: 'https://we.tl/t-abc' }] })).error.code, 'login_required');
  r = await req(core, 'POST', '/api/staff/photos', { albums: [...r.albums, { label: ' Dia 3 ', url: 'https://we.tl/t-abc' }, { label: '', url: '' }] }, st);
  assert.equal(r.albums.length, 5);
  assert.deepEqual((await req(core, 'GET', '/api/photos')).albums[4], { label: 'Dia 3', url: 'https://we.tl/t-abc' });
});

test('equipa: o Bruno Leon passa a ter no shuttle o mesmo acesso da driver, mantendo a função', async () => {
  setNowOverride('2026-11-17T10:50');
  const storage = fakeStorage();
  let core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF' });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  await req(core, 'POST', '/api/staff/team/people', { people: [{ name: 'Bruno Leon', area: 'outside' }, { name: 'Zé Normal', area: 'outside' }] }, st);
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const v = await req(core, 'GET', '/api/staff/team', null, st);
  const bruno = v.people.find((p) => p.name === 'Bruno Leon');
  const ze = v.people.find((p) => p.name === 'Zé Normal');
  assert.equal(bruno.area, 'outside');
  const team = (code) => core.handle(new Request('https://x/api/team', { headers: { 'x-team-code': code } })).then((r) => r.json());
  const b = await team(bruno.code);
  assert.equal(b.shuttle.canDecide, true);
  assert.equal((await team(ze.code)).shuttle, undefined);
});

test('contas: 32 693,60 € em dinheiro; o que é pago em dinheiro sai daí, as transferências ficam à parte', async () => {
  const storage = fakeStorage();
  let core;
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const acc = (method, path, body) => core.handle(new Request(`https://mlo.example${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${st}`, 'X-Acc-Code': '1234' }, body: body ? JSON.stringify(body) : undefined,
  })).then(async (r) => ({ ...(await r.json()), status: r.status }));
  let r = await acc('GET', '/api/staff/acc');
  const antes = r.items.reduce((s, x) => s + x.amountCents, 0);
  // já lá está a fatura da Decathlon (231,10 €), paga em dinheiro; a da ECM está por indicar
  assert.deepEqual([r.cash.inCents, r.cash.spentCents, r.cash.leftCents, r.cash.transferCents, r.cash.unknownCents], [3269360, 23110 + 10980 + 22252 + 4770 + 5018 + 5018 + 22252 + 11250 + 2498 + 7538 + 5018 + 39960 + 22252 + 22252 + 22252 + 8768 + 145 + 2105 + 8235 + 7590 + 13500 + 3990 + 9284 + 13980 + 22252 + 11002 + 22252 + 4770 + 43583, 3269360 - 397876, 61692 + 240268 + 183771, antes - 397876 - 61692 - 240268 - 183771]);
  r = await acc('POST', '/api/staff/acc', { items: [
    { date: '2026-11-17', amountCents: 100000, category: 'Prémios', pay: 'cash' },
    { date: '2026-11-17', amountCents: 25050, category: 'Alimentação', pay: 'transfer' },
    { date: '2026-11-17', amountCents: 1000, category: 'Outros' },
  ] });
  assert.equal(r.status, 201);
  assert.deepEqual([r.cash.spentCents, r.cash.leftCents, r.cash.transferCents, r.cash.unknownCents], [497876, 3269360 - 497876, 25050 + 61692 + 240268 + 183771, antes - 397876 - 61692 - 240268 - 183771 + 1000]);
  assert.equal((await acc('POST', '/api/staff/acc', { items: [{ date: '2026-11-17', amountCents: 5, category: 'Outros', pay: 'cheque' }] })).error.code, 'acc_pay_invalid');
  r = await acc('PATCH', `/api/staff/acc/${r.ids[2]}`, { pay: 'cash' });
  assert.deepEqual([r.cash.spentCents, r.cash.leftCents, r.cash.unknownCents], [498876, 3269360 - 498876, antes - 397876 - 61692 - 240268 - 183771]);
  r = await acc('POST', '/api/staff/acc/cash', { amountCents: 3300000, note: 'Prize money' });
  assert.deepEqual([r.cash.inCents, r.cash.leftCents, r.cash.note], [3300000, 3300000 - 498876, 'Prize money']);
  // voltar a arrancar não repõe o valor inicial
  core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  assert.equal((await acc('GET', '/api/staff/acc')).cash.inCents, 3300000);
});

test('contas: os recibos de prize money ficam com a fotografia, também se já tinham entrado sem ela', async () => {
  const storage = fakeStorage();
  const sql = doSql(storage);
  let core = makeCore({ sql, staffCode: 'STAFF-CF' });
  // simula a versão anterior: o recibo já entrou, sem fotografia
  sql.run("INSERT INTO acc_items(date, amount_cents, category, note, pay, created_at) VALUES ('2026-11-17', 4770, 'Prémios', 'x', 'cash', 'x')");
  const id = sql.get('SELECT MAX(id) AS id FROM acc_items').id;
  sql.run("INSERT INTO settings(key, value) VALUES ('acc_seed_2026-11-17-prize-longueville', ?)", String(id));
  for (let i = 0; i < 2; i += 1) core = makeCore({ sql: doSql(storage), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const r = await core.handle(new Request('https://mlo.example/api/staff/acc', { headers: { Authorization: `Bearer ${st}`, 'X-Acc-Code': '1234' } })).then((x) => x.json());
  const pm = r.items.filter((x) => x.category === 'Prémios');
  assert.equal(pm.length, 21);
  assert.ok(pm.every((x) => x.hasFile && x.pay === 'cash'));
  assert.equal(pm.reduce((s, x) => s + x.amountCents, 0), 304671);
});

test('contas: as 6 faturas de viagens entram com o PDF, pagas por transferência', async () => {
  const core = makeCore({ sql: doSql(fakeStorage()), staffCode: 'STAFF-CF', seedTeam: true });
  const st = (await req(core, 'POST', '/api/staff/login', { code: 'STAFF-CF' })).token;
  const r = await core.handle(new Request('https://mlo.example/api/staff/acc', { headers: { Authorization: `Bearer ${st}`, 'X-Acc-Code': '1234' } })).then((x) => x.json());
  const v = r.items.filter((x) => x.category === 'Viagens');
  assert.equal(v.length, 6);
  assert.equal(v.reduce((s, x) => s + x.amountCents, 0), 183771);
  assert.ok(v.every((x) => x.hasFile && x.pay === 'transfer' && x.note.length <= 200));
});
