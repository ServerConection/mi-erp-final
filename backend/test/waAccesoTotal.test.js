const test = require('node:test');
const assert = require('node:assert');
const { accesoTotalWabot, soloWabotTotal } = require('../src/shared/waAccesoEmpresa');

test('acceso total a WABOT: administrador y jasimbana sí; el resto no', () => {
  assert.equal(accesoTotalWabot({ perfil: 'ADMINISTRADOR', usuario: 'x' }), true);
  assert.equal(accesoTotalWabot({ perfil: 'ANALISTA', usuario: 'jasimbana' }), true);
  assert.equal(accesoTotalWabot({ perfil: 'ANALISTA', usuario: ' JASIMBANA ' }), true);
  assert.equal(accesoTotalWabot({ perfil: 'ANALISTA', usuario: 'otro' }), false);
  assert.equal(accesoTotalWabot({ perfil: 'SUPERVISOR', usuario: 'dleonardi' }), false);
  assert.equal(accesoTotalWabot(null), false);
});

test('middleware soloWabotTotal: deja pasar o responde 403', () => {
  let paso = false, codigo = null;
  const res = { status(c) { codigo = c; return this; }, json() { return this; } };
  soloWabotTotal({ user: { perfil: 'ANALISTA', usuario: 'jasimbana' } }, res, () => { paso = true; });
  assert.equal(paso, true);
  paso = false;
  soloWabotTotal({ user: { perfil: 'ANALISTA', usuario: 'otro' } }, res, () => { paso = true; });
  assert.equal(paso, false); assert.equal(codigo, 403);
});
