// Equipa do torneio: pessoas, turnos, cópia de dias, caixa do welcome desk e o que a equipa pode ver.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../server/app.js';
import { parseAvail } from '../server/team.js';
import { setNowOverride } from '../server/time.js';

let app, base, staff, code;
async function call(method, path, body, token, extra = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

before(async () => {
  app = makeApp({ dbPath: ':memory:', staffCode: 'STAFF-TESTE' });
  await new Promise((res) => app.server.listen(0, res));
  base = `http://127.0.0.1:${app.server.address().port}`;
  staff = (await call('POST', '/api/staff/login', { code: 'STAFF-TESTE' })).token;
});
after(() => app.server.close());

test('pessoas: importar lista, sem repetir nomes', async () => {
  let r = await call('POST', '/api/staff/team/people', { people: [
    { name: 'Ana Welcome', area: 'welcome', phone: '912 000 001' }, { name: 'Rui Welcome', area: 'welcome' },
    { name: 'Zé Linha', area: 'line' }, { name: 'Tita Bolas', area: 'ball' },
  ] }, staff);
  assert.equal(r.status, 201);
  assert.equal(r.added, 4);
  code = r.code;
  assert.match(code, /^[A-Z2-9]{6}$/);
  r = await call('POST', '/api/staff/team/people', { people: [{ name: 'ana welcome', area: 'line' }, { name: 'Nova Fora', area: 'outside' }] }, staff);
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  r = await call('POST', '/api/staff/team/people', { people: [{ name: 'Sem Área', area: 'xpto' }] }, staff);
  assert.equal(r.status, 400);
});

test('turnos: criar, validar horas, alterar, anular e copiar para outro dia', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const id = Object.fromEntries(v.people.map((p) => [p.name.split(' ')[0], p.id]));
  let r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'welcome', personId: id.Ana, start: 480, end: 720, note: 'Entrada' }, staff);
  assert.equal(r.status, 201);
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'line', personId: id.Ana, start: 780, end: 900 }, staff);
  assert.equal(r.error.code, 'team_court_required', 'juízes de linha e apanha-bolas levam campo');
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'line', personId: id.Ana, start: 780, end: 900, court: 2 }, staff);
  assert.equal(r.status, 201, 'o staff roda: a mesma pessoa noutra área');
  assert.equal(r.shifts.find((x) => x.area === 'line').court, 2);
  assert.equal(r.shifts.find((x) => x.area === 'welcome').court, null);
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'welcome', personId: id.Rui, start: 720, end: 700 }, staff);
  assert.equal(r.error.code, 'team_time_invalid');
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-12-01', area: 'welcome', personId: id.Rui, start: 480, end: 720 }, staff);
  assert.equal(r.error.code, 'day_invalid');
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14', area: 'welcome', personId: 9999, start: 480, end: 720 }, staff);
  assert.equal(r.error.code, 'team_person_not_found');
  const v2 = await call('GET', '/api/staff/team', null, staff);
  const first = v2.shifts[0];
  r = await call('PATCH', `/api/staff/team/shifts/${first.id}`, { end: 750 }, staff);
  assert.equal(r.shifts.find((s) => s.id === first.id).end, 750);
  r = await call('POST', '/api/staff/team/shifts/copy', { from: '2026-11-14', to: '2026-11-15' }, staff);
  assert.equal(r.copied, 2);
  assert.equal(r.shifts.filter((s) => s.day === '2026-11-15').length, 2);
  assert.equal(r.shifts.find((s) => s.day === '2026-11-15' && s.area === 'line').court, 2, 'a cópia leva o campo');
  r = await call('POST', '/api/staff/team/shifts/copy', { from: '2026-11-14', to: '2026-11-15' }, staff);
  assert.equal(r.shifts.filter((s) => s.day === '2026-11-15').length, 2, 'copiar outra vez substitui, não duplica');
  r = await call('DELETE', `/api/staff/team/shifts/${first.id}`, null, staff);
  assert.equal(r.shifts.some((s) => s.id === first.id), false);
});

test('caixa: a organização regista entradas e saídas só com o total, e pode anular', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const id = Object.fromEntries(v.people.map((p) => [p.name.split(' ')[0], p.id]));
  let r = await call('POST', '/api/staff/team/cash', { day: '2026-11-14', time: 540, personId: id.Ana, kind: 'in', totalCents: 20000 }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  r = await call('POST', '/api/staff/team/cash', { day: '2026-11-14', time: 720, personId: id.Ana, kind: 'out', totalCents: 24550, note: 'Tudo certo' }, staff);
  assert.deepEqual(r.cash.map((c) => [c.time, c.personId, c.kind, c.totalCents, c.byRole]), [[540, id.Ana, 'in', 20000, 'staff'], [720, id.Ana, 'out', 24550, 'staff']]);
  assert.equal(r.cash[1].note, 'Tudo certo');
  assert.equal((await call('POST', '/api/staff/team/cash', { day: '2026-11-14', time: 900, personId: id.Rui, kind: 'out', totalCents: -5 }, staff)).error.code, 'team_total_invalid');
  assert.equal((await call('POST', '/api/staff/team/cash', { day: '2026-11-14', time: 900, personId: id.Rui, kind: 'x', totalCents: 5 }, staff)).error.code, 'team_cash_kind');
  r = await call('POST', '/api/staff/team/cash', { day: '2026-11-14', time: 1200, personId: id.Rui, kind: 'in', totalCents: 31000 }, staff);
  assert.equal(r.cash.length, 3);
  r = await call('DELETE', `/api/staff/team/cash/${r.cash[2].id}`, null, staff);
  assert.equal(r.cash.length, 2);
});

