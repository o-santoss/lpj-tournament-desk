// «A minha conta» (/conta): quem compra torneios entra com um link que recebe por email (sem palavra-passe) e vê os
// torneios e pagamentos desse email, o código do diretor de prova (e pode pedir um novo) e a identidade do clube.
// A sessão fica neste browser (30 dias). Servidor: server/contas.js.
import { useEffect, useState } from 'react';
import { FUNDOS } from '../server/planos.js';
import { SaasNav, euro } from './saas-v3.jsx';

const CHAVE = 'lpj_conta';
export const contaToken = () => { try { return localStorage.getItem(CHAVE) || ''; } catch { return ''; } };
const guardar = (t) => { try { if (t) localStorage.setItem(CHAVE, t); else localStorage.removeItem(CHAVE); } catch { /* sem armazenamento: fica só nesta página */ } };

export async function contaApi(method, path, body) {
  let r;
  const tok = contaToken();
  try {
    r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Conta ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw { code: 'network' }; }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && tok) guardar('');
  if (!r.ok) throw (j.error || { code: 'server_error' });
  return j;
}

const ERROS = {
  loja_email: ['O email não parece certo.', 'That email does not look right.'],
  conta_link_invalido: ['Este link já foi usado ou passou do prazo (15 minutos). Pede outro.', 'This link was already used or has expired (15 minutes). Ask for a new one.'],
  conta_sessao: ['A sessão terminou. Entra outra vez.', 'Your session has ended. Please sign in again.'],
  conta_sem_email: ['A entrada na conta ainda não está ativa. Fala connosco.', 'Account sign-in is not active yet. Please contact us.'],
  conta_email_falhou: ['Não foi possível enviar o email. Tenta outra vez daqui a pouco.', 'We could not send the email. Please try again shortly.'],
  too_many_attempts: ['Demasiados pedidos. Espera um pouco.', 'Too many requests. Please wait a little.'],
  network: ['Sem ligação. Tenta outra vez.', 'No connection. Please try again.'],
};
const erro = (e, pt) => (ERROS[e && e.code] || ['Algo correu mal. Tenta outra vez.', 'Something went wrong. Please try again.'])[pt ? 0 : 1];
const dia = (s, lang) => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : 'pt-PT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function Entrar({ pt, t, aviso }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(aviso || '');
  const [feito, setFeito] = useState(null);
  async function pedir(e) {
    e.preventDefault(); setBusy(true); setMsg('');
    try { setFeito({ ...(await contaApi('POST', '/api/conta/link', { email, lang: pt ? 'pt' : 'en' })), email }); } catch (er) { setMsg(erro(er, pt)); } finally { setBusy(false); }
  }
  if (feito) {
    return <section className="checkout-card conta-entrar">
      <p className="saas-kicker">{t('A minha conta', 'My account')}</p>
      <h1>{t('Vê o teu email', 'Check your email')}</h1>
      {feito.demo ? <>
        <p className="checkout-note">{t('Modo de teste: o email ainda não está ligado, por isso o link aparece aqui.', 'Test mode: email is not connected yet, so the link shows here.')}</p>
        <a className="btn btn--main" href={feito.link}>{t('Entrar na conta', 'Sign in')}</a>
      </> : <p>{t(`Enviámos um link para ${feito.email}. Abre-o neste aparelho para entrares. Vale 15 minutos.`, `We sent a link to ${feito.email}. Open it on this device to sign in. It works for 15 minutes.`)}</p>}
      <button type="button" className="link" onClick={() => setFeito(null)}>{t('Usar outro email', 'Use another email')}</button>
    </section>;
  }
  return <section className="checkout-card conta-entrar">
    <p className="saas-kicker">{t('A minha conta', 'My account')}</p>
    <h1>{t('Entrar na conta do clube', 'Sign in to your club account')}</h1>
    <p className="muted">{t('Usa o email com que compraste os torneios. Recebes um link para entrar, sem palavra-passe.', 'Use the email you bought your tournaments with. You get a sign-in link, no password needed.')}</p>
    <form onSubmit={pedir} className="conta-form">
      <label className="field"><span>Email</span><input required type="email" autoComplete="email" maxLength={120} placeholder="email@clube.pt" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {msg ? <p className="checkout-err" role="alert">{msg}</p> : null}
      <button className="btn btn--main" disabled={busy}>{busy ? t('A enviar…', 'Sending…') : t('Enviar link de entrada', 'Send sign-in link')}</button>
    </form>
  </section>;
}

function Torneio({ x, pt, t, lang, mudar }) {
  const [ver, setVer] = useState(false);
  const [certeza, setCerteza] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function novo() {
    if (!certeza) { setCerteza(true); return; }
    setBusy(true); setMsg('');
    try { const r = await contaApi('POST', `/api/conta/torneios/${x.slug}/codigo`); mudar(x.slug, r.code); setVer(true); setCerteza(false); } catch (er) { setMsg(erro(er, pt)); } finally { setBusy(false); }
  }
  const L = x.links || {};
  return <article className={`conta-t${x.archived ? ' conta-t--arq' : ''}`}>
    <header><div><h3>{x.name}</h3><small className="muted">{dia(x.from, lang)}{x.to && x.to !== x.from ? ` – ${dia(x.to, lang)}` : ''} · {x.planName}</small></div>{x.archived ? <span className="conta-tag">{t('Arquivado', 'Archived')}</span> : null}</header>
    {x.archived ? null : <>
      <div className="conta-t__links">
        <a href={L.players}>{t('Página dos/as jogadores/as', 'Players page')}</a>
        <a href={L.staff}>{t('Painel do diretor de prova', 'Tournament director panel')}</a>
        {L.team ? <a href={L.team}>{t('Equipa', 'Team')}</a> : null}
        {L.prova ? <a href={L.prova}>{t('Quadros e resultados', 'Draws and results')}</a> : null}
      </div>
      <div className="conta-t__code">
        <span>{t('Código do diretor de prova', 'Tournament director code')}</span>
        <strong>{x.code ? (ver ? x.code : '••••-••••••••') : '—'}</strong>
        {x.code ? <button type="button" className="btn btn--small" onClick={() => setVer(!ver)}>{ver ? t('Esconder', 'Hide') : t('Mostrar', 'Show')}</button> : null}
        <button type="button" className={`btn btn--small${certeza ? ' btn--warn' : ''}`} disabled={busy} onClick={novo}>{certeza ? t('Confirmar: o código atual deixa de servir', 'Confirm: the current code stops working') : t('Gerar código novo', 'New code')}</button>
      </div>
      {msg ? <p className="checkout-err" role="alert">{msg}</p> : null}
    </>}
  </article>;
}

