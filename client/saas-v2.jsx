// Checkout da LPJ Tournament Desk (server/loja.js):
//   /?checkout=<plano>        dados do torneio → pagamento no Stripe (ou de demonstração, em ensaios)
//   /?pedido=<id>&k=<chave>   regresso do pagamento: espera pela confirmação e mostra os acessos ao torneio criado
import { useEffect, useState } from 'react';
import { plano, PLANOS, CUSTOM, MARCA, FUNDOS, CORES, marcaPreco, planoDoPedido, TIPO, DURACAO } from '../server/planos.js';
import { brandVars, lerLogo, LOGO_ACCEPT } from './marca.js';
import { SaasNav, euro } from './saas-v3.jsx';
import { contaToken, contaApi } from './conta.jsx';

const ERROS = {
  loja_fechada: ['Os pagamentos ainda não estão ativos. Tenta mais tarde ou fala connosco.', 'Payments are not active yet. Please try later or contact us.'],
  loja_plano: ['Plano desconhecido.', 'Unknown plan.'],
  loja_clube: ['Indica a organização ou o clube.', 'Enter the organisation or club.'],
  loja_email: ['O email não parece certo.', 'That email does not look right.'],
  loja_campos: ['Número de campos acima do que o plano inclui (até {max}).', 'More courts than the plan includes (up to {max}).'],
  loja_modulos: ['Escolhe pelo menos um módulo (ou um torneio social).', 'Pick at least one module (or a social tournament).'],
  loja_marca_cor: ['Escolhe a cor do clube.', 'Pick the club colour.'],
  loja_marca_sem_logo: ['Escolhe o logótipo do clube (ou desliga a identidade do clube).', 'Choose the club logo (or turn off club identity).'],
  loja_marca_logo: ['Não foi possível ler o logótipo. Usa uma imagem PNG, JPG, WebP ou SVG.', 'We could not read the logo. Please use a PNG, JPG, WebP or SVG image.'],
  loja_pagamento: ['Não foi possível abrir a página de pagamento. Tenta outra vez.', 'Could not open the payment page. Please try again.'],
  cfg_name: ['Indica o nome do torneio.', 'Enter the tournament name.'],
  cfg_days: ['Confirma as datas: o fim não pode ser antes do início (máximo 62 dias).', 'Check the dates: the end cannot be before the start (62 days max).'],
  too_many_attempts: ['Demasiados pedidos. Espera um pouco.', 'Too many requests. Please wait a little.'],
  network: ['Sem ligação. Tenta outra vez.', 'No connection. Please try again.'],
};
const erro = (e, pt) => { const x = ERROS[e && e.code] || ['Algo correu mal. Tenta outra vez.', 'Something went wrong. Please try again.']; return x[pt ? 0 : 1].replace('{max}', (e && e.params && e.params.max) || ''); };

