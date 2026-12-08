// src/services/informeNetlife.service.js
// ============================================================
// Informe diario de ventas de Netlife (INF_VENTAS_DIARIA_DISTRIBUIDORES.xlsx)
//
// Lógica pura (sin base de datos) para:
//   1) Leer las hojas del Excel que se usan.
//   2) Cruzar por LOGIN contra envios_ventas y levantar alertas.
//   3) Armar el reporte de cartera en mora (incorte) por tramos de días de deuda.
//
// Reglas acordadas con Bryan (dic 2026):
//   - Hoja "Base Venta Bruta": se validan las columnas marcadas en amarillo:
//     LOGIN, PLAN, ESTADO_INFO_SERVICIO, TIPO_PLAN_NEGOCIO_1 y FORMA DE PAGO.
//     ESTADO_INFO_SERVICIO se compara con netlife_estatus_real del ERP.
//   - Si un LOGIN sale repetido, las filas con estado Rechazada / Anulado no se
//     consideran (se toma la fila válida).
//   - Hoja "Ventas(ServiciosAdc)": FECHA_ACTIVA_ADC debe coincidir con
//     fecha_activacion_netlife y el registro debe estar ACTIVO.
//   - Hoja "ClientesIncorte(Impagos)": días de mora = fecha de corte menos
//     FechaInCorte(Ult). Solo si falta esa fecha se estima con #FacturasSaldo.
//   - Los rangos son mensuales y no acumulativos: 1–31, 32–62, 63–94, etc.
//     El ratio usa como base las ventas activas con antigüedad suficiente.
// ============================================================

const XLSX = require('xlsx');

const HOJAS = {
  BRUTA: 'Base Venta Bruta',
  ADC: 'Ventas(ServiciosAdc)',
  INCORTE: 'ClientesIncorte(Impagos)',
};

