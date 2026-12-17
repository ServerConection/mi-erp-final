const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const src = path.join(__dirname, '../src');
const simular = (rel, exports) => {
  const id = require.resolve(path.join(src, rel));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
const MIA = '11111111-1111-1111-1111-111111111111';

let leases = []; let consultas = [];
const pool = { query: async (t, p) => {
  consultas.push({ t, p });
  if (/wa_line_locks/.test(t)) { if (leases === null) throw new Error('no existe la tabla'); return { rows: leases.map((id) => ({ id })) }; }
  if (/SELECT clave, valor/.test(t)) return { rows: [['saliente_activo', 'true'], ['solo_primer_mensaje', 'true'], ['saliente_linea', MIA]].map(([clave, valor]) => ({ clave, valor })) };
  if (/UPDATE lines/.test(t)) return { rows: p[0].map((id) => ({ id })) };
  return { rows: [] };
} };
simular('config/db.js', pool);
simular('config/dbErp.js', { query: async () => ({ rows: [] }) });
simular('services/bitrix.service.js', { bitrixCallNovonet: async () => ({ result: [] }) });
simular('services/botVendedor.service.js', { enHorario: () => true });
const { lineasDeOtraInstancia, corregirEstados } = require('../src/shared/waEstadoLineas');
const atc = require('../src/services/botAtc.service');
const avisos = () => consultas.filter((c) => /'saliente_estado'/.test(c.t)).map((c) => c.p[0]);

test('lee los leases de otra instancia y, si falla, no bloquea nada', async () => {
  leases = [MIA];
  assert.ok((await lineasDeOtraInstancia()).has(MIA));
  leases = null;
  assert.equal((await lineasDeOtraInstancia()).size, 0);
});

test('solo corrige las lineas conectadas en este proceso', async () => {
  const manager = { getAllStatuses: () => ({ a: { status: 'connected' }, b: { status: 'connecting' } }) };
  consultas = [];
  assert.equal(await corregirEstados(manager), 1);
  assert.deepEqual(consultas[0].p[0], ['a']);
  consultas = [];
  assert.equal(await corregirEstados({ getAllStatuses: () => ({}) }), 0);
  assert.equal(consultas.length, 0);
});

test('un proceso sin lineas no avisa "ninguna conectada" si otra instancia las atiende', async () => {
  leases = [MIA]; consultas = [];
  atc.iniciar({ getStatus: () => 'disconnected' });
  await atc._revisar();
  assert.deepEqual(avisos(), []);
});

test('si nadie las atiende, el aviso si sale', async () => {
  leases = []; consultas = [];
  await atc._revisar();
  assert.match(avisos()[0], /Ninguna de las 1 l/);
});
