const assert = require('node:assert/strict');
const { _test } = require('../src/controllers/comisiones.controller');
const { puedeAccederAdministracion } = require('../src/shared/accesoAdministracion');
const fs = require('node:fs');
assert.equal(_test.validarRangoOpcional('', ''), true);
assert.equal(_test.validarRangoOpcional('2026-10-01', '2026-10-12'), true);
assert.equal(_test.validarRangoOpcional('2026-10-31', '2026-10-01'), false);
assert.equal(_test.validarRangoOpcional('2026-10-01', ''), false);
const values = ['NOVONET', 'JOTFORM_NOVONET'];
assert.equal(_test.construirFiltrosFechas({ telcosDesde: '2026-10-01', telcosHasta: '2026-10-12' }, values).length, 1);
assert.deepEqual(values, ['NOVONET', 'JOTFORM_NOVONET', '2026-10-01', '2026-10-12']);
const fuente = fs.readFileSync(require.resolve('../src/controllers/comisiones.controller'), 'utf8');
assert.match(fuente, /FROM public\.envios_ventas e/);
assert.match(fuente, /e\.estatus_envio IS DISTINCT FROM 'BORRADOR'/);
assert.match(fuente, /to_jsonb\(e\)::text/);
assert.doesNotMatch(fuente, /GROUP BY \$\{codigo\}, \$\{usuario\}/);
assert.match(fuente, /b\.activas_regularizadas - a\.activas_regularizadas/);
assert.doesNotMatch(fuente, /ORDER BY ultima_fecha_ingreso_telcos DESC/);
assert.equal(puedeAccederAdministracion('ADMINISTRADOR'), true);
assert.equal(puedeAccederAdministracion('administrador'), true);
for (const p of ['gerencia', 'GERENTE', 'GERENCIA COMERCIAL', 'GERENTE GENERAL', 'GERENCIA_FINANCIERA']) assert.equal(puedeAccederAdministracion(p), true, p); // con acceso desde oct-2026
for (const p of ['SUPERVISOR','ATC','ANALISTA','USUARIO','ASESOR','']) assert.equal(puedeAccederAdministracion(p), false, p);
assert.match(fuente, /AND NOT \(\$\{NO_ES_PLAN\}\)/); // SOLO SERVICIO ADICIONAL no se paga
console.log('OK comisiones: envios_ventas, fechas independientes y acceso');

// ── Catálogo y cálculo de valores ──
assert.equal(_test.contarServicios(''), 0);
assert.equal(_test.contarServicios(null), 0);
assert.equal(_test.contarServicios('Netlife Play'), 1);
assert.equal(_test.contarServicios('Netlife Play + Paramount'), 2);
assert.equal(_test.contarServicios('A + B + C'), 3);
assert.equal(_test.mesValido('2026-10'), true);
assert.equal(_test.mesValido('2026-13'), false);
const fila = _test.normalizarFilaCatalogo({ tipo: 'Tercera Edad', velocidad: '750', servicios: 'Netlife Play + Paramount', com_t1: '14,60', com_t2: 15.8 });
assert.deepEqual([fila.tipo, fila.velocidad, fila.n_servicios, fila.com_t1, fila.com_t2], ['TERCERA EDAD', 750, 2, 14.6, 15.8]);
assert.equal(_test.normalizarFilaCatalogo({ tipo: 'HOME', velocidad: 150, com_t1: '' }), null);
assert.equal(_test.normalizarFilaCatalogo({ tipo: 'OTRO', velocidad: 150, com_t1: 3 }), null);
assert.match(fuente, /MAX\(com_t1\) AS t1, MAX\(com_t2\) AS t2/);
assert.match(fuente, /GROUP BY tipo, velocidad\b/);
console.log('OK comisiones: catalogo por tipo + velocidad');

