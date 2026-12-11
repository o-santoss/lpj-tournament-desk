// Circuito Social de Níveis (pedido do Luís a 8/12/2026): pontos de cada etapa e classificação geral, para o site
// lpjsports.pt. Só entram os torneios sociais que o gestor marcou como etapa do circuito e, dentro deles, os quadros
// a que o diretor deu um nível (N1, N2, N3). Os quadros sem nível (Quadro B, pares…) não dão pontos.
//
// Tabela de pontos: a do Circuito Social de Ténis por Níveis da ATMAD (o Luís pediu só os pontos, não o regulamento).
// Regras desta app (escritas aqui para o Luís poder mudar):
//   - fica com os pontos da ronda em que perdeu (e o/a vencedor/a com os de vencedor);
//   - quem perde o primeiro jogo que joga (depois de byes ou W.O.) fica com os pontos da 1.ª ronda do quadro;
//   - quem perde o primeiro jogo por falta de comparência (W.O.) fica sem pontos;
//   - quem ainda está em prova tem os pontos que já garantiu (marcados «em prova»);
//   - quadros de grupos com nível: pontos de 16 avos de final a quem jogou;
//   - um/a jogador/a com dois quadros do mesmo nível na mesma etapa fica com o melhor.
// Classificação geral: soma das etapas (o Masters fica à parte). Vão ao Masters os 8 primeiros de cada nível com pelo
// menos 2 etapas (decisão do Luís para 2027).

export const LEVELS = ['N1', 'N2', 'N3'];
export const STAGES = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'M'];
export const ROUNDS = ['W', 'F', 'SF', 'QF', 'R16', 'R32'];
export const POINTS = {
  N1: { W: 3000, F: 2000, SF: 1500, QF: 1200, R16: 600, R32: 300 },
  N2: { W: 1200, F: 800, SF: 600, QF: 480, R16: 320, R32: 160 },
  N3: { W: 480, F: 320, SF: 240, QF: 160, R16: 120, R32: 80 },
};
export const MASTERS_TOP = 8;
export const MASTERS_MIN_STAGES = 2;

const done = (m) => ['score', 'wo', 'ret'].includes(m.outcome);
const played = (m) => m.outcome === 'score' || m.outcome === 'ret';
// ronda → código da tabela, pelo número de jogadores/as que ainda estão nessa ronda
export function roundCode(size, round) {
  const left = size / 2 ** (round - 1);
  return left <= 2 ? 'F' : left === 4 ? 'SF' : left === 8 ? 'QF' : left === 16 ? 'R16' : 'R32';
}

// Eliminatória: { entryId: { code, live } } — code '0' é falta de comparência no primeiro jogo
export function koResults(size, matches) {
  const R = Math.max(1, Math.round(Math.log2(size || 2)));
  const first = roundCode(size, 1);
  const by = new Map();
  for (const m of matches) for (const e of [m.e1, m.e2]) if (e) { if (!by.has(e)) by.set(e, []); by.get(e).push(m); }
  const out = new Map();
  for (const [e, ms] of by) {
    ms.sort((a, b) => a.round - b.round);
    const last = ms[ms.length - 1];
    const wins = ms.filter((m) => m.winner === e && played(m)).length;
    const lost = ms.find((m) => done(m) && m.winner && m.winner !== e);
    if (last.round === R && last.winner === e && done(last)) out.set(e, { code: 'W', live: false });
    else if (lost) {
      if (lost.outcome === 'wo' && !wins && !ms.some((m) => m.winner === e && m.outcome === 'wo')) out.set(e, { code: '0', live: false });
      else out.set(e, { code: wins ? roundCode(size, lost.round) : first, live: false });
    } else out.set(e, { code: wins ? roundCode(size, last.round) : first, live: true });
  }
  return out;
}

// Grupos: quem jogou fica com os pontos de 16 avos de final
export function rrResults(entries, matches) {
  const out = new Map();
  for (const e of entries) {
    const ms = matches.filter((m) => m.e1 === e || m.e2 === e);
    const any = ms.some((m) => played(m) || (m.outcome === 'wo' && m.winner === e));
    const noShow = ms.some((m) => m.outcome === 'wo' && m.winner && m.winner !== e) && !any;
    out.set(e, noShow ? { code: '0', live: false } : { code: 'R32', live: !ms.length || ms.some((m) => !done(m)) });
  }
  return out;
}

