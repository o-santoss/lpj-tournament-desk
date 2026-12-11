// Lista das obrigações mínimas ITF (client/itf.js): na página do gestor (pré-visualização) e no painel do diretor de
// prova, onde se vai marcando o que já está tratado.
import { itfList, mondayOf, ITF_DOCS } from './itf.js';
import { dayLabel } from './i18n.js';

export function ItfList({ t, lang, opts, lastDay, done = null, onToggle = null, busy = false }) {
  const monday = mondayOf(lastDay);
  const fmt = (d) => `${dayLabel(d, lang).full} ${d.slice(0, 4)}`;
  const secs = itfList(opts, lang, monday, fmt);
  if (!secs.length) return null;
  const all = secs.flatMap((s) => s.items);
  const nDone = done ? all.filter((i) => done[i.id]).length : 0;
  return (
    <div className="itf">
      <p className="muted small">{t('itf_help')}{monday ? ` ${t('itf_week', { date: fmt(monday) })}` : ''}</p>
      {done ? <p className="itf__count"><b>{t('itf_done_n', { n: nDone, total: all.length })}</b></p> : null}
      {secs.map((s) => (
        <section key={s.id} className="card itf__sec">
          <h3 className="h3">{s.title}</h3>
          <ul className="itf__list">
            {s.items.map((i) => (
              <li key={i.id} className={`itf__item${done && done[i.id] ? ' itf__item--ok' : ''}`}>
                {onToggle ? <input type="checkbox" aria-label={i.text} checked={!!(done && done[i.id])} disabled={busy} onChange={(e) => onToggle(i.id, e.target.checked)} /> : <span className="itf__dot" aria-hidden="true">•</span>}
                <span>
                  {i.rec ? <em className="itf__rec">{t('itf_rec')} · </em> : null}{i.text}
                  <small className="muted"> {i.ref}{i.due ? ` · ${t('itf_due', { date: i.due })}` : ''}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="muted small">{t('itf_docs')}: {ITF_DOCS.map(([n, u], k) => <span key={u}>{k ? ' · ' : ''}<a href={u} target="_blank" rel="noopener">{n}</a></span>)}</p>
    </div>
  );
}
