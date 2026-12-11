// Competição dos torneios sociais (pedido do Luís a 8/12/2026, como as provas do Tietennis): inscritos com código,
// quadros por nível (eliminatória ou grupos, singulares ou pares), sorteio automático ou à mão (Quadro B), ordem de
// jogos (dia × campo × hora, os jogos arrastam-se para o sítio) e resultados (o vencedor passa sozinho à ronda seguinte).
// Tudo o que é da prova fica público (quadros, ordem de jogos, jogadores/as e informação); o código serve para o resto
// (campos de treino, shuttle…) e para o/a jogador/a se inscrever nos pares com a sua dupla.
// Quem gere a prova: o diretor do torneio e os códigos de arbitragem (juiz-árbitro e árbitros). A arbitragem só faz
// quadros, sorteio, ordem de jogos e resultados; os inscritos, os códigos de arbitragem e a informação são do diretor.
// Nada se apaga de vez: inscrições anuladas, sorteios desfeitos e quadros arquivados ficam guardados.
//
//   GET  /api/pub/comp                          tudo o que é público
//   GET  /api/comp/me                            os jogos do/a jogador/a e as inscrições de pares abertas
//   POST /api/comp/pairs { draw, partner }       inscrição de pares (com a sessão do/a jogador/a)
//   DELETE /api/comp/pairs/:id                   anula a inscrição (enquanto não há sorteio)
//   POST /api/comp/arb/login { code } · /api/comp/arb/logout
//   GET  /api/staff/comp                         estado completo (diretor ou arbitragem)
//   …    /api/staff/comp/draws, /entries, /matches, /oop   quadros, sorteio, resultados, ordem de jogos
//   …    /api/staff/comp/people, /refs, /info             só o diretor
import { cfg } from './ctx.js';
import { LEVELS, stagePoints } from './circuito.js';
import { isoNow, nowMadeira } from './time.js';
import { log, newCode, newToken, sameText, getSetting, setSetting } from './db.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS comp_people (
    player_id INTEGER PRIMARY KEY,
    club TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS comp_draws (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('ko','rr')),
    pairs INTEGER NOT NULL DEFAULT 0,
    size INTEGER NOT NULL DEFAULT 0,
    groups INTEGER NOT NULL DEFAULT 1,
    layout TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','drawn')),
    published INTEGER NOT NULL DEFAULT 0,
    signup INTEGER NOT NULL DEFAULT 0,
    format TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    drawn_at TEXT,
    archived_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS comp_entries (
    id INTEGER PRIMARY KEY,
    draw_id INTEGER NOT NULL,
    p1 INTEGER NOT NULL,
    p2 INTEGER,
    seed INTEGER,
    by_role TEXT NOT NULL,
    by_player INTEGER,
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    cancelled_by TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS ce_draw ON comp_entries(draw_id) WHERE cancelled_at IS NULL',
  `CREATE TABLE IF NOT EXISTS comp_matches (
    id INTEGER PRIMARY KEY,
    draw_id INTEGER NOT NULL,
    round INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    grp INTEGER NOT NULL DEFAULT 0,
    e1 INTEGER,
    e2 INTEGER,
    winner INTEGER,
    score TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT '',
    day TEXT,
    court INTEGER,
    start INTEGER,
    result_by TEXT,
    updated_at TEXT NOT NULL,
    void_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS cm_draw ON comp_matches(draw_id) WHERE void_at IS NULL',
  'CREATE INDEX IF NOT EXISTS cm_slot ON comp_matches(day, start) WHERE void_at IS NULL',
  `CREATE TABLE IF NOT EXISTS comp_refs (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('ja','arb')),
    code TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    invited_at TEXT,
    first_login_at TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS comp_ref_sessions (
    token TEXT PRIMARY KEY,
    ref_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
];

// Ordem de jogos (pedido do Luís a 8/12/2026): cada jogo tem hora de início e duração. Por omissão os jogos duram 1h30
// (a organização muda a pré-definição para 1h, 45 min…) e o calendário de cada dia vai das 09:00 às 21:00.
export const DEFAULT_DUR = 90;
export const DEFAULT_HOURS = { from: 540, to: 1260 };
const DURS = [30, 45, 60, 75, 90, 105, 120, 150, 180];
const played0 = (m) => ['score', 'wo', 'ret'].includes(m.outcome);
// Arruma um campo de um dia: os jogos ficam pela hora de início e o que começar antes de o anterior acabar passa para
// a seguir (os jogos já jogados não mexem). first: o jogo acabado de pôr fica à frente de outro que comece à mesma hora.
export function settle(list, first, durOf) {
  const ms = [...list].sort((a, b) => a.start - b.start || (a.id === first ? -1 : b.id === first ? 1 : a.id - b.id));
  const moved = [];
  let end = -1;
  for (const x of ms) {
    if (!played0(x) && x.start < end) { moved.push({ id: x.id, start: end }); x.start = end; }
    end = Math.max(end, x.start + durOf(x));
  }
  return moved;
}
const SIZES = [2, 4, 8, 16, 32, 64, 128];

class Refusal extends Error { constructor(code, params = {}, status = 409) { super(code); this.code = code; this.params = params; this.status = status; } }
const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const refuse = (status, code, params = {}) => json(status, { error: { code, params } });
const clean = (s, n) => String(s ?? '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
const oneLine = (s, n) => clean(s, n).replace(/\s+/g, ' ');

// ----- Contas do sorteio (sem base de dados: testam-se à parte) -----

function randomInt(max) {
  const lim = Math.floor(0x100000000 / max) * max;
  const a = new Uint32Array(1);
  for (;;) { crypto.getRandomValues(a); if (a[0] < lim) return a[0] % max; }
}
export function shuffle(list, rnd = randomInt) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const sizeFor = (n) => SIZES.find((s) => s >= Math.max(2, n)) || 0;
// Cabeças de série permitidos: um quarto do quadro (no mínimo 2)
export const maxSeeds = (size) => Math.max(2, Math.floor(size / 4));

// Linhas do quadro → «posição virtual» (1 = 1.º cabeça de série). Os primeiros jogos são sempre x contra m+1-x, por isso
// os melhores só se encontram no fim; a metade de baixo fica ao contrário para o 2.º cabeça de série ficar na última linha.
export function bracketRanks(size) {
  let a = [1, 2];
  while (a.length < size) { const m = a.length * 2; a = a.flatMap((x) => [x, m + 1 - x]); }
  return size >= 4 ? [...a.slice(0, size / 2), ...a.slice(size / 2).reverse()] : a.slice(0, size);
}

// Grupos de cabeças de série que se sorteiam entre si: 1 · 2 · 3–4 · 5–8 · 9–16 · 17–32
const seedGroup = (k) => (k <= 2 ? [k, k] : [2 ** Math.ceil(Math.log2(k) - 1) + 1, 2 ** Math.ceil(Math.log2(k))]);

// Sorteio da eliminatória: entries = [{ id, seed }]. Devolve as linhas (id da inscrição, ou 0 = bye).
// Os byes ficam em frente aos primeiros cabeças de série; os cabeças de série do mesmo grupo sorteiam a linha entre si.
export function koDraw(entries, size = sizeFor(entries.length), rnd = randomInt) {
  if (!size || entries.length > size) throw new Refusal('comp_size_small', { n: entries.length, size });
  if (entries.length < 2) throw new Refusal('comp_few_entries');
  const ranks = bracketRanks(size);
  const lineOf = new Map(ranks.map((r, i) => [r, i]));
  const lines = new Array(size).fill(null);
  const n = entries.length;
  for (let r = n + 1; r <= size; r++) lines[lineOf.get(r)] = 0; // byes
  const seeds = entries.filter((e) => e.seed).sort((a, b) => a.seed - b.seed);
  if (seeds.length > maxSeeds(size)) throw new Refusal('comp_too_many_seeds', { max: maxSeeds(size) });
  const used = new Set();
  for (let i = 0; i < seeds.length;) {
    const [a, b] = seedGroup(i + 1);
    const grp = seeds.slice(i, b);
    const free = shuffle(Array.from({ length: b - a + 1 }, (_, k) => lineOf.get(a + k)).filter((l) => lines[l] === null), rnd);
    grp.forEach((e, k) => { lines[free[k]] = e.id; used.add(e.id); });
    i += grp.length;
  }
  const rest = shuffle(entries.filter((e) => !used.has(e.id)).map((e) => e.id), rnd);
  const empty = shuffle(lines.map((x, i) => (x === null ? i : -1)).filter((i) => i >= 0), rnd);
  rest.forEach((id, k) => { lines[empty[k]] = id; });
  return lines;
}

// Sorteio dos grupos: os cabeças de série em serpentina (A, B, C, C, B, A…), os outros ao acaso, grupos equilibrados
export function rrDraw(entries, groups, rnd = randomInt) {
  const g = Math.max(1, Math.min(16, Math.floor(groups) || 1));
  if (entries.length < 2 * g) throw new Refusal('comp_few_entries');
  const out = Array.from({ length: g }, () => []);
  const seeds = entries.filter((e) => e.seed).sort((a, b) => a.seed - b.seed);
  seeds.forEach((e, i) => { const lap = Math.floor(i / g); const k = i % g; out[lap % 2 ? g - 1 - k : k].push(e.id); });
  for (const e of shuffle(entries.filter((x) => !x.seed), rnd)) {
    const min = Math.min(...out.map((x) => x.length));
    const cand = out.map((x, i) => (x.length === min ? i : -1)).filter((i) => i >= 0);
    out[cand[rnd(cand.length)]].push(e.id);
  }
  return out;
}

// Todos contra todos (método do círculo): [{ round, e1, e2 }]
export function rrMatches(ids) {
  const a = [...ids];
  if (a.length % 2) a.push(null);
  const n = a.length;
  const out = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) { const x = a[i]; const y = a[n - 1 - i]; if (x && y) out.push({ round: r + 1, e1: x, e2: y }); }
    a.splice(1, 0, a.pop());
  }
  return out;
}

