// src/routes/regularizaciones.routes.js
// ============================================================
// CHAT DE REGULARIZACIONES — Backoffice (ATC) <-> asesor.
//
// Este modulo NUNCA escribe en envios_ventas. El estado de regularizacion se
// cambia solo con PUT /api/backoffice/:id (ATC y ADMINISTRADOR), igual que antes.
//
// GET  /api/regularizaciones/casos?empresa=      pendientes visibles para el usuario
// GET  /api/regularizaciones/tablero?empresa=    tablero de 3 columnas (Backoffice)
// GET  /api/regularizaciones/adjuntos/:id        documento de un mensaje
// GET  /api/regularizaciones/:id                 caso + conversacion
// POST /api/regularizaciones/:id/mensajes        multipart: texto, archivos (max 3)
// POST /api/regularizaciones/:id/leido           {hasta, version}
// POST /api/regularizaciones/:id/sigue           "sigue por regularizar" (Backoffice)
// POST /api/regularizaciones/:id/estado-cambiado deja constancia del estado real (Backoffice)
// ============================================================
'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../config/db');
const { verificarToken } = require('../middleware/auth');
const { subirArchivo, obtenerArchivo, configurado } = require('../utils/storageClient');
const { validarArchivo } = require('../utils/fileSignature');
const { crearRateLimit } = require('../utils/rateLimit');
const R = require('../shared/regularizaciones');

const router = express.Router();
const CARPETA_STORAGE = 'regularizaciones';
const MAX_ARCHIVOS = 3;
const MAX_MB = 10;

let listo = null;
function asegurarTablas() {
  if (!listo) {
    const sql = fs.readFileSync(path.join(__dirname, '../migrations/20261222_regularizaciones_chat.sql'), 'utf8');
    listo = pool.query(sql).catch((e) => { listo = null; throw e; });
  }
  return listo;
}

const error = (status, publico) => Object.assign(new Error(publico), { status, publico });
const ruta = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (!e.publico) console.error('[REGULARIZACIONES]', req.method, req.path, e.message);
    res.status(e.publico ? (e.status || 500) : 500)
      .json({ success: false, error: e.publico || 'No se pudo completar la operación. Intenta de nuevo.' });
  }
};
const idValido = (v) => {
  if (!/^\d{1,15}$/.test(String(v))) throw error(400, 'ID inválido.');
  return String(v);
};

router.use(verificarToken, async (req, res, next) => {
  req.alcance = R.alcanceDe(req.user);
  try { await asegurarTablas(); next(); } catch (e) {
    console.error('[REGULARIZACIONES] tablas:', e.message);
    res.status(500).json({ success: false, error: 'El chat de regularizaciones no está disponible.' });
  }
});

const soloBackoffice = (req, res, next) => (req.alcance === 'gestion' ? next()
  : res.status(403).json({ success: false, error: 'Solo Backoffice puede hacer esto.' }));
const conAcceso = (req, res, next) => (req.alcance !== 'ninguno' ? next()
  : res.status(403).json({ success: false, error: 'Tu perfil no tiene acceso a las regularizaciones.' }));

const limiteMensajes = crearRateLimit({
  ventanaMs: 5 * 60 * 1000, maximo: 60, mensaje: 'Demasiados mensajes seguidos. Espera un momento.',
});

