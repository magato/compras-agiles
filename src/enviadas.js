// Compras Ágiles en las que tu empresa envió una cotización ("Compras Ágiles Enviadas").
//
// La API pública de Mercado Público no permite pedir "las Compras Ágiles donde cotizó tal
// proveedor", y mientras una Compra Ágil está abierta sus cotizaciones son confidenciales.
// Por eso se juntan tres fuentes:
//   1. Registro desde el sitio: al enviar una cotización se registra con su monto y el enlace
//      al documento (PDF/Word en Drive, OneDrive, etc.). Llega CIFRADO por el input
//      "cotizacion" del workflow (lo manda el sitio con el permiso GH_DISPARO_TOKEN).
//   2. Detección automática: cuando una Compra Ágil del listado cierra, se consulta su detalle
//      (con tope diario) y, si entre los proveedores que cotizaron está tu empresa, se agrega.
//   3. Órdenes de compra de Compra Ágil emitidas a tu empresa (ahí fuiste seleccionado).
// Luego cada una se sigue hasta que publica resultados: estado, cotizaciones recibidas,
// proveedores que cotizaron y sus montos (visibles desde el cierre) y proveedor seleccionado.
const api = require('./mp');
const store = require('./store');
const cfg = require('./config');
const { descifrar, llaveDatos } = require('./cifrado');

const CODIGO_CA = /^\d+-\d+-COT\d{2}$/i;
// Estados de la Compra Ágil (estado.codigo en la API v2) que ya tienen resultado
const CON_RESULTADO = new Set(['proveedor_seleccionado', 'oc_emitida', 'desierta', 'cancelada']);
const GLOSAS = { publicada: 'Publicada', cerrada: 'Cerrada', proveedor_seleccionado: 'Proveedor seleccionado', oc_emitida: 'OC emitida', desierta: 'Desierta', cancelada: 'Cancelada' };
const MAX_REFRESCO = 30; // detalles por ejecución para seguir las ya registradas
const DIAS_COLA = 4; // una compra cerrada que no se alcanzó a revisar en 4 días se descarta
const DIAS_SEGUIR_RESULTADO = 3; // con resultado, se revisa 1 vez al día unos días más (por la OC)

const ahoraChile = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T');
const limpiarRut = (r) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase().replace(/^0+/, '');
const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const bool = (v) => v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true';

function enviadas() {
  const db = store.db;
  if (!db.enviadas) db.enviadas = {};
  if (!db.porRevisar) db.porRevisar = {};
  if (!db.revisionesHoy) db.revisionesHoy = { fecha: '', n: 0 };
  return db.enviadas;
}

function esNuestra(p) {
  const db = store.db;
  const rut = limpiarRut(cfg.mp.rutProveedor || (db.proveedor && db.proveedor.rut));
  const cod = String(cfg.mp.codigoProveedor || (db.proveedor && db.proveedor.codigo) || '');
  return !!((rut && limpiarRut(p.rut_proveedor) === rut) || (cod && String(p.codigo_empresa || '') === cod));
}

