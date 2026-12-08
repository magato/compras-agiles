// Mantiene en la base local todas las Compras Ágiles publicadas (abiertas a cotizar).
//  · Sincronización completa: recorre región por región (la API pagina hasta 10.000
//    resultados por consulta y a nivel nacional hay más). Se hace al partir y una vez al día.
//  · Sincronización incremental: cada pocos minutos pide solo lo que cambió desde la
//    última vez (parámetro cambio_desde), agrega las nuevas y saca las que cerraron.
//  · Conteo de cotizaciones: la incremental NO lo mantiene al día, porque recibir una
//    cotización no cambia fecha_ultimo_cambio (una compra vista con 0 seguía en 0 hasta la
//    descarga completa del día siguiente). Por eso cada ejecución vuelve a descargar algunas
//    regiones por turno (refrescarOfertas) y cada compra guarda cuándo se confirmó su conteo.
//    Además, las que cierran pronto (donde se decide si postular) se piden una por una en
//    cada ejecución (refrescarPorCerrar), con un tope de consultas.
//  · Detalle: la descripción y los productos solicitados vienen en otra llamada; se
//    descargan en segundo plano (con tope diario) y al abrir una compra en el sitio.
const api = require('./mp');
const store = require('./store');
const cfg = require('./config');
const { clasificar } = require('./sectores');
const { crearFiltro } = require('./exclusiones');

const REGIONES = {
  15: 'Arica y Parinacota', 1: 'Tarapacá', 2: 'Antofagasta', 3: 'Atacama', 4: 'Coquimbo',
  5: 'Valparaíso', 13: 'Metropolitana', 6: "O'Higgins", 7: 'Maule', 16: 'Ñuble', 8: 'Biobío',
  9: 'Araucanía', 14: 'Los Ríos', 10: 'Los Lagos', 11: 'Aysén', 12: 'Magallanes',
};

const estado = { corriendo: false, tipo: '', paginas: 0, paginasTotal: 0, errores: 0, mensaje: '' };

// Lleva cualquier fecha de la API a hora de Chile "AAAA-MM-DDTHH:mm:ss" (comparable como texto)
function aChile(s) {
  if (!s) return null;
  let v = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(v)) v = v.replace(' ', 'T');
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(v)) {
    const d = new Date(v);
    if (isNaN(d)) return null;
    return d.toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T');
  }
  return v.length === 16 ? v + ':00' : v.slice(0, 19);
}

function urlFicha(codigo) { return cfg.urlFicha.replace('{codigo}', encodeURIComponent(codigo)); }

// Conteo de cotizaciones y cuándo se confirmó con la API (ofertasAl, ISO). Si la respuesta no
// trae el dato, se conserva el último conocido con su fecha original (queda marcado como viejo).
function conteoOfertas(valor, previo) {
  const n = valor == null || valor === '' || isNaN(Number(valor)) ? null : Number(valor);
  if (n != null) return { ofertas: n, ofertasAl: new Date().toISOString() };
  return { ofertas: previo ? previo.ofertas ?? null : null, ofertasAl: previo ? previo.ofertasAl || null : null };
}

function normalizar(it, previo) {
  const inst = it.institucion || {};
  const montos = it.montos || {};
  const f = it.fechas || {};
  const montoCLP = Number(montos.monto_disponible_clp) > 0 ? Math.round(Number(montos.monto_disponible_clp)) : null;
  const c = {
    codigo: it.codigo,
    nombre: it.nombre || '',
    estado: (it.estado && it.estado.codigo) || '',
    convocatoria: Number((it.convocatoria && it.convocatoria.estado_convocatoria) || 1),
    organismo: inst.organismo_comprador || '',
    rutOrganismo: inst.rut || '',
    unidad: inst.unidad_compra || '',
    regionId: inst.region != null ? Number(inst.region) : null,
    region: inst.nombre_region || REGIONES[inst.region] || '',
    moneda: montos.moneda || 'CLP',
    monto: Number(montos.monto_disponible) || null,
    montoCLP,
    fechaPublicacion: aChile(f.fecha_publicacion),
    fechaCierre: aChile(f.fecha_cierre),
    fechaCambio: f.fecha_ultimo_cambio || null,
    ...conteoOfertas(it.resumen && it.resumen.total_ofertas_recibidas, previo),
    documentos: (it.documentos || []).length,
    url: urlFicha(it.codigo),
    detalle: previo ? previo.detalle : null,
  };
  c.sectores = clasificar({
    nombre: c.nombre, organismo: c.organismo,
    descripcion: c.detalle ? c.detalle.descripcion : '',
    codigos: c.detalle ? c.detalle.productos.map((p) => p.codigo) : [],
  });
  return c;
}

