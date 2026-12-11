// Planos que se vendem na página inicial (LPJ Tournament Desk). Um só sítio para o preço, os módulos que cada plano
// liga no torneio criado depois do pagamento e os textos que a página mostra. O servidor (server/loja.js) e o ecrã
// (client/saas-v3.jsx e client/saas-v2.jsx) leem daqui: mudar um plano é mudar só este ficheiro.
//
// Preços em cêntimos de euro, pagamento único por torneio (sem subscrição).
export const PLANOS = [
  {
    id: 'starter', name: 'Starter', price: 19900, maxCourts: 4, kinds: ['pro'],
    modules: { campos: true, avisos: true, fotos: true },
    pt: ['1 torneio', 'Página pública do torneio', 'Jogadores/as e códigos de acesso', 'Reservas de campos de treino', 'Avisos e fotografias', 'Até 4 campos', 'Português e inglês'],
    en: ['1 tournament', 'Public tournament page', 'Players and access codes', 'Practice-court bookings', 'Notices and photos', 'Up to 4 courts', 'Portuguese and English'],
  },
  {
    id: 'pro', name: 'Pro', price: 44900, maxCourts: 8, kinds: ['pro'], featured: true,
    modules: { campos: true, avisos: true, fotos: true, equipa: true, shuttle: true, caixa: true, desafio: true, sugestoes: true },
    pt: ['Tudo do Starter', 'Turnos e horários da equipa', 'Shuttle e gestão de lugares', 'Caixa do welcome desk', 'Desafio e opiniões', 'Até 8 campos'],
    en: ['Everything in Starter', 'Team shifts and schedules', 'Shuttle and seat management', 'Welcome-desk cash', 'Challenge and feedback', 'Up to 8 courts'],
  },
  {
    id: 'business', name: 'Business', price: 89900, maxCourts: 12, kinds: ['pro', 'social'],
    modules: { campos: true, avisos: true, fotos: true, equipa: true, shuttle: true, caixa: true, desafio: true, sugestoes: true, contas: true },
    pt: ['Tudo do Pro', 'Até 12 campos', 'Competição, quadros e resultados (torneios sociais)', 'Arbitragem', 'Contas e faturas', 'Onboarding dedicado'],
    en: ['Everything in Pro', 'Up to 12 courts', 'Competition, draws and results (social tournaments)', 'Officiating', 'Accounts and invoices', 'Dedicated onboarding'],
  },
];

export const plano = (id) => PLANOS.find((p) => p.id === String(id || '').toLowerCase()) || null;

// Plano Custom: quem compra escolhe os módulos e o preço soma-se (base + cada módulo; a competição só nos torneios
// sociais). Preços provisórios, em cêntimos: mudam-se aqui.
export const CUSTOM = {
  id: 'custom', name: 'Custom', base: 9900, maxCourts: 12, kinds: ['pro', 'social'],
  pt: ['Página pública do torneio', 'Jogadores/as e códigos de acesso', 'Português e inglês', 'Só os módulos que escolheres', 'Até 12 campos'],
  en: ['Public tournament page', 'Players and access codes', 'Portuguese and English', 'Only the modules you choose', 'Up to 12 courts'],
  social: { price: 15000, pt: 'Competição: quadros, ordem de jogos, resultados e arbitragem', en: 'Competition: draws, order of play, results and officiating' },
  extras: [
    { id: 'campos', price: 6000, pt: 'Reservas de campos de treino', en: 'Practice-court bookings' },
    { id: 'avisos', price: 2000, pt: 'Avisos', en: 'Notices' },
    { id: 'fotos', price: 2000, pt: 'Fotografias', en: 'Photos' },
    { id: 'equipa', price: 6000, pt: 'Turnos e horários da equipa', en: 'Team shifts and schedules' },
    { id: 'shuttle', price: 6000, pt: 'Shuttle e gestão de lugares', en: 'Shuttle and seat management' },
    { id: 'caixa', price: 3000, pt: 'Caixa do welcome desk (inclui equipa)', en: 'Welcome-desk cash (includes team)' },
    { id: 'desafio', price: 2000, pt: 'Desafio (inclui equipa)', en: 'Challenge (includes team)' },
    { id: 'sugestoes', price: 2000, pt: 'Opiniões', en: 'Feedback' },
    { id: 'contas', price: 8000, pt: 'Contas e faturas', en: 'Accounts and invoices' },
  ],
};