test('a equipa vê o horário com o código, sem telemóveis nem caixa; sem código não vê nada', async () => {
  let r = await call('GET', '/api/team');
  assert.equal(r.status, 401);
  r = await call('GET', '/api/team', null, null, { 'X-Team-Code': 'ERRADO' });
  assert.equal(r.status, 401);
  r = await call('GET', '/api/team', null, null, { 'X-Team-Code': code.toLowerCase() });
  assert.equal(r.status, 200);
  assert.ok(r.shifts.length > 0);
  assert.ok(Array.isArray(r.cash), 'toda a equipa vê o histórico da caixa');
  assert.equal(r.code, undefined);
  assert.ok(r.people.every((p) => p.phone === undefined));
  // a equipa não escreve, e uma jogadora também não
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-14' }, null, { 'X-Team-Code': code });
  assert.equal(r.status, 401);
  const pl = await call('POST', '/api/staff/players', { names: ['Jogadora Teste'] }, staff);
  const tk = (await call('POST', '/api/login', { code: pl.players[0].code })).token;
  r = await call('GET', '/api/staff/team', null, tk);
  assert.equal(r.status, 403);
});

test('pessoa inativa sai do horário da equipa e não recebe turnos; código novo invalida o antigo', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const ze = v.people.find((p) => p.name === 'Zé Linha');
  let r = await call('PATCH', `/api/staff/team/people/${ze.id}`, { active: false }, staff);
  assert.equal(r.people.find((p) => p.id === ze.id).active, 0);
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-16', area: 'line', personId: ze.id, start: 480, end: 600 }, staff);
  assert.equal(r.error.code, 'team_person_not_found');
  r = await call('POST', '/api/staff/team/code', {}, staff);
  assert.notEqual(r.code, code);
  const old = await call('GET', '/api/team', null, null, { 'X-Team-Code': code });
  assert.equal(old.status, 401);
});

test('grelha: 1 juiz de linha e 3 apanha-bolas por campo e hora, 1 no welcome desk; o staff muda as opções', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  assert.deepEqual(v.grid.line, { from: 540, to: 1080, courts: [1, 2], seats: 1, step: 60 });
  assert.equal(v.grid.ball.step, 45, 'os apanha-bolas rodam de 45 em 45 minutos');
  assert.equal(v.grid.ball.seats, 3);
  assert.equal(v.grid.welcome.seats, 1);
  let r = await call('POST', '/api/staff/team/people', { people: ['A', 'B', 'C', 'D'].map((x) => ({ name: `Bola ${x}`, area: 'ball' })) }, staff);
  const id = Object.fromEntries(r.people.map((p) => [p.name, p.id]));
  const put = (area, name, court, start = 540) => call('POST', '/api/staff/team/shifts', { day: '2026-11-17', area, personId: id[name], start, end: start + 60, court }, staff);
  assert.equal((await put('ball', 'Bola A', 1)).status, 201);
  assert.equal((await put('ball', 'Bola A', 1)).error.code, 'team_already_there');
  assert.equal((await put('ball', 'Bola B', 1)).status, 201);
  assert.equal((await put('ball', 'Bola C', 1)).status, 201);
  r = await put('ball', 'Bola D', 1);
  assert.equal(r.error.code, 'team_slot_full');
  assert.equal((await put('ball', 'Bola D', 2)).status, 201, 'o outro campo tem os seus lugares');
  assert.equal((await put('ball', 'Bola A', 1, 660)).status, 201, 'o mesmo nome pode repetir noutras horas');
  assert.equal((await put('line', 'Bola A', 1)).status, 201);
  assert.equal((await put('line', 'Bola B', 1)).error.code, 'team_slot_full');
  assert.equal((await put('welcome', 'Bola C', null)).status, 201);
  assert.equal((await put('welcome', 'Bola D', null)).error.code, 'team_slot_full');
  // mover: arrastar um nome já colocado para outra hora
  const sh = (await call('GET', '/api/staff/team', null, staff)).shifts.find((x) => x.day === '2026-11-17' && x.area === 'line');
  r = await call('PATCH', `/api/staff/team/shifts/${sh.id}`, { start: 600, end: 660, court: 2 }, staff);
  assert.equal(r.shifts.find((x) => x.id === sh.id).court, 2);
  // opções: 2 pessoas no welcome desk, das 8 às 20
  r = await call('POST', '/api/staff/team/grid', { area: 'welcome', from: 480, to: 1200, seats: 2 }, staff);
  assert.deepEqual(r.grid.welcome, { from: 480, to: 1200, courts: [], seats: 2, step: 60 });
  r = await call('POST', '/api/staff/team/grid', { area: 'welcome', from: 480, to: 1200, seats: 2, step: 30 }, staff);
  assert.equal(r.grid.welcome.step, 30);
  r = await call('POST', '/api/staff/team/grid', { area: 'welcome', from: 480, to: 1200, seats: 2, step: 50 }, staff);
  assert.equal(r.error.code, 'team_time_invalid');
  // horas de entrada: a grelha pode começar ao quarto de hora e ter horas a mais (08:45, 09:15); as outras grelhas não
  r = await call('POST', '/api/staff/team/grid', { area: 'entry', from: 525, to: 840, step: 30, extra: [555, 525, 555] }, staff);
  assert.deepEqual([r.grid.entry.from, r.grid.entry.extra], [525, [525, 555]]);
  r = await call('POST', '/api/staff/team/grid', { area: 'entry', from: 480, to: 840, step: 30 }, staff);
  assert.deepEqual(r.grid.entry.extra, [525, 555], 'guardar as opções não apaga as horas acrescentadas');
  r = await call('POST', '/api/staff/team/grid', { area: 'entry', from: 480, to: 840, step: 30, extra: [527] }, staff);
  assert.equal(r.error.code, 'team_time_invalid');
  r = await call('POST', '/api/staff/team/grid', { area: 'entry', from: 480, to: 840, step: 30, extra: [] }, staff);
  assert.equal(r.grid.entry.extra, undefined);
  r = await call('POST', '/api/staff/team/grid', { area: 'welcome', from: 525, to: 1200, seats: 2, step: 30 }, staff);
  assert.equal(r.error.code, 'team_time_invalid');
  assert.equal((await put('welcome', 'Bola D', null)).status, 201);
  r = await call('POST', '/api/staff/team/grid', { area: 'line', from: 540, to: 1080, seats: 1, courts: [] }, staff);
  assert.equal(r.error.code, 'team_court_required');
  r = await call('POST', '/api/staff/team/grid', { area: 'line', from: 540, to: 1080, seats: 1, courts: [1, 3] }, staff);
  assert.deepEqual(r.grid.line.courts, [1, 3]);
});