export const pointsOf = (level, code) => (code === '0' ? 0 : (POINTS[level] || {})[code] || 0);
export const keyOf = (name) => String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Uma etapa: os quadros com nível já sorteados e na página pública → pontos de cada jogador/a
// draws: [{ id, name, level, kind, size, entries: [{ id, p1: {name, club}, p2 }], matches }]
export function stagePoints(draws) {
  const best = new Map(); // `${level}|${key}` → linha
  for (const d of draws) {
    if (!LEVELS.includes(d.level)) continue;
    const res = d.kind === 'rr' ? rrResults(d.entries.map((e) => e.id), d.matches) : koResults(d.size, d.matches);
    for (const e of d.entries) {
      const r = res.get(e.id) || { code: d.kind === 'rr' ? 'R32' : roundCode(d.size, 1), live: true };
      for (const p of [e.p1, e.p2].filter(Boolean)) {
        const k = `${d.level}|${keyOf(p.name)}`;
        const row = { level: d.level, key: keyOf(p.name), name: p.name, club: p.club || '', code: r.code, live: r.live, points: pointsOf(d.level, r.code), draw: d.name };
        const cur = best.get(k);
        if (!cur || row.points > cur.points) best.set(k, row);
      }
    }
  }
  return [...best.values()];
}

// Época inteira: stages = [{ stage, slug, name, venue, days, players: stagePoints(...) }]
export function aggregate(season, stages) {
  const order = (s) => STAGES.indexOf(s.stage);
  const list = [...stages].sort((a, b) => order(a) - order(b) || (a.days[0] || '').localeCompare(b.days[0] || ''));
  const byStage = {};
  const geral = Object.fromEntries(LEVELS.map((l) => [l, new Map()]));
  const athletes = new Map();
  for (const s of list) {
    byStage[s.stage] = Object.fromEntries(LEVELS.map((l) => [l, []]));
    for (const p of s.players) {
      byStage[s.stage][p.level].push({ name: p.name, club: p.club, points: p.points, result: p.code, live: p.live });
      const a = athletes.get(p.key) || { name: p.name, club: '', levels: new Set(), stages: new Set() };
      if (p.club) a.club = p.club;
      a.levels.add(p.level);
      a.stages.add(s.stage);
      athletes.set(p.key, a);
      if (s.stage === 'M') continue; // o Masters não soma para a geral
      const g = geral[p.level].get(p.key) || { name: p.name, club: '', total: 0, stages: {}, n: 0, best: 0, live: false };
      if (p.club) g.club = p.club;
      if (!(s.stage in g.stages)) g.n += 1;
      g.stages[s.stage] = Math.max(g.stages[s.stage] || 0, p.points);
      g.total = Object.values(g.stages).reduce((x, y) => x + y, 0);
      g.best = Math.max(g.best, p.points);
      g.live = g.live || p.live;
      geral[p.level].set(p.key, g);
    }
    for (const l of LEVELS) byStage[s.stage][l].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'pt'));
  }
  const ranking = {};
  for (const l of LEVELS) {
    const rows = [...geral[l].values()].sort((a, b) => b.total - a.total || b.n - a.n || b.best - a.best || a.name.localeCompare(b.name, 'pt'));
    let k = 0;
    ranking[l] = rows.map((r, i) => {
      const masters = r.n >= MASTERS_MIN_STAGES && k < MASTERS_TOP;
      if (masters) k += 1;
      return { pos: i + 1, name: r.name, club: r.club, total: r.total, stages: r.stages, n: r.n, masters, live: r.live };
    });
  }
  return {
    season,
    points: POINTS, mastersTop: MASTERS_TOP, mastersMin: MASTERS_MIN_STAGES,
    stages: list.map((s) => ({ stage: s.stage, slug: s.slug, name: s.name, venue: s.venue, from: s.days[0] || null, to: s.days[s.days.length - 1] || null, draws: s.draws || [] })),
    byStage,
    ranking,
    athletes: [...athletes.values()].map((a) => ({ name: a.name, club: a.club, levels: LEVELS.filter((l) => a.levels.has(l)), stages: STAGES.filter((x) => a.stages.has(x)) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt')),
  };
}
