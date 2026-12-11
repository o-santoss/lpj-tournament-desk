// Shuttle: horários e lugares. As jogadoras reservam lugar (e +1 se levarem treinador);
// o staff escreve as viagens, vê quem vai em cada carro, junta ou tira passageiras.
import { useEffect, useMemo, useState } from 'react';
import { hhmm, dayLabel } from './i18n.js';
import { DayChips, Notice, Sheet } from './ui.jsx';
import { tc } from './torneio.js';

export const TIMES5 = Array.from({ length: 288 }, (_, i) => i * 5); // 00:00–23:55
export const SEATS = Array.from({ length: 12 }, (_, i) => i + 1);

function departed(x, now) {
  if (!now) return false;
  return x.day < now.day || (x.day === now.day && x.time <= now.min);
}

function groupByDay(trips) {
  const m = new Map();
  for (const x of trips) {
    if (!m.has(x.day)) m.set(x.day, []);
    m.get(x.day).push(x);
  }
  return [...m.entries()];
}

function telHref(phone) { return `tel:${String(phone).replace(/[^\d+]/g, '')}`; }
const tripsLabel = (t, n) => (n === 1 ? t('shuttle_trip_1') : t('shuttle_trips', { n }));
const freeLabel = (t, n) => (n === 1 ? t('shuttle_free_1') : t('shuttle_free_n', { n }));

function InfoCard({ t, info, seats }) {
  if (!info) return null;
  return (
    <section className="card sh-info">
      <div className="sh-info__row">
        <div>
          <span className="muted small">{t('shuttle_contact')}</span>
          {info.driver ? <strong className="sh-info__name">{info.driver}</strong> : null}
        </div>
        {info.phone ? <a className="btn btn--main sh-info__call" href={telHref(info.phone)}>{t('call')} · {info.phone}</a> : null}
      </div>
      {info.note ? <p className="sh-info__note">{info.note}</p> : null}
      <p className="muted small sh-info__rule">{t('shuttle_seats_rule', { n: seats })}</p>
    </section>
  );
}

// ---------- Jogadora ----------
// Alerta de viagens a dobrar (mesmo dia, mesmo sentido, sem regresso pelo meio): é preciso escolher uma
export function ShuttleClash({ t, lang, clashes, staff = false }) {
  if (!clashes || !clashes.length) return null;
  return (
    <section className="sh-clash" role="alert">
      <strong>{t(staff ? 'shuttle_clash_staff' : 'shuttle_clash_title')}</strong>
      <ul>
        {clashes.map((c, i) => (
          <li key={i}>{staff ? <b>{c.player.name}: </b> : null}{dayLabel(c.day, lang).full} · {c.times.map(hhmm).join(' + ')} · {c.origin} → {c.dest}</li>
        ))}
      </ul>
      <p>{t(staff ? 'shuttle_clash_staff_note' : 'shuttle_clash_note')}</p>
    </section>
  );
}

