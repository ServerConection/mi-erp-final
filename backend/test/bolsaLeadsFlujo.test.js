// Simula Bitrix y Postgres para probar el flujo de Bolsa Leads sin tocar nada real.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const src = (p) => require.resolve(path.join(__dirname, '../src', p));
const mock = (p, exports) => { require.cache[src(p)] = { id: src(p), filename: src(p), loaded: true, exports }; };

// ── Base falsa ──────────────────────────────────────────────────────────────
const db = { config: null, entregas: [] };
const reset = (cfg = {}) => {
  db.config = { id: 1, activo: true, modo: 'proporcion', patron: 'NVNVNNVNVN', posicion: 0, encadenar_reparto: true, categoria_origen: 43, ...cfg };
  db.entregas = [];
};
const query = async (sql, p = []) => {
  if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
  if (/FROM bolsa_leads_config/.test(sql)) return { rows: [{ ...db.config }] };
  if (/SELECT empresa FROM bolsa_leads_entregas/.test(sql)) return { rows: db.entregas.filter((e) => e.deal === p[0] && e.estado === 'entregado') };
  if (/UPDATE bolsa_leads_config SET posicion/.test(sql)) { db.config.posicion = p[0]; return { rows: [] }; }
  if (/INSERT INTO bolsa_leads_entregas/.test(sql)) {
    const estado = /'entregado'/.test(sql) ? 'entregado' : p[4];
    const e = { id: db.entregas.length + 1, deal: p[0], empresa: p[1], casilla: p[2], estado, detalle: p[4] };
    db.entregas.push(e); return { rows: [{ id: e.id }] };
  }
  if (/UPDATE bolsa_leads_entregas SET origen_lead_id/.test(sql)) { db.origenes = db.origenes || {}; db.origenes[p[0]] = p[2]; return { rows: [] }; }
  if (/UPDATE bolsa_leads_entregas SET reparto_resultado/.test(sql)) {
    db.entregas.find((e) => e.id === p[0]).reparto = p[1]; return { rows: [] };
  }
  throw new Error('SQL no simulado: ' + sql);
};
mock('config/dbErp.js', { query, connect: async () => ({ query, release() {} }) });

// ── Bitrix falso: pipelines 43 (Bolsa), 7 (NETLIFE NUEVO), 51 (VELSA) ───────
const deals = {};
let llamadasLista = 0;
let fallarMovimiento = false;
mock('services/bitrix.service.js', {
  bitrixCallNovonet: async (method, params) => {
    if (method === 'crm.deal.get') return { result: deals[params.id] || null };
    if (method === 'crm.category.list') return { result: { categories: [{ id: 43, name: 'Bolsa Leads' }, { id: 7, name: 'NETLIFE NUEVO' }, { id: 51, name: 'VELSA' }, { id: 41, name: 'SEMILLERO' }] } };
    if (method === 'crm.dealcategory.stage.list') {
      // Semillero simulado sin etapa "Contacto nuevo": se usa la primera por SORT
      if (String(params.id) === '43') return { result: [{ NAME: 'BOLSA LEADS ARTS', STATUS_ID: 'C43:PREPARATION', SORT: 20 }, { NAME: 'LECTOR LEAD', STATUS_ID: 'C43:NEW', SORT: 10 }] };
      if (String(params.id) === '41') return { result: [{ NAME: 'Seguimiento', STATUS_ID: 'C41:PREPARATION', SORT: 20 }, { NAME: 'Nuevo', STATUS_ID: 'C41:NEW', SORT: 10 }] };
      return { result: [{ NAME: 'Contacto nuevo', STATUS_ID: `C${params.id}:NEW` }] };
    }
    if (method === 'crm.item.update') {
      if (fallarMovimiento) throw new Error('Bitrix caído');
      Object.assign(deals[params.id], { CATEGORY_ID: String(params.fields.categoryId), STAGE_ID: params.fields.stageId });
      return { result: { item: { categoryId: Number(params.fields.categoryId) } } };
    }
    if (method === 'crm.status.list') return { result: [{ STATUS_ID: '7|OPENLINE', NAME: 'Formulario Velsa 1' }, { STATUS_ID: 'CALL', NAME: 'Llamada' }] };
    if (method === 'crm.deal.list' && params.filter?.ID) {
      llamadasLista++;
      return { result: params.filter.ID.filter((id) => deals[id]?.SOURCE_ID).map((id) => ({ ID: id, SOURCE_ID: deals[id].SOURCE_ID })) };
    }
    throw new Error('Método no simulado: ' + method);
  },
});
const alRepartidor = [];
mock('controllers/gestionablesWebhook.controller.js', {
  reparto: (empresa) => ({ recibirGestionable: async (req, res) => {
    alRepartidor.push([empresa, req.query.id, req.bitrixDeal]);
    res.status(200).send('OK');
  } }),
});
let botAtcSim = { aplica: false, estado: 'INACTIVO' };
mock('services/botAtc.service.js', { prepararDealBolsa: async () => botAtcSim });
let conectadosSim = null;   // null = Bitrix Live sin respuesta (no redirige)
mock('shared/bolsaLeadsConectados.js', {
  conectadosPorEmpresa: async () => conectadosSim && Object.fromEntries(Object.entries(conectadosSim).map(([e, n]) => [e, { conectados: n, nombres: [] }])),
});
let horaSim = { hora_inicio: '00:00:00', hora_fin: '23:59:59' };   // por defecto: siempre en horario
mock('shared/repartoEstado.js', { leerConfig: async () => horaSim });
process.env.GESTIONABLES_CATEGORY_ID = '';
const { distribuir, origenesDesdeBitrix } = require('../src/controllers/bolsaLeads.controller');
const nuevoDeal = (id) => (deals[id] = { ID: String(id), CATEGORY_ID: '43', STAGE_ID: 'C43:NEW' });

