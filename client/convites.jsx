// Convites de WhatsApp (jogadoras e equipa). Há um texto pré-feito; o diretor de prova pode escrever o seu na caixa
// «Convite das jogadoras» (Credenciais › Jogadoras) e «Convite da equipa» (Equipa › Pessoas), mesmo antes dos códigos.
// Marcas que a app troca: {nome} (primeiro nome), {link} (ligação pessoal, já com o código), {codigo} e {torneio}.
import { useEffect, useState } from 'react';
import { Notice } from './ui.jsx';
import { tc, href } from './torneio.js';
import { makeApi } from './api.js';

const api = makeApi('staff');

const store = { player: null, team: null, coach: null };
export function setInvites(x) { store.player = (x && x.player) || null; store.team = (x && x.team) || null; store.coach = (x && x.coach) || null; }

export function fillInvite(kind, def, p, link) {
  const tpl = store[kind] || def;
  const first = String(p.name || '').trim().split(/\s+/)[0] || '';
  return tpl.replaceAll('{nome}', first).replaceAll('{link}', link).replaceAll('{codigo}', p.code || '').replaceAll('{torneio}', tc.name || '').replaceAll('{jogadores}', p.playersText || '').replaceAll('{jogadoras}', p.playersText || '');
}

// Caixa do texto do convite, no sítio onde estão os códigos: na lista das jogadoras (kind 'player') e nas pessoas
// da equipa (kind 'team'). Fechada por omissão; abre para o diretor mudar o texto.
export function InviteBox({ t, showToast, kind, def, sample }) {
  const [saved, setSaved] = useState(undefined); // undefined = a carregar; null = texto pré-feito
  const [txt, setTxt] = useState(def);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/staff/convites').then((r) => { setInvites(r); setSaved(r[kind]); setTxt(r[kind] || def); }).catch((e) => setErr(t.err(e)));
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(value) {
    setBusy(true); setErr('');
    try {
      // igual ao texto pré-feito = volta ao pré-feito (continua a acompanhar o nome do torneio e os módulos)
      const v = value.trim() === def.trim() ? null : value;
      const r = await api.post('/api/staff/convites', { [kind]: v });
      setInvites(r); setSaved(r[kind]); setTxt(r[kind] || def);
      showToast(t('saved'));
    } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  const s = sample || { name: 'Ana Silva', code: 'ABC123' };
  const sPlayers = s.playersText || 'Ana Silva, Bia Costa';
  const preview = txt.replaceAll('{nome}', s.name.trim().split(/\s+/)[0]).replaceAll('{codigo}', s.code)
    .replaceAll('{torneio}', tc.name || '').replaceAll('{jogadores}', sPlayers).replaceAll('{jogadoras}', sPlayers).replaceAll('{link}', `${location.origin}${href(kind === 'team' ? '/equipa' : '/')}#${s.code}`);
  return (
    <details className="card inv">
      <summary><b>{t(kind === 'team' ? 'inv_team' : kind === 'coach' ? 'inv_coach' : 'inv_players')}</b> <span className="muted small">· {saved ? t('inv_custom') : t('inv_default')}</span></summary>
      <p className="muted small">{t(kind === 'coach' ? 'inv_help_coach' : 'inv_help', { nome: '{nome}', link: '{link}', codigo: '{codigo}', torneio: '{torneio}', jogadores: '{jogadores}' })}</p>
      <Notice>{err}</Notice>
      <textarea rows={Math.max(7, txt.split('\n').length + 1)} value={txt} maxLength={2000} onChange={(e) => setTxt(e.target.value)} disabled={saved === undefined} />
      <p className="small"><b>{t('inv_preview')}</b></p>
      <pre className="inv__pre">{preview}</pre>
      <div className="g-actions">
        <button type="button" className="btn btn--main btn--small" disabled={busy || saved === undefined} onClick={() => save(txt)}>{t('save')}</button>
        <button type="button" className="btn btn--small" disabled={busy || !saved} onClick={() => save(def)}>{t('inv_reset')}</button>
      </div>
    </details>
  );
}
