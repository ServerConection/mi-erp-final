const test = require('node:test');
const assert = require('node:assert/strict');
const { esMandoWabot, empresaVisibleWabot } = require('../src/shared/waAccesoEmpresa');

test('ATC tiene alcance de mando limitado a NOVONET', () => {
  assert.equal(esMandoWabot({ perfil: 'ATC' }), true);
  assert.equal(empresaVisibleWabot({ perfil: 'ATC', empresa: 'VELSA' }), 'NOVONET');
  assert.equal(empresaVisibleWabot({ perfil: 'atc', empresa: '' }), 'NOVONET');
});

test('los demás perfiles de mando conservan su empresa', () => {
  for (const perfil of ['SUPERVISOR', 'GERENCIA', 'ANALISTA']) {
    assert.equal(esMandoWabot({ perfil }), true);
    assert.equal(empresaVisibleWabot({ perfil, empresa: 'VELSA' }), 'VELSA');
  }
  assert.equal(esMandoWabot({ perfil: 'ASESOR' }), false);
});

test('el SUPERVISOR ve todas las empresas unificadas; los demás perfiles no cambian', () => {
  const { empresasVisiblesWabot, empresasLineasWabot } = require('../src/shared/waAccesoEmpresa');
  const todas = ['NOVONET', 'VELSA', 'SEMILLERO'];
  for (const empresa of todas) {
    assert.deepEqual(empresasVisiblesWabot({ perfil: 'SUPERVISOR', empresa }).sort(), [...todas].sort());
    assert.deepEqual(empresasLineasWabot({ perfil: 'supervisor', empresa }).sort(), [...todas].sort());
  }
  assert.deepEqual(empresasVisiblesWabot({ perfil: 'SUPERVISOR', empresa: 'VENTAENLINEA' }), ['VENTAENLINEA']);
  for (const perfil of ['GERENCIA', 'ANALISTA', 'ASESOR', 'USUARIO']) {
    assert.deepEqual(empresasVisiblesWabot({ perfil, empresa: 'VELSA' }), ['VELSA']);
    assert.deepEqual(empresasLineasWabot({ perfil, empresa: 'VELSA' }), ['VELSA']);
  }
  assert.deepEqual(empresasVisiblesWabot({ perfil: 'ATC', empresa: 'VELSA' }), ['NOVONET']);
});

test('el SUPERVISOR tiene Vista Asesor de NOVONET y VELSA sin perder sus módulos', () => {
  const { obtenerPermisosUsuario, PERMISOS_POR_EMPRESA_PERFIL: P, MODULOS: M } = require('../src/config/permisos.config');
  for (const emp of ['NOVONET', 'VELSA']) {
    const p = obtenerPermisosUsuario(emp, 'SUPERVISOR');
    for (const m of P[emp].SUPERVISOR) assert.ok(p.includes(m));
    assert.ok(p.includes(M.VISTA_ASESOR) && p.includes(M.VISTA_ASESOR_VELSA));
    assert.ok(!p.includes(emp === 'NOVONET' ? M.INDICADORES_VELSA : M.INDICADORES));
  }
  assert.ok(obtenerPermisosUsuario('SEMILLERO', 'SUPERVISOR').includes(M.VISTA_ASESOR_VELSA));
  assert.deepEqual(obtenerPermisosUsuario('NOVONET', 'ANALISTA'), P.NOVONET.ANALISTA);
  assert.deepEqual(obtenerPermisosUsuario('VELSA', 'USUARIO'), P.VELSA.USUARIO);
  assert.deepEqual(obtenerPermisosUsuario('VENTAENLINEA', 'SUPERVISOR'), P.VENTAENLINEA.SUPERVISOR);
});
