// Treinadores (pedido do Luís a 19/11/2026). O diretor do torneio cria o treinador com o nome e, obrigatoriamente, a
// jogadora ou as jogadoras de quem ele é responsável. O treinador entra na página das jogadoras com o seu código, escolhe
// por quem está a marcar e vê e marca tudo o que essa jogadora vê e marca (treinos, shuttle), sempre com as regras dela.
// O que marca fica em nome da jogadora, com a nota de que foi o treinador (colunas by_coach).
//
// Endereços do diretor do torneio (sessão do painel):
//   GET/POST /api/staff/coaches              lista e cria (nome + jogadoras)
//   PATCH    /api/staff/coaches/:id          nome, jogadoras, novo código, ativo
//   DELETE   /api/staff/coaches/:id          exclui (o código deixa de entrar; fica escondido para o histórico)
//   POST     /api/staff/coaches/:id/invited  marca o convite como copiado
import { newCode, log } from './db.js';
import { isoNow } from './time.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS coaches (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    invited_at TEXT,
    first_login_at TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS coach_players (
    coach_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    PRIMARY KEY (coach_id, player_id)
  )`,
  'CREATE INDEX IF NOT EXISTS cp_player ON coach_players(player_id)',
];

const cleanName = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);

export function makeCoaches({ sql, json, refuse, readJson }) {
  for (const s of SCHEMA) sql.exec(s);

  const get = (id) => (id ? sql.get('SELECT * FROM coaches WHERE id = ? AND deleted_at IS NULL', id) : null);
  const byCode = (code) => (code ? sql.get('SELECT * FROM coaches WHERE code = ? AND deleted_at IS NULL', code) : null);
  const nameOf = (id) => (id ? sql.get('SELECT name FROM coaches WHERE id = ?', id)?.name || '' : '');
  // Jogadoras de um treinador que ainda podem ser usadas (ativas e não excluídas)
  const playersOf = (id) => sql.all(
    `SELECT p.id, p.name FROM coach_players cp JOIN players p ON p.id = cp.player_id
     WHERE cp.coach_id = ? AND p.active = 1 AND p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE`, id,
  );

  function list() {
    const rows = sql.all('SELECT * FROM coaches WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE');
    const links = sql.all(
      `SELECT cp.coach_id, p.id, p.name, p.active FROM coach_players cp JOIN players p ON p.id = cp.player_id
       WHERE p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE`,
    );
    return rows.map((c) => ({
      id: c.id, name: c.name, code: c.code, active: c.active,
      invitedAt: c.invited_at || null, firstLogin: c.first_login_at || null,
      players: links.filter((l) => l.coach_id === c.id).map((l) => ({ id: l.id, name: l.name, active: l.active })),
    }));
  }

  // Jogadoras escolhidas para o treinador: pelo menos uma, todas existentes e não excluídas
  function readPlayers(raw) {
    const ids = [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter(Number.isInteger))];
    if (!ids.length) return { error: 'coach_players_required' };
    for (const id of ids) {
      if (!sql.get('SELECT 1 AS x FROM players WHERE id = ? AND deleted_at IS NULL', id)) return { error: 'player_not_found' };
    }
    return { ids };
  }
  function setPlayers(coachId, ids) {
    sql.run('DELETE FROM coach_players WHERE coach_id = ?', coachId);
    for (const pid of ids) sql.run('INSERT OR IGNORE INTO coach_players(coach_id, player_id) VALUES (?, ?)', coachId, pid);
  }
  const view = () => json(200, { coaches: list() });

  async function staffApi(request, m, p) {
    if (p === '/api/staff/coaches') {
      if (m === 'GET') return view();
      if (m === 'POST') {
        const b = await readJson(request);
        const name = cleanName(b.name);
        if (!name) return refuse(400, 'coach_name_required');
        const r = readPlayers(b.players);
        if (r.error) return refuse(400, r.error);
        sql.tx(() => {
          const id = sql.get('INSERT INTO coaches(name, code, active, created_at) VALUES (?, ?, 1, ?) RETURNING id', name, newCode(sql), isoNow()).id;
          setPlayers(id, r.ids);
          log(sql, 'staff', 'treinador_novo', { id, name, players: r.ids });
        });
        return json(201, { coaches: list() });
      }
      return null;
    }
    const mm = p.match(/^\/api\/staff\/coaches\/(\d+)(\/invited)?$/);
    if (!mm) return null;
    const cur = get(Number(mm[1]));
    if (!cur) return refuse(404, 'coach_not_found');
    if (mm[2]) {
      if (m !== 'POST') return null;
      sql.run('UPDATE coaches SET invited_at = ? WHERE id = ?', isoNow(), cur.id);
      return view();
    }
    if (m === 'PATCH') {
      const b = await readJson(request);
      const name = b.name != null ? cleanName(b.name) : cur.name;
      if (!name) return refuse(400, 'coach_name_required');
      let ids = null;
      if (b.players != null) {
        const r = readPlayers(b.players);
        if (r.error) return refuse(400, r.error);
        ids = r.ids;
      }
      const active = b.active != null ? (b.active ? 1 : 0) : cur.active;
      const code = b.newCode ? newCode(sql) : cur.code;
      sql.tx(() => {
        sql.run('UPDATE coaches SET name = ?, active = ?, code = ? WHERE id = ?', name, active, code, cur.id);
        if (ids) setPlayers(cur.id, ids);
        // código novo ou treinador desativado: quem estava dentro com o código antigo sai
        if (b.newCode || !active) sql.run('DELETE FROM sessions WHERE coach_id = ?', cur.id);
      });
      log(sql, 'staff', 'treinador_alterado', { id: cur.id, name, active, newCode: !!b.newCode, players: ids || undefined });
      return view();
    }
    if (m === 'DELETE') {
      sql.tx(() => {
        sql.run('DELETE FROM sessions WHERE coach_id = ?', cur.id);
        sql.run('DELETE FROM coach_players WHERE coach_id = ?', cur.id);
        // fica a linha escondida: os treinos que ele marcou continuam a dizer quem os marcou
        sql.run('UPDATE coaches SET active = 0, deleted_at = ? WHERE id = ?', isoNow(), cur.id);
      });
      log(sql, 'staff', 'treinador_excluido', { id: cur.id, name: cur.name });
      return view();
    }
    return null;
  }

  return { get, byCode, nameOf, playersOf, list, staffApi };
}