// Resultado escrito do lado de quem ganhou: «6-3 6-4», «6-4 3-6 10-8», «7-6(5) 6-2»
export function parseScore(score) {
  const sets = [];
  for (const m of String(score || '').replace(/\(\d+\)/g, '').matchAll(/(\d{1,2})\s*[-–/]\s*(\d{1,2})/g)) sets.push([Number(m[1]), Number(m[2])]);
  return sets;
}

// Classificação de um grupo: vitórias, depois diferença de sets, de jogos e sets ganhos
export function standings(ids, matches) {
  const row = new Map(ids.map((id) => [id, { entry: id, played: 0, won: 0, lost: 0, setsW: 0, setsL: 0, gamesW: 0, gamesL: 0 }]));
  for (const m of matches) {
    if (!m.winner || !row.has(m.e1) || !row.has(m.e2)) continue;
    const w = row.get(m.winner);
    const l = row.get(m.winner === m.e1 ? m.e2 : m.e1);
    w.played += 1; l.played += 1; w.won += 1; l.lost += 1;
    for (const [a, b] of parseScore(m.score)) {
      if (a > b) { w.setsW += 1; l.setsL += 1; } else if (b > a) { l.setsW += 1; w.setsL += 1; }
      // super tie-break (10-8) conta como um set e um jogo
      const [ga, gb] = a > 7 || b > 7 ? [a > b ? 1 : 0, b > a ? 1 : 0] : [a, b];
      w.gamesW += ga; w.gamesL += gb; l.gamesW += gb; l.gamesL += ga;
    }
  }
  return [...row.values()].sort((x, y) => y.won - x.won || (y.setsW - y.setsL) - (x.setsW - x.setsL) || (y.gamesW - y.gamesL) - (x.gamesW - x.gamesL) || y.setsW - x.setsW);
}

// ----- Módulo -----

