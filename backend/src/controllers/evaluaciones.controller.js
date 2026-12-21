/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CONTROLADOR: Evaluaciones
 * ═══════════════════════════════════════════════════════════════════════════════
 * Las preguntas se guardan con su respuesta correcta en `eva_evaluaciones.preguntas`,
 * pero esa respuesta NUNCA sale hacia quien está por responder — se filtra acá
 * (ver `sinRespuestas`). Solo el creador/admin la ve completa.
 */

const XLSX = require('xlsx');
const pool = require('../config/db');
const { enviarResultadoEvaluacion, plantillaCertificado, codigoCertificado } = require('../services/evaluacionesCorreo.service');
const { esAdministradorEvaluaciones, puedeVerTodasEvaluaciones } = require('../middleware/evaluacionesAcceso');

const nombreCompleto = (r) =>
  [r.nombres, r.apellidos].filter(Boolean).join(' ').trim() || r.usuario;

const MAX_IMAGEN_BYTES = 2 * 1024 * 1024;
// Base64 agrega cerca de 33% al JSON; 6 MB deja margen bajo el límite HTTP de 10 MB.
const MAX_IMAGENES_TOTAL_BYTES = 6 * 1024 * 1024;
const DATA_URL_IMAGEN = /^data:image\/(jpeg|png|webp|gif);base64,([a-zA-Z0-9+/]+={0,2})$/;

let asignacionesReady;
function asegurarAsignaciones() {
  if (!asignacionesReady) asignacionesReady = pool.query(`
    CREATE TABLE IF NOT EXISTS public.eva_evaluacion_usuarios (
      evaluacion_id INTEGER NOT NULL REFERENCES public.eva_evaluaciones(id) ON DELETE CASCADE,
      usuario_id INTEGER NOT NULL REFERENCES public.usuarios(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (evaluacion_id, usuario_id)
    );
    CREATE INDEX IF NOT EXISTS idx_eva_evaluacion_usuarios_usuario
      ON public.eva_evaluacion_usuarios (usuario_id, evaluacion_id);
    -- Área que da la evaluación (sale en el certificado). 2026-12-17
    ALTER TABLE public.eva_evaluaciones ADD COLUMN IF NOT EXISTS area_responsable VARCHAR(120);
  `).catch((error) => { asignacionesReady = null; throw error; });
  return asignacionesReady;
}

async function estaAsignado(evaluacionId, usuarioId) {
  await asegurarAsignaciones();
  const { rows } = await pool.query(`
    SELECT NOT EXISTS (
             SELECT 1 FROM eva_evaluacion_usuarios WHERE evaluacion_id = $1
           ) OR EXISTS (
             SELECT 1 FROM eva_evaluacion_usuarios WHERE evaluacion_id = $1 AND usuario_id = $2
           ) AS permitido`, [evaluacionId, usuarioId]);
  return rows[0]?.permitido === true;
}