// ── Modelo de pago del Excel (oct-2026) ──
assert.equal(_test.categoriaDesdeTexto('Suma a Tabla'), 'TABLA');
assert.equal(_test.categoriaDesdeTexto('Comision '), 'COMISION');
assert.equal(_test.categoriaDesdeTexto('No vender'), 'NO_VENDER');
assert.equal(_test.categoriaDesdeTexto('Suma a Tabla pero  si llega a mas de 35 activas salen a comision'), 'PYME');
assert.equal(_test.categoriaDesdeTexto(''), null);
assert.equal(_test.normalizarFilaCatalogo({ tipo: 'HOME', velocidad: 850, com_t1: 14.899, com_t2: 16.461, categoria: 'Suma a Tabla' }).categoria, 'TABLA');
const venta = (n, t1, t2, categoria = 'TABLA', reg = 'REGULARIZADO') => Array.from({ length: n }, () => ({ usuario: 'a', reg, t1, t2, categoria }));
const uno = (vs) => _test.calcularAsesores(vs)[0];
// menos de 35: tabla "hasta 40" por venta
assert.equal(uno(venta(10, 14.899, 16.461)).valor_disponible, 148.99);
// 36 ventas: $550 del asegurado + la venta 36 a tabla "hasta 41"
assert.equal(uno(venta(36, 14.899, 16.461)).valor_disponible, 564.9);
assert.equal(uno(venta(36, 14.899, 16.461)).asegurado_aplicado, true);
// $550 + extras: 36–40 a "hasta 40"; si llega a 41, todas desde la 36 a "41 en adelante"
assert.equal(uno(venta(41, 14.899, 16.461)).valor_disponible, 648.77);
assert.equal(uno(venta(45, 14.899, 16.461)).valor_disponible, 714.61);
assert.equal(uno(venta(40, 14.899, 16.461)).valor_disponible, 624.5);
assert.equal(uno(venta(41, 14.899, 16.461)).tramo, 'DESDE 41');
assert.equal(uno(venta(40, 14.899, 16.461)).tramo, 'HASTA 40');
// los planes de comisión no cuentan para llegar a 35
const r34 = uno([...venta(34, 14.899, 16.461), ...venta(1, 10.091, 10.291, 'COMISION')]);
assert.equal(r34.ventas_tabla, 34);
assert.equal(r34.asegurado_aplicado, false);
assert.equal(r34.valor_disponible, 516.66);
// solo REGULARIZADO se paga; NO REQUIERE y POR REGULARIZAR quedan fuera del disponible
const mix = uno([...venta(2, 10, 11), ...venta(1, 10, 11, 'TABLA', 'NOREQUIEREREGULARIZAR'), ...venta(1, 10, 11, 'TABLA', 'PORREGULARIZAR')]);
assert.deepEqual([mix.activas_regularizadas, mix.activas_por_regularizar, mix.valor_disponible, mix.valor_total], [2, 2, 20, 40]);
// sin tarifa suma 0 y se cuenta en sin_valor
assert.equal(uno(venta(1, null, null, null)).sin_valor, 1);
console.log('OK comisiones: tramos, asegurado, comision directa y solo regularizado');

// ── Rol de pagos ──
const filaRol = { usuario: 'lcarlosama', nombre_asesor: 'L', codigo_asesor: '4481', activas_regularizadas: 26, activas_totales: 36, tramo: 'HASTA 40', asegurado_aplicado: false, valor_disponible: 365.47 };
const rol1 = _test.armarRol(filaRol, {});
const c1 = (k) => rol1.conceptos.find((c) => c.clave === k).valor;
assert.deepEqual([c1('asegurado'), c1('comision_total'), c1('asegurado_pagado'), c1('anticipo_40'), c1('plan_celular')], [0, 365.47, 0, 146.19, 8.4]);
assert.equal(rol1.total_ingresos, 365.47);
assert.equal(c1('retencion'), 29.24); // NOVONET: 8% solo de la comisión
assert.equal(c1('retencion_asegurado'), 0);
assert.equal(rol1.total_descuentos, 183.83);
assert.equal(rol1.valor_a_pagar, 181.64);
const rol2 = _test.armarRol({ ...filaRol, asegurado_aplicado: true, valor_disponible: 550 }, { bono_tc: 56.58, plan_celular: 0, atrasos: 1 });
const c2 = (k) => rol2.conceptos.find((c) => c.clave === k);
assert.equal(c2('asegurado').valor, 550);
assert.equal(c2('asegurado_pagado').valor, 550);
assert.equal(c2('plan_celular').ajustado, true);
assert.equal(c2('comision_total').valor, 0);
assert.equal(rol2.valor_a_pagar, 55.58);
// Caso Leonardo oct-2026: 41 regularizadas, $623,80 (550 + extras), bono volumen $40
const rolL = _test.armarRol({ ...filaRol, asegurado_aplicado: true, valor_disponible: 623.8, bono_volumen: 40 }, {});
const cL = (k) => rolL.conceptos.find((c) => c.clave === k).valor;
assert.deepEqual([cL('asegurado'), cL('comision_total'), cL('incentivos'), cL('anticipo_40')], [550, 73.8, 40, 29.52]);
assert.equal(rolL.total_ingresos, 663.8);
assert.equal(rolL.valor_a_pagar, 69.98);
// VELSA: 8% de asegurado y comisión, tarjeta recaudada $3, plan celular $8,63
const rolV = _test.armarRol({ ...filaRol, asegurado_aplicado: true, valor_disponible: 623.8, bono_volumen: 40 }, { tc_recaudadas: 10 }, _test.REGLAS, 'VELSA');
const cV = (k) => rolV.conceptos.find((c) => c.clave === k);
assert.deepEqual([cV('retencion_asegurado').valor, cV('retencion').valor, cV('tc_recaudadas').valor, cV('plan_celular').valor], [44, 5.9, 30, 8.63]);
assert.equal(rolV.valor_a_pagar, 55.75);
// NOVONET: tarjeta recaudada $5; el monto manual viejo de bono_tc solo aparece si existe
const rolN = _test.armarRol(filaRol, { tc_recaudadas: 3 }, _test.REGLAS, 'NOVONET');
assert.equal(rolN.conceptos.find((c) => c.clave === 'tc_recaudadas').valor, 15);
assert.equal(rolN.conceptos.some((c) => c.clave === 'bono_tc'), false);
console.log('OK comisiones: rol de pagos');

