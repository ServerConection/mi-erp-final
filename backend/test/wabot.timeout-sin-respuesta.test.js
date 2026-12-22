const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const src = (f) => path.resolve(__dirname, '../src', f)

// Base en memoria: una conversación, con las mismas consultas que usa el motor.
function montar({ flow, campania = null, botLinea = 'bot-1' }) {
  const conv = { id: 'c1', line_id: 'l1', wa_number: '593999999999', status: 'active', current_node_id: null, context_data: {} }
  const db = { conv, intervino: false, enviados: [], conectada: true, flow }
  const query = async (sql, p = []) => {
    if (sql.includes('SELECT flow_json')) return { rows: [{ flow_json: db.flow }] }
    if (sql.includes('SELECT * FROM conversations')) return { rows: [structuredClone(conv)] }
    if (sql.includes('SELECT bot_id FROM lines')) return { rows: [{ bot_id: botLinea }] }
    if (sql.includes('AS intervino')) {
      const at = conv.context_data._timeoutAt
      return { rows: conv.status === 'active' && at && at <= db.ahora ? [{ id: conv.id, timeout_at: at, intervino: db.intervino }] : [] }
    }
    if (sql.includes("- '_timeoutAt'")) {
      if (conv.context_data._timeoutAt !== p[1]) return { rows: [] }
      if (sql.includes("status='active'") && conv.status !== 'active') return { rows: [] }
      delete conv.context_data._timeoutAt; delete conv.context_data._timeoutDesde
      return { rows: [structuredClone(conv)] }
    }
    if (sql.includes('jsonb_build_object')) {
      conv.current_node_id = p[0]
      conv.context_data = { ...JSON.parse(p[1]), _timeoutDesde: 'x', _timeoutAt: `T${p[3]}` }
    } else if (sql.includes('SET current_node_id=$1')) {
      conv.current_node_id = p[0]; conv.context_data = JSON.parse(p[1])
    } else if (sql.includes('SET context_data=$1')) conv.context_data = JSON.parse(p[0])
    return { rows: [] }
  }
  db.ahora = 'T~' // todo vencido
  require.cache[src('config/db.js')] = { id: 'db', filename: 'db', loaded: true, exports: { query } }
  delete require.cache[src('services/FlowEngine.js')]
  delete require.cache[src('services/wa_timeout.service.js')]
  const FlowEngine = require(src('services/FlowEngine.js'))
  FlowEngine.prototype._sleep = async () => {}
  const Servicio = require(src('services/wa_timeout.service.js'))
  const manager = {
    sendText: async (_l, _n, t) => { db.enviados.push(t) },
    sendList: async (_l, _n, o) => { db.enviados.push(o.title) },
    getAllStatuses: () => ({ l1: { status: db.conectada ? 'connected' : 'disconnected' } }),
    _botDeCampania: async () => campania,
  }
  const engine = new FlowEngine(manager, {})
  db.escribe = (text, botId = 'bot-1') => engine.process({ lineId: 'l1', waNumber: '593999999999@s.whatsapp.net', text, conv: { id: 'c1' }, botId })
  const servicio = new Servicio(manager, {})
  db.revisar = () => servicio.checkTimeouts()
  return db
}

// La conexión 'timeout' va PRIMERA a propósito: no debe robarse la respuesta normal.
const flujo = (min = 10, destino = 'rec') => ({
  nodes: [
    { id: 's', type: 'startNode' },
    { id: 'p', type: 'waitResponseNode', data: { question: 'Nombre?', variable: 'nombre', timeoutSeconds: min } },
    { id: 'ok', type: 'messageNode', data: { text: 'Hola {{nombre}}' } },
    { id: 'rec', type: 'messageNode', data: { text: 'Sigues ahi?' } },
  ],
  edges: [
    { source: 'p', target: destino, sourceHandle: 'timeout' },
    { source: 's', target: 'p', sourceHandle: 'default' },
    { source: 'p', target: 'ok', sourceHandle: 'default' },
  ],
})

test('si no responde, va al nodo de la salida timeout, una sola vez', async () => {
  const db = montar({ flow: flujo() })
  await db.escribe('hola')
  assert.equal(db.conv.context_data._timeoutAt, 'T10')
  await db.revisar(); await db.revisar()
  assert.deepEqual(db.enviados, ['Nombre?', 'Sigues ahi?'])
})

