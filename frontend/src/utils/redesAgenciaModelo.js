// Cálculos del Resumen estilo WinTracker de Redes Agencia.
// Recibe la respuesta cruda de GET /api/redes/agencia-wintracker y arma todo
// lo que pinta la pantalla: KPIs del período, proyección del mes, plataformas,
// objetivos, eficiencia, evolución semanal y datos ERP.

export const PLATAFORMAS = ["GOOGLE", "META", "TIKTOK"];
const METRICAS = ["leads", "negociables", "atc", "fuera_cobertura", "innegociable", "ventas"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const n = (v) => Number(v || 0);
export const div = (a, b) => (n(b) ? n(a) / n(b) : null);
export const sumarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
export const finDeMes = (iso) => {
  const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
};
export const inicioMesAnterior = (iso) => {
  const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
};
export const lunesDe = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return sumarDias(iso, -((d.getUTCDay() + 6) % 7));
};
export const nombreMes = (iso) => {
  const m = MESES[Number(iso.slice(5, 7)) - 1];
  return `${m[0].toUpperCase()}${m.slice(1)} ${iso.slice(0, 4)}`;
};
const etiquetaSemana = (ini, fin) => {
  const [mi, mf] = [Number(ini.slice(5, 7)), Number(fin.slice(5, 7))];
  const di = Number(ini.slice(8)), df = Number(fin.slice(8));
  return mi === mf ? `${di}–${df} ${MESES_CORTOS[mf - 1]}` : `${di} ${MESES_CORTOS[mi - 1]}–${df} ${MESES_CORTOS[mf - 1]}`;
};
const diasEntre = (desde, hasta) => {
  const out = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) out.push(d);
  return out;
};
const vacio = () => ({ leads: 0, negociables: 0, atc: 0, fuera_cobertura: 0, innegociable: 0, ventas: 0, inversion: 0 });
const sumar = (acc, row) => {
  for (const k of METRICAS) acc[k] += n(row[k]);
  return acc;
};
const promedio = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const desviacion = (arr) => {
  if (arr.length < 2) return 0;
  const m = promedio(arr);
  return Math.sqrt(arr.reduce((a, v) => a + (v - m) ** 2, 0) / (arr.length - 1));
};

// Ritmo diario ponderado: 60% últimos 7 días completos + 40% todo el mes.
// Banda = ±1 desviación estándar diaria, escalada a los días restantes.
function proyectar(serie, restantes) {
  if (!serie.length) return null;
  const actual = serie.reduce((a, b) => a + b, 0);
  if (restantes <= 0) return { valor: actual, min: actual, max: actual };
  const ritmo = 0.6 * promedio(serie.slice(-7)) + 0.4 * promedio(serie);
  const banda = desviacion(serie) * Math.sqrt(restantes);
  const valor = actual + ritmo * restantes;
  return { valor, min: Math.max(actual, valor - banda), max: valor + banda };
}

// Estado de un indicador frente a su meta.
//   tipo "max": menor es mejor (CPL, % ATC...)   tipo "obj": mayor es mejor.
export function estadoMeta(valor, meta, tipo) {
  if (valor == null || meta == null || !n(meta)) return { estado: "Sin meta", tono: "gris", ratio: null };
  const ratio = valor / meta;
  if (tipo === "max") {
    if (ratio <= 1) return { estado: "Dentro", tono: "verde", ratio };
    if (ratio <= 1.15) return { estado: "Sobre", tono: "ambar", ratio };
    return { estado: "Fuera", tono: "rojo", ratio };
  }
  if (ratio >= 1) return { estado: "Cumple", tono: "verde", ratio };
  if (ratio >= 0.9) return { estado: "Cerca", tono: "ambar", ratio };
  return { estado: "Lejos", tono: "rojo", ratio };
}

// Avance de volumen frente al % del mes transcurrido.
export function ritmoVolumen(pctAvance, pctMes) {
  if (pctAvance == null || !pctMes) return { estado: "sin meta", tono: "gris" };
  const r = pctAvance / pctMes;
  if (r >= 1.05) return { estado: "adelantado", tono: "verde" };
  if (r >= 0.95) return { estado: "en ritmo", tono: "verde" };
  if (r >= 0.8) return { estado: "algo atrasado", tono: "ambar" };
  return { estado: "atrasado", tono: "rojo" };
}

