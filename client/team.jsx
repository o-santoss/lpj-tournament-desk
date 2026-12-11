// Equipa do torneio: turnos por área (welcome desk, juízes de linha, apanha-bolas, staff fora) e caixa do welcome desk.
// TeamStaff = separador «Equipa» do painel /staff (escreve tudo). TeamApp = página /equipa (a equipa só consulta, com código).
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShuttleClash, PassengerAdd, passengerTag, TIMES5, SEATS } from './shuttle.jsx';
import { hhmm, dayLabel, courtLabel } from './i18n.js';
import { Header, Footer, DayChips, Notice, LoginCard, useToast, Clock, useWide } from './ui.jsx';
import { FeedbackCard } from './feedback.jsx';
import { tc, shows, isOn, href } from './torneio.js';
import { TeamCampos } from './teamcampos.jsx';
import { CustomPage } from './custom.jsx';
import { fillInvite, InviteBox } from './convites.jsx';

const toMin = (v) => { const [h, m] = String(v || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? Math.round((h * 60 + m) / 5) * 5 : NaN; };
const toTime = (m) => hhmm(m);
const eur = (cents) => `${(cents / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const parseEur = (s) => { const n = parseFloat(String(s).replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const firstDay = (d) => (d.days.includes(d.now.day) ? d.now.day : (d.now.day < '2026-11-14' ? '2026-11-14' : d.days[d.days.length - 1]));

const byCourt = (data, area) => (data.courtAreas || []).includes(area);
const isRest = (data, s) => byCourt(data, s.area) && s.court === 0;
const colLabel = (t, c) => (c === 0 ? t('team_rest') : courtLabel(t, c));
const where = (t, data, s) => (isRest(data, s) ? t('team_rest_of', { area: t(`team_area_${s.area}`) }) : `${t(`team_area_${s.area}`)}${byCourt(data, s.area) && s.court ? ` · ${courtLabel(t, s.court)}` : ''}`);

// Disponibilidade dos voluntários (intervalos por dia) e aviso quando um turno fica fora dela
const NOON = 13 * 60;
const availOf = (data, personId, day) => (data.avail || []).filter((a) => a.personId === personId && a.day === day);
// Dia e minuto atuais na Madeira, atualizados sozinhos (para marcar na grelha o turno que está a decorrer)
function useNow() {
  const ler = () => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tc.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
  };
  const [now, setNow] = useState(ler);
  useEffect(() => { const id = setInterval(() => setNow((o) => { const n = ler(); return n.day === o.day && n.min === o.min ? o : n; }), 15000); return () => clearInterval(id); }, []);
  return now;
}

// Quem aparece sozinho no descanso dos apanha-bolas num dia: o staff (por ordem alfabética, sempre no mesmo lugar)
// e, a seguir, quem foi criado «só para esse dia». Os voluntários da semana ficam de fora.
function restPeople(data, day) {
  const nome = (a, b) => a.name.localeCompare(b.name);
  const ball = data.people.filter((p) => p.active && p.area === 'ball');
  return [...ball.filter((p) => !p.volunteer).sort(nome), ...ball.filter((p) => p.volunteer && p.onlyDay === day).sort(nome)];
}

// O staff dos apanha-bolas está no descanso por omissão, por isso um turno de «descanso» guardado para essas pessoas
// não conta na grelha (nem para avisos de sobreposição): o lugar delas no descanso é automático.
function semDescansoAuto(data) {
  const auto = new Set(data.people.filter((p) => p.area === 'ball' && (!p.volunteer || p.onlyDay)).map((p) => p.id));
  return data.shifts.filter((s) => !(s.area === 'ball' && s.court === 0 && auto.has(s.personId)));
}

// Horário próprio de cada campo dentro de uma área: «per» guarda, por campo, o início e a duração dos turnos quando
// são diferentes dos gerais. u = a menor divisão comum (linhas da grelha), minFrom = o início mais cedo.
function gridMix(g) {
  const base = { from: g.from, step: g.step || 60 };
  const per = g.per || {};
  const of = (c) => (c && per[c] ? { from: per[c].from ?? base.from, step: per[c].step ?? base.step } : base);
  const cfgs = (g.courts || []).map(of);
  const mixed = cfgs.some((c) => c.from !== base.from || c.step !== base.step);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const minFrom = Math.min(base.from, ...cfgs.map((c) => c.from));
  let u = base.step;
  if (mixed) { u = 0; for (const c of cfgs) { u = gcd(u, c.step); u = gcd(u, c.from - minFrom); } u = Math.max(15, u || 15); }
  const rows = [];
  for (let m = minFrom; m < g.to; m += u) rows.push(m);
  return { mixed, of, u, minFrom, rows };
}

// Uma cor por pessoa, sempre a mesma em todas as grelhas e sem repetir: 16 tons bem separados em 3 intensidades
// (viva, clara e escura) dão 48 cores diferentes. A cor vem da ordem da pessoa na lista da equipa.
const TONS = [0, 215, 50, 135, 300, 185, 25, 265, 85, 335, 165, 240, 60, 200, 320, 110];
const NIVEIS = [[82, 56], [88, 78], [62, 33]]; // [saturação, luminosidade]
let ORDEM = new Map();
function setOrdem(people) { ORDEM = new Map([...people].sort((a, b) => a.id - b.id).map((p, i) => [p.id, i])); }
function tint(id) {
  const n = ORDEM.has(id) ? ORDEM.get(id) : Math.max(0, Number(id) - 1);
  const [sat, l] = NIVEIS[Math.floor(n / TONS.length) % NIVEIS.length];
  const h = TONS[n % TONS.length];
  const volta = Math.floor(n / (TONS.length * NIVEIS.length)); // depois de 48 pessoas, repete com contorno tracejado
  return { background: `hsl(${h}, ${sat}%, ${l}%)`, color: l >= 55 ? '#111' : '#fff', borderColor: 'rgba(0, 0, 0, 0.45)', borderLeftColor: 'rgba(0, 0, 0, 0.45)', borderStyle: volta % 2 ? 'dashed' : 'solid' };
}

function availText(t, ivs) {
  if (!ivs.length) return '';
  if (ivs.length === 1 && ivs[0].start === 0 && ivs[0].end === 1440) return t('team_av_day');
  return ivs.map((a) => (a.start === 0 && a.end === NOON ? t('team_av_morning') : a.start === NOON && a.end === 1440 ? t('team_av_afternoon') : `${toTime(a.start)}–${toTime(a.end)}`)).join(', ');
}
const availInput = (ivs) => ivs.map((a) => (a.start === 0 && a.end === 1440 ? 'dia' : a.start === 0 && a.end === NOON ? 'manhã' : a.start === NOON && a.end === 1440 ? 'tarde' : `${toTime(a.start)}-${toTime(a.end)}`)).join(', ');
function outOfAvail(data, vols, s) {
  if (!vols.has(s.personId)) return false;
  return !availOf(data, s.personId, s.day).some((a) => a.start <= s.start && a.end >= s.end);
}

function overlaps(shifts) {
  const s = new Set();
  for (const a of shifts) for (const b of shifts) {
    if (a.id !== b.id && a.personId === b.personId && a.day === b.day && a.start < b.end && b.start < a.end) s.add(a.id);
  }
  return s;
}

function PersonSelect({ t, people, value, onChange, area, empty }) {
  const act = people.filter((p) => p.active !== 0);
  const mine = area ? act.filter((p) => p.area === area) : act;
  const rest = area ? act.filter((p) => p.area !== area) : [];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {area && mine.length ? <optgroup label={t(`team_area_${area}`)}>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : null}
      {area && rest.length ? <optgroup label={t('team_other_areas')}>{rest.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : null}
      {!area ? mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>) : null}
    </select>
  );
}

// O dia de uma pessoa: horas seguidas no mesmo sítio juntam-se; os intervalos aparecem como pausa.
function dayPlan(data, personId, day) {
  const l = data.shifts.filter((s) => s.personId === personId && s.day === day).sort((a, b) => a.start - b.start || a.end - b.end);
  const items = [];
  for (const s of l) {
    const p = items[items.length - 1];
    if (p && !p.gap && p.area === s.area && (p.court ?? -1) === (s.court ?? -1) && p.end === s.start) { p.end = s.end; continue; }
    if (p && s.start > p.end) items.push({ gap: true, start: p.end, end: s.start });
    items.push({ area: s.area, court: s.court, start: s.start, end: s.end, note: s.note });
  }
  const work = items.filter((x) => !x.gap && x.area !== 'break');
  // Hora de entrada: a que a organização marcou; se não marcou, a do primeiro turno
  const set = (data.entries || []).find((e) => e.personId === personId && e.day === day);
  return { items, entry: set ? set.time : (work.length ? work[0].start : null), exit: work.length ? Math.max(...work.map((x) => x.end)) : null };
}

function MyDay({ t, lang, data, personId, day, onDay }) {
  const plan = dayPlan(data, personId, day);
  const days = data.days.filter((d) => d >= data.now.day).map((d) => ({ d, p: dayPlan(data, personId, d) })).filter((x) => x.p.entry != null);
  return (
    <>
      <div className="row row--between tm-myhead"><h2 className="h3">{t('team_my_day')} · {dayLabel(day, lang).full}</h2></div>
      {plan.entry != null ? <p className="tm-entry">{t('team_enter_at', { time: toTime(plan.entry) })}{plan.exit != null ? <small>{t('team_leave_at', { time: toTime(plan.exit) })}</small> : null}</p> : null}
      {plan.items.length ? (
        <>
          <ol className="tm-plan">
            {plan.items.map((x) => (
              <li key={x.start} className={x.gap ? 'tm-plan__gap' : `tm-plan__it tm-a--${x.area}${isRest(data, x) ? ' tm-plan__rest' : ''}`}>
                <span className="tm-plan__t">{toTime(x.start)}<small>{toTime(x.end)}</small></span>
                <span className="tm-plan__w">{x.gap ? t('team_gap') : where(t, data, x)}{x.note ? <small>{x.note}</small> : null}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (plan.entry == null ? <p className="muted small">{t('team_day_off')}</p> : null)}
      {days.length ? (
        <div className="tm-mydays">
          <span className="tools__lab">{t('team_my_days')}</span>
          {days.map(({ d, p }) => (
            <button key={d} type="button" className={`pill${d === day ? ' on' : ''}`} onClick={() => onDay(d)}>{dayLabel(d, lang).full} · {t('team_enter_short', { time: toTime(p.entry) })}</button>
          ))}
        </div>
      ) : null}
    </>
  );
}

// Horas de entrada do dia, para todos verem: quem entra a cada hora (a marcada pela organização ou a do primeiro turno)
function EntryList({ t, data, day, meId }) {
  const byTime = new Map();
  for (const p of data.people) {
    if (p.active === 0) continue;
    const e = dayPlan(data, p.id, day).entry;
    if (e == null) continue;
    if (!byTime.has(e)) byTime.set(e, []);
    byTime.get(e).push(p);
  }
  const rows = [...byTime].sort((a, b) => a[0] - b[0]);
  if (!rows.length) return <p className="muted small">{t('team_entry_none')}</p>;
  return (
    <ul className="tm-elist">
      {rows.map(([tm, l]) => (
        <li key={tm}>
          <span className="tm-elist__t">{toTime(tm)}</span>
          <span className="tm-elist__n">{l.sort((a, b) => a.name.localeCompare(b.name)).map((p, i) => <span key={p.id}>{i ? ', ' : ''}<span className={p.id === meId ? 'tm-elist__me' : ''}>{p.name}</span></span>)}</span>
        </li>
      ))}
    </ul>
  );
}

const SCHED = ['welcome', 'line', 'ball']; // grelhas do horário (o staff fora e o almoço não se marcam aqui)

// Resumo do dia por posto: a cada hora, quem está em cada campo (juiz de linha e apanha-bolas) e no welcome desk.
// O próprio nome destacado em todo o horário (pedido do Luís a 28/11/2026: sem isso a equipa não se encontra)
const Me = ({ on, children }) => (on ? <mark className="tm-me">{children}</mark> : children);
const joinMe = (l, meId) => l.map((x, i) => <span key={`${x.id}-${i}`}>{i ? ', ' : ''}<Me on={x.id === meId}>{x.name}</Me></span>);

function Summary({ t, data, day, names, meId }) {
  const today = data.shifts.filter((s) => s.day === day && SCHED.includes(s.area));
  if (!today.length) return <p className="muted small">{t('team_ov_none')}</p>;
  const courts = [...new Set([...data.grid.line.courts, ...data.grid.ball.courts, ...today.filter((s) => s.court).map((s) => s.court)])].sort((a, b) => a - b);
  // Cada linha vai de uma mudança à seguinte (os juízes de linha rodam à hora, os apanha-bolas de 45 em 45 minutos)
  const cuts = [...new Set(today.flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b);
  const hours = cuts.slice(0, -1).map((m, i) => [m, cuts[i + 1]]);
  const who = ([m, e], area, court) => today.filter((s) => s.area === area && (court == null || s.court === court) && s.start < e && s.end > m).map((s) => ({ id: s.personId, name: names.get(s.personId) || '—' }));
  const line = (label, l, cls) => (l.length ? <span className={`tm-sum__l ${cls}`}><b>{label}</b>{joinMe(l, meId)}</span> : null);
  return (
    <div className="tm-ov tm-sum">
      <table>
        <thead>
          <tr><th />{courts.map((c) => <th key={c}>{courtLabel(t, c)}</th>)}<th>{t('team_area_welcome')}</th><th>{t('team_rest')}</th></tr>
        </thead>
        <tbody>
          {hours.map((m) => (
            <tr key={m[0]}>
              <th scope="row" className="tm-sum__h">{toTime(m[0])}<small>{toTime(m[1])}</small></th>
              {courts.map((c) => (
                <td key={c}>{line(t('team_short_line'), who(m, 'line', c), 'tm-a--line')}{line(t('team_short_ball'), who(m, 'ball', c), 'tm-a--ball')}</td>
              ))}
              <td>{line('', who(m, 'welcome', null), 'tm-a--welcome')}</td>
              <td className="tm-sum__rest">{joinMe([...who(m, 'line', 0), ...who(m, 'ball', 0)], meId)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Página geral do dia: o resumo por posto e, por baixo, uma linha por pessoa com a hora de entrada.
function Overview({ t, data, day, names }) {
  const clash = overlaps(data.shifts.filter((s) => s.day === day));
  const today = data.shifts.filter((s) => s.day === day);
  const entered = (data.entries || []).filter((e) => e.day === day).map((e) => e.personId);
  if (!today.length && !entered.length) return <section className="card"><p className="muted small">{t('team_ov_none')}</p></section>;
  const from = today.length ? Math.floor(Math.min(...today.map((s) => s.start)) / 60) * 60 : 0;
  const to = today.length ? Math.ceil(Math.max(...today.map((s) => s.end)) / 60) * 60 : 0;
  const hours = [];
  for (let m = from; m < to; m += 60) hours.push(m);
  const ids = [...new Set([...today.map((s) => s.personId), ...entered])];
  const rows = ids.map((id) => ({ id, name: names.get(id) || '—', plan: dayPlan(data, id, day) }))
    .sort((a, b) => (a.plan.entry ?? 9999) - (b.plan.entry ?? 9999) || a.name.localeCompare(b.name));
  const off = data.people.filter((p) => p.active !== 0 && !ids.includes(p.id)).map((p) => p.name);
  const vols = new Set(data.people.filter((p) => p.volunteer).map((p) => p.id));
  const short = (s) => (isRest(data, s) ? t('team_short_rest') : `${t(`team_short_${s.area}`)}${byCourt(data, s.area) && s.court ? s.court : ''}`);
  return (
    <>
    <section className="card">
      <h2 className="h3">{t('team_entry_title')}</h2>
      <EntryList t={t} data={data} day={day} />
    </section>
    <section className="card">
      <h2 className="h3">{t('team_sum_title')}</h2>
      <Summary t={t} data={data} day={day} names={names} />
    </section>
    <section className="card">
      <h2 className="h3">{t('team_by_person')}</h2>
      <div className="tm-ov">
        <table>
          <thead>
            <tr><th className="tm-ov__n">{t('team_name')}</th><th>{t('team_entry')}</th>{hours.map((m) => <th key={m}>{String(m / 60).padStart(2, '0')}</th>)}<th>{t('team_exit')}</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th className="tm-ov__n" scope="row">{r.name}</th>
                <td className="tm-ov__e">{r.plan.entry != null ? toTime(r.plan.entry) : '—'}</td>
                {hours.map((m) => {
                  const here = today.filter((s) => s.personId === r.id && s.start < m + 60 && s.end > m);
                  return <td key={m} className={here.length ? `tm-a--${here[0].area}${isRest(data, here[0]) ? ' tm-ov__rest' : ''}${here.some((x) => clash.has(x.id) || outOfAvail(data, vols, x)) ? ' tm-ov__clash' : ''}` : ''}>{here.map(short).join('+')}</td>;
                })}
                <td className="tm-ov__e">{r.plan.exit != null ? toTime(r.plan.exit) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small tm-ov__leg">{t('team_legend')}</p>
      {off.length ? <p className="muted small">{t('team_off', { names: off.join(', ') })}</p> : null}
    </section>
    </>
  );
}

const sortKey = (s) => s.day + String(s.start).padStart(4, '0');

function ConfirmBtn({ label, confirm, onDo, cls = 'btn btn--small btn--danger' }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return undefined; const id = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(id); }, [armed]);
  return <button type="button" className={cls} onClick={() => { if (armed) { setArmed(false); onDo(); } else setArmed(true); }}>{armed ? confirm : label}</button>;
}

// Arrastar com o dedo ou com o rato: o nome segue o ponteiro e larga-se em cima de uma hora ([data-cell]).
function useDrag(onDrop) {
  const last = useRef(0);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const start = useCallback((e, payload, label) => {
    if (e.button != null && e.button > 0) return;
    const st = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, ghost: null, over: null };
    const cellAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('[data-cell]') : null; };
    // nome já marcado que está por baixo do dedo: largar em cima dele troca ou substitui
    const chipAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('[data-shift]') : null; };
    const move = (ev) => {
      if (ev.pointerId !== st.id) return;
      if (!st.moved) {
        if (Math.hypot(ev.clientX - st.x, ev.clientY - st.y) < 8) return;
        st.moved = true;
        st.ghost = document.createElement('div');
        st.ghost.className = 'tm-ghost';
        st.ghost.textContent = label;
        document.body.appendChild(st.ghost);
        document.body.classList.add('tm-dragging');
      }
      ev.preventDefault();
      st.ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
      const ch = chipAt(ev.clientX, ev.clientY);
      if (ch !== st.chip) { if (st.chip) st.chip.classList.remove('tm-chip--over'); if (ch) ch.classList.add('tm-chip--over'); st.chip = ch; }
      const c = cellAt(ev.clientX, ev.clientY);
      if (c !== st.over) { if (st.over) st.over.classList.remove('tm-cell--over'); if (c) c.classList.add('tm-cell--over'); st.over = c; }
      if (ev.clientY < 70) window.scrollBy(0, -14); else if (ev.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      // na vista em tabela, perto das margens a grelha desliza para o lado (para levar um nome do descanso até aos campos)
      const sc = document.querySelector('.tm-scroll');
      if (sc) { const r = sc.getBoundingClientRect(); if (ev.clientX < r.left + 90) sc.scrollLeft -= 18; else if (ev.clientX > r.right - 60) sc.scrollLeft += 18; }
    };
    const end = (ev) => {
      if (ev.pointerId !== st.id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (st.over) st.over.classList.remove('tm-cell--over');
      if (st.chip) st.chip.classList.remove('tm-chip--over');
      if (st.ghost) st.ghost.remove();
      document.body.classList.remove('tm-dragging');
      if (!st.moved) return;
      last.current = Date.now();
      const c = ev.type === 'pointerup' ? cellAt(ev.clientX, ev.clientY) : null;
      const ch = ev.type === 'pointerup' ? chipAt(ev.clientX, ev.clientY) : null;
      if (c) drop.current(payload, JSON.parse(c.dataset.cell), ch ? Number(ch.dataset.shift) : null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, []);
  // Depois de arrastar, o toque que sobra não conta como clique
  const justDragged = () => Date.now() - last.current < 350;
  return [start, justDragged];
}

// Grelha de uma área num dia: linhas = horas, colunas = campos (ou uma só), com os lugares de cada hora.
// Com «edit», os nomes arrastam-se (ou toca-se no nome e depois na hora); sem «edit» é só consulta.
function Board({ t, data, area, day, names, clash, edit, wide = false, meId = null }) {
  useWide();
  setOrdem(data.people);
  // Hora atual (Madeira): a linha do turno que está a decorrer fica marcada a laranja suave, só no dia de hoje
  const agora = useNow();
  const eAgora = (m, st) => agora.day === day && agora.min >= m && agora.min < m + st;
  const vols = new Set(data.people.filter((p) => p.volunteer).map((p) => p.id));
  const g = data.grid[area];
  const cols = g.courts.length ? [...g.courts, 0] : [null]; // 0 = descanso
  const rows = [];
  const step = g.step || 60;
  for (let m = g.from; m < g.to; m += step) rows.push(m);
  const list = semDescansoAuto(data).filter((s) => s.day === day && s.area === area);
  // Campos com início ou duração próprios (por exemplo, o campo 3 começa às 10:30 com turnos de 30 min)
  const mix = gridMix(g);
  const inGrid = (s) => {
    if (!mix.mixed) return rows.includes(s.start) && s.end === s.start + step && (g.courts.length ? cols.includes(s.court) : true);
    if (!cols.includes(s.court)) return false;
    const c = s.court === 0 ? { from: mix.minFrom, step: mix.u } : mix.of(s.court);
    return s.start >= c.from && (s.start - c.from) % c.step === 0 && s.end === s.start + c.step;
  };
  const extra = list.filter((s) => !inGrid(s)).sort((a, b) => a.start - b.start);
  // Só nos apanha-bolas: o staff (não os voluntários) está no descanso por omissão em todas as horas
  const autoRest = area === 'ball' ? restPeople(data, day) : [];
  // Uma célula da grelha: um campo (ou o descanso) numa hora, com a duração própria desse campo
  const renderCell = (c, m, st, pos) => {
              const here = list.filter((s) => s.start === m && s.end === m + st && (c == null || s.court === c));
              const free = c === 0 ? 1 : Math.max(0, g.seats - here.length);
              // Descanso automático dos apanha-bolas: quem é do staff e não está em campo nessa hora aparece aqui sozinho
              // Cada pessoa tem sempre o mesmo lugar no descanso; se está em campo nessa hora, o lugar dela fica vazio
              const auto = c === 0 ? autoRest.map((p) => ({ p, fora: list.some((s) => s.personId === p.id && s.court !== 0 && s.start < m + st && m < s.end) })) : [];
              const cell = { area, day, court: c, start: m, step: st };
              return (
                <div
                  key={`${c ?? -1}-${m}`} style={pos} className={`tm-cell${eAgora(m, st) ? ' tm-cell--now' : ''}${c === 0 ? ' tm-cell--rest' : ''}${edit && edit.sel && free ? ' tm-cell--can' : ''}${!free ? ' tm-cell--full' : ''}`}
                  data-cell={edit ? JSON.stringify(cell) : undefined}
                  data-label={c === 0 ? t('team_rest') : undefined}
                  onClick={edit ? () => edit.tapCell(cell) : undefined}
                >
                  {auto.length ? (
                    <span className="tm-auto">
                      {auto.map(({ p, fora }) => (fora ? <span key={p.id} className="tm-auto__gap" aria-hidden="true" /> : (
                        <span
                          key={p.id} className={`tm-chip tm-chip--auto${edit ? ' tm-chip--drag' : ''}${edit && edit.sel === p.id ? ' tm-chip--sel' : ''}${p.id === meId ? ' tm-chip--me' : ''}`} style={(edit && edit.sel === p.id) || p.id === meId ? undefined : tint(p.id)}
                          onPointerDown={edit ? (e) => edit.drag(e, { personId: p.id }, p.name) : undefined}
                          onClick={edit ? (e) => { e.stopPropagation(); edit.pick(p.id); } : undefined}
                        >{p.name}</span>
                      )))}
                    </span>
                  ) : null}
                  {here.map((s) => (
                    <span
                      key={s.id} className={`tm-chip tm-chip--in${(clash && clash.has(s.id)) || (edit && outOfAvail(data, vols, s)) ? ' tm-chip--clash' : ''}${edit ? ' tm-chip--drag' : ''}${s.personId === meId ? ' tm-chip--me' : ''}`}
                      style={(clash && clash.has(s.id)) || (edit && outOfAvail(data, vols, s)) || s.personId === meId ? undefined : tint(s.personId)}
                      title={edit && outOfAvail(data, vols, s) ? t('team_out_avail') : clash && clash.has(s.id) ? t('team_clash') : undefined}
                      data-shift={edit ? s.id : undefined}
                      onPointerDown={edit ? (e) => edit.drag(e, { shiftId: s.id }, names.get(s.personId) || '') : undefined}
                    >
                      <span className="tm-chip__n">{clash && clash.has(s.id) ? '⚠ ' : ''}{names.get(s.personId) || '—'}</span>
                      {edit ? <button type="button" className="tm-chip__x" aria-label={t('team_remove', { name: names.get(s.personId) || '' })} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); edit.remove(s.id); }}>×</button> : null}
                    </span>
                  ))}
                  {Array.from({ length: free }, (_, i) => <span key={`f${i}`} className="tm-free" aria-hidden="true" />)}
                </div>
              );
  };
  return (
    <>
      <div className={wide ? 'tm-scroll' : undefined}>
      {mix.mixed ? (
        <div
          className={`tm-mix${wide ? ' tm-mix--wide tm-board--wide' : ''}${autoRest.length ? ' tm-board--auto' : ''}`}
          style={{ '--seats': g.seats, gridTemplateColumns: wide ? `62px repeat(${g.courts.length}, max-content) max-content` : `50px repeat(${g.courts.length}, minmax(0, 1fr)) minmax(0, 0.7fr)` }}
        >
          <span style={{ gridRow: 1, gridColumn: 1 }} />
          {cols.map((c, i) => <span key={`h${c}`} style={{ gridRow: 1, gridColumn: i + 2 }} className={`tm-colh${c === 0 ? ' tm-colh--rest' : ''}`}>{colLabel(t, c)}{c ? <small className="tm-colh__s">{toTime(mix.of(c).from)} · {mix.of(c).step} min</small> : null}</span>)}
          {mix.rows.map((m, r) => <span key={`t${m}`} className={`tm-hour${eAgora(m, mix.u) ? ' tm-hour--now' : ''}`} style={{ gridRow: r + 2, gridColumn: 1 }}>{toTime(m)}{eAgora(m, mix.u) ? <em className="tm-nowtag">{toTime(agora.min)}</em> : null}</span>)}
          {cols.map((c, i) => {
            const cf = c === 0 ? { from: mix.minFrom, step: mix.u } : mix.of(c);
            const out = [];
            for (let m = cf.from; m + cf.step <= g.to; m += cf.step) {
              out.push(renderCell(c, m, cf.step, { gridColumn: i + 2, gridRow: `${2 + (m - mix.minFrom) / mix.u} / span ${cf.step / mix.u}` }));
            }
            return out;
          })}
        </div>
      ) : (
      <div className={`tm-board${wide ? ' tm-board--wide' : ''}${g.courts.length ? ' tm-board--courts' : ''}${autoRest.length ? ' tm-board--auto' : ''}`} style={{ '--cols': cols.length, '--ccols': Math.max(1, cols.length - 1), '--seats': g.seats }}>
        {g.courts.length ? (
          <div className="tm-row tm-row--head">
            <span />
            {cols.map((c) => <span key={c} className={`tm-colh${c === 0 ? ' tm-colh--rest' : ''}`}>{colLabel(t, c)}</span>)}
          </div>
        ) : null}
        {rows.map((m) => (
          <div key={m} className={`tm-row${eAgora(m, step) ? ' tm-row--now' : ''}`}>
            <span className="tm-hour">{toTime(m)}<small>{toTime(m + step)}</small>{eAgora(m, step) ? <em className="tm-nowtag">{toTime(agora.min)}</em> : null}</span>
            {cols.map((c) => renderCell(c, m, step))}
          </div>
        ))}
      </div>
      )}
      </div>
      {extra.length ? (
        <>
        <h3 className="tm-court__h tm-volh">{t('team_extra_title')}</h3>
        <p className="muted small">{t('team_extra_help')}</p>
        <ul className="mine__list tm-extra">
          {extra.map((s) => (
            <li key={s.id} className="sh-trip tm-shift">
              <span className="sh-trip__time">{toTime(s.start)}<small>{toTime(s.end)}</small></span>
              <span className="sh-trip__route"><Me on={s.personId === meId}>{names.get(s.personId) || '—'}</Me>{s.court != null ? ` · ${colLabel(t, s.court)}` : ''}</span>
              {s.note ? <span className="sh-trip__note muted small">{s.note}</span> : null}
              {edit ? <span className="sh-trip__acts row row--tight"><button type="button" className="btn btn--small btn--danger" onClick={() => edit.remove(s.id)}>{t('team_take_out')}</button></span> : null}
            </li>
          ))}
        </ul>
        </>
      ) : null}
    </>
  );
}

// ---------- Painel do staff ----------
// Folha para imprimir ou guardar em PDF: uma tabela por área (horas nas linhas, um lugar por coluna, células com a
// cor de cada pessoa). No «horário geral» saem as horas de entrada e as três grelhas, uma por página.
function PrintArea({ t, lang, data, day, names, area }) {
  const g = data.grid[area];
  const mix = gridMix(g);
  const step = mix.u;
  const rows = mix.rows;
  const courts = g.courts.length ? g.courts : [null];
  const list = semDescansoAuto(data).filter((s) => s.day === day && s.area === area);
  const auto = area === 'ball' ? restPeople(data, day) : [];
  const hasRest = g.courts.length > 0;
  return (
    <section className="tm-print__area">
      <h1>{t('event')} · {t(`team_area_${area}`)}</h1>
      <p>{dayLabel(day, lang).full} · {t('team_rule_step', { n: step })}</p>
      <table>
        <thead>
          {g.courts.length ? <tr><th />{courts.map((c) => <th key={c} colSpan={g.seats}>{courtLabel(t, c)}</th>)}{hasRest ? <th>{t('team_rest')}</th> : null}</tr> : null}
        </thead>
        <tbody>
          {rows.map((m) => {
            const row = list.filter((s) => s.start < m + step && m < s.end);
            const inCourt = new Set(row.filter((s) => s.court !== 0).map((s) => s.personId));
            const rest = [...auto.filter((p) => !inCourt.has(p.id)).map((p) => p.name), ...row.filter((s) => s.court === 0).map((s) => names.get(s.personId) || '')];
            return (
              <tr key={m}>
                <th className="h">{toTime(m)}</th>
                {courts.map((c) => {
                  const here = row.filter((s) => c == null || s.court === c);
                  return Array.from({ length: g.seats }, (_, i) => {
                    const s1 = here[i];
                    const st = s1 ? tint(s1.personId) : null;
                    return <td key={`${c}-${i}`} style={st ? { background: st.background, color: st.color } : undefined}>{s1 ? names.get(s1.personId) || '' : ''}</td>;
                  });
                })}
                {hasRest ? <td className="r">{rest.join(', ')}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function TeamPrint({ t, lang, data, day, names, what }) {
  setOrdem(data.people);
  const areas = what === 'all' ? SCHED : [what];
  const entries = (data.entries || []).filter((e) => e.day === day).sort((a, b) => a.time - b.time || (names.get(a.personId) || '').localeCompare(names.get(b.personId) || ''));
  const times = [...new Set(entries.map((e) => e.time))];
  return (
    <div className="tm-print">
      {what === 'all' ? (
        <section className="tm-print__area">
          <h1>{t('event')} · {t('team_print_all')}</h1>
          <p>{dayLabel(day, lang).full}</p>
          <h2>{t('team_entry_tab')}</h2>
          {times.length ? (
            <table className="tm-print__entry"><tbody>
              {times.map((tm) => <tr key={tm}><th className="h">{toTime(tm)}</th><td>{entries.filter((e) => e.time === tm).map((e) => names.get(e.personId) || '').join(', ')}</td></tr>)}
            </tbody></table>
          ) : <p>—</p>}
        </section>
      ) : null}
      {areas.map((a) => <PrintArea key={a} t={t} lang={lang} data={data} day={day} names={names} area={a} />)}
    </div>
  );
}

export function TeamStaff({ t, lang, data, run, showToast }) {
  const [sub, setSub] = useState('overview');
  const [day, setDay] = useState(null);
  // Impressão / PDF: 'all' = horário geral; ou uma área ('ball', 'line', 'welcome')
  const [print, setPrint] = useState(null);
  useEffect(() => {
    if (!print) return undefined;
    const done = () => setPrint(null);
    document.body.classList.add('tm-printing');
    window.addEventListener('afterprint', done);
    const id = setTimeout(() => window.print(), 250);
    return () => { clearTimeout(id); window.removeEventListener('afterprint', done); document.body.classList.remove('tm-printing'); };
  }, [print]);
  useEffect(() => { if (data && !day) setDay(firstDay(data)); }, [data, day]);
  const names = useMemo(() => new Map((data ? data.people : []).map((p) => [p.id, p.name])), [data]);
  if (!data || !day) return <p className="muted center">{t('loading')}</p>;
  const hasPeople = data.people.some((p) => p.active);

  return (
    <>
      <div className="seg tm-sub" role="tablist">
        {[['overview', t('team_tab_overview')], ['schedule', t('team_tab_schedule')], ['people', t('team_tab_people')], ...(isOn('caixa') ? [['cash', t('team_tab_cash')]] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={sub === k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{l}</button>
        ))}
      </div>
      {sub !== 'people' ? (
        <DayChips
          days={data.days} lang={lang} value={day} onChange={setDay}
          badge={(d) => (data.shifts.some((s) => s.day === d) ? <span className="dot dot--on" /> : null)}
        />
      ) : null}
      {!hasPeople && sub !== 'people' ? <Notice kind="info">{t('team_add_people_first')}</Notice> : null}
      {sub === 'overview' || sub === 'schedule' ? (
        <div className="tm-printbar no-print">
          <span className="muted small">{t('team_print_label')}</span>
          <button type="button" className="btn btn--small" onClick={() => setPrint('all')}>{t('team_print_all')}</button>
          {/* só as áreas que este torneio usa */}
          {['ball', 'line', 'welcome'].filter((a) => !data.areas || data.areas.includes(a)).map((a) => (
            <button key={a} type="button" className="btn btn--small" onClick={() => setPrint(a)}>{t(`team_area_${a}`)}</button>
          ))}
        </div>
      ) : null}
      {print ? createPortal(<TeamPrint t={t} lang={lang} data={data} day={day} names={names} what={print} />, document.body) : null}
      {sub === 'overview' ? <Overview t={t} data={data} day={day} names={names} /> : null}
      {sub === 'schedule' ? <ScheduleTab t={t} lang={lang} data={data} day={day} names={names} run={run} showToast={showToast} /> : null}
      {sub === 'people' ? <PeopleTab t={t} data={data} run={run} showToast={showToast} /> : null}
      {sub === 'cash' ? <CashTab t={t} lang={lang} data={data} day={day} names={names} run={run} /> : null}
    </>
  );
}

// Palpite no painel (separador próprio): o palpite de quem está no painel, as respostas de todos, a lista, abrir/fechar e a vencedora
function OrgPick({ t, k, run }) {
  const [sel, setSel] = useState('');
  const [ask, setAsk] = useState(false);
  // A resposta do painel fica com o nome do diretor do torneio (no MLO, Luís Jasmins); a equipa responde com o seu código pessoal
  const nm = k.orgName || '';
  const mine = k.orgPicks.find((x) => x.name.toLowerCase() === nm.toLowerCase());
  const send = () => run('POST:/api/staff/team/pick/org', { player: sel }, t('pick_org_done')).then((r) => { if (r) setAsk(false); });
  return (
    <section className="card tm-pick">
      <h2 className="h3">{t('pick_org_title')}</h2>
      <p className="muted small">{nm}</p>
      {k.winner ? null : mine ? (
        <div className="tm-pick__mine">
          <p>{t('pick_mine')}</p>
          <p className="tm-pick__name">{mine.player}</p>
          <p className="muted small">{t('pick_locked')}</p>
        </div>
      ) : (
        <>
          <p className="muted small">{t('pick_help')}</p>
          <label className="field"><span>{t('pick_col_pick')}</span>
            <select value={sel} onChange={(e) => { setSel(e.target.value); setAsk(false); }}>
              <option value="">{t('pick_org_choose')}</option>
              {k.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          {sel && !ask ? <button type="button" className="btn btn--main tm-pick__go" onClick={() => setAsk(true)}>{t('pick_choose', { name: sel })}</button> : null}
          {sel && ask ? (
            <div className="tm-pick__ask">
              <p><strong>{t('pick_sure', { name: sel })}</strong></p>
              <p className="muted small">{t('pick_sure_note')}</p>
              <div className="row row--tight">
                <button type="button" className="btn btn--main" onClick={send}>{t('pick_confirm')}</button>
                <button type="button" className="btn" onClick={() => setAsk(false)}>{t('pick_back')}</button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
export function PickStaff({ t, lang, data, run }) {
  const k = data.pick || { options: [], open: false, winner: '', picks: [], orgPicks: [] };
  const org = k.orgPicks || [];
  const [txt, setTxt] = useState(k.options.join('\n'));
  const [win, setWin] = useState(k.winner || '');
  useEffect(() => { setTxt(k.options.join('\n')); setWin(k.winner || ''); }, [k.options.join('\n'), k.winner]); // eslint-disable-line react-hooks/exhaustive-deps
  // Todas as respostas juntas (equipa e organização), pela ordem em que chegaram
  const all = [...k.picks.map((x) => ({ ...x, kind: 'team' })), ...org.map((x) => ({ ...x, kind: 'org' }))].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const tally = {};
  for (const x of all) tally[x.player] = (tally[x.player] || 0) + 1;
  const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const voted = new Set(k.picks.map((x) => x.personId));
  const missing = data.people.filter((p) => p.active && !voted.has(p.id));
  const when = (iso) => { try { return new Date(iso).toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', { timeZone: tc.tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return iso; } };
  return (
    <>
      <OrgPick t={t} k={{ ...k, orgPicks: org }} run={run} />
      <section className="card">
        <h2 className="h3">{t('pick_list', { n: all.length })}</h2>
        {k.winner ? <p className="tm-pick__winner">{t('pick_winner', { name: k.winner })}</p> : null}
        {ranked.length ? <ul className="tm-pick__tally">{ranked.map(([name, n]) => <li key={name} className={name === k.winner ? 'on' : ''}><span>{name}</span><b>{n}</b></li>)}</ul> : <p className="muted small">{t('pick_none')}</p>}
        {all.length ? (
          <div className="tm-pick__tw"><table className="tm-pick__t">
            <thead><tr><th>{t('pick_col_who')}</th><th>{t('pick_col_pick')}</th><th>{t('pick_col_when')}</th><th /></tr></thead>
            <tbody>{all.map((x) => (
              <tr key={`${x.kind}${x.id}`} className={k.winner && x.player === k.winner ? 'tm-pick__hit' : ''}>
                <td>{x.name}{x.kind === 'org' ? <span className="muted small"> · {t('pick_org_tag')}</span> : null}</td>
                <td>{x.player}</td>
                <td className="muted small">{when(x.at)}</td>
                <td><ConfirmBtn label={t('pick_annul')} confirm={t('pick_annul_q', { name: x.name })} onDo={() => run(x.kind === 'org' ? `DELETE:/api/staff/team/pick/org/${x.id}` : `DELETE:/api/staff/team/pick/${x.id}`, null, t('pick_annulled'))} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : null}
        {missing.length ? <p className="muted small">{t('pick_missing', { n: missing.length, names: missing.map((p) => p.name).join(', ') })}</p> : null}
      </section>
      <section className="card">
        <h2 className="h3">{t('pick_title')}</h2>
        <p className="muted small">{t('pick_staff_help')}</p>
        <p className={`chip ${!k.winner && k.open ? 'chip--ok' : ''}`}>{k.winner ? t('pick_st_done') : k.open ? t('pick_st_open') : t('pick_st_closed')}</p>
        <div className="row row--tight">
          {k.open ? <button type="button" className="btn btn--small" onClick={() => run('POST:/api/staff/team/pick', { open: false }, t('pick_closed_ok'))}>{t('pick_close')}</button>
            : <button type="button" className="btn btn--small btn--main" disabled={!k.options.length || !!k.winner} onClick={() => run('POST:/api/staff/team/pick', { open: true }, t('pick_opened_ok'))}>{t('pick_open')}</button>}
        </div>
      </section>
      <section className="card">
        <h3 className="h3">{t('pick_options')}</h3>
        <p className="muted small">{t('pick_options_help')}</p>
        <label className="field"><span>{t('pick_options_label', { n: txt.split('\n').map((x) => x.trim()).filter(Boolean).length })}</span>
          <textarea rows={Math.min(16, Math.max(5, txt.split('\n').length + 1))} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder={t('pick_options_ph')} />
        </label>
        <button type="button" className="btn btn--small btn--main" onClick={() => run('POST:/api/staff/team/pick', { options: txt }, t('saved'))}>{t('save')}</button>
      </section>
      <section className="card">
        <h3 className="h3">{t('pick_winner_title')}</h3>
        <p className="muted small">{t('pick_winner_help')}</p>
        <label className="field"><span>{t('pick_winner_label')}</span>
          <select value={win} onChange={(e) => setWin(e.target.value)}>
            <option value="">{t('pick_winner_none')}</option>
            {k.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn--small btn--main" disabled={win === (k.winner || '')} onClick={() => run('POST:/api/staff/team/pick', { winner: win }, t('saved'))}>{t('save')}</button>
      </section>
    </>
  );
}

// Hora de entrada de cada pessoa no dia: nem todos entram à mesma hora.
// Grelha de horas (de 30 em 30 min, ou o que se escolher nas opções): arrasta-se o nome para a hora a que entra.
function EntryTab({ t, lang, data, day, run }) {
  const [all, setAll] = useState('09:00');
  const [sel, setSel] = useState(null);
  const g = data.grid.entry;
  const step = g.step || 30;
  const cur = new Map((data.entries || []).filter((e) => e.day === day).map((e) => [e.personId, e.time]));
  const names = new Map(data.people.map((p) => [p.id, p.name]));
  // Linhas: o ritmo normal da grelha, mais as horas acrescentadas à mão (08:45, 09:15…) e as horas que já alguém tem neste dia
  const base = [];
  for (let m = g.from; m < g.to; m += step) base.push(m);
  const extra = g.extra || [];
  const rows = [...new Set([...base, ...extra, ...cur.values()])].sort((a, b) => a - b);
  const [nova, setNova] = useState('08:45');
  const novaMin = () => { const [h, m] = nova.split(':').map(Number); return h * 60 + m; };
  const saveExtra = (list, ok) => run('POST:/api/staff/team/grid', { area: 'entry', from: g.from, to: g.to, step, extra: list }, ok);
  const setTime = (ids, time, ok) => run('POST:/api/staff/team/entry', { day, time, personIds: ids }, ok || t('saved'));
  const [drag, justDragged] = useDrag((payload, cell) => { if (cur.get(payload.personId) !== cell.time) setTime([payload.personId], cell.time, t('team_entry_set', { name: names.get(payload.personId) || '', time: toTime(cell.time) })); });
  const groups = [[t('team_profile'), data.people.filter((p) => p.active && !p.volunteer && !cur.has(p.id))], [t('team_volunteers'), data.people.filter((p) => p.active && p.volunteer && !cur.has(p.id))]];
  const chip = (id, tm) => (
    <span key={id} className="tm-chip tm-chip--in tm-chip--drag" onPointerDown={(e) => drag(e, { personId: id }, names.get(id) || '')}>
      <span className="tm-chip__n">{names.get(id) || '—'}</span>
      <button type="button" className="tm-chip__x" aria-label={t('team_remove', { name: names.get(id) || '' })} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setTime([id], null, t('team_removed')); }}>×</button>
    </span>
  );
  const allMin = () => { const [h, m] = all.split(':').map(Number); return h * 60 + m; };
  return (
    <>
      <section className="card tm-names">
        <div className="row row--between"><h2 className="h3">{t('team_entry_tab')} · {dayLabel(day, lang).full}</h2><span className="muted small">{t('team_entry_n', { n: cur.size })} · {t('team_rule_step', { n: step })}</span></div>
        <p className="muted small">{sel ? t('team_hint_sel', { name: names.get(sel) || '' }) : t('team_entry_help')}</p>
        {groups.map(([title, list]) => (list.length ? (
          <div key={title}>
            <h3 className="tm-court__h tm-volh">{title} · {t('team_entry_todo', { n: list.length })}</h3>
            <div className="tm-pool">
              {list.map((p) => {
                const av = p.volunteer ? availOf(data, p.id, day) : null;
                return (
                  <button
                    key={p.id} type="button" className={`tm-chip tm-chip--drag${sel === p.id ? ' tm-chip--sel' : ''}${av && !av.length ? ' tm-chip--off' : ''}`} aria-pressed={sel === p.id}
                    onPointerDown={(e) => drag(e, { personId: p.id }, p.name)}
                    onClick={() => { if (!justDragged()) setSel(sel === p.id ? null : p.id); }}
                  >
                    <span className="tm-chip__n">{p.name}</span>
                    {av ? <span className="tm-chip__av">{av.length ? availText(t, av) : t('team_av_none')}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null))}
        {!groups[0][1].length && !groups[1][1].length ? <p className="muted small">{t('team_entry_all_set')}</p> : null}
      </section>
      <section className="card">
        <GridOptions t={t} data={data} area="entry" run={run} />
        <div className="tm-board" style={{ '--cols': 1 }}>
          {rows.map((m) => {
            const here = [...cur].filter(([, tm]) => tm === m).sort((a, b) => a[1] - b[1] || (names.get(a[0]) || '').localeCompare(names.get(b[0]) || ''));
            return (
              <div key={m} className="tm-row">
                <span className={`tm-hour${base.includes(m) ? '' : ' tm-hour--extra'}`}>{toTime(m)}
                  {extra.includes(m) && !here.length ? <button type="button" className="tm-hour__x" aria-label={t('team_entry_hour_del', { time: toTime(m) })} onClick={() => saveExtra(extra.filter((x) => x !== m), t('team_entry_hour_gone', { time: toTime(m) }))}>×</button> : null}
                </span>
                <div
                  className={`tm-cell tm-cell--many${sel ? ' tm-cell--can' : ''}`} data-cell={JSON.stringify({ time: m })}
                  onClick={() => { if (!justDragged() && sel) { const id = sel; setSel(null); setTime([id], m, t('team_entry_set', { name: names.get(id) || '', time: toTime(m) })); } }}
                >
                  {here.map(([id, tm]) => chip(id, tm))}
                  {!here.length ? <span className="tm-free" aria-hidden="true" /> : null}
                </div>
              </div>
            );
          })}
        </div>
        <div className="row tm-entry-all">
          <label className="field field--inline"><span>{t('team_entry_hour_add')}</span><input type="time" step="300" value={nova} onChange={(e) => setNova(e.target.value)} /></label>
          <button type="button" className="btn btn--small" disabled={!nova || rows.includes(novaMin()) || novaMin() % 5 !== 0} onClick={() => saveExtra([...extra, novaMin()], t('team_entry_hour_added', { time: nova }))}>{t('team_entry_hour_btn')}</button>
        </div>
        <p className="muted small">{t('team_entry_hour_help')}</p>
        <div className="row tm-entry-all">
          <label className="field field--inline"><span>{t('team_entry_all')}</span><input type="time" step="300" value={all} onChange={(e) => setAll(e.target.value)} /></label>
          <ConfirmBtn cls="btn btn--small" label={t('team_entry_apply')} confirm={t('team_entry_apply_confirm')} onDo={() => setTime(data.people.filter((p) => p.active && !p.volunteer).map((p) => p.id), allMin())} />
        </div>
      </section>
    </>
  );
}

function GridOptions({ t, data, area, run }) {
  const g = data.grid[area];
  const [f, setF] = useState(g);
  useEffect(() => { setF(data.grid[area]); }, [data, area]);
  // Horas de entrada: de 15 em 15 min (08:45, 09:15…); nas outras grelhas, à hora certa
  const hours = area === 'entry' ? Array.from({ length: 73 }, (_, i) => 6 * 60 + i * 15) : Array.from({ length: 19 }, (_, i) => (6 + i) * 60);
  const withCourts = byCourt(data, area);
  return (
    <details className="tools tm-opts">
      <summary>{t('team_opts')} · {t('team_opts_now', { from: toTime(g.from), to: toTime(g.to), n: g.step || 60 })}</summary>
      <div className="tm-grid">
        <label className="field"><span>{t('team_opts_from')}</span>
          <select value={f.from} onChange={(e) => setF({ ...f, from: Number(e.target.value) })}>{hours.slice(0, -1).map((m) => <option key={m} value={m}>{toTime(m)}</option>)}</select>
        </label>
        <label className="field"><span>{t('team_opts_to')}</span>
          <select value={f.to} onChange={(e) => setF({ ...f, to: Number(e.target.value) })}>{hours.slice(1).map((m) => <option key={m} value={m}>{toTime(m)}</option>)}</select>
        </label>
        <label className="field"><span>{t('team_opts_step')}</span>
          <select value={f.step || 60} onChange={(e) => setF({ ...f, step: Number(e.target.value) })}>{[30, 45, 60, 90].map((n) => <option key={n} value={n}>{t('team_opts_every', { n })}</option>)}</select>
        </label>
        {area !== 'entry' ? (
          <label className="field"><span>{withCourts ? t('team_opts_seats_court') : t('team_opts_seats')}</span>
            <select value={f.seats} onChange={(e) => setF({ ...f, seats: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
        ) : null}
      </div>
      {withCourts ? (
        <div className="tools__row">
          <span className="tools__lab">{t('team_opts_courts')}</span>
          <div className="checks">
            {data.courts.map((c) => {
              const on = f.courts.includes(c);
              return <button key={c} type="button" className={`pill${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setF({ ...f, courts: on ? f.courts.filter((x) => x !== c) : [...f.courts, c].sort((a, b) => a - b) })}>{courtLabel(t, c)}</button>;
            })}
          </div>
        </div>
      ) : null}
      {withCourts ? (
        <div className="tm-per">
          <span className="tools__lab">{t('team_opts_per')}</span>
          {f.courts.map((c) => {
            const pc = (f.per || {})[c] || {};
            const setPc = (k, v) => { const per = { ...(f.per || {}) }; const n = { ...(per[c] || {}) }; if (v === '') delete n[k]; else n[k] = Number(v); if (Object.keys(n).length) per[c] = n; else delete per[c]; setF({ ...f, per }); };
            return (
              <div key={c} className="tm-per__row">
                <strong>{courtLabel(t, c)}</strong>
                <label className="field field--inline"><span>{t('team_opts_from')}</span>
                  <select value={pc.from ?? ''} onChange={(e) => setPc('from', e.target.value)}>
                    <option value="">{t('team_opts_same', { v: toTime(f.from) })}</option>
                    {Array.from({ length: Math.max(0, (f.to - f.from) / 15) }, (_, i) => f.from + i * 15).filter((m) => m !== f.from).map((m) => <option key={m} value={m}>{toTime(m)}</option>)}
                  </select>
                </label>
                <label className="field field--inline"><span>{t('team_opts_step')}</span>
                  <select value={pc.step ?? ''} onChange={(e) => setPc('step', e.target.value)}>
                    <option value="">{t('team_opts_same', { v: `${f.step || 60} min` })}</option>
                    {[30, 45, 60, 90, 120].filter((n) => n !== (f.step || 60)).map((n) => <option key={n} value={n}>{t('team_opts_every', { n })}</option>)}
                  </select>
                </label>
              </div>
            );
          })}
        </div>
      ) : null}
      <button type="button" className="btn btn--small btn--main" disabled={f.to <= f.from || (withCourts && !f.courts.length)} onClick={() => run('POST:/api/staff/team/grid', { area, ...f }, t('saved'))}>{t('save')}</button>
    </details>
  );
}

