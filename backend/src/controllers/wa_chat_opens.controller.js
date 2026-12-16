const { query } = require('../config/db')

const DDL = `
  CREATE TABLE IF NOT EXISTS conversation_open_events (
    id BIGSERIAL PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_conv_open_events_user_date ON conversation_open_events(user_id, opened_at DESC);
  CREATE INDEX IF NOT EXISTS idx_conv_open_events_date ON conversation_open_events(opened_at DESC);
`

let tablaLista
function asegurarTabla() {
  if (!tablaLista) tablaLista = query(DDL).catch((error) => { tablaLista = null; throw error })
  return tablaLista
}

async function registrar(userId, conversationId) {
  await asegurarTabla()
  // El Inbox puede volver a pedir los mensajes mientras el mismo chat sigue
  // visible (render doble, socket o refresco). Eso no es una nueva apertura.
  await query(
    `INSERT INTO conversation_open_events (conversation_id, user_id)
     SELECT $1, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM conversation_open_events
       WHERE conversation_id = $1 AND user_id = $2
         AND opened_at >= NOW() - INTERVAL '30 seconds'
     )`,
    [conversationId, userId],
  )
}

const BLOQUE = `CASE
  WHEN LOWER(COALESCE(u.usuario, '')) = 'jasimbana' THEN 'GERENCIA'
  WHEN UPPER(COALESCE(u.perfil, '')) IN ('ADMINISTRADOR', 'ADMIN') THEN 'ADMINISTRATIVOS'
  WHEN UPPER(COALESCE(u.perfil, '')) LIKE 'GEREN%' THEN 'GERENCIA'
  WHEN UPPER(COALESCE(u.perfil, '')) IN ('SUPERVISOR', 'COORDINADOR', 'ANALISTA', 'DATOS') THEN 'SUPERVISORES'
  WHEN UPPER(COALESCE(u.cargo, '')) LIKE '%ASISTENT%' THEN 'ASISTENTES'
  WHEN UPPER(COALESCE(u.perfil, '')) IN ('ASESOR', 'USUARIO', 'CONSULTOR') THEN 'ASESORES'
  ELSE 'OTROS' END`

// Clave del chat unificado (dueno de la linea + numero real del cliente), la
// misma que usa el Inbox (GRUPO_CHAT_SQL en wa_conversations.controller). Se
// copia aqui para no crear una dependencia circular. Requiere alias c, l, ct.
const GRUPO_CHAT = `CASE
  WHEN l.created_by IS NULL
    OR regexp_replace(COALESCE(NULLIF(ct.metadata->>'real_phone',''), c.wa_number, ''), '[^0-9]', '', 'g') = ''
  THEN c.id::text
  ELSE l.created_by::text || '|' || regexp_replace(COALESCE(NULLIF(ct.metadata->>'real_phone',''), c.wa_number), '[^0-9]', '', 'g')
END`

// Momento desde el que existe el registro exacto de aperturas.
async function inicioRegistro() {
  const r = await query(`SELECT MIN(opened_at) AS t FROM conversation_open_events`)
  return r.rows[0]?.t || new Date()
}

// HISTORICO (antes del registro exacto). No inventa nada: solo cuenta chats
// donde hay una huella REAL de que el usuario lo tuvo abierto ese dia:
//   1) conversation_reads.last_read_at: la ULTIMA vez que abrio ese chat
//      (las aperturas anteriores del mismo chat se sobrescribieron).
//   2) mensajes o notas internas enviados por el usuario desde el Inbox
//      (messages.metadata.author_id): para escribir tuvo que abrir el chat.
// Por eso es un MINIMO confirmado, nunca un total.
// $1 = desde, $2 = hasta (fechas Ecuador), $3 = inicio del registro exacto.
const EVIDENCIA_HISTORICA = `
  SELECT r.user_id, c.id AS conversation_id, ${GRUPO_CHAT} AS chat, r.last_read_at AS momento, 'apertura' AS tipo
  FROM conversation_reads r
  JOIN conversations c ON c.id = r.conversation_id
  LEFT JOIN lines l ON l.id = c.line_id
  LEFT JOIN contacts ct ON ct.id = c.contact_id
  WHERE r.last_read_at >= ($1::date::timestamp AT TIME ZONE 'America/Guayaquil')
    AND r.last_read_at <  (($2::date + 1)::timestamp AT TIME ZONE 'America/Guayaquil')
    AND r.last_read_at <  $3::timestamptz
  UNION ALL
  SELECT (m.metadata->>'author_id')::int, c.id, ${GRUPO_CHAT}, m.timestamp,
         CASE WHEN m.metadata->>'internal' = 'true' THEN 'nota' ELSE 'mensaje' END
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  LEFT JOIN lines l ON l.id = c.line_id
  LEFT JOIN contacts ct ON ct.id = c.contact_id
  WHERE m.timestamp >= ($1::date::timestamp AT TIME ZONE 'America/Guayaquil')
    AND m.timestamp <  (($2::date + 1)::timestamp AT TIME ZONE 'America/Guayaquil')
    AND m.timestamp <  $3::timestamptz
    AND COALESCE(m.metadata->>'author_id', '') ~ '^[0-9]+$'`

