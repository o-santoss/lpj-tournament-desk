// Módulos próprios de cada torneio, criados pelo gestor da plataforma (cfg.custom):
//   «info»    — uma página de informação que o diretor de prova escreve (hotel, restaurantes, regras…);
//   «pedidos» — a jogadora (ou a pessoa da equipa) pede uma das opções (toalha, encordoação, lavandaria…) e a
//               organização marca «tratado» ou «recusado», com resposta.
// Nada se apaga: um pedido cancelado ou recusado fica no histórico.
//   GET  /api/mod/:id                        página do módulo, com os pedidos de quem está a ver
//   POST /api/mod/:id/requests               { option, qty, note }
//   POST /api/mod/:id/requests/:rid/cancel   a própria pessoa, enquanto está pendente
//   GET  /api/staff/mod/:id                  tudo, para o diretor
//   POST /api/staff/mod/:id                  { text, options }
//   POST /api/staff/mod/:id/requests/:rid    { status: done|declined|pending, reply }
import { cfg } from './ctx.js';
import { isoNow } from './time.js';
import { log } from './db.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const refuse = (status, code, params = {}) => json(status, { error: { code, params } });
const clean = (s, n) => String(s ?? '').replace(/\r/g, '').trim().slice(0, n);
const STATUS = ['pending', 'done', 'declined'];

