// App da jogadora: entrada com código, agenda (grelha) e as minhas reservas.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { makeApi } from './api.js';
import { hhmm, dayLabel, courtLabel, durLabel } from './i18n.js';
import { Header, Hero, Footer, Legend, Grid, DayChips, Sheet, Notice, useToast, LoginCard } from './ui.jsx';
import { ShuttlePlayer, ShuttleAccepted, aceitesPorVer, lerVistosShuttle, guardarVistosShuttle } from './shuttle.jsx';
import { FeedbackCard } from './feedback.jsx';
import { COURTS, shows, isOn, href, tc } from './torneio.js';
import { CustomPage } from './custom.jsx';
import { LfpTab } from './lfp.jsx';
import { PlayerComp, compOn } from './comp.jsx';

const api = makeApi('player');

// Aviso bem à vista: cada dia só abre para reservas na véspera, ao final do dia — com os próximos dias ainda fechados
// WhatsApp da driver do shuttle (indicado pelo Luís a 13/11/2026)
const WA_SHUTTLE = '351912898858';

// Texto de um aviso na língua da jogadora; cada mudança de linha fica um parágrafo
const pick = (n, lang) => (n ? (lang === 'en' ? (n.en || n.pt) : (n.pt || n.en)) || '' : '');
const paras = (txt) => txt.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => <span key={i} className="opennote__par">{l}</span>);

function OpenNote({ t, lang, soon, notice, notices, personal }) {
  // vermelho e azul: texto que a organização escreve no painel (sem dados, ficam os de sempre)
  const red = notices ? pick(notices.red, lang) : t('courts_after_matches');
  const blue = notices ? pick(notices.blue, lang) : t('welcome_desk_opens');
  const mine = personal ? (lang === 'en' ? (personal.en || personal.pt) : (personal.pt || personal.en)) : '';
  const msg = notice ? (lang === 'en' ? (notice.en || notice.pt) : (notice.pt || notice.en)) : '';
  const next = (soon || []).slice(0, 3);
  const prev = (d) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  return (
    <>
    <>
      {red ? (
        <section className="rednote" role="alert">
          <span className="rednote__i" aria-hidden="true">!</span>
          <strong>{paras(red)}</strong>
        </section>
      ) : null}
      {blue ? (
        <section className="infonote">
          <span className="infonote__i" aria-hidden="true">i</span>
          <strong>{paras(blue)}</strong>
        </section>
      ) : null}
    </>
    {/* Nos torneios da plataforma o quadro amarelo só aparece com o aviso que o diretor escreve (pedido do Luís a 21/11/2026);
        a regra fixa «só abrem na véspera» é do MLO */}
    {msg || mine || tc.legacy ? (
    <section className="opennote" role="note">
      <span className="opennote__i" aria-hidden="true">!</span>
      <div>
        {mine ? <strong className="opennote__msg opennote__mine">{mine}</strong> : null}
        {msg ? <strong className={`opennote__msg${mine ? ' opennote__sub' : ''}`}>{paras(msg)}</strong> : null}
        {/* Com aviso da organização, o quadro amarelo mostra só o aviso (pedido do Luís a 18/11/2026); sem aviso, fica a regra da véspera */}
        {msg || mine ? null : (
          <>
            <strong>{t('days_open_title')}</strong>
            {next.length ? (
              <ul>
                {next.map((d) => <li key={d}><b>{dayLabel(d, lang).full}</b> {t('days_open_when', { day: dayLabel(prev(d), lang).full })}</li>)}
              </ul>
            ) : <p>{t('days_open_note')}</p>}
          </>
        )}
      </div>
    </section>
    ) : null}
    </>
  );
}

// Perfil Staff: cada pessoa da equipa entra com o seu código e segue para o seu horário (/equipa)
function StaffLogin({ t }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function enter(code) {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/team', { headers: { 'X-Team-Code': code } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw j.error || { code: 'server_error', params: {} };
      try { localStorage.setItem('mlo_team_code', code); } catch { /* segue na mesma */ }
      location.href = href('/equipa');
    } catch (e) { setErr(t.err(e && e.code ? e : { code: 'network', params: {} })); setBusy(false); }
  }
  return (
    <>
      <p className="chip chip--profile chip--center">{t('profile')}: {t('team_profile')}</p>
      <LoginCard t={t} id="code-staff" label={t('team_code_personal')} help={t('team_code_help')} onSubmit={enter} busy={busy} error={err} />
    </>
  );
}