test('si responde a tiempo, sigue el camino normal y se cancela', async () => {
  const db = montar({ flow: flujo() })
  await db.escribe('hola'); await db.escribe('Ana'); await db.revisar()
  assert.deepEqual(db.enviados, ['Nombre?', 'Hola Ana'])
})

test('sin segundos configurados no se programa nada', async () => {
  const db = montar({ flow: flujo(0) })
  await db.escribe('hola'); await db.revisar()
  assert.equal(db.conv.context_data._timeoutAt, undefined)
  await db.escribe('Ana')
  assert.deepEqual(db.enviados, ['Nombre?', 'Hola Ana'])
})

test('con segundos pero sin conexion ⏰ no se programa nada', async () => {
  const f = flujo(); f.edges.shift()
  const db = montar({ flow: f })
  await db.escribe('hola')
  assert.equal(db.conv.context_data._timeoutAt, undefined)
})

test('si un asesor tomo el chat o escribio, no dispara', async () => {
  let db = montar({ flow: flujo() })
  await db.escribe('hola'); db.conv.status = 'human_takeover'; await db.revisar()
  assert.deepEqual(db.enviados, ['Nombre?'])
  db = montar({ flow: flujo() })
  await db.escribe('hola'); db.intervino = true; await db.revisar(); db.intervino = false; await db.revisar()
  assert.deepEqual(db.enviados, ['Nombre?'])
})

test('linea caida: espera y dispara al reconectar', async () => {
  const db = montar({ flow: flujo() })
  await db.escribe('hola'); db.conectada = false; await db.revisar()
  assert.equal(db.enviados.length, 1)
  db.conectada = true; await db.revisar()
  assert.equal(db.enviados.length, 2)
})

test('un ciclo de recordatorios se corta a los 3 y se renueva si el cliente escribe', async () => {
  const f = flujo(); f.edges.push({ source: 'rec', target: 'p', sourceHandle: 'default' })
  const db = montar({ flow: f })
  await db.escribe('hola')
  for (let i = 0; i < 10; i++) await db.revisar()
  assert.equal(db.enviados.filter(t => t === 'Sigues ahi?').length, 3)
  await db.escribe('Ana')
  assert.equal(db.enviados.at(-1), 'Hola Ana')
  assert.equal(db.conv.context_data._timeoutsSeguidos, undefined)
})

test('bot de campania cerrada no dispara; abierta si', async () => {
  for (const [campania, total] of [[null, 1], ['bot-c', 2]]) {
    const db = montar({ flow: flujo(), campania })
    await db.escribe('hola', 'bot-c'); await db.revisar()
    assert.equal(db.enviados.length, total)
  }
})

test('menu: opcion no reconocida reinicia el tiempo; opcion valida sigue su ruta', async () => {
  const db = montar({ flow: {
    nodes: [
      { id: 's', type: 'startNode' },
      { id: 'm', type: 'pollNode', data: { title: 'Menu', timeoutSeconds: 5, options: [{ label: 'Planes', nextNodeId: 'ok' }] } },
      { id: 'ok', type: 'messageNode', data: { text: 'Planes!' } },
      { id: 'rec', type: 'messageNode', data: { text: 'Sigues ahi?' } },
    ],
    edges: [{ source: 'm', target: 'rec', sourceHandle: 'timeout' }, { source: 's', target: 'm' }, { source: 'm', target: 'ok', sourceHandle: 'opt-0' }],
  } })
  await db.escribe('hola'); await db.escribe('zzz')
  assert.equal(db.conv.context_data._timeoutAt, 'T5')
  await db.escribe('1'); await db.revisar()
  assert.equal(db.enviados.at(-1), 'Planes!')
  assert.ok(!db.enviados.includes('Sigues ahi?'))
})

test('sin pregunta: solo espera; si responde guarda la variable y sigue, si no va a ⏰', async () => {
  for (const responde of [true, false]) {
    const f = flujo(); f.nodes[1].data.question = ''
    const db = montar({ flow: f })
    await db.escribe('hola')
    assert.deepEqual(db.enviados, [])
    if (responde) await db.escribe('Ana')
    await db.revisar()
    assert.deepEqual(db.enviados, [responde ? 'Hola Ana' : 'Sigues ahi?'])
  }
})
