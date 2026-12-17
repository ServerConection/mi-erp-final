const { query, transaction } = require('../config/db')
const { asegurarLocal } = require('../services/waMediaFallback')
const fs = require('fs')
const path = require('path')
const { getInboxBitrixNotes, companyOf } = require('../services/inboxBitrixNotes.service')
const { getWabotBitrixLookup, normalizePhoneEC } = require('../services/wabotBitrixLookup.service')
const { protectedNumbers, isAdminOnlyNumber, privateOwners, isPrivateOwner, isAuditor, AUDITOR_EMPRESAS } = require('../services/waPrivacy')
const { esMandoWabot, empresaVisibleWabot, empresasVisiblesWabot } = require('../shared/waAccesoEmpresa')
const returnToBotAi = require('../services/returnToBotAi.service')
const chatOpens = require('./wa_chat_opens.controller')

// ── Bitrix: una credencial por empresa (mismo patrón que bitrix.controller.js) ──
const BITRIX_WEBHOOKS = {
  NOVONET: (process.env.BITRIX_NOVONET_URL || '').replace(/\/+$/, ''),
  VELSA:   (process.env.BITRIX_VELSA_URL || '').replace(/\/+$/, ''),
}

// Traduce /wa-uploads/... a la ruta real en disco
function resolveMediaPath(mediaUrl) {
  if (mediaUrl.startsWith('/wa-uploads/')) {
    const dir = process.env.WA_UPLOADS_DIR || path.join(__dirname, '../../wa_uploads')
    return path.join(dir, mediaUrl.slice('/wa-uploads/'.length))
  }
  return mediaUrl
}

function guessMime(filename) {
  const ext = (path.extname(filename || '') || '').toLowerCase()
  const map = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
    '.webp': 'image/webp', '.pdf': 'application/pdf',
    '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'audio/webm',
    '.ogg': 'audio/ogg; codecs=opus', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  }
  return map[ext] || 'application/octet-stream'
}

// Presentación institucional del asesor (WABOT / Netlife): al crear una
// conversación NUEVA vinculada a un ID de Bitrix, se envía automáticamente
// la presentación configurada por el asesor dueño de la línea. Primero la
// imagen, luego el texto libre. Si el asesor no tiene presentación
// configurada, no se envía nada (no bloquea la creación de la conversación).
async function maybeSendPresentation({ bm, lineId, waNumber, ownerId }) {
  try {
    if (!ownerId) return
    let pres = await transaction(async client => {
      await client.query(
        `INSERT INTO wa_presentation_rotation (user_id, next_index, updated_at)
         VALUES ($1,0,NOW()) ON CONFLICT (user_id) DO NOTHING`, [ownerId])
      const state = await client.query(
        'SELECT next_index FROM wa_presentation_rotation WHERE user_id=$1 FOR UPDATE', [ownerId])
      const variants = await client.query(
        `SELECT message_text, media_url, media_type, media_filename
           FROM wa_presentation_variants
          WHERE user_id=$1 AND is_active
          ORDER BY position ASC, created_at ASC`, [ownerId])
      if (!variants.rows.length) return null
      const index = Number(state.rows[0]?.next_index || 0) % variants.rows.length
      await client.query(
        'UPDATE wa_presentation_rotation SET next_index=$2, updated_at=NOW() WHERE user_id=$1',
        [ownerId, (index + 1) % variants.rows.length])
      return variants.rows[index]
    })
    // Compatibilidad defensiva: si todavía no se migró una presentación histórica,
    // el envío existente continúa funcionando hasta el próximo arranque/migración.
    if (!pres) {
      const legacy = await query(
        `SELECT message_text, media_url, media_type, media_filename
           FROM wa_presentations WHERE user_id=$1`, [ownerId])
      pres = legacy.rows[0]
    }
    if (!pres || (!pres.media_url && !pres.message_text)) return

    if (pres.media_url) {
      let buffer = null
      try {
        if (/^https?:\/\//i.test(pres.media_url)) {
          const resp = await fetch(pres.media_url)
          if (resp.ok) buffer = Buffer.from(await resp.arrayBuffer())
        } else {
          const filePath = resolveMediaPath(pres.media_url)
          await asegurarLocal(filePath)
          if (fs.existsSync(filePath)) buffer = fs.readFileSync(filePath)
        }
      } catch (e) { console.warn('[Presentación] No se pudo leer el medio:', e.message) }
      if (buffer) {
        await bm.sendMedia(lineId, waNumber, {
          type:     pres.media_type || 'image',
          buffer,
          mimetype: guessMime(pres.media_filename || pres.media_url),
          filename: pres.media_filename || path.basename(pres.media_url),
          caption:  '',
          mediaUrl: pres.media_url,
        })
      }
    }
    if (pres.message_text) {
      await bm.sendText(lineId, waNumber, pres.message_text)
    }
    await query(`UPDATE conversations SET presentation_sent_at=NOW() WHERE line_id=$1 AND wa_number=$2 AND presentation_sent_at IS NULL`, [lineId, waNumber])
  } catch (err) {
    console.warn('[Presentación] No se pudo enviar automáticamente:', err.message)
  }
}

// Perfiles "gerenciales" ven todos los chats de SU empresa (no de otras).
// Solo ADMINISTRADOR ve todo, sin restricción de empresa.
const isAdmin = (req) => (req.user?.perfil || '').toUpperCase() === 'ADMINISTRADOR'
const isSupervisor = (req) => esMandoWabot(req.user)

