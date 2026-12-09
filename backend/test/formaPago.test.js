const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizarFormaPago, esPagoTarjeta, esPagoTarjetaSql } = require('../src/shared/formaPago');

test('normaliza tildes, puntuacion, mayusculas y espacios', () => {
  assert.equal(normalizarFormaPago('  Tarjeta de crédito.  '), 'TARJETA DE CREDITO');
  assert.equal(normalizarFormaPago('TARJETA   DE   CREDITO'), 'TARJETA DE CREDITO');
});

test('reconoce variantes de tarjeta de credito', () => {
  for (const valor of [
    'TARJETA DE CRÉDITO',
    'TARJETA DE CREDITO.',
    'Tarjeta de crédito',
    '  tarjeta   de crédito  ',
    'PAGO CON TARJETA DE CRÉDITO',
  ]) {
    assert.equal(esPagoTarjeta(valor), true, valor);
  }
});

test('no clasifica otras formas de pago como tarjeta', () => {
  for (const valor of ['EFECTIVO', 'CUENTA AHORROS', 'CUENTA CORRIENTE', '', null]) {
    assert.equal(esPagoTarjeta(valor), false, String(valor));
  }
});

test('genera una expresion SQL normalizada para los reportes', () => {
  const expresion = esPagoTarjetaSql('mb.j_forma_pago');
  assert.match(expresion, /TRANSLATE/);
  assert.match(expresion, /REGEXP_REPLACE/);
  assert.match(expresion, /TARJETA DE CREDITO/);
  assert.throws(() => esPagoTarjetaSql('mb.forma_pago; DROP TABLE ventas'));
});
