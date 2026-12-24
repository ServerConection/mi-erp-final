const { query } = require('../config/db')
const { asegurarLocal } = require('./waMediaFallback')
const emailService = require('../services/email.service')
const webhookService = require('../services/webhook.service')

// ── Guardas de seguridad (2026-08-28) ────────────────────────────────────
// Un flujo de chatbot lo arma alguien arrastrando nodos en un editor visual;
// es facil (sin querer) dejar un ciclo — un nodo que termina apuntando de
// vuelta a uno anterior sin pasar por un nodo de espera. Sin freno, eso
// dispara mensajes al cliente sin parar (spam puro, la señal de bloqueo mas
// obvia que existe) y puede colgar el proceso. Dos guardas independientes:
//
//  1. Tope de nodos por turno: si UN mensaje entrante dispara mas de esta
//     cantidad de nodos seguidos, se corta — casi seguro es un ciclo.
//  2. Un turno a la vez por conversacion: si llegan varios mensajes muy
//     rapido del mismo contacto, el segundo no se procesa mientras el
//     primero sigue corriendo (evita respuestas cruzadas/duplicadas). El
//     mensaje igual queda guardado en el historial, solo no dispara el bot.
const MAX_NODOS_POR_TURNO = parseInt(process.env.WA_FLOW_MAX_NODOS_POR_TURNO || '25', 10)
const conversacionesEnProceso = new Set()

// ── "Si no responde en X segundos" (2026-12-22) ───────────────────────────
// Los nodos waitResponseNode y pollNode pueden tener data.timeoutSeconds y una
// conexión con sourceHandle 'timeout'. El vencimiento se guarda en
// conversations.context_data (_timeoutAt), así sobrevive a reinicios, y lo
// revisa wa_timeout.service.js.
// Tope de vencimientos seguidos sin que el cliente escriba: evita que un flujo
// que vuelve a la misma pregunta mande recordatorios sin fin (riesgo de bloqueo).
const MAX_TIMEOUTS_SEGUIDOS = parseInt(process.env.WA_FLOW_MAX_TIMEOUTS_SEGUIDOS || '3', 10)
const TIMEOUT_HANDLE = 'timeout'
const MAX_TIMEOUT_SEGUNDOS = 7 * 24 * 60 * 60

// ── Esperas largas del bloque "Esperar (delay)" (2026-12-24) ─────────────
// Un delay corto (separar mensajes) se hace en memoria como siempre. Uno largo
// (ej. 7 días para dejar que otro bot, como BuilderBot, atienda al cliente en
// el mismo número) ya NO duerme en memoria: se guarda en context_data
// (_pausadoHasta) y, mientras dure, el bot no responde a ese contacto. Así la
// pausa sobrevive a reinicios/deploys y no ocupa memoria. Al vencer, el próximo
// mensaje sigue por la salida del delay y, si el flujo terminó, arranca de nuevo.
const MAX_ESPERA_EN_MEMORIA = parseInt(process.env.WA_FLOW_MAX_DELAY_MEMORIA || '30', 10)

class FlowEngine {
  constructor(baileysManager, io) {
    this.baileysManager = baileysManager
    this.io = io
  }

