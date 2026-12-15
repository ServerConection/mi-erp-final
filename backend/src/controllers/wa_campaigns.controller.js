const { query, transaction } = require('../config/db')
const { normalizeNumber } = require('./wa_contacts.controller')
const campaignsReport = require('../services/waCampaignsReport.service')
const { esMandoWabot, empresasVisiblesWabot } = require('../shared/waAccesoEmpresa')
const { normalizarModo } = require('../services/campaignLineas')

// Líneas de envío de una campaña. Acepta line_ids (varias) o line_id (una).
// Permisos: ADMINISTRADOR cualquiera; supervisores/gerencia solo líneas de su
// empresa; asesores solo SU línea. Devuelve { ids } o { error }.
// Bot opcional de la campaña: debe existir y estar activo.
async function validarBotCampania(botId) {
  if (botId === undefined || botId === null || botId === '') return { id: null }
  const r = await query('SELECT id FROM bots WHERE id=$1 AND is_active=true', [String(botId)]).catch(() => ({ rows: [] }))
  if (!r.rows.length) return { error: 'El bot elegido no existe o está inactivo' }
  return { id: r.rows[0].id }
}

async function validarLineasCampania(req, body) {
  const crudas = Array.isArray(body.line_ids) && body.line_ids.length ? body.line_ids : (body.line_id ? [body.line_id] : [])
  const ids = [...new Set(crudas.map(v => String(v || '').trim()).filter(Boolean))].slice(0, 50)
  if (!ids.length) return { error: 'Selecciona al menos una línea de envío' }
  const r = await query(
    `SELECT l.id, l.created_by, UPPER(TRIM(COALESCE(u.empresa, ''))) AS empresa
       FROM lines l LEFT JOIN usuarios u ON u.id = l.created_by
      WHERE l.id::text = ANY($1::text[]) AND l.deleted_at IS NULL`,
    [ids]
  )
  if (r.rows.length !== ids.length) return { error: 'Alguna línea seleccionada no existe' }
  if (!isAdmin(req)) {
    if (esMandoWabot(req.user)) {
      const empresas = empresasVisiblesWabot(req.user)
      if (r.rows.some(l => !empresas.includes(l.empresa))) return { error: 'Solo puedes usar líneas de tu empresa' }
    } else {
      if (ids.length > 1 || r.rows.some(l => l.created_by !== req.user.id)) {
        return { error: 'Solo puedes enviar desde tu propia línea' }
      }
    }
  }
  return { ids }
}

const isAdmin = (req) => req.user?.perfil === 'ADMINISTRADOR'

// Valida/normaliza el horario de envío (días 0-6 = domingo..sábado, horas
// 0-23). Lanza un Error con mensaje amigable si algo no calza; devuelve
// null en cada campo si no vino nada (= sin restricción).
function parseHorarioEnvio(body) {
  let { send_days, send_hour_from, send_hour_to } = body

  let dias = null
  if (Array.isArray(send_days) && send_days.length) {
    dias = [...new Set(send_days.map(d => parseInt(d, 10)))]
    if (dias.some(d => Number.isNaN(d) || d < 0 || d > 6)) {
      throw new Error('send_days debe ser un arreglo de números 0-6 (0=domingo ... 6=sábado)')
    }
  }

  const desde = send_hour_from === '' || send_hour_from === undefined ? null : send_hour_from
  const hasta = send_hour_to   === '' || send_hour_to   === undefined ? null : send_hour_to
  if ((desde === null) !== (hasta === null)) {
    throw new Error('send_hour_from y send_hour_to deben venir juntos (o ninguno de los dos)')
  }
  let horaDesde = null, horaHasta = null
  if (desde !== null) {
    horaDesde = parseInt(desde, 10)
    horaHasta = parseInt(hasta, 10)
    if ([horaDesde, horaHasta].some(h => Number.isNaN(h) || h < 0 || h > 23)) {
      throw new Error('send_hour_from y send_hour_to deben ser horas 0-23')
    }
  }

  return { send_days: dias, send_hour_from: horaDesde, send_hour_to: horaHasta }
}