// Detalle de la API v2 → lo que guarda y publica esta sección
function normalizarDetalle(d) {
  const inst = d.institucion || {};
  const f = d.fechas || {};
  const pres = d.presupuesto || {};
  const montos = d.montos || {};
  const estado = (d.estado && d.estado.codigo) || '';
  const proveedores = (d.proveedores_cotizando || []).map((p) => {
    const sel = p.seleccion || {};
    const est = p.estado && typeof p.estado === 'object' ? (p.estado.codigo || p.estado.id) : p.estado;
    return {
      rut: p.rut_proveedor || '',
      razonSocial: p.razon_social || '',
      emt: p.es_emt == null ? null : bool(p.es_emt),
      idCotizacion: p.id_cotizacion != null ? String(p.id_cotizacion) : '',
      inadmisible: String(est) === '3' || /inadmis/i.test(String(est)),
      justificacion: p.justificacion_inadmisibilidad || '',
      seleccionado: bool(p.proveedor_seleccionado),
      motivoSeleccion: sel.motivo_seleccion || '',
      criterioSeleccion: sel.criterio_seleccion || '',
      fecha: p.fecha_creacion || null,
      vigencia: p.fecha_vigencia || null,
      neto: num(p.valor_neto),
      impuesto: num(p.total_impuesto),
      despacho: num(p.monto_despacho),
      total: num(p.monto_total),
      nombreImpuesto: p.nombre_impuesto || '',
      porcentajeImpuesto: num(p.porcentaje_impuesto),
      descripcion: String(p.descripcion_cotizacion || p.descripcion || '').slice(0, 2000),
      nuestra: esNuestra(p),
    };
  });
  const oc = d.orden_compra || {};
  return {
    nombre: d.nombre || '',
    estado,
    estadoGlosa: GLOSAS[estado] || (d.estado && d.estado.glosa) || estado,
    convocatoria: num(d.convocatoria && d.convocatoria.estado_convocatoria),
    organismo: inst.organismo_comprador || '',
    unidad: inst.unidad_compra || '',
    region: inst.nombre_region || '',
    regionId: num(inst.region),
    montoCLP: num(pres.monto_disponible_clp) || num(montos.monto_disponible_clp),
    fechaPublicacion: f.fecha_publicacion || null,
    fechaCierre: f.fecha_cierre ? String(f.fecha_cierre).replace(' ', 'T').slice(0, 19) : null,
    descripcion: String(d.descripcion || '').slice(0, 3000),
    productos: (d.productos_solicitados || []).map((p) => ({ nombre: p.nombre || '', descripcion: p.descripcion || '', cantidad: p.cantidad, unidad: p.unidad_medida || '' })),
    documentos: (d.documentos || []).map((x) => x.nombre).filter(Boolean),
    entrega: { direccion: (d.entrega && d.entrega.direccion_entrega) || '', plazoDias: d.entrega ? d.entrega.plazo_entrega_dias ?? null : null },
    ofertas: num(d.resumen && d.resumen.total_ofertas_recibidas) ?? (proveedores.length || null),
    ordenCompra: oc.codigo_orden_compra || d.id_orden_compra || oc.id_orden_compra || null,
    proveedores,
  };
}

// Copia los datos del listado (si la compra sigue abierta, el listado está al día sin gastar consultas)
function datosListado(c) {
  return {
    nombre: c.nombre, estado: 'publicada', estadoGlosa: 'Publicada', convocatoria: c.convocatoria,
    organismo: c.organismo, unidad: c.unidad, region: c.region, regionId: c.regionId, montoCLP: c.montoCLP,
    fechaPublicacion: c.fechaPublicacion, fechaCierre: c.fechaCierre, ofertas: c.ofertas,
  };
}

function asegurar(codigo, origen) {
  const e = enviadas();
  const db = store.db;
  const r = e[codigo] || (e[codigo] = { codigo, origenes: [], agregada: new Date().toISOString(), info: null, consultada: null });
  if (!r.origenes.includes(origen)) r.origenes.push(origen);
  if (!r.info && db.compras[codigo]) r.info = datosListado(db.compras[codigo]);
  return r;
}

// ─── 1. Registro desde el sitio (input "cotizacion", cifrado con la llave de datos) ───
function registrarDesdeSitio(texto) {
  if (!texto) return null;
  if (!cfg.usuarios.length) return 'No se pudo registrar la cotización: faltan usuarios (SITE_USUARIOS).';
  let p;
  try { p = JSON.parse(descifrar(llaveDatos(cfg.usuarios), String(texto).trim()).toString('utf8')); }
  catch { return 'No se pudo leer la cotización enviada desde el sitio (¿cambiaron las claves?). Regístrala de nuevo.'; }
  // El sitio manda un lote: { registros: [...] }, en el orden en que se hicieron
  const lista = Array.isArray(p.registros) ? p.registros.slice(0, 20) : [p];
  return lista.map(registrarUno).join(' · ');
}

function registrarUno(p) {
  if (!p || typeof p !== 'object') return 'Registro vacío';
  const codigo = String(p.codigo || '').trim().toUpperCase();
  if (!CODIGO_CA.test(codigo)) return `Código de Compra Ágil no válido: ${codigo.slice(0, 40)}`;
  const e = enviadas();
  if (p.accion === 'quitar') {
    const r = e[codigo];
    if (r) {
      r.origenes = r.origenes.filter((o) => o !== 'manual');
      delete r.registro;
      if (!r.origenes.length) delete e[codigo];
    }
    return `Registro de cotización quitado: ${codigo}`;
  }
  const doc = String(p.documento || '').trim();
  const r = asegurar(codigo, 'manual');
  r.registro = {
    monto: num(p.monto) != null && num(p.monto) >= 0 ? Math.round(num(p.monto)) : null,
    documento: /^https:\/\/\S+$/i.test(doc) ? doc.slice(0, 1000) : '',
    nota: String(p.nota || '').slice(0, 500),
    usuario: String(p.usuario || '').slice(0, 60),
    fecha: p.fecha || new Date().toISOString(),
  };
  r.consultada = null; // trae el detalle en esta misma ejecución
  return `Cotización registrada: ${codigo}`;
}

