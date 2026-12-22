const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { empresaAutomarcador } = require('../src/shared/empresaAutomarcador')
const listas = require('../src/services/waBitrixContactLists.service')

function pasar(user, query = {}) {
  const req = { user, query }
  let paso = false, status = null
  empresaAutomarcador(req, { status(s) { status = s; return { json() {} } } }, () => { paso = true })
  return { req, paso, status }
}

test('arodriguez puede trabajar VELSA y la base sale de VELSA', () => {
  const original = { id: 9, usuario: 'arodriguez', perfil: 'ANALISTA', empresa: 'NOVONET' }
  const { req, paso } = pasar(original, { empresa: 'velsa' })
  assert.equal(paso, true)
  assert.equal(req.user.empresa, 'VELSA')
  assert.equal(req.user.id, 9)
  assert.equal(listas.empresaElegida(req.user, {}), 'VELSA')
  assert.equal(original.empresa, 'NOVONET') // la sesión no cambia
})

test('sin elegir empresa sigue con la suya, y una inválida se rechaza', () => {
  assert.equal(pasar({ usuario: 'arodriguez', empresa: 'NOVONET' }).req.user.empresa, 'NOVONET')
  assert.equal(pasar({ usuario: 'arodriguez', empresa: 'NOVONET' }, { empresa: 'OTRA' }).status, 400)
  assert.equal(pasar({ usuario: 'arodriguez', empresa: 'NOVONET' }, { empresa: ['NOVONET', 'VELSA'] }).status, 400)
})

test('los demás usuarios nunca cambian de empresa', () => {
  for (const u of [{ usuario: 'jnavarrete', perfil: 'SUPERVISOR' }, { usuario: 'bpineda', perfil: 'ADMINISTRADOR' }, { usuario: 'arodriguez2', perfil: 'ANALISTA' }]) {
    const { req, paso } = pasar({ ...u, empresa: 'NOVONET' }, { empresa: 'VELSA' })
    assert.equal(paso, true)
    assert.equal(req.user.empresa, 'NOVONET')
  }
})

test('no se le abre WABOT: la elección de bases de WABOT queda igual', () => {
  assert.equal(listas.puedeElegirEmpresa({ usuario: 'arodriguez', perfil: 'ANALISTA' }), false)
})

test('va después de los permisos y la lista coincide con la del frontend', () => {
  const leer = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8')
  assert.match(leer('../src/routes/llamadas.routes.js'), /router\.use\('\/bitrix', soloAutomarcador, require\('\.\.\/shared\/empresaAutomarcador'\)/)
  assert.match(leer('../src/routes/llamadasWhatsapp.routes.js'), /'\/admin', auth\.soloAutomarcador, empresaAutomarcador/)
  const lista = (p) => leer(p).match(/USUARIOS_MULTIEMPRESA = new Set\(\[(.*?)\]\)/)[1]
  assert.equal(lista('../src/shared/empresaAutomarcador.js'), lista('../../frontend/src/utils/empresaAutomarcador.js'))
})