// ─── utilidades ─────────────────────────────────────────────────────────────
const txt = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const norm = (v) => txt(v)
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const normLogin = (v) => txt(v).toLowerCase();
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(txt(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

// Convierte celdas de fecha (serial de Excel, Date o texto) a 'YYYY-MM-DD'.
function aFechaISO(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const s = txt(v);
  let m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

// AÑO / MES ('NOV') / DÍA → 'YYYY-MM-DD' (para ordenar duplicados por fecha)
const MESES = { ENE: 1, JAN: 1, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, DEC: 12 };
function fechaBruta(anio, mes, dia) {
  const m = MESES[norm(mes).slice(0, 3)] || Number(mes) || 0;
  const a = Number(anio) || 0;
  const d = Number(dia) || 0;
  if (!a || !m || !d) return '';
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// ─── lectura del Excel ──────────────────────────────────────────────────────
// Las hojas traen la fila 1 vacía y los encabezados en la fila 2.
function leerHoja(wb, nombre) {
  const ws = wb.Sheets[nombre];
  if (!ws) return null;
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const idxEnc = filas.findIndex((f) => (f || []).some((c) => norm(c) === 'LOGIN'));
  if (idxEnc < 0) return [];
  const enc = filas[idxEnc].map((c) => txt(c));
  return filas.slice(idxEnc + 1)
    .filter((f) => (f || []).some((c) => txt(c) !== ''))
    .map((f) => {
      const o = {};
      enc.forEach((k, i) => { if (k) o[k] = f[i]; });
      return o;
    });
}

function leerInforme(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const faltan = Object.values(HOJAS).filter((h) => !wb.Sheets[h]);
  if (faltan.length) {
    throw new Error(`El archivo no tiene las hojas: ${faltan.join(', ')}`);
  }

  const bruta = leerHoja(wb, HOJAS.BRUTA)
    .filter((r) => txt(r.LOGIN))
    .map((r) => ({
      login: normLogin(r.LOGIN),
      fecha: fechaBruta(r['AÑO'], r.MES, r['DÍA']),
      tipo_descuento: txt(r['Tipo Descuento Venta']),
      biometrico: txt(r.BIOMETRICO) || '-',
      plan: txt(r.PLAN),
      estado: txt(r.ESTADO_INFO_SERVICIO),
      tipo_plan: txt(r.TIPO_PLAN_NEGOCIO_1),
      forma_pago: txt(r['FORMA DE PAGO']),
      precio: num(r.PRECIO_VENTA),
    }));

  const adc = leerHoja(wb, HOJAS.ADC)
    .filter((r) => txt(r.LOGIN))
    .map((r) => ({
      login: normLogin(r.LOGIN),
      producto: txt(r.PRODUCTO_ADICIONAL_ADC),
      estado_adc: txt(r.ESTADO_SERVICIO_ADC_ADC),
      fecha_activa: aFechaISO(r.FECHA_ACTIVA_ADC),
    }));

  const incorte = leerHoja(wb, HOJAS.INCORTE)
    .filter((r) => txt(r.LOGIN))
    .map((r) => ({
      login: normLogin(r.LOGIN),
      provincia: txt(r.PROVINCIA),
      forma_pago: txt(r['FORMA DE PAGO']),
      saldo_total: num(r['SaldoTotal($)']),
      saldo_fac: num(r['SaldoFac($)']),
      facturas_saldo: num(r['#FacturasSaldo']),
      anticipos: num(r['TotalAnticipos($)']),
      saldo_diferido: num(r['Saldo($).Diferido(NDI)']),
      saldo_por_emitir: num(r['SaldoDiferidoPorEmitir($)']),
      fecha_incorte: aFechaISO(r['FechaInCorte(Ult)']),
      fecha_instalacion: aFechaISO(r['Fecha Instalación Internet']),
      vendedor: txt(r.NOMBRES_VENDEDOR_PUNTO) && txt(r.NOMBRES_VENDEDOR_PUNTO) !== 'NA'
        ? txt(r.NOMBRES_VENDEDOR_PUNTO) : txt(r.USR_VENDEDOR_PUNTO),
      empresa: txt(r.Empresa),
      dias_permanencia: Math.round(num(r.DiasPermanenciaInternet)),
    }));

  return { bruta, adc, incorte };
}

// Regla de duplicados (dic 2026): si un login sale varias veces se toma la
// fila MÁS RECIENTE por fecha (AÑO/MES/DÍA), descartando antes las filas
// Rechazada / Anulado / Eliminado cuando existe otra fila con otro estado.
// Si todas están caídas, vale la más reciente (y se acepta cualquiera de sus estados).
const ESTADOS_DESCARTABLES = new Set(['RECHAZADA', 'RECHAZADO', 'ANULADO', 'ANULADA', 'ELIMINADO', 'ELIMINADA']);
const ESTADOS_CAIDOS = ESTADOS_DESCARTABLES;
function depurarBruta(bruta) {
  const porLogin = new Map();
  bruta.forEach((r, i) => {
    if (!porLogin.has(r.login)) porLogin.set(r.login, []);
    porLogin.get(r.login).push({ ...r, _orden: i });
  });
  const masReciente = (filas) => filas.slice().sort((a, b) =>
    String(a.fecha || '').localeCompare(String(b.fecha || '')) || a._orden - b._orden).pop();
  const resultado = new Map();
  let duplicados = 0;
  porLogin.forEach((filas, login) => {
    if (filas.length === 1) { resultado.set(login, filas[0]); return; }
    duplicados += 1;
    const validas = filas.filter((f) => !ESTADOS_DESCARTABLES.has(norm(f.estado)));
    if (validas.length) {
      resultado.set(login, masReciente(validas));
    } else {
      resultado.set(login, { ...masReciente(filas), estados_alternos: [...new Set(filas.map((f) => f.estado))] });
    }
  });
  return { porLogin: resultado, duplicados };
}

// ─── equivalencias Netlife ↔ ERP ────────────────────────────────────────────
// ESTADO_INFO_SERVICIO (Netlife) → estados válidos de netlife_estatus_real.
const EQUIV_ESTADO = {
  ACTIVO: ['ACTIVO'],
  RECHAZADA: ['RECHAZADO'],
  RECHAZADO: ['RECHAZADO'],
  ANULADO: ['ANULADO'],
  ELIMINADO: ['ANULADO', 'CANCELADO'],
  CANCEL: ['CANCELADO'],
  CANCELADO: ['CANCELADO'],
  ASIGNADOTAREA: ['ASIGNADO'],
  REPLANIFICADA: ['ASIGNADO', 'PREPLANIFICADO'],
  PREPLANIFICADA: ['PREPLANIFICADO'],
  DETENIDO: ['DETENIDO'],
  ENVERIFICACION: ['EN VERIFICACION'],
  FACTIBILIDADENPROCESO: ['PREFACTIBILIDAD'],
  'IN CORTE': ['INCORTE'],
  INCORTE: ['INCORTE'],
  TRASLADADO: ['ACTIVO'],
};
function estadosEsperados(estadoNetlife) {
  const n = norm(estadoNetlife);
  return EQUIV_ESTADO[n] || EQUIV_ESTADO[n.replace(/ /g, '')] || [n];
}

const esSi = (v) => ['SI', 'S', 'TRUE', '1'].includes(norm(v));
const esTerceraEdadTexto = (v) => /(3 ?R?E?RA|TERCERA) EDAD|ADULTO MAYOR/.test(norm(v));

function formaPagoCanonica(v) {
  const n = norm(v);
  if (!n) return '';
  if (n.includes('TARJETA')) return 'TARJETA DE CREDITO';
  if (n.includes('AHORRO')) return 'CUENTA AHORROS';
  if (n.includes('CORRIENTE')) return 'CUENTA CORRIENTE';
  if (n.includes('EFECTIVO')) return 'EFECTIVO';
  return n;
}

function segmentoCanonico(v) {
  const n = norm(v);
  if (!n) return '';
  if (n.startsWith('HOME') || n.startsWith('HOGAR')) return 'HOGAR';
  if (n.startsWith('PYME')) return 'PYME';
  if (n.startsWith('PRO')) return 'PRO';
  return n.split(' ')[0];
}

// Megas del plan: "PRO GI INITIAL 550MBPS NA.NA" → 550 ; "1 GBPS" → 1000
function megas(v) {
  const s = txt(v).toUpperCase();
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(MBPS?|MEGAS?|GBPS?|MB|GB)\b/);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return /^G/.test(m[2]) ? n * 1000 : n;
}

// ─── alertas ────────────────────────────────────────────────────────────────
/**
 * @param informe  { bruta, adc, incorte } tal como lo devuelve leerInforme
 * @param registros filas de envios_ventas: { id, netlife_login, netlife_estatus_real,
 *                  plan_contratado, plan_contratado_final, velocidad_plan,
 *                  forma_pago, fecha_activacion (YYYY-MM-DD o null) }
 * @returns { alertasPorId: { [id]: [{ tipo, campo, informe, erp, mensaje }] },
 *            logsSinErp: [...] }
 */
function calcularAlertas(informe, registros) {
  const { porLogin: bruta } = depurarBruta(informe.bruta || []);

  const adcPorLogin = new Map();
  (informe.adc || []).forEach((r) => {
    if (!adcPorLogin.has(r.login)) adcPorLogin.set(r.login, []);
    adcPorLogin.get(r.login).push(r);
  });
  const incortePorLogin = new Map((informe.incorte || []).map((r) => [r.login, r]));

  const registrosPorLogin = new Map();
  registros.forEach((r) => {
    const l = normLogin(r.netlife_login);
    if (!l) return;
    if (!registrosPorLogin.has(l)) registrosPorLogin.set(l, []);
    registrosPorLogin.get(l).push(r);
  });

  const alertasPorId = {};
  const biometricoPorId = {};
  const agregar = (id, a) => { (alertasPorId[id] = alertasPorId[id] || []).push(a); };

  registros.forEach((reg) => {
    const login = normLogin(reg.netlife_login);
    if (!login) return;
    const estadoErp = norm(reg.netlife_estatus_real);

    // Login repetido dentro del ERP
    const mismos = registrosPorLogin.get(login) || [];
    if (mismos.length > 1) {
      agregar(reg.id, {
        tipo: 'LOGIN', campo: 'LOGIN',
        informe: login,
        erp: `IDs ${mismos.map((m) => m.id).join(', ')}`,
        mensaje: `El login está repetido en ${mismos.length} registros del ERP.`,
      });
    }

    // 1) Base Venta Bruta
    const b = bruta.get(login);
    if (b) {
      const esperados = [...new Set((b.estados_alternos || [b.estado]).flatMap(estadosEsperados))];
      const ventaCaida = ESTADOS_CAIDOS.has(norm(b.estado));

      // Biométrico (columna BIOMETRICO: SI / NO / -)
      const bio = norm(b.biometrico) === 'SI' ? 'SI' : norm(b.biometrico) === 'NO' ? 'NO' : '-';
      biometricoPorId[reg.id] = bio;
      if (bio !== 'SI' && !ventaCaida) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'BIOMÉTRICO',
          informe: bio, erp: '—',
          mensaje: bio === 'NO'
            ? 'Netlife reporta la venta SIN validación biométrica.'
            : 'Netlife no registra dato de biométrico (-) para esta venta.',
        });
      }
      if (!esperados.includes(estadoErp)) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'ESTADO',
          informe: b.estado, erp: reg.netlife_estatus_real || '(vacío)',
          mensaje: `Netlife reporta "${b.estado}" y el ERP tiene "${reg.netlife_estatus_real || 'vacío'}".`,
        });
      }

      // En ventas rechazadas/anuladas/eliminadas solo importa el estado.
      if (!ventaCaida) {
      const segInf = segmentoCanonico(b.tipo_plan);
      const segErp = segmentoCanonico(reg.plan_contratado || reg.plan_contratado_final);
      if (segInf && segInf !== segErp) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'TIPO DE PLAN',
          informe: b.tipo_plan, erp: reg.plan_contratado || '(vacío)',
          mensaje: `Segmento distinto: Netlife "${b.tipo_plan}" vs ERP "${reg.plan_contratado || 'vacío'}".`,
        });
      }

      const mInf = megas(b.plan);
      const mErp = megas(reg.velocidad_plan) ?? megas(reg.plan_contratado_final);
      if (mInf !== null && mInf !== mErp) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'PLAN',
          informe: b.plan, erp: reg.plan_contratado_final || reg.velocidad_plan || '(vacío)',
          mensaje: `Megas distintas: Netlife ${mInf} Mbps vs ERP ${mErp !== null && mErp !== undefined ? `${mErp} Mbps` : 'sin dato'}.`,
        });
      }

      const fpInf = formaPagoCanonica(b.forma_pago);
      const fpErp = formaPagoCanonica(reg.forma_pago);
      if (fpInf && fpInf !== fpErp) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'FORMA DE PAGO',
          informe: b.forma_pago, erp: reg.forma_pago || '(vacío)',
          mensaje: `Forma de pago distinta: Netlife "${b.forma_pago}" vs ERP "${reg.forma_pago || 'vacío'}".`,
        });
      }

      // Tercera edad: Netlife "Tipo Descuento Venta" = 3era edad resolución 07-2021
      // vs ERP beneficios_de_ley = SI / aplica_descuento_3ra_edad = SI / plan de tercera edad.
      const terceraInf = esTerceraEdadTexto(b.tipo_descuento);
      const terceraErp = esSi(reg.beneficios_de_ley) || esSi(reg.aplica_descuento_3ra_edad)
        || esTerceraEdadTexto(reg.plan_contratado_final) || esTerceraEdadTexto(reg.plan_contratado);
      if (terceraInf !== terceraErp) {
        agregar(reg.id, {
          tipo: 'VENTA BRUTA', campo: 'TERCERA EDAD',
          informe: b.tipo_descuento || '(sin descuento)',
          erp: `Beneficios de ley: ${reg.beneficios_de_ley || 'vacío'} · 3ra edad: ${reg.aplica_descuento_3ra_edad || 'vacío'}`,
          mensaje: terceraInf
            ? 'Netlife registra descuento de 3era edad y el ERP no lo tiene como tercera edad.'
            : 'El ERP marca tercera edad / beneficios de ley y Netlife no registra el descuento de 3era edad.',
        });
      }
      }
    }

    // 3) Ventas(ServiciosAdc): fecha de activación + estado ACTIVO
    const adc = adcPorLogin.get(login);
    if (adc) {
      const fechas = [...new Set(adc.map((a) => a.fecha_activa).filter(Boolean))].sort();
      if (fechas.length) {
        if (!fechas.includes(reg.fecha_activacion)) {
          agregar(reg.id, {
            tipo: 'SERVICIOS ADC', campo: 'FECHA ACTIVACIÓN',
            informe: fechas.join(' / '), erp: reg.fecha_activacion || '(vacía)',
            mensaje: `Netlife activó el ${fechas[0]} y el ERP tiene ${reg.fecha_activacion || 'fecha vacía'}.`,
          });
        }
        if (estadoErp !== 'ACTIVO' && estadoErp !== 'INCORTE') {
          agregar(reg.id, {
            tipo: 'SERVICIOS ADC', campo: 'ESTADO',
            informe: 'Activo', erp: reg.netlife_estatus_real || '(vacío)',
            mensaje: `Netlife tiene fecha de activación pero el ERP no está ACTIVO ("${reg.netlife_estatus_real || 'vacío'}").`,
          });
        }
      }
    }

    // Incorte
    const inc = incortePorLogin.get(login);
    if (inc) {
      agregar(reg.id, {
        tipo: 'INCORTE', campo: 'MORA',
        informe: `$${inc.saldo_fac.toFixed(2)} · ${inc.facturas_saldo} factura(s)`,
        erp: reg.netlife_estatus_real || '(vacío)',
        mensaje: `Cliente en incorte desde ${inc.fecha_incorte || '—'}: debe $${inc.saldo_fac.toFixed(2)} (${inc.facturas_saldo} factura(s), ~${inc.facturas_saldo * 30} días).`
          + (estadoErp !== 'INCORTE' ? ' El ERP no lo tiene como INCORTE.' : ''),
      });
    }
  });

  // Logins del informe (venta bruta) que no existen en el ERP
  const logsSinErp = [...bruta.values()]
    .filter((b) => !registrosPorLogin.has(b.login) && !ESTADOS_DESCARTABLES.has(norm(b.estado)))
    .map((b) => ({ login: b.login, estado: b.estado, plan: b.plan, fecha: b.fecha }));

  return { alertasPorId, biometricoPorId, logsSinErp };
}

