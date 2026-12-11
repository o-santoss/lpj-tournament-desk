// Exportar os dados do MLO 2026 para a LPJ Tournament Desk (pedido do Luís a 9/12/2026).
//
// Corre no browser, na página /staff da app do MLO (https://mlo-reservas.lpj-sports.workers.dev/staff), com o staff
// já entrado. Para trazer também as contas, abre-se antes o separador «Contas» com o código da contabilidade.
// SÓ LÊ: usa os mesmos pedidos que o painel do staff já faz para mostrar as páginas; não muda nada na app do MLO.
// No fim descarrega o ficheiro «mlo-2026-dados.json», que se importa no gestor da Desk («Importar prova»).
// Devolve só números (quantas jogadoras, reservas…), nunca os dados nem códigos.
(async () => {
  let tok = '';
  try { tok = localStorage.getItem('mlo_staff_token') || ''; } catch { tok = ''; }
  if (!tok) return { erro: 'Entra primeiro no painel do staff do MLO.' };
  let acc = '';
  try { acc = sessionStorage.getItem('mlo_acc_code') || ''; } catch { acc = ''; }
  const H = { Authorization: `Bearer ${tok}` };
  const get = async (p, extra = {}) => {
    const r = await fetch(p, { headers: { ...H, ...extra }, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${p}: ${r.status} ${(j.error && j.error.code) || ''}`);
    return j;
  };
  const config = await get('/api/config');
  const overview = await get('/api/staff/overview');
  const days = {};
  for (const d of config.days) days[d] = await get(`/api/staff/day/${d}`);
  const shuttle = await get('/api/shuttle');
  const notices = await get('/api/staff/notices');
  const photos = await get('/api/photos');
  const team = await get('/api/staff/team');
  let feedback = null;
  try { feedback = await get('/api/staff/feedback'); } catch { feedback = null; }
  let accView = null;
  const files = {};
  if (acc) {
    accView = await get('/api/staff/acc', { 'x-acc-code': acc });
    for (const it of accView.items.filter((x) => x.hasFile)) files[it.id] = await get(`/api/staff/acc/${it.id}/file`, { 'x-acc-code': acc });
  }
  const out = {
    tipo: 'lpj-tdesk-export', origem: 'mlo-2026', versao: 1, em: new Date().toISOString(),
    config, overview, days, shuttle, notices, photos, team, feedback, acc: accView, files,
  };
  const txt = JSON.stringify(out);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
  a.download = 'mlo-2026-dados.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  const nb = Object.values(days).reduce((n, d) => n + d.bookings.length, 0);
  return {
    ficheiro: 'mlo-2026-dados.json', mb: Math.round(txt.length / 1e5) / 10,
    jogadoras: overview.players.length, reservas: nb, viagens: shuttle.trips.length, pedidosShuttle: shuttle.requests.length,
    equipa: team.people.length, turnos: team.shifts.length, caixa: team.cash.length, opinioes: feedback ? feedback.items.length : 'sem acesso',
    faturas: accView ? accView.items.length : 'sem o código das contas', ficheirosFaturas: Object.keys(files).length,
  };
})();
