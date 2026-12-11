// Treinadores, no painel do diretor do torneio (Credenciais › Treinadores): criar com o nome e as jogadoras (pelo menos uma),
// mudar, dar código novo, copiar o convite e excluir com segunda confirmação. Ver server/coaches.js.
import { useEffect, useMemo, useState } from 'react';
import { Notice } from './ui.jsx';
import { tc, href, isOn } from './torneio.js';
import { makeApi } from './api.js';
import { fillInvite, InviteBox } from './convites.jsx';

const api = makeApi('staff');

export function coachInviteDefault() {
  const what = isOn('shuttle') ? 'practice courts and the shuttle' : 'practice courts';
  return `Hi {nome}! 👋\nThis is your coach page for {torneio}.\nHere you can book ${what} for {jogadores}.\n\n👉 Open it here: {link}\n\nIf it asks for a code, yours is {codigo}.`;
}
const namesText = (c) => c.players.map((p) => p.name).join(', ');

// Escolha das jogadoras do treinador: procurar e marcar (só as ativas; as já escolhidas ficam sempre à vista)
function PlayerPicker({ t, players, value, onChange, id }) {
  const [q, setQ] = useState('');
  const chosen = new Set(value);
  const list = players.filter((p) => (p.active || chosen.has(p.id)) && (chosen.has(p.id) || p.name.toLowerCase().includes(q.toLowerCase())));
  const toggle = (pid) => onChange(chosen.has(pid) ? value.filter((x) => x !== pid) : [...value, pid]);
  return (
    <fieldset className="co-pick">
      <legend>{t('co_players')} <span className="muted small">· {t('co_players_n', { n: value.length })}</span></legend>
      <label className="sr-only" htmlFor={`${id}-q`}>{t('co_search')}</label>
      <input id={`${id}-q`} className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('co_search')} />
      <div className="co-pick__list">
        {list.length ? list.map((p) => (
          <label key={p.id} className={`co-pick__row${chosen.has(p.id) ? ' on' : ''}`}>
            <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} />
            <span>{p.name}</span>
          </label>
        )) : <p className="muted small">{t('co_no_match')}</p>}
      </div>
    </fieldset>
  );
}