// ─── 3. Órdenes de compra de Compra Ágil emitidas a tu empresa ───
// Código de la Compra Ágil de origen de una OC. La API casi nunca llena CodigoLicitacion en las
// OC de Compra Ágil; el código suele venir en el nombre ("...vía compra ágil: 1142-215-COT26").
const COT_EN_TEXTO = /\b\d+-\d+-COT\d{2}\b/i;
function codigoCompraAgil(o) {
  const lic = String(o.licitacion || '').trim().toUpperCase();
  if (CODIGO_CA.test(lic)) return lic;
  for (const t of [o.nombre, o.descripcion, ...(o.items || []).map((i) => i.especificacion)]) {
    const m = String(t || '').match(COT_EN_TEXTO);
    if (m) return m[0].toUpperCase();
  }
  return '';
}

function desdeOrdenes() {
  for (const o of Object.values(store.db.ordenes || {})) {
    const cod = codigoCompraAgil(o);
    if (!o.codigo || !cod) continue;
    const r = asegurar(cod, 'oc');
    r.oc = { codigo: o.codigo, estado: o.estado, total: o.total, url: o.url, nombre: o.nombre, comprador: o.comprador, region: o.region, fecha: o.fechaEnvio || o.fechaCreacion || null };
  }
}

async function traerDetalle(r) {
  const d = await api.compraAgilDetalle(r.codigo);
  r.consultada = new Date().toISOString();
  if (!d) return false;
  const info = normalizarDetalle(d);
  // Si la API todavía no informa las ofertas, se conserva el último conteo conocido
  if (info.ofertas == null && r.info) info.ofertas = r.info.ofertas;
  r.info = info;
  if (CON_RESULTADO.has(info.estado) && !r.conResultado) r.conResultado = r.consultada;
  return true;
}

// ¿Cuándo volver a consultar el detalle de una registrada?
function vencida(r, ahora = Date.now()) {
  const db = store.db;
  const i = r.info || {};
  if (!r.consultada) return true;
  const hace = ahora - new Date(r.consultada).getTime();
  if (r.conResultado) {
    const dias = (ahora - new Date(r.conResultado).getTime()) / 864e5;
    return dias < DIAS_SEGUIR_RESULTADO && hace > 24 * 3600e3;
  }
  const abierta = db.compras[r.codigo] || (i.estado === 'publicada' && (!i.fechaCierre || i.fechaCierre > ahoraChile()));
  if (abierta) return hace > 12 * 3600e3; // abierta: el listado ya trae lo que cambia
  return hace > 60 * 60e3; // cerrada sin resultado: cada hora
}

// ─── 2. Detección: compras del listado que cerraron (las anota sync.js en db.porRevisar) ───
async function detectar(cupo) {
  const db = store.db;
  const hoy = new Date().toISOString().slice(0, 10);
  if (db.revisionesHoy.fecha !== hoy) db.revisionesHoy = { fecha: hoy, n: 0 };
  const limite = Date.now() - DIAS_COLA * 864e5;
  for (const [c, v] of Object.entries(db.porRevisar)) if (!(new Date(v.cerrada).getTime() > limite) || db.enviadas[c]) delete db.porRevisar[c];
  const filtro = cfg.enviadas.regiones;
  const cola = Object.entries(db.porRevisar)
    .filter(([, v]) => (!filtro.length || filtro.includes(Number(v.regionId))) && !(v.revisada && Date.now() - new Date(v.revisada).getTime() < 2 * 3600e3))
    .sort((a, b) => String(b[1].cerrada).localeCompare(String(a[1].cerrada)));
  const n = Math.min(cupo, cfg.enviadas.detectarMaxDia - db.revisionesHoy.n, cola.length);
  let encontradas = 0;
  await Promise.allSettled(cola.slice(0, Math.max(0, n)).map(async ([cod]) => {
    let d;
    try { d = await api.compraAgilDetalle(cod); }
    catch (e) { if (e.codigo === 'tiempo') throw e; return; } // queda en la cola para otra ejecución
    db.revisionesHoy.n++;
    if (!d) { delete db.porRevisar[cod]; return; }
    db.porRevisar[cod].revisada = new Date().toISOString();
    const estado = (d.estado && d.estado.codigo) || '';
    const provs = d.proveedores_cotizando || [];
    if (provs.some(esNuestra)) {
      const r = asegurar(cod, 'detectada');
      r.info = normalizarDetalle(d);
      r.consultada = new Date().toISOString();
      if (CON_RESULTADO.has(r.info.estado)) r.conResultado = r.consultada;
      encontradas++;
      delete db.porRevisar[cod];
    } else if (estado !== 'publicada' && (provs.length || CON_RESULTADO.has(estado))) {
      delete db.porRevisar[cod]; // ya muestra las cotizaciones y no está la tuya
    } else if (estado === 'publicada') {
      delete db.porRevisar[cod];
    }
    // cerrada sin cotizaciones visibles todavía: se vuelve a intentar en otra ejecución
  }));
  return { revisadas: n, encontradas };
}

