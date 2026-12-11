// Separador «Páginas» do painel: o diretor de prova escolhe o que as jogadoras e a equipa veem, dentro dos módulos
// que o gestor da plataforma ligou neste torneio. E tem à mão os endereços para enviar.
import { useEffect, useState } from 'react';
import { Notice } from './ui.jsx';
import { BASE, setTorneio, tc } from './torneio.js';
import { lerLogo, LOGO_ACCEPT } from './marca.js';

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

  // Identidade do clube: o diretor de prova pode pôr ou trocar o logótipo a qualquer momento
  const [logoV, setLogoV] = useState(0);
  async function trocarLogo(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true); setErr('');
    try {
      const logo = await lerLogo(f);
      const r = await api.post('/api/staff/brand/logo', { logo });
      const v = Date.now();
      setD(r); setTorneio(r.torneio); setLogoV(v);
      // o cabeçalho desta página mostra já o logótipo novo
      document.querySelectorAll('.top__logo--club').forEach((i) => { i.src = `${BASE}/api/brand/logo?v=${v}`; });
      showToast(pt ? 'Logótipo guardado' : 'Logo saved');
    } catch (er) { setErr(t.err(er)); } finally { setBusy(false); }
  }
  const pt = t.lang !== 'en';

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
      {d.torneio.brand ? <section className="card">
        <h2 className="h3">{pt ? 'Logótipo do clube' : 'Club logo'}</h2>
        <div className="pg-logo">
          {d.torneio.brand.logo ? <img className="pg-logo__img" src={`${BASE}/api/brand/logo${logoV ? `?v=${logoV}` : ''}`} alt="" /> : <p className="muted">{pt ? 'Ainda não há logótipo: o cabeçalho mostra o da LPJ.' : 'No logo yet: the header shows the LPJ one.'}</p>}
          <label className="btn btn--small">{d.torneio.brand.logo ? (pt ? 'Trocar logótipo' : 'Change logo') : (pt ? 'Escolher logótipo' : 'Choose logo')}<input type="file" hidden accept={LOGO_ACCEPT} disabled={busy} onChange={trocarLogo} /></label>
        </div>
        <small className="muted">{pt ? 'PNG, JPG, WebP ou SVG. Aparece no cabeçalho de todas as páginas do torneio.' : 'PNG, JPG, WebP or SVG. Shown in the header of every tournament page.'}</small>
      </section> : null}
      <section className="card">
        <h2 className="h3">{t('pages_links')}</h2>
        {links.map(([k, u]) => (
          <p key={k} className="pg-link"><b>{t(k)}</b> <a href={u} target="_blank" rel="noopener">{u}</a> <button type="button" className="btn btn--small" onClick={() => copy(u)}>{t('pages_copy')}</button></p>
        ))}
      </section>
    </div>
  );
}