export function makeCustom({ sql, who }) {
  sql.exec(`CREATE TABLE IF NOT EXISTS custom_content (
    module_id TEXT PRIMARY KEY,
    text TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS custom_requests (
    id INTEGER PRIMARY KEY,
    module_id TEXT NOT NULL,
    who_role TEXT NOT NULL,
    who_id INTEGER NOT NULL,
    who_name TEXT NOT NULL,
    option TEXT NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    reply TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    cancelled_at TEXT
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS creq_mod ON custom_requests(module_id, created_at)');

  const modOf = (id) => (cfg().custom || []).find((m) => m.id === id) || null;
  function content(id) {
    const r = sql.get('SELECT text, options FROM custom_content WHERE module_id = ?', id);
    let options = [];
    try { options = r ? JSON.parse(r.options) : []; } catch { options = []; }
    return { text: r ? r.text : '', options: Array.isArray(options) ? options : [] };
  }
  const pub = (m) => ({ id: m.id, name: m.name, type: m.type, pages: m.pages });
  const reqView = (r) => ({
    id: r.id, who: { role: r.who_role, name: r.who_name }, option: r.option, qty: r.qty, note: r.note || '',
    status: r.cancelled_at ? 'cancelled' : r.status, reply: r.reply || '', createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const pageOf = (w) => (w.role === 'player' ? 'j' : 'e');

  async function body(request) { try { return await request.json(); } catch { return {}; } }

  async function handle(request, isStaff) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    let mm;

    // ----- Diretor de prova -----
    if ((mm = p.match(/^\/api\/staff\/mod\/([a-z0-9-]+)(?:\/requests\/(\d+))?$/))) {
      if (!isStaff(request)) return refuse(401, 'login_required');
      const mod = modOf(mm[1]);
      if (!mod) return refuse(404, 'module_off', { module: mm[1] });
      if (m === 'POST' && !mm[2]) {
        const b = await body(request);
        const cur = content(mod.id);
        const text = 'text' in b ? clean(b.text, 8000) : cur.text;
        const options = 'options' in b ? (Array.isArray(b.options) ? b.options : String(b.options || '').split('\n')).map((x) => clean(x, 80)).filter(Boolean).slice(0, 40) : cur.options;
        sql.run('INSERT INTO custom_content(module_id, text, options, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(module_id) DO UPDATE SET text = excluded.text, options = excluded.options, updated_at = excluded.updated_at',
          mod.id, text, JSON.stringify(options), isoNow());
        log(sql, 'staff', 'modulo_proprio', { id: mod.id, options: options.length });
      }
      if (m === 'POST' && mm[2]) {
        const b = await body(request);
        const r = sql.get('SELECT * FROM custom_requests WHERE id = ? AND module_id = ?', Number(mm[2]), mod.id);
        if (!r || r.cancelled_at) return refuse(404, 'not_found');
        const status = STATUS.includes(b.status) ? b.status : r.status;
        sql.run('UPDATE custom_requests SET status = ?, reply = ?, updated_at = ? WHERE id = ?', status, 'reply' in b ? clean(b.reply, 300) : r.reply, isoNow(), r.id);
        log(sql, 'staff', 'pedido_tratado', { id: r.id, module: mod.id, status });
      }
      if (m !== 'GET' && m !== 'POST') return refuse(405, 'not_found');
      const all = sql.all('SELECT * FROM custom_requests WHERE module_id = ? ORDER BY created_at DESC, id DESC LIMIT 500', mod.id).map(reqView);
      return json(200, { module: pub(mod), ...content(mod.id), requests: all });
    }

    // ----- Jogadoras e equipa -----
    if (!(mm = p.match(/^\/api\/mod\/([a-z0-9-]+)(\/requests(?:\/(\d+)\/cancel)?)?$/))) return null;
    const mod = modOf(mm[1]);
    if (!mod) return refuse(404, 'module_off', { module: mm[1] });
    const w = who(request);
    if (!w || w.role === 'staff') return refuse(401, 'login_required');
    if (!(mod.pages || []).includes(pageOf(w))) return refuse(404, 'module_off', { module: mod.id });
    const mine = () => (w.id ? sql.all('SELECT * FROM custom_requests WHERE module_id = ? AND who_role = ? AND who_id = ? ORDER BY created_at DESC, id DESC LIMIT 50', mod.id, w.role, w.id).map(reqView) : []);
    if (m === 'GET' && !mm[2]) return json(200, { module: pub(mod), ...content(mod.id), mine: mine(), canRequest: mod.type === 'pedidos' && !!w.id });
    if (m === 'POST' && mm[2] && !mm[3]) {
      if (mod.type !== 'pedidos') return refuse(404, 'not_found');
      if (!w.id) return refuse(401, 'bad_code'); // o código geral da equipa só vê; para pedir é o código pessoal
      const b = await body(request);
      const opts = content(mod.id).options;
      const option = clean(b.option, 80);
      if (!opts.includes(option)) return refuse(409, 'mod_option_invalid');
      const qty = Math.max(1, Math.min(20, Math.floor(Number(b.qty) || 1)));
      const pend = sql.get("SELECT COUNT(*) AS n FROM custom_requests WHERE module_id = ? AND who_role = ? AND who_id = ? AND status = 'pending' AND cancelled_at IS NULL", mod.id, w.role, w.id).n;
      if (pend >= 5) return refuse(409, 'mod_too_many');
      const now = isoNow();
      sql.run('INSERT INTO custom_requests(module_id, who_role, who_id, who_name, option, qty, note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        mod.id, w.role, w.id, w.name, option, qty, clean(b.note, 300) || null, 'pending', now, now);
      log(sql, `${w.role === 'player' ? 'jogadora' : 'equipa'}:${w.id}`, 'pedido', { module: mod.id, option, qty });
      return json(201, { module: pub(mod), ...content(mod.id), mine: mine(), canRequest: true });
    }
    if (m === 'POST' && mm[3]) {
      const r = sql.get('SELECT * FROM custom_requests WHERE id = ? AND module_id = ? AND who_role = ? AND who_id = ?', Number(mm[3]), mod.id, w.role, w.id || -1);
      if (!r || r.cancelled_at) return refuse(404, 'not_found');
      if (r.status !== 'pending') return refuse(409, 'mod_not_pending');
      sql.run('UPDATE custom_requests SET cancelled_at = ?, updated_at = ? WHERE id = ?', isoNow(), isoNow(), r.id);
      return json(200, { module: pub(mod), ...content(mod.id), mine: mine(), canRequest: true });
    }
    return refuse(404, 'not_found');
  }

  return { handle };
}
