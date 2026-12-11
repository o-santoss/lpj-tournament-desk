// Painel do staff (/staff): dias em rascunho/online, horários, reservas, aquecimentos e jogadoras.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { makeApi } from './api.js';
import { hhmm, dayLabel, courtLabel, durLabel, COVERED } from './i18n.js';
import { Header, Footer, Legend, Grid, DayChips, Sheet, Notice, useToast, LoginCard, TIMES } from './ui.jsx';
import { ShuttleStaff } from './shuttle.jsx';
import { TeamStaff, PickStaff } from './team.jsx';
import { AccTab } from './acc.jsx';
import { FeedbackStaff } from './feedback.jsx';
import { COURTS, tc, isOn, href } from './torneio.js';
import { PagesEditor } from './paginas.jsx';
import { ItfList } from './itfview.jsx';
import { fillInvite, setInvites, InviteBox } from './convites.jsx';
import { CoachesCard } from './coaches.jsx';
import { CustomStaff } from './custom.jsx';
import { CompStaff, RefsPanel, CompNotesPanel, refLogin, compOn } from './comp.jsx';

const api = makeApi('staff');
const TYPES = ['open', 'first', 'match', 'closed'];

function fmtCreated(iso) {
  try {
    return new Intl.DateTimeFormat('pt-PT', { timeZone: tc.tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  } catch { return ''; }
}

// Separador «ITF»: obrigações mínimas da categoria do torneio; o diretor vai marcando o que já está tratado
function ItfTab({ t, lang }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/api/staff/itf').then(setD).catch((e) => setErr(t.err(e))); }, [t]);
  async function toggle(id, done) {
    setBusy(true); setErr('');
    try { setD(await api.post('/api/staff/itf', { id, done })); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  if (!d) return <><Notice>{err}</Notice>{err ? null : <p className="muted center">{t('loading')}</p>}</>;
  return (
    <>
      <h2 className="h3">{t('itf_title')} · {d.itf?.cat}</h2>
      <Notice>{err}</Notice>
      <ItfList t={t} lang={lang} opts={d.itf} lastDay={tc.days?.at(-1)} done={d.done} onToggle={toggle} busy={busy} />
    </>
  );
}

export default function StaffApp({ t, lang, setLang }) {
  const [ok, setOk] = useState(api.hasToken());
  const [ov, setOv] = useState(null);
  const [loginErr, setLoginErr] = useState('');
  const [busy, setBusy] = useState(false);
  // separadores dos módulos que o gestor da plataforma ligou neste torneio
  const TABS = [
    // torneio social: a competição (quadros, ordem de jogos, resultados) vem primeiro
    ['comp', 'tab_comp', compOn()],
    // «Geral» (pedido do Luís a 8/12/2026): avisos, fotografias e a informação dos quadros e da ordem de jogos; «Treinos» fica só com os campos
    ['geral', 'tab_geral', isOn('avisos') || isOn('fotos') || compOn()],
    ['days', 'tab_training', isOn('campos')], ['players', 'tab_creds', isOn('campos') || isOn('shuttle') || compOn()],
    ['shuttle', 'tab_shuttle', isOn('shuttle')], ['team', 'tab_team', isOn('equipa')], ['pick', 'team_tab_pick', isOn('desafio')],
    ['acc', 'tab_acc', isOn('contas')], ['fb', 'tab_fb', isOn('sugestoes')], ['itf', 'tab_itf', !!tc.itf?.cat],     // módulos próprios do torneio: o nome é o que o gestor escreveu
    ...(tc.custom || []).map((m) => [`c:${m.id}`, m.name, true, true]),
    ['pages', 'tab_pages', true],
  ].filter((x) => x[2]);
  const [tab, setTab] = useState(TABS[0][0]);
  // textos dos convites de WhatsApp que o diretor mudou (separador «Convites»)
  useEffect(() => { if (ok) api.get('/api/staff/convites').then(setInvites).catch(() => {}); }, [ok]);
  const [trSub, setTrSub] = useState('days'); // dentro de «Treinos»: os dias (campos e horário) ou as reservas
  const [crSub, setCrSub] = useState('players'); // dentro de «Credenciais»: as jogadoras ou os treinadores (pedido do Luís a 19/11/2026)
  const [day, setDay] = useState(null);
  const [dv, setDv] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [sheet, setSheet] = useState(null);
  const [sh, setSh] = useState(null);
  const [tm, setTm] = useState(null);
  const [toast, showToast] = useToast();

  const loadOv = useCallback(async () => {
    const r = await api.get('/api/staff/overview');
    setOv(r);
    setDay((d) => d || r.days.find((x) => x.day >= r.now.day)?.day || r.days[0].day);
    return r;
  }, []);

  useEffect(() => {
    api.onLogout(() => { setOk(false); setOv(null); });
    if (ok) loadOv().catch(() => {});
  }, [ok, loadOv]);

  const loadDay = useCallback(async (d) => {
    if (!d) return;
    try { setDv(await api.get(`/api/staff/day/${d}`)); } catch (e) { setErr(t.err(e)); }
  }, [t]);
  useEffect(() => { if (ok && day && isOn('campos')) { setMsg(''); setErr(''); loadDay(day); } }, [ok, day, loadDay]);

  useEffect(() => {
    if (!ok) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && !sheet && day) { if (isOn('campos')) loadDay(day); loadOv().catch(() => {}); }
    }, 60000);
    return () => clearInterval(id);
  }, [ok, day, sheet, loadDay, loadOv]);

  async function login(code) {
    setBusy(true);
    setLoginErr('');
    try {
      const r = await api.post('/api/staff/login', { code });
      api.setToken(r.token);
      setOk(true);
    } catch (e) {
      // torneio social: o código do juiz-árbitro ou de um árbitro também entra aqui e segue para a arbitragem
      if (compOn() && e && e.code === 'bad_code') {
        try { await refLogin(code); location.assign(href('/arbitragem')); return; } catch { /* mostra o erro do código do diretor */ }
      }
      setLoginErr(t.err(e));
    } finally { setBusy(false); }
  }
  async function logout() {
    try { await api.post('/api/logout'); } catch { /* ignora */ }
    api.clear();
    setOk(false);
    setOv(null);
  }

  // Executa uma ação, mostra avisos e atualiza o dia
  async function act(fn, okText) {
    setErr('');
    setMsg('');
    try {
      const r = await fn();
      if (r && r.day) setDv((old) => ({ ...old, ...r }));
      const warns = (r?.warnings || []).map((w) => t.err({ code: w.code, params: w }));
      if (r?.affected) warns.push(t('affected', { n: r.affected }));
      if (warns.length) setMsg(warns.join(' '));
      showToast(okText || t('done'));
      loadOv().catch(() => {});
      return r;
    } catch (e) {
      setErr(t.err(e));
      return null;
    }
  }

  useEffect(() => {
    if (ok && tab === 'shuttle') api.get('/api/shuttle').then(setSh).catch((e) => setErr(t.err(e)));
  }, [ok, tab, t]);
  // ao abrir «Credenciais», a lista vem de novo (os/as jogadores/as postos/as na Competição aparecem logo)
  useEffect(() => { if (ok && tab === 'players') loadOv().catch(() => {}); }, [ok, tab, loadOv]);
  useEffect(() => {
    if (ok && (tab === 'team' || tab === 'pick')) api.get('/api/staff/team').then(setTm).catch((e) => setErr(t.err(e)));
  }, [ok, tab, t]);
  // Ações da equipa: «MÉTODO:/caminho»
  function runTeam(spec, body, okText) {
    const i = spec.indexOf(':');
    const method = spec.slice(0, i);
    const path = spec.slice(i + 1);
    const fn = method === 'POST' ? () => api.post(path, body) : method === 'PATCH' ? () => api.patch(path, body) : () => api.del(path);
    return act(fn, okText).then((r) => { if (r && r.team) setTm(r); return r; });
  }
  // Ações do shuttle: «MÉTODO:/caminho»
  function runSh(spec, body, okText) {
    const i = spec.indexOf(':');
    const method = spec.slice(0, i);
    const path = spec.slice(i + 1);
    const fn = method === 'POST' ? () => api.post(path, body) : method === 'PATCH' ? () => api.patch(path, body) : () => api.del(path);
    return act(fn, okText).then((r) => {
      if (r && r.trips) setSh(r);
      if (r && r.cancelledSeats) setMsg(t('shuttle_cancelled_n', { n: r.cancelledSeats }));
      return r;
    });
  }

  if (!ok || !ov) {
    return (
      <div className="wrap">
        <Header t={t} lang={lang} setLang={setLang} />
        <main className="main">
          <h1 className="h1">{t('staff_title')}</h1>
          <p className="chip chip--profile chip--center">{t('profile')}: {t('profile_staff')}</p>
          {ok && !ov ? <p className="muted center">{t('loading')}</p> : (
            <LoginCard t={t} label={t(compOn() ? 'comp_staff_label' : 'code_label_staff')} help={t(compOn() ? 'comp_staff_help' : 'code_help_staff')} onSubmit={login} busy={busy} error={loginErr} />
          )}
        </main>
        <Footer t={t} />
      </div>
    );
  }

  const players = ov.players;
  const active = players.filter((p) => p.active);

  return (
    <div className="wrap wrap--wide">
      {/* nos torneios da plataforma basta o perfil «Diretor do torneio» (sem «Painel do staff» ao lado) */}
      <Header t={t} lang={lang} setLang={setLang} who={tc.legacy ? t('staff_title') : null} profile={t('profile_staff')} onLogout={logout} compact clock />
      <main className="main">
        <div className="tabs" role="tablist">
          {TABS.map(([k, l, , lit]) => [k, k === 'shuttle' && ov.shuttlePending ? `${t('tab_shuttle')} (${ov.shuttlePending})` : lit ? l : t(l)]).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {ov.report ? (
          <section className="card report" role="status">
            <strong>{t('report_title')}</strong>
            {ov.report.split('\n').map((l, i) => <p key={i}>{l}</p>)}
            <button type="button" className="btn btn--small" onClick={() => api.post('/api/staff/report/clear', {}).then(loadOv, () => {})}>{t('report_close')}</button>
          </section>
        ) : null}
        {tab === 'geral' ? <p className="muted small">{t('geral_help')}</p> : null}
        {tab === 'geral' && isOn('avisos') ? <NoticeEditor t={t} showToast={showToast} /> : null}
        {tab === 'geral' && compOn() ? <CompNotesPanel t={t} lang={lang} api={api} showToast={showToast} /> : null}
        {tab === 'geral' && isOn('fotos') ? <PhotosEditor t={t} showToast={showToast} /> : null}
        {tab === 'days' && isOn('campos') ? (
          <div className="seg tm-sub" role="tablist">
            {[['days', t('tab_days')], ['bookings', t('tab_bookings')]].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={trSub === k} className={trSub === k ? 'on' : ''} onClick={() => setTrSub(k)}>{l}</button>
            ))}
          </div>
        ) : null}
        {tab === 'days' && isOn('campos') ? (
          <DayChips
            days={ov.days.map((d) => d.day)} lang={lang} value={day} onChange={setDay}
            badge={(d) => {
              const x = ov.days.find((y) => y.day === d);
              return <span className={`dot ${x.status === 'published' ? 'dot--on' : ''}`} title={x.status === 'published' ? t('online') : t('draft')} />;
            }}
          />
        ) : null}
        <Notice>{err}</Notice>
        <Notice kind="info">{msg}</Notice>

        {tab === 'days' && isOn('campos') && trSub === 'days' && dv ? (
          <DaysTab t={t} lang={lang} dv={dv} days={ov.days} act={act} openBlock={(court, start) => { setErr(''); setMsg(''); setSheet({ court, start }); }} openRange={(range) => { setErr(''); setMsg(''); setSheet({ range }); }} />
        ) : null}
        {tab === 'days' && isOn('campos') && trSub === 'bookings' && dv ? (
          <BookingsTab t={t} lang={lang} dv={dv} active={active} act={act} />
        ) : null}
        {tab === 'players' ? (
          <>
            {/* torneio social: todos os códigos no mesmo sítio — inscritos/as, treinadores e arbitragem (pedido do Luís a 8/12/2026) */}
            {compOn() ? <p className="muted small">{t('comp_creds_help')}</p> : null}
            <div className="seg tm-sub" role="tablist">
              {[
                ['players', compOn() ? t('comp_creds_players') : t('tab_players')],
                ...(!compOn() || isOn('campos') ? [['coaches', t('tab_coaches')]] : []),
                ...(compOn() ? [['refs', t('comp_t_refs')]] : []),
              ].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={crSub === k} className={crSub === k ? 'on' : ''} onClick={() => setCrSub(k)}>{l}</button>
              ))}
            </div>
          </>
        ) : null}
        {tab === 'players' && crSub === 'players' ? (
          <PlayersTab t={t} players={players} act={act} reload={loadOv} showToast={showToast} />
        ) : null}
        {/* treinadores: marcam pelas jogadoras que lhes estão atribuídas */}
        {tab === 'players' && crSub === 'coaches' ? <CoachesCard t={t} players={players} showToast={showToast} /> : null}
        {/* torneio social: códigos do juiz-árbitro e dos árbitros */}
        {tab === 'players' && crSub === 'refs' && compOn() ? <RefsPanel t={t} api={api} showToast={showToast} /> : null}
        {tab === 'fb' ? <FeedbackStaff t={t} api={api} showToast={showToast} /> : null}
        {tab === 'acc' ? <AccTab t={t} today={ov.now ? ov.now.day : new Date().toISOString().slice(0, 10)} showToast={showToast} /> : null}
        {tab === 'team' ? <NoticeEditor t={t} showToast={showToast} url="/api/staff/team-notices" title="team_notice_title" help="team_notice_help" kinds={TEAM_KINDS} /> : null}
        {tab === 'team' ? <TeamStaff t={t} lang={lang} data={tm} run={runTeam} showToast={showToast} /> : null}
        {tab === 'pick' ? (tm ? <PickStaff t={t} lang={lang} data={tm} run={runTeam} /> : <p className="muted center">{t('loading')}</p>) : null}
        {tab === 'shuttle' ? <ShuttleStaff t={t} lang={lang} data={sh} run={runSh} players={players} /> : null}
        {tab === 'pages' ? <PagesEditor t={t} api={api} showToast={showToast} /> : null}
        {tab === 'comp' ? <CompStaff t={t} lang={lang} api={api} showToast={showToast} onPeople={() => { setTab('players'); setCrSub('players'); window.scrollTo(0, 0); }} /> : null}
        {tab === 'itf' ? <ItfTab t={t} lang={lang} /> : null}
        {tab.startsWith('c:') && (tc.custom || []).some((m) => `c:${m.id}` === tab) ? <CustomStaff t={t} lang={lang} api={api} showToast={showToast} mod={tc.custom.find((m) => `c:${m.id}` === tab)} /> : null}
      </main>
      <Footer t={t} />
      {toast}
      {sheet && dv && sheet.range ? (
        <RangeSheet t={t} lang={lang} dv={dv} range={sheet.range} active={active} act={act} err={err} msg={msg} onClose={() => setSheet(null)} />
      ) : null}
      {sheet && dv && !sheet.range ? (
        <BlockSheet t={t} lang={lang} dv={dv} sel={sheet} active={active} act={act} err={err} msg={msg} onClose={() => setSheet(null)} />
      ) : null}
    </div>
  );
}