  async process({ lineId, sock, waNumber, text, conv, botId, isPollVote = false }) {
    if (conversacionesEnProceso.has(conv.id)) {
      console.log(
        `[FlowEngine] Ya hay un turno en curso para la conversación ${conv.id} — ` +
        `se ignora este mensaje para no cruzar respuestas (igual queda guardado en el historial).`
      )
      return
    }
    conversacionesEnProceso.add(conv.id)
    const turno = { nodos: 0 }
    try {
      const botRes = await query('SELECT flow_json FROM bots WHERE id=$1 AND is_active=true', [botId])
      if (!botRes.rows.length) return
      const flow = botRes.rows[0].flow_json
      if (!flow?.nodes?.length) return

      const convRes = await query('SELECT * FROM conversations WHERE id=$1', [conv.id])
      const freshConv = convRes.rows[0]
      if (!freshConv) return

      const context = freshConv.context_data || {}

      // ── Pausa larga (delay guardado en la base) ──────────────────
      if (context._pausadoHasta) {
        const hasta = Date.parse(context._pausadoHasta)
        if (Number.isFinite(hasta) && Date.now() < hasta) {
          console.log(
            `[FlowEngine] Conversación ${freshConv.id} en pausa hasta ${context._pausadoHasta} — ` +
            `el bot no responde (el mensaje igual queda en el historial).`
          )
          return
        }
        // Venció: seguir por la salida del delay con este mensaje.
        const pausaNodo = flow.nodes.find(n => n.id === context._pausaNodo)
        delete context._pausadoHasta
        delete context._pausaNodo
        context._lastInput = text
        context._waNumber = waNumber
        context._lineId = lineId
        context._convId = freshConv.id
        this._limpiarTimeout(context)
        delete context._timeoutsSeguidos
        await query('UPDATE conversations SET context_data=$1 WHERE id=$2', [JSON.stringify(context), freshConv.id])
        console.log(`[FlowEngine] Conversación ${freshConv.id}: terminó la pausa, el bot vuelve a responder.`)
        const nodosAntes = turno.nodos
        if (pausaNodo) {
          await this._next(pausaNodo, flow, { lineId, sock, waNumber, conv: freshConv, context, botId, turno })
        }
        // Solo se reinicia si después de la pausa no se envió nada (a lo sumo un "Fin del flujo").
        if (turno.nodos - nodosAntes <= 1) {
          await this._reiniciarSiTermino({ freshConv, flow, lineId, sock, waNumber, text, botId, turno, pausaNodo })
        }
        return
      }

      context._lastInput = text
      context._waNumber = waNumber
      context._lineId = lineId
      context._convId = freshConv.id

      // El cliente escribió: se cancela el vencimiento pendiente.
      this._limpiarTimeout(context)
      delete context._timeoutsSeguidos

      // ── Caso 1: Esperando respuesta del cliente (nodo waitResponse) ──
      if (freshConv.current_node_id && context._waitingResponse) {
        const waitingNodeId = context._waitingResponse
        const varName = context._waitingResponseVar

        // Guardar la respuesta del cliente en la variable configurada
        if (varName && text) {
          context[varName] = text
          console.log(`[FlowEngine] Guardando respuesta "${text}" en variable {{${varName}}}`)

          // Persistir en metadata del contacto
          try {
            await query(
              `UPDATE contacts SET metadata = metadata || $1::jsonb, last_seen=NOW()
               WHERE wa_number=$2 AND line_id=$3`,
              [JSON.stringify({ [varName]: text }), waNumber.replace('@s.whatsapp.net','').replace('@lid','').replace(/\D/g,''), lineId]
            )
          } catch (e) {}
        }

        // Limpiar estado de espera
        delete context._waitingResponse
        delete context._waitingResponseVar

        await query(
          'UPDATE conversations SET context_data=$1 WHERE id=$2',
          [JSON.stringify(context), freshConv.id]
        )

        // Continuar al siguiente nodo desde el waitResponseNode
        const waitNode = flow.nodes.find(n => n.id === waitingNodeId)
        if (waitNode) {
          await this._next(waitNode, flow, { lineId, sock, waNumber, conv: freshConv, context, botId, turno })
          return
        }
      }

      // ── Caso 2: Esperando voto de poll ────────────────────────────
      if (freshConv.current_node_id && context._waitingPollNode) {
        const waitingNode = flow.nodes.find(n => n.id === context._waitingPollNode)
        if (waitingNode) {
          // Buscar la opción seleccionada y su destino directo
          const rawOptions = waitingNode.data?.options || []
          const selectedOption = this._findPollOption(rawOptions, text)

          // Una respuesta desconocida no debe sacar al contacto del menu.
          if (!selectedOption) {
            const numbers = rawOptions.map((_, index) => index + 1).join(', ')
            try {
              await this.baileysManager.sendText(
                lineId,
                waNumber,
                `No reconocí esa opción. Responde con el número de tu elección (${numbers}) o con el texto de la opción.`
              )
            } catch (e) {
              console.error('[FlowEngine] Error recordando las opciones del menu:', e.message)
            }
            // Sigue en el menú: el tiempo vuelve a contar desde este recordatorio.
            await this._guardarEspera(waitingNode, flow, { conv: freshConv, context, botId })
            return
          }

          delete context._waitingPollNode
          delete context._pollOptions
          context._lastInput = text

          await query(
            'UPDATE conversations SET context_data=$1 WHERE id=$2',
            [JSON.stringify(context), freshConv.id]
          )

          // Si la opción tiene destino directo, ir a ese nodo
          if (selectedOption && typeof selectedOption === 'object' && selectedOption.nextNodeId) {
            const targetNode = flow.nodes.find(n => n.id === selectedOption.nextNodeId)
            if (targetNode) {
              await this._executeNode(targetNode, flow, { lineId, sock, waNumber, conv: freshConv, context, botId, turno })
              return
            }
          }

          // Si no tiene destino directo, ir al siguiente por edge
          await this._next(waitingNode, flow, { lineId, sock, waNumber, conv: freshConv, context, botId, turno })
          return
        }
      }

      // ── Caso 3: Flujo normal ──────────────────────────────────────
      let currentNode = null
      if (!freshConv.current_node_id) {
        currentNode = flow.nodes.find(n => n.type === 'startNode')
      } else {
        currentNode = flow.nodes.find(n => n.id === freshConv.current_node_id)
        if (!currentNode) currentNode = flow.nodes.find(n => n.type === 'startNode')
      }

      if (!currentNode) return
      await this._executeNode(currentNode, flow, { lineId, sock, waNumber, conv: freshConv, context, botId, turno })
    } catch (err) {
      console.error('[FlowEngine] Error:', err.message)
      console.error(err.stack)
    } finally {
      conversacionesEnProceso.delete(conv.id)
    }
  }

