// Testes das regras e dos três casos pedidos: 60 min com duas parceiras diferentes,
// duas marcações ao mesmo tempo para o mesmo campo, dia de rascunho para publicado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../server/app.js';
import { setNowOverride } from '../server/time.js';

let app, base, staff;
const tok = {};
const ids = {};

async function call(method, path, body, token) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  return { ...j, dayStatus: j.status, status: r.status };
}

before(async () => {
  setNowOverride('2026-11-15T07:00');
  app = makeApp({ dbPath: ':memory:', staffCode: 'STAFF-TESTE' });
  await new Promise((res) => app.server.listen(0, res));
  base = `http://127.0.0.1:${app.server.address().port}`;
  staff = (await call('POST', '/api/staff/login', { code: 'staff-teste' })).token;
  assert.ok(staff, 'entrada do staff');
  const r = await call('POST', '/api/staff/players', { names: ['Ana Teste', 'Bea Teste', 'Carla Teste', 'Dina Teste', 'Eva Teste', 'Filipa Teste'] }, staff);
  assert.equal(r.status, 201);
  for (const p of r.players) {
    const k = p.name.split(' ')[0].toLowerCase();
    ids[k] = p.id;
    tok[k] = (await call('POST', '/api/login', { code: p.code.toLowerCase() })).token;
    assert.ok(tok[k], `entrada de ${p.name}`);
  }
  // Dia 15: campos 1–4 abertos das 08:00 às 12:00; campo 4 às 11:00 «Só 1.º treino»; campo 3 às 10:00 «Jogo»
  let s = await call('POST', '/api/staff/slots', { day: '2026-11-15', courts: [1, 2, 3, 4], from: 480, to: 720, type: 'open' }, staff);
  assert.equal(s.status, 200);
  s = await call('POST', '/api/staff/slots', { day: '2026-11-15', courts: [4], from: 660, to: 720, type: 'first' }, staff);
  s = await call('POST', '/api/staff/slots', { day: '2026-11-15', courts: [3], from: 600, to: 660, type: 'match' }, staff);
  assert.equal(s.status, 200);
});

after(() => app.server.close());

const book = (who, b) => call('POST', '/api/bookings', { day: '2026-11-15', ...b }, tok[who]);

test('código errado é recusado e o perfil aparece depois de entrar', async () => {
  assert.equal((await call('POST', '/api/login', { code: 'XXXXXX' })).error.code, 'bad_code');
  const me = await call('GET', '/api/me', null, tok.ana);
  assert.equal(me.role, 'player');
  assert.equal(me.player.name, 'Ana Teste');
  assert.equal((await call('GET', '/api/staff/overview', null, tok.ana)).error.code, 'not_allowed');
});

test('dia em rascunho não aparece; depois de «Colocar este dia online» aparece; «Retirar do ar» esconde', async () => {
  let r = await call('GET', '/api/day/2026-11-15', null, tok.ana);
  assert.equal(r.status, 404);
  assert.equal(r.error.code, 'day_not_published');
  assert.equal((await book('ana', { court: 1, start: 540, duration: 30, partners: [ids.bea] })).error.code, 'day_not_published');
  assert.deepEqual((await call('GET', '/api/me', null, tok.ana)).days, []);
  r = await call('POST', '/api/staff/day/2026-11-15/status', { status: 'published' }, staff);
  assert.equal(r.status, 200);
  assert.equal(r.dayStatus, 'published');
  r = await call('GET', '/api/day/2026-11-15', null, tok.ana);
  assert.equal(r.status, 200);
  assert.equal(r.cells.length, 32);
  assert.deepEqual((await call('GET', '/api/me', null, tok.ana)).days, ['2026-11-15']);
  // retirar e voltar a pôr
  await call('POST', '/api/staff/day/2026-11-15/status', { status: 'draft' }, staff);
  assert.equal((await call('GET', '/api/day/2026-11-15', null, tok.ana)).status, 404);
  await call('POST', '/api/staff/day/2026-11-15/status', { status: 'published' }, staff);
});

test('parceira obrigatória e não pode ser a própria', async () => {
  assert.equal((await book('ana', { court: 1, start: 540, duration: 30, partners: [] })).error.code, 'partner_required');
  assert.equal((await book('ana', { court: 1, start: 540, duration: 30, partners: [ids.ana] })).error.code, 'partner_self');
});

test('bloco de jogo, bloco fechado e bloco que já começou são recusados', async () => {
  assert.equal((await book('ana', { court: 3, start: 600, duration: 30, partners: [ids.bea] })).error.code, 'block_match');
  assert.equal((await book('ana', { court: 1, start: 780, duration: 30, partners: [ids.bea] })).error.code, 'block_closed');
  setNowOverride('2026-11-15T08:10');
  assert.equal((await book('ana', { court: 1, start: 480, duration: 30, partners: [ids.bea] })).error.code, 'block_started');
  setNowOverride('2026-11-15T07:00');
});

