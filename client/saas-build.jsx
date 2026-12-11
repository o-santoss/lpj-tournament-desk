// Página inicial · «Monta o teu torneio» (chamada final e plano Custom numa só peça): escolhe-se o tipo de torneio,
// os módulos e a identidade do clube, vê-se a app a ganhar separadores e o preço a mudar, e segue-se para o checkout
// com tudo já escolhido (/?checkout=custom&mods=…&tipo=…&marca=1&nome=…). Preços: server/planos.js (o servidor volta
// a calcular tudo no checkout).
import { useEffect, useRef, useState } from 'react';
import { PLANOS, CUSTOM, custom, marcaPreco, DURACAO, TIPO, precoFinal } from '../server/planos.js';

const ICONE = { campos: '🎾', avisos: '📣', fotos: '📸', equipa: '👥', shuttle: '🚐', caixa: '💶', desafio: '🎯', sugestoes: '⭐', contas: '🧾' };
const CURTO = {
  campos: ['Reservas', 'Bookings'], avisos: ['Avisos', 'Notices'], fotos: ['Fotos', 'Photos'], equipa: ['Equipa', 'Team'], shuttle: ['Shuttle', 'Shuttle'],
  caixa: ['Caixa', 'Cash desk'], desafio: ['Desafio', 'Challenge'], sugestoes: ['Opiniões', 'Feedback'], contas: ['Contas', 'Accounts'],
};
const PRESETS = [
  { id: 'treinos', pt: 'Só treinos', en: 'Practice only', kind: 'pro', mods: ['campos', 'avisos'] },
  { id: 'completo', pt: 'Torneio completo', en: 'Full tournament', kind: 'pro', mods: ['campos', 'avisos', 'fotos', 'equipa', 'shuttle', 'caixa'] },
  { id: 'social', pt: 'Torneio social', en: 'Social tournament', kind: 'social', mods: ['avisos', 'fotos'] },
];

// número que sobe ou desce suavemente até ao valor novo
function useContador(alvo) {
  const [v, setV] = useState(alvo);
  const de = useRef(alvo);
  useEffect(() => {
    const ini = de.current; const t0 = performance.now(); let h;
    const passo = (t) => {
      const k = Math.min(1, (t - t0) / 380); const e = 1 - (1 - k) ** 3;
      const x = Math.round(ini + (alvo - ini) * e); setV(x); de.current = x;
      if (k < 1) h = requestAnimationFrame(passo);
    };
    h = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(h);
  }, [alvo]);
  return v;
}

