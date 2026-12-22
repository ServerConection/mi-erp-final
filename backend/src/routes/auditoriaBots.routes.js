// src/routes/auditoriaBots.routes.js
// ============================================================
// AUDITORIA DE BOTS (dic 2026) — revisar los chats donde intervino un bot
// (Bot ATC: primer mensaje / seguimientos, y Bot Vendedor IA).
// Solo lectura sobre WhatsApp: no envia ni cambia nada en los chats; lo unico
// que guarda es la calificacion y el comentario del auditor.
// Acceso: ADMINISTRADOR y ANALISTA. Telefonos enmascarados salvo ADMINISTRADOR.
//
// GET /api/auditoria-bots/chats?dias=7&bot=&revision=&q=
// GET /api/auditoria-bots/chats/:id
// PUT /api/auditoria-bots/chats/:id/revision  { calificacion, comentario }
// GET /api/auditoria-bots/resumen?dias=7
// ============================================================
'use strict';

const express = require('express');
const pool = require('../config/db');
const { verificarToken } = require('../middleware/auth');

const router = express.Router();
const PERFILES = ['ADMINISTRADOR', 'ANALISTA'];
// Usuarios que auditan aunque su perfil no sea ANALISTA.
const USUARIOS_EXTRA = ['jasimbana'];
const CALIFICACIONES = ['correcto', 'mejorar', 'error'];

router.use(verificarToken, (req, res, next) => {
  if (!PERFILES.includes(String(req.user?.perfil || '').toUpperCase())
      && !USUARIOS_EXTRA.includes(String(req.user?.usuario || '').trim().toLowerCase())) {
    return res.status(403).json({ success: false, error: 'Solo administración y analistas pueden auditar los bots' });
  }
  next();
});

const ok = (res, data) => res.json({ success: true, data });
const fallo = (res, e, status = 500) => {
  if (status >= 500) console.error('[AUDITORIA-BOTS]', e?.message || e);
  res.status(status).json({ success: false, error: e?.message || String(e) });
};
const esAdmin = (req) => String(req.user?.perfil || '').toUpperCase() === 'ADMINISTRADOR';
const enmascarar = (tel) => {
  const d = String(tel || '').replace(/\D/g, '');
  return d.length > 6 ? `${d.slice(0, 3)}${'•'.repeat(d.length - 6)}${d.slice(-3)}` : (d ? '•••' : '');
};

let tabla = null;
function asegurarTabla() {
  if (!tabla) {
    tabla = pool.query(`
      CREATE TABLE IF NOT EXISTS public.auditoria_bots_revision (
        conversation_id UUID PRIMARY KEY,
        calificacion TEXT NOT NULL,
        comentario TEXT,
        revisado_por TEXT,
        revisado_en TIMESTAMPTZ NOT NULL DEFAULT NOW());
    `).catch((e) => { tabla = null; throw e; });
  }
  return tabla;
}

// Autor de cada mensaje saliente segun la marca que dejan los bots.
const AUTOR_SQL = `CASE
  WHEN m.direction = 'in' THEN 'cliente'
  WHEN m.metadata->>'seguimiento' IS NOT NULL THEN 'bot_atc_seguimiento'
  WHEN m.metadata->>'bot_atc' = 'true' THEN 'bot_atc'
  WHEN m.metadata->>'bot_vendedor' = 'true' THEN 'bot_vendedor'
  ELSE 'asesor' END`;

// Líneas de los bots: TODOS los chats de estas líneas entran a la auditoría,
// aunque el bot no haya escrito (lo que conversa la línea completa).
//  - Bot ATC: batc_config.saliente_linea (lista separada por comas).
//  - Bot Vendedor: tabla bv_lineas.
// Si alguna tabla no existe todavía, esa lista queda vacía.
async function lineasBots() {
  const atc = await pool.query(`SELECT valor FROM public.batc_config WHERE clave = 'saliente_linea'`)
    .then((r) => String(r.rows[0]?.valor || '').split(',').map((x) => x.trim()).filter(Boolean)).catch(() => []);
  const vendedor = await pool.query('SELECT line_id::text AS id FROM public.bv_lineas')
    .then((r) => r.rows.map((x) => x.id)).catch(() => []);
  return { atc, vendedor };
}