// Condición SQL de visibilidad de conversaciones/líneas según el perfil.
//  - ADMINISTRADOR: ve todo (null → sin filtro)
//  - SUPERVISOR:    ve las líneas de asesores de SU empresa
//  - ASESOR/otros:  ve solo sus propias líneas (o huérfanas sin dueño)
// Requiere que la consulta tenga la tabla lines con alias `l`.
// Agrega los parámetros necesarios al array `params` (por referencia).
function baseVisibilityCondition(req, params) {
  if (isAdmin(req)) return null
  if (isAuditor(req.user?.usuario)) {
    params.push([...new Set([...AUDITOR_EMPRESAS, (req.user.empresa || '').toUpperCase()])])
    return `l.created_by IN (SELECT id FROM usuarios WHERE UPPER(empresa) = ANY($${params.length}::text[]))`
  }
  if (isSupervisor(req)) {
    params.push(empresasVisiblesWabot(req.user))
    return `l.created_by IN (SELECT id FROM usuarios WHERE UPPER(empresa) = ANY($${params.length}::text[]))`
  }
  params.push(req.user.id)
  return `(l.created_by = $${params.length} OR l.created_by IS NULL)`
}

// Chats privados: las líneas de los dueños privados (ej. bpineda) solo las
// ve su propio dueño. Aplica a TODOS los perfiles, incluido ADMINISTRADOR.
function visibilityCondition(req, params) {
  const base = baseVisibilityCondition(req, params)
  if (isPrivateOwner(req.user?.usuario)) return base
  params.push(privateOwners())
  const priv = `(l.created_by IS NULL OR l.created_by NOT IN (SELECT id FROM usuarios WHERE LOWER(usuario) = ANY($${params.length}::text[])))`
  return base ? `(${base} AND ${priv})` : priv
}

// Verifica que la conversación exista y que el usuario pueda verla según su perfil.
async function findOwnedConversation(req, id) {
  const result = await query(
    `SELECT c.*, l.created_by AS line_created_by, u.empresa AS line_empresa, u.usuario AS line_owner_usuario,
            ct.metadata->>'real_phone' AS contact_real_phone
     FROM conversations c
     LEFT JOIN lines l ON c.line_id = l.id
     LEFT JOIN usuarios u ON l.created_by = u.id
     LEFT JOIN contacts ct ON c.contact_id = ct.id
     WHERE c.id=$1`,
    [id]
  )
  if (!result.rows.length) return null
  const conv = result.rows[0]
  // Chat privado: solo su dueño, ni siquiera otro administrador.
  if (isPrivateOwner(conv.line_owner_usuario) && conv.line_created_by !== req.user.id) return null
  if (isAdmin(req)) return conv
  if (isAdminOnlyNumber(conv.wa_number) || isAdminOnlyNumber(conv.contact_real_phone)) return null
  if (isAuditor(req.user?.usuario)) {
    const emp = (conv.line_empresa || '').toUpperCase()
    if (AUDITOR_EMPRESAS.includes(emp) || emp === (req.user.empresa || '').toUpperCase()) return conv
    if (conv.line_created_by === req.user.id) return conv
    return null
  }
  if (isSupervisor(req)) {
    return empresasVisiblesWabot(req.user).includes((conv.line_empresa || '').toUpperCase()) ? conv : null
  }
  // Asesor: solo lo suyo (o líneas huérfanas)
  if (conv.line_created_by === req.user.id || conv.line_created_by === null) return conv
  return null
}

// Clave del chat unificado: dueño de la línea + dígitos del número real del
// cliente (o del wa_number si no hay real_phone). Requiere alias c, l, ct.
const GRUPO_CHAT_SQL = `CASE
  WHEN l.created_by IS NULL
    OR regexp_replace(COALESCE(NULLIF(ct.metadata->>'real_phone',''), c.wa_number, ''), '[^0-9]', '', 'g') = ''
  THEN c.id::text
  ELSE l.created_by::text || '|' || regexp_replace(COALESCE(NULLIF(ct.metadata->>'real_phone',''), c.wa_number), '[^0-9]', '', 'g')
END`

