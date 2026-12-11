// Regras de reserva, validadas sempre no servidor.
//  - 4 campos, blocos de 30 min, duas duplas por campo e bloco (até 4 jogadoras).
//  - Em cada dia, o staff escolhe o máximo por jogadora: 30, 60, 90 ou 120 min (por omissão 60).
//    O máximo conta só o treino marcado e ainda por fazer; depois de treinar, a jogadora pode voltar a marcar
//    até ao máximo do dia (pedido do Luís a 11/11/2026). Conta para as duas jogadoras de cada bloco.
//    Desde 21/11/2026 o diretor pode desligar isto (o máximo passa a valer para o dia todo): ver campRules.
//  - 30 min: parceira obrigatória. Com 60 min por dia, pode marcar 30 + 30 em separado.
//  - 60 min: dois blocos seguidos no mesmo campo, com a mesma parceira ou outra na 2.ª meia hora;
//    os dois blocos são validados e gravados em conjunto.
//  - «Só 1.º treino»: só para duplas em que nenhuma das duas tem treino marcado nesse dia.
//  - A mesma jogadora nunca fica em dois sítios ao mesmo tempo.
//  - Os aquecimentos com treinador (registados pelo staff) ocupam lugar e contam para a sobreposição,
//    mas não entram nos 60 min nem no «1.º treino».
import { BLOCK, PAIRS_PER_BLOCK, DAILY_MAX, EARLIEST, LATEST } from './config.js';
import { cfg } from './ctx.js';
import { hasStarted, reached, hhmm, nowMadeira } from './time.js';

export class Refusal extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}

export function validDay(day) { return cfg().days.includes(day); }

// Duração obrigatória por campo e por dia (escolhida pela organização no painel): nesse campo só entram reservas com
// exatamente essa duração (30, 60, 90 ou 120 min), encadeadas a partir de uma hora de início (por exemplo 08:30–09:30,
// 09:30–10:30…). Vale para as jogadoras e para as marcações da organização.
// Definição «hour_only»: { "2026-11-17": { "rules": { "3": { "dur": 60, "anchor": 510 } } } }
// (formato antigo, ainda lido: { "courts": [3], "anchor": 510 } = 1 hora nesses campos).
export function fixedRules(db, day) {
  const out = {};
  try {
    const r = JSON.parse(db.get("SELECT value FROM settings WHERE key = 'hour_only'")?.value || '{}')[day];
    if (r && Array.isArray(r.courts) && Number.isInteger(r.anchor)) for (const c of r.courts) out[c] = { dur: 60, anchor: r.anchor };
    if (r && r.rules) for (const [c, x] of Object.entries(r.rules)) if (x && [30, 60, 90, 120].includes(x.dur) && Number.isInteger(x.anchor)) out[c] = { dur: x.dur, anchor: x.anchor };
  } catch { /* definição ilegível: sem regras */ }
  return out;
}
// Lança Refusal se a reserva não respeitar a duração obrigatória do campo
export function checkFixed(db, day, court, start, duration) {
  const f = fixedRules(db, day)[court];
  if (f && (duration !== f.dur || (((start - f.anchor) % f.dur) + f.dur) % f.dur !== 0)) {
    throw new Refusal('fixed_only', { court, dur: f.dur, first: hhmm(f.anchor), second: hhmm(f.anchor + f.dur) });
  }
}


// Máximo de treino por jogadora marcado de cada vez nesse dia (30 ou 60 min)
export function dayMax(db, day) {
  const r = db.get('SELECT max_minutes FROM days WHERE day = ?', day);
  return r && r.max_minutes ? r.max_minutes : DAILY_MAX;
}
export function validCourt(c) { return cfg().courts.includes(c); }
export function validStart(s) { return Number.isInteger(s) && s >= EARLIEST && s + BLOCK <= LATEST && s % BLOCK === 0; }

export function slotAt(db, day, court, start) {
  return db.get('SELECT type FROM slots WHERE day = ? AND court = ? AND start = ?', day, court, start);
}

export function blockUsed(db, day, court, start, excludeId = null) {
  const r = db.get('SELECT COUNT(*) n FROM bookings WHERE day = ? AND court = ? AND start = ? AND cancelled_at IS NULL AND id IS NOT ?', day, court, start, excludeId);
  return r.n;
}

export function playerDay(db, day, pid, excludeIds = []) {
  const rows = db.all('SELECT * FROM bookings WHERE day = ? AND cancelled_at IS NULL AND (p1 = ? OR p2 = ?) ORDER BY start', day, pid, pid);
  return rows.filter((r) => !excludeIds.includes(r.id));
}

