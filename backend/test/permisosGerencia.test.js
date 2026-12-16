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
