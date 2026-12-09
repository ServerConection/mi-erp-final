// Agregaciones del detalle por lead (GET /api/redes/agencia-wintracker/detalle)
// para las secciones Campañas, Calidad, Insights Google Ads e Insights Meta.
// Cada fila: { id, fecha, creado, plataforma, origen, campana, termino, conjunto,
//   nombre, telefono, etapa, cl, neg, atc, fc, inn, v, tpr, cierre }

const div = (a, b) => (b ? a / b : null);
const pct = (a, b) => (b ? (a / b) * 100 : null);

export const canalEntrada = (r) => {
  const o = String(r.origen || "").toUpperCase();
  if (/FORMULARIO|FOMULARIO|LANDING|WEB/.test(o)) return "Formulario";
  if (/LLAMADA/.test(o)) return "Llamada";
  return "WhatsApp";
};

export const nombreCampana = (r) => r.campana || `Sin campaña · ${r.origen || "sin origen"}`;

export function metricas(rows) {
  let leads = 0, neg = 0, atc = 0, fc = 0, inn = 0, ventas = 0;
  for (const r of rows) {
    if (r.cl) leads++;
    if (r.neg) neg++;
    if (r.atc) atc++;
    if (r.fc) fc++;
    if (r.inn) inn++;
    if (r.v) ventas++;
  }
  return {
    leads, neg, atc, fc, inn, ventas,
    pctNeg: pct(neg, leads), eficNeg: pct(ventas, neg), cvr: pct(ventas, leads),
    pctAtc: pct(atc, leads), pctFc: pct(fc, leads), pctInn: pct(inn, leads),
  };
}

