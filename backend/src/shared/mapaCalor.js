// ─────────────────────────────────────────────────────────────────────────────
// Mapa de calor del Reporte 180° — armado común para VELSA y NOVONET (2026-12-18)
// ─────────────────────────────────────────────────────────────────────────────
// Cada controlador hace su propia consulta (cada empresa tiene sus vistas y su
// criterio de "activa") y devuelve filas { fila, col, ingresos, activas }.
// Aquí se arma la respuesta igual para las dos:
//   vista=ciudad → filas: top 15 ciudades por ingresos + "OTRAS"; columnas: días
//   vista=hora   → filas: LUN..DOM; columnas: horas con registros (mín. 08–20)
// ─────────────────────────────────────────────────────────────────────────────
const MAPA_CALOR_TOP_CIUDADES = 15;
const MAPA_CALOR_MAX_DIAS = 92;
const DIAS_SEMANA_ISO = ['', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];

// Ciudad normalizada en SQL: sin espacios sobrantes, en mayúsculas y sin tildes,
// para que "Manta", "MANTA " y "Mánta" cuenten como una sola fila.
const sqlCiudadNormalizada = (col) =>
  `COALESCE(NULLIF(TRANSLATE(UPPER(BTRIM(COALESCE(${col}::text, ''))), 'ÁÉÍÓÚÜ', 'AEIOUU'), ''), 'SIN CIUDAD')`;

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function diasEntre(desde, hasta) {
  const dias = [];
  const d = new Date(`${desde}T00:00:00Z`);
  const fin = new Date(`${hasta}T00:00:00Z`);
  while (d <= fin && dias.length < MAPA_CALOR_MAX_DIAS) {
    dias.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dias;
}

function armarMapaCalor({ rows, vista, desde, hasta }) {
  let filas;
  let celdas = rows;
  if (vista === 'ciudad') {
    const totales = new Map();
    for (const r of rows) totales.set(r.fila, (totales.get(r.fila) || 0) + r.ingresos);
    const orden = [...totales.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    if (orden.length > MAPA_CALOR_TOP_CIUDADES) {
      // El resto se suma en una sola fila "OTRAS" para no alargar la tabla.
      const top = new Set(orden.slice(0, MAPA_CALOR_TOP_CIUDADES));
      const otras = new Map();
      celdas = [];
      for (const r of rows) {
        if (top.has(r.fila)) { celdas.push(r); continue; }
        const o = otras.get(r.col) || { fila: 'OTRAS', col: r.col, ingresos: 0, activas: 0 };
        o.ingresos += r.ingresos; o.activas += r.activas;
        otras.set(r.col, o);
      }
      celdas.push(...otras.values());
      filas = [...orden.slice(0, MAPA_CALOR_TOP_CIUDADES), 'OTRAS'].map(c => ({ clave: c, etiqueta: c }));
    } else {
      filas = orden.map(c => ({ clave: c, etiqueta: c }));
    }
  } else {
    filas = [1, 2, 3, 4, 5, 6, 7].map(n => ({ clave: String(n), etiqueta: DIAS_SEMANA_ISO[n] }));
  }

  let columnas;
  if (vista === 'ciudad') {
    columnas = diasEntre(desde, hasta).map(d => ({ clave: d, etiqueta: `${d.slice(8, 10)}/${d.slice(5, 7)}` }));
  } else {
    // Solo el tramo de horas con registros (mínimo 08:00–20:00) para que las
    // horas de madrugada vacías no ocupen espacio.
    const horas = rows.map(r => Number(r.col));
    const min = Math.min(8, ...horas);
    const max = Math.max(20, ...horas);
    columnas = [];
    for (let h = min; h <= max; h++) columnas.push({ clave: String(h), etiqueta: `${String(h).padStart(2, '0')}h` });
  }

  return {
    success: true,
    vista,
    desde,
    hasta,
    filas,
    columnas,
    celdas,
    total: {
      ingresos: rows.reduce((a, r) => a + r.ingresos, 0),
      activas:  rows.reduce((a, r) => a + r.activas, 0),
    },
  };
}

module.exports = { armarMapaCalor, sqlCiudadNormalizada, FECHA_ISO };
