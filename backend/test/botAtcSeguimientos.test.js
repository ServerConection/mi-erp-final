const test = require('node:test');
const assert = require('node:assert/strict');
const { _evaluar: evaluar, _parseFechaConcretar: parse, _cfgEscenario: cfgEsc } = require('../src/services/botAtcSeguimientos.service');

const AHORA = new Date('2026-12-22T20:00:00Z'); // 15:00 en Ecuador
const h = (n) => new Date(AHORA.getTime() - n * 3600e3).toISOString();
const vl = cfgEsc({ seg_vl_activo: 'true', seg_vl_etapas: 'VOLVER A LLAMAR', seg_vl_horas: '5', seg_vl_silencio_min: '60' }, 'volver_a_llamar');
const gd = cfgEsc({ seg_gd_etapas: 'GESTIÓN DIARIA', seg_gd_espera_min: '60', seg_gd_ventana_horas: '24' }, 'gestion_diaria');

test('lee la fecha concretar en los formatos de Bitrix (hora de Ecuador)', () => {
  assert.equal(parse('22.12.2026 13:00:00').toISOString(), '2026-12-22T18:00:00.000Z');
  assert.equal(parse('22/12/2026 01:00 pm').toISOString(), '2026-12-22T18:00:00.000Z');
  assert.equal(parse('2026-12-22 13:00').toISOString(), '2026-12-22T18:00:00.000Z');
  assert.equal(parse('22/12/2026').toISOString(), '2026-12-22T14:00:00.000Z'); // sin hora: 09:00
  assert.equal(parse(''), null);
  assert.equal(parse('mañana'), null);
});

test('volver a llamar: más de 5 h, chat quieto, último del asesor o cliente sin respuesta', () => {
  assert.match(evaluar(vl, { fecha_creacion: h(6), ultimo_mensaje_asesor_at: h(2) }, null, AHORA).motivo, /no respondió al último mensaje del asesor/);
  assert.match(evaluar(vl, { fecha_creacion: h(6), ultimo_mensaje_asesor_at: h(3) }, { cliente: h(2) }, AHORA).motivo, /asesor no respondió/);
  assert.equal(evaluar(vl, { fecha_creacion: h(4), ultimo_mensaje_asesor_at: h(2) }, null, AHORA), null); // muy nuevo
  assert.equal(evaluar(vl, { fecha_creacion: h(6), ultimo_mensaje_asesor_at: h(0.2) }, null, AHORA), null); // chat vivo
  assert.equal(evaluar(vl, { fecha_creacion: h(6) }, null, AHORA), null); // sin chat
});

test('gestión diaria: pasó 1 h de la fecha concretar y el asesor no escribió', () => {
  const lead = (conc, asesor) => ({ fecha_concretar: conc, ultimo_mensaje_asesor_at: asesor });
  assert.ok(evaluar(gd, lead('22.12.2026 13:00:00', h(5)), null, AHORA)); // concretar 13:00, ahora 15:00
  assert.equal(evaluar(gd, lead('22.12.2026 14:30:00', null), null, AHORA), null); // aún no pasa 1 h
  assert.equal(evaluar(gd, lead('22.12.2026 13:00:00', null), { asesor: h(1) }, AHORA), null); // el asesor ya escribió
  assert.equal(evaluar(gd, lead('19.12.2026 13:00:00', null), null, AHORA), null); // fuera de la ventana de 24 h
  assert.equal(evaluar(gd, lead('', null), null, AHORA), null);
});

test('la configuración nace apagada y por defecto sale desde la línea del asesor', () => {
  const { DEFECTOS } = require('../src/services/botAtc.service');
  const c = cfgEsc(DEFECTOS, 'gestion_diaria');
  assert.equal(c.activo, false); assert.equal(c.desde, 'asesor'); assert.equal(c.mensajes.length, 3);
  assert.equal(cfgEsc({ ...DEFECTOS, seg_vl_desde: 'bot' }, 'volver_a_llamar').desde, 'bot');
});