  // ── Venció el tiempo sin respuesta: seguir por la salida 'timeout' ─────
  // Lo llama wa_timeout.service.js. Devuelve true si el flujo avanzó.
  async processTimeout({ convId, timeoutAt }) {
    if (conversacionesEnProceso.has(convId)) return false // se reintenta en la próxima revisión
    conversacionesEnProceso.add(convId)
    try {
      // Tomar el vencimiento de forma atómica: solo si sigue siendo el mismo y
      // el chat sigue en manos del bot (no lo tomó un asesor ni se cerró).
      const res = await query(
        `UPDATE conversations
            SET context_data = context_data - '_timeoutAt' - '_timeoutDesde'
          WHERE id=$1 AND status='active' AND context_data->>'_timeoutAt' = $2
          RETURNING *`,
        [convId, timeoutAt]
      )
      const conv = res.rows[0]
      if (!conv) return false

      const context = conv.context_data || {}
      const nodeId = context._waitingResponse || context._waitingPollNode
      if (!nodeId || conv.current_node_id !== nodeId) return false

      const botId = context._botEsperaId
      if (!botId || !(await this._botSigueVigente(conv, botId))) return false

      const botRes = await query('SELECT flow_json FROM bots WHERE id=$1 AND is_active=true', [botId])
      const flow = botRes.rows[0]?.flow_json
      const destino = this._destinoTimeout(nodeId, flow)
      if (!destino) return false // quitaron la conexión: se sigue esperando al cliente

      delete context._waitingResponse
      delete context._waitingResponseVar
      delete context._waitingPollNode
      delete context._pollOptions
      context._lastInput = ''
      context._timeoutsSeguidos = (context._timeoutsSeguidos || 0) + 1

      console.log(`[FlowEngine] ⏰ Sin respuesta en la conversación ${convId} → nodo ${destino.id}`)
      await this._executeNode(destino, flow, {
        lineId: conv.line_id, sock: null, waNumber: context._waNumber || conv.wa_number,
        conv, context, botId, turno: { nodos: 0 },
      })
      return true
    } finally {
      conversacionesEnProceso.delete(convId)
    }
  }

