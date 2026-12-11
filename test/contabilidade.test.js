// Contabilidade: só com sessão de staff e o código próprio; faturas com data, valor e motivo; resumo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../server/app.js';

let app, base, staff;
async function call(method, path, body, token, code) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(code ? { 'X-Acc-Code': code } : {}) },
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

test('a contabilidade pede sessão de staff e o código próprio', async () => {
  assert.equal((await call('GET', '/api/staff/acc', null, null, '1234')).status, 401);
  assert.equal((await call('GET', '/api/staff/acc', null, staff)).error.code, 'acc_bad_code');
  assert.equal((await call('GET', '/api/staff/acc', null, staff, '0000')).status, 403);
  const r = await call('GET', '/api/staff/acc', null, staff, '1234');
  assert.equal(r.status, 200);
  assert.deepEqual(r.items, []);
  assert.ok(r.categories.includes('Alojamento') && r.categories.includes('Material de desgaste rápido'));
});

test('faturas: juntar várias, validar, alterar e retirar', async () => {
  let r = await call('POST', '/api/staff/acc', { items: [
    { date: '2026-11-10', amountCents: 12550, category: 'Alojamento', note: 'Hotel árbitros' },
    { date: '2026-11-12', amountCents: 4380, category: 'alimentação' },
    { date: '2026-11-12', amountCents: 990, category: 'Gelo' },
  ] }, staff, '1234');
  assert.equal(r.status, 201);
  assert.equal(r.added, 3);
  assert.equal(r.items.find((x) => x.amountCents === 4380).category, 'Alimentação', 'junta ao motivo que já existe');
  assert.ok(r.categories.includes('Gelo'), 'um motivo novo passa a aparecer nas sugestões');
  assert.equal(r.items[0].date, '2026-11-12', 'as mais recentes primeiro');
  r = await call('POST', '/api/staff/acc', { items: [{ date: '2026-11-12', amountCents: 100, category: 'Outros' }, { date: '31/02/2026', amountCents: 100, category: 'Outros' }] }, staff, '1234');
  assert.equal(r.error.code, 'acc_date_invalid');
  assert.equal(r.error.params.line, 2);
  assert.equal((await call('GET', '/api/staff/acc', null, staff, '1234')).items.length, 3, 'com um erro não entra nenhuma');
  r = await call('POST', '/api/staff/acc', { items: [{ date: '2026-11-12', amountCents: 0, category: 'Outros' }] }, staff, '1234');
  assert.equal(r.error.code, 'acc_amount_invalid');
  r = await call('POST', '/api/staff/acc', { items: [{ date: '2026-11-12', amountCents: 500, category: ' ' }] }, staff, '1234');
  assert.equal(r.error.code, 'acc_category_required');
  const id = (await call('GET', '/api/staff/acc', null, staff, '1234')).items.find((x) => x.category === 'Gelo').id;
  r = await call('PATCH', `/api/staff/acc/${id}`, { amountCents: 1090, category: 'Material de desgaste rápido' }, staff, '1234');
  assert.equal(r.items.find((x) => x.id === id).amountCents, 1090);
  r = await call('DELETE', `/api/staff/acc/${id}`, null, staff, '1234');
  assert.equal(r.items.length, 2);
});

test('fotografia ou PDF da fatura: guardar, ver, trocar e tirar', async () => {
  let r = await call('POST', '/api/staff/acc', { items: [{ date: '2026-11-13', amountCents: 700, category: 'Outros' }] }, staff, '1234');
  const id = r.ids[0];
  assert.equal(r.items.find((x) => x.id === id).hasFile, false);
  const foto = `data:image/jpeg;base64,${Buffer.from('fotografia de teste').toString('base64')}`;
  r = await call('PUT', `/api/staff/acc/${id}/file`, { file: foto, name: 'fatura.jpg' }, staff, '1234');
  assert.equal(r.items.find((x) => x.id === id).hasFile, true);
  r = await call('GET', `/api/staff/acc/${id}/file`, null, staff, '1234');
  assert.equal(r.file, foto);
  assert.equal(r.name, 'fatura.jpg');
  assert.equal((await call('GET', `/api/staff/acc/${id}/file`, null, staff, '0000')).status, 403, 'sem o código não se vê o ficheiro');
  r = await call('PUT', `/api/staff/acc/${id}/file`, { file: 'data:text/html;base64,PGI+' }, staff, '1234');
  assert.equal(r.error.code, 'acc_file_invalid');
  r = await call('PUT', `/api/staff/acc/${id}/file`, { file: `data:application/pdf;base64,${'A'.repeat(1_950_000)}` }, staff, '1234');
  assert.equal(r.error.code, 'acc_file_too_large');
  const grande = `data:application/pdf;base64,${'A'.repeat(1_200_000)}`;
  r = await call('PUT', `/api/staff/acc/${id}/file`, { file: grande, name: 'f.pdf' }, staff, '1234');
  assert.equal(r.status, 200, 'um PDF de cerca de 900 KB cabe');
  assert.equal((await call('GET', `/api/staff/acc/${id}/file`, null, staff, '1234')).file.length, grande.length);
  r = await call('PUT', `/api/staff/acc/${id}/file`, { file: '' }, staff, '1234');
  assert.equal(r.items.find((x) => x.id === id).hasFile, false);
});

test('o código pode ser mudado; o antigo deixa de servir', async () => {
  assert.equal((await call('POST', '/api/staff/acc/code', { code: '12' }, staff, '1234')).error.code, 'acc_code_invalid');
  assert.equal((await call('POST', '/api/staff/acc/code', { code: '9911' }, staff, '1234')).status, 200);
  assert.equal((await call('GET', '/api/staff/acc', null, staff, '1234')).status, 403);
  assert.equal((await call('GET', '/api/staff/acc', null, staff, '9911')).status, 200);
});
