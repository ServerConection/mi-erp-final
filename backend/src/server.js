const http    = require('http');
const app     = require('./app');
const { initSocket }      = require('./config/socket');
const { initAlertas }     = require('./jobs/alertas.cron');
const { asegurarTrazabilidadHojas } = require('./services/hojas.migracion');
const { iniciarWhatsApp } = require('./services/whatsapp.service');
const { refreshMaterializedView, initVelsaAutoRefresh } = require('./jobs/refreshVelsaMaterialized.cron');
const { initConsultorVelsaRefresh } = require('./jobs/refreshConsultorVelsa.cron');
const { initMestraBitrixRefresh } = require('./jobs/refreshMestraBitrix.cron');
const { runInitialRefresh: refreshRedesMVs } = require('./jobs/refreshRedesMaterialized.cron');
const { initJotformSync } = require('./jobs/jotformSync.cron');
const { initWinTrackerSync } = require('./jobs/syncWinTracker.cron');
const { initReconciliacionBitrix } = require('./jobs/reconciliacionBitrix.cron');
const { initColaGestionables } = require('./jobs/colaGestionables.cron');
const { initContactabilidadSync } = require('./jobs/contactabilidad.cron');
const { initContactabilidadTiempoReal } = require('./jobs/contactabilidadTiempoReal.cron');
const { initNexoIa } = require('./jobs/nexoIa.cron');
const { initTareasRecurrentes } = require('./jobs/tareasRecurrentes.cron');

// SEGURIDAD: Verifica variables de entorno criticas al arrancar
const requiredEnv = ['JWT_SECRET', 'DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'PORT'];
const missingEnv = requiredEnv.filter(k => !process.env[k]);
if (missingEnv.length > 0) {
  console.error('[Server] Faltan variables de entorno criticas:', missingEnv.join(', '));
  console.error('[Server] Revisa tu archivo .env antes de arrancar.');
  process.exit(1);
}
if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 24) {
  console.warn('[Server] JWT_SECRET es muy corto (<24 chars). Se recomienda al menos 32 caracteres aleatorios.');
}

const server = http.createServer(app);

// Timeouts del servidor para evitar conexiones colgadas
server.keepAliveTimeout = 65000;
server.headersTimeout   = 66000;
server.requestTimeout   = 120000;

// Inicializar Socket.io sobre el mismo servidor HTTP
initSocket(server);

server.listen(process.env.PORT, async () => {
  console.log('Backend corriendo en http://localhost:' + process.env.PORT);
  await initAlertas();
  // Idempotente y tolerante a fallos: ver hojas.migracion.js
  await asegurarTrazabilidadHojas();
  // Refresh VELSA: el refresco masivo se movio a un cron seguro y APAGADO por
  // defecto. Solo se activa con VELSA_MV_AUTOREFRESH='on' en el .env (usa
  // REFRESH CONCURRENTLY + cliente dedicado sin statement_timeout). Sin esa
  // variable, initVelsaAutoRefresh() no programa nada y el sistema queda igual.
  initVelsaAutoRefresh();
  // Refresco del MV pequeño de la API consultor externo Velsa (encendido por
  // defecto; refresco CONCURRENTLY con cliente dedicado, no bloquea nada).
  initConsultorVelsaRefresh();
  // mestra_bitrix ahora es vista materializada: refresco cada 10 min.
  initMestraBitrixRefresh();
  await refreshRedesMVs();
  initJotformSync();
  initContactabilidadSync();
  initContactabilidadTiempoReal();
  initNexoIa();
  initTareasRecurrentes();
  initWinTrackerSync();
  initReconciliacionBitrix();    // origen/etapa al día con Bitrix (cada hora)
  require('./controllers/bolsaLeads.controller').initBolsaLeadsCron(); // Bolsa Leads: reparte lo que espera en LECTOR LEAD (en horario), cada minuto
  require('./shared/bolsaLeadsConectados').initConexionBolsaLeads();
  require('./routes/bolsaLeads.routes').initAnalisisBolsaLeads(); // Bolsa Leads: análisis del piloto precalculado cada 10 min // Bolsa Leads: conectados por empresa, cada minuto
  initColaGestionables();        // entrega cada minuto los leads que esperan en la estación (reparto de gestionables)
  // WABOT EXTERNO: con WABOT_REMOTE_URL, WhatsApp corre en su propio servicio
  // de Render y este proceso NO abre sesiones (evita dos dueños por línea).
  if (process.env.WABOT_REMOTE_URL) {
    console.log('[WA] WhatsApp corre en servicio externo; no se inicia aquí:', process.env.WABOT_REMOTE_URL);
  } else {
    iniciarWhatsApp();
  }
});

// Apagado limpio (Render envia SIGTERM antes de reiniciar)
const SHUTDOWN_TIMEOUT = 25000;

async function gracefulShutdown(signal) {
  console.log('[Server] ' + signal + ' recibido - apagado limpio en curso...');
  // Cerrar los sockets de WhatsApp ANTES de morir para no dejar sesiones
  // duplicadas que choquen con la nueva instancia (causa de 401/428 en deploys).
  try {
    const wa = require('./services/whatsapp.service');
    if (wa.detenerWhatsApp) await wa.detenerWhatsApp();
  } catch (e) {
    console.warn('[Server] No se pudo cerrar WhatsApp limpio:', e.message);
  }
  server.close(() => {
    console.log('[Server] HTTP cerrado correctamente');
    process.exit(0);
  });
  setTimeout(() => {
    console.warn('[Server] Timeout de apagado - forzando salida');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

// No dejar caer el proceso por una promesa sin manejar
process.on('unhandledRejection', (reason) => {
  console.error('[Server] unhandledRejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Server] uncaughtException:', err);
});
