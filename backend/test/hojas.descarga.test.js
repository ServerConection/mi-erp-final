/**
 * Ni asesores ni supervisores pueden descargar los Archivos Compartidos.
 *
 * El bloqueo tiene que estar en el SERVIDOR. Ocultar el botón en la pantalla
 * evita el clic, no la petición: cualquiera con la URL se lleva el Excel.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const dbPath = path.resolve(__dirname, '../src/config/db.js')
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { query: async () => ({ rows: [] }), transaction: async (fn) => fn({ query: async () => ({ rows: [] }) }) },
}

const { puedeDescargarHoja } = require('../src/middleware/hojasAcceso')
const router = require('../src/routes/hojas.routes')

/** Middlewares registrados para un método+ruta del router. */
function capasDe(metodo, ruta) {
  const capa = router.stack.find(l => l.route
    && l.route.path === ruta
    && l.route.methods[metodo])
  assert.ok(capa, `no existe ${metodo.toUpperCase()} ${ruta}`)
  return capa.route.stack.map(s => s.name)
}

test('la ruta de exportar pasa por puedeDescargarHoja', () => {
  assert.ok(capasDe('get', '/:hojaId/exportar').includes('puedeDescargarHoja'),
    'sin puedeDescargarHoja cualquier asesor puede bajarse la base entera')
})

test('leer e importar NO se bloquean: el asesor sigue trabajando', () => {
  assert.ok(!capasDe('get', '/:hojaId').includes('puedeDescargarHoja'), 'abrir el archivo debe seguir permitido')
  assert.ok(!capasDe('put', '/:hojaId/celdas').includes('puedeDescargarHoja'), 'editar celdas debe seguir permitido')
  assert.ok(!capasDe('get', '/:hojaId/historial').includes('puedeDescargarHoja'))
})

test('rechaza a asesores (USUARIO) y supervisores con 403', () => {
  for (const perfil of ['ASESOR', 'USUARIO', 'usuario', 'SUPERVISOR', 'SUPERVISOR ']) {
    let codigo = null, cuerpo = null, siguio = false
    const res = { status: (c) => { codigo = c; return res }, json: (b) => { cuerpo = b } }
    puedeDescargarHoja({ user: { perfil } }, res, () => { siguio = true })
    assert.equal(codigo, 403)
    assert.equal(siguio, false, 'no debe continuar a la descarga')
    assert.equal(cuerpo.success, false)
  }
})

test('los demas perfiles si pueden descargar', () => {
  for (const perfil of ['ADMINISTRADOR', 'GERENCIA', 'ANALISTA', 'BACKOFFICE']) {
    let siguio = false
    puedeDescargarHoja({ user: { perfil } }, { status: () => ({ json: () => {} }) }, () => { siguio = true })
    assert.equal(siguio, true, `${perfil} debería poder descargar`)
  }
})

test('sin usuario tampoco se descarga', () => {
  let siguio = false, codigo = null
  const res = { status: (c) => { codigo = c; return res }, json: () => {} }
  puedeDescargarHoja({}, res, () => { siguio = true })
  assert.equal(siguio, false)
  assert.equal(codigo, 403)
})

test('auditoria: el CSV se bloquea al supervisor, verla en pantalla no', () => {
  const capa = router.stack.find(l => l.route && l.route.path === '/auditoria').route.stack[0].handle
  const correr = (formato) => {
    let codigo = null, siguio = false
    const res = { status: (c) => { codigo = c; return res }, json: () => {} }
    capa({ user: { perfil: 'SUPERVISOR' }, query: { formato } }, res, () => { siguio = true })
    return { codigo, siguio }
  }
  assert.deepEqual(correr('csv'), { codigo: 403, siguio: false })
  assert.deepEqual(correr(undefined), { codigo: null, siguio: true })
})
