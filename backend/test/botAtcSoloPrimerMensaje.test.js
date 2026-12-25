const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const LINEA = '11111111-1111-1111-1111-111111111111';
const OTRA = '22222222-2222-2222-2222-222222222222';

// Carga el servicio con la base y Bitrix simulados. `responder` decide que filas devuelve cada SQL.
function cargar(config, responder = () => null) {
  const src = path.join(__dirname, '../src');
  const sql = [];
  const pool = {
    query: async (texto, params) => {
      sql.push({ texto, params });
      if (/SELECT clave, valor FROM public.batc_config/.test(texto)) {
        return { rows: Object.entries(config).map(([clave, valor]) => ({ clave, valor })) };
      }
      if (/saliente_variante_pos/.test(texto)) return { rows: [{ valor: '0' }] };
      if (/COUNT\(\*\)::int n/.test(texto)) return { rows: [{ n: 0 }] };
      return { rows: responder(texto, params) || [] };
    },
  };
  const simular = (rel, exports) => {
    const id = require.resolve(path.join(src, rel));
    require.cache[id] = { id, filename: id, loaded: true, exports };
  };
  const bitrix = [];
  simular('config/db.js', pool);
  simular('config/dbErp.js', { query: async () => ({ rows: [] }) });
  simular('services/bitrix.service.js', { bitrixCallNovonet: async (m) => { bitrix.push(m); return { result: [] }; } });
  simular('services/botVendedor.service.js', {
    enHorario: () => true,
    llamarClasificador: async () => { throw new Error('no se debe llamar a la IA'); },
  });
  const id = require.resolve(path.join(src, 'services/botAtc.service.js'));
  delete require.cache[id];
  const enviados = [];
  const manager = { getStatus: () => 'connected', sendText: async (l, a, t) => { enviados.push({ l, a, t }); return { key: { id: 'x' } }; } };
  return { atc: require(id), sql, bitrix, enviados, manager };
}
const SOLO = { saliente_activo: 'true', solo_primer_mensaje: 'true', saliente_linea: LINEA, saliente_variantes: 'Hola', modo: 'aplicar', escucha_todas: 'true' };
const ctx = (manager, lineId) => ({ manager, lineId, msg: { key: { id: 'm' } }, conv: { id: 'c', wa_number: '593991234567' }, remoteJid: '593991234567@s.whatsapp.net', text: 'ya soy cliente', msgType: 'text' });
const POR_ENVIAR = { id: 7, bitrix_id: '900', telefono: '593991234567', origen: 'bolsa' };
const tomar = (t) => (/SET estado = 'ENVIANDO'/.test(t) ? [POR_ENVIAR] : null);
async function tick(x) { x.atc.iniciar(x.manager); await x.atc._revisar(); }

test('envia el primer mensaje una vez y cierra la sesion como ENVIADO', async () => {
  const x = cargar(SOLO, tomar);
  await tick(x);
  assert.equal(x.enviados.length, 1);
  assert.equal(x.enviados[0].l, LINEA); assert.equal(x.enviados[0].a, '593991234567');
  // Con la pregunta obligatoria (por defecto) el mensaje lleva las opciones 1 y 2.
  assert.match(x.enviados[0].t, /^Hola\n\n[\s\S]*\*1\*[\s\S]*\*2\*/);
  const fin = x.sql.find((q) => /SET estado = \$3, line_id/.test(q.texto));
  assert.equal(fin.params[2], 'ENVIADO');
});

test('no repite el mensaje a un cliente al que ya se le escribio', async () => {
  const x = cargar(SOLO, (t) => tomar(t) || (/id <> \$1 AND enviado_en IS NOT NULL/.test(t) ? [{}] : null));
  await tick(x);
  assert.equal(x.enviados.length, 0);
  assert.ok(x.sql.some((q) => /'OMITIDO'/.test(q.texto)));
});

test('cuando el cliente responde no contesta nadie del ERP en esa linea y no toca Bitrix', async () => {
  const x = cargar(SOLO);
  assert.equal(await x.atc.atenderSiAplica(ctx(x.manager, LINEA)), true);
  assert.equal(await x.atc.atenderSiAplica(ctx(x.manager, OTRA)), false);
  assert.equal(x.enviados.length, 0);
  assert.equal(x.bitrix.length, 0);
});

test('la Bolsa reparte el lead enseguida', async () => {
  const x = cargar(SOLO, (t) => (/INSERT INTO public.batc_sesiones/.test(t) ? [{ id: 1, estado: 'POR_ENVIAR' }] : null));
  const r = await x.atc.prepararDealBolsa('900', { ID: '900' }, '0991234567');
  assert.equal(r.accion, 'liberar');
});

test('con el interruptor apagado todo sigue igual: la sesion queda PENDIENTE y la Bolsa espera', async () => {
  const cfg = { ...SOLO, solo_primer_mensaje: 'false' };
  const x = cargar(cfg, tomar);
  await tick(x);
  assert.equal(x.enviados.length, 1);
  assert.equal(x.sql.find((q) => /SET estado = \$3, line_id/.test(q.texto)).params[2], 'PENDIENTE');
  const y = cargar(cfg, (t) => (/INSERT INTO public.batc_sesiones/.test(t) ? [{ id: 1, estado: 'POR_ENVIAR' }]
    : /SELECT inicio/.test(t) ? [{ inicio: new Date() }] : null));
  assert.equal((await y.atc.prepararDealBolsa('900', { ID: '900' }, '0991234567')).accion, 'esperar');
});

test('el interruptor no hace nada si la atencion saliente esta apagada', async () => {
  const x = cargar({ ...SOLO, saliente_activo: 'false' });
  assert.equal((await x.atc.leerConfig(true)).soloPrimero, false);
});
