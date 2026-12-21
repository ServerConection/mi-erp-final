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

test('dcruz: gestionables e indicadores de NOVONET y VELSA, y Bolsa Leads como gerente', () => {
  const { puedeAccederGestionables, puedeAccederBolsaLeads } = require('../src/shared/accesoGestionables');
  const { obtenerPermisosUsuario: o, MODULOS: M } = require('../src/config/permisos.config');
  for (const empresa of ['NOVONET', 'VELSA']) {
    const d = { usuario: 'dcruz', perfil: 'GERENCIA', empresa };
    assert.equal(puedeAccederGestionables(d, 'NOVONET'), true);
    assert.equal(puedeAccederGestionables(d, 'VELSA'), true);
    assert.equal(puedeAccederBolsaLeads(d), true);
    const p = o(empresa, 'GERENCIA', 'dcruz');
    assert.ok(p.includes(M.INDICADORES) && p.includes(M.INDICADORES_VELSA));
    for (const m of o(empresa, 'GERENCIA')) assert.ok(p.includes(m));
  }
});

test('jasimbana (analista): gestionables y Bolsa Leads; dcruz y jasimbana ven WABOT de NOVONET y VELSA', () => {
  const { puedeAccederGestionables, puedeAccederBolsaLeads } = require('../src/shared/accesoGestionables');
  const { empresasVisiblesWabot, empresasLineasWabot } = require('../src/shared/waAccesoEmpresa');
  const j = { usuario: 'jasimbana', perfil: 'ANALISTA', empresa: 'NOVONET' };
  assert.equal(puedeAccederGestionables(j, 'VELSA'), true);
  assert.equal(puedeAccederGestionables(j, 'NOVONET'), true);
  assert.equal(puedeAccederBolsaLeads(j), true);
  assert.equal(puedeAccederBolsaLeads({ usuario: 'otro', perfil: 'ANALISTA' }), false);
  for (const u of [j, { usuario: 'dcruz', perfil: 'GERENCIA', empresa: 'VELSA' }]) {
    assert.deepEqual(empresasVisiblesWabot(u).sort(), ['NOVONET', 'VELSA']);
    assert.deepEqual(empresasLineasWabot(u).sort(), ['NOVONET', 'VELSA']);
  }
  assert.deepEqual(empresasVisiblesWabot({ usuario: 'otro', perfil: 'GERENCIA', empresa: 'VELSA' }), ['VELSA']);
});
