// Configuração do torneio que está a ser atendido. Cada torneio tem a sua base de dados (um Durable Object), mas vários
// torneios podem correr no mesmo processo da Cloudflare; por isso a configuração não fica em variáveis do módulo:
// vai com cada pedido (AsyncLocalStorage). Sem torneio no contexto (testes antigos, app do MLO) vale a do MLO 2026.
import { AsyncLocalStorage } from 'node:async_hooks';
import { DAYS, COURTS, TZ, SHUTTLE_DAYS } from './config.js';
import { STAGES } from './circuito.js';
import { marcaLimpa } from './planos.js';

// Módulos que o gestor da plataforma liga em cada torneio
export const MODULES = ['campos', 'avisos', 'fotos', 'equipa', 'caixa', 'shuttle', 'contas', 'desafio', 'sugestoes', 'comp'];
// Tipo de torneio (pedido do Luís a 8/12/2026): «pro» (internacional/profissional, como o MLO) ou «social» (prova com
// quadros, ordem de jogos e resultados, como as provas do Tietennis). A «Competição» (comp) só existe nos sociais.
export const KINDS = ['pro', 'social'];
// O que cada módulo põe à vista: na página das jogadoras (j), na página da equipa (e)
export const MODULE_PAGES = {
  campos: ['j', 'e'], avisos: ['j'], fotos: ['j'], equipa: ['e'], caixa: ['e'], shuttle: ['j', 'e'], contas: [], desafio: ['e'], sugestoes: ['j', 'e'], comp: [],
};
// Áreas da equipa que um torneio pode usar (o «break», almoço/descanso, existe sempre)
export const AREAS = ['welcome', 'line', 'ball', 'outside'];
// Categorias ITF World Tennis Tour
export const ITF_CATS = ['W15', 'M15', 'W35', 'M25', 'W50', 'W75', 'W100'];

// o MLO tem tudo ligado, menos a competição (é um torneio profissional)
const allOn = Object.fromEntries(MODULES.filter((m) => m !== 'comp').map((m) => [m, true]));

