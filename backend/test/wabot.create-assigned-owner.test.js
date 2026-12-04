const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const controllerPath = path.resolve(__dirname, '../src/controllers/wa_lines.controller.js')
const proxyPoolPath = path.resolve(__dirname, '../src/services/proxyPool.service.js')
const dbPath = path.resolve(__dirname, '../src/config/db.js')

test('un administrador crea una línea directamente a nombre del asesor elegido', async () => {
  const consultas = []
  const query = async (sql, params = []) => {
    consultas.push({ sql, params })
    if (sql.includes('SELECT id, perfil, empresa FROM usuarios')) {
      return { rows: [{ id: 55, perfil: 'ASESOR', empresa: 'VELSA' }] }
    }
    if (sql.includes('COUNT(*)::int AS total FROM lines')) return { rows: [{ total: 0 }] }
    if (sql.includes('deleted_at IS NULL LIMIT 1')) return { rows: [] }
    if (sql.includes('deleted_at IS NOT NULL')) return { rows: [] }
    if (sql.includes('INSERT INTO lines')) {
      return { rows: [{ id: 'linea-55', name: params[0], created_by: params[4], status: 'disconnected', proxy_config: {} }] }
    }
    throw new Error(`Consulta no esperada: ${sql}`)
  }

  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { query } }
  require.cache[proxyPoolPath] = {
    id: proxyPoolPath,
    filename: proxyPoolPath,
    loaded: true,
    exports: {
      construirProxyAutomatico: async () => null,
      liberarPuertoDeLinea: async () => true,
      estadoPool: async () => ({}),
    },
  }
  delete require.cache[controllerPath]
  const controller = require(controllerPath)

  let statusCode = null
  let payload = null
  await controller.create({
    user: { id: 10, usuario: 'admin', perfil: 'ADMINISTRADOR', empresa: 'NOVONET' },
    body: { name: 'LINEA ASESOR 55', owner_user_id: 55, proxy_enabled: false },
  }, {
    status(code) { statusCode = code; return this },
    json(data) { payload = data; return this },
  })

  assert.equal(statusCode, 201)
  assert.equal(payload.success, true)
  assert.equal(payload.data.created_by, 55)
  const insercion = consultas.find(({ sql }) => sql.includes('INSERT INTO lines'))
  assert.equal(insercion.params[4], 55)
  const validacion = consultas.find(({ sql }) => sql.includes('SELECT id, perfil, empresa FROM usuarios'))
  assert.deepEqual(validacion.params, [55])

  let deniedStatus = null
  let deniedPayload = null
  await controller.create({
    user: { id: 20, usuario: 'supervisor', perfil: 'SUPERVISOR', empresa: 'VELSA' },
    body: { name: 'NO AUTORIZADA', owner_user_id: 55, proxy_enabled: false },
  }, {
    status(code) { deniedStatus = code; return this },
    json(data) { deniedPayload = data; return this },
  })
  assert.equal(deniedStatus, 403)
  assert.match(deniedPayload.error, /No autorizado/)
})