// Verifica que la campaña exista y pertenezca al usuario (o que sea admin).
async function findOwnedCampaign(req, id) {
  const result = await query('SELECT * FROM campaigns WHERE id=$1', [id])
  if (!result.rows.length) return null
  const camp = result.rows[0]
  if (!isAdmin(req) && camp.created_by !== null && camp.created_by !== req.user.id) return null
  return camp
}

// ── LISTAR todas las campañas con stats ──────────────────────
async function getAll(req, res) {
  try {
    const { status } = req.query
    const conditions = []
    const params = []
    if (status) { params.push(status); conditions.push(`c.status = $${params.length}`) }
    if (!isAdmin(req)) { params.push(req.user.id); conditions.push(`(c.created_by = $${params.length} OR c.created_by IS NULL)`) }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const result = await query(`
      SELECT c.*,
             l.name AS line_name,
             l.phone_number AS line_phone,
             t.name AS template_name,
             cl.name AS list_name,
             u.usuario AS owner_username,
             (SELECT array_agg(x.name ORDER BY x.name) FROM lines x WHERE x.id = ANY(c.line_ids)) AS line_names,
             (SELECT COUNT(*)::int FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'skipped') AS skipped_count
      FROM campaigns c
      LEFT JOIN lines l ON c.line_id = l.id
      LEFT JOIN templates t ON c.template_id = t.id
      LEFT JOIN contact_lists cl ON c.list_id = cl.id
      LEFT JOIN usuarios u ON c.created_by = u.id
      ${where}
      ORDER BY c.created_at DESC
    `, params)
    res.json({ success: true, data: result.rows })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Obtener una campaña con sus destinatarios ────────────────
async function getOne(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedCampaign(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const camp = await query(`
      SELECT c.*, l.name AS line_name, t.name AS template_name, cl.name AS list_name
      FROM campaigns c
      LEFT JOIN lines l ON c.line_id = l.id
      LEFT JOIN templates t ON c.template_id = t.id
      LEFT JOIN contact_lists cl ON c.list_id = cl.id
      WHERE c.id=$1
    `, [id])
    if (!camp.rows.length) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const recipients = await query(
      `SELECT * FROM campaign_recipients
       WHERE campaign_id=$1
       ORDER BY id ASC LIMIT 500`,
      [id]
    )

    const statsByStatus = await query(`
      SELECT status, COUNT(*)::int AS count
      FROM campaign_recipients WHERE campaign_id=$1 GROUP BY status
    `, [id])

    res.json({
      success: true,
      data: {
        ...camp.rows[0],
        recipients: recipients.rows,
        stats_by_status: statsByStatus.rows,
      },
    })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Detalle completo para auditoria. Es un endpoint separado del detalle operativo:
// aunque alguien conozca el id de la campana, solo ADMINISTRADOR puede consultarlo.
async function getAudit(req, res) {
  if (!isAdmin(req)) {
    return res.status(403).json({ success: false, error: 'Solo un administrador puede consultar la auditoria de campanas' })
  }
  try {
    const { id } = req.params
    const camp = await query(`
      SELECT c.*,
             u.usuario AS owner_username,
             CONCAT_WS(' ', NULLIF(BTRIM(u.nombres), ''), NULLIF(BTRIM(u.apellidos), '')) AS owner_name,
             UPPER(BTRIM(COALESCE(u.empresa, ''))) AS owner_company,
             cl.name AS list_name,
             t.name AS template_name,
             b.name AS bot_name,
             COALESCE((SELECT json_agg(json_build_object('id', x.id, 'name', x.name, 'phone_number', x.phone_number)
                         ORDER BY x.name)
                         FROM lines x
                        WHERE x.id = ANY(COALESCE(c.line_ids, ARRAY[c.line_id]))), '[]'::json) AS lines
        FROM campaigns c
        LEFT JOIN usuarios u ON u.id = c.created_by
        LEFT JOIN contact_lists cl ON cl.id = c.list_id
        LEFT JOIN templates t ON t.id = c.template_id
        LEFT JOIN bots b ON b.id = c.bot_id
       WHERE c.id = $1
    `, [id])
    if (!camp.rows.length) return res.status(404).json({ success: false, error: 'Campana no encontrada' })

    const [messages, recipients, stats, events] = await Promise.all([
      query(`SELECT id, label, message_text, media_url, media_type, media_caption, sort_order, created_at, updated_at
               FROM campaign_messages WHERE campaign_id=$1 ORDER BY sort_order, created_at`, [id]),
      query(`SELECT r.id, r.wa_number, r.name, r.status, r.attempts, r.error, r.wa_msg_id,
                    r.sent_at, r.delivered_at, r.read_at, r.message_id, r.line_id,
                    m.label AS variant_label, l.name AS line_name, l.phone_number AS line_phone
               FROM campaign_recipients r
               LEFT JOIN campaign_messages m ON m.id = r.message_id
               LEFT JOIN lines l ON l.id = r.line_id
              WHERE r.campaign_id=$1 ORDER BY r.id`, [id]),
      query(`SELECT status, COUNT(*)::int AS count
               FROM campaign_recipients WHERE campaign_id=$1 GROUP BY status`, [id]),
      query(`SELECT event, COUNT(*)::int AS count, MIN(created_at) AS first_at, MAX(created_at) AS last_at
               FROM campaign_events WHERE campaign_id=$1 GROUP BY event ORDER BY event`, [id]),
    ])

    res.json({ success: true, data: {
      campaign: camp.rows[0],
      messages: messages.rows,
      recipients: recipients.rows,
      stats_by_status: stats.rows,
      events_summary: events.rows,
    } })
  } catch (err) {
    console.error('[campaigns.getAudit]', err)
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── CREAR campaña ────────────────────────────────────────────
// Body:
//  - name (required)
//  - line_id (required)
//  - body (required si no hay template)
//  - template_id (opcional → copia body/media de plantilla)
//  - list_id (opcional → agrega contactos de la lista)
//  - recipients [{wa_number, name, variables}] (opcional)
//  - media_url, media_type, media_filename
//  - min_delay_secs, max_delay_secs, batch_size, batch_pause_secs
//  - scheduled_at (opcional ISO date)
async function create(req, res) {
  try {
    const {
      name, line_id, template_id, list_id,
      body, media_url, media_type, media_filename,
      recipients,
      min_delay_secs, max_delay_secs, batch_size, batch_pause_secs,
      scheduled_at,
    } = req.body

    if (!name) return res.status(400).json({ success: false, error: 'Nombre requerido' })
    const lineasOk = await validarLineasCampania(req, req.body)
    if (lineasOk.error) return res.status(400).json({ success: false, error: lineasOk.error })
    const lineIds = lineasOk.ids
    const modoResponsable = normalizarModo(req.body.modo_responsable)
    const botCampania = await validarBotCampania(req.body.bot_id)
    if (botCampania.error) return res.status(400).json({ success: false, error: botCampania.error })

    let horario
    try {
      horario = parseHorarioEnvio(req.body)
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message })
    }

    // Resolver body y media (si vienen de plantilla)
    let finalBody = body
    let finalMediaUrl = media_url
    let finalMediaType = media_type
    let finalMediaFilename = media_filename

    if (template_id) {
      const tplRes = await query('SELECT * FROM templates WHERE id=$1', [template_id])
      if (tplRes.rows.length) {
        const tpl = tplRes.rows[0]
        finalBody = finalBody || tpl.body
        finalMediaUrl = finalMediaUrl || tpl.media_url
        finalMediaType = finalMediaType || tpl.media_type
        finalMediaFilename = finalMediaFilename || tpl.media_filename
      }
    }

    if (!finalBody && !finalMediaUrl) {
      return res.status(400).json({ success: false, error: 'Debe haber al menos un mensaje o adjunto' })
    }

    // Recolectar destinatarios
    let allRecipients = []

    if (list_id) {
      const items = await query('SELECT wa_number, name, variables FROM contact_list_items WHERE list_id=$1', [list_id])
      allRecipients = items.rows.map(i => ({
        wa_number: i.wa_number,
        name: i.name,
        variables: i.variables || {},
      }))
    }

    if (Array.isArray(recipients) && recipients.length) {
      for (const r of recipients) {
        const num = normalizeNumber(r.wa_number)
        if (num) {
          allRecipients.push({
            wa_number: num,
            name: r.name || null,
            variables: r.variables || {},
          })
        }
      }
    }

    // Dedup por número
    const dedup = new Map()
    for (const r of allRecipients) dedup.set(r.wa_number, r)
    allRecipients = [...dedup.values()]

    if (!allRecipients.length) {
      return res.status(400).json({ success: false, error: 'Sin destinatarios. Asigna una lista o agrega recipients.' })
    }

    const status = scheduled_at ? 'scheduled' : 'draft'

    // Transacción: crear campaña + recipients
    const camp = await transaction(async (client) => {
      const c = await client.query(
        `INSERT INTO campaigns
          (name, line_id, template_id, list_id, body, media_url, media_type, media_filename,
           min_delay_secs, max_delay_secs, batch_size, batch_pause_secs,
           total_recipients, status, scheduled_at, created_by,
           send_days, send_hour_from, send_hour_to, line_ids, modo_responsable, bot_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::uuid[],$21,$22) RETURNING *`,
        [
          name, lineIds[0], template_id || null, list_id || null,
          finalBody, finalMediaUrl, finalMediaType, finalMediaFilename,
          min_delay_secs ?? 8, max_delay_secs ?? 20, batch_size ?? 50, batch_pause_secs ?? 120,
          allRecipients.length, status, scheduled_at || null, req.user.id,
          horario.send_days, horario.send_hour_from, horario.send_hour_to,
          lineIds, modoResponsable, botCampania.id,
        ]
      )
      const campaign = c.rows[0]

      // Insertar recipients en bulk
      for (const r of allRecipients) {
        await client.query(
          `INSERT INTO campaign_recipients (campaign_id, wa_number, name, variables)
           VALUES ($1,$2,$3,$4::jsonb)
           ON CONFLICT (campaign_id, wa_number) DO NOTHING`,
          [campaign.id, r.wa_number, r.name, JSON.stringify(r.variables || {})]
        )
      }

      return campaign
    })

    res.status(201).json({ success: true, data: camp })
  } catch (err) {
    console.error('[campaigns.create]', err)
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── ACTUALIZAR (solo draft / scheduled) ──────────────────────
async function update(req, res) {
  try {
    const { id } = req.params
    const current = await findOwnedCampaign(req, id)
    if (!current) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })
    if (!['draft', 'scheduled', 'paused'].includes(current.status)) {
      return res.status(400).json({ success: false, error: 'Solo se pueden editar campañas en borrador / programadas / pausadas' })
    }

    const {
      name, body, media_url, media_type, media_filename,
      min_delay_secs, max_delay_secs, batch_size, batch_pause_secs, scheduled_at,
      line_id,   // permite cambiar la línea de envío mientras está pausada/borrador
    } = req.body

    let horario
    try {
      horario = parseHorarioEnvio(req.body)
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message })
    }

    // Líneas / modo: solo se tocan si vienen en la petición.
    let lineIds = null
    if ((Array.isArray(req.body.line_ids) && req.body.line_ids.length) || line_id) {
      const lineasOk = await validarLineasCampania(req, req.body)
      if (lineasOk.error) return res.status(400).json({ success: false, error: lineasOk.error })
      lineIds = lineasOk.ids
    }
    const modoResponsable = req.body.modo_responsable !== undefined ? normalizarModo(req.body.modo_responsable) : null
    // bot_id: undefined = no cambia; '' / null = quitar el bot.
    let botId = null
    const cambiaBot = req.body.bot_id !== undefined
    if (cambiaBot) {
      const v = await validarBotCampania(req.body.bot_id)
      if (v.error) return res.status(400).json({ success: false, error: v.error })
      botId = v.id
    }

    const result = await query(
      `UPDATE campaigns SET
         name = COALESCE($1, name),
         body = COALESCE($2, body),
         media_url = $3,
         media_type = $4,
         media_filename = $5,
         min_delay_secs = COALESCE($6, min_delay_secs),
         max_delay_secs = COALESCE($7, max_delay_secs),
         batch_size = COALESCE($8, batch_size),
         batch_pause_secs = COALESCE($9, batch_pause_secs),
         scheduled_at = $10,
         line_id = COALESCE($11, line_id),
         send_days = $13,
         send_hour_from = $14,
         send_hour_to = $15,
         paused_for_schedule = false,
         line_ids = COALESCE($16::uuid[], line_ids),
         modo_responsable = COALESCE($17, modo_responsable),
         bot_id = CASE WHEN $18 THEN $19::uuid ELSE bot_id END
       WHERE id=$12 RETURNING *`,
      [name, body, media_url || null, media_type || null, media_filename || null,
       min_delay_secs, max_delay_secs, batch_size, batch_pause_secs,
       scheduled_at || null, lineIds ? lineIds[0] : null, id,
       horario.send_days, horario.send_hour_from, horario.send_hour_to,
       lineIds, modoResponsable, cambiaBot, botId]
    )
    res.json({ success: true, data: result.rows[0] })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── ELIMINAR (cualquier estado) ──────────────────────────────
async function remove(req, res) {
  try {
    const owned = await findOwnedCampaign(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const engine = req.app.get('campaignEngine')
    try { await engine.cancel(req.params.id) } catch (e) {}
    await query('DELETE FROM campaigns WHERE id=$1', [req.params.id])
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── INICIAR campaña ──────────────────────────────────────────
async function start(req, res) {
  try {
    const owned = await findOwnedCampaign(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const engine = req.app.get('campaignEngine')
    const r = await engine.start(req.params.id)
    res.json({ success: true, ...r })
  } catch (err) {
    res.status(400).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function pause(req, res) {
  try {
    const owned = await findOwnedCampaign(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const engine = req.app.get('campaignEngine')
    const r = await engine.pause(req.params.id)
    res.json({ success: true, ...r })
  } catch (err) {
    res.status(400).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function resume(req, res) {
  try {
    const owned = await findOwnedCampaign(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const engine = req.app.get('campaignEngine')
    const r = await engine.resume(req.params.id)
    res.json({ success: true, ...r })
  } catch (err) {
    res.status(400).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function cancel(req, res) {
  try {
    const owned = await findOwnedCampaign(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const engine = req.app.get('campaignEngine')
    const r = await engine.cancel(req.params.id)
    res.json({ success: true, ...r })
  } catch (err) {
    res.status(400).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── REINTENTAR FALLIDOS ──────────────────────────────────────
async function retryFailed(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedCampaign(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Campaña no encontrada' })

    const r = await query(
      `UPDATE campaign_recipients SET status='pending', error=NULL
       WHERE campaign_id=$1 AND status='failed'`,
      [id]
    )
    await query(
      `UPDATE campaigns SET failed_count = 0,
        status = CASE WHEN status='completed' THEN 'draft' ELSE status END
       WHERE id=$1`,
      [id]
    )
    res.json({ success: true, retried: r.rowCount })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Reporte de uso por empresa / supervisor / asesor (admin + autorizados) ──
async function usageReport(req, res) {
  if (!campaignsReport.puedeVerReporte(req.user)) {
    return res.status(403).json({ success: false, error: 'No tienes acceso al reporte de uso de campañas' })
  }
  try {
    res.json({ success: true, data: await campaignsReport.reporteUso(req.query || {}, undefined, req.user) })
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ success: false, error: err.message })
    console.error('[campaigns.usageReport]', err)
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

module.exports = { usageReport,
  getAll, getOne, getAudit, create, update, remove,
  start, pause, resume, cancel, retryFailed,
}
