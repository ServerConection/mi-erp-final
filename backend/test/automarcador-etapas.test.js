const test = require('node:test')
const assert = require('node:assert/strict')
const { crearMovedorEtapas } = require('../src/services/automarcadorEtapas.service')
const svc = require('../src/services/automarcadorBitrix.service')

function bitrixFalso({ stage = 'C5:NEW', campoTipo = 'enumeration', categoria = '5' } = {}) {
  const llamadas = []
  const fn = async (metodo, params) => {
    llamadas.push({ metodo, params })
    if (metodo === 'crm.deal.get') return { result: { ID: params.id, CATEGORY_ID: categoria, STAGE_ID: stage } }
    if (metodo === 'crm.dealcategory.stage.list') return { result: [
      { STATUS_ID: 'C5:NEW', NAME: 'CONTACTO NUEVO' },
      { STATUS_ID: 'C5:LOSE', NAME: 'DESCARTE' },
      { STATUS_ID: 'C5:UC_PEND', NAME: 'PENDIENTE CIERRE' },
      { STATUS_ID: 'C5:UC_NC', NAME: 'VOLVER A LLAMAR NO CONTESTA' },
      { STATUS_ID: 'C51:UC_PEND', NAME: 'GESTION DIARIA/ PENDIENTE CIERRE' },
    ] }
    if (metodo === 'crm.deal.fields') return { result: {
      TITLE: { type: 'string', title: 'Nombre' },
      UF_CRM_RAZON: { type: campoTipo, formLabel: 'Razón Descarte', items: [{ ID: '101', VALUE: 'Número errado' }, { ID: '102', VALUE: 'Precio' }] },
    } }
    if (metodo === 'crm.deal.update') return { result: true }
    throw new Error('método inesperado ' + metodo)
  }
  return { fn, llamadas }
}

test('mueve el deal a la etapa por nombre (sin importar tildes/mayúsculas)', async () => {
  const b = bitrixFalso()
  const r = await crearMovedorEtapas({ bitrix: b.fn }).mover({ dealId: '718509', etapa: 'Pendiente cierre' })
  const upd = b.llamadas.find(l => l.metodo === 'crm.deal.update')
  assert.deepEqual(upd.params.fields, { STAGE_ID: 'C5:UC_PEND' })
  assert.equal(r.etapa, 'PENDIENTE CIERRE')
})

test('DESCARTE: mueve y llena la razón (lista de Bitrix) en la misma actualización', async () => {
  const b = bitrixFalso()
  await crearMovedorEtapas({ bitrix: b.fn }).mover({ dealId: '7', etapa: 'DESCARTE', razon: 'numero errado' })
  const upd = b.llamadas.find(l => l.metodo === 'crm.deal.update')
  assert.deepEqual(upd.params.fields, { STAGE_ID: 'C5:LOSE', UF_CRM_RAZON: '101' })
})

test('DESCARTE con campo de texto guarda la razón tal cual', async () => {
  const b = bitrixFalso({ campoTipo: 'string' })
  await crearMovedorEtapas({ bitrix: b.fn }).mover({ dealId: '7', etapa: 'DESCARTE', razon: 'Cliente molesto' })
  assert.equal(b.llamadas.find(l => l.metodo === 'crm.deal.update').params.fields.UF_CRM_RAZON, 'Cliente molesto')
})

test('errores claros: etapa que no existe, razón que no existe, sin deal', async () => {
  const m = crearMovedorEtapas({ bitrix: bitrixFalso().fn })
  await assert.rejects(m.mover({ dealId: '7', etapa: 'ZONA PELIGROSA' }), /no existe en el embudo/)
  await assert.rejects(m.mover({ dealId: '7', etapa: 'DESCARTE', razon: 'Otra' }), /razón "Otra" no existe/)
  await assert.rejects(m.mover({ dealId: '', etapa: 'DESCARTE' }), /no tiene negociación/)
})

test('si ya está en esa etapa no llama a update', async () => {
  const b = bitrixFalso({ stage: 'C5:UC_PEND' })
  const r = await crearMovedorEtapas({ bitrix: b.fn }).mover({ dealId: '7', etapa: 'PENDIENTE CIERRE' })
  assert.equal(r.sinCambio, true)
  assert.ok(!b.llamadas.some(l => l.metodo === 'crm.deal.update'))
})

test('razones de descarte salen en vivo del campo de Bitrix', async () => {
  const r = await crearMovedorEtapas({ bitrix: bitrixFalso().fn }).razonesDescarte()
  assert.deepEqual(r, { lista: true, opciones: ['Número errado', 'Precio'], existe: true })
})