export function agrupar(rows, clave) {
  const grupos = new Map();
  for (const r of rows) {
    const k = clave(r);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  return [...grupos.entries()].map(([nombre, filas]) => {
    const plats = {};
    for (const f of filas) plats[f.plataforma] = (plats[f.plataforma] || 0) + 1;
    const plataforma = Object.entries(plats).sort((a, b) => b[1] - a[1])[0]?.[0] || "OTROS";
    return { nombre, filas, plataforma, ...metricas(filas) };
  }).sort((a, b) => b.leads - a.leads || a.nombre.localeCompare(b.nombre));
}

// ── Tiempos ────────────────────────────────────────────────────────────────
const ms = (iso) => (iso ? new Date(`${iso}Z`).getTime() : null); // ambas en hora Ecuador → la resta es válida
export const horasHastaVenta = (r) => {
  const a = ms(r.creado), b = ms(r.cierre);
  return a != null && b != null && b >= a ? (b - a) / 3600000 : null;
};
export const mediana = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const percentil = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const promedio = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

// ── Calidad ────────────────────────────────────────────────────────────────
const RE_DESCARTE = /DESCARTE|NO INTERESA|DESISTE|OTRO PROVEEDOR|MANTIENE PROVEEDOR|NO VOLVER|PERDID/;
const RE_OPORTUNIDAD = /SEGUIMIENTO|GESTI(O|Ó)N DIARIA|VOLVER A LLAMAR|DOCUMENTOS|OPORTUNIDAD|REQUISITOS|REGULARIZA/;

export function grupoFunnel(r) {
  const e = String(r.etapa || "");
  if (r.v) return "venta";
  if (r.atc || r.fc || r.inn || RE_DESCARTE.test(e)) return "negativo";
  if (RE_OPORTUNIDAD.test(e)) return "oportunidad";
  return "gestion";
}

export function calidad(rows) {
  const m = metricas(rows);
  const total = rows.length;

  // Resultado por tipificación (etapa Bitrix).
  const porEtapa = agrupar(rows, (r) => r.etapa || "SIN ETAPA").map((g) => ({ etapa: g.nombre, n: g.filas.length, pct: pct(g.filas.length, total) }));
  const principales = porEtapa.filter((e) => e.pct >= 5);
  const menores = porEtapa.filter((e) => e.pct < 5);

  // Embudo agrupado.
  const funnel = { gestion: 0, oportunidad: 0, negativo: 0, venta: 0 };
  for (const r of rows) funnel[grupoFunnel(r)]++;

  // Calidad operativa: dentro de negociables, abiertos vs descartados.
  const negociables = rows.filter((r) => r.neg);
  const descartados = negociables.filter((r) => RE_DESCARTE.test(String(r.etapa || ""))).length;

  // Ciclo de venta (creación del lead → ingreso a VENTA SUBIDA).
  const ventas = rows.filter((r) => r.v);
  const lags = ventas.map(horasHastaVenta).filter((h) => h != null);
  const buckets = [
    ["< 1 h", (h) => h < 1], ["1–6 h", (h) => h >= 1 && h < 6], ["6–24 h", (h) => h >= 6 && h < 24],
    ["1–3 días", (h) => h >= 24 && h < 72], ["> 3 días", (h) => h >= 72],
  ].map(([label, f]) => ({ label, n: lags.filter(f).length }));
  const ultimasVentas = [...ventas].sort((a, b) => String(b.cierre || b.creado).localeCompare(String(a.cierre || a.creado))).slice(0, 10)
    .map((r) => ({ ...r, lag: horasHastaVenta(r) }));

  // Velocidad del pipeline (primera respuesta del asesor, contactabilidad).
  const tpr = rows.map((r) => r.tpr).filter((v) => v != null).map(Number);
  const sla = [["< 1 min", 60], ["< 5 min", 300], ["< 15 min", 900], ["< 1 h", 3600]]
    .map(([label, seg]) => ({ label, n: tpr.filter((t) => t < seg).length, pct: pct(tpr.filter((t) => t < seg).length, tpr.length) }));
  const porCanalTiempo = agrupar(rows, canalEntrada).map((g) => {
    const t = g.filas.map((r) => r.tpr).filter((v) => v != null).map(Number);
    const l = g.filas.filter((r) => r.v).map(horasHastaVenta).filter((h) => h != null);
    return { canal: g.nombre, tResp: mediana(t), tVenta: mediana(l), medidos: t.length };
  });

  // Conversión por hora.
  const horas = Array.from({ length: 24 }, (_, h) => ({ hora: h, etiqueta: `${String(h).padStart(2, "0")}:00`, leads: 0, ventas: 0 }));
  for (const r of rows) {
    if (r.creado && r.cl) horas[Number(r.creado.slice(11, 13))].leads++;
    if (r.v && r.cierre) horas[Number(r.cierre.slice(11, 13))].ventas++;
  }
  const picoIngreso = horas.reduce((a, b) => (b.leads > a.leads ? b : a), horas[0]);
  const picoCierre = horas.reduce((a, b) => (b.ventas > a.ventas ? b : a), horas[0]);

  // Mapa de calor día de semana × hora (promedio por día).
  const dias = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const conteo = Array.from({ length: 7 }, () => Array(24).fill(0));
  const fechasPorDow = Array.from({ length: 7 }, () => new Set());
  for (const r of rows) {
    if (!r.creado || !r.cl) continue;
    const d = new Date(`${r.fecha}T12:00:00Z`);
    const dow = (d.getUTCDay() + 6) % 7;
    conteo[dow][Number(r.creado.slice(11, 13))]++;
    fechasPorDow[dow].add(r.fecha);
  }
  const heatmap = dias.map((dia, i) => ({ dia, valores: conteo[i].map((c) => (fechasPorDow[i].size ? c / fechasPorDow[i].size : 0)) }));

  return {
    total, ...m,
    resultado: { principales, menores, menoresTotal: menores.reduce((a, b) => a + b.n, 0) },
    funnel,
    operativa: { negociables: negociables.length, abiertos: negociables.length - descartados, descartados },
    ciclo: { ventas: ventas.length, medidas: lags.length, media: promedio(lags), rapido: pct(lags.filter((h) => h <= 24).length, lags.length), maxDias: lags.length ? Math.max(...lags) / 24 : null, buckets, ultimasVentas },
    velocidad: { medidos: tpr.length, mediana: mediana(tpr), media: promedio(tpr), p90: percentil(tpr, 90), tVentaMediana: mediana(lags), sla, porCanal: porCanalTiempo },
    horas, picoIngreso, picoCierre, heatmap,
    porCanal: agrupar(rows, canalEntrada),
    porOrigen: agrupar(rows, (r) => r.origen || "Sin origen"),
  };
}

// ── Insights por plataforma: campaña ▸ subnivel ────────────────────────────
export function arbol(rows, subnivel, vacio) {
  return agrupar(rows, nombreCampana).map((c) => ({ ...c, hijos: agrupar(c.filas, (r) => r[subnivel] || vacio) }));
}

// ── Evolutivo diario por campaña (top N) ───────────────────────────────────
export function evolutivoCampanas(rows, top = 5) {
  const campanas = agrupar(rows, nombreCampana).slice(0, top).map((c) => c.nombre);
  const porFecha = {};
  for (const r of rows) {
    const c = nombreCampana(r);
    if (!campanas.includes(c) || !r.cl) continue;
    porFecha[r.fecha] ||= { fecha: r.fecha };
    porFecha[r.fecha][c] = (porFecha[r.fecha][c] || 0) + 1;
  }
  return { campanas, data: Object.values(porFecha).sort((a, b) => a.fecha.localeCompare(b.fecha)) };
}

export const fmtDuracion = (horas) => {
  if (horas == null) return "—";
  if (horas < 1 / 60) return "<1 min";
  if (horas < 1) return `${Math.round(horas * 60)} min`;
  if (horas < 48) { const h = Math.floor(horas); const m = Math.round((horas - h) * 60); return m ? `${h}h ${m}m` : `${h}h`; }
  return `${(horas / 24).toFixed(1)} d`;
};
export const fmtSegundos = (seg) => {
  if (seg == null) return "—";
  if (seg < 1) return "<1s";
  if (seg < 60) return `${Math.round(seg)}s`;
  return fmtDuracion(seg / 3600);
};
export { div, pct };
