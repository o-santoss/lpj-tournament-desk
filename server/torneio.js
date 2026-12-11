// Um torneio da LPJ Tournament Desk: a sua base de dados, a sua configuração (datas, campos, fuso, módulos) e a app
// (server/core.js) a correr com essa configuração. O MLO 2026 («legado») continua exatamente como sempre esteve.
//
// Endereços internos, só para a plataforma (o worker nunca os deixa chegar de fora):
//   GET  /__plataforma/estado   configuração e números do torneio
//   POST /__plataforma/config   cria ou altera a configuração (gestor da plataforma)
//   POST /__plataforma/codigo   dá um código novo ao diretor de prova (devolve-o uma vez)
//   POST /__plataforma/importar dados de uma prova exportada do MLO (server/importar.js), só num torneio vazio
//   POST /__plataforma/importar-ficheiro  fotografia ou PDF de uma fatura importada
// Para o diretor de prova (sessão do painel):
//   GET/POST /api/staff/torneio  o que as jogadoras e a equipa veem (dentro dos módulos ligados)
import { makeCore } from './core.js';
import { makeCustom } from './custom.js';
import { makeComp } from './comp.js';
import { getSetting, setSetting, log } from './db.js';
import { importExport, importFile } from './importar.js';
import { MLO_CFG, withCfg, normalizeConfig, normalizeShow, publicCfg, MODULES, MODULE_PAGES, mod } from './ctx.js';
import { isoNow } from './time.js';

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

function hasTables(sql) {
  return !!sql.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'");
}

// Código do diretor de prova: fácil de ditar, sem 0/O nem 1/I
export function directorCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return 'DIR-' + Array.from(b, (x) => A[x % A.length]).join('');
}

