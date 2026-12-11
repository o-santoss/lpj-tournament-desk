// Núcleo da app (API): recebe um Request e devolve um Response. Corre igual no Node e na Cloudflare.
// Todas as validações (códigos, permissões, regras de reserva) são feitas aqui, no servidor.
import { fixSaturdayCourts, seedSaturday, seedSunday, seedSundayCourt3, seedSundayEarly, seedSundayNotice, seedSundayReopen, seedSundayNovak, seedSundayDefalco, seedShuttleSunday, seedMonday, seedMondayCourts34, seedMondayDefalco, seedMondayMadalena, seedMondayLosciale, seedShuttleMonday, seedShuttleMondayClean, seedShuttleMondayGuests, seedShuttleMondayGuestsOff, seedShuttleMondayGuestsBack, seedShuttleMondayCouto, seedShuttleMondayCouto2, seedTuesday, seedTuesdayOnce, seedTuesdayJorge, seedTuesdayCourt4Free, seedTuesdayMove11, seedShuttleTuesdayGuests, seedShuttleWeek, seedShuttleSaturday, seedShuttleRequestTest } from './day-seed.js';
import { migrate, newCode, newToken, sameText, getSetting, setSetting, log } from './db.js';
import { BLOCK, PAIRS_PER_BLOCK, DAILY_MAX, SLOT_TYPES, SESSION_DAYS, SHUTTLE_SEATS, SHUTTLE_MAX_PENDING } from './config.js';
import { cfg, mod, shown, publicCfg } from './ctx.js';
import { nowMadeira, hhmm, isoNow, hasStarted, reached } from './time.js';
import { makeTeam } from './team.js';
import { makeAcc } from './acc.js';
import { makeFeedback } from './feedback.js';
import { makeCoaches } from './coaches.js';
import { makeLfp } from './lfp.js';
import {
  Refusal, counts, checkPlayerBooking, checkStaffBooking, validDay, validCourt, validStart,
  playerDay, trainingMinutes, blockUsed, dayMax, nextTrainingEnd, campRules, limitRows, limitMinutes,
  fixedRules, checkFixed,
} from './rules.js';

export const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "script-src 'self'",
    "connect-src 'self'",
    // A app abre dentro da página do lpjsports.pt
    "frame-ancestors 'self' https://lpjsports.pt https://www.lpjsports.pt https://*.myshopify.com https://admin.shopify.com",
  ].join('; '),
};

