// node --test test/informeNetlife.test.js
const test = require('node:test');
const assert = require('node:assert');
const svc = require('../src/services/informeNetlife.service');

const informe = {
  bruta: [
    { login: 'md-a1', estado: 'Activo', plan: 'PRO GI INITIAL 550MBPS NA.NA', tipo_plan: 'PRO', forma_pago: 'EFECTIVO', biometrico: 'SI' },
    { login: 'md-b1', estado: 'Rechazada', plan: 'GI 500MBPS', tipo_plan: 'HOME', forma_pago: 'EFECTIVO', biometrico: 'SI' },
    { login: 'md-b1', estado: 'Activo', plan: 'GI ENTRY 750MBPS', tipo_plan: 'HOME', forma_pago: 'DEBITO CTA AHORRO', biometrico: 'SI' },
    { login: 'md-c1', estado: 'Rechazada', plan: 'X 900MBPS', tipo_plan: 'HOME', forma_pago: 'TARJETA' },
    { login: 'md-c1', estado: 'Anulado', plan: 'X 900MBPS', tipo_plan: 'HOME', forma_pago: 'TARJETA' },
  ],
  adc: [{ login: 'md-a1', fecha_activa: '2026-11-26' }, { login: 'md-b1', fecha_activa: '2026-11-19' }],
  incorte: [{ login: 'md-d1', saldo_fac: 30, saldo_total: 30, facturas_saldo: 2, fecha_incorte: '2026-11-30' }],
};

test('registro que cuadra no tiene alertas', () => {
  const { alertasPorId } = svc.calcularAlertas(informe, [
    { id: 1, netlife_login: 'MD-A1 ', netlife_estatus_real: 'ACTIVO', plan_contratado: 'PRO', velocidad_plan: '550 MBPS', forma_pago: 'EFECTIVO', fecha_activacion: '2026-11-26' },
  ]);
  assert.deepStrictEqual(alertasPorId, {});
});

test('login duplicado: se ignora la fila rechazada y se valida la activa', () => {
  const { alertasPorId } = svc.calcularAlertas(informe, [
    { id: 2, netlife_login: 'md-b1', netlife_estatus_real: 'ACTIVO', plan_contratado: 'HOGAR', velocidad_plan: '750 MBPS', forma_pago: 'CUENTA AHORROS', fecha_activacion: '2026-11-18' },
  ]);
  assert.deepStrictEqual(alertasPorId[2].map((a) => a.campo), ['FECHA ACTIVACIÓN']);
});

test('duplicado todo caído acepta RECHAZADO o ANULADO', () => {
  const { alertasPorId } = svc.calcularAlertas(informe, [{ id: 3, netlife_login: 'md-c1', netlife_estatus_real: 'ANULADO' }]);
  assert.strictEqual(alertasPorId[3], undefined);
});

test('incorte genera alerta', () => {
  const { alertasPorId } = svc.calcularAlertas(informe, [{ id: 4, netlife_login: 'md-d1', netlife_estatus_real: 'ACTIVO' }]);
  assert.strictEqual(alertasPorId[4][0].tipo, 'INCORTE');
});

test('reporte de cartera por tramos', () => {
  const r = svc.reporteCartera(informe.incorte, ['2026-01-01', '2026-11-01'], '2026-12-03');
  assert.strictEqual(r.tramos[0].clientes, 1); // 2 facturas = 60 días
  assert.strictEqual(r.tramos[0].ventas_activas, 1);
  assert.strictEqual(r.tramos[1].clientes, 0);
  assert.strictEqual(r.resumen.saldo_facturado, 30);
});

test('duplicado: gana la fila más reciente por fecha y se ignora Eliminado', () => {
  const { porLogin } = svc.depurarBruta([
    { login: 'md-x', estado: 'AsignadoTarea', fecha: '2026-11-20' },
    { login: 'md-x', estado: 'Activo', fecha: '2026-11-24' },
    { login: 'md-x', estado: 'Eliminado', fecha: '2026-11-28' },
    { login: 'md-x', estado: 'Detenido', fecha: '2026-11-02' },
  ]);
  assert.strictEqual(porLogin.get('md-x').estado, 'Activo');
});

test('tercera edad: Netlife con descuento y ERP sin beneficios de ley genera alerta', () => {
  const inf = { bruta: [{ login: 'md-t', estado: 'Activo', plan: '', tipo_plan: '', forma_pago: '', tipo_descuento: '3era edad resolución 07-2021', biometrico: 'SI' }], adc: [], incorte: [] };
  const sinLey = svc.calcularAlertas(inf, [{ id: 9, netlife_login: 'md-t', netlife_estatus_real: 'ACTIVO', beneficios_de_ley: 'NO' }]);
  assert.deepStrictEqual(sinLey.alertasPorId[9].map((a) => a.campo), ['TERCERA EDAD']);
  const conLey = svc.calcularAlertas(inf, [{ id: 9, netlife_login: 'md-t', netlife_estatus_real: 'ACTIVO', beneficios_de_ley: 'SI' }]);
  assert.strictEqual(conLey.alertasPorId[9], undefined);
});

test('biométrico: NO y - generan alerta, SI no', () => {
  const fila = (login, biometrico) => ({ login, estado: 'Activo', plan: '', tipo_plan: '', forma_pago: '', tipo_descuento: '', biometrico });
  const inf = { bruta: [fila('md-s', 'SI'), fila('md-n', 'NO'), fila('md-g', '-')], adc: [], incorte: [] };
  const regs = ['md-s', 'md-n', 'md-g'].map((l, i) => ({ id: i + 1, netlife_login: l, netlife_estatus_real: 'ACTIVO' }));
  const r = svc.calcularAlertas(inf, regs);
  assert.deepStrictEqual(r.biometricoPorId, { 1: 'SI', 2: 'NO', 3: '-' });
  assert.strictEqual(r.alertasPorId[1], undefined);
  assert.strictEqual(r.alertasPorId[2][0].campo, 'BIOMÉTRICO');
  assert.strictEqual(r.alertasPorId[3][0].campo, 'BIOMÉTRICO');
});