function bytesImagenDataUrl(valor) {
  if (!valor) return 0;
  const match = String(valor).match(DATA_URL_IMAGEN);
  if (!match) return -1;
  const base64 = match[2];
  return Math.floor(base64.length * 3 / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}

/** Quita "correcta" de cada pregunta — lo que ve alguien que va a responder. */
const sinRespuestas = (preguntas) =>
  preguntas.map(({ correcta, ...resto }) => resto);

async function videoCursoCompletado(evaluacionId, usuarioId) {
  const existe = await pool.query(`SELECT to_regclass('public.eva_cursos') AS tabla`);
  if (!existe.rows[0]?.tabla) return true;
  const { rows } = await pool.query(`
    SELECT NOT EXISTS (SELECT 1 FROM public.eva_cursos WHERE evaluacion_id=$1 AND activo)
        OR EXISTS (SELECT 1 FROM public.eva_cursos c JOIN public.eva_curso_progreso p ON p.curso_id=c.id
                    WHERE c.evaluacion_id=$1 AND c.activo AND p.usuario_id=$2 AND p.video_completado) AS permitido
  `, [evaluacionId, usuarioId]);
  return rows[0]?.permitido !== false;
}

// ══════════════════════════════════════════════════════════════════════════════
// CREAR / EDITAR
// ══════════════════════════════════════════════════════════════════════════════

function validarPreguntas(preguntas) {
  if (!Array.isArray(preguntas) || preguntas.length === 0) {
    return 'Necesitas al menos 1 pregunta';
  }
  let totalImagenes = 0;
  for (let i = 0; i < preguntas.length; i++) {
    const p = preguntas[i];
    if (!p.texto || String(p.texto).trim().length < 3) {
      return `La pregunta ${i + 1} necesita un enunciado`;
    }
    if (!Array.isArray(p.opciones) || p.opciones.length < 2) {
      return `La pregunta ${i + 1} necesita al menos 2 opciones`;
    }
    if (p.opciones.some(o => !o || String(o).trim() === '')) {
      return `La pregunta ${i + 1} tiene una opción vacía`;
    }
    if (!Number.isInteger(p.correcta) || p.correcta < 0 || p.correcta >= p.opciones.length) {
      return `La pregunta ${i + 1} necesita marcar cuál opción es la correcta`;
    }
    if (p.imagen) {
      const bytes = bytesImagenDataUrl(p.imagen);
      if (bytes < 0) return `La imagen de la pregunta ${i + 1} no tiene un formato válido`;
      if (bytes > MAX_IMAGEN_BYTES) return `La imagen de la pregunta ${i + 1} supera el máximo de 2 MB`;
      totalImagenes += bytes;
    }
  }
  if (totalImagenes > MAX_IMAGENES_TOTAL_BYTES) return 'Las imágenes de la evaluación superan el máximo total de 6 MB';
  return null;
}

/** POST /api/evaluaciones */
exports.crear = async (req, res) => {
  let client;
  try {
    const { titulo, moduloTema, empresa, notaMinima, tiempoLimiteMin, usuarioIds } = req.body;
    const areaResponsable = String(req.body.areaResponsable || '').trim().replace(/\s+/g, ' ');

    if (!titulo || String(titulo).trim().length < 3) {
      return res.status(400).json({ success: false, error: 'El título debe tener al menos 3 caracteres' });
    }
    if (areaResponsable.length < 3 || areaResponsable.length > 120) {
      return res.status(400).json({ success: false, error: 'Indica el área responsable de la evaluación (3 a 120 caracteres)' });
    }
    const nota = parseInt(notaMinima, 10);
    if (!Number.isInteger(nota) || nota < 1 || nota > 100) {
      return res.status(400).json({ success: false, error: 'La nota mínima debe estar entre 1 y 100' });
    }
    if (empresa && !['NOVONET', 'VELSA'].includes(String(empresa).toUpperCase())) {
      return res.status(400).json({ success: false, error: 'Empresa inválida' });
    }
    const destinatarios = [...new Set((Array.isArray(usuarioIds) ? usuarioIds : []).map(Number))];
    if (!destinatarios.length || destinatarios.some(id => !Number.isInteger(id) || id <= 0)) {
      return res.status(400).json({ success: false, error: 'Selecciona al menos un usuario activo para rendir la evaluación' });
    }

    // Opcional: NULL/vacío = sin límite de tiempo
    let tiempoLimite = null;
    if (tiempoLimiteMin !== undefined && tiempoLimiteMin !== null && tiempoLimiteMin !== '') {
      tiempoLimite = parseInt(tiempoLimiteMin, 10);
      if (!Number.isInteger(tiempoLimite) || tiempoLimite < 1 || tiempoLimite > 180) {
        return res.status(400).json({ success: false, error: 'El tiempo límite debe estar entre 1 y 180 minutos' });
      }
    }

    const preguntas = (req.body.preguntas || []).map((p, i) => ({
      id: `p${i + 1}`,
      texto: String(p.texto).trim(),
      imagen: p.imagen ? String(p.imagen) : null,
      opciones: p.opciones.map(o => String(o).trim()),
      correcta: p.correcta,
    }));
    const errorPreguntas = validarPreguntas(preguntas);
    if (errorPreguntas) {
      return res.status(400).json({ success: false, error: errorPreguntas });
    }

    await asegurarAsignaciones();
    client = await pool.connect();
    await client.query('BEGIN');
    const empresaNormalizada = empresa ? String(empresa).toUpperCase() : null;
    const { rows: usuariosValidos } = await client.query(
      `SELECT id FROM usuarios
        WHERE id = ANY($1::int[])
          AND UPPER(BTRIM(COALESCE(activo, ''))) = 'SI'
          AND ($2::text IS NULL OR UPPER(BTRIM(COALESCE(empresa, ''))) = $2)`,
      [destinatarios, empresaNormalizada]
    );
    if (usuariosValidos.length !== destinatarios.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, error: 'Uno o más usuarios ya no están activos o no pertenecen a la empresa seleccionada' });
    }

    const { rows } = await client.query(
      `INSERT INTO eva_evaluaciones (titulo, modulo_tema, empresa, nota_minima, tiempo_limite_min, preguntas, creado_por, area_responsable)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       RETURNING id, titulo, modulo_tema, empresa, nota_minima, tiempo_limite_min, activa, created_at, area_responsable`,
      [
        String(titulo).trim(),
        moduloTema ? String(moduloTema).trim() : null,
        empresaNormalizada,
        nota,
        tiempoLimite,
        JSON.stringify(preguntas),
        req.user.id,
        areaResponsable,
      ]
    );
    await client.query(
      `INSERT INTO eva_evaluacion_usuarios (evaluacion_id, usuario_id)
       SELECT $1, unnest($2::int[])`, [rows[0].id, destinatarios]
    );
    await client.query('COMMIT');

    res.status(201).json({ success: true, data: { ...rows[0], totalPreguntas: preguntas.length, totalUsuarios: destinatarios.length } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[evaluaciones.crear]', error);
    res.status(500).json({ success: false, error: 'No se pudo crear la evaluación' });
  } finally {
    client?.release();
  }
};

/** GET /api/evaluaciones/areas — áreas ya usadas, para sugerirlas al crear. */
exports.areas = async (_req, res) => {
  try {
    await asegurarAsignaciones();
    const { rows } = await pool.query(
      `SELECT MIN(BTRIM(area_responsable)) AS area
         FROM eva_evaluaciones
        WHERE NULLIF(BTRIM(area_responsable), '') IS NOT NULL
        GROUP BY UPPER(BTRIM(area_responsable))
        ORDER BY 1`
    );
    res.json({ success: true, data: rows.map(r => r.area) });
  } catch (error) {
    console.error('[evaluaciones.areas]', error);
    res.status(500).json({ success: false, error: 'No se pudieron cargar las áreas' });
  }
};

/** GET /api/evaluaciones/usuarios-asignables - solo usuarios activos. */
exports.usuariosAsignables = async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, usuario, nombres, apellidos, empresa, cargo
        FROM usuarios
       WHERE UPPER(BTRIM(COALESCE(activo, ''))) = 'SI'
         AND UPPER(BTRIM(COALESCE(empresa, ''))) IN ('NOVONET', 'VELSA')
       ORDER BY empresa, cargo NULLS LAST, nombres NULLS LAST, apellidos NULLS LAST, usuario`);
    res.json({ success: true, data: rows.map(u => ({
      id: u.id, usuario: u.usuario, nombres: u.nombres, apellidos: u.apellidos,
      nombre: nombreCompleto(u), empresa: String(u.empresa || '').trim().toUpperCase(), cargo: String(u.cargo || '').trim(),
    })) });
  } catch (error) {
    console.error('[evaluaciones.usuariosAsignables]', error);
    res.status(500).json({ success: false, error: 'No se pudieron cargar los usuarios activos' });
  }
};

/** PATCH /api/evaluaciones/:evaluacionId/archivar — activa/desactiva, no borra */
exports.archivar = async (req, res) => {
  try {
    const activa = req.body.activa === true;
    await pool.query(
      `UPDATE eva_evaluaciones SET activa = $2, updated_at = now() WHERE id = $1`,
      [req.evaluacion.id, activa]
    );
    res.json({ success: true, data: { id: req.evaluacion.id, activa } });
  } catch (error) {
    console.error('[evaluaciones.archivar]', error);
    res.status(500).json({ success: false, error: 'No se pudo actualizar la evaluación' });
  }
};

// ══════════════════════════════════════════════════════════════════════════════
// LISTADOS
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/evaluaciones — panel de quien crea: sus evaluaciones (o todas si admin) + stats */
exports.listar = async (req, res) => {
  try {
    const esAdmin = esAdministradorEvaluaciones(req.user);
    const puedeVerTodas = puedeVerTodasEvaluaciones(req.user);
    await asegurarAsignaciones();
    const { rows } = await pool.query(
      `SELECT e.id, e.titulo, e.modulo_tema, e.empresa, e.nota_minima, e.tiempo_limite_min, e.activa, e.created_at, e.creado_por,
              e.area_responsable,
              jsonb_array_length(e.preguntas) AS total_preguntas,
              u.usuario, u.nombres, u.apellidos,
              (SELECT COUNT(*) FROM eva_intentos i WHERE i.evaluacion_id = e.id) AS total_intentos,
              (SELECT COUNT(*) FROM eva_intentos i WHERE i.evaluacion_id = e.id AND i.aprobado) AS total_aprobados,
              (SELECT ROUND(AVG(i.nota), 1) FROM eva_intentos i WHERE i.evaluacion_id = e.id) AS nota_promedio
         FROM eva_evaluaciones e
         JOIN usuarios u ON u.id = e.creado_por
        WHERE $1::boolean OR e.creado_por = $2
        ORDER BY e.created_at DESC`,
      [puedeVerTodas, req.user.id]
    );

    res.json({
      success: true,
      puedeCrear: req.puedeCrearEvaluaciones === true,
      esAdministrador: esAdmin,
      data: rows.map(r => ({
        id: r.id, titulo: r.titulo, moduloTema: r.modulo_tema, empresa: r.empresa,
        areaResponsable: r.area_responsable || null,
        notaMinima: r.nota_minima, tiempoLimiteMin: r.tiempo_limite_min, activa: r.activa, createdAt: r.created_at,
        totalPreguntas: Number(r.total_preguntas),
        totalIntentos: Number(r.total_intentos),
        totalAprobados: Number(r.total_aprobados),
        notaPromedio: r.nota_promedio == null ? null : Number(r.nota_promedio),
        creador: nombreCompleto(r),
        puedeEditar: esAdmin || Number(r.creado_por) === Number(req.user.id),
      })),
    });
  } catch (error) {
    console.error('[evaluaciones.listar]', error);
    res.status(500).json({ success: false, error: 'No se pudo cargar la lista de evaluaciones' });
  }
};

/** GET /api/evaluaciones/mias — evaluaciones activas para mí, con mi resultado si ya la tomé */
exports.misEvaluaciones = async (req, res) => {
  try {
    await asegurarAsignaciones();
    const esAdmin = esAdministradorEvaluaciones(req.user);
    const { rows } = await pool.query(
      `SELECT e.id, e.titulo, e.modulo_tema, e.empresa, e.nota_minima, e.tiempo_limite_min,
              jsonb_array_length(e.preguntas) AS total_preguntas,
              i.nota, i.aprobado, i.created_at AS respondida_en
         FROM eva_evaluaciones e
         LEFT JOIN eva_intentos i ON i.evaluacion_id = e.id AND i.usuario_id = $1
        WHERE e.activa
          AND ($2::boolean OR e.empresa IS NULL OR e.empresa = $3)
          AND ($2::boolean OR NOT EXISTS (SELECT 1 FROM eva_evaluacion_usuarios au WHERE au.evaluacion_id=e.id)
               OR EXISTS (SELECT 1 FROM eva_evaluacion_usuarios au WHERE au.evaluacion_id=e.id AND au.usuario_id=$1))
        ORDER BY (i.id IS NULL) DESC, e.created_at DESC`,
      [req.user.id, esAdmin, req.user.empresa]
    );

    res.json({
      success: true,
      data: rows.map(r => ({
        id: r.id, titulo: r.titulo, moduloTema: r.modulo_tema, empresa: r.empresa,
        notaMinima: r.nota_minima, tiempoLimiteMin: r.tiempo_limite_min, totalPreguntas: Number(r.total_preguntas),
        yaRespondida: r.respondida_en !== null,
        miNota: r.nota, miAprobado: r.aprobado, respondidaEn: r.respondida_en,
      })),
    });
  } catch (error) {
    console.error('[evaluaciones.misEvaluaciones]', error);
    res.status(500).json({ success: false, error: 'No se pudieron cargar tus evaluaciones' });
  }
};

/**
 * DELETE /api/evaluaciones/:evaluacionId
 * Borra la evaluación y, en cascada, todos sus intentos. Solo ADMINISTRADOR
 * (lo garantiza el middleware `soloAdministrador` en las rutas).
 * Para "sacarla de circulación" sin perder el historial está `archivar`.
 */
exports.eliminar = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS total FROM eva_intentos WHERE evaluacion_id = $1`,
      [req.evaluacion.id]
    );
    const intentosBorrados = rows[0]?.total || 0;

    // eva_intentos.evaluacion_id tiene ON DELETE CASCADE (ver migración).
    await pool.query(`DELETE FROM eva_evaluaciones WHERE id = $1`, [req.evaluacion.id]);

    console.warn(
      `[evaluaciones.eliminar] usuario=${req.user.id} borró evaluacion=${req.evaluacion.id} ` +
      `("${req.evaluacion.titulo}") con ${intentosBorrados} intento(s)`
    );

    res.json({ success: true, data: { id: req.evaluacion.id, intentosBorrados } });
  } catch (error) {
    console.error('[evaluaciones.eliminar]', error);
    res.status(500).json({ success: false, error: 'No se pudo eliminar la evaluación' });
  }
};

