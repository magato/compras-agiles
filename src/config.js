// Configuración. En GitHub se toma de los "Secrets" del repositorio (ver README).
// En tu computador puedes usar un archivo .env para probar.
try { require('dotenv').config(); } catch { /* dotenv solo se usa en local */ }

const env = process.env;
const num = (v, d) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));
const list = (v) => (v || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
const path = require('path');

module.exports = {
  mp: {
    baseUrl: (env.MP_BASE_URL || 'https://api.mercadopublico.cl/servicios/v1/publico').replace(/\/$/, ''),
    base2Url: (env.MP2_BASE_URL || 'https://api2.mercadopublico.cl').replace(/\/$/, ''),
    ticket: env.MP_TICKET || '',
    rutProveedor: env.MP_RUT_PROVEEDOR || '',
    codigoProveedor: env.MP_CODIGO_PROVEEDOR || '',
    delayMs: num(env.MP_DELAY_MS, 1100),
    v2Concurrencia: num(env.MP2_CONCURRENCIA, 6),
    v2PausaMs: num(env.MP2_PAUSA_MS, 400),
  },
  detalleMaxDia: num(env.DETALLE_MAX_DIA, 10000),
  detallePorEjecucion: num(env.DETALLE_POR_EJECUCION, 1000),
  // Detalles por actualización rápida (casi todas las ejecuciones lo son). Con 0 no se descargan.
  detallePorRapida: num(env.DETALLE_POR_RAPIDA, 50),
  // Consultas diarias que los detalles nunca usan: quedan para el listado y las órdenes de compra
  reservaDiaria: num(env.RESERVA_DIARIA_API, 1500),
  // Cada cuántos minutos se vuelve a descargar el listado de TODAS las Compras Ágiles abiertas
  // para renovar el número de cotizaciones recibidas (la descarga completa diaria se adelanta).
  // Cuesta ~1 consulta por cada 50 abiertas. Con 0 se vuelve a la descarga completa una vez al día.
  renovarOfertasMin: num(env.RENOVAR_OFERTAS_MIN, 30),
  // Límite diario de consultas del ticket (referencia para el monitor de consumo)
  limiteDiario: num(env.LIMITE_DIARIO_API, 10000),
  ocSoloCompraAgil: env.OC_SOLO_COMPRA_AGIL !== '0',
  // Historial de órdenes de compra: días hacia atrás que se descargan (de a poco)
  diasHistorialOC: num(env.DIAS_HISTORIAL_OC, 365),
  diasHistorialPorEjecucion: num(env.DIAS_HISTORIAL_POR_EJECUCION, 12),
  // Usuarios con acceso al sitio (secret SITE_USUARIOS, una línea "usuario:clave" por persona)
  usuarios: require('./cifrado').leerUsuarios(env.SITE_USUARIOS),
  // Token de GitHub (solo permiso "Actions") para que el botón "Actualizar ahora" lance
  // la actualización. Se publica CIFRADO: solo lo pueden usar los usuarios con clave.
  disparo: env.GH_DISPARO_TOKEN ? {
    token: env.GH_DISPARO_TOKEN.trim(),
    repo: env.GITHUB_REPOSITORY || '',
    ref: env.GITHUB_REF_NAME || 'main',
    workflow: 'actualizar.yml',
  } : null,
  // Palabras que marcan una Compra Ágil para el botón "Excluir palabras vetadas" (ver src/exclusiones.js)
  excluirPalabras: require('./exclusiones').leerPalabras(env.EXCLUIR_PALABRAS),
  // Página de Mercado Público donde se acepta o rechaza una OC ({codigo} se reemplaza).
  // Por defecto, la ficha de la OC: con la sesión iniciada como proveedor ahí están los botones.
  urlGestionOC: env.OC_URL_GESTION || 'https://www.mercadopublico.cl/PurchaseOrder/Modules/PO/DetailsPurchaseOrder.aspx?codigoOC={codigo}',
  // Página de la Compra Ágil para cotizar ("postular") y descargar sus adjuntos
  urlPostular: env.CA_URL_POSTULAR || 'https://compra-agil.mercadopublico.cl/resumen-cotizacion/{codigo}',
  urlFicha: env.CA_URL_FICHA || 'https://compra-agil.mercadopublico.cl/resumen-cotizacion/{codigo}',
  mail: {
    host: env.SMTP_HOST || (env.SMTP_USER && /@gmail\.com$/i.test(env.SMTP_USER) ? 'smtp.gmail.com' : ''),
    port: num(env.SMTP_PORT, 465),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || env.SMTP_USER || '',
    to: list(env.MAIL_TO),
  },
  // WhatsApp gratis vía CallMeBot: "telefono:apikey", uno por línea o separados por coma
  callmebot: list(env.CALLMEBOT).map((x) => { const [phone, apikey] = x.split(':').map((s) => s.trim()); return { phone, apikey }; }).filter((x) => x.phone && x.apikey),
  telegram: { token: env.TELEGRAM_BOT_TOKEN || '', chats: list(env.TELEGRAM_CHAT_ID) },
  dryRun: env.NOTIFY_DRY_RUN === '1',
  dataFile: env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json'), // si hay ticket se guarda cifrado como db.enc
  publicDir: env.PUBLIC_DIR || path.join(__dirname, '..', 'public'),
};
