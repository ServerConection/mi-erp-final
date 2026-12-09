import assert from 'node:assert/strict';
import { puedeAccederAdministracion, puedeAccederBilletera, puedeAccederComisiones, puedeAccederHorarios } from './accesoAdministracion.js';

for (const perfil of ['ADMINISTRADOR', 'administrador', ' Administrador ', 'GERENCIA', 'GERENTE', 'DATOS', 'GERENCIA COMERCIAL', 'GERENTE GENERAL', 'gerencia financiera']) {
  assert.equal(puedeAccederAdministracion(perfil), true, perfil);
}
for (const perfil of ['SUPERVISOR', 'ATC', 'ANALISTA', 'TTHH', 'USUARIO', 'ASESOR', '']) {
  assert.equal(puedeAccederAdministracion(perfil), false, perfil);
}
assert.equal(puedeAccederComisiones('ANALISTA'), true);
assert.equal(puedeAccederComisiones('CONTABILIDAD'), true);
assert.equal(puedeAccederBilletera('CONTABILIDAD'), true);
assert.equal(puedeAccederAdministracion('CONTABILIDAD'), false);
assert.equal(puedeAccederComisiones('SUPERVISOR'), false);
for (const usuario of ['actacordinador', 'asistenteth', 'reclutamiento']) {
  assert.equal(puedeAccederHorarios('ASESOR', usuario), true, usuario);
  assert.equal(puedeAccederAdministracion('ASESOR'), false, usuario);
}
console.log('OK acceso Administracion frontend');