// ══════════════════════════════════════════════════════════════════════════════
// TOMAR / RESPONDER
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/evaluaciones/:evaluacionId — para responder: sin respuestas correctas */
exports.detalleParaTomar = async (req, res) => {
  try {
    if (!req.evaluacion.activa && !req.esCreadorEvaluacion) {
      return res.status(404).json({ success: false, error: 'Evaluación no encontrada' });
    }
    if (req.evaluacion.empresa && req.evaluacion.empresa !== req.user.empresa && !esAdministradorEvaluaciones(req.user)) {
      return res.status(404).json({ success: false, error: 'Evaluación no encontrada' });
    }
    if (!req.esCreadorEvaluacion && !(await estaAsignado(req.evaluacion.id, req.user.id))) {
      return res.status(404).json({ success: false, error: 'Evaluación no encontrada' });
    }
    if (!(await videoCursoCompletado(req.evaluacion.id, req.user.id))) {
      return res.status(403).json({ success: false, error: 'Debes completar el video del curso antes de rendir esta evaluación' });
    }

    const { rows: intento } = await pool.query(
      `SELECT nota, aprobado, created_at FROM eva_intentos WHERE evaluacion_id = $1 AND usuario_id = $2`,
      [req.evaluacion.id, req.user.id]
    );
    // Un aprobado es definitivo. Un resultado reprobado se puede volver a
    // intentar y se reemplaza únicamente para este mismo usuario.
    if (intento.length > 0 && intento[0].aprobado) {
      return res.status(409).json({
        success: false,
        error: 'Ya respondiste esta evaluación',
        resultado: { nota: intento[0].nota, aprobado: intento[0].aprobado, respondidaEn: intento[0].created_at },
      });
    }

    res.json({
      success: true,
      data: {
        id: req.evaluacion.id,
        titulo: req.evaluacion.titulo,
        moduloTema: req.evaluacion.modulo_tema,
        notaMinima: req.evaluacion.nota_minima,
        tiempoLimiteMin: req.evaluacion.tiempo_limite_min,
        iniciadaEn: new Date().toISOString(),
        preguntas: sinRespuestas(req.evaluacion.preguntas),
      },
    });
  } catch (error) {
    console.error('[evaluaciones.detalleParaTomar]', error);
    res.status(500).json({ success: false, error: 'No se pudo cargar la evaluación' });
  }
};