export function makeTorneio({ sql, slug, legacy = false, staffCode = null, seed = false, mail = null }) {
  let current = null; // configuração em uso
  let core = null;
  let custom = null; // módulos próprios do torneio (server/custom.js)
  let comp = null; // competição dos torneios sociais (server/comp.js): só se monta quando o torneio é social

  function load() {
    if (legacy) {
      let show = null;
      try { show = hasTables(sql) ? JSON.parse(getSetting(sql, 't_show') || 'null') : null; } catch { show = null; }
      return { ...MLO_CFG, ...(show ? { show } : {}) };
    }
    if (!hasTables(sql)) return null; // torneio que nunca foi criado: não se escreve nada na base de dados
    try { const c = JSON.parse(getSetting(sql, 't_config') || 'null'); return c ? { ...c, legacy: false } : null; } catch { return null; }
  }
  function start() {
    core = withCfg(current, () => makeCore({ sql, staffCode: legacy ? staffCode : null, seedTeam: legacy && seed, mail, quiet: !legacy }));
    custom = makeCustom({ sql, who: (r) => core.who(r) });
  }
  const compOf = () => { if (!comp) comp = makeComp({ sql, isStaff: (r) => core.isStaff(r) }); return comp; };
  current = load();
  if (current) start();
  // torneio arquivado pelo gestor: o link deixa de abrir (os dados ficam guardados)
  let archived = !legacy && hasTables(sql) && !!getSetting(sql, 't_archived');

  // Dias novos entram como rascunho; dias que saíram e não têm nada marcado desaparecem
  function syncDays() {
    const c = current;
    const now = isoNow();
    for (const d of c.days) sql.run('INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, ?, ?)', d, 'draft', now);
    for (const d of c.staffDays) sql.run('INSERT OR IGNORE INTO shuttle_days(day, status, updated_at) VALUES (?, ?, ?)', d, 'draft', now);
    for (const r of sql.all('SELECT day FROM days')) {
      if (c.days.includes(r.day)) continue;
      const usado = sql.get('SELECT 1 AS x FROM slots WHERE day = ? UNION SELECT 1 FROM bookings WHERE day = ? LIMIT 1', r.day, r.day);
      if (!usado) sql.run('DELETE FROM days WHERE day = ?', r.day);
    }
    for (const r of sql.all('SELECT day FROM shuttle_days')) {
      if (c.staffDays.includes(r.day)) continue;
      if (!sql.get('SELECT 1 AS x FROM shuttle WHERE day = ? LIMIT 1', r.day)) sql.run('DELETE FROM shuttle_days WHERE day = ?', r.day);
    }
  }

  function estado() {
    if (!current) return { exists: false, slug };
    const n = (q) => { try { return sql.get(q).n; } catch { return 0; } };
    return {
      exists: true, slug, config: publicCfg(current),
      counts: {
        players: n('SELECT COUNT(*) AS n FROM players WHERE active = 1'),
        bookings: n('SELECT COUNT(*) AS n FROM bookings WHERE cancelled_at IS NULL'),
        team: n('SELECT COUNT(*) AS n FROM team_people WHERE active = 1'),
      },
      directorCodeAt: getSetting(sql, 't_code_at') || null,
    };
  }

  async function interno(request, p) {
    if (request.method === 'GET' && p === '/__plataforma/estado') return json(200, estado());
    if (request.method === 'POST' && p === '/__plataforma/config') {
      if (legacy) return json(409, { error: { code: 'legacy_fixed', params: {} } });
      const b = await request.json().catch(() => ({}));
      // a identidade do clube mantém-se quando a configuração muda sem a trazer (página do gestor, mudar endereço)
      if (b.brand === undefined && current && current.brand) b.brand = current.brand;
      const r = normalizeConfig(b, slug);
      if (r.error) return json(400, { error: { code: r.error, params: {} } });
      const novo = !current;
      // o que o diretor já escolheu mostrar mantém-se; módulos novos aparecem à vista
      r.cfg.show = normalizeShow(current ? current.show : b.show || {});
      current = { ...r.cfg, legacy: false };
      if (novo) start(); // cria as tabelas (com os dias deste torneio)
      setSetting(sql, 't_config', JSON.stringify(current));
      if (novo) setSetting(sql, 't_created_at', isoNow());
      syncDays();
      log(sql, 'gestor', novo ? 'torneio_criado' : 'torneio_configurado', { name: current.name, modules: current.modules });
      return json(novo ? 201 : 200, estado());
    }
    // Circuito Social de Níveis: os pontos desta etapa (o gestor da plataforma junta as etapas para o site)
    if (request.method === 'GET' && p === '/__plataforma/circuito') {
      if (!current || archived || !current.circuit || !current.modules?.comp) return json(200, { circuit: null });
      const c = current;
      const st = withCfg(c, () => compOf().circuitState());
      return json(200, { circuit: c.circuit, slug, name: c.name, venue: c.venue || '', days: c.days, ...st });
    }
    if (request.method === 'POST' && p === '/__plataforma/arquivar') {
      if (!current || legacy) return json(404, { error: { code: 'torneio_inexistente', params: {} } });
      setSetting(sql, 't_archived', isoNow());
      archived = true;
      log(sql, 'gestor', 'torneio_arquivado');
      return json(200, { ok: true });
    }
    // Importar uma prova (ficheiro exportado do MLO): só num torneio acabado de criar e ainda vazio
    if (request.method === 'POST' && (p === '/__plataforma/importar' || p === '/__plataforma/importar-ficheiro')) {
      if (!current || legacy) return json(404, { error: { code: 'torneio_inexistente', params: {} } });
      const b = await request.json().catch(() => null);
      const r = p === '/__plataforma/importar' ? importExport(sql, b) : importFile(sql, b);
      if (r.error) return json(r.error === 'not_found' ? 404 : r.error === 'import_not_empty' ? 409 : 400, { error: { code: r.error, params: {} } });
      return json(200, r);
    }
    // Logótipo do clube (identidade do clube): guarda a imagem e marca-o na configuração
    if (request.method === 'POST' && p === '/__plataforma/logo') {
      if (!current || legacy || !current.brand) return json(404, { error: { code: 'torneio_inexistente', params: {} } });
      const b = await request.json().catch(() => ({}));
      if (!guardarLogo(b.logo, 'gestor')) return json(400, { error: { code: 'loja_marca_logo', params: {} } });
      return json(200, estado());
    }
    if (request.method === 'POST' && p === '/__plataforma/codigo') {
      if (!current) return json(404, { error: { code: 'torneio_inexistente', params: {} } });
      if (legacy) return json(409, { error: { code: 'legacy_fixed', params: {} } });
      const code = directorCode();
      core.setStaffCode(code);
      setSetting(sql, 't_code_at', isoNow());
      return json(200, { code });
    }
    return json(404, { error: { code: 'not_found', params: {} } });
  }

  // Logótipo do clube: imagem PNG/JPG/WebP em data URL, até ~420 KB; fica numa definição à parte da configuração
  function guardarLogo(logo, quem) {
    const v = String(logo || '');
    if (v.length > 960_000 || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v)) return false;
    setSetting(sql, 't_logo', v);
    current = { ...current, brand: { ...current.brand, logo: true } };
    setSetting(sql, 't_config', JSON.stringify(current));
    log(sql, quem, 'logotipo_alterado');
    return true;
  }

  // O diretor de prova muda o logótipo (só nos torneios com a identidade do clube)
  async function logoStaff(request) {
    if (!core.isStaff(request)) return json(401, { error: { code: 'login_required', params: {} } });
    if (request.method !== 'POST') return json(405, { error: { code: 'not_found', params: {} } });
    if (legacy || !current.brand) return json(404, { error: { code: 'module_off', params: { module: 'brand' } } });
    const b = await request.json().catch(() => ({}));
    if (!guardarLogo(b.logo, 'staff')) return json(400, { error: { code: 'loja_marca_logo', params: {} } });
    return json(200, { torneio: publicCfg(current), modules: MODULES, pages: MODULE_PAGES });
  }

  // O diretor de prova escolhe o que as jogadoras e a equipa veem
  async function paginas(request) {
    if (!core.isStaff(request)) return json(401, { error: { code: 'login_required', params: {} } });
    if (request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      current = { ...current, show: normalizeShow(b.show) };
      setSetting(sql, legacy ? 't_show' : 't_config', JSON.stringify(legacy ? current.show : current));
      log(sql, 'staff', 'paginas_visiveis', current.show);
    }
    return json(200, { torneio: publicCfg(current), modules: MODULES, pages: MODULE_PAGES });
  }

  // Obrigações ITF: o diretor de prova vai marcando o que já está tratado (fica com a data)
  async function itf(request) {
    if (!core.isStaff(request)) return json(401, { error: { code: 'login_required', params: {} } });
    let done = {};
    try { done = JSON.parse(getSetting(sql, 'itf_done') || '{}') || {}; } catch { done = {}; }
    if (request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const id = String(b.id || '').slice(0, 40);
      if (!/^[a-z0-9-]+$/.test(id)) return json(400, { error: { code: 'bad_request', params: {} } });
      if (b.done) done[id] = isoNow(); else delete done[id];
      setSetting(sql, 'itf_done', JSON.stringify(done));
      log(sql, 'staff', 'itf_obrigacao', { id, done: !!b.done });
    }
    return json(200, { itf: current.itf || null, done });
  }

  // Textos dos convites de WhatsApp (jogadoras e equipa); vazio = texto pré-feito da app
  async function convites(request) {
    if (!core.isStaff(request)) return json(401, { error: { code: 'login_required', params: {} } });
    if (request.method === 'POST') {
      const b = await request.json().catch(() => ({}));
      for (const [k, key] of [['player', 'invite_player'], ['team', 'invite_team'], ['coach', 'invite_coach']]) {
        if (!(k in b)) continue;
        const v = b[k] == null ? '' : String(b[k]).replace(/\r/g, '').slice(0, 2000);
        setSetting(sql, key, v.trim() ? v : '');
        log(sql, 'staff', 'convite_texto', { kind: k, custom: !!v.trim() });
      }
    }
    return json(200, { player: getSetting(sql, 'invite_player') || null, team: getSetting(sql, 'invite_team') || null, coach: getSetting(sql, 'invite_coach') || null });
  }

  async function handle(request) {
    const p = new URL(request.url).pathname;
    if (p.startsWith('/__plataforma/')) return interno(request, p);
    if (!current) return json(404, { error: { code: 'torneio_inexistente', params: {} } });
    if (archived) return json(404, { error: { code: 'torneio_arquivado', params: {} } });
    const c = current; // o pedido corre todo com a configuração que estava em uso quando chegou
    // logótipo do clube: público (aparece no cabeçalho de todas as páginas do torneio)
    if (p === '/api/brand/logo' && request.method === 'GET') {
      const v = getSetting(sql, 't_logo') || '';
      const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(v);
      if (!m) return json(404, { error: { code: 'not_found', params: {} } });
      // no-cache + ETag: o browser guarda a imagem, mas vê logo quando o diretor de prova a troca
      const etag = `"${v.length.toString(36)}-${m[2].slice(-24).replace(/[^A-Za-z0-9]/g, '')}"`;
      const h = { 'Content-Type': m[1], 'Cache-Control': 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff' };
      if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: h });
      const bin = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
      return new Response(bin, { headers: h });
    }
    return withCfg(c, async () => {
      if (p === '/api/staff/torneio') return paginas(request);
      if (p === '/api/staff/brand/logo') return logoStaff(request);
      if (p === '/api/staff/itf') return itf(request);
      if (p === '/api/staff/convites') return convites(request);
      if (p.startsWith('/api/mod/') || p.startsWith('/api/staff/mod/')) return (await custom.handle(request, core.isStaff)) || core.handle(request);
      // competição (torneio social): quadros, ordem de jogos e resultados; noutros torneios não responde
      if (p === '/api/pub/comp' || p.startsWith('/api/comp/') || p === '/api/staff/comp' || p.startsWith('/api/staff/comp/')) {
        if (!mod('comp')) return json(404, { error: { code: 'module_off', params: { module: 'comp' } } });
        return (await compOf().handle(request)) || json(404, { error: { code: 'not_found', params: {} } });
      }
      return core.handle(request);
    });
  }

  return { handle, get exists() { return !!current; } };
}
