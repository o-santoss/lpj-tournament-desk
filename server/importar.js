// Importar uma prova para um torneio da LPJ Tournament Desk (pedido do Luís a 9/12/2026: «põe a prova do MLO no
// LPJ Tournament Desk»). Recebe o ficheiro que tools/exportar-mlo.js tira do painel do staff do MLO (o que o painel
// mostra: jogadoras e códigos, campos e reservas, shuttle, avisos, fotografias, equipa, caixa, desafio, opiniões e
// contas) e escreve-o nas tabelas do torneio novo, com os mesmos números (ids) e os mesmos códigos.
// Só entra num torneio vazio (sem jogadoras, reservas, equipa nem faturas): nunca escreve por cima de nada.
// As fotografias e PDFs das faturas vêm depois, uma a uma (importFile), porque cada uma pode ter quase 2 MB.
import { getSetting, setSetting, log } from './db.js';
import { isoNow } from './time.js';

export const EXPORT_TIPO = 'lpj-tdesk-export';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const int = (v) => (Number.isInteger(v) ? v : null);
const str = (v, n = 2000) => (v == null ? null : String(v).slice(0, n));
const bool = (v) => (v ? 1 : 0);

// Verificação rápida do ficheiro (também serve para o gestor mostrar o resumo antes de importar)
export function checkExport(d) {
  if (!d || d.tipo !== EXPORT_TIPO || d.versao !== 1) return 'import_bad_file';
  if (!d.config || !Array.isArray(d.config.days) || !d.config.days.every((x) => DAY.test(x))) return 'import_bad_file';
  if (!d.overview || !Array.isArray(d.overview.players) || !d.days || !d.shuttle || !d.team) return 'import_bad_file';
  return null;
}

