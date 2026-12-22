/**
 * Rutas del módulo WhatsApp — ERP
 * Montadas en /api/wa/*
 */
const router  = require('express').Router();
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { verificarToken } = require('../middleware/auth');

const linesCtrl    = require('../controllers/wa_lines.controller');
const botsCtrl     = require('../controllers/wa_bots.controller');
const campaignsCtrl = require('../controllers/wa_campaigns.controller');
const campMsgCtrl  = require('../controllers/wa_campaign_messages.controller');
const contactsCtrl = require('../controllers/wa_contacts.controller');
const listsCtrl    = require('../controllers/wa_lists.controller');
const templatesCtrl = require('../controllers/wa_templates.controller');
const inboxPlantillasCtrl = require('../controllers/wa_inbox_plantillas.controller');
const convsCtrl    = require('../controllers/wa_conversations.controller');
const scheduledCtrl = require('../controllers/wa_scheduled.controller');
const dashboardCtrl = require('../controllers/wa_dashboard.controller');
const statsCtrl    = require('../controllers/wa_stats.controller');
const presentationCtrl = require('../controllers/wa_presentations.controller');
const atcConfigCtrl = require('../controllers/wa_atc_config.controller');
const usoCtrl       = require('../controllers/wa_uso.controller');
const chatOpensCtrl = require('../controllers/wa_chat_opens.controller');
const tableroCtrl   = require('../controllers/wa_tablero.controller');
const bloqueosCtrl  = require('../controllers/wa_bloqueos.controller');

// Upload de archivos multimedia
const uploadsDir = process.env.WA_UPLOADS_DIR || path.join(__dirname, '../../wa_uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename:    (req, file, cb) => cb(null, Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(file.originalname)),
  }),
});

// Todas las rutas requieren autenticación
router.use(verificarToken);

// Analítica transversal de uso y cobertura.
router.get ('/uso/reporte', usoCtrl.reporte);
router.post('/uso/acceso',  usoCtrl.registrarAcceso);
router.post('/uso/accion',  usoCtrl.registrarAccion);
router.get ('/chat-opens/report', chatOpensCtrl.reporte);
router.get ('/chat-opens/detail', chatOpensCtrl.detalle);

// Mi Tablero WaBot: mensajes de chat por asesor y por hora.
router.get ('/tablero',     tableroCtrl.tablero);

// Números Bloqueados: líneas que WhatsApp bloqueó (403), por asesor y por hora.
router.get ('/bloqueos',            bloqueosCtrl.resumen);
router.get ('/bloqueos/asesor/:id', bloqueosCtrl.detalleAsesor);

// ── LÍNEAS ────────────────────────────────────────────────────
// OJO: /lines/dashboard va ANTES de /lines/:id, si no Express lo captura como id
router.get   ('/lines/dashboard', linesCtrl.dashboard);
router.post  ('/lines/reset-all', linesCtrl.resetAll);
router.get   ('/lines/owners',    linesCtrl.owners);
router.get   ('/lines',           linesCtrl.getAll);
router.get   ('/lines/:id/historial', linesCtrl.historial);
router.get   ('/lines/:id',       linesCtrl.getOne);
router.post  ('/lines',           linesCtrl.create);
router.put   ('/lines/:id',       linesCtrl.update);
router.delete('/lines/:id',       linesCtrl.remove);
router.post  ('/lines/:id/connect',    linesCtrl.connect);
router.post  ('/lines/:id/disconnect', linesCtrl.disconnect);
router.get   ('/lines/:id/qr',         linesCtrl.getQR);

// ── BOTS / CHATBOTS ───────────────────────────────────────────
router.get   ('/bots',       botsCtrl.getAll);
router.get   ('/bots/:id',   botsCtrl.getOne);
router.post  ('/bots',       botsCtrl.create);
router.put   ('/bots/:id',   botsCtrl.update);
router.delete('/bots/:id',   botsCtrl.remove);
router.post  ('/bots/:id/disconnect-lines', botsCtrl.disconnectLines);

// ── CAMPAÑAS ──────────────────────────────────────────────────
router.get   ('/campaigns/report/usage',      campaignsCtrl.usageReport); // antes de /:id
router.get   ('/campaigns',                   campaignsCtrl.getAll);
router.get   ('/campaigns/:id/audit',         campaignsCtrl.getAudit);
router.get   ('/campaigns/:id',               campaignsCtrl.getOne);
router.post  ('/campaigns',                   campaignsCtrl.create);
router.put   ('/campaigns/:id',               campaignsCtrl.update);
router.delete('/campaigns/:id',               campaignsCtrl.remove);
router.post  ('/campaigns/:id/start',         campaignsCtrl.start);
router.post  ('/campaigns/:id/pause',         campaignsCtrl.pause);
router.post  ('/campaigns/:id/resume',        campaignsCtrl.resume);
router.post  ('/campaigns/:id/cancel',        campaignsCtrl.cancel);
router.post  ('/campaigns/:id/retry-failed',  campaignsCtrl.retryFailed);

// Variantes de mensaje
router.get   ('/campaigns/:campaignId/messages',              campMsgCtrl.getAll);
router.post  ('/campaigns/:campaignId/messages',              campMsgCtrl.create);
router.put   ('/campaigns/:campaignId/messages/:messageId',   campMsgCtrl.update);
router.delete('/campaigns/:campaignId/messages/:messageId',   campMsgCtrl.remove);
router.post  ('/campaigns/:campaignId/messages/reorder',      campMsgCtrl.reorder);

