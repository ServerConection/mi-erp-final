/**
 * KPI COMERCIAL — NOVONET
 *
 * Arma las tablas "KPI por Supervisor" y "KPI por Asesor" con la estructura
 * que definió gerencia (Excel dato.xlsx): cada indicador con su Pto (meta) y
 * su Real.
 *
 * FUENTES
 *   Lado Bitrix  → public.vw_bitrix_novonet   (webhook, tiempo real)
 *   Lado Jotform → columnas j_* de esa misma vista
 *   Metas        → public.metas_asesor
 *   Supervisor   → public.empleados (por nombre exacto, codigo = mes)
 *
 * DEFINICIONES (dadas por el usuario, 2026-08)
 *   N Leads Total      = leads creados en el rango
 *   N Leads Gestion    = toda etapa salvo familias no gestionables centralizadas
 *   % Gest vs Totales  = gestion / total
 *   Efect. vs Leads    = Ingresos JOT v?lidos / total
 *   Efect. vs Gestion  = Ingresos JOT v?lidos / gestion
 *   Descarte %         = Descarte / gestion      ← sobre GESTIONABLES, no total
 *   Ingresos CRM       = cantidad en etapa Venta Subida
 *   Ingresos Jot       = registros Jotform creados en el rango
 *   ACTIVA MES         = activo + activación en rango + registro Jotform en rango
 *   ACTIVAS BACK       = activas totales - activa mes
 *   ACTIVAS TOTALES    = activo + activación en rango   (= mes + backlog)
 *   Tasa Activación    = activa mes (sin backlog) / ingresos Jot
 *   % 3ra Edad         = ventas 3ra edad / ingresos Jot
 *
 * NOTA: los nombres de asesor vienen con distintas escrituras (el webhook usa
 * Mixed Case y mestra MAYUSCULA). Todo se agrupa por UPPER(TRIM(nombre)).
 */

const pool = require('../config/db');
const { esPagoTarjetaSql } = require('../shared/formaPago');
const { filtroOrigenBitrix, dealNovonet } = require('../shared/origenIndicadores');
// Fuente única de verdad de etapas (leads totales / gestionables / descarte):
const {
  sumaReporteExpr, esLeadTotalExpr, esGestionableExpr, esPorRegularizarExpr,
  esIngresoJotformExpr, esIngresoJotformAcidoExpr,
} = require('../shared/etapas');
// Mismo mapa de variantes de nombre que usan las tarjetas de Indicadores y
// Vista Asesor (2026-12-18): sin esto la tabla KPI mostraba variantes como
// "TABANGO LANDCHIMBA" o "GEOVANNY CARVAJAL" y no cuadraba con el resto.
const { normalizarAsesorExpr } = require('../shared/normalizarAsesor');

const errorResponse = (res, etiqueta, err) => {
  console.error(`[KpiComercial][${etiqueta}]`, err.message);
  return res.status(500).json({
    success: false,
    error: process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : err.message,
  });
};

const validarRango = (d, h) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(String(d || '')) || !re.test(String(h || ''))) return null;
  return String(d) <= String(h) ? { desde: d, hasta: h } : null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Normalización de nombre de asesor (FIX 2026-08-27) — mismo problema que en