/** POST /api/evaluaciones/:evaluacionId/responder  Body: { respuestas: [{preguntaId, opcionElegida}] } */
exports.responder = async (req, res) => {
  try {
    if (!req.evaluacion.activa) {
      return res.status(400).json({ success: false, error: 'Esta evaluación ya no está activa' });
    }
    if (req.evaluacion.empresa && req.evaluacion.empresa !== req.user.empresa && !esAdministradorEvaluaciones(req.user)) {
      return res.status(403).json({ success: false, error: 'Esta evaluación no corresponde a tu empresa' });
    }
    if (!(await estaAsignado(req.evaluacion.id, req.user.id))) {
      return res.status(403).json({ success: false, error: 'Esta evaluación no está asignada a tu usuario' });
    }
    if (!(await videoCursoCompletado(req.evaluacion.id, req.user.id))) {
      return res.status(403).json({ success: false, error: 'Debes completar el video del curso antes de responder' });
    }

    const respuestas = Array.isArray(req.body.respuestas) ? req.body.respuestas : [];
    const preguntas = req.evaluacion.preguntas;

    const respuestaPorPregunta = new Map(respuestas.map(r => [r.preguntaId, r.opcionElegida]));

    let correctas = 0;
    for (const p of preguntas) {
      if (respuestaPorPregunta.get(p.id) === p.correcta) correctas++;
    }
    const total = preguntas.length;
    const nota = Math.round((correctas / total) * 100);
    const aprobado = nota >= req.evaluacion.nota_minima;

    let intento;
    try {
      const { rows } = await pool.query(
        `INSERT INTO eva_intentos (evaluacion_id, usuario_id, respuestas, total_preguntas, correctas, nota, aprobado)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
         ON CONFLICT (evaluacion_id, usuario_id) DO UPDATE
             SET respuestas      = EXCLUDED.respuestas,
                 total_preguntas = EXCLUDED.total_preguntas,
                 correctas       = EXCLUDED.correctas,
                 nota            = EXCLUDED.nota,
                 aprobado        = EXCLUDED.aprobado,
                 correo_enviado  = false,
                 created_at      = now()
           WHERE eva_intentos.aprobado = false
         RETURNING id, nota, aprobado, created_at`,
        [req.evaluacion.id, req.user.id, JSON.stringify(respuestas), total, correctas, nota, aprobado]
      );
      if (rows.length === 0) {
        return res.status(409).json({ success: false, error: 'Ya aprobaste esta evaluación' });
      }
      intento = rows[0];
    } catch (e) {
      if (e.code === '23505') { // unique_violation → ya la había respondido
        return res.status(409).json({ success: false, error: 'Ya respondiste esta evaluación' });
      }
      throw e;
    }

    // Correo de resultado / certificado — best effort, nunca tumba la respuesta al usuario
    // (req.user solo trae id/usuario/empresa/perfil — nombres/correo se buscan aparte)
    const { rows: userRows } = await pool.query(
      `SELECT correo, usuario, nombres, apellidos FROM usuarios WHERE id = $1`, [req.user.id]
    );
    const datosUsuario = userRows[0] || {};
    const resultadoCorreo = await enviarResultadoEvaluacion({
      correoDestino: datosUsuario.correo,
      nombre: nombreCompleto(datosUsuario),
      tituloEvaluacion: req.evaluacion.titulo,
      moduloTema: req.evaluacion.modulo_tema,
      nota, notaMinima: req.evaluacion.nota_minima,
      aprobado, fecha: intento.created_at, empresa: req.user.empresa,
      areaResponsable: req.evaluacion.area_responsable,
      codigo: codigoCertificado(intento.id, intento.created_at),
    });

    if (resultadoCorreo.ok) {
      await pool.query(`UPDATE eva_intentos SET correo_enviado = true WHERE id = $1`, [intento.id]);
    }

    res.status(201).json({
      success: true,
      data: { nota, aprobado, correctas, total, correoEnviado: resultadoCorreo.ok },
    });
  } catch (error) {
    console.error('[evaluaciones.responder]', error);
    res.status(500).json({ success: false, error: 'No se pudo registrar tu respuesta' });
  }
};