// ─── reporte de cartera en mora ─────────────────────────────────────────────
// Rangos operativos solicitados para seguir cómo una cuenta avanza mes a mes.
// No se solapan: cada cliente pertenece a un solo rango en cada corte.
const RANGOS_MORA = [
  { id: 'd1_31', nombre: '1 a 31 días', desde: 1, hasta: 31 },
  { id: 'd32_62', nombre: '32 a 62 días', desde: 32, hasta: 62 },
  { id: 'd63_94', nombre: '63 a 94 días', desde: 63, hasta: 94 },
  { id: 'd95_125', nombre: '95 a 125 días', desde: 95, hasta: 125 },
  { id: 'd126_156', nombre: '126 a 156 días', desde: 126, hasta: 156 },
  { id: 'd157_187', nombre: '157 a 187 días', desde: 157, hasta: 187 },
  { id: 'd188_218', nombre: '188 a 218 días', desde: 188, hasta: 218 },
  { id: 'd219_249', nombre: '219 a 249 días', desde: 219, hasta: 249 },
  { id: 'd250_280', nombre: '250 a 280 días', desde: 250, hasta: 280 },
  { id: 'd281_311', nombre: '281 a 311 días', desde: 281, hasta: 311 },
  { id: 'd312_342', nombre: '312 a 342 días', desde: 312, hasta: 342 },
  { id: 'd343_mas', nombre: '343 días o más', desde: 343, hasta: null },
];