// O Madeira Ladies Open 2026, tal como sempre funcionou: tudo ligado e tudo à vista
export const MLO_CFG = Object.freeze({
  slug: 'mlo-2026',
  name: 'Madeira Ladies Open 2026',
  venue: 'Quinta Magnólia · Funchal',
  days: DAYS,
  staffDays: SHUTTLE_DAYS,
  courts: COURTS,
  courtNames: { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' },
  tz: TZ,
  teamAreas: AREAS,
  modules: allOn,
  show: { j: allOn, e: allOn },
  legacy: true,
});

const als = new AsyncLocalStorage();
export const withCfg = (c, fn) => als.run(c, fn);
export const cfg = () => als.getStore() || MLO_CFG;
export const mod = (k) => !!cfg().modules[k];
// Módulo ligado pelo gestor E à vista nessa página por decisão do diretor de prova
export const shown = (k, page) => mod(k) && (MODULE_PAGES[k] || []).includes(page) && cfg().show?.[page]?.[k] !== false;

// ----- Validação da configuração que o gestor grava -----
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function range(from, to) {
  if (!DAY.test(from || '') || !DAY.test(to || '') || to < from) return null;
  const out = [];
  for (let d = new Date(`${from}T12:00:00Z`); out.length < 62; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10);
    if (s > to) break;
    out.push(s);
  }
  return out.at(-1) === to ? out : null;
}
function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// Recebe o que vem da página do gestor e devolve a configuração arrumada, ou { error }
export function normalizeConfig(b, slug) {
  const name = clean(b.name, 80);
  if (!name) return { error: 'cfg_name' };
  const days = range(b.from, b.to);
  if (!days) return { error: 'cfg_days' };
  // dias da equipa: podem começar antes (montagem) e acabar depois (desmontagem); por omissão, os do torneio
  const staffDays = b.staffFrom || b.staffTo ? range(b.staffFrom || b.from, b.staffTo || b.to) : days;
  if (!staffDays) return { error: 'cfg_staff_days' };
  const n = Number(b.courts);
  if (!Number.isInteger(n) || n < 1 || n > 12) return { error: 'cfg_courts' };
  const courts = Array.from({ length: n }, (_, i) => i + 1);
  const courtNames = {};
  for (const c of courts) { const x = clean(b.courtNames?.[c], 40); if (x) courtNames[c] = x; }
  const tz = clean(b.tz || 'Europe/Lisbon', 60);
  if (!validTz(tz)) return { error: 'cfg_tz' };
  const kind = b.kind === 'social' ? 'social' : 'pro';
  const modules = Object.fromEntries(MODULES.map((m) => [m, !!b.modules?.[m]]));
  if (modules.caixa || modules.desafio) modules.equipa = true; // a caixa e o desafio vivem na página da equipa
  modules.comp = kind === 'social'; // a competição é o que faz um torneio social
  const teamAreas = AREAS.filter((a) => Array.isArray(b.teamAreas) ? b.teamAreas.includes(a) : true);
  // Categoria ITF (opcional): a página mostra as obrigações mínimas da categoria (client/itf.js)
  const i = b.itf || {};
  const itf = kind === 'pro' && ITF_CATS.includes(i.cat) ? { cat: i.cat, draw: /^(32|48)\/(24|32|48|64)$/.test(i.draw || '') ? i.draw : '', hosp: !!i.hosp, comb: !!i.comb, clay: !!i.clay, indoor: !!i.indoor, novo: !!i.novo } : null;
  // Módulos próprios (criados pelo gestor): informação ou pedidos, à vista das jogadoras e/ou da equipa
  const ids = new Set();
  const custom = (Array.isArray(b.custom) ? b.custom : []).slice(0, 8).map((x) => {
    const nm = clean(x && x.name, 40);
    if (!nm) return null;
    let id = /^m-[a-z0-9-]{1,30}$/.test((x && x.id) || '') ? x.id : `m-${nm.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'modulo'}`;
    for (let k = 2; ids.has(id); k += 1) id = `${id.replace(/-\d+$/, '')}-${k}`;
    ids.add(id);
    const pages = ['j', 'e'].filter((pg) => Array.isArray(x.pages) && x.pages.includes(pg));
    return { id, name: nm, type: x.type === 'pedidos' ? 'pedidos' : 'info', pages: pages.length ? pages : ['j'] };
  }).filter(Boolean);
  // Etapa do Circuito Social de Níveis (só torneios sociais): só estes aparecem no site lpjsports.pt
  const ci = b.circuit || {};
  const season = Number(ci.season);
  const circuit = kind === 'social' && STAGES.includes(ci.stage) && Number.isInteger(season) && season >= 2025 && season <= 2100 ? { season, stage: ci.stage } : null;
  // Identidade do clube (cores; o logótipo vive à parte, em /api/brand/logo)
  const brand = marcaLimpa(b.brand);
  if (brand && b.brand.logo === true) brand.logo = true;
  return { cfg: { slug, kind, name, venue: clean(b.venue, 80), days, staffDays, courts, courtNames, tz, teamAreas, modules, itf, custom, circuit, brand, show: b.show || { j: {}, e: {} } } };
}

// O que o diretor de prova escolhe que se vê em cada página (dentro dos módulos ligados)
export function normalizeShow(b) {
  const out = { j: {}, e: {} };
  for (const page of ['j', 'e']) for (const m of MODULES) if ((MODULE_PAGES[m] || []).includes(page)) out[page][m] = b?.[page]?.[m] !== false;
  return out;
}

// Configuração pública (vai para o ecrã): sem códigos nem nada interno
export function publicCfg(c = cfg()) {
  return {
    slug: c.slug, kind: c.kind || 'pro', name: c.name, venue: c.venue || '', days: c.days, staffDays: c.staffDays, courts: c.courts, courtNames: c.courtNames || {},
    tz: c.tz, modules: c.modules, show: c.show, teamAreas: c.teamAreas, itf: c.itf || null, custom: c.custom || [], circuit: c.circuit || null, brand: c.brand || null, legacy: !!c.legacy,
  };
}
