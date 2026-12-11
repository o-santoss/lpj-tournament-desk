// Adaptador SQL para a Cloudflare (Durable Object com SQLite). Uma única instância («mlo-2026») guarda tudo
// e atende os pedidos um de cada vez, por isso duas marcações ao mesmo tempo nunca passam a lotação.
const clean = (a) => a.map((x) => (x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x));

export function doSql(storage) {
  const s = storage.sql;
  let depth = 0;
  // Conta as linhas lidas e escritas (é o que a Cloudflare mede e cobra), para se poder ver o consumo real do dia
  const uso = { lidas: 0, escritas: 0 };
  const rows = (cur) => {
    const out = cur.toArray();
    uso.lidas += Number(cur.rowsRead) || 0;
    uso.escritas += Number(cur.rowsWritten) || 0;
    return out;
  };
  return {
    uso,
    all: (q, ...a) => rows(s.exec(q, ...clean(a))),
    get: (q, ...a) => rows(s.exec(q, ...clean(a)))[0] ?? null,
    run: (q, ...a) => { rows(s.exec(q, ...clean(a))); },
    exec: (q) => { rows(s.exec(q)); },
    tx: (fn) => {
      if (depth) return fn();
      depth++;
      try { return storage.transactionSync(fn); } finally { depth--; }
    },
  };
}
