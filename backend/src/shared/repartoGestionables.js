/**
 * REPARTO DE GESTIONABLES — ROTACIÓN POR ORDEN (lógica pura).
 *
 * Regla vigente (2026-12-01): primero el que tiene MENOS gestionables.
 * Entre los asesores que aún tienen cupo:
 *   1. Va primero el que tiene menos gestionables hoy (si hay 4 con 0 y uno
 *      con 1, los 4 con 0 tienen prioridad; cuando todos tengan 1, sigue el otro).
 *   2. Entre los empatados, el que lleva MÁS TIEMPO sin recibir lead: quien
 *      acaba de recibir pasa al final de su grupo aunque su lead haya sido ATC,
 *      así nadie recibe dos seguidos mientras otros de su nivel esperan.
 *   3. Si aún empatan, el que se conectó PRIMERO; luego azar.
 * Aplica igual a NOVONET y VELSA.
 *
 * candidatos: [{ nombre, permitidos, asignados, ultimaAsignacion: Date|null, conexion: Date|null }]
 * return: el candidato elegido, o null si nadie tiene cupo.
 */
const normalizarNombre = (s) =>
  String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

// Candidatos con cupo en el orden en que les toca recibir (turno 1, 2, 3…)
const ordenarPorTurno = (candidatos, azar = Math.random) => {
  const conCupo = (candidatos || []).filter(
    (c) => Number(c.asignados) < Number(c.permitidos)
  );
  if (conCupo.length === 0) return [];

  const ts = (d) => (d ? new Date(d).getTime() : -Infinity); // nunca recibió = más antiguo
  const tc = (d) => (d ? new Date(d).getTime() : Infinity);  // sin hora de conexión = al final
  const conAzar = conCupo.map((c) => ({ c, r: azar() }));
  conAzar.sort((a, b) =>
    (Number(a.c.asignados) - Number(b.c.asignados)) ||
    (ts(a.c.ultimaAsignacion) - ts(b.c.ultimaAsignacion)) ||
    (tc(a.c.conexion) - tc(b.c.conexion)) ||
    (a.r - b.r)
  );
  return conAzar.map((x) => x.c);
};

// preferente: si ese asesor está entre los primeros `maxTurno` turnos, recibe él
const elegirAsesor = (candidatos, azar = Math.random, { preferente = null, maxTurno = 3 } = {}) => {
  const orden = ordenarPorTurno(candidatos, azar);
  if (!orden.length) return null;
  if (preferente) {
    const i = orden.findIndex((c) => normalizarNombre(c.nombre) === normalizarNombre(preferente));
    if (i >= 0 && i < maxTurno) return orden.at(i);
  }
  return orden.at(0);
};


// ── Horario laboral y cola de la estación ───────────────────────────────────
// Hora actual de Ecuador como "HH:MM:SS" (el servidor de Render está en UTC).
const horaEcuador = (fecha = new Date()) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Guayaquil', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(fecha).replace(/^24/, '00');

// ¿Se puede entregar leads ahora? inicio/fin inclusive, formato "HH:MM:SS".
const dentroDeHorario = (fecha = new Date(), inicio = '08:00:00', fin = '22:15:59') => {
  const h = horaEcuador(fecha);
  return h >= inicio && h <= fin;
};

// Reutiliza la lectura hecha por Bolsa Leads cuando corresponde al mismo deal.
// Los webhooks directos conservan el comportamiento anterior mediante cargarDeal.
const obtenerDealParaValidacion = async (bitrixId, precargado, cargarDeal) => {
  if (precargado && String(precargado.ID) === String(bitrixId)) return precargado;
  return cargarDeal(bitrixId);
};

/**
 * Ritmo de la cola de la estación:
 *  - 0 asesores disponibles  → no se entrega.
 *  - 1 o 2 disponibles       → 1 lead y esperar `esperaMin` minutos antes del siguiente
 *                              (para no cargar todo a los primeros que se conectan).
 *  - 3 o más                 → entrega normal por rondas.
 * Devuelve cuántos leads de la cola se pueden entregar en esta pasada.
 */
const cupoDeEntregaCola = ({ disponibles, ultimaEntregaCola, ahora = new Date(), esperaMin = 5, maxPorPasada = 30 }) => {
  if (!disponibles || disponibles < 1) return 0;
  if (disponibles >= 3) return maxPorPasada;
  if (ultimaEntregaCola && (ahora - new Date(ultimaEntregaCola)) < esperaMin * 60 * 1000) return 0;
  return 1;
};

module.exports = {
  elegirAsesor, ordenarPorTurno, normalizarNombre, horaEcuador, dentroDeHorario,
  cupoDeEntregaCola, obtenerDealParaValidacion,
};