const diasEntre = (desdeISO, hastaISO) => {
  if (!desdeISO || !hastaISO) return null;
  const dias = Math.floor((Date.parse(`${hastaISO}T00:00:00Z`) - Date.parse(`${desdeISO}T00:00:00Z`)) / 86400000);
  return Number.isFinite(dias) ? dias : null;
};
const r2 = (n) => Math.round(n * 100) / 100;

/**
 * @param incorte  filas de la hoja ClientesIncorte(Impagos)
 * @param activasErp fechas de activación (YYYY-MM-DD) de las ventas ACTIVO/INCORTE del ERP
 * @param fechaCorte 'YYYY-MM-DD' (día del informe)
 */
function reporteCartera(incorte, activasErp, fechaCorte) {
  const filas = incorte.map((r) => {
    const diasCalculados = diasEntre(r.fecha_incorte, fechaCorte);
    return {
      ...r,
      // El día de entrada cuenta como día 1. Si una fecha no viene en el
      // archivo se conserva el estimado anterior para no perder el registro.
      dias_deuda: diasCalculados === null
        ? Math.max(1, Math.round(r.facturas_saldo * 30))
        : Math.max(1, diasCalculados),
      dias_deuda_fuente: diasCalculados === null ? 'facturas_estimadas' : 'fecha_incorte',
    };
  });
  const sum = (arr, k) => r2(arr.reduce((a, r) => a + (r[k] || 0), 0));

  const rangos = RANGOS_MORA.map((t) => {
    const enTramo = filas.filter((r) => r.dias_deuda >= t.desde && (t.hasta === null || r.dias_deuda <= t.hasta));
    const base = activasErp.filter((f) => {
      const d = diasEntre(f, fechaCorte);
      return d !== null && d >= t.desde;
    }).length;
    return {
      ...t,
      clientes: enTramo.length,
      ventas_activas: base,
      ratio: base ? r2((enTramo.length / base) * 100) : null,
      saldo_fac: sum(enTramo, 'saldo_fac'),
      saldo_total: sum(enTramo, 'saldo_total'),
    };
  });

  // Distribución exacta por número de facturas impagas (no acumulada)
  const porFacturas = [...new Set(filas.map((r) => r.facturas_saldo))].sort((a, b) => a - b)
    .map((n) => {
      const g = filas.filter((r) => r.facturas_saldo === n);
      return { facturas: n, dias: n * 30, clientes: g.length, saldo_fac: sum(g, 'saldo_fac') };
    });

  const agrupar = (clave) => {
    const m = new Map();
    filas.forEach((r) => {
      const k = r[clave] || 'SIN DATO';
      const g = m.get(k) || { nombre: k, clientes: 0, saldo_fac: 0 };
      g.clientes += 1; g.saldo_fac = r2(g.saldo_fac + r.saldo_fac);
      m.set(k, g);
    });
    return [...m.values()].sort((a, b) => b.saldo_fac - a.saldo_fac);
  };

  const totalSaldo = sum(filas, 'saldo_fac');
  return {
    fecha_corte: fechaCorte,
    resumen: {
      clientes_incorte: filas.length,
      ventas_activas_erp: activasErp.length,
      ratio_general: activasErp.length ? r2((filas.length / activasErp.length) * 100) : null,
      saldo_facturado: totalSaldo,
      saldo_total: sum(filas, 'saldo_total'),
      saldo_diferido: sum(filas, 'saldo_diferido'),
      saldo_por_emitir: sum(filas, 'saldo_por_emitir'),
      anticipos: sum(filas, 'anticipos'),
      ticket_promedio: filas.length ? r2(totalSaldo / filas.length) : 0,
      incortes_del_dia: filas.filter((r) => r.fecha_incorte === fechaCorte).length,
    },
    rangos,
    // Compatibilidad con consumidores anteriores del endpoint y del Excel.
    tramos: rangos,
    por_facturas: porFacturas,
    por_forma_pago: agrupar('forma_pago'),
    por_provincia: agrupar('provincia'),
    por_vendedor: agrupar('vendedor'),
  };
}

module.exports = {
  HOJAS, RANGOS_MORA,
  leerInforme, depurarBruta, calcularAlertas, reporteCartera,
  // expuestas para pruebas
  aFechaISO, estadosEsperados, formaPagoCanonica, segmentoCanonico, megas, normLogin,
};
