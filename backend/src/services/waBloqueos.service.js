/**
 * Registro de números bloqueados por WhatsApp (código 403) — 2026-12-18
 *
 * La tabla la crea el propio backend la primera vez que se necesita (mismo
 * patrón que accesos_modulos en wa_uso.controller.js), así no hace falta
 * ejecutar migraciones a mano en la base de datos.
 *
 *   wa_bloqueos
 *     numero        → número de la línea bloqueada (solo dígitos)
 *     asesor_id     → dueño de la línea (lines.created_by) al momento del bloqueo
 *     empresa       → empresa del asesor al momento del bloqueo
 *     origen        → 'en_vivo'   = guardado por BaileysManager al recibir el 403
 *                     'historico' = recuperado de proxy_puertos_quemados
 *                                   (solo líneas con proxy; la fecha es cuando se
 *                                   retiró la IP, aproximada al bloqueo real)
 *
 * Para borrar el historial de prueba:
 *   DELETE FROM public.wa_bloqueos WHERE origen = 'historico';
 *
 * Bloqueos TEMPORALES (código 402) — 2026-12-21
 *   WhatsApp restringe la cuenta por unas horas. Llega como <failure reason="402"
 *   expire="<unix>" code="<motivo>">; Baileys lo entrega en lastDisconnect.error
 *   con output.statusCode = 402 y data = esos atributos.
 *
 *   wa_bloqueos_temporales (una fila por bloqueo, no por cada aviso de WhatsApp)
 *     bloqueado_en  → cuándo llegó el primer 402 de ese bloqueo
 *     hasta         → hora de fin informada por WhatsApp (NULL si no la envió)
 *     motivo_codigo → código de motivo de WhatsApp (atributo "code")
 *     avisos        → cuántos 402 llegaron durante el mismo bloqueo
 *   Usa los mismos nombres de columna que wa_bloqueos (numero, asesor_id,
 *   empresa, bloqueado_en) para compartir los filtros del reporte.
 */
const { query } = require('../config/db');

let tablaLista = null;

async function crearTablaYCargarHistorial() {
  await query(`
    CREATE TABLE IF NOT EXISTS public.wa_bloqueos (
      id           BIGSERIAL PRIMARY KEY,
      line_id      UUID,
      numero       VARCHAR(30),
      asesor_id    INTEGER,
      empresa      VARCHAR(30),
      codigo       INTEGER NOT NULL DEFAULT 403,
      origen       VARCHAR(12) NOT NULL DEFAULT 'en_vivo',
      bloqueado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_wa_bloqueos_fecha  ON public.wa_bloqueos (bloqueado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_bloqueos_asesor ON public.wa_bloqueos (asesor_id, bloqueado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_bloqueos_numero ON public.wa_bloqueos (numero);

    CREATE TABLE IF NOT EXISTS public.wa_bloqueos_temporales (
      id            BIGSERIAL PRIMARY KEY,
      line_id       UUID,
      numero        VARCHAR(30),
      asesor_id     INTEGER,
      empresa       VARCHAR(30),
      motivo_codigo INTEGER,
      bloqueado_en  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      hasta         TIMESTAMPTZ,
      ultimo_aviso  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      avisos        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_wa_btemp_fecha  ON public.wa_bloqueos_temporales (bloqueado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_btemp_asesor ON public.wa_bloqueos_temporales (asesor_id, bloqueado_en DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_btemp_linea  ON public.wa_bloqueos_temporales (line_id, bloqueado_en DESC);
  `);

  // Historial: IPs retiradas por bloqueo real. NOT EXISTS evita duplicar
  // filas si el servidor se reinicia y la carga vuelve a correr.
  try {
    await query(`
      INSERT INTO public.wa_bloqueos (line_id, numero, asesor_id, empresa, codigo, origen, bloqueado_en)
      SELECT q.line_id,
             NULLIF(regexp_replace(COALESCE(l.phone_number, ''), '\\D', '', 'g'), ''),
             l.created_by,
             NULLIF(UPPER(BTRIM(COALESCE(u.empresa, ''))), ''),
             403, 'historico', q.quemado_at
      FROM public.proxy_puertos_quemados q
      LEFT JOIN public.lines    l ON l.id = q.line_id
      LEFT JOIN public.usuarios u ON u.id = l.created_by
      WHERE q.motivo = 'bloqueado_403'
        AND NOT EXISTS (
          SELECT 1 FROM public.wa_bloqueos b
          WHERE b.origen = 'historico'
            AND b.line_id IS NOT DISTINCT FROM q.line_id
            AND b.bloqueado_en = q.quemado_at
        )
    `);
  } catch (e) {
    // Si la tabla de IPs no existe en este entorno, el módulo sigue funcionando sin historial.
    console.warn('[wa-bloqueos] No se pudo cargar el historial:', e.message);
  }
}