/** GET /api/evaluaciones/:evaluacionId/revision — solo el intento del usuario autenticado */
exports.revisionPropia = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT respuestas, nota, correctas, total_preguntas, aprobado, created_at
         FROM eva_intentos
        WHERE evaluacion_id = $1 AND usuario_id = $2`,
      [req.evaluacion.id, req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, error: 'Primero debes responder esta evaluación' });
    }
    const intento = rows[0];
    const elegidas = new Map((intento.respuestas || []).map((r) => [String(r.preguntaId), Number(r.opcionElegida)]));
    const preguntas = req.evaluacion.preguntas.map((p, indice) => {
      const opcionElegida = elegidas.has(String(p.id)) ? elegidas.get(String(p.id)) : null;
      return {
        id: p.id,
        numero: indice + 1,
        texto: p.texto,
        imagen: p.imagen || null,
        opciones: p.opciones,
        opcionElegida,
        opcionCorrecta: p.correcta,
        esCorrecta: opcionElegida === p.correcta,
      };
    });
    res.json({
      success: true,
      data: {
        evaluacion: { id: req.evaluacion.id, titulo: req.evaluacion.titulo, notaMinima: req.evaluacion.nota_minima },
        resultado: { nota: intento.nota, correctas: intento.correctas, total: intento.total_preguntas, aprobado: intento.aprobado, respondidaEn: intento.created_at },
        preguntas,
      },
    });
  } catch (error) {
    console.error('[evaluaciones.revisionPropia]', error);
    res.status(500).json({ success: false, error: 'No se pudo cargar la revisión' });
  }
};

// ══════════════════════════════════════════════════════════════════════════════
// RESULTADOS (solo creador/admin)
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/evaluaciones/seguimiento — historial consolidado para gestión. */
exports.seguimiento = async (req, res) => {
  try {
    await asegurarAsignaciones();
    const puedeVerTodas = puedeVerTodasEvaluaciones(req.user);
    const { rows } = await pool.query(
      `SELECT e.id AS evaluacion_id, e.titulo, e.modulo_tema, e.nota_minima,
              e.created_at AS cargada_en, i.id AS intento_id, u.id AS usuario_id,
              i.nota, i.correctas, i.total_preguntas, i.aprobado, i.created_at AS respondida_en,
              u.usuario, u.nombres, u.apellidos, u.perfil, u.empresa, u.activo
         FROM eva_evaluaciones e
         JOIN usuarios u ON UPPER(BTRIM(COALESCE(u.activo, ''))) = 'SI'
                        AND ((EXISTS (SELECT 1 FROM eva_evaluacion_usuarios ax WHERE ax.evaluacion_id=e.id)
                              AND EXISTS (SELECT 1 FROM eva_evaluacion_usuarios au WHERE au.evaluacion_id=e.id AND au.usuario_id=u.id))
                             OR (NOT EXISTS (SELECT 1 FROM eva_evaluacion_usuarios ax WHERE ax.evaluacion_id=e.id)
                                 AND (e.empresa IS NULL OR UPPER(u.empresa) = UPPER(e.empresa))))
         LEFT JOIN eva_intentos i ON i.evaluacion_id = e.id AND i.usuario_id = u.id
        WHERE $1::boolean OR e.creado_por = $2
        ORDER BY e.created_at DESC, u.nombres NULLS LAST, u.apellidos NULLS LAST`,
      [puedeVerTodas, req.user.id]
    );
    const agrupadas = new Map();
    for (const r of rows) {
      if (!agrupadas.has(r.evaluacion_id)) agrupadas.set(r.evaluacion_id, {
        id: r.evaluacion_id, titulo: r.titulo, moduloTema: r.modulo_tema,
        notaMinima: r.nota_minima, cargadaEn: r.cargada_en, resultados: [],
      });
      agrupadas.get(r.evaluacion_id).resultados.push({
        id: r.intento_id, usuarioId: r.usuario_id, nombre: nombreCompleto(r),
        usuario: r.usuario, perfil: r.perfil, empresa: r.empresa,
        activo: String(r.activo || '').trim().toUpperCase() === 'SI', nota: r.nota,
        correctas: r.correctas, totalPreguntas: r.total_preguntas,
        aprobado: r.aprobado, respondidaEn: r.respondida_en, respondida: Boolean(r.intento_id),
      });
    }
    res.json({ success: true, data: [...agrupadas.values()] });
  } catch (error) {
    console.error('[evaluaciones.seguimiento]', error);
    res.status(500).json({ success: false, error: 'No se pudo cargar el seguimiento de evaluaciones' });
  }
};

/** GET /api/evaluaciones/:evaluacionId/resultados/:usuarioId/revision */
exports.revisionUsuario = async (req, res) => {
  try {
    const usuarioId = Number(req.params.usuarioId);
    if (!Number.isInteger(usuarioId) || usuarioId <= 0) return res.status(400).json({ success: false, error: 'Usuario inválido' });
    const { rows } = await pool.query(
      `SELECT i.respuestas, i.nota, i.correctas, i.total_preguntas, i.aprobado, i.created_at,
              u.usuario, u.nombres, u.apellidos
         FROM eva_intentos i JOIN usuarios u ON u.id = i.usuario_id
        WHERE i.evaluacion_id = $1 AND i.usuario_id = $2`,
      [req.evaluacion.id, usuarioId]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'No se encontró el intento' });
    const intento = rows[0];
    const elegidas = new Map((intento.respuestas || []).map(r => [String(r.preguntaId), Number(r.opcionElegida)]));
    const preguntas = req.evaluacion.preguntas.map((p, indice) => {
      const opcionElegida = elegidas.has(String(p.id)) ? elegidas.get(String(p.id)) : null;
      return { id: p.id, numero: indice + 1, texto: p.texto, imagen: p.imagen || null,
        opciones: p.opciones, opcionElegida, opcionCorrecta: p.correcta, esCorrecta: opcionElegida === p.correcta };
    });
    res.json({ success: true, data: {
      evaluacion: { id: req.evaluacion.id, titulo: req.evaluacion.titulo, notaMinima: req.evaluacion.nota_minima },
      usuario: { id: usuarioId, nombre: nombreCompleto(intento), usuario: intento.usuario },
      resultado: { nota: intento.nota, correctas: intento.correctas, total: intento.total_preguntas, aprobado: intento.aprobado, respondidaEn: intento.created_at },
      preguntas,
    } });
  } catch (error) {
    console.error('[evaluaciones.revisionUsuario]', error);
    res.status(500).json({ success: false, error: 'No se pudo cargar la revisión del usuario' });
  }
};

/** GET /api/evaluaciones/:evaluacionId/resultados/:usuarioId/certificado */
exports.certificadoUsuario = async (req, res) => {
  try {
    const usuarioId = Number(req.params.usuarioId);
    if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
      return res.status(400).json({ success: false, error: 'Usuario inválido' });
    }
    const { rows } = await pool.query(
      `SELECT i.id, i.nota, i.aprobado, i.created_at,
              u.usuario, u.nombres, u.apellidos, u.empresa
         FROM eva_intentos i
         JOIN usuarios u ON u.id = i.usuario_id
        WHERE i.evaluacion_id = $1 AND i.usuario_id = $2`,
      [req.evaluacion.id, usuarioId]
    );
    if (!rows.length) return res.status(404).json({ success: false, error: 'No se encontró el intento' });
    const intento = rows[0];
    if (!intento.aprobado) {
      return res.status(409).json({ success: false, error: 'El certificado solo está disponible para evaluaciones aprobadas' });
    }

    const html = plantillaCertificado({
      nombre: nombreCompleto(intento),
      tituloEvaluacion: req.evaluacion.titulo,
      moduloTema: req.evaluacion.modulo_tema,
      nota: intento.nota,
      fecha: intento.created_at,
      empresa: intento.empresa,
      areaResponsable: req.evaluacion.area_responsable,
      codigo: codigoCertificado(intento.id, intento.created_at),
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline');
    res.send(html);
  } catch (error) {
    console.error('[evaluaciones.certificadoUsuario]', error);
    res.status(500).json({ success: false, error: 'No se pudo generar el certificado' });
  }
};

/** GET /api/evaluaciones/:evaluacionId/resultados */
exports.resultados = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT i.id, i.usuario_id, i.nota, i.correctas, i.total_preguntas, i.aprobado,
              i.correo_enviado, i.created_at,
              u.usuario, u.nombres, u.apellidos, u.perfil, u.empresa
         FROM eva_intentos i
         JOIN usuarios u ON u.id = i.usuario_id
        WHERE i.evaluacion_id = $1
        ORDER BY i.nota DESC, i.created_at ASC`,
      [req.evaluacion.id]
    );

    res.json({
      success: true,
      data: {
        evaluacion: {
          id: req.evaluacion.id, titulo: req.evaluacion.titulo,
          notaMinima: req.evaluacion.nota_minima, totalPreguntas: req.evaluacion.preguntas.length,
        },
        intentos: rows.map(r => ({
          id: r.id, usuarioId: r.usuario_id, nombre: nombreCompleto(r),
          usuario: r.usuario, perfil: r.perfil, empresa: r.empresa,
          nota: r.nota, correctas: r.correctas, totalPreguntas: r.total_preguntas,
          aprobado: r.aprobado, correoEnviado: r.correo_enviado, respondidaEn: r.created_at,
        })),
      },
    });
  } catch (error) {
    console.error('[evaluaciones.resultados]', error);
    res.status(500).json({ success: false, error: 'No se pudieron cargar los resultados' });
  }
};

