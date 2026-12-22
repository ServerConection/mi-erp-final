'use strict';
/**
 * Reglas del chat de regularizaciones (Backoffice <-> asesor).
 *
 * El ESTADO de la venta sigue siendo envios_ventas.estatus_regularizacion y solo
 * lo cambia PUT /api/backoffice/:id. Aqui unicamente se LEE: comisiones e
 * indicadores no dependen de nada de este archivo.
 */
const { normalizarAsesorExpr } = require('./normalizarAsesor');
const { esPorRegularizarVelsa, esPorRegularizarVelsaExpr } = require('./vistaAsesorPeriodo');

const PERFILES_BACKOFFICE = new Set(['ADMINISTRADOR', 'ATC']);
const PERFILES_MANDO = new Set(['SUPERVISOR', 'GERENCIA', 'GERENTE', 'ANALISTA']);
const PERFILES_ASESOR = new Set(['USUARIO', 'ASESOR']);
const EMPRESAS = new Set(['NOVONET', 'VELSA', 'SEMILLERO']);
// Sala de Socket.IO que reciben solo los perfiles de Backoffice.
const SALA_BACKOFFICE = 'backoffice:atc';

/** gestion = ATC/Admin · lectura = mandos · propio = asesor · ninguno = sin acceso */
function alcanceDe(usuario) {
  const perfil = String(usuario?.perfil || '').trim().toUpperCase();
  if (PERFILES_BACKOFFICE.has(perfil)) return 'gestion';
  if (PERFILES_MANDO.has(perfil)) return 'lectura';
  if (PERFILES_ASESOR.has(perfil)) return 'propio';
  return 'ninguno';
}

const ladoDe = (alcance) => (alcance === 'gestion' ? 'ATC' : alcance === 'propio' ? 'ASESOR' : null);

// Mismo alcance historico que Backoffice (FECHA_MINIMA_BACKOFFICE): lo que ATC no
// puede abrir ni cambiar alla, tampoco se conversa aqui.
const FECHA_MINIMA = '2026-06-01';
const fechaRegEC = (col) => `(CASE WHEN ${col}::text ~ '^\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}(:?\\d{2})?)$'
  THEN ((${col}::text)::timestamptz AT TIME ZONE 'America/Guayaquil')::date::text
  ELSE LEFT(${col}::text, 10) END)`;

const porRegularizarExpr = (alias = 'ev') => esPorRegularizarVelsaExpr(`${alias}.estatus_regularizacion`);

/** Una venta es del asesor si la registro, lleva su codigo o es el responsable en Bitrix. */
function esDelAsesorExpr({ id, codigo, usuario, nombre }) {
  return `(
    ev.usuario_id::text = ${id}::text
    OR UPPER(TRIM(ev.codigo_asesor)) IN (NULLIF(UPPER(TRIM(${codigo})), ''), NULLIF(UPPER(TRIM(${usuario})), ''))
    OR EXISTS (
      SELECT 1 FROM public.bitrix_webhook_leads bwl
       WHERE BTRIM(bwl.bitrix_id::text) = BTRIM(ev.id_bitrix::text)
         AND bwl.empresa IN ('novonet', LOWER(TRIM(ev.distribuidor_autorizado)))
         AND NULLIF(UPPER(TRIM(${nombre})), '') = ${normalizarAsesorExpr('bwl.responsible')}
    )
  )`;
}

/** Columna del tablero. Se deduce del estado real y del ultimo mensaje: nada que se pueda desincronizar. */
function etapaDe(caso) {
  if (!esPorRegularizarVelsa(caso.estatus_regularizacion)) return 'REGULARIZADO';
  return caso.ultimo_lado === 'ASESOR' ? 'RESPUESTA_ASESOR' : 'SIGUE_POR_REGULARIZAR';
}

const ms = (v) => { const n = v ? new Date(v).getTime() : NaN; return Number.isNaN(n) ? null : n; };

/** Desde cuando espera la tarjeta en su columna. */
function esperaDesde(caso) {
  const etapa = etapaDe(caso);
  if (etapa === 'RESPUESTA_ASESOR') return caso.respuesta_desde;
  if (etapa === 'REGULARIZADO') return caso.ultimo_en;
  return caso.fecha_regularizacion_atc || caso.fecha_registro_sistema;
}

/** Siempre de la mas antigua a la mas nueva; las que no tienen fecha van al final. */
function ordenarPorAntiguedad(casos) {
  return [...casos].sort((a, b) => (ms(esperaDesde(a)) ?? Infinity) - (ms(esperaDesde(b)) ?? Infinity)
    || Number(a.id) - Number(b.id) || 0);
}

module.exports = {
  PERFILES_BACKOFFICE, EMPRESAS, SALA_BACKOFFICE, FECHA_MINIMA,
  alcanceDe, ladoDe, fechaRegEC, porRegularizarExpr, esDelAsesorExpr,
  esPorRegularizar: esPorRegularizarVelsa, etapaDe, esperaDesde, ordenarPorAntiguedad,
};
