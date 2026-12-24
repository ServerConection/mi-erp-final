require('dotenv').config();
const express = require('express');
const path    = require('path');
const cors = require('cors');

const authRoutes                   = require('./routes/auth.routes');
const redesRoutes                  = require('./routes/redes.routes');
const redesVelsaRoutes             = require('./routes/redesVelsa.routes');
const usuariosRoutes               = require('./routes/usuarios.routes');
const loginOtpRoutes               = require('./routes/login.otp.routes');
const passwordRoutes               = require('./routes/password.routes');
const forgotRoutes                 = require('./routes/forgotPassword.routes');
const testEmailRoutes              = require('./routes/test.email.routes');
const saludRoutes                  = require('./routes/salud.routes');
const reporteGerencialRoutes       = require('./routes/reporteGerencial.routes');
const verifyOtpRoutes              = require('./routes/verify.otp.routes');
const indicadoresRoutes            = require('./routes/indicadores.routes');
const indicadoresVelsaRoutes       = require('./routes/indicadoresVelsa.routes');
const comparativaIndicadoresRoutes = require('./routes/comparativaIndicadores.routes');
const alertasRoutes                = require('./routes/alertas.routes');
const broadcastRoutes              = require('./routes/broadcast.routes');
const ventasRoutes                 = require('./routes/ventas.routes');
const analistaRoutes               = require('./routes/analista.routes');
const bitrixRoutes                 = require('./routes/bitrix.routes');
const bitrixSesionesRoutes         = require('./routes/bitrixSesiones.routes');
const bitrixWebhookRoutes          = require('./routes/bitrixWebhook.routes');
const bitrixEventoRoutes           = require('./routes/bitrixEvento.routes');
const bitrixConnectorRoutes        = require('./routes/bitrixConnector.routes');
const bitrixConnectorVelsaRoutes   = require('./routes/bitrixConnectorVelsa.routes');
const bitrixChatTransferRoutes     = require('./routes/bitrixChatTransfer.routes');
const bitrixChatTransferInstallRoutes = require('./routes/bitrixChatTransferInstall.routes');
const gestionablesWebhookRoutes    = require('./routes/gestionablesWebhook.routes');
const jotformWebhookRoutes         = require('./routes/jotformWebhook.routes');
const contactabilidadWebhookRoutes = require('./routes/contactabilidadWebhook.routes');
const coverageRoutes               = require('./routes/coverage.routes');
const inventarioRoutes             = require('./routes/inventario.routes');
const inventarioActivosRoutes      = require('./routes/inventario-activos.routes');
const forecastRoutes               = require('./routes/forecast.routes');
const enviosVentasRoutes           = require('./routes/envios-ventas.routes');
const planesCatalogoRoutes         = require('./routes/planes-catalogo.routes');
const backofficeRoutes             = require('./routes/backoffice.routes');
const controlAsistenciaRoutes      = require('./routes/controlAsistencia.routes');
const consultorRoutes              = require('./routes/consultor.routes');
const consultorVelsaRoutes         = require('./routes/consultorVelsa.routes');
const whatsappRoutes               = require('./routes/whatsapp.routes');
const asistenteRoutes              = require('./routes/asistente.routes');
const reporteDetalleRoutes         = require('./routes/reporteDetalle.routes');
const backofficeJotformRoutes      = require('./routes/backofficeJotform.routes');
const botAuditorRoutes             = require('./routes/botAuditor.routes');
const nexoIaRoutes                 = require('./routes/nexoIa.routes');
const kpiComercialRoutes           = require('./routes/kpiComercial.routes');
const comisionesRoutes             = require('./routes/comisiones.routes');
const datosAdicionalesRoutes       = require('./routes/datosAdicionales.routes');
const tthhRoutes                   = require('./routes/tthh.routes');
const llamadasRoutes                = require('./routes/llamadas.routes');
const tareasRoutes                  = require('./routes/tareas.routes');
const hojasRoutes                   = require('./routes/hojas.routes');
const chatRoutes                    = require('./routes/chat.routes');
const evaluacionesRoutes            = require('./routes/evaluaciones.routes');

const app = express();

// SEGURIDAD: CORS CONFIGURADO
const defaultOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://erp-frontend-v1.onrender.com'
];

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  : defaultOrigins;