function started(day, start, now) {
  if (!now) return false;
  if (day < now.day) return true;
  if (day > now.day) return false;
  return start <= now.min;
}

export default function PlayerApp({ t, lang, setLang }) {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(api.hasToken());
  const [loginErr, setLoginErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(null);
  const [view, setView] = useState(null);
  const [viewErr, setViewErr] = useState('');
  // torneio social sem campos de treino: abre nos jogos
  const [tab, setTab] = useState(compOn() && !isOn('campos') ? 'jogos' : 'agenda');
  const [shuttle, setShuttle] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [mineSel, setMineSel] = useState(null);
  const [toast, showToast] = useToast();
  // Depois de reservar ou pedir shuttle, a jogadora avisa a driver por WhatsApp (mensagem já escrita; é ela que carrega em enviar)
  const [wa, setWa] = useState('');
  const waText = (kind, x) => [
    kind === 'ask' ? 'Madeira Ladies Open · PEDIDO de shuttle (a aguardar resposta)' : 'Madeira Ladies Open · Shuttle reservado',
    me?.player?.name || '',
    `${dayLabel(x.day, 'pt').full} · ${hhmm(x.time)}`,
    `${x.origin} → ${x.dest}`,
    x.plus ? '2 pessoas (jogador/a + treinador)' : '1 pessoa',
  ].join('\n');

  // Contador do separador «Parceiro/a»: pedidos de outros/as e mensagens por ler
  const lfpBadge = useCallback((r) => {
    setMe((m) => (m ? { ...m, lfp: { open: r.open.length, unread: r.chats.reduce((n, c) => n + c.unread, 0), mine: !!r.mine } } : m));
  }, []);
  // Fora do separador, vê de vez em quando se há convites ou mensagens novas
  const lfpOn = !!me?.lfp;
  useEffect(() => {
    if (!lfpOn || tab === 'lfp') return undefined;
    const id = setInterval(() => { api.get('/api/lfp').then(lfpBadge).catch(() => {}); }, 30000);
    return () => clearInterval(id);
  }, [lfpOn, tab, lfpBadge]);

  const loadMe = useCallback(async () => {
    const r = await api.get('/api/me');
    setMe(r);
    setDay((d) => (d && r.days.includes(d) ? d : (r.days.find((x) => x >= r.now.day) || r.days[0] || null)));
    return r;
  }, []);

  useEffect(() => {
    api.onLogout(() => { setMe(null); setView(null); });
    // A ligação do convite traz o código depois do «#»: entra logo com ele e limpa a barra de endereço
    const h = (location.hash || '').replace(/^#/, '').trim().toUpperCase();
    if (/^[A-Z0-9]{4,12}$/.test(h)) {
      try { history.replaceState(null, '', location.pathname); } catch { /* fica como está */ }
      setLoading(true);
      api.post('/api/login', { code: h }).then((r) => { api.setToken(r.token); return loadMe(); })
        .catch((e) => { if (!api.hasToken()) setLoginErr(t.err(e)); else return loadMe().catch(() => {}); })
        .finally(() => setLoading(false));
      return;
    }
    if (!api.hasToken()) return;
    loadMe().catch(() => {}).finally(() => setLoading(false));
  }, [loadMe]);

  const loadDay = useCallback(async (d) => {
    if (!d) return;
    try {
      setViewErr('');
      setView(await api.get(`/api/day/${d}`));
    } catch (e) {
      setView(null);
      setViewErr(t.err(e));
    }
  }, [t]);

  useEffect(() => { if (me && day) loadDay(day); }, [me?.player?.id, day, loadDay]);

  const loadShuttle = useCallback(() => api.get('/api/shuttle').then(setShuttle).catch(() => {}), []);
  // O shuttle carrega logo ao entrar (e ao mudar de separador), para o aviso «pedido aceite» aparecer em qualquer separador
  useEffect(() => { if (me && shows('shuttle', 'j')) loadShuttle(); }, [me?.player?.id, tab, loadShuttle]);
  // Com pedidos à espera de resposta, o shuttle volta a carregar de minuto a minuto, mesmo noutro separador
  const pendRef = useRef(false);
  pendRef.current = !!shuttle?.requests?.some((r) => r.status === 'pending');
  const [shVistos, setShVistos] = useState(lerVistosShuttle);
  const shOk = aceitesPorVer(shuttle, shVistos);
  const shOkVisto = () => { const v = [...new Set([...shVistos, ...shOk.map(({ r }) => r.id)])]; guardarVistosShuttle(v); setShVistos(v); };

  // Atualiza a disponibilidade (e o shuttle, se estiver aberto) de minuto a minuto
  useEffect(() => {
    if (!me) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible' || sheet) return;
      loadMe().catch(() => {});
      if (day) loadDay(day);
      if (tab === 'shuttle' || pendRef.current) loadShuttle();
    }, 60000);
    return () => clearInterval(id);
  }, [me, day, sheet, tab, loadDay, loadMe, loadShuttle]);

  async function login(code) {
    setBusy(true);
    setLoginErr('');
    try {
      const r = await api.post('/api/login', { code });
      api.setToken(r.token);
      await loadMe();
    } catch (e) {
      setLoginErr(t.err(e));
    } finally {
      setBusy(false);
    }
  }

  // Treinador: escolhe por qual das suas jogadoras está a marcar (tudo o resto é o que ela vê)
  async function switchPlayer(id) {
    if (!me || id === me.player.id) return;
    try {
      await api.post('/api/coach/player', { player: id });
      setView(null); setShuttle(null); setSheet(null); setMineSel(null);
      await loadMe();
      showToast(t('co_now', { name: (me.coach.players.find((x) => x.id === id) || {}).name || '' }));
    } catch (e) { showToast(t.err(e)); }
  }

  // Cancelar um treino (antes de começar): liberta o lugar e os minutos das duas jogadoras
  async function cancelBooking(id) {
    const r = await api.del(`/api/bookings/${id}`);
    if (r.view && r.view.day === day) setView(r.view);
    setMe((m) => ({ ...m, bookings: r.bookings }));
    showToast(t('training_cancelled'));
  }

  async function logout() {
    try { await api.post('/api/logout'); } catch { /* ignora */ }
    api.clear();
    setMe(null);
    setView(null);
    setDay(null);
  }

  const cells = useMemo(() => new Map((view?.cells || []).map((c) => [`${c.court}-${c.start}`, c])), [view]);

  if (loading) return <div className="wrap"><p className="muted center pad">{t('loading')}</p></div>;

  if (!me) {
    return (
      <div className="wrap">
        <Header t={t} lang={lang} setLang={setLang} />
        <Hero t={t} title={compOn() && !isOn('campos') ? t('comp_hero') : undefined} />
        <main className="main">
          <p className="chip chip--profile chip--center">{t('profile')}: {t('profile_player')}</p>
          <LoginCard t={t} label={t('code_label')} help={t('code_help')} onSubmit={login} busy={busy} error={loginErr} />
          {!tc.legacy ? <p className="muted small center">{t('co_login_note')}</p> : null}
          {compOn() ? <p className="center"><a className="btn" href={href('/prova')}>{t('comp_see_public')}</a></p> : null}
          {isOn('equipa') ? <StaffLogin t={t} /> : null}
        </main>
        <Footer t={t} staffLink />
      </div>
    );
  }

  const stateOf = (c) => {
    if (!c || c.type === 'closed') return 'closed';
    if (c.mine) return 'mine';
    if (c.type === 'match') return 'match';
    if (c.used >= 2) return 'full';
    return c.type === 'first' ? 'first' : 'open';
  };
  // Cor do bloco: verde = campo vazio; amarelo = já lá está uma dupla (ainda cabe outra)
  const colorOf = (c, st) => {
    if ((st === 'open' || st === 'first') && c && c.used === 1) return 'half';
    return st;
  };

  function cell(court, start) {
    const c = cells.get(`${court}-${start}`);
    const st = stateOf(c);
    const past = started(day, start, view?.now);
    const free = c ? 2 - c.used : 0;
    // Jogadoras que estão nesse bloco com treinador (primeiro nome), à vista de todas
    // Quem está nesse bloco (primeiros nomes), à vista de todas: duplas «Ana + Rita» e, com treinador, «Ana + trein.»
    const first = (n) => n.split(' ')[0];
    const cn = c && c.who && c.who.length ? c.who.map((w) => (w.coach
      ? (w.coachName ? t('coach_tag_n', { name: w.names.map(first).join(', '), coach: first(w.coachName) }) : t('coach_tag', { name: w.names.map(first).join(', ') }))
      : w.names.map(first).join(' + '))).join(' · ') : '';
    const base = { cls: colorOf(c, st), past, coach: cn || null };
    if (st === 'mine') {
      const who = c.mine.kind === 'warmup' ? (c.mine.coach || t('coach')) : (c.mine.partner || '').split(' ')[0];
      return { ...base, label: t('you'), sub: who, disabled: false, title: t('st_mine'), onClick: () => setMineSel(c.mine) };
    }
    if (st === 'open' || st === 'first') {
      const places = t('places_n', { n: free * 2 }); // vagas em jogadoras: cada dupla ocupa 2
      return {
        ...base,
        label: st === 'first' ? (lang === 'pt' ? 'Só 1.º' : '1st only') : places,
        sub: st === 'first' ? places : null,
        disabled: past,
        title: (st === 'first' ? t('st_first') : t('st_open')) + (cn ? ` · ${base.coach}` : ''),
        onClick: () => setSheet({ court, start }),
      };
    }
    const label = { full: t('st_full'), match: t('st_match'), closed: t('st_closed') }[st];
    return { ...base, label, disabled: true, title: cn ? `${label} · ${base.coach}` : label };
  }

  const myDay = me.bookings.find((b) => b.day === day);
  const myMinutes = view?.myMinutes ?? 0; // marcados e ainda por treinar
  const maxMin = view?.maxMinutes ?? 60;
  const nextEnd = view?.myNextEnd ? hhmm(view.myNextEnd) : null;

  return (
    <div className="wrap">
      <Header t={t} lang={lang} setLang={setLang} who={me.coach ? me.coach.name : me.player.name} profile={t(me.coach ? 'profile_coach' : 'profile_player')} onLogout={logout} compact clock />
      <Hero t={t} title={compOn() && !isOn('campos') ? t('comp_hero') : undefined} />
      <main className="main">
        {me.coach ? <CoachBar t={t} me={me} onSwitch={switchPlayer} /> : null}
        <div className="tabs" role="tablist">
          {/* torneio social: os jogos do/a jogador/a e a inscrição de pares */}
          {compOn() ? <button type="button" role="tab" aria-selected={tab === 'jogos'} className={tab === 'jogos' ? 'on' : ''} onClick={() => setTab('jogos')}>{t('comp_tab_player')}</button> : null}
          {isOn('campos') ? (
            <>
              <button type="button" role="tab" aria-selected={tab === 'agenda'} className={tab === 'agenda' ? 'on' : ''} onClick={() => setTab('agenda')}>{t('tab_agenda')}</button>
              <button type="button" role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>
                {t('tab_mine')}{me.bookings.length ? <b className="count">{me.bookings.reduce((n, d) => n + d.items.length, 0)}</b> : null}
              </button>
            </>
          ) : null}
          {/* «Procuro parceiro/a»: só quando o diretor o liga nas Regras do torneio */}
          {me.lfp ? (
            <button type="button" role="tab" aria-selected={tab === 'lfp'} className={tab === 'lfp' ? 'on' : ''} onClick={() => setTab('lfp')}>
              {t('tab_lfp')}{me.lfp.unread ? <b className="count count--alert">{me.lfp.unread}</b> : me.lfp.open ? <b className="count">{me.lfp.open}</b> : null}
            </button>
          ) : null}
          {shows('shuttle', 'j') ? <button type="button" role="tab" aria-selected={tab === 'shuttle'} className={tab === 'shuttle' ? 'on' : ''} onClick={() => setTab('shuttle')}>{t('tab_shuttle')}{shOk.length ? <b className="count count--ok">✓</b> : null}</button> : null}
          {/* módulos próprios do torneio (gestor da plataforma) */}
          {(tc.custom || []).filter((m) => m.pages.includes('j')).map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={tab === `c:${m.id}`} className={tab === `c:${m.id}` ? 'on' : ''} onClick={() => setTab(`c:${m.id}`)}>{m.name}</button>
          ))}
        </div>
        <ShuttleAccepted t={t} lang={lang} list={shOk} onSee={tab === 'shuttle' ? null : () => { setTab('shuttle'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} onGot={shOkVisto} />

        {tab === 'jogos' && compOn() ? (
          <PlayerComp t={t} lang={lang} showToast={showToast} call={(method, path, body) => (method === 'GET' ? api.get(path) : method === 'DELETE' ? api.del(path) : api.post(path, body))} />
        ) : tab === 'agenda' ? (
          me.days.length === 0 ? <><OpenNote t={t} lang={lang} soon={me.soon} notice={me.notice} notices={me.notices} personal={me.personal} /><p className="card muted">{t('no_days')}</p></> : (
            <>
              <OpenNote t={t} lang={lang} soon={me.soon} notice={me.notice} notices={me.notices} personal={me.personal} />
              <DayChips days={me.days} lang={lang} value={day} onChange={setDay} />
              <div className="status">
                <span>{dayLabel(day, lang).full} · {t('madeira_time')} {view?.now ? hhmm(view.now.min) : ''}</span>
                <strong className={myMinutes >= maxMin ? 'warn' : ''}>{t(view?.rules?.reset === false ? 'minutes_today_day' : 'minutes_today', { m: myMinutes, max: maxMin })}</strong>
              </div>
              <div className="dayrule" role="note">
                <b className="dayrule__n">{maxMin}<small>min</small></b>
                <div><strong>{t(view?.rules?.reset === false ? 'day_rule_title_day' : 'day_rule_title', { max: maxMin })}</strong><p>{t(view?.rules?.reset === false ? 'day_rule_note_day' : 'day_rule_note')}</p></div>
              </div>
              {Object.entries(view?.fixed || {}).map(([c, f]) => (
                <div className="dayrule dayrule--hour" role="note" key={c}>
                  <b className="dayrule__n">{f.dur}<small>min</small></b>
                  <div><strong>{t('fixed_title', { court: courtLabel(t, Number(c)), dur: durLabel(f.dur, lang) })}</strong><p>{t('fixed_rule', { dur: durLabel(f.dur, lang), a: hhmm(f.anchor), b: hhmm(f.anchor + f.dur), c: hhmm(f.anchor + 2 * f.dur) })}</p></div>
                </div>
              ))}
              {myMinutes >= maxMin && view?.rules?.reset === false ? <Notice kind="info">{t('limit_reached_day', { max: maxMin })}</Notice> : myMinutes >= maxMin && nextEnd ? <Notice kind="info">{t('limit_reached', { max: maxMin, end: nextEnd })}</Notice> : null}
              <Legend t={t} />
              <Notice>{viewErr}</Notice>
              {view && view.rows.length === 0 ? <p className="card muted">{t('no_slots')}</p> : null}
              {view && view.rows.length ? <Grid t={t} rows={view.rows} courts={COURTS} cell={cell} /> : null}
              {myDay ? <MyDay t={t} d={myDay} lang={lang} onCancel={cancelBooking} /> : null}
            </>
          )
        ) : tab.startsWith('c:') && (tc.custom || []).some((m) => `c:${m.id}` === tab) ? (
          <CustomPage t={t} lang={lang} mod={tc.custom.find((m) => `c:${m.id}` === tab)} showToast={showToast} call={(method, path, body) => (method === 'GET' ? api.get(path) : api.post(path, body))} />
        ) : tab === 'lfp' && me.lfp ? (
          <LfpTab t={t} api={api} onBadge={lfpBadge} showToast={showToast} />
        ) : tab === 'shuttle' ? (
          <ShuttlePlayer
            t={t} lang={lang} data={shuttle}
            onBook={async (trip, plus) => {
              const tr = (shuttle?.trips || []).find((x) => x.id === trip);
              setShuttle(await api.post('/api/shuttle/bookings', { trip, plus })); showToast(t('shuttle_booked'));
              if (tr) setWa(waText('book', { ...tr, plus }));
            }}
            onCancel={async (id) => { setShuttle(await api.del(`/api/shuttle/bookings/${id}`)); showToast(t('shuttle_cancelled')); }}
            onRequest={async (f) => { const r = await api.post('/api/shuttle/requests', f); setShuttle(r); showToast(t(r.joined ? 'shuttle_joined' : 'shuttle_request_sent')); setWa(waText(r.joined ? 'book' : 'ask', f)); }}
            onCancelRequest={async (id) => { setShuttle(await api.del(`/api/shuttle/requests/${id}`)); showToast(t('shuttle_req_cancelled')); }}
          />
        ) : (
          me.bookings.length === 0 ? <p className="card muted">{t('no_bookings')}</p> : me.bookings.map((d) => <MyDay key={d.day} t={t} d={d} lang={lang} showDay onCancel={cancelBooking} />)
        )}
        {shows('sugestoes', 'j') && !me.coach ? <FeedbackCard t={t} headers={{ Authorization: `Bearer ${(() => { try { return localStorage.getItem('mlo_player_token') || ''; } catch { return ''; } })()}` }} /> : null}
      </main>
      <Footer t={t} />
      {toast}
      {wa ? (
        <Sheet t={t} title={t('wa_title')} onClose={() => setWa('')}>
          <p>{t('wa_note')}</p>
          <pre className="wa__msg">{wa}</pre>
          <div className="row">
            <button type="button" className="btn" onClick={() => setWa('')}>{t('close')}</button>
            <a className="btn btn--wa" href={`https://wa.me/${tc.legacy ? WA_SHUTTLE : String(shuttle?.info?.phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(wa)}`} target="_blank" rel="noopener noreferrer" onClick={() => setWa('')}>{t('wa_send')}</a>
          </div>
        </Sheet>
      ) : null}
      {mineSel ? (
        <MineSheet
          t={t} lang={lang} sel={mineSel}
          items={(me.bookings.find((d) => d.day === mineSel.day)?.items || []).filter((x) => x.grp === mineSel.grp)}
          onClose={() => setMineSel(null)}
          onCancel={async (id) => { await cancelBooking(id); setMineSel(null); }}
        />
      ) : null}
      {sheet && view ? (
        <BookSheet
          t={t} lang={lang} day={day} sel={sheet} view={view} cells={cells} me={me}
          onClose={() => setSheet(null)}
          onDone={(r) => { setView(r.view); setMe((m) => ({ ...m, bookings: r.bookings })); setSheet(null); showToast(t('booked_ok')); }}
        />
      ) : null}
    </div>
  );
}

