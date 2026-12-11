// PDF / impressão da competição (pedido do Luís a 8/12/2026): quadros, ordem de jogos e resultados numa página
// branca, pronta a imprimir ou a guardar em PDF (no Chrome: «Destino» › «Guardar como PDF»).
import { hhmm, dayLabel, courtLabel } from './i18n.js';
import { COURTS, tc } from './torneio.js';

import { ename, eclub, sideName, scoreOf, roundMatch, shortNo, matchLabel, drawColor, drawCode } from './comp.jsx';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const letter = (g) => String.fromCharCode(65 + g);
const played = (m) => ['score', 'wo', 'ret'].includes(m.outcome);
function roundName(t, d, round) {
  if (d.kind === 'rr') return t('comp_jornada', { n: round });
  const left = d.size / 2 ** (round - 1);
  return left === 2 ? t('comp_r_final') : left === 4 ? t('comp_r_sf') : left === 8 ? t('comp_r_qf') : left === 16 ? t('comp_r_16') : t('comp_r_n', { n: left });
}
const side = (t, d, m, k, emap) => sideName(t, d, m, k, emap);

const CSS = `
*{box-sizing:border-box} body{margin:0;font-family:Montserrat,Arial,Helvetica,sans-serif;color:#111;background:#fff;font-size:11px}
.pg{padding:0}
.hd{display:flex;align-items:center;gap:14px;border-bottom:2px solid #c8895a;padding-bottom:8px;margin-bottom:10px}
.hd img{height:42px}
.hd h1{font-size:16px;margin:0}
.hd p{margin:2px 0 0;color:#555;font-size:11px}
.hd .ti{margin-left:auto;text-align:right}
.hd .ti b{display:block;font-size:14px;color:#8a5a33}
h2{font-size:13px;margin:12px 0 6px;color:#8a5a33}
.muted{color:#666}
.br{display:flex;gap:8px}
.col{flex:1 1 0;min-width:0;display:flex;flex-direction:column}
.rt{font-size:9px;font-weight:700;text-transform:uppercase;color:#8a5a33;padding-bottom:4px}
.ms{height:var(--h);display:flex;flex-direction:column;justify-content:space-around}
.m{border:1px solid #bbb;border-radius:4px;padding:2px 4px;break-inside:avoid}
.s{display:flex;gap:4px;align-items:baseline;white-space:nowrap;overflow:hidden;font-size:var(--fs)}
.s .n{overflow:hidden;text-overflow:ellipsis}
.s small{color:#777;font-size:.82em;overflow:hidden;text-overflow:ellipsis}
.s.w .n{font-weight:800}
.s.x .n{color:#999;font-style:italic}
.sd{font-size:.8em;font-weight:800;color:#8a5a33;border:1px solid #c8895a;border-radius:3px;padding:0 2px}
.sc{font-size:calc(var(--fs) * .9);font-weight:700;color:#1d6b3f}
.wh{font-size:calc(var(--fs) * .85);color:#666}
.ch{border:2px solid #c8895a;border-radius:4px;padding:6px;font-weight:800;text-align:center}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #bbb;padding:4px 5px;text-align:center;vertical-align:middle}
th{background:#f3ece6;font-size:10px}
td.l{text-align:left}
.grps{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.g{break-inside:avoid}
.oop td{height:48px;font-size:10px}
.oop .d{display:block;font-size:8.5px;color:#8a5a33;font-weight:700}
.oop .w,.res .w{font-weight:800}
.oop em,.res em{color:#777;font-style:normal;font-size:.9em}
.res td{font-size:10.5px}
.m{position:relative}
.no{position:absolute;right:6px;top:-6px;font-size:8px;line-height:10px;font-weight:800;color:#8a5a33;background:#fff;padding:0 2px}
@media screen{.pg{padding:16px;max-width:1400px;margin:0 auto}}
.oc{display:grid;gap:8px}
.ocol{border:1px solid #bbb;border-radius:6px;overflow:hidden;break-inside:avoid}
.och{background:#f3ece6;font-weight:800;text-align:center;padding:5px;font-size:12px;border-bottom:1px solid #bbb}
.om{display:flex;flex-direction:column;align-items:center;text-align:center;padding:6px 4px;border-bottom:1px dashed #ccc;break-inside:avoid}
.om:last-child{border-bottom:0}
.om .oh{font-size:13px}
.om .d{font-size:8.5px;color:#8a5a33;font-weight:700;margin-bottom:2px}
.om .w{font-weight:800}
.om em{color:#777;font-style:normal;font-size:9px}
.osc{color:#1d6b3f;font-size:10.5px}
.note{margin-top:10px;border:1px solid #c8895a;border-radius:6px;padding:6px 10px;font-size:11px;background:#fff7f0}
.note p{margin:2px 0}
.ft{margin-top:10px;border-top:1px solid #ddd;padding-top:4px;font-size:9px;color:#777;display:flex;justify-content:space-between}
@media print{.np{display:none}}
.np{margin:0 0 10px;padding:8px;background:#fff7f0;border:1px solid #c8895a;border-radius:6px;font-size:12px}
.np button{font:inherit;font-weight:700;padding:6px 12px;border-radius:6px;border:1px solid #8a5a33;background:#c8895a;color:#111;cursor:pointer;margin-right:8px}
`;