test('código individual: cada pessoa entra com o seu e vê o horário e quem é; código novo invalida o antigo', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  assert.ok(v.areas.includes('break'), 'há a grelha de almoço / descanso');
  assert.deepEqual(v.peopleAreas, ['welcome', 'line', 'ball', 'outside', 'driver']);
  const act = v.people.filter((p) => p.active);
  assert.ok(act.every((p) => /^[A-Z2-9]{6}$/.test(p.code)));
  assert.equal(new Set(v.people.map((p) => p.code)).size, v.people.length, 'códigos todos diferentes');
  const ana = act.find((p) => p.name === 'Ana Welcome');
  let r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-18', area: 'break', personId: ana.id, start: 780, end: 840 }, staff);
  assert.equal(r.status, 201, 'almoço marcado na grelha de descanso');
  r = await call('GET', '/api/team', null, null, { 'X-Team-Code': ana.code.toLowerCase() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.me, { id: ana.id, name: 'Ana Welcome' });
  assert.ok(r.people.every((p) => p.code === undefined && p.phone === undefined));
  r = await call('GET', '/api/team', null, null, { 'X-Team-Code': v.code });
  assert.equal(r.me, null, 'o código geral da equipa não identifica ninguém');
  r = await call('PATCH', `/api/staff/team/people/${ana.id}`, { newCode: true, name: 'Ana Maria Welcome' }, staff);
  const novo = r.people.find((p) => p.id === ana.id);
  assert.notEqual(novo.code, ana.code);
  assert.equal(novo.name, 'Ana Maria Welcome');
  assert.equal((await call('GET', '/api/team', null, null, { 'X-Team-Code': ana.code })).status, 401);
  r = await call('PATCH', `/api/staff/team/people/${ana.id}`, { active: false }, staff);
  assert.equal((await call('GET', '/api/team', null, null, { 'X-Team-Code': novo.code })).status, 401, 'pessoa inativa deixa de entrar');
});

test('descanso: nos apanha-bolas e juízes de linha há uma coluna de descanso por hora (campo 0)', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const bolas = v.people.filter((p) => p.active && p.name.startsWith('Bola '));
  const put = (p, court, start) => call('POST', '/api/staff/team/shifts', { day: '2026-11-19', area: 'ball', personId: p.id, start, end: start + 60, court }, staff);
  assert.equal((await put(bolas[0], 1, 540)).status, 201);
  let r = await put(bolas[1], 0, 540);
  assert.equal(r.status, 201);
  assert.equal(r.shifts.find((s) => s.day === '2026-11-19' && s.personId === bolas[1].id).court, 0);
  assert.equal((await put(bolas[2], 0, 540)).status, 201, 'o descanso leva várias pessoas');
  assert.equal((await put(bolas[1], 0, 540)).error.code, 'team_already_there');
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-19', area: 'ball', personId: bolas[3].id, start: 540, end: 600 }, staff);
  assert.equal(r.error.code, 'team_court_required', 'sem campo indicado não vai para o descanso por engano');
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-19', area: 'welcome', personId: bolas[3].id, start: 540, end: 600, court: 0 }, staff);
  assert.equal(r.shifts.find((s) => s.day === '2026-11-19' && s.area === 'welcome').court, null, 'no welcome desk não há campo');
});

test('voluntários: grupo à parte nos apanha-bolas, com disponibilidade por dia', async () => {
  assert.deepEqual(parseAvail('manhã'), [[0, 780]]);
  assert.deepEqual(parseAvail('Manhã, tarde'), [[0, 1440]]);
  assert.deepEqual(parseAvail('14:00-17:30'), [[840, 1050]]);
  assert.deepEqual(parseAvail('9-13; 14h00 às 20h'), [[540, 780], [840, 1200]]);
  assert.deepEqual(parseAvail(''), []);
  assert.equal(parseAvail('quando puder'), null);
  let r = await call('POST', '/api/staff/team/people', { people: [{ name: 'Vol Um', area: 'ball', volunteer: true, avail: { '2026-11-15': 'manhã', '2026-11-17': '14:00-17:30' } }] }, staff);
  assert.equal(r.status, 201);
  const vol = r.people.find((p) => p.name === 'Vol Um');
  assert.equal(vol.volunteer, 1);
  assert.deepEqual(r.avail.filter((a) => a.personId === vol.id), [
    { personId: vol.id, day: '2026-11-15', start: 0, end: 780 }, { personId: vol.id, day: '2026-11-17', start: 840, end: 1050 },
  ]);
  r = await call('PATCH', `/api/staff/team/people/${vol.id}`, { avail: { '2026-11-15': 'tarde', '2026-11-17': '' } }, staff);
  assert.deepEqual(r.avail.filter((a) => a.personId === vol.id), [{ personId: vol.id, day: '2026-11-15', start: 780, end: 1440 }]);
  r = await call('PATCH', `/api/staff/team/people/${vol.id}`, { avail: { '2026-11-15': 'talvez' } }, staff);
  assert.equal(r.error.code, 'team_avail_invalid');
  // fora da disponibilidade não é recusado: o ecrã é que avisa a vermelho
  r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-15', area: 'ball', personId: vol.id, start: 540, end: 600, court: 2 }, staff);
  assert.equal(r.status, 201);
  const pub = await call('GET', '/api/team', null, null, { 'X-Team-Code': vol.code });
  assert.equal(pub.people.find((p) => p.id === vol.id).volunteer, 1);
  assert.ok(pub.avail.some((a) => a.personId === vol.id));
});