  // El bot que preguntó debe seguir asignado a la línea o a una campaña abierta.
  async _botSigueVigente(conv, botId) {
    const r = await query('SELECT bot_id FROM lines WHERE id=$1', [conv.line_id])
    if (r.rows[0]?.bot_id === botId) return true
    if (!this.baileysManager._botDeCampania) return false
    return (await this.baileysManager._botDeCampania(conv.line_id, [conv.wa_number])) === botId
  }

  _destinoTimeout(nodeId, flow) {
    const edge = flow?.edges?.find(e => e.source === nodeId && e.sourceHandle === TIMEOUT_HANDLE)
    return edge ? flow.nodes.find(n => n.id === edge.target) || null : null
  }

  _limpiarTimeout(context) {
    delete context._timeoutAt
    delete context._timeoutDesde
    delete context._botEsperaId
  }

  // Guarda que el flujo espera al cliente y, si el nodo lo tiene configurado,
  // desde cuándo y hasta cuándo. Las horas las pone la base (NOW()) para poder
  // compararlas con las de los mensajes.
  async _guardarEspera(node, flow, { conv, context, botId }) {
    this._limpiarTimeout(context)
    const segundos = Math.min(Number(node.data?.timeoutSeconds) || 0, MAX_TIMEOUT_SEGUNDOS)
    const conTimeout = segundos > 0 && this._destinoTimeout(node.id, flow)

    if (conTimeout && (context._timeoutsSeguidos || 0) >= MAX_TIMEOUTS_SEGUIDOS) {
      console.warn(`[FlowEngine] Conversación ${conv.id}: ${MAX_TIMEOUTS_SEGUIDOS} vencimientos seguidos sin respuesta — no se programa otro.`)
    } else if (conTimeout) {
      context._botEsperaId = botId
      await query(
        `UPDATE conversations
            SET current_node_id=$1,
                context_data=$2::jsonb || jsonb_build_object(
                  '_timeoutDesde', NOW(),
                  '_timeoutAt', NOW() + ($4::float8 * INTERVAL '1 second'))
          WHERE id=$3`,
        [node.id, JSON.stringify(context), conv.id, segundos]
      )
      // Avisar al servicio para que revise justo al vencer (si no, lo toma la revisión periódica).
      this.baileysManager.alProgramarTimeout?.(segundos)
      return
    }
    await query(
      'UPDATE conversations SET current_node_id=$1, context_data=$2 WHERE id=$3',
      [node.id, JSON.stringify(context), conv.id]
    )
  }

