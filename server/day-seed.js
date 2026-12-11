// Pedido do Luís a 13/11/2026 (18:05): preparar o sábado, 14 de novembro, de uma só vez.
//  - campos de treino abertos das 08:30 às 21:00 (blocos de jogos já marcados não são tocados);
//  - máximo de 60 min por jogadora de cada vez; dia publicado;
//  - treino no campo 2, das 10:30 às 12:00, para quatro jogadoras (duas duplas).
// Corre uma única vez (setting «seed_sab14»). Os nomes são procurados na lista de jogadoras;
// quem não for encontrada fica de fora e registada no resultado, sem inventar nada.
import { COURTS, BLOCK } from './config.js';
import { getSetting, setSetting, log, newToken } from './db.js';
import { isoNow } from './time.js';
import { checkStaffBooking } from './rules.js';

const DAY = '2026-11-14';
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// Cada jogadora: todas as palavras têm de aparecer no nome (a última é procurada só pelo início do primeiro nome)
const WANT = [
  { label: 'Madalena Fernandes', all: ['madalena', 'fernandes'] },
  { label: 'Gabriela Amorim', all: ['gabriela', 'amorim'] },
  { label: 'Beatriz Castro', all: ['beatriz', 'castro'] },
  { label: 'Milana (apelido por confirmar)', first: ['milan', 'milen'] },
];

