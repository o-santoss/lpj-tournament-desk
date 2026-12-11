// Entrada da app (LPJ Tournament Desk). Em cada torneio: «/» perfil Jogadora, «/staff» painel do diretor de prova,
// «/equipa» horário da equipa, «/fotos» álbuns. Os torneios vivem em /t/<endereço>/…; sem /t/ é o torneio por omissão
// (no worker do MLO, o Madeira Ladies Open 2026). «/gestor» é a página do gestor da plataforma.
import { createRoot } from 'react-dom/client';
import { useMemo, useState, useEffect } from 'react';
import { makeT, initialLang, saveLang } from './i18n.js';
import { BASE, PAGE, setTorneio, tc } from './torneio.js';
import { applyBrand } from './marca.js';
import PlayerApp from './player.jsx';
import StaffApp from './staff.jsx';
import TeamApp from './team.jsx';
import GestorApp from './gestor.jsx';
import { PhotosPage, Header, Footer } from './ui.jsx';
import { CompPublicApp, RefereeApp, compOn } from './comp.jsx';
import SaasCheckout from './saas-v2.jsx';
import SaasConta from './conta.jsx';
import SaasApp from './saas-v3.jsx';

const isGestor = !BASE && /^\/gestor\/?$/.test(location.pathname);
const isConta = !BASE && /^\/conta\/?$/.test(location.pathname); // conta do clube (quem compra torneios)
const isSaas = !BASE && (/^\/$/.test(location.pathname) || isConta);

// Endereço sem torneio (ou sem rede ao abrir): explica e deixa tentar outra vez
function SemTorneio({ t, lang, setLang, estado }) {
  return (
    <div className="wrap">
      <Header t={t} lang={lang} setLang={setLang} />
      <main className="main">
        <h1 className="h1">{BASE || estado === 'rede' ? t('nt_title') : t('g_brand')}</h1>
        <p className="card muted center">{estado === 'rede' ? t('nt_net') : BASE ? t('nt_text') : t('nt_home')}</p>
        {estado === 'rede' ? <button type="button" className="btn btn--main" onClick={() => location.reload()}>{t('nt_retry')}</button> : null}
      </main>
      <Footer t={t} />
    </div>
  );
}

function App({ estado }) {
  const [lang, setLangState] = useState(initialLang());
  const t = useMemo(() => makeT(lang), [lang]);
  const isStaff = /^\/staff\/?$/.test(PAGE);
  const isTeam = /^\/equipa\/?$/.test(PAGE);
  // «/fotos»: página pública só com os álbuns de fotografias, para quem não tem código da aplicação
  const isPhotos = /^\/(fotos|photos)\/?$/.test(PAGE);
  // torneios sociais: «/prova» (quadros, ordem de jogos, jogadores/as e informação, sem código) e «/arbitragem»
  const isProva = /^\/prova\/?$/.test(PAGE);
  const isArb = /^\/arbitragem\/?$/.test(PAGE);
  const setLang = (l) => { setLangState(l); saveLang(l); };
  useEffect(() => {
    document.documentElement.lang = lang === 'pt' ? 'pt-PT' : 'en';
    document.title = isSaas ? 'LPJ Tournament Desk' : isGestor || estado !== 'ok'
      ? `${isGestor ? t('g_title') : t('nt_title')} · ${t('g_brand')}`
      : `${isPhotos ? t('photos') : isProva ? t('comp_pub_title') : isArb ? t('comp_arb_title') : isStaff ? t('staff_title') : isTeam ? t('team_title') : compOn() ? t('comp_hero') : t('app_title')} · ${tc.name}`;
  }, [lang, t, isStaff, isTeam, isPhotos, isProva, isArb, estado]);
  if (isConta) return <SaasConta lang={lang} setLang={setLang} />;
  if (isSaas) return /[?&](checkout|pedido)=/.test(location.search) ? <SaasCheckout lang={lang} setLang={setLang} /> : <SaasApp lang={lang} setLang={setLang} />;
  if (isGestor) return <GestorApp t={t} lang={lang} setLang={setLang} />;
  if (estado !== 'ok') return <SemTorneio t={t} lang={lang} setLang={setLang} estado={estado} />;
  if (isPhotos) return <PhotosPage t={t} lang={lang} setLang={setLang} />;
  if (isProva) return compOn() ? <CompPublicApp t={t} lang={lang} setLang={setLang} /> : <SemTorneio t={t} lang={lang} setLang={setLang} estado="sem" />;
  if (isArb) return <RefereeApp t={t} lang={lang} setLang={setLang} />;
  if (isTeam) return <TeamApp t={t} lang={lang} setLang={setLang} />;
  return isStaff ? <StaffApp t={t} lang={lang} setLang={setLang} /> : <PlayerApp t={t} lang={lang} setLang={setLang} />;
}

// A configuração do torneio chega antes de a página se desenhar (nome, campos, fuso, módulos)
async function boot() {
  let estado = 'ok';
  // a página do gestor (e um endereço sem torneio) é da plataforma, não de um torneio
  const plataforma = () => setTorneio({ name: 'LPJ Tournament Desk', venue: '', legacy: false, modules: {}, show: { j: {}, e: {} } });
  if (isGestor || isSaas) plataforma();
  else {
    try {
      const r = await fetch('/api/config');
      if (r.ok) { setTorneio((await r.json()).torneio); applyBrand(tc.brand); } // identidade do clube: cores do clube
      else estado = 'sem';
    } catch { estado = BASE ? 'rede' : 'ok'; } // no MLO, sem rede, segue como sempre (as páginas mostram o erro)
    if (estado !== 'ok') plataforma();
  }
  createRoot(document.getElementById('app')).render(<App estado={estado} />);
}
boot();
