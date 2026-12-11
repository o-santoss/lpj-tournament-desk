// Peças comuns: cabeçalho, rodapé, legenda, grelha, folha (janela de baixo), avisos.
import { useEffect, useRef, useState } from 'react';
import { hhmm, dayLabel, courtLabel, courtName, COVERED } from './i18n.js';
import { tc, href, isOn, BASE } from './torneio.js';

// Relógio com a hora da Madeira (a do torneio), mesmo que o aparelho esteja noutro fuso
export function Clock({ t, inline }) {
  const fmt = () => new Intl.DateTimeFormat('pt-PT', { timeZone: tc.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const [now, setNow] = useState(fmt);
  useEffect(() => { const id = setInterval(() => setNow(fmt()), 5000); return () => clearInterval(id); }, []);
  return <span className={`tm-clock${inline ? ' tm-clock--inline' : ''}`} role="timer" aria-label={t('team_clock')}><small>{t('team_clock')}</small>{now}</span>;
}

// Fotografias do torneio: o botão abre a lista de álbuns (Dia 1, Dia 2, Cerimónia de abertura…) que a organização
// mantém no painel; cada álbum abre a sua ligação num separador novo. Aparece a jogadoras, staff e organização.
function Photos({ t }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  const show = async () => {
    setOpen(true);
    try { const r = await fetch('/api/photos'); const j = await r.json(); setList(Array.isArray(j.albums) ? j.albums : []); } catch { setList([]); }
  };
  return (
    <>
      <button type="button" className="top__photos" onClick={show}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9Zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" /></svg>
        <span>{t('photos')}</span>
        <small>{t('photos_sub')}</small>
      </button>
      {open ? (
        <Sheet t={t} title={t('photos')} onClose={() => setOpen(false)}>
          <p className="muted small">{t('photos_pick')}</p>
          {list == null ? <p className="muted">…</p> : list.length === 0 ? <p className="muted">{t('photos_none')}</p> : (
            <div className="albums">
              {list.map((a, i) => (
                <a key={i} className="albums__a" href={a.url} target="_blank" rel="noopener noreferrer">
                  <strong>{a.label}</strong><span aria-hidden="true">↗</span>
                </a>
              ))}
            </div>
          )}
        </Sheet>
      ) : null}
    </>
  );
}

export function Header({ t, lang, setLang, who, profile, onLogout, compact, clock }) {
  return (
    <header className={`top${compact ? ' top--compact' : ''}`}>
      <div className="top__bar">
        {tc.brand && tc.brand.logo
          ? <span className="top__logolink"><img className="top__logo top__logo--club" src={`${BASE}/api/brand/logo`} alt={tc.name} /></span>
          : <a className="top__logolink" href="https://www.lpjsports.pt" target="_blank" rel="noopener" aria-label="LPJ Sports — lpjsports.pt">
            <img className="top__logo" src="/img/lpj-logo.png" alt="LPJ Sports" width="74" height="45" />
          </a>}
        <div className="top__ev">
          <strong>{t('event')}</strong>
          <span>{t('venue')}</span>
        </div>
        <div className="lang" role="group" aria-label="Idioma / Language">
          <button type="button" className={lang === 'pt' ? 'on' : ''} aria-pressed={lang === 'pt'} onClick={() => setLang('pt')}>PT</button>
          <button type="button" className={lang === 'en' ? 'on' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
        </div>
      </div>
      {who || profile ? (
        <div className="top__who">
          <span className="chip chip--profile">{t('profile')}: {profile}</span>
          {who ? <span className="top__name">{who}</span> : null}
          {clock ? <Clock t={t} inline /> : null}
          <button type="button" className="link" onClick={onLogout}>{t('logout')}</button>
        </div>
      ) : null}
      {(who || profile) && isOn('fotos') ? (
        <Photos t={t} />
      ) : null}
    </header>
  );
}

// Página pública «/fotos»: só os álbuns, sem entrar na aplicação (para convidados, patrocinadores, família…)
export function PhotosPage({ t, lang, setLang }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    fetch('/api/photos').then((r) => r.json()).then((j) => setList(Array.isArray(j.albums) ? j.albums : [])).catch(() => setList([]));
  }, []);
  return (
    <div className="wrap">
      <Header t={t} lang={lang} setLang={setLang} />
      <Hero t={t} title={t('photos_page_title')} />
      <main className="main">
        <section className="card">
          <p className="muted">{t('photos_pick')}</p>
          {list == null ? <p className="muted">…</p> : list.length === 0 ? <p className="muted">{t('photos_none')}</p> : (
            <div className="albums">
              {list.map((a, i) => (
                <a key={i} className="albums__a" href={a.url} target="_blank" rel="noopener noreferrer">
                  <strong>{a.label}</strong><span aria-hidden="true">↗</span>
                </a>
              ))}
            </div>
          )}
        </section>
      </main>
      <Footer t={t} />
    </div>
  );
}

export function Hero({ t, title }) {
  return (
    <div className={`hero${tc.legacy ? '' : ' hero--plain'}`}>
      {tc.legacy ? <img src="/img/quinta-magnolia.jpg" alt="Quinta Magnólia, Funchal" width="1600" height="551" /> : null}
      <div className="hero__txt">
        <h1>{title || t('app_title')}</h1>
      </div>
    </div>
  );
}

export function Footer({ t, staffLink }) {
  return (
    <footer className="foot">
      <span>{t('footer')}</span> <a href="https://www.lpjsports.pt" target="_blank" rel="noopener">LPJSPORTS.PT</a>
      {staffLink ? <a className="foot__staff" href={href('/staff')}>{t('staff_link')}</a> : null}
    </footer>
  );
}

export function Legend({ t, withMine = true }) {
  const items = [
    ['open', t('st_open')], ['half', t('st_half')], ['first', t('st_first')], ['full', t('st_full')], ['match', t('st_match')], ['closed', t('st_closed')],
  ];
  if (withMine) items.push(['mine', t('st_mine')]);
  return (
    <div className="legend" aria-label={t('legend')}>
      {items.map(([k, l]) => <span key={k} className={`lg lg--${k}`}><i />{l}</span>)}
      <span className="lg lg--note">{t('capacity_note')}</span>
    </div>
  );
}

// Grelha: linhas = horas, colunas = 4 campos. cell(court, start) → { cls, label, sub, disabled, onClick, title }
// onRange (só no painel da organização, pedido do Luís a 25/11/2026): com o rato, carrega-se numa hora e arrasta-se para
// escolher várias horas (e vários campos) de uma vez; ao largar, onRange({ courts, from, to }). Serve o botão esquerdo e o
// direito. Um toque simples continua a abrir só essa meia hora; no telemóvel (toque) não há arrasto, para não prender o deslizar.
// Grelhas largas (pedido do Luís a 8/12/2026, para todas as aplicações): enquanto estão no ecrã, a página usa a largura
// toda; as colunas ficam sempre do mesmo tamanho, por isso com menos zoom no browser aparecem mais campos/colunas.
export function useWide(on = true) {
  useEffect(() => {
    if (!on) return undefined;
    document.body.classList.add('oop-wide');
    return () => document.body.classList.remove('oop-wide');
  }, [on]);
}

export function Grid({ t, rows, courts, cell, onRange }) {
  useWide();
  const [drag, setDrag] = useState(null);
  const box = useRef(null);
  const cur = useRef(null);
  const at = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const b = el && el.closest ? el.closest('[data-gc]') : null;
    if (!b || !box.current || !box.current.contains(b)) return null;
    return { c: Number(b.dataset.c), s: Number(b.dataset.s) };
  };
  const down = (e, c, s) => {
    if (!onRange || e.pointerType === 'touch' || (e.button !== 0 && e.button !== 2)) return;
    cur.current = { c0: c, s0: s, c1: c, s1: s, btn: e.button };
    setDrag(cur.current);
    const move = (ev) => {
      const p = at(ev);
      const d = cur.current;
      if (!p || !d || (p.c === d.c1 && p.s === d.s1)) return;
      cur.current = { ...d, c1: p.c, s1: p.s };
      setDrag(cur.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const d = cur.current;
      cur.current = null;
      setDrag(null);
      if (!d) return;
      if (d.c0 === d.c1 && d.s0 === d.s1) {
        // botão direito numa só hora: abre-a, como o toque normal (o botão esquerdo já o faz com o clique)
        if (d.btn === 2) { const x = cell(d.c0, d.s0); if (x && x.onClick && !x.disabled) x.onClick(); }
        return;
      }
      const i0 = courts.indexOf(d.c0);
      const i1 = courts.indexOf(d.c1);
      onRange({ courts: courts.slice(Math.min(i0, i1), Math.max(i0, i1) + 1), from: Math.min(d.s0, d.s1), to: Math.max(d.s0, d.s1) + 30 });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const inDrag = (c, s) => {
    if (!drag) return false;
    const i = courts.indexOf(c);
    const i0 = courts.indexOf(drag.c0);
    const i1 = courts.indexOf(drag.c1);
    return i >= Math.min(i0, i1) && i <= Math.max(i0, i1) && s >= Math.min(drag.s0, drag.s1) && s <= Math.max(drag.s0, drag.s1);
  };
  return (
    <div ref={box} className={`grid${onRange ? ' grid--range' : ''}`} role="table" style={{ '--cols': courts.length }} onContextMenu={onRange ? (e) => { if (e.target.closest && e.target.closest('[data-gc]')) e.preventDefault(); } : undefined}>
      <div className="grid__row grid__row--head" role="row">
        <div className="grid__time" role="columnheader">{t('time')}</div>
        {courts.map((c) => (
          <div key={c} className="grid__court" role="columnheader" aria-label={courtLabel(t, c)}>
            {t('court')} {c}<span className="grid__court-name">({courtName(c)})</span>{COVERED.includes(c) ? <span className="grid__court-sub">{t('court_covered')}</span> : null}
          </div>
        ))}
      </div>
      {rows.map((s) => (
        <div key={s} className="grid__row" role="row">
          <div className="grid__time" role="rowheader">{hhmm(s)}</div>
          {courts.map((c) => {
            const x = cell(c, s);
            return (
              <button
                key={c} type="button" role="cell"
                data-gc="" data-c={c} data-s={s}
                className={`gc gc--${x.cls}${x.past ? ' gc--past' : ''}${inDrag(c, s) ? ' gc--sel' : ''}`}
                disabled={x.disabled}
                onClick={x.onClick}
                onPointerDown={onRange ? (e) => down(e, c, s) : undefined}
                title={x.title}
                aria-label={`${courtLabel(t, c)} ${hhmm(s)}: ${x.title || x.label}`}
              >
                <span className="gc__l">{x.label}</span>
                {x.sub ? <span className="gc__s">{x.sub}</span> : null}
                {x.coach ? <span className="gc__c">{x.coach}</span> : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function DayChips({ days, lang, value, onChange, badge }) {
  return (
    <div className="days" role="tablist">
      {days.map((d) => {
        const l = dayLabel(d, lang);
        return (
          <button key={d} type="button" role="tab" aria-selected={value === d} className={`day${value === d ? ' on' : ''}`} onClick={() => onChange(d)}>
            <span className="day__wd">{l.wd}</span>
            <span className="day__d">{l.d}</span>
            {badge ? badge(d) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Sheet({ title, onClose, children, t }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet__bg" onClick={onClose} />
      <div className="sheet__box">
        <div className="sheet__head">
          <h2>{title}</h2>
          <button type="button" className="x" onClick={onClose} aria-label={t('close')}>×</button>
        </div>
        <div className="sheet__body">{children}</div>
      </div>
    </div>
  );
}

export function Notice({ kind = 'err', children }) {
  if (!children) return null;
  return <p className={`notice notice--${kind}`} role={kind === 'err' ? 'alert' : 'status'}>{children}</p>;
}

export function useToast() {
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    if (!msg) return undefined;
    const id = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(id);
  }, [msg]);
  const node = msg ? <div className="toast" role="status">{msg}</div> : null;
  return [node, setMsg];
}

export function LoginCard({ t, label, help, onSubmit, busy, error, id = 'code' }) {
  const [code, setCode] = useState('');
  // o código aparece em pontos/asteriscos para ninguém ver por cima do ombro; «Mostrar» deixa confirmar o que se escreveu
  const [show, setShow] = useState(false);
  return (
    <form className="card login" onSubmit={(e) => { e.preventDefault(); if (code.trim()) onSubmit(code.trim()); }}>
      <label htmlFor={id}>{label}</label>
      <div className="login__field">
        <input
          id={id} type={show ? 'text' : 'password'} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
          autoComplete="off" autoCapitalize="characters" spellCheck="false" inputMode="text"
          placeholder="••••••" maxLength={24} required
        />
        <button type="button" className="login__eye" aria-pressed={show} onClick={() => setShow(!show)}>{show ? t('code_hide') : t('code_show')}</button>
      </div>
      <button type="submit" className="btn btn--main" disabled={busy}>{t('enter')}</button>
      <Notice>{error}</Notice>
      <p className="muted small">{help}</p>
    </form>
  );
}

export const TIMES = (() => { const a = []; for (let m = 6 * 60; m <= 23 * 60; m += 30) a.push(m); return a; })();