// ── Fase 2: No vender, tope 3ra edad, PYME como bono, bono volumen ──
const vt = (n, t1, categoria = 'TABLA', tipo = 'HOME', fecha = '2026-10-01') => Array.from({ length: n }, (_, i) => ({ usuario: 'b', reg: 'REGULARIZADO', t1, t2: t1, categoria, tipo, fecha_activacion: `${fecha.slice(0, 8)}${String(i + 1).padStart(2, '0')}` }));
const f2 = (vs) => _test.calcularAsesores(vs)[0];
// No vender: se paga por comisión pero no cuenta como venta
const nv = f2([...vt(10, 10), ...vt(2, 6.45, 'NO_VENDER', 'TERCERA EDAD')]);
assert.deepEqual([nv.ventas_tabla, nv.ventas_volumen, nv.valor_disponible], [10, 12, 112.9]); // impulso: todas las regularizadas
// Tope 15% tercera edad: 20 ventas → solo 3 de 3ra edad se pagan; las 2 más recientes no
const te = f2([...vt(15, 10), ...vt(5, 10, 'TABLA', 'TERCERA EDAD')]);
assert.deepEqual([te.te_ventas, te.te_excedentes, te.ventas_tabla, te.valor_disponible], [5, 2, 18, 180]);
// PYME: 35 sin PYME → las PYME se pagan aparte como bono
const py = f2([...vt(35, 14.899), ...vt(2, 18.35, 'PYME', 'PYME')]);
assert.deepEqual([py.ventas_tabla, py.asegurado_aplicado, py.pyme_como_bono, py.valor_pyme_bono, py.valor_disponible], [35, true, true, 36.7, 586.7]);
// PYME: 34 sin PYME → las PYME suman a tabla (36) y aplica asegurado
const py2 = f2([...vt(34, 14.899), ...vt(2, 18.35, 'PYME', 'PYME')]);
assert.deepEqual([py2.ventas_tabla, py2.pyme_como_bono, py2.valor_disponible], [36, false, 564.9]);
// PYME suman al total para el tramo: 40 a tabla + 2 PYME = 42 → PYME con tabla "41 en adelante"
const pyT = (n) => ({ usuario: 'b', reg: 'REGULARIZADO', t1: 18.35, t2: 20, categoria: 'PYME', tipo: 'PYME', fecha_activacion: `2026-10-2${n}` });
const py3 = f2([...vt(40, 14.899), pyT(1), pyT(2)]);
assert.deepEqual([py3.ventas_tabla, py3.ventas_total_tramo, py3.tramo, py3.valor_pyme_bono, py3.asegurado_por_venta], [40, 42, 'DESDE 41', 40, 13.1]);
// 41 a tabla sin PYME → sigue "hasta 41"
assert.equal(f2(vt(40, 14.899)).tramo, 'HASTA 40');
assert.equal(f2(vt(41, 14.899)).tramo, 'DESDE 41');
// Asegurado por venta (referencia) = 550 / ventas que hizo
assert.equal(f2(vt(50, 10)).asegurado_por_venta, 11);
// Bono al volumen
assert.equal(f2(vt(39, 10)).bono_volumen, 0);
assert.equal(f2(vt(40, 10)).bono_volumen, 40);
assert.equal(f2(vt(55, 10)).bono_volumen, 60);
assert.equal(f2(vt(60, 10)).bono_volumen, 80);
// El rol toma el bono como Incentivos automático
const rolB = _test.armarRol({ ...filaRol, bono_volumen: 60 }, {});
assert.equal(rolB.conceptos.find((c) => c.clave === 'incentivos').valor, 60);
console.log('OK comisiones: fase 2 (no vender, tope 3ra edad, PYME bono, bono volumen)');

