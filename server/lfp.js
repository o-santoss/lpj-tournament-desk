// «Procuro parceiro/a» (pedido do Luís a 21/11/2026, «não compliques»): o/a jogador/a carrega em «Procuro parceiro/a» e
// o nome aparece numa lista que todos/as os/as jogadores/as do torneio veem. Outro/a carrega em «Quero treinar» e é match:
// o pedido sai da lista e abre-se um chat só entre os dois, para combinarem a hora (depois marcam o campo na Agenda).
// O diretor liga ou desliga nas «Regras do torneio» (definição rule_lfp; desligado por omissão). Precisa do módulo «campos».
// O diretor não lê as conversas; o registo (log) guarda só os matches, nunca o texto das mensagens.
//
// Endereços (sessão de jogador/a; o treinador age pelo/a jogador/a escolhido/a):
//   GET    /api/lfp                lista, o meu pedido e as minhas conversas
//   POST   /api/lfp                «Procuro parceiro/a»
//   DELETE /api/lfp                «Já não procuro»
//   POST   /api/lfp/:id/accept     «Quero treinar» → match e chat
//   GET    /api/lfp/chats/:id      mensagens (marca como lidas)
//   POST   /api/lfp/chats/:id      enviar mensagem { text }
import { log } from './db.js';
import { isoNow } from './time.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS lfp_requests (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    closed_at TEXT,
    closed_reason TEXT,
    match_id INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS lfp_req_player ON lfp_requests(player_id, closed_at)',
  `CREATE TABLE IF NOT EXISTS lfp_matches (
    id INTEGER PRIMARY KEY,
    a INTEGER NOT NULL,
    b INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lfp_messages (
    id INTEGER PRIMARY KEY,
    match_id INTEGER NOT NULL,
    sender INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS lfp_msg_match ON lfp_messages(match_id, id)',
  `CREATE TABLE IF NOT EXISTS lfp_reads (
    match_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    last_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (match_id, player_id)
  )`,
];

export function makeLfp({ sql, json, refuse, readJson, isOn }) {
  for (const q of SCHEMA) sql.exec(q);

  const nameOf = (id) => sql.get('SELECT name FROM players WHERE id = ?', id)?.name || '';
  const openOf = (pid) => sql.get('SELECT * FROM lfp_requests WHERE player_id = ? AND closed_at IS NULL', pid);
  const close = (id, reason, matchId = null) => sql.run(
    'UPDATE lfp_requests SET closed_at = ?, closed_reason = ?, match_id = ? WHERE id = ?', isoNow(), reason, matchId, id,
  );

  function chatsOf(pid) {
    return sql.all('SELECT * FROM lfp_matches WHERE a = ? OR b = ? ORDER BY id DESC', pid, pid).map((mt) => {
      const other = mt.a === pid ? mt.b : mt.a;
      const last = sql.get('SELECT sender, text, created_at FROM lfp_messages WHERE match_id = ? ORDER BY id DESC LIMIT 1', mt.id);
      const read = sql.get('SELECT last_id FROM lfp_reads WHERE match_id = ? AND player_id = ?', mt.id, pid)?.last_id || 0;
      const unread = sql.get('SELECT COUNT(*) n FROM lfp_messages WHERE match_id = ? AND sender != ? AND id > ?', mt.id, pid, read).n;
      return {
        id: mt.id, with: { id: other, name: nameOf(other) }, at: mt.created_at, unread,
        last: last ? { text: last.text.slice(0, 120), at: last.created_at, mine: last.sender === pid } : null,
      };
    });
  }

  function view(pid) {
    const open = sql.all(
      `SELECT r.id, r.player_id, r.created_at, p.name FROM lfp_requests r JOIN players p ON p.id = r.player_id
       WHERE r.closed_at IS NULL AND p.active = 1 ORDER BY r.id`,
    );
    const mine = open.find((r) => r.player_id === pid) || null;
    return {
      mine: mine ? { id: mine.id, at: mine.created_at } : null,
      open: open.filter((r) => r.player_id !== pid).map((r) => ({ id: r.id, name: r.name, at: r.created_at })),
      chats: chatsOf(pid),
    };
  }

  function chat(mt, pid) {
    const msgs = sql.all('SELECT id, sender, text, created_at FROM lfp_messages WHERE match_id = ? ORDER BY id', mt.id);
    const lastId = msgs.length ? msgs[msgs.length - 1].id : 0;
    sql.run(
      `INSERT INTO lfp_reads(match_id, player_id, last_id) VALUES (?, ?, ?)
       ON CONFLICT(match_id, player_id) DO UPDATE SET last_id = excluded.last_id`, mt.id, pid, lastId,
    );
    const other = mt.a === pid ? mt.b : mt.a;
    return { id: mt.id, with: { id: other, name: nameOf(other) }, messages: msgs.map((x) => ({ id: x.id, mine: x.sender === pid, text: x.text, at: x.created_at })) };
  }

  // Devolve a resposta, ou null se o endereço não for deste módulo
  async function player(m, p, request, me, actor) {
    if (p !== '/api/lfp' && !p.startsWith('/api/lfp/')) return null;
    if (!isOn()) return refuse(404, 'lfp_off');
    let mm;
    if (m === 'GET' && p === '/api/lfp') return json(200, view(me.id));
    if (m === 'POST' && p === '/api/lfp') {
      if (!openOf(me.id)) {
        sql.run('INSERT INTO lfp_requests(player_id, created_at) VALUES (?, ?)', me.id, isoNow());
        log(sql, actor, 'parceiro_procura');
      }
      return json(200, view(me.id));
    }
    if (m === 'DELETE' && p === '/api/lfp') {
      const r = openOf(me.id);
      if (r) { close(r.id, 'removed'); log(sql, actor, 'parceiro_ja_nao_procura'); }
      return json(200, view(me.id));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/lfp\/(\d+)\/accept$/))) {
      const out = sql.tx(() => {
        const r = sql.get('SELECT * FROM lfp_requests WHERE id = ?', Number(mm[1]));
        if (!r || r.closed_at) return { err: 'lfp_gone' };
        if (r.player_id === me.id) return { err: 'lfp_self' };
        const other = sql.get('SELECT active FROM players WHERE id = ?', r.player_id);
        if (!other || !other.active) return { err: 'lfp_gone' };
        const mt = sql.get('INSERT INTO lfp_matches(a, b, created_at) VALUES (?, ?, ?) RETURNING id', r.player_id, me.id, isoNow());
        close(r.id, 'match', mt.id);
        // quem aceitou também deixa de estar à procura
        const mine = openOf(me.id);
        if (mine) close(mine.id, 'match', mt.id);
        return { id: mt.id };
      });
      if (out.err) return refuse(409, out.err);
      log(sql, actor, 'parceiro_match', { match: out.id });
      return json(200, { ...view(me.id), chat: out.id });
    }
    if ((mm = p.match(/^\/api\/lfp\/chats\/(\d+)$/)) && (m === 'GET' || m === 'POST')) {
      const mt = sql.get('SELECT * FROM lfp_matches WHERE id = ?', Number(mm[1]));
      if (!mt || (mt.a !== me.id && mt.b !== me.id)) return refuse(404, 'lfp_chat_not_found');
      if (m === 'POST') {
        const b = await readJson(request);
        const text = String(b.text ?? '').replace(/\r/g, '').trim().slice(0, 500);
        if (!text) return refuse(400, 'lfp_text_required');
        sql.run('INSERT INTO lfp_messages(match_id, sender, text, created_at) VALUES (?, ?, ?, ?)', mt.id, me.id, text, isoNow());
      }
      return json(200, chat(mt, me.id));
    }
    return refuse(404, 'not_found');
  }

  // Para o separador: quantos/as estão à procura e mensagens por ler (null = desligado)
  function badge(pid) {
    if (!isOn()) return null;
    const v = view(pid);
    return { open: v.open.length, unread: v.chats.reduce((n, c) => n + c.unread, 0), mine: !!v.mine };
  }

  return { player, badge };
}
