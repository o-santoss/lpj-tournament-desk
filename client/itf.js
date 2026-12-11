// Obrigações mínimas da ITF para torneios do World Tennis Tour (W15, M15, W35, M25, W50, W75, W100), tiradas de dois
// documentos de 2026 enviados pelo Luís a 19/11/2026:
//   «2026 World Tennis Tour Organisational Requirements» (versão 08/07/2026) — referências «§n» e página;
//   «2026 WTT Minimum Officiating Requirements» — referências «Of.».
// Isto é um resumo para ajudar a organização; manda sempre o documento da ITF.

export const ITF_CATS = ['W15', 'M15', 'W35', 'M25', 'W50', 'W75', 'W100'];
export const ITF_DOCS = [
  ['2026 World Tennis Tour Organisational Requirements', 'https://www.world.tennis/media/15499/2026-world-tennis-tour-organisational-requirements.pdf'],
  ['2026 WTT Minimum Officiating Requirements', 'https://www.world.tennis/media/15491/2026-wtt-minimum-officiating-requirements.pdf'],
];

// grupo da categoria: as regras vêm por grupos (W15/M15, W35/M25, W50, W75, W100)
const grupo = (c) => ({ W15: 15, M15: 15, W35: 35, M25: 35, W50: 50, W75: 75, W100: 100 })[c] || 0;
const feminino = (c) => String(c).startsWith('W');

// Quadros possíveis (§5, p.7): principal/qualifying
export function drawsFor(cat) {
  const g = grupo(cat);
  if (!g) return [];
  if (g === 15) return [...(feminino(cat) ? ['32/24'] : []), '32/32', '32/48', '32/64'];
  if (g === 35) return [...(feminino(cat) ? ['32/24'] : []), '32/32', '32/48', '32/64', ...(feminino(cat) ? ['48/32'] : [])];
  return ['32/32', '48/32'];
}
// A hospitalidade é opcional (+H) em W15–W50 e obrigatória em W75 e W100 (§3, p.4)
export const hospOptional = (cat) => [15, 35, 50].includes(grupo(cat));

// Campos mínimos (§19, p.15): [jogo, treino, total] por quadro, exterior/interior, simples/combinado
const CAMPOS = {
  '32/24': { out: [3, 1, 4], outC: [6, 2, 8], in: [2, 1, 3], inC: [4, 2, 6] },
  '32/32': { out: [3, 1, 4], outC: [6, 2, 8], in: [2, 1, 3], inC: [4, 2, 6] },
  '32/48': { out: [4, 1, 5], outC: [8, 2, 10], in: [3, 1, 4], inC: [6, 2, 8] },
  '32/64': { out: [5, 1, 6], outC: [10, 2, 12], in: [4, 1, 5], inC: [8, 2, 10] },
  '48/32': { out: [4, 1, 5], outC: [8, 2, 10], in: [3, 1, 4], inC: [6, 2, 8] },
};
// Bolas estimadas (§48, p.36), por quadro: W15/M15, W35/M25, W50–W75, W100
const BOLAS = { '32/24': [1170, 1471, 2088, 2088], '32/32': [1170, 1471, 2088, 2088], '48/32': [null, 1756, 2232, 2232], '32/48': [1296, 1799, null, null], '32/64': [1320, 1946, null, null] };
// Árbitros de cadeira no total, pelo número de campos de jogo (Of. §2)
const CADEIRA = { 3: 5, 4: 6, 5: 8, 6: 9 };

const usd = (n) => `$${n.toLocaleString('en-US')}`;
const por = (g, v) => v[[15, 35, 50, 75, 100].indexOf(g)];

