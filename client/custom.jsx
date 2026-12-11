// Módulos próprios do torneio (criados no gestor): «Informação» e «Pedidos». Ver server/custom.js.
import { useEffect, useState } from 'react';
import { Notice } from './ui.jsx';

// Texto simples: parágrafos separados por linha em branco; ligações https:// clicáveis
export function Rich({ text }) {
  const paras = String(text || '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const link = (s, k) => s.split(/(https?:\/\/[^\s)]+)/g).map((x, i) => (/^https?:\/\//.test(x) ? <a key={`${k}-${i}`} href={x} target="_blank" rel="noopener noreferrer">{x}</a> : x));
  return paras.map((p, i) => <p key={i} className="cm__p">{p.split('\n').flatMap((l, j) => (j ? [<br key={`b${j}`} />, ...link(l, j)] : link(l, j)))}</p>);
}

const when = (iso, lang) => new Date(iso).toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const stLabel = (t, s) => t({ pending: 'cm_pending', done: 'cm_done', declined: 'cm_declined', cancelled: 'cm_cancelled' }[s] || 'cm_pending');

// Para as jogadoras e para a equipa. call(method, path, body) → Promise do JSON (com a sessão ou o código da equipa)
export function CustomPage({ t, lang, mod, call, showToast }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState({ option: '', qty: 1, note: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setD(null); call('GET', `/api/mod/${mod.id}`).then(setD).catch((e) => setErr(t.err(e))); }, [mod.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { setD(await call('POST', `/api/mod/${mod.id}/requests`, { option: f.option || d.options[0], qty: Number(f.qty), note: f.note })); setF({ option: '', qty: 1, note: '' }); showToast(t('cm_sent')); } catch (x) { setErr(t.err(x)); } finally { setBusy(false); }
  }
  async function cancel(id) {
    setBusy(true); setErr('');
    try { setD(await call('POST', `/api/mod/${mod.id}/requests/${id}/cancel`)); } catch (x) { setErr(t.err(x)); } finally { setBusy(false); }
  }

  if (!d) return <><Notice>{err}</Notice>{err ? null : <p className="muted center">{t('loading')}</p>}</>;
  return (
    <div className="cm">
      <section className="card">
        <h2 className="h3">{d.module.name}</h2>
        {d.text ? <Rich text={d.text} /> : (d.module.type === 'info' ? <p className="muted">{t('cm_empty')}</p> : null)}
      </section>
      <Notice>{err}</Notice>
      {d.module.type === 'pedidos' ? (
        <>
          {!d.canRequest ? <p className="card muted">{t('cm_general_code')}</p> : !d.options.length ? <p className="card muted">{t('cm_no_options')}</p> : (
            <form className="card cm__form" onSubmit={send}>
              <h3 className="h3">{t('cm_ask')}</h3>
              <label className="field"><span>{t('cm_option')}</span>
                <select value={f.option || d.options[0]} onChange={(e) => setF({ ...f, option: e.target.value })}>{d.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
              </label>
              <label className="field"><span>{t('cm_qty')}</span><input type="number" min="1" max="20" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label>
              <label className="field"><span>{t('cm_note')}</span><input maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
              <button type="submit" className="btn btn--main" disabled={busy}>{t('cm_send')}</button>
            </form>
          )}
          {d.mine.length ? (
            <section className="card">
              <h3 className="h3">{t('cm_mine')}</h3>
              {d.mine.map((r) => (
                <div key={r.id} className={`cm__req cm__req--${r.status}`}>
                  <div><b>{r.qty > 1 ? `${r.qty} × ` : ''}{r.option}</b> <span className="chip">{stLabel(t, r.status)}</span></div>
                  <small className="muted">{when(r.createdAt, lang)}{r.note ? ` · ${r.note}` : ''}</small>
                  {r.reply ? <p className="cm__reply">{r.reply}</p> : null}
                  {r.status === 'pending' ? <button type="button" className="btn btn--small" disabled={busy} onClick={() => cancel(r.id)}>{t('cm_cancel')}</button> : null}
                </div>
              ))}
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// Para o diretor de prova: escreve o texto e as opções, e trata os pedidos
export function CustomStaff({ t, lang, mod, api, showToast }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [opts, setOpts] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const [reply, setReply] = useState({});
  const [busy, setBusy] = useState(false);
  const fill = (r) => { setD(r); setText(r.text); setOpts(r.options.join('\n')); };
  useEffect(() => { setD(null); api.get(`/api/staff/mod/${mod.id}`).then(fill).catch((e) => setErr(t.err(e))); }, [mod.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mod.type !== 'pedidos') return undefined;
    const id = setInterval(() => { if (document.visibilityState === 'visible') api.get(`/api/staff/mod/${mod.id}`).then((r) => setD(r)).catch(() => {}); }, 30000);
    return () => clearInterval(id);
  }, [mod.id, mod.type]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setBusy(true); setErr('');
    try { fill(await api.post(`/api/staff/mod/${mod.id}`, { text, options: opts.split('\n') })); showToast(t('saved')); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  async function mark(r, status) {
    setBusy(true); setErr('');
    try { setD(await api.post(`/api/staff/mod/${mod.id}/requests/${r.id}`, { status, reply: reply[r.id] ?? r.reply })); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }

  if (!d) return <><Notice>{err}</Notice>{err ? null : <p className="muted center">{t('loading')}</p>}</>;
  const reqs = d.requests.filter((r) => !onlyPending || r.status === 'pending');
  const nPend = d.requests.filter((r) => r.status === 'pending').length;
  return (
    <div className="cm">
      <Notice>{err}</Notice>
      <section className="card cm__form">
        <h2 className="h3">{d.module.name}</h2>
        <label className="field"><span>{t('cm_text')}</span>
          <textarea rows={Math.max(5, text.split('\n').length + 1)} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="muted small">{t('cm_text_help')}</p>
        {d.module.type === 'pedidos' ? (
          <>
            <label className="field"><span>{t('cm_options')}</span>
              <textarea rows={Math.max(4, opts.split('\n').length + 1)} value={opts} onChange={(e) => setOpts(e.target.value)} />
            </label>
            <p className="muted small">{t('cm_options_help')}</p>
          </>
        ) : null}
        <button type="button" className="btn btn--main" disabled={busy} onClick={save}>{t('save')}</button>
      </section>
      {d.module.type === 'pedidos' ? (
        <section className="card">
          <div className="row row--between">
            <h3 className="h3">{t('cm_requests')} ({nPend})</h3>
            <label className="pg-row pg-row--inline"><input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /><span>{t('cm_filter_pending')}</span></label>
          </div>
          {!reqs.length ? <p className="muted">{t('cm_none')}</p> : reqs.map((r) => (
            <div key={r.id} className={`cm__req cm__req--${r.status}`}>
              <div><b>{r.who.name}</b> · {r.qty > 1 ? `${r.qty} × ` : ''}{r.option} <span className="chip">{stLabel(t, r.status)}</span></div>
              <small className="muted">{when(r.createdAt, lang)}{r.who.role === 'team' ? ` · ${t('g_c_team')}` : ''}{r.note ? ` · ${r.note}` : ''}</small>
              {r.status !== 'cancelled' ? (
                <>
                  <label className="field cm__replyin"><span className="sr-only">{t('cm_reply')}</span><input maxLength={300} placeholder={t('cm_reply')} value={reply[r.id] ?? r.reply} onChange={(e) => setReply({ ...reply, [r.id]: e.target.value })} /></label>
                  <div className="g-actions">
                    {r.status !== 'done' ? <button type="button" className="btn btn--main btn--small" disabled={busy} onClick={() => mark(r, 'done')}>{t('cm_done')}</button> : null}
                    {r.status !== 'declined' ? <button type="button" className="btn btn--small" disabled={busy} onClick={() => mark(r, 'declined')}>{t('cm_declined')}</button> : null}
                    {r.status !== 'pending' ? <button type="button" className="btn btn--small" disabled={busy} onClick={() => mark(r, 'pending')}>{t('cm_reopen')}</button> : null}
                  </div>
                </>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
