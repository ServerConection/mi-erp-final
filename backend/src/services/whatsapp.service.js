/**
 * WhatsApp Service — ERP
 * Reemplaza el stub. Usa BaileysManager + CampaignEngine.
 */
const { getIO } = require('../config/socket');
const BaileysManager     = require('./BaileysManager');
const CampaignEngine     = require('./CampaignEngine');
const WaTimeoutService   = require('./wa_timeout.service');
const WaSchedulerService = require('./wa_scheduler.service');
const AtcNotificationWorker = require('./atcNotificationWorker.service');
const pool = require('../config/db');
const path = require('path');
const fs   = require('fs');
const { restoreLines } = require('./waBootRestore');
const { lineasDeOtraInstancia, corregirEstados } = require('../shared/waEstadoLineas');

let baileysManager = null;
let campaignEngine = null;
let timeoutService = null;
let scheduler      = null;
let atcNotifications = null;
let timerEstados = null;

// Ejecuta la migración del módulo (idempotente: CREATE TABLE IF NOT EXISTS)
// Así no depende de correrla manualmente desde una PC local.
// Tablas de WABOT-BITRIX: wa_auth_state (sesiones de Baileys en Postgres),
// wa_line_locks y el mapeo con Bitrix. Va aparte y NO tumba el arranque si
// falla: el modo 'disco' sigue funcionando sin estas tablas, así que un error
// aquí no puede dejar a los asesores sin WhatsApp. Pero sin ellas
// WA_AUTH_STORE='pg' no puede activarse, por eso se avisa fuerte.
const ejecutarMigracionWabotBitrix = async () => {
  try {
    const sqlPath = path.join(__dirname, '../migrations/wabot_bitrix.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await pool.query(sql);
    console.log('[WA] Tablas WABOT-BITRIX verificadas (wa_auth_state, wa_line_locks, mapeo Bitrix)');
  } catch (err) {
    console.error('[WA] ⚠️ No se pudieron crear las tablas WABOT-BITRIX:', err.message);
    console.error("[WA] ⚠️ WA_AUTH_STORE='pg' NO debe activarse hasta que esto pase.");
  }
};

const ejecutarMigracion = async () => {
  try {
    const sqlPath = path.join(__dirname, '../migrations/whatsapp_schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await pool.query(sql);
    console.log('[WA] Migración verificada/aplicada (tablas OK)');
  } catch (err) {
    // Las tablas ya existen (la migración es idempotente). Si la base tarda en
    // responder al arrancar, NO se cancela WhatsApp: se sigue con las líneas.
    console.error('[WA] ⚠️ Migración automática no terminó (se continúa el arranque):', err.message);
  }
};

// Corre una migración sin esperar candados: si una tabla está ocupada por otra
// consulta, falla en 5 s (en vez de colgarse 90 s) y el arranque continúa.
const migrarSinBloquear = async (archivo) => {
  let client;
  const t0 = Date.now();
  try {
    const sql = fs.readFileSync(path.join(__dirname, '../migrations', archivo), 'utf8');
    client = await pool.connect();
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '60s'");
    await client.query(sql);
    console.log(`[WA] Migración ${archivo} OK (${Date.now() - t0} ms)`);
  } catch (err) {
    console.error(`[WA] ⚠️ Migración ${archivo} no terminó (${Date.now() - t0} ms), se continúa el arranque:`, err.message);
  } finally {
    if (client) {
      await client.query('RESET lock_timeout').catch(() => {});
      await client.query('RESET statement_timeout').catch(() => {});
      client.release();
    }
  }
};

// appInstance: opcional. Cuando WABOT corre como proceso separado, el
// entrypoint pasa SU app Express para registrar el baileysManager ahí. Si no
// se pasa (monolito), cae al require('../app') de siempre → sin cambios.
const iniciarWhatsApp = async (appInstance) => {
  try {
    const io = getIO();

    // Migraciones idempotentes (las tablas ya existen). Cada una corre con
    // lock_timeout corto y NINGUNA puede cancelar el arranque: si la base está
    // lenta o una tabla está ocupada, se avisa y WhatsApp arranca igual.
    await migrarSinBloquear('whatsapp_schema.sql');
    await migrarSinBloquear('20261012_welcome_operacion_completa.sql');
    await migrarSinBloquear('20261116_welcome_variantes_pdf.sql');
    await migrarSinBloquear('20261117_welcome_conversation_uuid.sql');
    await migrarSinBloquear('20261007_wa_presentation_variants.sql');
    await migrarSinBloquear('wabot_bitrix.sql');
    await migrarSinBloquear('wa_line_downtime.sql');

    const authDir = process.env.WA_AUTH_DIR || process.env.AUTH_SESSIONS_DIR || path.join(__dirname, '../../auth_sessions');
    fs.mkdirSync(authDir, { recursive: true });

    baileysManager = new BaileysManager(io);
    campaignEngine = new CampaignEngine(baileysManager, io);
    timeoutService = new WaTimeoutService(baileysManager, io);
    scheduler      = new WaSchedulerService({ baileysManager, campaignEngine, io });
    atcNotifications = new AtcNotificationWorker(baileysManager);

    // Registrar en la app Express para que los controladores accedan vía req.app.get(...)
    const app = appInstance || require('../app');
    app.set('baileysManager', baileysManager);
    app.set('campaignEngine', campaignEngine);

    timeoutService.start();
    scheduler.start();
    await atcNotifications.start();
    // Bot Vendedor IA: saludo nocturno a deals nuevos de NOVONET (nunca bloquea el arranque).
    try { require('./botVendedorNocturno.service').iniciar(baileysManager); } catch (e) { console.error('[BOT-NOCTURNO] no inicio:', e.message); }
    // Bot ATC: vence los 90 s sin respuesta y reintenta mover etapas en Bitrix.
    try { require('./botAtc.service').iniciar(baileysManager); } catch (e) { console.error('[BOT-ATC] no inicio:', e.message); }
    // Si otro proceso pisó el estado de una línea que está conectada aquí, se corrige.
    timerEstados = setInterval(() => {
      corregirEstados(baileysManager)
        .then((n) => { if (n) console.log(`[WA] Estado corregido en ${n} línea(s) conectadas`); })
        .catch((e) => console.warn('[WA] No se pudo corregir el estado de las líneas:', e.message));
    }, 60 * 1000);
    timerEstados.unref?.();
    // Inbox -> comentarios internos de NOVONET. También se inicia en el monolito.
    require('./inboxBitrixNotes.service').getInboxBitrixNotes().start();

    await campaignEngine.resumePendingOnBoot();

    // Restaurar las líneas que TIENEN SESIÓN EN DISCO, no las que la base
    // dice que estaban conectadas.
    //
    // Por qué cambió: el filtro anterior era `status = 'connected'`. Una línea
    // que se cae un momento agota sus 5 reintentos y queda en 'disconnected' o
    // 'error', y NADA revierte ese estado. El arranque siguiente ya no la mira,
    // así que no vuelve a levantarse nunca — aunque su sesión siga intacta en
    // disco. Con el tiempo la lista de 'connected' se vacía y el servidor deja
    // de levantar líneas perfectamente válidas: el asesor termina escaneando un
    // QR nuevo cuando la sesión vieja seguía sirviendo.
    // (Auditoría 08/09/2026: 87 sesiones válidas en disco contra 0 líneas en
    // 'connected' en la base.)
    //
    // Ahora manda el disco: si la línea tiene creds.json, tiene sesión y se
    // intenta levantar sin QR. 'logged_out' queda fuera a propósito — ahí
    // WhatsApp cerró la sesión de verdad y sí hace falta escanear de nuevo.
    //
    // Se puede saltar del todo con WA_SKIP_BOOT_RESTORE=true, y limitar cuántas
    // se levantan por arranque con WA_BOOT_RESTORE_MAX (0 = todas).
    if (process.env.WA_SKIP_BOOT_RESTORE === 'true') {
      console.log('[WA] Restauración de líneas al arranque desactivada (WA_SKIP_BOOT_RESTORE)');
    } else {
      const { rows: todas } = await pool.query(
        `SELECT id, name, status FROM lines
          WHERE deleted_at IS NULL
          ORDER BY last_connected DESC NULLS LAST`
      );

      // El disco es la fuente de verdad: sin creds.json no hay sesión que reusar
      // y conectar solo serviría para pedir un QR que nadie está mirando.
      const pgAuth = (process.env.WA_AUTH_STORE || 'disco').toLowerCase() === 'pg';
      // Líneas que otra instancia tiene vivas: este proceso no les cambia el estado.
      // En modo 'pg' sí se intentan restaurar (connect() respeta el lease y reintenta:
      // es lo que pasa en cada deploy). En modo 'disco' no hay lease que lo frene, así
      // que ni se intentan: serían dos sockets con la misma sesión.
      const ajenas = await lineasDeOtraInstancia();
      const rows = pgAuth ? todas : todas.filter(l => !ajenas.has(String(l.id)));
      if (ajenas.size) console.warn(`[WA] ${ajenas.size} línea(s) las atiende otra instancia: no se toca su estado`);
      const sesionesPg = pgAuth ? (await pool.query(
        "SELECT line_id, data FROM wa_auth_state WHERE key_id='creds'"
      )).rows : [];
      const registradas = new Set(sesionesPg.filter(r => {
        try { const creds = JSON.parse(r.data); return creds.registered === true || Boolean(creds.me?.id); } catch { return false; }
      }).map(r => String(r.line_id)));
      const conSesion = rows.filter(l => {
        if (pgAuth && registradas.has(String(l.id))) return true;
        try { const creds = JSON.parse(fs.readFileSync(path.join(authDir, String(l.id), 'creds.json'), 'utf8')); return creds.registered === true || Boolean(creds.me?.id); }
        catch { return false; }
      });
      // Un QR o socket de un proceso anterior ya no existe. Conservar la línea,
      // pero quitar estados transitorios que no pueden completarse tras el deploy.
      for (const l of rows.filter(r => !conSesion.includes(r) && !ajenas.has(String(r.id)) && ['connecting', 'qr_ready', 'connected'].includes(r.status))) {
        await pool.query("UPDATE lines SET status='error' WHERE id=$1", [l.id]);
      }
      for (const l of conSesion.filter(r => !ajenas.has(String(r.id)))) await pool.query("UPDATE lines SET status='connecting' WHERE id=$1", [l.id]);

      const tope = parseInt(process.env.WA_BOOT_RESTORE_MAX || '0', 10);
      const aRestaurar = tope > 0 ? conSesion.slice(0, tope) : conSesion;

      const sinSesion = rows.length - conSesion.length;
      console.log(
        `[WA] Líneas candidatas: ${rows.length} · con sesión en disco: ${conSesion.length}` +
        ` · sin sesión (necesitan QR): ${sinSesion}` +
        (tope > 0 && conSesion.length > tope ? ` · tope por arranque: ${tope}` : '')
      );

      if (aRestaurar.length) {
        console.log('[WA] Restaurando', aRestaurar.length, 'línea(s) con sesión guardada...');
        const requestedConcurrency = Number.parseInt(process.env.WA_BOOT_RESTORE_CONCURRENCY || '2', 10);
        const concurrency = Math.min(3, Math.max(1, requestedConcurrency || 2));
        const retryRestore = line => {
          if (baileysManager.stopping || baileysManager.reconnectTimers[line.id]) return;
          const timer = setTimeout(async () => {
            delete baileysManager.reconnectTimers[line.id];
            if (baileysManager.stopping) return;
            try { await baileysManager.connect(line.id); }
            catch (e) { console.warn('[WA] Reintento de restauración:', line.id, e.message); retryRestore(line); }
          }, 60000);
          timer.unref?.();
          baileysManager.reconnectTimers[line.id] = timer;
        };
        const began = Date.now();
        console.log('[WA] Paralelismo de restauraci?n:', concurrency);
        const { started: ok, failed: fallidas } = await restoreLines(aRestaurar, {
          concurrency,
          shouldStop: () => baileysManager.stopping,
          connect: line => baileysManager.connect(line.id),
          onError: (line, e) => {
            console.warn('[WA] Error restaurando', line.name, ':', e.message);
            retryRestore(line);
          },
        });
        console.log('[WA] Tiempo de preparaci?n de l?neas:', Date.now() - began, 'ms');
        console.log(`[WA] Restauración terminada: ${ok} iniciada(s), ${fallidas} con error`);
      }
    }
    console.log('[WA] Módulo WhatsApp iniciado');
  } catch (err) {
    console.error('[WA] Error al iniciar:', err.message);
  }
};

const getBaileysManager = () => baileysManager;
const getCampaignEngine = () => campaignEngine;

const detenerWhatsApp = async () => {
  if (timerEstados) { clearInterval(timerEstados); timerEstados = null; }
  atcNotifications?.stop?.();
  scheduler?.stop?.();
  timeoutService?.stop?.();
  if (baileysManager?.shutdown) await baileysManager.shutdown();
};

const getEstado = () => ({
  estado: baileysManager ? 'activo' : 'desconectado',
  lineas: baileysManager ? Object.keys(baileysManager.instances).length : 0,
});

const enviarMensaje = async (lineId, numero, mensaje) => {
  if (!baileysManager) return { success: false, message: 'WhatsApp no inicializado' };
  try {
    await baileysManager.sendText(lineId, numero, mensaje);
    return { success: true };
  } catch (err) {
    return { success: false, message: err.message };
  }
};

// Mantiene compatibilidad con el código existente del ERP
const formatearAlerta = ({ supervisor, condicion, asesores }) =>
  `🚨 ALERTA\nSupervisor: ${supervisor}\nCondición: ${condicion}\nAsesores: ${asesores.map(a => a.nombre).join(', ')}`;

module.exports = {
  iniciarWhatsApp,
  getBaileysManager,
  getCampaignEngine,
  detenerWhatsApp,
  getEstado,
  enviarMensaje,
  formatearAlerta,
};
