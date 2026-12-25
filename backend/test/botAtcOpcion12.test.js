const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const LINEA = '11111111-1111-1111-1111-111111111111';

function cargar(config, sesion, pendientes) {
  const src = path.join(__dirname, '../src');
  const sql = [];
  const pool = {
    query: async (texto, params) => {
      sql.push({ texto, params });
      if (/SELECT clave, valor FROM public.batc_config/.test(texto)) return { rows: Object.entries(config).map(([clave, valor]) => ({ clave, valor })) };
      if (/SELECT id, opcion, recordatorios FROM public.batc_sesiones/.test(texto)) return { rows: sesion ? [sesion] : [] };
      if (/SET recordatorios = recordatorios \+ 1/.test(texto) && /WHERE id IN/.test(texto)) return { rows: pendientes || [] };
      if (/SET recordatorios = recordatorios \+ 1/.test(texto)) return { rows: sesion && sesion.recordatorios < 4 ? [{ id: sesion.id }] : [] };
      return { rows: [] };
    },
  };
  const simular = (rel, exports) => { const id = require.resolve(path.join(src, rel)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
  simular('config/db.js', pool);
  simular('config/dbErp.js', { query: async () => ({ rows: [] }) });
  simular('services/bitrix.service.js', { bitrixCallNovonet: async () => ({ result: [] }) });
  simular('services/botVendedor.service.js', { enHorario: () => true, llamarClasificador: async () => { throw new Error('no IA'); } });
  const id = require.resolve(path.join(src, 'services/botAtc.service.js'));
  delete require.cache[id];
  const enviados = [];
  const manager = { getStatus: () => 'connected', sendText: async (l, a, t) => { enviados.push(t); return { key: { id: 'x' } }; } };
  return { atc: require(id), sql, enviados, manager };
}
const CFG = { saliente_activo: 'true', solo_primer_mensaje: 'true', saliente_linea: LINEA };
const ctx = (manager, text) => ({ manager, lineId: LINEA, msg: { key: { id: 'm' } }, conv: { id: 'c', wa_number: '593991234567' }, remoteJid: '593991234567@s.whatsapp.net', text, msgType: 'text' });
const esperar = () => new Promise((r) => setTimeout(r, 50));

test('lee 1 o 2 aunque vengan con adornos, y nada más', () => {
  const x = cargar(CFG);
  for (const t of ['1', ' 2 ', '1.', '*2*', '1️⃣', '2)']) assert.ok(x.atc._leerOpcion(t), t);
  for (const t of ['12', 'hola', '1 quiero internet', '', '3']) assert.equal(x.atc._leerOpcion(t), null, t);
});

test('el primer mensaje lleva las opciones 1 y 2', async () => {
  const x = cargar(CFG);
  const cfg = await x.atc.leerConfig(true);
  for (let i = 0; i < 20; i++) assert.match(x.atc._conOpciones('Hola', cfg), /^Hola\n\n[\s\S]*\*1\*[\s\S]*\*2\*/);
  assert.equal(x.atc._conOpciones('Hola *1* a *2* b', cfg), 'Hola *1* a *2* b');
  const y = cargar({ ...CFG, exigir_opcion: 'false' });
  assert.equal(y.atc._conOpciones('Hola', await y.atc.leerConfig(true)), 'Hola');
});

test('responde 1: se registra y el bot no contesta nada', async () => {
  const x = cargar(CFG, { id: 5, opcion: null, recordatorios: 0 });
  assert.equal(await x.atc.atenderSiAplica(ctx(x.manager, '1')), true);
  await esperar();
  assert.equal(x.enviados.length, 0);
  const up = x.sql.find((q) => /SET opcion = \$2/.test(q.texto));
  assert.equal(up.params[1], '1');
});

test('responde otra cosa: recibe el recordatorio de contestar 1 o 2', async () => {
  const x = cargar(CFG, { id: 5, opcion: null, recordatorios: 0 });
  await x.atc.atenderSiAplica(ctx(x.manager, 'quiero info'));
  await esperar();
  assert.equal(x.enviados.length, 1);
  assert.match(x.enviados[0], /\*1\*[\s\S]*\*2\*/);
});

test('ya eligió o llegó al tope de recordatorios: silencio', async () => {
  const a = cargar(CFG, { id: 5, opcion: '2', recordatorios: 0 });
  await a.atc.atenderSiAplica(ctx(a.manager, 'hola')); await esperar();
  assert.equal(a.enviados.length, 0);
  const b = cargar(CFG, { id: 5, opcion: null, recordatorios: 4 });
  await b.atc.atenderSiAplica(ctx(b.manager, 'hola')); await esperar();
  assert.equal(b.enviados.length, 0);
});

test('no repite el primer mensaje al mismo cliente por 7 días', async () => {
  const x = cargar(CFG);
  assert.equal((await x.atc.leerConfig(true)).diasSinRepetir, 7);
});

test('sin respuesta: cada vuelta envía el recordatorio pendiente (4 veces en 4 min, cada 30 s)', async () => {
  const x = cargar(CFG, null, [{ id: 9, line_id: LINEA, destino: '593991234567', bitrix_id: '77' }]);
  const cfg = await x.atc.leerConfig(true);
  assert.equal(cfg.recordatoriosMax, 4); assert.equal(cfg.recordatorioSeg, 30); assert.equal(cfg.ventanaMin, 4);
  x.atc.iniciar(x.manager);
  await x.atc._recordatoriosTick(cfg);
  assert.equal(x.enviados.length, 1);
  assert.match(x.enviados[0], /\*1\*[\s\S]*\*2\*/);
  const q = x.sql.find((s) => /WHERE id IN/.test(s.texto));
  assert.deepEqual(q.params.slice(0, 3), ['4', 4, '30']);
});

test('los pools dan versiones distintas', async () => {
  const x = cargar(CFG);
  const cfg = await x.atc.leerConfig(true);
  const vistos = new Set(Array.from({ length: 60 }, () => x.atc._alAzar(cfg.recordatorio_opcion)));
  assert.ok(vistos.size >= 3);
});