// Pedidos aceites que a jogadora ainda não marcou como vistos («OK, percebi»), só de viagens que ainda não partiram.
// O «visto» fica guardado neste telemóvel (mlo_sh_ok_visto); noutro telemóvel o aviso volta a aparecer.
const VISTO = 'mlo_sh_ok_visto';
export function lerVistosShuttle() {
  try { const v = JSON.parse(localStorage.getItem(VISTO) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function guardarVistosShuttle(v) { try { localStorage.setItem(VISTO, JSON.stringify(v.slice(-50))); } catch { /* fica só nesta sessão */ } }
export function aceitesPorVer(data, vistos) {
  if (!data) return [];
  const trips = new Map((data.trips || []).map((x) => [x.id, x]));
  return (data.requests || [])
    .filter((r) => r.status === 'accepted' && !vistos.includes(r.id))
    .map((r) => ({ r, x: trips.get(r.tripId) || r }))
    .filter(({ x }) => !departed(x, data.now));
}

// Aviso verde, por cima de todos os separadores: «O teu pedido foi aceite. Tens lugar no carro: …»
export function ShuttleAccepted({ t, lang, list, onSee, onGot }) {
  if (!list.length) return null;
  return (
    <section className="shok" role="status" aria-live="polite">
      <span className="shok__i" aria-hidden="true">✓</span>
      <div className="shok__txt">
        <strong>{list.length > 1 ? t('shuttle_ok_title_n', { n: list.length }) : t('shuttle_ok_title')}</strong>
        {list.map(({ r, x }) => (
          <p key={r.id}>
            {t('shuttle_ok_line', { day: dayLabel(x.day, lang).full, time: hhmm(x.time), route: `${x.origin} → ${x.dest}` })}
            {r.plus ? ` ${t('shuttle_ok_plus')}` : ''}
            {x.time !== r.time ? <strong className="shok__new">{t('shuttle_ok_newtime', { min: x.time - r.time, asked: hhmm(r.time), time: hhmm(x.time) })}</strong> : null}
            {r.reply ? <em className="shok__reply">{t('shuttle_req_reply', { text: r.reply })}</em> : null}
          </p>
        ))}
        <div className="row row--tight shok__acts">
          {onSee ? <button type="button" className="btn btn--small shok__see" onClick={onSee}>{t('shuttle_ok_see')}</button> : null}
          <button type="button" className="btn btn--small shok__got" onClick={onGot}>{t('shuttle_ok_got')}</button>
        </div>
      </div>
    </section>
  );
}

export function ShuttlePlayer({ t, lang, data, onBook, onCancel, onRequest, onCancelRequest }) {
  const [showPast, setShowPast] = useState(false);
  const [day, setDay] = useState(null);
  const [sel, setSel] = useState(null);
  const [asking, setAsking] = useState(false);
  const [confirmReq, setConfirmReq] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(null);
  const [cancelErr, setCancelErr] = useState('');
  if (!data) return <p className="muted center pad">{t('loading')}</p>;
  const { trips, info, now } = data;
  const upcoming = trips.filter((x) => !departed(x, now));
  const list = showPast ? trips : upcoming;
  const next = upcoming[0];
  // Barra de dias, como nos campos de treino: mostra-se um dia de cada vez
  const dayList = [...new Set(list.map((x) => x.day))];
  const cur = dayList.includes(day) ? day : dayList[0];
  const mine = upcoming.filter((x) => x.mine);
  // Viagens que vieram de um pedido aceite: levam o selo verde «✓ Pedido aceite» (e a resposta da organização, se houver)
  const aceite = new Map((data.requests || []).filter((r) => r.status === 'accepted' && r.tripId).map((r) => [r.tripId, r]));
  const seats = trips[0]?.seats ?? 4;
  // O aviso de arranque («começa no sábado, 14, às 08:40») sai sozinho quando essa hora passa; fica só a regra da véspera
  const started = !!now && (now.day > '2026-11-14' || (now.day === '2026-11-14' && now.min >= 8 * 60 + 40));
  // Dias online sem horários: só para pedidos (pedido do Luís a 21/11/2026)
  const stops = data.stops || [...new Set(trips.flatMap((x) => [x.origin, x.dest]))];
  const openDays = (data.days || []).filter((d) => !now || d >= now.day);
  const freeDays = openDays.filter((d) => !trips.some((x) => x.day === d));
  const canAsk = stops.length >= 2 && openDays.length > 0;

  async function cancel(x) {
    setCancelErr('');
    try { await onCancel(x.mine.id); setConfirmCancel(null); } catch (e) { setCancelErr(t.err(e)); }
  }

  // Pedidos por responder primeiro; os já passados deixam de aparecer
  const vivo = (r) => !now || r.day > now.day || (r.day === now.day && r.time > now.min);
  const requests = (data.requests || []).filter((r) => vivo(r) && r.status !== 'cancelled' && !(r.status === 'accepted' && upcoming.some((x) => x.id === r.tripId && x.mine))).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || (a.day < b.day ? -1 : a.day > b.day ? 1 : a.time - b.time));
  return (
    <>
      <ShuttleClash t={t} lang={lang} clashes={data.clashes} />
      {/* texto fixo do MLO (data de início e regra da véspera): nos outros torneios não aparece */}
      {tc.legacy ? (
        <section className="opennote" role="note">
          <span className="opennote__i" aria-hidden="true">!</span>
          <div>
            {started ? <strong>{t('shuttle_start_note')}</strong> : (<><strong>{t('shuttle_start_title')}</strong><p>{t('shuttle_start_note')}</p></>)}
          </div>
        </section>
      ) : null}
      <InfoCard t={t} info={info} seats={seats} />
      {canAsk ? <button type="button" className="btn sh-ask" onClick={() => setAsking(true)}>{t('shuttle_request_btn')}</button> : null}
      {canAsk && freeDays.length ? <Notice kind="info">{t('shuttle_free_days', { days: freeDays.map((d) => dayLabel(d, lang).full).join(', ') })}</Notice> : null}
      {mine.length ? (
        <section className="card mine">
          <div className="mine__head"><strong>{t('shuttle_my_trips')}</strong><span className="chip">{tripsLabel(t, mine.length)}</span></div>
          <ul className="mine__list">
            {mine.map((x) => (
              <li key={x.id} className="sh-trip sh-trip--mine">
                <span className="sh-trip__time">{hhmm(x.time)}</span>
                <span className="sh-trip__route">{x.origin} → {x.dest}</span>
                {aceite.has(x.id) ? <span className="sh-seat sh-st--accepted sh-ok">{t('shuttle_ok_chip')}</span> : null}
                <span className="muted small sh-trip__note">{dayLabel(x.day, lang).full}{x.mine.plus ? ` · ${t('shuttle_plus_short')}` : ''}</span>
                {aceite.has(x.id) && aceite.get(x.id).time !== x.time ? <span className="small sh-trip__note sh-req__other">{t('shuttle_req_newtime', { min: x.time - aceite.get(x.id).time, asked: hhmm(aceite.get(x.id).time), time: hhmm(x.time) })}</span> : null}
                {aceite.get(x.id)?.reply ? <span className="small sh-trip__note">{t('shuttle_req_reply', { text: aceite.get(x.id).reply })}</span> : null}
                <span className="row row--tight sh-trip__acts">
                  {confirmCancel === x.id ? (
                    <button type="button" className="btn btn--small btn--danger" onClick={() => cancel(x)}>{t('shuttle_cancel_confirm')}</button>
                  ) : (
                    <button type="button" className="btn btn--small" onClick={() => { setCancelErr(''); setConfirmCancel(x.id); }}>{t('shuttle_cancel_seat')}</button>
                  )}
                  <button type="button" className="btn btn--small btn--main" onClick={() => setAsking({ swap: { bookingId: x.mine.id, day: x.day, time: x.time, origin: x.origin, dest: x.dest, plus: !!x.mine.plus } })}>{t('shuttle_swap')}</button>
                </span>
              </li>
            ))}
          </ul>
          <Notice>{cancelErr}</Notice>
        </section>
      ) : null}
      {requests.length ? (
        <section className="card mine">
          <div className="mine__head"><strong>{t('shuttle_my_requests')}</strong></div>
          <p className="muted small">{t('shuttle_my_requests_help')}</p>
          {cancelErr ? <Notice>{cancelErr}</Notice> : null}
          <ul className="mine__list">
            {requests.map((r) => (
              <li key={r.id} className={`sh-trip sh-req sh-req--${r.status}`}>
                <span className="sh-trip__time">{hhmm(r.newTime ?? r.time)}</span>
                <span className="sh-trip__route">{r.origin} → {r.dest}</span>
                <span className={`sh-seat sh-st--${r.status}`}>{t(`shuttle_req_${r.status}`)}</span>
                {r.newTime != null ? <span className="small sh-trip__note sh-req__other">{t('shuttle_req_newtime', { min: r.newTime - r.time, asked: hhmm(r.time), time: hhmm(r.newTime) })}</span> : null}
                <span className="muted small sh-trip__note">{dayLabel(r.day, lang).full}{r.plus ? ` · ${t('shuttle_plus_short')}` : ''}{r.note ? ` · ${r.note}` : ''}</span>
                {r.reply ? <span className="small sh-trip__note">{t('shuttle_req_reply', { text: r.reply })}</span> : null}
                {r.status === 'pending' ? (
                  <span className="row row--tight sh-trip__acts">
                    {confirmReq === r.id ? (
                      <button type="button" className="btn btn--small btn--danger" onClick={() => onCancelRequest(r.id).then(() => setConfirmReq(null)).catch((e) => setCancelErr(t.err(e)))}>{t('shuttle_cancel_confirm')}</button>
                    ) : (
                      <button type="button" className="btn btn--small btn--danger" onClick={() => setConfirmReq(r.id)}>{t('shuttle_req_cancel')}</button>
                    )}
                    <button type="button" className="btn btn--small btn--main" onClick={() => setAsking({ swap: { requestId: r.id, day: r.day, time: r.time, origin: r.origin, dest: r.dest, plus: !!r.plus } })}>{t('shuttle_swap')}</button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {next ? (
        <Notice kind="info">{t('shuttle_next', { day: dayLabel(next.day, lang).full, time: hhmm(next.time), origin: next.origin, dest: next.dest })}</Notice>
      ) : null}
      {trips.length === 0 ? (freeDays.length && canAsk ? null : <p className="card muted">{t('shuttle_none')}</p>) : <p className="muted small">{t('shuttle_tap_hint')}</p>}
      {dayList.length > 1 || showPast ? <DayChips days={dayList} lang={lang} value={cur} onChange={setDay} badge={(d) => (list.some((x) => x.day === d && x.mine) ? <span className="dot dot--on" /> : null)} /> : null}
      {groupByDay(list.filter((x) => x.day === cur)).map(([day, items]) => (
        <section key={day} className="card mine">
          <div className="mine__head"><strong>{dayLabel(day, lang).full}</strong><span className="chip">{tripsLabel(t, items.length)}</span></div>
          <ul className="mine__list">
            {items.map((x) => {
              const past = departed(x, now);
              const can = !past && !x.mine && x.free > 0;
              const chip = x.mine ? t('shuttle_mine_chip') : x.free === 0 ? t('shuttle_full_chip') : freeLabel(t, x.free);
              return (
                <li key={x.id} className={`sh-trip sh-trip--tap ${past ? 'sh-trip--past' : ''} ${next && x.id === next.id ? 'sh-trip--next' : ''} ${x.mine ? 'sh-trip--mine' : ''}`}>
                  <button type="button" className="sh-trip__btn" disabled={!can} onClick={() => setSel(x)} aria-label={`${hhmm(x.time)} ${x.origin} → ${x.dest} · ${chip}`}>
                    <span className="sh-trip__time">{hhmm(x.time)}</span>
                    <span className="sh-trip__route">{x.origin} → {x.dest}</span>
                    <span className={`sh-seat ${x.mine ? 'sh-seat--mine' : x.free === 0 ? 'sh-seat--full' : ''}`}>{chip}</span>
                    {x.note ? <span className="muted small sh-trip__note">{x.note}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {trips.length > upcoming.length ? (
        <button type="button" className="btn" onClick={() => setShowPast((v) => !v)}>{showPast ? t('shuttle_hide_past') : t('shuttle_show_past')}</button>
      ) : null}
      {trips.length ? <p className="muted small center">{t('shuttle_tz')}</p> : null}
      {sel ? <SeatSheet t={t} lang={lang} trip={sel} onClose={() => setSel(null)} onBook={onBook} /> : null}
      {asking ? (
        <RequestSheet
          t={t} lang={lang} data={data} onClose={() => setAsking(false)} onRequest={onRequest} swap={asking.swap || null}
          onSwapped={(sw) => (sw.bookingId ? onCancel(sw.bookingId) : onCancelRequest(sw.requestId))}
        />
      ) : null}
    </>
  );
}

function RequestSheet({ t, lang, data, onClose, onRequest, swap = null, onSwapped }) {
  const now = data.now;
  const days = data.days.filter((d) => !now || d >= now.day);
  const places = data.stops && data.stops.length ? data.stops : [...new Set(data.trips.flatMap((x) => [x.origin, x.dest]))].sort();
  // Só as paragens do shuttle (não há viagens para outros sítios, por exemplo o aeroporto)
  // Em modo «trocar», a folha abre com a viagem atual; ao enviar, a nova fica marcada e só depois a antiga é retirada
  const [f, setF] = useState(swap ? { day: swap.day, time: swap.time, origin: swap.origin, dest: swap.dest, plus: swap.plus } : { day: days[0] || '', time: 600, origin: places[0] || '', dest: places[1] || places[0] || '', plus: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => {
    const v = k === 'time' ? Number(e.target.value) : k === 'plus' ? e.target.checked : e.target.value;
    const n = { ...x, [k]: v };
    // a partida e a chegada nunca são o mesmo sítio
    if (k === 'origin' && n.dest === v) n.dest = places.find((p) => p !== v) || '';
    if (k === 'dest' && n.origin === v) n.origin = places.find((p) => p !== v) || '';
    return n;
  });
  const times = TIMES5.filter((m) => !now || f.day > now.day || m > now.min);
  // A hora guardada tem de ser sempre uma das que aparecem na lista. Sem isto, depois das 10:00 a lista mostrava a
  // primeira hora livre mas o pedido seguia com as 10:00 (hora de abertura da folha) e era recusado por já ter passado.
  useEffect(() => {
    if (times.length && !times.includes(f.time)) setF((x) => ({ ...x, time: times.find((m) => m % 10 === 0) ?? times[0] }));
  }, [f.day, f.time, times.length]);
  async function send() {
    setErr('');
    if (swap && f.day === swap.day && f.time === swap.time && f.origin === swap.origin && f.dest === swap.dest) { setErr(t('shuttle_swap_same')); return; }
    setBusy(true);
    try { await onRequest(f); if (swap) await onSwapped(swap); onClose(); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  return (
    <Sheet t={t} title={t(swap ? 'shuttle_swap_title' : 'shuttle_request_title')} onClose={onClose}>
      <p className="muted small">{swap ? t('shuttle_swap_help', { time: hhmm(swap.time), day: dayLabel(swap.day, lang).full }) : t('shuttle_request_help')}</p>
      <div className="tools__row">
        <label className="field field--inline"><span>{t('shuttle_day')}</span>
          <select value={f.day} onChange={set('day')}>{days.map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}</select>
        </label>
        <label className="field field--inline"><span>{t('shuttle_time')}</span>
          <select value={f.time} onChange={set('time')}>{times.map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
        </label>
      </div>
      <label className="field"><span>{t('shuttle_from')}</span>
        <select value={f.origin} onChange={set('origin')}>{places.map((p) => <option key={p} value={p}>{p}</option>)}</select>
      </label>
      <label className="field"><span>{t('shuttle_to')}</span>
        <select value={f.dest} onChange={set('dest')}>{places.map((p) => <option key={p} value={p}>{p}</option>)}</select>
      </label>
      <label className="check"><input type="checkbox" checked={f.plus} onChange={set('plus')} /><span>{t('shuttle_plus')}</span></label>
      <Notice>{err}</Notice>
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn btn--main" disabled={busy || !f.day || !f.origin || !f.dest || f.origin === f.dest} onClick={send}>{t('shuttle_request_send')}</button>
      </div>
    </Sheet>
  );
}

function SeatSheet({ t, lang, trip, onClose, onBook }) {
  const [plus, setPlus] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setErr('');
    setBusy(true);
    try { await onBook(trip.id, plus); onClose(); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  return (
    <Sheet t={t} title={t('shuttle_book_title')} onClose={onClose}>
      <p className="sheet__what"><strong>{hhmm(trip.time)}</strong> · {trip.origin} → {trip.dest} · {dayLabel(trip.day, lang).full}</p>
      <p className="muted small">{t('shuttle_free_sheet', { n: trip.free, seats: trip.seats })}</p>
      <label className="check">
        <input type="checkbox" checked={plus} disabled={trip.free < 2} onChange={(e) => setPlus(e.target.checked)} />
        <span>{t('shuttle_plus')}</span>
      </label>
      {trip.free < 2 ? <p className="muted small">{t('shuttle_only_one')}</p> : null}
      <Notice>{err}</Notice>
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn btn--main" disabled={busy} onClick={confirm}>{t('shuttle_confirm')}</button>
      </div>
    </Sheet>
  );
}

// ---------- Staff ----------
// Quem vai na viagem, com etiqueta: +1 treinador, treinador, staff, fora da aplicação, e quem pôs o lugar
export function passengerTag(t, q, showBy = false) {
  const tags = [];
  if (q.plus) tags.push(t('shuttle_plus_short'));
  if (q.kind === 'coach') tags.push(t('sh_tag_coach'));
  if (q.kind === 'team') tags.push(t('sh_tag_team'));
  if (q.guest) tags.push(t('shuttle_guest'));
  if (showBy && q.by === 'staff' && !q.guest) tags.push(t('booked_by_staff'));
  if (showBy && q.by === 'driver') tags.push(t('booked_by_driver'));
  return tags.length ? ` · ${tags.join(' · ')}` : '';
}

// Acrescentar à viagem (diretor do torneio e driver): jogador/a (com ou sem +1 treinador), treinador da lista,
// pessoa da equipa ou outro nome escrito à mão. Cada pessoa ocupa um lugar. Sem lista de treinadores (coaches em falta), o botão
// «Treinador» não aparece.
export function PassengerAdd({ t, x, players, coaches, team, onSeat, onOther }) {
  const [kind, setKind] = useState('player');
  const [ref, setRef] = useState('');
  const [name, setName] = useState('');
  const [plus, setPlus] = useState(false);
  const [busy, setBusy] = useState(false);
  if (x.free <= 0) return <p className="muted small">{t('sh_full_note')}</p>;
  const naViagem = new Set(x.passengers.map((q) => (q.kind ? `${q.kind}:${q.ref}` : q.player.id ? `player:${q.player.id}` : '')));
  const lista = (kind === 'player' ? players : kind === 'coach' ? coaches : kind === 'team' ? team : []) || [];
  const livres = lista.filter((p) => !naViagem.has(`${kind}:${p.id}`));
  const pronto = kind === 'name' ? name.trim() : ref;
  async function go() {
    setBusy(true);
    const r = kind === 'player'
      ? await onSeat({ trip: x.id, player: Number(ref), plus })
      : await onOther({ trip: x.id, kind, ref: kind === 'name' ? null : Number(ref), name: kind === 'name' ? name : '' });
    setBusy(false);
    if (r) { setRef(''); setName(''); setPlus(false); }
  }
  return (
    <div className="sh-add">
      <div className="seg sh-add__kind" role="tablist" aria-label={t('sh_add_title')}>
        {[['player', 'sh_k_player'], ...(coaches ? [['coach', 'sh_k_coach']] : []), ['team', 'sh_k_team'], ['name', 'sh_k_name']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setRef(''); setPlus(false); }}>{t(l)}</button>
        ))}
      </div>
      {kind === 'name' ? (
        <input value={name} maxLength={80} placeholder={t('sh_name_ph')} aria-label={t('sh_name_ph')} onChange={(e) => setName(e.target.value)} />
      ) : lista.length ? (
        <select value={ref} onChange={(e) => setRef(e.target.value)} aria-label={t('sh_choose')}>
          <option value="">{t('sh_choose')}</option>
          {livres.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      ) : <p className="muted small">{t(kind === 'coach' ? 'sh_no_coaches' : kind === 'team' ? 'sh_no_team' : 'sh_no_players')}</p>}
      {kind === 'player' ? (
        <label className="check"><input type="checkbox" checked={plus} disabled={x.free < 2} onChange={(e) => setPlus(e.target.checked)} /><span>{t('shuttle_plus_staff')}</span></label>
      ) : null}
      <button type="button" className="btn btn--small btn--main" disabled={!pronto || busy} onClick={go}>{t('sh_add_btn')}</button>
    </div>
  );
}

export function ShuttleStaff({ t, lang, data, run, players }) {
  const days = data?.days || [];
  const empty = { day: '2026-11-16', time: 480, origin: '', dest: '', note: '', seats: 4 };
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(null);
  const [selDay, setSelDay] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [confirmOut, setConfirmOut] = useState(null);
  const [copyFrom, setCopyFrom] = useState('');
  const [copyTo, setCopyTo] = useState('');
  const [info, setInfo] = useState(null);
  const [ans, setAns] = useState({});
  const [freePick, setFreePick] = useState('');
  const places = useMemo(() => [...new Set((data?.trips || []).flatMap((x) => [x.origin, x.dest]))].sort(), [data]);
  if (!data) return <p className="muted center pad">{t('loading')}</p>;
  const inf = info || data.info;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: k === 'time' || k === 'seats' ? Number(e.target.value) : e.target.value }));
  const active = (players || []).filter((p) => p.active);

  async function save() {
    const r = editing
      ? await run(`PATCH:/api/staff/shuttle/${editing}`, form, t('saved'))
      : await run('POST:/api/staff/shuttle', form);
    if (r) { setEditing(null); setForm((f) => ({ ...empty, day: f.day, time: f.time, seats: f.seats })); }
  }

  const dayOn = new Map((data.shuttleDays || []).map((d) => [d.day, d.status === 'published']));
  // Barra de dias, como nos campos de treino: um dia de cada vez (por omissão hoje, ou o primeiro dia com viagens a partir de hoje)
  const tripDays = [...new Set(data.trips.map((x) => x.day))].sort();
  const hoje = data.now ? data.now.day : '';
  const curDay = tripDays.includes(selDay) ? selDay : (tripDays.find((d) => d >= hoje) || tripDays[tripDays.length - 1]);
  const pending = (data.requests || []).filter((r) => r.status === 'pending');
  const decided = (data.requests || []).filter((r) => r.status !== 'pending');
  return (
    <>
      <ShuttleClash t={t} lang={lang} clashes={data.clashes} staff />
      <section className={`card ${pending.length ? 'sh-reqs--on' : ''}`}>
        <div className="mine__head"><strong>{t('shuttle_requests_title')}</strong>{pending.length ? <span className="chip chip--on">{pending.length}</span> : null}</div>
        {pending.length === 0 ? <p className="muted small">{t('shuttle_requests_none')}</p> : null}
        <ul className="mine__list">
          {pending.map((r) => {
            const a = ans[r.id] || { time: r.time, seats: 4, reply: '' };
            const setA = (k, v) => setAns((m) => ({ ...m, [r.id]: { ...a, [k]: v } }));
            return (
              <li key={r.id} className="sh-trip sh-req">
                <span className="sh-trip__time">{hhmm(r.time)}</span>
                <span className="sh-trip__route">{r.origin} → {r.dest}</span>
                <span className="sh-seat sh-st--pending">{r.plus ? t('shuttle_people', { n: 2 }) : t('shuttle_people_1')}</span>
                <span className="small sh-trip__note"><strong>{r.player.name}</strong>{r.plus ? ` · ${t('shuttle_plus_short')}` : ''} · {dayLabel(r.day, lang).full}{r.note ? ` · ${r.note}` : ''}</span>
                <div className="sh-pass__add sh-trip__acts">
                  <label className="field field--inline"><span>{t('shuttle_seats')}</span>
                    <select value={a.seats} onChange={(e) => setA('seats', Number(e.target.value))}>{SEATS.map((n) => <option key={n} value={n}>{n}</option>)}</select>
                  </label>
                  <input className="sh-req__reply" placeholder={t('shuttle_req_reply_input')} value={a.reply} maxLength={200} onChange={(e) => setA('reply', e.target.value)} />
                  <button type="button" className="btn btn--small" onClick={() => run(`POST:/api/staff/shuttle/requests/${r.id}/decline`, { reply: a.reply })}>{t('shuttle_req_decline')}</button>
                  {[0, 5, 10].map((d) => (
                    <button key={d} type="button" className={`btn btn--small ${d ? 'sh-req__later' : 'btn--main'}`} onClick={() => run(`POST:/api/staff/shuttle/requests/${r.id}/accept`, { delay: d, seats: a.seats, reply: a.reply })}>
                      {d ? t('shuttle_req_accept_later', { min: d, time: hhmm(r.time + d) }) : t('shuttle_req_accept_at', { time: hhmm(r.time) })}
                    </button>
                  ))}
                  <p className="muted small sh-req__rule">{t('shuttle_req_delay_help')}</p>
                </div>
              </li>
            );
          })}
        </ul>
        {decided.length ? (
          <details className="sh-pass">
            <summary>{t('shuttle_req_done', { n: decided.length })}</summary>
            <ul className="sh-pass__list">
              {decided.map((r) => (
                <li key={r.id}><span>{dayLabel(r.day, lang).full} {hhmm(r.time)} · {r.origin} → {r.dest} · {r.player.name}{r.plus ? ' +1' : ''}</span><span className={`sh-seat sh-st--${r.status}`}>{t(`shuttle_req_${r.status}`)}</span></li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="card tools">
        <h2 className="h3">{editing ? t('shuttle_editing') : t('shuttle_new')}</h2>
        <div className="tools__row">
          <label className="field field--inline"><span>{t('shuttle_day')}</span>
            <select value={form.day} onChange={set('day')}>{days.map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}</select>
          </label>
          <label className="field field--inline"><span>{t('shuttle_time')}</span>
            <select value={form.time} onChange={set('time')}>{TIMES5.map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
          </label>
          <label className="field field--inline"><span>{t('shuttle_seats')}</span>
            <select value={form.seats} onChange={set('seats')}>{SEATS.map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
        </div>
        <datalist id="sh-places">{places.map((p) => <option key={p} value={p} />)}</datalist>
        <label className="field"><span>{t('shuttle_from')}</span><input list="sh-places" value={form.origin} onChange={set('origin')} maxLength={60} placeholder="Ex.: Hotel" /></label>
        <label className="field"><span>{t('shuttle_to')}</span><input list="sh-places" value={form.dest} onChange={set('dest')} maxLength={60} placeholder="Ex.: Quinta Magnólia" /></label>
        <label className="field"><span>{t('shuttle_note')}</span><input value={form.note} onChange={set('note')} maxLength={120} /></label>
        <div className="row">
          {editing ? <button type="button" className="btn" onClick={() => { setEditing(null); setForm(empty); }}>{t('cancel')}</button> : null}
          <button type="button" className="btn btn--main" disabled={!form.origin.trim() || !form.dest.trim()} onClick={save}>{editing ? t('shuttle_update') : t('shuttle_add')}</button>
        </div>
      </section>

      {data.trips.length === 0 ? <p className="card muted">{t('shuttle_none')}</p> : <p className="muted small">{t('shuttle_days_help')}</p>}
      {/* Dias sem horários, online só para pedidos (pedido do Luís a 21/11/2026) */}
      {(() => {
        const noTrip = (data.shuttleDays || []).map((x) => x.day).filter((d) => !tripDays.includes(d) && d >= hoje);
        const on = noTrip.filter((d) => dayOn.get(d));
        const off = noTrip.filter((d) => !dayOn.get(d));
        const pick = off.includes(freePick) ? freePick : off[0];
        if (!noTrip.length) return null;
        return (
          <section className="card sh-free">
            <strong>{t('sh_free_title')}</strong>
            <p className="muted small">{t('sh_free_help')}</p>
            {(data.stops || []).length < 2 ? <p className="small warn">{t('sh_free_nostops')}</p> : null}
            {on.map((d) => (
              <div className="sh-free__row" key={d}>
                <span><strong>{dayLabel(d, lang).full}</strong> <span className="chip chip--on">{t('online')}</span></span>
                <button type="button" className="btn btn--small" onClick={() => run(`POST:/api/staff/shuttle/day/${d}/status`, { status: 'draft' })}>{t('unpublish')}</button>
              </div>
            ))}
            {off.length ? (
              <div className="sh-free__row">
                <select aria-label={t('sh_free_title')} value={pick} onChange={(e) => setFreePick(e.target.value)}>{off.map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}</select>
                <button type="button" className="btn btn--main btn--small" onClick={() => run(`POST:/api/staff/shuttle/day/${pick}/status`, { status: 'published' })}>{t('sh_free_open')}</button>
              </div>
            ) : null}
          </section>
        );
      })()}
      {tripDays.length > 1 ? (
        <DayChips
          days={tripDays} lang={lang} value={curDay} onChange={(d) => { setSelDay(d); if (!editing) setForm((f) => ({ ...f, day: d })); }}
          badge={(d) => <span className={`dot ${dayOn.get(d) ? 'dot--on' : ''}`} />}
        />
      ) : null}
      {groupByDay(data.trips.filter((x) => x.day === curDay)).map(([day, items]) => (
        <section key={day} className={`card mine ${dayOn.get(day) ? 'daystatus--on' : ''}`}>
          <div className="mine__head">
            <span><strong>{dayLabel(day, lang).full}</strong> <span className="muted small">· {tripsLabel(t, items.length)}</span></span>
            <span className={`chip ${dayOn.get(day) ? 'chip--on' : ''}`}>{dayOn.get(day) ? t('online') : t('draft')}</span>
          </div>
          <button
            type="button" className={`btn btn--small sh-day-btn ${dayOn.get(day) ? '' : 'btn--main'}`}
            onClick={() => run(`POST:/api/staff/shuttle/day/${day}/status`, { status: dayOn.get(day) ? 'draft' : 'published' })}
          >{dayOn.get(day) ? t('unpublish') : t('publish')}</button>
          <ul className="mine__list">
            {items.map((x) => {
              return (
                <li key={x.id} className="sh-trip">
                  <span className="sh-trip__time">{hhmm(x.time)}</span>
                  <span className="sh-trip__route">{x.origin} → {x.dest}</span>
                  <span className={`sh-seat ${x.free === 0 ? 'sh-seat--full' : ''}`}>{x.used}/{x.seats}</span>
                  {x.note ? <span className="muted small sh-trip__note">{x.note}</span> : null}
                  <details className="sh-pass">
                    <summary>{t('shuttle_passengers', { used: x.used, seats: x.seats })}</summary>
                    <ul className="sh-pass__list">
                      {x.passengers.map((q) => (
                        <li key={q.id}>
                          <span>{q.player.name}<span className="muted small">{passengerTag(t, q, true)}</span></span>
                          {q.guest ? null : confirmOut === q.id ? (
                            <button type="button" className="btn btn--small btn--danger" onClick={() => run(q.other ? `DELETE:/api/staff/shuttle/others/${q.other}` : `DELETE:/api/shuttle/bookings/${q.id}`).then(() => setConfirmOut(null))}>{t('shuttle_cancel_confirm')}</button>
                          ) : (
                            <button type="button" className="btn btn--small" onClick={() => setConfirmOut(q.id)}>{t('shuttle_remove_passenger')}</button>
                          )}
                        </li>
                      ))}
                    </ul>
                    <PassengerAdd
                      t={t} x={x} players={active} coaches={data.choices?.coaches} team={data.choices?.team}
                      onSeat={(b) => run('POST:/api/shuttle/bookings', b)} onOther={(b) => run('POST:/api/staff/shuttle/others', b)}
                    />
                  </details>
                  <span className="row row--tight sh-trip__acts">
                    <button type="button" className="btn btn--small" onClick={() => { setEditing(x.id); setConfirmDel(null); setForm({ day: x.day, time: x.time, origin: x.origin, dest: x.dest, note: x.note || '', seats: x.seats }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{t('edit')}</button>
                    {confirmDel === x.id ? (
                      <button type="button" className="btn btn--small btn--danger" onClick={() => run(`DELETE:/api/staff/shuttle/${x.id}`).then(() => setConfirmDel(null))}>{t('shuttle_delete_confirm')}</button>
                    ) : (
                      <button type="button" className="btn btn--small" onClick={() => setConfirmDel(x.id)}>{t('shuttle_delete')}</button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <details className="card tools">
        <summary>{t('shuttle_copy')}</summary>
        <div className="tools__row">
          <label className="field field--inline"><span>{t('shuttle_copy_from')}</span>
            <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <option value="">—</option>
              {[...new Set(data.trips.map((x) => x.day))].map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}
            </select>
          </label>
          <label className="field field--inline"><span>{t('shuttle_copy_to')}</span>
            <select value={copyTo} onChange={(e) => setCopyTo(e.target.value)}>
              <option value="">—</option>
              {days.filter((d) => d !== copyFrom).map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}
            </select>
          </label>
        </div>
        <p className="muted small">{t('shuttle_copy_help')}</p>
        <button type="button" className="btn" disabled={!copyFrom || !copyTo} onClick={() => run('POST:/api/staff/shuttle/copy', { from: copyFrom, to: copyTo })}>{t('copy')}</button>
      </details>

      <details className="card tools">
        <summary>{t('shuttle_info')}</summary>
        <label className="field"><span>{t('shuttle_driver')}</span><input value={inf.driver} maxLength={60} onChange={(e) => setInfo({ ...inf, driver: e.target.value })} /></label>
        <label className="field"><span>{t('shuttle_phone')}</span><input value={inf.phone} maxLength={30} inputMode="tel" onChange={(e) => setInfo({ ...inf, phone: e.target.value })} /></label>
        <label className="field"><span>{t('shuttle_info_note')}</span><textarea rows={3} value={inf.note} maxLength={600} onChange={(e) => setInfo({ ...inf, note: e.target.value })} /></label>
        <button type="button" className="btn btn--main" disabled={!info} onClick={() => run('POST:/api/staff/shuttle/info', inf, t('saved')).then((r) => { if (r) setInfo(null); })}>{t('save')}</button>
      </details>
    </>
  );
}