export function seedSaturday(sql, noticeInicial) {
  if (getSetting(sql, 'seed_sab14') != null) return;
  const result = { found: [], missing: [], booked: [], skipped: [] };
  sql.tx(() => {
    sql.run(`INSERT INTO days(day, status, max_minutes, updated_at) VALUES (?, 'published', 60, ?)
             ON CONFLICT(day) DO UPDATE SET status = 'published', max_minutes = 60, updated_at = excluded.updated_at`, DAY, isoNow());
    for (let s = 8 * 60 + 30; s + BLOCK <= 21 * 60; s += BLOCK) {
      for (const c of COURTS) {
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, 'open')
                 ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE type <> 'match'`, DAY, c, s);
      }
    }
    const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, n: norm(p.name) }));
    const ids = [];
    for (const w of WANT) {
      const hits = players.filter((p) => (w.all
        ? w.all.every((tk) => p.n.split(/\s+/).includes(tk))
        : w.first.some((tk) => p.n.split(/\s+/)[0].startsWith(tk))));
      if (hits.length === 1 && !ids.includes(hits[0].id)) { ids.push(hits[0].id); result.found.push(hits[0].name); } else result.missing.push(w.label);
    }
    // Duplas pela ordem do pedido; quem ficar sem par não é marcada
    for (let i = 0; i + 1 < ids.length; i += 2) {
      const grp = newToken(9);
      for (let s = 10 * 60 + 30; s < 12 * 60; s += BLOCK) {
        try {
          checkStaffBooking(sql, { day: DAY, court: 2, start: s, kind: 'pair', p1: ids[i], p2: ids[i + 1] });
          sql.run(`INSERT INTO bookings(grp, day, court, start, kind, p1, p2, by_role, created_at) VALUES (?, ?, 2, ?, 'pair', ?, ?, 'staff', ?)`,
            grp, DAY, s, ids[i], ids[i + 1], isoNow());
          result.booked.push({ p1: ids[i], p2: ids[i + 1], start: s });
        } catch (e) { result.skipped.push({ p1: ids[i], p2: ids[i + 1], start: s, why: e.code || String(e) }); }
      }
    }
    if (ids.length % 2) result.skipped.push({ p1: ids[ids.length - 1], why: 'sem_par' });
    // O aviso «sábado fica disponível às 18:00» deixa de fazer sentido com o dia publicado (só se ninguém o mudou)
    if (noticeInicial && getSetting(sql, 'player_notice') === JSON.stringify(noticeInicial)) setSetting(sql, 'player_notice', JSON.stringify({ pt: '', en: '' }));
    setSetting(sql, 'seed_sab14', JSON.stringify(result));
    log(sql, 'staff', 'sabado_preparado', result);
  });
}

// Pedido do Luís a 13/11/2026 (19:11): horário fixo do shuttle, de segunda 16 a domingo 22 de novembro.
// Dorisol → Quinta Magnólia: dois carros às 08:00, 08:20, 08:40, 09:00 e 09:20; um carro às 09:40 e às 10:00.
// Não há viagens de regresso marcadas: depois das 10:00 são as jogadoras a pedir.
// Corre uma única vez; não apaga nem altera viagens que já existam, e não mexe no estado online/offline dos dias.
export function seedShuttleWeek(sql, seatsPerCar = 4) {
  if (getSetting(sql, 'seed_shuttle_semana') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  // usa os nomes das paragens que já existirem, para não aparecerem duas grafias do mesmo sítio
  const origin = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const dest = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  const TIMES = [[480, 2], [500, 2], [520, 2], [540, 2], [560, 2], [580, 1], [600, 1]];
  let added = 0;
  sql.tx(() => {
    for (let d = 16; d <= 22; d += 1) {
      const day = `2026-11-${d}`;
      for (const [time, cars] of TIMES) {
        if (sql.get('SELECT 1 AS x FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', day, time, origin, dest)) continue;
        sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          day, time, origin, dest, cars === 2 ? '2 carros' : null, cars * seatsPerCar, isoNow());
        added += 1;
      }
    }
    setSetting(sql, 'seed_shuttle_semana', JSON.stringify({ added, origin, dest }));
    log(sql, 'staff', 'shuttle_semana', { added, origin, dest });
  });
}

// Pedido do Luís a 13/11/2026 (19:14): viagens de sábado, 14 de novembro, Dorisol → Quinta Magnólia.
// 08:40 com dois carros (8 lugares); 09:00, 09:20, 09:40 e 10:00 com um carro (4 lugares). Depois das 10:00, a pedido.
// Corre uma única vez; não apaga nem altera viagens que já existam, e não mexe no estado online/offline do dia.
export function seedShuttleSaturday(sql, seatsPerCar = 4) {
  if (getSetting(sql, 'seed_shuttle_sab14') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const origin = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const dest = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  let added = 0;
  sql.tx(() => {
    for (const [time, cars] of [[520, 2], [540, 1], [560, 1], [580, 1], [600, 1]]) {
      if (sql.get('SELECT 1 AS x FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', '2026-11-14', time, origin, dest)) continue;
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        '2026-11-14', time, origin, dest, cars === 2 ? '2 carros' : null, cars * seatsPerCar, isoNow());
      added += 1;
    }
    setSetting(sql, 'seed_shuttle_sab14', JSON.stringify({ added, origin, dest }));
    log(sql, 'staff', 'shuttle_sabado', { added, origin, dest });
  });
}

// Teste pedido pelo Luís a 13/11/2026 (19:23): um pedido de viagem extra em nome da Francisca Marote,
// sábado 14 às 08:50, Dorisol → Quinta Magnólia, para aparecer na aplicação da driver. Entra uma só vez.
export function seedShuttleRequestTest(sql) {
  if (getSetting(sql, 'seed_pedido_teste') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const origin = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const dest = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  const hit = sql.all('SELECT id, name FROM players WHERE active = 1').filter((p) => { const w = norm(p.name).split(/\s+/); return w.includes('francisca') && w.some((x) => x.startsWith('marot')); });
  let done = false;
  if (hit.length === 1) {
    sql.run('INSERT INTO shuttle_requests(player_id, day, time, origin, dest, plus, note, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      hit[0].id, '2026-11-14', 8 * 60 + 50, origin, dest, 'Pedido de teste feito pela organização', isoNow());
    done = true;
  }
  setSetting(sql, 'seed_pedido_teste', JSON.stringify({ done, matches: hit.length }));
  log(sql, 'staff', 'shuttle_pedido_teste', { done, matches: hit.length });
}

// Correção pedida pelo Luís a 13/11/2026 (19:49): a abertura de sábado (seedSaturday) abriu por engano campos que a
// organização já tinha reservado (torneio de sub-10 nos campos 3 e 4). Corre uma única vez:
//  1) reconstrói, a partir do histórico («horario» e «copiar_horario»), como estavam os campos de sábado sem essa abertura;
//  2) campos 3 e 4 voltam exatamente a esse estado; nos campos 1 e 2 voltam os blocos que não estavam livres;
//  3) treinos que as jogadoras marcaram entretanto em blocos que voltam a fechar passam para o campo 1 ou 2 à mesma hora;
//     se não couberem, são retirados (ficam no histórico como cancelados) e a jogadora vê um aviso na aplicação.
const NOMES = { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mins = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };

export function fixSaturdayCourts(sql) {
  if (getSetting(sql, 'fix_sab14') != null) return;
  const mark = sql.get("SELECT id, at FROM log WHERE action = 'sabado_preparado' ORDER BY id LIMIT 1");
  if (!mark) { setSetting(sql, 'fix_sab14', JSON.stringify({ skipped: true })); return; }
  // 1) estado dos campos sem a abertura automática
  const state = new Map();
  const of = (d) => { if (!state.has(d)) state.set(d, new Map()); return state.get(d); };
  for (const row of sql.all("SELECT action, detail FROM log WHERE action IN ('horario', 'copiar_horario') ORDER BY id")) {
    let d; try { d = JSON.parse(row.detail || '{}'); } catch { continue; }
    if (row.action === 'copiar_horario') { state.set(d.day, new Map(of(d.from))); continue; }
    if (!Array.isArray(d.courts)) continue;
    for (const c of d.courts) for (let s = mins(d.from); s < mins(d.to); s += BLOCK) { if (d.type === 'remove') of(d.day).delete(`${c}-${s}`); else of(d.day).set(`${c}-${s}`, d.type); }
  }
  const before = of(DAY);
  const result = { restored: 0, moved: [], cancelled: [] };
  sql.tx(() => {
    for (const s of sql.all('SELECT court, start, type FROM slots WHERE day = ?', DAY)) {
      const old = before.get(`${s.court}-${s.start}`);
      if (s.court >= 3 && old == null) { sql.run('DELETE FROM slots WHERE day = ? AND court = ? AND start = ?', DAY, s.court, s.start); result.restored += 1; } else if (old != null && old !== s.type && (s.court >= 3 || old !== 'open')) {
        sql.run('UPDATE slots SET type = ? WHERE day = ? AND court = ? AND start = ?', old, DAY, s.court, s.start); result.restored += 1;
      }
    }
    for (const [k, type] of before) {
      const [c, s] = k.split('-').map(Number);
      if (c >= 3) sql.run('INSERT OR IGNORE INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)', DAY, c, s, type);
    }
    // 3) treinos marcados pelas jogadoras depois da abertura, em blocos que deixaram de estar livres
    const free = (court, start) => {
      const sl = sql.get('SELECT type FROM slots WHERE day = ? AND court = ? AND start = ?', DAY, court, start);
      return !!sl && (sl.type === 'open' || sl.type === 'first');
    };
    const room = (court, start) => free(court, start)
      && sql.get('SELECT COUNT(*) AS n FROM bookings WHERE day = ? AND court = ? AND start = ? AND cancelled_at IS NULL', DAY, court, start).n < 2;
    const hit = sql.all("SELECT * FROM bookings WHERE day = ? AND cancelled_at IS NULL AND by_role = 'player' AND created_at > ? ORDER BY grp, start", DAY, mark.at)
      .filter((b) => !free(b.court, b.start));
    const groups = new Map();
    for (const b of hit) { const k = `${b.grp}|${b.court}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(b); }
    for (const list of groups.values()) {
      const whole = [1, 2].find((c) => list.every((b) => room(c, b.start)));
      for (const b of list) {
        const to = whole || [1, 2].find((c) => room(c, b.start));
        if (to) { sql.run('UPDATE bookings SET court = ? WHERE id = ?', to, b.id); result.moved.push({ id: b.id, p1: b.p1, p2: b.p2, start: b.start, from: b.court, to }); } else {
          sql.run('UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), 'organização: campo fechado (sub-10)', b.id);
          result.cancelled.push({ id: b.id, p1: b.p1, p2: b.p2, start: b.start, from: b.court });
        }
      }
    }
    // aviso a cada jogadora afetada, em português e em inglês
    const msgs = {};
    const per = new Map();
    const add = (pid, kind, x) => { if (pid == null) return; if (!per.has(pid)) per.set(pid, { moved: [], cancelled: [] }); per.get(pid)[kind].push(x); };
    for (const x of result.moved) { add(x.p1, 'moved', x); add(x.p2, 'moved', x); }
    for (const x of result.cancelled) { add(x.p1, 'cancelled', x); add(x.p2, 'cancelled', x); }
    for (const [pid, v] of per) {
      const pt = []; const en = [];
      if (v.cancelled.length) {
        const hrs = v.cancelled.map((x) => `${hm(x.start)}–${hm(x.start + BLOCK)}`).join(', ');
        pt.push(`A organização teve de fechar o campo onde tinhas treino marcado no sábado, 14 de novembro (${hrs}), porque está a decorrer um torneio de sub-10. Houve um erro da aplicação e pedimos desculpa. Esse treino foi retirado: por favor marca noutro horário.`);
        en.push(`The organisers had to close the court where you had a session booked on Saturday 14 November (${hrs}), because an under-10 tournament is taking place. This was an error in the app and we apologise. That session was removed: please book another time.`);
      }
      if (v.moved.length) {
        const pp = v.moved.map((x) => `${hm(x.start)}–${hm(x.start + BLOCK)} → Campo ${x.to} (${NOMES[x.to]})`).join('; ');
        const pe = v.moved.map((x) => `${hm(x.start)}–${hm(x.start + BLOCK)} → Court ${x.to} (${NOMES[x.to]})`).join('; ');
        pt.push(`Por causa de um torneio de sub-10, a organização mudou o teu treino de sábado, 14 de novembro, para outro campo à mesma hora: ${pp}. Houve um erro da aplicação e pedimos desculpa.`);
        en.push(`Because of an under-10 tournament, the organisers moved your Saturday 14 November session to another court at the same time: ${pe}. This was an error in the app and we apologise.`);
      }
      msgs[pid] = { pt: pt.join(' '), en: en.join(' ') };
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    setSetting(sql, 'fix_sab14', JSON.stringify(result));
    log(sql, 'staff', 'sabado_corrigido', result);
  });
}

// Pedido do Luís a 14/11/2026 (19:16), com a ordem de jogos de domingo, 15 de novembro (qualificação, 16 jogos).
//  - Jogos no mapa dos campos, contando 1h30 por encontro: Dorisol (2) e Dorilimpa (1) das 10:00 às 19:00 (6 jogos),
//    Mimosa (4) das 10:30 às 16:30 (4 jogos). Depois disso os campos abrem para treino até às 21:00.
//  - Aquecimentos de 30 min, «com treinador», um por jogadora (2 por bloco e por campo):
//      1.º jogo: 1 hora antes, no próprio campo (09:00 no Dorisol e no Dorilimpa; 09:30 no Mimosa);
//      2.º jogo: 09:30 no próprio campo (as do Mimosa às 10:00, porque às 09:30 o Mimosa está ocupado);
//      restantes: no campo 3 (Buganvília), 1 hora antes do jogo; quando são 4 à mesma hora, duas ficam no bloco anterior;
//      Madalena Fernandes: sozinha no campo 3 às 11:00 (bloco fechado a mais marcações).
//  - Não muda o estado online/offline do dia nem o máximo de minutos. Corre uma única vez.
const DOM = '2026-11-15';
const AQUEC = [
  // [campo, início, jogadoras]
  [2, 540, ['Ida Wobker', 'Mia Wainwright']],
  [1, 540, ['Aleksandra Iankovskaia', 'Ada Kumru']],
  [4, 570, ['Ella Haavisto', 'Zainab Williams']],
  [2, 570, ['Francisca Marote', 'Barbora Michalkova']],
  [1, 570, ['Alba Rey Garcia', 'Madalena Sousa']],
  [4, 600, ['Min Liu', 'Aliesia Reva']],
  [3, 660, ['Madalena Fernandes']],
  [3, 690, ['Emma Van Poppel']],
  [3, 720, ['Natalia Klys', 'Romane Longueville']],
  [3, 750, ['Nellie Taraba Wallberg', 'Emily Webley-Smith']],
  [3, 780, ['Kristina Novak', 'Beatriz Angelico']],
  [3, 810, ['Giulia Pereira de Aguiar', 'Stefaniya Pushkar']],
  [3, 840, ['Jenna Defalco', 'Lois Newberry']],
  [3, 870, ['Dune Vaissaud', 'Georgina Hays']],
  [3, 900, ['Polina Isakova', 'Katarina Kujovic']],
  [3, 960, ['Milla Sequeira', 'Carlotta Moccia']],
  [3, 990, ['Valentina Losciale', 'Kate Gardiner']],
];
const JOGOS = [[1, 600, 1140], [2, 600, 1140], [4, 630, 990]]; // [campo, início, fim]
const palavras = (s) => norm(s).split(/[\s-]+/).filter(Boolean);

export function seedSunday(sql) {
  if (getSetting(sql, 'seed_dom15') != null) return;
  const res = { booked: 0, missing: [], skipped: [], cancelled: 0 };
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const find = (nome) => {
    const w = palavras(nome);
    let hit = players.filter((p) => w.every((x) => p.w.includes(x)));
    if (hit.length !== 1) hit = players.filter((p) => w.slice(1).every((x) => p.w.includes(x)) && p.w.some((x) => x[0] === w[0][0]));
    return hit.length === 1 ? hit[0] : null;
  };
  const set = (court, start, type) => sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)
    ON CONFLICT(day, court, start) DO UPDATE SET type = excluded.type`, DOM, court, start, type);
  sql.tx(() => {
    sql.run("INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, 'draft', ?)", DOM, isoNow());
    for (const [court, from, to] of JOGOS) {
      for (let s = from; s < to; s += BLOCK) set(court, s, 'match');
      for (let s = to; s + BLOCK <= 21 * 60; s += BLOCK) set(court, s, 'open');
      // treinos que as jogadoras já tivessem marcado nas horas dos jogos saem (ficam no histórico como cancelados)
      const hit = sql.all("SELECT id FROM bookings WHERE day = ? AND court = ? AND start >= ? AND start < ? AND cancelled_at IS NULL AND by_role = 'player'", DOM, court, from, to);
      for (const b of hit) { sql.run('UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), 'organização: campo com jogos', b.id); res.cancelled += 1; }
    }
    for (const [court, start, nomes] of AQUEC) {
      // o bloco fica aberto para se ver no mapa; o da Madalena Fernandes fica fechado para ninguém mais marcar
      set(court, start, nomes.length === 1 && nomes[0] === 'Madalena Fernandes' ? 'closed' : 'open');
      for (const nome of nomes) {
        const p = find(nome);
        if (!p) { res.missing.push(nome); continue; }
        try {
          checkStaffBooking(sql, { day: DOM, court, start, kind: 'warmup', p1: p.id });
          sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, ?, ?, 'warmup', ?, 'staff', ?)", newToken(9), DOM, court, start, p.id, isoNow());
          res.booked += 1;
        } catch (e) { res.skipped.push(`${nome} (${hm(start)}, campo ${court}: ${e.code || String(e)})`); }
      }
    }
    const linhas = [`Domingo 15: jogos marcados nos campos e ${res.booked} de 32 aquecimentos marcados.`];
    if (res.missing.length) linhas.push(`Não encontrei na lista de jogadoras (aquecimento por marcar): ${res.missing.join(', ')}.`);
    if (res.skipped.length) linhas.push(`Não consegui marcar: ${res.skipped.join('; ')}.`);
    if (res.cancelled) linhas.push(`Treinos de jogadoras retirados por colidirem com jogos: ${res.cancelled}.`);
    setSetting(sql, 'staff_report', linhas.join('\n'));
    setSetting(sql, 'seed_dom15', JSON.stringify(res));
    log(sql, 'staff', 'domingo_preparado', res);
  });
}

// Pedido do Luís a 14/11/2026 (19:24): no domingo, o campo 3 abre para treinos das 08:30 às 21:00, mas os blocos
// de aquecimento (da Madalena Fernandes e de todas as outras jogadoras) ficam fechados a outras marcações. Uma só vez.
export function seedSundayCourt3(sql) {
  if (getSetting(sql, 'seed_dom15_c3') != null) return;
  const aquec = new Set(AQUEC.map(([c, s]) => `${c}-${s}`));
  sql.tx(() => {
    for (let s = 8 * 60 + 30; s + BLOCK <= 21 * 60; s += BLOCK) {
      if (aquec.has(`3-${s}`)) continue;
      sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, 3, ?, 'open')
               ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE type <> 'match'`, DOM, s);
    }
    for (const [c, s] of AQUEC) {
      sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, 'closed')
               ON CONFLICT(day, court, start) DO UPDATE SET type = 'closed'`, DOM, c, s);
    }
    setSetting(sql, 'seed_dom15_c3', '1');
    log(sql, 'staff', 'domingo_campo3', {});
  });
}

// Pedido do Luís a 14/11/2026 (19:25): no domingo os treinos podem começar às 08:30. Abre os blocos antes dos
// aquecimentos nos campos dos jogos (o campo 3 já abre às 08:30). Uma só vez.
export function seedSundayEarly(sql) {
  if (getSetting(sql, 'seed_dom15_cedo') != null) return;
  sql.tx(() => {
    for (const [c, ate] of [[1, 540], [2, 540], [4, 570]]) {
      for (let s = 8 * 60 + 30; s < ate; s += BLOCK) {
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, 'open')
                 ON CONFLICT(day, court, start) DO UPDATE SET type = 'open'`, DOM, c, s);
      }
    }
    setSetting(sql, 'seed_dom15_cedo', '1');
    log(sql, 'staff', 'domingo_0830', {});
  });
}