// ─── Consulta base ───────────────────────────────────────────────────────────
const SELECT_CASO = `
  SELECT ev.id::text AS id, ev.id_bitrix, ev.nombre_cliente_completo, ev.netlife_login,
         ev.netlife_estatus_real, ev.forma_pago, ev.distribuidor_autorizado AS empresa,
         ev.fecha_registro_sistema::text AS fecha_registro_sistema,
         ev.fecha_regularizacion_atc::text AS fecha_regularizacion_atc,
         ev.estatus_regularizacion, ev.detalle_regularizacion,
         md5(COALESCE(ev.detalle_regularizacion::text, '')) AS detalle_version,
         COALESCE(asesor.nombre, ev.codigo_asesor, '') AS asesor,
         ult.lado AS ultimo_lado, ult.creado_en AS ultimo_en, ult.autor_nombre AS ultimo_autor,
         LEFT(ult.texto, 160) AS ultimo_texto,
         cnt.total::int AS total_mensajes, cnt.respuesta_desde,
         cnt.nuevos_atc::int AS no_leidos_atc,
         (cnt.nuevos_asesor + CASE
            WHEN la.venta_id IS NULL
              OR la.detalle_version IS DISTINCT FROM md5(COALESCE(ev.detalle_regularizacion::text, ''))
            THEN 1 ELSE 0 END)::int AS no_leidos_asesor
    FROM public.envios_ventas ev
    LEFT JOIN LATERAL (
      SELECT NULLIF(TRIM(CONCAT_WS(' ', u.nombres, u.apellidos)), '') AS nombre
        FROM public.usuarios u
       WHERE NULLIF(TRIM(ev.codigo_asesor), '') IS NOT NULL
         AND UPPER(TRIM(ev.codigo_asesor)) IN (UPPER(TRIM(u.codigo_vendedor)), UPPER(TRIM(u.usuario)))
       ORDER BY u.activo DESC, u.id DESC LIMIT 1
    ) asesor ON TRUE
    LEFT JOIN public.reg_lecturas la ON la.venta_id = ev.id AND la.lado = 'ASESOR'
    LEFT JOIN public.reg_lecturas lt ON lt.venta_id = ev.id AND lt.lado = 'ATC'
    LEFT JOIN LATERAL (
      SELECT m.lado, m.creado_en, m.autor_nombre, m.texto
        FROM public.reg_mensajes m WHERE m.venta_id = ev.id ORDER BY m.id DESC LIMIT 1
    ) ult ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE m.lado = 'ASESOR' AND m.id > COALESCE(lt.leido_hasta, 0)) AS nuevos_atc,
             COUNT(*) FILTER (WHERE m.lado = 'ATC' AND m.id > COALESCE(la.leido_hasta, 0)) AS nuevos_asesor,
             MIN(m.creado_en) FILTER (WHERE m.lado = 'ASESOR' AND m.id > COALESCE(
               (SELECT MAX(x.id) FROM public.reg_mensajes x WHERE x.venta_id = ev.id AND x.lado = 'ATC'), 0)) AS respuesta_desde
        FROM public.reg_mensajes m WHERE m.venta_id = ev.id
    ) cnt ON TRUE
   WHERE ev.estatus_envio IS DISTINCT FROM 'BORRADOR'
     AND ${R.fechaRegEC('ev.fecha_registro_sistema')} >= '${R.FECHA_MINIMA}'`;

/** Limita la consulta a lo que el usuario puede ver. El alcance sale del token, nunca de la URL. */
function filtroAlcance(req, params) {
  if (req.alcance !== 'propio') return '';
  const p = (v) => { params.push(v); return `$${params.length}::text`; };
  return ` AND ${R.esDelAsesorExpr({
    id: p(String(req.user.id)),
    codigo: p(req.user.codigo_vendedor || ''),
    usuario: p(req.user.usuario || ''),
    nombre: p(req.user.nombreCompleto || ''),
  })}`;
}

function filtroEmpresa(req, params) {
  const empresa = String(req.query.empresa || '').trim().toUpperCase();
  // El asesor ve todos SUS casos aunque se hayan registrado con otra empresa.
  if (req.alcance === 'propio' || !R.EMPRESAS.has(empresa)) return '';
  params.push(empresa);
  return ` AND UPPER(TRIM(ev.distribuidor_autorizado)) = $${params.length}`;
}

async function buscarCaso(req, id) {
  const params = [id];
  const { rows } = await pool.query(
    `${SELECT_CASO} AND ev.id = $1::bigint${filtroAlcance(req, params)}`, params
  );
  if (!rows.length) throw error(404, 'No se encontró el caso o no tienes acceso.');
  return rows[0];
}

const presentar = (caso, alcance) => ({
  ...caso,
  etapa: R.etapaDe(caso),
  espera_desde: R.esperaDesde(caso) || null,
  no_leidos: alcance === 'gestion' ? caso.no_leidos_atc : alcance === 'propio' ? caso.no_leidos_asesor : 0,
});

// ─── Avisos en vivo: solo viaja el id, nunca datos del cliente ───────────────
async function avisar(id) {
  try {
    const io = require('../config/socket').getIO();
    const { rows } = await pool.query(
      `SELECT u.id FROM public.envios_ventas ev JOIN public.usuarios u ON u.activo = 'SI'
        WHERE ev.id = $1::bigint AND UPPER(TRIM(u.perfil)) IN ('USUARIO', 'ASESOR')
          AND ${R.esDelAsesorExpr({
            id: 'u.id', codigo: 'u.codigo_vendedor', usuario: 'u.usuario',
            nombre: "CONCAT_WS(' ', u.nombres, u.apellidos)",
          })}`, [id]
    );
    io.to([R.SALA_BACKOFFICE, ...rows.map((u) => `user:${u.id}`)]).emit('regularizacion:actualizada', { id });
  } catch (e) {
    // El mensaje ya quedo guardado; las pantallas tambien se refrescan solas.
    console.warn('[REGULARIZACIONES] aviso en vivo:', e.message);
  }
}

