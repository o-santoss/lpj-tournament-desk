// Separador «Páginas» do painel: o diretor de prova escolhe o que as jogadoras e a equipa veem, dentro dos módulos
// que o gestor da plataforma ligou neste torneio. E tem à mão os endereços para enviar.
import { useEffect, useState } from 'react';
import { Notice } from './ui.jsx';
import { BASE, setTorneio, tc } from './torneio.js';

export function PagesEditor({ t, api, showToast }) {
  const [d, setD] = useState(null);
  const [show, setShow] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/api/staff/torneio').then((r) => { setD(r); setShow(r.torneio.show || { j: {}, e: {} }); }).catch((e) => setErr(t.err(e)));
  }, [api, t]);

  async function save(next) {
    setShow(next);
    setBusy(true); setErr('');
    try {
      const r = await api.post('/api/staff/torneio', { show: next });
      setD(r); setShow(r.torneio.show); setTorneio(r.torneio);
      showToast(t('pages_saved'));
    } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }

  const base = `${location.origin}${BASE}`;
  const social = tc.kind === 'social';
  const links = [
    ...(social ? [['pages_link_public', `${base}/prova`]] : []),
    ['pages_link_players', `${base}/`], ...(tc.legacy || tc.modules?.equipa ? [['pages_link_team', `${base}/equipa`]] : []), ['pages_link_staff', `${base}/staff`],
    ...(social ? [['pages_link_arb', `${base}/arbitragem`]] : []),
  ];
  const copy = async (u) => { try { await navigator.clipboard.writeText(u); showToast(t('pages_copied')); } catch { /* o endereço está à vista para copiar à mão */ } };

  if (!d || !show) return <><Notice>{err}</Notice>{err ? null : <p className="muted center">{t('loading')}</p>}</>;
  const on = (m) => !!d.torneio.modules?.[m];
  const group = (page, title) => {
    const list = d.modules.filter((m) => on(m) && (d.pages[m] || []).includes(page));
    return (
      <section className="card pg-group">
        <h2 className="h3">{title}</h2>
        {list.length === 0 ? <p className="muted">{t('pages_none')}</p> : list.map((m) => (
          <label key={m} className="pg-row">
            <input type="checkbox" checked={show[page]?.[m] !== false} disabled={busy}
              onChange={(e) => save({ ...show, [page]: { ...(show[page] || {}), [m]: e.target.checked } })} />
            <span><b>{t(`mod_${m}`)}</b><small className="muted">{t(`modh_${m}`)}</small></span>
          </label>
        ))}
      </section>
    );
  };
  return (
    <div className="pg">
      <h2 className="h3">{t('pages_title')}</h2>
      <p className="muted">{t('pages_help')}</p>
      <Notice>{err}</Notice>
      <div className="pg-cols">
        {group('j', t('pages_players'))}
        {group('e', t('pages_team'))}
      </div>
      <section className="card">
        <h2 className="h3">{t('pages_links')}</h2>
        {links.map(([k, u]) => (
          <p key={k} className="pg-link"><b>{t(k)}</b> <a href={u} target="_blank" rel="noopener">{u}</a> <button type="button" className="btn btn--small" onClick={() => copy(u)}>{t('pages_copy')}</button></p>
        ))}
      </section>
    </div>
  );
}
