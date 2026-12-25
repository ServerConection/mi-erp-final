// src/routes/botAtc.routes.js
// ============================================================
// BOT ATC (piloto) — configuracion desde el ERP (solo ADMINISTRADOR).
//
// GET  /api/bot-atc/config        mensajes, segundos y etapas
// PUT  /api/bot-atc/config        { modo: recomendar|aplicar, pregunta, plantilla, segundos, reinicio_horas, etapa_atc }
// GET  /api/bot-atc/etapas        etapas del pipeline NOVONET en Bitrix
// GET  /api/bot-atc/lineas        lineas de WABOT y si el bot ATC esta activo
// PUT  /api/bot-atc/lineas/:id    { activo, horario_inicio, horario_fin }
// GET  /api/bot-atc/sesiones      chats filtrados (?dias=7&estado=ATC) + resumen
// GET  /api/bot-atc/sesiones/:id/mensajes   mensajes del chat
// ============================================================
'use strict';

const express = require('express');
const pool = require('../config/db');
const { verificarToken, soloAdmin } = require('../middleware/auth');
const atc = require('../services/botAtc.service');
const bot = require('../services/botVendedor.service');

const router = express.Router();
router.use(verificarToken, require('../shared/waAccesoEmpresa').soloWabotTotal);

const ok = (res, data) => res.json({ success: true, data });
const fallo = (res, e, status = 500) => {
  if (status >= 500) console.error('[BOT-ATC]', e?.message || e);
  res.status(status).json({ success: false, error: e?.message || String(e) });
};

router.get('/config', async (_req, res) => {
  try {
    const cfg = await atc.leerConfig(true);
    const datos = {};
    for (const k of Object.keys(atc.DEFECTOS)) datos[k] = cfg[k];
    const est = await pool.query(`SELECT valor, actualizado_en FROM public.batc_config WHERE clave = 'saliente_estado'`);
    datos.saliente_estado = est.rows[0] || null;
    ok(res, datos);
  } catch (e) { fallo(res, e); }
});

router.put('/config', async (req, res) => {
  try {
    const b = req.body || {};
    const valores = {};
    for (const k of Object.keys(atc.DEFECTOS)) if (b[k] !== undefined) valores[k] = String(b[k]).slice(0, /variantes|mensajes|opciones_texto|recordatorio_opcion/.test(k) ? 20000 : 4000); // las variantes pasan de 4000
    for (const k of ['pregunta', 'plantilla']) if (valores[k] !== undefined && !valores[k].trim()) return fallo(res, new Error(`El mensaje "${k}" no puede quedar vacío`), 400);
    if (valores.modo !== undefined && !['recomendar', 'aplicar'].includes(valores.modo)) return fallo(res, new Error('Modo inválido'), 400);
    if (valores.saliente_linea !== undefined) {
      const ids = valores.saliente_linea.split(',').map((x) => x.trim()).filter(Boolean);
      if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) return fallo(res, new Error('Línea inválida'), 400);
      // Se descartan las lineas borradas: no salen en la pantalla y no habria como desmarcarlas.
      const { rows: vivas } = await pool.query('SELECT id::text AS id FROM lines WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [ids]);
      const existe = new Set(vivas.map((l) => l.id));
      valores.saliente_linea = [...new Set(ids.map((x) => x.toLowerCase()))].filter((x) => existe.has(x)).join(',');
    }
    for (const k of ['saliente_inicio', 'saliente_fin']) {
      if (valores[k] !== undefined && (bot.aMinutos(valores[k]) === null || bot.aMinutos(valores[k]) >= 1440)) return fallo(res, new Error('Hora inválida, usa HH:MM'), 400);
    }
    for (const [k, min, max] of [['saliente_intervalo', 0, 600], ['saliente_max', 1, 5000]]) {
      if (valores[k] !== undefined) {
        const n = parseInt(valores[k], 10);
        if (!(n >= min && n <= max)) return fallo(res, new Error(`${k} debe estar entre ${min} y ${max}`), 400);
        valores[k] = String(n);
      }
    }
    if (valores.saliente_fuente !== undefined && !['bolsa', 'novonet', 'contacto_nuevo'].includes(valores.saliente_fuente)) return fallo(res, new Error('Fuente inválida'), 400);
    if (valores.saliente_activo !== undefined) valores.saliente_activo = String(valores.saliente_activo === 'true');
    if (valores.solo_primer_mensaje !== undefined) valores.solo_primer_mensaje = String(valores.solo_primer_mensaje === 'true');
    if (valores.exigir_opcion !== undefined) valores.exigir_opcion = String(valores.exigir_opcion === 'true');
    for (const [k, min, max] of [['recordatorios_max', 0, 10], ['silencio_dias', 1, 30], ['recordatorio_seg', 15, 300], ['ventana_min', 1, 60]]) {
      if (valores[k] !== undefined) {
        const n = parseInt(valores[k], 10);
        if (!(n >= min && n <= max)) return fallo(res, new Error(`Valor fuera de rango (${min} a ${max})`), 400);
        valores[k] = String(n);
      }
    }
    for (const k of ['seg_vl_activo', 'seg_gd_activo']) if (valores[k] !== undefined) valores[k] = String(valores[k] === 'true');
    for (const k of ['seg_vl_desde', 'seg_gd_desde']) if (valores[k] !== undefined && !['bot', 'asesor'].includes(valores[k])) return fallo(res, new Error('Línea de envío inválida'), 400);
    for (const [k, min, max] of [['seg_max', 1, 5000], ['seg_vl_horas', 1, 720], ['seg_vl_silencio_min', 0, 10080], ['seg_gd_espera_min', 0, 1440], ['seg_gd_ventana_horas', 1, 168]]) {
      if (valores[k] !== undefined) {
        const n = parseInt(valores[k], 10);
        if (!(n >= min && n <= max)) return fallo(res, new Error(`Valor fuera de rango (${min} a ${max})`), 400);
        valores[k] = String(n);
      }
    }
    if (valores.saliente_plantilla !== undefined) valores.saliente_plantilla = String(valores.saliente_plantilla !== 'false');
    if (valores.segundos !== undefined) {
      const n = parseInt(valores.segundos, 10);
      if (!(n >= 30 && n <= 600)) return fallo(res, new Error('Los segundos deben estar entre 30 y 600'), 400);
      valores.segundos = String(n);
    }
    if (valores.reinicio_horas !== undefined) {
      const n = parseInt(valores.reinicio_horas, 10);
      if (!(n >= 1 && n <= 720)) return fallo(res, new Error('Las horas deben estar entre 1 y 720'), 400);
      valores.reinicio_horas = String(n);
    }
    await atc.guardarConfig(valores, req.user?.usuario);
    ok(res, { guardado: true });
  } catch (e) { fallo(res, e); }
});