test('opciones del asesor: cada botón muestra una etapa y guarda una tipificación válida', () => {
  assert.ok(svc.OPCIONES_ETAPA.length >= 10)
  for (const o of svc.OPCIONES_ETAPA) assert.ok(svc.TIPIFICACIONES.includes(o.tipificacion), o.tipificacion)
  assert.ok(svc.OPCIONES_ETAPA.some(o => o.etapa === 'DESCARTE' && o.tipificacion === 'Descarte'))
})

test('más de 15 días para cierre: mueve a su etapa y no cierra al cliente', async () => {
  const movidos = []
  const r = await tipificarComo({ item_id: 5, tipificacion: 'Más de 15 días para cierre' },
    { db: dbTip('VELSA'), movedor: { mover: async (a) => { movidos.push(a); return { etapa: a.etapa } } } })
  assert.equal(movidos[0].etapa, 'MAS DE 15 DIAS PARA CIERRE')
  assert.equal(r.data.etapa_ok, true)
  assert.ok(!svc.TIPIFICACIONES_FINALES.includes('Más de 15 días para cierre'))
})

test('tipificar Descarte exige la razón', async () => {
  svc._reset()
  await assert.rejects(svc.tipificar(1, { item_id: 5, tipificacion: 'Descarte' }, { query: async () => ({ rows: [] }) }), /razón de descarte/)
})

// ── Flujo del asesor: tipificar → mover etapa en Bitrix ─────────────────────
const { crearDialerController } = require('../src/controllers/llamadasBitrixDialer.controller')
function dbTip(empresa = 'NOVONET', dealId = '718509') {
  const consultas = []
  return { consultas, query: async (sql, params) => {
    consultas.push({ sql, params })
    if (/UPDATE automarcador_bx_items SET tipificacion/.test(sql)) return { rows: [{ id: 5, proximo_intento: null, deal_id: dealId, empresa }] }
    return { rows: [] }
  } }
}
async function tipificarComo(body, { db = dbTip(), movedor }) {
  svc._reset()
  const c = crearDialerController({ bitrixApp: {}, db, portalUrl: '', registro: { configurado: () => false }, movedor })
  let salida
  await c.tipificar({ asesor: { usuarioId: 9 }, body }, { json: (j) => { salida = j }, status() { return this } })
  return salida
}

test('al tipificar DESCARTE mueve el deal con su razón y avisa al asesor', async () => {
  const movidos = []
  const db = dbTip()
  const r = await tipificarComo({ item_id: 5, tipificacion: 'Descarte', razon_descarte: 'Número errado' },
    { db, movedor: { mover: async (a) => { movidos.push(a); return { etapa: 'DESCARTE' } } } })
  assert.deepEqual(movidos, [{ dealId: '718509', etapa: 'DESCARTE', razon: 'Número errado' }])
  assert.equal(r.data.etapa_ok, true)
  assert.match(r.data.etapa_msg, /Movido a DESCARTE/)
  assert.ok(db.consultas.some(q => /etapa_sync = \$2/.test(q.sql) && q.params[1] === 'ok'))
})

test('si Bitrix falla, la tipificación queda y el asesor ve el motivo', async () => {
  const r = await tipificarComo({ item_id: 5, tipificacion: 'Contrata' },
    { movedor: { mover: async () => { throw new Error('La etapa "PENDIENTE CIERRE" no existe en el embudo de esta negociación') } } })
  assert.equal(r.success, true)
  assert.equal(r.data.etapa_ok, false)
  assert.match(r.data.etapa_msg, /no existe en el embudo/)
})

test('Velsa: tipifica y mueve etapa', async () => {
  const movidos = []
  const r = await tipificarComo({ item_id: 5, tipificacion: 'Contrata' },
    { db: dbTip('VELSA'), movedor: { mover: async (a) => { movidos.push(a); return { etapa: 'GESTION DIARIA/ PENDIENTE CIERRE' } } } })
  assert.deepEqual(movidos, [{ dealId: '718509', etapa: 'PENDIENTE CIERRE', razon: null }])
  assert.equal(r.data.etapa_ok, true)
})

test('Velsa categoría 51: usa pendiente cierre propio y envía rechazos a DESCARTE', async () => {
  const pendiente = bitrixFalso({ categoria: '51' })
  await crearMovedorEtapas({ bitrix: pendiente.fn }).mover({ dealId: '7', etapa: 'PENDIENTE CIERRE' })
  assert.equal(pendiente.llamadas.find(l => l.metodo === 'crm.deal.update').params.fields.STAGE_ID, 'C51:UC_PEND')

  const rechazo = bitrixFalso({ categoria: '51' })
  await crearMovedorEtapas({ bitrix: rechazo.fn }).mover({ dealId: '8', etapa: 'OTRO PROVEEDOR' })
  assert.equal(rechazo.llamadas.find(l => l.metodo === 'crm.deal.update').params.fields.STAGE_ID, 'C5:LOSE')
})
