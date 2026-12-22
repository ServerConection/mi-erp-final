// src/services/botAtcSeguimientos.service.js
// ============================================================
// BOT ATC — Seguimientos automaticos (dic 2026). Retoma conversaciones que el
// asesor dejo caer, en dos escenarios configurables desde el modulo Bot ATC:
//
//   volver_a_llamar  Deal en "Volver a llamar", creado hace mas de N horas, con
//                    chat por WhatsApp (ultimo mensaje del asesor sin respuesta, o
//                    mensaje del cliente sin contestar) y el chat quieto M minutos.
//   gestion_diaria   Deal en "Gestion diaria": paso la fecha y hora de concretar
//                    mas X minutos y el asesor no escribio por WhatsApp desde entonces.
//
// Cada escenario elige desde que linea sale: la del bot (lineas elegidas en
// "Primer mensaje") o la del asesor (la del chat de WABOT del deal).
// Un solo mensaje por deal y escenario (en gestion diaria, por fecha concretar).
// Todo nace apagado. Nunca lanza errores hacia el bot ATC.
// ============================================================
'use strict';

const pool = require('../config/db');
const { bitrixCallNovonet } = require('./bitrix.service');

const ESCENARIOS = ['volver_a_llamar', 'gestion_diaria'];
const TZ_OFFSET = '-05:00'; // Ecuador, sin horario de verano

const normalizar = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9ñ\s/]/g, ' ').replace(/\s+/g, ' ').trim();

function normalizarTelefono(valor) {
  let d = String(valor || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '593' + d.slice(1);
  else if (d.length === 9 && d.startsWith('9')) d = '593' + d;
  return /^593\d{9}$/.test(d) ? d : null;
}

/**
 * "Fecha concretar" llega de Bitrix como texto. Acepta ISO y dd.mm.aaaa /
 * dd/mm/aaaa / dd-mm-aaaa con hora opcional (hh:mm[:ss] [am|pm]). Hora de Ecuador.
 * Sin hora => 09:00. Devuelve Date o null.
 */
function parseFechaConcretar(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(t)) { const d = new Date(t); return isNaN(d) ? null : d; }
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  let y, mo, dd, h, mi;
  if (m) { [, y, mo, dd, h, mi] = m; }
  else {
    m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?\s?m\.?)?)?$/i.exec(t);
    if (!m) return null;
    let ap; [, dd, mo, y, h, mi, ap] = m;
    if (h !== undefined && ap) {
      h = Number(h) % 12 + (/^p/i.test(ap) ? 12 : 0);
    }
  }
  const pad = (v) => String(v).padStart(2, '0');
  const hh = h === undefined ? '09' : pad(h); const mm = mi === undefined ? '00' : pad(mi);
  if (Number(mo) < 1 || Number(mo) > 12 || Number(dd) < 1 || Number(dd) > 31 || Number(hh) > 23) return null;
  const d = new Date(`${y}-${pad(mo)}-${pad(dd)}T${hh}:${mm}:00${TZ_OFFSET}`);
  return isNaN(d) ? null : d;
}

function variantes(texto) {
  return String(texto || '').split(/^\s*---+\s*$/m).map((x) => x.trim()).filter(Boolean);
}

function cfgEscenario(cfg, esc) {
  const p = esc === 'volver_a_llamar' ? 'seg_vl_' : 'seg_gd_';
  const num = (k, def, min, max) => Math.min(max, Math.max(min, parseInt(cfg[p + k], 10) || def));
  return {
    escenario: esc,
    activo: cfg[p + 'activo'] === 'true',
    desde: cfg[p + 'desde'] === 'bot' ? 'bot' : 'asesor',
    etapas: String(cfg[p + 'etapas'] || '').split(',').map(normalizar).filter(Boolean),
    mensajes: variantes(cfg[p + 'mensajes']),
    horas: num('horas', 5, 1, 720),              // volver a llamar: antiguedad minima del deal
    silencioMin: num('silencio_min', 60, 0, 10080), // volver a llamar: chat quieto
    esperaMin: num('espera_min', 60, 0, 1440),   // gestion diaria: minutos tras fecha concretar
    ventanaHoras: num('ventana_horas', 24, 1, 168), // gestion diaria: hasta cuando se intenta
  };
}