test('20 leads: 12 Novonet / 8 Velsa en el orden del patrón, y pasan al repartidor', async () => {
  reset(); alRepartidor.length = 0;
  const orden = [];
  for (let i = 1; i <= 20; i++) {
    nuevoDeal(i);
    const r = await distribuir(String(i));
    assert.equal(r.estado, 'entregado');
    orden.push(r.empresa === 'novonet' ? 'N' : 'V');
  }
  assert.equal(orden.join(''), 'NVNVNNVNVN'.repeat(2));
  assert.equal(deals[1].CATEGORY_ID, '7');
  assert.equal(deals[2].CATEGORY_ID, '51');
  assert.equal(deals[2].STAGE_ID, 'C51:NEW');
  assert.equal(alRepartidor.length, 20);
  assert.deepEqual(alRepartidor[1].slice(0, 2), ['velsa', '2']);
  assert.equal(alRepartidor[1][2]?.ID, '2');
  assert.equal(alRepartidor[1][2]?.CATEGORY_ID, '51');
  assert.equal(alRepartidor[1][2]?.STAGE_ID, 'C51:NEW');
});

test('el mismo lead no se entrega dos veces ni mueve el ciclo', async () => {
  reset();
  nuevoDeal(100);
  await distribuir('100');
  const r = await distribuir('100'); // ya está en Netlife → no está en Bolsa
  assert.equal(r.estado, 'omitido');
  assert.equal(db.config.posicion, 1);
});

test('si Bitrix falla, queda como error y el ciclo NO avanza', async () => {
  reset();
  nuevoDeal(200);
  fallarMovimiento = true;
  const r = await distribuir('200');
  fallarMovimiento = false;
  assert.equal(r.estado, 'error');
  assert.equal(db.config.posicion, 0);
  assert.equal(deals[200].CATEGORY_ID, '43');
});

test('apagada no toca el lead; modo solo Velsa entrega todo a Velsa', async () => {
  reset({ activo: false });
  nuevoDeal(300);
  assert.equal((await distribuir('300')).estado, 'omitido');
  assert.equal(deals[300].CATEGORY_ID, '43');
  reset({ modo: 'solo_velsa', posicion: 4 });
  for (const id of [301, 302, 303]) { nuevoDeal(id); assert.equal((await distribuir(String(id))).empresa, 'velsa'); }
  assert.equal(db.config.posicion, 4);
});

test('ciclo de 12 con SEMILLERO: 7 / 4 / 1, y los 12 pasan por su repartidor', async () => {
  reset({ patron: 'NVNNVNSNVNNV' }); alRepartidor.length = 0;
  const cuenta = { novonet: 0, velsa: 0, semillero: 0 };
  for (let i = 400; i < 412; i++) {
    nuevoDeal(i);
    const r = await distribuir(String(i));
    assert.equal(r.estado, 'entregado');
    cuenta[r.empresa]++;
  }
  assert.deepEqual(cuenta, { novonet: 7, velsa: 4, semillero: 1 });
  assert.equal(deals[406].CATEGORY_ID, '41');          // casilla 7 = S
  assert.equal(deals[406].STAGE_ID, 'C41:NEW');
  assert.equal(alRepartidor.length, 12);                // Semillero también tiene repartidor (2026-11-04)
  assert.equal(db.config.posicion, 0);                  // volvió a la casilla 1
});