// dur e kind (duração e tipo) vêm da página: são os mesmos que nos planos
export default function LpBuild({ lang, euro, dur, setDur, kind, setKind }) {
  const pt = lang === 'pt'; const t = (a, b) => (pt ? a : b);
  const [mods, setMods] = useState(['campos', 'avisos', 'fotos']);
  const [marca, setMarca] = useState(false);
  const [nome, setNome] = useState('');
  const temEquipa = mods.includes('caixa') || mods.includes('desafio');
  const efetivos = temEquipa && !mods.includes('equipa') ? [...mods, 'equipa'] : mods;
  const toggle = (id) => setMods(mods.includes(id) ? mods.filter((x) => x !== id) : [...mods, id]);
  const preset = (p) => { setKind(p.kind); setMods(p.mods); };
  const c = custom(efetivos, kind);
  const D = DURACAO.find((x) => x.id === dur) || DURACAO[1];
  const total = precoFinal(c.price, D.ate, kind) + (marca ? marcaPreco('custom') : 0);
  const mostrado = useContador(total);
  // um plano fixo que já tenha tudo isto e saia mais barato
  const melhor = PLANOS
    .filter((p) => p.kinds.includes(kind) && efetivos.every((m) => p.modules[m]))
    .map((p) => ({ ...p, total: precoFinal(p.price, D.ate, kind) + (marca ? marcaPreco(p.id) : 0) }))
    .filter((p) => p.total < total)
    .sort((a, b) => a.total - b.total)[0];
  const qs = new URLSearchParams({ checkout: 'custom', mods: efetivos.join(','), tipo: kind, ...(marca ? { marca: '1' } : {}), ...(nome.trim() ? { nome: nome.trim() } : {}) });
  const abas = [...(kind === 'social' ? [['🏆', t('Quadros', 'Draws')]] : []), ...CUSTOM.extras.filter((x) => efetivos.includes(x.id)).map((x) => [ICONE[x.id], CURTO[x.id][pt ? 0 : 1]])];
  const ativo = presetAtivo(kind, mods);

  return <section className="lp-build" id="custom">
    <img className="lp-build__art" src="/img/court-art.svg" alt="" loading="lazy" />
    <div className="lp-build__inner">
      <div className="lp-build__pick">
        <p className="saas-kicker">{t('CUSTOM · MONTA À MEDIDA', 'CUSTOM · BUILD YOUR OWN')}</p>
        <h2>{t('Nenhum plano encaixa? Monta o teu.', 'No plan fits? Build your own.')}</h2>
        <p className="lp-build__sub">{t(`Escolhe só o que precisas, desde ${euro(CUSTOM.base, 'pt')}. Vês o preço a mudar e o torneio fica pronto logo depois de pagares.`, `Pick only what you need, from ${euro(CUSTOM.base, 'en')}. Watch the price change; your tournament is ready right after you pay.`)}</p>

        <div className="lp-build__presets" role="group" aria-label={t('Começar de', 'Start from')}>
          {PRESETS.map((p) => <button type="button" key={p.id} className={ativo === p.id ? 'on' : ''} onClick={() => preset(p)}>{pt ? p.pt : p.en}</button>)}
        </div>

        <div className="lp-build__kind" role="radiogroup" aria-label={t('Tipo de torneio', 'Tournament type')}>
          <button type="button" role="radio" aria-checked={kind === 'pro'} className={kind === 'pro' ? 'on' : ''} onClick={() => setKind('pro')}><b>{t('Profissional', 'Professional')}</b><small>{t('ITF, ATP, WTA, nacionais', 'ITF, ATP, WTA, national')}</small></button>
          <button type="button" role="radio" aria-checked={kind === 'social'} className={kind === 'social' ? 'on' : ''} onClick={() => setKind('social')}><b>{t('Social', 'Social')}</b><small>{t(`Quadros e resultados · −${Math.round((1 - TIPO.social.fator) * 100)}% no total`, `Draws and results · −${Math.round((1 - TIPO.social.fator) * 100)}% off the total`)}</small></button>
        </div>

        <div className="lp-build__dur" role="radiogroup" aria-label={t('Duração do torneio', 'Tournament length')}>
          <span>{t('Duração', 'Length')}</span>
          {DURACAO.map((d) => <button type="button" role="radio" aria-checked={dur === d.id} key={d.id} className={dur === d.id ? 'on' : ''} onClick={() => setDur(d.id)}>{pt ? d.ptc : d.enc}</button>)}
        </div>

        <div className="lp-build__mods">
          {CUSTOM.extras.map((x) => {
            const on = efetivos.includes(x.id); const forcado = x.id === 'equipa' && temEquipa;
            return <button type="button" key={x.id} aria-pressed={on} disabled={forcado} className={`lp-chip${on ? ' on' : ''}`} onClick={() => toggle(x.id)} title={forcado ? t('Incluída pela caixa ou pelo desafio', 'Included with cash desk or challenge') : ''}>
              <span className="lp-chip__ico">{ICONE[x.id]}</span><span className="lp-chip__txt">{pt ? x.pt.replace(/ \(inclui equipa\)/, '') : x.en.replace(/ \(includes team\)/, '')}</span><span className="lp-chip__p">+{euro(x.price, lang)}</span>
            </button>;
          })}
        </div>

        <button type="button" aria-pressed={marca} className={`lp-chip lp-chip--marca${marca ? ' on' : ''}`} onClick={() => setMarca(!marca)}>
          <span className="lp-chip__ico">★</span><span className="lp-chip__txt"><b>{t('Identidade do clube', 'Club identity')}</b> · {t('o teu logótipo e as tuas cores', 'your logo and colours')}</span><span className="lp-chip__p">+{euro(marcaPreco('custom'), lang)}</span>
        </button>
        {/* telemóvel e tablet: o total fica sempre à vista enquanto se escolhe */}
        <a className="lp-build__bar" href={`/?${qs}`}><span><small>{t('Total', 'Total')}</small><b>{euro(mostrado, lang)}</b></span><em>{t('Continuar', 'Continue')} →</em></a>
      </div>

      <aside className="lp-build__live" aria-live="polite">
        <div className={`lp-app${marca ? ' lp-app--marca' : ''}`}>
          <div className="lp-app__top">
            <span className="lp-app__logo">{marca ? t('O TEU LOGO', 'YOUR LOGO') : 'LPJ'}</span>
            <input className="lp-app__name" value={nome} maxLength={60} placeholder={t('Nome do teu torneio', 'Your tournament name')} onChange={(e) => setNome(e.target.value)} aria-label={t('Nome do torneio', 'Tournament name')} />
          </div>
          <div className="lp-app__tabs">
            {abas.length ? abas.map(([i, n]) => <span key={n} className="lp-app__tab">{i} {n}</span>) : <span className="lp-app__vazio">{t('Página do torneio e códigos dos/as jogadores/as', 'Tournament page and player codes')}</span>}
          </div>
          <div className="lp-app__body"><i /><i /><i className="curta" /></div>
        </div>
        <div className="lp-build__total">
          <span>{t('Total do torneio', 'Tournament total')}</span>
          <strong>{euro(mostrado, lang)}</strong>
          <small>{t(`${D.pt} · ${kind === 'social' ? 'social' : 'profissional'} · pagamento único`, `${D.en} · ${kind === 'social' ? 'social' : 'professional'} · one-off payment`)}</small>
        </div>
        {melhor ? <a className="lp-build__hint" href={`/?checkout=${melhor.id}${kind === 'social' ? '&tipo=social' : ''}${marca ? '&marca=1' : ''}`}>💡 {t(`O plano ${melhor.name} já inclui tudo isto por ${euro(melhor.total, 'pt')}.`, `The ${melhor.name} plan already includes all this for ${euro(melhor.total, 'en')}.`)} <u>{t('Escolher', 'Choose')}</u></a> : null}
        <a className="btn btn--main lp-btn-lg lp-build__cta" href={`/?${qs}`}>{t('Criar o meu torneio', 'Create my tournament')} →</a>
        <a className="lp-build__mail" href="mailto:hello@lpjsports.pt">{t('Domínio próprio ou integrações? Pede uma proposta', 'Custom domain or integrations? Ask for a proposal')}</a>
      </aside>
    </div>
  </section>;
}

function presetAtivo(kind, mods) {
  const s = [...mods].sort().join();
  const p = PRESETS.find((x) => x.kind === kind && [...x.mods].sort().join() === s);
  return p ? p.id : '';
}
