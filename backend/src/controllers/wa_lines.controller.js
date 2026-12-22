const { query } = require('../config/db')
const { esMandoWabot, empresaVisibleWabot, empresasVisiblesWabot, empresasLineasWabot } = require('../shared/waAccesoEmpresa')

// Helpers de perfil
// Perfiles "gerenciales" ven todas las líneas/chats de SU empresa (no de otras).
// Solo ADMINISTRADOR ve todo, sin restricción de empresa.
const isAdmin = (req) => (req.user?.perfil || '').toUpperCase() === 'ADMINISTRADOR'
const isSupervisor = (req) => esMandoWabot(req.user)

// SEGURIDAD: proxy_config guarda usuario y contraseña del proveedor de proxies.
// La API nunca debe devolver esa contraseña (cualquiera con acceso al inbox
// podría leerla desde la consola del navegador y gastar el saldo contratado).
// Se enmascara siempre; el frontend solo necesita saber si hay proxy o no.
function sanitizarLinea(line) {
  const cfg = (line && line.proxy_config) || {}
  const tieneProxy = !!cfg.host
  return {
    ...line,
    proxy_config: tieneProxy
      ? {
          protocol: cfg.protocol || 'http',
          host: cfg.host,
          port: cfg.port,
          username: cfg.username || '',
          password: cfg.password ? '********' : '',
        }
      : {},
    proxy_configured: tieneProxy,
  }
}

// Verifica que la línea exista y que el usuario pueda verla según su perfil.
// ADMIN: todo · SUPERVISOR: líneas de su empresa · ASESOR: solo las suyas (o huérfanas).
async function findOwnedLine(req, id) {
  const result = await query(
    `SELECT l.*, u.empresa AS owner_empresa
     FROM lines l LEFT JOIN usuarios u ON l.created_by = u.id
     WHERE l.id=$1 AND l.deleted_at IS NULL`,
    [id]
  )
  if (!result.rows.length) return null
  const line = result.rows[0]
  if (isAdmin(req)) return line
  if (isSupervisor(req)) {
    return empresasLineasWabot(req.user).includes((line.owner_empresa || '').toUpperCase()) ? line : null
  }
  if (line.created_by === null || line.created_by === req.user.id) return line
  return null
}