// indicadoresVelsaMaterialized.controller.js: mb.b_persona_responsable y
// metas_asesor.asesor llegan como texto libre, con variantes de escritura
// para la MISMA persona (nombre corto vs nombre legal completo, o espacios/
// caracteres invisibles distintos). Sin esto, "datos" y "metas" agrupaban/
// cruzaban por strings distintos para un mismo asesor y la tabla KPI
// Comercial (Pto/Real) mostraba dos filas partidas para una sola persona
// (ej. "Karina Torres" vs "KARINA MARICELA TORRES AMAGUANA").
// claveAsesorSQL(): clave de agrupación/join, siempre en MAYÚSCULAS (no
// romper metas.persona = datos.persona). nombreAsesorDisplaySQL(): mismo
// merge pero conserva el nombre "bonito" para mostrar en pantalla.
// Agregar aquí nuevos pares (en MAYÚSCULAS) apenas se detecten.
function claveAsesorSQL(campo) {
  const limpio = `UPPER(REGEXP_REPLACE(BTRIM(REPLACE(REPLACE(REPLACE(${campo}::text, CHR(160), ' '), CHR(8203), ''), CHR(65279), '')), '\\s+', ' ', 'g'))`;
  return `
    CASE ${limpio}
      WHEN 'KARINA MARICELA TORRES AMAGUANA' THEN 'KARINA TORRES'
      WHEN 'ROSSANNA MARIBEL ALVARADO CRUZ' THEN 'ROSSANNA ALVARADO'
      WHEN 'DAMIAN ARIEL VIERA JACOME' THEN 'DAMIAN VIERA'
      WHEN 'CHRISTIAN PONCE BAROJA' THEN 'CHRISTIAN PONCE'
      -- VELSA 2026-10: nombres viejos/cortos en Bitrix -> nombre completo
      WHEN 'ALISON CEPEDA' THEN 'ALISSON ABIGAIL CEPEDA BARROSO'
      WHEN 'FERNANDO TARCO' THEN 'BYRON FERNANDO TARCO PILAGUANO'
      WHEN 'SEBASTIAN ECHEVARRIA' THEN 'SEBASTIAN ISRAEL ECHEVERRIA NEPPAS'
      WHEN 'DAVID GUATEMAL' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'ALBERTO DAVID GUATEMAL LECHÓN' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'ALBERTO DAVID GUATEMAL LECHON' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      ELSE ${limpio}
    END`;
}
function nombreAsesorDisplaySQL(campo) {
  const limpio = `REGEXP_REPLACE(BTRIM(REPLACE(REPLACE(REPLACE(${campo}::text, CHR(160), ' '), CHR(8203), ''), CHR(65279), '')), '\\s+', ' ', 'g')`;
  return `
    CASE UPPER(${limpio})
      WHEN 'KARINA MARICELA TORRES AMAGUANA' THEN 'Karina Torres'
      WHEN 'KARINA TORRES' THEN 'Karina Torres'
      WHEN 'ROSSANNA MARIBEL ALVARADO CRUZ' THEN 'Rossanna Alvarado'
      WHEN 'ROSSANNA ALVARADO' THEN 'Rossanna Alvarado'
      WHEN 'DAMIAN ARIEL VIERA JACOME' THEN 'Damian Viera'
      WHEN 'DAMIAN VIERA' THEN 'Damian Viera'
      WHEN 'CHRISTIAN PONCE BAROJA' THEN 'Christian Ponce'
      WHEN 'CHRISTIAN PONCE' THEN 'Christian Ponce'
      WHEN 'ALISON CEPEDA' THEN 'ALISSON ABIGAIL CEPEDA BARROSO'
      WHEN 'FERNANDO TARCO' THEN 'BYRON FERNANDO TARCO PILAGUANO'
      WHEN 'SEBASTIAN ECHEVARRIA' THEN 'SEBASTIAN ISRAEL ECHEVERRIA NEPPAS'
      WHEN 'DAVID GUATEMAL' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'ALBERTO DAVID GUATEMAL LECHÓN' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'ALBERTO DAVID GUATEMAL LECHON' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      ELSE ${limpio}
    END`;
}

// ─────────────────────────────────────────────────────────────────────────────
// ESTADOS DEL BACKOFFICE (2026-10-08) — columnas "STATUS DE CADA RAZÓN" del
// Excel de gerencia. Cuenta los INGRESOS JOT del periodo por estado Netlife
// (j_netlife_estatus_real). El texto se normaliza (sin tildes, espacios ni
// símbolos) para que "FIN DE GESTIÓN" = "FIN DE GESTION" y
// "VENTA PERDIDA/OTRO ASESOR" = "VENTA PERDIDA OTRO ASESOR".
// Lo que no cae en ninguno va a est_otros (se calcula por resta en derivar).
// El frontend (utils/exportarKpiExcel.js) usa las mismas claves est_*.
const ESTADOS_BO = [
  ['est_activo',          ['ACTIVO']],
  ['est_asignado',        ['ASIGNADO']],
  ['est_preservicio',     ['PRESERVICIO']],
  ['est_preplanificado',  ['PREPLANIFICADO', 'PREPLANIIFICADO']],
  ['est_fin_gestion',     ['FINDEGESTION']],
  ['est_desiste',         ['DESISTEDELSERVICIO']],
  ['est_factible',        ['FACTIBLE']],
  ['est_detenido',        ['DETENIDO']],
  ['est_anulado',         ['ANULADO', 'ANULADA']],
  ['est_duplicado',       ['DUPLICADO']],
  ['est_en_verificacion', ['ENVERIFICACION']],
  ['est_venta_perdida',   ['VENTAPERDIDAOTROASESOR']],
  ['est_rechazado',       ['RECHAZADO']],
  ['est_replanificado',   ['REPLANIFICADO']],
  ['est_sin_estado',      ['SINESTADO', '']],
  ['est_eliminado',       ['ELIMINADO']],
  ['est_zona_peligrosa',  ['ZONAPELIGROSA']],
  ['est_fiscalizacion',   ['FISCALIZACION']],
  ['est_incorte',         ['INCORTE', 'ENCORTE']],
];
const ESTADO_NORM_SQL = `REGEXP_REPLACE(TRANSLATE(UPPER(COALESCE(mb.j_netlife_estatus_real::text, '')), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNAEIOUUN'), '[^A-Z]', '', 'g')`;
const SQL_ESTADOS_BO = ESTADOS_BO.map(([campo, valores]) => `
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${ESTADO_NORM_SQL} IN (${valores.map(v => `'${v}'`).join(', ')})
        )                                                  AS ${campo},`).join('');

