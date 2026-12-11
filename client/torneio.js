// Torneio desta página. Na LPJ Tournament Desk cada torneio vive em /t/<endereço>/ (jogadoras), /t/<endereço>/staff
// (diretor de prova) e /t/<endereço>/equipa; sem /t/ é o torneio por omissão (o MLO 2026, no worker de sempre).
// A configuração chega de /api/config antes de a página se desenhar (main.jsx chama setTorneio).

export const BASE = (location.pathname.match(/^\/t\/[a-z0-9][a-z0-9-]{2,39}(?=\/|$)/) || [''])[0];
export const SLUG = BASE ? BASE.slice(3) : '';
// caminho da página dentro do torneio («/staff», «/equipa», «/»)
export const PAGE = BASE ? (location.pathname.slice(BASE.length) || '/') : location.pathname;
export const href = (p) => `${BASE}${p}`;

// Pedidos /api/... vão para o torneio desta página (a página do gestor fala com /api/gestor/, que é da plataforma)
if (BASE && typeof window !== 'undefined' && window.fetch) {
  const f = window.fetch.bind(window);
  window.fetch = (u, o) => f(typeof u === 'string' && u.startsWith('/api/') && !u.startsWith('/api/gestor/') ? BASE + u : u, o);
}

// Armazenamento do telemóvel: cada torneio guarda as suas chaves «mlo_…» à parte (a sessão de um não serve no outro)
export const key = (k) => (SLUG && k.startsWith('mlo_') && k !== 'mlo_lang' ? `${SLUG}:${k}` : k); // a língua é a mesma em todos
if (SLUG && typeof Storage !== 'undefined') {
  try {
    const P = Storage.prototype;
    const g = P.getItem; const s = P.setItem; const r = P.removeItem;
    P.getItem = function (k) { return g.call(this, key(String(k))); };
    P.setItem = function (k, v) { return s.call(this, key(String(k)), v); };
    P.removeItem = function (k) { return r.call(this, key(String(k))); };
  } catch { /* sem armazenamento: fica tudo em memória, como antes */ }
}

// Valores do MLO 2026 até chegar a configuração (as listas são as mesmas, mudadas no sítio)
export const COURTS = [1, 2, 3, 4];
export const COVERED = [3];
export const COURT_NAMES = { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' };
export const tc = {
  slug: 'mlo-2026', name: 'Madeira Ladies Open 2026', venue: 'Quinta Magnólia · Funchal', tz: 'Atlantic/Madeira', legacy: true,
  modules: {}, show: { j: {}, e: {} }, days: [], staffDays: [],
};

export function setTorneio(c) {
  if (!c) return;
  Object.assign(tc, c);
  COURTS.splice(0, COURTS.length, ...(c.courts || COURTS));
  COVERED.splice(0, COVERED.length, ...(c.legacy ? [3] : (c.covered || [])));
  for (const k of Object.keys(COURT_NAMES)) delete COURT_NAMES[k];
  Object.assign(COURT_NAMES, c.legacy ? { 1: 'Dori Limpa', 2: 'Dorisol', 3: 'Buganvília', 4: 'Mimosa' } : (c.courtNames || {}));
}

// Módulo ligado pelo gestor; e à vista numa página (j = jogadoras, e = equipa) por escolha do diretor de prova
export const isOn = (m) => tc.legacy || !!tc.modules?.[m];
export const shows = (m, page) => isOn(m) && tc.show?.[page]?.[m] !== false;