// ── CONFIGURACIÓN ATC (solo ADMINISTRADOR; validación también en controller) ──
router.get   ('/atc-config',                         atcConfigCtrl.getOverview);
router.put   ('/atc-config',                         atcConfigCtrl.updateConfig);
router.post  ('/atc-config/templates',               atcConfigCtrl.createTemplate);
router.put   ('/atc-config/templates/:id',           atcConfigCtrl.updateTemplate);
router.delete('/atc-config/templates/:id',           atcConfigCtrl.removeTemplate);
router.post  ('/atc-config/templates/reorder',       atcConfigCtrl.reorderTemplates);
router.post  ('/atc-config/history/:id/retry',        atcConfigCtrl.retryQueueItem);

// ── CONTACTOS ─────────────────────────────────────────────────
router.get   ('/contacts',      contactsCtrl.getAll);
router.get   ('/contacts/:id',  contactsCtrl.getOne);
router.post  ('/contacts',      contactsCtrl.create);
router.put   ('/contacts/:id',  contactsCtrl.update);
router.delete('/contacts/:id',  contactsCtrl.remove);

// ── LISTAS ────────────────────────────────────────────────────
router.get   ('/lists/bitrix/options',     listsCtrl.getBitrixOptions);
router.post  ('/lists/bitrix/preview',     listsCtrl.previewBitrix);
router.post  ('/lists/bitrix/create',      listsCtrl.createFromBitrix);
router.get   ('/lists',                    listsCtrl.getAll);
router.get   ('/lists/:id',                listsCtrl.getOne);
router.post  ('/lists',                    listsCtrl.create);
router.put   ('/lists/:id',                listsCtrl.update);
router.delete('/lists/:id',                listsCtrl.remove);
router.post  ('/lists/:id/items',          listsCtrl.addItem);
router.delete('/lists/:id/items/:itemId',  listsCtrl.removeItem);

// ── PLANTILLAS ────────────────────────────────────────────────
router.get   ('/templates',      templatesCtrl.getAll);
router.get   ('/templates/:id',  templatesCtrl.getOne);
router.post  ('/templates',      templatesCtrl.create);
router.put   ('/templates/:id',  templatesCtrl.update);
router.delete('/templates/:id',  templatesCtrl.remove);

// Plantillas predeterminadas del Inbox (gestionan admin/gerencia/supervisores; usan todos)
router.get   ('/inbox-plantillas',          inboxPlantillasCtrl.listar);
router.get   ('/inbox-plantillas/gestion',  inboxPlantillasCtrl.gestion);
router.post  ('/inbox-plantillas',          inboxPlantillasCtrl.crear);
router.put   ('/inbox-plantillas/:id',      inboxPlantillasCtrl.actualizar);

// ── CONVERSACIONES / INBOX ────────────────────────────────────
router.get  ('/conversations',                   convsCtrl.getAll);
router.get  ('/conversations/:id/messages',      convsCtrl.getMessages);
router.post ('/conversations/:id/send',          convsCtrl.sendMessage);
router.post ('/conversations/:id/call',          convsCtrl.callConversation);
router.post ('/conversations/:id/internal-note', convsCtrl.createInternalNote);
router.post ('/conversations/:id/close',         convsCtrl.close);
router.post ('/conversations/:id/takeover',      convsCtrl.takeover);
router.post  ('/conversations/:id/llamar-bitrix', convsCtrl.llamarBitrix);
router.delete('/conversations/:id',              convsCtrl.remove);

// ── RESPALDO DE CONVERSACIONES (buscar y exportar por número) ──
router.get  ('/backup/search',                   convsCtrl.backupSearch);
router.get  ('/backup/:phone',                   convsCtrl.backupByNumber);

// ── BITRIX: iniciar conversación por ID de negociación y asociar ID ──
router.post ('/bitrix/start',                    convsCtrl.startFromBitrix);
router.put  ('/conversations/:id/bitrix',        convsCtrl.setBitrixId);
router.post ('/conversations/:id/return-to-bot', convsCtrl.returnToBot);

// ── PRESENTACIÓN DEL ASESOR (Netlife: imagen + texto libre) ───
// Cada asesor administra la suya; ADMINISTRADOR puede ver/editar cualquiera.
router.get  ('/presentation',            presentationCtrl.getMine);
router.put  ('/presentation',            presentationCtrl.saveMine);
router.get  ('/presentations',           presentationCtrl.getAll);
router.get  ('/presentations/:userId',   presentationCtrl.getForUser);
router.put  ('/presentations/:userId',   presentationCtrl.saveForUser);

// ── MENSAJES PROGRAMADOS ──────────────────────────────────────
router.get   ('/scheduled',              scheduledCtrl.getAll);
router.post  ('/scheduled',              scheduledCtrl.create);
router.post  ('/scheduled/:id/cancel',   scheduledCtrl.cancel);
router.delete('/scheduled/:id',          scheduledCtrl.remove);

// ── DASHBOARD Y ESTADÍSTICAS ──────────────────────────────────
router.get('/dashboard',                    dashboardCtrl.getOverview);
router.get('/stats/lines',                  statsCtrl.getAllLines);
router.get('/stats/lines/:lineId',          statsCtrl.getByLine);

// ── UPLOAD MULTIMEDIA ─────────────────────────────────────────
router.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No file' });
  res.json({
    success: true,
    data: {
      filename:     req.file.filename,
      originalname: req.file.originalname,
      mimetype:     req.file.mimetype,
      size:         req.file.size,
      url:          `/wa-uploads/${req.file.filename}`,
    }
  });
});

module.exports = router;