// ─────────────────────────────────────────────────────────────────────────────
// Consulta base: una fila por ASESOR con todos los reales + sus metas.
// El nivel supervisor se obtiene agregando esta misma base.
// ─────────────────────────────────────────────────────────────────────────────
// __VISTA__      → vw_bitrix_novonet | vw_bitrix_velsa
// __SUPERVISOR__ → cómo se resuelve el supervisor en cada empresa
const SQL_BASE = `
WITH datos AS (
    SELECT
        COALESCE(${claveAsesorSQL('__COL_ASESOR__')}, 'SIN ASIGNAR')          AS persona,
        COALESCE(MIN(${nombreAsesorDisplaySQL('__COL_ASESOR__')}), 'SIN ASIGNAR') AS asesor_display,
        __SUPERVISOR__                                     AS supervisor,

        -- ── Lado Bitrix (por fecha de creación del lead) ──────────────────
        COUNT(DISTINCT mb.b_id) FILTER (
            -- LEADS TOTALES: excluye DUPLICADO / REMARKETING / REGULARIZACION
            -- (shared/etapas.js). Sin esto el denominador de todos los % del
            -- KPI comercial venía inflado.
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${esLeadTotalExpr('mb.b_etapa_de_la_negociacion')}
              AND __DISCRIMINACION__
        )                                                  AS leads_total,

        COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}
              AND __DISCRIMINACION__
        )                                                  AS leads_gestion,

        COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) = 'VENTA SUBIDA'
        )                                                  AS ingresos_crm,

        COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) = 'DESCARTE'
        )                                                  AS descarte_n,

        -- ── Lado Jotform (por fecha de registro / activación) ─────────────
        -- INGRESOS TOTALES JOT: cuenta los registros creados en el rango,
        -- excepto los marcados como DUPLICADO (incluido el typo DUPLLICADO).
        -- La exclusion se basa en el estado Jotform, no en la etapa CRM.
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${ESTADO_NORM_SQL} NOT IN ('DUPLICADO', 'DUPLLICADO')
        )                                                  AS ingresos_jot,

        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${esIngresoJotformExpr('mb.b_etapa_de_la_negociacion', 'mb.j_netlife_estatus_real')}
        )                                                  AS ingresos_jot_efectivo,

        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${esIngresoJotformAcidoExpr('mb.j_netlife_estatus_real')}
        )                                                  AS ingresos_jot_acido,

        -- Estados del backoffice (ver ESTADOS_BO)${SQL_ESTADOS_BO}

        -- ACTIVAS TOTALES: activo + activación dentro del rango
        COUNT(*) FILTER (
            WHERE mb.j_netlife_estatus_real = 'ACTIVO'
              AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)
                  BETWEEN $1::date AND $2::date
        )                                                  AS activas_totales,

        -- ACTIVA MES: además se registró en Jotform dentro del rango.
        -- Es la misma definición usada por las tarjetas de Indicadores.
        COUNT(*) FILTER (
            WHERE mb.j_netlife_estatus_real = 'ACTIVO'
              AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)
                  BETWEEN $1::date AND $2::date
              AND public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
        )                                                  AS activa_mes,

        -- activas_backlog NO se calcula aquí: se deriva como TOTALES − MES
        -- en la función derivar(), para que los tres números siempre cuadren.
        0::int                                             AS activas_backlog,

        -- 3ra Edad (2026-12-16): ventas ACTIVAS del rango con descuento de
        -- tercera edad ("SI", "SÍ" o "...TERCERA EDAD") / ventas ACTIVAS del
        -- rango. Antes solo contaba el literal 'SI POR TERCERA EDAD' (dejaba
        -- fuera la mayoria, que viene como "SÍ") y dividia para ingresos Jot.
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND mb.j_netlife_estatus_real = 'ACTIVO'
              AND (UPPER(BTRIM(COALESCE(mb.j_aplica_descuento_3ra_edad, ''))) LIKE '%TERCERA EDAD%' OR UPPER(BTRIM(COALESCE(mb.j_aplica_descuento_3ra_edad, ''))) IN ('SI', 'SÍ'))
        )                                                  AS tercera_edad_n,
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND mb.j_netlife_estatus_real = 'ACTIVO'
        )                                                  AS activas_jot_n,

        -- Tarjeta: el valor real lleva punto final → 'TARJETA DE CREDITO.'
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${esPagoTarjetaSql('mb.j_forma_pago')}
        )                                                  AS tarjeta_n,

        -- Planes 150/200: ACTIVOS cuyo plan contratado tiene esa velocidad.
        -- El regex evita falsos positivos como "1500" o "2000": exige que
        -- antes y después del número no haya otro dígito.
        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
              AND mb.j_plan_contratado_final ~* '(^|[^0-9])(150|200)([^0-9]|$)'
        )                                                  AS planes_150_200_n,

        COUNT(*) FILTER (
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)
                  BETWEEN $1::date AND $2::date
              AND ${esPorRegularizarExpr('mb.j_estatus_regularizacion')}
        )                                                  AS por_regularizar
        ,COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) ~ '^ATC([ /-]?SOPORTE)?$'
        )                                                  AS atc_n
        ,COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) = 'FUERA DE COBERTURA'
        )                                                  AS fuera_cobertura_n
        ,COUNT(DISTINCT mb.b_id) FILTER (
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) IN ('ZONA PELIGROSA', 'ZONAS PELIGROSAS')
        )                                                  AS zona_peligrosa_n
    FROM __VISTA__ mb
    __JOIN_EMPLEADOS__
    WHERE __FILTROS__
    GROUP BY 1
),
metas AS (
    -- MAX y no SUM: un asesor puede tener varias filas (una por escritura)
    SELECT ${claveAsesorSQL('__COL_ASESOR_META__')}  AS persona,
           MAX(leads_total)     AS m_leads_total,
           MAX(leads_gestion)   AS m_leads_gestion,
           MAX(ingresos_jot)    AS m_ingresos_jot,
           MAX(activas_totales) AS m_activas_totales,
           MAX(pct_efect_leads)     AS m_pct_efect_leads,
           MAX(pct_efect_gestion)   AS m_pct_efect_gestion,
           MAX(pct_descarte)        AS m_pct_descarte,
           MAX(pct_tasa_activacion) AS m_pct_tasa_activacion,
           MAX(pct_tarjeta)         AS m_pct_tarjeta,
           MAX(pct_tercera_edad)    AS m_pct_tercera_edad,
           MAX(pct_planes_150_200)  AS m_pct_planes,
           MAX(NULLIF(BTRIM(asesor), '')) AS m_asesor_display,
           MAX(NULLIF(BTRIM(supervisor), '')) AS m_supervisor,
           MAX(NULLIF(BTRIM(codigo_asesor), '')) AS m_codigo_asesor
    FROM public.metas_asesor
    WHERE empresa = $3 AND activo
      AND anio = EXTRACT(YEAR  FROM $1::date)::int
      AND mes  = EXTRACT(MONTH FROM $1::date)::int
    GROUP BY 1
)
SELECT d.*,
       COALESCE(d.persona, m.persona)            AS persona,
       COALESCE(d.asesor_display, m.m_asesor_display) AS asesor_display,
       COALESCE(d.supervisor, m.m_supervisor, 'SIN ASIGNAR') AS supervisor,
       COALESCE(m.m_leads_total,0)          AS meta_leads_total,
       COALESCE(m.m_leads_gestion,0)        AS meta_leads_gestion,
       COALESCE(m.m_ingresos_jot,0)         AS meta_ingresos_jot,
       COALESCE(m.m_activas_totales,0)      AS meta_activas_totales,
       COALESCE(m.m_pct_efect_leads,0)      AS meta_pct_efect_leads,
       COALESCE(m.m_pct_efect_gestion,0)    AS meta_pct_efect_gestion,
       COALESCE(m.m_pct_descarte,0)         AS meta_pct_descarte,
       COALESCE(m.m_pct_tasa_activacion,0)  AS meta_pct_tasa_activacion,
       COALESCE(m.m_pct_tarjeta,0)          AS meta_pct_tarjeta,
       COALESCE(m.m_pct_tercera_edad,0)     AS meta_pct_tercera_edad,
       COALESCE(m.m_pct_planes,0)           AS meta_pct_planes,
       m.m_supervisor                       AS meta_supervisor,
       m.m_codigo_asesor                    AS codigo_asesor
FROM datos d
__JOIN_METAS__ metas m ON m.persona = d.persona
`;