// Pedido do Luís a 14/11/2026 (19:27): avisar as jogadoras de que podem alterar o aquecimento de domingo, mediante
// disponibilidade. O aviso é pessoal (diz a hora e o campo de cada uma) e sai sozinho quando o domingo acaba. Uma só vez.
export function seedSundayNotice(sql) {
  if (getSetting(sql, 'seed_dom15_aviso') != null) return;
  let msgs = {};
  try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
  const rows = sql.all("SELECT p1, court, start FROM bookings WHERE day = ? AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL ORDER BY start", DOM);
  for (const b of rows) {
    const h = `${hm(b.start)}–${hm(b.start + BLOCK)}`;
    msgs[b.p1] = {
      pt: `O teu aquecimento de domingo, 15 de novembro, está marcado: ${h}, Campo ${b.court} (${NOMES[b.court]}), com treinador. Podes alterá-lo, mediante disponibilidade: vê primeiro se há um horário livre, cancela este em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
      en: `Your warm-up on Sunday 15 November is booked: ${h}, Court ${b.court} (${NOMES[b.court]}), with your coach. You can change it, subject to availability: first check there is a free slot, then cancel this one under “My bookings” and book the new one with the “With my coach” option.`,
      until: DOM,
    };
  }
  setSetting(sql, 'player_msgs', JSON.stringify(msgs));
  setSetting(sql, 'seed_dom15_aviso', String(rows.length));
  log(sql, 'staff', 'domingo_aviso', { n: rows.length });
}

// Esclarecimento do Luís a 14/11/2026 (19:33): «fechado» queria dizer «marcado». Os blocos de aquecimento de domingo
// voltam a ser blocos normais: amarelo com um lugar livre, cheio com duas marcações, e reabrem se alguém sair. Uma só vez.
export function seedSundayReopen(sql) {
  if (getSetting(sql, 'seed_dom15_reabrir') != null) return;
  sql.tx(() => {
    for (const [c, s] of AQUEC) sql.run("UPDATE slots SET type = 'open' WHERE day = ? AND court = ? AND start = ? AND type = 'closed'", DOM, c, s);
    setSetting(sql, 'seed_dom15_reabrir', '1');
    log(sql, 'staff', 'domingo_aquecimentos_abertos', {});
  });
}

// Pedido do Luís a 14/11/2026 (19:37): a Kristina Novak deixa o aquecimento das 13:00 e passa a aquecer às 11:30
// no campo 3 com a Jenna Defalco (uma dupla, que ocupa o lugar livre ao lado da Van Poppel).
// O aquecimento das 14:00 da Defalco não é mexido. Uma só vez.
export function seedSundayNovak(sql) {
  if (getSetting(sql, 'seed_dom15_novak') != null) return;
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const one = (nome) => { const w = palavras(nome); const h = players.filter((p) => w.every((x) => p.w.includes(x))); return h.length === 1 ? h[0] : null; };
  const novak = one('Kristina Novak'); const defalco = one('Jenna Defalco');
  let texto;
  sql.tx(() => {
    if (!novak || !defalco) {
      texto = `Novak e Defalco às 11:30: não marquei, porque não encontrei na lista ${[!novak && 'Kristina Novak', !defalco && 'Jenna Defalco'].filter(Boolean).join(' nem ')}.`;
    } else {
      try {
        checkStaffBooking(sql, { day: DOM, court: 3, start: 690, kind: 'pair', p1: novak.id, p2: defalco.id });
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, p2, by_role, created_at) VALUES (?, ?, 3, 690, 'pair', ?, ?, 'staff', ?)", newToken(9), DOM, novak.id, defalco.id, isoNow());
        sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: mudou para as 11:30' WHERE day = ? AND p1 = ? AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL", isoNow(), DOM, novak.id);
        let msgs = {};
        try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
        msgs[novak.id] = {
          pt: `O teu aquecimento de domingo, 15 de novembro, mudou: 11:30–12:00, Campo 3 (${NOMES[3]}), com ${defalco.name}.`,
          en: `Your warm-up on Sunday 15 November has changed: 11:30–12:00, Court 3 (${NOMES[3]}), with ${defalco.name}.`,
          until: DOM,
        };
        if (msgs[defalco.id]) {
          msgs[defalco.id].pt += ` Tens também aquecimento às 11:30–12:00 no Campo 3 (${NOMES[3]}), com ${novak.name}.`;
          msgs[defalco.id].en += ` You also have a warm-up at 11:30–12:00 on Court 3 (${NOMES[3]}), with ${novak.name}.`;
        }
        setSetting(sql, 'player_msgs', JSON.stringify(msgs));
        texto = 'Novak e Defalco marcadas às 11:30 no campo 3; o aquecimento das 13:00 da Novak foi retirado.';
      } catch (e) { texto = `Novak e Defalco às 11:30: não consegui marcar (${e.code || String(e)}).`; }
    }
    const antes = getSetting(sql, 'staff_report') || '';
    setSetting(sql, 'staff_report', [antes, texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_dom15_novak', texto);
    log(sql, 'staff', 'domingo_novak', { texto });
  });
}

// Pedido do Luís a 14/11/2026 (19:39): a Defalco só tem 30 min de aquecimento no domingo, por isso sai o das 14:00
// (fica o das 11:30 com a Novak). Só retira se a dupla das 11:30 estiver mesmo marcada. Uma só vez.
export function seedSundayDefalco(sql) {
  if (getSetting(sql, 'seed_dom15_defalco') != null) return;
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const h = players.filter((p) => palavras('Jenna Defalco').every((x) => p.w.includes(x)));
  const d = h.length === 1 ? h[0] : null;
  let texto = 'Defalco: não retirei o aquecimento das 14:00, porque não encontrei a dupla das 11:30 com a Novak.';
  sql.tx(() => {
    const dupla = d && sql.get("SELECT id, p1, p2 FROM bookings WHERE day = ? AND court = 3 AND start = 690 AND kind = 'pair' AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?)", DOM, d.id, d.id);
    if (dupla) {
      const n = sql.all("SELECT id FROM bookings WHERE day = ? AND p1 = ? AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL", DOM, d.id);
      for (const b of n) sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: fica só o das 11:30' WHERE id = ?", isoNow(), b.id);
      const outra = players.find((p) => p.id === (dupla.p1 === d.id ? dupla.p2 : dupla.p1));
      let msgs = {};
      try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
      msgs[d.id] = {
        pt: `O teu aquecimento de domingo, 15 de novembro, mudou: 11:30–12:00, Campo 3 (${NOMES[3]}), com ${outra ? outra.name : 'outra jogadora'}. O das 14:00 foi retirado.`,
        en: `Your warm-up on Sunday 15 November has changed: 11:30–12:00, Court 3 (${NOMES[3]}), with ${outra ? outra.name : 'another player'}. The 14:00 one was removed.`,
        until: DOM,
      };
      setSetting(sql, 'player_msgs', JSON.stringify(msgs));
      texto = n.length ? 'Defalco: aquecimento das 14:00 retirado; fica só o das 11:30 com a Novak.' : 'Defalco: já não tinha o aquecimento das 14:00.';
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_dom15_defalco', texto);
    log(sql, 'staff', 'domingo_defalco', { texto });
  });
}

// Pedido do Luís a 14/11/2026 (19:43): shuttle de domingo, 15 de novembro, Dorisol → Quinta Magnólia.
// 8 lugares às 08:00, 08:20, 08:40, 09:00, 09:20 e 09:40; 4 lugares às 10:00, 10:20 e 10:40; a partir das 11:00, a pedido.
// Não apaga viagens que já existam nem muda o estado online/offline do dia. Uma só vez.
export function seedShuttleSunday(sql) {
  if (getSetting(sql, 'seed_shuttle_dom15') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const origin = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const dest = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  let added = 0;
  sql.tx(() => {
    for (const [time, seats] of [[480, 8], [500, 8], [520, 8], [540, 8], [560, 8], [580, 8], [600, 4], [620, 4], [640, 4]]) {
      const cur = sql.get('SELECT id FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', DOM, time, origin, dest);
      if (cur) continue;
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', DOM, time, origin, dest, seats === 8 ? '2 carros' : null, seats, isoNow());
      added += 1;
    }
    setSetting(sql, 'seed_shuttle_dom15', JSON.stringify({ added, origin, dest }));
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Shuttle de domingo 15: ${added} viagens criadas (${origin} → ${dest}).`].filter(Boolean).join('\n'));
    log(sql, 'staff', 'shuttle_domingo', { added });
  });
}