function DaysTab({ t, lang, dv, days, act, openBlock, openRange }) {
  const online = dv.status === 'published';
  const rules = dv.rules || { reset: true, coach: true, lfp: false };
  const slots = useMemo(() => new Map(dv.slots.map((s) => [`${s.court}-${s.start}`, s])), [dv]);
  const used = useMemo(() => {
    const m = new Map();
    for (const b of dv.bookings) m.set(`${b.court}-${b.start}`, (m.get(`${b.court}-${b.start}`) || 0) + 1);
    return m;
  }, [dv]);

  // Quem está em cada campo e hora (pedido do Luís a 28/11/2026: o nome das jogadoras aparece sempre na grelha)
  const at = useMemo(() => {
    const m = new Map();
    for (const b of dv.bookings) { const k = `${b.court}-${b.start}`; m.set(k, [...(m.get(k) || []), b]); }
    return m;
  }, [dv]);
  // Com treinador: a jogadora + o nome do treinador (ou «treinador», se não foi escrito)
  const nome = (b) => (b.kind === 'warmup'
    ? `${b.p1?.name || ''} + ${b.coach || (b.by?.role === 'coach' && b.by.name) || t('coach').toLowerCase()}`
    : [b.p1?.name, b.p2?.name].filter(Boolean).join(' / '));

  function cell(court, start) {
    const s = slots.get(`${court}-${start}`);
    const n = used.get(`${court}-${start}`) || 0;
    const type = s ? s.type : 'closed';
    const st = (type === 'open' || type === 'first') && n >= 2 ? 'full' : type;
    const label = { open: lang === 'pt' ? 'Livre' : 'Open', first: lang === 'pt' ? 'Só 1.º' : '1st only', full: t('st_full'), match: t('st_match'), closed: t('st_closed') }[st];
    const cls = (st === 'open' || st === 'first') && n === 1 ? 'half' : st;
    const bs = at.get(`${court}-${start}`) || [];
    if (bs.length) {
      return { cls, label: nome(bs[0]), sub: `${n}/2`, coach: bs[1] ? nome(bs[1]) : null, disabled: false, onClick: () => openBlock(court, start), title: `${label} · ${bs.map(nome).join(' · ')}` };
    }
    return { cls, label, sub: type === 'open' || type === 'first' ? '0/2' : null, disabled: false, onClick: () => openBlock(court, start), title: label };
  }

  return (
    <>
      <section className={`card daystatus ${online ? 'daystatus--on' : ''}`}>
        <div>
          <strong>{dayLabel(dv.day, lang).full}</strong> · <span className={`chip ${online ? 'chip--on' : ''}`}>{online ? t('online') : t('draft')}</span>
          <p className="muted small">{online ? t('status_online') : t('status_draft')}</p>
        </div>
        {online ? (
          <button type="button" className="btn" onClick={() => act(() => api.post(`/api/staff/day/${dv.day}/status`, { status: 'draft' }))}>{t('unpublish')}</button>
        ) : (
          <button type="button" className="btn btn--main" onClick={() => act(() => api.post(`/api/staff/day/${dv.day}/status`, { status: 'published' }))}>{t('publish')}</button>
        )}
      </section>
      {/* Regras do torneio (pedido do Luís a 21/11/2026): valem para todos os dias */}
      <section className="card tools">
        <span className="tools__lab">{t('rules_label')}</span>
        <label className="pg-row">
          <input type="checkbox" checked={rules.reset} onChange={(e) => act(() => api.post(`/api/staff/day/${dv.day}/rules`, { reset: e.target.checked }))} />
          <span><b>{t('rule_reset')}</b><small className="muted">{t(rules.reset ? 'rule_reset_on' : 'rule_reset_off', { max: dv.maxMinutes ?? 60 })}</small></span>
        </label>
        <label className="pg-row">
          <input type="checkbox" checked={rules.coach} onChange={(e) => act(() => api.post(`/api/staff/day/${dv.day}/rules`, { coach: e.target.checked }))} />
          <span><b>{t('rule_coach')}</b><small className="muted">{t(rules.coach ? 'rule_coach_on' : 'rule_coach_off')}</small></span>
        </label>
        <label className="pg-row">
          <input type="checkbox" checked={!!rules.lfp} onChange={(e) => act(() => api.post(`/api/staff/day/${dv.day}/rules`, { lfp: e.target.checked }))} />
          <span><b>{t('rule_lfp')}</b><small className="muted">{t(rules.lfp ? 'rule_lfp_on' : 'rule_lfp_off')}</small></span>
        </label>
      </section>
      <section className="card tools">
        <div className="tools__row">
          <span className="tools__lab">{t('limit_label')}</span>
          <div className="checks">
            {[30, 60, 90, 120].map((m) => (
              <button
                key={m} type="button" className={`pill ${(dv.maxMinutes ?? 60) === m ? 'on' : ''}`} aria-pressed={(dv.maxMinutes ?? 60) === m}
                onClick={() => act(() => api.post(`/api/staff/day/${dv.day}/limit`, { max: m }))}
              >{m} min</button>
            ))}
          </div>
        </div>
        <p className="muted small">{t(rules.reset ? 'limit_help' : 'limit_help_day', { max: dv.maxMinutes ?? 60 })}</p>
        <div className="tools__row">
          <span className="tools__lab">{t('fixed_label')}</span>
          <div className="fixed">
            {COURTS.map((c) => {
              const f = (dv.fixed || {})[c] || null;
              const save = (dur, anchor) => act(() => api.post(`/api/staff/day/${dv.day}/fixed`, { court: c, dur, anchor }));
              return (
                <div className="fixed__row" key={c}>
                  <strong>{courtLabel(t, c)}</strong>
                  <select aria-label={t('fixed_label')} value={f ? f.dur : ''} onChange={(e) => save(e.target.value ? Number(e.target.value) : null, f ? f.anchor : 510)}>
                    <option value="">{t('fixed_free')}</option>
                    {[30, 60, 90, 120].map((m) => <option key={m} value={m}>{t('fixed_only_opt', { dur: durLabel(m, lang) })}</option>)}
                  </select>
                  {f ? (
                    <label className="fixed__from"><span>{t('fixed_from')}</span>
                      <select value={f.anchor} onChange={(e) => save(f.dur, Number(e.target.value))}>{TIMES.map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
                    </label>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        <p className="muted small">{t('fixed_help')}</p>
      </section>
      <HoursForm t={t} lang={lang} dv={dv} days={days} act={act} />
      <Legend t={t} withMine={false} />
      {dv.rows.length ? <p className="muted small range-tip">{t('range_tip')}</p> : null}
      {dv.rows.length ? <Grid t={t} rows={dv.rows} courts={COURTS} cell={cell} onRange={openRange} /> : <p className="card muted">{t('no_slots')}</p>}
    </>
  );
}

function HoursForm({ t, lang, dv, days, act }) {
  const [courts, setCourts] = useState(COURTS.slice());
  const [from, setFrom] = useState(8 * 60);
  const [to, setTo] = useState(20 * 60);
  const [type, setType] = useState('open');
  const [copyFrom, setCopyFrom] = useState('');
  const toggle = (c) => setCourts((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c].sort()));
  const typeLabel = { open: t('st_open'), first: t('st_first'), match: t('st_match'), closed: t('st_closed'), remove: t('remove') };
  return (
    <details className="card tools" open={dv.rows.length === 0}>
      <summary>{t('set_hours')}</summary>
      <div className="tools__row">
        <span className="tools__lab">{t('courts')}</span>
        <div className="checks">
          <button type="button" className={`pill ${courts.length === COURTS.length ? 'on' : ''}`} onClick={() => setCourts(courts.length === COURTS.length ? [] : [...COURTS])}>{t('all')}</button>
          {COURTS.map((c) => <button key={c} type="button" className={`pill ${courts.includes(c) ? 'on' : ''}`} aria-pressed={courts.includes(c)} onClick={() => toggle(c)}>{courtLabel(t, c)}</button>)}
        </div>
      </div>
      <div className="tools__row">
        <label className="field field--inline"><span>{t('from')}</span>
          <select value={from} onChange={(e) => setFrom(Number(e.target.value))}>{TIMES.slice(0, -1).map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
        </label>
        <label className="field field--inline"><span>{t('to')}</span>
          <select value={to} onChange={(e) => setTo(Number(e.target.value))}>{TIMES.slice(1).map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
        </label>
      </div>
      <div className="tools__row">
        <span className="tools__lab">{t('type')}</span>
        <div className="checks">
          {['open', 'first', 'match', 'closed', 'remove'].map((k) => (
            <button key={k} type="button" className={`pill pill--${k} ${type === k ? 'on' : ''}`} aria-pressed={type === k} onClick={() => setType(k)}>{typeLabel[k]}</button>
          ))}
        </div>
      </div>
      <button
        type="button" className="btn btn--main" disabled={!courts.length || to <= from}
        onClick={() => act(() => api.post('/api/staff/slots', { day: dv.day, courts, from, to, type }))}
      >{t('apply')}</button>
      <div className="tools__row tools__copy">
        <label className="field field--inline"><span>{t('copy_from')}</span>
          <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">—</option>
            {days.filter((d) => d.day !== dv.day && d.slots > 0).map((d) => <option key={d.day} value={d.day}>{dayLabel(d.day, lang).full}</option>)}
          </select>
        </label>
        <button type="button" className="btn" disabled={!copyFrom} onClick={() => act(() => api.post(`/api/staff/day/${dv.day}/copy`, { from: copyFrom }))}>{t('copy')}</button>
      </div>
      <p className="muted small">{t('copy_warn')}</p>
    </details>
  );
}

function PlayerSelect({ value, onChange, active, label, exclude }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : '')}>
        <option value="">—</option>
        {active.filter((p) => p.id !== exclude).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
}

// Aviso para as jogadoras: aparece em destaque (a amarelo) no topo da página delas. Vazio = sem aviso.
// Álbuns de fotografias: nome (Dia 1, Dia 2, Cerimónia de abertura…) e ligação; a ordem é a que as pessoas veem
function PhotosEditor({ t, showToast }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { fetch('/api/photos').then((r) => r.json()).then((j) => setList(j.albums || [])).catch(() => setList([])); }, []);
  if (!list) return null;
  const set = (i, k, v) => setList(list.map((a, n) => (n === i ? { ...a, [k]: v } : a)));
  const move = (i, d) => { const n = [...list]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); setList(n); };
  const save = async () => {
    setErr('');
    try { const r = await api.post('/api/staff/photos', { albums: list }); setList(r.albums); showToast(t('saved')); } catch (e) { setErr(t.err(e)); }
  };
  return (
    <details className="card tools">
      <summary>{t('photos_edit_title')} · {list.length}</summary>
      <p className="muted small">{t('photos_edit_help')}</p>
      <p className="small">{t('photos_public')} <strong>{`${location.origin}/fotos`}</strong>{' '}
        <button type="button" className="btn btn--small" onClick={() => { try { navigator.clipboard.writeText(`${location.origin}/fotos`).then(() => showToast(t('photos_copied'))); } catch { /* sem área de transferência */ } }}>{t('photos_copy')}</button>
      </p>
      {list.map((a, i) => (
        <div className="albumrow" key={i}>
          <input aria-label={t('photos_name')} placeholder={t('photos_name')} maxLength={60} value={a.label} onChange={(e) => set(i, 'label', e.target.value)} />
          <input aria-label={t('photos_link')} placeholder="https://we.tl/…" maxLength={300} inputMode="url" value={a.url} onChange={(e) => set(i, 'url', e.target.value)} />
          <div className="albumrow__b">
            <button type="button" className="btn btn--small" disabled={i === 0} aria-label={t('photos_up')} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="btn btn--small" disabled={i === list.length - 1} aria-label={t('photos_down')} onClick={() => move(i, 1)}>↓</button>
            {a.url ? <a className="btn btn--small" href={a.url} target="_blank" rel="noopener noreferrer">{t('photos_test')}</a> : null}
            <button type="button" className="btn btn--small" onClick={() => setList(list.filter((_, n) => n !== i))}>{t('photos_remove')}</button>
          </div>
        </div>
      ))}
      <Notice>{err}</Notice>
      <div className="row row--tight">
        <button type="button" className="btn btn--small" onClick={() => setList([...list, { label: '', url: '' }])}>{t('photos_add')}</button>
        <button type="button" className="btn btn--small btn--main" onClick={save}>{t('save')}</button>
      </div>
    </details>
  );
}

// Avisos para as jogadoras: os três quadros de cor do topo da página delas. O diretor de prova muda o texto ou tira-o.
// a caixa de texto cresce com o texto, para se ler tudo sem andar com a barra
const linhas = (v) => Math.min(12, Math.max(3, Math.ceil(String(v || '').length / 32) + String(v || '').split('\n').length - 1));
const KINDS = [['red', 'notice_red', 'notice_red_help'], ['blue', 'notice_blue', 'notice_blue_help'], ['yellow', 'notice_yellow', 'notice_yellow_help']];
const TEAM_KINDS = [['red', 'notice_red', 'team_notice_red_help'], ['blue', 'notice_blue', 'team_notice_blue_help'], ['yellow', 'notice_yellow', 'team_notice_yellow_help']];
// O mesmo editor serve os avisos das jogadoras e (desde 28/11/2026) os da equipa
function NoticeEditor({ t, showToast, url = '/api/staff/notices', title = 'notice_title', help = 'notice_help', kinds = KINDS }) {
  const KINDS = kinds;
  const [n, setN] = useState(null);
  useEffect(() => { api.get(url).then(setN).catch(() => {}); }, [url]);
  if (!n) return null;
  const on = KINDS.filter(([k]) => n[k] && (n[k].pt || n[k].en)).length;
  const edit = (k, lang, v) => setN({ ...n, [k]: { ...n[k], [lang]: v } });
  const save = (k, body) => api.post(url, { kind: k, ...body }).then((r) => { setN(r); showToast(t('saved')); }, (e) => showToast(t.err(e && e.code ? e : { code: 'network', params: {} })));
  return (
    <details className="card tools notices-ed">
      <summary>{t(title)}{on ? ` · ${t('notice_on_n', { n: on })}` : ''}</summary>
      <p className="muted small">{t(help)}</p>
      {KINDS.map(([k, label, help]) => (
        <fieldset key={k} className={`notice-ed notice-ed--${k}`}>
          <legend><span className="notice-ed__dot" aria-hidden="true" />{t(label)}{n[k].pt || n[k].en ? '' : ` · ${t('notice_off')}`}</legend>
          <p className="muted small">{t(help)}</p>
          <label className="field"><span>Português</span><textarea rows={linhas(n[k].pt)} maxLength={600} value={n[k].pt} onChange={(e) => edit(k, 'pt', e.target.value)} /></label>
          <label className="field"><span>English</span><textarea rows={linhas(n[k].en)} maxLength={600} value={n[k].en} onChange={(e) => edit(k, 'en', e.target.value)} /></label>
          <div className="row row--tight">
            <button type="button" className="btn btn--small btn--main" onClick={() => save(k, n[k])}>{t('save')}</button>
            <button type="button" className="btn btn--small" onClick={() => save(k, { pt: '', en: '' })}>{t('notice_clear')}</button>
          </div>
        </fieldset>
      ))}
    </details>
  );
}

// Junta as meias horas seguidas da mesma marcação (mesmo campo e mesmas pessoas) num só bloco: 09:00–11:00
function mergeBlocks(list) {
  const key = (b) => [b.court, b.kind, b.p1.id, b.p2 ? b.p2.id : 0, b.coach || ''].join('|');
  const out = [];
  for (const b of [...list].sort((x, y) => x.start - y.start || x.court - y.court)) {
    const prev = out.find((g) => g.key === key(b) && g.end === b.start);
    if (prev) { prev.end = b.start + 30; prev.parts.push(b); } else out.push({ key: key(b), start: b.start, end: b.start + 30, parts: [b] });
  }
  return out.sort((x, y) => x.start - y.start || x.parts[0].court - y.parts[0].court);
}

function BookingLine({ t, b, end, editLabel, onEdit, onCancel }) {
  const [ask, setAsk] = useState(false);
  return (
    <li className="bline">
      <div>
        <strong>{b.kind === 'warmup' ? `${b.p1.name} · ${t('warmup_with', { name: b.coach || t('coach_default') })}` : `${b.p1.name} + ${b.p2?.name || ''}`}</strong>
        <span className="muted small">
          {courtLabel(t, b.court)} · {hhmm(b.start)}–{hhmm(end ?? b.start + 30)}{end && end - b.start > 30 ? ` (${end - b.start} min)` : ''} · {b.by.role === 'staff' ? t('booked_by_staff') : b.by.role === 'coach' ? t('booked_by_coach', { name: b.by.name }) : t('booked_by', { name: b.by.name })} · {fmtCreated(b.createdAt)}
        </span>
      </div>
      {ask ? (
        <div className="row row--tight">
          <span className="small">{t('confirm_cancel')}</span>
          <button type="button" className="btn btn--danger" onClick={() => { setAsk(false); onCancel(); }}>{t('yes_cancel')}</button>
          <button type="button" className="btn" onClick={() => setAsk(false)}>{t('keep')}</button>
        </div>
      ) : (
        <div className="row row--tight">
          <button type="button" className="btn btn--small" onClick={onEdit}>{editLabel || t('edit')}</button>
          <button type="button" className="btn btn--small btn--danger" onClick={() => setAsk(true)}>{t('cancel_block')}</button>
        </div>
      )}
    </li>
  );
}

function EditForm({ t, b, active, act, onDone }) {
  const [court, setCourt] = useState(b.court);
  const [start, setStart] = useState(b.start);
  const [p1, setP1] = useState(b.p1.id);
  const [p2, setP2] = useState(b.p2?.id ?? '');
  const [coach, setCoach] = useState(b.coach || '');
  return (
    <div className="card edit">
      <div className="tools__row">
        <label className="field field--inline"><span>{t('court')}</span>
          <select value={court} onChange={(e) => setCourt(Number(e.target.value))}>{COURTS.map((c) => <option key={c} value={c}>{courtLabel(t, c)}</option>)}</select>
        </label>
        <label className="field field--inline"><span>{t('time')}</span>
          <select value={start} onChange={(e) => setStart(Number(e.target.value))}>{TIMES.slice(0, -1).map((m) => <option key={m} value={m}>{hhmm(m)}</option>)}</select>
        </label>
      </div>
      <PlayerSelect label={t('player')} value={p1} onChange={setP1} active={active} />
      {b.kind === 'pair' ? <PlayerSelect label={t('player2')} value={p2} onChange={setP2} active={active} exclude={p1} /> : (
        <label className="field"><span>{t('coach_optional')}</span><input value={coach} onChange={(e) => setCoach(e.target.value)} placeholder={t('coach_ph')} /></label>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={onDone}>{t('cancel')}</button>
        <button
          type="button" className="btn btn--main"
          onClick={() => act(() => api.patch(`/api/staff/bookings/${b.id}`, b.kind === 'pair' ? { court, start, p1, p2 } : { court, start, p1, coach }), t('saved')).then((r) => { if (r) onDone(); })}
        >{t('save')}</button>
      </div>
    </div>
  );
}

// err/msg: os avisos aparecem também dentro da janela do bloco (antes ficavam escondidos por trás dela, 19/11/2026)
function BlockSheet({ t, lang, dv, sel, active, act, err, msg, onClose }) {
  const { court, start } = sel;
  const slot = dv.slots.find((s) => s.court === court && s.start === start);
  const here = dv.bookings.filter((b) => b.court === court && b.start === start);
  const [editing, setEditing] = useState(null);
  const [mode, setMode] = useState(null);
  const [a, setA] = useState('');
  const [b2, setB2] = useState('');
  const [coach, setCoach] = useState('');
  const [dur, setDur] = useState(30);
  const typeLabel = { open: t('st_open'), first: t('st_first'), match: t('st_match'), closed: t('st_closed') };
  const cur = slot ? slot.type : 'closed';

  return (
    <Sheet t={t} title={`${courtLabel(t, court)} · ${hhmm(start)}–${hhmm(start + 30)}`} onClose={onClose}>
      <p className="muted small">{dayLabel(dv.day, lang).full}</p>
      <Notice>{err}</Notice>
      <Notice kind="info">{msg}</Notice>
      <div className="field">
        <span>{t('block_type')}</span>
        <div className="checks">
          {TYPES.map((k) => (
            <button
              key={k} type="button" className={`pill pill--${k} ${cur === k ? 'on' : ''}`} aria-pressed={cur === k}
              onClick={() => act(() => api.post('/api/staff/slots', { day: dv.day, courts: [court], from: start, to: start + 30, type: k }))}
            >{typeLabel[k]}</button>
          ))}
        </div>
      </div>
      <h3 className="h3">{t('in_block')} <span className="muted small">{t('pairs', { n: here.length })}</span></h3>
      {here.length ? (
        <ul className="blist">
          {here.map((b) => (editing === b.id ? (
            <li key={b.id}><EditForm t={t} b={b} active={active} act={act} onDone={() => setEditing(null)} /></li>
          ) : (
            <BookingLine key={b.id} t={t} b={b} onEdit={() => setEditing(b.id)} onCancel={() => act(() => api.del(`/api/staff/bookings/${b.id}`))} />
          )))}
        </ul>
      ) : <p className="muted small">{t('empty_block')}</p>}

      {here.length < 2 ? (
        <>
          <div className="row">
            <button type="button" className={`btn ${mode === 'pair' ? 'btn--main' : ''}`} onClick={() => setMode(mode === 'pair' ? null : 'pair')}>{t('add_pair')}</button>
            <button type="button" className={`btn ${mode === 'warmup' ? 'btn--main' : ''}`} onClick={() => setMode(mode === 'warmup' ? null : 'warmup')}>{t('add_warmup')}</button>
          </div>
          {mode ? (
            <div className="card edit">
              <PlayerSelect label={t('player')} value={a} onChange={setA} active={active} />
              {mode === 'pair' ? <PlayerSelect label={t('player2')} value={b2} onChange={setB2} active={active} exclude={a} /> : (
                <label className="field"><span>{t('coach_optional')}</span><input value={coach} onChange={(e) => setCoach(e.target.value)} placeholder={t('coach_ph')} /></label>
              )}
              <fieldset className="seg">
                <legend>{t('duration')} · {hhmm(start)}–{hhmm(start + dur)}</legend>
                {[30, 60, 90, 120].map((m) => <button key={m} type="button" className={dur === m ? 'on' : ''} aria-pressed={dur === m} onClick={() => setDur(m)}>{m} min</button>)}
              </fieldset>
              <button
                type="button" className="btn btn--main"
                disabled={!a || (mode === 'pair' && !b2)}
                onClick={() => act(() => api.post('/api/staff/bookings', { day: dv.day, court, start, duration: dur, kind: mode, p1: a, p2: mode === 'pair' ? b2 : null, coach: mode === 'warmup' ? coach : null }), t('saved'))
                  .then((r) => { if (r) { setMode(null); setA(''); setB2(''); setCoach(''); setDur(30); } })}
              >{t('save')}</button>
            </div>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

// Várias horas de uma vez (pedido do Luís a 25/11/2026): na grelha, a organização arrasta o rato por várias horas (e campos)
// e muda o tipo de todas de uma vez (por exemplo «Jogos») ou marca uma dupla ou um aquecimento para o tempo todo.
// As marcações vão em bocados de até 120 min seguidos, que é o máximo de cada marcação; a lista junta-os num só bloco.
function RangeSheet({ t, lang, dv, range, active, act, err, msg, onClose }) {
  const { courts, from, to } = range;
  const [mode, setMode] = useState(null);
  const [a, setA] = useState('');
  const [b2, setB2] = useState('');
  const [coach, setCoach] = useState('');
  const typeLabel = { open: t('st_open'), first: t('st_first'), match: t('st_match'), closed: t('st_closed'), remove: t('remove') };
  const one = courts.length === 1;
  const where = one ? courtLabel(t, courts[0]) : `${t('courts')} ${courts.join(', ')}`;
  const book = () => act(async () => {
    let r;
    for (let st = from; st < to; st += 120) {
      r = await api.post('/api/staff/bookings', { day: dv.day, court: courts[0], start: st, duration: Math.min(120, to - st), kind: mode, p1: a, p2: mode === 'pair' ? b2 : null, coach: mode === 'warmup' ? coach : null });
    }
    return r;
  }, t('saved')).then((r) => { if (r) onClose(); });
  return (
    <Sheet t={t} title={`${where} · ${hhmm(from)}–${hhmm(to)}`} onClose={onClose}>
      <p className="muted small">{dayLabel(dv.day, lang).full} · {t('range_n', { n: (to - from) / 30 * courts.length, min: to - from })}</p>
      <Notice>{err}</Notice>
      <Notice kind="info">{msg}</Notice>
      <div className="field">
        <span>{t('range_type')}</span>
        <div className="checks">
          {[...TYPES, 'remove'].map((k) => (
            <button
              key={k} type="button" className={`pill pill--${k}`}
              onClick={() => act(() => api.post('/api/staff/slots', { day: dv.day, courts, from, to, type: k })).then((r) => { if (r) onClose(); })}
            >{typeLabel[k]}</button>
          ))}
        </div>
      </div>
      {one ? (
        <>
          <h3 className="h3">{t('range_book')}</h3>
          <div className="row">
            <button type="button" className={`btn ${mode === 'pair' ? 'btn--main' : ''}`} onClick={() => setMode(mode === 'pair' ? null : 'pair')}>{t('add_pair')}</button>
            <button type="button" className={`btn ${mode === 'warmup' ? 'btn--main' : ''}`} onClick={() => setMode(mode === 'warmup' ? null : 'warmup')}>{t('add_warmup')}</button>
          </div>
          {mode ? (
            <div className="card edit">
              <PlayerSelect label={t('player')} value={a} onChange={setA} active={active} />
              {mode === 'pair' ? <PlayerSelect label={t('player2')} value={b2} onChange={setB2} active={active} exclude={a} /> : (
                <label className="field"><span>{t('coach_optional')}</span><input value={coach} onChange={(e) => setCoach(e.target.value)} placeholder={t('coach_ph')} /></label>
              )}
              <p className="muted small">{t('duration')} · {hhmm(from)}–{hhmm(to)} ({to - from} min)</p>
              <button type="button" className="btn btn--main" disabled={!a || (mode === 'pair' && !b2)} onClick={book}>{t('save')}</button>
            </div>
          ) : null}
        </>
      ) : <p className="muted small">{t('range_many')}</p>}
    </Sheet>
  );
}

function BookingsTab({ t, lang, dv, active, act }) {
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null); // bloco aberto para alterar meia hora a meia hora
  const blocks = mergeBlocks(dv.bookings);
  const cancelAll = (parts) => act(async () => { let r; for (const x of parts) r = await api.del(`/api/staff/bookings/${x.id}`); return r; });
  return (
    <section className="card">
      <h2 className="h3">{t('all_bookings')} · {dayLabel(dv.day, lang).full}</h2>
      {dv.bookings.length === 0 ? <p className="muted">{t('none_day')}</p> : (
        <div className="bcols">
          {COURTS.map((court) => {
            const mine = blocks.filter((g) => g.parts[0].court === court);
            return (
              <div key={court} className="bcol">
                <h3 className="bcol__h">{courtLabel(t, court)} <span className="muted small">{mine.length}</span></h3>
                {mine.length ? (
        <ul className="blist">
          {mine.map((g) => {
            const first = g.parts[0];
            if (g.parts.length === 1) {
              return editing === first.id ? (
                <li key={first.id}><EditForm t={t} b={first} active={active} act={act} onDone={() => setEditing(null)} /></li>
              ) : (
                <BookingLine key={first.id} t={t} b={first} onEdit={() => setEditing(first.id)} onCancel={() => act(() => api.del(`/api/staff/bookings/${first.id}`))} />
              );
            }
            const id = `${g.key}-${g.start}`;
            return open === id ? (
              <li key={id} className="bgroup">
                <button type="button" className="link" onClick={() => { setOpen(null); setEditing(null); }}>{t('block_close', { from: hhmm(g.start), to: hhmm(g.end) })}</button>
                <ul className="blist">
                  {g.parts.map((b) => (editing === b.id ? (
                    <li key={b.id}><EditForm t={t} b={b} active={active} act={act} onDone={() => setEditing(null)} /></li>
                  ) : (
                    <BookingLine key={b.id} t={t} b={b} onEdit={() => setEditing(b.id)} onCancel={() => act(() => api.del(`/api/staff/bookings/${b.id}`))} />
                  )))}
                </ul>
              </li>
            ) : (
              <BookingLine key={id} t={t} b={first} end={g.end} editLabel={t('block_open')} onEdit={() => setOpen(id)} onCancel={() => cancelAll(g.parts)} />
            );
          })}
        </ul>
                ) : <p className="muted small">{t('none_court')}</p>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// Convite da jogadora, em inglês, para colar no WhatsApp: a ligação já leva o código.
// Texto por omissão; o diretor de prova pode mudá-lo no separador «Convites».
export function playerInviteDefault() {
  return [
    'Hi {nome}! 👋',
    'This is your personal page for {torneio}.',
    '',
    '👉 Open it here: {link}',
    '',
    `There you can book your practice courts${isOn('shuttle') ? ' and the shuttle' : ''}.`,
    'If it asks for a code, yours is {codigo}.',
  ].join('\n');
}
function playerInvite(p) {
  return fillInvite('player', playerInviteDefault(), p, `${location.origin}${href('/')}#${p.code}`);
}

function PlayersTab({ t, players, act, reload, showToast }) {
  const social = compOn(); // torneio social: cada inscrito/a tem também o clube
  const [club, setClub] = useState({});
  const [names, setNames] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [nm, setNm] = useState('');
  const [delId, setDelId] = useState(null); // jogadora à espera da segunda confirmação para ser excluída
  const list = players.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) || p.code.includes(q.toUpperCase()) || (p.club || '').toLowerCase().includes(q.toLowerCase()));

  function csv() {
    const rows = social ? [['Nome', 'Clube', 'Código', 'Estado'], ...players.map((p) => [p.name, p.club || '', p.code, p.active ? 'Ativo/a' : 'Desativado/a'])] : [['Nome', 'Código', 'Estado'], ...players.map((p) => [p.name, p.code, p.active ? 'Ativa' : 'Desativada'])];
    const txt = '﻿' + rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `codigos-jogadores-${tc.slug || 'torneio'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const patch = (id, body) => act(() => api.patch(`/api/staff/players/${id}`, body), t('saved')).then((r) => { if (r) reload(); return r; });
  // Quem já entrou na app (primeira entrada com o código) e a quem já foi copiado o convite
  const actives = players.filter((p) => p.active);
  const entered = actives.filter((p) => p.firstLogin);
  const missing = actives.filter((p) => !p.firstLogin);
  const invited = actives.filter((p) => p.invitedAt);
  const stamp = (iso) => new Date(iso).toLocaleString('pt-PT', { timeZone: tc.tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const copyNames = (arr) => navigator.clipboard.writeText(arr.map((p) => p.name).join('\n')).then(() => showToast(t('pl_copied', { n: arr.length })), () => showToast(t('team_copy_failed')));

  return (
    <>
      <section className="card">
        <h2 className="h3">{t(social ? 'comp_people_add' : 'add_players')}</h2>
        <p className="muted small">{t(social ? 'comp_people_help' : 'add_players_help')}</p>
        <textarea rows={4} value={names} onChange={(e) => setNames(e.target.value)} placeholder={social ? t('comp_people_ph') : undefined} />
        <button
          type="button" className="btn btn--main" disabled={!names.trim()}
          onClick={() => act(() => (social ? api.post('/api/staff/comp/people', { lines: names.split('\n') }) : api.post('/api/staff/players', { names: names.split('\n') }))).then((r) => { if (r) { setNames(''); reload(); } })}
        >{t('add')}</button>
      </section>
      {/* texto do convite de WhatsApp, logo antes dos códigos */}
      <InviteBox t={t} showToast={showToast} kind="player" def={playerInviteDefault()} sample={players.find((p) => p.active)} />
      <section className="card print-area">
        <div className="row row--between">
          <h2 className="h3">{t('n_players', { n: players.length })}</h2>
          <div className="row row--tight no-print">
            <button type="button" className="btn btn--small" onClick={csv} disabled={!players.length}>{t('download_codes')}</button>
            <button type="button" className="btn btn--small" onClick={() => window.print()} disabled={!players.length}>{t('print_codes')}</button>
          </div>
        </div>
        <div className="plsum no-print">
          <strong>{t('pl_sum', { n: entered.length, total: actives.length })}</strong>
          <div className="row row--tight">
            <button type="button" className="btn btn--small" disabled={!entered.length} onClick={() => copyNames(entered)}>{t('pl_copy_in', { n: entered.length })}</button>
            <button type="button" className="btn btn--small" disabled={!missing.length} onClick={() => copyNames(missing)}>{t('pl_copy_out', { n: missing.length })}</button>
            <button type="button" className="btn btn--small" disabled={!invited.length} onClick={() => copyNames(invited)}>{t('pl_copy_inv', { n: invited.length })}</button>
          </div>
          {tc.legacy ? <p className="muted small">{t('pl_sum_note')}</p> : null}
        </div>
        <p className="muted small no-print">{t('codes_private')}</p>
        <input className="no-print search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} />
        <ul className="plist">
          {list.map((p) => (
            <li key={p.id} className={p.active ? '' : 'off'}>
              {editing === p.id ? (
                <span className="pl-edit">
                  <label className="sr-only" htmlFor={`pl-nm-${p.id}`}>{t('pl_name')}</label>
                  <input id={`pl-nm-${p.id}`} value={nm} maxLength={80} onChange={(e) => setNm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && nm.trim()) patch(p.id, { name: nm }).then((r) => { if (r) setEditing(null); }); if (e.key === 'Escape') setEditing(null); }} autoFocus />
                  <span className="row row--tight">
                    <button type="button" className="btn btn--small btn--main" disabled={!nm.trim()} onClick={() => patch(p.id, { name: nm }).then((r) => { if (r) setEditing(null); })}>{t('save')}</button>
                    <button type="button" className="btn btn--small" onClick={() => setEditing(null)}>{t('cancel')}</button>
                  </span>
                  <small className="muted">{t('pl_edit_help')}</small>
                </span>
              ) : (
                <button type="button" className="plist__name link" onClick={() => { setEditing(p.id); setNm(p.name); }}>{p.name}</button>
              )}
              {social ? (
                <input
                  className="plist__club no-print" aria-label={t('comp_club')} placeholder={t('comp_club')} maxLength={60} value={club[p.id] ?? p.club ?? ''}
                  onChange={(e) => setClub({ ...club, [p.id]: e.target.value })}
                  onBlur={() => { if (club[p.id] != null && club[p.id] !== (p.club || '')) act(() => api.patch(`/api/staff/comp/people/${p.id}`, { club: club[p.id] }), t('saved')).then((r) => { if (r) reload(); }); }}
                />
              ) : null}
              <code className="plist__code">{p.code}</code>
              <span className="plist__st no-print">
                {p.firstLogin ? <span className="chip chip--ok">{t('pl_in', { at: stamp(p.firstLogin) })}</span> : <span className="chip chip--no">{t('pl_not_in')}</span>}
                {p.invitedAt ? <span className="chip">{t('pl_invited', { at: stamp(p.invitedAt) })}</span> : null}
              </span>
              <span className="row row--tight no-print">
                <button type="button" className="btn btn--small btn--main" onClick={() => navigator.clipboard.writeText(playerInvite(p)).then(() => { showToast(t('team_inv_copied', { name: p.name })); api.post(`/api/staff/players/${p.id}/invited`, {}).then(reload, () => {}); }, () => showToast(t('team_copy_failed')))}>{t('team_inv_btn')}</button>
                <button type="button" className="btn btn--small" onClick={() => patch(p.id, { newCode: true })}>{t('new_code')}</button>
                <button type="button" className="btn btn--small" onClick={() => { setEditing(p.id); setNm(p.name); setDelId(null); }}>{t('pl_edit')}</button>
                <button type="button" className="btn btn--small" onClick={() => patch(p.id, { active: !p.active })}>{p.active ? t('deactivate') : t('activate')}</button>
                <button type="button" className="btn btn--small btn--danger" onClick={() => setDelId(delId === p.id ? null : p.id)} aria-expanded={delId === p.id}>{t('pl_delete')}</button>
              </span>
              {delId === p.id ? (
                <div className="pl-del no-print" role="alertdialog" aria-label={t('pl_delete_q', { name: p.name })}>
                  <strong>{t('pl_delete_q', { name: p.name })}</strong>
                  <p className="small">{t('pl_delete_help')}</p>
                  <span className="row row--tight">
                    <button
                      type="button" className="btn btn--small btn--danger-solid"
                      onClick={() => act(() => api.del(`/api/staff/players/${p.id}`)).then((r) => { if (r) { setDelId(null); showToast(t('pl_deleted', { name: p.name, n: r.cancelled || 0 })); reload(); } })}
                    >{t('pl_delete_yes')}</button>
                    <button type="button" className="btn btn--small" onClick={() => setDelId(null)}>{t('pl_delete_no')}</button>
                  </span>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
