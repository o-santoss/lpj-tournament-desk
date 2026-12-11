// Planos que se vendem na página inicial (LPJ Tournament Desk). Um só sítio para o preço, os módulos que cada plano
// liga no torneio criado depois do pagamento e os textos que a página mostra. O servidor (server/loja.js) e o ecrã
// (client/saas-v3.jsx e client/saas-v2.jsx) leem daqui: mudar um plano é mudar só este ficheiro.
//
// Preços em cêntimos de euro, pagamento único por torneio (sem subscrição). O preço de cada plano é o de um torneio
// profissional de 4 a 7 dias; depois multiplica-se pela duração (DURACAO) e pelo tipo (TIPO: os sociais são mais
// baratos). A identidade do clube soma-se no fim, sem multiplicar.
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
  social: { price: 9000, pt: 'Competição: quadros, ordem de jogos, resultados e arbitragem', en: 'Competition: draws, order of play, results and officiating' },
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

// Duração do torneio (dias de prova, do primeiro ao último): quanto mais dias, mais caro
export const DURACAO = [
  { id: 'fds', ate: 3, fator: 0.8, pt: 'Até 3 dias', en: 'Up to 3 days', ptc: 'Fim de semana', enc: 'Weekend' },
  { id: 'semana', ate: 7, fator: 1, pt: '4 a 7 dias', en: '4 to 7 days', ptc: '1 semana', enc: '1 week' },
  { id: 'duas', ate: 14, fator: 1.4, pt: '8 a 14 dias', en: '8 to 14 days', ptc: '2 semanas', enc: '2 weeks' },
  { id: 'mes', ate: 31, fator: 1.8, pt: '15 a 31 dias', en: '15 to 31 days', ptc: 'Até 1 mês', enc: 'Up to 1 month' },
  { id: 'longo', ate: 62, fator: 2.5, pt: '32 a 62 dias', en: '32 to 62 days', ptc: 'Até 2 meses', enc: 'Up to 2 months' },
];
// Tipo de torneio: o social (casual, de clube) custa menos do que o profissional
export const TIPO = { pro: { fator: 1, pt: 'Profissional', en: 'Professional' }, social: { fator: 0.6, pt: 'Social', en: 'Social' } };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
export function diasEntre(from, to) {
  if (!DIA.test(String(from || '')) || !DIA.test(String(to || ''))) return null;
  const n = Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  return n >= 1 ? n : null;
}
// escalão de duração (sem datas ainda: o de 4 a 7 dias)
export const duracaoDe = (dias) => (dias ? DURACAO.find((x) => dias <= x.ate) || DURACAO[DURACAO.length - 1] : DURACAO[1]);
// preço base × duração × tipo, arredondado ao euro
export const precoFinal = (base, dias, kind) => Math.round((base * duracaoDe(dias).fator * (TIPO[kind] || TIPO.pro).fator) / 100) * 100;

// O plano de um pedido: fixo (Starter, Pro, Business) ou Custom com os módulos escolhidos (d.modules, d.kind)
// d.from, d.to: datas da prova (o preço depende da duração); d.kind: 'pro' ou 'social'
// d.brand: com identidade do clube (soma o preço da opção, se o plano não a incluir)
export function planoDoPedido(id, d = {}) {
  let p;
  if (String(id || '').toLowerCase() !== 'custom') p = plano(id);
  else {
    const c = custom(d.modules, d.kind);
    p = { id: 'custom', name: CUSTOM.name, maxCourts: CUSTOM.maxCourts, kinds: CUSTOM.kinds, pt: CUSTOM.pt, en: CUSTOM.en, modules: c.modules, price: c.price };
  }
  if (!p) return p;
  const kind = p.kinds.includes(d.kind) ? d.kind : p.kinds[0];
  const dias = diasEntre(d.from, d.to);
  p = { ...p, basePrice: p.price, dias, duracao: duracaoDe(dias).id, kind, price: precoFinal(p.price, dias, kind) };
  if (!d.brand) return p;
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