// ── Detalle venta por venta: suma igual al disponible ──
const casos = [
  [...vt(41, 14.899), ...vt(2, 10.091, 'COMISION'), ...vt(1, 6.45, 'NO_VENDER', 'TERCERA EDAD')],
  [...vt(20, 14.899), ...vt(3, 10, 'TABLA', 'HOME').map((v) => ({ ...v, reg: 'PORREGULARIZAR' }))],
  [...vt(35, 14.899), ...vt(2, 18.35, 'PYME', 'PYME'), ...vt(6, 10, 'TABLA', 'TERCERA EDAD')],
];
for (const vs of casos) {
  const filaD = _test.calcularAsesores(vs)[0];
  const det = _test.detalleAsesor(vs, 'b');
  assert.equal(det.total_pagado, filaD.valor_disponible);
  assert.equal(det.items.length, vs.length);
}
const det2 = _test.detalleAsesor(casos[1], 'b');
assert.equal(det2.items.filter((x) => !x.regularizada).length, 3);
assert.ok(det2.items.find((x) => !x.regularizada).concepto.startsWith('Por regularizar'));
assert.ok(_test.detalleAsesor(casos[0], 'b').items.some((x) => x.concepto.startsWith('Asegurado (venta 35 de 35)')));
console.log('OK comisiones: detalle venta por venta');

// ── Login repetido: el 2do en el mes no se paga; ya activado antes solo se marca ──
const rep = _test.marcarLoginsRepetidos([
  { usuario: 'x', login: 'md-a', reg: 'REGULARIZADO', login_veces_mes: 2, login_previas_mes: 0, login_empresas: 'NOVONET' },
  { usuario: 'y', login: 'MD-A', reg: 'REGULARIZADO', login_veces_mes: 2, login_previas_mes: 1, login_empresas: 'NOVONET' },
  { usuario: 'x', login: 'md-b', reg: 'REGULARIZADO', login_veces_mes: 1, login_previas_mes: 0, login_activado_antes: '2026-10-07' },
  { usuario: 'x', login: 'md-c', reg: 'REGULARIZADO', login_veces_mes: 1, login_previas_mes: 0 },
]);
assert.deepEqual(rep.map((v) => [v.reg, Boolean(v.revisar), v.login_duplicado]),
  [['REGULARIZADO', true, false], ['LOGIN REPETIDO', true, true], ['REGULARIZADO', true, false], ['REGULARIZADO', false, false]]);
console.log('OK comisiones: login repetido');

// ── Dos pagos y reglas desde diciembre 2026 ──
const V = (n, t1, categoria = 'TABLA', dia = 1, tipo = 'HOME') => Array.from({ length: n }, (_, i) => ({ usuario: 'n', reg: 'REGULARIZADO', t1, t2: t1 + 2, categoria, tipo, fecha_orden: `2026-12-${String(dia + i).padStart(2, '0')}` }));
const nuevoSet = new Set(['n']);
const nuevo = (vs) => _test.calcularAsesores(vs, _test.REGLAS, nuevoSet)[0];
// 20 a tabla + 3 PYME + 2 comisión (caso real de nov-2026): $300 + PYME + comisión aparte
const caso1 = [...V(20, 10), ...V(1, 25.6, 'PYME', 21), ...V(2, 18.35, 'PYME', 22), ...V(2, 7.33, 'COMISION', 24)];
assert.equal(nuevo(caso1).valor_disponible, 376.96);
assert.equal(nuevo(caso1).asegurado_monto, 300);
// 16 a tabla + 3 comisión + 1 PYME = 20 → completa con comisión: $300
const caso2 = [...V(16, 10), ...V(3, 7, 'COMISION', 17), ...V(1, 25, 'PYME', 20)];
assert.deepEqual([nuevo(caso2).valor_disponible, nuevo(caso2).asegurado_aplicado, nuevo(caso2).meta_asegurado], [300, true, 20]);
// 19 ventas: no llega, se paga por tabla; "No vender" no completa las 20
assert.deepEqual([nuevo(V(19, 10)).asegurado_aplicado, nuevo(V(19, 10)).valor_disponible], [false, 190]);
assert.equal(nuevo([...V(19, 10), ...V(1, 0, 'NO_VENDER', 20)]).asegurado_aplicado, false);
// Nuevo que llega a 35 gana el asegurado normal; y quien NO es nuevo no cambia
assert.deepEqual([nuevo(V(35, 10)).asegurado_monto, nuevo(V(35, 10)).valor_disponible], [550, 550]);
assert.deepEqual([_test.calcularAsesores(caso1)[0].asegurado_aplicado, _test.calcularAsesores(V(20, 10))[0].valor_disponible], [false, 200]);
for (const vs of [caso1, caso2, V(22, 14.899), V(37, 10)]) assert.equal(_test.detalleAsesor(vs, 'n', _test.REGLAS, true).total_pagado, nuevo(vs).valor_disponible);
// Rol del nuevo: el asegurado es 300, no 550
const rolNv = _test.armarRol(nuevo(caso1), {}, _test.REGLAS, 'NOVONET', { mes: '2026-12' });
const cN = (r, k) => r.conceptos.find((c) => c.clave === k);
assert.deepEqual([cN(rolNv, 'asegurado').valor, cN(rolNv, 'comision_total').valor, cN(rolNv, 'anticipo_40').valor], [300, 76.96, 30.78]);

