// Dados fictícios só para ver a app localmente (nunca para o servidor a sério).
import { nodeSql } from '../server/sql-node.js';
import { migrate, newCode } from '../server/db.js';

const sql = nodeSql(process.argv[2] || './data/demo.db');
migrate(sql);
const agora = () => new Date().toISOString();
const names = ['Ana Teste', 'Bea Teste', 'Carla Teste', 'Dina Teste', 'Eva Teste', 'Filipa Teste', 'Gina Teste', 'Helena Teste'];
const codes = {};
for (const n of names) {
  const c = newCode(sql);
  sql.run('INSERT INTO players(name, code, active, created_at) VALUES (?, ?, 1, ?)', n, c, agora());
  codes[n] = c;
}
const up = (day, c, s, type) => sql.run('INSERT OR REPLACE INTO slots(day, court, start, type) VALUES (?, ?, ?, ?)', day, c, s, type);
for (const day of ['2026-11-14', '2026-11-15']) {
  for (const c of [1, 2, 3, 4]) for (let s = 480; s < 1200; s += 30) up(day, c, s, 'open');
  for (const c of [1, 2]) for (let s = 600; s < 1080; s += 30) up(day, c, s, 'match');
  for (let s = 480; s < 540; s += 30) up(day, 4, s, 'first');
  for (let s = 780; s < 840; s += 30) for (const c of [3, 4]) up(day, c, s, 'closed');
}
sql.run("UPDATE days SET status = 'published' WHERE day IN ('2026-11-14','2026-11-15')");
const id = (n) => sql.get('SELECT id FROM players WHERE name = ?', n).id;
const bk = (grp, court, start, a, b) => sql.run(
  "INSERT INTO bookings(grp, day, court, start, kind, p1, p2, by_role, by_player, created_at) VALUES (?, '2026-11-15', ?, ?, 'pair', ?, ?, 'player', ?, ?)",
  grp, court, start, id(a), id(b), id(a), agora(),
);
bk('g1', 3, 540, 'Carla Teste', 'Dina Teste');
bk('g1b', 3, 540, 'Eva Teste', 'Filipa Teste');
bk('g2', 4, 540, 'Gina Teste', 'Helena Teste');
console.log(JSON.stringify(codes));
