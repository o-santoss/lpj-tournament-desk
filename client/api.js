// Ligação ao servidor. A sessão fica guardada no aparelho (funciona também dentro da página do lpjsports.pt).
const mem = {};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { mem[k] = v; } },
  del(k) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
};

export function makeApi(kind) {
  // «ref»: juiz-árbitro e árbitros dos torneios sociais (página /arbitragem)
  const key = kind === 'staff' ? 'mlo_staff_token' : kind === 'ref' ? 'mlo_ref_token' : 'mlo_player_token';
  let onLogout = () => {};
  async function call(method, path, body) {
    const tok = store.get(key);
    let r;
    try {
      r = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw { code: 'network', params: {} };
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = j.error || { code: 'server_error', params: {} };
      if (r.status === 401 && e.code === 'login_required') { store.del(key); onLogout(); }
      throw e;
    }
    return j;
  }
  return {
    hasToken: () => !!store.get(key),
    setToken: (t) => store.set(key, t),
    clear: () => store.del(key),
    onLogout: (fn) => { onLogout = fn; },
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b || {}),
    patch: (p, b) => call('PATCH', p, b || {}),
    del: (p) => call('DELETE', p),
  };
}