export function construirModelo(payload) {
  const { desde, hasta, hoy, diario = [], inversion = [], erp = {}, objetivos = {} } = payload;
  const corte = hasta < hoy ? hasta : hoy;

  // ── Índices por día ───────────────────────────────────────────────────────
  const porDia = {};
  const porDiaPlat = {};
  for (const r of diario) {
    porDia[r.fecha] ||= vacio();
    sumar(porDia[r.fecha], r);
    const k = `${r.fecha}|${r.plataforma}`;
    porDiaPlat[k] ||= vacio();
    sumar(porDiaPlat[k], r);
  }
  const invDia = {};
  const invPlat = {};
  for (const r of inversion) {
    invDia[r.fecha] = (invDia[r.fecha] || 0) + n(r.monto);
    if (r.plataforma && r.fecha >= desde && r.fecha <= hasta) invPlat[r.plataforma] = (invPlat[r.plataforma] || 0) + n(r.monto);
  }
  const dia = (f) => ({ ...(porDia[f] || vacio()), inversion: invDia[f] || 0, fecha: f });
  const totalEntre = (a, b) => diasEntre(a, b).reduce((acc, f) => {
    const d = dia(f);
    for (const k of [...METRICAS, "inversion"]) acc[k] += d[k];
    return acc;
  }, vacio());

  // ── Período seleccionado ──────────────────────────────────────────────────
  const diasPeriodo = diasEntre(desde, corte < desde ? desde : corte).map(dia);
  const total = totalEntre(desde, hasta);
  const periodo = {
    ...total,
    cpl: div(total.inversion, total.leads),
    cplNeg: div(total.inversion, total.negociables),
    cpv: div(total.inversion, total.ventas),
    pctNeg: div(total.negociables, total.leads),
    erpIngresadas: n(erp.con_dato),
    erpActivas: n(erp.activas),
    cpvActiva: div(total.inversion, erp.activas),
    serie: diasPeriodo,
  };

  // ── Mes de "hasta": proyección, objetivos, eficiencia ────────────────────
  const mesIni = `${hasta.slice(0, 7)}-01`;
  const mesFin = finDeMes(hasta);
  const diasMes = Number(mesFin.slice(8));
  const corteMes = corte < mesIni ? null : corte;
  const diaActual = corteMes ? Number(corteMes.slice(8)) : 0;
  const esMesEnCurso = corteMes === hoy && hoy <= mesFin;
  const ultimoCompleto = corteMes ? (esMesEnCurso ? sumarDias(corteMes, -1) : corteMes) : null;
  const completos = ultimoCompleto && ultimoCompleto >= mesIni ? diasEntre(mesIni, ultimoCompleto).map(dia) : [];
  const restantes = diasMes - completos.length;
  const mesActual = corteMes ? totalEntre(mesIni, corteMes) : vacio();
  const anteriorIni = inicioMesAnterior(hasta);
  const anterior = totalEntre(anteriorIni, finDeMes(anteriorIni));

  const pLeads = proyectar(completos.map((d) => d.leads), restantes);
  const pVentas = proyectar(completos.map((d) => d.ventas), restantes);
  const pInv = proyectar(completos.map((d) => d.inversion), restantes);
  const vsAnt = (actual, previo) => (actual == null || !previo ? null : (actual / previo - 1) * 100);
  const cplAnt = div(anterior.inversion, anterior.leads);
  const cpvAnt = div(anterior.inversion, anterior.ventas);
  const proyeccion = pLeads ? {
    leads: { ...pLeads, vsAnt: vsAnt(pLeads.valor, anterior.leads) },
    ventas: { ...pVentas, vsAnt: vsAnt(pVentas.valor, anterior.ventas) },
    inversion: { ...pInv, vsAnt: vsAnt(pInv.valor, anterior.inversion) },
    cpl: {
      valor: div(pInv.valor, pLeads.valor), min: div(pInv.min, pLeads.max), max: div(pInv.max, pLeads.min),
      vsAnt: vsAnt(div(pInv.valor, pLeads.valor), cplAnt),
    },
    cpv: {
      valor: div(pInv.valor, pVentas.valor), min: div(pInv.min, pVentas.max), max: div(pInv.max, pVentas.min),
      vsAnt: vsAnt(div(pInv.valor, pVentas.valor), cpvAnt),
    },
  } : null;

  // ── Objetivos ─────────────────────────────────────────────────────────────
  const objPlat = objetivos.plataformas || {};
  const calidad = objetivos.calidad || {};
  const objTotal = PLATAFORMAS.reduce((acc, p) => {
    const o = objPlat[p] || {};
    acc.presupuesto += n(o.presupuesto); acc.leads += n(o.leads); acc.ventas += n(o.ventas);
    return acc;
  }, { presupuesto: 0, leads: 0, ventas: 0 });
  objTotal.cpl_max = div(objTotal.presupuesto, objTotal.leads);
  const pctMes = diasMes ? diaActual / diasMes * 100 : 0;

  // ── Plataformas (período seleccionado) ────────────────────────────────────
  const totalPlat = (p, a, b) => diasEntre(a, b).reduce((acc, f) => sumar(acc, porDiaPlat[`${f}|${p}`] || vacio()), vacio());
  const invPlatMes = {};
  for (const r of inversion) if (r.plataforma && r.fecha >= mesIni && r.fecha <= mesFin) invPlatMes[r.plataforma] = (invPlatMes[r.plataforma] || 0) + n(r.monto);
  const plataformas = [...PLATAFORMAS, "OTROS"].map((p) => {
    const t = totalPlat(p, desde, hasta);
    const inv = invPlat[p] ?? null;
    const mes = corteMes ? totalPlat(p, mesIni, corteMes) : vacio();
    return {
      id: p, ...t, inversion: inv,
      cpl: inv == null ? null : div(inv, t.leads),
      cpv: inv == null ? null : div(inv, t.ventas),
      activa: t.leads > 0 || n(inv) > 0,
      mes: { ...mes, inversion: invPlatMes[p] ?? null },
      objetivo: objPlat[p] || null,
    };
  }).filter((p) => p.id !== "OTROS" || p.leads > 0);

  // ── Eficiencia y calidad (mes en curso) ───────────────────────────────────
  const m = mesActual;
  const tasaAct = div(erp.activas, erp.con_dato);
  const eficiencia = [
    { id: "cpl", label: "CPL", valor: div(m.inversion, m.leads), meta: objTotal.cpl_max, tipo: "max", formato: "money", textoMeta: "máx" },
    { id: "efic", label: "Efic. negociables", valor: pct(div(m.ventas, m.negociables)), meta: calidad.efic_neg_obj, tipo: "obj", formato: "pct", textoMeta: "obj" },
    { id: "neg", label: "% Negociables", valor: pct(div(m.negociables, m.leads)), meta: calidad.pct_neg_obj, tipo: "obj", formato: "pct", textoMeta: "obj" },
    { id: "atc", label: "% ATC", valor: pct(div(m.atc, m.leads)), meta: calidad.atc_max, tipo: "max", formato: "pct", textoMeta: "máx" },
    { id: "fuera", label: "% Fuera cobertura", valor: pct(div(m.fuera_cobertura, m.leads)), meta: calidad.fuera_cob_max, tipo: "max", formato: "pct", textoMeta: "máx" },
    { id: "inneg", label: "% Innegociable", valor: pct(div(m.innegociable, m.leads)), meta: calidad.innegociable_max, tipo: "max", formato: "pct", textoMeta: "máx" },
    { id: "act", label: "Tasa activación", valor: pct(tasaAct), meta: calidad.tasa_activacion_obj, tipo: "obj", formato: "pct", textoMeta: "obj" },
  ].map((x) => ({ ...x, ...estadoMeta(x.valor, x.meta, x.tipo) }));
  const particion = m.leads ? {
    atc: m.atc / m.leads * 100,
    fuera: m.fuera_cobertura / m.leads * 100,
    innegociable: m.innegociable / m.leads * 100,
    negociables: m.negociables / m.leads * 100,
  } : null;
  if (particion) particion.otros = Math.max(0, 100 - particion.atc - particion.fuera - particion.innegociable - particion.negociables);

  const volumen = [
    { id: "presupuesto", label: "Presupuesto", actual: m.inversion, meta: objTotal.presupuesto, formato: "money" },
    { id: "leads", label: "Leads", actual: m.leads, meta: objTotal.leads, formato: "number" },
    { id: "ventas", label: "Ventas", actual: m.ventas, meta: objTotal.ventas, formato: "number" },
  ].map((v) => {
    const avance = v.meta ? v.actual / v.meta * 100 : null;
    return { ...v, avance, ...ritmoVolumen(avance, pctMes) };
  });

  // ── Evolución semanal (4 semanas que terminan en la semana de "hasta") ────
  const lunesFinal = lunesDe(hasta);
  const semanas = [-21, -14, -7, 0].map((off) => {
    const ini = sumarDias(lunesFinal, off);
    const finSemana = sumarDias(ini, 6);
    const fin = finSemana > hasta ? hasta : finSemana;
    const t = totalEntre(ini, fin);
    return {
      ini, fin: finSemana, etiqueta: etiquetaSemana(ini, finSemana), enCurso: hoy >= ini && hoy <= finSemana,
      ...t,
      noGestionables: Math.max(0, t.leads - t.negociables),
      cpl: div(t.inversion, t.leads),
      cNeg: div(t.inversion, t.negociables),
      cpv: div(t.inversion, t.ventas),
      cvr: pct(div(t.ventas, t.leads)),
      eficNeg: pct(div(t.ventas, t.negociables)),
      pctNeg: pct(div(t.negociables, t.leads)),
      pctAtc: pct(div(t.atc, t.leads)),
    };
  });

  // ── Consolidado diario (período, más reciente primero) ────────────────────
  const consolidado = diasPeriodo.filter((d) => d.fecha <= hasta).map((d) => ({
    ...d,
    cvr: pct(div(d.ventas, d.leads)), eficNeg: pct(div(d.ventas, d.negociables)), pctNeg: pct(div(d.negociables, d.leads)),
    cpl: div(d.inversion, d.leads), cNeg: div(d.inversion, d.negociables), cpv: div(d.inversion, d.ventas), pctAtc: pct(div(d.atc, d.leads)),
  })).reverse();
  const consolidadoTotal = {
    ...total,
    cvr: pct(div(total.ventas, total.leads)), eficNeg: pct(div(total.ventas, total.negociables)), pctNeg: pct(div(total.negociables, total.leads)),
    cpl: div(total.inversion, total.leads), cNeg: div(total.inversion, total.negociables), cpv: div(total.inversion, total.ventas), pctAtc: pct(div(total.atc, total.leads)),
  };

  // ── Gráficos del período ─────────────────────────────────────────────────
  const tendencia30 = diasEntre(sumarDias(corte, -29), corte).map((f) => {
    const d = dia(f);
    return { fecha: f, etiqueta: `${f.slice(8)}/${f.slice(5, 7)}`, leads: d.leads, ventas: d.ventas, inversion: Number(d.inversion.toFixed(2)), cpl: div(d.inversion, d.leads) };
  });
  const mensual = (payload.mensual || []).map((x) => ({
    ...x, etiqueta: `${MESES_CORTOS[Number(x.mes.slice(5, 7)) - 1]} ${x.mes.slice(2, 4)}`,
    cpl: div(x.inversion, x.leads), cpv: div(x.inversion, x.ventas),
  }));

  return {
    desde, hasta, hoy, corte,
    consolidado, consolidadoTotal, tendencia30, mensual,
    periodo, proyeccion, anterior,
    mes: { ini: mesIni, fin: mesFin, nombre: nombreMes(hasta), diasMes, diaActual, restantes: Math.max(0, diasMes - diaActual), pctMes, actual: mesActual, esMesEnCurso },
    plataformas, objetivos: { plataformas: objPlat, calidad, total: objTotal, tieneMetas: objTotal.presupuesto + objTotal.leads + objTotal.ventas > 0 },
    volumen, eficiencia, particion, semanas,
    erp: {
      totalLeads: n(erp.total_leads), conDato: n(erp.con_dato), activas: n(erp.activas),
      cobertura: pct(div(erp.con_dato, erp.total_leads)),
      provincias: erp.provincias || [], formaPago: erp.forma_pago || [], estatus: erp.estatus || [],
    },
  };
}

function pct(v) { return v == null ? null : v * 100; }