// Tarjetas de 3ra edad: solo NOVONET y desde diciembre
const tcs = { tc_recaudadas: 10, tc_tercera_edad: 2 };
const dic = _test.armarRol(filaRol, tcs, _test.REGLAS, 'NOVONET', { mes: '2026-12' });
assert.deepEqual([cN(dic, 'tc_recaudadas').valor, cN(dic, 'tc_tercera_edad').valor], [50, 6]);
assert.equal(cN(_test.armarRol(filaRol, tcs, _test.REGLAS, 'NOVONET', { mes: '2026-11' }), 'tc_tercera_edad'), undefined);
assert.equal(cN(_test.armarRol(filaRol, tcs, _test.REGLAS, 'VELSA', { mes: '2026-12' }), 'tc_tercera_edad'), undefined);

// Primer pago: se descuenta lo pagado, no el 40% del nuevo total
const f100 = { ...filaRol, valor_disponible: 100 }, f150 = { ...filaRol, valor_disponible: 150 };
const base0 = { plan_celular: 0, retencion: 0 };
const [p1] = _test.filasPrimerPago([_test.armarRol(f100, base0, _test.REGLAS, 'NOVONET', { mes: '2026-12' })]);
assert.deepEqual([p1.asegurado, p1.anticipo_40], [0, 40]);
assert.equal(_test.armarRol(f150, base0, _test.REGLAS, 'NOVONET', { mes: '2026-12' }).valor_a_pagar, 90); // sin cerrar, como hoy
const pagos = new Map([[p1.usuario, p1], ['salio', { usuario: 'salio', nombre_asesor: 'S', codigo_asesor: '1', asegurado: 0, anticipo_40: 25 }]]);
const aj = new Map([[p1.usuario, base0], ['salio', base0], ['tarde', base0]]);
const seg = _test.armarRoles([f150, { ...f100, usuario: 'tarde' }, { ...f100, usuario: 'SIN ASIGNAR' }], aj, _test.REGLAS, 'NOVONET', '2026-12', pagos);
assert.deepEqual(seg.map((r) => [r.usuario, r.valor_a_pagar]), [[p1.usuario, 110], ['tarde', 100], ['salio', -25]]);
// Llega a 35 después del primer pago: cobra los $550 completos menos lo ya pagado
const llego = _test.armarRol({ ...filaRol, asegurado_aplicado: true, valor_disponible: 550 }, base0, _test.REGLAS, 'NOVONET', { mes: '2026-12', primerPago: { asegurado: 0, anticipo_40: 190 } });
assert.equal(llego.valor_a_pagar, 360);
// Meses: las reglas nuevas no tocan los anteriores
assert.deepEqual([_test.rigeReglasDic('2026-11'), _test.rigeReglasDic('2026-12'), _test.rigeReglasDic('2027-01')], [false, true, true]);
assert.deepEqual([_test.mesTerminado('2026-12', '2026-12'), _test.mesTerminado('2026-12', '2027-01')], [false, true]);
console.log('OK comisiones: dos pagos, asesor nuevo y tarjetas de tercera edad');