// Calcula los porcentajes derivados sobre una fila (asesor o supervisor)
const derivar = (f) => {
  const n = (v) => Number(v || 0);
  const pct = (num, den) => (n(den) > 0 ? Number(((n(num) / n(den)) * 100).toFixed(1)) : 0);

  // ACTIVAS TOTALES = todo lo que tiene fecha de activación en el rango
  // ACTIVA MES      = de esas, las registradas en Jotform dentro del rango
  // ACTIVAS BACKLOG = TOTALES − MES  (definición de gerencia, 2026-08)
  // Se calcula por resta y no con su propio FILTER: así los tres siempre
  // cuadran entre sí, en cualquier nivel (asesor, supervisor o total).
  const activasBacklog = Math.max(0, n(f.activas_totales) - n(f.activa_mes));
  // Ingresos JOT cuyo estado no está en ESTADOS_BO
  const estOtros = Math.max(0, n(f.ingresos_jot) - ESTADOS_BO.reduce((acc, [c]) => acc + n(f[c]), 0));

  return {
    ...f,
    activas_backlog: activasBacklog,
    est_otros: estOtros,
    pct_gestion_vs_total: pct(f.leads_gestion, f.leads_total),
    pct_efect_vs_leads:   pct(f.ingresos_jot,  f.leads_total),
    pct_efect_vs_gestion: pct(f.ingresos_jot,  f.leads_gestion),
    pct_efectividad_efectiva: pct(f.ingresos_jot_efectivo, f.leads_gestion),
    pct_efectividad_acida:    pct(f.ingresos_jot_acido,    f.leads_gestion),
    pct_descarte:         pct(f.descarte_n,    f.leads_gestion),
    pct_tasa_activacion:  pct(f.activa_mes, f.ingresos_jot), // activas del mes (sin backlog) / ingresos Jot (2026-10)
    // Tarjeta y planes van sobre INGRESOS JOTFORM del rango; 3ra edad sobre
    // las ventas ACTIVAS del rango (2026-12-16).
    pct_tercera_edad:     pct(f.tercera_edad_n,     f.activas_jot_n),
    pct_tarjeta:          pct(f.tarjeta_n,          f.ingresos_jot),
    pct_planes_150_200:   pct(f.planes_150_200_n,   f.ingresos_jot),
    pct_atc:               pct(f.atc_n,               f.leads_total),
    pct_fuera_cobertura:   pct(f.fuera_cobertura_n,   f.leads_total),
    pct_zona_peligrosa:    pct(f.zona_peligrosa_n,    f.leads_total),
  };
};