// Pedido do Luís a 15/11/2026 (18:50), com a ordem de jogos de segunda, 16 de novembro (qualificação, ronda final).
//  - Jogos (1h30 por encontro) no Dorisol (2) e no Dorilimpa (1): 10:00, 11:30, 13:00 e 14:30, ou seja, das 10:00 às 16:00.
//  - Aquecimentos de 30 min, «com treinador», um por jogadora:
//      1.º jogo: 09:00 no campo onde jogam; 2.º jogo: 09:30 no campo onde jogam;
//      3.º e 4.º jogos: no campo 4 (Mimosa), 1 hora antes; como são 4 à mesma hora e cabem 2 por bloco, as do Dorisol
//      ficam no bloco anterior (11:30 e 13:00) e as do Dorilimpa 1 hora antes (12:00 e 13:30).
//  - Falta definir a adversária da Carlotta Moccia (4.º jogo do Dorisol): o lugar ao lado dela fica livre.
//  - Como em domingo: treinos de jogadoras que colidam com os jogos são retirados e avisados; cada jogadora recebe o
//    aviso do seu aquecimento (só visível com o dia online). Não muda o estado online/offline do dia. Uma só vez.
const SEG = '2026-11-16';
const AQUEC_SEG = [
  [2, 540, ['Ida Wobker', 'Ada Kumru']],
  [1, 540, ['Ella Haavisto', 'Min Liu']],
  [2, 570, ['Alba Rey Garcia', 'Madalena Fernandes']],
  [1, 570, ['Nellie Taraba Wallberg', 'Barbora Michalkova']],
  [4, 690, ['Kristina Novak', 'Stefaniya Pushkar']],
  [4, 720, ['Jenna Defalco', 'Romane Longueville']],
  [4, 780, ['Carlotta Moccia']],
  [4, 810, ['Dune Vaissaud', 'Polina Isakova']],
];

export function seedMonday(sql) {
  if (getSetting(sql, 'seed_seg16') != null) return;
  const res = { booked: 0, missing: [], skipped: [], cancelled: 0 };
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const find = (nome) => {
    const w = palavras(nome);
    let hit = players.filter((p) => w.every((x) => p.w.includes(x)));
    if (hit.length !== 1) hit = players.filter((p) => w.slice(1).every((x) => p.w.includes(x)) && p.w.some((x) => x[0] === w[0][0]));
    return hit.length === 1 ? hit[0] : null;
  };
  const set = (court, start, type) => sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)
    ON CONFLICT(day, court, start) DO UPDATE SET type = excluded.type`, SEG, court, start, type);
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    sql.run("INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, 'draft', ?)", SEG, isoNow());
    for (const court of [1, 2]) {
      for (let s = 600; s < 960; s += BLOCK) set(court, s, 'match');
      // depois dos jogos os campos abrem para treino, sem mexer no que já estiver definido para essas horas
      for (let s = 960; s + BLOCK <= 21 * 60; s += BLOCK) sql.run("INSERT OR IGNORE INTO slots(day, court, start, type) VALUES (?, ?, ?, 'open')", SEG, court, s);
      for (const b of sql.all("SELECT id, p1, p2, start FROM bookings WHERE day = ? AND court = ? AND start >= 600 AND start < 960 AND cancelled_at IS NULL AND by_role = 'player'", SEG, court)) {
        sql.run('UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), 'organização: campo com jogos', b.id);
        res.cancelled += 1;
        for (const pid of [b.p1, b.p2].filter(Boolean)) {
          msgs[pid] = {
            pt: `O teu treino de segunda, 16 de novembro, às ${hm(b.start)} no Campo ${court} (${NOMES[court]}) foi retirado, porque esse campo tem jogos a essa hora. Pedimos desculpa: por favor marca noutro horário.`,
            en: `Your practice on Monday 16 November at ${hm(b.start)} on Court ${court} (${NOMES[court]}) was removed, because that court has matches at that time. We apologise: please book another time.`,
            until: SEG,
          };
        }
      }
    }
    for (const [court, start, nomes] of AQUEC_SEG) {
      set(court, start, 'open');
      for (const nome of nomes) {
        const p = find(nome);
        if (!p) { res.missing.push(nome); continue; }
        try {
          checkStaffBooking(sql, { day: SEG, court, start, kind: 'warmup', p1: p.id });
          sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, ?, ?, 'warmup', ?, 'staff', ?)", newToken(9), SEG, court, start, p.id, isoNow());
          res.booked += 1;
          const h = `${hm(start)}–${hm(start + BLOCK)}`;
          msgs[p.id] = {
            pt: `O teu aquecimento de segunda, 16 de novembro, está marcado: ${h}, Campo ${court} (${NOMES[court]}), com treinador. Podes alterá-lo, mediante disponibilidade: vê primeiro se há um horário livre, cancela este em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
            en: `Your warm-up on Monday 16 November is booked: ${h}, Court ${court} (${NOMES[court]}), with your coach. You can change it, subject to availability: first check there is a free slot, then cancel this one under “My bookings” and book the new one with the “With my coach” option.`,
            until: SEG,
          };
        } catch (e) { res.skipped.push(`${nome} (${hm(start)}, campo ${court}: ${e.code || String(e)})`); }
      }
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    const linhas = [`Segunda 16: jogos marcados nos campos 1 e 2 (10:00–16:00) e ${res.booked} de 15 aquecimentos marcados. Falta a adversária da Carlotta Moccia (4.º jogo do Dorisol): tem um lugar livre ao lado dela às 13:00 no campo 4.`];
    if (res.missing.length) linhas.push(`Não encontrei na lista de jogadoras (aquecimento por marcar): ${res.missing.join(', ')}.`);
    if (res.skipped.length) linhas.push(`Não consegui marcar: ${res.skipped.join('; ')}.`);
    if (res.cancelled) linhas.push(`Treinos de jogadoras retirados por colidirem com jogos: ${res.cancelled}.`);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', ...linhas].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_seg16', JSON.stringify(res));
    log(sql, 'staff', 'segunda_preparada', res);
  });
}