// Conta para o máximo do dia: treino em dupla e treino com treinador marcado pela própria jogadora.
// O aquecimento registado pelo staff continua de fora.
export function counts(r) { return r.kind === 'pair' || (r.kind === 'warmup' && r.by_role === 'player'); }

export function trainingMinutes(rows) {
  return rows.filter(counts).length * BLOCK;
}

// Fim do 1.º treino: o bloco mais cedo e os que se seguem sem intervalo.
export function firstTrainingEnd(rows) {
  const pairs = rows.filter(counts).map((r) => r.start).sort((a, b) => a - b);
  return runEnd(pairs);
}

// Blocos de treino que ainda não terminaram (são estes que contam para o limite de 60 min).
export function pendingRows(rows, day, now = nowMadeira()) {
  return rows.filter((r) => counts(r) && !reached(day, r.start + BLOCK, now));
}
export function pendingMinutes(rows, day, now = nowMadeira()) {
  return pendingRows(rows, day, now).length * BLOCK;
}

// Regras do torneio escolhidas pelo diretor na página dos campos (pedido do Luís a 21/11/2026). Por omissão ligadas:
//  - reset: depois de treinar, o/a jogador/a pode voltar a marcar (o máximo conta só o treino por fazer).
//    Desligado, o máximo vale para o dia todo (treino feito e por fazer).
//  - coach: o/a jogador/a pode marcar treino com o seu treinador. Desligado, só jogador/a com jogador/a.
//  - lfp: «Procuro parceiro/a» (lista e chat entre jogadores/as, server/lfp.js). Este começa desligado.
export function campRules(db) {
  const g = (k) => db.get('SELECT value FROM settings WHERE key = ?', k)?.value;
  return { reset: g('rule_reset_after') !== '0', coach: g('rule_coach') !== '0', lfp: g('rule_lfp') === '1' };
}
// Minutos que contam para o máximo do dia, conforme a regra do torneio
export function limitRows(rows, day, now = nowMadeira(), rules = { reset: true }) {
  return rules.reset ? pendingRows(rows, day, now) : rows.filter(counts);
}
export function limitMinutes(rows, day, now = nowMadeira(), rules = { reset: true }) {
  return limitRows(rows, day, now, rules).length * BLOCK;
}
// Fim do próximo treino por terminar: o bloco por terminar mais cedo e os que se seguem sem intervalo.
export function nextTrainingEnd(rows, day, now = nowMadeira()) {
  return runEnd(pendingRows(rows, day, now).map((r) => r.start).sort((a, b) => a - b));
}

function runEnd(pairs) {
  if (!pairs.length) return null;
  let end = pairs[0] + BLOCK;
  for (let i = 1; i < pairs.length; i++) {
    if (pairs[i] === end) end += BLOCK;
    else if (pairs[i] > end) break;
  }
  return end;
}

function activePlayer(db, id) {
  if (!Number.isInteger(id)) return null;
  return db.get('SELECT id, name, active FROM players WHERE id = ?', id);
}