// Conversaciones a auditar en la ventana: con mensajes de bots o de una línea de bot.
const CONV_BOT_SQL = `
      conv_bot AS (
        SELECT m.conversation_id,
               BOOL_OR(m.metadata->>'bot_atc' = 'true') OR BOOL_OR(c.line_id::text = ANY($5::text[])) AS atc,
               BOOL_OR(m.metadata->>'bot_vendedor' = 'true') OR BOOL_OR(c.line_id::text = ANY($6::text[])) AS vendedor,
               BOOL_OR(m.metadata->>'seguimiento' IS NOT NULL) AS seguimiento,
               (ARRAY_AGG(m.metadata->>'seguimiento') FILTER (WHERE m.metadata->>'seguimiento' IS NOT NULL))[1] AS caso
          FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE m.timestamp > NOW() - ($1 || ' days')::interval
           AND ((m.direction = 'out' AND (m.metadata->>'bot_atc' = 'true' OR m.metadata->>'bot_vendedor' = 'true'))
                OR c.line_id::text = ANY($5::text[]) OR c.line_id::text = ANY($6::text[]))
         GROUP BY m.conversation_id)`;

const dias = (q) => Math.min(60, Math.max(1, parseInt(q, 10) || 7));

router.get('/chats', async (req, res) => {
  try {
    await asegurarTabla();
    const bot = ['atc', 'vendedor'].includes(req.query.bot) ? req.query.bot : null;
    const revision = ['sin', ...CALIFICACIONES].includes(req.query.revision) ? req.query.revision : null;
    const q = String(req.query.q || '').trim().slice(0, 60);
    const lb = await lineasBots();
    const { rows } = await pool.query(`
      WITH ${CONV_BOT_SQL}
      SELECT c.id, c.wa_number, c.bitrix_deal_id, l.name AS linea, cb.atc, cb.vendedor, cb.seguimiento, cb.caso,
             s.inicio, s.ultimo, s.msgs_cliente, s.msgs_bot, s.msgs_asesor, s.ultimo_mensaje, s.ultimo_autor,
             r.calificacion, r.comentario, r.revisado_por, r.revisado_en
        FROM conv_bot cb
        JOIN conversations c ON c.id = cb.conversation_id
        LEFT JOIN lines l ON l.id = c.line_id
        LEFT JOIN public.auditoria_bots_revision r ON r.conversation_id = c.id
        CROSS JOIN LATERAL (
          SELECT MIN(m.timestamp) AS inicio, MAX(m.timestamp) AS ultimo,
                 COUNT(*) FILTER (WHERE m.direction = 'in')::int AS msgs_cliente,
                 COUNT(*) FILTER (WHERE m.metadata->>'bot_atc' = 'true' OR m.metadata->>'bot_vendedor' = 'true')::int AS msgs_bot,
                 COUNT(*) FILTER (WHERE m.direction = 'out' AND COALESCE(m.metadata->>'bot_atc','') <> 'true'
                                   AND COALESCE(m.metadata->>'bot_vendedor','') <> 'true')::int AS msgs_asesor,
                 (ARRAY_AGG(COALESCE(NULLIF(m.content, ''), '[' || m.type || ']') ORDER BY m.timestamp DESC))[1] AS ultimo_mensaje,
                 (ARRAY_AGG(${AUTOR_SQL} ORDER BY m.timestamp DESC))[1] AS ultimo_autor
            FROM messages m WHERE m.conversation_id = c.id) s
       WHERE ($2::text IS NULL OR ($2 = 'atc' AND cb.atc) OR ($2 = 'vendedor' AND cb.vendedor))
         AND ($3::text IS NULL OR ($3 = 'sin' AND r.calificacion IS NULL) OR r.calificacion = $3)
         AND ($4 = '' OR c.bitrix_deal_id::text = $4 OR l.name ILIKE '%' || $4 || '%'
              OR RIGHT(regexp_replace(COALESCE(c.wa_number, ''), '\\D', '', 'g'), 4) = RIGHT($4, 4) AND LENGTH($4) >= 4 AND $4 ~ '^[0-9]+$')
       ORDER BY s.ultimo DESC
       LIMIT 300`, [String(dias(req.query.dias)), bot, revision, q, lb.atc, lb.vendedor]);
    const admin = esAdmin(req);
    ok(res, rows.map((r) => ({ ...r, telefono: admin ? r.wa_number : enmascarar(r.wa_number), wa_number: undefined })));
  } catch (e) { fallo(res, e); }
});