// ── LISTAR conversaciones (inbox) ────────────────────────────
async function getAll(req, res) {
  try {
    const { line_id, status, search, limit = 100, bitrix_deal_id } = req.query
    const where = []
    const params = []

    if (line_id) { params.push(line_id); where.push(`c.line_id = $${params.length}`) }
    // Vista de la pestaña WABOT dentro de un Deal de Bitrix: filtra por la
    // negociación puntual. Se suma con AND a las demás condiciones (incluida
    // visibilityCondition más abajo) — nunca la reemplaza, así que un asesor
    // sigue sin poder ver conversaciones de otro asesor aunque sepa el
    // bitrix_deal_id.
    if (bitrix_deal_id) { params.push(bitrix_deal_id); where.push(`c.bitrix_deal_id = $${params.length}`) }
    if (status)  {
      if (status === 'human_takeover') where.push(`c.status IN ('human','human_takeover')`)
      else { params.push(status); where.push(`c.status = $${params.length}`) }
    }
    if (search)  {
      params.push(`%${String(search).trim()}%`)
      const textParam = params.length
      const digits = String(search).replace(/\D/g, '')
      const numberConditions = []
      if (digits) {
        params.push(`%${digits}%`)
        numberConditions.push(`c.bitrix_deal_id LIKE $${params.length}`)
        numberConditions.push(`regexp_replace(c.wa_number, '[^0-9]', '', 'g') LIKE $${params.length}`)
        numberConditions.push(`regexp_replace(ct.metadata->>'real_phone', '[^0-9]', '', 'g') LIKE $${params.length}`)
      }
      where.push(`(c.wa_number ILIKE $${textParam} OR ct.name ILIKE $${textParam} OR c.bitrix_deal_id ILIKE $${textParam}${numberConditions.length ? ' OR ' + numberConditions.join(' OR ') : ''})`)
    }
    const vc = visibilityCondition(req, params)
    if (vc) where.push(vc)
    const pc = privacyCondition(req, params, 'c.wa_number', "ct.metadata->>'real_phone'")
    if (pc) where.push(pc)

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

    // Parámetros extra: el usuario actual (para sus propios no leídos) y el límite
    params.push(req.user.id);        const pUser  = params.length
    params.push(bitrix_deal_id && !isAdmin(req) ? 1 : Math.min(500, Math.max(1, Number.parseInt(limit, 10) || 500))); const pLimit = params.length

    // Los no leídos se calculan POR USUARIO: mensajes entrantes posteriores a
    // la última vez que ESTE usuario abrió la conversación.
    // Se llama unread_calc (no unread_count) para no chocar con la columna
    // homónima que llega en c.*; abajo se reemplaza de forma explícita.
    // Se limita a 30 días para que el conteo no recorra años de historial.
    // Chat unificado por ASESOR + CLIENTE: si al asesor le cambian la línea
    // (bloqueo, reemplazo), sus conversaciones con el mismo cliente desde
    // distintas líneas se muestran como UN solo chat (la más reciente manda).
    // Las líneas huérfanas (created_by NULL) no se agrupan.
    // Paso 1 (liviano): agrupar y limitar. Paso 2: calcular último mensaje y
    // no leídos SOLO para los chats que se van a mostrar (no para todo el historial).
    const result = await query(`
      WITH base AS (
        SELECT c.id, c.last_msg_at, ${GRUPO_CHAT_SQL} AS grupo_chat
        FROM conversations c
        LEFT JOIN contacts ct ON c.contact_id = ct.id
        LEFT JOIN lines l ON c.line_id = l.id
        ${whereSql}
      ),
      grp AS (
        SELECT DISTINCT ON (grupo_chat) id, last_msg_at,
               ARRAY_AGG(id) OVER (PARTITION BY grupo_chat) AS conversation_ids
        FROM base
        ORDER BY grupo_chat, last_msg_at DESC NULLS LAST
      ),
      top AS (
        SELECT * FROM grp ORDER BY last_msg_at DESC NULLS LAST LIMIT $${pLimit}
      )
      SELECT c.*,
             ct.name AS contact_name,
             ct.metadata AS contact_metadata,
             ct.is_blocked,
             l.name AS line_name,
             l.phone_number AS line_phone,
             l.created_by AS line_created_by,
             top.conversation_ids,
             ultimo.content AS last_message,
             ultimo.direction AS last_direction,
             COALESCE(no_leidos.total, 0)::int AS unread_calc
      FROM top
      JOIN conversations c ON c.id = top.id
      LEFT JOIN contacts ct ON c.contact_id = ct.id
      LEFT JOIN lines l ON c.line_id = l.id
      -- Un solo recorrido indexado obtiene contenido y dirección. Antes eran
      -- dos subconsultas idénticas por cada chat mostrado.
      -- Último mensaje: primero el último de CADA conversación (índice
      -- conversation_id, timestamp DESC → 1 fila por chat) y luego el más
      -- reciente entre ellas. La forma anterior (JOIN + ORDER BY timestamp)
      -- dejaba al planificador recorrer messages por fecha hacia atrás y en
      -- producción superaba los 90 s ("Query read timeout").
      LEFT JOIN LATERAL (
        SELECT u.content, u.direction
        FROM unnest(top.conversation_ids) AS ids(id)
        CROSS JOIN LATERAL (
          SELECT m.content, m.direction, m.timestamp
          FROM messages m
          WHERE m.conversation_id = ids.id
          ORDER BY m.timestamp DESC
          LIMIT 1
        ) u
        ORDER BY u.timestamp DESC
        LIMIT 1
      ) ultimo ON TRUE
      -- El conteo toca únicamente mensajes entrantes de los chats ya
      -- seleccionados. El JOIN explícito con unnest permite usar el índice
      -- (conversation_id, direction, timestamp) de forma consistente.
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS total
        FROM unnest(top.conversation_ids) AS ids(id)
        JOIN messages m
          ON m.conversation_id = ids.id
         AND m.direction = 'in'
         AND m.timestamp > NOW() - INTERVAL '30 days'
        LEFT JOIN conversation_reads cr
          ON cr.conversation_id = ids.id
         AND cr.user_id = $${pUser}
         -- Los accesos de supervisión/gerencia se conservan en el historial,
         -- pero solo la lectura del dueño de la línea apaga su notificación.
         AND l.created_by = $${pUser}
        WHERE m.timestamp > COALESCE(cr.last_read_at, TIMESTAMPTZ 'epoch')
      ) no_leidos ON TRUE
      ORDER BY top.last_msg_at DESC NULLS LAST
    `, params)

    // Sustituir el contador global (siempre 0) por el calculado para este usuario
    const data = result.rows.map(({ unread_calc, ...conv }) => ({
      ...conv,
      unread_count: Number(unread_calc) || 0,
    }))

    res.json({ success: true, data })
  } catch (err) {
    console.error('[wa_conversations.getAll] Error listando Inbox:', err)
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Mensajes de una conversación ─────────────────────────────
async function getMessages(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedConversation(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })

    const result = await query(
      // wa_msg_id es imprescindible: el inbox actualiza el doble check
      // (entregado/leido) buscando la burbuja por ese id cuando llega el
      // evento 'message:status'. Sin la columna, ese listener nunca acertaba.
      // Trae los mensajes de TODAS las conversaciones del mismo asesor con el
      // mismo cliente (aunque fueran por otra línea) y marca por qué número salió.
      `WITH ref AS (
         SELECT c.id, l.created_by, ${GRUPO_CHAT_SQL} AS grupo
         FROM conversations c
         LEFT JOIN lines l ON c.line_id = l.id
         LEFT JOIN contacts ct ON c.contact_id = ct.id
         WHERE c.id = $1
       ),
       convs AS (
         SELECT c.id
         FROM conversations c
         LEFT JOIN lines l ON c.line_id = l.id
         LEFT JOIN contacts ct ON c.contact_id = ct.id
         JOIN ref ON ref.created_by IS NOT NULL AND l.created_by = ref.created_by
         WHERE ${GRUPO_CHAT_SQL} = ref.grupo
         UNION SELECT id FROM ref
       )
       SELECT m.id, m.conversation_id, m.line_id, m.direction, m.type, m.content, m.media_url, m.media_mime,
              m.status, m.timestamp, m.node_type, m.wa_msg_id, m.metadata,
              lm.phone_number AS line_phone, lm.name AS line_name
       FROM messages m
       LEFT JOIN lines lm ON lm.id = m.line_id
       WHERE m.conversation_id IN (SELECT id FROM convs)
       ORDER BY m.timestamp ASC`,
      [id]
    )
    // Registrar SIEMPRE quién abrió el chat mantiene intacto el historial de
    // visualizaciones, incluso para supervisión, gerencia y administración.
    // El listado de Inbox decide por separado si esa visita apaga el contador.
    const convIds = [...new Set([id, ...result.rows.map(r => r.conversation_id)])]
    // Cargar los mensajes representa una apertura visible en el Inbox.
    // La telemetria nunca debe bloquear el trabajo del Inbox si la base de
    // datos no permite crear/escribir temporalmente la tabla del reporte.
    // Solo cuenta como apertura cuando el usuario ABRE el chat (el Inbox manda
    // ?apertura=1). Los refrescos automaticos cada 30 s, la recarga despues de
    // enviar un mensaje o de cambiar el estado NO son aperturas nuevas.
    if (String(req.query.apertura || '') === '1') {
      await chatOpens.registrar(req.user.id, id).catch((error) => {
        console.warn('[wa_conversations.getMessages] apertura no registrada:', error.message)
      })
    }
    await query(
      `INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
       SELECT unnest($1::uuid[]), $2, NOW()
       ON CONFLICT (conversation_id, user_id)
       DO UPDATE SET last_read_at = NOW()`,
      [convIds, req.user.id]
    )

    const esDueno = String(owned.line_created_by || '') === String(req.user.id || '')
    if (esDueno) {
      // El acuse de lectura hacia WhatsApp también representa la lectura del
      // dueño, no la inspección de un usuario con acceso gerencial.
      try {
        const bm = req.app.get('baileysManager')
        if (bm && owned.line_id && owned.wa_number) {
          await bm.markAsRead(owned.line_id, owned.wa_number)
        }
      } catch (e) {
        console.warn('[wa_conversations.getMessages] acuse de lectura:', e.message)
      }
    }

    res.json({ success: true, data: result.rows })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

function privacyCondition(req, params, numberExpr, realNumberExpr = "''") {
  if (isAdmin(req)) return null
  params.push(protectedNumbers())
  return `(regexp_replace(COALESCE(${numberExpr},''), '[^0-9]', '', 'g') != ALL($${params.length}::text[])
    AND regexp_replace(COALESCE(${realNumberExpr},''), '[^0-9]', '', 'g') != ALL($${params.length}::text[]))`
}

// Nota interna visible en el Inbox, pero que nunca se entrega a WhatsApp.
async function createInternalNote(req, res) {
  try {
    const { id } = req.params
    const content = String(req.body.text || req.body.body || '').trim()
    const mediaUrl = String(req.body.media_url || '').trim()
    const mediaType = String(req.body.media_type || '').trim()
    const mediaFilename = String(req.body.media_filename || '').trim()
    if (!content && !mediaUrl) return res.status(400).json({ success: false, error: 'Texto o imagen requerido' })
    if (content.length > 4000) return res.status(400).json({ success: false, error: 'Máximo 4000 caracteres' })
    if (mediaUrl) {
      if (!mediaType.startsWith('image/')) {
        return res.status(400).json({ success: false, error: 'El adjunto oculto debe ser una imagen' })
      }
      const filePath = resolveMediaPath(mediaUrl)
      await asegurarLocal(filePath)
      if (!fs.existsSync(filePath)) return res.status(400).json({ success: false, error: 'La imagen subida no existe' })
    }
    const c = await findOwnedConversation(req, id)
    if (!c) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })
    const metadata = {
      internal: true,
      author_id: req.user.id,
      author: req.user.nombre || req.user.username || 'Usuario',
      ...(mediaType ? { media_type: mediaType } : {}),
      ...(mediaFilename ? { media_filename: mediaFilename } : {}),
    }
    const saved = await query(
      `INSERT INTO messages (conversation_id,line_id,wa_number,direction,type,content,media_url,status,metadata,timestamp)
       VALUES ($1,$2,$3,'out','internal_note',$4,$5,'internal',$6::jsonb,NOW())
       RETURNING id,direction,type,content,media_url,status,timestamp,wa_msg_id,metadata`,
      [id, c.line_id, c.wa_number, content, mediaUrl || null, JSON.stringify(metadata)]
    )
    await query('UPDATE conversations SET last_msg_at=NOW() WHERE id=$1', [id])
    const message = { ...saved.rows[0], conversation_id: id, lineId: c.line_id, waNumber: c.wa_number }
    const bm = req.app.get('baileysManager')
    if (bm?._emitInbox) await bm._emitInbox(c.line_id, 'message:new', message)
    res.json({ success: true, data: message })
  } catch (err) {
    res.status(500).json({ success: false, error: process.env.NODE_ENV === 'production' ? 'No se pudo guardar la nota' : err.message })
  }
}

