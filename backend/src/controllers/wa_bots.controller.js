const { query } = require('../config/db')
const { esMandoWabot, empresasLineasWabot } = require('../shared/waAccesoEmpresa')

const isAdmin = (req) => req.user?.perfil === 'ADMINISTRADOR'

// Verifica que el bot exista y pertenezca al usuario (o que sea admin).
async function findOwnedBot(req, id) {
  const result = await query('SELECT * FROM bots WHERE id=$1', [id])
  if (!result.rows.length) return null
  const bot = result.rows[0]
  if (!isAdmin(req) && bot.created_by !== null && bot.created_by !== req.user.id) return null
  return bot
}

async function getAll(req, res) {
  try {
    const params = []
    let where = ''
    if (!isAdmin(req)) {
      params.push(req.user.id)
      where = `WHERE (created_by = $${params.length} OR created_by IS NULL)`
    }
    const result = await query(`
      SELECT b.*, u.usuario AS owner_username
      FROM bots b
      LEFT JOIN usuarios u ON b.created_by = u.id
      ${where}
      ORDER BY b.created_at DESC
    `, params)
    res.json({ success: true, data: result.rows })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function getOne(req, res) {
  try {
    const bot = await findOwnedBot(req, req.params.id)
    if (!bot) return res.status(404).json({ success: false, error: 'Bot no encontrado' })
    res.json({ success: true, data: bot })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function create(req, res) {
  try {
    const { name, description, flow_json } = req.body
    if (!name) return res.status(400).json({ success: false, error: 'Nombre requerido' })
    const result = await query(
      `INSERT INTO bots (name, description, flow_json, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
      [name, description || '', JSON.stringify(flow_json || { nodes: [], edges: [] }), req.user.id]
    )
    res.status(201).json({ success: true, data: result.rows[0] })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function update(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedBot(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Bot no encontrado' })

    const { name, description, flow_json, is_active } = req.body
    const result = await query(
      `UPDATE bots SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        flow_json = COALESCE($3, flow_json),
        is_active = COALESCE($4, is_active),
        updated_at = NOW()
       WHERE id=$5 RETURNING *`,
      [name, description, flow_json ? JSON.stringify(flow_json) : null, is_active, id]
    )
    res.json({ success: true, data: result.rows[0] })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function remove(req, res) {
  try {
    const owned = await findOwnedBot(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Bot no encontrado' })

    await query('DELETE FROM bots WHERE id=$1', [req.params.id])
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Desconecta de WhatsApp todas las líneas visibles que usan este chatbot.
// La asignación al bot se conserva para que puedan volver a conectarse luego.
async function disconnectLines(req, res) {
  try {
    const bot = await findOwnedBot(req, req.params.id)
    if (!bot) return res.status(404).json({ success: false, error: 'Bot no encontrado' })

    const params = [req.params.id]
    const conditions = ['l.bot_id = $1', 'l.deleted_at IS NULL']
    if (esMandoWabot(req.user) && !isAdmin(req)) {
      params.push(empresasLineasWabot(req.user))
      conditions.push(`l.created_by IN (
        SELECT id FROM usuarios WHERE UPPER(empresa) = ANY($${params.length}::text[])
      )`)
    } else if (!isAdmin(req)) {
      params.push(req.user.id)
      conditions.push(`(l.created_by = $${params.length} OR l.created_by IS NULL)`)
    }

    const result = await query(
      `SELECT l.id, l.name FROM lines l WHERE ${conditions.join(' AND ')} ORDER BY l.created_at ASC`,
      params
    )
    const bm = req.app.get('baileysManager')
    if (!bm || typeof bm.disconnect !== 'function') {
      return res.status(503).json({ success: false, error: 'WhatsApp no inicializado' })
    }

    const outcomes = await Promise.allSettled(result.rows.map(line => bm.disconnect(line.id)))
    const failed = outcomes
      .map((outcome, index) => outcome.status === 'rejected' ? result.rows[index] : null)
      .filter(Boolean)

    if (failed.length) {
      return res.status(500).json({
        success: false,
        error: `No se pudieron desconectar ${failed.length} de ${result.rows.length} líneas`,
        data: { total: result.rows.length, disconnected: result.rows.length - failed.length, failed },
      })
    }

    res.json({
      success: true,
      message: `${result.rows.length} línea${result.rows.length === 1 ? '' : 's'} desconectada${result.rows.length === 1 ? '' : 's'}`,
      data: { total: result.rows.length, disconnected: result.rows.length },
    })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function toggleActive(req, res) {
  try {
    const owned = await findOwnedBot(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Bot no encontrado' })

    const result = await query(
      'UPDATE bots SET is_active = NOT is_active, updated_at=NOW() WHERE id=$1 RETURNING *',
      [req.params.id]
    )
    res.json({ success: true, data: result.rows[0] })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

async function resetConversations(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedBot(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Bot no encontrado' })

    await query(
      `UPDATE conversations SET current_node_id = NULL, context_data = '{}'
       WHERE bot_id = $1 AND status = 'active'`,
      [id]
    )
    res.json({ success: true, message: 'Conversaciones activas reseteadas' })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

module.exports = { getAll, getOne, create, update, remove, disconnectLines, toggleActive, resetConversations }