// Pedido do Luís a 15/11/2026 (18:55): na segunda, 16, os campos 3 e 4 ficam disponíveis para treinos o dia todo
// (08:30–21:00, como nos outros dias); os aquecimentos já marcados no campo 4 mantêm-se. Só abre o que estava
// fechado ou por definir; não mexe em reservas nem no estado online/offline do dia. Uma só vez.
export function seedMondayCourts34(sql) {
  if (getSetting(sql, 'seed_seg16_c34') != null) return;
  sql.tx(() => {
    sql.run("INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, 'draft', ?)", SEG, isoNow());
    for (const court of [3, 4]) {
      for (let s = 510; s + BLOCK <= 21 * 60; s += BLOCK) {
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, 'open')
          ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE slots.type = 'closed'`, SEG, court, s);
      }
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', 'Segunda 16: campos 3 e 4 abertos para treinos das 08:30 às 21:00 (os aquecimentos do campo 4 mantêm-se).'].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_seg16_c34', '1');
    log(sql, 'staff', 'segunda_campos_3_4_abertos', {});
  });
}

// Pedido do Luís a 15/11/2026 (18:57, confirmado): na segunda, 16, a Jenna Defalco aquece às 10:30 no campo 4 (Mimosa),
// com treinador, em vez das 12:00. A Longueville mantém as 12:00. Uma só vez.
export function seedMondayDefalco(sql) {
  if (getSetting(sql, 'seed_seg16_defalco') != null) return;
  const h = sql.all('SELECT id, name FROM players WHERE active = 1').filter((p) => palavras('Jenna Defalco').every((x) => palavras(p.name).includes(x)));
  const d = h.length === 1 ? h[0] : null;
  let texto = 'Segunda 16, Defalco: não encontrei a jogadora na lista; aquecimento por mudar.';
  sql.tx(() => {
    if (d) {
      try {
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, 4, 630, 'open')
          ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE slots.type = 'closed'`, SEG);
        checkStaffBooking(sql, { day: SEG, court: 4, start: 630, kind: 'warmup', p1: d.id });
        for (const b of sql.all("SELECT id FROM bookings WHERE day = ? AND p1 = ? AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL", SEG, d.id)) {
          sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: passa para as 10:30' WHERE id = ?", isoNow(), b.id);
        }
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, 4, 630, 'warmup', ?, 'staff', ?)", newToken(9), SEG, d.id, isoNow());
        let msgs = {};
        try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
        msgs[d.id] = {
          pt: `O teu aquecimento de segunda, 16 de novembro, está marcado: 10:30–11:00, Campo 4 (${NOMES[4]}), com treinador. Podes alterá-lo, mediante disponibilidade: vê primeiro se há um horário livre, cancela este em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
          en: `Your warm-up on Monday 16 November is booked: 10:30–11:00, Court 4 (${NOMES[4]}), with your coach. You can change it, subject to availability: first check there is a free slot, then cancel this one under “My bookings” and book the new one with the “With my coach” option.`,
          until: SEG,
        };
        setSetting(sql, 'player_msgs', JSON.stringify(msgs));
        texto = 'Segunda 16, Defalco: aquecimento passou para as 10:30 no campo 4 (Mimosa), com treinador; o das 12:00 foi retirado.';
      } catch (e) { texto = `Segunda 16, Defalco: não consegui marcar às 10:30 no campo 4 (${e.code || String(e)}); mantém-se o das 12:00.`; }
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_seg16_defalco', texto);
    log(sql, 'staff', 'segunda_defalco', { texto });
  });
}

// Pedido do Luís a 15/11/2026 (19:00, confirmado): na segunda, 16, às 09:00 no campo 1 (Dori Limpa) ficam
// Madalena Fernandes + Min Liu (dupla) e Ella Haavisto com treinador. A Madalena sai das 09:30 no campo 2,
// onde a Alba Rey Garcia fica com treinador. Uma só vez.
export function seedMondayMadalena(sql) {
  if (getSetting(sql, 'seed_seg16_madalena') != null) return;
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const um = (nome) => { const h = players.filter((p) => palavras(nome).every((x) => p.w.includes(x))); return h.length === 1 ? h[0] : null; };
  const m = um('Madalena Fernandes');
  const l = um('Min Liu');
  let texto = 'Segunda 16, Madalena + Min Liu: não encontrei as duas jogadoras na lista; nada mudou.';
  if (m && l) {
    try {
      sql.tx(() => {
        for (const b of sql.all("SELECT id FROM bookings WHERE day = ? AND p1 IN (?, ?) AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL", SEG, m.id, l.id)) {
          sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: Madalena + Min Liu às 09:00' WHERE id = ?", isoNow(), b.id);
        }
        checkStaffBooking(sql, { day: SEG, court: 1, start: 540, kind: 'pair', p1: m.id, p2: l.id });
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, p2, by_role, created_at) VALUES (?, ?, 1, 540, 'pair', ?, ?, 'staff', ?)", newToken(9), SEG, m.id, l.id, isoNow());
        let msgs = {};
        try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
        for (const [a, b] of [[m, l], [l, m]]) {
          msgs[a.id] = {
            pt: `O teu aquecimento de segunda, 16 de novembro, está marcado: 09:00–09:30, Campo 1 (${NOMES[1]}), com ${b.name}.`,
            en: `Your warm-up on Monday 16 November is booked: 09:00–09:30, Court 1 (${NOMES[1]}), with ${b.name}.`,
            until: SEG,
          };
        }
        setSetting(sql, 'player_msgs', JSON.stringify(msgs));
      });
      texto = 'Segunda 16: Madalena Fernandes + Min Liu às 09:00 no campo 1 (Dori Limpa); a Haavisto fica com treinador no mesmo bloco e a Rey Garcia com treinador às 09:30 no campo 2.';
    } catch (e) { texto = `Segunda 16, Madalena + Min Liu: não consegui marcar às 09:00 no campo 1 (${e.code || String(e)}); nada mudou.`; }
  }
  sql.tx(() => {
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_seg16_madalena', texto);
    log(sql, 'staff', 'segunda_madalena', { texto });
  });
}

// Pedido do Luís a 15/11/2026 (19:38): a Valentina Losciale [8] ganhou e é a adversária que faltava da Carlotta Moccia
// (4.º jogo do Dorisol, segunda 16). Aquece como as outras: 13:00 no campo 4 (Mimosa), com treinador, no lugar livre
// ao lado da Moccia. Uma só vez.
export function seedMondayLosciale(sql) {
  if (getSetting(sql, 'seed_seg16_losciale') != null) return;
  const h = sql.all('SELECT id, name FROM players WHERE active = 1').filter((p) => palavras('Valentina Losciale').every((x) => palavras(p.name).includes(x)));
  const d = h.length === 1 ? h[0] : null;
  let texto = 'Segunda 16, Losciale: não encontrei a jogadora na lista; aquecimento por marcar.';
  sql.tx(() => {
    if (d) {
      try {
        checkStaffBooking(sql, { day: SEG, court: 4, start: 780, kind: 'warmup', p1: d.id });
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, 4, 780, 'warmup', ?, 'staff', ?)", newToken(9), SEG, d.id, isoNow());
        let msgs = {};
        try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
        msgs[d.id] = {
          pt: `O teu aquecimento de segunda, 16 de novembro, está marcado: 13:00–13:30, Campo 4 (${NOMES[4]}), com treinador. Podes alterá-lo, mediante disponibilidade: vê primeiro se há um horário livre, cancela este em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
          en: `Your warm-up on Monday 16 November is booked: 13:00–13:30, Court 4 (${NOMES[4]}), with your coach. You can change it, subject to availability: first check there is a free slot, then cancel this one under “My bookings” and book the new one with the “With my coach” option.`,
          until: SEG,
        };
        setSetting(sql, 'player_msgs', JSON.stringify(msgs));
        texto = 'Segunda 16, Losciale: aquecimento marcado às 13:00 no campo 4 (Mimosa), com treinador.';
      } catch (e) { texto = `Segunda 16, Losciale: não consegui marcar às 13:00 no campo 4 (${e.code || String(e)}).`; }
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_seg16_losciale', texto);
    log(sql, 'staff', 'segunda_losciale', { texto });
  });
}

