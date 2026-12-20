const test = require('node:test');
const assert = require('node:assert/strict');
const { puedeAccederBolsaLeads } = require('../src/shared/accesoGestionables');

test('Bolsa Leads: admin, gerencia y arodriguez; nadie más', () => {
  assert.equal(puedeAccederBolsaLeads({ usuario: 'arodriguez', perfil: 'SUPERVISOR' }), true);
  assert.equal(puedeAccederBolsaLeads({ usuario: ' ARodriguez ', perfil: 'USUARIO' }), true);
  assert.equal(puedeAccederBolsaLeads({ usuario: 'x', perfil: 'ADMINISTRADOR' }), true);
  assert.equal(puedeAccederBolsaLeads({ usuario: 'x', perfil: 'GERENCIA COMERCIAL' }), true);
  for (const perfil of ['SUPERVISOR', 'ANALISTA', 'USUARIO', 'ATC']) assert.equal(puedeAccederBolsaLeads({ usuario: 'otro', perfil }), false);
  assert.equal(puedeAccederBolsaLeads({ usuario: 'arodriguez2', perfil: 'USUARIO' }), false);
});
