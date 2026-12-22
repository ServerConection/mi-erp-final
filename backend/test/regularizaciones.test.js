const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../src/shared/regularizaciones');

const leer = (p) => fs.readFileSync(path.join(__dirname, '../src', p), 'utf8');

test('solo ATC y ADMINISTRADOR gestionan; el asesor ve lo propio y los mandos solo leen', () => {
  assert.equal(R.alcanceDe({ perfil: 'atc' }), 'gestion');
  assert.equal(R.alcanceDe({ perfil: 'ADMINISTRADOR' }), 'gestion');
  assert.equal(R.alcanceDe({ perfil: 'USUARIO' }), 'propio');
  assert.equal(R.alcanceDe({ perfil: 'SUPERVISOR' }), 'lectura');
  assert.equal(R.alcanceDe({ perfil: 'PERFIL_NUEVO' }), 'ninguno');
  assert.equal(R.alcanceDe(null), 'ninguno');
  assert.equal(R.ladoDe('lectura'), null);
});

test('la columna sale del estado real y del último mensaje', () => {
  const pend = 'POR REGULARIZAR';
  assert.equal(R.etapaDe({ estatus_regularizacion: pend }), 'SIGUE_POR_REGULARIZAR');
  assert.equal(R.etapaDe({ estatus_regularizacion: pend, ultimo_lado: 'ATC' }), 'SIGUE_POR_REGULARIZAR');
  assert.equal(R.etapaDe({ estatus_regularizacion: '["POR REGULARIZAR"]', ultimo_lado: 'ASESOR' }), 'RESPUESTA_ASESOR');
  assert.equal(R.etapaDe({ estatus_regularizacion: 'REGULARIZADO', ultimo_lado: 'ASESOR' }), 'REGULARIZADO');
  assert.equal(R.etapaDe({ estatus_regularizacion: 'NO REQUIERE REGULARIZAR' }), 'REGULARIZADO');
});

test('ordena de la respuesta más antigua a la más nueva y sin fecha al final', () => {
  const caso = (id, respuesta_desde) => ({ id, respuesta_desde, ultimo_lado: 'ASESOR', estatus_regularizacion: 'POR REGULARIZAR' });
  const orden = R.ordenarPorAntiguedad([caso('1', null), caso('2', '2026-12-22T10:00:00Z'), caso('3', '2026-12-20T10:00:00Z'), caso('4', null)]);
  assert.deepEqual(orden.map((c) => c.id), ['3', '2', '1', '4']);
});

test('el módulo del chat nunca modifica envios_ventas', () => {
  for (const f of ['routes/regularizaciones.routes.js', 'migrations/20261222_regularizaciones_chat.sql']) {
    assert.doesNotMatch(leer(f), /(UPDATE|INSERT\s+INTO|DELETE\s+FROM|ALTER\s+TABLE|DROP)\s+(public\.)?(envios_ventas|usuarios|bitrix_webhook_leads)/i);
  }
});

test('la venta completa solo se transmite a la sala de Backoffice', () => {
  const fuente = leer('routes/backoffice.routes.js');
  assert.doesNotMatch(fuente, /getIO\(\)\.emit\(/);
  assert.equal(fuente.match(/getIO\(\)\.to\(SALA_BACKOFFICE\)\.emit\('backoffice:registro-actualizado'/g).length, 2);
});

test('usa la misma fecha mínima que Backoffice', () => {
  assert.match(leer('routes/backoffice.routes.js'), new RegExp(`FECHA_MINIMA_BACKOFFICE = '${R.FECHA_MINIMA}'`));
});

test('la ruta está montada en el monolito y en core', () => {
  assert.match(leer('app.js'), /app\.use\('\/api\/regularizaciones'/);
  assert.match(leer('entries/core.js'), /app\.use\('\/api\/regularizaciones'/);
});
