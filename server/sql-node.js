// Adaptador SQL para Node 22 (SQLite incluído): usado nos testes e para correr a app no computador.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const clean = (a) => a.map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));

export function nodeSql(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  let depth = 0;
  return {
    all: (q, ...a) => db.prepare(q).all(...clean(a)),
    get: (q, ...a) => db.prepare(q).get(...clean(a)) ?? null,
    run: (q, ...a) => { db.prepare(q).run(...clean(a)); },
    exec: (q) => db.exec(q),
    tx: (fn) => {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
  };
}