export function makeCore({ sql, staffCode, seedTeam = false, mail = null, quiet = false }) {
  // Aviso por e-mail à driver quando uma jogadora reserva ou pede shuttle. Só envia se o serviço de envio estiver
  // configurado (worker/mail.js); uma falha no envio nunca impede a reserva.
  function shuttleMail(kind, player, x) {
    if (!mail) return;
    const d = new Date(`${x.day}T12:00:00Z`);
    const dia = `${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][d.getUTCDay()]}, ${d.getUTCDate()} de novembro`;
    const titulo = { book: 'Shuttle reservado', ask: 'PEDIDO de shuttle por responder', cancel: 'Reserva de shuttle cancelada' }[kind];
    const text = [
      `Madeira Ladies Open · ${titulo}`, '',
      `Jogador/a: ${player.name}`, `Dia: ${dia}`, `Hora: ${hhmm(x.time)}`, `Percurso: ${x.origin} → ${x.dest}`,
      `Pessoas: ${x.plus ? '2 (jogador/a + treinador)' : '1'}`,
      ...(kind === 'ask' ? ['', 'Para aceitar ou recusar, abre a aplicação do staff, separador «Shuttle».'] : []),
    ].join('\n');
    try { mail(`${titulo} · ${hhmm(x.time)} · ${player.name}`, text); } catch { /* o aviso é um extra */ }
  }

  migrate(sql);
  let STAFF = staffCode || getSetting(sql, 'staff_code');
  if (!STAFF) {
    STAFF = 'STAFF-' + newToken(6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
    setSetting(sql, 'staff_code', STAFF);
    if (!quiet) console.log(`[mlo] Código do staff criado: ${STAFF} (defina STAFF_CODE para o fixar)`);
  }

  // Número que muda sempre que há uma escrita; serve para reaproveitar listas já lidas enquanto nada muda
  let versao = 0;

  // Tentativas de entrada por IP. No recinto do torneio toda a gente (jogadoras e staff) partilha o mesmo IP do Wi-Fi,
  // por isso o bloqueio só conta CÓDIGOS ERRADOS DIFERENTES: o mesmo código errado repetido (um telemóvel com um código
  // antigo guardado, alguém a insistir no mesmo engano) conta uma vez. 40 códigos errados diferentes em 10 min bloqueiam.
  const tentativas = new Map();
  const JANELA = 10 * 60 * 1000;
  const LIMITE = 40;
  function bloqueado(ip) {
    const t = Date.now();
    const m = tentativas.get(ip);
    if (!m) return false;
    for (const [k, ts] of m) if (t - ts >= JANELA) m.delete(k);
    if (!m.size) tentativas.delete(ip);
    return m.size >= LIMITE;
  }
  function falhou(ip, code = '') {
    const k = String(code || '').trim().toUpperCase();
    if (!k) return; // pedido sem código não é uma tentativa de adivinhar
    if (!tentativas.has(ip)) tentativas.set(ip, new Map());
    tentativas.get(ip).set(k.slice(0, 40), Date.now());
  }

  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY },
  });
  const refuse = (status, code, params = {}) => json(status, { error: { code, params } });

  async function readJson(request) {
    const txt = await request.text();
    if (txt.length > 200_000) throw new Refusal('too_large');
    if (!txt) return {};
    try { return JSON.parse(txt); } catch { throw new Refusal('bad_json'); }
  }

  // Aviso que a organização escreve para as jogadoras, em português e em inglês
  const NOTICE_INICIAL = {
    pt: 'Os campos de treino para sábado, 14 de novembro, ficam disponíveis na sexta-feira, dia 13, a partir das 18:00.',
    en: 'Practice courts for Saturday 14 November will be available on Friday 13 from 18:00.',
  };
  if (seedTeam && getSetting(sql, 'player_notice') == null) setSetting(sql, 'player_notice', JSON.stringify(NOTICE_INICIAL));
  // Pedido do Luís a 18/11/2026: o aviso amarelo passa a explicar o aquecimento de quem joga no dia seguinte.
  // Entra uma só vez; depois muda-se ou tira-se no painel («Aviso para as jogadoras»).
  const NOTICE_AQUECIMENTO = {
    pt: 'Jogadoras que jogam no dia seguinte: o campo de treino para o aquecimento fica marcado, por defeito, entre 1 hora e 1 hora e 30 minutos antes da hora prevista do jogo.\nSe preferirem outra hora, enviem mensagem ao Diretor de Prova até os campos de treino serem publicados. Depois de estarem online, podem fazer a reserva aqui na aplicação, caso haja vaga disponível.',
    en: 'Players with a match the next day: your practice court for warm-up is booked by default 1 hour to 1 hour 30 minutes before your scheduled match time.\nIf you prefer a different time, message the Tournament Director before the practice courts are published. Once they are online, you can book here in the app, if a slot is available.',
  };
  if (seedTeam && !getSetting(sql, 'notice_aquecimento_1811')) {
    setSetting(sql, 'player_notice', JSON.stringify(NOTICE_AQUECIMENTO));
    setSetting(sql, 'notice_aquecimento_1811', '1');
  }
  // Lugares reservados para pessoas que não estão na aplicação (nomes em JSON): contam como ocupados e o condutor vê os nomes
  try { sql.exec('ALTER TABLE shuttle ADD COLUMN guests TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Passageiros que não são jogadores/as: treinadores, pessoas da equipa e nomes escritos à mão. A driver e o diretor do
  // torneio põem-nos nas viagens (pedido do Luís a 20/11/2026). Cada um ocupa um lugar. Ao tirar, fica marcado como tirado.
  sql.exec(`CREATE TABLE IF NOT EXISTS shuttle_others (
    id INTEGER PRIMARY KEY,
    trip_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('coach','team','name')),
    ref_id INTEGER,
    name TEXT NOT NULL,
    added_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    cancelled_by TEXT
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS sho_trip ON shuttle_others(trip_id) WHERE cancelled_at IS NULL');
  if (seedTeam) seedSaturday(sql, NOTICE_INICIAL);
  if (seedTeam) fixSaturdayCourts(sql);
  if (seedTeam) seedShuttleSaturday(sql, SHUTTLE_SEATS); // antes da semana, para as paragens ficarem com o mesmo nome
  if (seedTeam) seedShuttleWeek(sql, SHUTTLE_SEATS);
  if (seedTeam) seedShuttleRequestTest(sql);
  if (seedTeam) seedSunday(sql);
  if (seedTeam) seedSundayCourt3(sql);
  if (seedTeam) seedSundayEarly(sql);
  if (seedTeam) seedSundayNotice(sql);
  if (seedTeam) seedSundayReopen(sql);
  if (seedTeam) seedSundayNovak(sql);
  if (seedTeam) seedSundayDefalco(sql);
  if (seedTeam) seedShuttleSunday(sql);
  if (seedTeam) seedMonday(sql);
  if (seedTeam) seedMondayCourts34(sql);
  if (seedTeam) seedMondayDefalco(sql);
  if (seedTeam) seedMondayMadalena(sql);
  if (seedTeam) seedMondayLosciale(sql);
  if (seedTeam) seedShuttleMonday(sql);
  if (seedTeam) seedShuttleMondayClean(sql);
  if (seedTeam) seedShuttleMondayGuests(sql);
  if (seedTeam) seedShuttleMondayGuestsOff(sql);
  if (seedTeam) seedShuttleMondayGuestsBack(sql);
  if (seedTeam) seedShuttleMondayCouto(sql);
  if (seedTeam) seedShuttleMondayCouto2(sql);
  if (seedTeam) seedTuesday(sql);
  if (seedTeam) seedTuesdayOnce(sql);
  if (seedTeam) seedTuesdayJorge(sql);
  if (seedTeam) seedTuesdayCourt4Free(sql);
  if (seedTeam) seedTuesdayMove11(sql);
  if (seedTeam) seedShuttleTuesdayGuests(sql);
  // Álbuns de fotografias. No MLO, enquanto a organização não mexer na lista, valem os que o Luís deu a 15 e 16/11/2026;
  // um torneio novo começa sem álbuns.
  const FOTOS_INICIAIS = [
    { label: 'Dia 1', url: 'https://we.tl/t-0c2fyWgenLFOixeg' },
    { label: 'Dia 1 extra', url: 'https://we.tl/t-eddVabUv9s0Lfd6o' },
    { label: 'Dia 2', url: 'https://we.tl/t-qevnQFiNGuty5FBU' },
    { label: 'Cerimónia de abertura', url: 'https://we.tl/t-WBZtozTLY1XaXEi1' },
  ];
  function photoAlbums() {
    const base = cfg().legacy ? FOTOS_INICIAIS : [];
    try { const a = JSON.parse(getSetting(sql, 'photos') || 'null'); return Array.isArray(a) ? a : base; } catch { return base; }
  }
  // Aviso só para uma jogadora (por exemplo, treino mudado ou retirado pela organização)
  function personalMsg(pid) {
    // cada aviso fala de um dia (campo «until»; os primeiros eram de sábado, 14 de novembro) e deixa de aparecer quando esse dia acaba
    try {
      const m = JSON.parse(getSetting(sql, 'player_msgs') || '{}')[pid];
      if (!m) return null;
      const dia = m.until || '2026-11-14';
      // o aviso só aparece com o dia a que se refere online, e sai quando esse dia acaba
      if (nowMadeira().day > dia || dayStatus(dia) !== 'published') return null;
      return { pt: m.pt || '', en: m.en || '' };
    } catch { return null; }
  }
  function playerNotice() {
    try {
      const n = JSON.parse(getSetting(sql, 'player_notice') || '{}');
      // o aviso inicial («sábado fica disponível na sexta às 18:00») já passou: não volta a aparecer
      if (n.pt === NOTICE_INICIAL.pt) return { pt: '', en: '' };
      return { pt: n.pt || '', en: n.en || '' };
    } catch { return { pt: '', en: '' }; }
  }
  // Avisos por cor, no topo da página das jogadoras: vermelho (importante), azul (informação) e amarelo (aviso do dia, acima).
  // Cada torneio muda-os no painel (Treinos › Avisos para as jogadoras). Enquanto ninguém mexer, valem estes textos.
  const AVISOS_INICIAIS = {
    red: {
      pt: 'Os campos de treino do dia seguinte só ficam disponíveis depois de terminar o último jogo do dia e de a ordem de jogos estar finalizada.',
      en: 'Practice courts for the next day are only released after the last match of the day has finished and the order of play is final.',
    },
    blue: { pt: 'O Welcome Desk abre todos os dias às 08:45.', en: 'The Welcome Desk opens every day at 08:45.' },
  };
  function noticeOf(kind) {
    if (kind === 'yellow') return playerNotice();
    try {
      const n = JSON.parse(getSetting(sql, `player_notice_${kind}`) || 'null');
      if (n) return { pt: n.pt || '', en: n.en || '' };
    } catch { /* fica o texto inicial */ }
    // os textos iniciais são os do MLO; um torneio novo começa sem avisos
    return cfg().legacy ? { ...AVISOS_INICIAIS[kind] } : { pt: '', en: '' };
  }
  const allNotices = () => ({ red: noticeOf('red'), blue: noticeOf('blue'), yellow: noticeOf('yellow') });
  // Avisos da equipa (pedido do Luís a 28/11/2026): como os dos/as jogadores/as, o diretor de prova põe e tira.
  // No MLO, o amarelo começa com a regra do cofre dos atrasos, que antes estava fixa na app da equipa.
  const AVISOS_EQUIPA_INICIAIS = {
    yellow: {
      pt: 'Quem chegar atrasado deixa 1 € no cofre.\nO dinheiro que ficar no cofre vai para o jantar da equipa a seguir ao torneio.',
      en: 'Anyone who arrives late puts €1 in the safe.\nThe money in the safe goes towards the team dinner after the tournament.',
    },
  };
  function teamNoticeOf(kind) {
    try {
      const n = JSON.parse(getSetting(sql, `team_notice_${kind}`) || 'null');
      if (n) return { pt: n.pt || '', en: n.en || '' };
    } catch { /* fica o texto inicial */ }
    return cfg().legacy && AVISOS_EQUIPA_INICIAIS[kind] ? { ...AVISOS_EQUIPA_INICIAIS[kind] } : { pt: '', en: '' };
  }
  const teamNotices = () => ({ red: teamNoticeOf('red'), blue: teamNoticeOf('blue'), yellow: teamNoticeOf('yellow') });

  // Equipa do torneio: turnos por área e caixa do welcome desk (server/team.js)
  const team = makeTeam({
    sql, json, refuse, readJson, bloqueado, falhou, seed: seedTeam, versao: () => versao, notices: teamNotices,
    // viagens, lugares e passageiros, sem pedidos nem gestão
    shuttle: {
      view: (driver) => {
        const v = shuttleView({ role: 'staff' });
        // a driver vê também os pedidos por responder, para aceitar ou recusar
        return {
          trips: v.trips, info: v.info, now: v.now, clashes: v.clashes,
          // a driver vê também os pedidos por responder (aceitar ou recusar) e pode pôr e tirar pessoas das viagens
          // e cria viagens novas (pedido do Luís a 22/11/2026): dias de hoje em diante, sítios já usados e dias online
          ...(driver ? { days: v.days.filter((d) => d >= v.now.day), stops: v.stops, online: (v.shuttleDays || []).filter((x) => x.status === 'published').map((x) => x.day) } : {}),
          ...(driver ? { requests: v.requests.filter((r) => r.status === 'pending'), canDecide: true, canEdit: true, choices: { ...v.choices, players: activePlayers() } } : {}),
        };
      },
      decide: (id, action, b, actor) => decideShuttle(id, action, b, actor),
      // viagem nova criada pela driver: as mesmas regras do diretor, mas só de agora em diante
      addTrip: (b, actor) => {
        const t = readTrip(b);
        const now = nowMadeira();
        if (t.day < now.day || (t.day === now.day && t.time <= now.min)) throw new Refusal('shuttle_trip_past');
        if (t.origin.toLowerCase() === t.dest.toLowerCase()) throw new Refusal('shuttle_same_place');
        sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', t.day, t.time, t.origin, t.dest, t.note || null, t.seats, isoNow());
        log(sql, actor, 'shuttle_nova', t);
      },
      seat: (b, teamId) => bookSeat({ tripId: Number(b.trip), playerId: Number(b.player), plus: !!b.plus, role: 'staff', teamId }),
      other: (b, actor) => addOther(b, actor),
      removeSeat: (id, actor) => removeSeat(id, actor),
      removeOther: (id, actor) => removeOther(id, actor),
    },
  });
  // Contabilidade do torneio, com código próprio (server/acc.js)
  const acc = makeAcc({ sql, json, refuse, readJson, bloqueado, falhou, seed: seedTeam });
  // Opiniões das jogadoras e do staff sobre a app (server/feedback.js)
  const feedback = makeFeedback({ sql, json, refuse, readJson, bloqueado, falhou, teamByCode: team.byCode });

  function session(request) {
    const h = request.headers.get('authorization') || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!tok) return null;
    const s = sql.get('SELECT * FROM sessions WHERE token = ?', tok);
    if (!s || s.expires_at < isoNow()) return null;
    if (s.role === 'player' && s.coach_id) {
      // treinador: age como a jogadora escolhida (só as que lhe estão atribuídas, ativas)
      const c = coaches.get(s.coach_id);
      if (!c || !c.active) return null;
      const pls = coaches.playersOf(c.id);
      if (!pls.length) return null;
      let cur = pls.find((x) => x.id === s.player_id);
      if (!cur) { cur = pls[0]; sql.run('UPDATE sessions SET player_id = ? WHERE token = ?', cur.id, s.token); }
      return { ...s, player_id: cur.id, player: { id: cur.id, name: cur.name, active: 1 }, coach: { id: c.id, name: c.name, players: pls } };
    }
    if (s.role === 'player') {
      const p = sql.get('SELECT id, name, active FROM players WHERE id = ?', s.player_id);
      if (!p || !p.active) return null;
      return { ...s, player: p };
    }
    return s;
  }

  function newSession(role, playerId = null, coachId = null) {
    const token = newToken();
    const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
    sql.run('INSERT INTO sessions(token, role, player_id, coach_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', token, role, playerId, coachId, isoNow(), exp);
    return token;
  }

  const names = () => new Map(sql.all('SELECT id, name FROM players').map((p) => [p.id, p.name]));
  const dayRows = (day) => sql.all('SELECT court, start, type FROM slots WHERE day = ? ORDER BY start, court', day);
  const dayBookings = (day) => sql.all('SELECT * FROM bookings WHERE day = ? AND cancelled_at IS NULL ORDER BY start, court, id', day);
  const dayStatus = (day) => sql.get('SELECT status FROM days WHERE day = ?', day)?.status;
  const count = (q, ...a) => sql.get(q, ...a)?.n ?? 0;

  function gridRows(slots) {
    if (!slots.length) return [];
    const min = Math.min(...slots.map((s) => s.start));
    const max = Math.max(...slots.map((s) => s.start));
    const out = [];
    for (let s = min; s <= max; s += BLOCK) out.push(s);
    return out;
  }

  function publicBooking(r, nm, viewer) {
    const other = r.p1 === viewer ? r.p2 : r.p1;
    return {
      id: r.id, day: r.day, court: r.court, start: r.start, end: r.start + BLOCK, kind: r.kind,
      partner: r.kind === 'pair' ? nm.get(other) || '' : null,
      coach: r.kind === 'warmup' ? r.coach : null,
      bookedBy: r.by_role === 'staff' ? 'staff' : (r.by_player === viewer && !r.by_coach ? 'self' : nm.get(r.by_player) || ''),
      // marcado pelo treinador (em nome da jogadora)
      byCoach: r.by_coach ? coaches.nameOf(r.by_coach) || '—' : null,
      grp: r.grp,
      // A jogadora pode cancelar os treinos marcados pelas jogadoras, enquanto não começarem
      // a jogadora cancela o que ela própria marcou e também o aquecimento que a organização lhe marcou (para o poder mudar)
      // Pedido do Luís a 16/11/2026: a jogadora também pode cancelar (e marcar de novo) o que a organização lhe marcou
      canCancel: !hasStarted(r.day, r.start),
    };
  }

  // ---------- Jogadora ----------
  function playerDayView(day, me) {
    const slots = dayRows(day);
    const bks = dayBookings(day);
    const nm = names();
    const cells = slots.map((s) => {
      const here = bks.filter((b) => b.court === s.court && b.start === s.start);
      const mine = here.find((b) => b.p1 === me.id || b.p2 === me.id);
      // Quem está com treinador fica à vista de todas: outras jogadoras podem querer juntar-se nesse campo
      const coached = here.filter((b) => b.kind === 'warmup' && b.p1 !== me.id).map((b) => nm.get(b.p1) || '').filter(Boolean);
      // Pedido do Luís a 15/11/2026: todas as jogadoras veem quem está em cada campo e hora (duplas e com treinador)
      // Pedido do Luís a 28/11/2026: com treinador, aparece também o nome do treinador
      const who = here.filter((b) => b !== mine).map((b) => ({
        names: [b.p1, b.p2].filter(Boolean).map((id) => nm.get(id) || '').filter(Boolean),
        coach: b.kind === 'warmup',
        coachName: b.kind === 'warmup' ? (b.coach || (b.by_coach ? coaches.nameOf(b.by_coach) : '') || '') : '',
      }));
      return { court: s.court, start: s.start, type: s.type, used: here.length, coached, who, mine: mine ? publicBooking(mine, nm, me.id) : null };
    });
    const now = nowMadeira();
    const myRows = bks.filter((b) => b.p1 === me.id || b.p2 === me.id);
    // Minutos que contam para o máximo do dia: por treinar (regra «depois de treinar, pode marcar mais») ou do dia todo
    const rules = campRules(sql);
    const minutesBy = new Map();
    for (const b of limitRows(bks, day, now, rules)) {
      for (const p of [b.p1, b.p2]) if (p != null) minutesBy.set(p, (minutesBy.get(p) || 0) + BLOCK);
    }
    const players = sql.all('SELECT id, name FROM players WHERE active = 1 ORDER BY name COLLATE NOCASE')
      .filter((p) => p.id !== me.id)
      .map((p) => ({ id: p.id, name: p.name, minutes: minutesBy.get(p.id) || 0 }));
    return {
      day, now, rows: gridRows(slots), cells, maxMinutes: dayMax(sql, day), fixed: fixedRules(sql, day),
      myMinutes: limitMinutes(myRows, day, now, rules), myTotal: trainingMinutes(myRows), myNextEnd: nextTrainingEnd(myRows, day, now), players, rules,
    };
  }

  function myBookings(me) {
    const nm = names();
    // Só os dias que a organização já pôs online: o que estiver marcado num dia ainda offline fica escondido até lá
    const online = new Set(sql.all("SELECT day FROM days WHERE status = 'published'").map((d) => d.day));
    const rows = sql.all('SELECT * FROM bookings WHERE cancelled_at IS NULL AND (p1 = ? OR p2 = ?) ORDER BY day, start', me.id, me.id).filter((r) => online.has(r.day));
    const byDay = {};
    for (const r of rows) {
      byDay[r.day] ??= { day: r.day, minutes: 0, items: [] };
      byDay[r.day].items.push(publicBooking(r, nm, me.id));
      if (counts(r)) byDay[r.day].minutes += BLOCK;
    }
    return Object.values(byDay);
  }

  // ---------- Shuttle ----------
  const txt = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
  const txt2 = (v, n) => String(v ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).join('\n').trim().slice(0, n);
  const departed = (trip, now = nowMadeira()) => trip.day < now.day || (trip.day === now.day && trip.time <= now.min);
  const guestsOf = (txt) => { try { const a = JSON.parse(txt || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x) : []; } catch { return []; } };
  const seatsUsed = (tripId) => sql.get('SELECT COALESCE(SUM(1 + plus), 0) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', tripId).n
    + guestsOf(sql.get('SELECT guests FROM shuttle WHERE id = ?', tripId)?.guests).length
    + sql.get('SELECT COUNT(*) AS n FROM shuttle_others WHERE trip_id = ? AND cancelled_at IS NULL', tripId).n;
  const activePlayers = () => sql.all('SELECT id, name FROM players WHERE active = 1 AND deleted_at IS NULL ORDER BY name COLLATE NOCASE');
  // Vista do shuttle: a jogadora vê os lugares livres e as suas reservas; o staff vê também quem vai em cada carro
  const shuttleOnline = (day) => sql.get('SELECT status FROM shuttle_days WHERE day = ?', day)?.status === 'published';
  function shuttleView(viewer) {
    const nm = names();
    const staff = viewer.role === 'staff';
    const dayRowsSh = sql.all('SELECT day, status FROM shuttle_days ORDER BY day');
    const online = new Set(dayRowsSh.filter((d) => d.status === 'published').map((d) => d.day));
    // A jogadora só vê os dias que o staff colocou online
    const trips = sql.all('SELECT id, day, time, origin, dest, note, seats, guests FROM shuttle ORDER BY day, time, id').filter((tr) => staff || online.has(tr.day));
    const bks = sql.all('SELECT id, trip_id, player_id, plus, by_role, by_team FROM shuttle_bookings WHERE cancelled_at IS NULL ORDER BY id');
    const byTrip = new Map();
    for (const b of bks) { if (!byTrip.has(b.trip_id)) byTrip.set(b.trip_id, []); byTrip.get(b.trip_id).push(b); }
    const othersBy = new Map();
    for (const o of sql.all('SELECT id, trip_id, kind, ref_id, name, added_by FROM shuttle_others WHERE cancelled_at IS NULL ORDER BY id')) {
      if (!othersBy.has(o.trip_id)) othersBy.set(o.trip_id, []);
      othersBy.get(o.trip_id).push(o);
    }
    const out = trips.map((tr) => {
      const list = byTrip.get(tr.id) || [];
      const gs = guestsOf(tr.guests);
      const os = othersBy.get(tr.id) || [];
      const used = list.reduce((n, b) => n + 1 + b.plus, 0) + gs.length + os.length;
      const { guests: _g, ...base } = tr;
      const row = { ...base, used, free: Math.max(0, tr.seats - used) };
      if (viewer.role === 'staff') {
        row.passengers = [
          ...list.map((b) => ({ id: b.id, player: { id: b.player_id, name: nm.get(b.player_id) || '' }, plus: !!b.plus, by: b.by_team ? 'driver' : b.by_role })),
          ...gs.map((name, i) => ({ id: `g${tr.id}-${i}`, player: { id: null, name }, plus: false, by: 'staff', guest: true })),
          ...os.map((o) => ({ id: `o${o.id}`, other: o.id, kind: o.kind, ref: o.ref_id, player: { id: null, name: o.name }, plus: false, by: o.added_by.startsWith('equipa:') ? 'driver' : 'staff' })),
        ];
      } else {
        const mine = list.find((b) => b.player_id === viewer.player.id);
        row.mine = mine ? { id: mine.id, plus: !!mine.plus } : null;
      }
      return row;
    });
    const info = { driver: getSetting(sql, 'shuttle_driver') || '', phone: getSetting(sql, 'shuttle_phone') || '', note: getSetting(sql, 'shuttle_note') || '' };
    // Pedidos de viagem extra: a jogadora vê os seus; o staff vê todos (por responder primeiro)
    const reqRows = viewer.role === 'staff'
      ? sql.all("SELECT * FROM shuttle_requests WHERE status != 'cancelled' ORDER BY status = 'pending' DESC, day, time, id")
      : sql.all("SELECT * FROM shuttle_requests WHERE player_id = ? AND status != 'cancelled' ORDER BY day, time, id", viewer.player.id);
    // Aceite noutra hora (contraproposta da organização ou da driver): newTime = hora da viagem que ficou
    const tripTime = new Map(sql.all('SELECT id, time FROM shuttle').map((x) => [x.id, x.time]));
    const requests = reqRows.map((r) => ({
      id: r.id, day: r.day, time: r.time, origin: r.origin, dest: r.dest, plus: !!r.plus, note: r.note || '',
      status: r.status, reply: r.reply || '', tripId: r.trip_id,
      ...(r.status === 'accepted' && tripTime.has(r.trip_id) && tripTime.get(r.trip_id) !== r.time ? { newTime: tripTime.get(r.trip_id) } : {}),
      ...(viewer.role === 'staff' ? { player: { id: r.player_id, name: nm.get(r.player_id) || '' }, createdAt: r.created_at } : {}),
    }));
    const days = staff ? cfg().staffDays : cfg().staffDays.filter((d) => online.has(d));
    // Viagens a dobrar: a mesma jogadora com duas viagens (ou pedidos por responder) seguidas no mesmo dia e no mesmo
    // sentido, sem um regresso pelo meio (por exemplo 09:20 e 10:00, Dorisol → Quinta Magnólia). Só conta o que ainda não partiu.
    const agora = nowMadeira();
    const vivo = (x) => x.day > agora.day || (x.day === agora.day && x.time > agora.min);
    const tripOf = new Map(sql.all('SELECT id, day, time, origin, dest FROM shuttle').map((x) => [x.id, x]));
    const items = [
      ...bks.map((b) => ({ ...tripOf.get(b.trip_id), pid: b.player_id, kind: 'trip' })),
      ...sql.all("SELECT player_id AS pid, day, time, origin, dest FROM shuttle_requests WHERE status = 'pending'").map((r) => ({ ...r, kind: 'request' })),
    ].filter((x) => x.day && vivo(x) && (staff || x.pid === viewer.player.id))
      .sort((a, b) => a.pid - b.pid || (a.day < b.day ? -1 : a.day > b.day ? 1 : a.time - b.time));
    const clashes = [];
    for (let i = 1; i < items.length; i += 1) {
      const a = items[i - 1]; const b = items[i];
      if (a.pid !== b.pid || a.day !== b.day || a.origin !== b.origin || a.dest !== b.dest) continue;
      const last = clashes[clashes.length - 1];
      if (last && last.pid === a.pid && last.day === a.day && last.origin === a.origin && last.dest === a.dest && last.times[last.times.length - 1] === a.time) last.times.push(b.time);
      else clashes.push({ pid: a.pid, day: a.day, origin: a.origin, dest: a.dest, times: [a.time, b.time], ...(staff ? { player: { id: a.pid, name: nm.get(a.pid) || '' } } : {}) });
    }
    // para pôr nas viagens quem não é jogador/a: treinadores registados e pessoas ativas da equipa
    const choices = staff ? {
      coaches: coaches.list().filter((c) => c.active).map((c) => ({ id: c.id, name: c.name })),
      team: sql.all('SELECT id, name FROM team_people WHERE active = 1 ORDER BY name COLLATE NOCASE'),
    } : undefined;
    // paragens do shuttle (para o pedido de viagem, também nos dias online sem horários: pedido do Luís a 21/11/2026)
    const stops = sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p).sort();
    return { trips: out, info, requests, days, clashes, stops, ...(staff ? { shuttleDays: dayRowsSh, choices } : {}), maxPending: SHUTTLE_MAX_PENDING, now: nowMadeira() };
  }
  // Resposta a um pedido de viagem extra (organização ou driver): recusar, ou aceitar criando a viagem e marcando o lugar
  const SHUTTLE_DELAYS = [0, 5, 10];
  function decideShuttle(id, action, b, actor) {
    const rq = sql.get('SELECT * FROM shuttle_requests WHERE id = ?', id);
    if (!rq || rq.status !== 'pending') throw new Refusal('not_found');
    const reply = txt(b.reply, 200);
    if (action === 'decline') {
      sql.run("UPDATE shuttle_requests SET status = 'declined', reply = ?, decided_at = ? WHERE id = ?", reply || null, isoNow(), rq.id);
      log(sql, actor, 'shuttle_pedido_recusado', { id: rq.id });
      return;
    }
    // Aceitar: à hora pedida, ou adiado 5 ou 10 minutos (regra do Luís a 18/11/2026; as jogadoras sabem-no ao pedir).
    // Cria a viagem (ou usa a que já existe à mesma hora e no mesmo percurso) e marca o lugar da jogadora.
    const delay = b.delay != null ? Number(b.delay) : (b.time != null ? Number(b.time) - rq.time : 0);
    if (!SHUTTLE_DELAYS.includes(delay)) throw new Refusal('shuttle_delay_invalid');
    const t = readTrip({ day: rq.day, time: rq.time + delay, origin: rq.origin, dest: rq.dest, seats: b.seats, note: b.note ?? '' });
    sql.tx(() => {
      let trip = sql.get('SELECT id FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', t.day, t.time, t.origin, t.dest);
      if (!trip) {
        trip = sql.get('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id', t.day, t.time, t.origin, t.dest, t.note || null, t.seats, isoNow());
      }
      bookSeat({ tripId: trip.id, playerId: rq.player_id, plus: !!rq.plus, role: 'staff' });
      sql.run("UPDATE shuttle_requests SET status = 'accepted', reply = ?, trip_id = ?, decided_at = ? WHERE id = ?", reply || null, trip.id, isoNow(), rq.id);
    });
    log(sql, actor, 'shuttle_pedido_aceite', { id: rq.id, time: hhmm(t.time), ...(t.time !== rq.time ? { pedida: hhmm(rq.time) } : {}) });
  }
  // Valida uma viagem enviada pelo staff (hora em minutos, 00:00–23:55, de 5 em 5)
  function readTrip(b) {
    const t = {
      day: String(b.day || ''), time: Number(b.time),
      origin: txt(b.origin, 60), dest: txt(b.dest, 60), note: txt(b.note, 120),
      seats: b.seats == null || b.seats === '' ? SHUTTLE_SEATS : Number(b.seats),
    };
    if (!cfg().staffDays.includes(t.day)) throw new Refusal('day_invalid');
    if (!Number.isInteger(t.time) || t.time < 0 || t.time > 1435 || t.time % 5) throw new Refusal('time_invalid');
    if (!t.origin || !t.dest) throw new Refusal('shuttle_places');
    if (!Number.isInteger(t.seats) || t.seats < 1 || t.seats > 60) throw new Refusal('shuttle_seats_invalid');
    return t;
  }
  // Reserva de lugar: jogadora (e +1 se levar treinador). O staff também pode marcar.
  function bookSeat({ tripId, playerId, plus, role, coachId = null, teamId = null }) {
    return sql.tx(() => {
      const tr = sql.get('SELECT id, day, time, origin, dest, seats FROM shuttle WHERE id = ?', tripId);
      if (!tr) throw new Refusal('not_found');
      if (role === 'player' && !shuttleOnline(tr.day)) throw new Refusal('not_found');
      if (role === 'player' && departed(tr)) throw new Refusal('shuttle_departed', { time: hhmm(tr.time) });
      const pl = sql.get('SELECT id, name, active FROM players WHERE id = ?', playerId);
      if (!pl || (role === 'player' && !pl.active)) throw new Refusal('partner_invalid');
      const who = role === 'player' ? { self: true } : { name: pl.name };
      if (sql.get('SELECT id FROM shuttle_bookings WHERE trip_id = ? AND player_id = ? AND cancelled_at IS NULL', tr.id, pl.id)) {
        throw new Refusal('shuttle_already', who);
      }
      const clash = sql.get(
        `SELECT s.time, s.origin FROM shuttle_bookings b JOIN shuttle s ON s.id = b.trip_id
         WHERE b.player_id = ? AND b.cancelled_at IS NULL AND s.day = ? AND s.time = ?`, pl.id, tr.day, tr.time);
      if (clash) throw new Refusal('shuttle_overlap', { ...who, time: hhmm(tr.time), origin: clash.origin });
      const need = 1 + (plus ? 1 : 0);
      const free = tr.seats - seatsUsed(tr.id);
      if (need > free) throw new Refusal('shuttle_full', { free, need });
      sql.run('INSERT INTO shuttle_bookings(trip_id, player_id, plus, by_role, by_coach, by_team, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', tr.id, pl.id, plus ? 1 : 0, role, coachId, teamId, isoNow());
      log(sql, teamId ? `equipa:${teamId}` : role === 'staff' ? 'staff' : `jogadora:${pl.id}`, 'shuttle_lugar', { trip: tr.id, day: tr.day, time: hhmm(tr.time), plus: !!plus });
    });
  }
  // Passageiro que não é jogador/a (diretor do torneio ou driver): treinador da lista de treinadores, pessoa da equipa ou
  // um nome escrito à mão. Ocupa um lugar. A mesma pessoa não vai duas vezes na mesma viagem nem em duas viagens à mesma hora.
  function addOther(b, actor) {
    return sql.tx(() => {
      const tr = sql.get('SELECT id, day, time, origin, seats FROM shuttle WHERE id = ?', Number(b.trip));
      if (!tr) throw new Refusal('not_found');
      const kind = b.kind;
      let nome = '';
      let refId = null;
      if (kind === 'coach') {
        const c = coaches.get(Number(b.ref));
        if (!c) throw new Refusal('shuttle_person_not_found');
        nome = c.name; refId = c.id;
      } else if (kind === 'team') {
        const pe = sql.get('SELECT id, name FROM team_people WHERE id = ? AND active = 1', Number(b.ref));
        if (!pe) throw new Refusal('shuttle_person_not_found');
        nome = pe.name; refId = pe.id;
      } else if (kind === 'name') {
        nome = txt(b.name, 80);
        if (!nome) throw new Refusal('shuttle_name_required');
      } else throw new Refusal('bad_request');
      const mesma = (o) => (refId ? o.kind === kind && o.ref_id === refId : o.name.toLowerCase() === nome.toLowerCase());
      const aEssaHora = sql.all(
        `SELECT o.kind, o.ref_id, o.name, s.id AS trip, s.origin FROM shuttle_others o JOIN shuttle s ON s.id = o.trip_id
         WHERE o.cancelled_at IS NULL AND s.day = ? AND s.time = ?`, tr.day, tr.time,
      ).filter(mesma);
      if (aEssaHora.some((o) => o.trip === tr.id)) throw new Refusal('shuttle_other_already', { name: nome });
      if (aEssaHora.length) throw new Refusal('shuttle_other_overlap', { name: nome, time: hhmm(tr.time), origin: aEssaHora[0].origin });
      const livres = tr.seats - seatsUsed(tr.id);
      if (livres < 1) throw new Refusal('shuttle_full', { free: Math.max(0, livres), need: 1 });
      sql.run('INSERT INTO shuttle_others(trip_id, kind, ref_id, name, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', tr.id, kind, refId, nome, actor, isoNow());
      log(sql, actor, 'shuttle_outro', { trip: tr.id, day: tr.day, time: hhmm(tr.time), kind, name: nome });
    });
  }
  function removeOther(id, actor) {
    const o = sql.get('SELECT id, name FROM shuttle_others WHERE id = ? AND cancelled_at IS NULL', id);
    if (!o) throw new Refusal('not_found');
    sql.run('UPDATE shuttle_others SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), actor, o.id);
    log(sql, actor, 'shuttle_outro_tirado', { id: o.id, name: o.name });
  }
  // Tirar o lugar de um/a jogador/a (diretor do torneio ou driver); se vinha de um pedido aceite, o pedido fica cancelado
  function removeSeat(id, actor) {
    const bk = sql.get('SELECT id, player_id, trip_id FROM shuttle_bookings WHERE id = ? AND cancelled_at IS NULL', id);
    if (!bk) throw new Refusal('not_found');
    sql.run('UPDATE shuttle_bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), actor, bk.id);
    sql.run("UPDATE shuttle_requests SET status = 'cancelled', decided_at = ? WHERE status = 'accepted' AND trip_id = ? AND player_id = ?", isoNow(), bk.trip_id, bk.player_id);
    log(sql, actor, 'shuttle_lugar_cancelado', { id: bk.id });
  }
  // Pedido de viagem extra feito por uma jogadora (o staff aceita ou recusa)
  function readRequest(b, me) {
    const r = {
      day: String(b.day || ''), time: Number(b.time),
      origin: txt(b.origin, 60), dest: txt(b.dest, 60), note: '', plus: !!b.plus,
    };
    if (!cfg().staffDays.includes(r.day)) throw new Refusal('day_invalid');
    if (!Number.isInteger(r.time) || r.time < 0 || r.time > 1435 || r.time % 5) throw new Refusal('time_invalid');
    if (!r.origin || !r.dest) throw new Refusal('shuttle_places');
    // Só entre paragens do shuttle (as que já aparecem nos horários); não há viagens para o aeroporto
    const stops = new Set(sql.all('SELECT origin AS p FROM shuttle UNION SELECT dest FROM shuttle').map((x) => x.p));
    if (!stops.has(r.origin) || !stops.has(r.dest) || r.origin === r.dest) throw new Refusal('shuttle_stop_invalid');
    if (!shuttleOnline(r.day)) throw new Refusal('shuttle_day_offline');
    if (departed(r)) throw new Refusal('shuttle_request_past');
    const pend = sql.get("SELECT COUNT(*) AS n FROM shuttle_requests WHERE player_id = ? AND status = 'pending'", me.id).n;
    if (pend >= SHUTTLE_MAX_PENDING) throw new Refusal('shuttle_request_limit', { max: SHUTTLE_MAX_PENDING });
    const clash = sql.get(
      `SELECT s.time, s.origin FROM shuttle_bookings b JOIN shuttle s ON s.id = b.trip_id
       WHERE b.player_id = ? AND b.cancelled_at IS NULL AND s.day = ? AND s.time = ?`, me.id, r.day, r.time);
    if (clash) throw new Refusal('shuttle_overlap', { self: true, time: hhmm(r.time), origin: clash.origin });
    return r;
  }

  // Antes de apagar viagens, tira os lugares dessas viagens (fica registado no histórico)
  function cancelTripBookings(where, ...args) {
    sql.run(`DELETE FROM shuttle_bookings WHERE trip_id IN (SELECT id FROM shuttle WHERE ${where})`, ...args);
    sql.run(`UPDATE shuttle_others SET cancelled_at = ?, cancelled_by = 'staff' WHERE cancelled_at IS NULL AND trip_id IN (SELECT id FROM shuttle WHERE ${where})`, isoNow(), ...args);
  }

  // ---------- Staff ----------
  function staffDayView(day) {
    const nm = names();
    const bks = dayBookings(day).map((r) => ({
      id: r.id, grp: r.grp, court: r.court, start: r.start, kind: r.kind,
      p1: { id: r.p1, name: nm.get(r.p1) || '' },
      p2: r.p2 ? { id: r.p2, name: nm.get(r.p2) || '' } : null,
      coach: r.coach,
      by: r.by_role === 'staff' ? { role: 'staff' } : r.by_coach ? { role: 'coach', name: coaches.nameOf(r.by_coach), player: nm.get(r.by_player) || '' } : { role: 'player', name: nm.get(r.by_player) || '' },
      createdAt: r.created_at,
    }));
    const minutes = {};
    for (const b of bks.filter((x) => x.kind === 'pair' || (x.kind === 'warmup' && x.by.role === 'player'))) {
      for (const p of [b.p1, b.p2].filter(Boolean)) minutes[p.id] = (minutes[p.id] || 0) + BLOCK;
    }
    const slots = dayRows(day);
    return { day, status: dayStatus(day), maxMinutes: dayMax(sql, day), fixed: fixedRules(sql, day), rules: campRules(sql), slots, rows: gridRows(slots), bookings: bks, minutes };
  }

  // Convite: quando a organização carregou em «Copiar convite»; entrada: a primeira vez que a jogadora entrou com o código
  try { sql.exec('ALTER TABLE players ADD COLUMN invited_at TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // A primeira entrada de cada jogadora fica guardada na própria jogadora. Antes era calculada a percorrer o histórico
  // inteiro em cada atualização do painel, o que gastava o limite diário de leituras da base de dados (15/11/2026).
  try { sql.exec('ALTER TABLE players ADD COLUMN first_login_at TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Jogadora excluída pelo diretor do torneio: sai da lista e o código deixa de entrar. Só fica a linha (escondida)
  // quando há histórico que lhe aponta (treinos, shuttle, pedidos, opiniões); sem histórico, a linha é apagada.
  try { sql.exec('ALTER TABLE players ADD COLUMN deleted_at TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Treinadores (server/coaches.js): a sessão do treinador guarda quem ele é; o que marca guarda que foi ele
  for (const q of ['ALTER TABLE sessions ADD COLUMN coach_id INTEGER', 'ALTER TABLE bookings ADD COLUMN by_coach INTEGER',
    'ALTER TABLE shuttle_bookings ADD COLUMN by_coach INTEGER', 'ALTER TABLE shuttle_requests ADD COLUMN by_coach INTEGER',
    // quem da equipa (a driver) marcou o lugar
    'ALTER TABLE shuttle_bookings ADD COLUMN by_team INTEGER']) {
    try { sql.exec(q); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  }
  const coaches = makeCoaches({ sql, json, refuse, readJson });
  // «Procuro parceiro/a»: só com o módulo dos campos e a regra ligada pelo diretor
  // faz sempre parte dos campos de treino (decisão do Luís a 21/11/2026): o diretor liga-o nas Regras do torneio
  const lfp = makeLfp({ sql, json, refuse, readJson, isOn: () => mod('campos') && campRules(sql).lfp });
  if (getSetting(sql, 'first_login_backfill') == null) {
    // uma única passagem pelo histórico, para trazer as entradas que já tinham acontecido
    sql.tx(() => {
      for (const x of sql.all("SELECT actor, MIN(at) AS at FROM log WHERE action = 'login' AND actor LIKE 'jogadora:%' GROUP BY actor")) {
        sql.run('UPDATE players SET first_login_at = ? WHERE id = ? AND first_login_at IS NULL', x.at, Number(x.actor.split(':')[1]));
      }
      setSetting(sql, 'first_login_backfill', '1');
    });
  }
  const playersList = () => {
    // torneio social: o clube de cada inscrito/a (fica em «Credenciais», junto do código)
    const club = new Map();
    if (mod('comp')) { try { for (const r of sql.all('SELECT player_id, club FROM comp_people')) club.set(r.player_id, r.club || ''); } catch { /* a competição ainda não criou as tabelas */ } }
    return sql.all('SELECT id, name, code, active, invited_at, first_login_at FROM players WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE')
      .map((p) => ({ id: p.id, name: p.name, code: p.code, active: p.active, invitedAt: p.invited_at || null, firstLogin: p.first_login_at || null, ...(mod('comp') ? { club: club.get(p.id) || '' } : {}) }));
  };

  // Que módulo serve cada endereço. Um módulo desligado pelo gestor da plataforma não responde (para ninguém).
  const ROTAS = [
    [/^\/api\/(staff\/)?shuttle(\/|$)|^\/api\/team\/shuttle\//, 'shuttle'],
    [/^\/api\/staff\/acc(\/|$)/, 'contas'],
    [/^\/api\/(staff\/)?feedback(\/|$)/, 'sugestoes'],
    [/^\/api\/lfp(\/|$)/, 'campos'],
    [/^\/api\/(staff\/)?photos$/, 'fotos'],
    [/^\/api\/staff\/notices?$/, 'avisos'],
    [/^\/api\/staff\/team-notices$/, 'equipa'],
    [/^\/api\/(staff\/)?team\/cash(\/|$)/, 'caixa'],
    [/^\/api\/(staff\/)?team\/pick(\/|$)/, 'desafio'],
    [/^\/api\/team\/campos(\/|$)/, 'campos'],
    [/^\/api\/(staff\/)?team(\/|$)/, 'equipa'],
    [/^\/api\/day\/|^\/api\/bookings(\/|$)|^\/api\/staff\/(day\/|slots$|bookings(\/|$))/, 'campos'],
  ];
  const moduloDe = (p) => (ROTAS.find(([re]) => re.test(p)) || [])[1] || null;

  async function api(request, url) {
    const m = request.method;
    const p = url.pathname;
    const ip = request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
    const modulo = moduloDe(p);
    if (modulo && !mod(modulo)) return refuse(404, 'module_off', { module: modulo });

    if (m === 'GET' && p === '/api/config') {
      const c = cfg();
      return json(200, { days: c.days, courts: c.courts, block: BLOCK, pairs: PAIRS_PER_BLOCK, dailyMax: DAILY_MAX, tz: c.tz, now: nowMadeira(), torneio: publicCfg(c) });
    }

    // Álbuns de fotografias (ligações que a organização põe no painel): lista para jogadoras, staff e organização
    if (m === 'GET' && p === '/api/photos') return json(200, { albums: photoAlbums() });

    if (m === 'POST' && (p === '/api/login' || p === '/api/staff/login')) {
      if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
      const body = await readJson(request);
      const code = String(body.code || '').trim().toUpperCase();
      if (p === '/api/staff/login') {
        if (!code || !sameText(code, String(STAFF).toUpperCase())) { falhou(ip, code); return refuse(401, 'bad_code'); }
        log(sql, 'staff', 'login');
        return json(200, { token: newSession('staff'), role: 'staff' });
      }
      const pl = code ? sql.get('SELECT id, name, active, first_login_at FROM players WHERE code = ?', code) : null;
      if (!pl) {
        // código de treinador: entra na página das jogadoras a marcar pela primeira jogadora que lhe está atribuída
        const c = coaches.byCode(code);
        const pls = c && c.active ? coaches.playersOf(c.id) : [];
        if (pls.length) {
          if (!c.first_login_at) sql.run('UPDATE coaches SET first_login_at = ? WHERE id = ?', isoNow(), c.id);
          log(sql, `treinador:${c.id}`, 'login');
          return json(200, { token: newSession('player', pls[0].id, c.id), role: 'coach', coach: { id: c.id, name: c.name }, player: pls[0] });
        }
      }
      if (!pl || !pl.active) { falhou(ip, code); return refuse(401, 'bad_code'); }
      if (!pl.first_login_at) sql.run('UPDATE players SET first_login_at = ? WHERE id = ?', isoNow(), pl.id);
      log(sql, `jogadora:${pl.id}`, 'login');
      return json(200, { token: newSession('player', pl.id), role: 'player', player: { id: pl.id, name: pl.name } });
    }

    // A equipa vê os campos de treino (só ver), com o código da equipa ou o seu código individual
    const tc = m === 'GET' ? p.match(/^\/api\/team\/campos(?:\/(\d{4}-\d{2}-\d{2}))?$/) : null;
    if (tc) {
      if (!shown('campos', 'e')) return refuse(404, 'module_off', { module: 'campos' });
      if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
      const code = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
      if (!team.canSee(code)) { falhou(ip, code); return refuse(401, 'bad_code'); }
      const days = sql.all("SELECT day FROM days WHERE status = 'published' ORDER BY day").map((r) => r.day).filter((d) => cfg().days.includes(d));
      const hoje = nowMadeira().day;
      const day = tc[1] && days.includes(tc[1]) ? tc[1] : days.includes(hoje) ? hoje : (days.find((d) => d > hoje) || days.at(-1));
      if (!day) return json(200, { days, view: null });
      const v = staffDayView(day);
      return json(200, {
        days,
        view: {
          day, rows: v.rows, slots: v.slots, now: nowMadeira(),
          bookings: v.bookings.map((b) => ({ court: b.court, start: b.start, kind: b.kind, p1: b.p1.name, p2: b.p2 ? b.p2.name : null, coach: b.coach || (b.kind === 'warmup' && b.by.role === 'coach' ? b.by.name : null) || null })),
        },
      });
    }

    // A equipa consulta o horário com o código da equipa (sem sessão)
    const pub = team.publicApi(request, m, p, ip);
    if (pub) return pub;

    const s = session(request);
    const fb = await feedback.api(request, m, p, ip, s);
    if (fb) return fb;
    if (m === 'POST' && p === '/api/logout') {
      if (s) sql.run('DELETE FROM sessions WHERE token = ?', s.token);
      return json(200, { ok: true });
    }
    if (!s) return refuse(401, 'login_required');
    // O diretor de prova pode esconder um módulo da página das jogadoras (continua a funcionar no painel)
    if (s.role === 'player' && modulo && !p.startsWith('/api/staff/') && !shown(modulo, 'j')) return refuse(404, 'module_off', { module: modulo });
    let mm;

    // ----- Shuttle: as jogadoras e o staff veem os horários e reservam lugares -----
    if (m === 'GET' && p === '/api/shuttle') return json(200, shuttleView(s));
    if (m === 'POST' && p === '/api/shuttle/bookings') {
      const b = await readJson(request);
      if (s.role === 'player') {
        bookSeat({ tripId: Number(b.trip), playerId: s.player.id, plus: !!b.plus, role: 'player', coachId: s.coach ? s.coach.id : null });
        const tr = sql.get('SELECT day, time, origin, dest FROM shuttle WHERE id = ?', Number(b.trip));
        if (tr) shuttleMail('book', s.player, { ...tr, plus: !!b.plus });
      }
      else bookSeat({ tripId: Number(b.trip), playerId: Number(b.player), plus: !!b.plus, role: 'staff' });
      return json(201, shuttleView(s));
    }
    if (m === 'POST' && p === '/api/shuttle/requests') {
      if (s.role !== 'player') return refuse(403, 'not_allowed');
      const r = readRequest(await readJson(request), s.player);
      // Já há uma viagem programada a essa hora e nesse percurso: a jogadora fica logo com lugar nessa viagem, sem pedido.
      // Se essa viagem não tiver lugares que cheguem, não há pedido: não existe carro extra para a mesma hora.
      const same = sql.get('SELECT id FROM shuttle WHERE day = ? AND time = ? AND origin = ? AND dest = ?', r.day, r.time, r.origin, r.dest);
      if (same) {
        try {
          bookSeat({ tripId: same.id, playerId: s.player.id, plus: r.plus, role: 'player', coachId: s.coach ? s.coach.id : null });
        } catch (e) {
          if (e instanceof Refusal && e.code === 'shuttle_full') throw new Refusal('shuttle_request_full', { ...e.params, time: hhmm(r.time) });
          throw e;
        }
        shuttleMail('book', s.player, r);
        return json(201, { ...shuttleView(s), joined: true });
      }
      sql.run('INSERT INTO shuttle_requests(player_id, day, time, origin, dest, plus, note, by_coach, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        s.player.id, r.day, r.time, r.origin, r.dest, r.plus ? 1 : 0, r.note || null, s.coach ? s.coach.id : null, isoNow());
      log(sql, `jogadora:${s.player.id}`, 'shuttle_pedido', r);
      shuttleMail('ask', s.player, r);
      return json(201, shuttleView(s));
    }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/shuttle\/requests\/(\d+)$/))) {
      const rq = sql.get('SELECT id, player_id, status FROM shuttle_requests WHERE id = ?', Number(mm[1]));
      if (!rq || rq.status !== 'pending') return refuse(404, 'not_found');
      if (s.role !== 'player' || rq.player_id !== s.player.id) return refuse(403, 'not_allowed');
      sql.run("UPDATE shuttle_requests SET status = 'cancelled', decided_at = ? WHERE id = ?", isoNow(), rq.id);
      log(sql, `jogadora:${s.player.id}`, 'shuttle_pedido_cancelado', { id: rq.id });
      return json(200, shuttleView(s));
    }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/shuttle\/bookings\/(\d+)$/))) {
      const bk = sql.get('SELECT b.id, b.player_id, b.trip_id, s.day, s.time FROM shuttle_bookings b JOIN shuttle s ON s.id = b.trip_id WHERE b.id = ? AND b.cancelled_at IS NULL', Number(mm[1]));
      if (!bk) return refuse(404, 'not_found');
      if (s.role === 'player') {
        if (bk.player_id !== s.player.id) return refuse(403, 'not_allowed');
        if (departed(bk)) return refuse(409, 'shuttle_departed', { time: hhmm(bk.time) });
      }
      sql.run('UPDATE shuttle_bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), s.role === 'staff' ? 'staff' : `jogadora:${s.player.id}`, bk.id);
      // se o lugar vinha de um pedido aceite, o pedido fica também como cancelado
      sql.run("UPDATE shuttle_requests SET status = 'cancelled', decided_at = ? WHERE status = 'accepted' AND trip_id = ? AND player_id = ?", isoNow(), bk.trip_id, bk.player_id);
      log(sql, s.role === 'staff' ? 'staff' : `jogadora:${s.player.id}`, 'shuttle_lugar_cancelado', { id: bk.id });
      return json(200, shuttleView(s));
    }

    // ----- Jogadora -----
    if (s.role === 'player') {
      const me = s.player;
      // O treinador escolhe por qual das suas jogadoras está a marcar
      if (m === 'POST' && p === '/api/coach/player') {
        if (!s.coach) return refuse(403, 'not_allowed');
        const b = await readJson(request);
        const id = Number(b.player);
        if (!s.coach.players.some((x) => x.id === id)) return refuse(404, 'player_not_found');
        sql.run('UPDATE sessions SET player_id = ? WHERE token = ?', id, s.token);
        return json(200, { ok: true });
      }
      {
        const r = await lfp.player(m, p, request, me, s.coach ? `treinador:${s.coach.id}` : `jogadora:${me.id}`);
        if (r) return r;
      }
      if (m === 'GET' && p === '/api/me') {
        const published = sql.all("SELECT day FROM days WHERE status = 'published' ORDER BY day").map((r) => r.day);
        // Dias que ainda não abriram (a organização abre cada dia na véspera, ao final do dia)
        const today = nowMadeira().day;
        const soon = sql.all("SELECT day FROM days WHERE status != 'published' AND day >= ? ORDER BY day", today).map((r) => r.day);
        // avisos só se o torneio os tiver ligados e à vista das jogadoras
        const av = shown('avisos', 'j');
        const vazio = { pt: '', en: '' };
        return json(200, { role: s.coach ? 'coach' : 'player', coach: s.coach || null, player: me, lfp: lfp.badge(me.id), days: published, soon, notice: av ? playerNotice() : null, notices: av ? { red: noticeOf('red'), blue: noticeOf('blue') } : { red: vazio, blue: vazio }, personal: personalMsg(me.id), bookings: myBookings(me), now: nowMadeira() });
      }
      if (m === 'GET' && (mm = p.match(/^\/api\/day\/(\d{4}-\d{2}-\d{2})$/))) {
        const day = mm[1];
        if (!validDay(day) || dayStatus(day) !== 'published') return refuse(404, 'day_not_published');
        return json(200, playerDayView(day, me));
      }
      if (m === 'POST' && p === '/api/bookings') {
        const b = await readJson(request);
        const input = {
          booker: me.id, day: String(b.day || ''), court: Number(b.court), start: Number(b.start), duration: Number(b.duration),
          partners: (Array.isArray(b.partners) ? b.partners : []).map((x) => (x == null || x === '' ? null : Number(x))),
          withCoach: b.withCoach === true,
        };
        const coach = input.withCoach && b.coach ? String(b.coach).trim().replace(/\s+/g, ' ').slice(0, 80) || null : null;
        // Validação e gravação na mesma transação: duas marcações ao mesmo tempo nunca passam a lotação
        const ids = sql.tx(() => {
          const blocks = checkPlayerBooking(sql, input);
          const grp = newToken(9);
          const out = blocks.map((bl) => sql.get(
            `INSERT INTO bookings(grp, day, court, start, kind, p1, p2, coach, by_role, by_player, by_coach, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'player', ?, ?, ?) RETURNING id`,
            grp, input.day, input.court, bl.start, input.withCoach ? 'warmup' : 'pair', me.id, bl.partner, coach, me.id, s.coach ? s.coach.id : null, isoNow(),
          ).id);
          log(sql, `jogadora:${me.id}`, 'reserva', { treinador: s.coach ? s.coach.id : undefined, day: input.day, court: input.court, blocks: blocks.map((x) => hhmm(x.start)), partners: blocks.map((x) => x.partner), coach: input.withCoach ? (coach || true) : undefined, ids: out });
          return out;
        });
        return json(201, { ok: true, ids, view: playerDayView(input.day, me), bookings: myBookings(me) });
      }
      // Cancelar um treino (as duas meias horas de uma reserva de 60 min saem juntas), antes de começar
      if (m === 'DELETE' && (mm = p.match(/^\/api\/bookings\/(\d+)$/))) {
        const bk = sql.get('SELECT * FROM bookings WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
        if (!bk) return refuse(404, 'booking_not_found');
        if (bk.p1 !== me.id && bk.p2 !== me.id) return refuse(403, 'not_allowed');
        const group = sql.all('SELECT * FROM bookings WHERE grp = ? AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?) ORDER BY start', bk.grp, me.id, me.id);
        const open = group.filter((r) => !hasStarted(r.day, r.start));
        if (!open.length) return refuse(409, 'block_started', { time: hhmm(bk.start) });
        sql.tx(() => {
          for (const r of open) sql.run('UPDATE bookings SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', isoNow(), `jogadora:${me.id}`, r.id);
        });
        log(sql, `jogadora:${me.id}`, 'reserva_cancelada', { day: bk.day, court: bk.court, blocks: open.map((r) => hhmm(r.start)), ids: open.map((r) => r.id) });
        return json(200, { ok: true, cancelled: open.length, view: playerDayView(bk.day, me), bookings: myBookings(me) });
      }
      return refuse(403, 'not_allowed');
    }

    // ----- Staff -----
    if (s.role !== 'staff') return refuse(403, 'not_allowed');
    // Aviso para as jogadoras (aparece em destaque na página delas); texto vazio = sem aviso
    if (m === 'POST' && p === '/api/staff/photos') {
      const b = await readJson(request);
      const list = (Array.isArray(b.albums) ? b.albums : []).map((a) => ({ label: String(a?.label || '').trim().slice(0, 60), url: String(a?.url || '').trim().slice(0, 300) })).filter((a) => a.label || a.url);
      if (list.length > 40) return refuse(400, 'bad_request');
      if (list.some((a) => !a.label || !/^https:\/\/[^\s"'<>]+$/.test(a.url))) return refuse(400, 'photos_invalid');
      setSetting(sql, 'photos', JSON.stringify(list));
      log(sql, 'staff', 'fotografias', { n: list.length });
      return json(200, { albums: list });
    }
    if (p === '/api/staff/notice') {
      if (m === 'GET') return json(200, playerNotice());
      if (m === 'POST') {
        const b = await readJson(request);
        setSetting(sql, 'player_notice', JSON.stringify({ pt: String(b.pt ?? '').trim().slice(0, 600), en: String(b.en ?? '').trim().slice(0, 600) }));
        log(sql, 'staff', 'aviso_jogadoras');
        return json(200, playerNotice());
      }
    }
    // Avisos da equipa: o mesmo, com os textos da equipa (pedido do Luís a 28/11/2026)
    if (p === '/api/staff/team-notices') {
      if (m === 'GET') return json(200, teamNotices());
      if (m === 'POST') {
        const b = await readJson(request);
        const kind = String(b.kind || '');
        if (!['red', 'blue', 'yellow'].includes(kind)) throw new Refusal('not_found');
        const v = { pt: String(b.pt ?? '').trim().slice(0, 600), en: String(b.en ?? '').trim().slice(0, 600) };
        setSetting(sql, `team_notice_${kind}`, JSON.stringify(v));
        log(sql, 'staff', 'aviso_equipa', { kind });
        return json(200, teamNotices());
      }
    }
    // Os três avisos (vermelho, azul, amarelo) de uma vez: o diretor de prova muda o texto, em português e em inglês, ou tira-o (vazio)
    if (p === '/api/staff/notices') {
      if (m === 'GET') return json(200, allNotices());
      if (m === 'POST') {
        const b = await readJson(request);
        const kind = String(b.kind || '');
        if (!['red', 'blue', 'yellow'].includes(kind)) throw new Refusal('not_found');
        const v = { pt: String(b.pt ?? '').trim().slice(0, 600), en: String(b.en ?? '').trim().slice(0, 600) };
        setSetting(sql, kind === 'yellow' ? 'player_notice' : `player_notice_${kind}`, JSON.stringify(v));
        log(sql, 'staff', 'aviso_jogadoras', { kind });
        return json(200, allNotices());
      }
    }
    const tr = await team.staffApi(request, m, p);
    if (tr) return tr;
    const ar = await acc.staffApi(request, m, p, ip);
    if (ar) return ar;
    if (m === 'GET' && p === '/api/staff/overview') {
      const days = sql.all('SELECT day, status, max_minutes FROM days ORDER BY day').map((d) => ({
        day: d.day, status: d.status, maxMinutes: d.max_minutes,
        slots: count('SELECT COUNT(*) AS n FROM slots WHERE day = ?', d.day),
        bookings: count('SELECT COUNT(*) AS n FROM bookings WHERE day = ? AND cancelled_at IS NULL', d.day),
      }));
      const shuttlePending = sql.get("SELECT COUNT(*) AS n FROM shuttle_requests WHERE status = 'pending'").n;
      return json(200, { role: 'staff', days, players: playersList(), shuttlePending, report: getSetting(sql, 'staff_report') || '', now: nowMadeira() });
    }
    if (m === 'GET' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})$/))) {
      if (!validDay(mm[1])) return refuse(404, 'day_invalid');
      return json(200, { ...staffDayView(mm[1]), players: playersList() });
    }
    // Duração obrigatória de um campo nesse dia: { court, dur: 30|60|90|120 ou null (livre), anchor: hora de início }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})\/fixed$/))) {
      const b = await readJson(request);
      const day = mm[1]; const court = Number(b.court);
      const dur = b.dur == null || b.dur === '' ? null : Number(b.dur);
      const anchor = b.anchor == null ? 510 : Number(b.anchor);
      if (!validDay(day)) return refuse(400, 'day_invalid');
      if (!validCourt(court)) return refuse(400, 'court_invalid');
      if (dur != null && ![30, 60, 90, 120].includes(dur)) return refuse(400, 'duration_invalid');
      if (!Number.isInteger(anchor) || anchor < 0 || anchor >= 24 * 60 || anchor % 30) return refuse(400, 'time_invalid');
      let all = {};
      try { all = JSON.parse(getSetting(sql, 'hour_only') || '{}'); } catch { all = {}; }
      const rules = fixedRules(sql, day);
      if (dur == null) delete rules[court]; else rules[court] = { dur, anchor };
      if (Object.keys(rules).length) all[day] = { rules }; else delete all[day];
      setSetting(sql, 'hour_only', JSON.stringify(all));
      log(sql, 'staff', 'duracao_obrigatoria', { day, court, dur, anchor });
      return json(200, staffDayView(day));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})\/status$/))) {
      const day = mm[1];
      const b = await readJson(request);
      if (!validDay(day) || !['draft', 'published'].includes(b.status)) return refuse(400, 'bad_request');
      sql.run('UPDATE days SET status = ?, updated_at = ? WHERE day = ?', b.status, isoNow(), day);
      log(sql, 'staff', b.status === 'published' ? 'dia_online' : 'dia_retirado', { day });
      return json(200, staffDayView(day));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})\/limit$/))) {
      const day = mm[1];
      const b = await readJson(request);
      const max = Number(b.max);
      if (!validDay(day) || ![30, 60, 90, 120].includes(max)) return refuse(400, 'bad_request');
      sql.run('UPDATE days SET max_minutes = ?, updated_at = ? WHERE day = ?', max, isoNow(), day);
      log(sql, 'staff', 'maximo_do_dia', { day, max });
      return json(200, staffDayView(day));
    }
    // Regras do torneio para os campos (todas as datas): «depois de treinar, pode marcar mais» e «treino com treinador»
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})\/rules$/))) {
      const day = mm[1];
      const b = await readJson(request);
      if (!validDay(day) || !['reset', 'coach', 'lfp'].some((k) => typeof b[k] === 'boolean')) return refuse(400, 'bad_request');
      if (typeof b.reset === 'boolean') setSetting(sql, 'rule_reset_after', b.reset ? '1' : '0');
      if (typeof b.coach === 'boolean') setSetting(sql, 'rule_coach', b.coach ? '1' : '0');
      if (typeof b.lfp === 'boolean') setSetting(sql, 'rule_lfp', b.lfp ? '1' : '0');
      log(sql, 'staff', 'regras_campos', campRules(sql));
      return json(200, staffDayView(day));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/day\/(\d{4}-\d{2}-\d{2})\/copy$/))) {
      const day = mm[1];
      const b = await readJson(request);
      if (!validDay(day) || !validDay(b.from) || b.from === day) return refuse(400, 'bad_request');
      sql.tx(() => {
        sql.run('DELETE FROM slots WHERE day = ?', day);
        sql.run('INSERT INTO slots(day, court, start, type) SELECT ?, court, start, type FROM slots WHERE day = ?', day, b.from);
        sql.run('UPDATE days SET max_minutes = (SELECT max_minutes FROM days WHERE day = ?) WHERE day = ?', b.from, day);
      });
      log(sql, 'staff', 'copiar_horario', { day, from: b.from });
      return json(200, staffDayView(day));
    }
    if (m === 'POST' && p === '/api/staff/slots') {
      const b = await readJson(request);
      const day = String(b.day || '');
      const courts = (Array.isArray(b.courts) ? b.courts : []).map(Number).filter(validCourt);
      const from = Number(b.from);
      const to = Number(b.to);
      const type = String(b.type || '');
      if (!validDay(day) || !courts.length || !validStart(from) || !(to > from) || !validStart(to - BLOCK) || !(SLOT_TYPES.includes(type) || type === 'remove')) {
        return refuse(400, 'bad_request');
      }
      let affected = 0;
      sql.tx(() => {
        for (const c of courts) {
          for (let st = from; st < to; st += BLOCK) {
            if (type !== 'open' && type !== 'first') affected += blockUsed(sql, day, c, st);
            if (type === 'remove') sql.run('DELETE FROM slots WHERE day = ? AND court = ? AND start = ?', day, c, st);
            else sql.run('INSERT INTO slots(day, court, start, type) VALUES (?, ?, ?, ?) ON CONFLICT(day, court, start) DO UPDATE SET type = excluded.type', day, c, st, type);
          }
        }
      });
      log(sql, 'staff', 'horario', { day, courts, from: hhmm(from), to: hhmm(to), type });
      return json(200, { ...staffDayView(day), affected });
    }
    if (m === 'POST' && p === '/api/staff/bookings') {
      const b = await readJson(request);
      const input = {
        day: String(b.day || ''), court: Number(b.court), start: Number(b.start), kind: b.kind === 'warmup' ? 'warmup' : 'pair',
        p1: Number(b.p1), p2: b.p2 == null || b.p2 === '' ? null : Number(b.p2), coach: b.coach ? String(b.coach).trim().slice(0, 80) : null,
      };
      // Duração: 30, 60, 90 ou 120 min = 1 a 4 blocos seguidos no mesmo campo (ou entram todos, ou nenhum)
      const duration = b.duration == null ? 30 : Number(b.duration);
      if (![30, 60, 90, 120].includes(duration)) return refuse(400, 'duration_invalid');
      // Campo de «1 hora certa»: também a organização só marca 1 hora, nem mais nem menos, nas horas certas desse campo
      checkFixed(sql, input.day, input.court, input.start, duration);
      const warnings = sql.tx(() => {
        const all = [];
        const grp = newToken(9);
        for (let st = input.start; st < input.start + duration; st += 30) {
          const blk = { ...input, start: st };
          for (const w of checkStaffBooking(sql, blk)) if (!all.some((x) => JSON.stringify(x) === JSON.stringify(w))) all.push(w);
          const r = sql.get(
            `INSERT INTO bookings(grp, day, court, start, kind, p1, p2, coach, by_role, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'staff', ?) RETURNING id`,
            grp, blk.day, blk.court, blk.start, blk.kind, blk.p1,
            blk.kind === 'pair' ? blk.p2 : null, blk.kind === 'warmup' ? blk.coach : null, isoNow(),
          );
          log(sql, 'staff', blk.kind === 'warmup' ? 'aquecimento' : 'reserva_staff', { ...blk, id: r.id });
        }
        return all;
      });
      return json(201, { ...staffDayView(input.day), warnings });
    }
    if ((m === 'PATCH' || m === 'DELETE') && (mm = p.match(/^\/api\/staff\/bookings\/(\d+)$/))) {
      const id = Number(mm[1]);
      const cur = sql.get('SELECT * FROM bookings WHERE id = ? AND cancelled_at IS NULL', id);
      if (!cur) return refuse(404, 'booking_not_found');
      if (m === 'DELETE') {
        sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'staff' WHERE id = ?", isoNow(), id);
        log(sql, 'staff', 'cancelar', { id, day: cur.day, court: cur.court, start: hhmm(cur.start) });
        return json(200, staffDayView(cur.day));
      }
      const b = await readJson(request);
      const input = {
        day: cur.day,
        court: b.court != null ? Number(b.court) : cur.court,
        start: b.start != null ? Number(b.start) : cur.start,
        kind: cur.kind,
        p1: b.p1 != null ? Number(b.p1) : cur.p1,
        p2: cur.kind === 'pair' ? (b.p2 != null ? Number(b.p2) : cur.p2) : null,
        coach: cur.kind === 'warmup' ? (b.coach != null ? String(b.coach).trim().slice(0, 80) : cur.coach) : null,
        excludeId: id,
      };
      const warnings = sql.tx(() => {
        const w = checkStaffBooking(sql, input);
        sql.run('UPDATE bookings SET court = ?, start = ?, p1 = ?, p2 = ?, coach = ? WHERE id = ?', input.court, input.start, input.p1, input.p2, input.coach, id);
        log(sql, 'staff', 'alterar', { id, ...input });
        return w;
      });
      return json(200, { ...staffDayView(cur.day), warnings });
    }
    if (m === 'POST' && p === '/api/staff/shuttle') {
      const t = readTrip(await readJson(request));
      sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', t.day, t.time, t.origin, t.dest, t.note || null, t.seats, isoNow());
      log(sql, 'staff', 'shuttle_nova', t);
      return json(201, shuttleView(s));
    }
    if ((m === 'PATCH' || m === 'DELETE') && (mm = p.match(/^\/api\/staff\/shuttle\/(\d+)$/))) {
      const id = Number(mm[1]);
      if (!sql.get('SELECT id FROM shuttle WHERE id = ?', id)) return refuse(404, 'not_found');
      let affected = 0;
      if (m === 'DELETE') {
        affected = sql.get('SELECT COUNT(*) AS n FROM shuttle_bookings WHERE trip_id = ? AND cancelled_at IS NULL', id).n;
        sql.tx(() => {
          cancelTripBookings('id = ?', id);
          sql.run('DELETE FROM shuttle WHERE id = ?', id);
        });
        log(sql, 'staff', 'shuttle_apagada', { id, lugares_cancelados: affected });
      } else {
        const t = readTrip(await readJson(request));
        if (t.seats < seatsUsed(id)) throw new Refusal('shuttle_seats_below', { used: seatsUsed(id) });
        sql.run('UPDATE shuttle SET day = ?, time = ?, origin = ?, dest = ?, note = ?, seats = ? WHERE id = ?', t.day, t.time, t.origin, t.dest, t.note || null, t.seats, id);
        log(sql, 'staff', 'shuttle_alterada', { id, ...t });
      }
      return json(200, { ...shuttleView(s), cancelledSeats: affected });
    }
    // Passageiros que não são jogadores/as (treinador, equipa ou nome escrito à mão)
    if (m === 'POST' && p === '/api/staff/shuttle/others') {
      addOther(await readJson(request), 'staff');
      return json(201, shuttleView(s));
    }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/staff\/shuttle\/others\/(\d+)$/))) {
      removeOther(Number(mm[1]), 'staff');
      return json(200, shuttleView(s));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/shuttle\/requests\/(\d+)\/(accept|decline)$/))) {
      decideShuttle(Number(mm[1]), mm[2], await readJson(request), 'staff');
      return json(200, shuttleView(s));
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/shuttle\/day\/(\d{4}-\d{2}-\d{2})\/status$/))) {
      const b = await readJson(request);
      if (!cfg().staffDays.includes(mm[1]) || !['draft', 'published'].includes(b.status)) return refuse(400, 'bad_request');
      sql.run('UPDATE shuttle_days SET status = ?, updated_at = ? WHERE day = ?', b.status, isoNow(), mm[1]);
      log(sql, 'staff', b.status === 'published' ? 'shuttle_dia_online' : 'shuttle_dia_retirado', { day: mm[1] });
      return json(200, shuttleView(s));
    }
    if (m === 'POST' && p === '/api/staff/shuttle/copy') {
      const b = await readJson(request);
      if (!cfg().staffDays.includes(b.from) || !cfg().staffDays.includes(b.to) || b.from === b.to) return refuse(400, 'bad_request');
      const affected = sql.get('SELECT COUNT(*) AS n FROM shuttle_bookings b JOIN shuttle s ON s.id = b.trip_id WHERE s.day = ? AND b.cancelled_at IS NULL', b.to).n;
      sql.tx(() => {
        cancelTripBookings('day = ?', b.to);
        sql.run('DELETE FROM shuttle WHERE day = ?', b.to);
        sql.run('INSERT INTO shuttle(day, time, origin, dest, note, seats, created_at) SELECT ?, time, origin, dest, note, seats, ? FROM shuttle WHERE day = ?', b.to, isoNow(), b.from);
      });
      log(sql, 'staff', 'shuttle_copiar', { from: b.from, to: b.to, lugares_cancelados: affected });
      return json(200, { ...shuttleView(s), cancelledSeats: affected });
    }
    if (m === 'POST' && p === '/api/staff/shuttle/info') {
      const b = await readJson(request);
      setSetting(sql, 'shuttle_driver', txt(b.driver, 60));
      setSetting(sql, 'shuttle_phone', txt(b.phone, 30));
      setSetting(sql, 'shuttle_note', txt2(b.note, 600));
      log(sql, 'staff', 'shuttle_contacto', {});
      return json(200, shuttleView(s));
    }
    // Resultado de uma carga feita pelo Claude (por exemplo, nomes que não encontrou): fica à vista até a organização fechar
    if (m === 'POST' && p === '/api/staff/report/clear') { setSetting(sql, 'staff_report', ''); return json(200, { ok: true }); }
    const cr = await coaches.staffApi(request, m, p);
    if (cr) return cr;
    if (m === 'GET' && p === '/api/staff/players') return json(200, { players: playersList() });
    if (m === 'POST' && p === '/api/staff/players') {
      const b = await readJson(request);
      const list = (Array.isArray(b.names) ? b.names : []).map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 80)).filter(Boolean);
      if (!list.length) return refuse(400, 'names_required');
      sql.tx(() => {
        for (const n of list) sql.run('INSERT INTO players(name, code, active, created_at) VALUES (?, ?, 1, ?)', n, newCode(sql), isoNow());
      });
      log(sql, 'staff', 'jogadoras_novas', { n: list.length });
      return json(201, { players: playersList() });
    }
    if (m === 'POST' && (mm = p.match(/^\/api\/staff\/players\/(\d+)\/invited$/))) {
      const cur = sql.get('SELECT id FROM players WHERE id = ? AND deleted_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'player_not_found');
      sql.run('UPDATE players SET invited_at = ? WHERE id = ?', isoNow(), cur.id);
      log(sql, 'staff', 'convite_copiado', { id: cur.id });
      return json(200, { players: playersList() });
    }
    if (m === 'PATCH' && (mm = p.match(/^\/api\/staff\/players\/(\d+)$/))) {
      const id = Number(mm[1]);
      const cur = sql.get('SELECT * FROM players WHERE id = ? AND deleted_at IS NULL', id);
      if (!cur) return refuse(404, 'player_not_found');
      const b = await readJson(request);
      const name = b.name != null ? String(b.name).trim().replace(/\s+/g, ' ').slice(0, 80) : cur.name;
      if (!name) return refuse(400, 'names_required');
      const active = b.active != null ? (b.active ? 1 : 0) : cur.active;
      const code = b.newCode ? newCode(sql) : cur.code;
      sql.run('UPDATE players SET name = ?, active = ?, code = ? WHERE id = ?', name, active, code, id);
      if (b.newCode || !active) sql.run("DELETE FROM sessions WHERE role = 'player' AND player_id = ? AND coach_id IS NULL", id);
      log(sql, 'staff', 'jogadora_alterada', { id, name, active, newCode: !!b.newCode });
      return json(200, { players: playersList() });
    }
    // Excluir uma jogadora (pedido do Luís a 19/11/2026, com segunda confirmação no painel): sai da lista, o código
    // deixa de entrar e o que ela tinha marcado e ainda não aconteceu é cancelado (o treino de pares sai para as duas).
    if (m === 'DELETE' && (mm = p.match(/^\/api\/staff\/players\/(\d+)$/))) {
      const id = Number(mm[1]);
      const cur = sql.get('SELECT * FROM players WHERE id = ? AND deleted_at IS NULL', id);
      if (!cur) return refuse(404, 'player_not_found');
      const now = nowMadeira();
      const tem = (q, ...a) => { try { return !!sql.get(q, ...a); } catch { return false; } };
      let treinos = 0;
      sql.tx(() => {
        for (const r of sql.all('SELECT id, day, start FROM bookings WHERE cancelled_at IS NULL AND (p1 = ? OR p2 = ?)', id, id)) {
          if (hasStarted(r.day, r.start, now)) continue;
          sql.run("UPDATE bookings SET cancelled_at = ?, cancelled_by = 'staff' WHERE id = ?", isoNow(), r.id);
          treinos += 1;
        }
        for (const r of sql.all('SELECT b.id, s.day, s.time FROM shuttle_bookings b JOIN shuttle s ON s.id = b.trip_id WHERE b.cancelled_at IS NULL AND b.player_id = ?', id)) {
          if (reached(r.day, r.time, now)) continue;
          sql.run("UPDATE shuttle_bookings SET cancelled_at = ?, cancelled_by = 'staff' WHERE id = ?", isoNow(), r.id);
        }
        sql.run("UPDATE shuttle_requests SET status = 'cancelled', decided_at = ? WHERE player_id = ? AND status = 'pending'", isoNow(), id);
        try { sql.run("UPDATE custom_requests SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE who_role = 'player' AND who_id = ? AND status = 'pending'", isoNow(), isoNow(), id); } catch { /* torneio sem módulos próprios */ }
        sql.run("DELETE FROM sessions WHERE role = 'player' AND player_id = ? AND coach_id IS NULL", id);
        sql.run('DELETE FROM coach_players WHERE player_id = ?', id);
        const historico = tem('SELECT 1 AS x FROM bookings WHERE p1 = ? OR p2 = ? OR by_player = ? LIMIT 1', id, id, id)
          || tem('SELECT 1 AS x FROM shuttle_bookings WHERE player_id = ? LIMIT 1', id)
          || tem('SELECT 1 AS x FROM shuttle_requests WHERE player_id = ? LIMIT 1', id)
          || tem("SELECT 1 AS x FROM custom_requests WHERE who_role = 'player' AND who_id = ? LIMIT 1", id)
          || tem("SELECT 1 AS x FROM feedback WHERE role = 'player' AND person_id = ? LIMIT 1", id)
          || tem('SELECT 1 AS x FROM comp_entries WHERE p1 = ? OR p2 = ? LIMIT 1', id, id); // quadros dos torneios sociais
        if (historico) sql.run('UPDATE players SET active = 0, deleted_at = ? WHERE id = ?', isoNow(), id);
        else sql.run('DELETE FROM players WHERE id = ?', id);
      });
      log(sql, 'staff', 'jogadora_excluida', { id, name: cur.name, treinos });
      return json(200, { players: playersList(), cancelled: treinos });
    }
    return refuse(404, 'not_found');
  }

  async function handle(request) {
    const url = new URL(request.url);
    // qualquer pedido que não seja de leitura pode ter mudado dados: as listas guardadas em memória deixam de valer
    const escreve = request.method !== 'GET';
    if (escreve) versao += 1;
    try {
      return await api(request, url);
    } catch (e) {
      if (e instanceof Refusal) {
        const status = ['bad_json', 'too_large', 'bad_request'].includes(e.code) ? 400 : 409;
        return refuse(status, e.code, e.params);
      }
      console.error(e);
      return refuse(500, 'server_error');
    } finally {
      if (escreve) versao += 1;
    }
  }

  return {
    handle,
    staffCode: STAFF,
    // a plataforma (gestor) pode dar um código novo ao diretor de prova; as sessões antigas do painel deixam de valer
    setStaffCode(c) { STAFF = c; setSetting(sql, 'staff_code', c); sql.run("DELETE FROM sessions WHERE role = 'staff'"); log(sql, 'gestor', 'codigo_diretor'); },
    isStaff: (request) => session(request)?.role === 'staff',
    // quem está a pedir: jogadora (sessão), pessoa da equipa (código individual) ou equipa em geral (código geral)
    who(request) {
      const se = session(request);
      if (se && se.role === 'player') return { role: 'player', id: se.player.id, name: se.player.name };
      if (se && se.role === 'staff') return { role: 'staff' };
      const code = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
      if (!code) return null;
      const pe = team.byCode(code);
      if (pe) return { role: 'team', id: pe.id, name: pe.name };
      return team.canSee(code) ? { role: 'team-general' } : null;
    },
  };
}
