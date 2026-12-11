// Base de dados SQL (SQLite): esquema e utilitários. Não depende do sítio onde corre:
// recebe um «adaptador» com all/get/run/exec/tx (Node em testes, Cloudflare Durable Object a sério).
import { SHUTTLE_DEFAULT } from './config.js';
import { cfg } from './ctx.js';
import { isoNow } from './time.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS days (
    day TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS slots (
    day TEXT NOT NULL REFERENCES days(day),
    court INTEGER NOT NULL,
    start INTEGER NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('open','first','match','closed')),
    PRIMARY KEY (day, court, start)
  )`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    grp TEXT NOT NULL,
    day TEXT NOT NULL REFERENCES days(day),
    court INTEGER NOT NULL,
    start INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('pair','warmup')),
    p1 INTEGER NOT NULL REFERENCES players(id),
    p2 INTEGER REFERENCES players(id),
    coach TEXT,
    by_role TEXT NOT NULL CHECK (by_role IN ('player','staff')),
    by_player INTEGER REFERENCES players(id),
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    cancelled_by TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS bk_block ON bookings(day, court, start) WHERE cancelled_at IS NULL',
  'CREATE INDEX IF NOT EXISTS bk_p1 ON bookings(day, p1) WHERE cancelled_at IS NULL',
  'CREATE INDEX IF NOT EXISTS bk_p2 ON bookings(day, p2) WHERE cancelled_at IS NULL',
  // «as minhas reservas» procura por jogadora em todos os dias: sem estes índices percorria todas as reservas a cada minuto
  'CREATE INDEX IF NOT EXISTS bk_only_p1 ON bookings(p1) WHERE cancelled_at IS NULL',
  'CREATE INDEX IF NOT EXISTS bk_only_p2 ON bookings(p2) WHERE cancelled_at IS NULL',
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('player','staff')),
    player_id INTEGER REFERENCES players(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS shuttle (
    id INTEGER PRIMARY KEY,
    day TEXT NOT NULL,
    time INTEGER NOT NULL,
    origin TEXT NOT NULL,
    dest TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS sh_day ON shuttle(day, time)',
  `CREATE TABLE IF NOT EXISTS shuttle_bookings (
    id INTEGER PRIMARY KEY,
    trip_id INTEGER NOT NULL REFERENCES shuttle(id),
    player_id INTEGER NOT NULL REFERENCES players(id),
    plus INTEGER NOT NULL DEFAULT 0 CHECK (plus IN (0, 1)),
    by_role TEXT NOT NULL CHECK (by_role IN ('player','staff')),
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    cancelled_by TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS shb_trip ON shuttle_bookings(trip_id) WHERE cancelled_at IS NULL',
  'CREATE INDEX IF NOT EXISTS shb_player ON shuttle_bookings(player_id) WHERE cancelled_at IS NULL',
  `CREATE TABLE IF NOT EXISTS shuttle_requests (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL REFERENCES players(id),
    day TEXT NOT NULL,
    time INTEGER NOT NULL,
    origin TEXT NOT NULL,
    dest TEXT NOT NULL,
    plus INTEGER NOT NULL DEFAULT 0 CHECK (plus IN (0, 1)),
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
    reply TEXT,
    trip_id INTEGER,
    created_at TEXT NOT NULL,
    decided_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS shr_status ON shuttle_requests(status, day, time)',
  `CREATE TABLE IF NOT EXISTS shuttle_days (
    day TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT
  )`,
];

export function migrate(sql) {
  for (const s of SCHEMA) sql.exec(s);
  for (const d of cfg().days) sql.run('INSERT OR IGNORE INTO days(day, status, updated_at) VALUES (?, ?, ?)', d, 'draft', isoNow());
  // v2: minutos de treino por jogadora em cada dia (30 ou 60), escolhidos pelo staff
  if (getSetting(sql, 'schema') !== '2') {
    try { sql.exec('ALTER TABLE days ADD COLUMN max_minutes INTEGER NOT NULL DEFAULT 60'); } catch (e) {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
    setSetting(sql, 'schema', '2');
  }
  // v3: lugares por viagem do shuttle
  if (getSetting(sql, 'schema') === '2') {
    try { sql.exec('ALTER TABLE shuttle ADD COLUMN seats INTEGER NOT NULL DEFAULT 4'); } catch (e) {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
    setSetting(sql, 'schema', '3');
  }
  // Dias do shuttle: começam fora do ar; o staff coloca online os que quer
  for (const d of cfg().staffDays) sql.run('INSERT OR IGNORE INTO shuttle_days(day, status, updated_at) VALUES (?, ?, ?)', d, 'draft', isoNow());
  // Contacto do shuttle (o staff pode alterar)
  for (const [k, v] of Object.entries(cfg().legacy ? SHUTTLE_DEFAULT : { driver: '', phone: '', note: '' })) {
    sql.run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', `shuttle_${k}`, v);
  }
}

// Números aleatórios seguros (Web Crypto: existe no Node 22 e na Cloudflare)
function randomInt(max) {
  const lim = Math.floor(0x100000000 / max) * max;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0] < lim) return a[0] % max;
  }
}

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O nem 1/I
export function newCode(sql, len = 6) {
  for (;;) {
    let c = '';
    for (let i = 0; i < len; i++) c += ALFABETO[randomInt(ALFABETO.length)];
    if (sql.get('SELECT 1 AS x FROM players WHERE code = ?', c)) continue;
    // os treinadores (server/coaches.js) entram com códigos do mesmo género: nunca podem repetir os das jogadoras
    let coach = null;
    try { coach = sql.get('SELECT 1 AS x FROM coaches WHERE code = ?', c); } catch { coach = null; }
    if (!coach) return c;
  }
}

export function newToken(bytes = 24) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function sameText(a, b) {
  const x = String(a);
  const y = String(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

export function getSetting(sql, key) {
  const r = sql.get('SELECT value FROM settings WHERE key = ?', key);
  return r ? r.value : null;
}
export function setSetting(sql, key, value) {
  sql.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function log(sql, actor, action, detail) {
  sql.run('INSERT INTO log(at, actor, action, detail) VALUES (?, ?, ?, ?)', isoNow(), actor, action, detail ? JSON.stringify(detail) : null);
}
