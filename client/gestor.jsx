// LPJ Tournament Desk — página do gestor da plataforma (/gestor): criar torneios, ligar módulos e dar o código ao
// diretor de prova. Fala só com /api/gestor/ (lista de torneios da plataforma).
import { useCallback, useEffect, useState } from 'react';
import { Header, Footer, Notice, LoginCard, useToast } from './ui.jsx';
import { dayLabel } from './i18n.js';
import { ITF_CATS, drawsFor, hospOptional, itfList } from './itf.js';
import { ItfList } from './itfview.jsx';

const KEY = 'tdesk_gestor_token';
const tok = { get() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }, set(v) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* só em memória */ } } };
async function call(method, path, body) {
  let r;
  try {
    r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(tok.get() ? { Authorization: `Bearer ${tok.get()}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw { code: 'network', params: {} }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw j.error || { code: 'server_error', params: {} };
  return j;
}

const MODS = ['campos', 'avisos', 'fotos', 'equipa', 'caixa', 'desafio', 'shuttle', 'contas', 'sugestoes'];
const PRECISA_EQUIPA = ['caixa', 'desafio'];
const AREAS = ['welcome', 'line', 'ball', 'outside'];
const TZS = ['Atlantic/Madeira', 'Europe/Lisbon', 'Atlantic/Azores', 'Atlantic/Canary', 'Europe/Madrid', 'Europe/London', 'Europe/Paris', 'Europe/Brussels', 'Europe/Amsterdam', 'Europe/Berlin', 'Europe/Zurich', 'Europe/Rome', 'Europe/Athens', 'Europe/Istanbul'];
const VAZIO = { kind: 'pro', name: '', slug: '', venue: '', from: '', to: '', staffFrom: '', staffTo: '', courts: 4, courtNames: {}, tz: 'Atlantic/Madeira', teamAreas: ['ball'], modules: { campos: true, avisos: true }, itf: { cat: '' }, custom: [], circuit: null };

// configuração guardada → valores do formulário
function paraForm(x) {
  const c = x.config;
  const same = c.staffDays.join() === c.days.join();
  return {
    kind: c.kind || 'pro', name: c.name, slug: x.slug, venue: c.venue || '', from: c.days[0], to: c.days.at(-1),
    staffFrom: same ? '' : c.staffDays[0], staffTo: same ? '' : c.staffDays.at(-1),
    courts: c.courts.length, courtNames: c.courtNames || {}, tz: c.tz, teamAreas: c.teamAreas || [], modules: { ...c.modules },
    itf: c.itf ? { ...c.itf } : { cat: '' },
    custom: (c.custom || []).map((x) => ({ ...x, pages: [...x.pages] })),
    circuit: c.circuit ? { ...c.circuit } : null,
  };
}

function TorneioForm({ t, lang, initial, isNew, onSave, onCancel, busy }) {
  const [f, setF] = useState(initial);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const mod = (m, v) => {
    const modules = { ...f.modules, [m]: v };
    if (v && PRECISA_EQUIPA.includes(m)) modules.equipa = true;
    if (!v && m === 'equipa') for (const x of PRECISA_EQUIPA) modules[x] = false;
    setF({ ...f, modules });
  };
  const area = (a, v) => setF({ ...f, teamAreas: v ? [...new Set([...f.teamAreas, a])] : f.teamAreas.filter((x) => x !== a) });
  const n = Math.max(1, Math.min(12, Number(f.courts) || 1));
  // categoria ITF: o quadro por omissão é o primeiro possível da categoria
  const itf = f.itf || { cat: '' };
  const setItf = (patch) => {
    const x = { ...itf, ...patch };
    if (!drawsFor(x.cat).includes(x.draw)) x.draw = drawsFor(x.cat)[0] || '';
    setF({ ...f, itf: x });
  };
  const url = `${location.origin}/t/${f.slug || '…'}/`;
  // tipo de torneio (pedido do Luís a 8/12/2026): profissional (o de sempre) ou social (com a competição)
  const social = f.kind === 'social';
  const teamDays = !social || f.modules.equipa || f.modules.shuttle;
  return (
    <form className="card g-form" onSubmit={(e) => { e.preventDefault(); onSave({ ...f, courts: Number(f.courts), ...(social ? { itf: { cat: '' } } : {}) }); }}>
      <div className="tabs g-kind" role="tablist">
        {['pro', 'social'].map((k) => (
          <button key={k} type="button" role="tab" aria-selected={f.kind === k} className={f.kind === k ? 'on' : ''} onClick={() => setF({ ...f, kind: k, ...(isNew && k !== f.kind ? { modules: k === 'social' ? {} : { ...VAZIO.modules } } : {}) })}>{t(`g_kind_${k}`)}</button>
        ))}
      </div>
      <p className="muted small">{t(`g_kind_${f.kind}_help`)}</p>
      <h2 className="h3">{isNew ? `${t('g_new')} · ${t(`g_kind_${f.kind}`).toLowerCase()}` : `${t('g_edit')} · ${initial.name}`}</h2>
      {/* Ecrã largo (pedido do Luís a 9/12/2026): os blocos do formulário ficam lado a lado, em colunas do mesmo tamanho;
          com menos zoom cabem mais colunas. No telemóvel fica tudo numa coluna, como antes. */}
      <div className="g-form__cols">
      <fieldset className="g-set g-basic">
      <legend>{t('g_f_basic')}</legend>
      <label className="field"><span>{t('g_f_name')}</span><input required maxLength={80} value={f.name} onChange={set('name')} /></label>
      {isNew ? (
        <label className="field"><span>{t('g_f_slug')}</span>
          <input required pattern="[a-z0-9][a-z0-9\-]{2,39}" maxLength={40} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
          <small className="muted">{t('g_f_slug_help')}</small>
          <p className="g-url">{t('g_slug_link')} <b>{url}</b></p>
        </label>
      ) : null}
      <label className="field"><span>{t('g_f_venue')}</span><input maxLength={80} value={f.venue} onChange={set('venue')} /></label>
      <div className="g-row">
        <label className="field"><span>{t(social ? 'g_f_from_social' : 'g_f_from')}</span><input type="date" required value={f.from} onChange={set('from')} /></label>
        <label className="field"><span>{t(social ? 'g_f_to_social' : 'g_f_to')}</span><input type="date" required value={f.to} onChange={set('to')} /></label>
      </div>
      {teamDays ? (
        <>
          <div className="g-row">
            <label className="field"><span>{t('g_f_staff_from')}</span><input type="date" value={f.staffFrom} onChange={set('staffFrom')} /></label>
            <label className="field"><span>{t('g_f_staff_to')}</span><input type="date" value={f.staffTo} onChange={set('staffTo')} /></label>
          </div>
          <p className="muted small">{t('g_f_staff_help')}</p>
        </>
      ) : null}
      <div className="g-row">
        <label className="field"><span>{t(social ? 'g_f_courts_social' : 'g_f_courts')}</span><input type="number" min="1" max="12" required value={f.courts} onChange={set('courts')} /></label>
        <label className="field"><span>{t('g_f_tz')}</span>
          <select value={f.tz} onChange={set('tz')}>{(TZS.includes(f.tz) ? TZS : [f.tz, ...TZS]).map((z) => <option key={z} value={z}>{z}</option>)}</select>
        </label>
      </div>
      <div className="g-courts">
        {Array.from({ length: n }, (_, i) => i + 1).map((c) => (
          <label key={c} className="field"><span>{t('g_f_court_name', { n: c })}</span>
            <input maxLength={40} value={f.courtNames[c] || ''} onChange={(e) => setF({ ...f, courtNames: { ...f.courtNames, [c]: e.target.value } })} />
          </label>
        ))}
      </div>
      </fieldset>
      {/* Circuito Social de Níveis (pedido do Luís a 8/12/2026): só os torneios marcados aqui aparecem no site lpjsports.pt */}
      {social ? (
        <fieldset className="g-set">
          <legend>{t('g_circ_title')}</legend>
          <label className="pg-row">
            <input type="checkbox" checked={!!f.circuit} onChange={(e) => setF({ ...f, circuit: e.target.checked ? { season: Number((f.from || '').slice(0, 4)) || new Date().getFullYear() + 1, stage: 'E1' } : null })} />
            <span><b>{t('g_circ_on')}</b><small className="muted">{t('g_circ_help')}</small></span>
          </label>
          {f.circuit ? (
            <div className="g-courts">
              <label className="field"><span>{t('g_circ_season')}</span><input type="number" min="2025" max="2100" value={f.circuit.season} onChange={(e) => setF({ ...f, circuit: { ...f.circuit, season: Number(e.target.value) } })} /></label>
              <label className="field"><span>{t('g_circ_stage')}</span>
                <select value={f.circuit.stage} onChange={(e) => setF({ ...f, circuit: { ...f.circuit, stage: e.target.value } })}>
                  {['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'M'].map((k) => <option key={k} value={k}>{t(k === 'M' ? 'g_circ_m' : 'g_circ_e', { n: k.slice(1) })}</option>)}
                </select>
              </label>
            </div>
          ) : null}
        </fieldset>
      ) : null}
      {social ? null : <fieldset className="g-set">
        <legend>{t('itf_cat')}</legend>
        <div className="g-row">
          <label className="field"><span>{t('itf_cat')}</span>
            <select value={itf.cat || ''} onChange={(e) => setItf({ cat: e.target.value })}>
              <option value="">{t('itf_none')}</option>
              {ITF_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          {itf.cat ? (
            <label className="field"><span>{t('itf_draw')}</span>
              <select value={itf.draw || drawsFor(itf.cat)[0]} onChange={(e) => setItf({ draw: e.target.value })}>
                {drawsFor(itf.cat).map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
          ) : null}
        </div>
        {itf.cat ? (
          <div>
            {[...(hospOptional(itf.cat) ? ['hosp'] : []), 'comb', 'clay', 'indoor', 'novo'].map((k) => (
              <label key={k} className="pg-row pg-row--inline">
                <input type="checkbox" checked={!!itf[k]} onChange={(e) => setItf({ [k]: e.target.checked })} />
                <span>{t(`itf_${k}`)}</span>
              </label>
            ))}
            <details className="g-itf">
              <summary><b>{t('itf_title')} · {itf.cat}</b> <span className="muted small">{t('itf_open', { n: itfList(itf, lang).flatMap((s) => s.items).length })}</span></summary>
              <ItfList t={t} lang={lang} opts={itf} lastDay={f.to} />
            </details>
          </div>
        ) : null}
      </fieldset>}
      <fieldset className="g-set">
        <legend>{t(social ? 'g_f_modules_social' : 'g_f_modules')}</legend>
        {social ? (
          <label className="pg-row">
            <input type="checkbox" checked disabled />
            <span><b>{t('mod_comp')}</b><small className="muted">{t('modh_comp')}</small></span>
          </label>
        ) : null}
        {MODS.map((m) => (
          <label key={m} className="pg-row">
            <input type="checkbox" checked={!!f.modules[m]} onChange={(e) => mod(m, e.target.checked)} />
            <span><b>{t(`mod_${m}`)}</b>{PRECISA_EQUIPA.includes(m) ? <em className="muted"> · {t('g_needs_team')}</em> : null}<small className="muted">{t(`modh_${m}`)}</small></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="g-set">
        <legend>{t('g_f_custom')}</legend>
        <p className="muted small">{t('g_f_custom_help')}</p>
        {(f.custom || []).map((x, i) => {
          const upd = (patch) => setF({ ...f, custom: f.custom.map((y, j) => (j === i ? { ...y, ...patch } : y)) });
          const pg = (p, on) => upd({ pages: on ? [...new Set([...(x.pages || []), p])] : (x.pages || []).filter((q) => q !== p) });
          return (
            <div key={x.id || `n${i}`} className="g-custom">
              <label className="field"><span>{t('g_c_name')}</span><input maxLength={40} value={x.name} onChange={(e) => upd({ name: e.target.value })} /></label>
              <select aria-label={t('g_c_name')} value={x.type} onChange={(e) => upd({ type: e.target.value })}>
                <option value="info">{t('g_c_type_info')}</option>
                <option value="pedidos">{t('g_c_type_pedidos')}</option>
              </select>
              <label className="pg-row pg-row--inline"><input type="checkbox" checked={(x.pages || []).includes('j')} onChange={(e) => pg('j', e.target.checked)} /><span>{t('g_c_players')}</span></label>
              <label className="pg-row pg-row--inline"><input type="checkbox" checked={(x.pages || []).includes('e')} onChange={(e) => pg('e', e.target.checked)} /><span>{t('g_c_team')}</span></label>
              <button type="button" className="btn btn--small" onClick={() => setF({ ...f, custom: f.custom.filter((_, j) => j !== i) })}>{t('g_c_remove')}</button>
            </div>
          );
        })}
        {(f.custom || []).length < 8 ? <button type="button" className="btn btn--small" onClick={() => setF({ ...f, custom: [...(f.custom || []), { name: '', type: 'pedidos', pages: ['j'] }] })}>+ {t('g_c_add')}</button> : null}
      </fieldset>
      {f.modules.equipa ? (
        <fieldset className="g-set">
          <legend>{t('g_f_areas')}</legend>
          {AREAS.map((a) => (
            <label key={a} className="pg-row pg-row--inline">
              <input type="checkbox" checked={f.teamAreas.includes(a)} onChange={(e) => area(a, e.target.checked)} />
              <span>{t(`team_area_${a}`)}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      </div>
      <div className="g-actions">
        <button type="submit" className="btn btn--main" disabled={busy}>{isNew ? t('g_create') : t('g_save')}</button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>{t('g_cancel')}</button>
      </div>
      {f.from && f.to ? <p className="muted small">{dayLabel(f.from, lang).full} – {dayLabel(f.to, lang).full}</p> : null}
    </form>
  );
}

// texto pronto para o gestor enviar ao diretor de prova por WhatsApp, com tudo o que ele precisa para começar
function directorMsg(t, { code, name, slug, modules, custom }) {
  const base = `${location.origin}/t/${slug}`;
  const social = !!(modules && modules.comp);
  const mods = [...(social ? [t('mod_comp')] : []), ...MODS.filter((m) => modules && modules[m]).map((m) => t(`mod_${m}`)), ...(custom || []).map((m) => m.name)].join(', ');
  return [
    t('g_msg_hello', { nome: name }), '',
    t('g_msg_panel'), `${base}/staff`, t('g_msg_code', { codigo: code }), '',
    t('g_msg_in'), ...(mods ? [t('g_msg_mods', { mods })] : []), ...(social ? [t('g_msg_comp')] : []), t('g_msg_choose'), t('g_msg_cred'), '',
    t('g_msg_share'), ...(social ? [t('g_msg_public', { link: `${base}/prova` }), t('g_msg_arb', { link: `${base}/arbitragem` })] : []), t('g_msg_players', { link: `${base}/` }), ...(modules && modules.equipa ? [t('g_msg_team', { link: `${base}/equipa` })] : []), '',
    t('g_msg_keep'),
  ].join('\n');
}

function CodeCard({ t, info, showToast, onClose }) {
  const [txt, setTxt] = useState(() => (info.slug ? directorMsg(t, info) : ''));
  async function copy() {
    try { await navigator.clipboard.writeText(txt); } catch {
      const el = document.getElementById('g-msg'); if (el) { el.select(); document.execCommand('copy'); }
    }
    showToast(t('g_msg_copied'));
  }
  return (
    <section className="card g-code" role="status">
      <h2 className="h3">{t('g_code_title')} · {info.name}</h2>
      <p className="g-code__v">{info.code}</p>
      <p className="muted">{t('g_code_once')}</p>
      {info.slug ? (
        <div className="g-msg">
          <h3 className="h3">{t('g_msg_title')}</h3>
          <p className="muted small">{t('g_msg_help')}</p>
          <textarea id="g-msg" rows={Math.min(22, txt.split('\n').length + 1)} value={txt} maxLength={3000} onChange={(e) => setTxt(e.target.value)} />
          <p className="g-actions">
            <button type="button" className="btn btn--main btn--small" onClick={copy}>{t('g_msg_copy')}</button>
            <a className="btn btn--small" href={`https://wa.me/?text=${encodeURIComponent(txt)}`} target="_blank" rel="noopener">{t('g_msg_wa')}</a>
          </p>
        </div>
      ) : null}
      <button type="button" className="btn" onClick={onClose}>OK</button>
    </section>
  );
}