let ultimo = { mensaje: '' };
async function revisarEnviadas({ rapida = false } = {}) {
  const db = store.db;
  enviadas();
  const tieneProveedor = !!(cfg.mp.rutProveedor || cfg.mp.codigoProveedor || db.proveedor);
  desdeOrdenes();
  // Las registradas cuyo detalle hay que traer o actualizar (las recién registradas, primero)
  const pendientes = Object.values(db.enviadas).filter((r) => vencida(r))
    .sort((a, b) => (a.consultada ? 1 : 0) - (b.consultada ? 1 : 0) || String(a.consultada).localeCompare(String(b.consultada)))
    .slice(0, rapida ? 20 : MAX_REFRESCO);
  let refrescadas = 0;
  await Promise.allSettled(pendientes.map(async (r) => {
    try { if (await traerDetalle(r)) refrescadas++; } catch (e) { if (e.codigo === 'tiempo') throw e; console.warn(`[enviadas] ${r.codigo}: ${e.message}`); }
  }));
  // Mientras siga abierta, los datos que cambian (cotizaciones recibidas, cierre) vienen del listado
  for (const r of Object.values(db.enviadas)) {
    const c = db.compras[r.codigo];
    if (c && r.info) Object.assign(r.info, { ofertas: c.ofertas ?? r.info.ofertas, fechaCierre: c.fechaCierre || r.info.fechaCierre, montoCLP: c.montoCLP ?? r.info.montoCLP });
    else if (c && !r.info) r.info = datosListado(c);
  }
  let det = { revisadas: 0, encontradas: 0 };
  if (!rapida && tieneProveedor && cfg.enviadas.detectarMaxDia > 0) det = await detectar(cfg.enviadas.detectarPorEjecucion);
  store.save(true);
  const total = Object.keys(db.enviadas).length;
  ultimo = {
    mensaje: `${total} Compras Ágiles enviadas en seguimiento · ${refrescadas} actualizadas` +
      (det.revisadas ? ` · ${det.revisadas} cerradas revisadas (${det.encontradas} con tu cotización)` : '') +
      ` · ${Object.keys(db.porRevisar).length} cerradas por revisar`,
  };
  return ultimo;
}

// Abiertos / cerrados / con resultados publicados (igual que en el escritorio de Mercado Público)
function categoria(r) {
  const i = r.info || {};
  // Registrada (o importada) sin datos todavía y que ya no está en el listado de abiertas: cerró
  if (!r.info && !r.oc && !store.db.compras[r.codigo]) return 'cerrados';
  if (CON_RESULTADO.has(i.estado) || (i.proveedores || []).some((p) => p.seleccionado) || r.oc) return 'resultados';
  if ((!i.estado || i.estado === 'publicada') && (!i.fechaCierre || i.fechaCierre > ahoraChile())) return 'abiertos';
  return 'cerrados';
}

function paraPublicar() {
  const db = store.db;
  return Object.values(enviadas()).map((r) => {
    const i = r.info || {};
    const nuestra = (i.proveedores || []).find((p) => p.nuestra) || null;
    return {
      codigo: r.codigo,
      origenes: r.origenes,
      categoria: categoria(r),
      registro: r.registro || null,
      oc: r.oc || null,
      consultada: r.consultada,
      ...i,
      estadoGlosa: GLOSAS[i.estado] || i.estadoGlosa || '',
      nombre: i.nombre || (r.oc && r.oc.nombre) || '',
      organismo: i.organismo || (r.oc && r.oc.comprador) || '',
      region: i.region || (r.oc && r.oc.region) || '',
      // Monto de tu cotización: el que informa Mercado Público (desde el cierre); si aún no, el registrado
      nuestroMonto: nuestra && nuestra.total != null ? nuestra.total : (r.registro && r.registro.monto != null) ? r.registro.monto : (r.oc ? r.oc.total : null),
      url: cfg.urlFicha.replace('{codigo}', encodeURIComponent(r.codigo)),
      abierta: !!db.compras[r.codigo],
    };
  });
}

module.exports = { codigoCompraAgil, revisarEnviadas, registrarDesdeSitio, paraPublicar, categoria, normalizarDetalle, estado: () => ultimo, CODIGO_CA };