test('hora de entrada: marcada por pessoa e por dia, vista pela equipa, copiada com o dia', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const [a, b] = v.people.filter((p) => p.active && p.name.startsWith('Bola '));
  let r = await call('POST', '/api/staff/team/entry', { day: '2026-11-19', time: 510, personIds: [a.id, b.id] }, staff);
  assert.equal(r.status, 200);
  assert.equal(r.entries.filter((e) => e.day === '2026-11-19').length, 2);
  r = await call('POST', '/api/staff/team/entry', { day: '2026-11-19', time: 600, personIds: [b.id] }, staff);
  assert.equal(r.entries.find((e) => e.personId === b.id && e.day === '2026-11-19').time, 600, 'marcar outra vez substitui');
  r = await call('POST', '/api/staff/team/entry', { day: '2026-11-19', time: null, personIds: [a.id] }, staff);
  assert.equal(r.entries.some((e) => e.personId === a.id && e.day === '2026-11-19'), false);
  r = await call('POST', '/api/staff/team/entry', { day: '2026-11-19', time: 2000, personIds: [a.id] }, staff);
  assert.equal(r.error.code, 'team_time_invalid');
  const pub = await call('GET', '/api/team', null, null, { 'X-Team-Code': b.code });
  assert.equal(pub.entries.find((e) => e.personId === b.id && e.day === '2026-11-19').time, 600);
  r = await call('POST', '/api/staff/team/shifts/copy', { from: '2026-11-19', to: '2026-11-20' }, staff);
  assert.equal(r.entries.find((e) => e.personId === b.id && e.day === '2026-11-20').time, 600);
});

test('apanha-bolas de 45 em 45 minutos: turnos seguidos no mesmo campo, sem se atropelarem', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const bolas = v.people.filter((p) => p.active && p.name.startsWith('Bola '));
  const put = (p, court, start) => call('POST', '/api/staff/team/shifts', { day: '2026-11-21', area: 'ball', personId: p.id, start, end: start + 45, court }, staff);
  assert.equal((await put(bolas[0], 1, 540)).status, 201);   // 09:00–09:45
  assert.equal((await put(bolas[0], 0, 585)).status, 201);   // 09:45–10:30 em descanso
  assert.equal((await put(bolas[0], 1, 630)).status, 201);   // 10:30–11:15
  assert.equal((await put(bolas[1], 1, 585)).status, 201);
  assert.equal((await put(bolas[2], 1, 585)).status, 201);
  assert.equal((await put(bolas[3], 1, 585)).status, 201);
  const outro = v.people.find((p) => p.name === 'Vol Um');
  const r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-21', area: 'ball', personId: outro.id, start: 600, end: 645, court: 1 }, staff);
  assert.equal(r.error.code, 'team_slot_full', 'um turno que apanha parte de outro cheio é recusado');
});

test('todas as grelhas aceitam turnos de 30, 45, 60 ou 90 minutos, incluindo a das horas de entrada', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  assert.deepEqual(v.grid.entry, { from: 480, to: 840, courts: [], seats: 12, step: 30 });
  for (const area of ['welcome', 'line', 'ball', 'entry']) {
    for (const step of [30, 45, 60, 90]) {
      const r = await call('POST', '/api/staff/team/grid', { area, from: 480, to: 1080, step, courts: [1, 2] }, staff);
      assert.equal(r.grid[area].step, step, `${area} ${step}`);
    }
  }
});

test('caixa: cada pessoa do staff regista o valor ao entrar e ao sair, com o seu código; todos veem o histórico', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const [a, b] = v.people.filter((p) => p.active && p.name.startsWith('Bola '));
  const before = v.cash.length;
  setNowOverride('2026-11-16T10:20'); // o registo fica com o dia e a hora de «agora»
  let r = await call('POST', '/api/team/cash', { kind: 'in', totalCents: 15000 }, null, { 'X-Team-Code': a.code });
  assert.equal(r.status, 201, JSON.stringify(r.error));
  const mine = r.cash.find((c) => c.personId === a.id && c.kind === 'in');
  assert.deepEqual([mine.personId, mine.kind, mine.totalCents, mine.byRole], [a.id, 'in', 15000, 'team']);
  assert.deepEqual([mine.day, mine.time], ['2026-11-16', 620], 'fica com o dia e a hora de agora');
  assert.ok(mine.at, 'guarda o momento exato do registo');
  r = await call('POST', '/api/team/cash', { kind: 'out', totalCents: 18250, note: 'Vendi 3 bilhetes' }, null, { 'X-Team-Code': a.code });
  assert.equal(r.cash.length, before + 2);
  // a colega vê o que foi registado; o código geral da equipa vê mas não regista; sem código, nada
  r = await call('GET', '/api/team', null, null, { 'X-Team-Code': b.code });
  assert.ok(r.cash.some((c) => c.personId === a.id && c.totalCents === 18250 && c.note === 'Vendi 3 bilhetes'));
  assert.equal((await call('POST', '/api/team/cash', { kind: 'in', totalCents: 100 }, null, { 'X-Team-Code': v.code })).status, 401);
  assert.equal((await call('POST', '/api/team/cash', { kind: 'in', totalCents: 100 })).status, 401);
  assert.equal((await call('POST', '/api/team/cash', { kind: 'in', totalCents: 1.5 }, null, { 'X-Team-Code': a.code })).error.code, 'team_total_invalid');
  // a equipa não anula registos: só a organização
  assert.equal((await call('DELETE', `/api/staff/team/cash/${mine.id}`, null, null, { 'X-Team-Code': a.code })).status, 401);
  setNowOverride(null);
});

