const assert = require('node:assert/strict');
const test = require('node:test');
const { obtenerPermisosUsuario, MODULOS } = require('../src/config/permisos.config');

test('variantes de gerente y gerencia reciben el permiso de Redes', () => {
  for (const perfil of [
    'GERENCIA', 'GERENTE', 'gerente general', 'GERENCIA COMERCIAL',
    'GERENCIA_FINANCIERA', 'GERENTE-REGIONAL',
  ]) {
    assert.equal(
      obtenerPermisosUsuario('NOVONET', perfil).includes(MODULOS.REDES),
      true,
      perfil
    );
  }
});

test('arodriguez suma Indicadores de NOVONET y VELSA sin perder sus módulos', () => {
  const { obtenerPermisosUsuario: o, MODULOS: M } = require('../src/config/permisos.config');
  const base = o('NOVONET', 'USUARIO');
  const p = o('NOVONET', 'USUARIO', 'arodriguez');
  for (const m of base) assert.ok(p.includes(m));
  assert.ok(p.includes(M.INDICADORES) && p.includes(M.INDICADORES_VELSA));
  assert.deepEqual(o('NOVONET', 'USUARIO', 'otro'), base);
  assert.deepEqual(o('NOVONET', 'USUARIO'), base);
});