function guardarItem(it) {
  const db = store.db;
  const cod = it.codigo;
  if (!cod) return;
  if (it.estado && it.estado.codigo && it.estado.codigo !== 'publicada') {
    // Cerró (o se canceló): se anota para revisar si tu empresa cotizó (ver src/enviadas.js)
    const previa = db.compras[cod];
    if (previa) {
      db.porRevisar = db.porRevisar || {};
      if (Object.keys(db.porRevisar).length < 6000) db.porRevisar[cod] = { regionId: previa.regionId, cerrada: new Date().toISOString() };
    }
    delete db.compras[cod];
    return;
  }
  db.compras[cod] = normalizar(it, db.compras[cod]);
}

// Recorre todas las páginas de una consulta (página 1 primero; el resto en paralelo)
async function paginar(params, alItem) {
  const base = { ...params, tamano_pagina: 50 };
  const p1 = await api.compraAgilListado({ ...base, numero_pagina: 1 });
  if (!p1) return 0;
  (p1.items || []).forEach(alItem);
  estado.paginas++;
  const total = (p1.paginacion && p1.paginacion.total_paginas) || 1;
  estado.paginasTotal += total;
  const resto = [];
  for (let n = 2; n <= Math.min(total, 200); n++) {
    resto.push(api.compraAgilListado({ ...base, numero_pagina: n }).then((p) => {
      (p && p.items || []).forEach(alItem);
      estado.paginas++;
    }));
  }
  const r = await Promise.allSettled(resto);
  const fallas = r.filter((x) => x.status === 'rejected');
  if (fallas.length) throw fallas[0].reason;
  return (p1.paginacion && p1.paginacion.total_resultados) || 0;
}

async function completa() {
  const db = store.db;
  const inicio = new Date().toISOString();
  const vistos = new Set();
  let huboError = false;
  Object.assign(estado, { tipo: 'completa', paginas: 0, paginasTotal: 0, errores: 0, mensaje: 'Descargando Compras Ágiles publicadas, región por región…' });

  await Promise.all(Object.keys(REGIONES).map(async (r) => {
    try {
      await paginar({ estado: 'publicada', region: r, ordenar_por: 'FechaPublicacion' }, (it) => { vistos.add(it.codigo); guardarItem(it); });
    } catch (e) {
      huboError = true; estado.errores++;
      if (e.fatal) throw e;
      console.warn(`[sync] región ${r}: ${e.message}`);
    }
  }));

  // Solo si todo salió bien se eliminan las que ya no aparecen como publicadas
  if (!huboError) for (const c of Object.keys(db.compras)) if (!vistos.has(c)) delete db.compras[c];
  db.ultimaSyncCompleta = inicio;
  db.ultimoCambio = inicio;
}

// La API v2 interpreta cambio_desde / cambio_hasta como HORA DE CHILE y no considera la zona
// horaria: si se le manda la hora UTC (ej. 19:30Z), la lee como 19:30 de Chile, una ventana
// futura, y responde 0 resultados (así la incremental nunca traía nada). Por eso se manda la
// hora de Chile sin zona: "AAAA-MM-DDTHH:mm:ss". (Sus fecha_ultimo_cambio también vienen en
// hora de Chile aunque terminen en "Z".)
function horaChileApi(fecha) {
  return new Date(fecha).toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T');
}

async function incremental() {
  const db = store.db;
  const inicio = new Date().toISOString();
  // 5 minutos de traslape con la ventana anterior, para no perder cambios en el borde
  const desde = horaChileApi(new Date(db.ultimoCambio).getTime() - 5 * 60e3);
  Object.assign(estado, { tipo: 'incremental', paginas: 0, paginasTotal: 0, errores: 0, mensaje: 'Buscando cambios recientes…' });
  // Sin filtro de estado: así también se entera de las que cerraron o se cancelaron
  const n = await paginar({ cambio_desde: desde, cambio_hasta: horaChileApi(inicio) }, guardarItem);
  db.ultimoCambio = inicio;
  estado.cambios = n;
  return n;
}

