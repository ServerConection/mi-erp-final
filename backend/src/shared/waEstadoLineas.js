// src/shared/waEstadoLineas.js
// ============================================================
// Estado de las lineas de WhatsApp cuando hay mas de un proceso sobre la misma
// base (erp-wabot + otro servicio, o un backend corriendo en una PC).
//
// Cada linea viva tiene un lease en wa_line_locks (ver lineLock.service.js). Aqui
// se usa para que un proceso NO toque el estado de las lineas que atiende otro, y
// para que el proceso que si las tiene corrija lo que otro haya pisado.
// ============================================================
'use strict';

const pool = require('../config/db');
const { OWNER } = require('../services/lineLock.service');

/** Ids de lineas con lease vigente de OTRA instancia. Si no se puede leer, conjunto vacio (como antes). */
async function lineasDeOtraInstancia(db = pool) {
  try {
    const { rows } = await db.query(
      'SELECT line_id::text AS id FROM wa_line_locks WHERE expires_at > NOW() AND owner <> $1', [OWNER]);
    return new Set(rows.map((r) => r.id));
  } catch (e) {
    console.warn('[WA] No se pudieron leer los leases de lineas:', e.message);
    return new Set();
  }
}

/** Las lineas conectadas en ESTE proceso deben figurar 'connected' en la base. Devuelve cuantas corrigio. */
async function corregirEstados(manager, db = pool) {
  const ids = Object.entries(manager?.getAllStatuses?.() || {})
    .filter(([, v]) => v.status === 'connected').map(([id]) => id);
  if (!ids.length) return 0;
  const r = await db.query(
    `UPDATE lines SET status = 'connected', updated_at = NOW()
      WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND status IS DISTINCT FROM 'connected' RETURNING id`, [ids]);
  return r.rows.length;
}

module.exports = { lineasDeOtraInstancia, corregirEstados };