// Reserva feita por uma jogadora. Devolve os blocos a gravar ou lança Refusal com o motivo.
export function checkPlayerBooking(db, { booker, day, court, start, duration, partners, withCoach = false }, now = nowMadeira()) {
  if (!validDay(day)) throw new Refusal('day_invalid');
  const d = db.get('SELECT status FROM days WHERE day = ?', day);
  if (!d || d.status !== 'published') throw new Refusal('day_not_published');
  if (!validCourt(court)) throw new Refusal('court_invalid');
  if (!validStart(start)) throw new Refusal('time_invalid');
  if (![30, 60, 90, 120].includes(duration)) throw new Refusal('duration_invalid');
  // Com treinador: a jogadora marca sozinha, sem parceira (ocupa um dos dois lugares do bloco)
  const rules = campRules(db);
  if (withCoach && !rules.coach) throw new Refusal('coach_off');
  if (!withCoach && (!Array.isArray(partners) || !partners.length || partners[0] == null)) throw new Refusal('partner_required');
  const max = dayMax(db, day);
  if (duration > max) throw new Refusal('duration_over_day', { max });
  checkFixed(db, day, court, start, duration);

  // 30 a 120 min = 1 a 4 blocos seguidos no mesmo campo; cada bloco pode ter a sua parceira (sem indicação, repete a anterior)
  const blocks = [];
  const partnerOf = [];
  for (let i = 0; i < duration / BLOCK; i += 1) {
    if (!validStart(start + i * BLOCK)) throw new Refusal('time_invalid');
    blocks.push(start + i * BLOCK);
    partnerOf.push(withCoach ? null : (partners[i] ?? partnerOf[i - 1]));
  }

  // Campos e lugares
  const slotTypes = [];
  for (const b of blocks) {
    const s = slotAt(db, day, court, b);
    if (!s || s.type === 'closed') throw new Refusal('block_closed', { time: hhmm(b), court });
    if (s.type === 'match') throw new Refusal('block_match', { time: hhmm(b), court });
    if (hasStarted(day, b, now)) throw new Refusal('block_started', { time: hhmm(b) });
    if (blockUsed(db, day, court, b) >= PAIRS_PER_BLOCK) throw new Refusal('block_full', { time: hhmm(b), court });
    slotTypes.push(s.type);
  }

  // Parceiras
  const people = new Map();
  const me = activePlayer(db, booker);
  if (!me || !me.active) throw new Refusal('not_allowed');
  people.set(me.id, { ...me, self: true });
  for (const pid of withCoach ? [] : partnerOf) {
    if (pid == null) throw new Refusal('partner_required');
    if (pid === booker) throw new Refusal('partner_self');
    const p = activePlayer(db, pid);
    if (!p || !p.active) throw new Refusal('partner_invalid');
    people.set(p.id, { ...p, self: false });
  }

  // Cada participante
  for (const [pid, p] of people) {
    const who = p.self ? { self: true } : { name: p.name };
    const existing = playerDay(db, day, pid);
    const mine = blocks.filter((b, i) => pid === booker || partnerOf[i] === pid);
    for (const b of mine) {
      const clash = existing.find((r) => r.start === b);
      if (clash) throw new Refusal('player_overlap', { ...who, time: hhmm(b), court: clash.court });
    }
    const before = trainingMinutes(existing);
    const used = limitMinutes(existing, day, now, rules);
    if (used + mine.length * BLOCK > max) {
      if (!rules.reset) throw new Refusal('daily_limit_day', { ...who, minutes: used, max });
      const end = nextTrainingEnd(existing, day, now);
      throw new Refusal('daily_limit', { ...who, minutes: used, max, end: end ? hhmm(end) : '' });
    }
    blocks.forEach((b, i) => {
      const inBlock = pid === booker || partnerOf[i] === pid;
      if (inBlock && slotTypes[i] === 'first' && before > 0) {
        throw new Refusal('first_only', { ...who, time: hhmm(b) });
      }
    });
  }
  return blocks.map((b, i) => ({ start: b, partner: partnerOf[i] }));
}

// Marcação ou alteração feita pelo staff: lotação e sobreposição são obrigatórias;
// os limites das jogadoras passam a avisos (a organização decide).
export function checkStaffBooking(db, { day, court, start, kind, p1, p2, coach, excludeId = null }, now = nowMadeira()) {
  if (!validDay(day)) throw new Refusal('day_invalid');
  if (!validCourt(court)) throw new Refusal('court_invalid');
  if (!validStart(start)) throw new Refusal('time_invalid');
  if (kind !== 'pair' && kind !== 'warmup') throw new Refusal('kind_invalid');
  const a = activePlayer(db, p1);
  if (!a) throw new Refusal('partner_invalid');
  let b = null;
  if (kind === 'pair') {
    if (p2 == null) throw new Refusal('partner_required');
    if (p2 === p1) throw new Refusal('partner_self');
    b = activePlayer(db, p2);
    if (!b) throw new Refusal('partner_invalid');
  }
  // No aquecimento, o nome do treinador é opcional (sem nome fica «com o treinador»)
  if (blockUsed(db, day, court, start, excludeId) >= PAIRS_PER_BLOCK) throw new Refusal('block_full', { time: hhmm(start), court });
  const warnings = [];
  const s = slotAt(db, day, court, start);
  if (!s || s.type === 'closed') warnings.push({ code: 'warn_closed' });
  else if (s.type === 'match') warnings.push({ code: 'warn_match' });
  const max = dayMax(db, day);
  const rules = campRules(db);
  for (const p of [a, b].filter(Boolean)) {
    const existing = playerDay(db, day, p.id, excludeId ? [excludeId] : []);
    const clash = existing.find((r) => r.start === start);
    if (clash) throw new Refusal('player_overlap', { name: p.name, time: hhmm(start), court: clash.court });
    const used = limitMinutes(existing, day, now, rules);
    if (kind === 'pair' && used + BLOCK > max) {
      warnings.push({ code: rules.reset ? 'warn_limit' : 'warn_limit_day', name: p.name, minutes: used + BLOCK, max });
    }
  }
  if (!a.active || (b && !b.active)) warnings.push({ code: 'warn_inactive' });
  return warnings;
}
