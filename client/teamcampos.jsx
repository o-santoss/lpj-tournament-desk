// Campos de treino para a equipa: só ver. Quem anda pelo recinto responde logo a uma jogadora («a que horas treino?»).
import { useEffect, useState } from 'react';
import { hhmm, dayLabel, courtLabel } from './i18n.js';
import { DayChips, Notice, Grid } from './ui.jsx';
import { COURTS } from './torneio.js';

export function TeamCampos({ t, lang, code }) {
  const [d, setD] = useState(null);
  const [day, setDay] = useState('');
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    let off = false;
    const load = () => fetch(`/api/team/campos${day ? `/${day}` : ''}`, { headers: { 'X-Team-Code': code } })
      .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(j.error || { code: 'server_error' }))))
      .then((j) => { if (!off) { setD(j); setErr(''); } }, (e) => { if (!off) setErr(t.err(e)); });
    load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => { off = true; clearInterval(id); };
  }, [day, code, t]);

  if (!d) return <><Notice>{err}</Notice>{err ? null : <p className="muted center">{t('loading')}</p>}</>;
  if (!d.view) return <p className="card muted">{t('tc_none')}</p>;
  const v = d.view;
  const slots = new Map(v.slots.map((s) => [`${s.court}-${s.start}`, s]));
  const at = new Map();
  for (const b of v.bookings) { const k = `${b.court}-${b.start}`; at.set(k, [...(at.get(k) || []), b]); }
  const nome = (b) => (b.kind === 'warmup' ? `${b.p1} + ${b.coach || t('coach').toLowerCase()}` : [b.p1, b.p2].filter(Boolean).join(' / '));
  const cell = (court, start) => {
    const s = slots.get(`${court}-${start}`);
    const bs = at.get(`${court}-${start}`) || [];
    const type = s ? s.type : 'closed';
    const past = v.now && v.now.day === v.day && start + 30 <= v.now.min;
    if (bs.length) return { cls: bs.length >= 2 ? 'full' : 'half', label: nome(bs[0]), sub: bs[1] ? nome(bs[1]) : null, disabled: true, past, title: bs.map(nome).join(' · ') };
    const label = { open: t('tc_free'), first: t('tc_free'), match: t('st_match'), closed: t('st_closed') }[type] || type;
    return { cls: type, label, disabled: true, past, title: label };
  };
  const procura = q.trim().toLowerCase();
  const achadas = procura ? v.bookings.filter((b) => [b.p1, b.p2, b.coach].some((x) => x && x.toLowerCase().includes(procura))).sort((a, b) => a.start - b.start) : [];
  return (
    <>
      <p className="muted small">{t('tc_help')}</p>
      <DayChips t={t} lang={lang} days={d.days} value={v.day} onChange={setDay} />
      <label className="field"><span>{t('tc_search')}</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('tc_search_ph')} />
      </label>
      {procura ? (
        <section className="card">
          {achadas.length ? achadas.map((b, i) => (
            <p key={i} className="tc-hit"><b>{hhmm(b.start)}–{hhmm(b.start + 30)}</b> · {courtLabel(t, b.court)} · {nome(b)}{b.kind === 'warmup' ? ` (${t('tc_warmup')})` : ''}</p>
          )) : <p className="muted">{t('tc_nohit', { day: dayLabel(v.day, lang).full })}</p>}
        </section>
      ) : null}
      {v.rows.length ? <Grid t={t} rows={v.rows} courts={COURTS} cell={cell} /> : <p className="card muted">{t('no_slots')}</p>}
    </>
  );
}