function TorneioCard({ t, lang, x, onEdit, onCode, onSlug, onArchive }) {
  const [sure, setSure] = useState(false);
  const [slugEdit, setSlugEdit] = useState(null); // endereço novo a escrever
  const [archSure, setArchSure] = useState(false);
  const vazio = !x.counts || (!x.counts.players && !x.counts.bookings && !x.counts.team);
  const c = x.config;
  const base = `${location.origin}/t/${x.slug}`;
  if (!x.exists || !c) return <section className="card"><b>{x.name}</b> <span className="muted">/t/{x.slug}/</span></section>;
  return (
    <section className="card g-card">
      <div className="g-card__top">
        <div>
          <h3 className="g-card__name">{c.name}</h3>
          <p className="muted small">{t('g_days', { from: dayLabel(c.days[0], lang).full, to: dayLabel(c.days.at(-1), lang).full, courts: c.courts.length })}{c.venue ? ` · ${c.venue}` : ''}</p>
          <p className="muted small">{t('g_counts', x.counts)}</p>
        </div>
        <button type="button" className="btn btn--small" onClick={onEdit}>{t('g_edit')}</button>
      </div>
      <p className="g-mods">{c.kind === 'social' ? <span className="chip chip--profile">{t('g_chip_social')}</span> : null}{c.circuit ? <span className="chip chip--ok">{t('g_circ_chip', { season: c.circuit.season, stage: t(c.circuit.stage === 'M' ? 'g_circ_m' : 'g_circ_e', { n: c.circuit.stage.slice(1) }) })}</span> : null}{c.kind === 'social' ? <span className="chip">{t('mod_comp')}</span> : null}{c.itf ? <span className="chip chip--profile">ITF {c.itf.cat}</span> : null}{MODS.filter((m) => c.modules[m]).map((m) => <span key={m} className="chip">{t(`mod_${m}`)}</span>)}{(c.custom || []).map((m) => <span key={m.id} className="chip chip--on">{m.name}</span>)}</p>
      <p className="g-links">
        {c.kind === 'social' ? <a href={`${base}/prova`} target="_blank" rel="noopener">{t('pages_link_public')}</a> : null}
        <a href={`${base}/`} target="_blank" rel="noopener">{t('pages_link_players')}</a>
        <a href={`${base}/staff`} target="_blank" rel="noopener">{t('pages_link_staff')}</a>
        {c.kind === 'social' ? <a href={`${base}/arbitragem`} target="_blank" rel="noopener">{t('pages_link_arb')}</a> : null}
        {c.modules.equipa ? <a href={`${base}/equipa`} target="_blank" rel="noopener">{t('pages_link_team')}</a> : null}
      </p>
      {x.directorCodeAt ? <p className="muted small">{t('g_code_last', { when: new Date(x.directorCodeAt).toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT') })}</p> : null}
      {sure ? (
        <p className="g-actions">
          <button type="button" className="btn btn--danger btn--small" onClick={() => { setSure(false); onCode(); }}>{t('g_code_reset_sure')}</button>
          <button type="button" className="btn btn--small" onClick={() => setSure(false)}>{t('g_cancel')}</button>
        </p>
      ) : <button type="button" className="btn btn--small" onClick={() => setSure(true)}>{t('g_code_reset')}</button>}
      {slugEdit != null ? (
        <form className="g-slug" onSubmit={(e) => { e.preventDefault(); onSlug(slugEdit); }}>
          <label className="field"><span>{t('g_slug_new')}</span>
            <input autoFocus required pattern="[a-z0-9][a-z0-9\-]{2,39}" maxLength={40} value={slugEdit} onChange={(e) => setSlugEdit(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
          </label>
          <p className="g-url">{t('g_slug_link')} <b>{location.origin}/t/{slugEdit || '…'}/</b></p>
          <p className="muted small">{t('g_slug_note')}</p>
          <p className="g-actions">
            <button type="submit" className="btn btn--main btn--small" disabled={!slugEdit || slugEdit === x.slug}>{t('g_slug_confirm')}</button>
            <button type="button" className="btn btn--small" onClick={() => setSlugEdit(null)}>{t('g_cancel')}</button>
          </p>
        </form>
      ) : (
        <p className="g-actions">
          {vazio ? <button type="button" className="btn btn--small" onClick={() => setSlugEdit(x.slug)}>{t('g_slug_change')}</button> : null}
          {archSure ? (
            <>
              <button type="button" className="btn btn--danger btn--small" onClick={() => { setArchSure(false); onArchive(); }}>{t('g_archive_sure')}</button>
              <button type="button" className="btn btn--small" onClick={() => setArchSure(false)}>{t('g_cancel')}</button>
            </>
          ) : <button type="button" className="btn btn--small" onClick={() => setArchSure(true)}>{t('g_archive')}</button>}
        </p>
      )}
    </section>
  );
}

// Importar uma prova exportada do MLO (tools/exportar-mlo.js; pedido do Luís a 9/12/2026): o gestor escolhe o ficheiro,
// vê o que tem, confirma o nome e o endereço e importa. Cria um torneio novo com os dados todos (a app do MLO não muda);
// depois enviam-se as fotografias e os PDFs das faturas, um a um, e as que falharem podem voltar a ser enviadas.
const MLO_COURTS = { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' };
function resumo(d) {
  const files = d.files || {};
  return {
    players: d.overview.players.length, bookings: Object.values(d.days || {}).reduce((n, x) => n + (x.bookings || []).length, 0),
    trips: (d.shuttle.trips || []).length, team: (d.team.people || []).length, shifts: (d.team.shifts || []).length,
    invoices: d.acc ? d.acc.items.length : 0, files: Object.keys(files).length,
  };
}
function ImportCard({ t, onDone, onCancel }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState({ name: 'Madeira Ladies Open 2026', slug: 'madeiraladiesopen2026', venue: 'Quinta Magnólia · Funchal', itf: 'W50' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [prog, setProg] = useState(null);
  const [done, setDone] = useState(null); // { counts, slug, ok, n, failed: [ids] }
  const set = (k) => (e) => setF({ ...f, [k]: k === 'slug' ? e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') : e.target.value });
  async function pick(e) {
    const x = e.target.files && e.target.files[0];
    setErr(''); setD(null);
    if (!x) return;
    try {
      const j = JSON.parse(await x.text());
      if (!j || j.tipo !== 'lpj-tdesk-export' || !j.config || !j.overview) throw new Error('mau');
      setD(j);
    } catch { setErr(t('g_import_bad')); }
  }
  async function sendFiles(slug, ids) {
    const failed = [];
    for (let i = 0; i < ids.length; i += 1) {
      setProg({ i: i + 1, n: ids.length });
      const x = d.files[ids[i]];
      try { await call('POST', `/api/gestor/torneios/${slug}/ficheiro`, { itemId: Number(ids[i]), name: x.name || null, file: x.file }); } catch { failed.push(ids[i]); }
    }
    setProg(null);
    return failed;
  }
  async function go(e) {
    e.preventDefault();
    if (!d) return;
    setBusy(true); setErr('');
    const days = d.config.days;
    const sd = (d.shuttle.shuttleDays || []).map((x) => x.day).filter(Boolean);
    const staff = sd.length ? sd : days;
    const config = {
      kind: 'pro', name: f.name.trim(), venue: f.venue.trim(), from: days[0], to: days.at(-1), staffFrom: staff[0], staffTo: staff.at(-1),
      courts: (d.config.courts || []).length || 4, courtNames: d.origem === 'mlo-2026' ? MLO_COURTS : {}, tz: d.config.tz || 'Atlantic/Madeira', teamAreas: AREAS,
      modules: Object.fromEntries(MODS.map((m) => [m, true])), itf: f.itf ? { cat: f.itf } : null,
    };
    const { files, ...dados } = d;
    try {
      const r = await call('POST', '/api/gestor/importar', { slug: f.slug, config, dados });
      const ids = Object.keys(files || {});
      const failed = await sendFiles(f.slug, ids);
      setDone({ counts: r.counts, slug: f.slug, n: ids.length, ok: ids.length - failed.length, failed });
      onDone(r);
    } catch (x) { setErr(t.err(x)); } finally { setBusy(false); }
  }
  async function retry() {
    setBusy(true);
    const failed = await sendFiles(done.slug, done.failed);
    setDone({ ...done, ok: done.n - failed.length, failed });
    setBusy(false);
  }
  const s = d ? resumo(d) : null;
  return (
    <section className="card g-import">
      <h2 className="h3">{t('g_import_title')}</h2>
      <p className="muted small">{t('g_import_help')}</p>
      <Notice>{err}</Notice>
      {done ? (
        <>
          <p className="g-import__ok" role="status">{t('g_import_done', { ...done.counts, ok: done.ok, n: done.n })}</p>
          {done.failed.length ? <button type="button" className="btn btn--main" disabled={busy} onClick={retry}>{t('g_import_retry', { n: done.failed.length })}</button> : null}
          {prog ? <p className="muted" role="status">{t('g_import_files', prog)}</p> : null}
          <button type="button" className="btn" onClick={onCancel}>OK</button>
        </>
      ) : (
        <form className="g-import__form" onSubmit={go}>
          <label className="field"><span>{t('g_import_file')}</span><input type="file" accept=".json,application/json" onChange={pick} disabled={busy} /></label>
          {s ? <p className="g-import__sum">{t('g_import_sum', s)}</p> : null}
          {d ? (
            <>
              <label className="field"><span>{t('g_f_name')}</span><input required maxLength={80} value={f.name} onChange={set('name')} /></label>
              <label className="field"><span>{t('g_f_slug')}</span><input required pattern="[a-z0-9][a-z0-9\-]{2,39}" maxLength={40} value={f.slug} onChange={set('slug')} /></label>
              <p className="g-url">{t('g_slug_link')} <b>{location.origin}/t/{f.slug || '…'}/</b></p>
              <label className="field"><span>{t('g_f_venue')}</span><input maxLength={80} value={f.venue} onChange={set('venue')} /></label>
              <label className="field"><span>{t('itf_cat')}</span>
                <select value={f.itf} onChange={set('itf')}>
                  <option value="">{t('itf_none')}</option>
                  {ITF_CATS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </>
          ) : null}
          {prog ? <p className="muted" role="status">{t('g_import_files', prog)}</p> : null}
          <p className="g-actions">
            <button type="submit" className="btn btn--main" disabled={!d || busy}>{busy ? t('g_import_busy') : t('g_import_go')}</button>
            <button type="button" className="btn" disabled={busy} onClick={onCancel}>{t('g_cancel')}</button>
          </p>
        </form>
      )}
    </section>
  );
}

export default function GestorApp({ t, lang, setLang }) {
  const [ok, setOk] = useState(!!tok.get());
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null); // { isNew, initial }
  const [code, setCode] = useState(null); // { code, name }
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginErr, setLoginErr] = useState('');
  const [toast, showToast] = useToast();

  const load = useCallback(async () => {
    try { setList((await call('GET', '/api/gestor/torneios')).torneios); } catch (e) {
      if (e.code === 'login_required') { tok.set(''); setOk(false); } else setErr(t.err(e));
    }
  }, [t]);
  useEffect(() => { if (ok) load(); }, [ok, load]);

  async function login(c) {
    setBusy(true); setLoginErr('');
    try { tok.set((await call('POST', '/api/gestor/login', { code: c })).token); setOk(true); } catch (e) { setLoginErr(t.err(e)); } finally { setBusy(false); }
  }
  async function logout() { try { await call('POST', '/api/gestor/logout'); } catch { /* ignora */ } tok.set(''); setOk(false); setList(null); }
  async function save(f) {
    setBusy(true); setErr('');
    try {
      if (form.isNew) {
        const r = await call('POST', '/api/gestor/torneios', f);
        setCode({ code: r.code, name: r.torneio.config.name, slug: r.torneio.slug || f.slug, modules: r.torneio.config.modules, custom: r.torneio.config.custom });
        showToast(t('g_created'));
      } else {
        await call('PATCH', `/api/gestor/torneios/${form.initial.slug}`, f);
        showToast(t('g_saved'));
      }
      setForm(null);
      await load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  async function changeSlug(x, slug) {
    setErr('');
    try {
      const r = await call('POST', `/api/gestor/torneios/${x.slug}/endereco`, { slug });
      setCode({ code: r.code, name: r.torneio.config.name, slug: r.torneio.slug || slug, modules: r.torneio.config.modules, custom: r.torneio.config.custom });
      showToast(t('g_slug_changed'));
      await load(); window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { setErr(t.err(e)); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }
  async function archive(x) {
    setErr('');
    try { await call('POST', `/api/gestor/torneios/${x.slug}/arquivar`); showToast(t('g_archived')); await load(); } catch (e) { setErr(t.err(e)); }
  }
  async function newCode(x) {
    setErr('');
    try { const r = await call('POST', `/api/gestor/torneios/${x.slug}/codigo`); setCode({ code: r.code, name: x.config.name, slug: x.slug, modules: x.config.modules, custom: x.config.custom }); await load(); window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { setErr(t.err(e)); }
  }

  if (!ok) {
    return (
      <div className="wrap">
        <Header t={t} lang={lang} setLang={setLang} />
        <main className="main">
          <h1 className="h1">{t('g_brand')}</h1>
          <p className="chip chip--profile chip--center">{t('g_title')}</p>
          <LoginCard t={t} label={t('g_code_label')} help={t('g_code_help')} onSubmit={login} busy={busy} error={loginErr} />
        </main>
        <Footer t={t} />
      </div>
    );
  }
  return (
    <div className="wrap wrap--wide">
      <Header t={t} lang={lang} setLang={setLang} who={t('g_brand')} profile={t('g_title')} onLogout={logout} compact />
      <main className="main">
        <Notice>{err}</Notice>
        {code ? <CodeCard key={code.code} t={t} info={code} showToast={showToast} onClose={() => setCode(null)} /> : null}
        {importing ? (
          <ImportCard
            t={t}
            onDone={async (r) => { setCode({ code: r.code, name: r.torneio.config.name, slug: r.torneio.slug, modules: r.torneio.config.modules, custom: r.torneio.config.custom }); showToast(t('g_created')); await load(); }}
            onCancel={() => { setImporting(false); setErr(''); }}
          />
        ) : null}
        {form ? (
          <TorneioForm t={t} lang={lang} initial={form.initial} isNew={form.isNew} busy={busy} onSave={save} onCancel={() => { setForm(null); setErr(''); }} />
        ) : (
          <>
            <div className="g-head">
              <h1 className="h1">{t('g_list')}</h1>
              <p className="g-actions">
                <button type="button" className="btn" onClick={() => { setImporting(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{t('g_import')}</button>
                <button type="button" className="btn btn--main" onClick={() => setForm({ isNew: true, initial: VAZIO })}>{t('g_new')}</button>
              </p>
            </div>
            {/* cartões dos torneios sempre do mesmo tamanho: com menos zoom aparecem mais por linha */}
            {list == null ? <p className="muted center">{t('loading')}</p> : list.length === 0 ? <p className="card muted">{t('g_none')}</p> : (
              <div className="g-list">
                {list.map((x) => (
                  <TorneioCard key={x.slug} t={t} lang={lang} x={x} onEdit={() => setForm({ isNew: false, initial: paraForm(x) })} onCode={() => newCode(x)} onSlug={(s) => changeSlug(x, s)} onArchive={() => archive(x)} />
                ))}
              </div>
            )}
          </>
        )}
      </main>
      <Footer t={t} />
      {toast}
    </div>
  );
}