router.get('/seguimientos', async (req, res) => {
  try {
    const dias = Math.min(90, Math.max(1, parseInt(req.query.dias, 10) || 7));
    const esc = require('../services/botAtcSeguimientos.service');
    const escenario = esc.ESCENARIOS.includes(req.query.escenario) ? req.query.escenario : null;
    ok(res, await esc.listar({ dias, escenario }));
  } catch (e) { fallo(res, e); }
});

router.get('/etapas', async (_req, res) => {
  try { ok(res, (await atc.etapasBitrix()).sort((a, b) => a.orden - b.orden)); }
  catch (e) { fallo(res, e); }
});

router.get('/lineas', async (_req, res) => {
  try {
    await atc.asegurarTablas();
    const { rows } = await pool.query(
      `SELECT l.id, l.name, l.phone_number, l.status,
              COALESCE(a.activo, FALSE) AS bot_activo, a.horario_inicio, a.horario_fin, a.actualizado_por, a.actualizado_en
         FROM lines l LEFT JOIN public.batc_lineas a ON a.line_id = l.id
        ORDER BY COALESCE(a.activo, FALSE) DESC, l.name`);
    ok(res, rows);
  } catch (e) { fallo(res, e); }
});

router.put('/lineas/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fallo(res, new Error('Línea inválida'), 400);
    const existe = await pool.query('SELECT 1 FROM lines WHERE id = $1', [id]);
    if (!existe.rows.length) return fallo(res, new Error('La línea no existe'), 404);
    const hora = (v) => {
      const t = String(v ?? '').trim();
      if (!t) return null;
      if (bot.aMinutos(t) === null || bot.aMinutos(t) >= 24 * 60) throw Object.assign(new Error('Hora inválida, usa HH:MM'), { status: 400 });
      return t.padStart(5, '0');
    };
    const inicio = hora(req.body?.horario_inicio);
    const fin = hora(req.body?.horario_fin);
    if ((inicio && !fin) || (!inicio && fin)) return fallo(res, new Error('Indica hora de inicio y de fin, o deja ambas vacías'), 400);
    await atc.asegurarTablas();
    await pool.query(
      `INSERT INTO public.batc_lineas (line_id, activo, horario_inicio, horario_fin, actualizado_por, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (line_id) DO UPDATE SET activo = EXCLUDED.activo, horario_inicio = EXCLUDED.horario_inicio,
         horario_fin = EXCLUDED.horario_fin, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = NOW()`,
      [id, req.body?.activo === true || req.body?.activo === 'true', inicio, fin, req.user?.usuario || null]);
    atc.invalidarLineas();
    ok(res, { actualizado: true });
  } catch (e) { fallo(res, e, e.status || 500); }
});