// Módulos escolhidos → { modules, price } (a caixa e o desafio vivem na página da equipa: a equipa entra e conta)
export function custom(escolha, kind) {
  const quer = new Set((Array.isArray(escolha) ? escolha : Object.keys(escolha || {}).filter((k) => escolha[k])).map(String));
  if (quer.has('caixa') || quer.has('desafio')) quer.add('equipa');
  const extras = CUSTOM.extras.filter((x) => quer.has(x.id));
  const modules = Object.fromEntries(extras.map((x) => [x.id, true]));
  const price = CUSTOM.base + extras.reduce((s, x) => s + x.price, 0) + (kind === 'social' ? CUSTOM.social.price : 0);
  return { modules, price };
}

// O plano de um pedido: fixo (Starter, Pro, Business) ou Custom com os módulos escolhidos (d.modules, d.kind)
// d.brand: com identidade do clube (soma o preço da opção, se o plano não a incluir)
export function planoDoPedido(id, d = {}) {
  let p;
  if (String(id || '').toLowerCase() !== 'custom') p = plano(id);
  else {
    const c = custom(d.modules, d.kind);
    p = { id: 'custom', name: CUSTOM.name, maxCourts: CUSTOM.maxCourts, kinds: CUSTOM.kinds, modules: c.modules, price: c.price };
  }
  if (!p || !d.brand) return p;
  return { ...p, price: p.price + marcaPreco(p.id), brand: true };
}

// Identidade do clube (opção premium): logótipo do clube no lugar do da LPJ Sports e as cores do clube em todas as
// páginas do torneio (jogadores/as, equipa, diretor de prova). Paga-se à parte; no Business já vem incluída.
export const MARCA = {
  price: 7900, includedIn: ['business'],
  pt: 'Identidade do clube: logótipo e cores do clube em todas as páginas', en: 'Club identity: your logo and colours on every page',
};
// Fundos possíveis (todos escuros, para o texto claro se ler sempre bem); a cor de destaque é livre
export const FUNDOS = [
  { id: 'grafite', pt: 'Grafite', en: 'Graphite', bg: '#0e1115', surface: '#161a20', surface2: '#1e242c' },
  { id: 'noite', pt: 'Azul-noite', en: 'Midnight blue', bg: '#0b1222', surface: '#121b30', surface2: '#1a2540' },
  { id: 'floresta', pt: 'Verde-floresta', en: 'Forest green', bg: '#0b1510', surface: '#122019', surface2: '#1a2b22' },
  { id: 'bordeaux', pt: 'Bordeaux', en: 'Burgundy', bg: '#170c10', surface: '#221418', surface2: '#2e1c21' },
  { id: 'carvao', pt: 'Carvão', en: 'Charcoal', bg: '#121212', surface: '#1b1b1b', surface2: '#252525' },
];
export const CORES = ['#c8895a', '#e0b43c', '#3fa66b', '#2f80ed', '#d64545', '#9b59d0', '#18a7b5', '#f2f2f2'];
const HEX = /^#[0-9a-fA-F]{6}$/;
// { accent, fundo } do formulário → arrumado, ou null
export function marcaLimpa(m) {
  if (!m || typeof m !== 'object') return null;
  const accent = HEX.test(m.accent || '') ? m.accent.toLowerCase() : null;
  const fundo = FUNDOS.some((f) => f.id === m.fundo) ? m.fundo : 'grafite';
  return accent ? { accent, fundo } : null;
}
export const marcaPreco = (planId) => (MARCA.includedIn.includes(planId) ? 0 : MARCA.price);
