// Competição dos torneios sociais (server/comp.js): quadros, sorteio, ordem de jogos e resultados.
//   CompStaff      — separador «Competição» do diretor e página da arbitragem (juiz-árbitro e árbitros)
//   RefereeApp     — /t/<endereço>/arbitragem: entra com o código de arbitragem
//   CompPublicApp  — /t/<endereço>/prova: Quadros, Ordem de jogos, Jogadores/as e Informação, sem código
//   PlayerComp     — separador «Jogos» do/a jogador/a: os seus jogos e a inscrição de pares
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { makeApi } from './api.js';
import { hhmm, dayLabel, courtLabel } from './i18n.js';
import { Header, Hero, Footer, DayChips, Sheet, Notice, useToast, LoginCard, useWide } from './ui.jsx';
import { COURTS, tc, href, isOn } from './torneio.js';
import { printDraw, printOop, printResults } from './comp-print.js';

export const compOn = () => tc.kind === 'social' && !!tc.modules?.comp;

const letter = (g) => String.fromCharCode(65 + g);
export const ename = (e) => (e ? (e.p2 ? `${e.p1.name} / ${e.p2.name}` : e.p1.name) : '');
export const eclub = (e) => (e ? [...new Set([e.p1.club, e.p2 && e.p2.club].filter(Boolean))].join(' / ') : '');
const today = () => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tc.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); } };
const firstDay = (days) => days.find((d) => d >= today()) || days[0] || null;
const played = (m) => ['score', 'wo', 'ret'].includes(m.outcome);
export const scoreOf = (t, m) => (m.outcome === 'wo' ? 'W.O.' : m.outcome === 'ret' ? `${m.score} ${t('comp_ret')}`.trim() : m.score || '');