  async _executeNode(node, flow, ctx) {
    const { lineId, sock, waNumber, conv, context, botId, turno } = ctx
    if (!node) return

    if (turno) {
      turno.nodos++
      if (turno.nodos > MAX_NODOS_POR_TURNO) {
        console.error(
          `[FlowEngine] 🛑 Se alcanzó el límite de ${MAX_NODOS_POR_TURNO} nodos en un solo turno ` +
          `(conversación ${conv?.id}, línea ${lineId}). Probable ciclo en el flujo — se detiene aquí ` +
          `para no floodear al cliente. Revisa el flujo del bot buscando un nodo que vuelva a otro ya ` +
          `visitado sin pasar por un nodo de "esperar respuesta".`
        )
        return
      }
    }

    console.log(`[FlowEngine] Ejecutando nodo: ${node.type} (${node.id})`)

    await query(
      'UPDATE conversations SET current_node_id=$1, context_data=$2 WHERE id=$3',
      [node.id, JSON.stringify(context), conv.id]
    )

    try {
      await query(
        `INSERT INTO messages (conversation_id, line_id, wa_number, direction, type, node_id, node_type, timestamp)
         VALUES ($1,$2,$3,'out','system',$4,$5,NOW())`,
        [conv.id, lineId, waNumber, node.id, node.type]
      )
    } catch (e) {}

    switch (node.type) {

      case 'startNode':
        await this._next(node, flow, ctx)
        break

      case 'messageNode': {
        const msgText = this._interpolate(node.data?.text || '', context)
        console.log(`[FlowEngine] Enviando mensaje a ${waNumber}: "${msgText}"`)
        try {
          await this.baileysManager.sendText(lineId, waNumber, msgText)
          console.log(`[FlowEngine] Mensaje enviado OK`)
        } catch (e) {
          console.error(`[FlowEngine] Error enviando mensaje:`, e.message)
        }
        await this._sleep(500)
        await this._next(node, flow, ctx)
        break
      }

      // ── Nodo Esperar Respuesta ──────────────────────────────────
      case 'waitResponseNode': {
        const question = this._interpolate(node.data?.question || '', context)
        const varName = node.data?.variable || 'respuesta'

        // Enviar la pregunta al cliente
        if (question) {
          console.log(`[FlowEngine] Enviando pregunta: "${question}"`)
          try {
            await this.baileysManager.sendText(lineId, waNumber, question)
          } catch (e) {
            console.error(`[FlowEngine] Error enviando pregunta:`, e.message)
          }
          await this._sleep(300)
        }

        // Guardar estado de espera
        context._waitingResponse = node.id
        context._waitingResponseVar = varName
        await this._guardarEspera(node, flow, ctx)
        console.log(`[FlowEngine] Esperando respuesta del cliente → guardará en {{${varName}}}`)
        break
      }

      // ── Nodo Poll con rutas por opción ─────────────────────────
      case 'pollNode': {
        const title = this._interpolate(node.data?.title || 'Selecciona una opción', context)

        // Soportar opciones como strings simples O como objetos {label, nextNodeId}
        const rawOptions = node.data?.options || []
        const options = rawOptions
          .map(o => (typeof o === 'object' && o !== null) ? (o.label || '') : (o || ''))
          .filter(o => typeof o === 'string' && o.trim() !== '')

        if (options.length === 0) {
          console.warn('[FlowEngine] pollNode sin opciones, saltando...')
          await this._next(node, flow, ctx)
          break
        }

        console.log(`[FlowEngine] Enviando imagen+poll a ${waNumber}: "${title}" (${options.length} opciones)`)

        // 1. Enviar imagen visual del menú (opcional: solo si el servicio existe)
        try {
          let generateMenuImage = null
          try { ({ generateMenuImage } = require('../services/imageMenu.service')) } catch (_) {
            // imageMenu.service no instalado → se envía solo el menú de texto
          }
          if (generateMenuImage) {
            const imgBuffer = await generateMenuImage(title, options)
            await this.baileysManager.sendMedia(lineId, waNumber, {
              type: 'image',
              buffer: imgBuffer,
              mimetype: 'image/png',
              filename: 'menu.png',
              caption: '',
            })
            console.log(`[FlowEngine] Imagen de menú enviada OK`)
          }
        } catch (e) {
          console.error(`[FlowEngine] Error enviando imagen de menú:`, e.message)
        }


        await this._sleep(800)

        // 2. Enviar lista interactiva (botón "Ver opciones") con fallback a poll
        try {
          await this.baileysManager.sendList(lineId, waNumber, {
            title,
            description: title,
            buttonText: 'Ver opciones',
            options: rawOptions,
          })
          console.log(`[FlowEngine] Lista interactiva enviada OK`)
        } catch (listErr) {
          console.warn(`[FlowEngine] Lista no soportada, usando poll:`, listErr.message)
          try {
            await this.baileysManager.sendPoll(lineId, waNumber, title, options)
            console.log(`[FlowEngine] Poll enviado OK (fallback)`)
          } catch (e) {
            console.error(`[FlowEngine] Error enviando poll:`, e.message)
          }
        }


        // Guardar estado de espera del poll
        context._waitingPollNode = node.id
        context._pollOptions = options
        await this._guardarEspera(node, flow, ctx)
        break
      }

      case 'conditionNode': {
        const input = (context._lastInput || '').toLowerCase().trim()
        const conditions = node.data?.conditions || []
        let matched = false
        for (const cond of conditions) {
          if (this._evalCondition(input, cond)) {
            const nextNode = flow.nodes.find(n => n.id === cond.nextNodeId)
            if (nextNode) {
              await this._executeNode(nextNode, flow, ctx)
              matched = true
              break
            }
          }
        }
        if (!matched) await this._next(node, flow, ctx)
        break
      }

      case 'waitNode': {
        const seconds = parseInt(node.data?.seconds || 1)
        if (seconds > MAX_ESPERA_EN_MEMORIA) {
          // Espera larga: se guarda en la base en vez de dormir en memoria.
          const segundos = Math.min(seconds, MAX_TIMEOUT_SEGUNDOS)
          context._pausadoHasta = new Date(Date.now() + segundos * 1000).toISOString()
          context._pausaNodo = node.id
          this._limpiarTimeout(context)
          await query(
            'UPDATE conversations SET current_node_id=$1, context_data=$2 WHERE id=$3',
            [node.id, JSON.stringify(context), conv.id]
          )
          console.log(`[FlowEngine] Conversación ${conv.id}: bot en pausa ${segundos}s (hasta ${context._pausadoHasta}).`)
          break
        }
        await this._sleep(seconds * 1000)
        await this._next(node, flow, ctx)
        break
      }

      case 'mediaNode': {
        const fs = require('fs')
        const filePath = node.data?.filePath
        if (filePath) await asegurarLocal(filePath)
        if (filePath && fs.existsSync(filePath)) {
          const buffer = fs.readFileSync(filePath)
          try {
            await this.baileysManager.sendMedia(lineId, waNumber, {
              type: node.data?.mediaType || 'document',
              buffer,
              mimetype: node.data?.mimetype || 'application/octet-stream',
              filename: node.data?.filename || 'archivo',
              caption: this._interpolate(node.data?.caption || '', context),
            })
          } catch (e) {
            console.error(`[FlowEngine] Error enviando media:`, e.message)
          }
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'emailNode': {
        try {
          await emailService.send({
            to: this._interpolate(node.data?.to || '', context),
            subject: this._interpolate(node.data?.subject || '', context),
            body: this._interpolate(node.data?.body || '', context),
          })
        } catch (e) {
          console.error(`[FlowEngine] Error enviando email:`, e.message)
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'webhookNode': {
        try {
          const payload = this._interpolateObj(node.data?.payload || {}, context)
          const result = await webhookService.call({
            url: node.data?.url,
            method: node.data?.method || 'POST',
            headers: node.data?.headers || {},
            payload,
          })
          // Guardar respuesta del webhook en contexto
          if (result) context._webhookResponse = JSON.stringify(result)
        } catch (e) {
          console.error(`[FlowEngine] Error en webhook:`, e.message)
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'notifyWaNode': {
        const targetNumber = node.data?.targetNumber
        const message = this._interpolate(node.data?.message || '', context)
        if (targetNumber) {
          try {
            await this.baileysManager.sendText(lineId, targetNumber, message)
          } catch (e) {
            console.error(`[FlowEngine] Error en notifyWaNode:`, e.message)
          }
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'saveDataNode': {
        const key = node.data?.key
        const value = this._interpolate(node.data?.value || '', context)
        if (key) {
          context[key] = value
          try {
            await query(
              `UPDATE contacts SET metadata = metadata || $1::jsonb, last_seen=NOW()
               WHERE wa_number=$2 AND line_id=$3`,
              [JSON.stringify({ [key]: value }), waNumber.replace('@s.whatsapp.net','').replace('@lid','').replace(/\D/g,''), lineId]
            )
          } catch (e) {
            console.error(`[FlowEngine] Error en saveDataNode:`, e.message)
          }
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'tagNode': {
        const tag = node.data?.tag
        if (tag) {
          try {
            await query(
              `UPDATE contacts SET tags = array_append(tags, $1)
               WHERE wa_number=$2 AND line_id=$3 AND NOT ($1 = ANY(tags))`,
              [tag, waNumber.replace('@s.whatsapp.net','').replace('@lid','').replace(/\D/g,''), lineId]
            )
          } catch (e) {
            console.error(`[FlowEngine] Error en tagNode:`, e.message)
          }
        }
        await this._next(node, flow, ctx)
        break
      }

      case 'endNode': {
        try {
          await query(
            `UPDATE conversations SET status='closed', closed_at=NOW(), current_node_id=NULL WHERE id=$1`,
            [conv.id]
          )
          if (node.data?.farewellText) {
            await this.baileysManager.sendText(
              lineId, waNumber,
              this._interpolate(node.data.farewellText, context)
            )
          }
        } catch (e) {
          console.error(`[FlowEngine] Error en endNode:`, e.message)
        }
        break
      }

      default:
        console.warn(`[FlowEngine] Tipo de nodo desconocido: ${node.type}`)
        await this._next(node, flow, ctx)
    }
  }

  // Tras una pausa vencida: si el flujo ya no espera nada (llegó a "Fin del
  // flujo" o el delay no tenía salida), el mismo mensaje arranca el flujo desde
  // Inicio para que el cliente reciba respuesta.
  async _reiniciarSiTermino({ freshConv, flow, lineId, sock, waNumber, text, botId, turno, pausaNodo }) {
    const r = await query('SELECT * FROM conversations WHERE id=$1', [freshConv.id])
    const actual = r.rows[0]
    if (!actual) return
    const ctx = actual.context_data || {}
    const esperando = ctx._waitingResponse || ctx._waitingPollNode || ctx._pausadoHasta
    const termino = actual.status === 'closed' || !actual.current_node_id ||
      (pausaNodo && actual.current_node_id === pausaNodo.id && !esperando)
    if (!termino || esperando) return
    const start = flow.nodes.find(n => n.type === 'startNode')
    if (!start) return
    const nuevo = { _lastInput: text, _waNumber: waNumber, _lineId: lineId, _convId: actual.id }
    await query(
      `UPDATE conversations SET status='active', closed_at=NULL, current_node_id=NULL, context_data=$1 WHERE id=$2`,
      [JSON.stringify(nuevo), actual.id]
    )
    await this._executeNode(start, flow, {
      lineId, sock, waNumber, conv: { ...actual, status: 'active', current_node_id: null }, context: nuevo, botId, turno,
    })
  }

  async _next(node, flow, ctx) {
    const edge = flow.edges?.find(e => e.source === node.id && e.sourceHandle !== TIMEOUT_HANDLE)
    if (!edge) return
    const nextNode = flow.nodes.find(n => n.id === edge.target)
    if (nextNode) await this._executeNode(nextNode, flow, ctx)
  }

  _sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

  _interpolate(text, context) {
    if (!text) return ''
    return text.replace(/\{\{(\w+)\}\}/g, (_, key) => context[key] ?? `{{${key}}}`)
  }

  _interpolateObj(obj, context) {
    try {
      return JSON.parse(this._interpolate(JSON.stringify(obj), context))
    } catch (e) {
      return obj
    }
  }

  _normalizePollAnswer(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ')
  }

  _findPollOption(options, answer) {
    const normalizedAnswer = this._normalizePollAnswer(answer)
    if (!normalizedAnswer) return null

    return options.find((option, index) => {
      const optionObject = typeof option === 'object' && option !== null
        ? option
        : { label: option }
      const aliases = Array.isArray(optionObject.aliases)
        ? optionObject.aliases
        : String(optionObject.aliases || '').split(',')
      const acceptedAnswers = [
        String(index + 1),
        `opcion ${index + 1}`,
        optionObject.label,
        ...aliases,
      ]

      return acceptedAnswers.some(value => this._normalizePollAnswer(value) === normalizedAnswer)
    }) || null
  }

  _evalCondition(input, cond) {
    const val = input.toLowerCase().trim()
    const comp = (cond.value || '').toLowerCase().trim()
    switch (cond.operator) {
      case 'equals':   return val === comp
      case 'contains': return val.includes(comp)
      case 'starts':   return val.startsWith(comp)
      case 'regex':    try { return new RegExp(comp, 'i').test(val) } catch { return false }
      case 'any':      return true
      default:         return val === comp
    }
  }
}

module.exports = FlowEngine
