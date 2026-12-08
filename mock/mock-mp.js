// API simulada de Mercado Público (v1 OCs + v2 Compra Ágil), solo para probar sin ticket real.
// Uso: npm run mock
//   MP_BASE_URL=http://localhost:4999/v1 MP2_BASE_URL=http://localhost:4999 MP_TICKET=demo npm start
// Simulaciones:
//   POST /__nueva-ca   → publica una Compra Ágil nueva
//   POST /__cerrar     → cierra la primera Compra Ágil publicada
//   POST /__cotizar[?codigo=X] → suma 63 cotizaciones (sin cambiar fecha_ultimo_cambio)
//   POST /__nueva-oc   → emite una OC de Compra Ágil (AG) a tu empresa
//   POST /__nueva-oc-se → emite una OC que NO es de Compra Ágil (SE)
//   POST /__cerrar-varias → cierra 6 Compras Ágiles con cotizaciones (en 3 cotizó tu empresa,
//                           código 17793) y publica resultado en algunas
//   POST /__resultado  → publica el resultado (proveedor seleccionado) de las que están cerradas
const express = require('express');
const app = express();

const base = [
  ['Guantes de nitrilo talla M', 'Servicio de Salud Metropolitano Sur', 13, '42132203'],
  ['Medicamentos para botiquín', 'Hospital Regional de Concepción', 8, '51142900'],
  ['Exámenes preocupacionales', 'CESFAM Las Condes', 13, '85121800'],
  ['Notebooks para laboratorio de computación', 'Liceo Bicentenario de Temuco', 9, '43211503'],
  ['Licencias antivirus 50 equipos', 'Municipalidad de Providencia', 13, '43233205'],
  ['Material didáctico para sala cuna', 'JUNJI', 5, '60101700'],
  ['Servicio de coffee break para jornada', 'Gobierno Regional de Valparaíso', 5, '90101603'],
  ['Reparación de techumbre bodega', 'Municipalidad de Talca', 7, '72101500'],
  ['Productos de aseo para oficinas', 'Dirección del Trabajo', 16, '47131700'],
  ['Arriendo de camioneta por 15 días', 'CONAF', 14, '25101500'],
  ['Tóner para impresoras HP', 'Servicio de Impuestos Internos', 2, '44103103'],
  ['Cámaras de seguridad CCTV', 'Municipalidad de Arica', 15, '46171610'],
];
const pad = (n) => String(n).padStart(2, '0');
const isoZ = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

const compras = {};
let seq = 0;
function crear(i, publicadaHace = (i % 4) * 864e5) {
  const [nombre, org, region, cod] = base[i % base.length];
  const pub = new Date(Date.now() - publicadaHace);
  const cierre = new Date(Date.now() + ((i * 11) % 96 + 2) * 3600e3);
  const codigo = `${1057000 + i}-${100 + seq++}-COT26`;
  compras[codigo] = {
    codigo, nombre: `${nombre}${i >= base.length ? ' (' + Math.floor(i / base.length) + ')' : ''}`,
    estado: { id_estado: 2, codigo: 'publicada', glosa: 'Publicada' },
    convocatoria: { estado_convocatoria: i % 7 === 0 ? 2 : 1, descripcion: i % 7 === 0 ? 'Segundo llamado' : 'Primer llamado' },
    documentos: i % 3 === 0 ? [{ id: 1, nombre: 'especificaciones.pdf' }, { id: 2, nombre: 'anexo-economico.docx', url: 'https://example.com/anexo-economico.docx' }] : [],
    fechas: { fecha_publicacion: isoZ(pub), fecha_cierre: local(cierre), fecha_ultimo_cambio: isoZ(pub), fecha_cancelacion: null },
    montos: { moneda: 'CLP', monto_disponible: i % 5 === 4 ? 0 : (i + 1) * 180000, monto_disponible_clp: i % 5 === 4 ? 0 : (i + 1) * 180000 },
    institucion: { organismo_comprador: org, rut: '61.000.000-0', unidad_compra: 'Abastecimiento', region, nombre_region: null },
    resumen: { total_ofertas_recibidas: i % 6 },
    links: { detalle: `/v2/compra-agil/${codigo}` },
    _cat: cod,
  };
}
for (let i = 0; i < 70; i++) crear(i);

