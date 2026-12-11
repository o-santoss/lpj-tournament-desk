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
export function planoDoPedido(id, d = {}) {
  if (String(id || '').toLowerCase() !== 'custom') return plano(id);
  const c = custom(d.modules, d.kind);
  return { id: 'custom', name: CUSTOM.name, maxCourts: CUSTOM.maxCourts, kinds: CUSTOM.kinds, modules: c.modules, price: c.price };
}
