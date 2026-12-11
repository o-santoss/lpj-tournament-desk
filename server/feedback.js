// Opinião sobre a app: jogadoras e staff dão 1 a 5 estrelas e, se quiserem, um comentário.
// A organização liga o pedido quando quiser (depois de as pessoas usarem a app uns dias) e vê as respostas no painel.
import { isoNow } from './time.js';
import { getSetting, setSetting, log } from './db.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS feedback (
    role TEXT NOT NULL CHECK (role IN ('player', 'team')),
    person_id INTEGER NOT NULL,
    stars INTEGER NOT NULL,
    comment TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (role, person_id)
  )`,
];
const clean = (v, max) => String(v ?? '').trim().replace(/[ \t]+/g, ' ').slice(0, max);

export function makeFeedback({ sql, json, refuse, readJson, bloqueado, falhou, teamByCode }) {
  for (const s of SCHEMA) sql.exec(s);
  const on = () => getSetting(sql, 'feedback_on') === '1';

  // Quem está a responder: jogadora com sessão, ou pessoa do staff com o seu código individual
  function who(request, s) {
    if (s && s.role === 'player') return { role: 'player', id: s.player.id };
    const code = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
    const p = code ? teamByCode(code) : null;
    return p ? { role: 'team', id: p.id } : null;
  }
  const mine = (w) => sql.get('SELECT stars, comment FROM feedback WHERE role = ? AND person_id = ?', w.role, w.id) || null;

  function staffView() {
    const rows = sql.all(
      `SELECT f.role, f.person_id AS personId, f.stars, f.comment, f.updated_at AS at,
              CASE f.role WHEN 'player' THEN (SELECT name FROM players WHERE id = f.person_id)
                          ELSE (SELECT name FROM team_people WHERE id = f.person_id) END AS name
       FROM feedback f ORDER BY f.updated_at DESC`,
    );
    return { feedback: true, on: on(), items: rows };
  }

  async function api(request, m, p, ip, s) {
    if (p === '/api/feedback') {
      if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
      const w = who(request, s);
      if (!w) return refuse(401, 'login_required');
      if (m === 'GET') return json(200, { on: on(), mine: mine(w) });
      if (m === 'POST') {
        if (!on() && !mine(w)) return refuse(409, 'feedback_closed');
        const b = await readJson(request);
        const stars = Number(b.stars);
        if (!Number.isInteger(stars) || stars < 1 || stars > 5) return refuse(400, 'feedback_stars');
        const comment = clean(b.comment, 1000);
        sql.run(
          `INSERT INTO feedback(role, person_id, stars, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(role, person_id) DO UPDATE SET stars = excluded.stars, comment = excluded.comment, updated_at = excluded.updated_at`,
          w.role, w.id, stars, comment || null, isoNow(), isoNow(),
        );
        log(sql, w.role === 'player' ? 'player' : 'team', 'opiniao', { id: w.id, stars });
        return json(200, { on: on(), mine: mine(w) });
      }
      return refuse(404, 'not_found');
    }
    if (p.startsWith('/api/staff/feedback')) {
      if (!s || s.role !== 'staff') return refuse(s ? 403 : 401, s ? 'not_allowed' : 'login_required');
      if (m === 'GET' && p === '/api/staff/feedback') return json(200, staffView());
      if (m === 'POST' && p === '/api/staff/feedback/on') {
        const b = await readJson(request);
        setSetting(sql, 'feedback_on', b.on ? '1' : '0');
        log(sql, 'staff', b.on ? 'opinioes_ligadas' : 'opinioes_desligadas');
        return json(200, staffView());
      }
      return refuse(404, 'not_found');
    }
    return null;
  }
  return { api };
}