function page(t, lang, title, sub, body, landscape) {
  const logo = `${location.origin}/img/lpj-logo.png`;
  const venue = [tc.venue, tc.days && tc.days.length ? `${dayLabel(tc.days[0], lang).full} – ${dayLabel(tc.days[tc.days.length - 1], lang).full}` : ''].filter(Boolean).join(' · ');
  const now = new Date().toLocaleString(lang === 'en' ? 'en-GB' : 'pt-PT', { timeZone: tc.tz || 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' });
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'pt-PT'}"><head><meta charset="utf-8"><title>${esc(`${title} · ${tc.name}`)}</title>
<style>@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:10mm}${CSS}</style></head><body><div class="pg">
<div class="np">${esc(t('comp_print_help'))}<br><br><button onclick="window.print()">${esc(t('comp_print_now'))}</button></div>
<div class="hd"><img src="${logo}" alt="LPJ Sports"><div><h1>${esc(tc.name)}</h1><p>${esc(venue)}</p></div><div class="ti"><b>${esc(title)}</b>${sub ? `<span class="muted">${esc(sub)}</span>` : ''}</div></div>
${body}
<div class="ft"><span>LPJ Tournament Desk · lpjsports.pt</span><span>${esc(t('comp_print_at', { when: now }))}</span></div>
</div><script>window.addEventListener('load',function(){setTimeout(function(){window.print()},350)})</script></body></html>`;
}

function open(html) {
  const w = window.open('', '_blank');
  if (w) { w.document.open(); w.document.write(html); w.document.close(); w.focus(); return; }
  // sem janela nova (bloqueada): imprime por uma moldura escondida
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html.replace(/<script>[\s\S]*?<\/script>/, '')); f.contentDocument.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 500);
}

function koHtml(t, lang, d) {
  const emap = new Map(d.entries.map((e) => [e.id, e]));
  const R = Math.max(1, Math.round(Math.log2(d.size || 2)));
  const first = (d.size || 2) / 2;
  const slot = Math.min(46, Math.floor(640 / first)); // altura de cada jogo da 1.ª ronda, para caber numa folha
  const fs = slot < 26 ? 7.5 : slot < 36 ? 8.5 : 10;
  const clubs = slot >= 36;
  const sideHtml = (m, k) => {
    const id = k === 1 ? m.e1 : m.e2;
    const e = id ? emap.get(id) : null;
    const w = m.winner && m.winner === id;
    return `<div class="s${w ? ' w' : ''}${!e ? ' x' : ''}">${e && e.seed ? `<span class="sd">${e.seed}</span>` : ''}<span class="n">${esc(side(t, d, m, k, emap))}</span>${clubs && e && eclub(e) ? `<small>${esc(eclub(e))}</small>` : ''}</div>`;
  };
  let out = `<div class="br" style="--h:${first * slot}px;--fs:${fs}px">`;
  for (let r = 1; r <= R; r++) {
    const ms = d.matches.filter((m) => m.round === r).sort((a, b) => a.idx - b.idx);
    out += `<div class="col"><div class="rt">${esc(roundName(t, d, r))}</div><div class="ms">`;
    for (const m of ms) {
      const sc = scoreOf(t, m);
      const when = !sc && m.day ? `${dayLabel(m.day, lang).wd} ${dayLabel(m.day, lang).d} · ${hhmm(m.start)} · ${t('comp_c', { n: m.court })}` : '';
      const no = m.outcome !== 'bye' ? `<span class="no">${esc(shortNo(t, d, m.round, m.idx))}</span>` : '';
      out += `<div class="m">${no}${sideHtml(m, 1)}${sideHtml(m, 2)}${sc ? `<div class="sc">${esc(sc)}</div>` : when ? `<div class="wh">${esc(when)}</div>` : ''}</div>`;
    }
    out += '</div></div>';
  }
  const fin = d.matches.find((m) => m.round === R);
  const champ = fin && fin.winner ? emap.get(fin.winner) : null;
  out += `<div class="col" style="flex:.7 1 0"><div class="rt">${esc(t('comp_champion'))}</div><div class="ms"><div class="ch">${esc(champ ? ename(champ) : '—')}</div></div></div></div>`;
  return out;
}

function rrHtml(t, d) {
  const emap = new Map(d.entries.map((e) => [e.id, e]));
  const groups = (d.layout && d.layout.groups) || [];
  let out = '<div class="grps">';
  groups.forEach((ids, g) => {
    const tab = (d.standings && d.standings[g]) || ids.map((id) => ({ entry: id, played: 0, won: 0, lost: 0, setsW: 0, setsL: 0, gamesW: 0, gamesL: 0 }));
    out += `<div class="g"><h2>${esc(t('comp_group', { g: letter(g) }))}</h2><table><tr><th>#</th><th class="l"></th><th>${esc(t('comp_st_p'))}</th><th>${esc(t('comp_st_w'))}</th><th>${esc(t('comp_st_l'))}</th><th>${esc(t('comp_st_sets'))}</th><th>${esc(t('comp_st_games'))}</th></tr>`;
    tab.forEach((r, i) => {
      const e = emap.get(r.entry);
      out += `<tr><td>${i + 1}</td><td class="l"><b>${esc(ename(e))}</b>${e && eclub(e) ? ` <span class="muted">· ${esc(eclub(e))}</span>` : ''}</td><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td>${r.setsW}-${r.setsL}</td><td>${r.gamesW}-${r.gamesL}</td></tr>`;
    });
    out += '</table><table class="res" style="margin-top:6px">';
    for (const m of d.matches.filter((x) => x.grp === g).sort((a, b) => a.round - b.round || a.idx - b.idx)) {
      const w1 = m.winner && m.winner === m.e1; const w2 = m.winner && m.winner === m.e2;
      out += `<tr><td style="width:22%">${esc(roundName(t, d, m.round))}</td><td class="l"><span class="${w1 ? 'w' : ''}">${esc(side(t, d, m, 1, emap))}</span> <em>${esc(t('comp_vs'))}</em> <span class="${w2 ? 'w' : ''}">${esc(side(t, d, m, 2, emap))}</span></td><td style="width:22%">${esc(scoreOf(t, m))}</td></tr>`;
    }
    out += '</table></div>';
  });
  return `${out}</div>`;
}