router.get('/chats/:id', async (req, res) => {
  try {
    await asegurarTabla();
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fallo(res, new Error('Chat inválido'), 400);
    const lb = await lineasBots();
    const bot = await pool.query(
      `SELECT 1 FROM messages WHERE conversation_id = $1 AND (metadata->>'bot_atc' = 'true' OR metadata->>'bot_vendedor' = 'true')
       UNION ALL SELECT 1 FROM conversations WHERE id = $1 AND line_id::text = ANY($2::text[]) LIMIT 1`, [id, [...lb.atc, ...lb.vendedor]]);
    if (!bot.rows.length) return fallo(res, new Error('Este chat no es de un bot'), 404); // solo chats de bots o de sus líneas
    const conv = await pool.query(
      `SELECT c.id, c.wa_number, c.bitrix_deal_id, l.name AS linea, r.calificacion, r.comentario, r.revisado_por, r.revisado_en
         FROM conversations c LEFT JOIN lines l ON l.id = c.line_id
         LEFT JOIN public.auditoria_bots_revision r ON r.conversation_id = c.id WHERE c.id = $1`, [id]);
    const { rows: mensajes } = await pool.query(
      `SELECT m.id, ${AUTOR_SQL} AS autor, m.type, m.content, m.timestamp, m.metadata->>'accion' AS accion, m.metadata->>'seguimiento' AS caso
         FROM messages m WHERE m.conversation_id = $1 ORDER BY m.timestamp ASC LIMIT 500`, [id]);
    const c = conv.rows[0];
    ok(res, { chat: { ...c, telefono: esAdmin(req) ? c.wa_number : enmascarar(c.wa_number), wa_number: undefined }, mensajes });
  } catch (e) { fallo(res, e); }
});

router.put('/chats/:id/revision', async (req, res) => {
  try {
    await asegurarTabla();
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fallo(res, new Error('Chat inválido'), 400);
    const calificacion = String(req.body?.calificacion || '');
    if (!CALIFICACIONES.includes(calificacion)) return fallo(res, new Error('Calificación inválida'), 400);
    const comentario = String(req.body?.comentario || '').trim().slice(0, 2000) || null;
    if (calificacion !== 'correcto' && !comentario) return fallo(res, new Error('Cuenta en un comentario qué debe mejorar el bot'), 400);
    await pool.query(
      `INSERT INTO public.auditoria_bots_revision (conversation_id, calificacion, comentario, revisado_por, revisado_en)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (conversation_id) DO UPDATE SET calificacion = EXCLUDED.calificacion, comentario = EXCLUDED.comentario,
         revisado_por = EXCLUDED.revisado_por, revisado_en = NOW()`,
      [id, calificacion, comentario, req.user?.usuario || null]);
    ok(res, { guardado: true });
  } catch (e) { fallo(res, e); }
});

router.get('/resumen', async (req, res) => {
  try {
    await asegurarTabla();
    const lb = await lineasBots();
    const { rows } = await pool.query(`
      WITH ${CONV_BOT_SQL}
      SELECT CASE WHEN cb.vendedor THEN 'vendedor' ELSE 'atc' END AS bot, COALESCE(r.calificacion, 'sin') AS calificacion, COUNT(*)::int AS n
        FROM conv_bot cb LEFT JOIN public.auditoria_bots_revision r ON r.conversation_id = cb.conversation_id
       WHERE $2::int IS NULL AND $3::int IS NULL AND $4::int IS NULL
       GROUP BY 1, 2`, [String(dias(req.query.dias)), null, null, null, lb.atc, lb.vendedor]);
    const base = () => ({ total: 0, sin: 0, correcto: 0, mejorar: 0, error: 0 });
    const out = { atc: base(), vendedor: base() };
    for (const r of rows) { out[r.bot][r.calificacion] += r.n; out[r.bot].total += r.n; }
    const { rows: ultimos } = await pool.query(
      `SELECT r.conversation_id AS id, r.calificacion, r.comentario, r.revisado_por, r.revisado_en, l.name AS linea, c.bitrix_deal_id
         FROM public.auditoria_bots_revision r JOIN conversations c ON c.id = r.conversation_id LEFT JOIN lines l ON l.id = c.line_id
        WHERE r.calificacion <> 'correcto' AND r.revisado_en > NOW() - ($1 || ' days')::interval
        ORDER BY r.revisado_en DESC LIMIT 30`, [String(dias(req.query.dias))]);
    ok(res, { porBot: out, hallazgos: ultimos });
  } catch (e) { fallo(res, e); }
});

module.exports = router;
