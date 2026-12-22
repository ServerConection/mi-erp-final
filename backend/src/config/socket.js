const jwt = require('jsonwebtoken');
const { usuarioFresco } = require('../middleware/auth');
const { isAuditor, AUDITOR_EMPRESAS } = require('../services/waPrivacy');
const { esSupervisorUnificado, EMPRESAS_UNIFICADAS } = require('../shared/waAccesoEmpresa');
const { PERFILES_BACKOFFICE, SALA_BACKOFFICE } = require('../shared/regularizaciones');

let _io = null;

// ── Replay de broadcasts ──────────────────────────────────────
// Guarda los últimos broadcasts vigentes para reenviarlos a cada
// socket que se conecte/reconecte: así TODOS lo ven sí o sí,
// aunque su conexión estuviera caída cuando se emitió.
let _broadcastsVigentes = [];

const registrarBroadcast = (payload, ttlMs) => {
  const ahora = Date.now();
  _broadcastsVigentes = _broadcastsVigentes
    .filter(b => b.expiraEn > ahora)
    .slice(-4); // máximo 5 vigentes con el nuevo
  _broadcastsVigentes.push({ payload, expiraEn: ahora + ttlMs });
};

const initSocket = (httpServer) => {
  const { Server } = require('socket.io');

  const defaultOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://erp-frontend-v1.onrender.com'
  ];

  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : defaultOrigins;

  _io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ['GET', 'POST'],
      credentials: true
    },
  });

  // WABOT externo: comparte eventos entre el ERP y el servicio wabot vía
  // Postgres. Apagado salvo SOCKET_PG_ADAPTER=on (sin la var, nada cambia).
  require('./socketPgAdapter').aplicarAdaptadorPg(_io);

  // Middleware de autenticacion
  _io.use(async (socket, next) => {
    try {
      const token    = socket.handshake.auth.token;
      const isTvMode = socket.handshake.auth.tv === true
                    || socket.handshake.query?.tv === 'true';

      // Sin token o modo TV -> permitir como pantalla TV
      if (!token || isTvMode) {
        socket.user = { id: null, rol: 'TV', perfil: 'TV', empresa: '' };
        console.log('[SOCKET] Conexion TV/guest permitida:', socket.id);
        return next();
      }

      // Usuario autenticado con JWT
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      // El JWT dura hasta varios dias (JWT_EXPIRES_IN). Si el perfil/empresa
      // del usuario cambia despues de emitido, o el usuario se desactiva, un
      // token viejo seguiria arrastrando el rol anterior y metiendo al socket
      // en salas que ya no le corresponden (ej. wa:empresa:* con los chats de
      // todos los asesores). Por eso el rol de la sala se resuelve SIEMPRE
      // contra la BD (mismo cache de 60s que usa verificarToken), nunca
      // contra lo que diga el token.
      const usuario = await usuarioFresco(decoded.id);
      if (!usuario || usuario.activo !== 'SI') {
        socket.user = { id: null, rol: 'TV', perfil: 'TV', empresa: '' };
        console.warn('[SOCKET] Usuario no encontrado/desactivado -> conexion como invitado:', decoded.id);
        return next();
      }
      socket.user = {
        id:      usuario.id,
        rol:     decoded.rol,
        perfil:  (usuario.perfil  || '').toUpperCase(),
        empresa: (usuario.empresa || '').toUpperCase(),
        usuario: usuario.usuario,
      };
      socket.userId = usuario.id;
      console.log('[SOCKET] Usuario autenticado:', usuario.id, socket.user.perfil + '.' + socket.user.empresa);
      next();

    } catch (error) {
      // Token vencido/inválido → NO rechazar: conectar como invitado.
      // Así los broadcasts siempre llegan (el frontend filtra por empresa/perfil).
      // Mismo nivel de acceso que el modo TV sin token, ya permitido arriba.
      console.warn('[SOCKET] Token invalido/expirado → conexion como invitado:', error.message);
      socket.user = { id: null, rol: 'TV', perfil: 'TV', empresa: '' };
      next();
    }
  });

  // Perfiles que ven todos los chats de su empresa en el inbox de WhatsApp.
  // Debe coincidir con PERFILES_GERENCIALES de wa_conversations.controller.js.
  const PERFILES_GERENCIALES_WA = ['SUPERVISOR', 'GERENCIA', 'DATOS', 'ANALISTA', 'CAPACITACION_DE'];

  // Manejo de conexiones
  _io.on('connection', (socket) => {
    const { perfil, empresa } = socket.user;

    // Sala privada por usuario: usada para eventos sensibles (QR de WhatsApp)
    // que SOLO debe ver el dueño de la línea, nunca los demás.
    if (socket.userId) {
      socket.join('user:' + socket.userId);
    }

    // Ventas en vivo de Backoffice (datos de clientes): solo ATC y ADMINISTRADOR.
    if (socket.userId && PERFILES_BACKOFFICE.has(String(perfil || '').trim())) {
      socket.join(SALA_BACKOFFICE);
    }

    if (perfil === 'ADMINISTRADOR') {
      socket.join('broadcast:all');
      console.log('[SOCKET] Conectado:', socket.id, '(ADMIN) -> broadcast:all');
    } else if (perfil === 'TV') {
      socket.join('tv:all');
      console.log('[SOCKET] Conectado:', socket.id, '(TV) -> tv:all');
    } else {
      socket.join('empresa:' + empresa);
      // Inbox de WhatsApp: los perfiles gerenciales ven los chats de SU empresa
      // (mismo criterio que visibilityCondition en wa_conversations.controller).
      // Sala aparte de 'empresa:' porque esa la usan tambien los asesores, que
      // solo deben ver los chats de sus propias lineas.
      if (PERFILES_GERENCIALES_WA.includes(perfil)) {
        socket.join('wa:empresa:' + empresa);
      }
      // Auditor multiempresa (ej. jsimbana): recibe en vivo los chats de NOVONET y VELSA.
      if (isAuditor(socket.user.usuario)) {
        AUDITOR_EMPRESAS.forEach(e => socket.join('wa:empresa:' + e));
      }
      // Supervisor (empresas unificadas): recibe en vivo los chats de todas.
      if (esSupervisorUnificado(socket.user)) {
        EMPRESAS_UNIFICADAS.forEach(e => socket.join('wa:empresa:' + e));
      }
      console.log('[SOCKET] Conectado:', socket.id, '(' + perfil + '.' + empresa + ') -> empresa:' + empresa);
    }

    socket.emit('connected', {
      userId:  socket.userId,
      perfil:  socket.user.perfil,
      empresa: socket.user.empresa,
    });

    // Módulo Archivos Compartidos: salas por hoja, presencia y foco de celda.
    // Se carga aquí dentro para que un fallo del módulo no impida conectar.
    try {
      require('../services/hojasSocket').registrarHandlersHojas(_io, socket);
    } catch (error) {
      console.warn('[SOCKET] No se pudieron registrar los handlers de hojas:', error.message);
    }

    // Replay: reenviar broadcasts aún vigentes a este socket recién conectado
    const ahora = Date.now();
    for (const b of _broadcastsVigentes) {
      if (b.expiraEn > ahora) socket.emit('broadcast_mensaje', b.payload);
    }

    socket.on('disconnect', () => {
      console.log('[SOCKET] Desconectado:', socket.id);
    });

    socket.on('error', (error) => {
      console.error('[SOCKET] Error:', error);
    });
  });

  return _io;
};

const getIO = () => {
  if (!_io) throw new Error('Socket.io no inicializado - llama initSocket(server) primero');
  return _io;
};

module.exports = { initSocket, getIO, registrarBroadcast };