test('shuttle no perfil de staff: só a driver e quem a organização escolher veem as viagens e os passageiros', async () => {
  let v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Dora Driver', area: 'driver' }, { name: 'Bruno Leon', area: 'outside' }, { name: 'Zé Sem Shuttle', area: 'outside' }] }, staff);
  const [dora, bruno, ze] = ['Dora Driver', 'Bruno Leon', 'Zé Sem Shuttle'].map((n) => v.people.find((p) => p.name === n));
  const see = async (p) => (await call('GET', '/api/team', null, null, { 'X-Team-Code': p.code })).shuttle;
  assert.ok((await see(dora)).trips, 'a driver vê sempre');
  assert.equal(await see(bruno), undefined);
  v = await call('PATCH', `/api/staff/team/people/${bruno.id}`, { shuttle: true }, staff);
  assert.equal(v.people.find((p) => p.id === bruno.id).shuttle, 1);
  const s = await see(bruno);
  assert.ok(Array.isArray(s.trips) && s.trips.every((x) => Array.isArray(x.passengers)));
  assert.equal(s.requests, undefined);
  assert.equal(await see(ze), undefined);
  assert.equal((await call('GET', '/api/team', null, null, { 'X-Team-Code': v.code })).shuttle, undefined, 'o código geral não mostra o shuttle');
});

test('a driver aceita ou recusa pedidos de viagem extra no perfil dela; os outros não', async () => {
  setNowOverride('2026-11-20T10:00'); // os pedidos são para 23/11: o teste fica fixo antes desse dia
  const v = await call('GET', '/api/staff/team', null, staff);
  const dora = v.people.find((p) => p.name === 'Dora Driver');
  const bruno = v.people.find((p) => p.name === 'Bruno Leon');
  const all = (await call('POST', '/api/staff/players', { names: ['Pede Shuttle'] }, staff)).players;
  const pl = all.find((x) => x.name === 'Pede Shuttle');
  await call('POST', '/api/staff/shuttle', { day: '2026-11-23', time: 480, origin: 'Dorisol', dest: 'Quinta Magnólia', seats: 4 }, staff);
  await call('POST', '/api/staff/shuttle/day/2026-11-23/status', { status: 'published' }, staff);
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  for (const time of [900, 960]) {
    const r = await call('POST', '/api/shuttle/requests', { day: '2026-11-23', time, origin: 'Quinta Magnólia', dest: 'Dorisol' }, tk);
    assert.equal(r.status, 201, JSON.stringify(r.error));
  }
  let d = await call('GET', '/api/team', null, null, { 'X-Team-Code': dora.code });
  assert.equal(d.shuttle.canDecide, true);
  assert.equal(d.shuttle.requests.length, 2);
  const b = await call('GET', '/api/team', null, null, { 'X-Team-Code': bruno.code });
  assert.equal(b.shuttle.requests, undefined, 'quem só vê o shuttle não recebe os pedidos');
  const [r1, r2] = d.shuttle.requests;
  assert.equal((await call('POST', `/api/team/shuttle/requests/${r1.id}/accept`, {}, null, { 'X-Team-Code': bruno.code })).status, 403);
  d = await call('POST', `/api/team/shuttle/requests/${r1.id}/accept`, { reply: 'Combinado' }, null, { 'X-Team-Code': dora.code });
  assert.equal(d.status, 200, JSON.stringify(d.error));
  const trip = d.shuttle.trips.find((x) => x.day === '2026-11-23' && x.time === 900);
  assert.deepEqual(trip.passengers.map((x) => x.player.name), ['Pede Shuttle']);
  d = await call('POST', `/api/team/shuttle/requests/${r2.id}/decline`, { reply: 'Sem carro' }, null, { 'X-Team-Code': dora.code });
  assert.equal(d.shuttle.requests.length, 0);
  const mine = (await call('GET', '/api/shuttle', null, tk)).requests;
  assert.deepEqual(mine.map((x) => [x.status, x.reply]), [['accepted', 'Combinado'], ['declined', 'Sem carro']]);
  setNowOverride(null);
});

test('a driver põe e tira pessoas das viagens: jogador/a, treinador, staff e outro nome; quem só vê não pode', async () => {
  const v = await call('GET', '/api/staff/team', null, staff);
  const dora = v.people.find((p) => p.name === 'Dora Driver');
  const bruno = v.people.find((p) => p.name === 'Bruno Leon');
  const all = (await call('POST', '/api/staff/players', { names: ['Vai Shuttle'] }, staff)).players;
  const pl = all.find((x) => x.name === 'Vai Shuttle');
  const co = await call('POST', '/api/staff/coaches', { name: 'Treinador Shuttle', players: [pl.id] }, staff);
  assert.equal(co.status, 201, JSON.stringify(co.error));
  const coach = co.coaches.find((x) => x.name === 'Treinador Shuttle');
  await call('POST', '/api/staff/shuttle', { day: '2026-11-24', time: 615, origin: 'Dorisol', dest: 'Quinta Magnólia', seats: 5 }, staff);
  const D = { 'X-Team-Code': dora.code };
  let d = await call('GET', '/api/team', null, null, D);
  assert.equal(d.shuttle.canEdit, true);
  assert.ok(d.shuttle.choices.players.some((x) => x.id === pl.id));
  assert.ok(d.shuttle.choices.coaches.some((x) => x.id === coach.id));
  assert.ok(d.shuttle.choices.team.some((x) => x.id === bruno.id));
  const trip = d.shuttle.trips.find((x) => x.day === '2026-11-24' && x.time === 615);
  // quem só vê o shuttle não pode pôr nem tirar pessoas
  assert.equal((await call('POST', '/api/team/shuttle/others', { trip: trip.id, kind: 'name', name: 'X' }, null, { 'X-Team-Code': bruno.code })).status, 403);
  assert.equal((await call('GET', '/api/team', null, null, { 'X-Team-Code': bruno.code })).shuttle.canEdit, undefined);
  d = await call('POST', '/api/team/shuttle/bookings', { trip: trip.id, player: pl.id, plus: true }, null, D);
  assert.equal(d.status, 201, JSON.stringify(d.error));
  for (const b of [{ kind: 'coach', ref: coach.id }, { kind: 'team', ref: bruno.id }, { kind: 'name', name: 'Fisioterapeuta Ana' }]) {
    d = await call('POST', '/api/team/shuttle/others', { trip: trip.id, ...b }, null, D);
    assert.equal(d.status, 201, JSON.stringify(d.error));
  }
  let tr = d.shuttle.trips.find((x) => x.id === trip.id);
  assert.equal(tr.used, 5);
  assert.deepEqual(tr.passengers.map((x) => [x.player.name, x.kind || 'player', x.by]), [
    ['Vai Shuttle', 'player', 'driver'], ['Treinador Shuttle', 'coach', 'driver'], ['Bruno Leon', 'team', 'driver'], ['Fisioterapeuta Ana', 'name', 'driver'],
  ]);
  // cheia: não entra mais ninguém
  assert.equal((await call('POST', '/api/team/shuttle/others', { trip: trip.id, kind: 'name', name: 'Mais Um' }, null, D)).error.code, 'shuttle_full');
  // tirar um nome; a mesma pessoa não entra duas vezes na mesma viagem
  const ana = tr.passengers.find((x) => x.player.name === 'Fisioterapeuta Ana');
  d = await call('DELETE', `/api/team/shuttle/others/${ana.other}`, null, null, D);
  assert.equal(d.status, 200, JSON.stringify(d.error));
  assert.equal((await call('POST', '/api/team/shuttle/others', { trip: trip.id, kind: 'team', ref: bruno.id }, null, D)).error.code, 'shuttle_other_already');
  const seat = d.shuttle.trips.find((x) => x.id === trip.id).passengers.find((x) => x.player.id === pl.id);
  d = await call('DELETE', `/api/team/shuttle/bookings/${seat.id}`, null, null, D);
  tr = d.shuttle.trips.find((x) => x.id === trip.id);
  assert.equal(tr.used, 2);
  // a organização também pode pôr um nome, e vê as mesmas pessoas
  const st = await call('POST', '/api/staff/shuttle/others', { trip: trip.id, kind: 'name', name: 'Médica' }, staff);
  assert.equal(st.status, 201, JSON.stringify(st.error));
  const so = st.trips.find((x) => x.id === trip.id);
  assert.equal(so.used, 3);
  assert.deepEqual(so.passengers.map((x) => x.player.name), ['Treinador Shuttle', 'Bruno Leon', 'Médica']);
  // os/as jogadores/as só veem os lugares livres
  await call('POST', '/api/staff/shuttle/day/2026-11-24/status', { status: 'published' }, staff);
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  const pv = (await call('GET', '/api/shuttle', null, tk)).trips.find((x) => x.id === trip.id);
  assert.equal(pv.free, 2);
  assert.equal(pv.passengers, undefined);
});

