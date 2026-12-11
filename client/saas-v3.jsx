// Página inicial da LPJ Tournament Desk (marketing): hero, provas reais, funcionalidades com imagens do produto,
// como funciona, planos (server/planos.js), identidade do clube, perguntas frequentes e chamada final.
// «Escolher este plano» abre o checkout (client/saas-v2.jsx).
import { PLANOS, CUSTOM, MARCA } from '../server/planos.js';

export const euro = (cents, lang) => new Intl.NumberFormat(lang === 'en' ? 'en-IE' : 'pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(cents / 100);

export function SaasNav({ lang, setLang, plans = true }) {
  const pt = lang === 'pt'; const t = (a, b) => pt ? a : b;
  return <header className="saas-nav"><a href="/" className="saas-brand"><img src="/img/lpj-logo.png" alt="LPJ Sports" /><span>LPJ SPORTS · TOURNAMENT DESK</span></a><div className="saas-nav__right">{plans ? <><a className="lp-navlink" href="/#funcionalidades">{t('Funcionalidades', 'Features')}</a><a className="lp-navlink" href="/#como">{t('Como funciona', 'How it works')}</a><a className="lp-navlink" href="/#plans">{t('Planos', 'Plans')}</a><a className="btn btn--main btn--small lp-navcta" href="/#plans">{t('Criar torneio', 'Create tournament')}</a></> : null}<a className="lp-navlink lp-navconta" href="/conta">{t('A minha conta', 'My account')}</a><div className="lang"><button className={pt ? 'on' : ''} onClick={() => setLang('pt')}>PT</button><button className={!pt ? 'on' : ''} onClick={() => setLang('en')}>EN</button></div></div></header>;
}

const FEATS = [
  {
    img: '/img/app-reservas-telemovel.jpg', phone: true, kicker: ['RESERVAS DE CAMPOS', 'COURT BOOKINGS'],
    title: ['Os/as jogadores/as marcam treino sozinhos/as, no telemóvel', 'Players book practice on their own, on their phone'],
    text: ['Acabaram-se as filas no welcome desk e as mensagens às 23h. Cada jogador/a entra com o seu código, vê os campos livres em tempo real e marca com o/a parceiro/a. As regras do torneio são aplicadas sozinhas.', 'No more queues at the welcome desk or late-night messages. Each player signs in with their own code, sees free courts in real time and books with a partner. Your tournament rules are enforced automatically.'],
    points: [['Vagas em tempo real, campo a campo', 'Live availability, court by court'], ['Limites por dia e “só 1.º treino” automáticos', 'Daily limits and “first practice only” built in'], ['Português e inglês', 'Portuguese and English']],
  },
  {
    img: '/img/app-painel-diretor.jpg', kicker: ['PAINEL DO DIRETOR', 'DIRECTOR PANEL'],
    title: ['Todo o torneio num só painel', 'Your whole tournament in one panel'],
    text: ['Horários dos campos, reservas, credenciais, shuttle, equipa e avisos — tudo no mesmo sítio. Mudas um horário e toda a gente vê na hora.', 'Court schedules, bookings, credentials, shuttle, team and notices — all in one place. Change a schedule and everyone sees it instantly.'],
    points: [['Credenciais e convites por WhatsApp num clique', 'One-click credentials and WhatsApp invites'], ['Turnos da equipa, caixa e shuttle', 'Team shifts, cash desk and shuttle'], ['Avisos que aparecem no telemóvel de todos/as', 'Notices that pop up on everyone’s phone']],
  },
  {
    img: '/img/app-identidade.jpg', kicker: ['PREMIUM · IDENTIDADE DO CLUBE', 'PREMIUM · CLUB IDENTITY'],
    title: ['Com a cara do teu clube', 'Looks like your club'],
    text: ['Carrega o logótipo, escolhe as cores e o torneio fica com a identidade do teu clube em todas as páginas: jogadores/as, equipa e diretor de prova.', 'Upload your logo, pick your colours and the tournament carries your club identity on every page: players, team and tournament director.'],
    points: [['Logótipo do clube no cabeçalho', 'Your logo in the header'], ['Cor do clube e fundo à escolha', 'Your club colour and background'], ['Incluído no plano Business', 'Included in the Business plan']],
  },
];

const MODS = [
  ['🎾', ['Reservas de campos', 'Court bookings'], ['Agenda por campo e bloco de 30 min.', 'Per-court schedule in 30-min blocks.']],
  ['👥', ['Equipa e turnos', 'Team and shifts'], ['Welcome desk, juízes de linha, apanha-bolas.', 'Welcome desk, line judges, ball kids.']],
  ['🚐', ['Shuttle', 'Shuttle'], ['Viagens e lugares reservados pelos/as jogadores/as.', 'Trips and seats booked by players.']],
  ['🏆', ['Competição', 'Competition'], ['Quadros, ordem de jogos e resultados ao vivo.', 'Draws, order of play and live results.']],
  ['📣', ['Avisos', 'Notices'], ['Mensagens em destaque, em PT e EN.', 'Highlighted messages, in PT and EN.']],
  ['📸', ['Fotografias', 'Photos'], ['Álbuns para ver e descarregar.', 'Albums to view and download.']],
  ['💶', ['Caixa e contas', 'Cash and accounts'], ['Caixa do welcome desk e faturas.', 'Welcome-desk cash and invoices.']],
  ['⭐', ['Opiniões e desafio', 'Feedback and challenge'], ['Ouve os/as jogadores/as e motiva a equipa.', 'Hear from players and motivate the team.']],
];

const FAQ = [
  [['Preciso de instalar alguma coisa?', 'Do I need to install anything?'], ['Não. Funciona no browser, no computador e no telemóvel. Os/as jogadores/as só precisam do link e do seu código.', 'No. It runs in the browser on computers and phones. Players only need the link and their code.']],
  [['Quanto tempo demora a ter o torneio pronto?', 'How long until my tournament is ready?'], ['Minutos. Assim que o pagamento é confirmado, o torneio é criado e recebes logo o endereço e o código do diretor de prova.', 'Minutes. As soon as payment is confirmed, your tournament is created and you get its address and the director code straight away.']],
  [['É uma subscrição?', 'Is it a subscription?'], ['Não. Pagas uma vez por torneio, sem mensalidades nem renovações automáticas.', 'No. You pay once per tournament, with no monthly fees or auto-renewals.']],
  [['O pagamento é seguro?', 'Is payment secure?'], ['Sim. O pagamento é feito numa página segura do Stripe; nós nunca vemos os dados do cartão.', 'Yes. Payment happens on a secure Stripe page; we never see your card details.']],
  [['Posso escolher só os módulos de que preciso?', 'Can I pick only the modules I need?'], [`Sim, com o plano Custom: desde ${euro(CUSTOM.base, 'pt')}, pagas só o que usas.`, `Yes, with the Custom plan: from ${euro(CUSTOM.base, 'en')}, you pay only for what you use.`]],
];

export default function SaasLanding({ lang, setLang }) {
  const pt = lang === 'pt'; const t = (a, b) => pt ? a : b; const L = (x) => x[pt ? 0 : 1];
  return <div className="saas-page lp">
    <SaasNav lang={lang} setLang={setLang} />
    <main>
      {/* HERO */}
      <section className="lp-hero">
        <img className="lp-hero__bg" src="/img/hero-court.jpg" alt="" />
        <div className="lp-hero__shade" />
        <div className="lp-hero__inner">
          <div className="lp-hero__copy">
            <p className="lp-pill">🎾 {t('Feito por quem organiza torneios', 'Built by people who run tournaments')}</p>
            <h1>{t('O teu torneio de ténis, organizado num só lugar.', 'Your tennis tournament, organised in one place.')}</h1>
            <p className="lp-hero__sub">{t('Reservas de campos, equipa, shuttle, competição e avisos — no telemóvel de jogadores/as e equipa. Escolhe o plano, paga online e recebe o torneio pronto a usar em minutos.', 'Court bookings, team, shuttle, competition and notices — on players’ and staff phones. Pick a plan, pay online and get your tournament ready in minutes.')}</p>
            <div className="lp-hero__cta">
              <a className="btn btn--main lp-btn-lg" href="#plans">{t('Ver planos e preços', 'See plans and pricing')}</a>
              <a className="btn lp-btn-lg lp-btn-ghost" href="#funcionalidades">{t('Ver como funciona', 'See how it works')}</a>
            </div>
            <ul className="lp-trust">
              <li>✓ {t('Pagamento único, sem subscrição', 'One-time payment, no subscription')}</li>
              <li>✓ {t('Pronto em minutos', 'Ready in minutes')}</li>
              <li>✓ {t('Português e inglês', 'Portuguese and English')}</li>
            </ul>
          </div>
          <div className="lp-hero__visual" aria-hidden="true">
            <img className="lp-shot lp-shot--desk" src="/img/app-painel-diretor.jpg" alt="" />
            <div className="lp-phone lp-phone--hero"><img src="/img/app-reservas-telemovel.jpg" alt="" /></div>
          </div>
        </div>
      </section>

      {/* PROVA REAL */}
      <section className="lp-proof">
        <p>{t('Nasceu na operação real do', 'Born from the real operation of the')} <b>Madeira Ladies Open 2026</b> {t('e já corre no', 'and already runs at the')} <b>Lousada Indoor Open 2026</b> {t('e no', 'and the')} <b>Circuito Social de Níveis</b>.</p>
      </section>

      {/* DOR → SOLUÇÃO */}
      <section className="lp-pain">
        <div className="lp-head"><p className="saas-kicker">{t('PORQUÊ', 'WHY')}</p><h2>{t('Menos Excel e WhatsApp. Mais ténis.', 'Less spreadsheets and WhatsApp. More tennis.')}</h2></div>
        <div className="lp-pain__grid">
          {[[t('Antes', 'Before'), [t('Folhas de Excel partilhadas e desatualizadas', 'Shared, outdated spreadsheets'), t('Dezenas de mensagens para marcar um treino', 'Dozens of messages to book one practice'), t('Filas no welcome desk', 'Queues at the welcome desk'), t('Avisos perdidos em grupos', 'Notices lost in group chats')], 'lp-pain__card--before'],
            [t('Com a Tournament Desk', 'With Tournament Desk'), [t('Uma agenda única, sempre certa', 'One schedule, always right'), t('Cada jogador/a marca sozinho/a em segundos', 'Each player books on their own in seconds'), t('A equipa vê o seu horário no telemóvel', 'Staff see their shifts on their phone'), t('Avisos em destaque para todos/as', 'Highlighted notices for everyone')], 'lp-pain__card--after']].map(([h, items, cls]) => <article key={h} className={`lp-pain__card ${cls}`}><h3>{h}</h3><ul>{items.map((x) => <li key={x}>{x}</li>)}</ul></article>)}
        </div>
      </section>

      {/* FUNCIONALIDADES COM IMAGENS */}
      <section className="lp-feats" id="funcionalidades">
        {FEATS.map((f, i) => <article key={f.img} className={`lp-feat${i % 2 ? ' lp-feat--rev' : ''}`}>
          <div className="lp-feat__copy">
            <p className="saas-kicker">{L(f.kicker)}</p>
            <h2>{L(f.title)}</h2>
            <p className="lp-feat__text">{L(f.text)}</p>
            <ul className="lp-checks">{f.points.map((x) => <li key={x[0]}>{L(x)}</li>)}</ul>
          </div>
          <div className="lp-feat__media">{f.phone ? <div className="lp-phone"><img src={f.img} alt={L(f.title)} loading="lazy" /></div> : <img className="lp-shot" src={f.img} alt={L(f.title)} loading="lazy" />}</div>
        </article>)}
      </section>

      {/* MÓDULOS */}
      <section className="lp-mods">
        <div className="lp-head"><p className="saas-kicker">{t('MÓDULOS', 'MODULES')}</p><h2>{t('Liga só o que o teu torneio precisa', 'Switch on only what your tournament needs')}</h2></div>
        <div className="lp-mods__grid">{MODS.map(([ic, n, d]) => <div key={n[0]} className="lp-mod"><span className="lp-mod__ic">{ic}</span><b>{L(n)}</b><small>{L(d)}</small></div>)}</div>
      </section>

      {/* COMO FUNCIONA */}
      <section className="lp-steps" id="como">
        <div className="lp-head"><p className="saas-kicker">{t('COMO FUNCIONA', 'HOW IT WORKS')}</p><h2>{t('Do pagamento ao primeiro treino em 3 passos', 'From payment to first practice in 3 steps')}</h2></div>
        <ol className="lp-steps__grid">
          {[[t('Escolhe o plano', 'Pick a plan'), t('Starter, Pro, Business ou monta o teu à medida.', 'Starter, Pro, Business or build your own.')],
            [t('Paga online', 'Pay online'), t('Pagamento único e seguro com Stripe.', 'Secure one-time payment with Stripe.')],
            [t('Recebe o torneio', 'Get your tournament'), t('Endereço e código do diretor na hora. Convida jogadores/as e equipa.', 'Address and director code instantly. Invite players and staff.')]].map(([h, d], i) => <li key={h}><span className="lp-step__n">{i + 1}</span><h3>{h}</h3><p>{d}</p></li>)}
        </ol>
      </section>

      {/* PLANOS */}
      <section className="saas-plans" id="plans"><p className="saas-kicker">{t('PLANOS', 'PLANS')}</p><h2>{t('Escolhe o nível certo para o teu torneio', 'Choose the right level for your tournament')}</h2><p className="lp-plans__sub">{t('Preço por torneio. Sem mensalidades.', 'Price per tournament. No monthly fees.')}</p><div className="saas-plan-grid">{PLANOS.map((plan) => <article className={plan.featured ? 'saas-plan saas-plan--featured' : 'saas-plan'} key={plan.id}>{plan.featured && <b className="saas-badge">{t('Mais escolhido', 'Most popular')}</b>}<h3>{plan.name}</h3><p className="saas-price">{euro(plan.price, lang)}<em>{t('por torneio', 'per tournament')}</em></p><ul>{(pt ? plan.pt : plan.en).map((item) => <li key={item}>{item}</li>)}</ul><a className={plan.featured ? 'btn btn--main' : 'btn'} href={`/?checkout=${plan.id}`}>{t('Escolher este plano', 'Choose this plan')}</a></article>)}</div><p className="saas-premium">★ <b>{t('Premium · Identidade do clube', 'Premium · Club identity')}</b> {t(`O logótipo e as cores do teu clube em todas as páginas do torneio, por mais ${euro(MARCA.price, 'pt')}. Incluído no Business.`, `Your club logo and colours on every tournament page, for ${euro(MARCA.price, 'en')} extra. Included in Business.`)}</p><p className="lp-secure">🔒 {t('Pagamento seguro com Stripe · Torneio criado logo após o pagamento', 'Secure payment with Stripe · Tournament created right after payment')}</p></section>

      <section className="saas-custom"><div><p className="saas-kicker">CUSTOM</p><h2>{t('Monta o teu torneio à medida', 'Build your own tournament')}</h2><p>{t(`Escolhe só os módulos de que precisas, desde ${euro(CUSTOM.base, 'pt')}. Pagas online e o torneio é criado logo, como nos outros planos.`, `Pick only the modules you need, from ${euro(CUSTOM.base, 'en')}. Pay online and your tournament is created straight away, like the other plans.`)}</p></div><div className="saas-custom__selected"><span>{t('Projeto personalizado', 'Custom project')}</span><strong>{t('Plano Custom', 'Custom plan')}</strong><span className="checkout-note">{t('Tu escolhes os módulos e o número de campos (até 12).', 'You choose the modules and the number of courts (up to 12).')}</span><a className="btn btn--main" href="/?checkout=custom">{t('Montar o meu torneio', 'Build my tournament')}</a><a className="link" href="mailto:hello@lpjsports.pt">{t('Precisas de domínio próprio ou integrações? Pedir proposta', 'Need a custom domain or integrations? Request a proposal')}</a></div></section>

      {/* FAQ */}
      <section className="lp-faq">
        <div className="lp-head"><p className="saas-kicker">FAQ</p><h2>{t('Perguntas frequentes', 'Frequently asked questions')}</h2></div>
        <div className="lp-faq__list">{FAQ.map(([q, a]) => <details key={q[0]}><summary>{L(q)}</summary><p>{L(a)}</p></details>)}</div>
      </section>

      {/* CHAMADA FINAL */}
      <section className="lp-final">
        <img src="/img/quinta-magnolia.jpg" alt="" loading="lazy" />
        <div className="lp-final__shade" />
        <div className="lp-final__inner">
          <h2>{t('O próximo torneio pode começar hoje.', 'Your next tournament can start today.')}</h2>
          <p>{t('Escolhe o plano e recebe o torneio pronto a usar em minutos.', 'Pick a plan and get your tournament ready in minutes.')}</p>
          <a className="btn btn--main lp-btn-lg" href="#plans">{t('Criar o meu torneio', 'Create my tournament')}</a>
        </div>
      </section>
    </main>
    <footer className="saas-footer"><span>{t('Uma plataforma LPJ Sports.', 'An LPJ Sports platform.')}</span><a href="mailto:hello@lpjsports.pt">hello@lpjsports.pt</a></footer>
  </div>;
}