export function importExport(sql, d) {
  const bad = checkExport(d);
  if (bad) return { error: bad };
  const n = (q) => sql.get(q).n;
  if (n('SELECT COUNT(*) AS n FROM players') || n('SELECT COUNT(*) AS n FROM bookings') || n('SELECT COUNT(*) AS n FROM team_people') || n('SELECT COUNT(*) AS n FROM acc_items')) {
    return { error: 'import_not_empty' };
  }
  const now = isoNow();
  const c = { players: 0, days: 0, slots: 0, bookings: 0, trips: 0, seats: 0, others: 0, requests: 0, team: 0, shifts: 0, cash: 0, avail: 0, entries: 0, picks: 0, feedback: 0, invoices: 0 };
  sql.tx(() => {
    // ----- Jogadoras (com o mesmo código: entram na Desk como entravam no MLO) -----
    const byName = new Map();
    for (const p of d.overview.players) {
      if (!int(p.id) || !p.name || !p.code) continue;
      sql.run('INSERT INTO players(id, name, code, active, created_at, invited_at, first_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        p.id, str(p.name, 120), String(p.code).toUpperCase(), bool(p.active), now, str(p.invitedAt, 40), str(p.firstLogin, 40));
      if (!byName.has(p.name)) byName.set(p.name, p.id);
      c.players += 1;
    }
    const pid = (x) => (x && int(x.id) && sql.get('SELECT id FROM players WHERE id = ?', x.id) ? x.id : null);

    // ----- Campos de treino: estado e minutos de cada dia, horários, durações fixas e reservas -----
    const hourOnly = {};
    for (const [day, v] of Object.entries(d.days || {})) {
      if (!DAY.test(day) || !v) continue;
      sql.run('INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, ?, ?)', day, 'draft', now);
      sql.run('UPDATE days SET status = ?, max_minutes = ?, updated_at = ? WHERE day = ?', v.status === 'published' ? 'published' : 'draft', [30, 60, 90, 120].includes(v.maxMinutes) ? v.maxMinutes : 60, now, day);
      c.days += 1;
      for (const s of v.slots || []) {
        if (!int(s.court) || !int(s.start) || !['open', 'first', 'match', 'closed'].includes(s.type)) continue;
        sql.run('INSERT OR IGNORE INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)', day, s.court, s.start, s.type);
        c.slots += 1;
      }
      if (v.fixed && Object.keys(v.fixed).length) hourOnly[day] = { rules: v.fixed };
      for (const b of v.bookings || []) {
        const p1 = pid(b.p1);
        if (!int(b.id) || !p1 || !['pair', 'warmup'].includes(b.kind)) continue;
        const byStaff = !b.by || b.by.role === 'staff';
        sql.run(`INSERT INTO bookings(id, grp, day, court, start, kind, p1, p2, coach, by_role, by_player, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          b.id, str(b.grp, 80) || `imp-${b.id}`, day, b.court, b.start, b.kind, p1, pid(b.p2), str(b.coach, 120),
          byStaff ? 'staff' : 'player', byStaff ? null : (byName.get(b.by.name) || p1), str(b.createdAt, 40) || now);
        c.bookings += 1;
      }
    }
    if (Object.keys(hourOnly).length) setSetting(sql, 'hour_only', JSON.stringify(hourOnly));

    // ----- Shuttle: dias online, viagens, lugares, outras pessoas, convidados e pedidos -----
    const sh = d.shuttle;
    for (const x of sh.shuttleDays || []) {
      if (!DAY.test(x.day || '')) continue;
      sql.run('INSERT OR IGNORE INTO shuttle_days(day, status, updated_at) VALUES (?, ?, ?)', x.day, 'draft', now);
      sql.run('UPDATE shuttle_days SET status = ?, updated_at = ? WHERE day = ?', x.status === 'published' ? 'published' : 'draft', now, x.day);
    }
    const team = d.team;
    const driverId = ((team.people || []).find((x) => x.area === 'driver') || {}).id || null;
    for (const t of sh.trips || []) {
      if (!int(t.id) || !DAY.test(t.day || '') || !int(t.time)) continue;
      const pass = Array.isArray(t.passengers) ? t.passengers : [];
      const guests = pass.filter((x) => x.guest).map((x) => x.player && x.player.name).filter(Boolean);
      sql.run('INSERT INTO shuttle(id, day, time, origin, dest, note, created_at, seats, guests) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        t.id, t.day, t.time, str(t.origin, 80), str(t.dest, 80), str(t.note, 300), now, int(t.seats) || 4, guests.length ? JSON.stringify(guests) : null);
      c.trips += 1;
      for (const x of pass) {
        if (x.guest) continue;
        if (x.other != null) {
          sql.run('INSERT INTO shuttle_others(id, trip_id, kind, ref_id, name, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            x.other, t.id, ['coach', 'team', 'name'].includes(x.kind) ? x.kind : 'name', int(x.ref), str(x.player && x.player.name, 120) || '?',
            x.by === 'driver' && driverId ? `equipa:${driverId}` : 'staff', now);
          c.others += 1;
          continue;
        }
        const p = pid(x.player);
        if (!int(x.id) || !p) continue;
        sql.run('INSERT INTO shuttle_bookings(id, trip_id, player_id, plus, by_role, created_at, by_team) VALUES (?, ?, ?, ?, ?, ?, ?)',
          x.id, t.id, p, bool(x.plus), x.by === 'player' ? 'player' : 'staff', now, x.by === 'driver' ? driverId : null);
        c.seats += 1;
      }
    }
    for (const r of sh.requests || []) {
      const p = pid(r.player);
      if (!int(r.id) || !p || !DAY.test(r.day || '') || !int(r.time)) continue;
      const st = ['pending', 'accepted', 'declined', 'cancelled'].includes(r.status) ? r.status : 'pending';
      sql.run(`INSERT INTO shuttle_requests(id, player_id, day, time, origin, dest, plus, note, status, reply, trip_id, created_at, decided_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.id, p, r.day, r.time, str(r.origin, 80), str(r.dest, 80), bool(r.plus), str(r.note, 300) || null, st, str(r.reply, 300) || null,
        int(r.tripId), str(r.createdAt, 40) || now, st === 'pending' ? null : now);
      c.requests += 1;
    }
    if (sh.info) for (const k of ['driver', 'phone', 'note']) setSetting(sql, `shuttle_${k}`, str(sh.info[k], 300) || '');

    // ----- Avisos e fotografias -----
    const nt = d.notices || {};
    for (const [kind, key] of [['yellow', 'player_notice'], ['red', 'player_notice_red'], ['blue', 'player_notice_blue']]) {
      const v = nt[kind];
      if (v && (v.pt || v.en)) setSetting(sql, key, JSON.stringify({ pt: str(v.pt, 600) || '', en: str(v.en, 600) || '' }));
    }
    if (d.photos && Array.isArray(d.photos.albums)) setSetting(sql, 'photos', JSON.stringify(d.photos.albums));

    // ----- Equipa: pessoas (com o mesmo código), turnos, caixa, disponibilidade, entradas e desafio -----
    if (team.code) setSetting(sql, 'team_code', String(team.code).toUpperCase());
    if (team.grid && typeof team.grid === 'object') setSetting(sql, 'team_grid', JSON.stringify(team.grid));
    for (const p of team.people || []) {
      if (!int(p.id) || !p.name) continue;
      sql.run('INSERT INTO team_people(id, name, area, phone, active, created_at, code, volunteer, only_day, shuttle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        p.id, str(p.name, 120), str(p.area, 20) || 'welcome', str(p.phone, 40), bool(p.active), now, p.code ? String(p.code).toUpperCase() : null,
        bool(p.volunteer), DAY.test(p.onlyDay || '') ? p.onlyDay : null, int(p.shuttle) || 0);
      c.team += 1;
    }
    const tp = (id) => (int(id) && sql.get('SELECT id FROM team_people WHERE id = ?', id) ? id : null);
    for (const s of team.shifts || []) {
      if (!int(s.id) || !tp(s.personId) || !DAY.test(s.day || '')) continue;
      sql.run('INSERT INTO team_shifts(id, day, area, person_id, start, end, court, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        s.id, s.day, str(s.area, 20), s.personId, s.start, s.end, int(s.court), str(s.note, 120) || '', now);
      c.shifts += 1;
    }
    for (const x of team.cash || []) {
      if (!int(x.id) || !tp(x.personId) || !DAY.test(x.day || '')) continue;
      sql.run(`INSERT INTO team_cash(id, day, time, out_id, in_id, total_cents, counts, note, confirmed, created_at, kind, by_role)
               VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, 0, ?, ?, ?)`,
        x.id, x.day, x.time, x.personId, int(x.totalCents) || 0, str(x.note, 200), str(x.at, 40) || now, x.kind === 'in' ? 'in' : 'out', str(x.byRole, 20) || 'staff');
      c.cash += 1;
    }
    for (const x of team.avail || []) {
      if (!tp(x.personId) || !DAY.test(x.day || '')) continue;
      sql.run('INSERT INTO team_avail(person_id, day, start, end) VALUES (?, ?, ?, ?)', x.personId, x.day, x.start, x.end);
      c.avail += 1;
    }
    for (const x of team.entries || []) {
      if (!tp(x.personId) || !DAY.test(x.day || '')) continue;
      sql.run('INSERT OR REPLACE INTO team_entry(person_id, day, time) VALUES (?, ?, ?)', x.personId, x.day, x.time);
      c.entries += 1;
    }
    const pk = team.pick || {};
    if (Array.isArray(pk.options)) setSetting(sql, 'pick_options', JSON.stringify(pk.options));
    setSetting(sql, 'pick_open', pk.open ? '1' : '0');
    if (pk.winner) setSetting(sql, 'pick_winner', str(pk.winner, 120));
    if (pk.orgName) setSetting(sql, 'pick_org_name', str(pk.orgName, 120));
    for (const x of pk.picks || []) {
      if (!int(x.id) || !tp(x.personId)) continue;
      sql.run('INSERT INTO team_picks(id, person_id, player, created_at) VALUES (?, ?, ?, ?)', x.id, x.personId, str(x.player, 120), str(x.at, 40) || now);
      c.picks += 1;
    }
    for (const x of pk.orgPicks || []) {
      if (!int(x.id) || !x.name) continue;
      sql.run('INSERT INTO org_picks(id, name, player, created_at) VALUES (?, ?, ?, ?)', x.id, str(x.name, 120), str(x.player, 120), str(x.at, 40) || now);
      c.picks += 1;
    }

    // ----- Opiniões -----
    if (d.feedback) {
      setSetting(sql, 'feedback_on', d.feedback.on ? '1' : '0');
      for (const x of d.feedback.items || []) {
        if (!['player', 'team'].includes(x.role) || !int(x.personId) || !int(x.stars)) continue;
        sql.run('INSERT OR REPLACE INTO feedback(role, person_id, stars, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          x.role, x.personId, x.stars, str(x.comment, 2000), str(x.at, 40) || now, str(x.at, 40) || now);
        c.feedback += 1;
      }
    }

    // ----- Contas (as fotografias e PDFs entram a seguir, uma a uma) -----
    if (d.acc && Array.isArray(d.acc.items)) {
      for (const x of d.acc.items) {
        if (!int(x.id) || !DAY.test(x.date || '') || int(x.amountCents) == null) continue;
        sql.run('INSERT INTO acc_items(id, date, amount_cents, category, note, pay, fines_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          x.id, x.date, x.amountCents, str(x.category, 60) || 'Outros', str(x.note, 500), str(x.pay, 20), int(x.finesCents) || null, now);
        c.invoices += 1;
      }
      // dinheiro que entrou em caixa (no painel aparece como «inCents»)
      const cash = d.acc.cash || {};
      const inCents = int(cash.inCents) != null ? cash.inCents : int(cash.amountCents);
      if (inCents != null) setSetting(sql, 'acc_cash', JSON.stringify({ amountCents: inCents, note: str(cash.note, 200) || '' }));
    }
    setSetting(sql, 't_import', JSON.stringify({ origem: str(d.origem, 40), em: str(d.em, 40), importado: now, counts: c }));
    log(sql, 'gestor', 'prova_importada', { origem: d.origem, ...c });
  });
  return { counts: c };
}

// Fotografia ou PDF de uma fatura importada (só se a fatura existir e ainda não tiver ficheiro)
export function importFile(sql, b) {
  const id = Number(b && b.itemId);
  const data = String((b && b.file) || '');
  if (!Number.isInteger(id) || !sql.get('SELECT id FROM acc_items WHERE id = ? AND cancelled_at IS NULL', id)) return { error: 'not_found' };
  if (!getSetting(sql, 't_import')) return { error: 'import_none' };
  if (data.length > 1_902_000 || !/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(data)) return { error: 'acc_file_invalid' };
  if (sql.get('SELECT item_id FROM acc_files WHERE item_id = ?', id)) return { ok: true, already: true };
  sql.run('INSERT INTO acc_files(item_id, name, data, created_at) VALUES (?, ?, ?, ?)', id, str(b.name, 120), data, isoNow());
  return { ok: true };
}
