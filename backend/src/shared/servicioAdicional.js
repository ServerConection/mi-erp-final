// ─────────────────────────────────────────────────────────────────────────────
// SERVICIO ADICIONAL FACTURADO (2026-12-17)
// ─────────────────────────────────────────────────────────────────────────────
// El indicador "Servicios adicionales" contaba cualquier venta con
// servicio_empaquetado, que es lo que YA VIENE INCLUIDO en el plan (Netlife
// Play, Extender, Assistance Pro, NetlifeCam...). Casi todas las ventas lo
// tienen, por eso salía ~99%.
//
// Un servicio adicional es lo que se FACTURA APARTE. Según el mapeo confirmado
// (ver shared/detalleJotformEnviosVentas.js) vive en envios_ventas.tipo_contrato.
// Se busca por id de Bitrix y empresa; EXISTS evita duplicar filas.
// No cuentan los valores que significan "no tiene" (NO, NINGUNO, N/A, SIN ...).
// ─────────────────────────────────────────────────────────────────────────────

const DISTRIBUIDOR = { novonet: 'NOVONET', velsa: 'VELSA' };

/**
 * Condición SQL: la venta tiene un servicio adicional facturado.
 * @param {'novonet'|'velsa'} empresa
 * @param {string} idBitrixExpr expresión SQL con el id de Bitrix de la fila
 */
function tieneServicioAdicionalExpr(empresa, idBitrixExpr) {
  const distribuidor = DISTRIBUIDOR[empresa];
  if (!distribuidor) throw new Error(`Empresa inválida: ${empresa}`);
  return `EXISTS (
    SELECT 1 FROM public.envios_ventas ev_sa
    WHERE BTRIM(ev_sa.id_bitrix::text) = BTRIM((${idBitrixExpr})::text)
      AND ev_sa.distribuidor_autorizado = '${distribuidor}'
      AND ev_sa.estatus_envio IS DISTINCT FROM 'BORRADOR'
      AND NULLIF(BTRIM(ev_sa.tipo_contrato), '') IS NOT NULL
      AND UPPER(BTRIM(ev_sa.tipo_contrato)) !~ '^(NO|NINGUNO|NINGUNA|N/?A|SIN( .*)?|-+|0)$'
  )`;
}

module.exports = { tieneServicioAdicionalExpr };