async function callConversation(req, res) {
  // Baileys permite observar/rechazar eventos de llamada, pero no originar una
  // llamada saliente soportada. Mantener este endpoint como no implementado
  // evita registrar intentos como llamadas reales si un cliente antiguo lo usa.
  const owned = await findOwnedConversation(req, req.params.id)
  if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })
  return res.status(501).json({
    success: false,
    code: 'WHATSAPP_OUTBOUND_CALL_UNSUPPORTED',
    error: 'Abre el contacto en WhatsApp para iniciar la llamada de voz o video.',
  })
}

// ── Enviar mensaje manual desde el inbox ─────────────────────
async function sendMessage(req, res) {
  let inboxNote = null
  let whatsappSent = false
  try {
    const { id } = req.params
    const { takeover, media_url, media_type, media_filename } = req.body
    const text = req.body.text || req.body.body   // acepta ambos nombres
    if (!text && !media_url) return res.status(400).json({ success: false, error: 'text o media_url requerido' })

    const owned = await findOwnedConversation(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })

    let c = owned
    const bm = req.app.get('baileysManager')
    if (!bm) return res.status(503).json({ success: false, error: 'WhatsApp no inicializado. Intenta en unos segundos.' })

    // Resiliencia: si la línea está caída, intentar levantarla con la sesión
    // guardada (sin QR). Si no se puede (ej. línea bloqueada o dada de baja),
    // responder por OTRA línea conectada del mismo asesor: el mensaje queda en
    // el mismo chat unificado, marcado con el número desde el que salió.
    const lineaDeBaja = !!(await query('SELECT 1 FROM lines WHERE id=$1 AND deleted_at IS NOT NULL', [c.line_id])).rows.length
    if (lineaDeBaja || bm.getStatus(c.line_id) !== 'connected') {
      const ok = !lineaDeBaja && await bm.ensureConnected(c.line_id)
      if (!ok && c.line_created_by) {
        const alternas = await query(
          `SELECT id FROM lines
           WHERE created_by=$1 AND deleted_at IS NULL AND id <> $2
           ORDER BY last_connected DESC NULLS LAST`,
          [c.line_created_by, c.line_id]
        )
        const alterna = alternas.rows.find(r => bm.getStatus(r.id) === 'connected')
        if (alterna) {
          const real = String(c.contact_real_phone || '').replace(/\D/g, '')
          c = { ...c, line_id: alterna.id, wa_number: real || c.wa_number }
        }
      }
      if (!ok && c.line_id === owned.line_id) {
        return res.status(409).json({
          success: false,
          error: 'La línea de WhatsApp de esta conversación está desconectada. Ve a Líneas y reconéctala (escanea el QR si es necesario).',
        })
      }
    }

    const notes = getInboxBitrixNotes()
    const prepareNote = () => notes.prepare({
      conversation: c, user: req.user, text,
      filename: media_url ? (media_filename || path.basename(media_url)) : null,
    })
    let sent
    if (media_url) {
      // Enviar imagen/documento (subido antes con POST /api/wa/upload)
      let buffer
      if (/^https?:\/\//i.test(media_url)) {
        const resp = await fetch(media_url)
        if (!resp.ok) throw new Error(`No se pudo descargar el medio (HTTP ${resp.status})`)
        buffer = Buffer.from(await resp.arrayBuffer())
      } else {
        const filePath = resolveMediaPath(media_url)
        await asegurarLocal(filePath)
        if (!fs.existsSync(filePath)) return res.status(400).json({ success: false, error: 'Archivo no existe' })
        buffer = fs.readFileSync(filePath)
      }
      inboxNote = await prepareNote()
      sent = await bm.sendMedia(c.line_id, c.wa_number, {
        type:     media_type || 'image',
        buffer,
        mimetype: guessMime(media_filename || media_url),
        filename: media_filename || path.basename(media_url),
        caption:  text || '',
        mediaUrl: media_url,
        inboxNoteId: inboxNote?.id,
        messageId: inboxNote?.waMsgId,
      })
    } else {
      inboxNote = await prepareNote()
      sent = await bm.sendText(c.line_id, c.wa_number, text, { inboxNoteId: inboxNote?.id, messageId: inboxNote?.waMsgId })
    }
    whatsappSent = true
    // Atribución explícita para el reporte de uso. Los registros históricos
    // conservan el fallback al propietario de la línea.
    if (sent?.key?.id) {
      await query(
        `UPDATE messages
            SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb
          WHERE line_id=$2 AND wa_msg_id=$3`,
        [JSON.stringify({
          author_id: req.user.id,
          author: req.user.nombre || req.user.username || req.user.usuario || 'Usuario',
          source: 'wabot_inbox',
        }), c.line_id, sent.key.id]
      )
    }
    try { await notes.confirm(inboxNote, sent?.key?.id) }
    catch (_) {
      // The worker recovers from the receipt stored with the outbound message.
      // Never turn this into a failed WhatsApp response: that invites resends.
      console.warn('[Inbox-Bitrix] confirmación pendiente de recuperación', inboxNote?.id)
    }

    // Si se pidió takeover, pausar bot por 24h
    if (takeover) {
      const reactivateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      await query(
        `UPDATE contacts SET metadata = metadata || $1::jsonb
         WHERE wa_number=$2 AND line_id=$3`,
        [JSON.stringify({ human_agent: true, bot_reactivate_at: reactivateAt }), c.wa_number, c.line_id]
      )
      await query(`UPDATE conversations SET status='human_takeover' WHERE id=$1`, [id])
    }

    res.json({ success: true })
  } catch (err) {
    if (whatsappSent) {
      return res.json({ success: true, warning: 'WhatsApp enviado; actualización interna pendiente. No reenvíes el mensaje.' })
    }
    if (inboxNote) {
      try { await getInboxBitrixNotes().fail(inboxNote) } catch (_) {}
    }
    console.error('[wa_conversations.sendMessage] ERROR:', err && (err.stack || err.message || err))
    // Mensajes claros para el vendedor según el tipo de fallo
    const msg = (err && err.message) || ''
    if (msg.includes('no conectada')) {
      return res.status(409).json({ success: false, error: 'La línea de WhatsApp está desconectada. Reconéctala en Líneas.' })
    }
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'No se pudo enviar el mensaje. Intenta de nuevo.' : err.message) })
  }
}