function MyDay({ t, d, lang, showDay, onCancel }) {
  const [confirm, setConfirm] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function cancel(b) {
    setErr('');
    setBusy(true);
    try { await onCancel(b.id); setConfirm(null); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  // Meias horas seguidas da mesma marcação, no mesmo campo e com a mesma parceira, juntam-se numa linha
  const pieces = [];
  for (const b of d.items) {
    const p = pieces[pieces.length - 1];
    if (p && p.grp === b.grp && p.court === b.court && p.end === b.start && p.kind === b.kind && p.partner === b.partner && (p.coach || '') === (b.coach || '')) p.end = b.end;
    else pieces.push({ ...b });
  }
  return (
    <section className="card mine">
      <div className="mine__head">
        <strong>{showDay ? dayLabel(d.day, lang).full : t('tab_mine')}</strong>
        <span className="chip">{t('total_day', { m: d.minutes })}</span>
      </div>
      <ul className="mine__list">
        {pieces.map((b, i) => {
          // Um treino de 60 a 120 min são vários blocos com o mesmo grupo: aparece como um só; o botão fica no último
          const last = i === pieces.length - 1 || pieces[i + 1].grp !== b.grp;
          const g = d.items.filter((x) => x.grp === b.grp);
          const can = g.some((x) => x.canCancel);
          const range = `${hhmm(Math.min(...g.map((x) => x.start)))}–${hhmm(Math.max(...g.map((x) => x.end)))}`;
          return (
            <li key={b.id}>
              <span className="mine__when">{courtLabel(t, b.court)} · {hhmm(b.start)}–{hhmm(b.end)}</span>
              <span className="mine__who">
                {b.kind === 'warmup' ? t('warmup_with', { name: b.coach || t('coach_default') }) : t('with', { name: b.partner })}
              </span>
              <span className="muted small">
                {b.byCoach ? t('booked_by_coach', { name: b.byCoach }) : b.bookedBy === 'staff' ? t('booked_by_staff') : b.bookedBy === 'self' ? t('booked_by_you') : t('booked_by', { name: b.bookedBy })}
              </span>
              {last && onCancel && can ? (
                confirm === b.grp ? (
                  <span className="mine__cancel">
                    <span className="muted small">{t('cancel_training_note')}</span>
                    <span className="row row--tight">
                      <button type="button" className="btn btn--small" onClick={() => setConfirm(null)}>{t('cancel')}</button>
                      <button type="button" className="btn btn--small btn--danger" disabled={busy} onClick={() => cancel(b)}>{t('cancel_training_confirm', { time: range })}</button>
                    </span>
                  </span>
                ) : (
                  <span className="row row--tight mine__cancel">
                    <button type="button" className="btn btn--small" onClick={() => { setErr(''); setConfirm(b.grp); }}>{t('cancel_training', { time: range })}</button>
                  </span>
                )
              ) : null}
            </li>
          );
        })}
      </ul>
      <Notice>{err}</Notice>
    </section>
  );
}

// Toque no bloco laranja: o treino da jogadora, com a opção de cancelar
function MineSheet({ t, lang, sel, items, onClose, onCancel }) {
  const list = items.length ? items : [sel];
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const can = list.some((x) => x.canCancel);
  const range = `${hhmm(Math.min(...list.map((x) => x.start)))}–${hhmm(Math.max(...list.map((x) => x.end)))}`;
  const by = sel.byCoach ? t('booked_by_coach', { name: sel.byCoach }) : sel.bookedBy === 'staff' ? t('booked_by_staff') : sel.bookedBy === 'self' ? t('booked_by_you') : t('booked_by', { name: sel.bookedBy });
  async function cancel() {
    setErr('');
    setBusy(true);
    try { await onCancel(sel.id); } catch (e) { setErr(t.err(e)); setBusy(false); }
  }
  return (
    <Sheet t={t} title={t('your_training')} onClose={onClose}>
      <p className="sheet__what"><strong>{courtLabel(t, sel.court)}</strong> · {range} · {dayLabel(sel.day, lang).full}</p>
      <ul className="mine__list">
        {list.map((b) => (
          <li key={b.id}>
            <span className="mine__when">{hhmm(b.start)}–{hhmm(b.end)}</span>
            <span className="mine__who">{b.kind === 'warmup' ? t('warmup_with', { name: b.coach || t('coach_default') }) : t('with', { name: b.partner })}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">{by}</p>
      {can && confirm ? <p className="muted small">{t('cancel_training_note')}</p> : null}
      {can && sel.bookedBy === 'staff' ? <p className="muted small">{t('cancel_staff_ok')}</p> : null}
      <Notice>{err}</Notice>
      <div className="row">
        <button type="button" className="btn" onClick={confirm ? () => setConfirm(false) : onClose}>{confirm ? t('cancel') : t('close')}</button>
        {can ? (
          confirm
            ? <button type="button" className="btn btn--danger" disabled={busy} onClick={cancel}>{t('cancel_training_confirm', { time: range })}</button>
            : <button type="button" className="btn btn--danger" onClick={() => setConfirm(true)}>{t('cancel_training', { time: range })}</button>
        ) : null}
      </div>
    </Sheet>
  );
}

function BookSheet({ t, lang, day, sel, view, cells, onClose, onDone }) {
  const { court } = sel;
  // Campo com duração obrigatória: a reserva tem sempre essa duração e começa numa das horas certas desse campo;
  // se a jogadora tocar a meio, a reserva recua para o início desse período
  const ho = (view.fixed && view.fixed[court]) || null;
  const start = ho ? sel.start - ((((sel.start - ho.anchor) % ho.dur) + ho.dur) % ho.dur) : sel.start;
  const c = cells.get(`${court}-${start}`);
  const next = cells.get(`${court}-${start + 30}`);
  const maxMin = view.maxMinutes ?? 60;
  const myMinutes = view.myMinutes ?? 0;
  const nextEnd = view.myNextEnd ? hhmm(view.myNextEnd) : '';
  // Durações possíveis: até ao máximo do dia e enquanto os blocos seguintes estiverem livres neste campo
  const free = (st) => { const x = cells.get(`${court}-${st}`); return !!x && (x.type === 'open' || x.type === 'first') && x.used < 2 && !x.mine && !started(day, st, view.now); };
  let reach = 30;
  while (reach < 120 && free(start + reach)) reach += 30;
  const durations = [30, 60, 90, 120].filter((m) => m <= maxMin);
  const hoFree = !ho || Array.from({ length: ho.dur / 30 }, (_, i) => free(start + i * 30)).every(Boolean);
  const canSixty = maxMin >= 60 && reach >= 60;
  const [dur, setDur] = useState(ho ? ho.dur : 30);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [who, setWho] = useState('pair'); // 'pair' = com parceira; 'coach' = com treinador
  const [coach, setCoach] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const isFirst = c?.type === 'first' || (dur >= 60 && next?.type === 'first');
  // Já se sabe antes de confirmar: mostra logo quando pode voltar a marcar
  const over = myMinutes + dur > maxMin;
  const resetOn = view.rules?.reset !== false;
  const coachOn = view.rules?.coach !== false; // o diretor pode tirar a opção «Com treinador»
  const overText = over ? t.err({ code: resetOn ? 'daily_limit' : 'daily_limit_day', params: { self: true, minutes: myMinutes, max: maxMin, end: nextEnd } }) : '';

  async function confirm() {
    setErr('');
    if (who === 'pair' && !p1) { setErr(t.err({ code: 'partner_required' })); return; }
    setBusy(true);
    try {
      const partners = Array.from({ length: dur / 30 }, (_, i) => Number(i === 0 ? p1 : (p2 || p1)));
      const r = await api.post('/api/bookings', who === 'coach'
        ? { day, court, start, duration: dur, partners: [], withCoach: true, coach }
        : { day, court, start, duration: dur, partners });
      onDone(r);
    } catch (e) {
      setErr(t.err(e));
    } finally {
      setBusy(false);
    }
  }

  const opts = view.players.map((p) => (
    <option key={p.id} value={p.id} disabled={p.minutes + 30 > maxMin}>
      {p.name}{p.minutes ? ` · ${p.minutes} min` : ''}
    </option>
  ));

  return (
    <Sheet t={t} title={t('book_title')} onClose={onClose}>
      <p className="sheet__what">
        <strong>{courtLabel(t, court)}</strong> · {hhmm(start)}–{hhmm(start + dur)} · {dayLabel(day, lang).full}
      </p>
      {c?.who?.length ? <p className="coachhere">{t('who_here', { names: c.who.map((w) => (w.coach ? (w.coachName ? t('who_coach_n', { name: w.names.join(', '), coach: w.coachName }) : t('who_coach', { name: w.names.join(', ') })) : w.names.join(' + '))).join('; ') })}</p> : null}
      {ho ? <Notice kind="info">{t(hoFree ? 'fixed_note' : 'fixed_taken', { dur: durLabel(ho.dur, lang), time: hhmm(start), end: hhmm(start + ho.dur) })}</Notice> : (
        <fieldset className="seg">
          <legend>{t('duration')}</legend>
          {durations.map((m) => (
            <button key={m} type="button" className={dur === m ? 'on' : ''} aria-pressed={dur === m} disabled={m > reach} onClick={() => setDur(m)}>{m} min</button>
          ))}
        </fieldset>
      )}
      {ho ? null : maxMin < 60 ? <p className="muted small">{t('day_30_only')}</p> : (reach < Math.min(120, maxMin) ? <p className="muted small">{t('next_unavailable_n', { time: hhmm(start + reach), max: reach })}</p> : null)}
      {coachOn ? (
        <fieldset className="seg">
          <legend>{t('train_with')}</legend>
          <button type="button" className={who === 'pair' ? 'on' : ''} aria-pressed={who === 'pair'} onClick={() => setWho('pair')}>{t('with_partner')}</button>
          <button type="button" className={who === 'coach' ? 'on' : ''} aria-pressed={who === 'coach'} onClick={() => setWho('coach')}>{t('with_coach')}</button>
        </fieldset>
      ) : null}
      {coachOn && who === 'coach' ? (
        <>
          <label className="field"><span>{t('coach_optional')}</span><input value={coach} maxLength={80} onChange={(e) => setCoach(e.target.value)} placeholder={t('coach_ph')} /></label>
          <p className="muted small">{t('with_coach_note')}</p>
        </>
      ) : (<>
      <label className="field">
        <span>{dur >= 60 ? `${t('partner')} · ${hhmm(start)}–${hhmm(start + 30)}` : t('partner')}</span>
        <select value={p1} onChange={(e) => setP1(e.target.value)}>
          <option value="">{t('choose_partner')}</option>
          {opts}
        </select>
      </label>
      {dur >= 60 ? (
        <label className="field">
          <span>{dur === 60 ? t('partner_second') : t('partner_rest')} · {hhmm(start + 30)}–{hhmm(start + dur)}</span>
          <select value={p2} onChange={(e) => setP2(e.target.value)}>
            <option value="">{t('same_partner')}</option>
            {opts}
          </select>
        </label>
      ) : null}
      </>)}
      {isFirst ? <p className="muted small">{t('first_block_note')}</p> : null}
      {dur >= 60 ? <p className="muted small">{t('sixty_note')}</p> : null}
      {over ? <Notice kind="info">{overText}</Notice> : null}
      <Notice>{err}</Notice>
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="btn btn--main" disabled={busy || over || !hoFree} onClick={confirm}>{t('confirm')}</button>
      </div>
    </Sheet>
  );
}

// Barra do treinador: por qual jogadora está a marcar (só as que o diretor lhe atribuiu)
function CoachBar({ t, me, onSwitch }) {
  const first = (n) => String(n || '').split(' ')[0];
  return (
    <section className="card coachbar" aria-label={t('co_bar')}>
      <p className="coachbar__t"><b>{t('co_bar')}</b></p>
      <div className="coachbar__list" role="group" aria-label={t('co_bar')}>
        {me.coach.players.map((x) => (
          <button key={x.id} type="button" className={`btn btn--small${x.id === me.player.id ? ' btn--main' : ''}`} aria-pressed={x.id === me.player.id} onClick={() => onSwitch(x.id)}>{x.name}</button>
        ))}
      </div>
      <p className="muted small">{t('co_bar_help', { name: first(me.player.name) })}</p>
    </section>
  );
}