// Pedido do Luís a 15/11/2026 (20:17): shuttle de segunda, 16 de novembro, igual ao de domingo (Dorisol → Quinta Magnólia).
// 8 lugares às 08:00, 08:20, 08:40, 09:00, 09:20 e 09:40; 4 lugares às 10:00, 10:20 e 10:40; a partir das 11:00, a pedido.
// Tal como no domingo, não apaga nem altera viagens que já existam, nem muda o estado online/offline do dia. Uma só vez.
export function seedShuttleMonday(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const origin = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const dest = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  let added = 0;
  const ja = [];
  sql.tx(() => {
    for (const [time, seats] of [[480, 8], [500, 8], [520, 8], [540, 8], [560, 8], [580, 8], [600, 4], [620, 4], [640, 4]]) {
      const cur = sql.get('SELECT id, seats FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', SEG, time, origin, dest);
      if (cur) { ja.push(`${hm(time)} (${cur.seats} lugares)`); continue; }
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', SEG, time, origin, dest, seats === 8 ? '2 carros' : null, seats, isoNow());
      added += 1;
    }
    setSetting(sql, 'seed_shuttle_seg16', JSON.stringify({ added, origin, dest }));
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Shuttle de segunda 16: ${added} viagens criadas (${origin} → ${dest}).${ja.length ? ` Já existiam e não mexi: ${ja.join(', ')}.` : ''}`].filter(Boolean).join('\n'));
    log(sql, 'staff', 'shuttle_segunda', { added });
  });
}

// Pedido do Luís a 15/11/2026 (20:20, confirmado): no shuttle de segunda, 16, ficam só as 9 viagens de ida
// (Dorisol → Quinta Magnólia, 08:00 a 10:40). As restantes saem da lista; fica uma cópia guardada (definição
// «shuttle_arquivo_seg16») para se poderem repor. Viagens com jogadoras inscritas ou pedidos ligados não saem
// e são indicadas no resultado. Uma só vez.
export function seedShuttleMondayClean(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16_limpa') != null) return;
  const HORAS = [480, 500, 520, 540, 560, 580, 600, 620, 640];
  const trips = sql.all('SELECT * FROM shuttle WHERE day = ? ORDER BY time, id', SEG);
  const usada = (id) => sql.get('SELECT COUNT(*) AS n FROM shuttle_bookings WHERE trip_id = ?', id).n
    + sql.get("SELECT COUNT(*) AS n FROM shuttle_requests WHERE trip_id = ? AND status IN ('pending','accepted')", id).n;
  const ativa = (id) => sql.get('SELECT COUNT(*) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', id).n;
  const fica = new Set();
  for (const h of HORAS) {
    const c = trips.filter((t) => t.time === h && /doris/i.test(t.origin) && /magn/i.test(t.dest));
    const k = c.find((t) => ativa(t.id)) || c[0];
    if (k) fica.add(k.id);
  }
  const fora = [];
  const mantidas = [];
  sql.tx(() => {
    for (const t of trips) {
      if (fica.has(t.id)) continue;
      if (usada(t.id)) { mantidas.push(`${hm(t.time)} ${t.origin} → ${t.dest}${ativa(t.id) ? ` (${ativa(t.id)} inscrição/ões)` : ''}`); continue; }
      fora.push(t);
      sql.run('DELETE FROM shuttle WHERE id = ?', t.id);
    }
    setSetting(sql, 'shuttle_arquivo_seg16', JSON.stringify(fora));
    const linhas = [`Shuttle de segunda 16: ficaram ${fica.size} viagens de ida e saíram da lista ${fora.length} (cópia guardada).`];
    if (mantidas.length) linhas.push(`Não retirei, por terem inscrições ou pedidos: ${mantidas.join('; ')}.`);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', ...linhas].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_shuttle_seg16_limpa', JSON.stringify({ ficam: fica.size, fora: fora.length, mantidas }));
    log(sql, 'staff', 'shuttle_segunda_limpa', { fora: fora.length, mantidas });
  });
}

// Pedido do Luís a 15/11/2026 (20:24): na viagem das 08:40 de segunda, 16 (Dorisol → Quinta Magnólia), ficam 2 lugares
// reservados para o Paulo Cardoso e o Pedro Couto, que não estão na aplicação; os nomes aparecem ao condutor. Uma só vez.
export function seedShuttleMondayGuests(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16_extra') != null) return;
  const nomes = ['Paulo Cardoso', 'Pedro Couto'];
  const tr = sql.all('SELECT id, seats, origin, dest FROM shuttle WHERE day = ? AND time = 520 ORDER BY id', SEG).find((t) => /doris/i.test(t.origin) && /magn/i.test(t.dest));
  let texto = 'Shuttle de segunda 16, 08:40: não encontrei a viagem; lugares do Paulo Cardoso e do Pedro Couto por reservar.';
  sql.tx(() => {
    if (tr) {
      const usados = sql.get('SELECT COALESCE(SUM(1 + plus), 0) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', tr.id).n;
      sql.run('UPDATE shuttle SET guests = ? WHERE id = ?', JSON.stringify(nomes), tr.id);
      const livres = tr.seats - usados - nomes.length;
      texto = `Shuttle de segunda 16, 08:40: 2 lugares reservados para Paulo Cardoso e Pedro Couto.${livres < 0 ? ` Atenção: a viagem fica com ${-livres} pessoa(s) a mais do que os ${tr.seats} lugares.` : ` Ficam ${livres} lugares livres.`}`;
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_shuttle_seg16_extra', texto);
    log(sql, 'staff', 'shuttle_segunda_extra', { texto });
  });
}

// Decisão do Luís a 15/11/2026 (20:28): a viagem das 08:40 de segunda já tinha 8 jogadoras, por isso a reserva do
// Paulo Cardoso e do Pedro Couto sai dessa viagem (fica por definir outra hora). Nenhuma jogadora é retirada. Uma só vez.
export function seedShuttleMondayGuestsOff(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16_extra_off') != null) return;
  sql.tx(() => {
    sql.run('UPDATE shuttle SET guests = NULL WHERE day = ? AND time = 520 AND guests IS NOT NULL', SEG);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', 'Shuttle de segunda 16, 08:40: retirada a reserva do Paulo Cardoso e do Pedro Couto (viagem cheia com 8 jogadoras); falta definir a hora deles.'].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_shuttle_seg16_extra_off', '1');
    log(sql, 'staff', 'shuttle_segunda_extra_retirada', {});
  });
}

// Pedido do Luís a 15/11/2026 (20:31): afinal o Paulo Cardoso e o Pedro Couto ficam mesmo na viagem das 08:40 de
// segunda, 16 (Dorisol → Quinta Magnólia), com 2 lugares reservados e os nomes visíveis para o condutor. Uma só vez.
export function seedShuttleMondayGuestsBack(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16_extra_2') != null) return;
  const nomes = ['Paulo Cardoso', 'Pedro Couto'];
  const tr = sql.all('SELECT id, seats, origin, dest FROM shuttle WHERE day = ? AND time = 520 ORDER BY id', SEG).find((t) => /doris/i.test(t.origin) && /magn/i.test(t.dest));
  let texto = 'Shuttle de segunda 16, 08:40: não encontrei a viagem; lugares do Paulo Cardoso e do Pedro Couto por reservar.';
  sql.tx(() => {
    if (tr) {
      const usados = sql.get('SELECT COALESCE(SUM(1 + plus), 0) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', tr.id).n;
      sql.run('UPDATE shuttle SET guests = ? WHERE id = ?', JSON.stringify(nomes), tr.id);
      const livres = tr.seats - usados - nomes.length;
      texto = `Shuttle de segunda 16, 08:40: 2 lugares reservados para Paulo Cardoso e Pedro Couto (${usados} jogadora(s) inscrita(s)).${livres < 0 ? ` Atenção: a viagem fica com ${-livres} pessoa(s) a mais do que os ${tr.seats} lugares.` : ` Ficam ${livres} lugares livres.`}`;
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_shuttle_seg16_extra_2', texto);
    log(sql, 'staff', 'shuttle_segunda_extra', { texto });
  });
}

// Pedido do Luís a 16/11/2026 (11:38): o Pedro Couto (fora da aplicação) vai da Quinta Magnólia para o hotel (Dorisol)
// às 15:40 de segunda, 16. Se já houver viagem a essa hora, fica lá com lugar reservado; se não, cria-se uma (1 carro,
// 4 lugares). O nome fica visível para o condutor. Uma só vez.
export function seedShuttleMondayCouto(sql) {
  if (getSetting(sql, 'seed_shuttle_seg16_couto') != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const hotel = stops.find((p) => /doris/i.test(p)) || 'Dorisol';
  const qm = stops.find((p) => /magn/i.test(p)) || 'Quinta Magnólia';
  let texto;
  sql.tx(() => {
    let tr = sql.all('SELECT id, seats, origin, dest, guests FROM shuttle WHERE day = ? AND time = 940 ORDER BY id', SEG).find((t) => /magn/i.test(t.origin) && /doris/i.test(t.dest));
    const nova = !tr;
    if (!tr) {
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, 940, ?, ?, NULL, 4, ?)', SEG, qm, hotel, isoNow());
      tr = sql.all('SELECT id, seats, origin, dest, guests FROM shuttle WHERE day = ? AND time = 940 ORDER BY id DESC', SEG).find((t) => /magn/i.test(t.origin) && /doris/i.test(t.dest));
    }
    let gs = [];
    try { gs = JSON.parse(tr.guests || '[]'); } catch { gs = []; }
    if (!gs.includes('Pedro Couto')) gs.push('Pedro Couto');
    sql.run('UPDATE shuttle SET guests = ? WHERE id = ?', JSON.stringify(gs), tr.id);
    const usados = sql.get('SELECT COALESCE(SUM(1 + plus), 0) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', tr.id).n + gs.length;
    texto = `Shuttle de segunda 16, 15:40 (${tr.origin} → ${tr.dest}): Pedro Couto com lugar reservado${nova ? ', numa viagem nova de 4 lugares' : ', na viagem que já existia'}. Ocupação: ${usados}/${tr.seats}.${usados > tr.seats ? ' Atenção: há mais pessoas do que lugares.' : ''}`;
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_shuttle_seg16_couto', texto);
    log(sql, 'staff', 'shuttle_segunda_couto', { texto });
  });
}

// Lugar reservado no shuttle para alguém que não está na aplicação: fica na viagem que já exista a essa hora e nesse
// sentido ou, se não houver, numa viagem nova de 4 lugares (1 carro). O nome fica visível para o condutor. Uma só vez por «flag».
function reservaExtra(sql, flag, { day, time, de, para, nome, rotulo }) {
  if (getSetting(sql, flag) != null) return;
  const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p);
  const lugar = (re, alt) => stops.find((p) => re.test(p)) || alt;
  const sitios = { hotel: [/doris/i, 'Dorisol'], qm: [/magn/i, 'Quinta Magnólia'] };
  const [reO, altO] = sitios[de]; const [reD, altD] = sitios[para];
  sql.tx(() => {
    const acha = (ord) => sql.all(`SELECT id, seats, origin, dest, guests FROM shuttle WHERE day = ? AND time = ? ORDER BY id ${ord}`, day, time).find((t) => reO.test(t.origin) && reD.test(t.dest));
    let tr = acha('ASC');
    const nova = !tr;
    if (!tr) {
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, NULL, 4, ?)', day, time, lugar(reO, altO), lugar(reD, altD), isoNow());
      tr = acha('DESC');
    }
    let gs = [];
    try { gs = JSON.parse(tr.guests || '[]'); } catch { gs = []; }
    if (!gs.includes(nome)) gs.push(nome);
    sql.run('UPDATE shuttle SET guests = ? WHERE id = ?', JSON.stringify(gs), tr.id);
    const usados = sql.get('SELECT COALESCE(SUM(1 + plus), 0) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', tr.id).n + gs.length;
    const texto = `Shuttle de ${rotulo}, ${hm(time)} (${tr.origin} → ${tr.dest}): ${nome} com lugar reservado${nova ? ', numa viagem nova de 4 lugares' : ', na viagem que já existia'}. Ocupação: ${usados}/${tr.seats}.${usados > tr.seats ? ' Atenção: há mais pessoas do que lugares.' : ''}`;
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', texto].filter(Boolean).join('\n'));
    setSetting(sql, flag, texto);
    log(sql, 'staff', 'shuttle_lugar_reservado', { texto });
  });
}

// Pedido do Luís a 16/11/2026 (16:04): Pedro Couto às 16:45 de segunda, 16, do hotel (Dorisol) para a Quinta Magnólia.
export function seedShuttleMondayCouto2(sql) {
  reservaExtra(sql, 'seed_shuttle_seg16_couto_1645', { day: SEG, time: 1005, de: 'hotel', para: 'qm', nome: 'Pedro Couto', rotulo: 'segunda 16' });
}

// Pedido do Luís a 16/11/2026 (19:54), com a ordem de jogos de terça, 17 de novembro (7 jogos por campo, desde as 10:00).
//  - Jogos (1h30 por linha) no Dorisol (2) e no Dori Limpa (1): 10:00, 11:30, 13:00, 14:30, 16:00, 17:30 e 19:00 → 10:00–20:30.
//  - Aquecimentos de 30 min, com treinador, um por jogadora:
//      1.ª linha às 09:00 e 2.ª linha às 09:30, no campo onde jogam;
//      3.ª a 7.ª linhas no campo 4 (Mimosa): o encontro do Dori Limpa 1 hora antes e o do Dorisol meia hora mais cedo
//      (1h30 antes), porque não cabem todas no mesmo bloco. Num encontro de pares, as 4 jogadoras aquecem no mesmo bloco.
//  - Campo 3 (Buganvília): livre das 08:30 às 19:30, só com reservas de 1 hora certa (08:30, 09:30, 10:30…).
//  - Campo 4 (Mimosa): livre das 08:30 às 20:00 fora dos aquecimentos, com 30 ou 60 min.
//  - Máximo por jogadora: 60 min. Não muda o estado online/offline do dia. Uma só vez.
const TER = '2026-11-17';
const AQUEC_TER = [
  [2, 540, ['Valentina Losciale', 'Carlotta Moccia']],
  [1, 540, ['Dune Vaissaud', 'Polina Isakova']],
  [2, 570, ['Gabriela Agra Amorim', 'Charo Esquiva Banuls']],
  [1, 570, ['Jenny Lim', 'Dunja Maric']],
  [4, 600, ['Milana Ivantsiv', 'Arantxa Rus']],
  [4, 630, ['Kristina Novak', 'Anita Wagner', 'Aliesia Reva', 'Ilzie Reva']],
  [4, 690, ['Francisca Jorge', 'Maria Martinez Vaquero']],
  [4, 720, ['Julia Kaczmarska', 'Joy Wilhelmina Neureuter', 'Min Liu', 'Carlotta Moccia']],
  [4, 780, ['Celia Cervino Ruiz', 'Valentina Ryser']],
  [4, 810, ['Beatriz Castro', 'Madalena Sousa', 'Polina Isakova', 'Katarina Kujovic']],
  [4, 870, ['Weronika Ewald', 'Angelina Voloshchuk']],
  [4, 900, ['Ella Haavisto', 'Giulia Pereira de Aguiar', 'Charo Esquiva Banuls', 'Nellie Taraba Wallberg']],
  [4, 960, ['Kate Gardiner', 'Mia Wainwright', 'Beatriz Angelico', 'Madalena Fernandes']],
  [4, 990, ['Esther Adeshina', 'Camilla Zanolini', 'Gabriela Agra Amorim', 'Milana Ivantsiv']],
];

export function seedTuesday(sql) {
  if (getSetting(sql, 'seed_ter17') != null) return;
  const res = { booked: 0, missing: [], skipped: [], cancelled: 0 };
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  // O nome na aplicação pode ter menos apelidos do que na ordem de jogos (ou mais): procura por todas as palavras,
  // depois pelas palavras do nome mais curto, depois por nome próprio + último apelido. Só aceita se der uma única jogadora.
  const find = (nome) => {
    const w = palavras(nome);
    const tenta = [
      (p) => w.every((x) => p.w.includes(x)),
      (p) => p.w.length >= 2 && p.w.every((x) => w.includes(x)),
      (p) => p.w[0] === w[0] && p.w.includes(w[w.length - 1]),
      (p) => p.w[0] === w[0] && p.w.slice(1).some((x) => w.slice(1).includes(x)),
    ];
    for (const f of tenta) { const hit = players.filter(f); if (hit.length === 1) return hit[0]; if (hit.length > 1) return null; }
    return null;
  };
  const set = (court, start, type) => sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)
    ON CONFLICT(day, court, start) DO UPDATE SET type = excluded.type`, TER, court, start, type);
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    sql.run("INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, 'draft', ?)", TER, isoNow());
    sql.run('UPDATE days SET max_minutes = 60, updated_at = ? WHERE day = ?', isoNow(), TER);
    const retira = (b, porque, pq) => {
      sql.run('UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), `organização: ${porque}`, b.id);
      res.cancelled += 1;
      for (const pid of [b.p1, b.p2].filter(Boolean)) {
        msgs[pid] = {
          pt: `O teu treino de terça, 17 de novembro, às ${hm(b.start)} no Campo ${b.court} (${NOMES[b.court]}) foi retirado, porque ${porque}. Pedimos desculpa: por favor marca noutro horário.`,
          en: `Your practice on Tuesday 17 November at ${hm(b.start)} on Court ${b.court} (${NOMES[b.court]}) was removed, because ${pq}. We apologise: please book another time.`,
          until: TER,
        };
      }
    };
    // Campos 1 e 2: jogos das 10:00 às 20:30
    for (const court of [1, 2]) {
      for (let s = 600; s < 1230; s += BLOCK) set(court, s, 'match');
      for (const b of sql.all("SELECT id, p1, p2, start, court FROM bookings WHERE day = ? AND court = ? AND start >= 600 AND start < 1230 AND cancelled_at IS NULL AND by_role = 'player'", TER, court)) retira(b, 'esse campo tem jogos a essa hora', 'that court has matches at that time');
    }
    // Campo 3: 08:30–19:30, só horas certas; campo 4: 08:30–20:00. Só abre o que estava fechado ou por definir.
    for (const [court, fim] of [[3, 1170], [4, 1200]]) {
      for (let s = 510; s + BLOCK <= fim; s += BLOCK) {
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, 'open')
          ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE slots.type = 'closed'`, TER, court, s);
      }
    }
    let ho = {};
    try { ho = JSON.parse(getSetting(sql, 'hour_only') || '{}'); } catch { ho = {}; }
    ho[TER] = { courts: [3], anchor: 510 };
    setSetting(sql, 'hour_only', JSON.stringify(ho));
    // Aquecimentos: o bloco fica reservado para quem vai jogar (treinos de jogadoras que lá estivessem são retirados e avisados)
    const meus = new Map();
    for (const [court, start, nomes] of AQUEC_TER) {
      set(court, start, 'open');
      for (const b of sql.all("SELECT id, p1, p2, start, court FROM bookings WHERE day = ? AND court = ? AND start = ? AND cancelled_at IS NULL AND by_role = 'player'", TER, court, start)) retira(b, 'esse bloco é para o aquecimento de quem vai jogar', 'that slot is for the warm-up of players about to play');
      for (const nome of nomes) {
        const p = find(nome);
        if (!p) { res.missing.push(`${nome} (${hm(start)}, campo ${court})`); continue; }
        const clash = sql.get('SELECT court FROM bookings WHERE day = ? AND start = ? AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?)', TER, start, p.id, p.id);
        if (clash) { res.skipped.push(`${nome} (${hm(start)}: já tem reserva no campo ${clash.court})`); continue; }
        // Num encontro de pares cabem as 4 jogadoras no mesmo bloco, por isso aqui não se aplica o limite de 2 marcações por bloco
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, ?, ?, 'warmup', ?, 'staff', ?)", newToken(9), TER, court, start, p.id, isoNow());
        res.booked += 1;
        meus.set(p.id, [...(meus.get(p.id) || []), [court, start]]);
      }
    }
    for (const [pid, lista] of meus) {
      const pt = lista.map(([c, s]) => `${hm(s)}–${hm(s + BLOCK)}, Campo ${c} (${NOMES[c]})`).join(' e ');
      const en = lista.map(([c, s]) => `${hm(s)}–${hm(s + BLOCK)}, Court ${c} (${NOMES[c]})`).join(' and ');
      const n = lista.length > 1;
      msgs[pid] = {
        pt: `${n ? 'Os teus aquecimentos' : 'O teu aquecimento'} de terça, 17 de novembro, ${n ? 'estão marcados' : 'está marcado'}: ${pt}, com treinador. Podes ${n ? 'alterá-los' : 'alterá-lo'}, mediante disponibilidade: vê primeiro se há um horário livre, cancela em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
        en: `Your warm-up${n ? 's' : ''} on Tuesday 17 November ${n ? 'are' : 'is'} booked: ${en}, with your coach. You can change ${n ? 'them' : 'it'}, subject to availability: first check there is a free slot, then cancel under “My bookings” and book the new one with the “With my coach” option.`,
        until: TER,
      };
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    const total = AQUEC_TER.reduce((n, x) => n + x[2].length, 0);
    const linhas = [`Terça 17: jogos nos campos 1 e 2 (10:00–20:30); ${res.booked} de ${total} aquecimentos marcados; campo 3 aberto 08:30–19:30 só com reservas de 1 hora certa; campo 4 aberto 08:30–20:00; máximo 60 min por jogadora.`];
    if (res.missing.length) linhas.push(`Não encontrei na lista de jogadoras (aquecimento por marcar): ${res.missing.join('; ')}.`);
    if (res.skipped.length) linhas.push(`Não marquei: ${res.skipped.join('; ')}.`);
    if (res.cancelled) linhas.push(`Treinos de jogadoras retirados (com aviso a cada uma): ${res.cancelled}.`);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', ...linhas].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_ter17', JSON.stringify(res));
    log(sql, 'staff', 'terca_preparada', res);
  });
}

