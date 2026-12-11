// Opiniões sobre a app: jogadoras e staff dão estrelas e comentário quando a organização liga o pedido.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../server/app.js';

let app, base, staff, jog, pessoa;
async function call(method, path, body, token, teamCode) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(teamCode ? { 'X-Team-Code': teamCode } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
before(async () => {
  app = makeApp({ dbPath: ':memory:', staffCode: 'STAFF-TESTE' });
  await new Promise((res) => app.server.listen(0, res));
  base = `http://127.0.0.1:${app.server.address().port}`;
  staff = (await call('POST', '/api/staff/login', { code: 'STAFF-TESTE' })).token;
  const pl = (await call('POST', '/api/staff/players', { names: ['Opina Jogadora'] }, staff)).players[0];
  jog = (await call('POST', '/api/login', { code: pl.code })).token;
  pessoa = (await call('POST', '/api/staff/team/people', { people: [{ name: 'Opina Staff', area: 'welcome' }] }, staff)).people[0];
});
after(() => app.server.close());

test('o pedido começa desligado; a organização liga-o e as pessoas respondem', async () => {
  assert.equal((await call('GET', '/api/feedback')).status, 401);
  let r = await call('GET', '/api/feedback', null, jog);
  assert.deepEqual({ on: r.on, mine: r.mine }, { on: false, mine: null });
  assert.equal((await call('POST', '/api/feedback', { stars: 5 }, jog)).error.code, 'feedback_closed');
  assert.equal((await call('POST', '/api/staff/feedback/on', { on: true }, jog)).status, 403, 'só a organização liga');
  r = await call('POST', '/api/staff/feedback/on', { on: true }, staff);
  assert.equal(r.on, true);
  assert.equal((await call('POST', '/api/feedback', { stars: 6 }, jog)).error.code, 'feedback_stars');
  r = await call('POST', '/api/feedback', { stars: 4, comment: '  Fácil de usar  ' }, jog);
  assert.deepEqual(r.mine, { stars: 4, comment: 'Fácil de usar' });
  r = await call('POST', '/api/feedback', { stars: 5, comment: 'Mudei de ideias' }, jog);
  assert.equal(r.mine.stars, 5, 'responder outra vez substitui');
  r = await call('GET', '/api/feedback', null, null, pessoa.code);
  assert.deepEqual({ on: r.on, mine: r.mine }, { on: true, mine: null });
  r = await call('POST', '/api/feedback', { stars: 3 }, null, pessoa.code);
  assert.deepEqual(r.mine, { stars: 3, comment: null });
  assert.equal((await call('GET', '/api/feedback', null, null, 'ERRADO')).status, 401);
});

test('a organização vê as respostas com nome e tipo; desligado, quem já respondeu ainda pode corrigir', async () => {
  let r = await call('GET', '/api/staff/feedback', null, staff);
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items.map((x) => [x.role, x.name, x.stars]).sort(), [['player', 'Opina Jogadora', 5], ['team', 'Opina Staff', 3]]);
  await call('POST', '/api/staff/feedback/on', { on: false }, staff);
  assert.equal((await call('POST', '/api/feedback', { stars: 2 }, jog)).status, 200);
  assert.equal((await call('GET', '/api/staff/feedback', null, jog)).status, 403);
});
