const test = require('node:test');
const assert = require('node:assert/strict');
const { _telefonoLocalBolsa } = require('../src/services/botAtc.service');

test('Bot ATC reutiliza el teléfono recibido por webhook y tolera ausencia de dato local', async () => {
  const conTelefono = {
    query: async () => ({ rows: [{ phone: '099 123 4567' }] }),
  };
  assert.equal(await _telefonoLocalBolsa('725507', conTelefono), '593991234567');

  const sinTelefono = { query: async () => ({ rows: [] }) };
  assert.equal(await _telefonoLocalBolsa('725509', sinTelefono), null);

  const sinTabla = { query: async () => { throw new Error('relation does not exist'); } };
  assert.equal(await _telefonoLocalBolsa('725511', sinTabla), null);
});