// ─── Listados ────────────────────────────────────────────────────────────────
router.get('/casos', ruta(async (req, res) => {
  if (req.alcance === 'ninguno') return res.json({ success: true, alcance: 'ninguno', data: [] });
  const params = [];
  const { rows } = await pool.query(
    `${SELECT_CASO} AND ${R.porRegularizarExpr('ev')}${filtroEmpresa(req, params)}${filtroAlcance(req, params)} LIMIT 3000`,
    params
  );
  // Para el asesor manda la antiguedad del pedido, no quien escribio ultimo.
  const data = rows.map((c) => presentar(c, req.alcance)).sort((a, b) =>
    String(a.fecha_regularizacion_atc || a.fecha_registro_sistema || '')
      .localeCompare(String(b.fecha_regularizacion_atc || b.fecha_registro_sistema || '')) || Number(a.id) - Number(b.id));
  res.json({ success: true, alcance: req.alcance, data });
}));

router.get('/tablero', soloBackoffice, ruta(async (req, res) => {
  const params = [];
  const empresa = filtroEmpresa(req, params);
  const { rows } = await pool.query(
    `${SELECT_CASO}${empresa} AND (${R.porRegularizarExpr('ev')}
       OR ev.id IN (SELECT m.venta_id FROM public.reg_mensajes m WHERE m.creado_en >= NOW() - INTERVAL '30 days'))
     LIMIT 5000`, params
  );
  res.json({ success: true, data: R.ordenarPorAntiguedad(rows).map((c) => presentar(c, req.alcance)) });
}));