router.get('/sesiones', async (req, res) => {
  try {
    await atc.asegurarTablas();
    const dias = Math.min(90, Math.max(1, parseInt(req.query.dias, 10) || 7));
    const estado = ['POR_ENVIAR', 'PENDIENTE', 'EVALUANDO', 'ATC', 'VENTAS', 'NO_DETECTADO', 'ENVIADO', 'OMITIDO', 'ERROR'].includes(req.query.estado) ? req.query.estado : null;
    const filas = await pool.query(
      `SELECT s.id, s.conversation_id, s.estado, s.metodo, s.respuesta, s.telefono, s.bitrix_id,
              s.etapa_objetivo, s.etapa_anterior, s.etapa_estado, s.etapa_detalle, s.inicio, s.resuelto_en,
              s.recomendacion, s.confianza, s.motivo, s.modo, s.textos, s.origen, s.enviado_en, s.opcion, s.opcion_en, s.recordatorios,
              EXTRACT(EPOCH FROM (s.resuelto_en - s.inicio))::int AS segundos,
              l.name AS linea, COALESCE(c.name, '') AS cliente
         FROM public.batc_sesiones s
         LEFT JOIN lines l ON l.id = s.line_id
         LEFT JOIN conversations cv ON cv.id = s.conversation_id
         LEFT JOIN contacts c ON c.id = cv.contact_id
        WHERE s.inicio > NOW() - ($1 || ' days')::interval AND ($2::text IS NULL OR s.estado = $2)
        ORDER BY s.inicio DESC LIMIT 500`, [String(dias), estado]);
    const resumen = await pool.query(
      `SELECT estado, COUNT(*)::int AS n FROM public.batc_sesiones
        WHERE inicio > NOW() - ($1 || ' days')::interval GROUP BY estado`, [String(dias)]);
    const r = { total: 0, ATC: 0, VENTAS: 0, NO_DETECTADO: 0, PENDIENTE: 0, POR_ENVIAR: 0, ERROR: 0, OPCION_1: 0, OPCION_2: 0 };
    for (const x of resumen.rows) { r[x.estado] = x.n; r.total += x.n; }
    // Respuestas 1 / 2 a la pregunta obligatoria.
    const op = await pool.query(
      `SELECT opcion, COUNT(*)::int AS n FROM public.batc_sesiones
        WHERE inicio > NOW() - ($1 || ' days')::interval AND opcion IN ('1', '2') GROUP BY opcion`, [String(dias)]).catch(() => ({ rows: [] }));
    for (const x of op.rows) r[`OPCION_${x.opcion}`] = x.n;
    ok(res, { resumen: r, sesiones: filas.rows });
  } catch (e) { fallo(res, e); }
});

router.get('/sesiones/:id/mensajes', async (req, res) => {
  try {
    const { rows: s } = await pool.query('SELECT conversation_id, line_id, telefono, inicio FROM public.batc_sesiones WHERE id = $1', [Number(req.params.id) || 0]);
    if (!s.length) return fallo(res, new Error('No existe'), 404);
    if (!s[0].conversation_id && s[0].telefono) {
      // Bolsa/saliente: el chat se enlaza cuando el cliente responde; antes se busca por linea + telefono.
      const c = await pool.query(
        `SELECT id FROM conversations WHERE line_id = $1
            AND RIGHT(regexp_replace(wa_number, '\\D', '', 'g'), 9) = RIGHT($2, 9)
          ORDER BY last_msg_at DESC NULLS LAST LIMIT 1`, [s[0].line_id, String(s[0].telefono)]);
      if (!c.rows.length) return ok(res, []);
      s[0].conversation_id = c.rows[0].id;
    }
    const { rows } = await pool.query(
      `SELECT direction, type, content, timestamp, COALESCE(metadata->>'bot_atc', '') = 'true' AS bot_atc,
              COALESCE(metadata->>'bot_vendedor', '') = 'true' AS bot_vendedor
         FROM messages WHERE conversation_id = $1 AND timestamp > $2::timestamptz - INTERVAL '1 minute'
        ORDER BY timestamp LIMIT 60`, [s[0].conversation_id, s[0].inicio]);
    ok(res, rows);
  } catch (e) { fallo(res, e); }
});

module.exports = router;