function ScheduleTab({ t, lang, data, day, names, run, showToast }) {
  const [area, setArea] = useState('line');
  const [entry, setEntry] = useState(false);
  const [sel, setSel] = useState(null); // nome escolhido com um toque, à espera da hora
  const [all, setAll] = useState(false);
  const [one, setOne] = useState(''); // apanha-bolas só para o dia escolhido
  setOrdem(data.people);
  // Vista da grelha: lista (lugares empilhados, boa para telemóvel) ou tabela (lugares lado a lado, como no Excel)
  const [wide, setWide] = useState(() => { const v = store.get('mlo_team_wide'); return v == null ? (typeof window !== 'undefined' && window.innerWidth >= 900) : v === '1'; });
  const setWideV = (v) => { setWide(v); store.set('mlo_team_wide', v ? '1' : '0'); };
  // Listas de nomes recolhidas numa barra (fica guardado neste aparelho até voltar a abrir)
  const [fold, setFold] = useState(() => ({ p: store.get('mlo_team_fold_p') === '1', v: store.get('mlo_team_fold_v') === '1' }));
  const toggle = (k) => setFold((f) => { const n = { ...f, [k]: !f[k] }; store.set(`mlo_team_fold_${k}`, n[k] ? '1' : '0'); return n; });
  const [only, setOnly] = useState('');
  const [copyTo, setCopyTo] = useState('');
  const clash = useMemo(() => overlaps(semDescansoAuto(data)), [data]);
  const link = `${location.origin}/equipa`;
  const g = data.grid[area];

  function place(personId, cell) {
    return run('POST:/api/staff/team/shifts', { day: cell.day, area: cell.area, personId, start: cell.start, end: cell.start + (cell.step || data.grid[cell.area].step || 60), court: cell.court }, t('team_placed', { name: names.get(personId) || '', time: toTime(cell.start) }));
  }
  const [drag, justDragged] = useDrag((payload, cell, onShift) => {
    // Largar em cima de um nome já marcado: da lista substitui essa pessoa; da grelha troca as duas de lugar
    const alvo = onShift ? data.shifts.find((x) => x.id === onShift) : null;
    if (alvo && payload.personId) {
      if (alvo.personId !== payload.personId) run(`PATCH:/api/staff/team/shifts/${alvo.id}`, { personId: payload.personId }, t('team_replaced', { a: names.get(payload.personId) || '', b: names.get(alvo.personId) || '' }));
      return;
    }
    if (alvo && payload.shiftId) {
      const de = data.shifts.find((x) => x.id === payload.shiftId);
      if (de && de.id !== alvo.id && de.personId !== alvo.personId) run('POST:/api/staff/team/shifts/swap', { a: de.id, b: alvo.id }, t('team_swapped', { a: names.get(de.personId) || '', b: names.get(alvo.personId) || '' }));
      return;
    }
    // O staff dos apanha-bolas já está no descanso sozinho: largar lá não cria nada (para sair de um campo, é o ✕)
    const pid = payload.personId || (data.shifts.find((x) => x.id === payload.shiftId) || {}).personId;
    const pp = data.people.find((x) => x.id === pid);
    if (cell.area === 'ball' && cell.court === 0 && pp && pp.area === 'ball' && (!pp.volunteer || pp.onlyDay === cell.day)) { showToast(t('team_rest_auto')); return; }
    if (payload.personId) place(payload.personId, cell);
    else if (payload.shiftId) {
      // Arrastar um nome que já está na grelha replica-o na nova hora: o turno de origem fica; só sai com o X
      const s = data.shifts.find((x) => x.id === payload.shiftId);
      const ja = s && data.shifts.some((x) => x.personId === s.personId && x.day === cell.day && x.area === cell.area && x.start === cell.start && (x.court || null) === (cell.court || null));
      if (s && !ja) place(s.personId, cell);
    }
  });
  const edit = {
    sel,
    drag,
    tapCell: (cell) => { if (!justDragged() && sel) place(sel, cell); },
    pick: (id) => { if (!justDragged()) setSel(sel === id ? null : id); },
    remove: (id) => run(`DELETE:/api/staff/team/shifts/${id}`, null, t('team_removed')),
  };

  // Áreas sem pessoas próprias (welcome desk, staff fora) mostram logo toda a equipa
  // Os voluntários só aparecem nos apanha-bolas, num grupo à parte, com a disponibilidade do dia à frente
  const staffPeople = data.people.filter((p) => p.active && !p.volunteer);
  const own = staffPeople.filter((p) => p.area === area);
  const pool = all || !own.length ? staffPeople : own;
  const vols = new Set(data.people.filter((p) => p.volunteer).map((p) => p.id));
  const volPool = area === 'ball' ? data.people.filter((p) => p.active && p.volunteer && (!p.onlyDay || p.onlyDay === day))
    .map((p) => ({ p, av: availOf(data, p.id, day) })).sort((a, b) => (b.av.length ? 1 : 0) - (a.av.length ? 1 : 0) || a.p.name.localeCompare(b.p.name)) : [];
  const wrong = data.shifts.filter((s) => s.day === day && s.area === area && outOfAvail(data, vols, s)).sort((a, b) => a.start - b.start);
  // A mesma pessoa duas vezes na mesma linha (mesma hora), em campos diferentes ou no descanso: alerta
  const dups = (() => {
    const lugar = (x) => (isRest(data, x) ? t('team_rest') : (x.court ? `${t('court')} ${x.court}` : t(`team_area_${area}`)));
    const mine = semDescansoAuto(data).filter((q) => q.day === day && q.area === area).sort((a, b) => a.start - b.start);
    const by = new Map();
    for (const x of mine) for (const y of mine) {
      if (x.id >= y.id || x.personId !== y.personId || !(x.start < y.end && y.start < x.end)) continue;
      const start = Math.max(x.start, y.start);
      const k = `${x.personId}-${start}`;
      if (!by.has(k)) by.set(k, { personId: x.personId, start, where: [] });
      for (const w of [lugar(x), lugar(y)]) if (!by.get(k).where.includes(w)) by.get(k).where.push(w);
    }
    return [...by.values()].sort((a, b) => a.start - b.start);
  })();
  const chipBtn = (p, extra) => {
    const n = countDay(p.id);
    return (
      <button
        key={p.id} type="button" className={`tm-chip tm-chip--drag${sel === p.id ? ' tm-chip--sel' : ''}${extra && !extra.length ? ' tm-chip--off' : ''}`} aria-pressed={sel === p.id}
        style={sel === p.id ? undefined : tint(p.id)}
        onPointerDown={(e) => drag(e, { personId: p.id }, p.name)}
        onClick={() => { if (!justDragged()) setSel(sel === p.id ? null : p.id); }}
      >
        <span className="tm-chip__n">{p.name}</span>
        {extra ? <span className="tm-chip__av">{extra.length ? availText(t, extra) : t('team_av_none')}</span> : null}
        {n ? <span className="tm-chip__c">{n}</span> : null}
      </button>
    );
  };
  const countDay = (id) => data.shifts.filter((s) => s.personId === id && s.day === day).length;

  function copyText() {
    const lines = [`${t('event')} — ${dayLabel(day, lang).full}`, ''];
    for (const a of SCHED) {
      const l = data.shifts.filter((s) => s.day === day && s.area === a).sort((x, y) => (x.court || 99) - (y.court || 99) || x.start - y.start);
      if (!l.length) continue;
      lines.push(t(`team_area_${a}`).toUpperCase());
      let court = -1;
      const byHour = new Map();
      for (const s of l) {
        const k = `${s.court || 0}-${s.start}-${s.end}`;
        if (!byHour.has(k)) byHour.set(k, { s, who: [] });
        byHour.get(k).who.push(names.get(s.personId) || '');
      }
      for (const { s, who } of byHour.values()) {
        if (byCourt(data, a) && s.court !== court) { court = s.court; lines.push(`${colLabel(t, court)}:`); }
        lines.push(`${toTime(s.start)}–${toTime(s.end)} ${who.join(', ')}`);
      }
      lines.push('');
    }
    if (lines.length < 3) { showToast(t('team_no_shifts')); return; }
    navigator.clipboard.writeText(lines.join('\n').trim()).then(() => showToast(t('team_copied')), () => showToast(t('team_copy_failed')));
  }
  const mine = only ? data.shifts.filter((s) => s.personId === Number(only)).sort((a, b) => sortKey(a).localeCompare(sortKey(b))) : [];

  return (
    <>
      <div className="tm-areas" role="tablist">
        {SCHED.map((a) => (
          <button key={a} type="button" role="tab" aria-selected={area === a && !entry} className={`pill${area === a && !entry ? ' on' : ''}`} onClick={() => { setArea(a); setEntry(false); setSel(null); }}>{t(`team_area_${a}`)}</button>
        ))}
        <button type="button" role="tab" aria-selected={entry} className={`pill${entry ? ' on' : ''}`} onClick={() => { setEntry(true); setSel(null); }}>{t('team_entry_tab')}</button>
      </div>
      {entry ? <EntryTab t={t} lang={lang} data={data} day={day} run={run} /> : null}
      <div hidden={entry} className="tm-stack">

      <section className="card tm-names">
        <div className="row row--between">
          <h2 className="h3">{t(`team_area_${area}`)} · {dayLabel(day, lang).full}</h2>
          <span className="muted small">{`${byCourt(data, area) ? t('team_rule_court', { n: g.seats }) : t('team_rule', { n: g.seats })} · ${t('team_rule_step', { n: g.step || 60 })}`}</span>
        </div>
        <p className="muted small">{sel ? t('team_hint_sel', { name: names.get(sel) || '' }) : t('team_hint')}</p>
        <button type="button" className="tm-fold" aria-expanded={!fold.p} onClick={() => toggle('p')}>
          <span className="tm-fold__a" aria-hidden="true">{fold.p ? '▸' : '▾'}</span>{t(`team_area_${area}`)} · {t('team_n_people', { n: pool.length })}
        </button>
        {fold.p ? null : (pool.length ? <div className="tm-pool">{pool.map((p) => chipBtn(p))}</div> : <p className="muted small">{t('team_no_people')}</p>)}
        {area === 'ball' ? (
          <button type="button" className="tm-fold" aria-expanded={!fold.v} onClick={() => toggle('v')}>
            <span className="tm-fold__a" aria-hidden="true">{fold.v ? '▸' : '▾'}</span>{t('team_volunteers')} · {t('team_vol_day', { n: volPool.filter((x) => x.av.length).length })}
          </button>
        ) : null}
        {volPool.length && !fold.v ? <div className="tm-pool">{volPool.map(({ p, av }) => chipBtn(p, av))}</div> : null}
        {area === 'ball' && !fold.v ? (
          <form className="tm-oneday" onSubmit={(e) => { e.preventDefault(); const name = one.trim(); if (!name) return; run('POST:/api/staff/team/people', { people: [{ name, area: 'ball', volunteer: true, onlyDay: day }] }).then((r) => { if (r) { setOne(''); showToast(r.added ? t('team_oneday_ok', { name, day: dayLabel(day, lang).full }) : t('team_oneday_dup', { name })); } }); }}>
            <label className="field"><span>{t('team_oneday_label', { day: dayLabel(day, lang).full })}</span>
              <input value={one} maxLength={80} onChange={(e) => setOne(e.target.value)} placeholder={t('team_oneday_ph')} />
            </label>
            <button type="submit" className="btn btn--small btn--main" disabled={!one.trim()}>{t('team_oneday_btn')}</button>
          </form>
        ) : null}
        {own.length ? <label className="check tm-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('team_show_all')}</label> : null}
      </section>

      {dups.length ? (
        <Notice>{t('team_dup_list')} {dups.map((d) => `${names.get(d.personId) || ''} ${toTime(d.start)} (${d.where.join(' + ')})`).join(' · ')}</Notice>
      ) : null}
      {wrong.length ? (
        <Notice>{t('team_out_list')} {wrong.map((x) => `${names.get(x.personId) || ''} ${toTime(x.start)}`).join(' · ')}</Notice>
      ) : null}
      <section className="card">
        <GridOptions t={t} data={data} area={area} run={run} />
        <div className="seg tm-view" role="tablist">
          <button type="button" role="tab" aria-selected={!wide} className={wide ? '' : 'on'} onClick={() => setWideV(false)}>{t('team_view_list')}</button>
          <button type="button" role="tab" aria-selected={wide} className={wide ? 'on' : ''} onClick={() => setWideV(true)}>{t('team_view_table')}</button>
        </div>
        {wide ? <p className="muted small">{t('team_view_table_help')}</p> : null}
        <Board t={t} data={data} area={area} day={day} names={names} clash={clash} edit={edit} wide={wide} />
      </section>
      </div>

      <details className="card tools">
        <summary>{t('team_tools')}</summary>
        <div className="tools__row">
          <button type="button" className="btn btn--small" onClick={copyText}>{t('team_copy_text')}</button>
        </div>
        <div className="tools__row tools__copy">
          <label className="field field--inline"><span>{t('team_copy_to')}</span>
            <select value={copyTo} onChange={(e) => setCopyTo(e.target.value)}>
              <option value="">—</option>
              {data.days.filter((d) => d !== day).map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}
            </select>
          </label>
          <ConfirmBtn
            cls="btn btn--small" label={t('team_copy_day')} confirm={t('team_copy_day_confirm')}
            onDo={() => { if (copyTo) run('POST:/api/staff/team/shifts/copy', { from: day, to: copyTo }, t('done')); }}
          />
          <p className="muted small">{t('team_copy_help')}</p>
        </div>
        <div className="tools__row tools__copy">
          <label className="field"><span>{t('team_only_person')}</span>
            <PersonSelect t={t} people={data.people} value={only} onChange={setOnly} empty={t('team_choose')} />
          </label>
          {only ? (
            mine.length ? (
              <ul className="mine__list">
                {mine.map((s) => (
                  <li key={s.id} className="sh-trip tm-shift">
                    <span className="sh-trip__time">{toTime(s.start)}<small>{toTime(s.end)}</small></span>
                    <span className="sh-trip__route">{dayLabel(s.day, lang).full} · {where(t, data, s)}{clash.has(s.id) ? <span className="chip tm-clash">{t('team_clash')}</span> : null}</span>
                    <span className="sh-trip__acts row row--tight"><button type="button" className="btn btn--small btn--danger" onClick={() => edit.remove(s.id)}>{t('team_take_out')}</button></span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">{t('team_mine_none')}</p>
          ) : null}
        </div>
      </details>

      <section className="card">
        <h2 className="h3">{t('team_link_title')}</h2>
        <p className="muted small">{t('team_link_help')}</p>
        <p className="tm-code"><span>{link}</span><code className="plist__code">{data.code}</code></p>
        <div className="row row--tight">
          <button type="button" className="btn btn--small" onClick={() => navigator.clipboard.writeText(`${t('team_link_msg')}\n${link}\n${t('team_code_label')}: ${data.code}`).then(() => showToast(t('team_copied')), () => showToast(t('team_copy_failed')))}>{t('team_link_copy')}</button>
          <ConfirmBtn cls="btn btn--small" label={t('new_code')} confirm={t('team_new_code_confirm')} onDo={() => run('POST:/api/staff/team/code', {}, t('done'))} />
        </div>
      </section>
    </>
  );
}

// Convite para enviar por WhatsApp: a ligação já leva o código, por isso a pessoa entra só com um toque
// Texto por omissão (o diretor de prova pode mudá-lo no separador «Convites» do painel)
export function teamInviteDefault(t) {
  return [t('team_inv_hi', { name: '{nome}' }), t('team_inv_what'), '', `${t('team_inv_link')} {link}`, '', t('team_inv_see'), t('team_inv_code', { code: '{codigo}', site: `${location.origin}${href('')}` })].join('\n');
}
function inviteText(t, p) {
  return fillInvite('team', teamInviteDefault(t), p, `${location.origin}${href('/equipa')}#${p.code}`);
}
function InviteBtn({ t, p, showToast }) {
  return (
    <button
      type="button" className="btn btn--small btn--main"
      onClick={() => navigator.clipboard.writeText(inviteText(t, p)).then(() => showToast(t('team_inv_copied', { name: p.name })), () => showToast(t('team_copy_failed')))}
    >{t('team_inv_btn')}</button>
  );
}

function guessArea(s) {
  const x = (s || '').toLowerCase();
  if (/welcome|rece|desk/.test(x)) return 'welcome';
  if (/linha|line|ju[ií]z|rbitr/.test(x)) return 'line';
  if (/bola|ball|apanha/.test(x)) return 'ball';
  if (/driver|motorista|condutor/.test(x)) return 'driver';
  if (/fora|outside|staff|log[ií]st|transp/.test(x)) return 'outside';
  return null;
}

function PeopleTab({ t, data, run, showToast }) {
  const [txt, setTxt] = useState('');
  const [editing, setEditing] = useState(null);
  const [nm, setNm] = useState('');
  const [vol, setVol] = useState(false);
  const areas = data.peopleAreas || data.areas;
  const copyCodes = () => {
    const txtAll = data.people.filter((p) => p.active).map((p) => `${p.name}: ${p.code}`).join('\n');
    navigator.clipboard.writeText(`${location.origin}${href('/equipa')}\n${txtAll}`).then(() => showToast(t('team_copied')), () => showToast(t('team_copy_failed')));
  };
  const [area, setArea] = useState('welcome');
  function add() {
    const people = txt.split('\n').map((l) => {
      const parts = l.split(/[;\t]/).map((x) => x.trim());
      const name = (parts[0] || '').replace(/^[-•*\d.)\s]+/, '').trim();
      let a = null; let phone = '';
      for (const x of parts.slice(1)) { if (/^[+\d][\d\s]{5,}$/.test(x)) phone = x; else if (!a) a = guessArea(x); }
      return vol ? { name, area: 'ball', phone, volunteer: true } : { name, area: a || area, phone };
    }).filter((p) => p.name);
    run('POST:/api/staff/team/people', { people }).then((r) => { if (r) setTxt(''); });
  }
  return (
    <>
      <section className="card">
        <h2 className="h3">{t('team_add_people')}</h2>
        <p className="muted small">{t('team_add_people_help')}</p>
        <textarea rows={5} value={txt} onChange={(e) => setTxt(e.target.value)} />
        <div className="row">
          <label className="field field--inline"><span>{t('team_default_area')}</span>
            <select value={area} onChange={(e) => setArea(e.target.value)}>{areas.map((a) => <option key={a} value={a}>{t(`team_area_${a}`)}</option>)}</select>
          </label>
          <button type="button" className="btn btn--main" disabled={!txt.trim()} onClick={add}>{t('add')}</button>
        </div>
        <label className="check"><input type="checkbox" checked={vol} onChange={(e) => setVol(e.target.checked)} />{t('team_vol_check')}</label>
      </section>
      {/* texto do convite de WhatsApp, logo antes dos códigos */}
      <InviteBox t={t} showToast={showToast} kind="team" def={teamInviteDefault(t)} sample={data.people.find((p) => p.active)} />
      <section className="card">
        <p className="muted small">{t('team_codes_help')}</p>
        <button type="button" className="btn btn--small" onClick={copyCodes} disabled={!data.people.length}>{t('team_codes_copy')}</button>
      </section>
      {areas.map((a) => {
        const l = data.people.filter((p) => p.area === a && !p.volunteer);
        return (
          <section key={a} className="card">
            <div className="row row--between"><h2 className="h3">{t(`team_area_${a}`)}</h2><span className="muted small">{t('team_n_people', { n: l.filter((p) => p.active).length })}</span></div>
            {l.length ? (
              <ul className="plist">
                {l.map((p) => (
                  <li key={p.id} className={p.active ? '' : 'off'}>
                    {editing === p.id ? (
                      <span className="row row--tight">
                        <input value={nm} onChange={(e) => setNm(e.target.value)} />
                        <button type="button" className="btn btn--small btn--main" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { name: nm }, t('saved')).then((r) => { if (r) setEditing(null); })}>{t('save')}</button>
                      </span>
                    ) : (
                      <button type="button" className="plist__name link" onClick={() => { setEditing(p.id); setNm(p.name); }}>{p.name}{p.phone ? <span className="muted small"> · {p.phone}</span> : null}</button>
                    )}
                    <code className="plist__code">{p.code}</code>
                    <span className="row row--tight">
                      <InviteBtn t={t} p={p} showToast={showToast} />
                      <select className="tm-area" value={p.area} aria-label={t('team_area')} onChange={(e) => run(`PATCH:/api/staff/team/people/${p.id}`, { area: e.target.value }, t('saved'))}>
                        {areas.map((x) => <option key={x} value={x}>{t(`team_area_${x}`)}</option>)}
                      </select>
                      <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { newCode: true }, t('saved'))}>{t('new_code')}</button>
                      {a === 'ball' ? <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { volunteer: true }, t('saved'))}>{t('team_to_vol')}</button> : null}
                      {a !== 'driver' ? <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { shuttle: !p.shuttle }, t('saved'))}>{p.shuttle ? t('team_sh_on') : t('team_sh_off')}</button> : null}
                      <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { active: !p.active }, t('saved'))}>{p.active ? t('deactivate') : t('activate')}</button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">{t('team_no_people')}</p>}
          </section>
        );
      })}
      <section className="card">
        <div className="row row--between"><h2 className="h3">{t('team_volunteers')}</h2><span className="muted small">{t('team_n_people', { n: data.people.filter((p) => p.volunteer && p.active).length })}</span></div>
        <p className="muted small">{t('team_vol_help')}</p>
        {data.people.some((p) => p.volunteer) ? (
          <ul className="plist">
            {data.people.filter((p) => p.volunteer).map((p) => <VolRow key={p.id} t={t} data={data} p={p} run={run} showToast={showToast} />)}
          </ul>
        ) : <p className="muted small">{t('team_no_people')}</p>}
      </section>
    </>
  );
}

