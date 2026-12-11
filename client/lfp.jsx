// «Procuro parceiro/a» (pedido do Luís a 21/11/2026): lista de quem procura parceiro/a, «Quero treinar» = match,
// e um chat simples só entre os dois. Sem dias nem horas: combinam no chat e marcam o campo na Agenda.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Notice } from './ui.jsx';
import { tc } from './torneio.js';

// «há 5 min», «há 2 h», «há 3 dias»
export function ago(t, iso) {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return t('lfp_now');
  if (min < 60) return t('lfp_ago_min', { n: min });
  const h = Math.round(min / 60);
  if (h < 24) return t('lfp_ago_h', { n: h });
  return t('lfp_ago_d', { n: Math.round(h / 24) });
}

export function LfpTab({ t, api, onBadge, showToast }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [chatId, setChatId] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get('/api/lfp');
      setData(r);
      setErr('');
      onBadge(r);
    } catch (e) { setErr(t.err(e)); }
  }, [api, onBadge, t]);

  useEffect(() => {
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, [load]);

  async function run(fn, ok) {
    setBusy(true);
    setErr('');
    try {
      const r = await fn();
      setData(r);
      onBadge(r);
      if (ok) showToast(ok);
      return r;
    } catch (e) {
      setErr(t.err(e));
      load();
      return null;
    } finally { setBusy(false); }
  }

  if (chatId) return <Chat t={t} api={api} id={chatId} onBack={() => { setChatId(null); load(); }} />;
  if (!data) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;

  return (
    <div className="lfp">
      <section className={`card lfp__me ${data.mine ? 'lfp__me--on' : ''}`}>
        {data.mine ? (
          <>
            <strong>{t('lfp_on')}</strong>
            <p className="muted small">{t('lfp_on_help')}</p>
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => api.del('/api/lfp'))}>{t('lfp_stop')}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--main lfp__big" disabled={busy} onClick={() => run(() => api.post('/api/lfp'), t('lfp_posted'))}>{t('lfp_btn')}</button>
            <p className="muted small">{t('lfp_help')}</p>
          </>
        )}
      </section>
      {err ? <Notice>{err}</Notice> : null}

      <section className="card">
        <h2 className="h3">{t('lfp_list')}{data.open.length ? <b className="count">{data.open.length}</b> : null}</h2>
        {data.open.length ? (
          <ul className="lfp__list">
            {data.open.map((r) => (
              <li key={r.id}>
                <span><b>{r.name}</b><small className="muted">{ago(t, r.at)}</small></span>
                <button
                  type="button" className="btn btn--main" disabled={busy}
                  onClick={async () => { const x = await run(() => api.post(`/api/lfp/${r.id}/accept`), t('lfp_match')); if (x?.chat) setChatId(x.chat); }}
                >{t('lfp_accept')}</button>
              </li>
            ))}
          </ul>
        ) : <p className="muted small">{t(data.mine ? 'lfp_none_else' : 'lfp_none')}</p>}
      </section>

      {data.chats.length ? (
        <section className="card">
          <h2 className="h3">{t('lfp_chats')}</h2>
          <ul className="lfp__chats">
            {data.chats.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setChatId(c.id)}>
                  <span>
                    <b>{c.with.name}</b>
                    <small className="muted">{c.last ? `${c.last.mine ? `${t('lfp_you')}: ` : ''}${c.last.text}` : t('lfp_no_msgs')}</small>
                  </span>
                  {c.unread ? <b className="count">{c.unread}</b> : <span className="lfp__go" aria-hidden="true">›</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Chat({ t, api, id, onBack }) {
  const [c, setC] = useState(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const count = useRef(0);

  const load = useCallback(async () => {
    try { setC(await api.get(`/api/lfp/chats/${id}`)); } catch (e) { setErr(t.err(e)); }
  }, [api, id, t]);

  useEffect(() => {
    load();
    const iv = setInterval(load, 5000);
    return () => clearInterval(iv);
  }, [load]);

  // desce até à última mensagem quando chega uma nova
  useEffect(() => {
    const n = c ? c.messages.length : 0;
    if (n !== count.current) { count.current = n; end.current?.scrollIntoView({ block: 'end' }); }
  }, [c]);

  async function send(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setErr('');
    try {
      setC(await api.post(`/api/lfp/chats/${id}`, { text }));
      setText('');
    } catch (x) { setErr(t.err(x)); } finally { setBusy(false); }
  }

  return (
    <section className="card lfp-chat">
      <div className="lfp-chat__top">
        <button type="button" className="btn" onClick={onBack}>‹ {t('lfp_back')}</button>
        <strong>{c ? t('lfp_chat_with', { name: c.with.name }) : t('loading')}</strong>
      </div>
      <p className="muted small">{t('lfp_chat_note')}</p>
      <div className="lfp-chat__msgs" aria-live="polite">
        {c && !c.messages.length ? <p className="muted small center">{t('lfp_no_msgs')}</p> : null}
        {(c?.messages || []).map((m) => (
          <div key={m.id} className={`lfp-msg ${m.mine ? 'lfp-msg--me' : ''}`}>
            <span>{m.text}</span>
            <small>{new Date(m.at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: tc.tz || 'Atlantic/Madeira' })}</small>
          </div>
        ))}
        <div ref={end} />
      </div>
      {err ? <Notice>{err}</Notice> : null}
      <form className="lfp-chat__form" onSubmit={send}>
        <textarea rows={2} maxLength={500} value={text} placeholder={t('lfp_ph')} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn--main" disabled={busy || !text.trim()}>{t('lfp_send')}</button>
      </form>
    </section>
  );
}
