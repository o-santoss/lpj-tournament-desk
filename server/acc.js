// Contabilidade do torneio (só para a direção): faturas pagas, com data, valor e motivo, e o resumo final.
// Fica dentro do painel /staff, mas pede um código próprio em cada pedido (cabeçalho X-Acc-Code).
// Nada é apagado de vez: uma fatura retirada fica marcada como anulada.
import { isoNow } from './time.js';
import { getSetting, setSetting, sameText, log } from './db.js';
import { ACC_SEED } from './acc-seed.js';

// O código não fica escrito aqui: guarda-se só a sua impressão (SHA-256). Pode ser mudado no painel.
const CODE_HASH_INICIAL = '82ecbf9639ad61f57125e9c472810bb8f7eed3495a94ade4668e51707010f5fd'; // código novo de 19/11/2026
// crypto.subtle existe tanto no Node como na Cloudflare
async function hash(code) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mlo-acc:${code}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const ACC_CATEGORIES = ['Alojamento', 'Alimentação', 'Material de desgaste rápido', 'Transportes', 'Arbitragem', 'Staff', 'Prémios', 'Comunicação e imagem', 'Outros'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS acc_items (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    category TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS acc_date ON acc_items(date) WHERE cancelled_at IS NULL',
  // Fotografia ou PDF da fatura (um por fatura), guardado como «data:…;base64,…»
  `CREATE TABLE IF NOT EXISTS acc_files (
    item_id INTEGER PRIMARY KEY REFERENCES acc_items(id),
    name TEXT,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
];

const MAX_FILE = 1_900_000; // cabe numa linha da base de dados (limite de 2 MB)
const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

export function makeAcc({ sql, json, refuse, readJson, bloqueado, falhou, seed = false }) {
  for (const s of SCHEMA) sql.exec(s);
  if (!getSetting(sql, 'acc_code_hash')) setSetting(sql, 'acc_code_hash', CODE_HASH_INICIAL);
  // 19/11/2026: o Luís mudou o código das contas em todas as apps e torneios. Muda uma só vez em cada base de dados.
  if (!getSetting(sql, 'acc_code_1911')) { setSetting(sql, 'acc_code_hash', CODE_HASH_INICIAL); setSetting(sql, 'acc_code_1911', '1'); }
  // Forma de pagamento de cada fatura: 'cash' (dinheiro), 'transfer' (transferência bancária) ou por indicar (NULL)
  try { sql.exec('ALTER TABLE acc_items ADD COLUMN pay TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Multa descontada no prize money (linha «Fines deductions» do recibo ITF). Não é saída: o valor ficou retido e é a
  // previsão do que a organização vai pagar à ITF quando chegar a fatura deles (pedido do Luís a 20/11/2026).
  try { sql.exec('ALTER TABLE acc_items ADD COLUMN fines_cents INTEGER'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Dinheiro entregue ao Luís (pedido a 17/11/2026): 32 693,60 € do prize money, levantados da conta da associação.
  // O que for pago em dinheiro sai deste valor; o que for pago por transferência fica à parte. Carregado uma só vez.
  if (seed && !getSetting(sql, 'acc_cash_seed')) {
    setSetting(sql, 'acc_cash', JSON.stringify({ amountCents: 3269360, note: 'Prize money, levantado em dinheiro da conta da associação' }));
    setSetting(sql, 'acc_cash_seed', '1');
    log(sql, 'staff', 'contabilidade_dinheiro_entrada', { amountCents: 3269360 });
  }
  function cashIn() {
    try { const c = JSON.parse(getSetting(sql, 'acc_cash') || 'null'); return c && Number.isInteger(c.amountCents) ? { amountCents: c.amountCents, note: String(c.note || '') } : { amountCents: 0, note: '' }; } catch { return { amountCents: 0, note: '' }; }
  }

  // Faturas enviadas ao Claude (server/acc-seed.js): cada uma entra uma só vez, com o seu anexo
  if (seed) {
    for (const x of ACC_SEED) {
      const ja = getSetting(sql, `acc_seed_${x.key}`);
      if (ja) {
        // Fotografia enviada depois de a fatura já ter entrado (por exemplo, recibos de prize money): junta-se uma só vez
        if (x.file && !getSetting(sql, `acc_seed_file_${x.key}`)) {
          const id = Number(ja);
          if (sql.get('SELECT id FROM acc_items WHERE id = ? AND cancelled_at IS NULL', id) && !sql.get('SELECT item_id FROM acc_files WHERE item_id = ?', id)) {
            sql.run('INSERT INTO acc_files(item_id, name, data, created_at) VALUES (?, ?, ?, ?)', id, x.name || null, x.file, isoNow());
            log(sql, 'staff', 'contabilidade_ficheiro_carregado', { key: x.key, id });
          }
          setSetting(sql, `acc_seed_file_${x.key}`, '1');
        }
        continue;
      }
      sql.run('INSERT INTO acc_items(date, amount_cents, category, note, pay, fines_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', x.date, x.amountCents, x.category, x.note || null, x.pay || null, x.finesCents || null, isoNow());
      const id = sql.get('SELECT MAX(id) AS id FROM acc_items').id;
      if (x.file) sql.run('INSERT INTO acc_files(item_id, name, data, created_at) VALUES (?, ?, ?, ?)', id, x.name || null, x.file, isoNow());
      setSetting(sql, `acc_seed_${x.key}`, String(id));
      if (x.file) setSetting(sql, `acc_seed_file_${x.key}`, '1');
      log(sql, 'staff', 'contabilidade_fatura_carregada', { key: x.key, id });
    }
  }

  // Resumo para o painel (sem precisar do código das contas): quantos recibos de prize money têm fotografia. Uma só vez.
  if (seed && !getSetting(sql, 'acc_report_fotos_pm')) {
    const r = sql.get("SELECT COUNT(*) AS n, SUM(EXISTS(SELECT 1 FROM acc_files f WHERE f.item_id = acc_items.id)) AS c, SUM(amount_cents) AS v FROM acc_items WHERE cancelled_at IS NULL AND category = 'Prémios'");
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Contas: ${r.n} recibo(s) de prize money (${((r.v || 0) / 100).toFixed(2).replace('.', ',')} € em dinheiro), ${r.c || 0} com fotografia.`].filter(Boolean).join('\n'));
    setSetting(sql, 'acc_report_fotos_pm', '1');
  }
  // Lista para o painel (sem precisar do código das contas): todas as faturas, com e sem fotografia. Uma só vez.
  if (seed && !getSetting(sql, 'acc_report_lista_16')) {
    const rows = sql.all("SELECT date, amount_cents AS v, category, pay, substr(COALESCE(note, ''), 1, 50) AS note, EXISTS(SELECT 1 FROM acc_files f WHERE f.item_id = acc_items.id) AS foto FROM acc_items WHERE cancelled_at IS NULL ORDER BY date, id");
    const linha = (r) => `${r.date.slice(8)}/${r.date.slice(5, 7)} ${r.category} ${(r.v / 100).toFixed(2).replace('.', ',')} € [${r.pay || 'por indicar'}] ${r.foto ? 'com foto' : 'SEM FOTO'} · ${r.note}`;
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Contas, ${rows.length} faturas: ${rows.map(linha).join(' | ')}`].filter(Boolean).join('\n'));
    setSetting(sql, 'acc_report_lista_16', '1');
  }
  // 18/11/2026: o Luís mandou outra fotografia, mais nítida, do recibo da Dune Vaissaud. Os 112,50 € estão na linha das multas.
  // Atualiza a nota e a fotografia da fatura que já tinha entrado. Uma só vez.
  if (seed && !getSetting(sql, 'acc_vaissaud_multa')) {
    const id = Number(getSetting(sql, 'acc_seed_2026-11-18-prize-vaissaud'));
    const x = ACC_SEED.find((e) => e.key === '2026-11-18-prize-vaissaud');
    if (id && x) {
      sql.run('UPDATE acc_items SET note = ? WHERE id = ? AND cancelled_at IS NULL', x.note, id);
      sql.run('UPDATE acc_files SET data = ?, name = ? WHERE item_id = ?', x.file, x.name || null, id);
    }
    setSetting(sql, 'acc_vaissaud_multa', '1');
  }
  // Confirmado pelo Luís a 17/11/2026: a fatura da ECM (talão TP T061/00000238) foi paga por transferência bancária.
  // Só preenche se ainda estiver por indicar. Uma só vez.
  if (seed && !getSetting(sql, 'acc_ecm_transfer')) {
    const id = Number(getSetting(sql, 'acc_seed_2026-11-13-ecm-tp238'));
    if (id) sql.run("UPDATE acc_items SET pay = 'transfer' WHERE id = ? AND pay IS NULL AND cancelled_at IS NULL", id);
    setSetting(sql, 'acc_ecm_transfer', '1');
  }
  function view() {
    const items = sql.all('SELECT id, date, amount_cents AS amountCents, category, note, pay, fines_cents AS finesCents, EXISTS(SELECT 1 FROM acc_files f WHERE f.item_id = acc_items.id) AS hasFile FROM acc_items WHERE cancelled_at IS NULL ORDER BY date DESC, id DESC')
      .map((x) => ({ ...x, finesCents: x.finesCents || 0, hasFile: !!x.hasFile }));
    const used = [...new Set(items.map((x) => x.category))];
    // Caixa em dinheiro: entrou − pago em dinheiro = sobra. Transferências e faturas sem forma de pagamento ficam à parte.
    const soma = (f) => items.filter(f).reduce((s, x) => s + x.amountCents, 0);
    const ci = cashIn();
    const spent = soma((x) => x.pay === 'cash');
    const cash = { inCents: ci.amountCents, note: ci.note, spentCents: spent, leftCents: ci.amountCents - spent, transferCents: soma((x) => x.pay === 'transfer'), unknownCents: soma((x) => !x.pay), unknownN: items.filter((x) => !x.pay).length };
    // Fines deductions: conta à parte, a pagar à ITF (não entra nas despesas nem na caixa)
    const comMulta = items.filter((x) => x.finesCents > 0);
    const fines = { cents: comMulta.reduce((s, x) => s + x.finesCents, 0), n: comMulta.length };
    return { acc: true, items, cash, fines, categories: [...ACC_CATEGORIES, ...used.filter((c) => !ACC_CATEGORIES.some((d) => d.toLowerCase() === c.toLowerCase()))] };
  }

  function readItem(x, cur = {}) {
    const date = x.date != null ? String(x.date) : cur.date;
    const amount = x.amountCents != null ? Number(x.amountCents) : cur.amount_cents;
    const category = x.category != null ? clean(x.category, 60) : cur.category;
    const note = x.note != null ? clean(x.note, 200) : (cur.note || '');
    if (!validDate(date)) return { error: 'acc_date_invalid' };
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10_000_000_00) return { error: 'acc_amount_invalid' };
    if (!category) return { error: 'acc_category_required' };
    const pay = x.pay !== undefined ? (x.pay || null) : (cur.pay || null);
    if (pay !== null && pay !== 'cash' && pay !== 'transfer') return { error: 'acc_pay_invalid' };
    const fines = x.finesCents !== undefined ? Number(x.finesCents || 0) : (cur.fines_cents || 0);
    if (!Number.isInteger(fines) || fines < 0 || fines > 10_000_000_00) return { error: 'acc_fines_invalid' };
    // junta ao motivo já existente se só mudar nas maiúsculas
    const known = [...ACC_CATEGORIES, ...sql.all('SELECT DISTINCT category FROM acc_items').map((r) => r.category)];
    const same = known.find((c) => c.toLowerCase() === category.toLowerCase());
    return { date, amount, category: same || category, note, pay, fines };
  }

  // Só o staff chega aqui (o núcleo confirma a sessão); além disso, é preciso o código da contabilidade.
  async function staffApi(request, m, p, ip) {
    if (!p.startsWith('/api/staff/acc')) return null;
    if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
    const code = String(request.headers.get('x-acc-code') || '').trim();
    if (!code || !sameText(await hash(code), getSetting(sql, 'acc_code_hash'))) { falhou(ip, code); return refuse(403, 'acc_bad_code'); }
    let mm;
    if (m === 'GET' && p === '/api/staff/acc') return json(200, view());

    if (m === 'POST' && p === '/api/staff/acc') {
      const b = await readJson(request);
      const list = Array.isArray(b.items) ? b.items : [];
      if (!list.length) return refuse(400, 'acc_nothing');
      const rows = [];
      for (let i = 0; i < list.length; i += 1) {
        const r = readItem(list[i] || {});
        if (r.error) return refuse(400, r.error, { line: i + 1 });
        rows.push(r);
      }
      const ids = [];
      sql.tx(() => {
        for (const r of rows) {
          sql.run('INSERT INTO acc_items(date, amount_cents, category, note, pay, fines_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', r.date, r.amount, r.category, r.note || null, r.pay, r.fines || null, isoNow());
          ids.push(sql.get('SELECT MAX(id) AS id FROM acc_items').id);
        }
      });
      log(sql, 'staff', 'contabilidade_faturas', { n: rows.length });
      return json(201, { ...view(), added: rows.length, ids });
    }
    // Fotografia ou PDF da fatura: PUT guarda (ou tira, com «file» vazio), GET devolve
    if ((m === 'PUT' || m === 'GET') && (mm = p.match(/^\/api\/staff\/acc\/(\d+)\/file$/))) {
      const cur = sql.get('SELECT id FROM acc_items WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      if (m === 'GET') {
        const f = sql.get('SELECT name, data FROM acc_files WHERE item_id = ?', cur.id);
        if (!f) return refuse(404, 'not_found');
        return json(200, { name: f.name, file: f.data });
      }
      const txt = await request.text();
      if (txt.length > MAX_FILE + 2000) return refuse(413, 'acc_file_too_large');
      let b;
      try { b = JSON.parse(txt || '{}'); } catch { return refuse(400, 'bad_json'); }
      const data = String(b.file || '');
      sql.run('DELETE FROM acc_files WHERE item_id = ?', cur.id);
      if (data) {
        if (!/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(data)) return refuse(400, 'acc_file_invalid');
        sql.run('INSERT INTO acc_files(item_id, name, data, created_at) VALUES (?, ?, ?, ?)', cur.id, clean(b.name, 120) || null, data, isoNow());
      }
      log(sql, 'staff', data ? 'contabilidade_ficheiro' : 'contabilidade_ficheiro_tirado', { id: cur.id });
      return json(200, view());
    }
    if ((m === 'PATCH' || m === 'DELETE') && (mm = p.match(/^\/api\/staff\/acc\/(\d+)$/))) {
      const cur = sql.get('SELECT * FROM acc_items WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      if (m === 'DELETE') {
        sql.run('UPDATE acc_items SET cancelled_at = ? WHERE id = ?', isoNow(), cur.id);
        log(sql, 'staff', 'contabilidade_fatura_anulada', { id: cur.id });
        return json(200, view());
      }
      const r = readItem(await readJson(request), cur);
      if (r.error) return refuse(400, r.error, { line: 1 });
      sql.run('UPDATE acc_items SET date = ?, amount_cents = ?, category = ?, note = ?, pay = ?, fines_cents = ? WHERE id = ?', r.date, r.amount, r.category, r.note || null, r.pay, r.fines || null, cur.id);
      log(sql, 'staff', 'contabilidade_fatura_alterada', { id: cur.id });
      return json(200, view());
    }
    // Dinheiro que entrou em caixa (valor e descrição)
    if (m === 'POST' && p === '/api/staff/acc/cash') {
      const b = await readJson(request);
      const amount = Number(b.amountCents);
      if (!Number.isInteger(amount) || amount < 0 || amount > 10_000_000_00) return refuse(400, 'acc_amount_invalid', { line: 1 });
      setSetting(sql, 'acc_cash', JSON.stringify({ amountCents: amount, note: clean(b.note, 200) }));
      log(sql, 'staff', 'contabilidade_dinheiro_entrada', { amountCents: amount });
      return json(200, view());
    }
    if (m === 'POST' && p === '/api/staff/acc/code') {
      const b = await readJson(request);
      const novo = String(b.code || '').trim();
      if (!/^[A-Za-z0-9]{4,20}$/.test(novo)) return refuse(400, 'acc_code_invalid');
      setSetting(sql, 'acc_code_hash', await hash(novo));
      log(sql, 'staff', 'contabilidade_codigo_novo');
      return json(200, view());
    }
    return refuse(404, 'not_found');
  }

  return { staffApi };
}
