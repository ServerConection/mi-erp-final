const test = require('node:test');
const assert = require('node:assert');
const svc = require('../src/services/automarcadorBitrix.service');

// Base de datos falsa: registra cada consulta y responde según el SQL.
function dbFalsa() {
  const consultas = [];
  const responder = (sql) => {
    consultas.push(sql);
    if (/FROM usuarios WHERE id = ANY/.test(sql)) return { rows: [{ id: 7 }] };
    if (/INSERT INTO automarcador_bx_campanas/.test(sql)) return { rows: [{ id: 99 }] };
    return { rows: [] };
  };
  const client = { query: async (sql) => responder(sql) };
  return { consultas, query: async (sql) => responder(sql), transaction: async (fn) => fn(client) };
}
const user = { empresa: 'NOVONET', id: 1 };
const items = [{ wa_number: '593991111111', name: 'A' }, { wa_number: '593992222222', name: 'B' }];

test('cargar una base nueva NO cancela las campañas anteriores', async () => {
  const db = dbFalsa();
  const r = await svc.crearCampana(user, { nombre: 'Nueva', asesorIds: [7], items }, db);
  assert.equal(r.campana_id, 99);
  assert.equal(r.pendientes_cerrados, 0);
  assert.deepEqual(r.campanas_finalizadas, []);
  assert.ok(!db.consultas.some((q) => /SET estado = CASE WHEN i\.estado = 'pendiente' THEN 'omitida'/.test(q)), 'no debe pasar pendientes a omitida');
  assert.ok(!db.consultas.some((q) => /SET estado = 'finalizada'/.test(q)), 'no debe finalizar campañas');
});

test('el reemplazo sigue disponible solo si se pide explícitamente', async () => {
  const db = dbFalsa();
  await svc.crearCampana(user, { nombre: 'Nueva', asesorIds: [7], items, reemplazarAnteriores: true }, db);
  assert.ok(db.consultas.some((q) => /THEN 'omitida'/.test(q)));
});