const fechaHoraEc = (t) => new Date(t).toLocaleString('sv-SE', { timeZone: 'America/Guayaquil' }).slice(0, 16)

async function reporte(req, res) {
  try {
    if (String(req.user?.perfil || '').trim().toUpperCase() !== 'ADMINISTRADOR') {
      return res.status(403).json({ success: false, error: 'Acceso exclusivo para administradores' })
    }
    await asegurarTabla()
    const desde = String(req.query.desde || '').slice(0, 10)
    const hasta = String(req.query.hasta || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) {
      return res.status(400).json({ success: false, error: 'Rango de fechas invalido' })
    }
    const empresa = String(req.query.empresa || '').trim().toUpperCase()
    const params = [desde, hasta]
    let filtroEmpresa = ''
    if (empresa) { params.push(empresa); filtroEmpresa = `AND UPPER(COALESCE(u.empresa, '')) = $${params.length}` }
    const result = await query(
      `SELECT u.id AS usuario_id,
              TRIM(CONCAT(COALESCE(u.nombres, ''), ' ', COALESCE(u.apellidos, ''))) AS nombre,
              u.usuario, UPPER(COALESCE(u.perfil, '')) AS perfil, COALESCE(u.cargo, '') AS cargo,
              UPPER(COALESCE(u.empresa, '')) AS empresa, ${BLOQUE} AS bloque,
              TO_CHAR(e.opened_at AT TIME ZONE 'America/Guayaquil', 'YYYY-MM-DD') AS fecha,
              COUNT(e.id)::int AS aperturas, COUNT(DISTINCT e.conversation_id)::int AS chats_unicos
       FROM usuarios u
       LEFT JOIN conversation_open_events e ON e.user_id = u.id
        AND (e.opened_at AT TIME ZONE 'America/Guayaquil')::date BETWEEN $1::date AND $2::date
       WHERE UPPER(COALESCE(u.activo, 'SI')) = 'SI' ${filtroEmpresa}
       GROUP BY u.id, u.nombres, u.apellidos, u.usuario, u.perfil, u.cargo, u.empresa,
                ${BLOQUE}, TO_CHAR(e.opened_at AT TIME ZONE 'America/Guayaquil', 'YYYY-MM-DD')
       ORDER BY CASE ${BLOQUE} WHEN 'ADMINISTRATIVOS' THEN 1 WHEN 'GERENCIA' THEN 2
                  WHEN 'SUPERVISORES' THEN 3 WHEN 'ASISTENTES' THEN 4 WHEN 'ASESORES' THEN 5 ELSE 6 END,
                nombre, fecha DESC`, params)
    const inicio = await inicioRegistro()
    const historico = await query(
      `SELECT ev.user_id AS usuario_id,
              TO_CHAR(ev.momento AT TIME ZONE 'America/Guayaquil', 'YYYY-MM-DD') AS fecha,
              COUNT(DISTINCT ev.chat)::int AS chats
       FROM (${EVIDENCIA_HISTORICA}) ev
       GROUP BY 1, 2`, [desde, hasta, inicio])
    return res.json({
      success: true,
      data: result.rows,
      historico: historico.rows,
      inicio_registro: fechaHoraEc(inicio),
    })
  } catch (error) {
    console.error('[wa_chat_opens.reporte]', error)
    return res.status(500).json({ success: false, error: 'No se pudo cargar el reporte de aperturas' })
  }
}