test('a driver cria viagens novas de agora em diante; quem só vê o shuttle não pode (pedido do Luís a 22/11/2026)', async () => {
  setNowOverride('2026-11-22T19:30');
  const v = await call('GET', '/api/staff/team', null, staff);
  const dora = v.people.find((p) => p.name === 'Dora Driver');
  const bruno = v.people.find((p) => p.name === 'Bruno Leon');
  const D = { 'X-Team-Code': dora.code };
  let d = await call('GET', '/api/team', null, null, D);
  assert.ok(d.shuttle.days.length && d.shuttle.days.every((x) => x >= '2026-11-22'), 'só dias de hoje em diante');
  assert.ok(Array.isArray(d.shuttle.stops) && Array.isArray(d.shuttle.online));
  assert.equal((await call('GET', '/api/team', null, null, { 'X-Team-Code': bruno.code })).shuttle.days, undefined);
  const nova = { day: '2026-11-24', time: 7 * 60 + 35, origin: 'Dorisol', dest: 'Aeroporto da Madeira', seats: 3, note: 'Partidas' };
  assert.equal((await call('POST', '/api/team/shuttle/trips', nova, null, { 'X-Team-Code': bruno.code })).status, 403);
  assert.equal((await call('POST', '/api/team/shuttle/trips', nova)).status, 401);
  assert.equal((await call('POST', '/api/team/shuttle/trips', { ...nova, day: '2026-11-22', time: 19 * 60 + 30 }, null, D)).error.code, 'shuttle_trip_past');
  assert.equal((await call('POST', '/api/team/shuttle/trips', { ...nova, dest: 'dorisol' }, null, D)).error.code, 'shuttle_same_place');
  assert.equal((await call('POST', '/api/team/shuttle/trips', { ...nova, time: 7 * 60 + 33 }, null, D)).error.code, 'time_invalid');
  d = await call('POST', '/api/team/shuttle/trips', nova, null, D);
  assert.equal(d.status, 201, JSON.stringify(d.error));
  const tr = d.shuttle.trips.find((x) => x.day === '2026-11-24' && x.time === 455 && x.dest === 'Aeroporto da Madeira');
  assert.ok(tr, 'a viagem nova aparece logo à driver');
  assert.deepEqual([tr.seats, tr.used, tr.note, tr.origin], [3, 0, 'Partidas', 'Dorisol']);
  assert.ok(d.shuttle.stops.includes('Aeroporto da Madeira'), 'o sítio novo passa a ser sugestão');
  // a driver põe logo pessoas na viagem que criou; a organização vê-a como qualquer outra
  d = await call('POST', '/api/team/shuttle/others', { trip: tr.id, kind: 'name', name: 'Supervisor' }, null, D);
  assert.equal(d.status, 201, JSON.stringify(d.error));
  const st = await call('GET', '/api/shuttle', null, staff);
  assert.deepEqual(st.trips.find((x) => x.id === tr.id).passengers.map((x) => [x.player.name, x.by]), [['Supervisor', 'driver']]);
  // hoje, mais tarde, também dá
  d = await call('POST', '/api/team/shuttle/trips', { ...nova, day: '2026-11-22', time: 20 * 60 }, null, D);
  assert.equal(d.status, 201, JSON.stringify(d.error));
  setNowOverride(null);
});