// ─── Documentos ──────────────────────────────────────────────────────────────
router.get('/adjuntos/:id', conAcceso, ruta(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.*, m.venta_id::text AS venta_id FROM public.reg_adjuntos a
       JOIN public.reg_mensajes m ON m.id = a.mensaje_id WHERE a.id = $1::bigint`, [idValido(req.params.id)]
  );
  if (!rows.length) throw error(404, 'Documento no encontrado.');
  await buscarCaso(req, rows[0].venta_id); // mismo permiso que la conversacion
  const { buffer } = await obtenerArchivo(rows[0].storage_carpeta, rows[0].storage_archivo);
  res.set('Content-Type', rows[0].tipo_mime || 'application/octet-stream');
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}));

// ─── Conversacion ────────────────────────────────────────────────────────────
router.get('/:id', conAcceso, ruta(async (req, res) => {
  const caso = await buscarCaso(req, idValido(req.params.id));
  const { rows: mensajes } = await pool.query(
    `SELECT m.id::text AS id, m.lado, m.tipo, m.texto, m.autor_nombre, m.creado_en,
            COALESCE((SELECT json_agg(json_build_object('id', a.id::text, 'nombre', a.nombre, 'tipo_mime', a.tipo_mime) ORDER BY a.id)
                        FROM public.reg_adjuntos a WHERE a.mensaje_id = m.id), '[]'::json) AS adjuntos
       FROM public.reg_mensajes m WHERE m.venta_id = $1::bigint ORDER BY m.id`, [caso.id]
  );
  const pendiente = R.esPorRegularizar(caso.estatus_regularizacion);
  res.json({
    success: true,
    data: {
      caso: presentar(caso, req.alcance),
      mensajes,
      miLado: R.ladoDe(req.alcance),
      puedeResponder: pendiente && Boolean(R.ladoDe(req.alcance)),
      puedeCambiarEstado: req.alcance === 'gestion',
    },
  });
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: MAX_ARCHIVOS, fields: 5, fieldSize: 32 * 1024 },
});

/** El asesor o ATC solo escriben mientras el caso siga pendiente. */
const prepararEscritura = async (req, res, next) => {
  try {
    if (!R.ladoDe(req.alcance)) throw error(403, 'Tu perfil solo puede ver esta conversación.');
    req.caso = await buscarCaso(req, idValido(req.params.id));
    if (!R.esPorRegularizar(req.caso.estatus_regularizacion)) throw error(409, 'Este caso ya no está por regularizar.');
    next();
  } catch (e) {
    if (!e.publico) console.error('[REGULARIZACIONES] acceso:', e.message);
    res.status(e.status || 500).json({ success: false, error: e.publico || 'No se pudo validar el caso.' });
  }
};

const recibirArchivos = (req, res, next) => upload.array('archivos', MAX_ARCHIVOS)(req, res, (e) => {
  if (!e) return next();
  const mensajes = {
    LIMIT_FILE_SIZE: `Cada documento debe pesar máximo ${MAX_MB} MB.`,
    LIMIT_FILE_COUNT: `Máximo ${MAX_ARCHIVOS} documentos por mensaje.`,
    LIMIT_UNEXPECTED_FILE: `Máximo ${MAX_ARCHIVOS} documentos por mensaje.`,
  };
  return res.status(400).json({ success: false, error: mensajes[e.code] || 'No se pudieron leer los documentos.' });
});

async function guardarMensaje(req, { tipo = 'TEXTO', texto, archivos = [] }) {
  const lado = R.ladoDe(req.alcance);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const { rows: [m] } = await cliente.query(
      `INSERT INTO public.reg_mensajes (venta_id, lado, tipo, texto, autor, autor_nombre)
       VALUES ($1::bigint, $2, $3, $4, $5, $6) RETURNING id::text AS id`,
      [req.caso.id, lado, tipo, texto, String(req.user.usuario || req.user.id).slice(0, 100),
        String(req.user.nombreCompleto || req.user.usuario || '').slice(0, 200)]
    );
    for (const a of archivos) {
      await cliente.query(
        `INSERT INTO public.reg_adjuntos (mensaje_id, nombre, storage_carpeta, storage_archivo, tipo_mime, tamano_bytes)
         VALUES ($1::bigint, $2, $3, $4, $5, $6)`,
        [m.id, a.nombre, a.carpeta, a.archivo, a.mime, a.bytes]
      );
    }
    await cliente.query('COMMIT');
    return m.id;
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { cliente.release(); }
}

router.post('/:id/mensajes', limiteMensajes, prepararEscritura, recibirArchivos, ruta(async (req, res) => {
  const texto = String(req.body?.texto || '').trim().slice(0, 4000);
  const files = req.files || [];
  if (!texto && !files.length) throw error(400, 'Escribe un mensaje o adjunta un documento.');

  // Se valida la firma real de TODOS antes de subir ninguno.
  const validados = files.map((f) => {
    const nombre = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 255);
    const v = validarArchivo({
      buffer: f.buffer, mimetypeDeclarado: f.mimetype,
      permitidos: ['jpeg', 'png', 'webp', 'heic', 'pdf'],
      pdfEstricto: process.env.UPLOAD_PDF_STRICT !== '0',
    });
    if (!v.ok) throw error(415, `«${nombre}»: solo se aceptan imágenes o PDF válidos.`);
    return { f, v, nombre };
  });
  if (validados.length && !configurado()) throw error(503, 'El almacenamiento de documentos no está disponible.');

  const archivos = [];
  for (const { f, v, nombre } of validados) {
    let r;
    try {
      r = await subirArchivo({ buffer: f.buffer, originalname: nombre, mimetype: v.mime, extension: v.ext, carpeta: CARPETA_STORAGE });
    } catch (e) {
      console.error('[REGULARIZACIONES] subida:', e.message);
      throw error(503, 'No se pudo subir el documento, el mensaje no se envió. Intenta de nuevo.');
    }
    archivos.push({ nombre, carpeta: r.carpeta || CARPETA_STORAGE, archivo: r.archivo, mime: v.mime, bytes: f.size });
  }

  const id = await guardarMensaje(req, { texto, archivos });
  await avisar(req.caso.id);
  res.status(201).json({ success: true, data: { id } });
}));

router.post('/:id/sigue', soloBackoffice, limiteMensajes, prepararEscritura, ruta(async (req, res) => {
  const id = await guardarMensaje(req, { tipo: 'EVENTO', texto: 'Backoffice revisó el caso: sigue por regularizar.' });
  await avisar(req.caso.id);
  res.status(201).json({ success: true, data: { id } });
}));

// Se llama despues del PUT de Backoffice. Registra el estado que TIENE la base,
// no el que diga el navegador.
router.post('/:id/estado-cambiado', soloBackoffice, ruta(async (req, res) => {
  req.caso = await buscarCaso(req, idValido(req.params.id));
  const estado = String(req.caso.estatus_regularizacion || 'SIN REVISAR').replace(/[[\]"]/g, '').trim();
  const id = await guardarMensaje(req, { tipo: 'EVENTO', texto: `Estado cambiado a ${estado}.` });
  await avisar(req.caso.id);
  res.status(201).json({ success: true, data: { id } });
}));

router.post('/:id/leido', conAcceso, ruta(async (req, res) => {
  const lado = R.ladoDe(req.alcance);
  if (!lado) return res.json({ success: true }); // un supervisor mirando no apaga el aviso del asesor
  const caso = await buscarCaso(req, idValido(req.params.id));
  const hasta = /^\d{1,15}$/.test(String(req.body?.hasta ?? '')) ? String(req.body.hasta) : '0';
  const version = /^[0-9a-f]{32}$/.test(String(req.body?.version || '')) ? req.body.version : null;
  await pool.query(
    `INSERT INTO public.reg_lecturas AS l (venta_id, lado, leido_hasta, detalle_version)
     VALUES ($1::bigint, $2, $3::bigint, $4)
     ON CONFLICT (venta_id, lado) DO UPDATE SET
       leido_hasta = GREATEST(l.leido_hasta, EXCLUDED.leido_hasta),
       detalle_version = COALESCE(EXCLUDED.detalle_version, l.detalle_version),
       actualizado_en = NOW()`,
    [caso.id, lado, hasta, version]
  );
  return res.json({ success: true });
}));

module.exports = router;
