// Equipa do torneio (recursos humanos): pessoas, turnos por área e passagens de caixa do welcome desk.
// - O staff (painel /staff, separador «Equipa») escreve tudo.
// - A equipa vê só o horário em /equipa, com o código da equipa (sem telemóveis nem caixa).
// Nada é apagado de vez: pessoas ficam inativas, turnos e passagens ficam marcados como anulados.
import { cfg, shown, mod } from './ctx.js';
import { isoNow, nowMadeira } from './time.js';
import { Refusal } from './rules.js';
import { getSetting, setSetting, sameText, log } from './db.js';

export const TEAM_AREAS = ['welcome', 'line', 'ball', 'outside', 'break']; // «break» = almoço / descanso
export const PEOPLE_AREAS = ['welcome', 'line', 'ball', 'outside', 'driver']; // função habitual de cada pessoa
export const TEAM_COURT_AREAS = ['line', 'ball']; // juízes de linha e apanha-bolas são colocados por campo
// dias da equipa (no MLO, 10 a 24 de novembro: montagem, torneio e desmontagem) e campos: vêm do torneio
const teamDays = () => cfg().staffDays;
const courtsNow = () => cfg().courts;
// áreas que este torneio usa (o «break» existe sempre)
const areasNow = () => TEAM_AREAS.filter((a) => a === 'break' || cfg().teamAreas.includes(a));
// Grelha de cada área: das «from» às «to» (minutos), em blocos de 1 hora; «courts» = colunas (campos) e
// «seats» = pessoas por campo e turno; «step» = duração de cada turno (minutos). O staff pode mudar tudo no painel.
const GRID_DEFAULT = {
  welcome: { from: 9 * 60, to: 18 * 60, courts: [], seats: 1, step: 60 },
  line: { from: 9 * 60, to: 18 * 60, courts: [1, 2], seats: 1, step: 60 },
  ball: { from: 9 * 60, to: 18 * 60, courts: [1, 2], seats: 3, step: 45 }, // os apanha-bolas rodam de 45 em 45 minutos
  outside: { from: 9 * 60, to: 18 * 60, courts: [], seats: 2, step: 60 },
  break: { from: 12 * 60, to: 15 * 60, courts: [], seats: 12, step: 60 },
  entry: { from: 8 * 60, to: 14 * 60, courts: [], seats: 12, step: 30 }, // grelha das horas de entrada
};
const GRID_KEYS = [...TEAM_AREAS, 'entry'];
const REST_SEATS = 12; // lugares da coluna «Descanso»

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS team_people (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    area TEXT NOT NULL,
    phone TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS team_shifts (
    id INTEGER PRIMARY KEY,
    day TEXT NOT NULL,
    area TEXT NOT NULL,
    person_id INTEGER NOT NULL REFERENCES team_people(id),
    start INTEGER NOT NULL,
    end INTEGER NOT NULL,
    court INTEGER,
    note TEXT,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS tsh_day ON team_shifts(day, start) WHERE cancelled_at IS NULL',
  `CREATE TABLE IF NOT EXISTS team_cash (
    id INTEGER PRIMARY KEY,
    day TEXT NOT NULL,
    time INTEGER NOT NULL,
    out_id INTEGER NOT NULL REFERENCES team_people(id),
    in_id INTEGER REFERENCES team_people(id),
    total_cents INTEGER NOT NULL,
    counts TEXT,
    note TEXT,
    confirmed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS tca_day ON team_cash(day, time) WHERE cancelled_at IS NULL',
  // Disponibilidade dos voluntários: intervalos por pessoa e dia (minutos)
  `CREATE TABLE IF NOT EXISTS team_avail (
    person_id INTEGER NOT NULL REFERENCES team_people(id),
    day TEXT NOT NULL,
    start INTEGER NOT NULL,
    end INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS tav_person ON team_avail(person_id, day)',
  // Hora de entrada de cada pessoa em cada dia (minutos), marcada pela organização
  `CREATE TABLE IF NOT EXISTS team_entry (
    person_id INTEGER NOT NULL REFERENCES team_people(id),
    day TEXT NOT NULL,
    time INTEGER NOT NULL,
    PRIMARY KEY (person_id, day)
  )`,
  // Palpite da equipa: quem vai ganhar o torneio. Um palpite por pessoa; só a organização o anula (fica guardado como anulado)
  `CREATE TABLE IF NOT EXISTS team_picks (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES team_people(id),
    player TEXT NOT NULL,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  )`,
  'CREATE UNIQUE INDEX IF NOT EXISTS tpk_person ON team_picks(person_id) WHERE cancelled_at IS NULL',
  // Palpites da organização (no painel, com o nome de quem responde): também um por pessoa
  `CREATE TABLE IF NOT EXISTS org_picks (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    player TEXT NOT NULL,
    created_at TEXT NOT NULL,
    cancelled_at TEXT
  )`,
  'CREATE UNIQUE INDEX IF NOT EXISTS opk_name ON org_picks(lower(name)) WHERE cancelled_at IS NULL',
];

const SEED_1 = {
  line: ['Nuno Bernardino', 'Helder Rodrigues', 'João Oliveira', 'Bruno Leon', 'Tiago Câmara', 'Sérgio Ferreira'],
  ball: ['Leonor UMa', 'Paulo Pessoa', 'Luis Gomes', 'Mariana Silva', 'João José', 'Henrique Gomes', 'Diogo Freitas', 'Afonso Alves', 'Rodrigo Costa', 'Namorada Afonso', 'Hugo Gonçalves', 'Tiago'],
};

// [nome, { dia de novembro: disponibilidade }] — «manhã» até às 13:00, «tarde» a partir das 13:00, ou as horas da folha
const SEED_2 = [
  ['Filipa José Fernandes Gonçalves', { 12: 'manhã', 16: 'manhã, tarde', 19: 'manhã' }],
  ['Francisca Fernandes Gonçalves', { 16: 'manhã, tarde' }],
  ['Lara Isabel Alves Freitas', { 12: 'manhã' }],
  ['Carlota Macedo Pires', { 12: 'manhã' }],
  ['Nisa Freitas', { 17: 'tarde' }],
  ['Gonçalo Nuno Rodrigues', { 15: 'manhã, tarde', 21: 'manhã, tarde' }],
  ['Filipe Rodrigues', { 12: 'manhã', 14: 'manhã', 15: 'manhã', 21: 'manhã', 22: 'manhã' }],
  ['António Luís Azevedo', { 14: 'manhã' }],
  ['Ana Leonor Azevedo Correia', { 12: 'manhã, tarde', 13: 'manhã, 13:00-20:00', 14: 'manhã', 15: 'tarde', 16: 'manhã, tarde', 17: '14:00-17:30', 18: 'manhã, 14:00-20:00', 19: 'manhã, 14:00-17:30', 20: '13:00-20:00', 21: 'manhã', 22: 'tarde', 23: 'manhã, tarde' }],
  ['Samuel Oliveira', { 12: 'manhã, tarde', 14: 'tarde', 19: 'manhã, tarde', 21: 'tarde' }],
  ['Leonor Rodrigues', { 17: 'tarde' }],
  ['Vera', { 17: 'tarde' }],
  ['Luísa Oliveira', { 17: 'tarde' }],
  ['Ana Rita', { 17: 'tarde' }],
  ['Sofia Patrícia Santos Luís', { 16: 'manhã', 18: 'manhã' }],
  ['Guilherme Nóbrega', { 12: 'manhã', 16: 'manhã', 19: 'manhã', 23: 'manhã, tarde' }],
];

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len = 6) {
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  let c = '';
  for (const x of a) c += ALFABETO[x % ALFABETO.length];
  return c;
}

// «manhã» = até às 13:00; «tarde» = a partir das 13:00; «dia» = o dia todo; ou horas: «9-13», «14:00-17:30»
export const NOON = 13 * 60;
export function parseAvail(text) {
  const out = [];
  for (const raw of String(text ?? '').toLowerCase().split(/[,;+]|\be\b/)) {
    const x = raw.trim();
    if (!x) continue;
    if (/^manh/.test(x) || x === 'm') { out.push([0, NOON]); continue; }
    if (/^tarde/.test(x) || x === 't') { out.push([NOON, 24 * 60]); continue; }
    if (/^(dia|todo|sim|x|✓)/.test(x)) { out.push([0, 24 * 60]); continue; }
    const m = x.match(/^(\d{1,2})(?:[:h.](\d{2}))?\s*(?:-|–|—|às|as|a)\s*(\d{1,2})(?:[:h.](\d{2}))?h?$/);
    if (!m) return null;
    const a = Number(m[1]) * 60 + Number(m[2] || 0);
    const b = Number(m[3]) * 60 + Number(m[4] || 0);
    if (a >= b || b > 24 * 60) return null;
    out.push([a, b]);
  }
  out.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const iv of out) {
    const l = merged[merged.length - 1];
    if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else merged.push([...iv]);
  }
  return merged;
}

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