// Quadro (eliminatória ou grupos)
export function printDraw(t, lang, d) {
  const sub = [t(d.pairs ? 'comp_doubles' : 'comp_singles'), d.format].filter(Boolean).join(' · ');
  open(page(t, lang, d.name, sub, (d.kind === 'rr' ? rrHtml(t, d) : koHtml(t, lang, d)) + noteHtml(d.note), d.kind === 'ko'));
}

// Ordem de jogos de um dia: uma coluna por campo, os jogos pela hora de início (até 6 campos por fila)
const noteHtml = (txt) => (txt ? `<div class="note">${String(txt).split('\n').filter((l) => l.trim()).map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : '');
export function printOop(t, lang, day, matches, drawsById, note) {
  const by = COURTS.map((c) => [c, matches.filter((m) => m.court === c && drawsById.get(m.draw)).sort((a, b) => a.start - b.start)]).filter(([, ms]) => ms.length);
  let out = `<div class="oc" style="grid-template-columns:repeat(${Math.max(1, Math.min(6, by.length))},1fr)">`;
  for (const [c, ms] of by) {
    out += `<div class="ocol"><div class="och">${esc(courtLabel(t, c))}</div>`;
    for (const m of ms) {
      const d = drawsById.get(m.draw);
      const emap = new Map(d.entries.map((e) => [e.id, e]));
      const w1 = m.winner && m.winner === m.e1; const w2 = m.winner && m.winner === m.e2;
      out += `<div class="om" style="border-left:5px solid ${drawColor(d)}"><b class="oh">${esc(hhmm(m.start))}</b><span class="d"><b>${esc(drawCode(d))}</b> · ${esc(matchLabel(t, d, m))}</span><span class="${w1 ? 'w' : ''}">${esc(side(t, d, m, 1, emap))}</span><em>${esc(t('comp_vs'))}</em><span class="${w2 ? 'w' : ''}">${esc(side(t, d, m, 2, emap))}</span>${played(m) ? `<b class="osc">${esc(scoreOf(t, m))}</b>` : ''}</div>`;
    }
    out += '</div>';
  }
  out += '</div>';
  if (!by.length) out = `<p class="muted">${esc(t('comp_p_no_oop'))}</p>`;
  open(page(t, lang, t('comp_t_oop'), dayLabel(day, lang).full, out + noteHtml(note), by.length > 3));
}

// Resultados: todos os jogos terminados, por quadro e por ronda
export function printResults(t, lang, draws) {
  let out = '';
  for (const d of draws) {
    const emap = new Map(d.entries.map((e) => [e.id, e]));
    const ms = d.matches.filter(played).sort((a, b) => a.grp - b.grp || a.round - b.round || a.idx - b.idx);
    if (!ms.length) continue;
    out += `<h2>${esc(d.name)}</h2><table class="res"><tr><th style="width:24%"></th><th class="l"></th><th style="width:20%">${esc(t('comp_result'))}</th><th style="width:20%">${esc(t('comp_when'))}</th></tr>`;
    for (const m of ms) {
      const lab = roundMatch(t, d, m);
      const w1 = m.winner === m.e1; const w2 = m.winner === m.e2;
      const when = m.day ? `${dayLabel(m.day, lang).wd} ${dayLabel(m.day, lang).d} · ${hhmm(m.start)} · ${t('comp_c', { n: m.court })}` : '';
      out += `<tr><td>${esc(lab)}</td><td class="l"><span class="${w1 ? 'w' : ''}">${esc(side(t, d, m, 1, emap))}</span> <em>${esc(t('comp_vs'))}</em> <span class="${w2 ? 'w' : ''}">${esc(side(t, d, m, 2, emap))}</span></td><td><b>${esc(scoreOf(t, m))}</b></td><td>${esc(when)}</td></tr>`;
    }
    out += '</table>';
  }
  if (!out) out = `<p class="muted">${esc(t('comp_m_none'))}</p>`;
  open(page(t, lang, t('comp_t_matches'), '', out, false));
}