let tablas = null;
function asegurarTabla() {
  if (!tablas) {
    tablas = pool.query(`
      CREATE TABLE IF NOT EXISTS public.batc_seguimientos (
        id BIGSERIAL PRIMARY KEY,
        escenario TEXT NOT NULL,
        empresa TEXT NOT NULL,
        bitrix_id TEXT NOT NULL,
        referencia TEXT NOT NULL DEFAULT '',
        asesor TEXT,
        etapa TEXT,
        desde TEXT,
        line_id UUID,
        telefono TEXT,
        estado TEXT NOT NULL DEFAULT 'POR_ENVIAR',   -- POR_ENVIAR | ESPERA | ENVIADO | OMITIDO | ERROR
        detalle TEXT,
        mensaje TEXT,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        enviado_en TIMESTAMPTZ,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE UNIQUE INDEX IF NOT EXISTS batc_seguimientos_uq ON public.batc_seguimientos (escenario, empresa, bitrix_id, referencia);
      CREATE INDEX IF NOT EXISTS batc_seguimientos_estado_idx ON public.batc_seguimientos (estado, creado_en);
    `).catch((e) => { tablas = null; throw e; });
  }
  return tablas;
}

// Ultimos mensajes por deal en WABOT (sin contar los del propio bot).
async function mensajesWabot(ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(`
    SELECT c.bitrix_deal_id::text AS id,
           MAX(m.timestamp) FILTER (WHERE m.direction = 'in') AS cliente,
           MAX(m.timestamp) FILTER (WHERE m.direction = 'out' AND COALESCE(m.metadata->>'bot_atc','') <> 'true'
                                     AND COALESCE(m.metadata->>'bot_vendedor','') <> 'true') AS asesor
      FROM conversations c JOIN messages m ON m.conversation_id = c.id
     WHERE c.bitrix_deal_id::text = ANY($1)
     GROUP BY c.bitrix_deal_id`, [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

const max = (...f) => f.filter(Boolean).map((x) => new Date(x)).reduce((a, b) => (!a || b > a ? b : a), null);

/** Leads que cumplen la regla del escenario. Funcion pura sobre filas ya leidas (probable en pruebas). */
function evaluar(esc, lead, wabot, ahora = new Date()) {
  const ultCliente = max(lead.ultimo_mensaje_cliente_at, wabot?.cliente);
  const ultAsesor = max(lead.ultimo_mensaje_asesor_at, wabot?.asesor);
  if (esc.escenario === 'volver_a_llamar') {
    if (!lead.fecha_creacion || ahora - new Date(lead.fecha_creacion) < esc.horas * 3600e3) return null;
    const ultimo = max(ultCliente, ultAsesor);
    if (!ultimo) return null; // sin chat: no hay conversacion que retomar
    if (ahora - ultimo < esc.silencioMin * 60e3) return null; // el chat sigue vivo
    const motivo = ultAsesor && (!ultCliente || ultAsesor >= ultCliente)
      ? 'El cliente no respondió al último mensaje del asesor'
      : 'El cliente escribió y el asesor no respondió';
    return { referencia: '', motivo };
  }
  const conc = parseFechaConcretar(lead.fecha_concretar);
  if (!conc) return null;
  const desde = conc.getTime() + esc.esperaMin * 60e3;
  if (ahora.getTime() < desde || ahora.getTime() > conc.getTime() + esc.ventanaHoras * 3600e3) return null;
  if (ultAsesor && ultAsesor >= conc) return null; // el asesor ya retomo
  return { referencia: lead.fecha_concretar.trim(), motivo: `Sin gestión del asesor desde la fecha concretar (${lead.fecha_concretar.trim()})` };
}

async function detectar(esc) {
  const patrones = esc.etapas.map((e) => e.split(' ')[0]).filter(Boolean);
  if (!patrones.length) return 0;
  const { rows } = await pool.query(`
    SELECT l.empresa, l.id_bitrix::text AS id_bitrix, l.etapa_nombre, l.fecha_creacion, l.asesor_nombre,
           l.ultimo_mensaje_cliente_at, l.ultimo_mensaje_asesor_at,
           w.fecha_concretar
      FROM contactabilidad_leads l
      LEFT JOIN bitrix_webhook_leads w ON w.bitrix_id::text = l.id_bitrix::text AND LOWER(w.empresa) = LOWER(l.empresa)
     WHERE l.fecha_creacion > NOW() - INTERVAL '45 days'
       AND translate(lower(l.etapa_nombre), 'áéíóúü', 'aeiouu') ~ $1 -- sin tildes: "GESTIÓN DIARIA"
       AND NOT EXISTS (SELECT 1 FROM public.batc_seguimientos s
                        WHERE s.escenario = $2 AND s.empresa = l.empresa AND s.bitrix_id = l.id_bitrix::text
                          AND ($2 <> 'gestion_diaria' OR s.referencia = COALESCE(TRIM(w.fecha_concretar), '')))
     ORDER BY l.fecha_creacion DESC LIMIT 400`, [patrones.join('|'), esc.escenario]);
  const candidatos = rows.filter((r) => esc.etapas.includes(normalizar(r.etapa_nombre)));
  const wa = await mensajesWabot(candidatos.map((r) => r.id_bitrix));
  let nuevos = 0;
  for (const lead of candidatos) {
    const r = evaluar(esc, lead, wa.get(lead.id_bitrix));
    if (!r) continue;
    const ins = await pool.query(
      `INSERT INTO public.batc_seguimientos (escenario, empresa, bitrix_id, referencia, asesor, etapa, desde, detalle)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
      [esc.escenario, lead.empresa, lead.id_bitrix, r.referencia, lead.asesor_nombre, lead.etapa_nombre, esc.desde, r.motivo]);
    nuevos += ins.rows.length;
  }
  return nuevos;
}

// Chat de WABOT mas reciente del deal (linea del asesor y numero del cliente).
async function chatDelDeal(bitrixId) {
  const { rows } = await pool.query(
    `SELECT c.line_id::text AS line_id, c.wa_number FROM conversations c JOIN lines l ON l.id = c.line_id
      WHERE c.bitrix_deal_id::text = $1 AND l.deleted_at IS NULL
      ORDER BY c.last_msg_at DESC NULLS LAST LIMIT 1`, [String(bitrixId)]);
  return rows[0] || null;
}

async function telefonoDelDeal(s) {
  const chat = await chatDelDeal(s.bitrix_id);
  const t = normalizarTelefono(chat?.wa_number);
  if (t) return t;
  const { rows } = await pool.query(
    `SELECT phone FROM bitrix_webhook_leads WHERE bitrix_id::text = $1 AND LOWER(empresa) = LOWER($2)
        AND NULLIF(BTRIM(phone), '') IS NOT NULL ORDER BY updated_at DESC NULLS LAST LIMIT 1`, [s.bitrix_id, s.empresa]).catch(() => ({ rows: [] }));
  return normalizarTelefono(rows[0]?.phone);
}

// El deal debe seguir en la etapa del escenario al momento de enviar (Bitrix manda).
async function sigueEnEtapa(s, esc, etapasBitrix) {
  try {
    const deal = (await bitrixCallNovonet('crm.deal.get', { id: s.bitrix_id })).result;
    if (!deal) return false;
    const etapa = (await etapasBitrix(deal.CATEGORY_ID)).find((e) => e.id === deal.STAGE_ID);
    return !!etapa && esc.etapas.includes(normalizar(etapa.nombre));
  } catch (e) {
    console.warn(`[BOT-ATC-SEG] deal ${s.bitrix_id}: no se pudo validar la etapa:`, e.message);
    return null; // se reintenta luego
  }
}

let pos = { volver_a_llamar: 0, gestion_diaria: 0 };
const ultimoEnvioLinea = new Map();
let ultimaDeteccion = 0;

async function marcar(id, estado, detalle, extra = {}) {
  await pool.query(
    `UPDATE public.batc_seguimientos SET estado = $2, detalle = COALESCE($3, detalle), line_id = COALESCE($4::uuid, line_id),
            telefono = COALESCE($5, telefono), mensaje = COALESCE($6, mensaje),
            enviado_en = CASE WHEN $2 = 'ENVIADO' THEN NOW() ELSE enviado_en END, actualizado_en = NOW()
      WHERE id = $1`, [id, estado, detalle ? String(detalle).slice(0, 300) : null, extra.lineId || null, extra.telefono || null, extra.mensaje || null]);
}

/**
 * Llamado por el bot ATC en cada revision (cada 10 s). Detecta cada minuto y envia
 * como maximo un mensaje por vuelta, respetando horario, pausa por linea y tope diario.
 */
async function tick(cfg, gestor, { etapasBitrix, enviar, enHorario }) {
  const escs = ESCENARIOS.map((e) => cfgEscenario(cfg, e));
  const activos = escs.filter((e) => e.activo && e.etapas.length && e.mensajes.length);
  if (!activos.length || !gestor) return;
  await asegurarTabla();
  if (!enHorario(cfg.saliente_inicio, cfg.saliente_fin)) return;

  if (Date.now() - ultimaDeteccion > 60 * 1000) {
    ultimaDeteccion = Date.now();
    for (const esc of activos) {
      try { const n = await detectar(esc); if (n) console.log(`[BOT-ATC-SEG] ${n} lead(s) nuevos para ${esc.escenario}`); }
      catch (e) { console.error(`[BOT-ATC-SEG] deteccion ${esc.escenario}:`, e.message); }
    }
  }

  const tope = Math.max(1, parseInt(cfg.seg_max, 10) || 100);
  const hoy = await pool.query(
    `SELECT COUNT(*)::int n FROM public.batc_seguimientos WHERE estado = 'ENVIADO'
        AND enviado_en > date_trunc('day', NOW() AT TIME ZONE 'America/Guayaquil') AT TIME ZONE 'America/Guayaquil'`);
  if (hoy.rows[0].n >= tope) return;

  const { rows } = await pool.query(
    `SELECT * FROM public.batc_seguimientos WHERE estado IN ('POR_ENVIAR', 'ESPERA') AND escenario = ANY($1)
        AND creado_en > NOW() - INTERVAL '2 days' AND actualizado_en < NOW() - INTERVAL '50 seconds'
      ORDER BY (estado = 'POR_ENVIAR') DESC, creado_en LIMIT 5`, [activos.map((e) => e.escenario)]);
  for (const s of rows) {
    const esc = activos.find((e) => e.escenario === s.escenario);
    const pausa = cfg.salienteIntervalo * 1000;
    const libre = (l) => gestor.getStatus(l) === 'connected' && Date.now() - (ultimoEnvioLinea.get(l) || 0) >= pausa;

    let linea; let destino;
    if (esc.desde === 'asesor') {
      const chat = await chatDelDeal(s.bitrix_id);
      if (!chat) { await marcar(s.id, 'OMITIDO', 'El deal no tiene chat en WABOT con el asesor'); continue; }
      if (gestor.getStatus(chat.line_id) !== 'connected') { await marcar(s.id, 'ESPERA', 'La línea del asesor no está conectada'); continue; }
      if (!libre(chat.line_id)) continue;
      linea = chat.line_id; destino = chat.wa_number;
    } else {
      linea = cfg.salienteLineas.filter(libre).sort((a, b) => (ultimoEnvioLinea.get(a) || 0) - (ultimoEnvioLinea.get(b) || 0))[0];
      if (!cfg.salienteLineas.length) { await marcar(s.id, 'ESPERA', 'No hay líneas del bot elegidas en "Primer mensaje"'); continue; }
      if (!linea) continue;
      destino = await telefonoDelDeal(s);
      if (!destino) { await marcar(s.id, 'OMITIDO', 'Sin teléfono válido del cliente'); continue; }
    }

    const etapaOk = await sigueEnEtapa(s, esc, etapasBitrix);
    if (etapaOk === null) { await marcar(s.id, 'ESPERA', 'No se pudo validar la etapa en Bitrix'); continue; }
    if (!etapaOk) { await marcar(s.id, 'OMITIDO', 'El deal ya cambió de etapa'); continue; }

    const texto = esc.mensajes[pos[esc.escenario]++ % esc.mensajes.length];
    ultimoEnvioLinea.set(linea, Date.now());
    try {
      await enviar(gestor, linea, destino, texto, { seguimiento: esc.escenario });
      await marcar(s.id, 'ENVIADO', null, { lineId: linea, telefono: String(destino).replace(/\D/g, ''), mensaje: texto });
      console.log(`[BOT-ATC-SEG] ${esc.escenario}: mensaje enviado al deal ${s.bitrix_id} (línea ${esc.desde})`);
    } catch (e) {
      await marcar(s.id, 'ERROR', e.message);
      console.error(`[BOT-ATC-SEG] no se pudo escribir al deal ${s.bitrix_id}:`, e.message);
    }
    return; // un mensaje por vuelta
  }
}

async function listar({ dias = 7, escenario = null } = {}) {
  await asegurarTabla();
  const { rows } = await pool.query(
    `SELECT s.*, l.name AS linea FROM public.batc_seguimientos s LEFT JOIN lines l ON l.id = s.line_id
      WHERE s.creado_en > NOW() - ($1 || ' days')::interval AND ($2::text IS NULL OR s.escenario = $2)
      ORDER BY s.creado_en DESC LIMIT 500`, [String(dias), escenario]);
  const resumen = { ENVIADO: 0, ESPERA: 0, POR_ENVIAR: 0, OMITIDO: 0, ERROR: 0 };
  for (const r of rows) resumen[r.estado] = (resumen[r.estado] || 0) + 1;
  return { resumen, filas: rows };
}

module.exports = { tick, listar, asegurarTabla, ESCENARIOS, _evaluar: evaluar, _parseFechaConcretar: parseFechaConcretar, _cfgEscenario: cfgEscenario };