// Correção do Luís a 16/11/2026 (20:00): na terça, 17, quem joga singulares e pares só aquece uma vez.
// Fica o primeiro aquecimento (o do primeiro jogo); os seguintes são retirados. Uma só vez.
export function seedTuesdayOnce(sql) {
  if (getSetting(sql, 'seed_ter17_uma_vez') != null) return;
  const fora = [];
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    const rows = sql.all("SELECT b.id, b.p1, b.court, b.start, p.name FROM bookings b JOIN players p ON p.id = b.p1 WHERE b.day = ? AND b.kind = 'warmup' AND b.by_role = 'staff' AND b.cancelled_at IS NULL ORDER BY b.start, b.id", TER);
    const visto = new Map();
    for (const r of rows) {
      if (!visto.has(r.p1)) { visto.set(r.p1, r); continue; }
      sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: só um aquecimento por jogadora' WHERE id = ?", isoNow(), r.id);
      fora.push(`${r.name} (${hm(r.start)}, campo ${r.court})`);
      const k = visto.get(r.p1);
      const h = `${hm(k.start)}–${hm(k.start + BLOCK)}`;
      msgs[r.p1] = {
        pt: `O teu aquecimento de terça, 17 de novembro, está marcado: ${h}, Campo ${k.court} (${NOMES[k.court]}), com treinador. Podes alterá-lo, mediante disponibilidade: vê primeiro se há um horário livre, cancela em «As minhas reservas» e marca o novo com a opção «Com treinador».`,
        en: `Your warm-up on Tuesday 17 November is booked: ${h}, Court ${k.court} (${NOMES[k.court]}), with your coach. You can change it, subject to availability: first check there is a free slot, then cancel under “My bookings” and book the new one with the “With my coach” option.`,
        until: TER,
      };
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Terça 17: quem joga singulares e pares fica só com o primeiro aquecimento. Retirados: ${fora.length ? fora.join('; ') : 'nenhum'}.`].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_ter17_uma_vez', JSON.stringify(fora));
    log(sql, 'staff', 'terca_um_aquecimento', { fora });
  });
}

// Pedido do Luís a 16/11/2026 (20:03): na terça, 17, no campo 4 (Mimosa), com treinador:
//  - Francisca Jorge: 11:30–12:00 (já marcado) e 12:30–13:00;
//  - Matilde Jorge: 12:00–13:00.
// Às 12:00 o bloco já tem o aquecimento de um encontro de pares; a Matilde entra no lugar que ficou livre. Uma só vez.
export function seedTuesdayJorge(sql) {
  if (getSetting(sql, 'seed_ter17_jorge') != null) return;
  const players = sql.all('SELECT id, name FROM players WHERE active = 1').map((p) => ({ ...p, w: palavras(p.name) }));
  const um = (nome) => { const h = players.filter((p) => palavras(nome).every((x) => p.w.includes(x))); return h.length === 1 ? h[0] : null; };
  const linhas = [];
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    for (const [nome, blocos] of [['Francisca Jorge', [690, 750]], ['Matilde Jorge', [720, 750]]]) {
      const p = um(nome);
      if (!p) { linhas.push(`${nome}: não encontrei na lista de jogadoras; por marcar.`); continue; }
      const ok = [];
      for (const start of blocos) {
        const ja = sql.get('SELECT court FROM bookings WHERE day = ? AND start = ? AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?)', TER, start, p.id, p.id);
        if (ja) { if (ja.court === 4) ok.push(start); else linhas.push(`${nome}, ${hm(start)}: já tem reserva no campo ${ja.court}; não mexi.`); continue; }
        const n = sql.get('SELECT COUNT(*) AS n FROM bookings WHERE day = ? AND court = 4 AND start = ? AND cancelled_at IS NULL', TER, start).n;
        if (n >= 4) { linhas.push(`${nome}, ${hm(start)}: o campo 4 já tem ${n} jogadoras nesse bloco; não marquei.`); continue; }
        sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, 4, ?, 'open') ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE slots.type = 'closed'`, TER, start);
        sql.run("INSERT INTO bookings(grp, day, court, start, kind, p1, by_role, created_at) VALUES (?, ?, 4, ?, 'warmup', ?, 'staff', ?)", newToken(9), TER, start, p.id, isoNow());
        ok.push(start);
      }
      if (ok.length) {
        const junta = ok.length === 2 && ok[1] === ok[0] + BLOCK ? [`${hm(ok[0])}–${hm(ok[1] + BLOCK)}`] : ok.map((s) => `${hm(s)}–${hm(s + BLOCK)}`);
        linhas.push(`${nome}: ${junta.join(' e ')} no campo 4 (Mimosa), com treinador.`);
        msgs[p.id] = {
          pt: `O teu treino de terça, 17 de novembro, está marcado: ${junta.join(' e ')}, Campo 4 (${NOMES[4]}), com treinador.`,
          en: `Your practice on Tuesday 17 November is booked: ${junta.join(' and ')}, Court 4 (${NOMES[4]}), with your coach.`,
          until: TER,
        };
      }
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Terça 17, pedidos: ${linhas.join(' ')}`].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_ter17_jorge', JSON.stringify(linhas));
    log(sql, 'staff', 'terca_jorge', { linhas });
  });
}

// Pedido do Luís a 16/11/2026 (20:06, confirmado): na terça, 17, o campo 4 (Mimosa) fica todo disponível para as
// jogadoras marcarem; saem os aquecimentos que a organização lá tinha posto, menos os da Francisca e da Matilde Jorge.
// Os aquecimentos das duas primeiras linhas (campos 1 e 2) mantêm-se. Uma só vez.
export function seedTuesdayCourt4Free(sql) {
  if (getSetting(sql, 'seed_ter17_c4_livre') != null) return;
  const fora = [];
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    const rows = sql.all("SELECT b.id, b.p1, b.start, p.name FROM bookings b JOIN players p ON p.id = b.p1 WHERE b.day = ? AND b.court = 4 AND b.kind = 'warmup' AND b.by_role = 'staff' AND b.cancelled_at IS NULL ORDER BY b.start, b.id", TER);
    for (const r of rows) {
      const w = palavras(r.name);
      if (w.includes('jorge') && (w.includes('francisca') || w.includes('matilde'))) continue;
      sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'organização: campo 4 fica livre' WHERE id = ?", isoNow(), r.id);
      fora.push(`${r.name} (${hm(r.start)})`);
      // o aviso pessoal dizia que o aquecimento estava marcado: deixa de fazer sentido
      if (msgs[r.p1] && msgs[r.p1].until === TER && !sql.get("SELECT 1 AS x FROM bookings WHERE day = ? AND p1 = ? AND kind = 'warmup' AND by_role = 'staff' AND cancelled_at IS NULL", TER, r.p1)) delete msgs[r.p1];
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Terça 17: campo 4 todo disponível; ficam só os treinos da Francisca e da Matilde Jorge. Aquecimentos retirados (${fora.length}): ${fora.join('; ') || 'nenhum'}.`].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_ter17_c4_livre', JSON.stringify(fora));
    log(sql, 'staff', 'terca_campo4_livre', { fora });
  });
}