// Se ejecuta una sola vez por proceso; si falla, se reintenta en la siguiente llamada.
function asegurarTablaBloqueos() {
  if (!tablaLista) {
    tablaLista = crearTablaYCargarHistorial().catch((e) => { tablaLista = null; throw e; });
  }
  return tablaLista;
}

// Guarda un bloqueo en vivo. Nunca lanza error: un fallo aquí no debe
// interrumpir el manejo de la desconexión en BaileysManager.
async function registrarBloqueo(lineId, codigo = 403) {
  try {
    await asegurarTablaBloqueos();
    await query(`
      INSERT INTO public.wa_bloqueos (line_id, numero, asesor_id, empresa, codigo, origen, bloqueado_en)
      SELECT l.id,
             NULLIF(regexp_replace(COALESCE(l.phone_number, ''), '\\D', '', 'g'), ''),
             l.created_by,
             NULLIF(UPPER(BTRIM(COALESCE(u.empresa, ''))), ''),
             $2, 'en_vivo', NOW()
      FROM public.lines l
      LEFT JOIN public.usuarios u ON u.id = l.created_by
      WHERE l.id = $1
    `, [lineId, codigo]);
  } catch (e) {
    console.warn(`[wa-bloqueos] No se pudo registrar el bloqueo de la línea ${lineId}:`, e.message);
  }
}

// Hora de fin que manda WhatsApp en el atributo "expire" (segundos Unix).
// Devuelve null si no viene o no es una fecha razonable (hasta 1 año).
function horaFinBloqueo(datos) {
  const seg = Number(datos?.expire);
  if (!Number.isFinite(seg) || seg <= 0) return null;
  const fecha = new Date(seg * 1000);
  const ahora = Date.now();
  if (fecha.getTime() < ahora - 7 * 86400000 || fecha.getTime() > ahora + 366 * 86400000) return null;
  return fecha;
}

// Registra un bloqueo temporal (402). Si la línea ya tiene un bloqueo vigente
// (sin fecha de fin y de las últimas 48 h, o con fin aún no vencido), suma el
// aviso a ese mismo bloqueo en vez de crear otro. Nunca lanza error.
// Devuelve la hora de fin conocida (Date) o null.
async function registrarBloqueoTemporal(lineId, datos = {}) {
  const hasta = horaFinBloqueo(datos);
  const motivo = Number.isFinite(Number(datos?.code)) ? Number(datos.code) : null;
  try {
    await asegurarTablaBloqueos();
    const actual = await query(`
      UPDATE public.wa_bloqueos_temporales
         SET avisos = avisos + 1, ultimo_aviso = NOW(),
             hasta = COALESCE($2::timestamptz, hasta),
             motivo_codigo = COALESCE($3, motivo_codigo)
       WHERE id = (
         SELECT id FROM public.wa_bloqueos_temporales
          WHERE line_id = $1
            AND ((hasta IS NULL AND bloqueado_en > NOW() - INTERVAL '48 hours')
                 OR hasta > NOW() - INTERVAL '10 minutes')
          ORDER BY bloqueado_en DESC LIMIT 1)
      RETURNING hasta`, [lineId, hasta, motivo]);
    if (actual.rows.length) return actual.rows[0].hasta || hasta;

    await query(`
      INSERT INTO public.wa_bloqueos_temporales (line_id, numero, asesor_id, empresa, motivo_codigo, hasta)
      SELECT l.id,
             NULLIF(regexp_replace(COALESCE(l.phone_number, ''), '\\D', '', 'g'), ''),
             l.created_by,
             NULLIF(UPPER(BTRIM(COALESCE(u.empresa, ''))), ''),
             $2, $3
      FROM public.lines l
      LEFT JOIN public.usuarios u ON u.id = l.created_by
      WHERE l.id = $1
    `, [lineId, motivo, hasta]);
  } catch (e) {
    console.warn(`[wa-bloqueos] No se pudo registrar el bloqueo temporal de la línea ${lineId}:`, e.message);
  }
  return hasta;
}

module.exports = { asegurarTablaBloqueos, registrarBloqueo, registrarBloqueoTemporal, horaFinBloqueo };
