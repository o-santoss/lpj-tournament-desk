// Contabilidade (só para a direção): faturas pagas com data, valor e motivo, e o resumo por motivo.
// Pede um código próprio, que fica só neste separador do navegador (sai quando se fecha).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice } from './ui.jsx';

const eur = (c) => `${(c / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const ptDate = (d) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
function parseAmount(v) {
  let s = String(v ?? '').replace(/[\s€]/g, '');
  if (!s) return NaN;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
function parseDate(v, year) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return '';
  const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(year);
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
// Fotografia: reduz no telemóvel antes de enviar (lado maior até 1600 px, JPEG), para caber e carregar depressa.
const MAX_FILE = 1_850_000;
const asDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
async function prepareFile(file) {
  if (file.type === 'application/pdf') return { name: file.name, file: await asDataUrl(file) };
  if (!/^image\//.test(file.type)) throw { code: 'acc_file_invalid', params: {} };
  const bmp = await createImageBitmap(file);
  let out = '';
  for (const [side, q] of [[1600, 0.75], [1400, 0.6], [1100, 0.5]]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    out = cv.toDataURL('image/jpeg', q);
    if (out.length < 700_000) break;
  }
  return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', file: out };
}

// Lê um ficheiro de Excel (.xlsx) sem bibliotecas: é um zip com XML lá dentro. Devolve as linhas da primeira folha.
async function readXlsx(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  const dec = new TextDecoder();
  let e = buf.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e -= 1;
  if (e < 0) throw { code: 'acc_xlsx_invalid', params: {} };
  const files = {};
  let off = dv.getUint32(e + 16, true);
  for (let i = 0; i < dv.getUint16(e + 10, true); i += 1) {
    const nl = dv.getUint16(off + 28, true);
    files[dec.decode(buf.subarray(off + 46, off + 46 + nl))] = { method: dv.getUint16(off + 10, true), size: dv.getUint32(off + 20, true), at: dv.getUint32(off + 42, true) };
    off += 46 + nl + dv.getUint16(off + 30, true) + dv.getUint16(off + 32, true);
  }
  async function text(name) {
    const f = files[name];
    if (!f) return '';
    const start = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true);
    const raw = buf.subarray(start, start + f.size);
    if (f.method === 0) return dec.decode(raw);
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const shared = [...xml(await text('xl/sharedStrings.xml') || '<sst/>').getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((x) => x.textContent).join(''));
  const sheet = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  if (!sheet) throw { code: 'acc_xlsx_invalid', params: {} };
  const rows = [];
  for (const r of xml(await text(sheet)).getElementsByTagName('row')) {
    const row = [];
    for (const c of r.getElementsByTagName('c')) {
      const col = (c.getAttribute('r') || '').replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0];
      let val = v ? v.textContent : '';
      if (t === 's') val = shared[Number(val)] || '';
      else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
      row[col < 0 ? row.length : col] = val;
    }
    rows.push(Array.from(row, (x) => (x == null ? '' : String(x).trim())));
  }
  return rows;
}
// Linhas da folha → texto «data ⇥ valor ⇥ motivo ⇥ descrição» (as datas do Excel vêm como número de dias)
function rowsToText(rows) {
  return rows.filter((r) => r.some(Boolean)).map((r) => {
    const c = [...r];
    const n = Number(c[0]);
    if (c[0] && Number.isFinite(n) && n > 30000 && n < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
      c[0] = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    }
    if (c[1] && /^-?\d+(\.\d+)?$/.test(c[1])) c[1] = (Math.round(Number(c[1]) * 100) / 100).toFixed(2).replace('.', ',');
    return c.slice(0, 4).join('\t');
  }).join('\n');
}

// «data:…;base64,…» → bytes e tipo
function dataUrlBytes(u) {
  const [head, b64] = u.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: head.slice(5, head.indexOf(';')) };
}
// Ficheiro .zip sem compressão (as fotografias já vêm comprimidas): chega para juntar tudo num só ficheiro
function makeZip(files) {
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = crcT[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const enc = new TextEncoder();
  const parts = []; const central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const c = crc(f.bytes);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true);
    h.setUint32(18, f.bytes.length, true); h.setUint32(22, f.bytes.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, f.bytes);
    const d = new DataView(new ArrayBuffer(46));
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true); d.setUint32(16, c, true);
    d.setUint32(20, f.bytes.length, true); d.setUint32(24, f.bytes.length, true); d.setUint16(28, name.length, true); d.setUint32(42, off, true);
    central.push(new Uint8Array(d.buffer), name);
    off += 30 + name.length + f.bytes.length;
  }
  const size = central.reduce((n, x) => n + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'fatura';

const ss = {
  get() { try { return sessionStorage.getItem('mlo_acc_code') || ''; } catch { return ''; } },
  set(v) { try { if (v) sessionStorage.setItem('mlo_acc_code', v); else sessionStorage.removeItem('mlo_acc_code'); } catch { /* fica só em memória */ } },
};

export function AccTab({ t, today, showToast }) {
  const [code, setCode] = useState(ss.get);
  const [typed, setTyped] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const blank = { date: today, amount: '', category: '', note: '', pay: '' };
  const [cashF, setCashF] = useState(null); // edição do dinheiro que entrou: { amount, note }
  const [f, setF] = useState(blank);
  const [paste, setPaste] = useState('');
  const [armed, setArmed] = useState(null);
  const [filter, setFilter] = useState('');
  const [file, setFile] = useState(null);
  const [prog, setProg] = useState('');
  const [print, setPrint] = useState(null); // anexos carregados para o relatório impresso
  const [seen, setSeen] = useState(null); // ficheiro aberto: { name, file, url }
  const [inv, setInv] = useState(null); // PDF com todas as faturas: { url, n, pages, failed }
  const [multa, setMulta] = useState(null); // multa (fines deductions) a mudar num prémio: { id, v }

  const call = useCallback(async (method, path, body, c) => {
    let tok = '';
    try { tok = localStorage.getItem('mlo_staff_token') || ''; } catch { tok = ''; }
    let r;
    try {
      r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, 'X-Acc-Code': c }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw { code: 'network', params: {} }; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw j.error || { code: 'server_error', params: {} };
    return j;
  }, []);

  const run = useCallback(async (method, path, body, okText) => {
    setBusy(true); setErr('');
    try {
      const j = await call(method, path, body, code);
      if (j.acc) setData(j);
      if (okText) showToast(typeof okText === 'function' ? okText(j) : okText);
      return j;
    } catch (e) {
      if (e.code === 'acc_bad_code') { ss.set(''); setCode(''); setData(null); }
      setErr(t.err(e));
      return null;
    } finally { setBusy(false); }
  }, [call, code, showToast, t]);

  useEffect(() => { if (code && !data) run('GET', '/api/staff/acc'); }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => {
    const m = new Map();
    for (const x of data ? data.items : []) m.set(x.category, (m.get(x.category) || 0) + x.amountCents);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [data]);
  const total = totals.reduce((s, x) => s + x[1], 0);

  if (!code || !data) {
    return (
      <form className="card login" onSubmit={(e) => { e.preventDefault(); const c = typed.trim(); if (c) { ss.set(c); setCode(c); setTyped(''); } }}>
        <label htmlFor="acc-code">{t('acc_code_label')}</label>
        <input id="acc-code" type="password" inputMode="numeric" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="••••" />
        {err ? <Notice>{err}</Notice> : null}
        <button className="btn btn--main" type="submit" disabled={!typed.trim() || busy}>{busy ? t('entering') : t('enter')}</button>
        <p className="login__help">{t('acc_code_help')}</p>
      </form>
    );
  }

  async function attach(id, picked) {
    setBusy(true); setErr('');
    try {
      const prep = await prepareFile(picked);
      if (prep.file.length > MAX_FILE) throw { code: 'acc_file_too_large', params: {} };
      const j = await call('PUT', `/api/staff/acc/${id}/file`, prep, code);
      setData(j);
      showToast(t('acc_file_saved'));
      return true;
    } catch (e) { setErr(t.err(e && e.code ? e : { code: 'acc_file_invalid', params: {} })); return false; } finally { setBusy(false); }
  }
  async function add(e) {
    e.preventDefault();
    const fines = isPrize(f.category) && f.fines ? parseAmount(f.fines) : 0;
    const r = await run('POST', '/api/staff/acc', { items: [{ date: f.date, amountCents: parseAmount(f.amount), category: f.category, note: f.note, pay: f.pay, finesCents: fines || 0 }] }, t('acc_added'));
    if (!r) return;
    setF({ ...blank, date: f.date, category: f.category, pay: f.pay });
    if (file) { await attach(r.ids[0], file); setFile(null); }
  }
  async function open(x) {
    const r = await run('GET', `/api/staff/acc/${x.id}/file`);
    if (!r) return;
    // «data:…;base64,…» → ficheiro em memória (sem pedidos à rede)
    const [head, b64] = r.file.split(',');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: head.slice(5, head.indexOf(';')) });
    setSeen({ id: x.id, name: r.name || '', pdf: blob.type === 'application/pdf', url: URL.createObjectURL(blob), src: r.file });
  }
  function closeSeen() { if (seen) URL.revokeObjectURL(seen.url); setSeen(null); }
  async function pickSheet(picked) {
    setErr('');
    try {
      const txt = /\.xlsx$/i.test(picked.name) ? rowsToText(await readXlsx(picked)) : (await picked.text()).trim();
      setPaste(txt);
      showToast(t('acc_sheet_read', { n: txt ? txt.split('\n').length : 0 }));
    } catch (e) { setErr(t.err(e && e.code ? e : { code: 'acc_xlsx_invalid', params: {} })); }
  }
  function importPaste() {
    const year = today.slice(0, 4);
    const items = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const p = l.split(/\t|;/).map((x) => x.trim());
      return { date: parseDate(p[0], year), amountCents: parseAmount(p[1]), category: p[2] || '', note: p.slice(3).filter(Boolean).join(' · ') };
    }).filter((x) => x.date || !Number.isNaN(x.amountCents)); // a linha dos títulos (Data, Valor…) fica de fora
    run('POST', '/api/staff/acc', { items }, (j) => t('acc_added_n', { n: j.added })).then((r) => { if (r) setPaste(''); });
  }
  // Prémios (prize money): podem ter multa descontada (linha «Fines deductions» do recibo ITF)
  function isPrize(c) { return /^pr[ée]mios$|^prize money$/i.test(String(c || '').trim()); }
  function copyAll() {
    const rows = [...data.items].reverse().map((x) => [ptDate(x.date), (x.amountCents / 100).toFixed(2).replace('.', ','), x.category, x.note || ''].join('\t'));
    const sum = totals.map(([c, v]) => `${c}\t${(v / 100).toFixed(2).replace('.', ',')}`);
    const fl = data.fines && data.fines.cents ? ['', `${t('acc_fines_title')}\t${(data.fines.cents / 100).toFixed(2).replace('.', ',')}`] : [];
    const txt = [[t('acc_date'), t('acc_amount'), t('acc_category'), t('acc_note')].join('\t'), ...rows, '', t('acc_summary'), ...sum, `${t('acc_total')}\t${(total / 100).toFixed(2).replace('.', ',')}`, ...fl].join('\n');
    navigator.clipboard.writeText(txt).then(() => showToast(t('team_copied')), () => showToast(t('team_copy_failed')));
  }
  // Vai buscar todos os anexos (um de cada vez) para o ficheiro .zip ou para imprimir
  async function allFiles() {
    const out = new Map();
    for (const x of data.items.filter((i) => i.hasFile)) {
      setProg(t('acc_prog', { n: out.size + 1, total: data.items.filter((i) => i.hasFile).length }));
      const r = await call('GET', `/api/staff/acc/${x.id}/file`, null, code);
      out.set(x.id, r.file);
    }
    setProg('');
    return out;
  }
  const csvLine = (r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';');
  const money = (c) => (c / 100).toFixed(2).replace('.', ',');
  async function downloadAll() {
    setErr('');
    try {
      const files = await allFiles();
      const enc = new TextEncoder();
      const ordered = [...data.items].reverse();
      const fname = (x) => { const f = files.get(x.id); if (!f) return ''; const ty = dataUrlBytes(f).type; return `faturas/${x.date}_${String(x.id).padStart(3, '0')}_${slug(x.category)}.${ty === 'application/pdf' ? 'pdf' : ty === 'image/png' ? 'png' : 'jpg'}`; };
      const rows = [[t('acc_date'), t('acc_amount'), t('acc_category'), t('acc_note'), t('acc_file_col')], ...ordered.map((x) => [ptDate(x.date), money(x.amountCents), x.category, x.note || '', fname(x)])];
      const sum = [[t('acc_category'), t('acc_total')], ...totals.map(([c, v]) => [c, money(v)]), [t('acc_total'), money(total)]];
      const zip = [
        { name: 'contas.csv', bytes: enc.encode('\ufeff' + rows.map(csvLine).join('\r\n')) },
        { name: 'resumo.csv', bytes: enc.encode('\ufeff' + sum.map(csvLine).join('\r\n')) },
        ...ordered.filter((x) => files.has(x.id)).map((x) => ({ name: fname(x), bytes: dataUrlBytes(files.get(x.id)).bytes })),
      ];
      saveBlob(makeZip(zip), `contas-mlo-2026_${today}.zip`);
      showToast(t('acc_zip_done'));
    } catch (e) { setProg(''); setErr(t.err(e && e.code ? e : { code: 'server_error', params: {} })); }
  }
  async function printAll() {
    setErr('');
    try {
      const files = await allFiles();
      setPrint(files);
      setTimeout(() => { window.print(); }, 600);
    } catch (e) { setProg(''); setErr(t.err(e && e.code ? e : { code: 'server_error', params: {} })); }
  }
  // Todas as faturas (fotografias e PDF) num só PDF, para imprimir de uma vez
  async function printInvoices() {
    setErr('');
    try {
      const files = await allFiles();
      setProg(t('acc_inv_making'));
      if (!window.LPJFaturasPdf) {
        await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/faturas-pdf.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
      }
      const items = [...data.items].reverse().map((x, i) => ({ x, i })).filter(({ x }) => files.has(x.id)).map(({ x, i }) => {
        const f = dataUrlBytes(files.get(x.id));
        return { label: `#${i + 1} · ${ptDate(x.date)} · ${x.category} · ${eur(x.amountCents)}${x.note ? ` · ${x.note}` : ''}`, bytes: f.bytes, type: f.type };
      });
      const r = await window.LPJFaturasPdf(items);
      setProg('');
      setInv((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(r.blob), n: items.length, pages: r.pages, failed: r.failed }; });
    } catch (e) { setProg(''); setErr(t.err(e && e.code ? e : { code: 'server_error', params: {} })); }
  }
  const closeInv = () => setInv((old) => { if (old) URL.revokeObjectURL(old.url); return null; });
  const shown = filter ? data.items.filter((x) => x.category === filter) : data.items;

  return (
    <>
      {err ? <Notice>{err}</Notice> : null}
      <section className="card acc-cash">
        <div className="row row--between"><h2 className="h3">{t('acc_cash_title')}</h2><span className={`acc-total${data.cash.leftCents < 0 ? ' acc-neg' : ''}`}>{eur(data.cash.leftCents)}</span></div>
        <table className="acc-cash__t">
          <tbody>
            <tr><td>{t('acc_cash_in')}{data.cash.note ? <small>{data.cash.note}</small> : null}</td><td className="n">{eur(data.cash.inCents)}</td></tr>
            <tr><td>{t('acc_cash_spent')}</td><td className="n">− {eur(data.cash.spentCents)}</td></tr>
            <tr className="tot"><td>{t('acc_cash_left')}</td><td className="n">{eur(data.cash.leftCents)}</td></tr>
          </tbody>
        </table>
        <table className="acc-cash__t acc-cash__t--side">
          <tbody>
            <tr><td>{t('acc_cash_transfer')}<small>{t('acc_cash_transfer_note')}</small></td><td className="n">{eur(data.cash.transferCents)}</td></tr>
            {data.cash.unknownN ? <tr className="warn"><td>{t('acc_cash_unknown', { n: data.cash.unknownN })}<small>{t('acc_cash_unknown_note')}</small></td><td className="n">{eur(data.cash.unknownCents)}</td></tr> : null}
            <tr className="tot"><td>{t('acc_total_all')}</td><td className="n">{eur(total)}</td></tr>
          </tbody>
        </table>
        {cashF ? (
          <form className="tm-form" onSubmit={async (e) => { e.preventDefault(); const r = await run('POST', '/api/staff/acc/cash', { amountCents: parseAmount(cashF.amount), note: cashF.note }, t('saved')); if (r) setCashF(null); }}>
            <div className="tm-grid">
              <label className="field"><span>{t('acc_cash_in')}</span><input inputMode="decimal" value={cashF.amount} onChange={(e) => setCashF({ ...cashF, amount: e.target.value })} required /></label>
              <label className="field tm-wide"><span>{t('acc_note')}</span><input value={cashF.note} maxLength={200} onChange={(e) => setCashF({ ...cashF, note: e.target.value })} /></label>
            </div>
            <div className="row row--tight">
              <button type="submit" className="btn btn--small btn--main" disabled={busy || Number.isNaN(parseAmount(cashF.amount))}>{t('save')}</button>
              <button type="button" className="btn btn--small" onClick={() => setCashF(null)}>{t('team_cancel_edit')}</button>
            </div>
          </form>
        ) : <button type="button" className="btn btn--small" onClick={() => setCashF({ amount: (data.cash.inCents / 100).toFixed(2).replace('.', ','), note: data.cash.note })}>{t('acc_cash_edit')}</button>}
      </section>
      {data.fines ? (
        <section className="card acc-fines">
          <div className="row row--between"><h2 className="h3">{t('acc_fines_title')}</h2><span className="acc-total">{eur(data.fines.cents)}</span></div>
          <p className="muted small">{t('acc_fines_help')}</p>
          {data.fines.n ? (
            <ul className="acc-fines__list">
              {data.items.filter((x) => x.finesCents > 0).map((x) => (
                <li key={x.id}><span className="acc-date">{ptDate(x.date)}</span><span className="acc-what">{(x.note || x.category).replace(/^Prize money · /, '').split(' · ')[0]}</span><span className="acc-val">{eur(x.finesCents)}</span></li>
              ))}
            </ul>
          ) : <p className="muted small">{t('acc_fines_none')}</p>}
        </section>
      ) : null}
      <section className="card">
        <div className="row row--between"><h2 className="h3">{t('acc_summary')}</h2><span className="acc-total">{eur(total)}</span></div>
        {totals.length ? (
          <ul className="acc-sum">
            {totals.map(([c, v]) => (
              <li key={c}>
                <button type="button" className={`link${filter === c ? ' on' : ''}`} onClick={() => setFilter(filter === c ? '' : c)}>{c}</button>
                <span className="acc-bar"><span style={{ width: `${Math.max(2, Math.round((v / total) * 100))}%` }} /></span>
                <span className="acc-val">{eur(v)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted small">{t('acc_none')}</p>}
        <div className="row row--tight">
          <button type="button" className="btn btn--small btn--main" onClick={printAll} disabled={!data.items.length || !!prog}>{t('acc_print')}</button>
          <button type="button" className="btn btn--small btn--main" onClick={printInvoices} disabled={!data.items.some((i) => i.hasFile) || !!prog}>{t('acc_inv_print')}</button>
          <button type="button" className="btn btn--small" onClick={downloadAll} disabled={!data.items.length || !!prog}>{t('acc_zip')}</button>
          <button type="button" className="btn btn--small" onClick={copyAll} disabled={!data.items.length}>{t('acc_copy')}</button>
          <button type="button" className="btn btn--small" onClick={() => { ss.set(''); setCode(''); setData(null); }}>{t('acc_lock')}</button>
        </div>
      </section>

      <form className="card tm-form" onSubmit={add}>
        <h2 className="h3">{t('acc_new')}</h2>
        <div className="tm-grid">
          <label className="field"><span>{t('acc_date')}</span><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
          <label className="field"><span>{t('acc_amount')}</span><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0,00" required /></label>
          <label className="field tm-wide"><span>{t('acc_category')}</span>
            <input list="acc-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder={t('acc_category_ph')} required />
            <datalist id="acc-cats">{data.categories.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label className="field tm-wide"><span>{t('acc_note')}</span><input value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={t('acc_note_ph')} /></label>
          {isPrize(f.category) ? (
            <label className="field tm-wide"><span>{t('acc_fines_field')}</span><input inputMode="decimal" value={f.fines || ''} onChange={(e) => setF({ ...f, fines: e.target.value })} placeholder="0,00" /><small className="muted">{t('acc_fines_field_help')}</small></label>
          ) : null}
        </div>
        <fieldset className="seg">
          <legend>{t('acc_pay')}</legend>
          {[['cash', t('acc_pay_cash')], ['transfer', t('acc_pay_transfer')]].map(([k, lab]) => (
            <button key={k} type="button" className={f.pay === k ? 'on' : ''} aria-pressed={f.pay === k} onClick={() => setF({ ...f, pay: f.pay === k ? '' : k })}>{lab}</button>
          ))}
        </fieldset>
        <label className="field"><span>{t('acc_file')}</span>
          <input key={file ? 'f' : 'n'} type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0] || null)} />
        </label>
        <div className="acc-quick">{data.categories.slice(0, 9).map((c) => <button key={c} type="button" className={`pill${f.category === c ? ' on' : ''}`} onClick={() => setF({ ...f, category: c })}>{c}</button>)}</div>
        <button type="submit" className="btn btn--main" disabled={busy || Number.isNaN(parseAmount(f.amount)) || !f.category.trim()}>{t('acc_add')}</button>
      </form>

      <details className="card tools">
        <summary>{t('acc_paste_title')}</summary>
        <p className="muted small">{t('acc_paste_help')}</p>
        <label className="field"><span>{t('acc_sheet')}</span>
          <input type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={(e) => { if (e.target.files[0]) pickSheet(e.target.files[0]); e.target.value = ''; }} />
        </label>
        <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'12/11/2026\t125,50\tAlojamento\tHotel'} />
        <button type="button" className="btn btn--main" disabled={busy || !paste.trim()} onClick={importPaste}>{t('acc_paste_btn')}</button>
      </details>

      <section className="card">
        <div className="row row--between"><h2 className="h3">{t('acc_list')}{filter ? ` · ${filter}` : ''}</h2><span className="muted small">{t('acc_n', { n: shown.length })}</span></div>
        {shown.length ? (
          <ul className="acc-list">
            {shown.map((x) => (
              <li key={x.id}>
                <span className="acc-date">{ptDate(x.date)}</span>
                <span className="acc-what">{x.category}{x.note ? <small>{x.note}</small> : null}{x.finesCents ? <small className="acc-fine">{t('acc_fines_on_item', { v: eur(x.finesCents) })}</small> : null}</span>
                <span className="acc-val">{eur(x.amountCents)}</span>
                <span className="acc-acts">
                  <select className={`acc-pay acc-pay--${x.pay || 'none'}`} aria-label={t('acc_pay')} value={x.pay || ''} disabled={busy} onChange={(e) => run('PATCH', `/api/staff/acc/${x.id}`, { pay: e.target.value }, t('saved'))}>
                    <option value="">{t('acc_pay_none')}</option>
                    <option value="cash">{t('acc_pay_cash')}</option>
                    <option value="transfer">{t('acc_pay_transfer')}</option>
                  </select>
                  {x.hasFile ? <button type="button" className="btn btn--small" onClick={() => open(x)}>{t('acc_file_see')}</button> : (
                    <label className="btn btn--small acc-pick">{t('acc_file_add')}
                      <input type="file" accept="image/*,application/pdf" onChange={(e) => { if (e.target.files[0]) attach(x.id, e.target.files[0]); e.target.value = ''; }} />
                    </label>
                  )}
                {isPrize(x.category) ? <button type="button" className="btn btn--small" onClick={() => setMulta(multa && multa.id === x.id ? null : { id: x.id, v: x.finesCents ? (x.finesCents / 100).toFixed(2).replace('.', ',') : '' })}>{t('acc_fines_btn')}</button> : null}
                <button
                  type="button" className="btn btn--small btn--danger"
                  onClick={() => { if (armed === x.id) { setArmed(null); run('DELETE', `/api/staff/acc/${x.id}`, null, t('team_removed')); } else setArmed(x.id); }}
                >{armed === x.id ? t('shuttle_delete_confirm') : t('team_take_out')}</button>
                </span>
                {multa && multa.id === x.id ? (
                  <form className="acc-fine-edit" onSubmit={async (e) => { e.preventDefault(); const v = multa.v.trim() ? parseAmount(multa.v) : 0; const r = await run('PATCH', `/api/staff/acc/${x.id}`, { finesCents: v }, t('saved')); if (r) setMulta(null); }}>
                    <label className="field"><span>{t('acc_fines_field')}</span><input inputMode="decimal" value={multa.v} onChange={(e) => setMulta({ ...multa, v: e.target.value })} placeholder="0,00" /></label>
                    <button type="submit" className="btn btn--small btn--main" disabled={busy || (multa.v.trim() !== '' && Number.isNaN(parseAmount(multa.v)))}>{t('save')}</button>
                    <button type="button" className="btn btn--small" onClick={() => setMulta(null)}>{t('team_cancel_edit')}</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className="muted small">{t('acc_none')}</p>}
      </section>
      {prog ? <Notice kind="info">{prog}</Notice> : null}
      {print ? (
        <div className="acc-print">
          <h1>{t('acc_report_title')}</h1>
          <p>{t('acc_report_sub', { date: ptDate(today), n: data.items.length })}</p>
          <h2>{t('acc_cash_title')}</h2>
          <table>
            <tbody>
              <tr><td>{t('acc_cash_in')}{data.cash.note ? ` (${data.cash.note})` : ''}</td><td className="n">{eur(data.cash.inCents)}</td></tr>
              <tr><td>{t('acc_cash_spent')}</td><td className="n">− {eur(data.cash.spentCents)}</td></tr>
              <tr className="tot"><td>{t('acc_cash_left')}</td><td className="n">{eur(data.cash.leftCents)}</td></tr>
              <tr><td>{t('acc_cash_transfer')}</td><td className="n">{eur(data.cash.transferCents)}</td></tr>
              {data.cash.unknownN ? <tr><td>{t('acc_cash_unknown', { n: data.cash.unknownN })}</td><td className="n">{eur(data.cash.unknownCents)}</td></tr> : null}
              {data.fines && data.fines.cents ? <tr><td>{t('acc_fines_title')} ({t('acc_fines_print_note')})</td><td className="n">{eur(data.fines.cents)}</td></tr> : null}
            </tbody>
          </table>
          <h2>{t('acc_summary')}</h2>
          <table>
            <tbody>
              {totals.map(([c, v]) => <tr key={c}><td>{c}</td><td className="n">{eur(v)}</td></tr>)}
              <tr className="tot"><td>{t('acc_total')}</td><td className="n">{eur(total)}</td></tr>
            </tbody>
          </table>
          <h2>{t('acc_list')}</h2>
          <table>
            <thead><tr><th>#</th><th>{t('acc_date')}</th><th>{t('acc_category')}</th><th>{t('acc_note')}</th><th>{t('acc_pay')}</th><th className="n">{t('acc_amount')}</th></tr></thead>
            <tbody>
              {[...data.items].reverse().map((x, i) => <tr key={x.id}><td>{i + 1}</td><td>{ptDate(x.date)}</td><td>{x.category}</td><td>{x.note || ''}{x.finesCents ? ` · ${t('acc_fines_on_item', { v: eur(x.finesCents) })}` : ''}{x.hasFile && print.has(x.id) && dataUrlBytes(print.get(x.id)).type === 'application/pdf' ? ` (${t('acc_pdf_note')})` : ''}</td><td>{x.pay === 'cash' ? t('acc_pay_cash') : x.pay === 'transfer' ? t('acc_pay_transfer') : t('acc_pay_none')}</td><td className="n">{eur(x.amountCents)}</td></tr>)}
            </tbody>
          </table>
          {[...data.items].reverse().map((x, i) => (print.has(x.id) && dataUrlBytes(print.get(x.id)).type !== 'application/pdf' ? (
            <figure key={x.id}>
              <figcaption>#{i + 1} · {ptDate(x.date)} · {x.category} · {eur(x.amountCents)}{x.note ? ` · ${x.note}` : ''}</figcaption>
              <img src={print.get(x.id)} alt="" />
            </figure>
          ) : null))}
        </div>
      ) : null}
      {inv ? (
        <div className="acc-view" role="dialog" aria-modal="true" onClick={closeInv}>
          <div className="acc-view__box" onClick={(e) => e.stopPropagation()}>
            <h3>{t('acc_inv_ready')}</h3>
            <p>{t('acc_inv_sub', { n: inv.n, pages: inv.pages })}</p>
            {inv.failed.length ? <Notice kind="info">{t('acc_inv_failed', { n: inv.failed.length })} {inv.failed.join('; ')}</Notice> : null}
            <p className="muted small">{t('acc_inv_help')}</p>
            <div className="row row--tight">
              <a className="btn btn--main" href={inv.url} target="_blank" rel="noopener">{t('acc_inv_open')}</a>
              <a className="btn" href={inv.url} download={`faturas_${today}.pdf`}>{t('acc_inv_save')}</a>
              <button type="button" className="btn" onClick={closeInv}>{t('close')}</button>
            </div>
          </div>
        </div>
      ) : null}
      {seen ? (
        <div className="acc-view" role="dialog" aria-modal="true" onClick={closeSeen}>
          <div className="acc-view__box" onClick={(e) => e.stopPropagation()}>
            {seen.pdf ? <p><a className="btn btn--main" href={seen.url} target="_blank" rel="noopener">{t('acc_file_open_pdf')}</a></p> : <img src={seen.src} alt={seen.name} />}
            <div className="row row--tight">
              <button type="button" className="btn btn--small" onClick={closeSeen}>{t('team_cancel_edit') === 'Cancelar' ? 'Fechar' : 'Close'}</button>
              <button type="button" className="btn btn--small btn--danger" onClick={() => { const id = seen.id; closeSeen(); run('PUT', `/api/staff/acc/${id}/file`, { file: '' }, t('team_removed')); }}>{t('acc_file_remove')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