function roundName(t, d, round) {
  if (d.kind === 'rr') return t('comp_jornada', { n: round });
  const left = d.size / 2 ** (round - 1);
  return left === 2 ? t('comp_r_final') : left === 4 ? t('comp_r_sf') : left === 8 ? t('comp_r_qf') : left === 16 ? t('comp_r_16') : t('comp_r_n', { n: left });
}
// Número do jogo na ronda (pedido do Luís a 8/12/2026): as linhas 1 e 2 do quadro dão os oitavos de final 1, as linhas
// 3 e 4 os oitavos de final 2, e assim por diante. Curto: OF1, QF2, MF1, F.
export function roundMatch(t, d, m) {
  if (d.kind === 'rr') return `${t('comp_group', { g: letter(m.grp) })} · ${roundName(t, d, m.round)}`;
  const left = d.size / 2 ** (m.round - 1);
  const n = m.idx + 1;
  return left === 2 ? t('comp_r_final') : left === 4 ? t('comp_rm_sf', { n }) : left === 8 ? t('comp_rm_qf', { n }) : left === 16 ? t('comp_rm_16', { n }) : t('comp_rm_n', { size: left, n });
}
export function shortNo(t, d, round, idx) {
  const left = d.size / 2 ** (round - 1);
  if (left === 2) return t('comp_rs_final');
  const k = left === 4 ? 'comp_rs_sf' : left === 8 ? 'comp_rs_qf' : left === 16 ? 'comp_rs_16' : 'comp_rs_n';
  return `${t(k, { size: left })}${idx + 1}`;
}
export function matchLabel(t, d, m) {
  return `${d.name} · ${roundMatch(t, d, m)}`;
}
const emapOf = (d) => new Map(d.entries.map((e) => [e.id, e]));
// lado ainda por saber numa eliminatória: «Venc. OF3» (o vencedor do jogo de onde vem)
export const sideName = (t, d, m, side, emap) => {
  const id = side === 1 ? m.e1 : m.e2;
  if (id) return ename(emap.get(id));
  if (m.outcome === 'bye') return t('comp_bye');
  if (d.kind === 'ko' && m.round > 1) return t('comp_winner_of', { m: shortNo(t, d, m.round - 1, m.idx * 2 + side - 1) });
  return t('comp_tbd');
};
// Cor e código de cada quadro (pedido do Luís a 8/12/2026): na ordem de jogos percebe-se logo de que nível/quadro é
// cada jogo. A cor vem do número do quadro (é a mesma na organização, na página pública e no PDF); o código vem do nome
// («Sub-14 Masculinos» → S14M, «Nível 1» → N1).
const PAL = ['#e2ad80', '#5aa9e6', '#7bd389', '#f283b6', '#c3a6ff', '#f5d547', '#5fd4c8', '#ff8a5b', '#a0c4ff', '#e07a7a'];
export const drawColor = (d) => PAL[(Math.max(1, Number(d && d.id) || 1) - 1) % PAL.length];
export function drawCode(d) {
  const words = String((d && d.name) || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[\s·\-–/.,]+/).filter(Boolean);
  const c = words.map((w) => (/\d/.test(w) ? `${/^[a-z]/i.test(w) ? w[0] : ''}${w.replace(/\D/g, '')}` : w[0])).join('').toUpperCase();
  return c.slice(0, 6) || '?';
}
const durText = (min) => { const h = Math.floor(min / 60); const r = min % 60; return h ? (r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`) : `${r} min`; };
const toMin = (v) => { const [h, mi] = String(v || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (mi || 0) : null; };
function whenText(t, lang, m) {
  if (!m.day) return '';
  return `${dayLabel(m.day, lang).full} · ${hhmm(m.start)} · ${courtLabel(t, m.court)}`;
}

// ---------------------------------------------------------------- vistas (públicas e da organização)

function Side({ t, d, m, side, emap }) {
  const id = side === 1 ? m.e1 : m.e2;
  const e = id ? emap.get(id) : null;
  const won = m.winner && m.winner === id;
  return (
    <div className={`cb__s${won ? ' cb__s--w' : ''}${!e ? ' cb__s--x' : ''}`}>
      {e && e.seed ? <b className="cb__seed">{e.seed}</b> : null}
      <span className="cb__n">{sideName(t, d, m, side, emap)}</span>
      {e && eclub(e) ? <small className="cb__club">{eclub(e)}</small> : null}
    </div>
  );
}

function MatchBox({ t, lang, d, m, emap, onClick }) {
  const sc = scoreOf(t, m);
  const Tag = onClick && m.outcome !== 'bye' ? 'button' : 'div';
  return (
    <Tag type={Tag === 'button' ? 'button' : undefined} className={`cb__m${m.outcome === 'bye' ? ' cb__m--bye' : ''}${played(m) ? ' cb__m--done' : ''}`} onClick={Tag === 'button' ? onClick : undefined}>
      {m.outcome !== 'bye' && d.kind === 'ko' ? <span className="cb__no" title={roundMatch(t, d, m)}>{shortNo(t, d, m.round, m.idx)}</span> : null}
      <Side t={t} d={d} m={m} side={1} emap={emap} />
      <Side t={t} d={d} m={m} side={2} emap={emap} />
      {sc ? <span className="cb__sc">{sc}</span> : m.day ? <span className="cb__when">{dayLabel(m.day, lang).wd} {dayLabel(m.day, lang).d} · {hhmm(m.start)} · {t('comp_c', { n: m.court })}</span> : null}
    </Tag>
  );
}

// Quadro de eliminatória: uma coluna por ronda (as caixas de cada ronda ficam a meio das duas de onde vêm)
export function Bracket({ t, lang, d, onMatch }) {
  useWide();
  const emap = useMemo(() => emapOf(d), [d]);
  const R = Math.max(1, Math.round(Math.log2(d.size || 2)));
  const rounds = Array.from({ length: R }, (_, i) => d.matches.filter((m) => m.round === i + 1).sort((a, b) => a.idx - b.idx));
  const fin = rounds[R - 1] && rounds[R - 1][0];
  const champ = fin && fin.winner ? emap.get(fin.winner) : null;
  return (
    <div className="cb">
      <div className="cb__cols" style={{ '--h': `${Math.max(1, (d.size || 2) / 2) * 84}px` }}>
        {rounds.map((ms, i) => (
          <div key={i} className="cb__col">
            <div className="cb__rt">{roundName(t, d, i + 1)}</div>
            <div className="cb__ms">{ms.map((m) => <MatchBox key={m.id} t={t} lang={lang} d={d} m={m} emap={emap} onClick={onMatch ? () => onMatch(m) : null} />)}</div>
          </div>
        ))}
        <div className="cb__col cb__col--champ">
          <div className="cb__rt">{t('comp_champion')}</div>
          <div className="cb__ms"><div className={`cb__champ${champ ? ' on' : ''}`}>{champ ? ename(champ) : '—'}</div></div>
        </div>
      </div>
    </div>
  );
}

// Grupos: classificação e jogos de cada grupo
export function Groups({ t, lang, d, onMatch }) {
  const emap = useMemo(() => emapOf(d), [d]);
  const groups = (d.layout && d.layout.groups) || [];
  return (
    <div className="cg">
      {groups.map((ids, g) => {
        const tab = (d.standings && d.standings[g]) || ids.map((id) => ({ entry: id, played: 0, won: 0, lost: 0, setsW: 0, setsL: 0, gamesW: 0, gamesL: 0 }));
        const ms = d.matches.filter((m) => m.grp === g).sort((a, b) => a.round - b.round || a.idx - b.idx);
        return (
          <section key={g} className="card cg__g">
            <h3 className="h3">{t('comp_group', { g: letter(g) })}</h3>
            <table className="cg__t">
              <thead><tr><th>#</th><th className="cg__nm" /><th>{t('comp_st_p')}</th><th>{t('comp_st_w')}</th><th>{t('comp_st_l')}</th><th>{t('comp_st_sets')}</th><th>{t('comp_st_games')}</th></tr></thead>
              <tbody>
                {tab.map((r, i) => {
                  const e = emap.get(r.entry);
                  return (
                    <tr key={r.entry}>
                      <td>{i + 1}</td>
                      <td className="cg__nm">{e && e.seed ? <b className="cb__seed">{e.seed}</b> : null}{ename(e)}{e && eclub(e) ? <small className="cb__club">{eclub(e)}</small> : null}</td>
                      <td>{r.played}</td><td>{r.won}</td><td>{r.lost}</td><td>{r.setsW}-{r.setsL}</td><td>{r.gamesW}-{r.gamesL}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="cg__ms">
              {ms.map((m) => (
                <MatchRow key={m.id} t={t} lang={lang} d={d} m={m} emap={emap} sub={roundName(t, d, m.round)} onClick={onMatch ? () => onMatch(m) : null} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function MatchRow({ t, lang, d, m, emap, sub, onClick, showDraw }) {
  const Tag = onClick ? 'button' : 'div';
  const w1 = m.winner && m.winner === m.e1;
  const w2 = m.winner && m.winner === m.e2;
  return (
    <Tag type={onClick ? 'button' : undefined} className={`cm-row${played(m) ? ' cm-row--done' : ''}`} onClick={onClick || undefined}>
      <span className="cm-row__sub">{showDraw ? matchLabel(t, d, m) : sub}{m.day ? ` · ${whenText(t, lang, m)}` : ''}</span>
      <span className="cm-row__vs">
        <span className={w1 ? 'w' : ''}>{sideName(t, d, m, 1, emap)}</span>
        <em>{t('comp_vs')}</em>
        <span className={w2 ? 'w' : ''}>{sideName(t, d, m, 2, emap)}</span>
      </span>
      {played(m) ? <b className="cm-row__sc">{scoreOf(t, m)}</b> : null}
    </Tag>
  );
}

export function DrawView({ t, lang, d, onMatch, showFormat }) {
  return (
    <>
      {showFormat && d.format ? <p className="muted small">{d.format}</p> : null}
      {d.kind === 'rr' ? <Groups t={t} lang={lang} d={d} onMatch={onMatch} /> : <Bracket t={t} lang={lang} d={d} onMatch={onMatch} />}
    </>
  );
}

// A mesma pessoa em dois jogos ao mesmo tempo, no mesmo dia: os dois jogos ficam marcados com ⚠ (nome da pessoa)
function clashesOf(ms, drawsById) {
  const out = new Map();
  const ppl = (m) => {
    const d = drawsById.get(m.draw);
    if (!d) return [];
    const em = emapOf(d);
    return [m.e1, m.e2].filter(Boolean).flatMap((id) => { const e = em.get(id); return e ? [e.p1, e.p2].filter(Boolean) : []; });
  };
  for (let i = 0; i < ms.length; i++) {
    for (let k = i + 1; k < ms.length; k++) {
      const a = ms[i]; const b = ms[k];
      if (a.start >= b.start + b.dur || b.start >= a.start + a.dur) continue;
      const ids = new Set(ppl(a).map((p) => p.id));
      const hit = ppl(b).find((p) => ids.has(p.id));
      if (hit) { out.set(a.id, { name: hit.name }); out.set(b.id, { name: hit.name }); }
    }
  }
  // eliminatória: um jogo só pode começar depois de acabarem os jogos de onde vêm os seus jogadores/as
  const endOf = (m) => m.start + m.dur;
  for (const x of ms) {
    const d = drawsById.get(x.draw);
    if (!d || d.kind !== 'ko' || played(x)) continue;
    const at = new Map(d.matches.map((y) => [`${y.round}-${y.idx}`, y]));
    for (const stack = [[x.round, x.idx]]; stack.length;) {
      const [r, i] = stack.pop();
      if (r <= 1) continue;
      for (const j of [i * 2, i * 2 + 1]) {
        const f = at.get(`${r - 1}-${j}`);
        if (!f) continue;
        stack.push([r - 1, j]);
        if (f.day && f.outcome !== 'bye' && !played(f) && !(f.day < x.day || (f.day === x.day && f.start + (f.dur || 90) <= x.start))) {
          out.set(x.id, { order: shortNo0(d, f) });
          out.set(f.id, out.get(f.id) || { order: shortNo0(d, x), first: true });
        }
      }
    }
  }
  return out;
}
const shortNo0 = (d, m) => { const left = d.size / 2 ** (m.round - 1); return left === 2 ? 'F' : `${left === 4 ? 'MF' : left === 8 ? 'QF' : left === 16 ? 'OF' : `R${left}-`}${m.idx + 1}`; };

// Ordem de jogos de um dia para ler (página pública e jogadores/as): uma coluna por campo, os jogos pela hora de início
export function OopList({ t, lang, matches, drawsById, onMatch }) {
  useWide();
  const by = COURTS.map((c) => [c, matches.filter((m) => m.court === c && drawsById.get(m.draw)).sort((a, b) => a.start - b.start)]).filter(([, ms]) => ms.length);
  if (!by.length) return <p className="card muted">{t('comp_p_no_oop')}</p>;
  return (
    <div className="ol">
      {by.map(([c, ms]) => (
        <section key={c} className="card ol__c">
          <h3 className="h3">{courtLabel(t, c)}</h3>
          <ol className="ol__ms">
            {ms.map((m) => {
              const d = drawsById.get(m.draw);
              const emap = emapOf(d);
              const Tag = onMatch ? 'button' : 'div';
              return (
                <li key={m.id}>
                  <Tag type={onMatch ? 'button' : undefined} className={`ol__m${played(m) ? ' ol__m--done' : ''}`} style={{ '--dc': drawColor(d) }} onClick={onMatch ? () => onMatch(m) : undefined}>
                    <b className="ol__h">{hhmm(m.start)}</b>
                    <small className="ol__d"><b className="cs-dc">{drawCode(d)}</b> {matchLabel(t, d, m)}</small>
                    <span className={m.winner && m.winner === m.e1 ? 'w' : ''}>{sideName(t, d, m, 1, emap)}</span>
                    <em>{t('comp_vs')}</em>
                    <span className={m.winner && m.winner === m.e2 ? 'w' : ''}>{sideName(t, d, m, 2, emap)}</span>
                    {played(m) ? <b className="ol__sc">{scoreOf(t, m)}</b> : null}
                  </Tag>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

// Calendário da organização: uma coluna por campo, linhas de 15 em 15 minutos. Cada jogo ocupa a sua duração.
const STEP = 15;
function OopBoard({ t, from, to, matches, drawsById, edit, only }) {
  const rows = Math.max(4, Math.ceil((to - from) / STEP));
  const clash = useMemo(() => clashesOf(matches, drawsById), [matches, drawsById]);
  const cells = [];
  for (let r = 0; r < rows; r++) {
    const st = from + r * STEP;
    const hour = st % 60 === 0;
    cells.push(<div key={`t${r}`} className={`og__t${hour ? ' og__t--h' : ''}`} style={{ gridRow: r + 2 }}>{st % 30 === 0 ? hhmm(st) : ''}</div>);
    COURTS.forEach((c, ci) => cells.push(
      <div
        key={`${c}-${r}`} className={`og__c${hour ? ' og__c--h' : ''}${edit.sel ? ' og__c--can' : ''}`} style={{ gridRow: r + 2, gridColumn: ci + 2 }}
        data-oc={JSON.stringify({ court: c, start: st })} data-ot={`${courtLabel(t, c)} · ${hhmm(st)}`}
        onClick={() => edit.tap({ court: c, start: st })}
      />,
    ));
  }
  return (
    <div className="og-wrap">
      <div className="og" style={{ '--cols': COURTS.length, '--rows': rows }}>
        <div className="og__corner" />
        {COURTS.map((c, ci) => (edit.sel ? (
          <button key={c} type="button" className="og__h og__h--add" style={{ gridColumn: ci + 2 }} onClick={() => edit.append(c)} title={t('comp_append', { court: courtLabel(t, c) })}>{courtLabel(t, c)} <span aria-hidden="true">＋</span></button>
        ) : <div key={c} className="og__h" style={{ gridColumn: ci + 2 }}>{courtLabel(t, c)}</div>))}
        {cells}
        {matches.map((m) => {
          const ci = COURTS.indexOf(m.court);
          const d = drawsById.get(m.draw);
          if (ci < 0 || !d) return null;
          const emap = emapOf(d);
          const r0 = Math.max(0, Math.floor((m.start - from) / STEP));
          const span = Math.max(1, Math.round(m.dur / STEP));
          const c = clash.get(m.id);
          const w = c ? (c.name ? t('comp_clash', { name: c.name }) : c.first ? t('comp_order_first', { b: c.order }) : t('comp_order_need', { b: c.order })) : '';
          const n1 = sideName(t, d, m, 1, emap); const n2 = sideName(t, d, m, 2, emap);
          return (
            <div
              key={m.id} role="button" tabIndex={0}
              className={`og__m og__m--drag${m.dur < 60 ? ' og__m--s' : ''}${played(m) ? ' og__m--done' : ''}${edit.sel === m.id ? ' og__m--sel' : ''}${w ? ' og__m--warn' : ''}${only && m.draw !== only ? ' og__m--dim' : ''}`}
              style={{ gridColumn: ci + 2, gridRow: `${r0 + 2} / span ${span}`, '--dc': drawColor(d) }}
              data-oc={JSON.stringify({ court: m.court, start: m.start })} data-ot={`${courtLabel(t, m.court)} · ${hhmm(m.start)} · ${t('comp_before', { what: shortNo(t, d, m.round, m.idx) })}`}
              title={`${matchLabel(t, d, m)} · ${hhmm(m.start)}–${hhmm(m.start + m.dur)}${w ? ` · ${w}` : ''}`}
              onPointerDown={(e) => edit.drag(e, m, `${n1} – ${n2}`)}
              onClick={() => edit.open(m)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit.open(m); } }}
            >
              <button
                type="button" className="og__x" aria-label={t('comp_unschedule')} title={t('comp_unschedule')}
                onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); edit.clear(m); }}
              >×</button>
              <span className="og__top"><b>{hhmm(m.start)}</b><span className="og__dc">{drawCode(d)}</span><span className="og__no">{d.kind === 'ko' ? shortNo(t, d, m.round, m.idx) : t('comp_rs_rr', { g: letter(m.grp), n: m.round })}</span><small>{d.name}</small>{w ? <i className="og__warn" aria-label={w}>⚠</i> : null}</span>
              <span className={`og__n${m.winner && m.winner === m.e1 ? ' w' : ''}`}>{n1}</span>
              <span className={`og__n${m.winner && m.winner === m.e2 ? ' w' : ''}`}>{n2}</span>
              {played(m) ? <b className="og__sc">{scoreOf(t, m)}</b> : null}
              {w ? <small className="og__wt">⚠ {w}</small> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function InfoView({ t, info }) {
  const F = ['dates', 'venue', 'surface', 'ja', 'director', 'balls', 'deadline', 'price', 'contact'];
  const has = F.some((k) => info && info[k]) || (info && info.rules);
  if (!has) return <p className="card muted">{t('comp_p_no_info')}</p>;
  return (
    <section className="card ci">
      <dl className="ci__dl">
        {F.filter((k) => info[k]).map((k) => <div key={k}><dt>{t(`comp_i_${k}`)}</dt><dd>{info[k]}</dd></div>)}
      </dl>
      {info.rules ? <div className="ci__rules">{info.rules.split('\n').map((l, i) => (l.trim() ? <p key={i}>{l}</p> : <br key={i} />))}</div> : null}
    </section>
  );
}

function PlayersList({ t, players }) {
  const [q, setQ] = useState('');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const list = players.filter((p) => !q || norm(`${p.name} ${p.club}`).includes(norm(q)));
  if (!players.length) return <p className="card muted">{t('comp_p_no_players')}</p>;
  return (
    <section className="card">
      <input className="search" type="search" placeholder={t('comp_search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="cp-list">
        {list.map((p, i) => (
          <li key={i}><b>{p.name}</b>{p.club ? <span className="muted"> · {p.club}</span> : null}<small className="muted">{p.draws.join(' · ')}</small></li>
        ))}
      </ul>
      <p className="muted small">{t('comp_people_n', { n: players.length })}</p>
    </section>
  );
}

function DrawPicker({ draws, value, onChange }) {
  if (draws.length < 2) return null;
  return (
    <div className="cpick" role="tablist">
      {draws.map((d) => <button key={d.id} type="button" role="tab" aria-selected={value === d.id} className={value === d.id ? 'on' : ''} style={{ '--dc': drawColor(d) }} onClick={() => onChange(d.id)}><i className="cpick__dot" aria-hidden="true" />{d.name}</button>)}
    </div>
  );
}

// ---------------------------------------------------------------- página pública (/prova)

// ?embed=1: a mesma página dentro do site lpjsports.pt (Circuito Social de Níveis), sem cabeçalho nem rodapé; diz ao
// site a altura que precisa. ?tab=oop|players|info abre logo nesse separador.
const QS = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const EMBED = QS.has('embed');
export function CompPublicApp({ t, lang, setLang }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState(() => (['draws', 'oop', 'players', 'info'].includes(QS.get('tab')) ? QS.get('tab') : 'draws'));
  useEffect(() => {
    if (!EMBED) return undefined;
    document.body.classList.add('embed');
    const post = () => { try { window.parent.postMessage({ lpjDesk: 'height', h: document.documentElement.scrollHeight }, '*'); } catch { /* fora de uma moldura */ } };
    const ro = new ResizeObserver(post);
    ro.observe(document.body);
    post();
    return () => ro.disconnect();
  }, []);
  const [drawId, setDrawId] = useState(null);
  const [day, setDay] = useState(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/pub/comp');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw j.error || { code: 'server_error', params: {} };
      setS(j); setErr('');
    } catch (e) { setErr(t.err(e && e.code ? e : { code: 'network', params: {} })); }
  }, [t]);
  useEffect(() => { load(); const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000); return () => clearInterval(id); }, [load]);
  const draws = s ? s.draws : [];
  const days = s ? Object.keys(s.oop).sort() : [];
  useEffect(() => { if (draws.length && !draws.some((d) => d.id === drawId)) setDrawId(draws[0].id); }, [draws, drawId]);
  useEffect(() => { if (days.length && !days.includes(day)) setDay(firstDay(days)); }, [days.join(), day]);
  const drawsById = useMemo(() => new Map(draws.map((d) => [d.id, d])), [draws]);
  const d = draws.find((x) => x.id === drawId);
  const TABS = [['draws', 'comp_p_draws'], ['oop', 'comp_p_oop'], ['players', 'comp_p_players'], ['info', 'comp_p_info']];
  return (
    <div className="wrap wrap--wide">
      {EMBED ? null : <Header t={t} lang={lang} setLang={setLang} />}
      {EMBED ? null : <Hero t={t} title={t('comp_pub_title')} />}
      <main className="main">
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(l)}</button>)}
        </div>
        <Notice>{err}</Notice>
        {!s ? <p className="muted center">{t('loading')}</p> : null}
        {s && tab === 'draws' ? (draws.length ? (
          <>
            <DrawPicker draws={draws} value={drawId} onChange={setDrawId} />
            {d ? (
              <p className="row row--tight">
                <button type="button" className="btn btn--small" onClick={() => printDraw(t, lang, d)}>{t('comp_pdf_draw')}</button>
                <button type="button" className="btn btn--small" onClick={() => printResults(t, lang, draws)}>{t('comp_pdf_results')}</button>
              </p>
            ) : null}
            {d ? <DrawView t={t} lang={lang} d={d} showFormat /> : null}
            {d ? <NoteView text={d.note} /> : null}
          </>
        ) : <p className="card muted">{t('comp_p_no_draws')}</p>) : null}
        {s && tab === 'oop' ? (days.length && day ? (
          <>
            <DayChips days={days} lang={lang} value={day} onChange={setDay} />
            <p><button type="button" className="btn btn--small" onClick={() => printOop(t, lang, day, s.oop[day].matches, drawsById, s.oop[day].note)}>{t('comp_pdf_oop')}</button></p>
            <OopList t={t} lang={lang} matches={s.oop[day].matches} drawsById={drawsById} />
            <NoteView text={s.oop[day].note} />
          </>
        ) : <p className="card muted">{t('comp_p_no_oop')}</p>) : null}
        {s && tab === 'players' ? <PlayersList t={t} players={s.players} /> : null}
        {s && tab === 'info' ? <InfoView t={t} info={s.info} /> : null}
        <p className="muted small center">{t('comp_updated')} <a href={href('/')} target={EMBED ? '_blank' : undefined} rel={EMBED ? 'noopener' : undefined}>{t('comp_p_enter')}</a></p>
      </main>
      {EMBED ? null : <Footer t={t} />}
    </div>
  );
}

// ---------------------------------------------------------------- jogador/a (separador «Jogos»)

export function PlayerComp({ t, lang, call, showToast }) {
  const [v, setV] = useState(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState({});
  const callRef = useRef(call);
  callRef.current = call;
  const load = useCallback(() => callRef.current('GET', '/api/comp/me').then(setV).catch((e) => setErr(t.err(e))), [t]);
  useEffect(() => { load(); }, [load]);
  if (!v) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;
  async function act(fn, ok) { setErr(''); try { setV(await fn()); showToast(ok); } catch (e) { setErr(t.err(e)); } }
  return (
    <>
      <Notice>{err}</Notice>
      {(v.notes || []).length ? (
        <section className="card cn-my">
          <h2 className="h3">{t('comp_notes_title')}</h2>
          {v.notes.map((n, i) => <NoteView key={i} title={n.draw || dayLabel(n.day, lang).full} text={n.text} />)}
        </section>
      ) : null}
      <section className="card">
        <h2 className="h3">{t('comp_my_matches')}</h2>
        {v.matches.length === 0 ? <p className="muted">{t('comp_my_none')}</p> : (
          <ul className="cmy">
            {[...v.matches].sort((a, b) => (a.day || '9').localeCompare(b.day || '9') || (a.start || 0) - (b.start || 0)).map((m) => {
              const other = m.entries.find((e) => e.id !== m.me);
              const won = played(m) && m.winner === m.me;
              return (
                <li key={m.id} className={`cmy__m${played(m) ? (won ? ' cmy__m--won' : ' cmy__m--lost') : ''}`}>
                  <small className="muted">{m.drawName}</small>
                  <b>{m.day ? whenText(t, lang, m) : t('comp_my_when_tbd')}</b>
                  <span>{t('comp_vs')} {other ? ename(other) : t('comp_tbd')}</span>
                  {played(m) ? <span className="cmy__sc">{scoreOf(t, m)}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
        <p><a className="btn btn--small" href={href('/prova')}>{t('comp_see_public')}</a></p>
      </section>
      {v.signup.map((d) => (
        <section key={d.id} className="card">
          <h2 className="h3">{t('comp_pairs_title', { draw: d.name })}</h2>
          {d.format ? <p className="muted small">{d.format}</p> : null}
          {d.mine ? (
            <>
              <p className="chip chip--ok">{t('comp_pairs_mine', { name: (d.mine.p1.id === v.me.id ? d.mine.p2 : d.mine.p1)?.name || '' })}</p>
              <p><button type="button" className="btn btn--small" onClick={() => act(() => call('DELETE', `/api/comp/pairs/${d.mine.id}`), t('comp_pairs_cancelled'))}>{t('comp_pairs_cancel')}</button></p>
            </>
          ) : (
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (pick[d.id]) act(() => call('POST', '/api/comp/pairs', { draw: d.id, partner: Number(pick[d.id]) }), t('comp_pairs_done')); }}>
              <p className="muted small">{t('comp_pairs_help')}</p>
              <label className="field"><span>{t('comp_partner')}</span>
                <select value={pick[d.id] || ''} onChange={(e) => setPick({ ...pick, [d.id]: e.target.value })}>
                  <option value="">{t('comp_pick')}</option>
                  {d.free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <button type="submit" className="btn btn--main" disabled={!pick[d.id]}>{t('comp_pairs_go')}</button>
            </form>
          )}
        </section>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- arbitragem (/arbitragem)

const refApi = makeApi('ref');
export function RefereeApp({ t, lang, setLang }) {
  const [ok, setOk] = useState(refApi.hasToken());
  const [me, setMe] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [toast, showToast] = useToast();
  useEffect(() => { refApi.onLogout(() => { setOk(false); setMe(null); }); }, []);
  async function login(code) {
    setBusy(true); setErr('');
    try { const r = await refApi.post('/api/comp/arb/login', { code }); refApi.setToken(r.token); setMe(r.ref); setOk(true); } catch (e) { setErr(t.err(e)); } finally { setBusy(false); }
  }
  async function logout() { try { await refApi.post('/api/comp/arb/logout'); } catch { /* ignora */ } refApi.clear(); setOk(false); setMe(null); }
  if (!compOn()) return <div className="wrap"><Header t={t} lang={lang} setLang={setLang} /><main className="main"><p className="card muted">{t('comp_off')}</p></main><Footer t={t} /></div>;
  if (!ok) {
    return (
      <div className="wrap">
        <Header t={t} lang={lang} setLang={setLang} />
        <main className="main">
          <h1 className="h1">{t('comp_arb_title')}</h1>
          <LoginCard t={t} label={t('comp_arb_code')} help={t('comp_arb_help')} onSubmit={login} busy={busy} error={err} />
        </main>
        <Footer t={t} />
      </div>
    );
  }
  return (
    <div className="wrap wrap--wide">
      <Header t={t} lang={lang} setLang={setLang} who={me ? me.name : null} profile={me ? t(me.role === 'ja' ? 'comp_ref_ja' : 'comp_ref_arb') : t('comp_arb_title')} onLogout={logout} compact clock />
      <main className="main">
        <CompStaff t={t} lang={lang} api={refApi} showToast={showToast} onMe={setMe} />
      </main>
      <Footer t={t} />
      {toast}
    </div>
  );
}

// ---------------------------------------------------------------- organização (diretor e arbitragem)

// Estado da competição para a organização: o servidor devolve sempre o estado todo em cada pedido
function useCompState({ t, api, showToast, onMe }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get('/api/staff/comp').then((r) => { setS(r); if (onMe && r.me) onMe(r.me); }).catch((e) => setErr(t.err(e))), [api, t, onMe]);
  useEffect(() => { load(); }, [load]);
  const run = useCallback(async (method, path, body, okText) => {
    setErr('');
    try {
      const fn = method === 'POST' ? api.post : method === 'PATCH' ? api.patch : method === 'DELETE' ? api.del : api.get;
      const r = await fn(path, body);
      setS(r);
      if (okText) showToast(okText);
      return r;
    } catch (e) { setErr(t.err(e)); return null; }
  }, [api, t, showToast]);
  return { s, err, load, run };
}

// Credenciais › Arbitragem: os códigos do juiz-árbitro e dos árbitros ficam junto dos/as jogadores/as e treinadores
export function RefsPanel({ t, api, showToast }) {
  const { s, err, run } = useCompState({ t, api, showToast });
  if (!s) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;
  return (<><Notice>{err}</Notice><RefsTab t={t} s={s} run={run} showToast={showToast} /></>);
}

// O juiz-árbitro e os árbitros também entram em «Organização · Staff» com o código deles: segue para a arbitragem
export async function refLogin(code) {
  const r = await refApi.post('/api/comp/arb/login', { code });
  refApi.setToken(r.token);
  return r;
}

// Informação para os jogadores/as (pedido do Luís a 8/12/2026): a organização e a arbitragem escrevem por baixo de cada
// quadro e da ordem de jogos de cada dia. Aparece na página pública, no PDF e na app dos jogadores/as.
function NoteBox({ t, label, value, onSave }) {
  const [v, setV] = useState(value || '');
  return (
    <form className="cn" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <label className="field"><span>{label}</span><textarea rows={3} maxLength={2000} value={v} placeholder={t('comp_note_ph')} onChange={(e) => setV(e.target.value)} /></label>
      <button type="submit" className="btn btn--small" disabled={v === (value || '')}>{t('comp_save')}</button>
    </form>
  );
}
function NotesTab({ t, lang, s, run }) {
  const drawn = s.draws.filter((d) => d.status === 'drawn');
  const days = tc.days || [];
  return (
    <>
      <section className="card">
        <h2 className="h3">{t('comp_notes_draws')}</h2>
        <p className="muted small">{t('comp_notes_draws_help')}</p>
        {drawn.length === 0 ? <p className="muted small">{t('comp_notes_no_draws')}</p> : (
          <div className="cs-notes">
            {drawn.map((d) => <NoteBox key={`${d.id}-${d.note}`} t={t} label={d.name} value={d.note} onSave={(v) => run('PATCH', `/api/staff/comp/draws/${d.id}`, { note: v }, t('comp_saved'))} />)}
          </div>
        )}
      </section>
      <section className="card">
        <h2 className="h3">{t('comp_notes_oop')}</h2>
        <p className="muted small">{t('comp_notes_oop_help')}</p>
        <div className="cs-notes">
          {days.map((day) => (
            <NoteBox key={`${day}-${s.oop[day] && s.oop[day].note}`} t={t} label={dayLabel(day, lang).full} value={s.oop[day] && s.oop[day].note} onSave={(v) => run('POST', '/api/staff/comp/oop/note', { day, text: v }, t('comp_saved'))} />
          ))}
        </div>
      </section>
    </>
  );
}
// separador «Geral» do diretor: as mesmas notas, sem o resto da competição
export function CompNotesPanel({ t, lang, api, showToast }) {
  const { s, err, run } = useCompState({ t, api, showToast });
  if (!s) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;
  return (<><Notice>{err}</Notice><NotesTab t={t} lang={lang} s={s} run={run} /></>);
}
// texto escrito pela organização, para ler (página pública, app)
export function NoteView({ text, title }) {
  if (!text) return null;
  return <div className="card cn-view">{title ? <b>{title}</b> : null}{text.split('\n').map((l, i) => (l.trim() ? <p key={i}>{l}</p> : null))}</div>;
}

export function CompStaff({ t, lang, api, showToast, onMe, onPeople }) {
  const { s, err, load, run } = useCompState({ t, api, showToast, onMe });
  const [sub, setSub] = useState('draws');
  const [res, setRes] = useState(null); // jogo aberto para o resultado
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible' && !res) load(); }, 60000);
    return () => clearInterval(id);
  }, [load, res]);
  if (!s) return err ? <Notice>{err}</Notice> : <p className="muted center">{t('loading')}</p>;
  const director = s.role === 'director';
  // os/as inscritos/as e os códigos (jogadores/as, treinadores e arbitragem) estão todos em «Credenciais» (pedido do Luís a 8/12/2026)
  // a arbitragem também escreve a informação para os jogadores/as (o diretor tem-na no separador «Geral»)
  const SUBS = [['draws', 'comp_t_draws'], ['oop', 'comp_t_oop'], ['matches', 'comp_t_matches'], ...(director ? [['info', 'comp_t_info']] : [['notes', 'comp_t_notes']])];
  const openResult = (m) => setRes(m.id);
  const resMatch = res ? s.draws.flatMap((d) => d.matches.map((m) => ({ m, d }))).find((x) => x.m.id === res) : null;
  return (
    <>
      <div className="seg tm-sub cs-sub" role="tablist">
        {SUBS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={sub === k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{t(l)}</button>)}
      </div>
      <Notice>{err}</Notice>
      {sub === 'draws' ? <DrawsTab t={t} lang={lang} s={s} run={run} onMatch={openResult} onPeople={director ? onPeople : null} /> : null}
      {sub === 'oop' ? <OopTab t={t} lang={lang} s={s} run={run} onMatch={openResult} showToast={showToast} /> : null}
      {sub === 'matches' ? <MatchesTab t={t} lang={lang} s={s} onMatch={openResult} /> : null}
      {sub === 'info' ? <InfoTab t={t} s={s} run={run} /> : null}
      {sub === 'notes' ? <NotesTab t={t} lang={lang} s={s} run={run} /> : null}
      {resMatch ? <ResultSheet key={res} t={t} lang={lang} d={resMatch.d} m={resMatch.m} run={run} onClose={() => setRes(null)} durs={s.durs} preset={s.oopDur} /> : null}
    </>
  );
}

// Onde fica o «público»: a página /prova do torneio (a ligação que se partilha)
function PublicLink({ t, long }) {
  const link = `${location.origin}${href('/prova')}`;
  return (
    <p className="muted small cs-pub">
      {long ? <>{t('comp_public_where')} </> : null}
      <a href={link} target="_blank" rel="noopener">{long ? link : t('comp_see_public_page')} ↗</a>
    </p>
  );
}

function Confirm({ label, sure, onDo, cls = 'btn btn--small' }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return undefined; const id = setTimeout(() => setArmed(false), 5000); return () => clearTimeout(id); }, [armed]);
  return <button type="button" className={armed ? 'btn btn--small btn--danger' : cls} onClick={() => { if (armed) { setArmed(false); onDo(); } else setArmed(true); }}>{armed ? sure : label}</button>;
}

// Na janela do jogo: hora de início e duração na ordem de jogos, e tirar da ordem
function SchedForm({ t, m, durs, preset, run, onClose }) {
  const [st, setSt] = useState(hhmm(m.start));
  const [du, setDu] = useState(m.dur || preset);
  const opts = durs.includes(du) ? durs : [...durs, du].sort((a, b) => a - b);
  return (
    <form className="cs-sched" onSubmit={async (e) => { e.preventDefault(); const v = toMin(st); if (v != null && await run('POST', '/api/staff/comp/oop', { match: m.id, day: m.day, court: m.court, start: v, dur: du }, t('comp_saved'))) onClose(); }}>
      <label className="field field--inline"><span>{t('comp_start')}</span><input type="time" step="300" value={st} onChange={(e) => setSt(e.target.value)} required /></label>
      <label className="field field--inline"><span>{t('comp_dur')}</span>
        <select value={du} onChange={(e) => setDu(Number(e.target.value))}>{opts.map((x) => <option key={x} value={x}>{durText(x)}</option>)}</select>
      </label>
      <button type="submit" className="btn btn--small">{t('comp_save_time')}</button>
      <button type="button" className="btn btn--small" onClick={async () => { if (await run('POST', '/api/staff/comp/oop', { match: m.id, clear: true }, t('comp_unscheduled'))) onClose(); }}>{t('comp_unschedule')}</button>
    </form>
  );
}

// Resultado (pedido do Luís a 8/12/2026): fácil no telemóvel. Escolhem-se os jogos de cada set nos seletores (rodinha
// no iPhone); 7-6 pede os pontos do tie-break de quem perdeu o set, que ficam entre parênteses. O 3.º set pode ser
// super tie-break. Quem ganhou fica marcado sozinho pelos sets (ou toca-se no nome, para W.O. e desistência).
const range = (a, z) => Array.from({ length: z - a + 1 }, (_, i) => a + i);
const G = range(0, 7);
const STB = range(0, 30);
const TB = range(0, 30);
const NSETS = 3;
function readSets(score, side) {
  const out = [];
  for (const x of String(score || '').matchAll(/(\d{1,2})\s*[-–/]\s*(\d{1,2})(?:\s*\((\d{1,2})\))?/g)) {
    const w = Number(x[1]); const l = Number(x[2]);
    out.push(side === 2 ? { a: l, b: w, tb: x[3] ?? '' } : { a: w, b: l, tb: x[3] ?? '' });
  }
  return out;
}
const isTb = (x) => (x.a === 7 && x.b === 6) || (x.a === 6 && x.b === 7);
function ResultSheet({ t, lang, d, m, run, onClose, durs, preset }) {
  const emap = useMemo(() => emapOf(d), [d]);
  const side0 = m.winner ? (m.winner === m.e1 ? 1 : 2) : 0;
  const [win, setWin] = useState(side0);
  const [manual, setManual] = useState(!!side0);
  const [out, setOut] = useState(played(m) ? m.outcome : 'score');
  const parsed = readSets(m.score, side0 || 1);
  const [sets, setSets] = useState(() => Array.from({ length: NSETS }, (_, k) => parsed[k] || { a: '', b: '', tb: '' }));
  const [stb, setStb] = useState(() => !!parsed[2] && (parsed[2].a > 7 || parsed[2].b > 7));
  // resultados antigos que não cabem nos seletores (mais de 3 sets, «pro set» 9-7…) abrem a escrever à mão
  const odd = parsed.length > NSETS || parsed.some((x, k) => (k < 2 || !stb) && (x.a > 7 || x.b > 7));
  const [free, setFree] = useState(odd);
  const [text, setText] = useState(m.score || '');
  const [err, setErr] = useState('');
  const ready = m.e1 && m.e2;
  const filled = sets.filter((x) => x.a !== '' && x.b !== '');
  const wonA = filled.filter((x) => x.a > x.b).length;
  const wonB = filled.filter((x) => x.b > x.a).length;
  const bySets = wonA > wonB ? 1 : wonB > wonA ? 2 : 0;
  const winner = manual || out !== 'score' || free ? win : bySets || win;
  function score() {
    if (out === 'wo') return '';
    if (free) return text.trim();
    return filled.map((x) => {
      const [gw, gl] = winner === 2 ? [x.b, x.a] : [x.a, x.b];
      const tb = isTb(x) && x.tb !== '' ? `(${x.tb})` : '';
      return `${gw}-${gl}${tb}`;
    }).join(' ');
  }
  // Ao escolher os jogos de um lado com o outro ainda vazio, o outro preenche-se sozinho (pedido do Luís a 8/12/2026):
  // 0 a 4 → 6; 5 → 7; 6 → 7 e pede o tie-break. No super tie-break: até 8 → 10; mais → +2.
  const setOne = (k, key, v) => setSets((all) => all.map((x, i) => {
    if (i !== k) return x;
    const val = v === '' ? '' : Number(v);
    const y = { ...x, [key]: val };
    const other = key === 'a' ? 'b' : key === 'b' ? 'a' : null;
    if (other && val !== '' && x[other] === '') {
      if (k === NSETS - 1 && stb) { if (val <= 28) y[other] = Math.max(10, val + 2); } else if (val <= 6) y[other] = val <= 4 ? 6 : 7;
    }
    return y;
  }));
  async function save(e) {
    e.preventDefault();
    if (!winner) { setErr(t.err({ code: 'comp_winner_required', params: {} })); return; }
    if (out === 'score' && !free && !filled.length) { setErr(t.err({ code: 'comp_score_invalid', params: {} })); return; }
    if (out === 'score' && !free && bySets && bySets !== winner) { setErr(t('comp_score_mismatch')); return; }
    const r = await run('POST', `/api/staff/comp/matches/${m.id}/result`, { winner, outcome: out, score: score() }, t('comp_result_saved'));
    if (r) onClose();
  }
  const preview = score();
  return (
    <Sheet t={t} title={t('comp_result')} onClose={onClose}>
      <p className="muted small">{matchLabel(t, d, m)}{m.day ? ` · ${whenText(t, lang, m)}` : ''}</p>
      {m.day && durs ? <SchedForm key={`${m.start}-${m.dur}`} t={t} m={m} durs={durs} preset={preset} run={run} onClose={onClose} /> : null}
      {!ready ? <p className="notice notice--info">{t('comp_not_ready')}</p> : (
        <form className="cr" onSubmit={save}>
          <div className="seg">
            {['score', 'wo', 'ret'].map((k) => <button key={k} type="button" className={out === k ? 'on' : ''} onClick={() => setOut(k)}>{t(`comp_out_${k}`)}</button>)}
          </div>
          <div className={`rs${out === 'wo' || free ? ' rs--names' : ''}`}>
            {out !== 'wo' && !free ? (
              <>
                <span />
                {range(1, NSETS).map((k) => <small key={k} className="rs__hd">{k === NSETS && stb ? t('comp_stb_short') : t('comp_set_n', { n: k })}</small>)}
              </>
            ) : null}
            {[1, 2].map((sd) => (
              <div key={sd} className="rs__row">
                <button type="button" className={`cr__side rs__who${winner === sd ? ' on' : ''}`} aria-pressed={winner === sd} onClick={() => { setWin(sd); setManual(true); }}>
                  <span className="rs__tick" aria-hidden="true">{winner === sd ? '✓' : ''}</span>{sideName(t, d, m, sd, emap)}
                </button>
                {out !== 'wo' && !free ? sets.map((x, k) => {
                  const key = sd === 1 ? 'a' : 'b';
                  const opts = k === NSETS - 1 && stb ? STB : G;
                  return (
                    <select key={k} className="rs__g" aria-label={`${sideName(t, d, m, sd, emap)} · ${t('comp_set_n', { n: k + 1 })}`} value={x[key]} onChange={(e) => setOne(k, key, e.target.value)}>
                      <option value="">–</option>
                      {opts.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  );
                }) : null}
              </div>
            ))}
            {out !== 'wo' && !free && sets.some((x, k) => isTb(x) && !(k === NSETS - 1 && stb)) ? (
              <div className="rs__row rs__row--tb">
                <small className="rs__tbl">{t('comp_tb_lost')}</small>
                {sets.map((x, k) => (isTb(x) && !(k === NSETS - 1 && stb) ? (
                  <select key={k} className="rs__g rs__g--tb" aria-label={`${t('comp_tb')} · ${t('comp_set_n', { n: k + 1 })}`} value={x.tb} onChange={(e) => setOne(k, 'tb', e.target.value)}>
                    <option value="">–</option>
                    {TB.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                ) : <span key={k} />))}
              </div>
            ) : null}
          </div>
          {out !== 'wo' && !free ? (
            <label className="check rs__stb"><input type="checkbox" checked={stb} onChange={(e) => { setStb(e.target.checked); setSets((v) => v.map((x, i) => (i === NSETS - 1 ? { a: '', b: '', tb: '' } : x))); }} /> {t('comp_stb')}</label>
          ) : null}
          {free && out !== 'wo' ? (
            <label className="field"><span>{t('comp_score')}</span>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('comp_score_ph')} inputMode="text" autoComplete="off" maxLength={60} />
            </label>
          ) : null}
          {out !== 'wo' ? <button type="button" className="link small rs__mode" onClick={() => { if (!free) setText(preview); setFree(!free); }}>{t(free ? 'comp_score_pick' : 'comp_score_free')}</button> : null}
          <p className="muted small">{out === 'score' && !free ? t('comp_who_auto') : t('comp_who_tap')}</p>
          {preview && out !== 'wo' ? <p className="rs__prev">{t('comp_score_prev')} <b>{preview}{out === 'ret' ? ` ${t('comp_ret')}` : ''}</b></p> : null}
          <Notice>{err}</Notice>
          <div className="row">
            <button type="submit" className="btn btn--main">{t('comp_save_result')}</button>
            {played(m) ? <Confirm label={t('comp_clear_result')} sure={t('comp_clear_sure')} onDo={async () => { if (await run('POST', `/api/staff/comp/matches/${m.id}/result`, { clear: true }, t('comp_result_cleared'))) onClose(); }} /> : null}
          </div>
        </form>
      )}
    </Sheet>
  );
}

// ----- Quadros
const BLANK = { name: '', kind: 'ko', pairs: false, groups: 2, size: 0, format: '', signup: false, level: '' };
function DrawForm({ t, initial, isNew, onSave, onCancel }) {
  const [f, setF] = useState(initial);
  return (
    <form className="card cd-form" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <h2 className="h3">{isNew ? t('comp_draw_new') : `${t('comp_edit')} · ${initial.name}`}</h2>
      <label className="field"><span>{t('comp_draw_name')}</span><input required maxLength={60} value={f.name} placeholder={t('comp_draw_name_ph')} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      {isNew ? (
        <>
          <div className="seg">
            <button type="button" className={f.kind === 'ko' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'ko' })}>{t('comp_kind_ko')}</button>
            <button type="button" className={f.kind === 'rr' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'rr' })}>{t('comp_kind_rr_long')}</button>
          </div>
          <div className="seg">
            <button type="button" className={!f.pairs ? 'on' : ''} onClick={() => setF({ ...f, pairs: false, signup: false })}>{t('comp_singles')}</button>
            <button type="button" className={f.pairs ? 'on' : ''} onClick={() => setF({ ...f, pairs: true })}>{t('comp_doubles')}</button>
          </div>
        </>
      ) : null}
      {initial.status !== 'drawn' && f.kind === 'ko' ? (
        <label className="field"><span>{t('comp_size')}</span>
          <select value={f.size || 0} onChange={(e) => setF({ ...f, size: Number(e.target.value) })}>
            <option value={0}>{t('comp_size_auto')}</option>
            {[4, 8, 16, 32, 64].map((n) => <option key={n} value={n}>{t('comp_size_n', { n })}</option>)}
          </select>
        </label>
      ) : null}
      {initial.status !== 'drawn' && f.kind === 'rr' ? (
        <label className="field"><span>{t('comp_groups_n')}</span><input type="number" min="1" max="16" value={f.groups} onChange={(e) => setF({ ...f, groups: Number(e.target.value) })} /></label>
      ) : null}
      <label className="field"><span>{t('comp_format')}</span><input maxLength={200} value={f.format} placeholder={t('comp_format_ph')} onChange={(e) => setF({ ...f, format: e.target.value })} /></label>
      {tc.circuit ? (
        <label className="field"><span>{t('comp_level')}</span>
          <select value={f.level || ''} onChange={(e) => setF({ ...f, level: e.target.value })}>
            <option value="">{t('comp_level_none')}</option>
            {['N1', 'N2', 'N3'].map((l) => <option key={l} value={l}>{t('comp_level_n', { l })}</option>)}
          </select>
          <small className="muted">{t('comp_level_help')}</small>
        </label>
      ) : null}
      {f.pairs ? <label className="pg-row"><input type="checkbox" checked={!!f.signup} onChange={(e) => setF({ ...f, signup: e.target.checked })} /><span>{t('comp_signup')}</span></label> : null}
      <div className="row">
        <button type="submit" className="btn btn--main">{isNew ? t('comp_create') : t('comp_save')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('comp_cancel')}</button>
      </div>
    </form>
  );
}

function DrawsTab({ t, lang, s, run, onMatch, onPeople }) {
  const [sel, setSel] = useState(s.draws[0] ? s.draws[0].id : null);
  const [form, setForm] = useState(null);
  useEffect(() => { if (!s.draws.some((d) => d.id === sel)) setSel(s.draws[0] ? s.draws[0].id : null); }, [s, sel]);
  const d = s.draws.find((x) => x.id === sel);
  async function save(f) {
    if (form.isNew) {
      const before = new Set(s.draws.map((x) => x.id));
      const r = await run('POST', '/api/staff/comp/draws', f, t('comp_saved'));
      if (r) { const nw = r.draws.find((x) => !before.has(x.id)); if (nw) setSel(nw.id); setForm(null); }
    } else {
      const body = { name: f.name, format: f.format, signup: f.signup, level: f.level || '' };
      if (d.status !== 'drawn') { if (d.kind === 'ko' && f.size !== d.size) body.size = f.size; if (d.kind === 'rr' && f.groups !== d.groups) body.groups = f.groups; }
      if (await run('PATCH', `/api/staff/comp/draws/${d.id}`, body, t('comp_saved'))) setForm(null);
    }
  }
  if (form) return <DrawForm t={t} initial={form.initial} isNew={form.isNew} onSave={save} onCancel={() => setForm(null)} />;
  return (
    <>
      <PublicLink t={t} long />
      <div className="cs-head">
        <DrawPicker draws={s.draws} value={sel} onChange={setSel} />
        <button type="button" className="btn btn--main btn--small" onClick={() => setForm({ isNew: true, initial: BLANK })}>+ {t('comp_draw_new')}</button>
      </div>
      {!d ? <p className="card muted">{t('comp_none_draws')}</p> : (
        <section className="card cd">
          <div className="cd__top">
            <div>
              <h2 className="h3">{d.name}</h2>
              <p className="cd__chips">
                <span className="chip">{t(d.kind === 'ko' ? 'comp_kind_ko' : 'comp_kind_rr')}</span>
                <span className="chip">{t(d.pairs ? 'comp_doubles' : 'comp_singles')}</span>
                <span className="chip chip--dc" style={{ '--dc': drawColor(d) }}>{drawCode(d)}</span>
                {tc.circuit ? <span className={`chip${d.level ? ' chip--ok' : ''}`}>{d.level ? t('comp_level_n', { l: d.level }) : t('comp_level_none')}</span> : null}
                <span className={`chip${d.status === 'drawn' ? ' chip--ok' : ''}`}>{t(d.status === 'drawn' ? 'comp_drawn' : 'comp_draft')}</span>
                {d.status === 'drawn' ? <span className={`chip${d.published ? ' chip--on' : ' chip--no'}`}>{t(d.published ? 'comp_public' : 'comp_hidden')}</span> : null}
                {d.signup && d.status !== 'drawn' ? <span className="chip chip--on">{t('comp_signup_on')}</span> : null}
              </p>
              {d.format ? <p className="muted small">{d.format}</p> : null}
            </div>
            <button type="button" className="btn btn--small" onClick={() => setForm({ isNew: false, initial: { name: d.name, kind: d.kind, pairs: d.pairs, groups: d.groups, size: d.size, format: d.format, signup: d.signup, status: d.status, level: d.level } })}>{t('comp_edit')}</button>
          </div>
          {d.status === 'drawn' ? <DrawnDraw t={t} lang={lang} d={d} run={run} onMatch={onMatch} /> : <DraftDraw t={t} s={s} d={d} run={run} onPeople={onPeople} />}
        </section>
      )}
    </>
  );
}

function DrawnDraw({ t, lang, d, run, onMatch }) {
  const any = d.matches.some(played);
  return (
    <>
      <p className="muted small">{t('comp_click_result')}</p>
      <DrawView t={t} lang={lang} d={d} onMatch={onMatch} />
      <div className="row cd__acts">
        <button type="button" className="btn btn--small" onClick={() => run('PATCH', `/api/staff/comp/draws/${d.id}`, { published: !d.published }, t('comp_saved'))}>{t(d.published ? 'comp_unpublish' : 'comp_publish')}</button>
        <button type="button" className="btn btn--small" onClick={() => printDraw(t, lang, d)}>{t('comp_pdf_draw')}</button>
        <PublicLink t={t} />
        {!any ? <Confirm label={t('comp_undo')} sure={t('comp_undo_sure')} onDo={() => run('POST', `/api/staff/comp/draws/${d.id}/undo`, {}, t('comp_saved'))} /> : null}
        <Confirm label={t('comp_archive')} sure={t('comp_archive_sure')} onDo={() => run('POST', `/api/staff/comp/draws/${d.id}/archive`, {}, t('comp_saved'))} />
      </div>
    </>
  );
}

function DraftDraw({ t, s, d, run, onPeople }) {
  const [manual, setManual] = useState(false);
  const inDraw = new Set(d.entries.flatMap((e) => [e.p1.id, e.p2 && e.p2.id]).filter(Boolean));
  const free = s.people.filter((p) => p.active && !inDraw.has(p.id));
  const lay = d.layout;
  const placed = new Set(lay ? (lay.lines || (lay.groups || []).flat()).filter(Boolean) : []);
  const notPlaced = d.entries.filter((e) => !placed.has(e.id));
  const complete = d.kind === 'ko' ? !!(lay && lay.lines && lay.lines.every((x) => x !== null)) : !!(lay && lay.groups && lay.groups.length && lay.groups.every((g) => g.length >= 2));
  const maxSeed = Math.max(2, Math.floor((d.size || 2 ** Math.ceil(Math.log2(Math.max(2, d.entries.length)))) / 4));
  return (
    <>
      <EntriesEditor t={t} d={d} free={free} run={run} onPeople={onPeople} maxSeed={d.kind === 'rr' ? Math.max(2, d.groups * 2) : maxSeed} />
      {d.entries.length >= 2 ? (
        <div className="cd__draw">
          <p className="muted small">{t(d.kind === 'ko' ? 'comp_auto_help' : 'comp_auto_help_rr')}</p>
          <div className="row">
            <button type="button" className="btn btn--main" onClick={() => { setManual(false); run('POST', `/api/staff/comp/draws/${d.id}/auto`, {}, t('comp_saved')); }}>{t(lay && placed.size ? 'comp_auto_again' : 'comp_auto')}</button>
            <button type="button" className="btn" onClick={() => setManual(!manual)}>{t('comp_manual')}</button>
          </div>
        </div>
      ) : null}
      {manual ? <LayoutEditor t={t} d={d} run={run} onDone={() => setManual(false)} /> : lay && placed.size ? (
        <div className="cd__prev">
          <h3 className="h3">{t('comp_layout_title')}</h3>
          <LayoutPreview t={t} d={d} />
        </div>
      ) : null}
      {notPlaced.length && placed.size ? <p className="notice notice--info">{t('comp_not_placed', { names: notPlaced.map(ename).join(', ') })}</p> : null}
      {complete ? (
        <div className="cd__confirm">
          <p className="muted small">{t('comp_confirm_help')}</p>
          <button type="button" className="btn btn--main" onClick={() => run('POST', `/api/staff/comp/draws/${d.id}/confirm`, {}, t('comp_saved'))}>{t('comp_confirm')}</button>
        </div>
      ) : null}
      <div className="row cd__acts">
        <Confirm label={t('comp_archive')} sure={t('comp_archive_sure')} onDo={() => run('POST', `/api/staff/comp/draws/${d.id}/archive`, {}, t('comp_saved'))} />
      </div>
    </>
  );
}

function EntriesEditor({ t, d, free, run, maxSeed, onPeople }) {
  const [chosen, setChosen] = useState([]);
  const [q, setQ] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const norm = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const list = free.filter((p) => !q || norm(`${p.name} ${p.club}`).includes(norm(q)));
  const seeds = d.entries.filter((e) => e.seed).map((e) => e.seed);
  return (
    <div className="ce">
      <h3 className="h3">{t('comp_entries', { n: d.entries.length })}</h3>
      {d.entries.length === 0 ? <p className="muted">{t('comp_entries_none')}</p> : (
        <ul className="ce__list">
          {d.entries.map((e) => (
            <li key={e.id}>
              <select className="ce__seed" aria-label={t('comp_seed')} title={t('comp_seed')} value={e.seed || ''} onChange={(ev) => run('PATCH', `/api/staff/comp/entries/${e.id}`, { seed: ev.target.value ? Number(ev.target.value) : null })}>
                <option value="">{t('comp_seed_short')}</option>
                {Array.from({ length: maxSeed }, (_, i) => i + 1).filter((n) => n === e.seed || !seeds.includes(n)).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span className="ce__n"><b>{ename(e)}</b>{eclub(e) ? <small className="muted"> · {eclub(e)}</small> : null}{e.by === 'player' ? <small className="muted"> · {t('comp_by_player')}</small> : null}</span>
              <Confirm label={t('comp_remove')} sure={t('comp_remove_sure')} onDo={() => run('DELETE', `/api/staff/comp/entries/${e.id}`)} />
            </li>
          ))}
        </ul>
      )}
      <details className="ce__add">
        <summary>{d.pairs ? t('comp_add_pair') : t('comp_add_players')}</summary>
        <p className="muted small">{t('comp_people_where')} {onPeople ? <button type="button" className="link" onClick={onPeople}>{t('comp_people_go')}</button> : null}</p>
        {free.length === 0 ? <p className="muted">{t('comp_all_in')}</p> : d.pairs ? (
          <form className="ce__pair" onSubmit={async (e) => { e.preventDefault(); if (a && b && await run('POST', `/api/staff/comp/draws/${d.id}/entries`, { pairs: [[Number(a), Number(b)]] }, t('comp_added'))) { setA(''); setB(''); } }}>
            {[[a, setA, b], [b, setB, a]].map(([v, set, other], i) => (
              <select key={i} value={v} onChange={(e) => set(e.target.value)}>
                <option value="">{t('comp_pick')}</option>
                {free.filter((p) => String(p.id) !== other).map((p) => <option key={p.id} value={p.id}>{p.name}{p.club ? ` · ${p.club}` : ''}</option>)}
              </select>
            ))}
            <button type="submit" className="btn btn--main btn--small" disabled={!a || !b}>{t('comp_add_pair')}</button>
          </form>
        ) : (
          <>
            <input className="search" type="search" placeholder={t('comp_search')} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="ce__pick">
              {list.map((p) => (
                <label key={p.id} className="pg-row pg-row--inline">
                  <input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
                  <span>{p.name}{p.club ? <small className="muted"> · {p.club}</small> : null}</span>
                </label>
              ))}
            </div>
            <button type="button" className="btn btn--main btn--small" disabled={!chosen.length} onClick={async () => { if (await run('POST', `/api/staff/comp/draws/${d.id}/entries`, { players: chosen }, t('comp_added'))) setChosen([]); }}>{t('comp_add_sel', { n: chosen.length })}</button>
          </>
        )}
      </details>
    </div>
  );
}

function LayoutPreview({ t, d }) {
  const emap = emapOf(d);
  if (d.kind === 'rr') {
    return (
      <div className="cl-groups">
        {(d.layout.groups || []).map((g, i) => (
          <div key={i} className="cl-g"><b>{t('comp_group', { g: letter(i) })}</b>{g.map((id) => { const e = emap.get(id); return <span key={id}>{e && e.seed ? `[${e.seed}] ` : ''}{ename(e)}</span>; })}</div>
        ))}
      </div>
    );
  }
  const lines = d.layout.lines || [];
  return (
    <ol className="cl-lines">
      {lines.map((x, i) => {
        const e = x ? emap.get(x) : null;
        return <li key={i} className={`${i % 2 ? 'cl-b' : 'cl-a'}${x === 0 ? ' cl-bye' : ''}`}>{x === 0 ? t('comp_bye') : x == null ? t('comp_empty') : <>{e && e.seed ? <b className="cb__seed">{e.seed}</b> : null}{ename(e)}</>}</li>;
      })}
    </ol>
  );
}

function LayoutEditor({ t, d, run, onDone }) {
  const emap = emapOf(d);
  const size0 = d.size || 2 ** Math.ceil(Math.log2(Math.max(2, d.entries.length)));
  const [lines, setLines] = useState(() => {
    const cur = d.layout && d.layout.lines ? d.layout.lines : [];
    return Array.from({ length: size0 }, (_, i) => (cur[i] === undefined ? null : cur[i]));
  });
  const [grpOf, setGrpOf] = useState(() => {
    const m = {};
    ((d.layout && d.layout.groups) || []).forEach((g, gi) => g.forEach((id) => { m[id] = gi; }));
    return m;
  });
  async function save() {
    let body;
    if (d.kind === 'ko') body = { lines };
    else {
      const n = Math.max(1, d.groups);
      const groups = Array.from({ length: n }, () => []);
      for (const e of d.entries) if (grpOf[e.id] != null && grpOf[e.id] < n) groups[grpOf[e.id]].push(e.id);
      body = { groups };
    }
    if (await run('POST', `/api/staff/comp/draws/${d.id}/layout`, body, t('comp_saved'))) onDone();
  }
  if (d.kind === 'rr') {
    return (
      <div className="cd__prev">
        <p className="muted small">{t('comp_manual_help_rr')}</p>
        <ul className="ce__list">
          {d.entries.map((e) => (
            <li key={e.id}>
              <span className="ce__n">{ename(e)}</span>
              <select value={grpOf[e.id] ?? ''} onChange={(ev) => setGrpOf({ ...grpOf, [e.id]: ev.target.value === '' ? null : Number(ev.target.value) })}>
                <option value="">{t('comp_empty')}</option>
                {Array.from({ length: d.groups }, (_, i) => <option key={i} value={i}>{t('comp_group', { g: letter(i) })}</option>)}
              </select>
            </li>
          ))}
        </ul>
        <div className="row"><button type="button" className="btn btn--main" onClick={save}>{t('comp_save_layout')}</button><button type="button" className="btn" onClick={onDone}>{t('comp_cancel')}</button></div>
      </div>
    );
  }
  const used = new Set(lines.filter(Boolean));
  return (
    <div className="cd__prev">
      <p className="muted small">{t('comp_manual_help')}</p>
      {!d.size ? (
        <label className="field field--inline"><span>{t('comp_size')}</span>
          <select value={lines.length} onChange={(e) => { const n = Number(e.target.value); setLines(Array.from({ length: n }, (_, i) => (lines[i] === undefined ? null : lines[i]))); }}>
            {[2, 4, 8, 16, 32, 64].map((n) => <option key={n} value={n}>{t('comp_size_n', { n })}</option>)}
          </select>
        </label>
      ) : null}
      <ol className="cl-lines cl-lines--edit">
        {lines.map((x, i) => (
          <li key={i} className={i % 2 ? 'cl-b' : 'cl-a'}>
            <select aria-label={t('comp_line', { n: i + 1 })} value={x === 0 ? 'bye' : x == null ? '' : String(x)} onChange={(e) => { const v = e.target.value; const nx = [...lines]; nx[i] = v === 'bye' ? 0 : v === '' ? null : Number(v); setLines(nx); }}>
              <option value="">{t('comp_empty')}</option>
              <option value="bye">{t('comp_bye')}</option>
              {d.entries.filter((e) => e.id === x || !used.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.seed ? `[${e.seed}] ` : ''}{ename(emap.get(e.id))}</option>)}
            </select>
          </li>
        ))}
      </ol>
      <div className="row"><button type="button" className="btn btn--main" onClick={save}>{t('comp_save_layout')}</button><button type="button" className="btn" onClick={onDone}>{t('comp_cancel')}</button></div>
    </div>
  );
}

// ----- Ordem de jogos: arrastar com o dedo ou com o rato (ou tocar no jogo e depois no sítio)
function useDragOop(onDrop) {
  const last = useRef(0);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const start = useCallback((e, payload, label) => {
    if (e.button != null && e.button > 0) return;
    const st = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, ghost: null, over: null };
    const target = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('[data-oc],[data-un]') : null; };
    const move = (ev) => {
      if (ev.pointerId !== st.id) return;
      if (!st.moved) {
        if (Math.hypot(ev.clientX - st.x, ev.clientY - st.y) < 8) return;
        st.moved = true;
        st.ghost = document.createElement('div');
        st.ghost.className = 'tm-ghost';
        const a = document.createElement('span'); a.textContent = label;
        st.to = document.createElement('small'); st.to.className = 'tm-ghost__to';
        st.ghost.append(a, st.to);
        document.body.appendChild(st.ghost);
        document.body.classList.add('tm-dragging');
      }
      ev.preventDefault();
      st.ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
      const c = target(ev.clientX, ev.clientY);
      if (c !== st.over) {
        if (st.over) st.over.classList.remove('oop--over');
        if (c) c.classList.add('oop--over');
        st.over = c;
        st.to.textContent = c && c.dataset.ot ? `→ ${c.dataset.ot}` : c ? `→ ${c.dataset.un || ''}` : '';
      }
      if (ev.clientY < 70) window.scrollBy(0, -14); else if (ev.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      const sc = document.querySelector('.og-wrap');
      if (sc) { const r = sc.getBoundingClientRect(); if (ev.clientX < r.left + 60) sc.scrollLeft -= 18; else if (ev.clientX > r.right - 60) sc.scrollLeft += 18; }
    };
    const end = (ev) => {
      if (ev.pointerId !== st.id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (st.over) st.over.classList.remove('oop--over');
      if (st.ghost) st.ghost.remove();
      document.body.classList.remove('tm-dragging');
      if (!st.moved) return;
      last.current = Date.now();
      const c = ev.type === 'pointerup' ? target(ev.clientX, ev.clientY) : null;
      if (c) drop.current(payload, c.dataset.oc ? JSON.parse(c.dataset.oc) : null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, []);
  const justDragged = () => Date.now() - last.current < 350;
  return [start, justDragged];
}

// Ordem de jogos (pedido do Luís a 8/12/2026): os jogos por marcar à esquerda do calendário; arrasta-se cada um para o
// campo e a hora de início. Cada jogo dura a pré-definição (1h30, ou a que se escolher); se ficar por cima de outros,
// esses passam para a seguir. Tocar num jogo marcado deixa mudar a hora, a duração, pôr o resultado ou tirá-lo.
function OopTab({ t, lang, s, run, onMatch, showToast }) {
  useWide();
  const days = tc.days || [];
  const [day, setDay] = useState(() => firstDay(days));
  const [only, setOnly] = useState(0); // quadro escolhido na lista dos jogos por marcar (0 = todos)
  const [sel, setSel] = useState(null);
  const drawn = s.draws.filter((d) => d.status === 'drawn');
  const drawsById = useMemo(() => new Map(drawn.map((d) => [d.id, d])), [drawn]);
  const all = drawn.flatMap((d) => d.matches.filter((m) => m.outcome !== 'bye'));
  const todo = all.filter((m) => !m.day && !played(m) && (!only || m.draw === only))
    .sort((a, b) => a.draw - b.draw || a.grp - b.grp || a.round - b.round || a.idx - b.idx);
  const info = day ? s.oop[day] : null;
  const sm = sel ? all.find((m) => m.id === sel) : null;
  const dayMatches = all.filter((m) => m.day === day);
  async function place(m, cell) {
    if (!cell) {
      if (m.day) run('POST', '/api/staff/comp/oop', { match: m.id, clear: true }, t('comp_unscheduled'));
      return;
    }
    if (m.day === day && m.court === cell.court && m.start === cell.start) return;
    const before = new Map(dayMatches.map((x) => [x.id, x.start]));
    const r = await run('POST', '/api/staff/comp/oop', { match: m.id, day, court: cell.court, start: cell.start });
    if (!r) return;
    const after = r.draws.flatMap((d) => d.matches).filter((x) => x.day === day && x.id !== m.id && before.has(x.id) && before.get(x.id) !== x.start);
    showToast(after.length ? t('comp_moved_n', { n: after.length }) : t('comp_moved'));
  }
  const [drag, justDragged] = useDragOop((m, cell) => { setSel(null); place(m, cell); });
  const lastEnd = (court, skip) => dayMatches.filter((x) => x.court === court && x.id !== skip).reduce((a, x) => Math.max(a, x.start + x.dur), info ? info.from : 540);
  const edit = {
    sel, drag,
    pick: (m) => { if (!justDragged()) setSel(sel === m.id ? null : m.id); },
    tap: (cell) => { if (!justDragged() && sm) { setSel(null); place(sm, cell); } },
    append: (court) => { if (sm) { setSel(null); place(sm, { court, start: lastEnd(court, sm.id) }); } },
    // tocar num jogo marcado abre o resultado, com a hora e a duração (pedido do Luís a 8/12/2026)
    open: (m) => { if (!justDragged()) { setSel(null); onMatch(m); } },
    // × no canto do jogo: tira-o deste sítio (volta para a lista dos jogos por marcar)
    clear: (m) => { if (sel === m.id) setSel(null); place(m, null); },
  };
  if (!days.length) return <p className="card muted">{t('comp_oop_none_days')}</p>;
  // o calendário vai do horário do dia, alargado se houver jogos antes ou depois
  const from = Math.floor(Math.min(info ? info.from : 540, ...dayMatches.map((m) => m.start)) / 60) * 60;
  const to = Math.ceil(Math.max(info ? info.to : 1260, ...dayMatches.map((m) => m.start + m.dur)) / 60) * 60;
  const smDraw = sm ? drawsById.get(sm.draw) : null;
  return (
    <>
      <DayChips days={days} lang={lang} value={day} onChange={(d) => { setDay(d); setSel(null); }} badge={(d) => <span className={`dot ${s.oop[d] && s.oop[d].published ? 'dot--on' : ''}`} />} />
      <div className="row row--between cs-oop-top">
        <span className={`chip${info && info.published ? ' chip--ok' : ''}`}>{t(info && info.published ? 'comp_oop_online' : 'comp_oop_draft')}</span>
        <span className="row row--tight">
          <button type="button" className="btn btn--small" onClick={() => printOop(t, lang, day, dayMatches, drawsById, info && info.note)}>{t('comp_pdf_oop')}</button>
          <button type="button" className="btn btn--small" onClick={() => run('POST', '/api/staff/comp/oop/publish', { day, on: !(info && info.published) }, t(info && info.published ? 'comp_unpublished_day' : 'comp_published_day'))}>{t(info && info.published ? 'comp_oop_unpublish' : 'comp_oop_publish')}</button>
        </span>
      </div>
      <PublicLink t={t} />
      {sm && smDraw ? (
        <SelBar
          key={`${sm.id}-${sm.day}-${sm.start}-${sm.dur}`} t={t} d={smDraw} m={sm} durs={s.durs} preset={s.oopDur}
          onSave={async (start, dur) => { const r = await run('POST', '/api/staff/comp/oop', { match: sm.id, day: sm.day, court: sm.court, start, dur }, t('comp_saved')); if (r) setSel(null); }}
          onResult={() => { setSel(null); onMatch(sm); }}
          onClear={() => { setSel(null); place(sm, null); }}
          onCancel={() => setSel(null)}
        />
      ) : null}
      <div className="oe">
        <aside className="card oe__side" data-un={t('comp_unschedule')}>
          <h3 className="h3">{t('comp_unsched', { n: todo.length })}</h3>
          <label className="field oe__dur"><span>{t('comp_dur_next')}</span>
            <select value={s.oopDur} onChange={(e) => run('POST', '/api/staff/comp/oop/dur', { dur: Number(e.target.value) }, t('comp_dur_saved', { dur: durText(Number(e.target.value)) }))}>
              {s.durs.map((x) => <option key={x} value={x}>{durText(x)}</option>)}
            </select>
          </label>
          {drawn.length > 1 ? (
            <select className="oe__only" value={only} onChange={(e) => setOnly(Number(e.target.value))} aria-label={t('comp_all_draws')}>
              <option value={0}>{t('comp_all_draws')}</option>
              {drawn.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          ) : null}
          {todo.length === 0 ? <p className="muted small">{t('comp_unsched_none')}</p> : (
            <div className="oe__list">
              {todo.map((m) => {
                const d = drawsById.get(m.draw);
                const emap = emapOf(d);
                return (
                  <button key={m.id} type="button" className={`tm-chip tm-chip--drag cs-chip${sel === m.id ? ' tm-chip--sel' : ''}`} style={{ '--dc': drawColor(d) }}
                    onPointerDown={(e) => drag(e, m, `${drawCode(d)} · ${sideName(t, d, m, 1, emap)} – ${sideName(t, d, m, 2, emap)}`)}
                    onClick={() => edit.pick(m)}>
                    <small><b className="cs-dc">{drawCode(d)}</b> {matchLabel(t, d, m)}</small>
                    <span>{sideName(t, d, m, 1, emap)} <em>{t('comp_vs')}</em> {sideName(t, d, m, 2, emap)}</span>
                  </button>
                );
              })}
            </div>
          )}
          <p className="muted small cs-drop">{t('comp_drop_here')}</p>
        </aside>
        <div className="oe__main">
          <p className="muted small">{t('comp_oop_help')}</p>
          {drawn.length ? (
            <div className="oe__legend" role="group" aria-label={t('comp_legend')}>
              {drawn.map((d) => (
                <button key={d.id} type="button" className={`oe__lg${only === d.id ? ' on' : ''}`} style={{ '--dc': drawColor(d) }} aria-pressed={only === d.id} onClick={() => setOnly(only === d.id ? 0 : d.id)}>
                  <b>{drawCode(d)}</b>{d.name}
                </button>
              ))}
            </div>
          ) : null}
          {info ? <OopBoard t={t} from={from} to={to} matches={dayMatches} drawsById={drawsById} edit={edit} only={only} /> : null}
          <DayHours key={`${day}-${info ? info.from : ''}-${info ? info.to : ''}`} t={t} day={day} info={info} run={run} />
        </div>
      </div>
    </>
  );
}

// Jogo selecionado: hora de início e duração (se já está no calendário), resultado, tirar da ordem
function SelBar({ t, d, m, durs, preset, onSave, onResult, onClear, onCancel }) {
  const [st, setSt] = useState(m.day ? hhmm(m.start) : '');
  const [du, setDu] = useState(m.dur || preset);
  const opts = durs.includes(du) ? durs : [...durs, du].sort((a, b) => a - b);
  return (
    <div className="cs-selbar" role="status">
      <span>{t('comp_sel', { what: matchLabel(t, d, m) })}</span>
      {m.day ? (
        <form className="row row--tight cs-selbar__f" onSubmit={(e) => { e.preventDefault(); const v = toMin(st); if (v != null) onSave(v, du); }}>
          <label className="field field--inline"><span>{t('comp_start')}</span><input type="time" step="300" value={st} onChange={(e) => setSt(e.target.value)} required /></label>
          <label className="field field--inline"><span>{t('comp_dur')}</span>
            <select value={du} onChange={(e) => setDu(Number(e.target.value))}>{opts.map((x) => <option key={x} value={x}>{durText(x)}</option>)}</select>
          </label>
          <button type="submit" className="btn btn--small btn--main">{t('comp_save')}</button>
        </form>
      ) : <small className="muted">{t('comp_tap_cell')}</small>}
      <span className="row row--tight">
        <button type="button" className="btn btn--small" onClick={onResult}>{t('comp_result')}</button>
        {m.day ? <button type="button" className="btn btn--small" onClick={onClear}>{t('comp_unschedule')}</button> : null}
        <button type="button" className="btn btn--small" onClick={onCancel}>{t('comp_cancel')}</button>
      </span>
    </div>
  );
}

// Horário do dia no calendário (das … às …)
function DayHours({ t, day, info, run }) {
  const [a, setA] = useState(info ? hhmm(info.from) : '09:00');
  const [b, setB] = useState(info ? hhmm(info.to) : '21:00');
  return (
    <details className="card cs-rows">
      <summary>{t('comp_oop_hours', { from: info ? hhmm(info.from) : '', to: info ? hhmm(info.to) : '' })}</summary>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = toMin(a); const z = toMin(b); if (f != null && z != null) run('POST', '/api/staff/comp/oop/hours', { day, from: Math.floor(f / 15) * 15, to: Math.ceil(z / 15) * 15 }, t('comp_saved')); }}>
        <label className="field field--inline"><span>{t('comp_from')}</span><input type="time" step="900" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="field field--inline"><span>{t('comp_to')}</span><input type="time" step="900" value={b} onChange={(e) => setB(e.target.value)} /></label>
        <button type="submit" className="btn btn--small">{t('comp_save')}</button>
      </form>
    </details>
  );
}

// ----- Resultados: lista dos jogos (por jogar / terminados)
function MatchesTab({ t, lang, s, onMatch }) {
  const [f, setF] = useState('todo');
  const drawn = s.draws.filter((d) => d.status === 'drawn');
  const items = drawn.flatMap((d) => d.matches.filter((m) => m.outcome !== 'bye').map((m) => ({ d, m })))
    // por jogar: só os jogos que já têm os dois lados
    .filter(({ m }) => (f === 'done' ? played(m) : !played(m) && m.e1 && m.e2))
    .sort((a, b) => (a.m.day || '9999').localeCompare(b.m.day || '9999') || (a.m.start ?? 9999) - (b.m.start ?? 9999) || (a.m.court || 0) - (b.m.court || 0) || a.d.id - b.d.id || a.m.round - b.m.round || a.m.idx - b.m.idx);
  return (
    <>
      <div className="row row--between">
        <div className="seg">
          {['todo', 'done'].map((k) => <button key={k} type="button" className={f === k ? 'on' : ''} onClick={() => setF(k)}>{t(k === 'todo' ? 'comp_m_todo' : 'comp_m_done')}</button>)}
        </div>
        <button type="button" className="btn btn--small" onClick={() => printResults(t, lang, drawn)}>{t('comp_pdf_results')}</button>
      </div>
      {items.length === 0 ? <p className="card muted">{t('comp_m_none')}</p> : (
        <section className="card cm-list">
          {items.map(({ d, m }) => <MatchRow key={m.id} t={t} lang={lang} d={d} m={m} emap={emapOf(d)} showDraw onClick={() => onMatch(m)} />)}
        </section>
      )}
    </>
  );
}

// ----- Arbitragem: códigos do juiz-árbitro e dos árbitros (só o diretor)
function RefsTab({ t, s, run, showToast }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('arb');
  const link = `${location.origin}${href('/arbitragem')}`;
  const msg = (r) => t('comp_ref_msg', { name: r.name.split(' ')[0], torneio: tc.name, role: t(r.role === 'ja' ? 'comp_ref_ja' : 'comp_ref_arb').toLowerCase(), link, code: r.code });
  async function copy(r) {
    try { await navigator.clipboard.writeText(msg(r)); showToast(t('comp_copied')); } catch { showToast(msg(r)); }
    run('POST', `/api/staff/comp/refs/${r.id}/invited`, {});
  }
  return (
    <>
      <form className="card" onSubmit={async (e) => { e.preventDefault(); if (name.trim() && await run('POST', '/api/staff/comp/refs', { name, role }, t('comp_added'))) setName(''); }}>
        <h2 className="h3">{t('comp_refs_title')}</h2>
        <p className="muted small">{t('comp_refs_help')}</p>
        <p className="g-url"><a href={link} target="_blank" rel="noopener">{link}</a></p>
        <label className="field"><span>{t('comp_ref_name')}</span><input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="seg">
          {['ja', 'arb'].map((k) => <button key={k} type="button" className={role === k ? 'on' : ''} onClick={() => setRole(k)}>{t(k === 'ja' ? 'comp_ref_ja' : 'comp_ref_arb')}</button>)}
        </div>
        <button type="submit" className="btn btn--main" disabled={!name.trim()}>{t('comp_ref_add')}</button>
      </form>
      <section className="card">
        {s.refs.length === 0 ? <p className="muted">{t('comp_ref_none')}</p> : (
          <ul className="cr-list">
            {s.refs.map((r) => (
              <li key={r.id} className={r.active ? '' : 'muted'}>
                <div>
                  <b>{r.name}</b> <span className="chip">{t(r.role === 'ja' ? 'comp_ref_ja' : 'comp_ref_arb')}</span>{!r.active ? <span className="chip chip--no">{t('comp_ref_off')}</span> : null}
                  <p className="plist__code">{r.code}</p>
                  <small className="muted">{t(r.firstLogin ? 'comp_ref_in' : 'comp_ref_never')}</small>
                </div>
                <div className="row row--tight">
                  <button type="button" className="btn btn--small" onClick={() => copy(r)}>{t('comp_copy')}</button>
                  <a className="btn btn--small btn--wa" href={`https://wa.me/?text=${encodeURIComponent(msg(r))}`} target="_blank" rel="noopener" onClick={() => run('POST', `/api/staff/comp/refs/${r.id}/invited`, {})}>{t('comp_ref_wa')}</a>
                  <button type="button" className="btn btn--small" onClick={() => run('PATCH', `/api/staff/comp/refs/${r.id}`, { active: !r.active }, t('comp_saved'))}>{t(r.active ? 'comp_ref_deactivate' : 'comp_ref_activate')}</button>
                  <Confirm label={t('comp_ref_newcode')} sure={t('comp_ref_newcode_sure')} onDo={() => run('PATCH', `/api/staff/comp/refs/${r.id}`, { newCode: true }, t('comp_saved'))} />
                  <Confirm label={t('comp_ref_del')} sure={t('comp_ref_del_sure')} onDo={() => run('DELETE', `/api/staff/comp/refs/${r.id}`, null, t('comp_saved'))} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

// ----- Informação do torneio (pública; só o diretor muda)
function InfoTab({ t, s, run }) {
  const F = ['dates', 'venue', 'surface', 'ja', 'director', 'balls', 'deadline', 'price', 'contact'];
  const [f, setF] = useState(() => ({ ...Object.fromEntries(F.map((k) => [k, ''])), rules: '', ...(s.info || {}) }));
  const link = `${location.origin}${href('/prova')}`;
  return (
    <form className="card ci-form" onSubmit={(e) => { e.preventDefault(); run('POST', '/api/staff/comp/info', f, t('comp_saved')); }}>
      <h2 className="h3">{t('comp_info_title')}</h2>
      <p className="muted small">{t('comp_info_help')}</p>
      <p className="g-url">{t('comp_public_page')}: <a href={link} target="_blank" rel="noopener">{link}</a></p>
      <div className="g-courts">
        {F.map((k) => <label key={k} className="field"><span>{t(`comp_i_${k}`)}</span><input maxLength={160} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
      </div>
      <label className="field"><span>{t('comp_i_rules')}</span><textarea rows={8} maxLength={8000} value={f.rules || ''} onChange={(e) => setF({ ...f, rules: e.target.value })} /></label>
      <button type="submit" className="btn btn--main">{t('comp_save')}</button>
    </form>
  );
}