function Conta({ pt, t, lang, sair }) {
  const [c, setC] = useState(null);
  const [msg, setMsg] = useState('');
  const [logo, setLogo] = useState('');
  useEffect(() => {
    contaApi('GET', '/api/conta').then((r) => {
      setC(r);
      if (r.marca && r.marca.logo) contaApi('GET', '/api/conta/marca').then((m) => setLogo((m.marca && m.marca.logo) || '')).catch(() => {});
    }).catch((er) => { if (er.code === 'conta_sessao') sair(erro(er, pt)); else setMsg(erro(er, pt)); });
  }, []);
  if (!c) return <section className="checkout-card">{msg ? <p className="checkout-err">{msg}</p> : <p className="muted">{t('A carregar…', 'Loading…')}</p>}</section>;
  const mudar = (slug, code) => setC({ ...c, torneios: c.torneios.map((x) => (x.slug === slug ? { ...x, code } : x)) });
  const fundo = c.marca && (FUNDOS.find((f) => f.id === c.marca.fundo) || FUNDOS[0]);
  return <section className="checkout-card conta">
    <div className="conta-head">
      <div><p className="saas-kicker">{t('A minha conta', 'My account')}</p><h1>{c.email}</h1></div>
      <div className="conta-head__acts"><a className="btn btn--main btn--small" href="/#plans">{t('Criar outro torneio', 'Create another tournament')}</a><button type="button" className="btn btn--small" onClick={() => sair('')}>{t('Sair', 'Sign out')}</button></div>
    </div>
    <h2 className="h3">{t('Torneios', 'Tournaments')}</h2>
    {c.torneios.length ? <div className="conta-ts">{c.torneios.map((x) => <Torneio key={x.slug} x={x} pt={pt} t={t} lang={lang} mudar={mudar} />)}</div>
      : <p className="muted">{t('Ainda não há torneios comprados com este email.', 'No tournaments bought with this email yet.')} <a href="/#plans">{t('Ver planos', 'See plans')}</a></p>}
    {c.marca ? <>
      <h2 className="h3">{t('Identidade do clube', 'Club identity')}</h2>
      <div className="conta-marca">
        {logo ? <img src={logo} alt="" /> : null}
        <span className="conta-marca__cor" style={{ background: c.marca.accent }} title={c.marca.accent} />
        {fundo ? <span className="conta-marca__cor" style={{ background: fundo.bg }} title={pt ? fundo.pt : fundo.en} /> : null}
        <small className="muted">{t('Numa compra nova, podes reutilizar estas cores e este logótipo.', 'You can reuse these colours and logo in a new purchase.')}</small>
      </div>
    </> : null}
    <h2 className="h3">{t('Pagamentos', 'Payments')}</h2>
    {c.pagamentos.length ? <div className="conta-pay">
      {c.pagamentos.map((x) => <div key={x.id} className="conta-pay__row">
        <span>{dia(x.at, lang)}</span><span><b>{x.name}</b><small className="muted">{x.planName}{x.brand ? ` + ${t('identidade do clube', 'club identity')}` : ''}</small></span><strong>{euro(x.amount, lang)}</strong>
      </div>)}
    </div> : <p className="muted">{t('Sem pagamentos.', 'No payments.')}</p>}
  </section>;
}

export default function SaasConta({ lang, setLang }) {
  const pt = lang === 'pt'; const t = (a, b) => (pt ? a : b);
  const [tok, setTok] = useState(contaToken());
  const [aviso, setAviso] = useState('');
  const [aEntrar, setAEntrar] = useState(() => new URLSearchParams(location.search).get('entrar') || '');
  useEffect(() => {
    if (!aEntrar) return;
    history.replaceState(null, '', '/conta'); // o link só serve uma vez: não fica na barra nem no histórico
    contaApi('POST', '/api/conta/entrar', { token: aEntrar })
      .then((r) => { guardar(r.token); setTok(r.token); })
      .catch((er) => setAviso(erro(er, pt)))
      .finally(() => setAEntrar(''));
  }, []);
  async function sair(msg) {
    if (contaToken()) await contaApi('POST', '/api/conta/sair').catch(() => {});
    guardar(''); setTok(''); setAviso(msg || '');
  }
  return <div className="saas-page"><SaasNav lang={lang} setLang={setLang} /><main className="checkout-wrap">
    {aEntrar ? <section className="checkout-card"><p className="muted">{t('A entrar…', 'Signing in…')}</p></section>
      : tok ? <Conta pt={pt} t={t} lang={lang} sair={sair} /> : <Entrar pt={pt} t={t} aviso={aviso} />}
  </main></div>;
}