test('pedido do shuttle: a driver ou a organização aceitam à hora pedida ou adiam 5 ou 10 minutos, e a viagem fica logo nessa hora', async () => {
  setNowOverride('2026-11-20T10:00'); // os pedidos são para 23/11: o teste fica fixo antes desse dia
  const v = await call('GET', '/api/staff/team', null, staff);
  const dora = v.people.find((p) => p.name === 'Dora Driver');
  const pl = (await call('POST', '/api/staff/players', { names: ['Contra Proposta'] }, staff)).players.find((x) => x.name === 'Contra Proposta');
  const tk = (await call('POST', '/api/login', { code: pl.code })).token;
  const ask = async (time) => (await call('POST', '/api/shuttle/requests', { day: '2026-11-23', time, origin: 'Quinta Magnólia', dest: 'Dorisol' }, tk)).requests.find((x) => x.time === time && x.status === 'pending');
  // pediu 07:00 (420); a driver só pode às 07:10 (430)
  const r1 = await ask(420);
  assert.equal((await call('POST', `/api/team/shuttle/requests/${r1.id}/accept`, { delay: 15 }, null, { 'X-Team-Code': dora.code })).error.code, 'shuttle_delay_invalid', 'só 0, 5 ou 10 minutos');
  let d = await call('POST', `/api/team/shuttle/requests/${r1.id}/accept`, { delay: 10 }, null, { 'X-Team-Code': dora.code });
  assert.equal(d.status, 200, JSON.stringify(d.error));
  assert.deepEqual(d.shuttle.trips.find((x) => x.day === '2026-11-23' && x.time === 430).passengers.map((x) => x.player.name), ['Contra Proposta']);
  assert.equal(d.shuttle.trips.some((x) => x.day === '2026-11-23' && x.time === 420 && x.origin === 'Quinta Magnólia'), false, 'não fica viagem às 07:00');
  let mine = (await call('GET', '/api/shuttle', null, tk)).requests.find((x) => x.id === r1.id);
  assert.deepEqual([mine.status, mine.time, mine.newTime], ['accepted', 420, 430]);
  // a organização faz o mesmo no painel (pediu 18:00 = 1080, adia 5 min: 18:05 = 1085)
  const r2 = await ask(1080);
  assert.equal((await call('POST', `/api/staff/shuttle/requests/${r2.id}/accept`, { delay: 5, seats: 4 }, staff)).status, 200);
  const sh = await call('GET', '/api/shuttle', null, tk);
  mine = sh.requests.find((x) => x.id === r2.id);
  assert.equal(mine.newTime, 1085);
  assert.ok(sh.trips.find((x) => x.time === 1085 && x.day === '2026-11-23').mine, 'a jogadora tem lugar às 18:05');
  // aceite à hora pedida: sem newTime
  const r3 = await ask(1200);
  await call('POST', `/api/staff/shuttle/requests/${r3.id}/accept`, {}, staff);
  assert.equal((await call('GET', '/api/shuttle', null, tk)).requests.find((x) => x.id === r3.id).newTime, undefined);
  setNowOverride(null);
});

test('apanha-bolas só para um dia: fica como voluntário desse dia, disponível o dia inteiro', async () => {
  let v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Só Domingo', area: 'ball', volunteer: true, onlyDay: '2026-11-15' }] }, staff);
  assert.equal(v.added, 1);
  const p = v.people.find((x) => x.name === 'Só Domingo');
  assert.deepEqual([p.area, p.volunteer, p.onlyDay], ['ball', 1, '2026-11-15']);
  assert.deepEqual(v.avail.filter((a) => a.personId === p.id).map((a) => a.day), ['2026-11-15']);
  v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Só Domingo', area: 'ball', volunteer: true, onlyDay: '2026-11-16' }] }, staff);
  assert.equal(v.added, 0);
  v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Dia Errado', area: 'ball', volunteer: true, onlyDay: '2027-01-01' }] }, staff);
  assert.equal(v.people.find((x) => x.name === 'Dia Errado').onlyDay, null);
});