// Vuelve a descargar el listado de algunas regiones (por turno) solo para refrescar el conteo
// de cotizaciones de las compras abiertas. Con el valor por defecto (4 regiones por ejecución
// cada 15 min) cada región se refresca más o menos cada hora. No elimina compras: de eso se
// encargan la incremental y la completa.
async function refrescarOfertas() {
  const db = store.db;
  const ids = Object.keys(REGIONES);
  const n = Math.min(cfg.ofertasRegionesPorEjecucion, ids.length);
  if (n <= 0) return 0;
  const ini = (Number(db.turnoOfertas) || 0) % ids.length;
  const lote = Array.from({ length: n }, (_, i) => ids[(ini + i) % ids.length]);
  db.turnoOfertas = (ini + n) % ids.length;
  let ok = 0;
  await Promise.all(lote.map(async (r) => {
    try {
      await paginar({ estado: 'publicada', region: r, ordenar_por: 'FechaPublicacion' }, guardarItem);
      ok++;
    } catch (e) {
      estado.errores++;
      if (e.fatal) throw e;
      console.warn(`[sync] conteo de cotizaciones, región ${r}: ${e.message}`);
    }
  }));
  return ok;
}

// Las Compras Ágiles que cierran pronto son en las que se decide si postular: en cada ejecución
// (también la rápida del botón) se pide el detalle de las próximas en cerrar (1 consulta por
// compra, hasta `max`), en orden de cierre. La API no permite ordenar ni filtrar el listado por
// fecha de cierre, por eso va una por una. El sitio muestra el número SOLO en estas, y solo si se
// confirmó hace 30 min o menos. Se frena si hoy ya se usó el 80% del límite diario de la API,
// para no arriesgar los avisos de órdenes de compra (entonces el sitio no muestra números).
async function refrescarPorCerrar(rapida, inicio) {
  const db = store.db;
  const { horas } = cfg.ofertasPrioridad;
  const { max } = cfg.ofertasPrioridad;
  if (max <= 0) return 0;
  const dia = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
  const usadas = (((db.consumo || {})[dia] || {}).total || 0) + api.consumoEjecucion().total;
  if (usadas > cfg.limiteDiario * 0.8) {
    console.warn('[sync] conteo de las que cierran pronto: se omite, el consumo de hoy pasa el 80% del límite');
    return 0;
  }
  // Solo las que el sitio muestra por defecto: ni Salud ni con palabra vetada, y que no cierren
  // en menos de 30 min (no alcanzaría a cotizar). Así las primeras del listado ordenado por
  // cierre siempre tienen su número confirmado, aunque cierren en más de 6 horas.
  const desde = horaChileApi(Date.now() + 30 * 60e3);
  const hasta = horas > 0 ? horaChileApi(Date.now() + horas * 3600e3) : '9';
  const filtro = crearFiltro(cfg.excluirPalabras);
  const lista = Object.values(db.compras)
    .filter((c) => c.fechaCierre && c.fechaCierre > desde && c.fechaCierre <= hasta && !(c.ofertasAl && c.ofertasAl >= inicio)) // no las ya refrescadas en esta ejecución
    .filter((c) => !(c.sectores || []).includes('salud') && !filtro.excluye(c))
    .sort((a, b) => a.fechaCierre.localeCompare(b.fechaCierre))
    .slice(0, max);
  let ok = 0;
  await Promise.allSettled(lista.map(async (c) => {
    const d = await api.compraAgilDetalle(c.codigo);
    const actual = db.compras[c.codigo];
    if (!d || !actual || !d.resumen || d.resumen.total_ofertas_recibidas == null) return;
    Object.assign(actual, conteoOfertas(d.resumen.total_ofertas_recibidas, actual));
    ok++;
  }));
  return ok;
}