// Segunda-feira da semana do torneio (a ITF conta os prazos a partir daí): a semana do último dia
export function mondayOf(lastDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay || '')) return null;
  const d = new Date(`${lastDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function minus(day, days) { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); }

// Lista de obrigações para um torneio. o = { cat, draw, hosp, comb, clay, indoor, novo }, monday = segunda da semana.
// Devolve secções [{ id, title, items: [{ id, text, ref, due?, rec? }] }]. rec = recomendado (não obrigatório).
export function itfList(o, lang = 'pt', monday = null, fmt = (d) => d) {
  const cat = o && o.cat;
  const g = grupo(cat);
  if (!g) return [];
  const pt = lang !== 'en';
  const L = (a, b) => (pt ? a : b);
  const draw = drawsFor(cat).includes(o.draw) ? o.draw : drawsFor(cat)[0];
  const [md, qd] = draw.split('/').map(Number);
  const alto = g >= 50; // W50, W75, W100
  const hosp = g >= 75 || (hospOptional(cat) && !!o.hosp);
  const due = (weeks, days = 0) => (monday ? fmt(minus(monday, weeks * 7 + days)) : null);
  const S = [];
  const sec = (id, title) => { const s = { id, title, items: [] }; S.push(s); return (it) => s.items.push(it); };

  // ----- Antes do torneio -----
  let add = sec('prazos', L('Antes do torneio', 'Before the tournament'));
  add({ id: 'candidatura', ref: '§4–5 p.6–7', due: due(g >= 50 ? 16 : 12),
    text: L(`Candidatura no TMS, aprovada pela Federação: ${g >= 50 ? 16 : 12} semanas antes (prazos contados a partir da segunda-feira da semana do torneio).`,
      `Application in TMS, approved by the National Association: ${g >= 50 ? 16 : 12} weeks before (deadlines count from the Monday of the tournament week).`) });
  add({ id: 'factsheet', ref: '§11 p.10', due: due(9), text: L('Fact Sheet completa no TMS (inclui bolas, hotel, transportes, telefone do Supervisor): 9 semanas antes.', 'Complete Fact Sheet in TMS (balls, hotel, transport, Supervisor phone): 9 weeks before.') });
  add({ id: 'oficiais', ref: '§35 p.28; Of.', due: due(8), text: L('Proposta de oficiais (nomes dos designados) à ITF Officiating: 8 semanas antes.', "Officials' proposal (designated officials) to ITF Officiating: 8 weeks before.") });
  if (g === 50 || g === 75) add({ id: 'fisio-proposta', ref: '§37 p.30', due: due(5), text: L('Proposta dos dois fisioterapeutas (formulário da ITF): 5 semanas antes.', 'Proposal for both Sports Physiotherapists (ITF form): 5 weeks before.') });
  if (alto) add({ id: 'garantia', ref: '§6 p.8', due: due(9), text: L('Garantia financeira, se a ITF a pedir (carta de crédito, depósito do prize money ou carta de garantia): até 9 semanas antes.', 'Financial guarantee if requested (letter of credit, prize money deposit or letter of guarantee): 9 weeks before.') });
  add({ id: 'branding', ref: alto ? '§4 p.6; §16 p.12' : '§16 p.12', due: due(3),
    text: alto ? L('Branding WTT: fundos de campo (backdrops) e formulário de patrocinadores enviados para aprovação 3 semanas antes.', 'WTT branding: court backdrops and sponsor form sent for approval 3 weeks before.')
      : L('Branding WTT: seguir os requisitos (logótipo WTT dentro e fora do campo). O §16 pede os fundos de campo para aprovação 3 semanas antes; a tabela de prazos só o exige de W50 a W100.', 'WTT branding: follow the requirements (WTT logo on and off court). §16 asks for backdrops 3 weeks before; the deadlines table only requires it for W50–W100.') });
  add({ id: 'cancelar', ref: '§8 p.9', due: due(0, 60), text: L('Não cancelar, adiar nem fazer alterações substanciais a menos de 60 dias (multa até $5,000).', 'No cancellation, postponement or substantial change less than 60 days before (fine up to $5,000).') });
  add({ id: 'prazos-jogadoras', ref: '§4 p.6', text: L('Prazos dos/as jogadores/as: inscrição em singulares quinta 14:00 GMT, 18 dias antes; desistência terça 14:00 GMT, 13 dias antes; freeze quinta 14:00 GMT, 4 dias antes; sign-in do qualifying na véspera às 18:00; sign-in de pares na véspera do quadro principal às 14:00.', 'Player deadlines: singles entry Thursday 14:00 GMT, 18 days before; withdrawal Tuesday 14:00 GMT, 13 days before; freeze Thursday 14:00 GMT, 4 days before; qualifying sign-in the day before at 18:00; doubles sign-in the day before the main draw at 14:00.') });
  add({ id: 'modulos-diretor', ref: '§34 p.27', text: L('Diretor de prova: módulos «Introduction to Safeguarding» e «ITIA Staff TIPP» (código WTT2026), de 2 em 2 anos; mostrar os certificados ao Supervisor.', 'Tournament Director: «Introduction to Safeguarding» and «ITIA Staff TIPP» (code WTT2026) modules every two years; show certificates to the Supervisor.') });
  if (o.novo) add({ id: 'site-check', ref: '§5 p.8', text: L('Recinto novo (ou sem torneio nos últimos 5 anos, ou renovado): relatório de site check da Federação com medidas dos campos, medição da luz e fotografias (campos, balneários, gabinete do Supervisor, sala dos/as jogadores/as, fisioterapia, ginásio).', 'New venue (or none in the last 5 years, or renovated): National Association site check report with court measurements, lighting readings and photos.') });
  add({ id: 'seguro', ref: '§15 p.11', text: L('Seguro de responsabilidade civil, com «ITF Ltd» e «ITF Licensing (UK) Ltd» na apólice e no certificado.', 'Liability insurance naming «ITF Ltd» and «ITF Licensing (UK) Ltd» on the policy and certificate.') });
  add({ id: 'safeguarding', ref: '§13 p.11', text: L('Safeguarding: autoridade competente no Fact Sheet e uma pessoa de contacto no recinto (nome, e-mail, telefone).', 'Safeguarding: statutory authority on the Fact Sheet and an on-site contact person (name, email, phone).') });
  add({ id: 'streaming', ref: '§12 p.10', text: g >= 35
    ? L('Live streaming obrigatório (Crionet, produção gratuita): dar acesso às instalações antes, durante e depois; questionário de dados e streaming na candidatura.', 'Live streaming required (Crionet, free production): give access to facilities; data & streaming questionnaire with the application.')
    : L('Questionário de dados e streaming na candidatura (live streaming não é obrigatório em W15/M15).', 'Data & streaming questionnaire with the application (live streaming not required at W15/M15).') });

  // ----- Dinheiro -----
  add = sec('dinheiro', L('Dinheiro', 'Money'));
  add({ id: 'prize', ref: '§3 p.4; §51 p.38', text: L(`Prize money: ${usd(por(g, [15000, 30000, 40000, 60000, 100000]))}. Pago em dinheiro, cheque no local ou transferência (transferências feitas até à terça e concluídas até à sexta seguintes); gabinete aberto todos os dias e até meia hora depois dos jogos.`, `Prize money: ${usd(por(g, [15000, 30000, 40000, 60000, 100000]))}. Cash, on-site cheque or bank transfer (processed by Tuesday, completed by Friday after); office open daily until 30 min after matches.`) });
  add({ id: 'sancao', ref: '§7 p.9', text: L(`Taxa de sanção ITF: ${usd(por(g, [1575, 3150, 4200, 6300, 10500]))} (cobrada à Federação, paga antes do torneio).`, `ITF sanction fee: ${usd(por(g, [1575, 3150, 4200, 6300, 10500]))} (invoiced to the National Association, paid before the tournament).`) });
  if (feminino(cat)) add({ id: 'phcp', ref: '§57 p.44', text: L(`PHCP: ${usd(por(g, [300, 500, 2000, 3000, 5000]))} descontados do prize money e pagos à ITF (não é um custo a mais).`, `PHCP: ${usd(por(g, [300, 500, 2000, 3000, 5000]))} deducted from prize money and paid to the ITF (not an extra cost).`) });
  add({ id: 'inscricao', ref: '§46 p.35', text: L('Taxas de inscrição, no máximo por jogador/a: qualifying ou quadro principal (com ou sem pares) US$40 ou €36; só pares US$20 ou €18. Dar recibo.', 'Entry fees, maximum per player: qualifying or main draw (with or without doubles) US$40 or €36; doubles only US$20 or €18. Give a receipt.') });
  add({ id: 'honorarios', ref: '§35 p.28–29', text: L(`Honorários mínimos por semana: Supervisor ${usd(g === 15 ? 1500 : g === 35 ? 2000 : 2500)}, árbitro de cadeira internacional ${usd(g === 15 ? 750 : g === 35 ? 1500 : 1600)}, White Badge $750. Mais viagem, quarto individual no hotel oficial e refeições. Pagos no último dia (ou por transferência até à terça seguinte).`, `Minimum weekly fees: Supervisor ${usd(g === 15 ? 1500 : g === 35 ? 2000 : 2500)}, International chair umpire ${usd(g === 15 ? 750 : g === 35 ? 1500 : 1600)}, White Badge $750. Plus travel, single room at the official hotel and meals. Paid on the last day (or by transfer by the following Tuesday).`) });

  // ----- Campos -----
  add = sec('campos', L('Campos', 'Courts'));
  const k = (o.indoor ? 'in' : 'out') + (o.comb ? 'C' : '');
  const [cj, ct, tot] = CAMPOS[draw][k];
  add({ id: 'campos-min', ref: '§19 p.15', text: L(`Campos mínimos (quadro ${md}/${qd}, ${o.indoor ? 'interior' : 'exterior'}${o.comb ? ', combinado' : ''}): ${cj} de jogo e ${ct} de treino, ${tot} no total.`, `Minimum courts (draw ${md}/${qd}, ${o.indoor ? 'indoor' : 'outdoor'}${o.comb ? ', combined' : ''}): ${cj} match and ${ct} practice, ${tot} in total.`) });
  add({ id: 'treino', ref: '§20 p.16–17', text: L(`Treino: pelo menos ${o.comb ? 2 : 1} campo${o.comb ? 's' : ''} de treino durante 9 horas por dia, grátis desde o dia de início (pelo menos 1 dia antes do qualifying) até o/a jogador/a ser eliminado/a; mesma superfície e velocidade dos campos de jogo; o mesmo acesso para quem está ou não no hotel oficial. Torneios de várias semanas: a partir de terça, ${o.comb ? 4 : 2} campos.`, `Practice: at least ${o.comb ? 2 : 1} practice court${o.comb ? 's' : ''} for 9 hours a day, free from the start day (at least 1 day before qualifying) until elimination; same surface and pace as match courts; equal access for hotel residents and non-residents. Multiple-week events: from Tuesday, ${o.comb ? 4 : 2} courts.`) });
  add({ id: 'treino-gestao', ref: '§20 p.17', text: L('Uma pessoa da organização gere as marcações de treino com o Supervisor e está no recinto durante as horas de treino (módulo Campos de treino). Prioridade: aquecimentos do 1.º jogo; quem joga nesse dia; 5 primeiras alternates e 3 lucky losers; quem joga no dia seguinte; restantes; eliminadas.', 'A staff member runs practice bookings with the Supervisor and is on site during practice hours (Practice courts module). Priority: first-match warm-ups; players on that day; top 5 alternates and 3 lucky losers; next-day players; others; eliminated players.') });
  add({ id: 'treino-eliminadas', ref: '§20 p.16', text: L('Eliminadas (torneio de uma semana): treino opcional; se se cobrar, igual para todas e no máximo $15 por campo e por hora, com recibo.', 'Eliminated players (single week): practice optional; any fee the same for all and at most $15 per court per hour, with receipt.') });
  add({ id: 'superficie', ref: '§17 p.13; §21 p.17–18', text: L(`Todos os campos (jogo e treino) com a mesma superfície, velocidade e cor; sem marcações de outros desportos nos campos de jogo.${g === 100 ? ' Relva ou terra artificial não é permitida em W100.' : ' Relva ou terra artificial é permitida.'}${alto ? ' Campos com linhas «blended» não podem ser campos de jogo.' : ''}`, `All courts (match and practice) with the same surface, pace and colour; no other sports' lines on match courts.${g === 100 ? ' Artificial grass/clay not allowed at W100.' : ' Artificial grass/clay allowed.'}${alto ? ' Courts with blended lines cannot be match courts.' : ''}`) });
  add({ id: 'luz', ref: '§24 p.20', rec: !o.indoor, text: L(`Luz artificial: mínimo de 500 lux, distribuída por igual (rácio recomendado 1,5:1).${o.indoor ? '' : ' Obrigatório se houver jogos com luz; recomenda-se medir antes.'}`, `Artificial light: at least 500 lux, evenly distributed (recommended ratio 1.5:1).${o.indoor ? '' : ' Required if matches are scheduled under lights; measuring beforehand is recommended.'}`) });
  add({ id: 'equipamento', ref: '§21 p.18–19; §31 p.24', text: L(`Em cada campo de jogo: rede, postes, fitas e singles sticks (com rede e fita suplentes), medidor, cadeira de árbitro fixa (1,82–2,44 m), cadeiras dos juízes de linha, cadeiras dos/as jogadores/as, 4 cadeiras «Coach Seats», marcador e fundo atrás da linha de fundo${cj ? ` (${cj * 4} cadeiras de treinador para ${cj} campos de jogo)` : ''}.`, `On every match court: net, posts, straps and singles sticks (spare net and strap), measuring device, fixed umpire chair (1.82–2.44 m), line umpire chairs, players' chairs, 4 «Coach Seats», scoreboard and backdrop${cj ? ` (${cj * 4} coach seats for ${cj} match courts)` : ''}.`) });
  add({ id: 'agua', ref: '§50 p.38', text: L('Água em garrafas seladas, sem limite, em todos os jogos; gelo disponível (recomendado: caixa térmica com sacos de gelo em cada campo); kit de derrames e desinfetante para os apanha-bolas.', 'Sealed bottled water, unlimited, at every match; ice available (recommended: cooler with ice bags on each court); spill kit and hand sanitiser for ball persons.') });
  add({ id: 'toalhas', ref: '§21 p.19; §50 p.38', rec: !alto, text: alto ? L('Toalhas obrigatórias: pelo menos 1 toalha lavada por jogador/a em cada jogo.', 'Towels required: at least 1 fresh towel per player per match.') : L('Toalhas para os/as jogadores/as: recomendadas.', 'Towels for players: recommended.') });
  add({ id: 'bebidas', ref: 'p.34', text: alto ? L('Bebidas desportivas, fruta e marcadores em todos os campos de jogo.', 'Sports drinks, fruit and scoreboards on all match courts.') : L('Fruta e marcadores em todos os campos de jogo (bebidas desportivas não são obrigatórias).', 'Fruit and scoreboards on all match courts (sports drinks not required).') });
  add({ id: 'manutencao', ref: '§40 p.32', text: L('Equipa de manutenção dos campos, formada, no recinto a toda a hora (terra batida varrida, regada e com linhas limpas antes de cada jogo).', 'Trained court maintenance staff on site at all times (clay swept, watered and lines cleaned before each match).') });

  // ----- Instalações -----
  add = sec('instalacoes', L('Instalações', 'Facilities'));
  add({ id: 'gabinete-sup', ref: '§25 p.20', text: L('Gabinete privado do Supervisor com secretária, Wi-Fi próprio (5–10 Mbps de upload, só palavra-passe), telefone internacional desde o freeze deadline, impressora e scanner; rádios também para o chefe de árbitros, cada árbitro de cadeira e o fisioterapeuta.', "Private Supervisor's office with desk, dedicated Wi-Fi (5–10 Mbps upload, password only), international phone line from the freeze deadline, printer and scanner; radios also for the Chief Umpire, each chair umpire and the physio.") });
  add({ id: 'wifi', ref: '§26 p.20', text: L('Wi-Fi para os/as jogadores/as (se não for possível, indicar onde há).', 'Wi-Fi for players (if not possible, indicate an alternative).') });
  add({ id: 'balneario', ref: '§27 p.21', text: L('Balneários separados para mulheres e homens, sem acesso do público nem dos treinadores, com WC, duches e lavatórios limpos várias vezes por dia, e segurança.', 'Separate locker rooms for women and men, no public or coach access, with toilets, showers and basins cleaned several times a day, and security.') });
  add({ id: 'sala-jogadoras', ref: '§28 p.21', text: L('Sala dos/as jogadores/as interior (ou tenda com paredes e aquecimento ou ventoinhas), sem público, com televisão, cadeiras confortáveis, fruta e água; quadro de avisos atualizado todos os dias (ordem de jogo, quadros, transportes, avisos).', "Indoor player lounge (or walled tent with heating or fans), no public, with TV, comfortable chairs, fruit and water; noticeboard updated daily (order of play, draws, transport, notices).") });
  add({ id: 'sala-tratamento', ref: '§29 p.22', text: L('Sala de tratamento: marquesa regulável por fisioterapeuta, bancada, 3 cadeiras, armário com chave, toalhas e lençóis, gelo e água, sabonete e toalhas de papel, desfibrilhador (DAE) e Wi-Fi.', 'Treatment room: adjustable table per physio, counter, 3 chairs, lockable cupboard, towels and sheets, ice and water, soap and paper towels, AED and Wi-Fi.') });
  add({ id: 'ginasio', ref: '§29 p.22–23', rec: g < 50, text: g === 100 ? L('Ginásio completo e grátis (no recinto, no hotel oficial ou perto a pé); se não for no recinto, também uma zona de aquecimento e recuperação no recinto.', 'Fully equipped free gym (on site, at the official hotel or within walking distance); if not on site, also an on-site warm-up and recovery area.')
    : alto ? L('Se não houver ginásio no recinto: zona de aquecimento e recuperação obrigatória (lista de material na p.23).', 'If no gym on site: warm-up and recovery area required (equipment list p.23).')
      : L('Se não houver ginásio no recinto: zona de aquecimento e recuperação recomendada (lista de material na p.23).', 'If no gym on site: warm-up and recovery area recommended (equipment list p.23).') });
  add({ id: 'antidoping', ref: '§30 p.23', text: L('Se for pedido: sala para controlo antidoping (privada, com WC, fechadura, secretária e 2 cadeiras) e apoio de staff.', 'If requested: anti-doping room (private with toilet, lock, desk and 2 chairs) and staff support.') });
  add({ id: 'comida', ref: '§32 p.24', text: L('Ponto de comida no recinto a preço razoável, sem substâncias da lista proibida da WADA; os/as jogadores/as podem trazer comida própria.', 'On-site food station at reasonable cost, free of WADA prohibited substances; players may bring their own food.') });
  add({ id: 'credenciais', ref: '§33 p.24–26', text: L(`Credenciais para jogadores/as, pelo menos 1 pessoa da equipa de apoio por jogador/a, oficiais e staff, com nome, nacionalidade, função e áreas (fotografia recomendada); identificação com fotografia na entrega; zonas só para jogadores/as. ${alto || o.novo ? 'Sistema ITF UNO obrigatório.' : 'ITF UNO recomendado (obrigatório para torneios novos); outro sistema precisa de aprovação prévia.'}`, `Credentials for players, at least 1 support team member per player, officials and staff, with name, nationality, role and areas (photo recommended); photo ID on collection; player-only areas. ${alto || o.novo ? 'ITF UNO required.' : 'ITF UNO recommended (required for new tournaments); other systems need prior approval.'}`) });

  // ----- Pessoas -----
  add = sec('pessoas', L('Pessoas', 'People'));
  add({ id: 'diretor', ref: '§34 p.27', text: L('Diretor de prova no recinto durante todo o torneio, fala inglês e não joga no torneio.', 'Tournament Director on site for the whole tournament, English-speaking, not competing.') });
  add({ id: 'supervisor', ref: 'Of. §1 e tabela', text: L(`Supervisor ITF: ${g === 100 ? 'Gold Badge' : 'Gold ou Silver Badge'}, no recinto pelo menos 4 h antes do fecho do sign-in do qualifying até ao fim da final.`, `ITF Supervisor: ${g === 100 ? 'Gold Badge' : 'Gold or Silver Badge'}, on site from at least 4 h before the qualifying sign-in deadline until the end of the final.`) });
  const cuDes = {
    15: L('2 White Badge, ou 1 White Badge e 1 Green Badge', '2 White Badge, or 1 White Badge and 1 Green Badge'),
    35: L('1 internacional (Gold, Silver ou Bronze) e 2 White Badge, ou 1 White Badge e 1 Green Badge', '1 International (Gold, Silver or Bronze) plus 2 White Badge, or 1 White and 1 Green Badge'),
    50: L('1 internacional e 3 White Badge, ou 2 White Badge e 1 Green Badge', '1 International plus 3 White Badge, or 2 White and 1 Green Badge'),
    100: L('2 internacionais e 4 White Badge', '2 International and 4 White Badge'),
  }[g === 75 ? 50 : g];
  const cuTot = CADEIRA[cj] ? L(` Para ${cj} campos de jogo, ${CADEIRA[cj]} árbitros de cadeira no total.`, ` For ${cj} match courts, ${CADEIRA[cj]} chair umpires in total.`) : '';
  add({ id: 'cadeira', ref: 'Of. §2 e tabela', text: L(`Árbitros de cadeira designados: ${cuDes}. ${alto ? `Um árbitro de cadeira em todos os jogos do qualifying e do quadro principal${g === 100 ? ' (oficiais só com certificação nacional apenas no qualifying)' : ''}.` : 'Um árbitro de cadeira na última ronda do qualifying e em todo o quadro principal; um designado ajuda o Supervisor antes da última ronda do qualifying.'}${cuTot}`, `Designated chair umpires: ${cuDes}. ${alto ? `A chair umpire for every qualifying and main draw match${g === 100 ? ' (nationally certified only in qualifying)' : ''}.` : 'A chair umpire for the last qualifying round and all main draw matches; one designated CU assists the Supervisor before the last qualifying round.'}${cuTot}`) });
  if (o.comb) add({ id: 'cadeira-combinado', ref: 'Of. p.4', text: L('Torneio combinado: os oficiais seguem a tabela própria dos torneios combinados (Minimum Officiating Requirements, p.4).', 'Combined tournament: officials follow the combined tournaments table (Minimum Officiating Requirements, p.4).') });
  const lu = g === 15 ? L('não são obrigatórios', 'none required')
    : g === 35 || g === 50 ? (o.clay ? L('não são obrigatórios em terra batida', 'none required on clay') : L('1 em cada jogo do quadro principal', '1 for every main draw match'))
      : g === 75 ? L('1 em cada jogo do qualifying e 2 em cada jogo do quadro principal', '1 for every qualifying match and 2 for every main draw match')
        : L('1 em cada jogo do qualifying, 2 em cada jogo do quadro principal e 3 nas meias-finais e final', '1 per qualifying match, 2 per main draw match and 3 for semi-finals and final');
  add({ id: 'linha', ref: 'Of. tabela', text: L(`Juízes de linha: ${lu}.`, `Line umpires: ${lu}.`) });
  add({ id: 'chefe', ref: 'Of. §4 e tabela', text: g === 100 ? L('Chefe de árbitros: 1, nacional ou White Badge.', 'Chief Umpire: 1, National or White Badge.') : g === 15 ? L('Chefe de árbitros nacional: 1, se houver juízes de linha.', 'National Chief Umpire: 1, if there are line umpires.') : L('Chefe de árbitros: 1, com certificação nacional.', 'Chief Umpire: 1, nationally certified.') });
  add({ id: 'medico', ref: '§36 p.29', text: L('Médico que fale inglês, de prevenção perto do recinto durante as horas de jogo; custos da organização.', 'English-speaking doctor on call near the venue during playing hours; paid by the organiser.') });
  add({ id: 'fisio', ref: '§37 p.29–31', text: g === 100 ? L('Fisioterapeutas: a ITF nomeia 2 (o 2.º nos primeiros 4 dias desde o início do qualifying); a organização paga quarto individual no hotel oficial, refeições e transportes (aeroporto e locais). Tratamento grátis.', 'Physios: the ITF appoints 2 (the 2nd for the first 4 days from the start of qualifying); the organiser pays single rooms, meals and transport. Free treatment.')
    : alto ? L('2 fisioterapeutas que falem inglês: o 1.º desde 1 h antes dos jogos até ao fim; o 2.º nos primeiros 4 dias desde o início do qualifying. Tratamento no recinto grátis. A ITF dá $1,500 à Federação para o 2.º (fatura da Federação). Quarto próprio para cada um. Relatório do fisioterapeuta principal até 1 semana depois.', '2 English-speaking physios: the 1st from 1 h before matches until the end; the 2nd for the first 4 days from the start of qualifying. Free on-site treatment. ITF grant $1,500 to the National Association for the 2nd. Own room each. Lead physio report within 1 week.')
      : L(`Fisioterapeuta que fale inglês no recinto desde 1 h antes dos jogos até ao fim${o.comb ? '; torneio combinado: um 2.º nos primeiros 4 dias desde o início do qualifying' : ''}. Tratamento no recinto grátis.`, `English-speaking physio on site from 1 h before matches until the end${o.comb ? '; combined: a 2nd for the first 4 days from the start of qualifying' : ''}. Free on-site treatment.`) });
  add({ id: 'fisio-modulos', ref: '§37 p.30', text: L('Fisioterapeutas: módulos «Introduction to Safeguarding», «ITF Physiotherapy Education» e «Mental Health First Aid» de 2 em 2 anos, com certificados para o Supervisor.', 'Physios: «Introduction to Safeguarding», «ITF Physiotherapy Education» and «Mental Health First Aid» modules every two years, certificates for the Supervisor.') });
  add({ id: 'massagem', ref: '§38 p.31', rec: !alto, text: alto ? L('Massagista certificado que fale inglês, do 1.º dia do qualifying de singulares até ao dia dos quartos de final, desde 2 h depois do 1.º jogo durante pelo menos 4 h; no máximo $30 por 30 min ou $50 por 60 min.', 'Certified English-speaking massage therapist from the first day of singles qualifying to quarter-finals day, from 2 h after the first match for at least 4 h; at most $30/30 min or $50/60 min.') : L('Massagista certificado que fale inglês, do 1.º dia do qualifying até aos quartos de final: recomendado.', 'Certified English-speaking massage therapist from first qualifying day to quarter-finals: recommended.') });
  add({ id: 'desk', ref: '§39 p.31–32', text: L('Tournament Desk com pessoal (com experiência e inglês) para apoiar o Supervisor e os/as jogadores/as (treinos, hotel, transportes) e telefone que aceite chamadas internacionais.', 'Tournament Desk staff (experienced, English-speaking) to support the Supervisor and players (practice, hotel, transport) and a phone accepting international calls.') });
  add({ id: 'encordoador', ref: '§41 p.32', text: L('Encordoador experiente, de preferência no recinto, da véspera do qualifying ao último dia, desde 1 h antes do 1.º jogo até ao fim; opção só mão de obra (recomendado no máximo $15 com corda do/a jogador/a).', 'Experienced stringer, preferably on site, from the day before qualifying to the last day, from 1 h before the first match until close; labour-only option (recommended max $15 with player string).') });
  add({ id: 'credenciais-staff', ref: '§42 p.32', text: L('Pelo menos uma pessoa responsável pelas credenciais, que verifica as listas da ITIA e da ITF com o Supervisor.', 'At least one credential staff member checking ITIA and ITF lists with the Supervisor.') });
  add({ id: 'apanha-bolas', ref: '§44 p.33', rec: !alto, text: alto ? L('Apanha-bolas: pelo menos 3 em todos os jogos do quadro principal (recomendado 6 nas finais), formados antes do 1.º jogo; roupa diferente dos árbitros, nem branca nem amarela.', 'Ball persons: at least 3 for all main draw matches (6 recommended for finals), trained beforehand; clothing different from officials, not white or yellow.') : L('Apanha-bolas: se possível no quadro principal, mas só se houver para todos os jogos desde o início de uma ronda; formados; roupa nem branca nem amarela.', 'Ball persons: where possible in the main draw, only if provided for all matches from the start of a round; trained; not white or yellow clothing.') });
  add({ id: 'imprensa', ref: '§45 p.33', rec: true, text: L('Assessor de imprensa: recomendado.', 'Press officer: recommended.') });

  // ----- Durante o torneio -----
  add = sec('durante', L('Durante o torneio', 'During the tournament'));
  const nb = por(g, BOLAS[draw].length === 4 ? [BOLAS[draw][0], BOLAS[draw][1], BOLAS[draw][2], BOLAS[draw][2], BOLAS[draw][3]] : []);
  add({ id: 'bolas', ref: '§48 p.36–37', text: alto
    ? L(`Bolas da lista aprovada pela ITF. 4 bolas novas por jogo, trocadas aos 7 e depois a cada 9 jogos (qualifying e quadro principal). Treino: 3 bolas novas por dia e por jogador/a, grátis, desde a véspera do quadro até ser eliminado/a.${nb ? ` Estimativa: cerca de ${nb} bolas.` : ''}`, `ITF-approved balls. 4 new balls per match, changed at 7 then every 9 games (qualifying and main draw). Practice: 3 new balls per player per day, free, from the day before the draw until elimination.${nb ? ` Estimate: about ${nb} balls.` : ''}`)
    : L(`Bolas da lista aprovada pela ITF. 4 bolas novas por jogo; no quadro principal (e nas rondas de qualifying com árbitro de cadeira) trocadas aos 9 e depois a cada 11 jogos. Treino: ${g === 35 ? '3 bolas novas por jogador/a do quadro principal antes do 1.º treino, depois 3 bolas usadas uma vez por dia (qualifying também 3 usadas por dia)' : '3 bolas usadas uma vez por dia e por jogador/a'}, grátis, até ser eliminada.${nb ? ` Estimativa: cerca de ${nb} bolas.` : ''}`, `ITF-approved balls. 4 new balls per match; in the main draw (and qualifying rounds with a chair umpire) changed at 9 then every 11 games. Practice: ${g === 35 ? '3 new balls per main draw player before first practice, then 3 once-used balls a day (qualifying: 3 once-used a day)' : '3 once-used balls per player per day'}, free, until elimination.${nb ? ` Estimate: about ${nb} balls.` : ''}`) });
  add({ id: 'livescoring', ref: '§3 p.4; §12 p.10', text: alto ? L('Live scoring e árbitro de cadeira em todos os jogos.', 'Live scoring and chair umpire in all matches.') : L('Live scoring e árbitro de cadeira na última ronda do qualifying e no quadro principal.', 'Live scoring and chair umpire in the last qualifying round and the main draw.') });
  add({ id: 'calendario', ref: '§47 p.35–36', text: L(`Plano de jogos (Match Schedule Plan) partilhado com o Supervisor. Torneio de 7 ou 8 dias; quadro principal começa à terça (segunda ou quarta só com aprovação); final de pares à sexta ou ao sábado${alto ? ' (em W50, W75 e W100 pode ser ao domingo)' : ''}.`, `Match Schedule Plan shared with the Supervisor. 7 or 8 days; main draw starts Tuesday (Monday/Wednesday with approval); doubles final Friday or Saturday${alto ? ' (W50, W75, W100 may play it on Sunday)' : ''}.`) });
  add({ id: 'material-medico', ref: '§49 p.37–38; §2 p.2', text: L('Material médico para o fisioterapeuta: luvas, kit de primeiros socorros, desfibrilhador (DAE), termómetro WBGT, gelo e sacos de gelo, água selada, toalhas, sabão e água.', 'Medical supplies for the physio: gloves, first aid kit, AED, WBGT meter, ice and ice bags, sealed water, towels, soap and water.') });
  add({ id: 'hotel', ref: '§52 p.39–40', text: L('Hotel oficial de padrão internacional com preços reduzidos para os/as jogadores/as (e alternativa mais barata, se for caro); prazo de reserva não antes do withdrawal deadline (13 dias antes); segurança: receção e segurança 24 h, quartos com cartão e trinco, procedimentos de emergência.', 'Official hotel of international standard with reduced rates (and a cheaper alternative if expensive); booking deadline not before the withdrawal deadline (13 days before); 24 h reception and security, key-card rooms with deadbolts, emergency procedures.') });
  if (hosp) {
    const ind = g >= 50;
    const noites = g === 100 ? 4 : 3;
    add({ id: 'hospitalidade', ref: '§53 p.41–42', text: L(`Hospitalidade${g >= 75 ? ' (obrigatória)' : ' (+H)'}: ${ind ? 'quarto individual' : 'quarto duplo partilhado com outro/a jogador/a'} e pequeno-almoço para todos/as os/as jogadores/as do quadro principal de singulares e de pares; singulares no mínimo ${noites} noites${ind ? '' : ' (máximo 7)'}, desde a véspera do quadro principal; pares no mínimo 2 noites desde o sign-in de pares; qualifiers, lucky losers e alternates iguais. Menores de 18 só partilham com jogadores/as juniores.${ind ? ' Gerida no ITF UNO.' : ''}`, `Hospitality${g >= 75 ? ' (required)' : ' (+H)'}: ${ind ? 'single room' : 'twin room shared with another player'} and breakfast for all main draw singles and doubles players; singles at least ${noites} nights${ind ? '' : ' (max 7)'}, from the day before the main draw; doubles at least 2 nights from doubles sign-in; qualifiers, lucky losers and alternates the same. Juniors share only with juniors.${ind ? ' Managed in ITF UNO.' : ''}`) });
  } else if (hospOptional(cat)) {
    add({ id: 'hospitalidade', ref: '§3 p.4; §53 p.41', rec: true, text: L('Hospitalidade (+H): opcional nesta categoria. Se a oferecerem, as regras do §53 passam a ser obrigatórias (marcar «com hospitalidade» no gestor).', 'Hospitality (+H): optional in this category. If offered, §53 rules apply (tick «with hospitality» in the manager).') });
  }
  add({ id: 'transporte-hotel', ref: '§54 p.43', text: L('Transporte grátis entre o hotel oficial e o recinto para jogadores/as e treinadores, do sign-in do qualifying ao último dia do quadro principal, pelo menos 2 h antes do 1.º jogo (recomendado de hora a hora durante jogos e treinos); veículos identificados; horário afixado no hotel e no recinto (módulo Shuttle). Não é obrigatório se o hotel ficar a pé (até 1 km ou 10 min, percurso seguro).', 'Free transport between the official hotel and venue for players and coaches, from qualifying sign-in to the last main draw day, at least 2 h before the first match (hourly recommended); marked vehicles; timetable posted at hotel and venue (Shuttle module). Not required within walking distance (1 km or 10 min, safe route).') });
  add({ id: 'transporte-aeroporto', ref: '§3 p.4; §54 p.43', rec: g < 50, text: g >= 75 ? L('Transporte do aeroporto (ou estação aprovada) para o hotel oficial e recinto: obrigatório, grátis ou a preço reduzido, gerido no ITF UNO. Também para o Supervisor (e fisioterapeutas em W100).', 'Airport (or approved station) transport to the official hotel and venue: required, free or at reduced cost, managed in ITF UNO. Also for the Supervisor (and physios at W100).')
    : g === 50 ? L('Transporte do aeroporto para o hotel oficial e recinto: obrigatório, grátis ou a preço reduzido (pode pedir-se uma contribuição). Também para o Supervisor.', 'Airport transport to the official hotel and venue: required, free or at reduced cost (a contribution may be requested). Also for the Supervisor.')
      : L('Transporte do aeroporto ou estação: fazer o possível; se não houver, indicações e preços aproximados no Fact Sheet. Para o Supervisor é obrigatório.', 'Airport/station transport: best efforts; otherwise directions and approximate costs in the Fact Sheet. Required for the Supervisor.') });
  add({ id: 'lavandaria', ref: '§55 p.44', rec: true, text: L('Lavandaria a preço reduzido (hotel ou perto): recomendado.', 'Reduced-price laundry (hotel or nearby): recommended.') });
  return S;
}