test('trocar duas pessoas de lugar na grelha e substituir uma pessoa num turno', async () => {
  let v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Troca A', area: 'ball' }, { name: 'Troca B', area: 'ball' }, { name: 'Troca C', area: 'ball' }] }, staff);
  const id = (n) => v.people.find((p) => p.name === n).id;
  const [a, b, c] = ['Troca A', 'Troca B', 'Troca C'].map(id);
  const mk = async (pid, start, court) => { const r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-21', area: 'ball', personId: pid, start, end: start + 45, court }, staff); assert.ok(r.shifts, JSON.stringify(r.error)); return r.shifts.find((s) => s.day === '2026-11-21' && s.personId === pid && s.start === start).id; };
  const sa = await mk(a, 540, 1); const sb = await mk(b, 585, 2);
  v = await call('POST', '/api/staff/team/shifts/swap', { a: sa, b: sb }, staff);
  const who = (sid) => v.shifts.find((s) => s.id === sid).personId;
  assert.deepEqual([who(sa), who(sb)], [b, a]);
  v = await call('PATCH', `/api/staff/team/shifts/${sa}`, { personId: c }, staff);
  assert.deepEqual([who(sa), v.shifts.find((s) => s.id === sa).start, v.shifts.find((s) => s.id === sa).court], [c, 540, 1]);
  assert.equal((await call('POST', '/api/staff/team/shifts/swap', { a: sa, b: sa }, staff)).status, 404);
});

test('grelha: um campo pode ter início e duração de turno próprios', async () => {
  let v = await call('POST', '/api/staff/team/grid', { area: 'line', from: 600, to: 1080, courts: [1, 2, 3], seats: 1, step: 60, per: { 3: { from: 630, step: 30 }, 2: { from: 600, step: 60 } } }, staff);
  assert.deepEqual(v.grid.line.per, { 3: { from: 630, step: 30 } }, 'só fica guardado o que é diferente do geral');
  v = await call('POST', '/api/staff/team/people', { people: [{ name: 'Juiz Curto', area: 'line' }] }, staff);
  const pid = v.people.find((p) => p.name === 'Juiz Curto').id;
  const r = await call('POST', '/api/staff/team/shifts', { day: '2026-11-22', area: 'line', personId: pid, start: 630, end: 660, court: 3 }, staff);
  assert.equal(r.status, 201, JSON.stringify(r.error));
  assert.equal((await call('POST', '/api/staff/team/grid', { area: 'line', from: 600, to: 1080, courts: [1, 3], seats: 1, step: 60, per: { 3: { from: 637 } } }, staff)).error.code, 'team_time_invalid');
  v = await call('POST', '/api/staff/team/grid', { area: 'line', from: 600, to: 1080, courts: [1, 2], seats: 1, step: 60 }, staff);
  assert.equal(v.grid.line.per, undefined);
});

test('palpite: cada pessoa da equipa escolhe a vencedora uma só vez; a organização abre, fecha, anula e marca a vencedora', async () => {
  const st = staff;
  await call('POST', '/api/staff/team/people', { people: [{ name: 'Ana Palpite', area: 'welcome' }, { name: 'Rui Palpite', area: 'ball' }] }, st);
  let tm = await call('GET', '/api/staff/team', null, st);
  const ana = tm.people.find((p) => p.name === 'Ana Palpite');
  const rui = tm.people.find((p) => p.name === 'Rui Palpite');
  const team = async (code) => (await fetch(base + '/api/team', { headers: { 'X-Team-Code': code } })).json();
  const pick = async (code, player) => { const r = await fetch(base + '/api/team/pick', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, body: JSON.stringify({ player }) }); return { status: r.status, ...(await r.json()) }; };
  // sem lista, não há palpite
  assert.equal((await team(ana.code)).pick, null);
  tm = await call('POST', '/api/staff/team/pick', { options: 'Francisca Jorge\nValentina Ryser\n\nFrancisca Jorge' }, st);
  assert.deepEqual(tm.pick.options, ['Francisca Jorge', 'Valentina Ryser']);
  assert.equal((await pick(ana.code, 'Francisca Jorge')).error.code, 'pick_closed', 'fechado até a organização abrir');
  await call('POST', '/api/staff/team/pick', { open: true }, st);
  assert.equal((await pick(ana.code, 'Outra')).error.code, 'pick_invalid');
  let r = await pick(ana.code, 'Francisca Jorge');
  assert.equal(r.status, 201);
  assert.deepEqual([r.pick.mine.player, r.pick.n, Object.keys(r.pick.tally).length], ['Francisca Jorge', 1, 0], 'com os palpites abertos não se vê a contagem');
  assert.equal((await pick(ana.code, 'Valentina Ryser')).error.code, 'pick_done', 'não dá para trocar');
  assert.equal((await team(ana.code)).pick.mine.player, 'Francisca Jorge');
  // com o código geral da equipa não se vota (não se sabe quem é)
  const geral = (await call('GET', '/api/staff/team', null, st)).code;
  assert.equal((await pick(geral, 'Valentina Ryser')).status, 401);
  assert.equal((await team(geral)).pick.mine, null);
  // a organização anula: a pessoa pode voltar a escolher
  tm = await call('GET', '/api/staff/team', null, st);
  const k = tm.pick.picks.find((x) => x.personId === ana.id);
  await call('DELETE', `/api/staff/team/pick/${k.id}`, null, st);
  assert.equal((await pick(ana.code, 'Valentina Ryser')).status, 201);
  assert.equal((await pick(rui.code, 'Valentina Ryser')).status, 201);
  // vencedora fora da lista é recusada; marcada a vencedora, fecha e mostra quem acertou
  assert.equal((await call('POST', '/api/staff/team/pick', { winner: 'Ninguém' }, st)).error.code, 'pick_invalid');
  await call('POST', '/api/staff/team/pick', { winner: 'Valentina Ryser' }, st);
  const v = (await team(rui.code)).pick;
  assert.deepEqual([v.open, v.winner, v.right.sort(), v.tally['Valentina Ryser']], [false, 'Valentina Ryser', ['Ana Palpite', 'Rui Palpite'], 2]);
  assert.equal((await pick(rui.code, 'Francisca Jorge')).error.code, 'pick_closed');
});

test('palpite da organização: no painel, com o nome, uma vez por nome; entra nas respostas e na contagem da equipa', async () => {
  const st = staff;
  await call('POST', '/api/staff/team/pick', { winner: '', open: false, options: 'Arantxa Rus\nFederica Urgesi' }, st);
  let r = await call('POST', '/api/staff/team/pick/org', { name: 'Luís Jasmins', player: 'Arantxa Rus' }, st);
  assert.equal(r.status, 201, 'a organização responde mesmo com os palpites da equipa fechados');
  assert.deepEqual(r.pick.orgPicks.map((x) => [x.name, x.player]), [['Luís Jasmins', 'Arantxa Rus']]);
  assert.equal((await call('POST', '/api/staff/team/pick/org', { name: 'luís jasmins', player: 'Federica Urgesi' }, st)).error.code, 'pick_done');
  // sem nome, a resposta do painel fica com o nome do diretor do torneio (já respondeu)
  assert.equal((await call('POST', '/api/staff/team/pick/org', { player: 'Federica Urgesi' }, st)).error.code, 'pick_done');
  assert.equal((await call('GET', '/api/staff/team', null, st)).pick.orgName, 'Luís Jasmins');
  assert.equal((await call('POST', '/api/staff/team/pick/org', { name: 'Paulo', player: 'Outra' }, st)).error.code, 'pick_invalid');
  // só com sessão de staff
  assert.equal((await call('POST', '/api/staff/team/pick/org', { name: 'Intruso', player: 'Arantxa Rus' })).status, 401);
  // a equipa vê o palpite da organização na contagem; anulado, sai
  const geral = (await call('GET', '/api/staff/team', null, st)).code;
  const team = async () => (await fetch(base + '/api/team', { headers: { 'X-Team-Code': geral } })).json();
  const antes = (await team()).pick.n;
  const id = r.pick.orgPicks[0].id;
  r = await call('DELETE', `/api/staff/team/pick/org/${id}`, null, st);
  assert.equal(r.pick.orgPicks.length, 0);
  assert.equal((await team()).pick.n, antes - 1);
  assert.equal((await call('POST', '/api/staff/team/pick/org', { player: 'Federica Urgesi' }, st)).status, 201, 'depois de anulado pode voltar a responder');
});