// Descarga detalle (descripción, productos, entrega) y reclasifica por categoría de producto
async function cargarDetalle(codigo) {
  const db = store.db;
  const d = await api.compraAgilDetalle(codigo);
  if (!d) return null;
  const detalle = {
    descripcion: (d.descripcion || '').slice(0, 3000),
    productos: (d.productos_solicitados || []).map((p) => ({
      codigo: String(p.codigo_producto || ''), nombre: p.nombre || '', descripcion: p.descripcion || '',
      cantidad: p.cantidad, unidad: p.unidad_medida || '',
    })),
    entrega: { direccion: (d.entrega && d.entrega.direccion_entrega) || '', plazoDias: (d.entrega && d.entrega.plazo_entrega_dias) ?? null },
    tipoPresupuesto: (d.presupuesto && d.presupuesto.tipo_presupuesto) || '',
    documentos: api.documentosDe(d),
    cargado: new Date().toISOString(),
  };
  if (db.compras[codigo]) {
    db.compras[codigo].detalle = detalle;
    const c = db.compras[codigo];
    // El detalle también trae el conteo de cotizaciones: se aprovecha para dejarlo al día
    if (d.resumen && d.resumen.total_ofertas_recibidas != null) Object.assign(c, conteoOfertas(d.resumen.total_ofertas_recibidas, c));
    c.sectores = clasificar({ nombre: c.nombre, organismo: c.organismo, descripcion: detalle.descripcion, codigos: detalle.productos.map((p) => p.codigo) });
    store.save();
  }
  return detalle;
}

async function enriquecer() {
  const db = store.db;
  const hoy = new Date().toISOString().slice(0, 10);
  if (db.detallesHoy.fecha !== hoy) db.detallesHoy = { fecha: hoy, n: 0 };
  const cupo = cfg.detalleMaxDia - db.detallesHoy.n;
  if (cupo <= 0) return;
  // Primero las más recientes
  const pendientes = Object.values(db.compras).filter((c) => !c.detalle)
    .sort((a, b) => (b.fechaPublicacion || '').localeCompare(a.fechaPublicacion || ''))
    .slice(0, Math.min(cupo, cfg.detallePorEjecucion));
  if (!pendientes.length) return;
  estado.mensaje = `Descargando detalle de ${pendientes.length} compras para clasificarlas mejor…`;
  await Promise.allSettled(pendientes.map((c) => cargarDetalle(c.codigo).then(() => db.detallesHoy.n++)));
}

// rapida = actualización pedida desde el botón de la plataforma: solo los cambios recientes,
// sin la descarga completa diaria ni detalles, para que termine en 1 a 3 minutos.
async function sincronizar({ forzarCompleta = false, rapida = false } = {}) {
  if (estado.corriendo) return estado;
  estado.corriendo = true;
  const db = store.db;
  try {
    const antigua = !db.ultimaSyncCompleta || Date.now() - new Date(db.ultimaSyncCompleta) > 24 * 3600e3;
    if (!db.ultimoCambio || forzarCompleta || (antigua && !rapida)) await completa();
    else {
      const inicio = new Date().toISOString();
      await incremental();
      if (!rapida) estado.refrescadas = await refrescarOfertas();
      estado.porCerrar = await refrescarPorCerrar(rapida, inicio);
    }
    db.ultimaSync = new Date().toISOString();
    store.save(true);
    if (!rapida) await enriquecer();
    estado.mensaje = `Listo: ${Object.keys(db.compras).length} Compras Ágiles abiertas en la base.` +
      (estado.tipo === 'incremental' ? ` ${estado.cambios || 0} cambios desde la ejecución anterior.` : '') +
      (estado.refrescadas ? ` Conteo de cotizaciones refrescado en ${estado.refrescadas} región(es).` : '') +
      (estado.porCerrar ? ` Cotizaciones confirmadas en las ${estado.porCerrar} próximas en cerrar.` : '');
  } catch (e) {
    estado.mensaje = e.codigo === 'tiempo'
      ? `Actualización parcial (${Object.keys(db.compras).length} Compras Ágiles en la base); lo pendiente sigue en la próxima ejecución.`
      : `Error: ${e.message}`;
    console.error('[sync]', e.message);
  } finally {
    estado.corriendo = false;
    estado.refrescadas = 0;
    estado.porCerrar = 0;
    store.save(true);
  }
  return estado;
}

module.exports = { sincronizar, cargarDetalle, estado, REGIONES, horaChileApi };