// Pedido do Luís a 16/11/2026 (20:14): na terça, 17, as jogadoras que estão no campo 4 (Mimosa) das 11:00 às 11:30
// passam para as 10:00–10:30, no mesmo campo. Só muda se couberem às 10:00 e se não tiverem já outra coisa a essa hora;
// cada uma recebe um aviso. Uma só vez.
export function seedTuesdayMove11(sql) {
  if (getSetting(sql, 'seed_ter17_11_para_10') != null) return;
  const nome = new Map(sql.all('SELECT id, name FROM players').map((p) => [p.id, p.name]));
  const ok = []; const nao = [];
  sql.tx(() => {
    let msgs = {};
    try { msgs = JSON.parse(getSetting(sql, 'player_msgs') || '{}'); } catch { msgs = {}; }
    sql.run(`INSERT INTO slots(day, court, start, type) VALUES (?, 4, 600, 'open') ON CONFLICT(day, court, start) DO UPDATE SET type = 'open' WHERE slots.type = 'closed'`, TER);
    for (const b of sql.all('SELECT id, p1, p2, kind FROM bookings WHERE day = ? AND court = 4 AND start = 660 AND cancelled_at IS NULL ORDER BY id', TER)) {
      const quem = [b.p1, b.p2].filter(Boolean);
      const rot = quem.map((id) => nome.get(id) || '').join(' + ') + (b.kind === 'warmup' ? ' (com treinador)' : '');
      const cheio = sql.get('SELECT COUNT(*) AS n FROM bookings WHERE day = ? AND court = 4 AND start = 600 AND cancelled_at IS NULL', TER).n >= 2;
      const ocupada = quem.find((id) => sql.get('SELECT 1 AS x FROM bookings WHERE day = ? AND start = 600 AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?)', TER, id, id));
      if (cheio || ocupada) { nao.push(`${rot}: ${cheio ? 'o campo 4 já está completo às 10:00' : `${nome.get(ocupada)} já tem reserva às 10:00`}`); continue; }
      sql.run('UPDATE bookings SET start = 600 WHERE id = ?', b.id);
      ok.push(rot);
      for (const id of quem) {
        msgs[id] = {
          pt: `A organização mudou o teu treino de terça, 17 de novembro, no Campo 4 (${NOMES[4]}): passou das 11:00 para as 10:00–10:30.`,
          en: `The organisers moved your practice on Tuesday 17 November on Court 4 (${NOMES[4]}): it is now 10:00–10:30 instead of 11:00.`,
          until: TER,
        };
      }
    }
    setSetting(sql, 'player_msgs', JSON.stringify(msgs));
    const linhas = [`Terça 17, campo 4, 11:00 → 10:00: ${ok.length ? `mudei ${ok.join('; ')}` : 'não havia ninguém para mudar'}.`];
    if (nao.length) linhas.push(`Não mudei: ${nao.join('; ')}.`);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', ...linhas].filter(Boolean).join('\n'));
    setSetting(sql, 'seed_ter17_11_para_10', JSON.stringify({ ok, nao }));
    log(sql, 'staff', 'terca_11_para_10', { ok, nao });
  });
}

// Pedido do Luís a 16/11/2026 (20:30): Paulo Cardoso e Pedro Couto no shuttle das 08:40 de terça, 17 (hotel → Quinta Magnólia).
export function seedShuttleTuesdayGuests(sql) {
  reservaExtra(sql, 'seed_shuttle_ter17_cardoso', { day: TER, time: 520, de: 'hotel', para: 'qm', nome: 'Paulo Cardoso', rotulo: 'terça 17' });
  reservaExtra(sql, 'seed_shuttle_ter17_couto', { day: TER, time: 520, de: 'hotel', para: 'qm', nome: 'Pedro Couto', rotulo: 'terça 17' });
}