export function makeTeam({ sql, json, refuse, readJson, bloqueado, falhou, seed = false, shuttle = null, versao = null, notices = null }) {
  for (const s of SCHEMA) sql.exec(s);
  if (!getSetting(sql, 'team_code')) setSetting(sql, 'team_code', randomCode());
  // v2: código individual de cada pessoa da equipa (entra no perfil Staff e vê o seu dia)
  try { sql.exec('ALTER TABLE team_people ADD COLUMN code TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  function personCode() {
    for (;;) {
      const c = randomCode();
      if (c !== getSetting(sql, 'team_code') && !sql.get('SELECT 1 AS x FROM team_people WHERE code = ?', c)) return c;
    }
  }
  try { sql.exec('ALTER TABLE team_people ADD COLUMN volunteer INTEGER NOT NULL DEFAULT 0'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Apanha-bolas só para um dia: aparece na grelha apenas nesse dia
  try { sql.exec('ALTER TABLE team_people ADD COLUMN only_day TEXT'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Quem pode ver o shuttle no perfil de staff (a função «driver» vê sempre)
  try { sql.exec('ALTER TABLE team_people ADD COLUMN shuttle INTEGER NOT NULL DEFAULT 0'); } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  // Guarda a disponibilidade de uma pessoa: { 'AAAA-MM-DD': 'manhã, 14-17:30' } (texto vazio = sem disponibilidade nesse dia)
  function saveAvail(personId, avail) {
    for (const [day, text] of Object.entries(avail || {})) {
      if (!teamDays().includes(day)) throw new Refusal('day_invalid');
      const ivs = parseAvail(text);
      if (!ivs) throw new Refusal('team_avail_invalid', { text: String(text).slice(0, 40) });
      sql.run('DELETE FROM team_avail WHERE person_id = ? AND day = ?', personId, day);
      for (const [a, b] of ivs) sql.run('INSERT INTO team_avail(person_id, day, start, end) VALUES (?, ?, ?, ?)', personId, day, a, b);
    }
  }
  // Caixa do welcome desk: cada registo é uma «entrada» (valor que a pessoa encontrou ao chegar) ou uma «saída»
  // (valor que deixou ao sair), só com o total. Fica o histórico de quem registou, quando e quanto.
  for (const col of ["kind TEXT NOT NULL DEFAULT 'out'", "by_role TEXT NOT NULL DEFAULT 'staff'"]) {
    try { sql.exec(`ALTER TABLE team_cash ADD COLUMN ${col}`); } catch (e) {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
  }
  const cashAll = () => sql.all(
    `SELECT id, day, time, out_id AS personId, kind, total_cents AS totalCents, note, by_role AS byRole, created_at AS at
     FROM team_cash WHERE cancelled_at IS NULL ORDER BY day, time, id`,
  );
  function addCash({ day, time, personId, kind, totalCents, note, byRole }) {
    if (!validDay(day)) throw new Refusal('day_invalid');
    if (!Number.isInteger(time) || time < 0 || time >= 24 * 60) throw new Refusal('team_time_invalid');
    if (!Number.isInteger(totalCents) || totalCents < 0 || totalCents > 100_000_00) throw new Refusal('team_total_invalid');
    if (kind !== 'in' && kind !== 'out') throw new Refusal('team_cash_kind');
    const who = person(personId);
    sql.run('INSERT INTO team_cash(day, time, out_id, in_id, total_cents, counts, note, confirmed, kind, by_role, created_at) VALUES (?, ?, ?, NULL, ?, NULL, ?, 0, ?, ?, ?)',
      day, time, who.id, totalCents, clean(note, 200) || null, kind, byRole, isoNow());
    log(sql, byRole, 'equipa_caixa', { day, time, person: who.id, kind, totalCents });
  }
  const entriesAll = () => sql.all('SELECT person_id AS personId, day, time FROM team_entry ORDER BY day, time, person_id');
  const availAll = () => sql.all('SELECT person_id AS personId, day, start, end FROM team_avail ORDER BY person_id, day, start');
  const giveCodes = () => { for (const x of sql.all('SELECT id FROM team_people WHERE code IS NULL')) sql.run('UPDATE team_people SET code = ? WHERE id = ?', personCode(), x.id); };

  // Lista inicial enviada pelo Luís a 12 de novembro de 2026 (entra uma só vez; depois gere-se no painel)
  if (seed && !getSetting(sql, 'team_seed_1')) {
    const have = new Set(sql.all('SELECT name FROM team_people').map((x) => x.name.toLowerCase()));
    for (const [area, list] of Object.entries(SEED_1)) {
      for (const name of list) {
        if (have.has(name.toLowerCase())) continue;
        have.add(name.toLowerCase());
        sql.run('INSERT INTO team_people(name, area, phone, active, created_at) VALUES (?, ?, NULL, 1, ?)', name, area, isoNow());
      }
    }
    setSetting(sql, 'team_seed_1', '1');
  }
  // Voluntários (apanha-bolas) e a disponibilidade de cada um, da folha enviada pelo Luís a 12 de novembro de 2026.
  // Entra uma só vez; depois gere-se no painel (Equipa → Pessoas → Voluntários).
  if (seed && !getSetting(sql, 'team_seed_2')) {
    const have = new Set(sql.all('SELECT name FROM team_people').map((x) => x.name.toLowerCase()));
    for (const [name, days] of SEED_2) {
      if (have.has(name.toLowerCase())) continue;
      have.add(name.toLowerCase());
      sql.run('INSERT INTO team_people(name, area, phone, active, volunteer, created_at) VALUES (?, ?, NULL, 1, 1, ?)', name, 'ball', isoNow());
      const avail = Object.fromEntries(Object.entries(days).map(([d, v]) => [`2026-11-${d}`, v]));
      saveAvail(sql.get('SELECT id FROM team_people WHERE name = ?', name).id, avail);
    }
    setSetting(sql, 'team_seed_2', '1');
  }
  // Correção de nome pedida pelo Luís a 12 de novembro de 2026 (uma só vez)
  if (seed && !getSetting(sql, 'team_fix_1')) {
    if (!sql.get("SELECT 1 AS x FROM team_people WHERE name = 'Carolina'")) sql.run("UPDATE team_people SET name = 'Carolina' WHERE name = 'Namorada Afonso'");
    setSetting(sql, 'team_fix_1', '1');
  }
  // Driver do torneio, pedida pelo Luís a 13 de novembro de 2026 (uma só vez); nome e telefone como no shuttle
  if (seed && !getSetting(sql, 'team_seed_3')) {
    if (!sql.get("SELECT 1 AS x FROM team_people WHERE lower(name) IN ('cindi neves', 'cindy neves')")) {
      sql.run('INSERT INTO team_people(name, area, phone, active, created_at) VALUES (?, ?, ?, 1, ?)', 'Cindi Neves', 'driver', '+351 912 898 858', isoNow());
    }
    setSetting(sql, 'team_seed_3', '1');
  }
  // Shuttle à vista do Bruno Leon, pedido pelo Luís a 13 de novembro de 2026 (uma só vez; se não estiver na lista, liga-se em Pessoas)
  if (seed && !getSetting(sql, 'team_seed_4')) {
    const hit = sql.all('SELECT id, name FROM team_people').filter((x) => /^bruno\s.*le[oóaã]/i.test(x.name));
    if (hit.length === 1) sql.run('UPDATE team_people SET shuttle = 1 WHERE id = ?', hit[0].id);
    setSetting(sql, 'team_seed_4', '1');
  }
  // Pedido do Luís a 17 de novembro de 2026: o Bruno Leon passa a ter no shuttle o mesmo acesso da Cindi Neves
  // (ver tudo e aceitar ou recusar pedidos), continuando com a função e o horário que já tinha. Uma só vez.
  if (seed && !getSetting(sql, 'team_seed_10')) {
    const hit = sql.all('SELECT id, name FROM team_people').filter((x) => /^bruno\s.*le[oóaã]/i.test(x.name));
    if (hit.length === 1) sql.run('UPDATE team_people SET shuttle = 2 WHERE id = ?', hit[0].id);
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', hit.length === 1 ? `Equipa: ${hit[0].name} tem agora no shuttle o mesmo acesso da driver (aceitar e recusar pedidos).` : 'Equipa: não encontrei o Bruno Leon (ou há mais de um); acesso ao shuttle por dar.'].filter(Boolean).join('\n'));
    setSetting(sql, 'team_seed_10', '1');
  }
  // Horas de entrada de sábado 14, pedidas pelo Luís a 13 de novembro de 2026 (uma só vez):
  // quem entrou hoje às 09:30 entra amanhã às 10:00; a Carolina e o Afonso entram às 08:45;
  // quem hoje entrou a outra hora mantém essa hora; quem hoje não entrou, amanhã não entra; o Rodrigo Costa também não.
  if (seed && !getSetting(sql, 'team_seed_5')) {
    const HOJE = '2026-11-13'; const AMANHA = '2026-11-14';
    const first = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/)[0];
    const today = new Map(sql.all('SELECT person_id, time FROM team_entry WHERE day = ?', HOJE).map((x) => [x.person_id, x.time]));
    const next = new Map();
    for (const [id, time] of today) next.set(id, time === 570 ? 600 : time);
    const people = sql.all('SELECT id, name FROM team_people WHERE active = 1');
    for (const nome of ['carolina', 'afonso']) {
      const all = people.filter((x) => first(x.name) === nome);
      const came = all.filter((x) => today.has(x.id));
      for (const x of (came.length ? came : (all.length === 1 ? all : []))) next.set(x.id, 525);
    }
    // o Rodrigo Costa não entra amanhã
    for (const x of people) {
      const w = String(x.name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/);
      if (w[0] === 'rodrigo' && w.includes('costa')) next.delete(x.id);
    }
    sql.tx(() => {
      sql.run('DELETE FROM team_entry WHERE day = ?', AMANHA);
      for (const [id, time] of next) sql.run('INSERT INTO team_entry(person_id, day, time) VALUES (?, ?, ?)', id, AMANHA, time);
    });
    setSetting(sql, 'team_seed_5', String(next.size));
    log(sql, 'staff', 'equipa_entradas_sabado', { n: next.size });
  }
  // Funções pedidas pelo Luís a 14 de novembro de 2026 (uma só vez): Afonso Alves passa a juiz de linha
  // e Diogo Freitas fica como apanha-bolas. Os turnos já marcados não são mexidos.
  if (seed && !getSetting(sql, 'team_seed_6')) {
    const feito = [];
    for (const [nome, area, rotulo] of [['Afonso Alves', 'line', 'juiz de linha'], ['Diogo Freitas', 'ball', 'apanha-bolas']]) {
      const hit = sql.all('SELECT id, area FROM team_people WHERE lower(name) = ?', nome.toLowerCase());
      if (hit.length !== 1) { feito.push(`${nome}: não encontrei esse nome na equipa`); continue; }
      sql.run('UPDATE team_people SET area = ?, volunteer = 0 WHERE id = ?', area, hit[0].id);
      feito.push(`${nome}: ${rotulo}${hit[0].area === area ? ' (já estava)' : ''}`);
    }
    setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Equipa: ${feito.join('; ')}.`].filter(Boolean).join('\n'));
    setSetting(sql, 'team_seed_6', '1');
  }
  // Pedido do Luís a 14 de novembro de 2026 (20:12): os turnos de juiz de linha que ele pôs em sábado, 14, eram para
  // domingo, 15. Passam todos para domingo, à mesma hora e no mesmo campo; sábado fica sem turnos de juiz de linha.
  // Se em domingo já existir o mesmo turno (mesma pessoa, hora e campo), o de sábado é só retirado. Uma só vez.
  if (seed && !getSetting(sql, 'team_seed_7')) {
    let moved = 0; let dup = 0; let cheio = 0;
    sql.tx(() => {
      for (const sh of sql.all("SELECT * FROM team_shifts WHERE day = '2026-11-14' AND area = 'line' AND cancelled_at IS NULL ORDER BY start")) {
        const la = sql.all("SELECT person_id FROM team_shifts WHERE day = '2026-11-15' AND area = 'line' AND start = ? AND court IS ? AND cancelled_at IS NULL", sh.start, sh.court);
        if (la.some((x) => x.person_id === sh.person_id)) { sql.run('UPDATE team_shifts SET cancelled_at = ? WHERE id = ?', isoNow(), sh.id); dup += 1; continue; }
        if (la.length) cheio += 1;
        sql.run("UPDATE team_shifts SET day = '2026-11-15' WHERE id = ?", sh.id);
        moved += 1;
      }
      const txt = `Juízes de linha: ${moved} turnos passaram de sábado 14 para domingo 15`
        + (dup ? `; ${dup} já existiam em domingo e foram só retirados de sábado` : '')
        + (cheio ? `; ${cheio} ficaram em horas de domingo que já tinham outra pessoa (confirma na grelha)` : '') + '.';
      setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', txt].filter(Boolean).join('\n'));
      setSetting(sql, 'team_seed_7', String(moved));
    });
  }
  // Correção do Luís a 14 de novembro de 2026 (22:07): os horários da equipa feitos no campo 3 (Buganvília) eram para
  // o campo 4 (Mimosa). Nas grelhas de juízes de linha e apanha-bolas o campo 3 passa a campo 4 (com o horário
  // próprio que tivesse) e os turnos marcados no campo 3 passam para o 4, à mesma hora. Uma só vez.
  if (seed && !getSetting(sql, 'team_seed_8')) {
    const partes = [];
    sql.tx(() => {
      let saved = {};
      try { saved = JSON.parse(getSetting(sql, 'team_grid') || '{}'); } catch { saved = {}; }
      for (const area of TEAM_COURT_AREAS) {
        const g = saved[area];
        if (g && Array.isArray(g.courts) && g.courts.includes(3)) {
          g.courts = [...new Set(g.courts.map((c) => (c === 3 ? 4 : c)))].sort((x, y) => x - y);
          if (g.per && g.per[3]) { if (!g.per[4]) g.per[4] = g.per[3]; delete g.per[3]; }
        }
        let n = 0; let dup = 0;
        for (const sh of sql.all('SELECT * FROM team_shifts WHERE area = ? AND court = 3 AND cancelled_at IS NULL', area)) {
          const ja = sql.get('SELECT 1 AS x FROM team_shifts WHERE area = ? AND court = 4 AND day = ? AND person_id = ? AND start < ? AND end > ? AND cancelled_at IS NULL', area, sh.day, sh.person_id, sh.end, sh.start);
          if (ja) { sql.run('UPDATE team_shifts SET cancelled_at = ? WHERE id = ?', isoNow(), sh.id); dup += 1; } else { sql.run('UPDATE team_shifts SET court = 4 WHERE id = ?', sh.id); n += 1; }
        }
        partes.push(`${area === 'line' ? 'juízes de linha' : 'apanha-bolas'}: ${n} turnos passaram do campo 3 para o campo 4${dup ? ` (${dup} já existiam no campo 4)` : ''}`);
      }
      setSetting(sql, 'team_grid', JSON.stringify(saved));
      setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Equipa: ${partes.join('; ')}.`].filter(Boolean).join('\n'));
      setSetting(sql, 'team_seed_8', '1');
    });
  }
  // Horas de entrada de segunda 16, pedidas pelo Luís a 15 de novembro de 2026 (20:38, confirmado; uma só vez):
  // Paulo Pessoa e Tiago Câmara às 08:45; às 09:15 todos os outros que no domingo 15 tinham hora de entrada marcada.
  // Quem no domingo não tinha hora fica como está.
  if (seed && !getSetting(sql, 'team_seed_9')) {
    const ONTEM = '2026-11-15'; const DIA = '2026-11-16';
    const w = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/);
    const people = sql.all('SELECT id, name FROM team_people WHERE active = 1');
    const next = new Map(sql.all('SELECT person_id FROM team_entry WHERE day = ?', ONTEM).map((x) => [x.person_id, 555]));
    const falta = [];
    for (const nome of ['Paulo Pessoa', 'Tiago Câmara']) {
      const hit = people.filter((x) => w(nome).every((k) => w(x.name).includes(k)));
      if (hit.length === 1) next.set(hit[0].id, 525); else falta.push(nome);
    }
    sql.tx(() => {
      for (const [id, time] of next) {
        sql.run('DELETE FROM team_entry WHERE person_id = ? AND day = ?', id, DIA);
        sql.run('INSERT INTO team_entry(person_id, day, time) VALUES (?, ?, ?)', id, DIA, time);
      }
      const n845 = [...next.values()].filter((x) => x === 525).length;
      setSetting(sql, 'staff_report', [getSetting(sql, 'staff_report') || '', `Equipa, entradas de segunda 16: ${n845} às 08:45 e ${next.size - n845} às 09:15.${falta.length ? ` Não encontrei na equipa: ${falta.join(', ')}.` : ''}`].filter(Boolean).join('\n'));
      setSetting(sql, 'team_seed_9', String(next.size));
    });
    log(sql, 'staff', 'equipa_entradas_segunda', { n: next.size, falta });
  }
  giveCodes();

  const validDay = (d) => teamDays().includes(d);
  const validMin = (m) => Number.isInteger(m) && m >= 0 && m <= 24 * 60 && m % 5 === 0;

  function grid() {
    let saved = {};
    try { saved = JSON.parse(getSetting(sql, 'team_grid') || '{}'); } catch { saved = {}; }
    const g = {};
    for (const a of GRID_KEYS) g[a] = { ...GRID_DEFAULT[a], ...(saved[a] || {}) };
    return g;
  }
  // Lugares ocupados no mesmo dia, área, campo e hora (para não passar do número de pessoas definido)
  function checkRoom(s, exceptId = 0) {
    const same = sql.all(
      'SELECT person_id FROM team_shifts WHERE cancelled_at IS NULL AND id != ? AND day = ? AND area = ? AND IFNULL(court, 0) = ? AND start < ? AND end > ?',
      exceptId, s.day, s.area, s.court || 0, s.end, s.start,
    );
    if (same.some((x) => x.person_id === s.personId)) throw new Refusal('team_already_there');
    const seats = TEAM_COURT_AREAS.includes(s.area) && s.court === 0 ? REST_SEATS : grid()[s.area].seats;
    if (same.length >= seats) throw new Refusal('team_slot_full', { seats });
  }

  function person(id, { activeOnly = true } = {}) {
    const p = sql.get('SELECT * FROM team_people WHERE id = ?', Number(id));
    if (!p || (activeOnly && !p.active)) throw new Refusal('team_person_not_found');
    return p;
  }

  const shiftsAll = () => sql.all('SELECT id, day, area, person_id AS personId, start, end, court, note FROM team_shifts WHERE cancelled_at IS NULL ORDER BY day, start, id');

  // 18/11/2026: o Luís pediu para abrir o desafio à equipa. Uma só vez; depois abre-se e fecha-se no painel (separador «Desafio»).
  if (seed && !getSetting(sql, 'pick_open_1811')) {
    if (getSetting(sql, 'pick_options') && !getSetting(sql, 'pick_winner')) setSetting(sql, 'pick_open', '1');
    setSetting(sql, 'pick_open_1811', '1');
  }
  // 18/11/2026, noite: o Luís mandou o quadro com a 1.ª ronda jogada. A lista passa a ter só as 16 que seguem em prova
  // e quem já tinha respondido (equipa e organização) volta a poder escolher. Uma só vez.
  if (seed && !getSetting(sql, 'pick_r2_1811')) {
    const seguem = ['Maria Martinez Vaquero', 'Charo Esquiva Banuls', 'Ella Haavisto', 'Arantxa Rus', 'Federica Urgesi',
      'Lea Boskovic', 'Nellie Taraba Wallberg', 'Kira Pavlova', 'Dunja Maric', 'Ada Kumru', 'Camilla Zanolini', 'Matilde Jorge',
      'Jenna Defalco', 'Amelia Honer', 'Angelina Voloshchuk', 'Celia Cervino Ruiz'];
    if (!getSetting(sql, 'pick_winner')) {
      const agora = isoNow();
      for (const k of sql.all('SELECT id, person_id, player FROM team_picks WHERE cancelled_at IS NULL')) {
        sql.run('UPDATE team_picks SET cancelled_at = ? WHERE id = ?', agora, k.id);
        log(sql, 'staff', 'equipa_palpite_anulado', { id: k.id, personId: k.person_id, player: k.player, motivo: 'lista nova (1.ª ronda jogada)' });
      }
      for (const k of sql.all('SELECT id, name, player FROM org_picks WHERE cancelled_at IS NULL')) {
        sql.run('UPDATE org_picks SET cancelled_at = ? WHERE id = ?', agora, k.id);
        log(sql, 'staff', 'palpite_organizacao_anulado', { id: k.id, name: k.name, player: k.player, motivo: 'lista nova (1.ª ronda jogada)' });
      }
      setSetting(sql, 'pick_options', JSON.stringify(seguem));
      setSetting(sql, 'pick_open', '1');
      log(sql, 'staff', 'equipa_palpite', { n: seguem.length, open: true, winner: '' });
    }
    setSetting(sql, 'pick_r2_1811', '1');
  }
  // 19/11/2026: o primeiro nome da Taraba Wallberg não vinha no quadro; na lista de jogadoras do torneio é Nellie.
  // Corrige a opção do desafio e as respostas que já a tenham escolhido. Uma só vez.
  if (seed && !getSetting(sql, 'pick_taraba_1911')) {
    const de = 'N. Taraba Wallberg'; const para = 'Nellie Taraba Wallberg';
    let o = [];
    try { o = JSON.parse(getSetting(sql, 'pick_options') || '[]'); } catch { o = []; }
    if (Array.isArray(o) && o.includes(de)) setSetting(sql, 'pick_options', JSON.stringify(o.map((x) => (x === de ? para : x))));
    sql.run('UPDATE team_picks SET player = ? WHERE player = ?', para, de);
    sql.run('UPDATE org_picks SET player = ? WHERE player = ?', para, de);
    if (getSetting(sql, 'pick_winner') === de) setSetting(sql, 'pick_winner', para);
    setSetting(sql, 'pick_taraba_1911', '1');
  }
  // Palpite: lista de jogadoras (a organização escreve-a no painel), aberto ou fechado, e a vencedora quando se souber
  function pickCfg() {
    let o = [];
    try { o = JSON.parse(getSetting(sql, 'pick_options') || '[]'); } catch { o = []; }
    // orgName: nome com que fica a resposta de quem está no painel (no MLO, o diretor do torneio)
    return { options: Array.isArray(o) ? o : [], open: getSetting(sql, 'pick_open') === '1', winner: getSetting(sql, 'pick_winner') || '', orgName: getSetting(sql, 'pick_org_name') || (cfg().legacy ? 'Luís Jasmins' : 'Organização') };
  }
  const picksAll = () => sql.all('SELECT k.id, k.person_id AS personId, k.player, k.created_at AS at, p.name FROM team_picks k JOIN team_people p ON p.id = k.person_id WHERE k.cancelled_at IS NULL ORDER BY k.created_at, k.id');
  const orgPicksAll = () => sql.all('SELECT id, name, player, created_at AS at FROM org_picks WHERE cancelled_at IS NULL ORDER BY created_at, id');
  // O que a equipa vê do palpite: o seu, quantos já votaram e, depois de fechar, quantos votos teve cada jogadora
  // (contam os palpites da equipa e os da organização)
  function pickPublic(b, me) {
    const c = b.pick;
    if (!c.options.length && !c.winner) return null;
    const mine = me ? b.picks.find((x) => x.personId === me.id) : null;
    const all = [...b.picks, ...b.orgPicks];
    const tally = {};
    if (!c.open || c.winner) for (const x of all) tally[x.player] = (tally[x.player] || 0) + 1;
    return {
      options: c.options, open: c.open && !c.winner, winner: c.winner, n: all.length,
      mine: mine ? { player: mine.player, at: mine.at } : null,
      tally,
      right: c.winner ? all.filter((x) => x.player === c.winner).map((x) => x.name) : [],
    };
  }

  // O que a equipa vê: nomes, funções e turnos. Sem telemóveis e sem caixa.
  function shuttleFor(me) {
    if (!me || !shuttle) return {};
    const p = sql.get('SELECT area, shuttle FROM team_people WHERE id = ?', me.id);
    if (!p || (p.area !== 'driver' && !p.shuttle)) return {};
    // shuttle = 2: mesmo acesso da driver (vê tudo e aceita ou recusa pedidos), mantendo a sua função habitual
    return { shuttle: shuttle.view(p.area === 'driver' || p.shuttle === 2) };
  }
  // A equipa atualiza o ecrã de minuto a minuto em dezenas de telemóveis. Enquanto ninguém muda nada, as listas
  // (pessoas, turnos, entradas, caixa) são lidas uma vez e reaproveitadas, em vez de relidas a cada pedido:
  // o plano gratuito da Cloudflare tem um limite diário de leituras da base de dados.
  let guardado = { v: -1, base: null };
  function baseEquipa() {
    const v = versao ? versao() : NaN;
    if (guardado.v === v && guardado.base) return guardado.base;
    const base = {
      grid: grid(),
      people: sql.all('SELECT id, name, area, volunteer FROM team_people WHERE active = 1 ORDER BY name COLLATE NOCASE'),
      avail: availAll(),
      entries: entriesAll(),
      shifts: shiftsAll(),
      cash: cashAll(), // toda a equipa vê o histórico da caixa
      pick: pickCfg(),
      picks: picksAll(),
      orgPicks: orgPicksAll(),
    };
    guardado = { v, base };
    return base;
  }
  function publicView(me = null) {
    const b = baseEquipa();
    return {
      me,
      areas: areasNow(), courtAreas: TEAM_COURT_AREAS, courts: courtsNow(), grid: b.grid, days: teamDays(), now: nowMadeira(),
      people: b.people,
      avail: b.avail,
      entries: b.entries,
      shifts: b.shifts,
      // caixa, desafio e shuttle só aparecem se o torneio os tiver e o diretor de prova os mostrar à equipa
      cash: shown('caixa', 'e') ? b.cash : [],
      pick: shown('desafio', 'e') ? pickPublic(b, me) : null,
      mods: { cash: shown('caixa', 'e'), pick: shown('desafio', 'e'), shuttle: shown('shuttle', 'e'), campos: shown('campos', 'e') },
      // avisos que o diretor de prova escreve para a equipa (vermelho, azul, amarelo)
      notices: notices ? notices() : null,
      // Shuttle (só leitura): para a driver e para quem a organização escolher
      ...(shown('shuttle', 'e') ? shuttleFor(me) : {}),
    };
  }

  function staffView() {
    return {
      team: true, areas: areasNow(), peopleAreas: PEOPLE_AREAS, courtAreas: TEAM_COURT_AREAS, courts: courtsNow(), grid: grid(), days: teamDays(), now: nowMadeira(), code: getSetting(sql, 'team_code'),
      people: sql.all('SELECT id, name, area, phone, active, code, volunteer, shuttle, only_day AS onlyDay FROM team_people ORDER BY name COLLATE NOCASE'),
      avail: availAll(),
      entries: entriesAll(),
      shifts: shiftsAll(),
      cash: cashAll(),
      pick: { ...pickCfg(), picks: picksAll(), orgPicks: orgPicksAll() },
    };
  }

  function readShift(b, cur = {}) {
    const day = b.day ?? cur.day;
    const area = b.area ?? cur.area;
    const start = b.start != null ? Number(b.start) : cur.start;
    const end = b.end != null ? Number(b.end) : cur.end;
    const personId = b.personId != null ? Number(b.personId) : cur.person_id;
    if (!validDay(day)) throw new Refusal('day_invalid');
    if (!TEAM_AREAS.includes(area)) throw new Refusal('team_area_invalid');
    if (!validMin(start) || !validMin(end) || end <= start) throw new Refusal('team_time_invalid');
    person(personId);
    // Campo: obrigatório para juízes de linha e apanha-bolas; nas outras áreas não se usa
    let court = null;
    if (TEAM_COURT_AREAS.includes(area)) {
      // campo 0 = coluna «Descanso» dessa área (quem está fora de campo nessa hora)
      const v = b.court != null ? b.court : cur.court;
      court = v == null || v === '' ? NaN : Number(v);
      if (court !== 0 && !courtsNow().includes(court)) throw new Refusal('team_court_required');
    }
    const note = b.note != null ? clean(b.note, 120) : (cur.note || '');
    return { day, area, start, end, personId, court, note };
  }

  // Leitura para a equipa: GET /api/team com o cabeçalho X-Team-Code
  function publicApi(request, m, p, ip) {
    // Caixa: a pessoa (com o seu código individual) regista o valor ao entrar ou ao sair do welcome desk
    if (m === 'POST' && p === '/api/team/cash') {
      return (async () => {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const c = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
        const who = c ? sql.get('SELECT id, name FROM team_people WHERE code = ? AND active = 1', c) : null;
        if (!who) { falhou(ip, c); return refuse(401, 'bad_code'); }
        const b = await readJson(request);
        const now = nowMadeira();
        addCash({ day: now.day, time: now.min, personId: who.id, kind: b.kind, totalCents: Number(b.totalCents), note: b.note, byRole: 'team' });
        return json(201, publicView({ id: who.id, name: who.name }));
      })();
    }
    // Palpite: a pessoa (com o seu código individual) escolhe a vencedora uma só vez; depois não pode trocar
    if (m === 'POST' && p === '/api/team/pick') {
      return (async () => {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const c = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
        const who = c ? sql.get('SELECT id, name FROM team_people WHERE code = ? AND active = 1', c) : null;
        if (!who) { falhou(ip, c); return refuse(401, 'bad_code'); }
        const b = await readJson(request);
        const cfg = pickCfg();
        if (!cfg.open || cfg.winner) return refuse(409, 'pick_closed');
        const player = String(b.player || '').trim();
        if (!cfg.options.includes(player)) return refuse(409, 'pick_invalid');
        if (sql.get('SELECT id FROM team_picks WHERE person_id = ? AND cancelled_at IS NULL', who.id)) return refuse(409, 'pick_done');
        sql.run('INSERT INTO team_picks(person_id, player, created_at) VALUES (?, ?, ?)', who.id, player, isoNow());
        log(sql, `equipa:${who.id}`, 'palpite', { player });
        return json(201, publicView({ id: who.id, name: who.name }));
      })();
    }
    // A driver (com o seu código individual) põe e tira pessoas das viagens: jogadores/as (com ou sem +1 treinador),
    // treinadores da lista, pessoas da equipa ou um nome escrito à mão (pedido do Luís a 20/11/2026)
    const pm = p.match(/^\/api\/team\/shuttle\/(bookings|others)(?:\/(\d+))?$/);
    if (pm && ((m === 'POST' && !pm[2]) || (m === 'DELETE' && pm[2]))) {
      return (async () => {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const c = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
        const who = c ? sql.get('SELECT id, name, area, shuttle FROM team_people WHERE code = ? AND active = 1', c) : null;
        if (!who) { falhou(ip, c); return refuse(401, 'bad_code'); }
        if ((who.area !== 'driver' && who.shuttle !== 2) || !shuttle) return refuse(403, 'not_allowed');
        const actor = `equipa:${who.id}`;
        if (m === 'POST') {
          const b = await readJson(request);
          if (pm[1] === 'bookings') shuttle.seat(b, who.id);
          else shuttle.other(b, actor);
          return json(201, publicView({ id: who.id, name: who.name }));
        }
        if (pm[1] === 'bookings') shuttle.removeSeat(Number(pm[2]), actor);
        else shuttle.removeOther(Number(pm[2]), actor);
        return json(200, publicView({ id: who.id, name: who.name }));
      })();
    }
    // A driver (com o seu código individual) cria viagens novas, como o diretor (pedido do Luís a 22/11/2026)
    if (m === 'POST' && p === '/api/team/shuttle/trips') {
      return (async () => {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const c = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
        const who = c ? sql.get('SELECT id, name, area, shuttle FROM team_people WHERE code = ? AND active = 1', c) : null;
        if (!who) { falhou(ip, c); return refuse(401, 'bad_code'); }
        if ((who.area !== 'driver' && who.shuttle !== 2) || !shuttle) return refuse(403, 'not_allowed');
        shuttle.addTrip(await readJson(request), `equipa:${who.id}`);
        return json(201, publicView({ id: who.id, name: who.name }));
      })();
    }
    // Pedidos de viagem extra do shuttle: a driver (com o seu código individual) aceita ou recusa
    const dm = m === 'POST' ? p.match(/^\/api\/team\/shuttle\/requests\/(\d+)\/(accept|decline)$/) : null;
    if (dm) {
      return (async () => {
        if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
        const c = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
        const who = c ? sql.get('SELECT id, name, area, shuttle FROM team_people WHERE code = ? AND active = 1', c) : null;
        if (!who) { falhou(ip, c); return refuse(401, 'bad_code'); }
        if ((who.area !== 'driver' && who.shuttle !== 2) || !shuttle) return refuse(403, 'not_allowed');
        const b = await readJson(request);
        // a driver aceita à hora pedida ou adia 5 ou 10 minutos: a viagem fica logo nessa hora
        shuttle.decide(Number(dm[1]), dm[2], { reply: b.reply, ...(b.delay != null ? { delay: b.delay } : {}) }, `equipa:${who.id}`);
        return json(200, publicView({ id: who.id, name: who.name }));
      })();
    }
    if (m !== 'GET' || p !== '/api/team') return null;
    if (bloqueado(ip)) return refuse(429, 'too_many_attempts');
    const code = String(request.headers.get('x-team-code') || '').trim().toUpperCase();
    if (!code) return refuse(401, 'bad_code');
    if (sameText(code, String(getSetting(sql, 'team_code')).toUpperCase())) return json(200, publicView());
    // Código individual: a pessoa vê o horário e o seu dia
    const me = sql.get('SELECT id, name FROM team_people WHERE code = ? AND active = 1', code);
    if (!me) { falhou(ip, code); return refuse(401, 'bad_code'); }
    return json(200, publicView({ id: me.id, name: me.name }));
  }

  // Escrita: só o staff (o núcleo confirma a sessão antes de chamar)
  async function staffApi(request, m, p) {
    if (!p.startsWith('/api/staff/team')) return null;
    let mm;
    if (m === 'GET' && p === '/api/staff/team') return json(200, staffView());

    if (m === 'POST' && p === '/api/staff/team/people') {
      const b = await readJson(request);
      const list = (Array.isArray(b.people) ? b.people : []).map((x) => ({
        name: clean(x && x.name, 80), area: PEOPLE_AREAS.includes(x && x.area) ? x.area : null, phone: clean(x && x.phone, 24),
        volunteer: x && x.volunteer ? 1 : 0, avail: x && x.avail,
        onlyDay: x && teamDays().includes(x.onlyDay) ? x.onlyDay : null,
      })).filter((x) => x.name);
      if (!list.length) return refuse(400, 'names_required');
      if (list.some((x) => !x.area)) return refuse(400, 'team_area_invalid');
      const have = new Set(sql.all('SELECT name FROM team_people').map((x) => x.name.toLowerCase()));
      let n = 0;
      sql.tx(() => {
        for (const x of list) {
          if (have.has(x.name.toLowerCase())) continue;
          have.add(x.name.toLowerCase());
          sql.run('INSERT INTO team_people(name, area, phone, active, code, volunteer, only_day, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)', x.name, x.area, x.phone || null, personCode(), x.volunteer, x.onlyDay, isoNow());
          // quem vem só um dia fica disponível esse dia inteiro (sem avisos de «fora da disponibilidade»)
          const av = x.onlyDay ? { [x.onlyDay]: 'dia' } : x.avail;
          if (av) saveAvail(sql.get('SELECT id FROM team_people WHERE name = ?', x.name).id, av);
          n += 1;
        }
      });
      log(sql, 'staff', 'equipa_pessoas', { n });
      return json(201, { ...staffView(), added: n, skipped: list.length - n });
    }
    if (m === 'PATCH' && (mm = p.match(/^\/api\/staff\/team\/people\/(\d+)$/))) {
      const cur = person(mm[1], { activeOnly: false });
      const b = await readJson(request);
      const name = b.name != null ? clean(b.name, 80) : cur.name;
      if (!name) return refuse(400, 'names_required');
      const area = b.area != null ? b.area : cur.area;
      if (!PEOPLE_AREAS.includes(area)) return refuse(400, 'team_area_invalid');
      const phone = b.phone != null ? clean(b.phone, 24) : cur.phone;
      const active = b.active != null ? (b.active ? 1 : 0) : cur.active;
      const code = b.newCode ? personCode() : cur.code;
      const volunteer = b.volunteer != null ? (b.volunteer ? 1 : 0) : cur.volunteer;
      const seesShuttle = b.shuttle != null ? (b.shuttle ? (cur.shuttle === 2 ? 2 : 1) : 0) : cur.shuttle;
      sql.tx(() => {
        sql.run('UPDATE team_people SET name = ?, area = ?, phone = ?, active = ?, code = ?, volunteer = ?, shuttle = ? WHERE id = ?', name, area, phone || null, active, code, volunteer, seesShuttle, cur.id);
        if (b.avail) saveAvail(cur.id, b.avail);
      });
      log(sql, 'staff', 'equipa_pessoa_alterada', { id: cur.id, active });
      return json(200, staffView());
    }

    if (m === 'POST' && p === '/api/staff/team/shifts') {
      const s = readShift(await readJson(request));
      checkRoom(s);
      sql.run('INSERT INTO team_shifts(day, area, person_id, start, end, court, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', s.day, s.area, s.personId, s.start, s.end, s.court, s.note || null, isoNow());
      log(sql, 'staff', 'equipa_turno', s);
      return json(201, staffView());
    }
    if (m === 'POST' && p === '/api/staff/team/shifts/copy') {
      const b = await readJson(request);
      if (!validDay(b.from) || !validDay(b.to) || b.from === b.to) return refuse(400, 'day_invalid');
      const src = sql.all('SELECT * FROM team_shifts WHERE day = ? AND cancelled_at IS NULL', b.from);
      if (!src.length) return refuse(409, 'team_nothing_to_copy');
      sql.tx(() => {
        sql.run('UPDATE team_shifts SET cancelled_at = ? WHERE day = ? AND cancelled_at IS NULL', isoNow(), b.to);
        sql.run('DELETE FROM team_entry WHERE day = ?', b.to);
        sql.run('INSERT INTO team_entry(person_id, day, time) SELECT person_id, ?, time FROM team_entry WHERE day = ?', b.to, b.from);
        for (const x of src) sql.run('INSERT INTO team_shifts(day, area, person_id, start, end, court, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', b.to, x.area, x.person_id, x.start, x.end, x.court, x.note, isoNow());
      });
      log(sql, 'staff', 'equipa_turnos_copiados', { from: b.from, to: b.to, n: src.length });
      return json(201, { ...staffView(), copied: src.length });
    }
    // Trocar duas pessoas de lugar: cada uma fica com a hora e o campo da outra
    if (m === 'POST' && p === '/api/staff/team/shifts/swap') {
      const b = await readJson(request);
      const x = sql.get('SELECT * FROM team_shifts WHERE id = ? AND cancelled_at IS NULL', Number(b.a));
      const y = sql.get('SELECT * FROM team_shifts WHERE id = ? AND cancelled_at IS NULL', Number(b.b));
      if (!x || !y || x.id === y.id) return refuse(404, 'not_found');
      sql.tx(() => {
        sql.run('UPDATE team_shifts SET person_id = ? WHERE id = ?', y.person_id, x.id);
        sql.run('UPDATE team_shifts SET person_id = ? WHERE id = ?', x.person_id, y.id);
      });
      log(sql, 'staff', 'equipa_troca', { a: x.id, b: y.id });
      return json(200, staffView());
    }
    if ((m === 'PATCH' || m === 'DELETE') && (mm = p.match(/^\/api\/staff\/team\/shifts\/(\d+)$/))) {
      const cur = sql.get('SELECT * FROM team_shifts WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      if (m === 'DELETE') {
        sql.run('UPDATE team_shifts SET cancelled_at = ? WHERE id = ?', isoNow(), cur.id);
        log(sql, 'staff', 'equipa_turno_anulado', { id: cur.id });
        return json(200, staffView());
      }
      const s = readShift(await readJson(request), cur);
      checkRoom(s, cur.id);
      sql.run('UPDATE team_shifts SET day = ?, area = ?, person_id = ?, start = ?, end = ?, court = ?, note = ? WHERE id = ?', s.day, s.area, s.personId, s.start, s.end, s.court, s.note || null, cur.id);
      log(sql, 'staff', 'equipa_turno_alterado', { id: cur.id });
      return json(200, staffView());
    }

    if (m === 'POST' && p === '/api/staff/team/cash') {
      const b = await readJson(request);
      addCash({ day: b.day, time: Number(b.time), personId: b.personId, kind: b.kind, totalCents: Number(b.totalCents), note: b.note, byRole: 'staff' });
      return json(201, staffView());
    }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/staff\/team\/cash\/(\d+)$/))) {
      const cur = sql.get('SELECT * FROM team_cash WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      sql.run('UPDATE team_cash SET cancelled_at = ? WHERE id = ?', isoNow(), cur.id);
      log(sql, 'staff', 'equipa_caixa_anulada', { id: cur.id });
      return json(200, staffView());
    }

    // Hora de entrada: { day, time (minutos) ou null para tirar, personIds: [...] }
    if (m === 'POST' && p === '/api/staff/team/entry') {
      const b = await readJson(request);
      if (!validDay(b.day)) return refuse(400, 'day_invalid');
      const time = b.time == null || b.time === '' ? null : Number(b.time);
      if (time != null && (!Number.isInteger(time) || time < 0 || time >= 24 * 60)) return refuse(400, 'team_time_invalid');
      const ids = (Array.isArray(b.personIds) ? b.personIds : []).map(Number);
      if (!ids.length) return refuse(400, 'team_person_not_found');
      sql.tx(() => {
        for (const id of ids) {
          person(id);
          sql.run('DELETE FROM team_entry WHERE person_id = ? AND day = ?', id, b.day);
          if (time != null) sql.run('INSERT INTO team_entry(person_id, day, time) VALUES (?, ?, ?)', id, b.day, time);
        }
      });
      log(sql, 'staff', 'equipa_entrada', { day: b.day, time, n: ids.length });
      return json(200, staffView());
    }

    if (m === 'POST' && p === '/api/staff/team/grid') {
      const b = await readJson(request);
      if (!GRID_KEYS.includes(b.area)) return refuse(400, 'team_area_invalid');
      const from = Number(b.from);
      const to = Number(b.to);
      const seats = b.seats == null ? grid()[b.area].seats : Number(b.seats);
      // Na grelha das horas de entrada, o início e o fim podem ser ao quarto de hora (08:45, 09:15); nas outras, à hora certa
      const q = b.area === 'entry' ? 15 : 60;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from % q || to % q || from < 0 || to > 24 * 60 || to <= from) return refuse(400, 'team_time_invalid');
      if (!Number.isInteger(seats) || seats < 1 || seats > 12) return refuse(400, 'team_seats_invalid');
      let courts = [];
      if (TEAM_COURT_AREAS.includes(b.area)) {
        courts = courtsNow().filter((c) => Array.isArray(b.courts) && b.courts.map(Number).includes(c));
        if (!courts.length) return refuse(400, 'team_court_required');
      }
      const g = grid();
      const step = b.step == null ? g[b.area].step : Number(b.step);
      if (![30, 45, 60, 90, 120].includes(step)) return refuse(400, 'team_time_invalid');
      // Horário próprio de um campo (início e duração dos turnos), só quando é diferente do geral
      const per = {};
      for (const c of courts) {
        const x = b.per && b.per[c];
        if (!x) continue;
        const n = {};
        if (x.from != null && Number(x.from) !== from) {
          const f = Number(x.from);
          if (!Number.isInteger(f) || f % 15 || f < 0 || f >= to) return refuse(400, 'team_time_invalid');
          n.from = f;
        }
        if (x.step != null && Number(x.step) !== step) {
          if (![30, 45, 60, 90, 120].includes(Number(x.step))) return refuse(400, 'team_time_invalid');
          n.step = Number(x.step);
        }
        if (Object.keys(n).length) per[c] = n;
      }
      // Horas de entrada a mais, fora do ritmo normal da grelha (por exemplo 08:45 numa grelha de 30 em 30 min)
      let extra = b.area === 'entry' ? (Array.isArray(b.extra) ? b.extra : g.entry.extra || []).map(Number) : [];
      if (extra.some((x) => !validMin(x) || x >= 24 * 60) || extra.length > 40) return refuse(400, 'team_time_invalid');
      extra = [...new Set(extra)].sort((x, y) => x - y);
      g[b.area] = { from, to, courts, seats, step, ...(Object.keys(per).length ? { per } : {}), ...(extra.length ? { extra } : {}) };
      setSetting(sql, 'team_grid', JSON.stringify(g));
      log(sql, 'staff', 'equipa_grelha', { area: b.area, from, to, courts, seats, step, per });
      return json(200, staffView());
    }

    // Palpite: lista de jogadoras (uma por linha), abrir/fechar e vencedora
    if (m === 'POST' && p === '/api/staff/team/pick') {
      const b = await readJson(request);
      if (b.options != null) {
        const list = (Array.isArray(b.options) ? b.options : String(b.options).split('\n')).map((x) => clean(x, 80)).filter(Boolean);
        setSetting(sql, 'pick_options', JSON.stringify([...new Set(list)].slice(0, 200)));
      }
      if (b.open != null) setSetting(sql, 'pick_open', b.open ? '1' : '0');
      if (b.winner != null) {
        const w = clean(b.winner, 80);
        if (w && !pickCfg().options.includes(w)) return refuse(409, 'pick_invalid');
        setSetting(sql, 'pick_winner', w);
      }
      const cfg = pickCfg();
      log(sql, 'staff', 'equipa_palpite', { n: cfg.options.length, open: cfg.open, winner: cfg.winner });
      return json(200, staffView());
    }
    // Palpite de quem está no painel (organização): com o nome, uma vez por nome, sem trocar. Pode responder mesmo com os
    // palpites da equipa fechados, até haver vencedora.
    if (m === 'POST' && p === '/api/staff/team/pick/org') {
      const b = await readJson(request);
      const cfg = pickCfg();
      const name = clean(b.name, 60) || cfg.orgName;
      if (cfg.winner) return refuse(409, 'pick_closed');
      const player = String(b.player || '').trim();
      if (!cfg.options.includes(player)) return refuse(409, 'pick_invalid');
      if (sql.get('SELECT id FROM org_picks WHERE lower(name) = lower(?) AND cancelled_at IS NULL', name)) return refuse(409, 'pick_done');
      sql.run('INSERT INTO org_picks(name, player, created_at) VALUES (?, ?, ?)', name, player, isoNow());
      log(sql, 'staff', 'palpite_organizacao', { name, player });
      return json(201, staffView());
    }
    if (m === 'DELETE' && (mm = p.match(/^\/api\/staff\/team\/pick\/org\/(\d+)$/))) {
      const cur = sql.get('SELECT id, name, player FROM org_picks WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      sql.run('UPDATE org_picks SET cancelled_at = ? WHERE id = ?', isoNow(), cur.id);
      log(sql, 'staff', 'palpite_organizacao_anulado', { id: cur.id, name: cur.name, player: cur.player });
      return json(200, staffView());
    }
    // Anular um palpite (por exemplo, alguém votou com o código de outra pessoa): a pessoa pode voltar a escolher
    if (m === 'DELETE' && (mm = p.match(/^\/api\/staff\/team\/pick\/(\d+)$/))) {
      const cur = sql.get('SELECT id, person_id, player FROM team_picks WHERE id = ? AND cancelled_at IS NULL', Number(mm[1]));
      if (!cur) return refuse(404, 'not_found');
      sql.run('UPDATE team_picks SET cancelled_at = ? WHERE id = ?', isoNow(), cur.id);
      log(sql, 'staff', 'equipa_palpite_anulado', { id: cur.id, personId: cur.person_id, player: cur.player });
      return json(200, staffView());
    }

    if (m === 'POST' && p === '/api/staff/team/code') {
      setSetting(sql, 'team_code', randomCode());
      log(sql, 'staff', 'equipa_codigo_novo');
      return json(200, staffView());
    }
    return refuse(404, 'not_found');
  }

  // Pessoa ativa com este código individual (para outras partes da app, como as opiniões)
  const byCode = (code) => sql.get('SELECT id, name FROM team_people WHERE code = ? AND active = 1', String(code).toUpperCase()) || null;
  // código geral da equipa ou código individual de uma pessoa ativa
  const canSee = (code) => !!code && (sameText(String(code).toUpperCase(), String(getSetting(sql, 'team_code')).toUpperCase()) || !!byCode(code));
  return { publicApi, staffApi, byCode, canSee };
}