function VolRow({ t, data, p, run, showToast }) {
  const init = () => Object.fromEntries(data.days.map((d) => [d, availInput(availOf(data, p.id, d))]));
  const [f, setF] = useState(init);
  useEffect(() => { setF(init()); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const has = data.days.filter((d) => availOf(data, p.id, d).length);
  return (
    <li className={p.active ? '' : 'off'}>
      <span>{p.name}{p.onlyDay ? <span className="chip tm-onlyday">{t('team_oneday_tag', { day: dayLabel(p.onlyDay, 'pt').full })}</span> : null}</span>
      <code className="plist__code">{p.code}</code>
      <InviteBtn t={t} p={p} showToast={showToast} />
      <span className="muted small tm-volsum">{has.length ? has.map((d) => `${Number(d.slice(8))}: ${availText(t, availOf(data, p.id, d))}`).join(' · ') : t('team_av_never')}</span>
      <details className="tm-avail">
        <summary>{t('team_av_edit')}</summary>
        <div className="tm-avail__grid">
          {data.days.map((d) => (
            <label key={d} className="field"><span>{dayLabel(d, 'pt').full}</span>
              <input value={f[d]} onChange={(e) => setF({ ...f, [d]: e.target.value })} placeholder="—" />
            </label>
          ))}
        </div>
        <div className="row row--tight">
          <button type="button" className="btn btn--small btn--main" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { avail: f }, t('saved'))}>{t('save')}</button>
          <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { newCode: true }, t('saved'))}>{t('new_code')}</button>
          <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { volunteer: false }, t('saved'))}>{t('team_to_staff')}</button>
          <button type="button" className="btn btn--small" onClick={() => run(`PATCH:/api/staff/team/people/${p.id}`, { active: !p.active }, t('saved'))}>{p.active ? t('deactivate') : t('activate')}</button>
        </div>
      </details>
    </li>
  );
}

