// Diagnóstico 3: la incremental corregida contra la API real, con una base temporal vacía
// (no toca la rama "estado" ni publica nada). Simula que la ejecución anterior fue hace 10 min.
const os = require('os'), path = require('path'), fs = require('fs');
process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'diag-')), 'db.json');
process.env.DETALLE_POR_EJECUCION = '0';
const store = require('../src/store');
const { sincronizar, estado } = require('../src/sync');
const api = require('../src/mp');
(async () => {
  const ahora = Date.now();
  store.db.ultimaSyncCompleta = new Date(ahora - 3600e3).toISOString(); // evita la descarga completa
  store.db.ultimoCambio = new Date(ahora - 10 * 60e3).toISOString();
  await sincronizar();
  const cs = Object.values(store.db.compras);
  console.log('RESULTADO:', estado.mensaje);
  console.log('consultas a la API:', JSON.stringify(api.consumoEjecucion()));
  const recientes = cs.filter((c) => c.fechaPublicacion >= new Date(ahora - 20 * 60e3).toLocaleString('sv-SE', { timeZone: 'America/Santiago' }).replace(' ', 'T'));
  console.log(`publicadas en los últimos 20 min: ${recientes.length} · ejemplo:`, recientes.slice(0, 3).map((c) => `${c.codigo} pub ${c.fechaPublicacion} cierre ${c.fechaCierre}`));
})();