const corsOptions = {
  origin: allowedOrigins,
  credentials: true,
  // El modulo de tareas (estado, reasignacion y comentarios) usa PATCH.
  // Si no se anuncia aqui, el navegador bloquea el preflight y muestra
  // solamente "Failed to fetch", aunque la ruta exista en Express.
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // Cache-Control y Pragma: los manda el botón "Forzar Refresh" de Indicadores.
  // Sin ellos el preflight falla con "Request header field cache-control is not allowed".
  allowedHeaders: ['Content-Type', 'Authorization', 'Cache-Control', 'Pragma'],
  maxAge: 86400
};

app.options('/{*path}', cors(corsOptions));
app.use(cors(corsOptions));

// PERFORMANCE (2026-10-08): gzip para las respuestas JSON (Indicadores, Redes,
// Backoffice pesan varios MB). Se excluye tiempo real y lo que se reenvía a erp-wabot.
const compression = require('compression');
const SIN_COMPRIMIR = ['/socket.io', '/wa-uploads', '/api/wa', '/api/bitrix-connector'];
app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    if (SIN_COMPRIMIR.some(p => req.path.startsWith(p))) return false;
    if ((req.headers.accept || '').includes('text/event-stream')) return false;
    return compression.filter(req, res);
  },
}));

// SEGURIDAD: Headers de seguridad nativos (sin dependencia helmet)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // WABOT-BITRIX: install/settings los abre Bitrix24 dentro de un iframe en
  // SU dominio (bitrix24.es). SAMEORIGIN se lo bloquearia ("rechazo la
  // conexion" en el navegador), por eso estas dos rutas quedan afuera.
  const esEmbedBitrixSinFrameOptions = [
    '/api/bitrix-connector/install', '/api/bitrix-connector/settings', '/api/bitrix-connector/placement-inbox', '/api/bitrix-connector/placement-call',
    '/api/bitrix-connector-velsa/install', '/api/bitrix-connector-velsa/settings', '/api/bitrix-connector-velsa/placement-inbox',
  ].some((p) => req.path.startsWith(p));
  if (!esEmbedBitrixSinFrameOptions) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'interest-cohort=()');

  // CSP en modo REPORT-ONLY (2026-09). No bloquea nada todavia: el navegador
  // solo avisa por consola de lo que la politica cortaria. Se deja asi unos
  // dias para revisar los avisos con el frontend real; cuando no salga ninguno,
  // se cambia la cabecera a 'Content-Security-Policy' y ahi si empieza a
  // bloquear. Cambiarla a modo activo sin revisar los avisos rompe la pantalla.
  res.setHeader('Content-Security-Policy-Report-Only', [
    "default-src 'self'",
    // Vite compila con estilos en linea; sin 'unsafe-inline' la UI sale sin CSS
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "script-src 'self'",
    "connect-src 'self' " + allowedOrigins.join(' '),
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '));
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.set('trust proxy', 1);

// Webhook de Contactabilidad ANTES del rate limit global: Bitrix empuja todos
// los eventos desde una sola IP y el limite por IP lo cortaria en horas pico.
// Se autentica con token propio por empresa y trae su propio parser de cuerpo.
app.use(contactabilidadWebhookRoutes);


// SEGURIDAD: Rate limiting global (umbral alto, no afecta uso normal de dashboards)
const rateLimit = require('./middleware/rateLimit');
app.use(rateLimit);

// WABOT EXTERNO: si WABOT_REMOTE_URL existe, WhatsApp vive en otro servicio de
// Render y estas rutas se reenvían allá. Va ANTES de express.json() para
// reenviar el cuerpo intacto. Sin la variable no se monta nada (igual que antes).
const { wabotApiProxy, wabotUploadsProxy } = require('./middleware/wabotProxy');
const _wabotApi = wabotApiProxy();
if (_wabotApi) {
  app.use(_wabotApi);
  console.log('[WABOT] Modo externo: /api/wa y /api/bitrix-connector* ->', process.env.WABOT_REMOTE_URL);
}

// SEGURIDAD (2026-09): las rutas de sesion son las unicas que responden sin
// token, asi que son la puerta natural para saturar el servidor con cuerpos
// enormes. Un login son tres campos: 64kb sobra y devuelve 413 si se pasa.
// TIENE que ir ANTES del express.json general: el primero que parsea gana,
// y si el de 10mb corre primero el limite chico nunca se aplica.
// El limite general de 10mb se deja igual porque hay modulos que suben
// imagenes y hojas grandes.
app.use(['/api/auth', '/api/otp'], express.json({ limit: '64kb' }));
app.use('/api/bitrix-connector/placement-call', express.urlencoded({ limit: '32kb', extended: false, parameterLimit: 20 }));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Script publico de despliegue para estaciones de trabajo.
// Se monta fuera de /api para no interferir con las rutas existentes.
const publicPath = path.resolve(__dirname, '..', 'public');
app.use(express.static(publicPath));

// Control de asistencia: registra marcaciones de usuarios (lat/lon tomadas en cliente, IP y fecha/hora fijadas en server)
// Va DESPUES de express.json: si se monta antes, req.body llega vacio y responde "Actividad inválida".
app.use('/api/control-asistencia', controlAsistenciaRoutes);

app.get('/health', (req, res) => {
  res.json({ ok: true, ts: Date.now(), uptime: process.uptime() });
});

app.use('/api/auth',         authRoutes);
app.use('/api/otp',          loginOtpRoutes);
app.use('/api/otp',          verifyOtpRoutes);
app.use('/api/usuarios',     usuariosRoutes);
app.use('/api/auth',         passwordRoutes);
app.use('/api/auth',         forgotRoutes);
app.use('/api',              testEmailRoutes);
app.use('/api/indicadores',             indicadoresRoutes);
app.use('/api/indicadores-velsa',       indicadoresVelsaRoutes);
app.use('/api/semillero', require('./routes/semillero.routes'));
app.use('/api/ventaenlinea', require('./routes/ventaenlinea.routes'));
app.use('/api/comparativa-indicadores', comparativaIndicadoresRoutes);
app.use('/api/redes',             redesRoutes);
app.use('/api/redes-velsa',       redesVelsaRoutes);
// Mapa de salud del ERP: frescura de cada tabla/tuberia de datos.
app.use('/api/salud',             saludRoutes);
app.use('/api/reporte-gerencial', reporteGerencialRoutes);
app.use('/api/alertas',           alertasRoutes);
app.use('/api/ventas',            ventasRoutes);
app.use('/api/analista',          analistaRoutes);
app.use('/api/bitrix',            bitrixRoutes);
app.use('/api/bitrix-sesiones',   bitrixSesionesRoutes);
app.use(bitrixWebhookRoutes); // rutas con paths completos: /bitrix_webhook.php y /api/bitrix-webhook/leads
app.use(bitrixEventoRoutes); // ONCRMDEALADD/UPDATE: mantiene la etapa actual alineada con Bitrix
app.use('/api/bitrix-connector', bitrixConnectorRoutes); // WABOT-BITRIX: install/events del conector imconnector
app.use('/api/bitrix-connector-velsa', bitrixConnectorVelsaRoutes); // WABOT-BITRIX Velsa: mismo modulo, portal aclopecuador.bitrix24.es
app.use(bitrixChatTransferRoutes); // ruta completa: /bitrix_chat_transfer.php
app.use(bitrixChatTransferInstallRoutes); // rutas completas: /bitrix_chat_transfer_install.php y /bitrix_chat_transfer_events.php
app.use(gestionablesWebhookRoutes); // ruta completa: /bitrix_webhook_gestionables.php
app.use(require('./routes/bolsaLeadsWebhook.routes')); // ruta completa: /bitrix_webhook_bolsa_leads.php (Bolsa Leads → Novonet/Velsa)
app.use(jotformWebhookRoutes); // rutas con paths completos: /jotform_webhook.php y /api/jotform-webhook/submissions
app.use('/api/coverage',          coverageRoutes);
app.use('/api/inventario',        inventarioRoutes);
app.use('/api/inventario-activos', inventarioActivosRoutes);
app.use('/api/forecast',          forecastRoutes);
app.use('/api/envios-ventas',     enviosVentasRoutes);
app.use('/api/planes-catalogo',   planesCatalogoRoutes);
app.use('/api/backoffice',        backofficeRoutes);
app.use('/api/backoffice-informe-netlife', require('./routes/backofficeInformeNetlife.routes'));
app.use('/api/consultor',         consultorRoutes);
app.use('/api/consultor-velsa',   consultorVelsaRoutes);

// Broadcast TV / Inventario - servir uploads con cache HTTP.
// SEGURIDAD: las carpetas envios_ventas y tthh_documentos contienen PII
// (cédulas, carnets, documentos de asesores) y ya NO se escriben aquí —
// esos archivos viven en el servidor de almacenamiento local y se sirven
// solo a través de rutas autenticadas (/api/envios-ventas/archivo/...,
// /api/tthh/archivo/...). Se bloquean explícitamente por si quedan archivos
// antiguos de antes de la migración.
app.use('/uploads/envios_ventas', (req, res) => res.status(404).json({ success: false, error: 'No encontrado' }));
app.use('/uploads/tthh_documentos', (req, res) => res.status(404).json({ success: false, error: 'No encontrado' }));

const uploadsPath = path.resolve(__dirname, '..', 'uploads');
const evaluacionesUploadsPath = process.env.EVALUACIONES_UPLOADS_DIR || path.join(uploadsPath, 'evaluaciones');
app.use('/uploads/evaluaciones', express.static(evaluacionesUploadsPath, { maxAge: '7d', etag: true, lastModified: true }));
app.use('/uploads', express.static(uploadsPath, {
  maxAge: '7d',
  etag: true,
  lastModified: true,
  fallthrough: true,
}));
app.use('/api/broadcast',         broadcastRoutes);

// ── Módulo WhatsApp ───────────────────────────────────────────
// WA_UPLOADS_DIR: en Render apunta al disco persistente (/var/data/wa_uploads)
const waUploadsPath = process.env.WA_UPLOADS_DIR || path.resolve(__dirname, '..', 'wa_uploads');
app.use('/wa-uploads', express.static(waUploadsPath, { maxAge: '7d' }));
// Medios nuevos: si el archivo no está en el disco de este servicio, se busca en el wabot.
const _wabotUploads = wabotUploadsProxy();
if (_wabotUploads) app.use(_wabotUploads);
app.use('/api/wa', whatsappRoutes);
app.use('/api/asistente', asistenteRoutes);
app.use('/api/reporte-detalle', reporteDetalleRoutes);
app.use('/api/backoffice-jotform', backofficeJotformRoutes);
app.use('/api/bot-auditor', botAuditorRoutes);
app.use('/api/nexo-ia', nexoIaRoutes);
app.use('/api/kpi-comercial',      kpiComercialRoutes);
app.use('/api/comisiones',         comisionesRoutes);
// Carga mensual de metas comerciales (Excel de gerencia) -> metas_asesor / empleados / catalogo Velsa
app.use('/api/metas-carga',        require('./routes/metasCarga.routes'));
app.use('/api/horarios',           require('./routes/horarios.routes'));
app.use('/api/piloto-llamadas',    require('./routes/pilotoLlamadas.routes'));
app.use('/api/datos-adicionales', datosAdicionalesRoutes);
app.use('/api/tthh', tthhRoutes);
app.use('/api/soporte', require('./routes/soporte.routes'));
app.use('/api/regularizaciones', require('./routes/regularizaciones.routes'));
app.use('/api/carpeta-compartida', require('./routes/carpetaCompartida.routes'));
app.use('/api/bot-vendedor', require('./routes/botVendedor.routes'));
app.use('/api/bot-atc', require('./routes/botAtc.routes'));
app.use('/api/auditoria-bots', require('./routes/auditoriaBots.routes'));
app.use('/api/llamadas', llamadasRoutes);
app.use('/api/gestionables-asesores', require('./routes/gestionables.routes'));
app.use('/api/mis-negociaciones', require('./routes/misNegociaciones.routes'));
app.use('/api/bolsa-leads', require('./routes/bolsaLeads.routes'));
app.use('/api/tareas',   tareasRoutes);
app.use('/api/hojas',    hojasRoutes);
app.use('/api/chat',     chatRoutes);
app.use('/api/evaluaciones', evaluacionesRoutes);

// Handler 404
app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint no encontrado' });
});

// Handler global de errores
app.use((err, req, res, next) => {
  console.error('[GlobalError]', err.stack || err);
  if (err && err.message && err.message.includes('CORS')) {
    return res.status(403).json({ success: false, error: 'Origen no permitido' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'JSON invalido en el body' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Payload demasiado grande' });
  }
  res.status(err.status || 500).json({
    success: false,
    error: process.env.NODE_ENV === 'production'
      ? 'Error interno del servidor'
      : (err.message || 'Error interno')
  });
});

module.exports = app;