const CAMPOS_SUMA = [
  'leads_total', 'leads_gestion', 'ingresos_crm', 'descarte_n', 'ingresos_jot',
  'ingresos_jot_efectivo', 'ingresos_jot_acido',
  'activas_totales', 'activa_mes', 'activas_backlog', 'tercera_edad_n', 'activas_jot_n',
  'tarjeta_n', 'planes_150_200_n', 'por_regularizar', 'atc_n',
  'fuera_cobertura_n', 'zona_peligrosa_n',
  'meta_leads_total', 'meta_leads_gestion', 'meta_ingresos_jot', 'meta_activas_totales',
  ...ESTADOS_BO.map(([c]) => c),
];

// ─────────────────────────────────────────────────────────────────────────────
// RED DE SEGURIDAD (FIX 2026-08-28) — fusion automatica de nombre corto vs.
// nombre legal completo para pares NO listados a mano en claveAsesorSQL.
// claveAsesorSQL ya fusiona los pares confirmados manualmente (Karina Torres,
// Rossanna Alvarado, Damian Viera, Christian Ponce...), pero cada vez que
// aparece un asesor NUEVO escrito de dos formas (ej. "Erick Enriquez" vs
// "Erick Leonel Enriquez Ramirez") hay que agregarlo a mano. Esta funcion
// detecta ese patron automaticamente: dos filas se fusionan si comparten el
// PRIMER token del nombre (primer nombre) Y al menos OTRO token en comun
// (tipicamente el primer apellido), sumando sus campos numericos.
// Riesgo aceptado (decision de negocio, 2026-08-28): si dos asesores REALES
// distintos comparten primer nombre y un apellido, se fusionarian por error
// (caso poco frecuente). Si eso pasa, agregar una excepcion aqui o pedir que
// se corrija el nombre en el origen (Bitrix).
function fusionarPorNombreSimilar(filas, campoNombre, camposSuma) {
  const tokens = (s) => String(s || '').trim().toUpperCase().split(/\s+/).filter(Boolean);
  const grupos = [];
  for (const fila of filas) {
    const tks = tokens(fila[campoNombre]);
    const grupo = tks.length
      ? grupos.find(g => g.tokens[0] === tks[0] && g.tokens.slice(1).some(t => tks.slice(1).includes(t)))
      : null;
    if (grupo) {
      grupo.filas.push(fila);
      if (tks.length > grupo.tokens.length) grupo.tokens = tks; // el nombre mas largo queda como referencia
    } else {
      grupos.push({ tokens: tks, filas: [fila] });
    }
  }
  return grupos.map(g => {
    if (g.filas.length === 1) return g.filas[0];
    // Nombre canonico: el mas largo del grupo (asumimos que es el nombre legal completo).
    const base = g.filas.reduce((a, b) =>
      String(b[campoNombre] || '').length > String(a[campoNombre] || '').length ? b : a);
    const fusion = { ...base };
    const conMeta = g.filas.find(f => f.meta_supervisor);
    if (conMeta && !fusion.meta_supervisor) {
      fusion.meta_supervisor = conMeta.meta_supervisor;
      fusion.supervisor = conMeta.supervisor;
    }
    if (!fusion.codigo_asesor) {
      fusion.codigo_asesor = g.filas.find(f => f.codigo_asesor)?.codigo_asesor || null;
    }
    for (const c of camposSuma) {
      fusion[c] = g.filas.reduce((acc, f) => acc + Number(f[c] || 0), 0);
    }
    return fusion;
  });
}

