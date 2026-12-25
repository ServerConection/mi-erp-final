const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const LINEA = '11111111-1111-1111-1111-111111111111';

// Servicio con base y Bitrix simulados. Hay un deal en Contacto nuevo de NOVONET (19)
// y otro en Contacto nuevo de VELSA (51), los dos sin mensaje del bot.
function cargar(config) {
  const src = path.join(__dirname, '../src');
  const sql = [];
  const pool = {
    query: async (texto, params) => {
      sql.push({ texto, params });
      if (/SELECT clave, valor FROM public.batc_config/.test(texto)) return { rows: Object.entries(config).map(([clave, valor]) => ({ clave, valor })) };
      if (/saliente_variante_pos/.test(texto)) return { rows: [{ valor: '0' }] };
      if (/COUNT\(\*\)::int n/.test(texto)) return { rows: [{ n: 0 }] };
      return { rows: [] };
    },
  };
  const simular = (rel, exports) => { const id = require.resolve(path.join(src, rel)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
  const bitrix = [];
  const etapas = { 19: [{ STATUS_ID: 'C19:NEW', NAME: 'CONTACTO NUEVO', SORT: 10 }, { STATUS_ID: 'C19:X', NAME: 'GESTION DIARIA', SORT: 20 }],
                   51: [{ STATUS_ID: 'C51:NEW', NAME: 'Contacto Nuevo', SORT: 10 }] };
  const deals = { 19: [{ ID: '1001', DATE_CREATE: '2026-12-24T22:00:00-05:00' }], 51: [{ ID: '2002', DATE_CREATE: '2026-12-25T03:00:00-05:00' }] };
  simular('config/db.js', pool);
  simular('config/dbErp.js', { query: async () => ({ rows: [] }) });
  simular('services/bitrix.service.js', { bitrixCallNovonet: async (m, p) => {
    bitrix.push({ m, p });
    if (m === 'crm.dealcategory.stage.list') return { result: etapas[p.id] || [] };
    if (m === 'crm.deal.list') return { result: deals[p.filter.CATEGORY_ID] || [] };
    if (m === 'crm.deal.get') return { result: { ID: p.id, CATEGORY_ID: p.id === '1001' ? '19' : '51', CONTACT_ID: '5' } };
    if (m === 'crm.contact.get') return { result: { PHONE: [{ VALUE: '0991234567' }] } };
    return { result: [] };
  } });
  simular('services/botVendedor.service.js', { enHorario: () => true, llamarClasificador: async () => { throw new Error('no IA'); } });
  const id = require.resolve(path.join(src, 'services/botAtc.service.js'));
  delete require.cache[id];
  const manager = { getStatus: () => 'connected', sendText: async () => ({ key: { id: 'x' } }) };
  return { atc: require(id), sql, bitrix, manager };
}
const CFG = { saliente_activo: 'true', solo_primer_mensaje: 'true', saliente_linea: LINEA, saliente_variantes: 'Hola', saliente_fuente: 'contacto_nuevo' };

test('Contacto nuevo (todos): busca en NOVONET y VELSA por la etapa Contacto nuevo y encola a los dos', async () => {
  const x = cargar(CFG);
  x.atc.iniciar(x.manager); await x.atc._revisar();
  const listas = x.bitrix.filter((b) => b.m === 'crm.deal.list');
  assert.deepEqual(listas.map((b) => [b.p.filter.CATEGORY_ID, b.p.filter.STAGE_ID]), [['19', 'C19:NEW'], ['51', 'C51:NEW']]);
  const encolados = x.sql.filter((q) => /INSERT INTO public.batc_sesiones \(origen, bitrix_id, line_id, telefono, jid, estado, modo, etapa_detalle\)/.test(q.texto));
  assert.deepEqual(encolados.map((q) => [q.params[0], q.params[3]]).sort(), [['1001', 'POR_ENVIAR'], ['2002', 'POR_ENVIAR']]);
});

test('la fuente se acepta en la configuración', async () => {
  const x = cargar(CFG);
  assert.equal((await x.atc.leerConfig(true)).saliente_fuente, 'contacto_nuevo');
});