async function api(method, path, body) {
  let r;
  const tok = contaToken(); // com a conta aberta, o torneio fica nela
  try { r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Conta ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw { code: 'network' }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw (j.error || { code: 'server_error' });
  return j;
}

// Pré-visualização: um cabeçalho e um botão com o logótipo e as cores escolhidas
function MarcaPreview({ brand, logo, nome, pt }) {
  const v = brandVars(brand) || {};
  return <div className="marca-preview" style={v}>
    <div className="marca-preview__top">{logo ? <img src={logo} alt="" /> : <span className="marca-preview__nologo">{pt ? 'Logótipo' : 'Logo'}</span>}<b>{nome || (pt ? 'O teu torneio' : 'Your tournament')}</b></div>
    <div className="marca-preview__body"><span className="marca-preview__chip">{pt ? 'Reservas' : 'Bookings'}</span><span className="marca-preview__btn">{pt ? 'Reservar campo' : 'Book a court'}</span></div>
  </div>;
}

// Resumo do preço: base, duração (pelas datas), tipo de torneio e identidade do clube
function ResumoPreco({ plan, brandOn, precoMarca, total, lang, t }) {
  const d = plan.duracao;
  const fator = (DURACAO.find((x) => x.id === d) || { fator: 1 }).fator;
  const pct = (f) => (f > 1 ? `+${Math.round((f - 1) * 100)}%` : `−${Math.round((1 - f) * 100)}%`);
  return <div className="checkout-preco" aria-live="polite">
    <p><span>{t(`Preço base · ${plan.name}`, `Base price · ${plan.name}`)}<small>{t('torneio profissional de 4 a 7 dias', 'professional tournament, 4 to 7 days')}</small></span><b>{euro(plan.basePrice, lang)}</b></p>
    <p><span>{t('Duração', 'Duration')}<small>{plan.dias ? t(`${plan.dias} ${plan.dias === 1 ? 'dia' : 'dias'}`, `${plan.dias} ${plan.dias === 1 ? 'day' : 'days'}`) : t('escolhe as datas acima', 'pick the dates above')}</small></span><b>{fator === 1 ? t('incluída', 'included') : pct(fator)}</b></p>
    {plan.kind === 'social' ? <p><span>{t('Torneio social', 'Social tournament')}<small>{t('mais barato do que o profissional', 'cheaper than professional')}</small></span><b>{pct(TIPO.social.fator)}</b></p> : null}
    {brandOn ? <p><span>{t('Identidade do clube', 'Club identity')}</span><b>{precoMarca ? `+${euro(precoMarca, lang)}` : t('incluída', 'included')}</b></p> : null}
    <p className="checkout-preco__total"><span>{t('Total', 'Total')}</span><strong>{euro(total, lang)}</strong></p>
  </div>;
}

function Checkout({ lang, setLang }) {
  const pt = lang === 'pt'; const t = (a, b) => pt ? a : b;
  const pedido = String(new URLSearchParams(location.search).get('checkout') || '').toLowerCase();
  const isCustom = pedido === 'custom';
  const fixo = isCustom ? CUSTOM : plano(pedido) || PLANOS.find((p) => p.featured);
  // vindo do «Monta o teu torneio» da página inicial: módulos, tipo e nome já escolhidos
  const qp = new URLSearchParams(location.search);
  const doUrl = (qp.get('mods') || '').split(',').filter((m) => CUSTOM.extras.some((x) => x.id === m));
  const [data, setData] = useState({ club: '', name: (qp.get('nome') || '').slice(0, 80), venue: '', from: '', to: '', courts: Math.min(4, fixo.maxCourts), kind: fixo.kinds.includes(qp.get('tipo')) ? qp.get('tipo') : fixo.kinds[0], email: '' });
  const [mods, setMods] = useState(qp.has('mods') ? doUrl : ['campos', 'avisos', 'fotos']);
  // Custom: o preço mostrado é só uma previsão; o servidor volta a calcular (server/planos.js)
  // preço: plano (ou módulos do Custom) × duração das datas × tipo; o servidor volta a calcular (server/planos.js)
  const plan = planoDoPedido(isCustom ? 'custom' : fixo.id, { modules: mods, kind: data.kind, from: data.from, to: data.to });
  const temEquipa = mods.includes('caixa') || mods.includes('desafio');
  const toggle = (id) => setMods(mods.includes(id) ? mods.filter((x) => x !== id) : [...mods, id]);
  // Identidade do clube (opção premium)
  const [brandOn, setBrandOn] = useState(new URLSearchParams(location.search).get('marca') === '1');
  const [brand, setBrand] = useState({ accent: CORES[0], fundo: FUNDOS[0].id });
  const [logo, setLogo] = useState('');
  const precoMarca = marcaPreco(plan.id);
  const total = plan.price + (brandOn ? precoMarca : 0);
  async function escolherLogo(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    setLogoErr('');
    try { setLogo(await lerLogo(f)); } catch (er) { setLogo(''); setLogoErr(erro(er, pt)); }
  }
  const [logoErr, setLogoErr] = useState('');
  const [modo, setModo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // conta do clube aberta neste browser: o email é o da conta e pode reutilizar-se a identidade guardada
  const [conta, setConta] = useState(null);
  useEffect(() => {
    if (!contaToken()) return;
    contaApi('GET', '/api/conta').then((c) => { setConta(c); setData((d) => ({ ...d, email: c.email })); }).catch(() => {});
  }, []);
  async function usarMarca() {
    try {
      const r = await contaApi('GET', '/api/conta/marca');
      if (!r.marca) return;
      setBrand({ accent: r.marca.accent, fundo: r.marca.fundo });
      if (r.marca.logo) { setLogo(r.marca.logo); setLogoErr(''); }
    } catch (er) { setLogoErr(erro(er, pt)); }
  }
  useEffect(() => { api('GET', '/api/loja/planos').then((r) => setModo(r.pagamento)).catch(() => setModo('off')); }, []);
  const change = (key) => ({ value: data[key], onChange: (e) => setData({ ...data, [key]: e.target.value }) });
  async function submit(e) {
    e.preventDefault();
    // com a identidade do clube, o logótipo é obrigatório (antes, uma imagem que falhasse passava sem logótipo)
    if (brandOn && !logo) { setMsg(logoErr || erro({ code: 'loja_marca_sem_logo' }, pt)); return; }
    setBusy(true); setMsg('');
    try {
      const r = await api('POST', '/api/loja/checkout', { ...data, courts: Number(data.courts), plan: plan.id, lang, ...(isCustom ? { modules: mods } : {}), ...(brandOn ? { brand: { ...brand, logo: logo || undefined } } : {}) });
      location.href = r.url;
    } catch (er) { setMsg(erro(er, pt)); setBusy(false); }
  }
  return <div className="saas-page"><SaasNav lang={lang} setLang={setLang} /><main className="checkout-wrap"><section className="checkout-card">
    <a className="link" href="/#plans">← {t('Voltar aos planos', 'Back to plans')}</a>
    <p className="saas-kicker">{plan.name} · {isCustom ? `${t('desde', 'from')} ${euro(CUSTOM.base, lang)}` : `${euro(fixo.price, lang)} ${t('por torneio de 4 a 7 dias', 'per 4 to 7-day tournament')}`}</p>
    <h1>{t('Cria o teu torneio', 'Create your tournament')}</h1>
    <ul className="checkout-feats">{(pt ? fixo.pt : fixo.en).map((x) => <li key={x}>{x}</li>)}</ul>
    <form onSubmit={submit}>
      <label className="field"><span>{t('Organização / clube', 'Organisation / club')}</span><input required maxLength={80} placeholder="Clube de Ténis" {...change('club')} /></label>
      <label className="field"><span>{t('Nome do torneio', 'Tournament name')}</span><input required maxLength={80} placeholder="Funchal Open 2027" {...change('name')} /></label>
      <label className="field"><span>{t('Local (opcional)', 'Venue (optional)')}</span><input maxLength={80} placeholder="Quinta Magnólia · Funchal" {...change('venue')} /></label>
      <div className="checkout-row">
        <label className="field"><span>{t('Primeiro dia', 'First day')}</span><input required type="date" {...change('from')} /></label>
        <label className="field"><span>{t('Último dia', 'Last day')}</span><input required type="date" min={data.from || undefined} {...change('to')} /></label>
      </div>
      <div className="checkout-row">
        <label className="field"><span>{t(`Campos (até ${plan.maxCourts})`, `Courts (up to ${plan.maxCourts})`)}</span><input required type="number" min={1} max={plan.maxCourts} {...change('courts')} /></label>
        {plan.kinds.length > 1
          ? <label className="field"><span>{t('Tipo de torneio', 'Tournament type')}</span><select {...change('kind')}><option value="pro">{t('Profissional / internacional', 'Professional / international')}</option><option value="social">{t('Social (quadros e resultados)', 'Social (draws and results)')}</option></select></label>
          : <span />}
      </div>
      {isCustom ? <fieldset className="checkout-mods"><legend>{t('Módulos do torneio', 'Tournament modules')}</legend>
        {CUSTOM.extras.map((x) => {
          const forcado = x.id === 'equipa' && temEquipa;
          return <label key={x.id} className="checkout-mod"><input type="checkbox" checked={forcado || mods.includes(x.id)} disabled={forcado} onChange={() => toggle(x.id)} /><span>{pt ? x.pt : x.en}</span><b>+{euro(x.price, lang)}</b></label>;
        })}
        {data.kind === 'social' ? <label className="checkout-mod"><input type="checkbox" checked disabled /><span>{pt ? CUSTOM.social.pt : CUSTOM.social.en}</span><b>+{euro(CUSTOM.social.price, lang)}</b></label> : null}
      </fieldset> : null}
      <fieldset className={`checkout-mods marca${brandOn ? ' marca--on' : ''}`}>
        <legend>{t('Premium', 'Premium')}</legend>
        <label className="checkout-mod"><input type="checkbox" checked={brandOn} onChange={(e) => setBrandOn(e.target.checked)} /><span><b className="marca__title">{t('Identidade do clube', 'Club identity')}</b><br /><small>{t('O logótipo e as cores do clube em todas as páginas do torneio: jogadores/as, equipa e diretor de prova.', 'Your club logo and colours on every tournament page: players, team and tournament director.')}</small></span><b>{precoMarca ? `+${euro(precoMarca, lang)}` : t('Incluído', 'Included')}</b></label>
        {brandOn && conta && conta.marca ? <button type="button" className="btn btn--small marca__usar" onClick={usarMarca}>{t('Usar a identidade guardada na conta', 'Use the identity saved in your account')}</button> : null}
        {brandOn ? <div className="marca__grid">
          <div className="marca__opts">
            <label className="field"><span>{t('Logótipo (PNG, JPG, WebP ou SVG)', 'Logo (PNG, JPG, WebP or SVG)')}</span><input type="file" accept={LOGO_ACCEPT} onChange={escolherLogo} />{logoErr ? <small className="checkout-err" role="alert">{logoErr}</small> : logo ? <small className="marca__ok">✓ {t('Logótipo pronto', 'Logo ready')}</small> : <small className="muted">{t('Obrigatório para a identidade do clube.', 'Required for club identity.')}</small>}</label>
            <div className="field"><span>{t('Cor do clube', 'Club colour')}</span><div className="marca__cores">{CORES.map((c) => <button type="button" key={c} className={`marca__cor${brand.accent === c ? ' on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => setBrand({ ...brand, accent: c })} />)}<label className="marca__cor marca__cor--livre" title={t('Outra cor', 'Other colour')}><input type="color" value={brand.accent} onChange={(e) => setBrand({ ...brand, accent: e.target.value.toLowerCase() })} /></label></div></div>
            <div className="field"><span>{t('Fundo', 'Background')}</span><div className="marca__fundos">{FUNDOS.map((f) => <button type="button" key={f.id} className={`marca__fundo${brand.fundo === f.id ? ' on' : ''}`} style={{ background: f.surface }} onClick={() => setBrand({ ...brand, fundo: f.id })}><i style={{ background: f.bg }} />{pt ? f.pt : f.en}</button>)}</div></div>
          </div>
          <MarcaPreview brand={brand} logo={logo} nome={data.name} pt={pt} />
        </div> : null}
      </fieldset>
      <ResumoPreco plan={plan} brandOn={brandOn} precoMarca={precoMarca} total={total} lang={lang} t={t} />
      {conta ? <label className="field"><span>{t('Conta do clube', 'Club account')}</span><input type="email" value={conta.email} readOnly /><small className="muted">{t('O torneio fica nesta conta.', 'The tournament goes into this account.')} <a href="/conta">{t('Mudar de conta', 'Switch account')}</a></small></label>
        : <label className="field"><span>{t('Email da organização', 'Organisation email')}</span><input required type="email" maxLength={120} placeholder="email@clube.pt" {...change('email')} /><small className="muted">{t('É a conta do clube: os torneios, os pagamentos e os acessos ficam guardados neste email. Já compraste antes?', 'This is your club account: tournaments, payments and access are kept under this email. Bought before?')} <a href="/conta">{t('Entrar', 'Sign in')}</a></small></label>}
      {msg ? <p className="checkout-err" role="alert">{msg}</p> : null}
      {modo === 'demo' ? <p className="checkout-note">{t('Modo de demonstração: nenhum pagamento real é feito.', 'Demo mode: no real payment is made.')}</p> : null}
      {modo === 'off' ? <p className="checkout-err">{erro({ code: 'loja_fechada' }, pt)}</p> : null}
      <button className="btn btn--main" disabled={busy || modo === 'off' || !modo}>{busy ? t('A abrir o pagamento…', 'Opening payment…') : `${t('Pagar', 'Pay')} ${euro(total, lang)}`}</button>
      <small className="checkout-note">{t('O pagamento é feito numa página segura do Stripe. Assim que for confirmado, o torneio é criado e recebes o endereço e o código do diretor de prova.', 'Payment happens on a secure Stripe page. As soon as it is confirmed, the tournament is created and you get its address and the tournament director code.')}</small>
    </form>
  </section></main></div>;
}

function Pedido({ lang, setLang }) {
  const pt = lang === 'pt'; const t = (a, b) => pt ? a : b;
  const qs = new URLSearchParams(location.search);
  const id = qs.get('pedido'); const k = qs.get('k') || '';
  const [o, setO] = useState(null);
  const [modo, setModo] = useState(null);
  const [falha, setFalha] = useState('');
  const [tentativas, setTentativas] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const ler = () => api('GET', `/api/loja/pedidos/${encodeURIComponent(id)}?k=${encodeURIComponent(k)}`).then(setO).catch((e) => setFalha(e.code === 'not_found' ? t('Pedido não encontrado. Confirma o link.', 'Order not found. Check the link.') : erro(e, pt)));
  useEffect(() => { ler(); api('GET', '/api/loja/planos').then((r) => setModo(r.pagamento)).catch(() => {}); }, []);
  // à espera da confirmação do Stripe: volta a perguntar a cada 2 segundos, durante uns 2 minutos
  useEffect(() => {
    if (!o || !['pendente', 'pago'].includes(o.status) || modo === 'demo' || tentativas > 60) return undefined;
    const h = setTimeout(() => { setTentativas((n) => n + 1); ler(); }, 2000);
    return () => clearTimeout(h);
  }, [o, modo, tentativas]);
  async function simular() {
    setBusy(true);
    try { setO(await api('POST', `/api/loja/pedidos/${encodeURIComponent(id)}/simular`, { k })); } catch (e) { setFalha(erro(e, pt)); }
    setBusy(false);
  }
  const abs = (p) => `${location.origin}${p}`;
  async function copiar() {
    try { await navigator.clipboard.writeText(o.code); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* o código continua à vista para copiar à mão */ }
  }
  let corpo;
  if (falha) corpo = <><h1>{t('Não foi possível abrir o pedido', 'Could not open the order')}</h1><p className="checkout-err">{falha}</p><a className="btn" href="/#plans">{t('Voltar aos planos', 'Back to plans')}</a></>;
  else if (!o) corpo = <p className="checkout-intro">{t('A carregar…', 'Loading…')}</p>;
  else if (o.status === 'criado') {
    const L = o.links;
    const linhas = [
      [t('Painel do diretor de prova', 'Tournament director panel'), L.staff],
      [t('Página dos jogadores/as', 'Players page'), L.players],
      ...(L.team ? [[t('Página da equipa', 'Team page'), L.team]] : []),
      ...(L.prova ? [[t('Quadros e resultados (público)', 'Draws and results (public)'), L.prova], [t('Arbitragem', 'Officiating'), L.arbitragem]] : []),
    ];
    corpo = <>
      <p className="saas-kicker">✓ {t('Pagamento confirmado', 'Payment confirmed')} · {o.planName}</p>
      <h1>{o.name}</h1>
      <p className="checkout-intro">{t('O teu torneio está criado e pronto a configurar. Entra no painel do diretor de prova com o código abaixo.', 'Your tournament is created and ready to set up. Sign in to the tournament director panel with the code below.')}</p>
      <div className="test-card"><span>{t('Código do diretor de prova', 'Tournament director code')}</span><strong>{o.code}</strong><small>{t('Guarda este código: é a chave do painel. Esta página (com o link que tens na barra do browser) volta a mostrá-lo.', 'Keep this code safe: it is the key to the panel. This page (with the link in your address bar) shows it again.')}</small><button type="button" className="btn btn--small" onClick={copiar}>{copiado ? t('Copiado ✓', 'Copied ✓') : t('Copiar código', 'Copy code')}</button></div>
      <div className="checkout-links">{linhas.map(([nome, p]) => <a key={p} className="demo-link" href={p}><span>{nome}</span><strong>{abs(p)}</strong></a>)}</div>
      <a className="btn btn--main" href={L.staff}>{t('Entrar no painel do diretor', 'Open the director panel')}</a>
      <p className="checkout-note">{t(`O torneio ficou na conta de ${o.email}. Em «A minha conta» vês sempre os teus torneios, o código e os pagamentos.`, `The tournament is saved in the account for ${o.email}. In “My account” you can always see your tournaments, code and payments.`)} <a href="/conta">{t('A minha conta', 'My account')}</a></p>
    </>;
  } else if (o.status === 'falhou') corpo = <><h1>{t('Pagamento recebido', 'Payment received')}</h1><p className="checkout-err">{t('O pagamento foi confirmado, mas não conseguimos criar o torneio automaticamente. Já ficou registado e vamos tratar disso: escreve-nos para hello@lpjsports.pt com a referência ', 'Your payment was confirmed but we could not create the tournament automatically. It is on record and we will sort it out: email hello@lpjsports.pt with reference ')}<b>{o.id}</b>.</p></>;
  else if (modo === 'demo') corpo = <>
    <p className="saas-kicker">{o.planName} · {euro(o.amount, lang)}</p>
    <h1>{o.name}</h1>
    <div className="test-card"><span>{t('Pagamento de demonstração', 'Demo payment')}</span><strong>4242 4242 4242 4242</strong><small>{t('Modo de ensaio: não há Stripe configurado e nenhum pagamento real é feito.', 'Test mode: Stripe is not configured and no real payment is made.')}</small></div>
    <button className="btn btn--main" disabled={busy} onClick={simular}>{t('Simular pagamento aprovado', 'Simulate successful payment')} · {euro(o.amount, lang)}</button>
  </>;
  else corpo = <>
    <p className="saas-kicker">{o.planName} · {euro(o.amount, lang)}</p>
    <h1>{o.name}</h1>
    {tentativas > 60
      ? <p className="checkout-intro">{t('Ainda não recebemos a confirmação do pagamento. Se já pagaste, volta a abrir esta página daqui a uns minutos.', 'We have not received the payment confirmation yet. If you already paid, reopen this page in a few minutes.')}</p>
      : <p className="checkout-intro">{t('A confirmar o pagamento e a criar o teu torneio…', 'Confirming payment and creating your tournament…')}</p>}
    <a className="link" href={`/?checkout=${o.plan}`}>{t('Não pagaste? Voltar ao checkout', 'Did not pay? Back to checkout')}</a>
  </>;
  return <div className="saas-page"><SaasNav lang={lang} setLang={setLang} plans={false} /><main className="checkout-wrap"><section className="checkout-card checkout-card--success">{corpo}</section></main></div>;
}

export default function SaasCheckout({ lang, setLang }) {
  return new URLSearchParams(location.search).get('pedido') ? <Pedido lang={lang} setLang={setLang} /> : <Checkout lang={lang} setLang={setLang} />;
}
