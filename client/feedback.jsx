// Opinião sobre a app: 1 a 5 estrelas e um comentário. Aparece às jogadoras e ao staff quando a organização liga o pedido.
import { useCallback, useEffect, useState } from 'react';
import { Notice } from './ui.jsx';

async function ask(method, headers, body) {
  let r;
  try { r = await fetch('/api/feedback', { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }); } catch { throw { code: 'network', params: {} }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw j.error || { code: 'server_error', params: {} };
  return j;
}

// headers: { Authorization } da jogadora, ou { 'X-Team-Code' } do staff
export function FeedbackCard({ t, headers }) {
  const [st, setSt] = useState(null);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [edit, setEdit] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(headers);
  useEffect(() => {
    let live = true;
    ask('GET', headers).then((j) => { if (live) { setSt(j); if (j.mine) { setStars(j.mine.stars); setComment(j.mine.comment || ''); } } }).catch(() => {});
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st || (!st.on && !st.mine)) return null;
  async function send(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { setSt(await ask('POST', headers, { stars, comment })); setEdit(false); } catch (x) { setErr(t.err(x)); } finally { setBusy(false); }
  }
  if (st.mine && !edit) {
    return (
      <section className="card fb">
        <strong>{t('fb_thanks')}</strong>
        <p className="fb__stars" aria-label={t('fb_n_stars', { n: st.mine.stars })}>{'★'.repeat(st.mine.stars)}<span>{'★'.repeat(5 - st.mine.stars)}</span></p>
        {st.mine.comment ? <p className="muted small">{st.mine.comment}</p> : null}
        <button type="button" className="link" onClick={() => setEdit(true)}>{t('fb_change')}</button>
      </section>
    );
  }
  return (
    <form className="card fb" onSubmit={send}>
      <strong>{t('fb_title')}</strong>
      <p className="muted small">{t('fb_help')}</p>
      <div className="fb__pick" role="radiogroup" aria-label={t('fb_title')}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={t('fb_n_stars', { n })} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}>★</button>
        ))}
      </div>
      <label className="field"><span>{t('fb_comment')}</span>
        <textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('fb_comment_ph')} />
      </label>
      <Notice>{err}</Notice>
      <button type="submit" className="btn btn--main" disabled={!stars || busy}>{t('fb_send')}</button>
    </form>
  );
}

// Painel da organização: liga ou desliga o pedido e mostra as respostas
export function FeedbackStaff({ t, api, showToast }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get('/api/staff/feedback').then(setD).catch((e) => setErr(t.err(e))), [api, t]);
  useEffect(() => { load(); }, [load]);
  if (!d) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;
  const avg = (l) => (l.length ? (l.reduce((s, x) => s + x.stars, 0) / l.length).toFixed(1).replace('.', ',') : '—');
  const groups = [['player', t('profile_player')], ['team', t('team_profile')]];
  return (
    <>
      <section className={`card daystatus ${d.on ? 'daystatus--on' : ''}`}>
        <div>
          <strong>{t('fb_ask_title')}</strong> · <span className={`chip ${d.on ? 'chip--on' : ''}`}>{d.on ? t('fb_on') : t('fb_off')}</span>
          <p className="muted small">{d.on ? t('fb_on_help') : t('fb_off_help')}</p>
        </div>
        <button type="button" className={`btn ${d.on ? '' : 'btn--main'}`} onClick={() => api.post('/api/staff/feedback/on', { on: !d.on }).then((r) => { setD(r); showToast(t('saved')); }).catch((e) => setErr(t.err(e)))}>{d.on ? t('fb_turn_off') : t('fb_turn_on')}</button>
      </section>
      <Notice>{err}</Notice>
      <section className="card">
        <div className="row row--between"><h2 className="h3">{t('fb_results')}</h2><span className="acc-total">{avg(d.items)} ★</span></div>
        <p className="muted small">{groups.map(([k, l]) => { const x = d.items.filter((i) => i.role === k); return `${l}: ${avg(x)} ★ (${x.length})`; }).join(' · ')}</p>
        {d.items.length ? (
          <ul className="acc-list">
            {d.items.map((x) => (
              <li key={`${x.role}-${x.personId}`}>
                <span className="fb__stars fb__stars--s">{'★'.repeat(x.stars)}<span>{'★'.repeat(5 - x.stars)}</span></span>
                <span className="acc-what">{x.name || '—'}<small>{x.role === 'player' ? t('profile_player') : t('team_profile')}</small></span>
                {x.comment ? <span className="fb__c">{x.comment}</span> : null}
              </li>
            ))}
          </ul>
        ) : <p className="muted small">{t('fb_none')}</p>}
      </section>
    </>
  );
}