async function detalle(req, res) {
  try {
    if (String(req.user?.perfil || '').trim().toUpperCase() !== 'ADMINISTRADOR') {
      return res.status(403).json({ success: false, error: 'Acceso exclusivo para administradores' })
    }
    await asegurarTabla()
    const usuarioId = Number(req.query.usuario_id)
    const fecha = String(req.query.fecha || '').slice(0, 10)
    if (!Number.isInteger(usuarioId) || usuarioId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return res.status(400).json({ success: false, error: 'Usuario o fecha invalida' })
    }
    const result = await query(
      `WITH eventos AS (
         SELECT e.id, e.conversation_id, e.opened_at,
                ROW_NUMBER() OVER (PARTITION BY e.conversation_id ORDER BY e.opened_at) AS visita_chat,
                LAG(e.opened_at) OVER (ORDER BY e.opened_at) AS apertura_anterior
         FROM conversation_open_events e
         WHERE e.user_id = $1
           AND (e.opened_at AT TIME ZONE 'America/Guayaquil')::date = $2::date
       )
       SELECT ev.id, ev.conversation_id,
              TO_CHAR(ev.opened_at AT TIME ZONE 'America/Guayaquil', 'HH24:MI:SS') AS hora,
              TO_CHAR(ev.opened_at AT TIME ZONE 'America/Guayaquil', 'YYYY-MM-DD HH24:MI:SS') AS fecha_hora,
              EXTRACT(EPOCH FROM (ev.opened_at - ev.apertura_anterior))::int AS segundos_desde_anterior,
              ev.visita_chat::int,
              COALESCE(NULLIF(ct.name, ''), 'Contacto sin nombre') AS contacto,
              COALESCE(NULLIF(ct.metadata->>'real_phone', ''), NULLIF(c.wa_number, ''), 'Sin numero') AS telefono,
              COALESCE(NULLIF(l.name, ''), 'Linea sin nombre') AS linea,
              COALESCE(NULLIF(l.phone_number, ''), 'Sin numero') AS linea_telefono,
              COALESCE(NULLIF(c.bitrix_deal_id, ''), '') AS bitrix_id,
              COALESCE(c.status, '') AS estado_chat,
              COALESCE(NULLIF(owner.nombres || ' ' || owner.apellidos, ' '), owner.usuario, 'Sin responsable') AS responsable_linea,
              UPPER(COALESCE(owner.empresa, '')) AS empresa_linea
       FROM eventos ev
       JOIN conversations c ON c.id = ev.conversation_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN lines l ON l.id = c.line_id
       LEFT JOIN usuarios owner ON owner.id = l.created_by
       ORDER BY ev.opened_at DESC`,
      [usuarioId, fecha],
    )
    const inicio = await inicioRegistro()
    const historico = await query(
      `WITH ev AS (${EVIDENCIA_HISTORICA}),
       mio AS (SELECT * FROM ev WHERE user_id = $4),
       chats AS (
         SELECT chat,
                (ARRAY_AGG(conversation_id ORDER BY momento DESC))[1] AS conversation_id,
                MIN(momento) AS primera,
                MAX(momento) FILTER (WHERE tipo = 'apertura') AS ultima_apertura,
                COUNT(*) FILTER (WHERE tipo = 'mensaje')::int AS mensajes,
                COUNT(*) FILTER (WHERE tipo = 'nota')::int AS notas
         FROM mio GROUP BY chat
       )
       SELECT ch.chat AS id, ch.conversation_id,
              TO_CHAR(ch.primera AT TIME ZONE 'America/Guayaquil', 'HH24:MI:SS') AS hora,
              TO_CHAR(ch.ultima_apertura AT TIME ZONE 'America/Guayaquil', 'HH24:MI:SS') AS ultima_apertura,
              ch.mensajes, ch.notas,
              COALESCE(NULLIF(ct.name, ''), 'Contacto sin nombre') AS contacto,
              COALESCE(NULLIF(ct.metadata->>'real_phone', ''), NULLIF(c.wa_number, ''), 'Sin numero') AS telefono,
              COALESCE(NULLIF(l.name, ''), 'Linea sin nombre') AS linea,
              COALESCE(NULLIF(l.phone_number, ''), 'Sin numero') AS linea_telefono,
              COALESCE(NULLIF(c.bitrix_deal_id, ''), '') AS bitrix_id,
              COALESCE(c.status, '') AS estado_chat,
              COALESCE(NULLIF(owner.nombres || ' ' || owner.apellidos, ' '), owner.usuario, 'Sin responsable') AS responsable_linea,
              UPPER(COALESCE(owner.empresa, '')) AS empresa_linea
       FROM chats ch
       JOIN conversations c ON c.id = ch.conversation_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN lines l ON l.id = c.line_id
       LEFT JOIN usuarios owner ON owner.id = l.created_by
       ORDER BY ch.primera DESC`,
      [fecha, fecha, inicio, usuarioId],
    )
    return res.json({ success: true, data: result.rows, historico: historico.rows, inicio_registro: fechaHoraEc(inicio) })
  } catch (error) {
    console.error('[wa_chat_opens.detalle]', error)
    return res.status(500).json({ success: false, error: 'No se pudo cargar el detalle de aperturas' })
  }
}

module.exports = { registrar, reporte, detalle, asegurarTabla }
