/**
 * LLAMADAS WHATSAPP — campañas de llamadas que el asesor hace desde WhatsApp
 * Desktop, con la misma trazabilidad del Automarcador.
 *
 * Reutiliza la lógica del Automarcador (reparto, cola, reintentos,
 * tipificación, control) pero en tablas PROPIAS (llamadas_wa_*):
 *   - `conTablasWa` cambia el prefijo de las tablas en cada consulta.
 *   - `cargarMotor` usa una copia independiente del servicio, para no compartir
 *     con el Automarcador ni el control de esquema ni la caché de tasas.
 * Las campañas y reportes del Automarcador no se tocan.
 */
const RUTA_MOTOR = require.resolve('./automarcadorBitrix.service')

function cargarMotor() {
  const original = require.cache[RUTA_MOTOR]
  delete require.cache[RUTA_MOTOR]
  try { return require(RUTA_MOTOR) }
  finally {
    if (original) require.cache[RUTA_MOTOR] = original
    else delete require.cache[RUTA_MOTOR]
  }
}

const aTablasWa = (sql) => String(sql).replaceAll('automarcador_bx_', 'llamadas_wa_')

function conTablasWa(db) {
  return {
    query: (sql, params) => db.query(aTablasWa(sql), params),
    transaction: (fn) => db.transaction((client) => fn({ query: (sql, params) => client.query(aTablasWa(sql), params) })),
  }
}

const error = (status, mensaje) => Object.assign(new Error(mensaje), { status })
const fechaValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null)

function crearServicio(dbBase) {
  const db = conTablasWa(dbBase)
  const motor = cargarMotor()

  // Llamada del asesor que sigue abierta: en curso, o terminada sin tipificar.
  // En un reintento queda la tipificación anterior, por eso se compara la fecha.
  async function pendiente(usuarioId) {
    await motor.asegurarEsquema(db)
    const r = await db.query(
      `SELECT id, telefono, nombre_cliente, deal_id, estado, intentos, duracion_seg, ultimo_intento
         FROM llamadas_wa_items
        WHERE usuario_id = $1
          AND (estado = 'en_llamada'
               OR (estado IN ('contestada', 'no_contesta')
                   AND (tipificado_at IS NULL OR tipificado_at < ultimo_intento)))
        ORDER BY ultimo_intento, id LIMIT 1`, [usuarioId])
    return r.rows[0] || null
  }

  // No entrega otro número hasta cerrar el anterior: así ninguna llamada queda sin resultado.
  async function siguiente(usuarioId) {
    const abierta = await pendiente(usuarioId)
    if (abierta) return abierta
    const item = await motor.siguiente(usuarioId, db)
    return item ? { ...item, estado: 'en_llamada' } : null
  }

  // Bitácora: una fila por cada intento de llamada.
  async function historial(user, { desde, hasta, campana_id } = {}) {
    const d = fechaValida(desde), h = fechaValida(hasta)
    if (!d || !h || d > h) throw error(400, 'Selecciona un rango de fechas válido')
    await motor.asegurarEsquema(db)
    const empresa = String(user?.empresa || '').trim().toUpperCase()
    const params = [['NOVONET', 'VELSA', 'SEMILLERO'].includes(empresa) ? empresa : 'NOVONET', d, h]
    let extra = ''
    if (campana_id) { params.push(parseInt(campana_id, 10) || 0); extra = ` AND c.id = $${params.length}` }
    const r = await db.query(
      `SELECT t.id, c.nombre AS campana, TRIM(CONCAT(u.nombres, ' ', u.apellidos)) AS asesor,
              i.telefono, i.nombre_cliente, t.deal_id, t.numero AS intento,
              to_char(t.inicio AT TIME ZONE 'America/Guayaquil', 'YYYY-MM-DD HH24:MI:SS') AS hora_llamada,
              t.estado, t.duracion_seg, t.tipificacion
         FROM llamadas_wa_intentos t
         JOIN llamadas_wa_items i ON i.id = t.item_id
         JOIN llamadas_wa_campanas c ON c.id = t.campana_id AND c.empresa = $1
         LEFT JOIN usuarios u ON u.id = t.usuario_id
        WHERE (t.inicio AT TIME ZONE 'America/Guayaquil')::date BETWEEN $2::date AND $3::date${extra}
        ORDER BY t.inicio DESC LIMIT 20000`, params)
    return r.rows
  }

  return {
    OPCIONES_ETAPA: motor.OPCIONES_ETAPA,
    pendiente, siguiente, historial,
    resumenAsesor: (usuarioId) => motor.resumenAsesor(usuarioId, db),
    registrarResultado: (usuarioId, datos) => motor.registrarResultado(usuarioId, datos, db),
    tipificar: (usuarioId, datos) => motor.tipificar(usuarioId, datos, db),
    marcarEtapa: (itemId, resultado) => motor.marcarEtapa(itemId, resultado, db),
    listarAsesores: (user) => motor.listarAsesores(user, db),
    crearCampana: (user, datos) => motor.crearCampana(user, datos, db),
    listarCampanas: (user, filtros) => motor.listarCampanas(user, filtros, db),
    reintentar: (user, id) => motor.reintentarNoContestados(user, id, db),
    cambiarEstado: (user, id, estado) => motor.cambiarEstadoCampana(user, id, estado, db),
    control: (user) => motor.control(user, db),
  }
}

module.exports = { crearServicio, conTablasWa }