const compararOrdenFijo = (a, b) => {
  const opciones = { numeric: true, sensitivity: 'base' };
  const porSupervisor = String(a.supervisor || 'SIN ASIGNAR')
    .localeCompare(String(b.supervisor || 'SIN ASIGNAR'), 'es', opciones);
  if (porSupervisor) return porSupervisor;

  const codigoA = String(a.codigo_asesor || '').trim();
  const codigoB = String(b.codigo_asesor || '').trim();
  if (codigoA && codigoB) {
    const porCodigo = codigoA.localeCompare(codigoB, 'es', opciones);
    if (porCodigo) return porCodigo;
  } else if (codigoA || codigoB) {
    return codigoA ? -1 : 1;
  }

  return String(a.nombre || a.asesor_display || '')
    .localeCompare(String(b.nombre || b.asesor_display || ''), 'es', opciones);
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/kpi-comercial?fechaDesde=&fechaHasta=
// Devuelve { supervisores: [...], asesores: [...], total: {...} }
// ─────────────────────────────────────────────────────────────────────────────
async function getKpiComercial(req, res) {
  try {
    const rango = validarRango(req.query.fechaDesde, req.query.fechaHasta);
    if (!rango) {
      return res.status(400).json({
        success: false,
        error: 'fechaDesde y fechaHasta son requeridas en formato YYYY-MM-DD',
      });
    }

    const empresa = String(req.query.empresa || 'NOVONET').toUpperCase() === 'VELSA'
      ? 'VELSA' : 'NOVONET';

    // NOVONET: el supervisor sale de public.empleados (por nombre exacto y mes)
    // VELSA: misma fuente, fecha local y supervisor mensual que el dashboard.
    const cfg = empresa === 'VELSA'
      ? {
          vista: `(SELECT mv.id_crm AS b_id, mv.id_jotform AS j_id_bitrix,
            mv.asesor AS b_persona_responsable, mv.etapa_crm AS b_etapa_de_la_negociacion,
            mv.origen AS b_origen, mv.fecha_creacion_crm::date AS b_creado_el_fecha,
            (mv.fecha_registro_jotform - INTERVAL '5 hours')::date AS j_fecha_registro_sistema,
            mv.fecha_activacion_date AS j_fecha_activacion_netlife,
            mv.fecha_activacion AS fecha_activacion_filtro,
            mv.estado_venta AS j_netlife_estatus_real,
            mv.estado_regularizacion AS j_estatus_regularizacion,
            mv.forma_pago AS j_forma_pago, mv.aplica_descuento AS j_aplica_descuento_3ra_edad,
            CONCAT_WS(' ', mv.plan_casa, mv.plan_pyme, mv.plan_profesional,
                mv.plan_hogar_adulto_mayor, mv.plan_pyme_corp, mv.plan_centro_red_comercial) AS j_plan_contratado_final,
            ${require('./indicadoresVelsaMaterialized.controller').getSupervisorExpr()} AS supervisor
            FROM public.mv_indicadores_velsa_completo mv)`,
          supervisor: `COALESCE(MAX(mb.supervisor), 'SIN ASIGNAR')`,
          joinEmpleados: '',
        }
      : {
          vista: 'public.vw_bitrix_novonet',
          supervisor: `COALESCE(MAX(e.supervisor), 'SIN ASIGNAR')`,
          joinEmpleados: `
            LEFT JOIN LATERAL (
                SELECT e2.supervisor
                FROM public.empleados e2
                WHERE e2.nombre_completo = mb.b_persona_responsable
                ORDER BY
                    CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
                      public.parse_fecha_flex(mb.b_cerrado::text),
                      public.parse_fecha_flex(mb.b_creado_el_fecha::text)
                    ))::text THEN 0 ELSE 1 END,
                    e2.codigo::int DESC
                LIMIT 1
            ) e ON TRUE`,
        };

    const q = req.query;
    // FIX 2026-10-06: si hay metas cargadas para el mes (modulo Carga de metas),
    // el EXCEL manda la asignacion de equipos (NOVONET y VELSA): supervisor = el del
    // Excel; quien no esta en el Excel va a "SIN ASIGNAR". Sin metas del mes,
    // se mantiene el comportamiento anterior (tabla empleados).
    // (2026-10-06) Aplica igual para VELSA.
    let usarMetas = false;
    {
      const { rows: [c] } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM public.metas_asesor
          WHERE empresa = $1 AND activo
            AND anio = EXTRACT(YEAR FROM $2::date)::int
            AND mes  = EXTRACT(MONTH FROM $2::date)::int`, [empresa, rango.desde]);
      usarMetas = c.n > 0;
    }

    const filtrosDeDetalle = [
      'asesor', 'supervisor', 'estadoNetlife', 'etapaJotform',
      'estadoRegularizacion', 'etapaCRM', 'idBitrix', 'gestionables',
      'origen', 'canal', 'fechaActivacionDesde', 'fechaActivacionHasta',
    ];
    // Sin filtros de detalle se completa el resultado con toda la nomina de
    // metas del mes. Asi un asesor con cero movimientos no desaparece al
    // consultar una semana y conserva la misma fila entre periodos.
    const incluirNominaCompleta = usarMetas && !filtrosDeDetalle.some((campo) => {
      const valor = q[campo];
      return Array.isArray(valor) ? valor.length > 0 : valor != null && String(valor).trim() !== '';
    });

    const values = [rango.desde, rango.hasta, empresa];
    const filtros = [
      `(mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
        OR public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
        OR public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $1::date AND $2::date)`];
    const exactos = (col, value) => {
      const lista = (Array.isArray(value) ? value : String(value).split(',')).map(v => v.trim().toUpperCase()).filter(Boolean);
      if (lista.length) { values.push(lista); filtros.push(`UPPER(TRIM(${col})) = ANY($${values.length}::text[])`); }
    };
    const parcial = (col, value) => {
      if (value) { values.push(`%${value}%`); filtros.push(`${col} ILIKE $${values.length}`); }
    };
    if (q.asesor) {
      const col = empresa === 'VELSA'
        ? require('./indicadoresVelsaMaterialized.controller').normalizarAsesorSQL('mb.b_persona_responsable')
        : normalizarAsesorExpr('mb.b_persona_responsable');
      exactos(col, q.asesor);
    }
    // Con metas del mes, el filtro de supervisor se aplica despues (en JS)
    if (!usarMetas) parcial(empresa === 'VELSA' ? 'mb.supervisor' : 'e.supervisor', q.supervisor);
    parcial('mb.j_netlife_estatus_real', q.estadoNetlife);
    parcial('mb.j_netlife_estatus_real', q.etapaJotform);
    parcial('mb.j_estatus_regularizacion', q.estadoRegularizacion);
    if (q.etapaCRM) {
      if (empresa === 'VELSA') parcial('mb.b_etapa_de_la_negociacion', q.etapaCRM);
      else exactos('mb.b_etapa_de_la_negociacion', q.etapaCRM);
    }
    if (q.idBitrix) {
      values.push(String(q.idBitrix));
      filtros.push(`(mb.b_id::text = $${values.length} OR mb.j_id_bitrix::text = $${values.length})`);
    }
    if (q.gestionables === 'si' || q.gestionables === 'no') filtros.push(
      `${q.gestionables === 'no' ? 'NOT ' : ''}${esGestionableExpr('mb.b_etapa_de_la_negociacion')}`);
    const porOrigen = origenes => filtroOrigenBitrix({
      empresa: 'novonet', deal: dealNovonet(), origenes, values,
    }).replace(/^ AND /, '');
    if (q.origen) {
      if (empresa === 'NOVONET') filtros.push(porOrigen(String(q.origen).split(',')));
      else exactos('mb.b_origen', q.origen);
    }
    if (q.canal && empresa === 'NOVONET') {
      const { CANAL_ORIGENES_MAP } = require('./indicadores.controller');
      const origenes = [...new Set(String(q.canal).split(',').flatMap(v => CANAL_ORIGENES_MAP[v.trim()] || [v.trim()]))];
      filtros.push(porOrigen(origenes));
    }
    if (q.fechaActivacionDesde && q.fechaActivacionHasta) {
      values.push(q.fechaActivacionDesde, q.fechaActivacionHasta);
      const fecha = empresa === 'VELSA' ? 'mb.fecha_activacion_filtro::date' : 'public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)';
      filtros.push(`${fecha} BETWEEN $${values.length - 1}::date AND $${values.length}::date`);
    }
    // Usar callbacks: los regex SQL contienen $ seguido de comilla, que
    // String.replace interpreta como un patrón de sustitución ($').
    const sql = SQL_BASE
      .replace('__VISTA__', () => cfg.vista)
      // NOVONET: datos y metas pasan por el mismo normalizador de nombres, así
      // la variante de Bitrix y la del Excel de metas caen en la misma fila.
      .replaceAll('__COL_ASESOR_META__', () => empresa === 'NOVONET' ? normalizarAsesorExpr('asesor') : 'asesor')
      .replaceAll('__COL_ASESOR__', () => empresa === 'NOVONET' ? normalizarAsesorExpr('mb.b_persona_responsable') : 'mb.b_persona_responsable')
      .replace('__SUPERVISOR__', () => cfg.supervisor)
      .replace('__JOIN_EMPLEADOS__', () => cfg.joinEmpleados)
      .replace('__FILTROS__', () => filtros.join(' AND '))
      .replace('__JOIN_METAS__', () => incluirNominaCompleta ? 'FULL OUTER JOIN' : 'LEFT JOIN')
      .replaceAll('__DISCRIMINACION__', () => empresa === 'NOVONET' ? sumaReporteExpr('mb.b_origen', 'mb.b_etapa_de_la_negociacion') : 'TRUE');

    let { rows } = await pool.query(sql, values);

    if (usarMetas) {
      rows = rows.map(r => ({ ...r, supervisor: r.meta_supervisor || 'SIN ASIGNAR' }));
      if (q.supervisor) {
        const buscado = String(q.supervisor).trim().toUpperCase();
        rows = rows.filter(r => String(r.supervisor).toUpperCase().includes(buscado));
      }
    }

    // Nivel ASESOR — fusiona primero variantes de nombre corto/completo que
    // claveAsesorSQL no haya cubierto todavia (ver fusionarPorNombreSimilar).
    const filasAsesorFusionadas = fusionarPorNombreSimilar(rows, 'asesor_display', CAMPOS_SUMA);
    const asesores = filasAsesorFusionadas
      .map(r => derivar({ ...r, nombre: r.asesor_display }))
      // Conservar también asesores que solo aportan activaciones/backlog en el
      // rango. Las tarjetas los incluyen aunque su lead/Jotform sea anterior.
      .filter(r => r.leads_total > 0 || r.ingresos_jot > 0 || r.activas_totales > 0 || r.meta_leads_total > 0)
      .sort(compararOrdenFijo);

    // Nivel SUPERVISOR — se agregan los absolutos y se recalculan los %
    const porSup = new Map();
    for (const r of filasAsesorFusionadas) {
      const k = r.supervisor || 'SIN ASIGNAR';
      if (!porSup.has(k)) {
        porSup.set(k, Object.fromEntries([['nombre', k], ...CAMPOS_SUMA.map(c => [c, 0])]));
      }
      const acc = porSup.get(k);
      for (const c of CAMPOS_SUMA) acc[c] += Number(r[c] || 0);
    }
    const supervisores = [...porSup.values()]
      .map(derivar)
      .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es', { sensitivity: 'base' }));

    // TOTAL general
    const total = derivar(
      Object.fromEntries([
        ['nombre', `TOTAL ${empresa}`],
        ...CAMPOS_SUMA.map(c => [c, supervisores.reduce((s, x) => s + Number(x[c] || 0), 0)]),
      ])
    );

    return res.json({
      success: true,
      data: { supervisores, asesores, total, empresa, fechaDesde: rango.desde, fechaHasta: rango.hasta },
    });
  } catch (err) {
    return errorResponse(res, 'getKpiComercial', err);
  }
}

module.exports = { getKpiComercial };