export function CoachesCard({ t, players, showToast }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [sel, setSel] = useState([]);
  const [edit, setEdit] = useState(null); // { id, name, sel }
  const [delId, setDelId] = useState(null);
  const active = useMemo(() => players.filter((p) => p.active), [players]);

  useEffect(() => { api.get('/api/staff/coaches').then((r) => setList(r.coaches)).catch((e) => setErr(t.err(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // uma jogadora excluída sai das listas dos treinadores: volta a ler quando a lista das jogadoras muda
  useEffect(() => { if (list) api.get('/api/staff/coaches').then((r) => setList(r.coaches)).catch(() => {}); }, [players]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn, ok) {
    setBusy(true); setErr('');
    try { const r = await fn(); setList(r.coaches); if (ok) showToast(ok); return r; } catch (e) { setErr(t.err(e)); return null; } finally { setBusy(false); }
  }
  const link = (c) => `${location.origin}${href('/')}#${c.code}`;
  const invite = (c) => fillInvite('coach', coachInviteDefault(), { name: c.name, code: c.code, playersText: namesText(c) }, link(c));
  const stamp = (iso) => new Date(iso).toLocaleString('pt-PT', { timeZone: tc.tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <section className="card co" id="treinadores">
      <h2 className="h3">{t('co_title', { n: list ? list.length : 0 })}</h2>
      <p className="muted small">{t('co_help')}</p>
      <Notice>{err}</Notice>

      <form className="co-new" onSubmit={(e) => { e.preventDefault(); run(() => api.post('/api/staff/coaches', { name, players: sel }), t('co_created', { name: name.trim() })).then((r) => { if (r) { setName(''); setSel([]); } }); }}>
        <h3 className="h3">{t('co_new')}</h3>
        <label className="field"><span>{t('co_name')}</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
        <PlayerPicker t={t} players={active} value={sel} onChange={setSel} id="co-new" />
        <button type="submit" className="btn btn--main" disabled={busy || !name.trim() || !sel.length}>{t('co_add')}</button>
        {!sel.length ? <p className="muted small">{t('co_need_player')}</p> : null}
      </form>

      <InviteBox t={t} showToast={showToast} kind="coach" def={coachInviteDefault()} sample={list && list[0] ? { name: list[0].name, code: list[0].code, playersText: namesText(list[0]) } : null} />

      {!list ? <p className="muted">{t('loading')}</p> : !list.length ? <p className="muted">{t('co_none')}</p> : (
        <ul className="plist co-list">
          {list.map((c) => (
            <li key={c.id} className={c.active ? '' : 'off'}>
              {edit && edit.id === c.id ? (
                <div className="co-edit">
                  <label className="field"><span>{t('co_name')}</span><input value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                  <PlayerPicker t={t} players={players} value={edit.sel} onChange={(v) => setEdit({ ...edit, sel: v })} id={`co-${c.id}`} />
                  <span className="row row--tight">
                    <button type="button" className="btn btn--small btn--main" disabled={busy || !edit.name.trim() || !edit.sel.length} onClick={() => run(() => api.patch(`/api/staff/coaches/${c.id}`, { name: edit.name, players: edit.sel }), t('saved')).then((r) => { if (r) setEdit(null); })}>{t('save')}</button>
                    <button type="button" className="btn btn--small" onClick={() => setEdit(null)}>{t('cancel')}</button>
                  </span>
                  <small className="muted">{t('co_edit_help')}</small>
                </div>
              ) : (
                <>
                  <span className="plist__name">{c.name}</span>
                  <code className="plist__code">{c.code}</code>
                  <span className="co-players">
                    {c.players.map((p) => <span key={p.id} className={`chip${p.active ? '' : ' chip--no'}`}>{p.name}</span>)}
                  </span>
                  <span className="plist__st">
                    {c.firstLogin ? <span className="chip chip--ok">{t('pl_in', { at: stamp(c.firstLogin) })}</span> : <span className="chip chip--no">{t('pl_not_in')}</span>}
                    {c.invitedAt ? <span className="chip">{t('pl_invited', { at: stamp(c.invitedAt) })}</span> : null}
                  </span>
                  <span className="row row--tight">
                    <button type="button" className="btn btn--small btn--main" onClick={() => navigator.clipboard.writeText(invite(c)).then(() => { showToast(t('team_inv_copied', { name: c.name })); api.post(`/api/staff/coaches/${c.id}/invited`, {}).then((r) => setList(r.coaches), () => {}); }, () => showToast(t('team_copy_failed')))}>{t('team_inv_btn')}</button>
                    <button type="button" className="btn btn--small" onClick={() => { setEdit({ id: c.id, name: c.name, sel: c.players.map((p) => p.id) }); setDelId(null); }}>{t('co_edit')}</button>
                    <button type="button" className="btn btn--small" onClick={() => run(() => api.patch(`/api/staff/coaches/${c.id}`, { newCode: true }), t('saved'))}>{t('new_code')}</button>
                    <button type="button" className="btn btn--small btn--danger" aria-expanded={delId === c.id} onClick={() => setDelId(delId === c.id ? null : c.id)}>{t('pl_delete')}</button>
                  </span>
                  {delId === c.id ? (
                    <div className="pl-del" role="alertdialog" aria-label={t('co_delete_q', { name: c.name })}>
                      <strong>{t('co_delete_q', { name: c.name })}</strong>
                      <p className="small">{t('co_delete_help')}</p>
                      <span className="row row--tight">
                        <button type="button" className="btn btn--small btn--danger-solid" disabled={busy} onClick={() => run(() => api.del(`/api/staff/coaches/${c.id}`), t('co_deleted', { name: c.name })).then((r) => { if (r) setDelId(null); })}>{t('pl_delete_yes')}</button>
                        <button type="button" className="btn btn--small" onClick={() => setDelId(null)}>{t('pl_delete_no')}</button>
                      </span>
                    </div>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