// Histórico da caixa do welcome desk: quem registou, quando, se foi ao entrar ou ao sair, e o valor.
// Avisa a vermelho quando o valor de uma entrada não bate com o registo anterior.
function CashHistory({ t, lang, data, names, onRemove }) {
  const all = data.cash || [];
  if (!all.length) return <p className="muted small">{t('team_cash_none')}</p>;
  const days = [...new Set(all.map((c) => c.day))].sort().reverse();
  return days.map((d) => (
    <div key={d} className="tm-cashday">
      <h3 className="tm-court__h">{dayLabel(d, lang).full}</h3>
      <ul className="tm-cash">
        {all.filter((c) => c.day === d).reverse().map((c) => {
          const i = all.indexOf(c);
          const prev = i > 0 ? all[i - 1] : null;
          let note = null;
          if (c.kind === 'in' && prev) {
            const df = c.totalCents - prev.totalCents;
            note = df === 0 ? <span className="tm-cash__ok">{t('team_cash_match')}</span> : <span className="tm-neg">{t('team_cash_mismatch', { diff: `${df > 0 ? '+' : '−'}${eur(Math.abs(df))}` })}</span>;
          } else if (c.kind === 'out') {
            const start = [...all.slice(0, i)].reverse().find((x) => x.personId === c.personId && x.kind === 'in' && x.day === c.day);
            if (start) { const df = c.totalCents - start.totalCents; note = <span className="muted">{t('team_cash_shift', { diff: `${df >= 0 ? '+' : '−'}${eur(Math.abs(df))}` })}</span>; }
          }
          return (
            <li key={c.id}>
              <span className="tm-cash__t">{toTime(c.time)}</span>
              <span className="tm-cash__w">
                <b>{names.get(c.personId) || '—'}</b> <span className={`chip tm-cash__k tm-cash__k--${c.kind}`}>{c.kind === 'in' ? t('team_cash_k_in') : t('team_cash_k_out')}</span>
                <small>{note}{c.note ? <> {note ? '· ' : ''}{c.note}</> : null}{c.byRole === 'staff' ? <> · {t('team_cash_by_org')}</> : null}</small>
              </span>
              <span className="tm-money">{eur(c.totalCents)}</span>
              {onRemove ? <span className="tm-cash__a"><ConfirmBtn label={t('team_take_out')} confirm={t('shuttle_delete_confirm')} onDo={() => onRemove(c.id)} /></span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  ));
}

function CashForm({ t, kind, setKind, total, setTotal, note, setNote, onSubmit, busy, children }) {
  return (
    <form className="tm-form" onSubmit={onSubmit}>
      {children}
      <div className="seg" role="radiogroup" aria-label={t('team_cash_kind')}>
        <button type="button" role="radio" aria-checked={kind === 'in'} className={kind === 'in' ? 'on' : ''} onClick={() => setKind('in')}>{t('team_cash_in_btn')}</button>
        <button type="button" role="radio" aria-checked={kind === 'out'} className={kind === 'out' ? 'on' : ''} onClick={() => setKind('out')}>{t('team_cash_out_btn')}</button>
      </div>
      <label className="field"><span>{kind === 'in' ? t('team_cash_total_in') : t('team_cash_total_out')}</span>
        <input className="tm-total" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="0,00" required />
      </label>
      <label className="field"><span>{t('team_cash_note')}</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="submit" className="btn btn--main" disabled={busy || Number.isNaN(parseEur(total))}>{t('team_cash_add')}</button>
    </form>
  );
}

// Painel da organização: regista em nome de alguém (se for preciso) e vê ou anula o histórico
function CashTab({ t, lang, data, day, names, run }) {
  const [kind, setKind] = useState('in');
  const [total, setTotal] = useState('');
  const [note, setNote] = useState('');
  const [pid, setPid] = useState('');
  const [time, setTime] = useState(data.now.day === day ? toTime(data.now.min) : '12:00');
  function submit(e) {
    e.preventDefault();
    const [h, m] = time.split(':').map(Number);
    run('POST:/api/staff/team/cash', { day, time: h * 60 + m, personId: Number(pid), kind, totalCents: parseEur(total), note }, t('team_cash_saved'))
      .then((r) => { if (r) { setTotal(''); setNote(''); setKind(kind === 'in' ? 'out' : 'in'); } });
  }
  return (
    <>
      <section className="card">
        <h2 className="h3">{t('team_cash_new')} · {dayLabel(day, lang).full}</h2>
        <p className="muted small">{t('team_cash_org_help')}</p>
        <CashForm t={t} kind={kind} setKind={setKind} total={total} setTotal={setTotal} note={note} setNote={setNote} onSubmit={submit} busy={!pid}>
          <div className="tm-grid">
            <label className="field"><span>{t('team_person')}</span>
              <PersonSelect t={t} people={data.people.filter((p) => !p.volunteer)} value={pid} onChange={setPid} area="welcome" empty={t('team_choose')} />
            </label>
            <label className="field"><span>{t('shuttle_time')}</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></label>
          </div>
        </CashForm>
      </section>
      <section className="card">
        <h2 className="h3">{t('team_cash_list')}</h2>
        <CashHistory t={t} lang={lang} data={data} names={names} onRemove={(id) => run(`DELETE:/api/staff/team/cash/${id}`, null, t('team_removed'))} />
      </section>
    </>
  );
}

// Perfil de cada pessoa do staff: regista o valor ao entrar e ao sair do welcome desk; todos veem o histórico
function CashCard({ t, lang, data, names, code, onData, showErr }) {
  const [kind, setKind] = useState('in');
  const [total, setTotal] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  async function submit(e) {
    e.preventDefault();
    setBusy(true); showErr(''); setDone('');
    try {
      const r = await fetch('/api/team/cash', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, body: JSON.stringify({ kind, totalCents: parseEur(total), note }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw j.error || { code: 'server_error', params: {} };
      onData(j);
      setDone(t('team_cash_done', { kind: kind === 'in' ? t('team_cash_k_in') : t('team_cash_k_out'), total: eur(parseEur(total)) }));
      setTotal(''); setNote(''); setKind(kind === 'in' ? 'out' : 'in');
    } catch (x) { showErr(t.err(x && x.code ? x : { code: 'network', params: {} })); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <h2 className="h3">{t('team_cash_title')}</h2>
      {data.me ? (
        <>
          <p className="muted small">{t('team_cash_me_help')}</p>
          <CashForm t={t} kind={kind} setKind={setKind} total={total} setTotal={setTotal} note={note} setNote={setNote} onSubmit={submit} busy={busy} />
          {done ? <Notice kind="info">{done}</Notice> : null}
        </>
      ) : null}
      <h3 className="tm-court__h tm-volh">{t('team_cash_list')}</h3>
      <CashHistory t={t} lang={lang} data={data} names={names} />
    </section>
  );
}

// ---------- Palpite: quem vai ganhar o torneio (cada pessoa escolhe uma vez, com o seu código) ----------
function PickCard({ t, data, code, onData, showErr }) {
  const k = data.pick;
  const [sel, setSel] = useState('');
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true); showErr('');
    try {
      const r = await fetch('/api/team/pick', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, body: JSON.stringify({ player: sel }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw j.error || { code: 'server_error', params: {} };
      onData(j); setAsk(false);
    } catch (x) { showErr(t.err(x && x.code ? x : { code: 'network', params: {} })); } finally { setBusy(false); }
  }
  const tally = Object.entries(k.tally || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return (
    <section className="card tm-pick">
      <h2 className="h3">{t('pick_title')}</h2>
      {k.winner ? (
        <div className="tm-pick__win">
          <p className="tm-pick__winner">{t('pick_winner', { name: k.winner })}</p>
          <p>{k.right.length ? t('pick_right', { names: k.right.join(', ') }) : t('pick_right_none')}</p>
        </div>
      ) : null}
      {!data.me ? <Notice kind="info">{t('pick_need_code')}</Notice> : k.mine ? (
        <div className="tm-pick__mine">
          <p>{t('pick_mine')}</p>
          <p className="tm-pick__name">{k.mine.player}</p>
          <p className="muted small">{t('pick_locked')}</p>
        </div>
      ) : !k.open ? <p className="muted">{t('pick_closed')}</p> : (
        <>
          <p className="muted small">{t('pick_help')}</p>
          <div className="tm-pick__list" role="radiogroup" aria-label={t('pick_title')}>
            {k.options.map((o) => (
              <label key={o} className={`tm-pick__opt${sel === o ? ' on' : ''}`}>
                <input type="radio" name="tm-pick" value={o} checked={sel === o} onChange={() => { setSel(o); setAsk(false); }} />
                <span>{o}</span>
              </label>
            ))}
          </div>
          {sel && !ask ? <button type="button" className="btn btn--main tm-pick__go" onClick={() => setAsk(true)}>{t('pick_choose', { name: sel })}</button> : null}
          {sel && ask ? (
            <div className="tm-pick__ask" role="alertdialog" aria-live="polite">
              <p><strong>{t('pick_sure', { name: sel })}</strong></p>
              <p className="muted small">{t('pick_sure_note')}</p>
              <div className="row row--tight">
                <button type="button" className="btn btn--main" disabled={busy} onClick={send}>{t('pick_confirm')}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setAsk(false)}>{t('pick_back')}</button>
              </div>
            </div>
          ) : null}
        </>
      )}
      <p className="muted small">{t('pick_count', { n: k.n })}</p>
      {tally.length ? (
        <ul className="tm-pick__tally">{tally.map(([name, n]) => <li key={name}><span>{name}</span><b>{n}</b></li>)}</ul>
      ) : null}
    </section>
  );
}

// ---------- Página da equipa (/equipa): só consulta ----------
const mem = {};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { mem[k] = v; } },
  del(k) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
};

// Viagem nova criada pela driver (pedido do Luís a 22/11/2026): dia de hoje em diante, hora, lugares, partida e chegada.
// Os sítios já usados aparecem como sugestão; pode escrever outro.
function DriverNewTrip({ t, lang, sh, onCreate }) {
  const days = sh.days || [];
  const now = sh.now;
  const [f, setF] = useState({ day: '', time: 0, seats: 4, origin: '', dest: '', note: '' });
  const [busy, setBusy] = useState(false);
  const day = days.includes(f.day) ? f.day : days[0];
  const times = TIMES5.filter((m) => !now || day > now.day || m > now.min);
  const time = times.includes(f.time) ? f.time : (times[0] ?? 0);
  if (!days.length) return null;
  const set = (k) => (e) => setF((o) => ({ ...o, [k]: k === 'time' || k === 'seats' ? Number(e.target.value) : e.target.value }));
  const pronto = f.origin.trim() && f.dest.trim() && times.length;
  const online = (sh.online || []).includes(day);
  async function go() {
    setBusy(true);
    const r = await onCreate({ day, time, seats: f.seats, origin: f.origin.trim(), dest: f.dest.trim(), note: f.note.trim() });
    setBusy(false);
    if (r) setF((o) => ({ ...o, origin: '', dest: '', note: '' }));
  }
  return (
    <details className="tm-sh__add tm-sh__new">
      <summary>{t('sh_new_trip')}</summary>
      <div className="tm-sh__form">
        <div className="tools__row">
          <label className="field field--inline"><span>{t('shuttle_day')}</span>
            <select value={day} onChange={set('day')}>{days.map((d) => <option key={d} value={d}>{dayLabel(d, lang).full}</option>)}</select>
          </label>
          <label className="field field--inline"><span>{t('shuttle_time')}</span>
            <select value={time} onChange={set('time')}>{times.map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
          </label>
          <label className="field field--inline"><span>{t('shuttle_seats')}</span>
            <select value={f.seats} onChange={set('seats')}>{SEATS.map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
        </div>
        <datalist id="tm-sh-places">{(sh.stops || []).map((x) => <option key={x} value={x} />)}</datalist>
        <label className="field"><span>{t('shuttle_from')}</span><input list="tm-sh-places" value={f.origin} onChange={set('origin')} maxLength={60} /></label>
        <label className="field"><span>{t('shuttle_to')}</span><input list="tm-sh-places" value={f.dest} onChange={set('dest')} maxLength={60} /></label>
        <label className="field"><span>{t('shuttle_note')}</span><input value={f.note} onChange={set('note')} maxLength={120} /></label>
        <p className="muted small">{t(online ? 'sh_new_online' : 'sh_new_draft')}</p>
        <button type="button" className="btn btn--main" disabled={!pronto || busy} onClick={go}>{t('sh_new_create')}</button>
      </div>
    </details>
  );
}

// Shuttle no perfil de staff: viagens de hoje em diante, lugares e quem vai em cada uma. A driver (e quem tem o mesmo
// acesso) responde aos pedidos e põe e tira pessoas das viagens: jogadores/as, treinadores, staff ou outro nome.
function ShuttleCard({ t, lang, sh, code, onData, showErr, showToast }) {
  const trips = sh.trips.filter((x) => !sh.now || x.day >= sh.now.day);
  const allDays = [...new Set(trips.map((x) => x.day))];
  const [day, setDay] = useState(null);
  const cur = allDays.includes(day) ? day : allDays[0];
  const days = cur ? [cur] : [];
  const [reply, setReply] = useState({});
  const [busy, setBusy] = useState(0);
  const [tirar, setTirar] = useState(null);
  // pôr ou tirar pessoas (só a driver): devolve os dados novos, ou null se a app recusar (o aviso aparece no topo)
  async function call(method, path, body) {
    showErr('');
    try {
      const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw j.error || { code: 'server_error', params: {} };
      onData(j);
      if (showToast) showToast(t('saved'));
      return j;
    } catch (e) {
      showErr(t.err(e.code ? e : { code: 'network', params: {} }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return null;
    }
  }
  // aceitar à hora pedida (delay 0) ou adiar 5 ou 10 minutos
  async function decide(r, action, delay = 0) {
    setBusy(r.id); showErr('');
    try {
      const body = { reply: reply[r.id] || '', ...(action === 'accept' ? { delay } : {}) };
      const res = await fetch(`/api/team/shuttle/requests/${r.id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw j.error || { code: 'server_error', params: {} };
      onData(j);
    } catch (e) { showErr(t.err(e.code ? e : { code: 'network', params: {} })); } finally { setBusy(0); }
  }
  return (
    <section className="card">
      <h2 className="h3">{t('team_sh_title')}</h2>
      {sh.canEdit ? <p className="muted small">{t('sh_driver_help')}</p> : null}
      {sh.canEdit ? <DriverNewTrip t={t} lang={lang} sh={sh} onCreate={async (b) => { const r = await call('POST', '/api/team/shuttle/trips', b); if (r) setDay(b.day); return r; }} /> : null}
      <ShuttleClash t={t} lang={lang} clashes={sh.clashes} staff />
      {sh.canDecide ? (
        <div className="tm-sh tm-sh--req">
          <div className="row row--between"><h3 className="tm-sh__day">{t('shuttle_requests_title')}</h3>{sh.requests.length ? <span className="chip chip--on">{sh.requests.length}</span> : null}</div>
          {!sh.requests.length ? <p className="muted small">{t('shuttle_requests_none')}</p> : (
            <ul className="tm-sh__list">
              {sh.requests.map((r) => (
                <li key={r.id} className="tm-sh__req">
                  <strong>{dayLabel(r.day, lang).full} · {hhmm(r.time)} · {r.origin} → {r.dest}</strong>
                  <p className="tm-sh__reqwho">{r.player.name}{r.plus ? ` (${t('shuttle_plus_short')})` : ''}{r.note ? ` · ${r.note}` : ''}</p>
                  <input className="tm-sh__reply" placeholder={t('shuttle_req_reply_input')} maxLength={200} value={reply[r.id] || ''} onChange={(e) => setReply((m) => ({ ...m, [r.id]: e.target.value }))} />
                  <div className="tm-sh__decide">
                    <button type="button" className="btn btn--main" disabled={busy === r.id} onClick={() => decide(r, 'accept', 0)}>{t('shuttle_req_accept_at', { time: hhmm(r.time) })}</button>
                    <button type="button" className="btn sh-req__later" disabled={busy === r.id} onClick={() => decide(r, 'accept', 5)}>{t('shuttle_req_accept_later', { min: 5, time: hhmm(r.time + 5) })}</button>
                    <button type="button" className="btn sh-req__later" disabled={busy === r.id} onClick={() => decide(r, 'accept', 10)}>{t('shuttle_req_accept_later', { min: 10, time: hhmm(r.time + 10) })}</button>
                    <button type="button" className="btn btn--danger" disabled={busy === r.id} onClick={() => decide(r, 'decline')}>{t('shuttle_req_decline')}</button>
                  </div>
                  <p className="muted small">{t('shuttle_req_delay_help')}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      {allDays.length > 1 ? <DayChips days={allDays} lang={lang} value={cur} onChange={setDay} badge={(d) => (trips.some((x) => x.day === d && x.passengers.length) ? <span className="dot dot--on" /> : null)} /> : null}
      {!trips.length ? <p className="muted small">{t('team_sh_none')}</p> : days.map((d) => (
        <div key={d} className="tm-sh">
          <h3 className="tm-sh__day">{dayLabel(d, lang).full}</h3>
          <ul className="tm-sh__list">
            {trips.filter((x) => x.day === d).map((x) => (
              <li key={x.id} className={sh.now && x.day === sh.now.day && x.time <= sh.now.min ? 'tm-sh__past' : ''}>
                <div className="row row--between">
                  <strong>{hhmm(x.time)} · {x.origin} → {x.dest}</strong>
                  <span className="chip">{t('team_sh_seats', { used: x.used, seats: x.seats })}</span>
                </div>
                {x.note ? <p className="muted small">{x.note}</p> : null}
                {x.passengers.length ? (
                  <ul className="tm-sh__who">
                    {x.passengers.map((p) => (
                      <li key={p.id} className={sh.canEdit ? 'tm-sh__pax' : ''}>
                        <span>{p.player.name}<span className="muted small">{passengerTag(t, p)}</span></span>
                        {sh.canEdit && !p.guest ? (tirar === p.id ? (
                          <span className="row row--tight">
                            <button type="button" className="btn btn--small btn--danger-solid" onClick={() => call('DELETE', p.other ? `/api/team/shuttle/others/${p.other}` : `/api/team/shuttle/bookings/${p.id}`).then(() => setTirar(null))}>{t('sh_remove_yes')}</button>
                            <button type="button" className="btn btn--small" onClick={() => setTirar(null)}>{t('sh_remove_no')}</button>
                          </span>
                        ) : <button type="button" className="btn btn--small" onClick={() => setTirar(p.id)}>{t('shuttle_remove_passenger')}</button>) : null}
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted small">{t('team_sh_empty')}</p>}
                {sh.canEdit ? (
                  <details className="tm-sh__add">
                    <summary>{t('sh_add_title')}</summary>
                    <PassengerAdd
                      t={t} x={x} players={sh.choices?.players} coaches={sh.choices?.coaches} team={sh.choices?.team}
                      onSeat={(b) => call('POST', '/api/team/shuttle/bookings', b)} onOther={(b) => call('POST', '/api/team/shuttle/others', b)}
                    />
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

// Avisos da equipa (vermelho, azul, amarelo), escritos pelo diretor de prova no painel; vazio = não aparece
const pickTxt = (n, lang) => (n ? (lang === 'en' ? (n.en || n.pt) : (n.pt || n.en)) || '' : '');
const parasTxt = (txt) => txt.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => <span key={i} className="opennote__par">{l}</span>);
function TeamNotes({ lang, notices }) {
  if (!notices) return null;
  const red = pickTxt(notices.red, lang);
  const blue = pickTxt(notices.blue, lang);
  const yellow = pickTxt(notices.yellow, lang);
  return (
    <>
      {red ? <section className="rednote" role="alert"><span className="rednote__i" aria-hidden="true">!</span><strong>{parasTxt(red)}</strong></section> : null}
      {blue ? <section className="infonote"><span className="infonote__i" aria-hidden="true">i</span><strong>{parasTxt(blue)}</strong></section> : null}
      {yellow ? <section className="opennote tm-late" role="note"><span className="opennote__i" aria-hidden="true">!</span><div><strong className="opennote__msg">{parasTxt(yellow)}</strong></div></section> : null}
    </>
  );
}

export default function TeamApp({ t, lang, setLang }) {
  const [code, setCode] = useState(() => {
    // A ligação do convite traz o código depois do «#»: guarda-o e limpa a barra de endereço
    const h = (location.hash || '').replace(/^#/, '').trim().toUpperCase();
    if (/^[A-Z0-9]{4,12}$/.test(h)) {
      store.set('mlo_team_code', h);
      try { history.replaceState(null, '', location.pathname); } catch { /* fica como está */ }
      return h;
    }
    return store.get('mlo_team_code') || '';
  });
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(null);
  const [me, setMe] = useState(store.get('mlo_team_me') || '');
  const [tab, setTab] = useState(store.get('mlo_team_tab') || 'me');
  const [toast, showToast] = useToast();

  const load = useCallback(async (c) => {
    let r;
    try { r = await fetch('/api/team', { headers: { 'X-Team-Code': c } }); } catch { throw { code: 'network', params: {} }; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw j.error || { code: 'server_error', params: {} };
    setData(j);
    setDay((d) => d || firstDay(j));
    return j;
  }, []);

  useEffect(() => {
    if (!code) return undefined;
    load(code).catch((e) => { if (e.code === 'bad_code') { store.del('mlo_team_code'); setCode(''); } else setErr(t.err(e)); });
    // se o código deixar de ser válido, pára de insistir e volta ao ecrã de entrada
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(code).catch((e) => { if (e.code === 'bad_code') { store.del('mlo_team_code'); setCode(''); } }); }, 60000);
    return () => clearInterval(id);
  }, [code, load, t]);

  async function login(c) {
    setBusy(true); setErr('');
    try { await load(c); store.set('mlo_team_code', c); setCode(c); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  function logout() { store.del('mlo_team_code'); setCode(''); setData(null); }
  const names = useMemo(() => new Map((data ? data.people : []).map((p) => [p.id, p.name])), [data]);

  if (!code || !data) {
    return (
      <div className="wrap">
        <Header t={t} lang={lang} setLang={setLang} />
        <main className="main">
          <h1 className="h1">{t('team_title')}</h1>
          <p className="chip chip--profile chip--center">{t('profile')}: {t('team_profile')}</p>
          {code && !data && !err ? <p className="muted center">{t('loading')}</p> : (
            <LoginCard t={t} label={t('team_code_label')} help={t('team_code_help')} onSubmit={login} busy={busy} error={err} />
          )}
        </main>
        <Footer t={t} />
      </div>
    );
  }

  const meId = data.me ? data.me.id : (Number(me) || null);
  // Separadores no topo: cada pessoa vai direta ao que precisa, sem andar para baixo
  // caixa, shuttle e desafio só se o torneio os tiver e o diretor de prova os mostrar à equipa
  const tabs = [['me', t('team_tab_me')], ...(data.mods?.cash !== false ? [['cash', t('team_tab_cash')]] : []), ...(data.shuttle ? [['shuttle', t('tab_shuttle')]] : []), ...(data.pick ? [['pick', t('team_tab_pick')]] : []), ...(data.mods?.campos ? [['campos', t('tab_training')]] : []), ...(tc.custom || []).filter((m) => m.pages.includes('e')).map((m) => [`c:${m.id}`, m.name]), ['all', t('team_tab_all')]];
  const cur = tabs.some((x) => x[0] === tab) ? tab : 'me';
  const pend = data.shuttle && data.shuttle.requests ? data.shuttle.requests.length : 0;
  return (
    <div className="wrap">
      <Header t={t} lang={lang} setLang={setLang} who={data.me ? data.me.name : t('team_title')} profile={t('team_profile')} onLogout={logout} compact clock />
      <main className="main">
        {/* Avisos para a equipa: como os dos/as jogadores/as, o diretor de prova põe e tira (pedido do Luís a 28/11/2026) */}
        <TeamNotes lang={lang} notices={data.notices} />
        <div className="tabs tabs--team" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={cur === k} className={cur === k ? 'on' : ''} onClick={() => { setTab(k); store.set('mlo_team_tab', k); }}>
              {label}{k === 'shuttle' && pend ? <b className="count">{pend}</b> : null}{k === 'pick' && data.me && data.pick.open && !data.pick.mine ? <b className="count">1</b> : null}
            </button>
          ))}
        </div>
        <Notice>{err}</Notice>
        {cur === 'me' ? (
        <section className="card">
          {!data.me ? (
            <label className="field tm-who"><span>{t('team_who')}</span>
              <PersonSelect t={t} people={data.people} value={me} onChange={(v) => { setMe(v); store.set('mlo_team_me', v); }} empty={t('team_choose')} />
            </label>
          ) : null}
          {meId ? <MyDay t={t} lang={lang} data={data} personId={meId} day={day} onDay={setDay} /> : null}
        </section>
        ) : null}
        {cur === 'cash' ? <CashCard t={t} lang={lang} data={data} names={names} code={code} onData={setData} showErr={setErr} /> : null}
        {cur === 'pick' && data.pick ? <PickCard t={t} data={data} code={code} onData={setData} showErr={setErr} /> : null}
        {cur === 'campos' ? <TeamCampos t={t} lang={lang} code={code} /> : null}
        {cur.startsWith('c:') ? (
          <CustomPage t={t} lang={lang} mod={tc.custom.find((m) => `c:${m.id}` === cur)} showToast={showToast}
            call={(method, path, body) => fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Team-Code': code }, body: body ? JSON.stringify(body) : undefined })
              .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(j.error || { code: 'server_error' }))))} />
        ) : null}
        {cur === 'shuttle' && data.shuttle ? <ShuttleCard t={t} lang={lang} sh={data.shuttle} code={code} onData={setData} showErr={setErr} showToast={showToast} /> : null}
        {cur === 'all' ? (<>
        <h2 className="h3 tm-general">{t('team_general')}</h2>
        {!data.me ? (
          <label className="field tm-who"><span>{t('team_who_mark')}</span>
            <PersonSelect t={t} people={data.people} value={me} onChange={(v) => { setMe(v); store.set('mlo_team_me', v); }} empty={t('team_choose')} />
          </label>
        ) : null}
        <DayChips days={data.days} lang={lang} value={day} onChange={setDay} badge={(d) => (data.shifts.some((s) => s.day === d) ? <span className="dot dot--on" /> : null)} />
        <section className="card">
          <h2 className="h3">{t('team_entry_title')}</h2>
          <EntryList t={t} data={data} day={day} meId={meId} />
        </section>
        <section className="card">
          <h2 className="h3">{t('team_sum_title')}</h2>
          <Summary t={t} data={data} day={day} names={names} meId={meId} />
        </section>
        {SCHED.map((a) => (
          <section key={a} className="card">
            <div className="row row--between">
              <h2 className="h3">{t(`team_area_${a}`)}</h2>
              <span className="muted small">{t('team_n_shifts', { n: data.shifts.filter((s) => s.day === day && s.area === a).length })}</span>
            </div>
            {data.shifts.some((s) => s.day === day && s.area === a) ? <Board t={t} data={data} area={a} day={day} names={names} meId={meId} /> : <p className="muted small">{t('team_no_shifts')}</p>}
          </section>
        ))}
        </>) : null}
        {data.me && shows('sugestoes', 'e') ? <FeedbackCard t={t} headers={{ 'X-Team-Code': code }} /> : null}
        <p className="muted small center">{t('shuttle_tz')}</p>
      </main>
      <Footer t={t} />
      {toast}
    </div>
  );
}