test('60 min com duas parceiras diferentes: os dois blocos ficam marcados e o tempo conta para todas', async () => {
  const r = await book('ana', { court: 1, start: 540, duration: 60, partners: [ids.bea, ids.carla] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.ids.length, 2);
  const ana = await call('GET', '/api/day/2026-11-15', null, tok.ana);
  assert.equal(ana.myMinutes, 60);
  const bea = await call('GET', '/api/day/2026-11-15', null, tok.bea);
  assert.equal(bea.myMinutes, 30);
  const carla = await call('GET', '/api/day/2026-11-15', null, tok.carla);
  assert.equal(carla.myMinutes, 30);
  const me = await call('GET', '/api/me', null, tok.ana);
  const d = me.bookings.find((x) => x.day === '2026-11-15');
  assert.equal(d.minutes, 60);
  assert.deepEqual(d.items.map((i) => [i.start, i.partner]), [[540, 'Bea Teste'], [570, 'Carla Teste']]);
  // Ana já tem 60 min por treinar: só pode marcar mais quando o treino terminar, às 10:00
  const r2 = await book('ana', { court: 2, start: 660, duration: 30, partners: [ids.dina] });
  assert.equal(r2.error.code, 'daily_limit');
  assert.equal(r2.error.params.end, '10:00');
  assert.equal(r2.error.params.max, 60);
});

test('60 min é confirmado em conjunto: se um bloco falha, nenhum fica marcado', async () => {
  // Bea já está às 09:00; uma reserva de 60 min às 08:30 com a Bea na 2.ª meia hora falha por sobreposição
  const r = await book('dina', { court: 2, start: 510, duration: 60, partners: [ids.eva, ids.bea] });
  assert.equal(r.error.code, 'player_overlap');
  assert.equal(r.error.params.name, 'Bea Teste');
  const dina = await call('GET', '/api/day/2026-11-15', null, tok.dina);
  assert.equal(dina.myMinutes, 0);
});

test('dia de 60 min: 30 + 30 em separado; com 60 marcados, só volta a marcar depois de treinar', async () => {
  // Bea tem 30 min às 09:00 (com a Ana): pode marcar mais 30 já, sem esperar
  let r = await book('bea', { court: 2, start: 660, duration: 30, partners: [ids.dina] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  // Agora tem 60 por treinar: mais nenhum, nem como parceira de outra jogadora
  r = await book('bea', { court: 2, start: 690, duration: 30, partners: [ids.eva] });
  assert.equal(r.error.code, 'daily_limit');
  assert.equal(r.error.params.end, '09:30');
  r = await book('eva', { court: 2, start: 690, duration: 30, partners: [ids.bea] });
  assert.equal(r.error.code, 'daily_limit');
  assert.equal(r.error.params.name, 'Bea Teste');
  // Às 09:35 o treino das 09:00 já acabou: tem 30 por treinar e pode marcar mais 30 (fica com 90 no dia)
  setNowOverride('2026-11-15T09:35');
  r = await book('bea', { court: 2, start: 600, duration: 30, partners: [ids.ana] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const v = await call('GET', '/api/day/2026-11-15', null, tok.bea);
  assert.equal(v.myMinutes, 60);
  assert.equal(v.myTotal, 90);
  assert.equal(v.maxMinutes, 60);
  setNowOverride('2026-11-15T07:00');
});

test('«Só 1.º treino»: recusa quem já tem treino nesse dia', async () => {
  // Carla já treinou às 09:30 (com a Ana); o campo 4 às 11:30 é «Só 1.º treino»
  setNowOverride('2026-11-15T10:05');
  let r = await book('eva', { court: 4, start: 690, duration: 30, partners: [ids.carla] });
  assert.equal(r.error.code, 'first_only');
  assert.equal(r.error.params.name, 'Carla Teste');
  r = await book('eva', { court: 4, start: 690, duration: 30, partners: [ids.filipa] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  setNowOverride('2026-11-15T07:00');
});

test('duas marcações ao mesmo tempo para o último lugar do mesmo campo: só uma entra', async () => {
  // Campo 1 às 08:00: ocupa um lugar primeiro (staff marca a dupla Eva + Filipa)
  let r = await call('POST', '/api/staff/bookings', { day: '2026-11-15', court: 1, start: 480, kind: 'pair', p1: ids.eva, p2: ids.filipa }, staff);
  assert.equal(r.status, 201);
  // Quatro jogadoras sem treinos: duas duplas tentam o lugar que falta ao mesmo tempo
  const np = await call('POST', '/api/staff/players', { names: ['Joana Teste', 'Kika Teste', 'Lara Teste', 'Maria Teste'] }, staff);
  const pj = (n) => np.players.find((p) => p.name === n);
  const tj = (await call('POST', '/api/login', { code: pj('Joana Teste').code })).token;
  const tl = (await call('POST', '/api/login', { code: pj('Lara Teste').code })).token;
  const [a, b] = await Promise.all([
    call('POST', '/api/bookings', { day: '2026-11-15', court: 1, start: 480, duration: 30, partners: [pj('Kika Teste').id] }, tj),
    call('POST', '/api/bookings', { day: '2026-11-15', court: 1, start: 480, duration: 30, partners: [pj('Maria Teste').id] }, tl),
  ]);
  const ok = [a, b].filter((x) => x.status === 201);
  const no = [a, b].filter((x) => x.status !== 201);
  assert.equal(ok.length, 1, 'exatamente uma reserva entra');
  assert.equal(no[0].error.code, 'block_full');
  const view = await call('GET', '/api/staff/day/2026-11-15', null, staff);
  assert.equal(view.bookings.filter((x) => x.court === 1 && x.start === 480).length, 2);
});

test('a mesma jogadora não fica em dois campos ao mesmo tempo, mesmo com pedidos simultâneos', async () => {
  // Dina já tem 30 min às 11:00 (com a Bea). Nova jogadora para testar do zero
  const r0 = await call('POST', '/api/staff/players', { names: ['Gina Teste', 'Helena Teste', 'Inês Teste'] }, staff);
  const g = r0.players.find((p) => p.name === 'Gina Teste');
  const h = r0.players.find((p) => p.name === 'Helena Teste');
  const i = r0.players.find((p) => p.name === 'Inês Teste');
  const tg = (await call('POST', '/api/login', { code: g.code })).token;
  const ti = (await call('POST', '/api/login', { code: i.code })).token;
  const [a, b] = await Promise.all([
    call('POST', '/api/bookings', { day: '2026-11-15', court: 2, start: 600, duration: 30, partners: [h.id] }, tg),
    call('POST', '/api/bookings', { day: '2026-11-15', court: 4, start: 600, duration: 30, partners: [h.id] }, ti),
  ]);
  const ok = [a, b].filter((x) => x.status === 201);
  assert.equal(ok.length, 1);
  assert.equal([a, b].find((x) => x.status !== 201).error.code, 'player_overlap');
});

test('staff: aquecimento com treinador, alterar e cancelar blocos; lista de códigos só para o staff', async () => {
  const f = ids.filipa;
  // Filipa já está no campo 1 às 08:00: aquecimento à mesma hora noutro campo é recusado
  let r = await call('POST', '/api/staff/bookings', { day: '2026-11-15', court: 2, start: 480, kind: 'warmup', p1: f, coach: 'Treinador X' }, staff);
  assert.equal(r.error.code, 'player_overlap');
  r = await call('POST', '/api/staff/bookings', { day: '2026-11-15', court: 2, start: 510, kind: 'warmup', p1: f, coach: 'Treinador X' }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const w = r.bookings.find((x) => x.kind === 'warmup');
  assert.equal(w.coach, 'Treinador X');
  r = await call('PATCH', `/api/staff/bookings/${w.id}`, { start: 540 }, staff);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.bookings.find((x) => x.id === w.id).start, 540);
  r = await call('DELETE', `/api/staff/bookings/${w.id}`, null, staff);
  assert.equal(r.bookings.find((x) => x.id === w.id), undefined);
  // As jogadoras nunca recebem códigos
  const dia = await call('GET', '/api/day/2026-11-15', null, tok.ana);
  assert.ok(dia.players.every((p) => !('code' in p)));
  assert.equal((await call('GET', '/api/staff/players', null, tok.ana)).error.code, 'not_allowed');
});

test('código novo ou jogadora desativada termina a sessão dessa jogadora', async () => {
  let r = await call('PATCH', `/api/staff/players/${ids.eva}`, { newCode: true }, staff);
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/me', null, tok.eva)).error.code, 'login_required');
});

test('dia de 30 min (escolhido pelo staff): 60 min é recusado; depois de treinar volta a marcar 30', async () => {
  let r = await call('POST', '/api/staff/day/2026-11-15/limit', { max: 30 }, staff);
  assert.equal(r.status, 200);
  assert.equal(r.maxMinutes, 30);
  assert.equal((await call('POST', '/api/staff/day/2026-11-15/limit', { max: 45 }, staff)).status, 400);
  const np = await call('POST', '/api/staff/players', { names: ['Olga Teste', 'Paula Teste'] }, staff);
  const o = np.players.find((p) => p.name === 'Olga Teste');
  const pa = np.players.find((p) => p.name === 'Paula Teste');
  const to = (await call('POST', '/api/login', { code: o.code })).token;
  const b30 = (body) => call('POST', '/api/bookings', { day: '2026-11-15', ...body }, to);
  r = await b30({ court: 3, start: 480, duration: 60, partners: [pa.id] });
  assert.equal(r.error.code, 'duration_over_day');
  r = await b30({ court: 3, start: 480, duration: 30, partners: [pa.id] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  r = await b30({ court: 3, start: 510, duration: 30, partners: [pa.id] });
  assert.equal(r.error.code, 'daily_limit');
  assert.equal(r.error.params.end, '08:30');
  // Às 08:35 já treinou: pode marcar outros 30
  setNowOverride('2026-11-15T08:35');
  r = await b30({ court: 3, start: 660, duration: 30, partners: [pa.id] });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  setNowOverride('2026-11-15T07:00');
  // O staff vê o máximo do dia na vista geral
  const ov = await call('GET', '/api/staff/overview', null, staff);
  assert.equal(ov.days.find((d) => d.day === '2026-11-15').maxMinutes, 30);
  await call('POST', '/api/staff/day/2026-11-15/limit', { max: 60 }, staff);
});

test('shuttle: o staff escreve os horários; as jogadoras só os veem', async () => {
  let r = await call('POST', '/api/staff/shuttle', { day: '2026-11-14', time: 450, origin: 'Hotel', dest: 'Quinta Magnólia' }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  r = await call('POST', '/api/staff/shuttle', { day: '2026-11-14', time: 1020, origin: 'Quinta Magnólia', dest: 'Hotel' }, staff);
  const id = r.trips.find((x) => x.time === 1020).id;
  assert.equal((await call('POST', '/api/staff/shuttle', { day: '2026-11-14', time: 453, origin: 'A', dest: 'B' }, staff)).error.code, 'time_invalid');
  assert.equal((await call('POST', '/api/staff/shuttle', { day: '2026-11-14', time: 460, origin: ' ', dest: 'B' }, staff)).error.code, 'shuttle_places');
  assert.equal((await call('POST', '/api/staff/shuttle', { day: '2026-12-01', time: 460, origin: 'A', dest: 'B' }, staff)).error.code, 'day_invalid');
  r = await call('PATCH', `/api/staff/shuttle/${id}`, { day: '2026-11-14', time: 1050, origin: 'Quinta Magnólia', dest: 'Hotel', note: 'Última do dia' }, staff);
  assert.equal(r.trips.find((x) => x.id === id).time, 1050);
  r = await call('POST', '/api/staff/shuttle/copy', { from: '2026-11-14', to: '2026-11-15' }, staff);
  assert.equal(r.trips.filter((x) => x.day === '2026-11-15').length, 2);
  r = await call('DELETE', `/api/staff/shuttle/${id}`, null, staff);
  assert.equal(r.trips.length, 3);
  r = await call('POST', '/api/staff/shuttle/info', { driver: 'Cindi Neves', phone: '+351 912 898 858', note: 'Ponto de encontro: receção do hotel' }, staff);
  assert.equal(r.info.note, 'Ponto de encontro: receção do hotel');
  // A jogadora só vê os dias que o staff colocou online
  assert.equal((await call('GET', '/api/shuttle', null, tok.ana)).trips.length, 0);
  for (const d of ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17']) {
    r = await call('POST', `/api/staff/shuttle/day/${d}/status`, { status: 'published' }, staff);
    assert.equal(r.shuttleDays.find((x) => x.day === d).status, 'published');
  }
  // A jogadora vê os horários e o contacto, mas não os altera
  const v = await call('GET', '/api/shuttle', null, tok.ana);
  assert.deepEqual(v.days, ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17']);
  assert.ok(!('shuttleDays' in v));
  assert.equal(v.status, 200);
  assert.deepEqual(v.trips.map((x) => [x.day, x.time]), [['2026-11-14', 450], ['2026-11-15', 450], ['2026-11-15', 1050]]);
  assert.equal(v.info.driver, 'Cindi Neves');
  assert.equal((await call('POST', '/api/staff/shuttle', { day: '2026-11-14', time: 500, origin: 'A', dest: 'B' }, tok.ana)).error.code, 'not_allowed');
  assert.equal((await call('GET', '/api/shuttle')).status, 401);
});

test('shuttle: 4 lugares por carro, +1 para o treinador, sem lugares a dobrar', async () => {
  let r = await call('POST', '/api/staff/shuttle', { day: '2026-11-16', time: 480, origin: 'Hotel', dest: 'Quinta Magnólia', seats: 4 }, staff);
  const ida = r.trips.find((x) => x.day === '2026-11-16' && x.origin === 'Hotel').id;
  r = await call('POST', '/api/staff/shuttle', { day: '2026-11-16', time: 480, origin: 'Quinta Magnólia', dest: 'Hotel' }, staff);
  const volta = r.trips.find((x) => x.day === '2026-11-16' && x.origin === 'Quinta Magnólia').id;
  assert.equal(r.trips.find((x) => x.id === volta).seats, 4, 'por omissão o carro leva 4');
  const seat = (who, trip, plus = false) => call('POST', '/api/shuttle/bookings', { trip, plus }, tok[who]);
  r = await seat('ana', ida, true);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const v = r.trips.find((x) => x.id === ida);
  assert.equal(v.used, 2);
  assert.equal(v.free, 2);
  assert.equal(v.mine.plus, true);
  assert.ok(!('passengers' in v), 'a jogadora não vê quem vai no carro');
  assert.equal((await seat('ana', ida)).error.code, 'shuttle_already');
  assert.equal((await seat('ana', volta)).error.code, 'shuttle_overlap');
  assert.equal((await seat('bea', ida)).status, 201);
  r = await seat('carla', ida, true);
  assert.equal(r.error.code, 'shuttle_full');
  assert.equal(r.error.params.free, 1);
  assert.equal((await seat('carla', ida)).status, 201);
  assert.equal((await seat('dina', ida)).error.code, 'shuttle_full');
  // O staff vê as passageiras
  let st = await call('GET', '/api/shuttle', null, staff);
  const pass = st.trips.find((x) => x.id === ida).passengers;
  assert.deepEqual(pass.map((q) => [q.player.name, q.plus]), [['Ana Teste', true], ['Bea Teste', false], ['Carla Teste', false]]);
  // A jogadora cancela o seu lugar; não pode cancelar o de outra
  const carlaId = pass.find((q) => q.player.name === 'Carla Teste').id;
  assert.equal((await call('DELETE', `/api/shuttle/bookings/${carlaId}`, null, tok.ana)).error.code, 'not_allowed');
  const beaView = await call('GET', '/api/shuttle', null, tok.bea);
  r = await call('DELETE', `/api/shuttle/bookings/${beaView.trips.find((x) => x.id === ida).mine.id}`, null, tok.bea);
  assert.equal(r.status, 200);
  assert.equal(r.trips.find((x) => x.id === ida).free, 1);
  assert.equal((await seat('dina', ida)).status, 201);
  // Depois de o shuttle sair, não se reserva
  setNowOverride('2026-11-16T08:05');
  assert.equal((await seat('filipa', volta)).error.code, 'shuttle_departed');
  setNowOverride('2026-11-15T07:00');
  // O staff junta uma jogadora com +1 e não pode pôr menos lugares do que os reservados
  r = await call('POST', '/api/shuttle/bookings', { trip: volta, player: ids.filipa, plus: true }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.trips.find((x) => x.id === volta).used, 2);
  r = await call('PATCH', `/api/staff/shuttle/${volta}`, { day: '2026-11-16', time: 480, origin: 'Quinta Magnólia', dest: 'Hotel', seats: 1 }, staff);
  assert.equal(r.error.code, 'shuttle_seats_below');
  // Apagar a viagem cancela os lugares
  r = await call('DELETE', `/api/staff/shuttle/${ida}`, null, staff);
  assert.equal(r.cancelledSeats, 3);
  assert.equal((await call('GET', '/api/shuttle', null, tok.ana)).trips.find((x) => x.id === ida), undefined);
});

test('shuttle: pedidos de viagem extra, aceites ou recusados pelo staff', async () => {
  const ask = (who, b) => call('POST', '/api/shuttle/requests', { day: '2026-11-17', time: 1200, origin: 'Quinta Magnólia', dest: 'Hotel', ...b }, tok[who]);
  // Não há viagens para fora das paragens do shuttle (ex.: aeroporto), nem para o mesmo sítio
  assert.equal((await ask('ana', { origin: 'Aeroporto' })).error.code, 'shuttle_stop_invalid');
  assert.equal((await ask('ana', { dest: 'Quinta Magnólia' })).error.code, 'shuttle_stop_invalid');
  let r = await ask('ana', { plus: true, note: 'ignorada' });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.requests.length, 1);
  assert.equal(r.requests[0].status, 'pending');
  assert.ok(!('player' in r.requests[0]), 'a jogadora só vê os seus pedidos');
  assert.equal(r.requests[0].note, '', 'as jogadoras já não escrevem notas nos pedidos');
  assert.equal((await ask('ana', { day: '2026-11-15', time: 300 })).error.code, 'shuttle_request_past');
  assert.equal((await ask('ana', { day: '2026-11-18' })).error.code, 'shuttle_day_offline');
  assert.equal((await ask('ana', { origin: '' })).error.code, 'shuttle_places');
  // limite de pedidos por responder
  await ask('bea', { time: 1205 }); await ask('bea', { time: 1210 }); await ask('bea', { time: 1215 });
  assert.equal((await ask('bea', { time: 1220 })).error.code, 'shuttle_request_limit');
  // a jogadora cancela um pedido seu; não pode aceitar pedidos
  let bv = await call('GET', '/api/shuttle', null, tok.bea);
  const b1 = bv.requests.find((x) => x.time === 1215).id;
  assert.equal((await call('POST', `/api/staff/shuttle/requests/${b1}/accept`, {}, tok.bea)).error.code, 'not_allowed');
  r = await call('DELETE', `/api/shuttle/requests/${b1}`, null, tok.bea);
  assert.equal(r.requests.length, 2);
  // o staff vê os pedidos com o nome da jogadora e a contagem na vista geral
  let st = await call('GET', '/api/shuttle', null, staff);
  const pendentes = st.requests.filter((x) => x.status === 'pending');
  assert.equal(pendentes.length, 3);
  assert.equal((await call('GET', '/api/staff/overview', null, staff)).shuttlePending, 3);
  const anaReq = pendentes.find((x) => x.player.name === 'Ana Teste');
  // aceitar às 20:05 com 6 lugares: cria a viagem e marca o lugar da Ana (+1)
  r = await call('POST', `/api/staff/shuttle/requests/${anaReq.id}/accept`, { time: 1205, seats: 6, reply: 'Espera na saída das chegadas' }, staff);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const trip = r.trips.find((x) => x.day === '2026-11-17' && x.time === 1205 && x.origin === 'Quinta Magnólia');
  assert.equal(trip.seats, 6);
  assert.equal(trip.used, 2);
  const av = await call('GET', '/api/shuttle', null, tok.ana);
  const mineReq = av.requests.find((x) => x.id === anaReq.id);
  assert.equal(mineReq.status, 'accepted');
  assert.equal(mineReq.reply, 'Espera na saída das chegadas');
  assert.equal(av.trips.find((x) => x.id === trip.id).mine.plus, true);
  // um segundo pedido aceite para a mesma hora e percurso entra na mesma viagem
  const beaReq = (await call('GET', '/api/shuttle', null, staff)).requests.find((x) => x.status === 'pending' && x.time === 1205);
  r = await call('POST', `/api/staff/shuttle/requests/${beaReq.id}/accept`, {}, staff);
  assert.equal(r.trips.find((x) => x.id === trip.id).used, 3);
  // recusar
  const last = r.requests.find((x) => x.status === 'pending');
  r = await call('POST', `/api/staff/shuttle/requests/${last.id}/decline`, { reply: 'Sem carro a essa hora' }, staff);
  assert.equal(r.requests.find((x) => x.id === last.id).status, 'declined');
  assert.equal((await call('POST', `/api/staff/shuttle/requests/${last.id}/accept`, {}, staff)).error.code, 'not_found');
  assert.equal((await call('GET', '/api/staff/overview', null, staff)).shuttlePending, 0);
});

test('a jogadora cancela o seu treino antes de começar (os 60 min saem juntos)', async () => {
  const np = await call('POST', '/api/staff/players', { names: ['Sara Teste', 'Tânia Teste'] }, staff);
  const sa = np.players.find((p) => p.name === 'Sara Teste');
  const ta = np.players.find((p) => p.name === 'Tânia Teste');
  const ts = (await call('POST', '/api/login', { code: sa.code })).token;
  const tt = (await call('POST', '/api/login', { code: ta.code })).token;
  let r = await call('POST', '/api/bookings', { day: '2026-11-15', court: 3, start: 540, duration: 60, partners: [ta.id] }, ts);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const me = await call('GET', '/api/me', null, ts);
  const item = me.bookings.find((d) => d.day === '2026-11-15').items[0];
  assert.equal(item.canCancel, true);
  // quem não está no treino não cancela
  assert.equal((await call('DELETE', `/api/bookings/${item.id}`, null, tok.ana)).error.code, 'not_allowed');
  // a parceira cancela: saem as duas meias horas e os minutos ficam livres
  r = await call('DELETE', `/api/bookings/${item.id}`, null, tt);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.cancelled, 2);
  assert.equal((await call('GET', '/api/day/2026-11-15', null, ts)).myMinutes, 0);
  assert.equal((await call('DELETE', `/api/bookings/${item.id}`, null, ts)).error.code, 'booking_not_found');
  // pode voltar a marcar outro treino
  r = await call('POST', '/api/bookings', { day: '2026-11-15', court: 3, start: 540, duration: 30, partners: [ta.id] }, ts);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const id2 = r.ids[0];
  // depois de começar já não se cancela
  setNowOverride('2026-11-15T09:05');
  assert.equal((await call('DELETE', `/api/bookings/${id2}`, null, ts)).error.code, 'block_started');
  setNowOverride('2026-11-15T07:00');
  // o que a organização marcou também pode ser cancelado pela jogadora (para trocar de horário)
  r = await call('POST', '/api/staff/bookings', { day: '2026-11-15', court: 3, start: 510, kind: 'pair', p1: sa.id, p2: ta.id }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const st = r.bookings.find((x) => x.court === 3 && x.start === 510 && x.p1.id === sa.id);
  r = await call('DELETE', `/api/bookings/${st.id}`, null, ts);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.cancelled, 1);
});

test('aquecimento sem nome do treinador; limite por dia de 90 e 120 minutos', async () => {
  const pl = (await call('POST', '/api/staff/players', { names: ['Aquece Sem Nome', 'Par Um', 'Par Dois', 'Par Três', 'Par Quatro'] }, staff)).players;
  await call('POST', '/api/staff/slots', { day: '2026-11-22', courts: [1, 2, 3, 4], from: 600, to: 840, type: 'open' }, staff);
  let r = await call('POST', '/api/staff/bookings', { day: '2026-11-22', court: 1, start: 600, kind: 'warmup', p1: pl[0].id }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  for (const max of [90, 120]) assert.equal((await call('POST', '/api/staff/day/2026-11-22/limit', { max }, staff)).status, 200);
  assert.equal((await call('POST', '/api/staff/day/2026-11-22/limit', { max: 45 }, staff)).status, 400);
  await call('POST', '/api/staff/day/2026-11-22/status', { status: 'published' }, staff);
  const tk = (await call('POST', '/api/login', { code: pl[1].code })).token;
  // com 120 min: dois treinos de 60 cabem, o terceiro bloco já não
  assert.equal((await call('POST', '/api/bookings', { day: '2026-11-22', court: 2, start: 600, duration: 60, partners: [pl[2].id] }, tk)).status, 201);
  assert.equal((await call('POST', '/api/bookings', { day: '2026-11-22', court: 2, start: 660, duration: 60, partners: [pl[3].id] }, tk)).status, 201);
  r = await call('POST', '/api/bookings', { day: '2026-11-22', court: 2, start: 720, duration: 30, partners: [pl[4].id] }, tk);
  assert.equal(r.error.code, 'daily_limit');
});

test('o staff marca 30, 60, 90 ou 120 min de uma vez: blocos seguidos, ou entram todos ou nenhum', async () => {
  const pl = (await call('POST', '/api/staff/players', { names: ['Longa Um', 'Longa Dois', 'Longa Três'] }, staff)).players;
  await call('POST', '/api/staff/slots', { day: '2026-11-21', courts: [1, 2], from: 540, to: 780, type: 'open' }, staff);
  let r = await call('POST', '/api/staff/bookings', { day: '2026-11-21', court: 1, start: 540, duration: 120, kind: 'warmup', p1: pl[0].id }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const mine = r.bookings.filter((b) => b.p1.id === pl[0].id);
  assert.deepEqual(mine.map((b) => b.start), [540, 570, 600, 630]);
  assert.equal(new Set(mine.map((b) => b.grp)).size <= 1, true);
  // 90 min a começar às 10:30 no outro campo bate com o treino dela das 10:30 → não entra nenhum bloco
  r = await call('POST', '/api/staff/bookings', { day: '2026-11-21', court: 2, start: 630, duration: 90, kind: 'warmup', p1: pl[0].id }, staff);
  assert.equal(r.error.code, 'player_overlap');
  r = await call('POST', '/api/staff/bookings', { day: '2026-11-21', court: 2, start: 660, duration: 90, kind: 'pair', p1: pl[1].id, p2: pl[2].id }, staff);
  assert.equal(r.status, 201);
  assert.equal(r.bookings.filter((b) => b.court === 2).length, 3);
  r = await call('POST', '/api/staff/bookings', { day: '2026-11-21', court: 2, start: 540, duration: 45, kind: 'warmup', p1: pl[1].id }, staff);
  assert.equal(r.error.code, 'duration_invalid');
});

test('a jogadora marca 90 ou 120 min de uma vez quando o dia o permite', async () => {
  setNowOverride('2026-11-15T07:00');
  const pl = (await call('POST', '/api/staff/players', { names: ['Noventa Um', 'Noventa Dois', 'Noventa Três'] }, staff)).players;
  await call('POST', '/api/staff/slots', { day: '2026-11-20', courts: [1, 2], from: 540, to: 840, type: 'open' }, staff);
  await call('POST', '/api/staff/day/2026-11-20/status', { status: 'published' }, staff);
  const tk = (await call('POST', '/api/login', { code: pl[0].code })).token;
  let r = await call('POST', '/api/bookings', { day: '2026-11-20', court: 1, start: 540, duration: 90, partners: [pl[1].id] }, tk);
  assert.equal(r.error.code, 'duration_over_day', 'com o máximo de 60 min, 90 não entra');
  await call('POST', '/api/staff/day/2026-11-20/limit', { max: 120 }, staff);
  r = await call('POST', '/api/bookings', { day: '2026-11-20', court: 1, start: 540, duration: 120, partners: [pl[1].id, pl[2].id] }, tk);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const day = (await call('GET', '/api/staff/day/2026-11-20', null, staff)).bookings.filter((b) => b.p1.id === pl[0].id);
  assert.deepEqual(day.map((b) => [b.start, b.p2.id]), [[540, pl[1].id], [570, pl[2].id], [600, pl[2].id], [630, pl[2].id]], '1.ª meia hora com uma parceira, as seguintes com a outra');
  r = await call('POST', '/api/bookings', { day: '2026-11-20', court: 2, start: 720, duration: 30, partners: [pl[1].id] }, tk);
  assert.equal(r.error.code, 'daily_limit', 'já tem os 120 min do dia');
});

test('aviso para as jogadoras: a organização escreve, a jogadora vê; vazio tira o aviso', async () => {
  const pl = (await call('POST', '/api/staff/players', { names: ['Aviso Jogadora'] }, staff)).players[0];
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  assert.deepEqual((await call('GET', '/api/me', null, tk)).notice, { pt: '', en: '' });
  let r = await call('POST', '/api/staff/notice', { pt: ' Campos às 18:00 ', en: 'Courts at 18:00' }, staff);
  assert.deepEqual([r.status, r.pt, r.en], [200, 'Campos às 18:00', 'Courts at 18:00']);
  assert.equal((await call('GET', '/api/me', null, tk)).notice.en, 'Courts at 18:00');
  assert.equal((await call('POST', '/api/staff/notice', { pt: 'x' }, tk)).status, 403);
  await call('POST', '/api/staff/notice', { pt: '', en: '' }, staff);
  assert.deepEqual((await call('GET', '/api/me', null, tk)).notice, { pt: '', en: '' });
});

test('avisos por cor: o diretor de prova muda o vermelho, o azul e o amarelo no painel, ou tira-os', async () => {
  const pl = (await call('POST', '/api/staff/players', { names: ['Avisos Cor'] }, staff)).players[0];
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  // sem mexer, ficam os textos de sempre
  let me = await call('GET', '/api/me', null, tk);
  assert.match(me.notices.red.pt, /^Os campos de treino do dia seguinte/);
  assert.equal(me.notices.blue.en, 'The Welcome Desk opens every day at 08:45.');
  let r = await call('POST', '/api/staff/notices', { kind: 'blue', pt: ' O Welcome Desk abre às 09:00. ', en: 'The Welcome Desk opens at 09:00.' }, staff);
  assert.deepEqual([r.status, r.blue.pt, r.red.pt.slice(0, 10)], [200, 'O Welcome Desk abre às 09:00.', 'Os campos ']);
  await call('POST', '/api/staff/notices', { kind: 'red', pt: '', en: '' }, staff);
  r = await call('POST', '/api/staff/notices', { kind: 'yellow', pt: 'Linha 1\nLinha 2', en: 'Line 1' }, staff);
  assert.equal(r.yellow.pt, 'Linha 1\nLinha 2');
  me = await call('GET', '/api/me', null, tk);
  assert.deepEqual([me.notices.red, me.notices.blue.en, me.notice.en], [{ pt: '', en: '' }, 'The Welcome Desk opens at 09:00.', 'Line 1']);
  assert.equal((await call('POST', '/api/staff/notices', { kind: 'green', pt: 'x' }, staff)).error.code, 'not_found');
  assert.equal((await call('POST', '/api/staff/notices', { kind: 'red', pt: 'x' }, tk)).status, 403);
  assert.equal((await call('GET', '/api/staff/notices', null, staff)).red.pt, '', 'tirado continua tirado');
});

test('jogadora marca treino com o treinador: sem parceira, conta para o máximo, as outras veem o nome e ela pode cancelar', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Coach Ana', 'Coach Bia', 'Coach Cris'] }, staff)).players;
  const pl = ['Coach Ana', 'Coach Bia', 'Coach Cris'].map((n) => all.find((x) => x.name === n));
  await call('POST', '/api/staff/slots', { day: '2026-11-19', courts: [1, 2], from: 600, to: 780, type: 'open' }, staff);
  await call('POST', '/api/staff/day/2026-11-19/limit', { max: 60 }, staff);
  await call('POST', '/api/staff/day/2026-11-19/status', { status: 'published' }, staff);
  const ta = (await call('POST', '/api/login', { code: pl[0].code })).token;
  const tb = (await call('POST', '/api/login', { code: pl[1].code })).token;
  let r = await call('POST', '/api/bookings', { day: '2026-11-19', court: 1, start: 600, duration: 60, partners: [], withCoach: true, coach: ' Rui ' }, ta);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const mine = r.bookings.find((d) => d.day === '2026-11-19');
  assert.equal(mine.minutes, 60);
  assert.equal(mine.items[0].kind, 'warmup');
  assert.equal(mine.items[0].coach, 'Rui');
  assert.equal(mine.items[0].canCancel, true);
  // conta para o máximo do dia
  r = await call('POST', '/api/bookings', { day: '2026-11-19', court: 2, start: 690, duration: 30, partners: [], withCoach: true }, ta);
  assert.equal(r.error.code, 'daily_limit');
  // as outras veem quem está com treinador e podem marcar o outro lugar
  const v = await call('GET', '/api/day/2026-11-19', null, tb);
  const cell = v.cells.find((x) => x.court === 1 && x.start === 600);
  assert.deepEqual(cell.coached, ['Coach Ana']);
  assert.equal(cell.used, 1);
  r = await call('POST', '/api/bookings', { day: '2026-11-19', court: 1, start: 600, duration: 30, partners: [pl[2].id] }, tb);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  // sem treinador continua a ser obrigatória a parceira
  assert.equal((await call('POST', '/api/bookings', { day: '2026-11-19', court: 2, start: 720, duration: 30, partners: [] }, tb)).error.code, 'partner_required');
  r = await call('DELETE', `/api/bookings/${mine.items[0].id}`, null, ta);
  assert.equal(r.cancelled, 2);
});

test('regras do torneio: sem «depois de treinar, pode marcar mais» o máximo vale para o dia todo; sem «treino com treinador» só jogador/a com jogador/a', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Regra Um', 'Regra Dois'] }, staff)).players;
  const [a, b] = ['Regra Um', 'Regra Dois'].map((n) => all.find((x) => x.name === n));
  const D = '2026-11-13';
  await call('POST', '/api/staff/slots', { day: D, courts: [3, 4], from: 840, to: 1080, type: 'open' }, staff);
  await call('POST', `/api/staff/day/${D}/limit`, { max: 60 }, staff);
  await call('POST', `/api/staff/day/${D}/status`, { status: 'published' }, staff);
  const ta = (await call('POST', '/api/login', { code: a.code })).token;
  // por omissão, as duas regras estão ligadas
  let v = await call('GET', `/api/day/${D}`, null, ta);
  assert.deepEqual(v.rules, { reset: true, coach: true, lfp: false });
  let r = await call('POST', `/api/staff/day/${D}/rules`, { reset: false, coach: false }, staff);
  assert.equal(r.status, 200);
  assert.deepEqual(r.rules, { reset: false, coach: false, lfp: false });
  assert.equal((await call('POST', `/api/staff/day/${D}/rules`, {}, staff)).status, 400);
  setNowOverride('2026-11-13T12:00');
  r = await call('POST', '/api/bookings', { day: D, court: 3, start: 840, duration: 60, partners: [b.id] }, ta);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  // Às 15:05 já treinou os 60 min: com a regra desligada, não marca mais neste dia
  setNowOverride('2026-11-13T15:05');
  r = await call('POST', '/api/bookings', { day: D, court: 4, start: 960, duration: 30, partners: [b.id] }, ta);
  assert.equal(r.error.code, 'daily_limit_day');
  assert.equal(r.error.params.minutes, 60);
  v = await call('GET', `/api/day/${D}`, null, ta);
  assert.equal(v.myMinutes, 60);
  assert.equal(v.players.find((p) => p.id === b.id).minutes, 60);
  // o staff pode marcar na mesma, com aviso
  r = await call('POST', '/api/staff/bookings', { day: D, court: 4, start: 1020, kind: 'pair', p1: a.id, p2: b.id }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.warnings[0].code, 'warn_limit_day');
  const sb = r.bookings.find((x) => x.court === 4 && x.start === 1020);
  assert.equal((await call('DELETE', `/api/staff/bookings/${sb.id}`, null, staff)).status, 200);
  // com a regra ligada outra vez, já pode marcar mais
  await call('POST', `/api/staff/day/${D}/rules`, { reset: true }, staff);
  r = await call('POST', '/api/bookings', { day: D, court: 4, start: 960, duration: 30, partners: [b.id] }, ta);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  // sem treinador: «Com treinador» é recusado; ligado outra vez, passa
  r = await call('POST', '/api/bookings', { day: D, court: 3, start: 990, duration: 30, partners: [], withCoach: true }, ta);
  assert.equal(r.error.code, 'coach_off');
  await call('POST', `/api/staff/day/${D}/rules`, { coach: true }, staff);
  r = await call('POST', '/api/bookings', { day: D, court: 3, start: 990, duration: 30, partners: [], withCoach: true }, ta);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  setNowOverride('2026-11-15T07:00');
});

test('procuro parceiro/a: só com a regra ligada; lista, match, o pedido sai da lista e abre-se o chat só entre os dois', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Par Um', 'Par Dois', 'Par Três'] }, staff)).players;
  const [a, b, c] = ['Par Um', 'Par Dois', 'Par Três'].map((n) => all.find((x) => x.name === n));
  const tk = {};
  for (const [k, p] of [['a', a], ['b', b], ['c', c]]) tk[k] = (await call('POST', '/api/login', { code: p.code })).token;
  // desligado por omissão
  assert.equal((await call('GET', '/api/me', null, tk.a)).lfp, null);
  assert.equal((await call('POST', '/api/lfp', {}, tk.a)).error.code, 'lfp_off');
  assert.equal((await call('POST', '/api/staff/day/2026-11-13/rules', { lfp: true }, staff)).rules.lfp, true);
  let r = await call('POST', '/api/lfp', {}, tk.a);
  assert.ok(r.mine);
  const reqId = r.mine.id;
  await call('POST', '/api/lfp', {}, tk.a); // carregar outra vez não repete
  const vb = await call('GET', '/api/lfp', null, tk.b);
  assert.deepEqual(vb.open.map((x) => x.name), ['Par Um']);
  assert.equal((await call('GET', '/api/me', null, tk.b)).lfp.open, 1);
  assert.equal((await call('POST', `/api/lfp/${reqId}/accept`, {}, tk.a)).error.code, 'lfp_self');
  r = await call('POST', `/api/lfp/${reqId}/accept`, {}, tk.b);
  assert.ok(r.chat);
  const chatId = r.chat;
  // match: o pedido desaparece para todos/as
  assert.equal((await call('GET', '/api/lfp', null, tk.c)).open.length, 0);
  assert.equal((await call('POST', `/api/lfp/${reqId}/accept`, {}, tk.c)).error.code, 'lfp_gone');
  // chat só entre os dois
  r = await call('POST', `/api/lfp/chats/${chatId}`, { text: '  Olá! 10h no campo 2?  ' }, tk.b);
  assert.equal(r.messages[0].text, 'Olá! 10h no campo 2?');
  assert.equal(r.messages[0].mine, true);
  assert.equal((await call('GET', '/api/me', null, tk.a)).lfp.unread, 1);
  r = await call('GET', `/api/lfp/chats/${chatId}`, null, tk.a);
  assert.equal(r.with.name, 'Par Dois');
  assert.equal(r.messages[0].mine, false);
  assert.equal((await call('GET', '/api/me', null, tk.a)).lfp.unread, 0);
  assert.equal((await call('GET', '/api/lfp', null, tk.a)).chats[0].with.name, 'Par Dois');
  assert.equal((await call('GET', `/api/lfp/chats/${chatId}`, null, tk.c)).error.code, 'lfp_chat_not_found');
  assert.equal((await call('POST', `/api/lfp/chats/${chatId}`, { text: '   ' }, tk.a)).error.code, 'lfp_text_required');
  // «Já não procuro»
  await call('POST', '/api/lfp', {}, tk.c);
  assert.equal((await call('GET', '/api/lfp', null, tk.a)).open.length, 1);
  await call('DELETE', '/api/lfp', null, tk.c);
  assert.equal((await call('GET', '/api/lfp', null, tk.a)).open.length, 0);
  await call('POST', '/api/staff/day/2026-11-13/rules', { lfp: false }, staff);
  assert.equal((await call('GET', '/api/lfp', null, tk.a)).error.code, 'lfp_off');
});

test('shuttle: dia online sem horários (só para pedidos): os/as jogadores/as veem o dia e as paragens e podem pedir', async () => {
  const pl = (await call('POST', '/api/staff/players', { names: ['Livre Um'] }, staff)).players[0];
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  // as paragens vêm dos horários de outro dia (o 10, em rascunho)
  await call('POST', '/api/staff/shuttle', { day: '2026-11-10', time: 600, origin: 'Hotel Livre', dest: 'Clube Livre', seats: 4 }, staff);
  assert.equal((await call('POST', '/api/staff/shuttle/day/2026-11-23/status', { status: 'published' }, staff)).status, 200);
  const v = await call('GET', '/api/shuttle', null, tk);
  assert.ok(v.days.includes('2026-11-23'));
  assert.ok(!v.trips.some((x) => x.day === '2026-11-23'));
  assert.ok(v.stops.includes('Hotel Livre') && v.stops.includes('Clube Livre'));
  const r = await call('POST', '/api/shuttle/requests', { day: '2026-11-23', time: 615, origin: 'Hotel Livre', dest: 'Clube Livre' }, tk);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.requests.find((x) => x.day === '2026-11-23').status, 'pending');
  await call('POST', '/api/staff/shuttle/day/2026-11-23/status', { status: 'draft' }, staff);
});

test('shuttle: pedido para uma hora com viagem programada dá logo lugar nessa viagem; se estiver cheia, é recusado', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Pede Um', 'Pede Dois', 'Pede Três'] }, staff)).players;
  const [a, b, c] = ['Pede Um', 'Pede Dois', 'Pede Três'].map((n) => all.find((x) => x.name === n));
  await call('POST', '/api/staff/shuttle', { day: '2026-11-24', time: 600, origin: 'Dorisol', dest: 'Quinta Magnólia', seats: 3 }, staff);
  await call('POST', '/api/staff/shuttle/day/2026-11-24/status', { status: 'published' }, staff);
  const tk = async (p) => (await call('POST', '/api/login', { code: p.code })).token;
  const body = { day: '2026-11-24', time: 600, origin: 'Dorisol', dest: 'Quinta Magnólia', plus: true };
  let r = await call('POST', '/api/shuttle/requests', body, await tk(a));
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal(r.joined, true);
  assert.equal(r.requests.length, 0);
  assert.deepEqual(r.trips.find((x) => x.day === '2026-11-24' && x.time === 600).mine, { id: r.trips.find((x) => x.day === '2026-11-24' && x.time === 600).mine.id, plus: true });
  // só resta 1 lugar e ela pede 2: não há carro extra à mesma hora, por isso não fica pedido nenhum
  r = await call('POST', '/api/shuttle/requests', body, await tk(b));
  assert.equal(r.error.code, 'shuttle_request_full');
  assert.equal((await call('GET', '/api/shuttle', null, await tk(b))).requests.length, 0);
  // quem já tem lugar não fica com pedido a dobrar
  r = await call('POST', '/api/shuttle/requests', body, await tk(a));
  assert.ok(r.error);
  r = await call('POST', '/api/shuttle/requests', { ...body, plus: false }, await tk(c));
  assert.equal(r.joined, true);
});

test('shuttle: duas viagens no mesmo dia e sentido, sem regresso pelo meio, geram alerta para a jogadora e para a organização', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Dobra Um', 'Dobra Dois'] }, staff)).players;
  const [a, b] = ['Dobra Um', 'Dobra Dois'].map((n) => all.find((x) => x.name === n));
  const mk = async (time, origin, dest) => { const v = await call('POST', '/api/staff/shuttle', { day: '2026-11-23', time, origin, dest, seats: 4 }, staff); return v.trips.find((x) => x.day === '2026-11-23' && x.time === time && x.origin === origin).id; };
  const t920 = await mk(560, 'Dorisol', 'Quinta Magnólia');
  const t1000 = await mk(600, 'Dorisol', 'Quinta Magnólia');
  const t1300 = await mk(780, 'Quinta Magnólia', 'Dorisol');
  const t1500 = await mk(900, 'Dorisol', 'Quinta Magnólia');
  await call('POST', '/api/staff/shuttle/day/2026-11-23/status', { status: 'published' }, staff);
  const ta = (await call('POST', '/api/login', { code: a.code })).token;
  const tb = (await call('POST', '/api/login', { code: b.code })).token;
  let r = await call('POST', '/api/shuttle/bookings', { trip: t920 }, ta);
  assert.deepEqual(r.clashes, []);
  r = await call('POST', '/api/shuttle/bookings', { trip: t1000 }, ta);
  assert.deepEqual(r.clashes.map((c) => [c.day, c.times, c.origin, c.dest]), [['2026-11-23', [560, 600], 'Dorisol', 'Quinta Magnólia']]);
  // ida, regresso e nova ida: faz sentido, não há alerta
  for (const trip of [t920, t1300, t1500]) await call('POST', '/api/shuttle/bookings', { trip }, tb);
  assert.deepEqual((await call('GET', '/api/shuttle', null, tb)).clashes, []);
  const st = await call('GET', '/api/shuttle', null, staff);
  assert.deepEqual(st.clashes.filter((c) => c.day === '2026-11-23').map((c) => [c.player.name, c.times]), [['Dobra Um', [560, 600]]]);
  // ao cancelar uma, o alerta desaparece
  r = await call('DELETE', `/api/shuttle/bookings/${r.trips.find((x) => x.id === t1000).mine.id}`, null, ta);
  assert.deepEqual(r.clashes, []);
});

test('jogadoras: a organização vê quem já entrou e a quem copiou o convite', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Entrou Sim', 'Entrou Não'] }, staff)).players;
  const [a, b] = ['Entrou Sim', 'Entrou Não'].map((n) => all.find((x) => x.name === n));
  assert.deepEqual([a.firstLogin, a.invitedAt, b.firstLogin], [null, null, null]);
  await call('POST', '/api/login', { code: a.code });
  let v = await call('POST', `/api/staff/players/${b.id}/invited`, {}, staff);
  const A = v.players.find((x) => x.id === a.id); const B = v.players.find((x) => x.id === b.id);
  assert.ok(A.firstLogin && !A.invitedAt);
  assert.ok(!B.firstLogin && B.invitedAt);
  assert.equal((await call('POST', '/api/staff/players/999999/invited', {}, staff)).error.code, 'player_not_found');
});

test('shuttle: a jogadora cancela um pedido por responder e também a viagem de um pedido já aceite', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Engana Pedido'] }, staff)).players;
  const p = all.find((x) => x.name === 'Engana Pedido');
  await call('POST', '/api/staff/shuttle', { day: '2026-11-22', time: 480, origin: 'Dorisol', dest: 'Quinta Magnólia', seats: 4 }, staff);
  await call('POST', '/api/staff/shuttle/day/2026-11-22/status', { status: 'published' }, staff);
  const tk = (await call('POST', '/api/login', { code: p.code })).token;
  const ask = (time) => call('POST', '/api/shuttle/requests', { day: '2026-11-22', time, origin: 'Quinta Magnólia', dest: 'Dorisol' }, tk);
  let r = await ask(900);
  const r1 = r.requests.find((x) => x.time === 900);
  r = await call('DELETE', `/api/shuttle/requests/${r1.id}`, null, tk);
  assert.ok(!r.requests.some((x) => x.id === r1.id && x.status !== 'cancelled'), 'o pedido cancelado deixa de estar ativo');
  r = await ask(930);
  const r2 = r.requests.find((x) => x.time === 930);
  await call('POST', `/api/staff/shuttle/requests/${r2.id}/accept`, {}, staff);
  r = await call('GET', '/api/shuttle', null, tk);
  const trip = r.trips.find((x) => x.id === r.requests.find((x2) => x2.id === r2.id).tripId);
  assert.ok(trip.mine);
  r = await call('DELETE', `/api/shuttle/bookings/${trip.mine.id}`, null, tk);
  assert.ok(!r.requests.some((x) => x.id === r2.id && x.status !== 'cancelled'), 'o pedido aceite fica cancelado com a viagem');
  assert.equal(r.trips.find((x) => x.id === trip.id).mine, null);
});

test('entrada: o mesmo código errado repetido não bloqueia quem partilha o Wi-Fi; só muitos códigos errados diferentes', async () => {
  const all = (await call('POST', '/api/staff/players', { names: ['Entra Sempre'] }, staff)).players;
  const p = all.find((x) => x.name === 'Entra Sempre');
  for (let i = 0; i < 60; i += 1) assert.equal((await call('POST', '/api/login', { code: 'ERRADO' })).status, 401);
  for (let i = 0; i < 30; i += 1) await call('GET', '/api/team', null, null, { 'X-Team-Code': 'ANTIGO1' });
  for (let i = 0; i < 30; i += 1) await call('GET', '/api/team', null, null, {});
  assert.equal((await call('POST', '/api/login', { code: p.code })).status, 200, 'uma jogadora com o código certo entra');
  for (let i = 0; i < 45; i += 1) await call('POST', '/api/login', { code: `CHUTE${i}` });
  assert.equal((await call('POST', '/api/login', { code: p.code })).error.code, 'too_many_attempts', 'adivinhar muitos códigos diferentes continua a bloquear');
});
