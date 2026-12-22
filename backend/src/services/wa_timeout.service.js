const { query } = require('../config/db')
const FlowEngine = require('./FlowEngine')

/**
 * Chatbot WABOT: "si no responde en X segundos, ir a otro nodo".
 *
 * El vencimiento lo guarda FlowEngine en conversations.context_data
 * (_timeoutAt). Aquí solo se buscan los vencidos y se pide al motor que siga
 * por la salida 'timeout' del nodo. Cada espera programa una revisión justo al
 * vencer; la revisión periódica cubre reinicios y líneas caídas. Solo se miran líneas conectadas en ESTE
 * proceso: si la línea está caída, el vencimiento espera a que vuelva.
 */
const REVISAR_CADA_MS = parseInt(process.env.WA_TIMEOUT_CHECK_MS || '15000', 10)

class TimeoutService {
  constructor(baileysManager, io) {
    this.baileysManager = baileysManager
    this.engine = new FlowEngine(baileysManager, io)
    this.interval = null
    this.revisando = false
  }

  start() {
    this.interval = setInterval(() => this.checkTimeouts(), REVISAR_CADA_MS)
    this.interval.unref?.()
    this.baileysManager.alProgramarTimeout = (segundos) => this.programar(segundos)
    console.log(`[TimeoutService] Iniciado — revisando cada ${REVISAR_CADA_MS / 1000}s`)
  }

  programar(segundos) {
    if (segundos > 3600) return // esperas largas: basta la revisión periódica
    setTimeout(() => this.checkTimeouts(), segundos * 1000 + 250).unref?.()
  }

  stop() {
    this.baileysManager.alProgramarTimeout = null
    if (this.interval) clearInterval(this.interval)
    this.interval = null
  }

  async checkTimeouts() {
    if (this.revisando) { this.repetir = true; return }
    this.revisando = true
    try {
      const lineas = Object.entries(this.baileysManager.getAllStatuses())
        .filter(([, s]) => s.status === 'connected')
        .map(([id]) => id)
      if (!lineas.length) return

      // "intervino": hay un mensaje posterior a la pregunta que el motor no
      // procesó (otro bot atendió, o un asesor escribió desde el inbox/celular).
      // Los 10 s en salientes evitan contar el eco del propio menú del bot.
      const { rows } = await query(
        `SELECT c.id, c.context_data->>'_timeoutAt' AS timeout_at,
                EXISTS (
                  SELECT 1 FROM messages m
                   WHERE m.conversation_id = c.id
                     AND m.type <> 'system'
                     AND m.timestamp > (c.context_data->>'_timeoutDesde')::timestamptz
                         + CASE WHEN m.direction = 'out' THEN INTERVAL '10 seconds' ELSE INTERVAL '0' END
                ) AS intervino
           FROM conversations c
          WHERE c.status = 'active'
            AND c.line_id = ANY($1::uuid[])
            AND (c.context_data->>'_timeoutAt')::timestamptz <= NOW()
          LIMIT 50`,
        [lineas]
      )

      for (const conv of rows) {
        try {
          if (conv.intervino) {
            await query(
              `UPDATE conversations SET context_data = context_data - '_timeoutAt' - '_timeoutDesde'
                WHERE id=$1 AND context_data->>'_timeoutAt' = $2`,
              [conv.id, conv.timeout_at]
            )
          } else {
            await this.engine.processTimeout({ convId: conv.id, timeoutAt: conv.timeout_at })
          }
        } catch (e) {
          console.error(`[TimeoutService] Error en la conversación ${conv.id}:`, e.message)
        }
      }
    } catch (err) {
      console.error('[TimeoutService] Error:', err.message)
    } finally {
      this.revisando = false
    }
    // Venció otra espera mientras se revisaba: mirar de nuevo.
    if (this.repetir) {
      this.repetir = false
      await this.checkTimeouts()
    }
  }
}

module.exports = TimeoutService