let ocupadoV1 = false;
// Historial de OCs de prueba: 40 órdenes repartidas en los últimos 60 días, con distintos estados y tipos
const ESTADOS = [[4, 'Enviada a proveedor'], [6, 'Aceptada'], [6, 'Aceptada'], [12, 'Recepción Conforme'], [9, 'Cancelada'], [13, 'Pendiente de Recepcionar']];
const ORGS = [['Servicio de Salud Araucanía Sur', 'Región de la Araucanía'], ['Hospital Base Valdivia', 'Región de Los Ríos'], ['Municipalidad de Temuco', 'Región de la Araucanía'], ['JUNJI', 'Región Metropolitana de Santiago'], ['Universidad de Chile', 'Región Metropolitana de Santiago']];
const PRODS = ['Guantes de nitrilo', 'Resmas de papel', 'Tóner HP 85A', 'Mascarillas KN95', 'Alcohol gel 1 L', 'Notebook 14"', 'Servicio de coffee break'];
const ddmmyyyy = (d) => `${pad(d.getDate())}${pad(d.getMonth() + 1)}${d.getFullYear()}`;
const ocs = [];
function nuevaOC({ diasAtras = 0, tipo, estado, total, org, prod } = {}) {
  const n = ocs.length;
  const fecha = new Date(Date.now() - diasAtras * 864e5);
  const [ce, ge] = estado || ESTADOS[n % ESTADOS.length];
  const [o, reg] = org || ORGS[n % ORGS.length];
  const t = tipo || (n % 3 === 2 ? 'SE' : 'AG');
  const p = prod || PRODS[n % PRODS.length];
  const tot = total || (n + 1) * 137_000;
  ocs.push({ Codigo: `${2000 + n}-${300 + n}-${t}26`, Nombre: p, CodigoEstado: ce, Estado: ge, Total: tot, Org: o, Reg: reg, Tipo: t,
    Lic: t === 'AG' ? `${1057000 + n}-${n}-COT26` : '', Fecha: fecha, Prod: p });
  return ocs.at(-1);
}
for (let i = 0; i < 40; i++) nuevaOC({ diasAtras: 2 + Math.floor(i * 1.5) });
nuevaOC({ diasAtras: 0, estado: [6, 'Aceptada'] }); // una de hoy que ya existía al partir

// ─── v2 ───
const ok = (payload) => ({ success: 'OK', trace: null, payload, errors: null });
const nok = (codigo, mensaje) => ({ success: 'NOK', trace: null, payload: null, errors: [{ codigo: String(codigo), mensaje, detalle: null }] });

app.use('/v2', async (req, res, next) => {
  if (req.headers.ticket !== 'demo') return res.status(401).json(nok(401, 'El ticket no existe, es inválido o no tiene permisos.'));
  await new Promise((r) => setTimeout(r, 150)); // latencia
  next();
});