// ── RESPALDO: buscar por número O por nombre ──────────────────
// Acepta ?phone= (dígitos, busca en número guardado o número real) y/o
// ?name= (nombre del contacto). Devuelve número real y si es un LID.
async function backupSearch(req, res) {
  try {
    const q = (req.query.phone || req.query.q || '').trim()
    const nameQ = (req.query.name || '').trim()
    const digits = q.replace(/\D/g, '')

    const params = []
    const conds = []

    // Si el texto tiene dígitos → buscar por número guardado o número real (metadata)
    if (digits) {
      params.push(`%${digits}%`)
      conds.push(`(m.wa_number ILIKE $${params.length} OR ct.metadata->>'real_phone' ILIKE $${params.length})`)
    }
    // Búsqueda por nombre: usa ?name= o el mismo texto de ?phone si no era numérico
    const nameText = nameQ || (!digits && q ? q : '')
    if (nameText) {
      params.push(`%${nameText}%`)
      conds.push(`ct.name ILIKE $${params.length}`)
    }
    const vc = visibilityCondition(req, params)
    if (vc) conds.push(vc)
    const pc = privacyCondition(req, params, 'm.wa_number', "ct.metadata->>'real_phone'")
    if (pc) conds.push(pc)

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''

    const result = await query(`
      SELECT m.wa_number,
             MAX(ct.name)                          AS contact_name,
             MAX(ct.metadata->>'real_phone')       AS real_phone,
             MAX(l.name)                           AS line_name,
             COUNT(*)::int                         AS total_mensajes,
             MIN(m.timestamp)                      AS primer_mensaje,
             MAX(m.timestamp)                      AS ultimo_mensaje
      FROM messages m
      LEFT JOIN lines l ON m.line_id = l.id
      LEFT JOIN contacts ct ON ct.wa_number = m.wa_number AND ct.line_id = m.line_id
      ${where}
      GROUP BY m.wa_number
      ORDER BY MAX(m.timestamp) DESC
      LIMIT 100
    `, params)

    // Marcar LID: número muy largo (>13 dígitos) sin real_phone
    const rows = result.rows.map(r => ({
      ...r,
      is_lid: (r.wa_number || '').length > 13 && !r.real_phone,
      display_number: r.real_phone || r.wa_number,
    }))
    res.json({ success: true, data: rows })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── RESPALDO: toda la conversación de un número (continuidad completa) ──
async function backupByNumber(req, res) {
  try {
    const digits = (req.params.phone || '').replace(/\D/g, '')
    if (!digits) return res.status(400).json({ success: false, error: 'Número requerido' })

    const params = [digits]
    const vc = visibilityCondition(req, params)
    const pc = privacyCondition(req, params, 'm.wa_number', "ct.metadata->>'real_phone'")
    const ownerFilter = [vc, pc].filter(Boolean).map(c => `AND ${c}`).join(' ')

    const info = await query(`
      SELECT m.wa_number,
             MAX(ct.name)                     AS contact_name,
             MAX(ct.metadata->>'real_phone')  AS real_phone,
             MAX(l.name)                      AS line_name,
             COUNT(*)::int                    AS total_mensajes
      FROM messages m
      LEFT JOIN lines l ON m.line_id = l.id
      LEFT JOIN contacts ct ON ct.wa_number = m.wa_number AND ct.line_id = m.line_id
      WHERE m.wa_number = $1 ${ownerFilter}
      GROUP BY m.wa_number
    `, params)

    if (!info.rows.length) return res.status(404).json({ success: false, error: 'Sin mensajes para ese número' })

    // TODOS los mensajes en orden cronológico → continuidad del chat
    const msgs = await query(`
      SELECT m.direction, m.type, m.content, m.media_url, m.status, m.timestamp,
             l.name AS line_name, m.campaign_id
      FROM messages m
      LEFT JOIN lines l ON m.line_id = l.id
      LEFT JOIN contacts ct ON ct.wa_number = m.wa_number AND ct.line_id = m.line_id
      WHERE m.wa_number = $1 ${ownerFilter}
      ORDER BY m.timestamp ASC
    `, params)

    res.json({
      success: true,
      data: { ...info.rows[0], messages: msgs.rows },
    })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Iniciar conversación: por número directo O por ID Bitrix ────
// Body: { phone?, bitrix_id?, line_id? }
//  - Si viene phone → se usa directo. Si viene bitrix_id → se consulta en Bitrix.
//  - line_id opcional: admin/supervisor eligen la línea; el asesor usa la suya.
async function startFromBitrix(req, res) {
  try {
    const bitrixId = String(req.body.bitrix_id || '').trim()
    const phoneIn  = String(req.body.phone || '').trim()
    const lineIdIn = req.body.line_id || null
    if (!bitrixId && !phoneIn) {
      return res.status(400).json({ success: false, error: 'Debes indicar un número o un ID de negociación' })
    }

    const empresa = empresaVisibleWabot(req.user)
    // SEMILLERO usa el portal Bitrix de NOVONET
    const empresaBx = empresa === 'SEMILLERO' ? 'NOVONET' : empresa

    // 1) Determinar el número: directo o desde Bitrix
    let waNumber = ''
    let contactName = null
    let bitrixCompany = null
    if (phoneIn && !bitrixId) {
      waNumber = normalizePhoneEC(phoneIn)
      if (!waNumber) return res.status(400).json({ success: false, error: 'Número de teléfono inválido' })
    } else {
      if (!BITRIX_WEBHOOKS[empresaBx]) {
        return res.status(400).json({ success: false, error: `Tu empresa (${empresa || '—'}) no tiene Bitrix configurado` })
      }
      // La negociación puede vivir en el portal de la otra empresa (p.ej. un
      // asesor VELSA abriendo un deal del portal NOVONET). Se prueba primero
      // la empresa del usuario y luego la otra antes de fallar.
      let info, lastErr
      for (const emp of [empresaBx, ...Object.keys(BITRIX_WEBHOOKS).filter(k => k !== empresaBx)]) {
        try { info = await getWabotBitrixLookup().phoneFromDeal(emp, bitrixId); bitrixCompany = emp; break }
        catch (e) { lastErr = e; console.warn(`[wa/bitrix/start] deal ${bitrixId} no encontrado en ${emp}: ${e.message}`) }
      }
      // Respaldo: muchos deals (p.ej. "Invitado - VELSA 1 …") llegan a Bitrix
      // sin Contacto con teléfono, pero el webhook ya guardó el número del
      // cliente en bitrix_webhook_leads. Se usa ese si Bitrix no lo trae.
      let phoneDb = ''
      if (!info?.phone) {
        try {
          const r = await query(
            `SELECT phone, empresa FROM bitrix_webhook_leads
              WHERE bitrix_id = $1 AND COALESCE(TRIM(phone), '') <> ''
              ORDER BY (empresa = $2) DESC NULLS LAST, id DESC LIMIT 1`,
            [String(bitrixId).trim(), bitrixCompany || empresaBx]
          )
          phoneDb = normalizePhoneEC(r.rows[0]?.phone)
          if (phoneDb && !bitrixCompany) bitrixCompany = r.rows[0].empresa || empresaBx
        } catch (e) {
          console.warn(`[wa/bitrix/start] respaldo bitrix_webhook_leads falló para ${bitrixId}: ${e.message}`)
        }
      }
      if (!info && !phoneDb) return res.status(502).json({ success: false, error: 'Bitrix: ' + lastErr.message })
      if (!info?.phone && !phoneDb) return res.status(404).json({ success: false, error: 'La negociación no tiene un teléfono válido en Bitrix' })
      waNumber = info?.phone || phoneDb
      contactName = info?.contactName || null
    }
    if (!isAdmin(req) && isAdminOnlyNumber(waNumber)) {
      return res.status(403).json({ success: false, error: 'Este número está reservado para administradores' })
    }

    // 2) Elegir línea de envío
    const bm = req.app.get('baileysManager')
    const canPickLine = isAdmin(req) || isSupervisor(req)   // asesor NO elige línea
    let candidates
    if (isAdmin(req)) {
      candidates = (await query(`SELECT id, name, bot_id, created_by FROM lines ORDER BY created_at ASC`)).rows
    } else if (isSupervisor(req)) {
      candidates = (await query(
        `SELECT id, name, bot_id, created_by FROM lines WHERE created_by IN (SELECT id FROM usuarios WHERE UPPER(empresa) = ANY($1::text[])) ORDER BY created_at ASC`,
        [empresasVisiblesWabot(req.user)]
      )).rows
    } else {
      candidates = (await query(
        `SELECT id, name, bot_id, created_by FROM lines WHERE created_by=$1 OR created_by IS NULL ORDER BY created_at ASC`,
        [req.user.id]
      )).rows
    }

    let chosen = null
    if (canPickLine && lineIdIn) {
      chosen = candidates.find(l => l.id === lineIdIn && bm && bm.getStatus(l.id) === 'connected') || null
      if (!chosen) return res.status(400).json({ success: false, error: 'La línea seleccionada no está conectada' })
    } else {
      chosen = candidates.find(l => bm && bm.getStatus(l.id) === 'connected') || null
    }
    if (!chosen) {
      return res.status(400).json({ success: false, error: 'No hay una línea de WhatsApp conectada. Ve a Líneas y conecta una.' })
    }

    const lineId = chosen.id

    if (bitrixId) {
      const lineOwner = await query('SELECT u.empresa AS line_empresa FROM lines l LEFT JOIN usuarios u ON u.id=l.created_by WHERE l.id=$1', [lineId])
      // Si el deal ya se encontró arriba, esa es la empresa válida.
      const company = bitrixCompany || companyOf(lineOwner.rows[0] || {}, req.user)
      if (!BITRIX_WEBHOOKS[company]) {
        return res.status(400).json({ success: false, error: 'El vínculo Bitrix de Inbox no está disponible para tu empresa' })
      }
      if (!bitrixCompany) {
        try { await getWabotBitrixLookup().getDeal(company, bitrixId) }
        catch (_) { return res.status(400).json({ success: false, error: `No se pudo validar la negociación en ${company}. Revisa el ID e intenta nuevamente.` }) }
      }
    }

    // Registrar la identidad real del número en WhatsApp (maneja LID) para
    // que una respuesta temprana del cliente caiga en ESTA conversación.
    try { await bm.resolveWaJid(lineId, waNumber) } catch (e) {}

    // 3) Crear/abrir conversación (reusa si ya existe una abierta)
    // Un mismo número de WhatsApp tiene UNA sola conversación viva por línea,
    // sin importar cuántas negociaciones de Bitrix tenga el cliente. Antes,
    // si ya había una conversación abierta ligada a OTRA negociación, se
    // creaba una segunda conversación en paralelo para la nueva negociación
    // -> quedaban dos conversaciones "abiertas" para el mismo número y los
    // mensajes NUEVOS de WhatsApp (que no traen ID de negociación) podían
    // terminar en la conversación equivocada. Por eso acá siempre se reusa
    // la conversación abierta más reciente y solo se actualiza su
    // bitrix_deal_id (abajo), en vez de bifurcar por negociación.
    const existing = await query(
      `SELECT * FROM conversations WHERE line_id=$1 AND wa_number=$2 AND status != 'closed'
       ORDER BY started_at DESC LIMIT 1`,
      [lineId, waNumber]
    )
    let conv
    if (existing.rows.length) {
      conv = existing.rows[0]
      if (bitrixId) await query(`UPDATE conversations SET bitrix_deal_id=$1 WHERE id=$2`, [bitrixId, conv.id])
      if (bitrixId && contactName) {
        await query(`UPDATE contacts SET name=$1 WHERE wa_number=$2 AND line_id=$3`, [contactName, waNumber, lineId])
      }
    } else {
      const contactRes = await query(
        `INSERT INTO contacts (wa_number, line_id, name)
         VALUES ($1,$2,$3)
         ON CONFLICT (wa_number, line_id) DO UPDATE SET name=CASE WHEN $4::boolean THEN EXCLUDED.name ELSE COALESCE(contacts.name, EXCLUDED.name) END, last_seen=NOW()
         RETURNING id`,
        [waNumber, lineId, contactName || null, Boolean(bitrixId && contactName)]
      )
      const ins = await query(
        `INSERT INTO conversations (line_id, contact_id, wa_number, bot_id, status, bitrix_deal_id)
         VALUES ($1,$2,$3,$4,'human_takeover',$5) RETURNING *`,
        [lineId, contactRes.rows[0].id, waNumber, chosen.bot_id || null, bitrixId || null]
      )
      conv = ins.rows[0]

      // Conversación NUEVA + ID de Bitrix: enviar la presentación del asesor
      // dueño de la línea (imagen primero, luego texto). No bloquea la
      // respuesta: corre en segundo plano y nunca puede fallar la creación.
      if (bitrixId) {
        maybeSendPresentation({ bm, lineId, waNumber, ownerId: chosen.created_by }).catch(() => {})
      }
    }

    const full = await query(`
      SELECT c.*, ct.name AS contact_name, l.name AS line_name
      FROM conversations c
      LEFT JOIN contacts ct ON c.contact_id = ct.id
      LEFT JOIN lines l ON c.line_id = l.id
      WHERE c.id = $1
    `, [conv.id])

    res.json({ success: true, data: { ...full.rows[0], phone: waNumber } })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── BITRIX: asociar / cambiar el ID de negociación de una conversación ──
async function setBitrixId(req, res) {
  try {
    const { id } = req.params
    const bitrixId = String(req.body.bitrix_id || '').trim()
    const owned = await findOwnedConversation(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })

    if (bitrixId) {
      const company = companyOf(owned, req.user)
      if (!BITRIX_WEBHOOKS[company]) {
        return res.status(400).json({ success: false, error: 'El vínculo Bitrix de Inbox no está disponible para tu empresa' })
      }
      // Busca el deal en la empresa de la línea y, si no está, en la otra.
      let found = false
      for (const emp of [company, ...Object.keys(BITRIX_WEBHOOKS).filter(k => k !== company)]) {
        try { await getWabotBitrixLookup().getDeal(emp, bitrixId); found = true; break }
        catch (e) { console.warn(`[wa/setBitrixId] deal ${bitrixId} no encontrado en ${emp}: ${e.message}`) }
      }
      if (!found) return res.status(400).json({ success: false, error: `No se encontró la negociación ${bitrixId} en Bitrix. Revisa el ID e intenta nuevamente.` })
    }

    await query(`UPDATE conversations SET bitrix_deal_id=$1 WHERE id=$2`, [bitrixId || null, id])
    res.json({ success: true, data: { id, bitrix_deal_id: bitrixId || null } })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Tomar control (pausa el bot 24h, NO cierra la conversación) ──
async function takeover(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedConversation(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })

    const reactivateAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    await query(
      `UPDATE contacts SET metadata = metadata || $1::jsonb
       WHERE wa_number=$2 AND line_id=$3`,
      [JSON.stringify({ human_agent: true, bot_reactivate_at: reactivateAt }), owned.wa_number, owned.line_id]
    )
    await query(`UPDATE conversations SET status='human_takeover' WHERE id=$1`, [id])
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Cerrar conversación ──────────────────────────────────────
async function close(req, res) {
  try {
    const owned = await findOwnedConversation(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })

    await query(
      `UPDATE conversations SET status='closed', closed_at=NOW(), current_node_id=NULL WHERE id=$1`,
      [req.params.id]
    )
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── Devolver al bot (cancelar takeover) ──────────────────────
async function returnToBot(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedConversation(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'No encontrada' })

    if (!['human', 'human_takeover'].includes(owned.status)) {
      return res.status(409).json({ success: false, error: 'La conversacion ya esta bajo control del bot' })
    }
    const bm = req.app.get('baileysManager')
    if (!bm) return res.status(503).json({ success: false, error: 'El servicio de WhatsApp no esta disponible' })

    // La empresa sale del propietario de la linea, nunca del usuario que pulsa
    // el boton. Asi un administrador puede operar VELSA/SEMILLERO sin mezclar
    // el prompt ni la configuracion de NOVONET.
    const ai = await returnToBotAi.generarRespuesta({
      conversationId: id,
      empresa: owned.line_empresa,
      bitrixId: owned.bitrix_deal_id,
    })
    await bm.sendText(owned.line_id, owned.wa_number, ai.texto)

    // Solo se devuelve el control despues de que WhatsApp confirma el envio.
    // Si Nexo o la linea fallan, el catch deja intacto el takeover humano.
    await query(
      `UPDATE contacts SET metadata = metadata - 'human_agent' - 'bot_reactivate_at'
       WHERE wa_number=$1 AND line_id=$2`,
      [owned.wa_number, owned.line_id]
    )
    await query(`UPDATE conversations SET status='active' WHERE id=$1`, [id])
    res.json({ success: true, data: { status: 'active', ai_message: ai.texto, empresa: ai.empresa } })
  } catch (err) {
    console.error('[conversations.returnToBot]', err)
    res.status(err.status || 502).json({ success: false, error: err.message || 'No se pudo devolver la conversacion al bot' })
  }
}

// ── Eliminar conversación (SOLO Administrador) ──────────────
async function remove(req, res) {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ success: false, error: 'Solo un administrador puede eliminar chats' })
    }
    const { id } = req.params
    // Los mensajes se borran en cascada (FK messages.conversation_id ON DELETE CASCADE)
    const r = await query(`DELETE FROM conversations WHERE id=$1 RETURNING id`, [id])
    if (!r.rows.length) return res.status(404).json({ success: false, error: 'Conversación no encontrada' })
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Llamar por Bitrix desde WABOT: encola la llamada del contacto para el asesor;
// el Automarcador abierto en Bitrix la toma y marca con phoneTo. Aditivo.
async function llamarBitrix(req, res) {
  try {
    const owned = await findOwnedConversation(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Conversacion no encontrada' })
    const automarcador = require('../services/automarcadorBitrix.service')
    const out = await automarcador.encolarLlamadaDirecta(
      req.user.id, req.user.empresa,
      { telefono: owned.wa_number, nombre: owned.contact_name, deal_id: owned.bitrix_deal_id },
      { query, transaction })
    res.json({ success: true, ...out })
  } catch (err) {
    console.warn('[wa/llamar-bitrix]', err.message)
    res.status(err.status || 500).json({ success: false, error: err.status ? err.message : 'Error interno' })
  }
}

module.exports = { getAll, getMessages, sendMessage, callConversation, createInternalNote, close, returnToBot, takeover, backupSearch, backupByNumber, startFromBitrix, setBitrixId, remove, llamarBitrix }
