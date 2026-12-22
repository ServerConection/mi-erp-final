import test from 'node:test';
import assert from 'node:assert/strict';
import { tieneAccesoGestionables } from './accesoGestionables.js';

test('administrador puede ver ambos repartos sin depender de su empresa', () => {
  for (const empresa of ['NOVONET', 'VELSA', 'SEMILLERO', '', null]) {
    const usuario = { perfil: 'ADMINISTRADOR', empresa };
    assert.equal(tieneAccesoGestionables(usuario, 'NOVONET'), true);
    assert.equal(tieneAccesoGestionables(usuario, 'VELSA'), true);
  }
});

test('supervisión y gerencia siguen aisladas por empresa', () => {
  assert.equal(tieneAccesoGestionables({ perfil: 'SUPERVISOR', empresa: 'NOVONET' }, 'NOVONET'), true);
  assert.equal(tieneAccesoGestionables({ perfil: 'SUPERVISOR', empresa: 'NOVONET' }, 'VELSA'), false);
  assert.equal(tieneAccesoGestionables({ perfil: 'GERENCIA', empresa: 'VELSA' }, 'VELSA'), true);
  assert.equal(tieneAccesoGestionables({ perfil: 'GERENCIA', empresa: 'VELSA' }, 'NOVONET'), false);
assert.equal(tieneAccesoGestionables({ perfil: 'DATOS', empresa: 'NOVONET' }, 'NOVONET'), true);
assert.equal(tieneAccesoGestionables({ perfil: 'DATOS', empresa: 'NOVONET' }, 'VELSA'), true);
});

test('analista ve NOVONET pero no VELSA', () => {
  assert.equal(tieneAccesoGestionables({ perfil: 'ANALISTA', empresa: 'VELSA' }, 'NOVONET'), true);
  assert.equal(tieneAccesoGestionables({ perfil: 'ANALISTA', empresa: 'NOVONET' }, 'VELSA'), false);
});

test('tvnovo solo puede abrir el reparto NOVONET', () => {
  const usuario = { usuario: 'tvnovo', perfil: 'TV', empresa: 'VELSA' };
  assert.equal(tieneAccesoGestionables(usuario, 'NOVONET'), true);
  assert.equal(tieneAccesoGestionables(usuario, 'VELSA'), false);
});

test('tvvelsa solo puede abrir el reparto VELSA', () => {
  const usuario = { usuario: ' TvVelsa ', perfil: 'TV', empresa: 'NOVONET' };
  assert.equal(tieneAccesoGestionables(usuario, 'VELSA'), true);
  assert.equal(tieneAccesoGestionables(usuario, 'NOVONET'), false);
});

test('fjnavarrete (supervisor NOVONET) ve y edita el reparto de NOVONET y VELSA', () => {
  const usuario = { usuario: 'fjnavarrete', perfil: 'SUPERVISOR', empresa: 'NOVONET' };
  assert.equal(tieneAccesoGestionables(usuario, 'NOVONET'), true);
  assert.equal(tieneAccesoGestionables(usuario, 'VELSA'), true);
  assert.equal(tieneAccesoGestionables(usuario, 'SEMILLERO'), false);
  assert.equal(tieneAccesoGestionables({ usuario: 'otro', perfil: 'SUPERVISOR', empresa: 'NOVONET' }, 'VELSA'), false);
});