app.get('/v2/compra-agil', (req, res) => {
  const q = req.query;
  if (q.id && q.q) return res.status(400).json(nok(400, 'id y q son excluyentes'));
  let l = Object.values(compras);
  if (q.estado) { const e = q.estado.split(','); l = l.filter((c) => e.includes(c.estado.codigo)); }
  if (q.region) { const r = String(q.region).split(',').map(Number); l = l.filter((c) => r.includes(c.institucion.region)); }
  // Como la API real: cambio_desde / cambio_hasta se leen como hora de Chile, ignorando la zona
  const chile = (v) => new Date(v).toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T');
  const sinZona = (v) => String(v).replace(' ', 'T').replace(/(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/, '').slice(0, 19);
  if (q.cambio_desde) l = l.filter((c) => chile(c.fechas.fecha_ultimo_cambio) >= sinZona(q.cambio_desde));
  if (q.cambio_hasta) l = l.filter((c) => chile(c.fechas.fecha_ultimo_cambio) <= sinZona(q.cambio_hasta));
  const tam = Math.min(50, Number(q.tamano_pagina) || 15), num = Number(q.numero_pagina) || 1;
  const items = l.slice((num - 1) * tam, num * tam).map(({ _cat, _provs, _oc, ...c }) => c);
  res.json(ok({ items, paginacion: { total_paginas: Math.max(1, Math.ceil(l.length / tam)), numero_pagina: num, tamano_pagina: tam, total_resultados: l.length } }));
});

app.get('/v2/compra-agil/:codigo', async (req, res, next) => {
  // Para probar respuestas lentas de la API beta: MOCK_LENTO_MS=20000
  if (process.env.MOCK_LENTO_MS) await new Promise((r) => setTimeout(r, Number(process.env.MOCK_LENTO_MS)));
  next();
}, (req, res) => {
  const c = compras[req.params.codigo];
  if (!c) return res.status(404).json(nok(404, 'No encontrada'));
  const { _cat, _provs, _oc, ...rest } = c;
  res.json(ok({
    ...rest,
    descripcion: `Se requiere ${c.nombre.toLowerCase()}. Entrega en dependencias del organismo.`,
    entrega: { direccion_entrega: 'Av. Siempre Viva 742', plazo_entrega_dias: 5 },
    presupuesto: { tipo_presupuesto: 'Disponible', moneda: 'CLP', monto_disponible: c.montos.monto_disponible, monto_disponible_clp: c.montos.monto_disponible_clp },
    productos_solicitados: [{ codigo_producto: _cat, nombre: c.nombre, descripcion: 'Según especificaciones', cantidad: 10, unidad_medida: 'EA' }],
    // Como la API real: las cotizaciones son confidenciales mientras la compra está publicada
    proveedores_cotizando: c.estado.codigo === 'publicada' ? [] : (c._provs || []),
    id_orden_compra: c._oc || null,
  }));
});

// ─── v1 ───
app.use('/v1', async (req, res, next) => {
  if (req.query.ticket !== 'demo') return res.json({ Codigo: 203, Mensaje: 'Ticket no válido.' });
  if (ocupadoV1) return res.json({ Codigo: 10500, Mensaje: 'Lo sentimos. Hemos detectado que existen peticiones simultáneas.' });
  ocupadoV1 = true; await new Promise((r) => setTimeout(r, 30)); ocupadoV1 = false; next();
});
app.get('/v1/ordenesdecompra.json', (req, res) => {
  const map = (o) => ({ Codigo: o.Codigo, Nombre: o.Nombre, CodigoEstado: o.CodigoEstado, Estado: o.Estado, Tipo: o.Tipo,
    Total: o.Total, TotalNeto: Math.round(o.Total / 1.19), Impuestos: o.Total - Math.round(o.Total / 1.19), TipoMoneda: 'CLP', CodigoLicitacion: o.Lic,
    Comprador: { NombreOrganismo: o.Org, NombreUnidad: 'Abastecimiento', RegionUnidad: o.Reg, ComunaUnidad: 'Comuna', NombreContacto: 'Ana Pérez', MailContacto: 'compras@ejemplo.cl', FonoContacto: '+56 2 2345 6789' },
    Fechas: { FechaCreacion: local(o.Fecha).replace(' ', 'T') + ':00', FechaEnvio: local(o.Fecha).replace(' ', 'T') + ':00', FechaAceptacion: [6, 12, 13].includes(o.CodigoEstado) ? local(o.Fecha).replace(' ', 'T') + ':00' : null },
    Items: { Cantidad: 1, Listado: [{ Producto: o.Prod, Categoria: 'Categoría', EspecificacionComprador: 'Según cotización', Cantidad: 10, Unidad: 'Unidad', PrecioNeto: Math.round(o.Total / 11.9), Total: o.Total }] } });
  if (req.query.codigo) return res.json({ Cantidad: 1, Listado: ocs.filter((o) => o.Codigo === req.query.codigo).map(map) });
  // Para probar un día que siempre falla: MOCK_DIA_FALLA=ddmmaaaa
  if (req.query.fecha && req.query.fecha === process.env.MOCK_DIA_FALLA) return res.status(500).json({ Codigo: 500, Mensaje: 'Error interno de prueba' });
  const l = ocs.filter((o) => !req.query.fecha || ddmmyyyy(o.Fecha) === req.query.fecha);
  if (!l.length) return res.json({ Cantidad: 0, FechaCreacion: new Date().toISOString(), Version: 'v1', Listado: [] });
  res.json({ Cantidad: l.length, Listado: l.map((o) => ({ Codigo: o.Codigo, Nombre: o.Nombre, CodigoEstado: o.CodigoEstado })) });
});
app.get('/v1/Empresas/BuscarProveedor', (req, res) => /\./.test(req.query.rutempresaproveedor)
  ? res.json({ Cantidad: 1, listaEmpresas: [{ CodigoEmpresa: '17793', NombreEmpresa: 'Mi Empresa SpA' }] })
  : res.json({ Codigo: 10200, Mensaje: 'No hay resultados de empresas.' }));

// ─── Simulaciones ───
app.post('/__nueva-ca', (req, res) => { crear(Math.floor(Math.random() * 12), 0); const c = Object.values(compras).at(-1); res.json({ codigo: c.codigo, nombre: c.nombre }); });
app.post('/__cerrar', (req, res) => {
  const c = Object.values(compras).find((x) => x.estado.codigo === 'publicada');
  c.estado = { id_estado: 3, codigo: 'cerrada', glosa: 'Cerrada' }; c.fechas.fecha_ultimo_cambio = isoZ(new Date());
  res.json({ codigo: c.codigo });
});
// Como en la API real: llegan cotizaciones, pero fecha_ultimo_cambio NO cambia (la
// sincronización incremental no se entera; ver refrescarOfertas en src/sync.js)
app.post('/__cotizar', (req, res) => {
  // Una publicada hace más de un día (fuera de la ventana de la incremental)
  const c = compras[req.query.codigo] || Object.values(compras).find((x) => x.estado.codigo === 'publicada' && Date.now() - Date.parse(x.fechas.fecha_ultimo_cambio) > 864e5);
  c.resumen = { total_ofertas_recibidas: (Number(c.resumen && c.resumen.total_ofertas_recibidas) || 0) + 63 };
  res.json({ codigo: c.codigo, ofertas: c.resumen.total_ofertas_recibidas });
});
app.post('/__nueva-oc', (req, res) => {
  res.json(nuevaOC({ tipo: 'AG', estado: [4, 'Enviada a proveedor'], total: 1_250_000, prod: 'Guantes de nitrilo' }));
});
app.post('/__nueva-oc-se', (req, res) => {
  res.json(nuevaOC({ tipo: 'SE', estado: [4, 'Enviada a proveedor'], total: 45_000_000, prod: 'Licitación grande' }));
});

// Cotizaciones de prueba. La de tu empresa usa el código 17793 (el que devuelve BuscarProveedor)
const OTROS = [['77.111.222-3', 'Comercial Andes SpA', '20001'], ['76.555.444-K', 'Distribuidora Sur Ltda.', '20002'],
  ['78.999.000-1', 'Insumos del Pacífico SpA', '20003'], ['12.345.678-5', 'Juan Pérez EIRL', '20004'], ['79.888.777-6', 'Proveedora Norte SpA', '20005']];
function cotizacion([rut, razon, codEmp], total, i, extra = {}) {
  const neto = Math.round(total / 1.19);
  return { rut_proveedor: rut, razon_social: razon, es_emt: true, id_cotizacion: 900000 + i, codigo_empresa: codEmp, codigo_sucursal_empresa: codEmp,
    estado: 2, justificacion_inadmisibilidad: null, estado_por_comprador: null, proveedor_seleccionado: 0, seleccion: { motivo_seleccion: null, criterio_seleccion: null },
    activo: true, id_oc: null, fecha_creacion: isoZ(new Date(Date.now() - (i + 2) * 3600e3)), fecha_vigencia: isoZ(new Date(Date.now() + 10 * 864e5)),
    valor_neto: neto, total_impuesto: total - neto, monto_despacho: 0, monto_total: total, nombre_impuesto: 'IVA', porcentaje_impuesto: 19,
    descripcion_cotizacion: `Ofrecemos lo solicitado según especificaciones. Entrega en ${2 + (i % 5)} días hábiles.`, descripcion: '', ...extra };
}
const NUESTRA = ['76.123.456-7', 'Mi Empresa SpA', '17793'];
app.post('/__cerrar-varias', (req, res) => {
  const abiertas = Object.values(compras).filter((x) => x.estado.codigo === 'publicada' && x.montos.monto_disponible > 0).slice(0, 6);
  // [¿cotizó tu empresa?, estado final, quién queda seleccionado]
  const planes = [[true, 'cerrada'], [true, 'proveedor_seleccionado', 'nuestra'], [true, 'proveedor_seleccionado', 'otro'], [false, 'cerrada'], [false, 'desierta'], [false, 'proveedor_seleccionado', 'otro']];
  const out = [];
  abiertas.forEach((c, k) => {
    const [nuestra, estado, sel] = planes[k];
    const base = c.montos.monto_disponible;
    const provs = OTROS.slice(0, 2 + (k % 3)).map((p, i) => cotizacion(p, Math.round(base * (0.78 + i * 0.07)), i));
    if (nuestra) provs.push(cotizacion(NUESTRA, Math.round(base * (sel === 'nuestra' ? 0.74 : 0.86)), 9));
    if (k === 2) provs[1] = { ...provs[1], estado: 3, justificacion_inadmisibilidad: 'No adjunta ficha técnica' };
    if (sel) {
      const g = sel === 'nuestra' ? provs.at(-1) : provs[0];
      g.proveedor_seleccionado = 1; g.seleccion = { motivo_seleccion: 'Menor precio', criterio_seleccion: 'Precio' };
      if (sel === 'nuestra') c._oc = `${3000 + k}-${50 + k}-AG26`;
    }
    c._provs = provs;
    c.resumen = { total_ofertas_recibidas: provs.length };
    c.estado = { id_estado: { cerrada: 3, proveedor_seleccionado: 4, desierta: 5 }[estado], codigo: estado, glosa: estado };
    c.fechas.fecha_cierre = local(new Date(Date.now() - 3600e3));
    c.fechas.fecha_ultimo_cambio = isoZ(new Date());
    out.push({ codigo: c.codigo, estado, nuestra });
  });
  res.json(out);
});
app.post('/__resultado', (req, res) => {
  const out = [];
  for (const c of Object.values(compras)) {
    if (c.estado.codigo !== 'cerrada' || !c._provs) continue;
    const g = c._provs.find((p) => p.estado !== 3); g.proveedor_seleccionado = 1; g.seleccion = { motivo_seleccion: 'Mejor relación precio-calidad', criterio_seleccion: 'Precio y plazo' };
    c.estado = { id_estado: 4, codigo: 'proveedor_seleccionado', glosa: 'Proveedor seleccionado' };
    c.fechas.fecha_ultimo_cambio = isoZ(new Date());
    out.push(c.codigo);
  }
  res.json(out);
});

app.post('/__aceptar', (req, res) => { const o = [...ocs].reverse().find((x) => x.CodigoEstado === 4); o.CodigoEstado = 6; o.Estado = 'Aceptada'; res.json({ codigo: o.Codigo }); });

app.listen(4999, () => console.log('Mock Mercado Público en http://localhost:4999'));
