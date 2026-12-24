/**
 * PROCESO: CORE ERP  (conserva la URL actual del backend)
 *
 * Dominios transaccionales + auth + funciones compartidas por ambas marcas.
 * IMPORTANTE: mantiene /api/consultor y /api/consultor-velsa porque son APIs
 * EXTERNAS con URL pública fija (no se mueven ni se proxean).
 */
require('dotenv').config();
const path = require('path');
const { buildBaseApp, finalize, express } = require('../shared/createApp');
const startHttp = require('../shared/startHttp');

const app = buildBaseApp({ serviceName: 'core' });
// Script publico de despliegue para estaciones de trabajo.
const publicPath = path.resolve(__dirname, '..', '..', 'public');
app.use(express.static(publicPath));

app.use('/api/semillero', require('../routes/semillero.routes'));
app.use('/api/ventaenlinea', require('../routes/ventaenlinea.routes'));
app.use('/api/gestionables-asesores', require('../routes/gestionables.routes'));
app.use('/api/mis-negociaciones', require('../routes/misNegociaciones.routes'));
require('../routes/bitrixConnector.mount').mountBitrixConnector(app);

// ── Auth / usuarios ──────────────────────────────────────────
app.use('/api/auth',      require('../routes/auth.routes'));
app.use('/api/otp',       require('../routes/login.otp.routes'));
app.use('/api/otp',       require('../routes/verify.otp.routes'));
app.use('/api/usuarios',  require('../routes/usuarios.routes'));
app.use('/api/auth',      require('../routes/password.routes'));
app.use('/api/auth',      require('../routes/forgotPassword.routes'));
app.use('/api',           require('../routes/test.email.routes'));

// ── Dominios transaccionales / compartidos ───────────────────
app.use('/api/ventas',            require('../routes/ventas.routes'));
app.use('/api/analista',          require('../routes/analista.routes'));
app.use('/api/bitrix',            require('../routes/bitrix.routes'));
app.use('/api/bitrix-sesiones',   require('../routes/bitrixSesiones.routes'));
app.use('/api/inventario',        require('../routes/inventario.routes'));
app.use('/api/inventario-activos', require('../routes/inventario-activos.routes'));
app.use('/api/envios-ventas',     require('../routes/envios-ventas.routes'));
app.use('/api/planes-catalogo',   require('../routes/planes-catalogo.routes'));
app.use('/api/metas-carga',       require('../routes/metasCarga.routes'));
app.use('/api/horarios',          require('../routes/horarios.routes'));
app.use('/api/control-asistencia', require('../routes/controlAsistencia.routes'));
app.use('/api/piloto-llamadas',   require('../routes/pilotoLlamadas.routes'));
app.use('/api/comisiones',        require('../routes/comisiones.routes'));
app.use('/api/backoffice',        require('../routes/backoffice.routes'));
app.use('/api/backoffice-informe-netlife', require('../routes/backofficeInformeNetlife.routes'));
app.use('/api/backoffice-jotform',require('../routes/backofficeJotform.routes'));
app.use('/api/salud',require('../routes/salud.routes'));
app.use('/api/reporte-gerencial',require('../routes/reporteGerencial.routes'));
app.use('/api/reporte-detalle',   require('../routes/reporteDetalle.routes'));
app.use('/api/bot-auditor',       require('../routes/botAuditor.routes'));
app.use('/api/nexo-ia',           require('../routes/nexoIa.routes'));
app.use('/api/tthh',              require('../routes/tthh.routes'));
app.use('/api/soporte',           require('../routes/soporte.routes'));
app.use('/api/regularizaciones',  require('../routes/regularizaciones.routes'));
app.use('/api/carpeta-compartida', require('../routes/carpetaCompartida.routes'));
app.use('/api/bot-vendedor',     require('../routes/botVendedor.routes'));
app.use('/api/bot-atc',          require('../routes/botAtc.routes'));
app.use('/api/auditoria-bots',   require('../routes/auditoriaBots.routes'));
app.use('/api/tareas',            require('../routes/tareas.routes'));
app.use('/api/hojas',             require('../routes/hojas.routes'));
app.use('/api/chat',              require('../routes/chat.routes'));
app.use('/api/evaluaciones',      require('../routes/evaluaciones.routes'));
app.use('/api/asistente',         require('../routes/asistente.routes'));
app.use('/api/alertas',           require('../routes/alertas.routes'));

// ── APIs EXTERNAS — NO MOVER (URL pública fija) ──────────────
app.use('/api/consultor',         require('../routes/consultor.routes'));
app.use('/api/consultor-velsa',   require('../routes/consultorVelsa.routes'));

// ── Uploads (PII bloqueada; el resto servido con cache) ──────
app.use('/uploads/envios_ventas',   (req, res) => res.status(404).json({ success: false, error: 'No encontrado' }));
app.use('/uploads/tthh_documentos', (req, res) => res.status(404).json({ success: false, error: 'No encontrado' }));
const uploadsPath = path.resolve(__dirname, '..', '..', 'uploads');
const evaluacionesUploadsPath = process.env.EVALUACIONES_UPLOADS_DIR || path.join(uploadsPath, 'evaluaciones');
app.use('/uploads/evaluaciones', express.static(evaluacionesUploadsPath, { maxAge: '7d', etag: true, lastModified: true }));
app.use('/uploads', express.static(uploadsPath, { maxAge: '7d', etag: true, lastModified: true, fallthrough: true }));

finalize(app);

// withSocket: alertas usa getIO() para eventos en vivo.
startHttp(app, { serviceName: 'core', withSocket: true });
