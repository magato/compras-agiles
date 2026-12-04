// Diagnóstico temporal: ¿por qué la sincronización incremental no trae cambios?
// Prueba varias formas de pedir los cambios a la API v2 de Compra Ágil y muestra solo
// conteos, códigos y fechas (nunca el ticket).
const base = (process.env.MP2_BASE_URL || 'https://api2.mercadopublico.cl').replace(/\/$/, '');
const ticket = process.env.MP_TICKET;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');
const isoSinZ = (d) => d.toISOString().slice(0, 19);
const chile = (d) => d.toLocaleString('sv-SE', { timeZone: 'America/Santiago' });
const ahora = new Date(), hace3h = new Date(Date.now() - 3 * 3600e3);

async function probar(nombre, params) {
  const url = new URL(base + '/v2/compra-agil');
  for (const [k, v] of Object.entries({ tamano_pagina: 5, numero_pagina: 1, ...params })) url.searchParams.set(k, v);
  try {
    const res = await fetch(url, { headers: { ticket, accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
    const txt = await res.text(); let j = null; try { j = JSON.parse(txt); } catch {}
    const p = j && j.payload;
    console.log(`\n### ${nombre}\nquery: ${url.search}\nHTTP ${res.status} success=${j && j.success}`);
    if (j && j.errors) console.log('errors:', JSON.stringify(j.errors).slice(0, 400));
    if (!j) console.log('cuerpo no JSON:', txt.slice(0, 200));
    if (p) {
      console.log('paginacion:', JSON.stringify(p.paginacion));
      for (const it of (p.items || []).slice(0, 5)) console.log(' ·', it.codigo, (it.estado || {}).codigo, 'pub', (it.fechas || {}).fecha_publicacion, 'cambio', (it.fechas || {}).fecha_ultimo_cambio);
    }
  } catch (e) { console.log(`\n### ${nombre}\nexcepción: ${e.message}`); }
  await sleep(1500);
}

(async () => {
  if (!ticket) { console.log('Falta MP_TICKET'); process.exit(1); }
  console.log('ahora UTC', iso(ahora), '· Chile', chile(ahora));
  await probar('A · actual (ISO con Z, desde y hasta)', { cambio_desde: iso(hace3h), cambio_hasta: iso(ahora) });
  await probar('B · solo cambio_desde (ISO con Z)', { cambio_desde: iso(hace3h) });
  await probar('C · ISO sin Z', { cambio_desde: isoSinZ(hace3h), cambio_hasta: isoSinZ(ahora) });
  await probar('D · hora de Chile "AAAA-MM-DD HH:mm:ss"', { cambio_desde: chile(hace3h), cambio_hasta: chile(ahora) });
  await probar('E · hora de Chile con T', { cambio_desde: chile(hace3h).replace(' ', 'T'), cambio_hasta: chile(ahora).replace(' ', 'T') });
  await probar('F · solo fecha (AAAA-MM-DD)', { cambio_desde: iso(hace3h).slice(0, 10) });
  await probar('G · publicadas, orden por publicación', { estado: 'publicada', ordenar_por: 'FechaPublicacion' });
  await probar('H · publicadas, orden por publicación desc', { estado: 'publicada', ordenar_por: 'FechaPublicacion', orden: 'desc' });
  await probar('I · publicadas, región 13', { estado: 'publicada', region: 13, ordenar_por: 'FechaPublicacion' });
})();