test('nadie conectado en SEMILLERO: su casilla pasa a NOVONET y queda anotado', async () => {
  reset({ patron: 'NVNNVNSNVNNV', posicion: 6 });
  conectadosSim = { novonet: 4, velsa: 2, semillero: 0 };
  nuevoDeal(500);
  const r = await distribuir('500');
  conectadosSim = null;
  assert.deepEqual([r.empresa, r.casilla], ['novonet', 8]);
  assert.equal(deals[500].CATEGORY_ID, '7');
  assert.equal(db.config.posicion, 8);
  assert.match(db.entregas.at(-1).detalle, /casilla 7 era SEMILLERO sin asesores conectados/);
});

test('opción de redirigir apagada: respeta la casilla aunque no haya nadie', async () => {
  reset({ patron: 'NVNNVNSNVNNV', posicion: 6, redirigir_sin_conectados: false });
  conectadosSim = { novonet: 4, velsa: 2, semillero: 0 };
  nuevoDeal(501);
  const r = await distribuir('501');
  conectadosSim = null;
  assert.equal(r.empresa, 'semillero');
});

test('un lead en otra etapa de Bolsa Leads (ARTS, VIDIKA…) no se toca', async () => {
  reset();
  deals[600] = { ID: '600', CATEGORY_ID: '43', STAGE_ID: 'C43:PREPARATION' };
  const r = await distribuir('600');
  assert.equal(r.estado, 'omitido');
  assert.equal(deals[600].CATEGORY_ID, '43');
  assert.equal(db.config.posicion, 0);
});

test('Bot ATC pausa el reparto mientras escucha y retiene los casos ATC', async () => {
  reset();
  nuevoDeal(650);
  botAtcSim = { aplica: true, accion: 'esperar', estado: 'PENDIENTE' };
  let r = await distribuir('650');
  assert.equal(r.estado, 'en_espera_atc');
  assert.equal(deals[650].CATEGORY_ID, '43');
  assert.equal(db.config.posicion, 0);

  botAtcSim = { aplica: true, accion: 'retener', estado: 'ATC', motivo: 'Ya es cliente' };
  r = await distribuir('650');
  assert.equal(r.estado, 'atc');
  assert.equal(deals[650].CATEGORY_ID, '43');
  assert.equal(db.config.posicion, 0);
  botAtcSim = { aplica: false, estado: 'INACTIVO' };
});

test('Bot ATC libera ventas y no detectados al ciclo normal', async () => {
  reset();
  nuevoDeal(651);
  botAtcSim = { aplica: true, accion: 'liberar', estado: 'VENTAS' };
  const r = await distribuir('651');
  assert.equal(r.estado, 'entregado');
  assert.equal(deals[651].CATEGORY_ID, '7');
  assert.equal(db.config.posicion, 1);
  botAtcSim = { aplica: false, estado: 'INACTIVO' };
});

test('fuera de horario: el lead se queda en LECTOR LEAD (en espera) y no mueve el ciclo', async () => {
  reset();
  horaSim = { hora_inicio: '25:00:00', hora_fin: '25:00:01' };   // nunca en horario
  nuevoDeal(700);
  const r = await distribuir('700');
  horaSim = { hora_inicio: '00:00:00', hora_fin: '23:59:59' };
  assert.equal(r.estado, 'en_espera');
  assert.equal(deals[700].CATEGORY_ID, '43');
  assert.equal(db.config.posicion, 0);
  assert.equal(db.entregas.at(-1).estado, 'en_espera');
  // Ya en horario, se entrega normal
  assert.equal((await distribuir('700')).estado, 'entregado');
});

test('origen de Bitrix: de 50 en 50, con el nombre del origen, y queda guardado', async () => {
  reset(); llamadasLista = 0; db.origenes = {};
  const ids = [];
  for (let i = 800; i < 860; i++) { deals[i] = { ID: String(i), CATEGORY_ID: '51', SOURCE_ID: i % 2 ? '7|OPENLINE' : 'CALL' }; ids.push(String(i)); }
  const r = await origenesDesdeBitrix(ids);
  assert.equal(llamadasLista, 2);                                    // 60 leads → 2 consultas
  assert.deepEqual(r.get('801'), { id: '7|OPENLINE', nombre: 'Formulario Velsa 1' });
  assert.equal(r.get('800').nombre, 'Llamada');
  assert.equal(db.origenes['801'], 'Formulario Velsa 1');
});

test('al entregar se guarda el origen del lead', async () => {
  reset(); db.origenes = {};
  deals[900] = { ID: '900', CATEGORY_ID: '43', STAGE_ID: 'C43:NEW', SOURCE_ID: '7|OPENLINE' };
  assert.equal((await distribuir('900')).estado, 'entregado');
  assert.equal(db.origenes['900'], 'Formulario Velsa 1');
});