// Obtener las líneas visibles según el perfil
async function getAll(req, res) {
  try {
    const params = []
    // Las líneas dadas de baja (deleted_at) nunca se listan, pero su fila se
    // conserva para no perder el historial de chats asociado.
    const conds = ['l.deleted_at IS NULL']
    if (isSupervisor(req)) {
      params.push(empresasLineasWabot(req.user))
      conds.push(`l.created_by IN (SELECT id FROM usuarios WHERE UPPER(empresa) = ANY($${params.length}::text[]))`)
    } else if (!isAdmin(req)) {
      params.push(req.user.id)
      // Incluye también las líneas huérfanas (created_by IS NULL, de antes de la migración)
      conds.push(`(l.created_by = $${params.length} OR l.created_by IS NULL)`)
    }
    const where = `WHERE ${conds.join(' AND ')}`
    const result = await query(`
      SELECT l.*, b.name AS bot_name, u.usuario AS owner_username,
             UPPER(TRIM(u.empresa)) AS owner_empresa
      FROM lines l
      LEFT JOIN bots b ON l.bot_id = b.id
      LEFT JOIN usuarios u ON l.created_by = u.id
      ${where}
      ORDER BY l.created_at ASC
    `, params)
    // Añadir status en tiempo real desde BaileysManager
    const bm = req.app.get('baileysManager')
    const lines = result.rows.map(line => sanitizarLinea({
      ...line,
      rt_status: bm?.instances?.[line.id] ? bm.getStatus(line.id) : (line.status === 'connected' ? 'connecting' : line.status),
      has_qr: bm ? !!bm.getQR(line.id) : false,
    }))
    // Estado del pool de proxies para el aviso visual (no rompe si falla)
    let proxyPool = null
    try { proxyPool = await estadoPool() } catch (e) { console.warn('[wa_lines.getAll] estadoPool:', e.message) }
    res.json({ success: true, data: lines, meta: { proxyPool } })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Obtener una línea por id (solo si es del usuario, salvo ADMINISTRADOR)
async function getOne(req, res) {
  try {
    const owned = await findOwnedLine(req, req.params.id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    const result = await query(
      `SELECT l.*, b.name AS bot_name
       FROM lines l LEFT JOIN bots b ON l.bot_id = b.id
       WHERE l.id = $1`,
      [req.params.id]
    )
    const bm = req.app.get('baileysManager')
    const line = result.rows[0]
    res.json({
      success: true,
      data: sanitizarLinea({
        ...line,
        rt_status: bm?.instances?.[line.id] ? bm.getStatus(line.id) : (line.status === 'connected' ? 'connecting' : line.status),
        has_qr: bm ? !!bm.getQR(line.id) : false,
      }),
    })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Usuarios a los que un ADMINISTRADOR puede asignar una línea al crearla.
async function owners(req, res) {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ success: false, error: 'No autorizado para asignar líneas a otros usuarios' })
    }
    const result = await query(
      `SELECT id, usuario, TRIM(CONCAT(nombres, ' ', apellidos)) AS nombre_completo,
              UPPER(BTRIM(COALESCE(empresa, ''))) AS empresa
         FROM usuarios
        WHERE UPPER(BTRIM(COALESCE(activo, ''))) = 'SI'
          AND UPPER(BTRIM(COALESCE(perfil, ''))) IN ('ASESOR', 'USUARIO')
        ORDER BY empresa, nombre_completo, usuario`,
      []
    )
    res.json({ success: true, data: result.rows })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Cupo de líneas por usuario (1 línea = 1 número por asesor).
// AJUSTE 2026-08-13 (a pedido de gerencia): los perfiles gerenciales
// (SUPERVISOR, GERENCIA, ANALISTA) ya NO están limitados a 1 línea — pueden
// crear las que necesiten, igual que ADMINISTRADOR. El límite de 1 se
// mantiene solo para el perfil ASESOR.
const MAX_LINEAS_POR_USUARIO = 1

// ── Proxy automático por línea ────────────────────────────────────────────
// DataImpulse asigna IP fija (sticky) según el PUERTO: 10000, 10001, 10002...
// Cada línea recibe un puerto propio → IP propia. Así un bloqueo en una línea
// no arrastra a las demás. Si no hay credenciales configuradas, no se asigna
// proxy y todo sigue funcionando igual que antes.
// La asignación de puertos/IPs vive en proxyPool.service (la comparten este
// controlador y BaileysManager: evita huecos, salta IPs quemadas y rota al
// re-vincular).
const { construirProxyAutomatico, liberarPuertoDeLinea, estadoPool } = require('../services/proxyPool.service')

// Qué líneas reciben proxy automático, por su NOMBRE.
// Antes solo las de envío masivo (ENVIO_1, ENVIO_2, ...); las líneas de
// asesores salían directo por la IP del servidor y terminaron bloqueadas
// igual. Por eso ahora el valor por defecto es "todas las líneas".
// Se ajusta con PROXY_PATRON_LINEA (expresión regular) si se quiere volver a
// acotar. Ejemplos:
//   .                → todas las líneas                  (valor por defecto)
//   ^ENVIO           → solo las que empiezan con ENVIO
//   ^(ENVIO|PAUTA)   → las que empiezan con ENVIO o PAUTA
const PROXY_PATRON_LINEA = process.env.PROXY_PATRON_LINEA || '.'

// Si al crear/reactivar una línea que debería llevar proxy no se puede
// asignar uno (sin credenciales o pool agotado), por defecto se BLOQUEA la
// creación en vez de dejar el número expuesto por la IP del servidor.
// Se puede desactivar con WA_PROXY_REQUIRED_ON_CREATE=false.
const PROXY_OBLIGATORIO_AL_CREAR = process.env.WA_PROXY_REQUIRED_ON_CREATE !== 'false'

function lineaLlevaProxy(nombre) {
  try {
    return new RegExp(PROXY_PATRON_LINEA, 'i').test(String(nombre || ''))
  } catch (e) {
    console.warn(`[wa_lines] PROXY_PATRON_LINEA inválido ("${PROXY_PATRON_LINEA}"):`, e.message)
    return false   // ante un patrón mal escrito, no asignar proxy
  }
}

// Crear nueva línea (queda asociada al usuario que la crea)
// ADMINISTRADOR: sin límite · Resto: solo si no tiene ninguna línea propia.
async function create(req, res) {
  try {
    const solicitado = req.body?.owner_user_id
    let propietarioId = req.user.id
    let propietario = { id: req.user.id, perfil: req.user.perfil, empresa: req.user.empresa }
    if (solicitado !== undefined && solicitado !== null && solicitado !== '') {
      const idSolicitado = Number(solicitado)
      if (!Number.isInteger(idSolicitado) || idSolicitado < 1) {
        return res.status(400).json({ success: false, error: 'Asesor inválido' })
      }
      if (idSolicitado !== Number(req.user.id) && !isAdmin(req)) {
        return res.status(403).json({ success: false, error: 'No autorizado para asignar líneas a otro usuario' })
      }
      const params = [idSolicitado]
      const destino = await query(
        `SELECT id, perfil, empresa FROM usuarios
          WHERE id = $1 AND UPPER(BTRIM(COALESCE(activo, ''))) = 'SI'
            AND UPPER(BTRIM(COALESCE(perfil, ''))) IN ('ASESOR', 'USUARIO')`,
        params
      )
      if (!destino.rows.length) {
        return res.status(403).json({ success: false, error: 'El asesor no existe, está inactivo o pertenece a otra empresa' })
      }
      propietario = destino.rows[0]
      propietarioId = Number(propietario.id)
    }

    const perfilPropietario = String(propietario.perfil || '').trim().toUpperCase()
    if (['ASESOR', 'USUARIO'].includes(perfilPropietario) || (!isAdmin(req) && !isSupervisor(req))) {
      const propias = await query(
        'SELECT COUNT(*)::int AS total FROM lines WHERE created_by = $1 AND deleted_at IS NULL',
        [propietarioId]
      )
      if ((propias.rows[0]?.total || 0) >= MAX_LINEAS_POR_USUARIO) {
        return res.status(403).json({
          success: false,
          error: propietarioId === Number(req.user.id)
            ? 'Ya tienes una línea asignada. Si necesitas otra, solicítala a un administrador.'
            : 'El asesor seleccionado ya tiene una línea asignada.'
        })
      }
    }
    const { name, bot_id, proxy_enabled, proxy_config } = req.body
    if (!name) return res.status(400).json({ success: false, error: 'Nombre requerido' })
    const nombre = String(name).trim()

    // El nombre de la línea es un PUESTO FIJO, no un número: "ENVIO_4" existe
    // siempre, aunque el número que tenga vinculado cambie. Si ya hay una línea
    // activa con ese nombre, no se duplica.
    const activa = await query(
      `SELECT id FROM lines WHERE LOWER(name) = LOWER($1) AND deleted_at IS NULL LIMIT 1`,
      [nombre]
    )
    if (activa.rows.length) {
      return res.status(409).json({
        success: false,
        error: `Ya existe una línea llamada "${nombre}". Si el número se bloqueó, no la elimines: entra a esa misma línea y dale "Conectar QR" para vincular el número nuevo.`,
      })
    }

    // Si existe una dada de baja con ese mismo nombre, se REACTIVA esa fila en
    // lugar de crear otra. Es clave: las campañas y el historial de chats
    // apuntan al id de la línea. Crear una fila nueva dejaría las campañas
    // amarradas a la vieja, fallando con "línea no conectada".
    const previa = await query(
      `SELECT * FROM lines WHERE LOWER(name) = LOWER($1) AND deleted_at IS NOT NULL
       ORDER BY updated_at DESC LIMIT 1`,
      [nombre]
    )

    // Proxy automático: solo si no mandaron uno explícito Y el nombre de la
    // línea coincide con el patrón configurado (por defecto, las ENVIO_*).
    let cfgProxy = proxy_config
    let usaProxy = proxy_enabled || false

    // Al reactivar se conserva la misma IP, salvo que haya sido retirada por un
    // bloqueo real de WhatsApp (403). Así no se gasta pool sin necesidad.
    if ((!cfgProxy || Object.keys(cfgProxy).length === 0) && previa.rows.length) {
      const anterior = previa.rows[0].proxy_config || {}
      if (anterior.host && anterior.port) {
        const quemada = await query(
          'SELECT 1 FROM proxy_puertos_quemados WHERE host = $1 AND puerto = $2',
          [anterior.host, parseInt(anterior.port, 10)]
        )
        // El puerto pudo reasignarse a otra línea activa mientras esta estuvo
        // dada de baja: reclamarlo dejaría dos números en la misma IP (señal de
        // robo de sesión). Si ya lo usa alguien, se pide uno fresco.
        const ocupado = await query(
          `SELECT 1 FROM lines
            WHERE deleted_at IS NULL
              AND id <> $3
              AND proxy_config->>'host' = $1
              AND proxy_config->>'port' = $2
            LIMIT 1`,
          [anterior.host, String(anterior.port), previa.rows[0].id]
        )
        if (!quemada.rows.length && !ocupado.rows.length) {
          cfgProxy = anterior
          usaProxy = true
        } else {
          console.log(`[wa_lines] "${nombre}": su IP anterior (${anterior.port}) ${quemada.rows.length ? 'estaba retirada' : 'ya la usa otra línea'}, se asignará otra`)
        }
      }
    }

    // Elección explícita del usuario de NO llevar proxy (proxy_enabled=false
    // enviado a propósito). Se respeta, pero queda registrado en el log.
    const proxyRechazadoExplicitamente = req.body.proxy_enabled === false

    if (!cfgProxy || Object.keys(cfgProxy).length === 0) {
      if (proxyRechazadoExplicitamente) {
        console.log(`[wa_lines] Línea "${nombre}" creada SIN proxy por elección explícita (proxy_enabled=false)`)
      } else if (lineaLlevaProxy(nombre)) {
        const auto = await construirProxyAutomatico()
        if (auto) {
          cfgProxy = auto
          usaProxy = true
          console.log(`[wa_lines] Línea "${nombre}" → proxy automático ${auto.host}:${auto.port}`)
        } else if (PROXY_OBLIGATORIO_AL_CREAR) {
          return res.status(409).json({
            success: false,
            error: 'No se pudo asignar un proxy a la línea (faltan credenciales PROXY_USER/PROXY_PASS o el pool de IPs está agotado). No se crea sin proxy para evitar que el número salga expuesto por la IP del servidor. Si de verdad quieres crearla sin proxy, envía proxy_enabled=false explícitamente.'
          })
        } else {
          console.log(`[wa_lines] Línea "${nombre}" coincide con el patrón pero no hay credenciales de proxy (PROXY_USER/PROXY_PASS)`)
        }
      } else {
        console.log(`[wa_lines] Línea "${nombre}" sin proxy (no coincide con ${PROXY_PATRON_LINEA})`)
      }
    }

    let result
    if (previa.rows.length) {
      result = await query(
        `UPDATE lines SET
           deleted_at = NULL,
           status = 'disconnected',
           bot_id = $1,
           proxy_enabled = $2,
           proxy_config = $3,
           created_by = $4,
           updated_at = NOW()
         WHERE id = $5 RETURNING *`,
        [bot_id || previa.rows[0].bot_id || null, usaProxy, JSON.stringify(cfgProxy || {}), propietarioId, previa.rows[0].id]
      )
      console.log(`[wa_lines] Línea "${nombre}" reactivada (id ${previa.rows[0].id}) para usuario ${propietarioId} por ${req.user.id} — campañas e historial intactos`)
    } else {
      result = await query(
        `INSERT INTO lines (name, bot_id, proxy_enabled, proxy_config, created_by)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [nombre, bot_id || null, usaProxy, JSON.stringify(cfgProxy || {}), propietarioId]
      )
    }
    res.status(201).json({ success: true, data: sanitizarLinea(result.rows[0]) })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Actualizar línea (nombre, proxy, bot asignado) — solo si es del usuario
async function update(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedLine(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    const { name, bot_id, proxy_enabled, proxy_config } = req.body
    const result = await query(
      `UPDATE lines SET
        name = COALESCE($1, name),
        bot_id = $2,
        proxy_enabled = COALESCE($3, proxy_enabled),
        proxy_config = COALESCE($4, proxy_config),
        updated_at = NOW()
       WHERE id=$5 RETURNING *`,
      [name, bot_id || null, proxy_enabled, proxy_config ? JSON.stringify(proxy_config) : null, id]
    )
    res.json({ success: true, data: result.rows[0] })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Eliminar línea — BAJA LÓGICA (no borra la fila).
// Cualquiera con acceso a la línea puede darla de baja: así el asesor libera su
// cupo y puede vincular otro número. NO se hace DELETE porque conversations y
// messages tienen ON DELETE CASCADE sobre lines: un borrado real destruiría
// todo el historial de chats de forma irreversible. Al conservar la fila (con
// su created_by), las conversaciones anteriores siguen visibles para el asesor.
async function remove(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedLine(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    const bm = req.app.get('baileysManager')
    // Cierra el socket y borra las credenciales locales de WhatsApp para que el
    // número quede realmente desvinculado (y no reviva en el próximo arranque).
    try { if (bm) await bm.disconnect(id, { wipeAuth: true }) }
    catch (e) { console.warn('[wa_lines.remove] No se pudo desconectar limpio:', e.message) }

    // Dar de baja NO retira la IP: en esta operación el nombre es un puesto fijo
    // (ENVIO_4 se vuelve a crear con el mismo número o con otro), así que la
    // línea suele reactivarse y conviene que conserve su IP. Las IPs solo se
    // retiran cuando WhatsApp bloquea de verdad (código 403, en BaileysManager).

    await query(
      `UPDATE lines SET deleted_at = NOW(), status = 'deleted', updated_at = NOW() WHERE id = $1`,
      [id]
    )
    // La línea ya no usa su IP: devolver el puerto al pool para otra línea.
    try { await liberarPuertoDeLinea(id) } catch (e) { console.warn('[wa_lines.remove] liberarPuerto:', e.message) }
    res.json({ success: true, message: 'Línea dada de baja. El historial de chats se conserva.' })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Conectar línea (iniciar Baileys + generar QR) — solo si es del usuario
async function connect(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedLine(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    // Si la línea todavía no tiene proxy (por ejemplo, va a reconectar por QR
    // porque se cayó la sesión), se le intenta asignar uno automático ANTES
    // de conectar. Así una reconexión masiva de asesores por QR también sale
    // protegida, no solo las líneas nuevas creadas desde hoy. A diferencia de
    // la creación, aquí NO se bloquea la conexión si no se puede asignar
    // proxy (sin credenciales o pool agotado): es preferible dejar reconectar
    // sin proxy a dejar a un asesor sin poder trabajar en medio de una
    // campaña, y WA_PROXY_REQUIRED sigue siendo el interruptor que decide si
    // eso alcanza para bloquear o no.
    if ((!owned.proxy_enabled || !owned.proxy_config?.host) && lineaLlevaProxy(owned.name)) {
      const auto = await construirProxyAutomatico()
      if (auto) {
        await query(
          `UPDATE lines SET proxy_enabled=true, proxy_config=$1, updated_at=NOW() WHERE id=$2`,
          [JSON.stringify(auto), id]
        )
        owned.proxy_enabled = true
        owned.proxy_config = auto
        console.log(`[wa_lines] Línea "${owned.name}" → proxy asignado al reconectar: ${auto.host}:${auto.port}`)
      } else {
        console.warn(`[wa_lines] Línea "${owned.name}" va a conectar SIN proxy (no se pudo asignar uno automático — revisa PROXY_USER/PROXY_PASS o el pool)`)
        // Si el proxy es obligatorio, avisar en pantalla en vez de dejar que
        // BaileysManager tire un error genérico.
        if (process.env.WA_PROXY_REQUIRED === 'true') {
          let pool = null
          try { pool = await estadoPool() } catch (e) {}
          const detalle = pool && pool.credenciales === false
            ? 'faltan credenciales de proxy (PROXY_USER / PROXY_PASS).'
            : `el pool de IPs está agotado (${pool ? `${pool.en_uso}/${pool.total} en uso, ${pool.quemados} retiradas` : 'sin IPs libres'}).`
          return res.status(409).json({ success: false, error: `No se puede conectar la línea: ${detalle} Libera o amplía IPs e inténtalo de nuevo.` })
        }
      }
    }

    const bm = req.app.get('baileysManager')
    if (!bm) { console.error('[wa_lines.connect] baileysManager NO disponible en req.app'); return res.status(503).json({ success: false, error: 'WhatsApp no inicializado' }) }
    // Pasar quién solicita: el QR se emite SOLO a este usuario (seguridad).
    // paraQr: lo pidió una persona para escanear, así que el emparejamiento
    // sale sin proxy (ver BaileysManager). El resto de la operación no cambia.
    await bm.connect(id, req.user.id, { paraQr: true })
    res.json({ success: true, message: 'Conectando... espera el QR' })
  } catch (err) {
    console.error('[wa_lines.connect] ERROR:', err && (err.stack || err.message || err))
    const msg = String(err?.message || '')
    if (/PROXY_REQUIRED|proxy/i.test(msg)) {
      return res.status(409).json({ success: false, error: 'La línea no tiene un proxy válido y el proxy es obligatorio. Revisa el pool de IPs.' })
    }
    if (msg.includes('LINEA_EN_OTRA_INSTANCIA')) {
      return res.status(409).json({ success: false, error: 'Otra instancia del servicio ya está manejando esta línea. Espera unos segundos y reintenta.' })
    }
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Desconectar línea — solo si es del usuario
async function disconnect(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedLine(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    const bm = req.app.get('baileysManager')
    await bm.disconnect(id)
    res.json({ success: true, message: 'Línea desconectada' })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Obtener QR actual de una línea — solo si es del usuario
async function getQR(req, res) {
  try {
    const { id } = req.params
    const owned = await findOwnedLine(req, id)
    if (!owned) return res.status(404).json({ success: false, error: 'Línea no encontrada' })

    const bm = req.app.get('baileysManager')
    const qr = bm.getQR(id)
    if (!qr) return res.status(404).json({ success: false, error: 'QR no disponible' })
    res.json({ success: true, qr })
  } catch (err) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// Desconectar TODAS las líneas — solo ADMINISTRADOR.
// Uso: recuperarse de sockets colgados ("Conectando…" eterno / "Generando QR…"
// que no avanza). Cierra sesión de verdad en cada número (logout), así todas
// quedan limpias y se vuelven a vincular por QR.
async function resetAll(req, res) {
  try {
    if (!isAdmin(req)) return res.status(403).json({ success: false, error: 'Solo un administrador puede reiniciar todas las líneas' })
    const bm = req.app.get('baileysManager')
    if (!bm || typeof bm.resetAll !== 'function') {
      return res.status(503).json({ success: false, error: 'WhatsApp no inicializado' })
    }
    const total = await bm.resetAll({ logout: true })
    res.json({ success: true, message: `${total} línea(s) desconectada(s). Cada asesor debe volver a escanear el QR.`, total })
  } catch (err) {
    console.error('[wa_lines.resetAll]', err && (err.stack || err.message))
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

// ── DASHBOARD: quién tiene línea, cuántas y en qué estado ─────────────────
// Agrupa por empresa → asesor. ADMINISTRADOR ve todas las empresas;
// los perfiles gerenciales solo la suya. Un asesor solo se ve a sí mismo.
async function dashboard(req, res) {
  try {
    const params = []
    // Se muestran los usuarios activos aunque todavía no tengan línea, pero una
    // línea activa nunca se excluye porque su propietario haya sido desactivado.
    // /lines sigue mostrando esas líneas y pueden continuar conectadas; omitirlas
    // aquí hacía que los totales del panel no cuadraran con la pantalla Líneas.
    const conds = ["(UPPER(TRIM(COALESCE(u.activo, ''))) = 'SI' OR l.id IS NOT NULL)"]

    if (!isAdmin(req)) {
      if (isSupervisor(req)) {
        params.push(empresasVisiblesWabot(req.user))
        conds.push(`UPPER(COALESCE(u.empresa, '')) = ANY($${params.length}::text[])`)
      } else {
        params.push(req.user.id)
        conds.push(`(u.id = $${params.length} OR l.created_by IS NULL)`)
      }
    }

    const { rows } = await query(`
      SELECT l.id, l.name, l.phone_number, l.status, l.last_connected, l.created_at,
             l.disconnected_since, l.last_disconnected_at, l.last_reconnected_at,
             l.downtime_seconds, l.last_downtime_seconds,
             l.created_by, u.id AS usuario_id, u.perfil,
             COALESCE(UPPER(u.empresa), 'SIN EMPRESA') AS empresa,
             COALESCE(u.usuario, 'SIN ASIGNAR')        AS usuario,
             TRIM(COALESCE(u.nombres,'') || ' ' || COALESCE(u.apellidos,'')) AS nombre_completo
      FROM usuarios u
      FULL JOIN (SELECT * FROM lines WHERE deleted_at IS NULL) l ON l.created_by = u.id
      WHERE ${conds.join(' AND ')}
      ORDER BY empresa ASC, usuario ASC, l.created_at ASC
    `, params)

    // Estado en vivo desde BaileysManager (más fiable que el guardado en BD)
    const bm = req.app.get('baileysManager')
    const lineas = rows.map(r => {
      const rt = bm && r.id ? bm.getStatus(r.id) : null
      // Si Baileys no tiene la línea en memoria devuelve 'disconnected'; en ese
      // caso conservamos el último estado conocido de BD (logged_out / error),
      // que es más informativo para saber por qué no está conectada.
      const estado = bm?.instances?.[r.id] ? rt : (r.status === 'connected' ? 'connecting' : r.status || 'disconnected')
      return { ...r, estado, conectada: estado === 'connected' }
    })

    // Agrupar: empresa → asesor → líneas
    const porEmpresa = {}
    for (const l of lineas) {
      if (!porEmpresa[l.empresa]) {
        porEmpresa[l.empresa] = { empresa: l.empresa, total: 0, conectadas: 0, asesores: {} }
      }
      const emp = porEmpresa[l.empresa]
      if (!emp.asesores[l.usuario]) {
        emp.asesores[l.usuario] = {
          usuario: l.usuario,
          nombre: l.nombre_completo || l.usuario,
          perfil: l.perfil,
          total: 0,
          conectadas: 0,
          lineas: [],
        }
      }
      const ase = emp.asesores[l.usuario]
      if (!l.id) continue
      ase.lineas.push({
        id: l.id, name: l.name, phone_number: l.phone_number,
        estado: l.estado, last_connected: l.last_connected,
        created_at: l.created_at,
        disconnected_since: l.disconnected_since,
        downtime_seconds: Number(l.downtime_seconds || 0),
        last_downtime_seconds: Number(l.last_downtime_seconds || 0),
      })
      ase.total++;  emp.total++
      if (l.conectada) { ase.conectadas++; emp.conectadas++ }
    }

    const data = Object.values(porEmpresa).map(e => ({
      ...e,
      asesores: Object.values(e.asesores).map(a => ({ ...a,
        no_conectadas: a.total - a.conectadas,
        alerta: a.total === 0 ? 'Sin líneas asignadas' :
          (String(a.perfil).toUpperCase() === 'ASESOR' && a.total > 1) ? 'Asesor con más de 1 línea' :
          (String(a.perfil).toUpperCase() === 'SUPERVISOR' && a.total > 3) ? 'Supervisor con más de 3 líneas' : null,
      })).sort((a, b) => a.usuario.localeCompare(b.usuario)),
    }))

    res.json({
      success: true,
      data,
      resumen: {
        empresas:   data.length,
        lineas:     lineas.filter(l => l.id).length,
        conectadas: lineas.filter(l => l.conectada).length,
        asesores:   data.reduce((n, e) => n + e.asesores.length, 0),
      },
    })
  } catch (err) {
    console.error('[wa_lines.dashboard]', err.message)
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message) })
  }
}

module.exports = { getAll, getOne, owners, create, update, remove, connect, disconnect, getQR, dashboard, resetAll, lineaLlevaProxy }


// ─────────────────────────────────────────────────────────────────────────────
// HISTORIAL DE LÍNEA (2026-12-21)
// GET /api/wa/lines/:id/historial?periodo=hoy|ayer|7d
// Desconexiones (wa_line_disconnect_events, que llena el trigger
// wa_track_line_downtime) y actividad de mensajes de una línea.
// Solo para los usuarios de soporte listados abajo.
// ─────────────────────────────────────────────────────────────────────────────
const USUARIOS_HISTORIAL_LINEAS = ['kchala', 'bpineda', 'soporteti2']
const puedeVerHistorialLineas = (user) =>
  USUARIOS_HISTORIAL_LINEAS.includes(String(user?.usuario || '').trim().toLowerCase())

const MOTIVOS_CODIGO = {
  [-1]: 'Desconectada desde el ERP',
  401: 'Sesión cerrada en el celular o WhatsApp la cerró',
  403: 'Número restringido por WhatsApp',
  405: 'Versión de WhatsApp rechazada',
  408: 'Se perdió la conexión con WhatsApp (tiempo agotado)',
  411: 'Sesión desincronizada con el celular',
  428: 'WhatsApp cerró la conexión',
  440: 'La sesión se abrió en otro lugar',
  500: 'Sesión dañada',
  503: 'WhatsApp no disponible',
  515: 'WhatsApp pidió reiniciar la conexión',
}
const MOTIVOS_ESTADO = {
  connecting: 'Se perdió la conexión, reconectando',
  disconnected: 'Desconectada',
  error: 'Sin conexión tras varios reintentos',
  logged_out: 'Sesión cerrada (requiere escanear QR)',
  proxy_error: 'Error del proxy',
  qr_ready: 'Esperando escanear QR',
}

function rangoPeriodo(periodo) {
  // Días calendario de Ecuador (UTC-5 fijo)
  const OFFSET = 5 * 3600000
  const ahora = Date.now()
  const local = new Date(ahora - OFFSET)
  const inicioHoy = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + OFFSET
  if (periodo === 'ayer') return { inicio: new Date(inicioHoy - 86400000), fin: new Date(inicioHoy) }
  if (periodo === '7d') return { inicio: new Date(inicioHoy - 6 * 86400000), fin: new Date(ahora) }
  return { inicio: new Date(inicioHoy), fin: new Date(ahora) }
}

async function historial(req, res) {
  try {
    if (!puedeVerHistorialLineas(req.user)) {
      return res.status(403).json({ success: false, error: 'No tienes permiso para ver el historial de líneas' })
    }
    const { id } = req.params
    const periodo = ['hoy', 'ayer', '7d'].includes(req.query.periodo) ? req.query.periodo : 'hoy'
    const { inicio, fin } = rangoPeriodo(periodo)

    const info = await query(
      `SELECT l.id, l.name, l.phone_number, l.status, l.last_connected, l.created_at, l.proxy_enabled,
              l.disconnected_since, l.last_reconnected_at,
              u.usuario, TRIM(COALESCE(u.nombres,'') || ' ' || COALESCE(u.apellidos,'')) AS asesor,
              COALESCE(UPPER(u.empresa), 'SIN EMPRESA') AS empresa
         FROM lines l LEFT JOIN usuarios u ON u.id = l.created_by
        WHERE l.id = $1`, [id])
    if (!info.rows.length) return res.status(404).json({ success: false, error: 'Línea no encontrada' })
    const linea = info.rows[0]

    // Estado en vivo (igual que la lista de líneas)
    const bm = req.app.get('baileysManager')
    const estado = bm?.instances?.[id] ? bm.getStatus(id) : (linea.status === 'connected' ? 'connecting' : linea.status || 'disconnected')

    await query('ALTER TABLE public.wa_line_disconnect_events ADD COLUMN IF NOT EXISTS codigo integer')
    const ev = await query(
      `SELECT disconnected_at, reconnected_at, duration_seconds, reason, codigo
         FROM public.wa_line_disconnect_events
        WHERE line_id = $1 AND disconnected_at < $3 AND COALESCE(reconnected_at, NOW()) > $2
        ORDER BY disconnected_at DESC
        LIMIT 300`, [id, inicio, fin])
    const eventos = ev.rows.map(e => ({
      desde: e.disconnected_at,
      hasta: e.reconnected_at,
      segundos: e.reconnected_at ? Number(e.duration_seconds || 0) : Math.round((Date.now() - new Date(e.disconnected_at)) / 1000),
      motivo: MOTIVOS_CODIGO[e.codigo] || MOTIVOS_ESTADO[e.reason] || e.reason || 'Desconectada',
      codigo: e.codigo,
      abierta: !e.reconnected_at,
    }))

    // Tiempo sin conexión dentro del período (recortando cada caída al rango)
    let sinConexion = 0, masLarga = 0
    for (const e of eventos) {
      const d = Math.max(new Date(e.desde).getTime(), inicio.getTime())
      const h = Math.min(e.hasta ? new Date(e.hasta).getTime() : Date.now(), fin.getTime())
      const s = Math.max(0, Math.round((h - d) / 1000))
      sinConexion += s
      masLarga = Math.max(masLarga, s)
    }
    const totalPeriodo = Math.max(1, Math.round((fin - inicio) / 1000))
    const desconexiones = eventos.filter(e => new Date(e.desde) >= inicio).length

    const act = await query(
      `SELECT COUNT(*) FILTER (WHERE direction = 'in'  AND type <> 'call')::int AS recibidos,
              COUNT(*) FILTER (WHERE direction = 'out' AND type <> 'call'
                                 AND COALESCE(metadata->>'origen','') <> 'otro_dispositivo')::int AS enviados_erp,
              COUNT(*) FILTER (WHERE direction = 'out' AND metadata->>'origen' = 'otro_dispositivo')::int AS enviados_otro,
              COUNT(*) FILTER (WHERE direction = 'out' AND status = 'failed')::int AS con_error,
              COUNT(DISTINCT conversation_id) FILTER (WHERE direction = 'out' AND type <> 'call')::int AS conversaciones,
              COUNT(*) FILTER (WHERE type = 'call' AND direction = 'in'
                                 AND metadata->>'call_status' IN ('timeout','reject'))::int AS llamadas_perdidas
         FROM messages
        WHERE line_id = $1 AND timestamp >= $2 AND timestamp < $3`, [id, inicio, fin])

    const ultimos = await query(
      `SELECT MAX(timestamp) FILTER (WHERE direction = 'in'  AND type <> 'call') AS ultimo_recibido,
              MAX(timestamp) FILTER (WHERE direction = 'out' AND type <> 'call') AS ultimo_enviado
         FROM messages WHERE line_id = $1 AND timestamp >= NOW() - INTERVAL '30 days'`, [id])

    // Mensajes enviados desde el celular/Web mientras la línea estaba caída:
    // pueden no haber llegado al Inbox (WhatsApp no siempre los reenvía).
    const fuera = await query(
      `SELECT COUNT(*)::int AS n
         FROM messages m
        WHERE m.line_id = $1 AND m.metadata->>'origen' = 'otro_dispositivo'
          AND m.timestamp >= $2 AND m.timestamp < $3
          AND EXISTS (SELECT 1 FROM public.wa_line_disconnect_events e
                       WHERE e.line_id = $1
                         AND (m.metadata->>'enviado_en')::timestamptz >= e.disconnected_at
                         AND (m.metadata->>'enviado_en')::timestamptz < COALESCE(e.reconnected_at, NOW()))`,
      [id, inicio, fin])

    res.json({
      success: true,
      data: {
        periodo, inicio, fin,
        linea: {
          id: linea.id, nombre: linea.name, numero: linea.phone_number, estado,
          asesor: linea.asesor || linea.usuario || null, usuario: linea.usuario, empresa: linea.empresa,
          proxy: Boolean(linea.proxy_enabled), creada: linea.created_at,
          ultima_conexion: linea.last_connected, desconectada_desde: linea.disconnected_since,
        },
        resumen: {
          disponibilidad: Math.max(0, Math.min(100, Math.round((1 - sinConexion / totalPeriodo) * 1000) / 10)),
          segundos_conectada: Math.max(0, totalPeriodo - sinConexion),
          desconexiones,
          segundos_sin_conexion: sinConexion,
          corte_mas_largo: masLarga,
          ultimo_recibido: ultimos.rows[0]?.ultimo_recibido || null,
          ultimo_enviado: ultimos.rows[0]?.ultimo_enviado || null,
          enviados_fuera_durante_corte: fuera.rows[0]?.n || 0,
        },
        actividad: act.rows[0],
        eventos,
      },
    })
  } catch (e) {
    console.error('[wa_lines.historial]', e)
    res.status(500).json({ success: false, error: 'No se pudo cargar el historial de la línea' })
  }
}
module.exports.historial = historial
module.exports.USUARIOS_HISTORIAL_LINEAS = USUARIOS_HISTORIAL_LINEAS