export function makeComp({ sql, isStaff }) {
  for (const s of SCHEMA) sql.exec(s);
  // 8/12/2026: duração de cada jogo na ordem de jogos (minutos) e nível do quadro no Circuito Social de Níveis
  // e informação escrita pela organização por baixo de cada quadro (pedido do Luís a 8/12/2026)
  for (const q of ['ALTER TABLE comp_matches ADD COLUMN dur INTEGER', "ALTER TABLE comp_draws ADD COLUMN level TEXT NOT NULL DEFAULT ''", "ALTER TABLE comp_draws ADD COLUMN note TEXT NOT NULL DEFAULT ''"]) {
    try { sql.exec(q); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  }

  // códigos de arbitragem errados por IP: 30 diferentes em 10 minutos bloqueiam
  const erros = new Map();
  const bloqueado = (ip) => { const m = erros.get(ip); if (!m) return false; for (const [k, t] of m) if (Date.now() - t > 600000) m.delete(k); return m.size >= 30; };
  const falhou = (ip, code) => { if (!code) return; if (!erros.has(ip)) erros.set(ip, new Map()); erros.get(ip).set(code.slice(0, 30), Date.now()); };

  const token = (request) => { const h = request.headers.get('authorization') || ''; return h.startsWith('Bearer ') ? h.slice(7) : ''; };
  function refOf(request) {
    const tk = token(request);
    if (!tk) return null;
    const s = sql.get('SELECT ref_id, expires_at FROM comp_ref_sessions WHERE token = ?', tk);
    if (!s || s.expires_at < isoNow()) return null;
    const r = sql.get('SELECT id, name, role, active FROM comp_refs WHERE id = ? AND deleted_at IS NULL', s.ref_id);
    return r && r.active ? r : null;
  }
  // quem gere: «director» (sessão do painel) ou { ref } (código de arbitragem)
  function manager(request) {
    if (isStaff(request)) return { director: true, actor: 'staff' };
    const r = refOf(request);
    return r ? { director: false, ref: r, actor: `arbitragem:${r.id}` } : null;
  }
  function playerOf(request) {
    const tk = token(request);
    if (!tk) return null;
    const s = sql.get("SELECT player_id, expires_at FROM sessions WHERE token = ? AND role = 'player'", tk);
    if (!s || s.expires_at < isoNow()) return null;
    const p = sql.get('SELECT id, name, active FROM players WHERE id = ? AND deleted_at IS NULL', s.player_id);
    return p && p.active ? p : null;
  }

  // ----- leituras -----
  const people = () => {
    const club = new Map(sql.all('SELECT player_id, club FROM comp_people').map((r) => [r.player_id, r.club]));
    return sql.all('SELECT id, name, active FROM players WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE')
      .map((p) => ({ id: p.id, name: p.name, active: !!p.active, club: club.get(p.id) || '' }));
  };
  const drawRow = (id) => sql.get('SELECT * FROM comp_draws WHERE id = ? AND archived_at IS NULL', Number(id));
  const entriesOf = (drawId) => sql.all('SELECT * FROM comp_entries WHERE draw_id = ? AND cancelled_at IS NULL ORDER BY id', drawId);
  const matchesOf = (drawId) => sql.all('SELECT * FROM comp_matches WHERE draw_id = ? AND void_at IS NULL ORDER BY grp, round, idx', drawId);
  const layoutOf = (d) => { try { return JSON.parse(d.layout || 'null'); } catch { return null; } };
  const hasResults = (drawId) => !!sql.get("SELECT 1 AS x FROM comp_matches WHERE draw_id = ? AND void_at IS NULL AND outcome IN ('score','wo','ret') LIMIT 1", drawId);
  // horário de cada dia no calendário (das … às …); quem já tinha horas da versão anterior fica com a primeira e a última
  const hoursOf = (day) => {
    let h = null;
    try { h = (JSON.parse(getSetting(sql, 'comp_oop_hours') || '{}') || {})[day] || null; } catch { h = null; }
    if (!h) {
      try { const r = (JSON.parse(getSetting(sql, 'comp_oop_rows') || '{}') || {})[day]; if (Array.isArray(r) && r.length) h = { from: Math.min(...r), to: Math.max(...r) + DEFAULT_DUR }; } catch { h = null; }
    }
    return h || DEFAULT_HOURS;
  };
  const durPreset = () => { const n = Number(getSetting(sql, 'comp_oop_dur')); return DURS.includes(n) ? n : DEFAULT_DUR; };
  const durOf = (m) => m.dur || DEFAULT_DUR;
  // informação por baixo da ordem de jogos de cada dia (organização e arbitragem escrevem; aparece com o dia publicado)
  const dayNotes = () => { try { return JSON.parse(getSetting(sql, 'comp_oop_notes') || '{}') || {}; } catch { return {}; } };
  const pubDays = () => { try { return JSON.parse(getSetting(sql, 'comp_oop_pub') || '{}') || {}; } catch { return {}; } };
  const info = () => { try { return JSON.parse(getSetting(sql, 'comp_info') || '{}') || {}; } catch { return {}; } };

  const entryView = (e, pp) => ({ id: e.id, p1: pp.get(e.p1) || { id: e.p1, name: '?', club: '' }, p2: e.p2 ? pp.get(e.p2) || { id: e.p2, name: '?', club: '' } : null, seed: e.seed || null, by: e.by_role });
  const matchView = (m) => ({ id: m.id, draw: m.draw_id, round: m.round, idx: m.idx, grp: m.grp, e1: m.e1, e2: m.e2, winner: m.winner, score: m.score, outcome: m.outcome, day: m.day, court: m.court, start: m.start, dur: m.day ? durOf(m) : null });

  function drawView(d, pp) {
    const ms = matchesOf(d.id);
    const lay = layoutOf(d);
    const v = {
      id: d.id, name: d.name, kind: d.kind, pairs: !!d.pairs, size: d.size, groups: d.groups, status: d.status, published: !!d.published, level: d.level || '', note: d.note || '',
      signup: !!d.signup, format: d.format, layout: lay, entries: entriesOf(d.id).map((e) => entryView(e, pp)), matches: ms.map(matchView),
    };
    if (d.kind === 'rr' && d.status === 'drawn' && lay && Array.isArray(lay.groups)) v.standings = lay.groups.map((ids, g) => standings(ids, ms.filter((m) => m.grp === g)));
    return v;
  }
  // nomes de toda a gente que já esteve inscrita (também quem foi excluído/a depois, para o quadro não ficar com «?»)
  const ppMap = () => {
    const club = new Map(sql.all('SELECT player_id, club FROM comp_people').map((r) => [r.player_id, r.club]));
    return new Map(sql.all('SELECT id, name FROM players').map((p) => [p.id, { id: p.id, name: p.name, club: club.get(p.id) || '' }]));
  };

  function staffState(w) {
    const pp = ppMap();
    const draws = sql.all('SELECT * FROM comp_draws WHERE archived_at IS NULL ORDER BY id').map((d) => drawView(d, pp));
    const days = cfg().days;
    const pub = pubDays();
    return {
      role: w.director ? 'director' : w.ref.role, me: w.ref ? { name: w.ref.name, role: w.ref.role } : null,
      people: people(), draws,
      oop: Object.fromEntries(days.map((d) => [d, { ...hoursOf(d), published: !!pub[d], note: dayNotes()[d] || '' }])),
      oopDur: durPreset(), durs: DURS,
      info: info(),
      refs: w.director ? sql.all('SELECT * FROM comp_refs WHERE deleted_at IS NULL ORDER BY role, name COLLATE NOCASE').map((r) => ({ id: r.id, name: r.name, role: r.role, code: r.code, active: !!r.active, invitedAt: r.invited_at, firstLogin: r.first_login_at })) : [],
      now: nowMadeira(),
    };
  }

  function publicState() {
    const pp = ppMap();
    const all = sql.all('SELECT * FROM comp_draws WHERE archived_at IS NULL ORDER BY id');
    const shown = all.filter((d) => d.status === 'drawn' && d.published);
    const pub0 = pubDays();
    // o dia, a hora e o campo de um jogo só se veem quando esse dia da ordem de jogos está publicado
    const draws = shown.map((d) => drawView(d, pp)).map((v) => ({ ...v, matches: v.matches.map((x) => (x.day && pub0[x.day] ? x : { ...x, day: null, court: null, start: null })) }));
    // jogadores/as: quem está inscrito em algum quadro (com os nomes dos quadros)
    const inDraws = new Map();
    for (const d of all) for (const e of entriesOf(d.id)) for (const pid of [e.p1, e.p2].filter(Boolean)) {
      if (!inDraws.has(pid)) inDraws.set(pid, new Set());
      inDraws.get(pid).add(d.name);
    }
    const players = [...inDraws.entries()].map(([id, set]) => ({ name: (pp.get(id) || {}).name || '', club: (pp.get(id) || {}).club || '', draws: [...set] }))
      .filter((x) => x.name).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    const pub = pubDays();
    const okDraw = new Set(shown.map((d) => d.id));
    const oop = {};
    for (const day of cfg().days.filter((d) => pub[d])) {
      oop[day] = { ...hoursOf(day), note: dayNotes()[day] || '', matches: sql.all('SELECT * FROM comp_matches WHERE day = ? AND void_at IS NULL ORDER BY start, court', day).filter((m) => okDraw.has(m.draw_id)).map(matchView) };
    }
    return { draws, players, oop, info: info() };
  }

  // Etapa do Circuito Social de Níveis: pontos de cada jogador/a nos quadros com nível que estão na página pública
  function circuitState() {
    const pp = ppMap();
    const shown = sql.all("SELECT * FROM comp_draws WHERE archived_at IS NULL AND status = 'drawn' AND published = 1 ORDER BY id").map((d) => drawView(d, pp));
    return {
      draws: shown.map((d) => ({ id: d.id, name: d.name, level: d.level, kind: d.kind })),
      players: stagePoints(shown),
    };
  }

  // ----- quadros -----
  function readDrawInput(b, cur) {
    const name = 'name' in b || !cur ? oneLine(b.name, 60) : cur.name;
    if (!name) throw new Refusal('comp_draw_name', {}, 400);
    const kind = cur ? cur.kind : b.kind === 'rr' ? 'rr' : 'ko';
    const pairs = cur ? cur.pairs : b.pairs ? 1 : 0;
    const groups = 'groups' in b ? Math.max(1, Math.min(16, Math.floor(Number(b.groups)) || 1)) : cur ? cur.groups : 1;
    let size = cur ? cur.size : 0;
    if ('size' in b) { const s = Number(b.size); if (s && !SIZES.includes(s)) throw new Refusal('comp_size_invalid', {}, 400); size = s || 0; }
    return {
      name, kind, pairs, groups, size,
      format: 'format' in b ? clean(b.format, 200) : cur ? cur.format : '',
      signup: 'signup' in b ? (b.signup && pairs ? 1 : 0) : cur ? cur.signup : 0,
      published: 'published' in b ? (b.published ? 1 : 0) : cur ? cur.published : 0,
      // nível no Circuito Social de Níveis (só nas etapas do circuito); vazio = não dá pontos
      level: 'level' in b ? (LEVELS.includes(b.level) && cfg().circuit ? b.level : '') : cur ? cur.level || '' : '',
      note: 'note' in b ? clean(b.note, 2000) : cur ? cur.note || '' : '',
    };
  }

  // Linhas (eliminatória) ou grupos escritos à mão: só inscrições deste quadro, cada uma uma vez
  function checkLayout(d, lay) {
    const ids = new Set(entriesOf(d.id).map((e) => e.id));
    const seen = new Set();
    const okId = (x) => { if (!ids.has(x)) throw new Refusal('comp_entry_not_in_draw', {}, 400); if (seen.has(x)) throw new Refusal('comp_entry_twice', {}, 400); seen.add(x); };
    if (d.kind === 'ko') {
      const lines = Array.isArray(lay.lines) ? lay.lines : null;
      if (!lines || !SIZES.includes(lines.length)) throw new Refusal('comp_size_invalid', {}, 400);
      const out = lines.map((x) => (x === 0 || x === 'bye' ? 0 : x == null || x === '' ? null : Number(x)));
      for (const x of out) if (x) okId(x);
      return { lines: out };
    }
    const groups = Array.isArray(lay.groups) ? lay.groups.slice(0, 16).map((g) => (Array.isArray(g) ? g.map(Number).filter(Boolean) : [])) : null;
    if (!groups || !groups.length) throw new Refusal('comp_layout_incomplete', {}, 400);
    for (const g of groups) for (const x of g) okId(x);
    return { groups };
  }

  // Confirmar o quadro: criam-se os jogos (e os byes passam logo)
  function confirm(d, actor) {
    const lay = layoutOf(d);
    const now = isoNow();
    const ins = (round, idx, grp, e1, e2) => sql.get('INSERT INTO comp_matches(draw_id, round, idx, grp, e1, e2, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id', d.id, round, idx, grp, e1, e2, now).id;
    if (d.kind === 'ko') {
      if (!lay || !Array.isArray(lay.lines) || lay.lines.some((x) => x === null)) throw new Refusal('comp_layout_incomplete');
      const size = lay.lines.length;
      const R = Math.log2(size);
      for (let r = 1; r <= R; r++) for (let i = 0; i < size / 2 ** r; i++) ins(r, i, 0, r === 1 ? lay.lines[2 * i] || null : null, r === 1 ? lay.lines[2 * i + 1] || null : null);
      // byes da 1.ª ronda: quem não tem adversário passa; com bye dos dois lados o jogo fica vazio
      const first = sql.all('SELECT * FROM comp_matches WHERE draw_id = ? AND round = 1 AND void_at IS NULL ORDER BY idx', d.id);
      for (const m of first) {
        const b1 = lay.lines[2 * m.idx] === 0;
        const b2 = lay.lines[2 * m.idx + 1] === 0;
        if (!b1 && !b2) continue;
        const w = b1 && b2 ? null : b1 ? m.e2 : m.e1;
        sql.run("UPDATE comp_matches SET winner = ?, outcome = 'bye', updated_at = ? WHERE id = ?", w, now, m.id);
      }
      for (const m of sql.all('SELECT * FROM comp_matches WHERE draw_id = ? AND round = 1 AND void_at IS NULL ORDER BY idx', d.id)) if (m.outcome === 'bye') advance(d, m);
      sql.run('UPDATE comp_draws SET size = ? WHERE id = ?', size, d.id);
    } else {
      if (!lay || !Array.isArray(lay.groups) || lay.groups.some((g) => g.length < 2)) throw new Refusal('comp_layout_incomplete');
      lay.groups.forEach((g, gi) => rrMatches(g).forEach((m, i) => ins(m.round, i, gi, m.e1, m.e2)));
      sql.run('UPDATE comp_draws SET groups = ? WHERE id = ?', lay.groups.length, d.id);
    }
    sql.run("UPDATE comp_draws SET status = 'drawn', drawn_at = ?, published = 1 WHERE id = ?", now, d.id);
    log(sql, actor, 'quadro_confirmado', { draw: d.id, name: d.name });
  }

  // O vencedor passa para o jogo seguinte da eliminatória (linha de cima ou de baixo). Se do outro lado vier um jogo
  // vazio (bye dos dois lados, só num quadro feito à mão), passa logo outra vez; se deixar de haver vencedor, desfaz-se.
  function advance(d, m) {
    if (d.kind !== 'ko') return;
    const at = (r, i) => sql.get('SELECT * FROM comp_matches WHERE draw_id = ? AND round = ? AND idx = ? AND void_at IS NULL', d.id, r, i);
    const next = at(m.round + 1, Math.floor(m.idx / 2));
    if (!next) return;
    sql.run(`UPDATE comp_matches SET ${m.idx % 2 ? 'e2' : 'e1'} = ?, updated_at = ? WHERE id = ?`, m.winner || null, isoNow(), next.id);
    const n = at(next.round, next.idx);
    const dead = (i) => { const f = at(m.round, i); return !!f && f.outcome === 'bye' && !f.winner; };
    const d1 = dead(2 * n.idx);
    const d2 = dead(2 * n.idx + 1);
    let w;
    if (d1 && d2) w = null;
    else if (d1 && n.e2) w = n.e2;
    else if (d2 && n.e1) w = n.e1;
    else if (n.outcome === 'bye') w = undefined; // já não é bye: volta a ser um jogo por jogar
    else return;
    if (w === undefined) sql.run("UPDATE comp_matches SET winner = NULL, outcome = '', updated_at = ? WHERE id = ?", isoNow(), n.id);
    else sql.run("UPDATE comp_matches SET winner = ?, outcome = 'bye', updated_at = ? WHERE id = ?", w, isoNow(), n.id);
    advance(d, { ...n, winner: w || null });
  }

  function setResult(m, b, actor) {
    const d = drawRow(m.draw_id);
    if (!d || d.status !== 'drawn') throw new Refusal('not_found', {}, 404);
    if (m.outcome === 'bye') throw new Refusal('comp_match_bye');
    const next = d.kind === 'ko' ? sql.get('SELECT * FROM comp_matches WHERE draw_id = ? AND round = ? AND idx = ? AND void_at IS NULL', d.id, m.round + 1, Math.floor(m.idx / 2)) : null;
    const nextPlayed = next && ['score', 'wo', 'ret'].includes(next.outcome);
    if (b.clear) {
      if (nextPlayed && m.winner) throw new Refusal('comp_next_played');
      sql.tx(() => {
        sql.run("UPDATE comp_matches SET winner = NULL, score = '', outcome = '', result_by = ?, updated_at = ? WHERE id = ?", actor, isoNow(), m.id);
        if (m.winner) advance(d, { ...m, winner: null });
      });
      log(sql, actor, 'resultado_apagado', { match: m.id });
      return;
    }
    if (!m.e1 || !m.e2) throw new Refusal('comp_match_not_ready');
    const side = Number(b.winner);
    if (side !== 1 && side !== 2) throw new Refusal('comp_winner_required', {}, 400);
    const winner = side === 1 ? m.e1 : m.e2;
    const outcome = ['wo', 'ret'].includes(b.outcome) ? b.outcome : 'score';
    const score = outcome === 'wo' ? '' : oneLine(b.score, 60);
    if (outcome === 'score' && !parseScore(score).length) throw new Refusal('comp_score_invalid', {}, 400);
    if (nextPlayed && m.winner && m.winner !== winner) throw new Refusal('comp_next_played');
    sql.tx(() => {
      sql.run('UPDATE comp_matches SET winner = ?, score = ?, outcome = ?, result_by = ?, updated_at = ? WHERE id = ?', winner, score, outcome, actor, isoNow(), m.id);
      advance(d, { ...m, winner });
    });
    log(sql, actor, 'resultado', { match: m.id, winner, score, outcome });
  }

  // Ordem de jogos: pôr um jogo num campo, num dia e numa hora de início. Os jogos seguintes desse campo que fiquem
  // por cima passam para a seguir (vão-se ajustando). A mesma pessoa não pode ter dois jogos ao mesmo tempo.
  const peopleOf = (x) => { const ps = []; for (const e of [x.e1, x.e2].filter(Boolean)) { const r = sql.get('SELECT p1, p2 FROM comp_entries WHERE id = ?', e); if (r) ps.push(r.p1, ...(r.p2 ? [r.p2] : [])); } return ps; };
  function clash(x) {
    const mine = new Set(peopleOf(x));
    if (!mine.size || !x.day) return null;
    const a0 = x.start; const a1 = x.start + durOf(x);
    for (const y of sql.all('SELECT * FROM comp_matches WHERE day = ? AND void_at IS NULL AND start IS NOT NULL AND id != ?', x.day, x.id)) {
      if (y.start >= a1 || y.start + durOf(y) <= a0) continue;
      const hit = peopleOf(y).find((p) => mine.has(p));
      if (hit) return sql.get('SELECT name FROM players WHERE id = ?', hit)?.name || '';
    }
    return null;
  }
  // Numa eliminatória, um jogo só pode começar depois de acabarem os jogos de onde vêm os seus jogadores/as (pedido do
  // Luís a 8/12/2026): os quartos de final 1 vêm dos oitavos 1 e 2, por isso não podem ser ao mesmo tempo nem antes.
  const endOf = (x) => x.start + durOf(x);
  const before0 = (a, z) => a.day < z.day || (a.day === z.day && endOf(a) <= z.start); // «a» acaba antes de «z» começar
  function koCode(d, x) {
    const left = d.size / 2 ** (x.round - 1);
    const n = x.idx + 1;
    return left === 2 ? 'F' : left === 4 ? `MF${n}` : left === 8 ? `QF${n}` : left === 16 ? `OF${n}` : `R${left}-${n}`;
  }
  function orderClash(x) {
    const d = drawRow(x.draw_id);
    if (!d || d.kind !== 'ko' || !x.day) return null;
    const at = new Map(matchesOf(d.id).map((y) => [`${y.round}-${y.idx}`, y]));
    const feeders = [];
    for (const stack = [[x.round, x.idx]]; stack.length;) {
      const [r, i] = stack.pop();
      if (r <= 1) continue;
      for (const j of [i * 2, i * 2 + 1]) { const f = at.get(`${r - 1}-${j}`); if (f) { feeders.push(f); stack.push([r - 1, j]); } }
    }
    for (const f of feeders) if (f.day && f.outcome !== 'bye' && !played0(f) && !before0(f, x)) return { a: koCode(d, x), b: koCode(d, f), draw: d.name };
    for (let r = x.round + 1, i = Math.floor(x.idx / 2); at.get(`${r}-${i}`); i = Math.floor(i / 2), r += 1) {
      const g = at.get(`${r}-${i}`);
      if (g.day && !played0(g) && !played0(x) && !before0(x, g)) return { a: koCode(d, g), b: koCode(d, x), draw: d.name };
    }
    return null;
  }
  function schedule(m, b, actor) {
    if (m.outcome === 'bye') throw new Refusal('comp_match_bye');
    if (b.clear) {
      sql.run('UPDATE comp_matches SET day = NULL, court = NULL, start = NULL, updated_at = ? WHERE id = ?', isoNow(), m.id);
      log(sql, actor, 'ordem_tirado', { match: m.id });
      return;
    }
    const day = String(b.day || '');
    const court = Number(b.court);
    const start = Math.round(Number(b.start));
    if (!cfg().days.includes(day)) throw new Refusal('comp_day_invalid', {}, 400);
    if (!cfg().courts.includes(court)) throw new Refusal('comp_court_invalid', {}, 400);
    if (!Number.isFinite(start) || start < 0 || start > 1435 || start % 5) throw new Refusal('comp_time_invalid', {}, 400);
    // duração: a que vier no pedido; se não vier, a do jogo (se já estava marcado) ou a pré-definição
    let dur = 'dur' in b ? Math.round(Number(b.dur)) : m.day && m.dur ? m.dur : durPreset();
    if (!Number.isFinite(dur) || dur < 15 || dur > 300 || dur % 5) throw new Refusal('comp_dur_invalid', {}, 400);
    sql.run('UPDATE comp_matches SET day = ?, court = ?, start = ?, dur = ?, updated_at = ? WHERE id = ?', day, court, start, dur, isoNow(), m.id);
    const list = sql.all('SELECT * FROM comp_matches WHERE day = ? AND court = ? AND void_at IS NULL AND start IS NOT NULL', day, court);
    const moved = settle(list, m.id, durOf);
    for (const x of moved) {
      if (x.start + durOf(list.find((y) => y.id === x.id)) > 1440) throw new Refusal('comp_day_full');
      sql.run('UPDATE comp_matches SET start = ?, updated_at = ? WHERE id = ?', x.start, isoNow(), x.id);
    }
    const now = sql.get('SELECT * FROM comp_matches WHERE id = ?', m.id);
    const who = clash(now);
    if (who !== null) throw new Refusal('comp_player_busy', { name: who });
    const ord = played0(now) ? null : orderClash(now);
    if (ord) throw new Refusal('comp_order_clash', ord);
    log(sql, actor, 'ordem_jogo', { match: m.id, day, court, start: now.start, dur, moved: moved.length ? moved : undefined });
  }

  // ----- pedidos -----
  async function body(request) {
    const t = await request.text();
    if (t.length > 100_000) throw new Refusal('too_large', {}, 400);
    try { return t ? JSON.parse(t) : {}; } catch { throw new Refusal('bad_json', {}, 400); }
  }

  async function staffApi(request, m, p, w) {
    let mm;
    const st = () => json(200, staffState(w));
    if (m === 'GET' && p === '/api/staff/comp') return st();

    // inscritos, arbitragem e informação: só o diretor
    if (p.startsWith('/api/staff/comp/people') || p.startsWith('/api/staff/comp/refs') || p === '/api/staff/comp/info') {
      if (!w.director) return refuse(403, 'comp_director_only');
      if (m === 'POST' && p === '/api/staff/comp/people') {
        const b = await body(request);
        // uma linha por pessoa: «Nome; Clube» (o clube é opcional)
        const lines = (Array.isArray(b.lines) ? b.lines : String(b.lines || '').split('\n')).map((x) => String(x)).filter((x) => x.trim()).slice(0, 300);
        if (!lines.length) return refuse(400, 'names_required');
        sql.tx(() => {
          for (const l of lines) {
            const [nm, club] = l.split(/[;\t]/);
            const name = oneLine(nm, 80);
            if (!name) continue;
            const id = sql.get('INSERT INTO players(name, code, active, created_at) VALUES (?, ?, 1, ?) RETURNING id', name, newCode(sql), isoNow()).id;
            sql.run('INSERT INTO comp_people(player_id, club) VALUES (?, ?) ON CONFLICT(player_id) DO UPDATE SET club = excluded.club', id, oneLine(club, 60));
          }
        });
        log(sql, w.actor, 'inscritos_novos', { n: lines.length });
        return json(201, staffState(w));
      }
      if (m === 'PATCH' && (mm = p.match(/^\/api\/staff\/comp\/people\/(\d+)$/))) {
        const pl = sql.get('SELECT id FROM players WHERE id = ? AND deleted_at IS NULL', Number(mm[1]));
        if (!pl) return refuse(404, 'player_not_found');
        const b = await body(request);
        sql.run('INSERT INTO comp_people(player_id, club) VALUES (?, ?) ON CONFLICT(player_id) DO UPDATE SET club = excluded.club', pl.id, oneLine(b.club, 60));
        return st();
      }
      if (m === 'POST' && p === '/api/staff/comp/refs') {
        const b = await body(request);
        const name = oneLine(b.name, 80);
        if (!name) return refuse(400, 'names_required');
        sql.run('INSERT INTO comp_refs(name, role, code, active, created_at) VALUES (?, ?, ?, 1, ?)', name, b.role === 'ja' ? 'ja' : 'arb', refCode(), isoNow());
        log(sql, w.actor, 'arbitragem_nova', { name, role: b.role });
        return json(201, staffState(w));
      }
      if ((mm = p.match(/^\/api\/staff\/comp\/refs\/(\d+)(\/invited)?$/))) {
        const r = sql.get('SELECT * FROM comp_refs WHERE id = ? AND deleted_at IS NULL', Number(mm[1]));
        if (!r) return refuse(404, 'not_found');
        if (m === 'POST' && mm[2]) { sql.run('UPDATE comp_refs SET invited_at = ? WHERE id = ?', isoNow(), r.id); return st(); }
        if (m === 'PATCH') {
          const b = await body(request);
          const name = 'name' in b ? oneLine(b.name, 80) || r.name : r.name;
          const role = 'role' in b ? (b.role === 'ja' ? 'ja' : 'arb') : r.role;
          const active = 'active' in b ? (b.active ? 1 : 0) : r.active;
          const code = b.newCode ? refCode() : r.code;
          sql.run('UPDATE comp_refs SET name = ?, role = ?, active = ?, code = ? WHERE id = ?', name, role, active, code, r.id);
          if (b.newCode || !active) sql.run('DELETE FROM comp_ref_sessions WHERE ref_id = ?', r.id);
          log(sql, w.actor, 'arbitragem_alterada', { id: r.id, active, newCode: !!b.newCode });
          return st();
        }
        if (m === 'DELETE') {
          sql.run('UPDATE comp_refs SET deleted_at = ?, active = 0 WHERE id = ?', isoNow(), r.id);
          sql.run('DELETE FROM comp_ref_sessions WHERE ref_id = ?', r.id);
          log(sql, w.actor, 'arbitragem_excluida', { id: r.id, name: r.name });
          return st();
        }
      }
      if (m === 'POST' && p === '/api/staff/comp/info') {
        const b = await body(request);
        const out = {};
        for (const k of ['dates', 'venue', 'surface', 'ja', 'director', 'deadline', 'price', 'contact', 'balls']) out[k] = oneLine(b[k], 160);
        out.rules = clean(b.rules, 8000);
        setSetting(sql, 'comp_info', JSON.stringify(out));
        log(sql, w.actor, 'informacao_prova', {});
        return st();
      }
      return refuse(404, 'not_found');
    }

    // ----- quadros -----
    if (m === 'POST' && p === '/api/staff/comp/draws') {
      const x = readDrawInput(await body(request), null);
      if (sql.get('SELECT COUNT(*) AS n FROM comp_draws WHERE archived_at IS NULL').n >= 40) return refuse(409, 'comp_too_many_draws');
      // com o tamanho escolhido à mão, o quadro começa com as linhas vazias (ou os grupos vazios) para preencher
      const lay = x.kind === 'ko' ? (x.size ? { lines: new Array(x.size).fill(null) } : null) : { groups: Array.from({ length: x.groups }, () => []) };
      sql.run('INSERT INTO comp_draws(name, kind, pairs, size, groups, format, signup, published, layout, level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)', x.name, x.kind, x.pairs, x.size, x.groups, x.format, x.signup, lay ? JSON.stringify(lay) : null, x.level, isoNow());
      log(sql, w.actor, 'quadro_novo', { name: x.name, kind: x.kind, pairs: x.pairs });
      return json(201, staffState(w));
    }
    if ((mm = p.match(/^\/api\/staff\/comp\/draws\/(\d+)(\/(auto|layout|confirm|undo|archive|entries))?$/))) {
      const d = drawRow(mm[1]);
      if (!d) return refuse(404, 'not_found');
      const act = mm[3];
      if (m === 'PATCH' && !act) {
        const b = await body(request);
        if (d.status === 'drawn' && ('size' in b || 'groups' in b)) return refuse(409, 'comp_already_drawn');
        const x = readDrawInput(b, d);
        sql.run('UPDATE comp_draws SET name = ?, size = ?, groups = ?, format = ?, signup = ?, published = ?, level = ?, note = ? WHERE id = ?', x.name, x.size, x.groups, x.format, x.signup, d.status === 'drawn' ? x.published : 0, x.level, x.note, d.id);
        // tamanho novo à mão: as linhas que já estavam escritas mantêm-se até onde couberem
        if ('size' in b && d.kind === 'ko' && x.size) {
          const old = layoutOf(d)?.lines || [];
          sql.run('UPDATE comp_draws SET layout = ? WHERE id = ?', JSON.stringify({ lines: Array.from({ length: x.size }, (_, i) => (old[i] === undefined ? null : old[i])) }), d.id);
        }
        if ('groups' in b && d.kind === 'rr') {
          const old = layoutOf(d)?.groups || [];
          const g = Array.from({ length: x.groups }, (_, i) => old[i] || []);
          for (const extra of old.slice(x.groups)) g[g.length - 1].push(...extra);
          sql.run('UPDATE comp_draws SET layout = ? WHERE id = ?', JSON.stringify({ groups: g }), d.id);
        }
        log(sql, w.actor, 'quadro_alterado', { draw: d.id });
        return st();
      }
      if (m !== 'POST') return refuse(405, 'not_found');
      const b = await body(request);
      if (act === 'archive') {
        sql.run('UPDATE comp_draws SET archived_at = ? WHERE id = ?', isoNow(), d.id);
        sql.run('UPDATE comp_matches SET day = NULL, court = NULL, start = NULL WHERE draw_id = ? AND void_at IS NULL AND outcome = \'\'', d.id);
        log(sql, w.actor, 'quadro_arquivado', { draw: d.id, name: d.name });
        return st();
      }
      if (act === 'undo') {
        if (d.status !== 'drawn') return refuse(409, 'comp_not_drawn');
        if (hasResults(d.id)) return refuse(409, 'comp_has_results');
        sql.tx(() => {
          sql.run('UPDATE comp_matches SET void_at = ? WHERE draw_id = ? AND void_at IS NULL', isoNow(), d.id);
          sql.run("UPDATE comp_draws SET status = 'draft', published = 0 WHERE id = ?", d.id);
        });
        log(sql, w.actor, 'sorteio_desfeito', { draw: d.id });
        return st();
      }
      if (d.status === 'drawn') return refuse(409, 'comp_already_drawn');
      if (act === 'entries') {
        // singulares: { players: [id…] } · pares: { pairs: [[id, id]…] }
        const ok = new Set(people().filter((x) => x.active).map((x) => x.id));
        const inDraw = new Set(entriesOf(d.id).flatMap((e) => [e.p1, e.p2]).filter(Boolean));
        const add = d.pairs ? (Array.isArray(b.pairs) ? b.pairs : []).map((x) => (Array.isArray(x) ? x.map(Number) : [])) : (Array.isArray(b.players) ? b.players : []).map((x) => [Number(x)]);
        if (!add.length) return refuse(400, 'names_required');
        sql.tx(() => {
          for (const ids of add) {
            if (ids.length !== (d.pairs ? 2 : 1) || ids.some((x) => !ok.has(x)) || (d.pairs && ids[0] === ids[1])) throw new Refusal('comp_entry_invalid', {}, 400);
            const twice = ids.find((x) => inDraw.has(x));
            if (twice) throw new Refusal('comp_already_in_draw', { name: sql.get('SELECT name FROM players WHERE id = ?', twice)?.name || '' });
            ids.forEach((x) => inDraw.add(x));
            sql.run("INSERT INTO comp_entries(draw_id, p1, p2, by_role, created_at) VALUES (?, ?, ?, 'staff', ?)", d.id, ids[0], ids[1] || null, isoNow());
          }
        });
        log(sql, w.actor, 'inscricoes_quadro', { draw: d.id, n: add.length });
        return json(201, staffState(w));
      }
      const es = entriesOf(d.id);
      if (act === 'auto') {
        const lay = d.kind === 'ko'
          ? { lines: koDraw(es.map((e) => ({ id: e.id, seed: e.seed })), d.size && d.size >= es.length ? d.size : sizeFor(es.length)) }
          : { groups: rrDraw(es.map((e) => ({ id: e.id, seed: e.seed })), d.groups) };
        sql.run('UPDATE comp_draws SET layout = ?, size = ? WHERE id = ?', JSON.stringify(lay), d.kind === 'ko' ? lay.lines.length : d.size, d.id);
        log(sql, w.actor, 'sorteio', { draw: d.id, n: es.length });
        return st();
      }
      if (act === 'layout') {
        const lay = checkLayout(d, b);
        sql.run('UPDATE comp_draws SET layout = ?, size = ?, groups = ? WHERE id = ?', JSON.stringify(lay), lay.lines ? lay.lines.length : d.size, lay.groups ? lay.groups.length : d.groups, d.id);
        log(sql, w.actor, 'quadro_a_mao', { draw: d.id });
        return st();
      }
      if (act === 'confirm') {
        sql.tx(() => confirm(drawRow(d.id), w.actor));
        return st();
      }
      return refuse(404, 'not_found');
    }
    if ((mm = p.match(/^\/api\/staff\/comp\/entries\/(\d+)$/))) {
      const e = sql.get('SELECT * FROM comp_entries WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      const d = e ? drawRow(e.draw_id) : null;
      if (!e || !d) return refuse(404, 'not_found');
      if (d.status === 'drawn') return refuse(409, 'comp_already_drawn');
      if (m === 'PATCH') {
        const b = await body(request);
        const seed = b.seed == null || b.seed === '' || Number(b.seed) === 0 ? null : Math.floor(Number(b.seed));
        if (seed != null && (!(seed >= 1) || seed > 32)) return refuse(400, 'comp_seed_invalid');
        if (seed != null && entriesOf(d.id).some((x) => x.id !== e.id && x.seed === seed)) return refuse(409, 'comp_seed_taken', { seed });
        sql.run('UPDATE comp_entries SET seed = ? WHERE id = ?', seed, e.id);
        return st();
      }
      if (m === 'DELETE') {
        sql.run('UPDATE comp_entries SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), w.actor, e.id);
        // sai também das linhas ou grupos já escritos
        const lay = layoutOf(d);
        if (lay && lay.lines) lay.lines = lay.lines.map((x) => (x === e.id ? null : x));
        if (lay && lay.groups) lay.groups = lay.groups.map((g) => g.filter((x) => x !== e.id));
        if (lay) sql.run('UPDATE comp_draws SET layout = ? WHERE id = ?', JSON.stringify(lay), d.id);
        log(sql, w.actor, 'inscricao_anulada', { entry: e.id, draw: d.id });
        return st();
      }
    }

    // ----- resultados e ordem de jogos -----
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/comp\/matches\/(\d+)\/result$/))) {
      const x = sql.get('SELECT * FROM comp_matches WHERE id = ? AND void_at IS NULL', Number(mm[1]));
      if (!x) return refuse(404, 'not_found');
      setResult(x, await body(request), w.actor);
      return st();
    }
    if (m === 'POST' && p === '/api/staff/comp/oop') {
      const b = await body(request);
      const x = sql.get('SELECT * FROM comp_matches WHERE id = ? AND void_at IS NULL', Number(b.match));
      if (!x || !drawRow(x.draw_id)) return refuse(404, 'not_found');
      sql.tx(() => schedule(x, b, w.actor));
      return st();
    }
    // horário do dia no calendário (das … às …)
    if (m === 'POST' && p === '/api/staff/comp/oop/hours') {
      const b = await body(request);
      const day = String(b.day || '');
      if (!cfg().days.includes(day)) return refuse(400, 'comp_day_invalid');
      const from = Math.round(Number(b.from)); const to = Math.round(Number(b.to));
      if (![from, to].every((x) => Number.isFinite(x) && x >= 0 && x <= 1440 && x % 15 === 0) || to - from < 60) return refuse(400, 'comp_hours_invalid');
      let all = {};
      try { all = JSON.parse(getSetting(sql, 'comp_oop_hours') || '{}') || {}; } catch { all = {}; }
      all[day] = { from, to };
      setSetting(sql, 'comp_oop_hours', JSON.stringify(all));
      log(sql, w.actor, 'ordem_horario', { day, from, to });
      return st();
    }
    if (m === 'POST' && p === '/api/staff/comp/oop/note') {
      const b = await body(request);
      const day = String(b.day || '');
      if (!cfg().days.includes(day)) return refuse(400, 'comp_day_invalid');
      const all = dayNotes();
      const text = clean(b.text, 2000);
      if (text) all[day] = text; else delete all[day];
      setSetting(sql, 'comp_oop_notes', JSON.stringify(all));
      log(sql, w.actor, 'ordem_informacao', { day });
      return st();
    }
    // pré-definição da duração dos próximos jogos que se põem no calendário
    if (m === 'POST' && p === '/api/staff/comp/oop/dur') {
      const b = await body(request);
      const dur = Number(b.dur);
      if (!DURS.includes(dur)) return refuse(400, 'comp_dur_invalid');
      setSetting(sql, 'comp_oop_dur', String(dur));
      log(sql, w.actor, 'ordem_duracao', { dur });
      return st();
    }
    if (m === 'POST' && p === '/api/staff/comp/oop/publish') {
      const b = await body(request);
      const day = String(b.day || '');
      if (!cfg().days.includes(day)) return refuse(400, 'comp_day_invalid');
      const all = pubDays();
      if (b.on) all[day] = true; else delete all[day];
      setSetting(sql, 'comp_oop_pub', JSON.stringify(all));
      log(sql, w.actor, 'ordem_publicada', { day, on: !!b.on });
      return st();
    }
    return refuse(404, 'not_found');
  }

  function refCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (;;) {
      const c = `ARB-${Array.from({ length: 6 }, () => A[randomInt(A.length)]).join('')}`;
      if (!sql.get('SELECT 1 AS x FROM comp_refs WHERE code = ?', c)) return c;
    }
  }

  // Os jogos de um/a jogador/a: só se mostram dias e horas quando o dia da ordem de jogos está publicado
  function myView(pl) {
    const pp = ppMap();
    const pub = pubDays();
    const draws = sql.all('SELECT * FROM comp_draws WHERE archived_at IS NULL ORDER BY id');
    const mine = [];
    for (const d of draws) {
      const es = entriesOf(d.id);
      const my = es.filter((e) => e.p1 === pl.id || e.p2 === pl.id).map((e) => e.id);
      if (!my.length || d.status !== 'drawn' || !d.published) continue;
      const ev = new Map(es.map((e) => [e.id, entryView(e, pp)]));
      for (const x of matchesOf(d.id)) {
        if (!my.includes(x.e1) && !my.includes(x.e2)) continue;
        if (x.outcome === 'bye') continue;
        const shown = x.day && pub[x.day];
        mine.push({ ...matchView(x), day: shown ? x.day : null, court: shown ? x.court : null, start: shown ? x.start : null, drawName: d.name, kind: d.kind, size: d.size, entries: [x.e1, x.e2].filter(Boolean).map((id) => ev.get(id)).filter(Boolean), me: my.find((id) => id === x.e1 || id === x.e2) });
      }
    }
    // inscrições de pares abertas: quadros de pares com inscrição aberta e ainda sem sorteio
    const open = draws.filter((d) => d.pairs && d.signup && d.status !== 'drawn').map((d) => {
      const es = entriesOf(d.id);
      const taken = new Set(es.flatMap((e) => [e.p1, e.p2]).filter(Boolean));
      const my = es.find((e) => e.p1 === pl.id || e.p2 === pl.id);
      return { id: d.id, name: d.name, format: d.format, mine: my ? entryView(my, pp) : null, free: people().filter((x) => x.active && x.id !== pl.id && !taken.has(x.id)).map((x) => ({ id: x.id, name: x.name })) };
    });
    // informação da organização: dos quadros onde está e dos dias publicados da ordem de jogos
    const notes = [
      ...draws.filter((d) => d.note && d.status === 'drawn' && d.published && entriesOf(d.id).some((e) => e.p1 === pl.id || e.p2 === pl.id)).map((d) => ({ draw: d.name, text: d.note })),
      ...Object.entries(dayNotes()).filter(([day]) => pub[day]).sort(([a], [b]) => a.localeCompare(b)).map(([day, text]) => ({ day, text })),
    ];
    return { me: { id: pl.id, name: pl.name }, matches: mine, signup: open, notes };
  }

  async function handle(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    try {
      if (m === 'GET' && p === '/api/pub/comp') return json(200, publicState());

      if (m === 'POST' && p === '/api/comp/arb/login') {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const b = await body(request);
        const code = String(b.code || '').trim().toUpperCase();
        const r = code ? sql.get('SELECT * FROM comp_refs WHERE code = ? AND deleted_at IS NULL', code) : null;
        if (!r || !r.active || !sameText(r.code, code)) { falhou(ip, code); return refuse(401, 'bad_code'); }
        const tk = newToken();
        sql.run('INSERT INTO comp_ref_sessions(token, ref_id, created_at, expires_at) VALUES (?, ?, ?, ?)', tk, r.id, isoNow(), new Date(Date.now() + 21 * 864e5).toISOString());
        if (!r.first_login_at) sql.run('UPDATE comp_refs SET first_login_at = ? WHERE id = ?', isoNow(), r.id);
        log(sql, `arbitragem:${r.id}`, 'login');
        return json(200, { token: tk, ref: { name: r.name, role: r.role } });
      }
      if (m === 'POST' && p === '/api/comp/arb/logout') {
        const tk = token(request);
        if (tk) sql.run('DELETE FROM comp_ref_sessions WHERE token = ?', tk);
        return json(200, { ok: true });
      }

      if (p.startsWith('/api/staff/comp')) {
        const w = manager(request);
        if (!w) return refuse(401, 'login_required');
        return await staffApi(request, m, p, w);
      }

      if (p === '/api/comp/me' || p.startsWith('/api/comp/pairs')) {
        const pl = playerOf(request);
        if (!pl) return refuse(401, 'login_required');
        if (m === 'GET' && p === '/api/comp/me') return json(200, myView(pl));
        if (m === 'POST' && p === '/api/comp/pairs') {
          const b = await body(request);
          const d = drawRow(b.draw);
          if (!d || !d.pairs || !d.signup || d.status === 'drawn') return refuse(409, 'comp_signup_closed');
          const partner = sql.get('SELECT id, name FROM players WHERE id = ? AND active = 1 AND deleted_at IS NULL', Number(b.partner));
          if (!partner || partner.id === pl.id) return refuse(400, 'comp_entry_invalid');
          sql.tx(() => {
            const es = entriesOf(d.id);
            if (es.some((e) => e.p1 === pl.id || e.p2 === pl.id)) throw new Refusal('comp_already_in_draw', { name: pl.name });
            if (es.some((e) => e.p1 === partner.id || e.p2 === partner.id)) throw new Refusal('comp_already_in_draw', { name: partner.name });
            sql.run("INSERT INTO comp_entries(draw_id, p1, p2, by_role, by_player, created_at) VALUES (?, ?, ?, 'player', ?, ?)", d.id, pl.id, partner.id, pl.id, isoNow());
          });
          log(sql, `jogadora:${pl.id}`, 'inscricao_pares', { draw: d.id, partner: partner.id });
          return json(201, myView(pl));
        }
        let mm;
        if (m === 'DELETE' && (mm = p.match(/^\/api\/comp\/pairs\/(\d+)$/))) {
          const e = sql.get('SELECT * FROM comp_entries WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
          const d = e ? drawRow(e.draw_id) : null;
          if (!e || !d || (e.p1 !== pl.id && e.p2 !== pl.id)) return refuse(404, 'not_found');
          if (d.status === 'drawn') return refuse(409, 'comp_already_drawn');
          sql.run('UPDATE comp_entries SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), `jogadora:${pl.id}`, e.id);
          const lay = layoutOf(d);
          if (lay && lay.lines) { lay.lines = lay.lines.map((x) => (x === e.id ? null : x)); sql.run('UPDATE comp_draws SET layout = ? WHERE id = ?', JSON.stringify(lay), d.id); }
          if (lay && lay.groups) { lay.groups = lay.groups.map((g) => g.filter((x) => x !== e.id)); sql.run('UPDATE comp_draws SET layout = ? WHERE id = ?', JSON.stringify(lay), d.id); }
          log(sql, `jogadora:${pl.id}`, 'inscricao_pares_anulada', { entry: e.id });
          return json(200, myView(pl));
        }
        return refuse(404, 'not_found');
      }
      return null;
    } catch (e) {
      if (e instanceof Refusal) return refuse(e.status, e.code, e.params);
      throw e;
    }
  }

  return { handle, circuitState };
}
