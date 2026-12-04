// Diagnóstico temporal 2: tamaño de las ventanas de cambio (hora de Chile, sin zona).
const base = 'https://api2.mercadopublico.cl';
const ticket = process.env.MP_TICKET;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chile = (d) => d.toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T');
async function q(params) {
  const url = new URL(base + '/v2/compra-agil');
  for (const [k, v] of Object.entries({ tamano_pagina: 50, numero_pagina: 1, ...params })) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { ticket, accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  const j = await res.json().catch(() => null); await sleep(1200);
  return { status: res.status, p: j && j.payload, err: j && j.errors };
}
(async () => {
  const ahora = Date.now();
  console.log('ahora Chile', chile(new Date(ahora)));
  for (const [a, b] of [[15, 0], [30, 15], [45, 30], [60, 45], [75, 60], [90, 75], [120, 90], [180, 120]]) {
    const desde = chile(new Date(ahora - a * 60e3)), hasta = chile(new Date(ahora - b * 60e3));
    const r = await q({ cambio_desde: desde, cambio_hasta: hasta });
    const items = (r.p && r.p.items) || [];
    const estados = {}, marcas = {}; let nuevas = 0;
    for (const it of items) {
      const e = (it.estado || {}).codigo; estados[e] = (estados[e] || 0) + 1;
      const m = (it.fechas || {}).fecha_ultimo_cambio; marcas[m] = (marcas[m] || 0) + 1;
      if ((it.fechas || {}).fecha_publicacion >= desde.replace('T', ' ').slice(0, 16)) nuevas++;
    }
    console.log(`ventana -${a}..-${b} min (${desde} → ${hasta}): HTTP ${r.status} total=${r.p && r.p.paginacion && r.p.paginacion.total_resultados}` +
      ` · 1ª pág: estados ${JSON.stringify(estados)} · publicadas en la ventana ${nuevas}/${items.length} · marcas de cambio ${JSON.stringify(marcas)}` + (r.err ? ' · ' + JSON.stringify(r.err) : ''));
  }
  // ¿Aparecen las que cerraron? cambios de la última hora con estado cerrada
  for (const e of ['cerrada', 'cancelada', 'desierta', 'adjudicada']) {
    const r = await q({ cambio_desde: chile(new Date(ahora - 60 * 60e3)), cambio_hasta: chile(new Date(ahora)), estado: e });
    console.log(`última hora, estado=${e}: HTTP ${r.status} total=${r.p && r.p.paginacion && r.p.paginacion.total_resultados}` + (r.err ? ' ' + JSON.stringify(r.err) : ''));
  }
})();
