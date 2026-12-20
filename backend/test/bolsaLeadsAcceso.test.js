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

test('Gestionables: arodriguez accede a NOVONET y VELSA, no a SEMILLERO', () => {
  const { puedeAccederGestionables } = require('../src/shared/accesoGestionables');
  const a = { usuario: 'arodriguez', perfil: 'USUARIO', empresa: 'NOVONET' };
  assert.equal(puedeAccederGestionables(a, 'NOVONET'), true);
  assert.equal(puedeAccederGestionables(a, 'VELSA'), true);
  assert.equal(puedeAccederGestionables(a, 'SEMILLERO'), false);
  assert.equal(puedeAccederGestionables({ usuario: 'otro', perfil: 'USUARIO', empresa: 'NOVONET' }, 'NOVONET'), false);
  assert.equal(puedeAccederGestionables({ usuario: 'otro', perfil: 'SUPERVISOR', empresa: 'VELSA' }, 'NOVONET'), false);
});