/** GET /api/evaluaciones/:evaluacionId/resultados/exportar — descarga .xlsx */
exports.exportarResultados = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT i.nota, i.correctas, i.total_preguntas, i.aprobado, i.created_at,
              u.usuario, u.nombres, u.apellidos, u.perfil, u.empresa
         FROM eva_intentos i
         JOIN usuarios u ON u.id = i.usuario_id
        WHERE i.evaluacion_id = $1
        ORDER BY i.nota DESC`,
      [req.evaluacion.id]
    );

    const datos = rows.map(r => ({
      Nombre: nombreCompleto(r),
      Usuario: r.usuario,
      Perfil: r.perfil,
      Empresa: r.empresa,
      Nota: r.nota,
      Correctas: `${r.correctas}/${r.total_preguntas}`,
      Resultado: r.aprobado ? 'APROBADO' : 'REPROBADO',
      Fecha: new Date(r.created_at).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }),
    }));

    const libro = XLSX.utils.book_new();
    const pagina = XLSX.utils.json_to_sheet(
      datos.length > 0 ? datos : [{ Nombre: '', Usuario: '', Perfil: '', Empresa: '', Nota: '', Correctas: '', Resultado: '', Fecha: '' }]
    );
    pagina['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(libro, pagina, 'Resultados');

    const buffer = XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
    const archivo = `${req.evaluacion.titulo.replace(/[^\w\sáéíóúñÁÉÍÓÚÑ-]/g, '_').slice(0, 60)}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(archivo)}"`);
    res.send(buffer);
  } catch (error) {
    console.error('[evaluaciones.exportarResultados]', error);
    res.status(500).json({ success: false, error: 'No se pudo generar el Excel' });
  }
};
