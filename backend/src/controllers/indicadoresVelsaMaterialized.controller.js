const pool = require('../config/db');
const { esPagoTarjeta, esPagoTarjetaSql } = require('../shared/formaPago');

async function ejecutarLoteDashboardVelsa(tareas, concurrencia = 4) {
  const resultados = new Array(tareas.length);
  let siguiente = 0;
  const worker = async () => {
    while (true) {
      const indice = siguiente++;
      if (indice >= tareas.length) return;
      const tarea = tareas[indice];
      const inicio = Date.now();
      try {
        resultados[indice] = await pool.query(tarea.sql, tarea.values);
        const ms = Date.now() - inicio;
        if (ms >= 5000) console.log(`[DASHBOARD VELSA SQL] ${tarea.nombre}: ${ms} ms`);
      } catch (error) {
        const ms = Date.now() - inicio;
        console.error(`[DASHBOARD VELSA SQL] ${tarea.nombre} fallo tras ${ms} ms:`, error.message);
        error.message = `${tarea.nombre}: ${error.message}`;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrencia, tareas.length) }, worker));
  return resultados;
}

// "3ra Edad %" = ventas ACTIVAS con descuento de tercera edad / total de
// ventas ACTIVAS (2026-12-16, mismo criterio que NOVONET). Antes dividia para
// todos los ingresos y no contaba las que vienen como "SÍ".
function esDescuentoTerceraEdad(valor) {
  const v = String(valor || '').trim().toUpperCase();
  return v.includes('TERCERA EDAD') || v === 'SI' || v === 'SÍ';
}

function calcularMetasGlobalesVelsa(filas = []) {
  let totalTercera = 0;
  let totalActivas = 0;
  let totalTarjeta = 0;
  for (const fila of filas) {
    if (esPagoTarjeta(fila.FORMA_PAGO)) totalTarjeta += 1;
    const activo = String(fila.ESTADO_NETLIFE || '').trim().toUpperCase() === 'ACTIVO';
    if (!activo) continue;
    totalActivas += 1;
    if (esDescuentoTerceraEdad(fila.APLICA_DESCUENTO)) totalTercera += 1;
  }
  return { totalTercera, totalActivas, totalTarjeta, totalJotform: filas.length };
}
const { fuenteDetalleJotform, columnasDetalleJotform, joinsDetalleJotform, calcularPlanesHasta600, calcularTerceraEdadProyectada, consultarDetalleJotform } = require('../shared/detalleJotformEnviosVentas');
const {
  enPeriodoSeleccionadoExpr,
  backlogEnPeriodoSeleccionadoExpr,
  esPorRegularizarVelsaExpr,
} = require('../shared/vistaAsesorPeriodo');


// ─────────────────────────────────────────────────────────────────────────────
// TABLA OFICIAL DE ETAPAS (GESTIONABLE / DESCARTE / LEADS TOTALES)
// FUENTE ÚNICA DE VERDAD: backend/src/shared/etapas.js
// NO redefinir las listas aquí: si divergen, cada pantalla muestra un número
// distinto para el mismo indicador (fue exactamente lo que pasó con las etapas
// DUPLICADO / REMARKETING / REGULARIZACION).
// ─────────────────────────────────────────────────────────────────────────────
const {
    esLeadTotalExpr,
    esGestionableExpr,
    esDescarteExpr,
    esDescarteExactoExpr,
    descarteIndicadoresExpr,
    ETAPAS_NO_GESTIONABLES,
    esEstadoIngresoJotformValidoExpr,
    esIngresoJotformExpr,
    esIngresoJotformAcidoExpr,
} = require('../shared/etapas');

const getFechaEcuador = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });

const getPrimerDiaMesEcuador = () => {
  const f = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Guayaquil' }));
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-01`;
};

const MV = `public.mv_indicadores_velsa_completo mv`;
const ESTADO_ACTIVO = `'ACTIVO'`;

// Jotform guarda las respuestas de checkbox como IDs internos, por ejemplo
// `["{yzom82705kp}"]`. La pregunta 186 incluye en `options_array` el catálogo
// ID -> nombre visible; esta función lo resuelve sin amarrar la consulta a los
// IDs actuales. El mapa de respaldo cubre registros históricos sin catálogo.
const ESTADOS_REGULARIZACION_JOTFORM = {
  yzom82705kp: 'REGULARIZADO',
  ls1l93qc1: 'NO REQUIERE REGULARIZAR',
  gwbf28v33iv: 'REGULARIZA ATC',
  dc98ezkovf: 'ASESOR EN GESTION',
  ox2b11nexb: 'EN GESTIÓN ATC',
  '61f5wr5ds0b': 'RECHAZADA',
  kzzvj20ufy: 'POR REGULARIZAR',
  mhpuj0xxl1: 'ASESOR NO REGULARIZA',
  '6hblozwrw6o': 'ATC RESPONSABLE',
};

function nombreEstadoRegularizacionVelsa(valorCrudo, answers) {
  if (valorCrudo == null || String(valorCrudo).trim() === '') return valorCrudo;
  const pregunta = answers?.['186'] || answers || {};
  let opciones = pregunta.options_array || {};
  try {
    if (typeof opciones === 'string') opciones = JSON.parse(opciones);
  } catch (_) { opciones = {}; }

  let seleccion = pregunta.answer;
  if (!seleccion) {
    try { seleccion = JSON.parse(String(valorCrudo)); }
    catch (_) { seleccion = [valorCrudo]; }
  }
  if (!Array.isArray(seleccion)) seleccion = [seleccion];

  const nombres = seleccion.map(item => {
    const codigo = String(item ?? '').trim().replace(/^\{+|\}+$/g, '');
    return opciones?.[codigo]?.value || ESTADOS_REGULARIZACION_JOTFORM[codigo] || '';
  }).filter(Boolean);

  return nombres.length ? nombres.join(', ') : valorCrudo;
}

// ─────────────────────────────────────────────────────────────────────────────
// CACHÉ EN MEMORIA ALINEADO AL CICLO DE 10 MINUTOS
// La data llega por lotes (sync Bitrix/GHL/JotForm) y solo cambia en cada
// "corte" de ~10 min. Cachear por ventana evita re-ejecutar las consultas
// pesadas contra la MV en cada clic/filtro (antes Velsa NO tenía caché y pegaba
// a la MV en cada request). Todo el caché expira junto en el próximo corte, así
// que nunca se sirve data de un ciclo viejo.
// ─────────────────────────────────────────────────────────────────────────────
const _cacheVelsa = new Map();

// ms hasta el próximo corte de datos: minutos terminados en 1 (:01,:11,:21,...)
const msHastaProximoCorte = () => {
  const now = new Date();
  const cut = new Date(now);
  cut.setSeconds(0, 0);
  do { cut.setMinutes(cut.getMinutes() + 1); } while (cut.getMinutes() % 10 !== 1);
  return cut.getTime() - now.getTime();
};

const getCacheVelsa = (key) => {
  const entry = _cacheVelsa.get(key);
  if (entry && Date.now() < entry.ttl) return entry.data;
  if (entry) _cacheVelsa.delete(key);
  return null;
};
const setCacheVelsa = (key, data) => {
  _cacheVelsa.set(key, { data, ttl: Date.now() + msHastaProximoCorte() });
  if (_cacheVelsa.size > 200) {
    const ahora = Date.now();
    for (const [k, v] of _cacheVelsa) if (ahora > v.ttl) _cacheVelsa.delete(k);
  }
};
const clearCacheVelsa = () => { const n = _cacheVelsa.size; _cacheVelsa.clear(); return n; };

// ─────────────────────────────────────────────────────────────────────────────
// VENTA DE SERVICIO / PLANES
// ─────────────────────────────────────────────────────────────────────────────
// FIX (2026-08-17) — LOS PLANES SALÍAN SIEMPRE EN 0.
// Antes esto era un LEFT JOIN a vw_jotform_velsa_netlife_completo con la
// condición:  mv.id_jotform = jf2.id_negociacion_bitrix
// Ese ON estaba mal por DOS motivos independientes:
//   1) id_negociacion_bitrix está 100% NULL en la vista Velsa (la llave real
//      hacia Bitrix es id_bitrix_ghl), así que el JOIN nunca casaba: TODAS las
//      columnas jf2.plan_* quedaban NULL.
//   2) mv.id_jotform es el id de la FILA de Jotform (jf.id), no un id de
//      Bitrix, con lo que ni con la llave correcta habría casado.
// Resultado: HAS_PLAN_VELSA_MV era siempre falso → venta_servicio = 0 y las
// tarjetas/tabla de planes (400 - 2000 Mbps) salían vacías.
//
// La MV mv_indicadores_velsa_completo YA trae las columnas plan_* propagadas
// desde Jotform (ver VELSA_MV_WEBHOOK_V2.sql, líneas jf.plan_casa, jf.plan_pyme,
// …), así que no hace falta ningún JOIN: se leen directo de mv. Eso además
// elimina una subquery sobre la vista completa en cada request del dashboard.
const JOIN_JF_VELSA_MV = ``;

const HAS_PLAN_VELSA_MV = `(
    (mv.plan_casa IS NOT NULL AND TRIM(mv.plan_casa::text) <> '') OR
    (mv.plan_pyme IS NOT NULL AND TRIM(mv.plan_pyme::text) <> '') OR
    (mv.plan_profesional IS NOT NULL AND TRIM(mv.plan_profesional::text) <> '') OR
    (mv.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(mv.plan_hogar_adulto_mayor::text) <> '') OR
    (mv.plan_pyme_corp IS NOT NULL AND TRIM(mv.plan_pyme_corp::text) <> '') OR
    (mv.plan_centro_red_comercial IS NOT NULL AND TRIM(mv.plan_centro_red_comercial::text) <> '')
)`;
const VENTA_SERVICIO_VELSA_MV = `(UPPER(TRIM(mv.estado_venta)) = 'ACTIVO' AND ${HAS_PLAN_VELSA_MV})`;



// ── SUPERVISOR DEL MES (catalogo de asesores Velsa) ────────────────────────
// El supervisor venia del CRM: el responsable ACTUAL del asesor. Si a alguien
// lo cambian de equipo hoy, los reportes de meses anteriores se reescribian
// solos con el supervisor nuevo, y el historico dejaba de cuadrar.
//
// Ahora se pregunta al catalogo por mes (public.catalogo_asesores_velsa, ver
// migrations/catalogo_asesores_velsa.sql) usando la fecha del propio registro.
// Si el asesor no esta en el catalogo, o no hay catalogo de ese mes, se cae al
// supervisor del CRM — nunca queda vacio.
const COL_SUPERVISOR = 'mv.supervisor';

// Arranca con el valor viejo y solo cambia si la funcion existe de verdad en la
// base. Asi el modulo sigue funcionando si el SQL del catalogo todavia no se
// corrio (deploy antes que la migracion), en vez de tumbar todo Velsa.
// FIX 2026-09-22: David Briones ya no es supervisor. Si el catalogo aun no
// esta instalado, el CRM no puede devolverlo como supervisor.
// FIX 2026-10-14: en VELSA no hay equipos — TODOS los asesores pertenecen a
// Alexandra Pacheco y Dariana Leonardi a la vez. El catalogo por mes los
// partia en dos y dejaba "SIN ASIGNAR" a quien no estaba cargado. Ahora todo
// registro va al supervisor compartido (el filtro ILIKE por cualquiera de los
// dos nombres sigue funcionando).
const SUPERVISOR_VELSA_COMPARTIDO = `'ALEXANDRA PACHECO / DARIANA LEONARDI'`;
let EXPR_SUPERVISOR = SUPERVISOR_VELSA_COMPARTIDO;

pool.query(`SELECT to_regprocedure('public.supervisor_velsa(text,date)') IS NOT NULL AS existe`)
  .then(({ rows }) => {
    if (!rows[0] || !rows[0].existe) {
      console.warn('[VELSA] catalogo de asesores por mes no instalado: el supervisor sigue saliendo del CRM');
      return;
    }
    const _exprCatalogoNoUsada = `COALESCE(
      public.supervisor_velsa(
        mv.codigo_asesor,
        COALESCE(mv.fecha_registro_jotform, mv.fecha_creacion_crm)::date
      ),
      'SIN ASIGNAR'
    )`;  // FIX 2026-09-22: sin fallback al CRM — si el asesor no esta en el catalogo, SIN ASIGNAR
    console.log('[VELSA] catalogo instalado, pero se usa el supervisor compartido (sin equipos)');
  })
  .catch((e) => console.warn('[VELSA] no se pudo verificar el catalogo de asesores:', e.message));

/** Traduce la columna de agrupacion: el supervisor sale del catalogo del mes. */
const campoSupervisor = (columna) => (columna === COL_SUPERVISOR ? EXPR_SUPERVISOR : columna);

// ── Normalización de nombre de asesor/supervisor (FIX 2026-08-27) ──────────
// Bitrix no usa catálogo de empleados: mv.asesor/mv.supervisor llegan como
// texto libre. Dos problemas detectados en pantalla real:
//   1) Variantes de espacios/caracteres invisibles ("Alexandra Pacheco"
//      aparecía 3 veces en el dropdown de asesor siendo la misma persona).
//   2) Nombre corto vs nombre legal completo ("Karina Torres" vs
//      "KARINA MARICELA TORRES AMAGUANA", "Rossanna Alvarado" vs
//      "ROSSANNA MARIBEL ALVARADO CRUZ", "Damian Viera" vs
//      "DAMIAN ARIEL VIERA JACOME") — mismo asesor, dos filas en el
//      desglose, métricas partidas y no confiables.
// Colapsa espacios y mapea los alias confirmados a un nombre canónico único.
// Agregar aquí nuevos pares apenas se detecten (agregar el WHEN en MAYÚSCULAS).
function normalizarAsesorSQL(campo) {
  const limpio = `REGEXP_REPLACE(BTRIM(REPLACE(REPLACE(REPLACE(${campo}::text, CHR(160), ' '), CHR(8203), ''), CHR(65279), '')), '\\s+', ' ', 'g')`;
  const clave = `TRANSLATE(UPPER(${limpio}), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')`;
  return `
    CASE ${clave}
      WHEN 'KARINA TORRES' THEN 'KARINA MARICELA TORRES AMAGUAÑA'
      WHEN 'KARINA MARICELA TORRES AMAGUANA' THEN 'KARINA MARICELA TORRES AMAGUAÑA'
      WHEN 'ROSSANA ALVARADO CRUZ' THEN 'ROSSANNA MARIBEL ALVARADO CRUZ'
      WHEN 'ROSSANNA ALVARADO CRUZ' THEN 'ROSSANNA MARIBEL ALVARADO CRUZ'
      WHEN 'ROSSANNA ALVARADO' THEN 'ROSSANNA MARIBEL ALVARADO CRUZ'
      WHEN 'ROSSANNA MARIBEL ALVARADO CRUZ' THEN 'ROSSANNA MARIBEL ALVARADO CRUZ'
      WHEN 'DAMIAN VIERA' THEN 'DAMIAN ARIEL VIERA JACOME'
      WHEN 'DAMIAN ARIEL VIERA JACOME' THEN 'DAMIAN ARIEL VIERA JACOME'
      WHEN 'DAVID GUATEMAL' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'DAVID ALBERTO GUATEMAL LECHON' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'ALBERTO DAVID GUATEMAL LECHON' THEN 'DAVID ALBERTO GUATEMAL LECHON'
      WHEN 'BYRON VISTIN CUNEZ' THEN 'BYRON FERNANDO VISTIN CUÑEZ'
      WHEN 'BYRON FERNANDO VISTIN CUNEZ' THEN 'BYRON FERNANDO VISTIN CUÑEZ'
      WHEN 'MELANY MAYERLI GUANO SANTIN' THEN 'MELANY MAYERLI GUAÑO SANTIN'
      WHEN 'MELANY MAYERLY GUANO SANTIN' THEN 'MELANY MAYERLI GUAÑO SANTIN'
      ELSE ${limpio}
    END`;
}

// ── Filtros dinámicos ─────────────────────────────────────────────────────────
function buildFilters(q, values) {
  let f = '';
  const { asesor, supervisor, estadoNetlife, estadoRegularizacion, etapaCRM, etapaJotform, idBitrix, gestionables, fechaActivacionDesde, fechaActivacionHasta, origen } = q;
  // Match EXACTO (case-insensitive) para asesor. Antes usaba ILIKE '%valor%'
  // (coincidencia PARCIAL): al seleccionar un asesor, también podían aparecer
  // registros de OTRO asesor cuyo nombre compartiera una porción de texto con
  // el seleccionado, mezclando datos entre asesores. Mismo fix aplicado en
  // indicadores.controller.js (dashboard NOVONET).
  if (asesor) {
    const lista = String(asesor).split(',').map(v => v.trim()).filter(Boolean);
    if (lista.length) {
      values.push(lista);
      f += ` AND UPPER(${normalizarAsesorSQL('mv.asesor')}) = ANY(SELECT UPPER(nombre) FROM UNNEST($${values.length}::text[]) AS nombre)`;
    }
  }
  if (supervisor)           { values.push(`%${supervisor}%`);           f += ` AND ${EXPR_SUPERVISOR} ILIKE $${values.length}`; }
  if (estadoNetlife)        { values.push(`%${estadoNetlife}%`);        f += ` AND mv.estado_venta ILIKE $${values.length}`; }
  if (estadoRegularizacion) { values.push(`%${estadoRegularizacion}%`); f += ` AND mv.estado_regularizacion ILIKE $${values.length}`; }
  if (etapaCRM)             { values.push(`%${etapaCRM}%`);             f += ` AND mv.etapa_crm ILIKE $${values.length}`; }
  if (etapaJotform)         { values.push(`%${etapaJotform}%`);         f += ` AND mv.estado_venta ILIKE $${values.length}`; }
  if (idBitrix)             { values.push(idBitrix.toString());         f += ` AND (mv.id_crm::text = $${values.length} OR mv.id_jotform::text = $${values.length})`; }
  // ORIGEN (2026-08-18) — Velsa no tenia este filtro y Novonet si.
  // Match EXACTO case-insensitive: los origenes vienen de un catalogo cerrado
  // (mv.origen = bitrix_webhook_leads.source), no de texto libre. Con ILIKE
  // parcial, elegir "Whatsapp 1" tambien traia "Whatsapp 1 - 987001032".
  // Acepta varios separados por coma, igual que el multi-select del front.
  if (origen) {
    const lista = String(origen).split(',').map(v => v.trim()).filter(Boolean);
    if (lista.length) {
      const ph = lista.map(v => { values.push(v); return `UPPER(TRIM($${values.length}))`; }).join(', ');
      // FIX (2026-09-14): mv.origen viene de negociaciones_reporteria (sync por
      // lotes) y no existe para leads que solo llegaron por Jotform, así que el
      // filtro global de Origen no cascadeaba a esas filas (mismo bug ya resuelto
      // en indicadores.controller.js / NOVONET vía origenIndicadores.js). Se
      // agrega el mismo EXISTS por Deal ID contra bitrix_webhook_leads (fuente
      // viva), sin tocar mv.origen ni la vista materializada.
      f += ` AND (
        UPPER(TRIM(COALESCE(mv.origen, ''))) IN (${ph})
        OR EXISTS (
          SELECT 1 FROM public.bitrix_webhook_leads bwl_o
          WHERE bwl_o.empresa = 'velsa'
            AND BTRIM(bwl_o.bitrix_id::text) = BTRIM(COALESCE(mv.id_crm, mv.id_jotform)::text)
            AND UPPER(TRIM(COALESCE(bwl_o.source, ''))) IN (${ph})
        )
      )`;
    }
  }
  // Filtro GESTIONABLES: 'si' = solo gestionables, 'no' = solo NO gestionables
  if (gestionables === 'si')      f += ` AND ${esGestionableExpr('mv.etapa_crm')}`;
  else if (gestionables === 'no') f += ` AND NOT ${esGestionableExpr('mv.etapa_crm')}`;
  // Filtro FECHA DE ACTIVACIÓN (opcional, independiente del rango principal
  // que sigue siendo "fecha de creación" / fecha de registro Jotform).
  // Si NO se envía, no se toca el string de filtros → cero impacto, el
  // comportamiento es exactamente igual que antes.
  // Si SE envía, se agrega como restricción ADICIONAL (AND) sobre
  // mv.fecha_activacion, conviviendo con el filtro de creación en vez de
  // remplazarlo. Aplica a todas las queries que consumen buildFilters().
  if (fechaActivacionDesde && fechaActivacionHasta) {
    values.push(fechaActivacionDesde, fechaActivacionHasta);
    const idxDesde = values.length - 1;
    const idxHasta = values.length;
    f += ` AND mv.fecha_activacion::date BETWEEN $${idxDesde}::date AND $${idxHasta}::date`;
  }
  return f;
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPRESIONES DE FECHA — alineadas con indicadores.controller.js (NOVONET)
// ─────────────────────────────────────────────────────────────────────────────
// La MV guarda fecha_registro_jotform en UTC; NOVONET ya la recibe en hora
// local. El -5h la normaliza a America/Guayaquil para que las dos empresas
// corten el día en el mismo instante.
const JF_DATE  = `(mv.fecha_registro_jotform - INTERVAL '5 hours')::date`;
const CRM_DATE = `mv.fecha_creacion_crm::date`;

// (2026-08-19) Se eliminó GEST_AMPLIO — el denominador "gestionables" en
// ventana AMPLIA (registro Jotform O creación CRM) que usaban descarte /
// efectividad_real / efectividad_activas_vs_pauta. Daba un número distinto
// al de la columna "gestionables" (esa siempre usó solo fecha de creación
// CRM, igual que las tarjetas). Pedido explícito: las tablas deben medir
// igual que las tarjetas. Unificado al denominador angosto (solo CRM_DATE)
// en las 3 fórmulas de abajo. Ver REVISION_VELSA_VS_NOVONET.md sección 4a
// para el detalle de dónde salió la inconsistencia. NOVONET no se toca.

// ── Query KPI por columna de agrupación ──────────────────────────────────────
// ESTRUCTURA ESPEJO DE NOVONET (indicadores.controller.js · queryKPI).
// Cada indicador de abajo calcula EXACTAMENTE lo mismo que su equivalente
// Novonet; lo único que cambia son las tablas de origen.
const queryKPI = (columna, filters) => {
  // FIX (2026-08-18) — mismo bug que Novonet tenía antes de su fix: si el
  // mismo asesor/supervisor llega con espacios extra en mv.asesor/mv.supervisor
  // (ej. "OSCAR SANGUCHO SASIG " vs "OSCAR SANGUCHO SASIG"), el GROUP BY los
  // trata como dos grupos distintos → una tarjeta "fantasma" casi vacía en el
  // ranking. BTRIM + NULLIF normaliza antes de agrupar (ver indicadores.controller.js,
  // queryKPI, NOVONET).
  // También se agrega sup_nombre cuando se agrupa por asesor: antes esta query
  // no devolvía el supervisor del asesor en NINGÚN caso, así que el frontend
  // (VistaAsesorVelsa.jsx, AsesorCard) siempre mostraba "Sin supervisor" —
  // leía row.supervisor, un campo que esta consulta nunca generó.
  const esSupervisor = columna === COL_SUPERVISOR;
  // FIX (2026-08-27) — causa real de "Alexandra Pacheco" (y otros) repetidos
  // en el dropdown de asesor: este GROUP BY incluia sup_nombre como columna 2,
  // asi que un asesor con MAS DE UN supervisor asociado en el rango (aunque
  // su nombre ya estuviera normalizado) generaba una fila por cada
  // combinacion (asesor, supervisor) → el mismo asesor aparecia 2 o 3 veces
  // en "asesores" y por lo tanto en el dropdown (que solo hace .map() sin
  // dedup). sup_nombre ahora es un MAX() (agregado), no una columna de
  // agrupacion: siempre 1 sola fila por asesor, con UN supervisor representativo.
  const extraSelect  = esSupervisor ? '' : `, COALESCE(NULLIF(MAX(${normalizarAsesorSQL(EXPR_SUPERVISOR)}), ''), 'SIN ASIGNAR') AS sup_nombre`;
  const extraGroup   = '';
  return `
  SELECT
    COALESCE(NULLIF(${normalizarAsesorSQL(campoSupervisor(columna))}, ''), 'SIN ASIGNAR') AS nombre_grupo
    ${extraSelect},
    -- ── LEADS TOTALES ────────────────────────────────────────────────────
    -- COUNT(DISTINCT id del lado CRM) + excluye las etapas DUPLICADO /
    -- REMARKETING / REGULARIZACION. NO se filtra por ORIGEN: leads totales
    -- trae TODO lo que entra; los filtros de origen se aplican en el D-1.
    -- COUNT(DISTINCT mv.id_crm) y NO COUNT(*): la MV hace FULL OUTER JOIN
    -- contra vw_jotform_velsa_netlife_completo, que tiene VARIAS filas por
    -- negociación cuando el cliente contrató más de un servicio. Con COUNT(*)
    -- ese lead se contaba 2, 3 o 5 veces. Novonet ya usaba COUNT(DISTINCT b_id)
    -- por exactamente este motivo.
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
      AND ${esLeadTotalExpr('mv.etapa_crm')}
    ) AS leads_totales,
    -- ── GESTIONABLES ─────────────────────────────────────────────────────
    -- Misma base de fecha que leads_totales para que sea siempre un
    -- subconjunto suyo (idéntico a Novonet).
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
      AND ${esGestionableExpr('mv.etapa_crm')}
    ) AS gestionables,
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE UPPER(TRIM(mv.etapa_crm)) = 'VENTA SUBIDA'
      AND ${CRM_DATE} BETWEEN $1::date AND $2::date
    ) AS ventas_crm,
    -- ── VENTAS DEL DÍA ───────────────────────────────────────────────────
    -- Criterio NOVONET: lead en VENTA SUBIDA cuya fecha de creación en el CRM
    -- coincide con la fecha de registro en Jotform.
    -- Antes Velsa comparaba fecha_creacion_crm = fecha_modificacion_crm, que es
    -- otra cosa (mide leads que no se volvieron a tocar, no ventas del día).
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE UPPER(TRIM(mv.etapa_crm)) = 'VENTA SUBIDA'
      AND ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${CRM_DATE} = ${JF_DATE}
    ) AS ventas_del_dia,
    -- INGRESOS JOTFORM (regla de gerencia 2026-09-10): no cuenta DUPLICADO ni
    -- PRESERVICIO/DESISTE DEL SERVICIO/FIN DE GESTION. Antes era COUNT(*) sin
    -- más condición que el rango de fecha (mismo fix que Novonet).
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
    ) AS ingresos_reales,
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${esIngresoJotformExpr('mv.etapa_crm', 'mv.estado_venta')}
    ) AS ingresos_jot_efectivo,
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${esIngresoJotformAcidoExpr('mv.estado_venta')}
    ) AS ingresos_jot_acido,
    ROUND(COALESCE(
      COUNT(*) FILTER (
        WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
        AND ${esIngresoJotformExpr('mv.etapa_crm', 'mv.estado_venta')}
      )::numeric / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
        WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
        AND ${esGestionableExpr('mv.etapa_crm')}
      ), 0), 0) * 100, 2) AS efectividad_efectiva,
    ROUND(COALESCE(
      COUNT(*) FILTER (
        WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
        AND ${esIngresoJotformAcidoExpr('mv.estado_venta')}
      )::numeric / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
        WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
        AND ${esGestionableExpr('mv.etapa_crm')}
      ), 0), 0) * 100, 2) AS efectividad_acida,
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${CRM_DATE} = ${JF_DATE}
    ) AS ingresos_del_dia,
    -- POR REGULARIZAR (existe en Novonet, faltaba en Velsa)
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${esPorRegularizarVelsaExpr('mv.estado_regularizacion')}
    ) AS por_regularizar,
    -- ACTIVAS por FECHA DE REGISTRO JOTFORM (equivalente a "activas" de Novonet;
    -- distinto de real_mes, que va por fecha de activación).
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${VENTA_SERVICIO_VELSA_MV}
    ) AS activas,
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND ${VENTA_SERVICIO_VELSA_MV}
    ) AS total_activas_calculada,
    -- ── ACTIVAS (definición de gerencia, 2026-08, ajustada 2026-08-13) ────
    -- real_mes   = ACTIVAS TOTALES: todo lo activado en el rango
    -- activa_mes = de esas, las que ADEMÁS se REGISTRARON EN JOTFORM dentro
    --              del mismo rango (antes comparaba con fecha_creacion_crm,
    --              no con fecha_registro_jotform — desalineaba el cálculo).
    -- backlog    = TOTALES − MES = activadas en el rango pero registradas en
    --              Jotform en un mes ANTERIOR (se deriva, ya no se consulta aparte).
    COUNT(*) FILTER (
      WHERE mv.fecha_activacion IS NOT NULL
      AND mv.fecha_activacion::date BETWEEN $1::date AND $2::date
      AND ${VENTA_SERVICIO_VELSA_MV}
    ) AS real_mes,
    COUNT(*) FILTER (
      WHERE mv.fecha_activacion IS NOT NULL
      AND mv.fecha_activacion::date BETWEEN $1::date AND $2::date
      AND ${VENTA_SERVICIO_VELSA_MV}
      AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
    ) AS activa_mes,
    COUNT(*) FILTER (
      WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
      AND ${VENTA_SERVICIO_VELSA_MV}
    ) AS venta_servicio,
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE ${esDescarteExactoExpr('mv.etapa_crm')}
      AND ${CRM_DATE} BETWEEN $1::date AND $2::date
    ) AS descarte_count,
    COUNT(*) FILTER (
      WHERE ${esPagoTarjetaSql('mv.forma_pago')}
      AND ${JF_DATE} BETWEEN $1::date AND $2::date
    ) AS tarjeta_credito,
    COUNT(*) FILTER (
      WHERE (UPPER(BTRIM(COALESCE(mv.aplica_descuento, ''))) LIKE '%TERCERA EDAD%' OR UPPER(BTRIM(COALESCE(mv.aplica_descuento, ''))) IN ('SI', 'SÍ'))
      AND ${VENTA_SERVICIO_VELSA_MV}
      AND ${JF_DATE} BETWEEN $1::date AND $2::date
    ) AS tercera_edad,
    -- REGULARIZACION: criterio NOVONET — excluye los estados que no aplican.
    -- Antes Velsa contaba cualquier '%REGULARIZAR%' sin excluirlos.
    COUNT(*) FILTER (
      WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      AND UPPER(TRIM(mv.estado_venta)) NOT IN ('FUERA DE COBERTURA','DESISTE DEL SERVICIO','RECHAZADO')
      AND ${esPorRegularizarVelsaExpr('mv.estado_regularizacion')}
    ) AS regularizacion,

    -- ── PORCENTAJES ──────────────────────────────────────────────────────
    -- Se calculan en SQL con las MISMAS fórmulas que Novonet. Antes se
    -- calculaban en JS (mergeBacklog) con denominadores distintos, y por eso
    -- los % de Velsa nunca cuadraban con los de Novonet.
    ROUND( COALESCE(
      COUNT(*) FILTER (WHERE ${JF_DATE} BETWEEN $1::date AND $2::date)::numeric
      / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
          WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
          AND ${esGestionableExpr('mv.etapa_crm')}
        ), 0)
    , 0) * 100, 2) AS efectividad_realz,

    -- FIX (2026-08-19): estos 3 dividían por GEST_AMPLIO (ventana ancha:
    -- creación CRM O registro Jotform) mientras que la columna "gestionables"
    -- de esta misma fila (arriba) y las tarjetas usan solo fecha de creación
    -- CRM (ventana angosta). Quedaba un descarte %/efectividad calculado
    -- sobre un denominador distinto al "gestionables" que se ve en pantalla.
    -- Unificado al mismo denominador angosto que ya usan efectividad_realz
    -- y eficiencia (líneas de arriba/abajo) — pedido explícito: tablas deben
    -- medir igual que las tarjetas en ambas empresas.
    ${descarteIndicadoresExpr({
      idCol: 'mv.id_crm',
      etapaCol: 'mv.etapa_crm',
      fechaCol: CRM_DATE,
    })} AS descarte,
    -- Denominador EXACTO del % de descarte de esta fila (mismo criterio que la
    -- expresion de arriba). La pantalla lo usa para calcular el total del
    -- equipo como SUM(descarte_count)/SUM(descarte_base) en vez de promediar
    -- porcentajes, que es lo que hacia que no cuadrara con Reporte D-1.
    COUNT(DISTINCT mv.id_crm) FILTER (
      WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
      AND ${esGestionableExpr('mv.etapa_crm')}
    ) AS descarte_base,

    -- Numerador = INGRESOS JOTFORM limpios (misma regla que ingresos_reales,
    -- FIX 2026-09-10: antes no excluía DUPLICADO/PRESERVICIO/DESISTE DEL
    -- SERVICIO/FIN DE GESTION).
    ROUND( COALESCE(
      COUNT(*) FILTER (
        WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      )::numeric
      / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
          WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
          AND ${esGestionableExpr('mv.etapa_crm')}
        ), 0)
    , 0) * 100, 2) AS efectividad_real,

    ROUND( COALESCE(
      COUNT(*) FILTER (WHERE ${JF_DATE} BETWEEN $1::date AND $2::date AND ${VENTA_SERVICIO_VELSA_MV})::numeric
      -- Denominador = INGRESOS JOTFORM limpios (misma regla que ingresos_reales).
      / NULLIF(COUNT(*) FILTER (
          WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
        ), 0)
    , 0) * 100, 2) AS tasa_instalacion,

    ROUND( COALESCE(
      COUNT(*) FILTER (WHERE ${JF_DATE} BETWEEN $1::date AND $2::date AND ${VENTA_SERVICIO_VELSA_MV})::numeric
      / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
          WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
          AND ${esGestionableExpr('mv.etapa_crm')}
        ), 0)
    , 0) * 100, 2) AS efectividad_activas_vs_pauta,

    -- FIX (2026-09-10): antes excluía solo PRESERVICIO/DESISTE DEL SERVICIO
    -- (hardcodeado aquí). Ahora usa esIngresoJotformExpr() de shared/etapas.js,
    -- que además excluye DUPLICADO y FIN DE GESTION — misma regla que
    -- "ingresos_reales" (equivalente exacto al fix de Novonet).
    ROUND( COALESCE(
      COUNT(*) FILTER (
        WHERE ${JF_DATE} BETWEEN $1::date AND $2::date
      )::numeric
      / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (
          WHERE ${CRM_DATE} BETWEEN $1::date AND $2::date
          AND ${esGestionableExpr('mv.etapa_crm')}
        ), 0)
    , 0) * 100, 2) AS eficiencia
  FROM ${MV}
  ${JOIN_JF_VELSA_MV}
  WHERE (
    ${CRM_DATE} BETWEEN $1::date AND $2::date
    OR ${JF_DATE} BETWEEN $1::date AND $2::date
    OR mv.fecha_activacion::date BETWEEN $1::date AND $2::date
  ) ${filters}
  GROUP BY 1${extraGroup} ORDER BY gestionables DESC
`;
};

// ── Query Backlog — solo usa $1 (desde) ──────────────────────────────────────
// Mismo fix de normalización que queryKPI (BTRIM/NULLIF) para que no genere
// grupos "fantasma" por espacios extra en mv.asesor/mv.supervisor.
const queryBacklog = (columna, filters) => `
  SELECT
    COALESCE(NULLIF(${normalizarAsesorSQL(campoSupervisor(columna))}, ''), 'SIN ASIGNAR') AS nombre_grupo,
    COUNT(DISTINCT mv.id_jotform)::int AS backlog
  FROM ${MV}
  WHERE mv.id_jotform IS NOT NULL
    AND mv.fecha_activacion IS NOT NULL
    AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date < $1::date
    AND mv.fecha_activacion::date BETWEEN $1::date AND $2::date
    AND ${VENTA_SERVICIO_VELSA_MV}
    ${filters}
  GROUP BY 1
`;

// ── Merge KPI + Backlog + calcular campos derivados ──────────────────────────
function mergeBacklog(kpiRows, backlogRows) {
  return kpiRows.map(r => {
    const jot   = Number(r.ingresos_reales || 0);
    const activ = Number(r.real_mes       || 0);
    const vdia  = Number(r.ventas_del_dia || 0);
    // BACKLOG = ACTIVAS TOTALES − ACTIVA MES. Antes venía de una consulta
    // aparte que filtraba por fecha de registro Jotform previa al período,
    // criterio distinto que hacía que Mes + Backlog no cuadrara con Totales.
    const bk    = Math.max(0, activ - Number(r.activa_mes || 0));
    // Los PORCENTAJES ya NO se calculan aquí: vienen del SQL con las mismas
    // fórmulas que Novonet. Recalcularlos en JS con otros denominadores era la
    // causa de que Velsa y Novonet nunca cuadraran.
    return {
      ...r,
      backlog:                      bk,
      // VENTAS DEL DÍA (JOTFORM) — mismo campo que Novonet expone en
      // mergeVentasDia. La tarjeta "V. DÍA FORM" del dashboard lee
      // ventas_dia_form; Velsa nunca lo devolvía y por eso salía siempre 0.
      ventas_dia_form:              vdia,
      // V. SEGUIMIENTO = INGRESOS JOT − VENTAS DEL DÍA
      venta_seguimiento:            Math.max(0, jot - vdia),
      descarte:                     Number(r.descarte                     || 0),
      efectividad_real:             Number(r.efectividad_real             || 0),
      efectividad_realz:            Number(r.efectividad_realz            || 0),
      tasa_instalacion:             Number(r.tasa_instalacion             || 0),
      eficiencia:                   Number(r.eficiencia                   || 0),
      efectividad_activas_vs_pauta: Number(r.efectividad_activas_vs_pauta || 0),
      total_activas_calculada:      Number(r.total_activas_calculada      || 0),
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DASHBOARD
// ─────────────────────────────────────────────────────────────────────────────
async function getIndicadoresDashboardVelsa(req, res) {
  // ── FILTRO POR USUARIO LOGUEADO (seguridad) ───────────────────────────────
  // Si el usuario autenticado tiene perfil ASESOR, se IGNORA cualquier
  // "asesor" que venga en la query string y se fuerza su propio nombre. Así
  // un asesor nunca puede ver datos de otro asesor manipulando la URL o el
  // filtro. Supervisores/administradores/analistas/gerentes no se ven afectados.
  const esPerfilAsesor = !!(req.user && req.user.perfil === 'ASESOR');
  const qEffective = { ...req.query };
  if (esPerfilAsesor) qEffective.asesor = req.user.nombreCompleto || '__SIN_NOMBRE__';

  const cacheKey = 'dashboard:' + JSON.stringify({ q: qEffective, uid: esPerfilAsesor ? req.user.id : null });
  // El retorno desde cache se hace mas abajo: el detalle Jotform va siempre en vivo.
  const cached = getCacheVelsa(cacheKey);
  try {
    const hoy   = getFechaEcuador();
    const desde = qEffective.fechaDesde || hoy;
    const hasta = qEffective.fechaHasta || hoy;

    const valuesMain = [desde, hasta];
    const filters    = buildFilters(qEffective, valuesMain);

    const valuesBk  = [desde, hasta];
    const filtersBk = buildFilters(qEffective, valuesBk);

    // ── UNIFICADO con ACTIVAS TOTAL (real_mes) — ajustado 2026-08-13 ──────
    // Mismo ajuste que en Novonet: el renglón "ACTIVO" ahora usa fecha de
    // ACTIVACIÓN (igual que real_mes) en vez de fecha de registro en
    // Jotform, para que esta tarjeta y "ACTIVAS TOTAL" siempre coincidan.
    // El resto de estados se mantiene por fecha de registro.
    const qEstados = `
      SELECT estado, SUM(total)::int AS total
      FROM (
        SELECT COALESCE(NULLIF(TRIM(mv.estado_venta),''),'SIN ESTADO') AS estado, COUNT(*) AS total
        FROM ${MV}
        WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
        AND COALESCE(NULLIF(TRIM(mv.estado_venta),''),'SIN ESTADO') <> ${ESTADO_ACTIVO}
        ${filters}
        GROUP BY 1

        UNION ALL

        SELECT ${ESTADO_ACTIVO} AS estado, COUNT(*) AS total
        FROM ${MV}
        WHERE ${VENTA_SERVICIO_VELSA_MV}
        AND mv.fecha_activacion IS NOT NULL
        AND mv.fecha_activacion::date BETWEEN $1::date AND $2::date
        ${filters}
      ) sub
      GROUP BY estado
      -- FIX (2026-08-18): igual que en Novonet — la rama ACTIVO del UNION ALL
      -- siempre devuelve una fila (sin GROUP BY), aunque el conteo sea 0. El
      -- HAVING la descarta cuando un filtro no tiene ningun dato Jotform en el
      -- rango, para que el frontend muestre "SIN DATOS" en vez de una tarjeta
      -- fantasma "ACTIVO: 0".
      HAVING SUM(total) > 0
      ORDER BY total DESC
    `;
    // FIX (2026-08-19): COUNT(*) -> COUNT(DISTINCT mv.id_crm). Mismo bug que
    // se corrigió hoy en Novonet (queryEmbudo, commit 3cee6a0): la MV hace
    // FULL OUTER JOIN contra Jotform, que trae varias filas por negociación
    // cuando el cliente contrató más de un servicio. COUNT(*) contaba esa
    // negociación 2 o 3 veces en el embudo, aunque etapa_crm es un campo del
    // lado CRM (uno solo por negociación) — por eso el embudo daba más que
    // la tarjeta "Ventas Ingreso CRM" (399 vs 391).
    //
    // FIX (2026-08-20): el GROUP BY usaba mv.etapa_crm crudo (sin normalizar),
    // así que "Gestión Diaria" y "gestión diaria " (mayúscula/espacio distinto)
    // caían en dos filas separadas y el embudo mostraba la misma etapa
    // duplicada. shared/etapas.js ya deja la regla clara: la comparación de
    // etapas SIEMPRE es UPPER+TRIM en todo el resto del ERP; el embudo de
    // Novonet no tenía este problema porque vw_bitrix_novonet ya normaliza
    // la etapa en la vista. Acá se normaliza en la query.
    const qEmbudo = `
      SELECT UPPER(REPLACE(COALESCE(NULLIF(BTRIM(etapa_viva.etapa_bitrix), ''), NULLIF(BTRIM(etapa_viva.etapa), ''), 'SIN ETAPA'), '_', ' ')) AS etapa,
        COUNT(DISTINCT mv.id_crm)::int AS total
      FROM ${MV}
      JOIN public.bitrix_webhook_leads etapa_viva
        ON etapa_viva.empresa = 'velsa'
       AND BTRIM(etapa_viva.bitrix_id::text) = BTRIM(mv.id_crm::text)
       AND BTRIM(COALESCE(etapa_viva.categoria_id, '')) = '51'
      WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date
        ${filters}
      GROUP BY 1 ORDER BY total DESC
    `;
    // ── NUEVO: mismo embudo, desglosado por día + etapa (barra apilada) ─────
    // Mismo universo/filtros que qEmbudo (misma MV, mismo rango, mismos
    // filters) para que el total por día siempre cuadre con el total general
    // del embudo — solo cambia el GROUP BY (agrega la fecha).
    const qEmbudoPorDia = `
      SELECT
        mv.fecha_creacion_crm::date::text AS fecha,
        UPPER(REPLACE(COALESCE(NULLIF(BTRIM(etapa_viva.etapa_bitrix), ''), NULLIF(BTRIM(etapa_viva.etapa), ''), 'SIN ETAPA'), '_', ' ')) AS etapa,
        COUNT(DISTINCT mv.id_crm)::int AS total
      FROM ${MV}
      JOIN public.bitrix_webhook_leads etapa_viva
        ON etapa_viva.empresa = 'velsa'
       AND BTRIM(etapa_viva.bitrix_id::text) = BTRIM(mv.id_crm::text)
       AND BTRIM(COALESCE(etapa_viva.categoria_id, '')) = '51'
      WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date
        ${filters}
      GROUP BY mv.fecha_creacion_crm::date, 2
      ORDER BY fecha ASC
    `;
    const qOrigenesEtapasDia = `
      SELECT COALESCE(NULLIF(TRIM(origen_tabla.source), ''), NULLIF(TRIM(mv.origen), ''), 'SIN ORIGEN') AS origen,
        UPPER(REPLACE(COALESCE(NULLIF(BTRIM(origen_tabla.etapa_bitrix), ''), NULLIF(BTRIM(origen_tabla.etapa), ''), 'SIN ETAPA'), '_', ' ')) AS etapa,
        mv.fecha_creacion_crm::date::text AS fecha,
        COUNT(DISTINCT mv.id_crm)::int AS total
      FROM ${MV}
      JOIN public.bitrix_webhook_leads origen_tabla
        ON origen_tabla.empresa = 'velsa'
       AND BTRIM(origen_tabla.bitrix_id::text) = BTRIM(COALESCE(mv.id_crm, mv.id_jotform)::text)
       AND BTRIM(COALESCE(origen_tabla.categoria_id, '')) = '51'
      WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date
        ${filters}
      GROUP BY 1, 2, 3
      ORDER BY 1, 3, 2
    `;
    const qPorDia = `
      SELECT
        (mv.fecha_registro_jotform - INTERVAL '5 hours')::date::text AS fecha,
        EXTRACT(DAY FROM (mv.fecha_registro_jotform - INTERVAL '5 hours')::date)::int AS dia,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS activos
      FROM ${MV}
      WHERE mv.fecha_registro_jotform IS NOT NULL
        AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date ${filters}
      GROUP BY (mv.fecha_registro_jotform - INTERVAL '5 hours')::date ORDER BY (mv.fecha_registro_jotform - INTERVAL '5 hours')::date ASC
    `;

    // ── NUEVO: activaciones por día usando fecha_activacion_date ────────────────
    // Indicador independiente — no modifica ningún KPI ni cálculo existente.
    const qActivacionesPorDia = `
      SELECT
        mv.fecha_activacion_date::date::text AS fecha,
        COUNT(*)::int AS activaciones
      FROM ${MV}
      WHERE ${VENTA_SERVICIO_VELSA_MV}
        AND mv.fecha_activacion_date IS NOT NULL
        AND mv.fecha_activacion_date::date BETWEEN $1::date AND $2::date ${filters}
      GROUP BY mv.fecha_activacion_date::date
      ORDER BY mv.fecha_activacion_date::date ASC
    `;
    const qEtapasCRM = `
      SELECT DISTINCT mv.etapa_crm AS etapa FROM ${MV}
      WHERE mv.etapa_crm IS NOT NULL AND TRIM(mv.etapa_crm) <> ''
      ORDER BY etapa ASC
    `;
    const qEtapasJot = `
      SELECT DISTINCT mv.estado_venta FROM ${MV}
      WHERE mv.estado_venta IS NOT NULL AND TRIM(mv.estado_venta) <> ''
      ORDER BY mv.estado_venta ASC
    `;
    // ORIGENES REALES presentes en la data de Velsa (2026-08-18).
    // Mismo criterio que Novonet: no se hardcodea ninguna lista, se leen los
    // valores que de verdad existen y se ordenan por volumen para que el
    // usuario vea primero los canales que mas leads traen.
    // FIX (2026-08-27, leads reales): mv_indicadores_velsa_completo hace FULL
    // OUTER JOIN con el lado Jotform y puede repetir un lead N veces. Ademas su
    // lado CRM sale de negociaciones_reporteria (sync cada 15 min), no del
    // webhook. bitrix_webhook_leads (empresa='velsa') es 1 fila por lead y es
    // la fuente viva -> para un conteo puro de origen no hace falta el JOIN.
    const qOrigenes = `
      SELECT source AS origen, COUNT(*)::int AS total
      FROM public.bitrix_webhook_leads
      WHERE empresa = 'velsa'
        AND BTRIM(COALESCE(categoria_id, '')) = '51'
        AND NULLIF(TRIM(source), '') IS NOT NULL
        AND ${esLeadTotalExpr('etapa_bitrix')}
      GROUP BY 1
      ORDER BY total DESC, origen ASC
    `;
    // 2026-10-06: lee DIRECTO de envios_ventas (sin la MV). Ver
    // shared/detalleJotformEnviosVentas.js. La subconsulta expone los mismos
    // nombres mv.* que usa buildFilters(), asi los filtros no cambian.
    const qNetlife = `
SELECT
  ${columnasDetalleJotform('mv', {
    asesorExpr: 'mv.asesor',
    supervisorExpr: `COALESCE(eresp.supervisor, ejot.supervisor, ${EXPR_SUPERVISOR})`,
  })}
FROM ${fuenteDetalleJotform('velsa', 'mv')}
${joinsDetalleJotform('mv', 'velsa')}
WHERE mv.ts_local::date BETWEEN $1::date AND $2::date
${filters}
ORDER BY mv.ts_local DESC
LIMIT 6000
    `;

    // ─────────────────────────────────────────────────────────────────────
    // PLANES POR CATEGORIA (Hogar / Pymes / Adulto Mayor) - ingresados vs activos
    // Mismo criterio que en Reporte180Velsa: Hogar=plan_casa | Pymes=plan_pyme+plan_pyme_corp
    // | Adulto Mayor=plan_hogar_adulto_mayor. Fecha base = ingresos_jot (fecha_registro_jotform - 5h).
    // ─────────────────────────────────────────────────────────────────────
    // PERF FIX (2026-06-23): la MV ya expone plan_casa/plan_pyme/plan_pyme_corp/
    // plan_hogar_adulto_mayor directamente (ver qNetlife). El JOIN_JF_VELSA_MV
    // (subquery sin filtro de fecha sobre toda vw_jotform_velsa_netlife_completo)
    // era innecesario aqui y sobrecargaba cada fetch del dashboard, causando
    // "Connection terminated unexpectedly" al filtrar rangos amplios.
    const qPlanesDash = `
      SELECT
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_casa IS NOT NULL AND TRIM(mv.plan_casa::text) <> ''
        ) AS hogar_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND mv.plan_casa IS NOT NULL AND TRIM(mv.plan_casa::text) <> ''
        ) AS hogar_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND (
            (mv.plan_pyme IS NOT NULL AND TRIM(mv.plan_pyme::text) <> '') OR
            (mv.plan_pyme_corp IS NOT NULL AND TRIM(mv.plan_pyme_corp::text) <> '')
          )
        ) AS pymes_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND (
            (mv.plan_pyme IS NOT NULL AND TRIM(mv.plan_pyme::text) <> '') OR
            (mv.plan_pyme_corp IS NOT NULL AND TRIM(mv.plan_pyme_corp::text) <> '')
          )
        ) AS pymes_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(mv.plan_hogar_adulto_mayor::text) <> ''
        ) AS adulto_mayor_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND mv.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(mv.plan_hogar_adulto_mayor::text) <> ''
        ) AS adulto_mayor_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_profesional IS NOT NULL AND TRIM(mv.plan_profesional::text) <> ''
        ) AS profesional_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND mv.plan_profesional IS NOT NULL AND TRIM(mv.plan_profesional::text) <> ''
        ) AS profesional_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_centro_red_comercial IS NOT NULL AND TRIM(mv.plan_centro_red_comercial::text) <> ''
        ) AS gamer_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND mv.plan_centro_red_comercial IS NOT NULL AND TRIM(mv.plan_centro_red_comercial::text) <> ''
        ) AS gamer_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND (
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_empaquetado'), '') IS NOT NULL OR
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_adicional'), '') IS NOT NULL
          )
        ) AS servicios_adicionales_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND (
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_empaquetado'), '') IS NOT NULL OR
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_adicional'), '') IS NOT NULL
          )
        ) AS servicios_adicionales_activos
      FROM ${MV}
      WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date ${filters}
    `;

    // ── VENTAS ACTIVAS (NUEVO) — mes en curso, por FECHA DE ACTIVACIÓN ────────
    // Detalle (no solo conteo) de las ventas cuya FECHA DE ACTIVACIÓN cae
    // dentro del mes calendario actual, sin importar cuándo se creó el
    // registro (fecha de creación/registro Jotform). Reutiliza `filters`
    // (asesor/supervisor/etc, ya calculados arriba con qEffective) y
    // `valuesMain`, para respetar la misma selección/forzado de asesor.
    const qVentasActivasMes = `
      SELECT
        mv.id_crm AS "ID_CRM",
        mv.asesor AS "ASESOR",
        ${EXPR_SUPERVISOR} AS "SUPERVISOR_ASIGNADO",
        mv.fecha_registro_jotform AS "FECHA_CREACION_JOT",
        mv.fecha_activacion AS "FECHA_ACTIVACION",
        COALESCE(NULLIF(TRIM(mv.estado_venta), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
        mv.forma_pago AS "FORMA_PAGO",
        mv.estado_regularizacion AS "ESTADO_REGULARIZACION"
      FROM ${MV}
      WHERE ${VENTA_SERVICIO_VELSA_MV}
        AND mv.fecha_activacion IS NOT NULL
        AND ${enPeriodoSeleccionadoExpr('mv.fecha_activacion::date')}
        -- FIX (bind mismatch, mismo bug que en Novonet): esta query no usa $1/$2
        -- para fechas (usa CURRENT_DATE a propósito), pero se ejecuta con
        -- pool.query(query, valuesMain) que siempre trae [desde, hasta]. Sin esto,
        -- sin filtros activos la query queda con 0 placeholders y truena con
        -- "bind message supplies 2 parameters, but prepared statement requires 0".
        ${filters}
      ORDER BY mv.fecha_activacion DESC
      LIMIT 3000
    `;

    // ── BACKLOG (NUEVO, 2026-08-18) — detalle fila por fila, mismo criterio que
    // Novonet (indicadores.controller.js, queryBacklogDetalle). Mismo universo
    // que qVentasActivasMes (activada este mes por fecha de ACTIVACIÓN), pero
    // SOLO la porción que la tarjeta KPI ya reporta como "backlog": registrada
    // en Jotform en un mes ANTERIOR al de activación (ver activa_mes/real_mes
    // en queryKPI arriba: backlog = real_mes − activa_mes). Reutiliza `filters`
    // y `valuesMain`, igual que qVentasActivasMes.
    const qBacklogDetalle = `
      SELECT
        mv.id_crm AS "ID_CRM",
        mv.asesor AS "ASESOR",
        ${EXPR_SUPERVISOR} AS "SUPERVISOR_ASIGNADO",
        mv.fecha_registro_jotform AS "FECHA_CREACION_JOT",
        mv.fecha_activacion AS "FECHA_ACTIVACION",
        COALESCE(NULLIF(TRIM(mv.estado_venta), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
        mv.forma_pago AS "FORMA_PAGO",
        mv.estado_regularizacion AS "ESTADO_REGULARIZACION"
      FROM ${MV}
      WHERE ${VENTA_SERVICIO_VELSA_MV}
        AND mv.fecha_activacion IS NOT NULL
        AND ${backlogEnPeriodoSeleccionadoExpr(
          'mv.fecha_activacion::date',
          "(mv.fecha_registro_jotform - INTERVAL '5 hours')::date"
        )}
        -- BACKLOG: registrada en Jotform ANTES del mes en curso (misma
        -- normalización -5h que JF_DATE, arriba).
        ${filters}
      ORDER BY mv.fecha_activacion DESC
      LIMIT 3000
    `;

    // ── POR REGULARIZAR (NUEVO, 2026-08-18) — worklist urgente, SIN filtro de
    // fecha, mismo criterio y mismo lugar que Novonet (indicadores.controller.js,
    // queryRegularizaciones). A diferencia de "Detalle Jotform Velsa" (atado al
    // Período) esta tabla es una lista de pendientes: todo lo que HOY está en
    // estatus POR REGULARIZAR (esPorRegularizarExpr, fuente única de verdad en
    // shared/etapas.js — mismo criterio que ya usa queryKPI arriba), sin
    // importar cuándo se registró o activó. Respeta asesor/supervisor/etc. vía
    // `filters` (las mismas que usa qVentasActivasMes).
    const qPorRegularizar = `
      SELECT
        mv.id_crm AS "ID_CRM",
        mv.asesor AS "ASESOR",
        ${EXPR_SUPERVISOR} AS "SUPERVISOR_ASIGNADO",
        mv.fecha_registro_jotform AS "FECHA_CREACION_JOT",
        mv.fecha_activacion AS "FECHA_ACTIVACION",
        COALESCE(NULLIF(TRIM(mv.estado_venta), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
        mv.estado_regularizacion AS "ESTADO_REGULARIZACION",
        mv.detalle_regularizacion AS "MOTIVO_REGULARIZAR",
        mv.forma_pago AS "FORMA_PAGO",
        mv.inicio_sesion_netlife AS "LOGIN"
      FROM ${MV}
      WHERE ${esPorRegularizarVelsaExpr('mv.estado_regularizacion')}
        -- mismo no-op de conteo de placeholders que qVentasActivasMes: esta
        -- query no acota por $1/$2, pero se ejecuta con "valuesMain" (que
        -- siempre trae [desde, hasta] como $1/$2 + filters).
        AND ${enPeriodoSeleccionadoExpr("(mv.fecha_registro_jotform - INTERVAL '5 hours')::date")}
        ${filters}
      ORDER BY mv.fecha_registro_jotform DESC
      LIMIT 3000
    `;

    // 2026-10-06 (a pedido): "DETALLE BASE JOTFORM" debe reflejar al instante
    // lo que se guarda/edita en envios_ventas. Si el resto del dashboard esta
    // en cache se reutiliza, pero el detalle se vuelve a consultar en vivo.
    //
    // OPTIMIZACIÓN (2026-12-18): en un acierto de caché ya NO se re-ejecutan
    // los dos embudos ni orígenes por etapa (eran 4 consultas en vivo en cada
    // apertura). Esas gráficas se actualizan con el resto del dashboard en
    // cada corte de ~10 min. Solo el DETALLE JOTFORM sigue en vivo (pedido del
    // 2026-10-06), junto con los porcentajes que se calculan de él.
    if (cached) {
      const resNetVivo = await pool.query(qNetlife, valuesMain);
      const metasVivas = calcularMetasGlobalesVelsa(resNetVivo.rows);
      return res.json({
        ...cached,
        ...calcularPlanesHasta600(resNetVivo.rows),
        porcentajeTerceraEdad: metasVivas.totalActivas > 0
          ? Number(((metasVivas.totalTercera / metasVivas.totalActivas) * 100).toFixed(2)) : 0,
        porcentajeTarjeta: metasVivas.totalJotform > 0
          ? Number(((metasVivas.totalTarjeta / metasVivas.totalJotform) * 100).toFixed(2)) : 0,
        dataNetlife: resNetVivo.rows,
      });
    }

    const [
      resSup, resAses, resBkSup, resBkAses,
      resEstados, resEmbudo, resEmbudoDia, resDia,
      resEtapasCRM, resEtapasJot,
      resNetlife, resActivacionesDia, resPlanesDash, resVentasActivasMes,
      resOrigenes, resPorRegularizar, resBacklogDetalle, resOrigenesEtapasDia,
    ] = await ejecutarLoteDashboardVelsa([
      { nombre: 'kpi-supervisores', sql: queryKPI('mv.supervisor', filters), values: valuesMain },
      { nombre: 'kpi-asesores', sql: queryKPI('mv.asesor', filters), values: valuesMain },
      { nombre: 'backlog-supervisores', sql: queryBacklog('mv.supervisor', filtersBk), values: valuesBk },
      { nombre: 'backlog-asesores', sql: queryBacklog('mv.asesor', filtersBk), values: valuesBk },
      { nombre: 'estados-netlife', sql: qEstados, values: valuesMain },
      { nombre: 'embudo-crm', sql: qEmbudo, values: valuesMain },
      { nombre: 'embudo-crm-dia', sql: qEmbudoPorDia, values: valuesMain },
      { nombre: 'jotform-por-dia', sql: qPorDia, values: valuesMain },
      { nombre: 'etapas-crm', sql: qEtapasCRM, values: [] },
      { nombre: 'etapas-jotform', sql: qEtapasJot, values: [] },
      { nombre: 'detalle-jotform', sql: qNetlife, values: valuesMain },
      { nombre: 'activaciones-dia', sql: qActivacionesPorDia, values: valuesMain },
      { nombre: 'planes-categoria', sql: qPlanesDash, values: valuesMain },
      { nombre: 'ventas-activas', sql: qVentasActivasMes, values: valuesMain },
      { nombre: 'origenes', sql: qOrigenes, values: [] },
      { nombre: 'por-regularizar', sql: qPorRegularizar, values: valuesMain },
      { nombre: 'backlog-detalle', sql: qBacklogDetalle, values: valuesMain },
      { nombre: 'origenes-etapas-dia', sql: qOrigenesEtapasDia, values: valuesMain },
    ], 4);

    const supervisores = mergeBacklog(resSup.rows,  resBkSup.rows);
    const asesores     = mergeBacklog(resAses.rows, resBkAses.rows);

    const metasGlobales = calcularMetasGlobalesVelsa(resNetlife.rows);
    // Todos los porcentajes comerciales usan Ingresos Tot. Jot como base.
    // 3ra Edad: base = ventas ACTIVAS (ver calcularMetasGlobalesVelsa).
    const porcentajeTerceraEdad = metasGlobales.totalActivas > 0
      ? Number(((metasGlobales.totalTercera / metasGlobales.totalActivas) * 100).toFixed(2)) : 0;
    const porcentajeTarjeta = metasGlobales.totalJotform > 0
      ? Number(((metasGlobales.totalTarjeta / metasGlobales.totalJotform) * 100).toFixed(2)) : 0;
    const { totalPlanesHasta600, porcentajePlanesHasta600 } = calcularPlanesHasta600(resNetlife.rows);
    const {
      totalBaseTerceraEdadProyectada,
      totalTerceraEdadProyectada,
      porcentajeTerceraEdadProyectada,
    } = calcularTerceraEdadProyectada(resNetlife.rows);

    console.log(`[DASHBOARD-VELSA] ${desde}~${hasta} | Sup:${supervisores.length} Ases:${asesores.length}`);

    const payload = {
      success: true,
      supervisores,
      asesores,
      dataNetlife:           resNetlife.rows,
      estadosNetlife:        resEstados.rows.map(r => ({ estado: r.estado, total: Number(r.total) })),
      graficoEmbudo:         resEmbudo.rows,
      graficoEmbudoPorDia:   resEmbudoDia.rows,
      origenesEtapasDia: resOrigenesEtapasDia.rows,
      periodoOrigenes: { desde, hasta },
      graficoBarrasDia:      resDia.rows,
      graficoActivacionesDia: resActivacionesDia.rows, // NUEVO: activaciones por fecha_activacion_date
      etapasCRM:             resEtapasCRM.rows.map(r => r.etapa),
      etapasJotform:         resEtapasJot.rows.map(r => r.estado_venta),
      origenes:              resOrigenes.rows.map(r => r.origen),
      porcentajeTerceraEdad,
      porcentajeTerceraEdadProyectada,
      totalTerceraEdadProyectada,
      totalBaseTerceraEdadProyectada,
      porcentajeTarjeta,
      porcentajePlanesHasta600,
      totalPlanesHasta600,
      planesPorCategoria: (() => {
        const p = resPlanesDash.rows[0] || {};
        return {
          hogar:        { ingresados: Number(p.hogar_ingresados || 0),        activos: Number(p.hogar_activos || 0) },
          pymes:        { ingresados: Number(p.pymes_ingresados || 0),        activos: Number(p.pymes_activos || 0) },
          adulto_mayor: { ingresados: Number(p.adulto_mayor_ingresados || 0), activos: Number(p.adulto_mayor_activos || 0) },
          profesional:  { ingresados: Number(p.profesional_ingresados || 0),  activos: Number(p.profesional_activos || 0) },
          gamer:        { ingresados: Number(p.gamer_ingresados || 0),        activos: Number(p.gamer_activos || 0) },
          servicios_adicionales: {
            ingresados: Number(p.servicios_adicionales_ingresados || 0),
            activos: Number(p.servicios_adicionales_activos || 0),
          },
        };
      })(),
      // NUEVO: detalle de ventas activas del mes en curso (por fecha de
      // activación, no por fecha de creación) — ver qVentasActivasMes.
      ventasActivas: resVentasActivasMes.rows,
      ventasActivasTotal: resVentasActivasMes.rowCount,
      // NUEVO: worklist de "por regularizar" — ver qPorRegularizar.
      regularizaciones: resPorRegularizar.rows,
      regularizacionesTotal: resPorRegularizar.rowCount,
      // NUEVO: detalle fila por fila del backlog — ver qBacklogDetalle.
      backlogDetalle: resBacklogDetalle.rows,
      backlogDetalleTotal: resBacklogDetalle.rowCount,
    };
    setCacheVelsa(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    console.error('[DASHBOARD-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MONITOREO DIARIO
// ─────────────────────────────────────────────────────────────────────────────
async function getMonitoreoDiarioVelsa(req, res) {
  const cacheKey = 'monitoreo:' + JSON.stringify(req.query);
  const cached = getCacheVelsa(cacheKey);
  if (cached) return res.json(cached);
  try {
    const hoy       = getFechaEcuador();
    const iniciomes = getPrimerDiaMesEcuador();

    const qMon = (columna) => `
      SELECT
        COALESCE(${campoSupervisor(columna)}, 'SIN ASIGNAR') AS nombre_grupo,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date) AS real_mes_leads,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date = $2::date AND ${esGestionableExpr('mv.etapa_crm')}) AS real_dia_leads,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date) AS crm_acumulado,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date = $2::date) AS crm_dia,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date = $2::date AND UPPER(mv.etapa_crm) = 'VENTA SUBIDA') AS v_subida_crm_hoy,
        COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date AND ${esGestionableExpr('mv.etapa_crm')}) AS gestionables
      FROM ${MV}
      WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date
      GROUP BY 1 ORDER BY real_mes_leads DESC
    `;
    const qJotHoy = (columna) => `
      SELECT
        COALESCE(${campoSupervisor(columna)}, 'SIN ASIGNAR') AS nombre_grupo,
        COUNT(*)::int AS v_subida_jot_hoy,
        COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS activos_jot_hoy,
        COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS venta_servicio_jot_hoy
      FROM ${MV}
      ${JOIN_JF_VELSA_MV}
      WHERE mv.fecha_registro_jotform IS NOT NULL
        AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date = $1::date
        AND ${esEstadoIngresoJotformValidoExpr('mv.estado_venta')}
      GROUP BY 1
    `;

    const [resSup, resAses, resJotSup, resJotAses] = await Promise.all([
      pool.query(qMon('mv.supervisor'),    [iniciomes, hoy]),
      pool.query(qMon('mv.asesor'),        [iniciomes, hoy]),
      pool.query(qJotHoy('mv.supervisor'), [hoy]),
      pool.query(qJotHoy('mv.asesor'),     [hoy]),
    ]);

    const merge = (filas, jot) => filas.map(r => {
      const j = jot.find(x => x.nombre_grupo === r.nombre_grupo) || {};
      return {
        ...r,
        v_subida_jot_hoy: Number(j.v_subida_jot_hoy||0),
        real_efectividad: Number(r.real_dia_leads) > 0 ? Number(j.v_subida_jot_hoy || 0) / Number(r.real_dia_leads) * 100 : 0,
        activos_jot_hoy: Number(j.activos_jot_hoy||0),
        venta_servicio_jot_hoy: Number(j.venta_servicio_jot_hoy||0),
      };
    });

    const payload = { success: true, supervisores: merge(resSup.rows, resJotSup.rows), asesores: merge(resAses.rows, resJotAses.rows) };
    setCacheVelsa(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    console.error('[MONITOREO-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// REPORTE 180
// ─────────────────────────────────────────────────────────────────────────────
async function getReporte180Velsa(req, res) {
  const cacheKey = 'reporte180:' + JSON.stringify(req.query);
  const cached = getCacheVelsa(cacheKey);
  if (cached) return res.json(cached);
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;
    const values  = [desde, hasta];
    const filters = buildFilters(req.query, values);

    const qKPIs = `
      SELECT
        COUNT(*) FILTER (WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date) AS ingresos_jot,
        COUNT(*) FILTER (WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date AND ${VENTA_SERVICIO_VELSA_MV}) AS ventas_activas,
        COUNT(*) FILTER (WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date AND ${VENTA_SERVICIO_VELSA_MV}) AS ventas_servicio,
        -- FIX (2026-08-19): denominador unificado a solo fecha de creación CRM
        -- (antes: creación CRM O registro Jotform). Mismo criterio de queryKPI
        -- y de las tarjetas. NOVONET no se toca.
        ROUND(COALESCE(
          COUNT(DISTINCT mv.id_crm) FILTER (WHERE ${esDescarteExactoExpr('mv.etapa_crm')} AND mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date)::numeric
          / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date AND ${esGestionableExpr('mv.etapa_crm')}),0)
        ,0)*100,2) AS pct_descarte,
        ROUND(COALESCE(
          COUNT(*) FILTER (WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date)::numeric
          / NULLIF(COUNT(DISTINCT mv.id_crm) FILTER (WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date AND ${esGestionableExpr('mv.etapa_crm')}),0)
        ,0)*100,2) AS pct_efectividad,
        ROUND(COALESCE(
          COUNT(*) FILTER (WHERE (UPPER(BTRIM(COALESCE(mv.aplica_descuento, ''))) LIKE '%TERCERA EDAD%' OR UPPER(BTRIM(COALESCE(mv.aplica_descuento, ''))) IN ('SI', 'SÍ')) AND ${VENTA_SERVICIO_VELSA_MV} AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date)::numeric
          / NULLIF(COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV} AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date),0)
        ,0)*100,2) AS pct_tercera_edad
      FROM ${MV}
      ${JOIN_JF_VELSA_MV}
      WHERE (mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date OR (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date) ${filters}
    `;
    // FIX (2026-08-19): mismo bug y mismo arreglo que qEmbudo de arriba y que
    // queryEmbudoCRM de Novonet (commit 68a823b) — etapa_crm es del lado CRM,
    // se dedupe por id_crm. qEmbudoJot (abajo) NO se toca: estado_venta es un
    // campo del lado Jotform, y ahí sí interesa contar cada servicio/registro
    // por separado (igual que ingresos_jot y el resto de métricas Jotform de
    // este archivo, que ya usan COUNT(*) a propósito).
    //
    // FIX (2026-08-20): mismo arreglo de normalización (UPPER+TRIM) que
    // qEmbudo — ver la nota completa ahí. Se aplica igual a estado_venta en
    // qEmbudoJot: es el mismo tipo de columna de texto libre y le pasa lo
    // mismo si llega con distinto uso de mayúsculas o un espacio de más.
    const qEmbudoCRM = `
      SELECT UPPER(REPLACE(COALESCE(NULLIF(BTRIM(etapa_viva.etapa_bitrix), ''), NULLIF(BTRIM(etapa_viva.etapa), ''), 'SIN ETAPA'), '_', ' ')) AS etapa,
        COUNT(DISTINCT mv.id_crm)::int AS total
      FROM ${MV}
      JOIN public.bitrix_webhook_leads etapa_viva
        ON etapa_viva.empresa = 'velsa'
       AND BTRIM(etapa_viva.bitrix_id::text) = BTRIM(mv.id_crm::text)
       AND BTRIM(COALESCE(etapa_viva.categoria_id, '')) = '51'
      WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date
        ${filters}
      GROUP BY 1 ORDER BY total DESC
    `;
    const qEmbudoJot = `
      SELECT UPPER(TRIM(COALESCE(mv.estado_venta,'SIN ESTADO'))) AS etapa, COUNT(*)::int AS total
      FROM ${MV} WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date ${filters}
      GROUP BY UPPER(TRIM(COALESCE(mv.estado_venta,'SIN ESTADO'))) ORDER BY total DESC
    `;

    // ─────────────────────────────────────────────────────────────────────
    // PLANES POR CATEGORIA (Hogar / Pymes / Adulto Mayor) - ingresados vs activos
    // Hogar = plan_casa | Pymes = plan_pyme + plan_pyme_corp | Adulto Mayor = plan_hogar_adulto_mayor
    // Usa la misma columna de fecha que "ingresos_jot" (fecha_registro_jotform - 5h)
    // y la misma definicion de "activo" que VENTA_SERVICIO_VELSA_MV (estado_venta ACTIVO).
    // ─────────────────────────────────────────────────────────────────────
    // PERF FIX (2026-06-23): igual que en el dashboard, la MV ya expone las
    // columnas plan_* directamente; se quita JOIN_JF_VELSA_MV (subquery sin
    // filtro de fecha) que sobrecargaba el pool de conexiones.
    const qPlanes = `
      SELECT
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_casa IS NOT NULL AND TRIM(mv.plan_casa::text) <> ''
        ) AS hogar_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND mv.plan_casa IS NOT NULL AND TRIM(mv.plan_casa::text) <> ''
        ) AS hogar_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND (
            (mv.plan_pyme IS NOT NULL AND TRIM(mv.plan_pyme::text) <> '') OR
            (mv.plan_pyme_corp IS NOT NULL AND TRIM(mv.plan_pyme_corp::text) <> '')
          )
        ) AS pymes_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND (
            (mv.plan_pyme IS NOT NULL AND TRIM(mv.plan_pyme::text) <> '') OR
            (mv.plan_pyme_corp IS NOT NULL AND TRIM(mv.plan_pyme_corp::text) <> '')
          )
        ) AS pymes_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(mv.plan_hogar_adulto_mayor::text) <> ''
        ) AS adulto_mayor_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND ${VENTA_SERVICIO_VELSA_MV}
          AND mv.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(mv.plan_hogar_adulto_mayor::text) <> ''
        ) AS adulto_mayor_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_profesional IS NOT NULL AND TRIM(mv.plan_profesional::text) <> ''
        ) AS profesional_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND mv.plan_profesional IS NOT NULL AND TRIM(mv.plan_profesional::text) <> ''
        ) AS profesional_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND mv.plan_centro_red_comercial IS NOT NULL AND TRIM(mv.plan_centro_red_comercial::text) <> ''
        ) AS gamer_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND mv.plan_centro_red_comercial IS NOT NULL AND TRIM(mv.plan_centro_red_comercial::text) <> ''
        ) AS gamer_activos,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND (
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_empaquetado'), '') IS NOT NULL OR
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_adicional'), '') IS NOT NULL
          )
        ) AS servicios_adicionales_ingresados,
        COUNT(*) FILTER (
          WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date
          AND UPPER(TRIM(mv.estado_venta)) = 'ACTIVO'
          AND (
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_empaquetado'), '') IS NOT NULL OR
            NULLIF(TRIM(to_jsonb(mv)->>'servicio_adicional'), '') IS NOT NULL
          )
        ) AS servicios_adicionales_activos
      FROM ${MV}
      WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date ${filters}
    `;

    const [resKPIs, resEmbCRM, resEmbJot, resPlanes] = await Promise.all([
      pool.query(qKPIs,      values),
      pool.query(qEmbudoCRM, values),
      pool.query(qEmbudoJot, values),
      pool.query(qPlanes,    values),
    ]);

    const k = resKPIs.rows[0] || {};
    const payload = {
      success: true,
      kpis: {
        ingresos_jot:     Number(k.ingresos_jot     || 0),
        ventas_activas:   Number(k.ventas_activas   || 0),
        ventas_servicio:  Number(k.ventas_servicio  || 0),
        pct_descarte:     Number(k.pct_descarte     || 0),
        pct_efectividad:  Number(k.pct_efectividad  || 0),
        pct_tercera_edad: Number(k.pct_tercera_edad || 0),
      },
      embudoCRM:     resEmbCRM.rows,
      embudoJotform: resEmbJot.rows,
      mapaCalor:     [],
      planesPorCategoria: (() => {
        const p = resPlanes.rows[0] || {};
        return {
          hogar:        { ingresados: Number(p.hogar_ingresados || 0),        activos: Number(p.hogar_activos || 0) },
          pymes:        { ingresados: Number(p.pymes_ingresados || 0),        activos: Number(p.pymes_activos || 0) },
          adulto_mayor: { ingresados: Number(p.adulto_mayor_ingresados || 0), activos: Number(p.adulto_mayor_activos || 0) },
          profesional:  { ingresados: Number(p.profesional_ingresados || 0),  activos: Number(p.profesional_activos || 0) },
          gamer:        { ingresados: Number(p.gamer_ingresados || 0),        activos: Number(p.gamer_activos || 0) },
          servicios_adicionales: {
            ingresados: Number(p.servicios_adicionales_ingresados || 0),
            activos: Number(p.servicios_adicionales_activos || 0),
          },
        };
      })(),
    };
    setCacheVelsa(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    console.error('[REPORTE180-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONSULTA / DESCARGA
// ─────────────────────────────────────────────────────────────────────────────
async function getConsultaDescargaVelsa(req, res) {
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;

    const filasDetalle = await consultarDetalleJotform(pool, 'velsa', { ...req.query, fechaDesde: desde, fechaHasta: hasta });
    return res.json({ success: true, rows: filasDetalle, registros: filasDetalle, total: filasDetalle.length });

    const asesor = String(req.query.asesor || '').trim();
    const loginNetlife = String(req.query.loginNetlife || '').trim();
    const idBitrix = String(req.query.idBitrix || '').trim();
    const busquedaGeneral = String(req.query.busquedaGeneral || '').trim();
    const values = [desde, hasta];
    const filtros = [];

    const addFiltro = (valor, sql) => {
      if (!valor) return;
      values.push(`%${valor}%`);
      filtros.push(sql.replaceAll('__PARAM__', `$${values.length}`));
    };

    addFiltro(asesor, `(
      COALESCE(jf.codigo_asesor::text, '') ILIKE __PARAM__
      OR COALESCE(jf.nombre_y_codigo_asesor, '') ILIKE __PARAM__
      OR EXISTS (
        SELECT 1 FROM public.usuarios u_filtro
        WHERE (
          UPPER(TRIM(COALESCE(u_filtro.codigo_vendedor, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
          OR UPPER(TRIM(COALESCE(u_filtro.usuario, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
          OR UPPER(TRIM(COALESCE(u_filtro.usuario, ''))) = UPPER(TRIM(COALESCE(jf.inicio_sesion_netlife, '')))
        )
        AND TRIM(CONCAT_WS(' ', u_filtro.nombres, u_filtro.apellidos)) ILIKE __PARAM__
      )
    )`);
    addFiltro(loginNetlife, `COALESCE(jf.inicio_sesion_netlife, '') ILIKE __PARAM__`);
    addFiltro(idBitrix, `(
      COALESCE(jf.id_bitrix_ghl::text, '') ILIKE __PARAM__
      OR COALESCE(jf.id_negociacion_bitrix::text, '') ILIKE __PARAM__
    )`);
    addFiltro(busquedaGeneral, `(
      COALESCE(jf.codigo_asesor::text, '') ILIKE __PARAM__
      OR COALESCE(jf.nombre_y_codigo_asesor, '') ILIKE __PARAM__
      OR COALESCE(jf.inicio_sesion_netlife, '') ILIKE __PARAM__
      OR COALESCE(jf.id_bitrix_ghl::text, '') ILIKE __PARAM__
      OR COALESCE(jf.id_negociacion_bitrix::text, '') ILIKE __PARAM__
      OR COALESCE(jf.estado_venta_netlife, '') ILIKE __PARAM__
      OR EXISTS (
        SELECT 1 FROM public.usuarios u_filtro
        WHERE (
          UPPER(TRIM(COALESCE(u_filtro.codigo_vendedor, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
          OR UPPER(TRIM(COALESCE(u_filtro.usuario, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
          OR UPPER(TRIM(COALESCE(u_filtro.usuario, ''))) = UPPER(TRIM(COALESCE(jf.inicio_sesion_netlife, '')))
        )
        AND TRIM(CONCAT_WS(' ', u_filtro.nombres, u_filtro.apellidos)) ILIKE __PARAM__
      )
    )`);
    const filtrosSql = filtros.length ? `AND ${filtros.join('\n        AND ')}` : '';

    // FIX: esta pantalla ("CONSULTA Y DESCARGA — VELSA") muestra la data CRUDA de
    // Jotform, no la MV de indicadores. Antes consultaba la MV y devolvía la data
    // en `registros`, mientras el frontend leía `rows`: quedaba rows=undefined y
    // `rows.length` reventaba el render (pantalla en blanco). Ademas ninguna de
    // las 21 columnas de la pantalla existe en la MV.
    // Se consulta directamente la vista de Jotform (la misma que anuncia la UI) y
    // se responde con `rows` + `registros` por compatibilidad.
    const result = await pool.query(`
      SELECT
        -- FECHA (fix 2026-09-23): el sync guardó la hora de la API de JotForm
        -- (horario Nueva York) como si fuera hora Ecuador => quedaba +1h y los
        -- envíos de 23:00-23:59 salían al día siguiente. Se corrige aquí.
        ((jf.created_at AT TIME ZONE 'America/Guayaquil') AT TIME ZONE 'America/New_York') AS created_at,
        jf.id_bitrix_ghl,
        jf.id_negociacion_bitrix,
        jf.codigo_asesor,
        jf.nombre_y_codigo_asesor,
        COALESCE((
          SELECT NULLIF(TRIM(CONCAT_WS(' ', u.nombres, u.apellidos)), '')
          FROM public.usuarios u
          WHERE UPPER(TRIM(COALESCE(u.codigo_vendedor, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
             OR UPPER(TRIM(COALESCE(u.usuario, ''))) = UPPER(TRIM(COALESCE(jf.codigo_asesor, '')))
             OR UPPER(TRIM(COALESCE(u.usuario, ''))) = UPPER(TRIM(COALESCE(jf.inicio_sesion_netlife, '')))
          ORDER BY u.activo DESC, u.id DESC
          LIMIT 1
        ), NULLIF(TRIM(jf.nombre_y_codigo_asesor), ''), '') AS nombre_completo_asesor,
        jf.plan_casa,
        jf.plan_profesional,
        jf.plan_pyme,
        jf.plan_hogar_adulto_mayor,
        jf.plan_pyme_corp,
        jf.plan_centro_red_comercial,
        NULLIF(TRIM(jf.answers->'241'->>'answer'), '') AS plan_gamer,
        jf.aplica_descuento,
        jf.servicio_normales,
        jf.inicio_sesion_netlife,
        jf.estado_venta_netlife,
        jf.forma_pago,
        jf.fecha_ingresa_telcos,
        jf.fecha_agenda,
        jf.fecha_activacion_telcos,
        jf.provincia,
        jf.ciudad,
        jf.observacion_venta,
        jf.estado_regularizacion_novo,
        jf.detalle_regularizacion,
        jf.answers->'186' AS _pregunta_regularizacion
      FROM public.vw_jotform_velsa_netlife_completo jf
      WHERE (((jf.created_at AT TIME ZONE 'America/Guayaquil') AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/Guayaquil')::date
            BETWEEN $1::date AND $2::date
        ${filtrosSql}
      ORDER BY jf.created_at DESC
      LIMIT 10000
    `, values);

    const rows = result.rows.map(row => {
      const estado = nombreEstadoRegularizacionVelsa(row.estado_regularizacion_novo, row._pregunta_regularizacion);
      const { _pregunta_regularizacion, ...registro } = row;
      return { ...registro, estado_regularizacion_novo: estado };
    });

    res.json({
      success: true,
      rows,
      registros: rows,
      total: rows.length,
    });
  } catch (error) {
    console.error('[CONSULTA-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// STATUS MV
// ─────────────────────────────────────────────────────────────────────────────
async function getStatusMaterializedView(req, res) {
  try {
    const result = await pool.query(`
      SELECT schemaname, matviewname, ispopulated,
        pg_size_pretty(pg_total_relation_size(schemaname||'.'||matviewname)) AS size
      FROM pg_matviews WHERE matviewname = 'mv_indicadores_velsa_completo'
    `);
    const total = await pool.query(`SELECT COUNT(*) AS total FROM public.mv_indicadores_velsa_completo`);
    res.json({ success: true, status: result.rows[0] || {}, totalRegistros: Number(total.rows[0]?.total || 0) });
  } catch (error) {
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DETALLE CRM
// ─────────────────────────────────────────────────────────────────────────────
async function getDetalleCRMData(req, res) {
  const cacheKey = 'detalle-crm:' + JSON.stringify(req.query);
  const cached = getCacheVelsa(cacheKey);
  if (cached) return res.json(cached);
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;
    const values  = [desde, hasta];
    const filters = buildFilters(req.query, values);

    // FIX (2026-08-27, leads reales): mismo bug que qOrigenes -- esta query
    // comparte "filters" con queries del lado Jotform, asi que no se cambia el
    // FROM (romperia esos filtros); se deduplica con DISTINCT en su lugar.
    // FIX (2026-08-27, data completa): se quita LIMIT 6000 a pedido - este es
    // el export "Detalle CRM" (lado Bitrix); no debe truncarse silenciosamente
    // en rangos de fecha grandes.
    // OPTIMIZACIÓN (2026-12-18): la razón de descarte se buscaba con una
    // subconsulta POR CADA FILA (BTRIM(bitrix_id::text) no usa índices), es
    // decir, un recorrido de bitrix_webhook_leads por cada lead del período.
    // Ahora: 1) se arma la base del período; 2) se leen UNA vez solo los leads
    // de esos IDs; 3) se cruzan. Mismas filas y columnas. Si un lead tiene
    // varios registros en el webhook, se prefiere el que sí trae razón.
    const result = await pool.query(`
      WITH base AS (
        SELECT DISTINCT
          mv.id_crm AS "ID_CRM", mv.etapa_crm AS "ETAPA_CRM",
          TO_CHAR(mv.fecha_creacion_crm, 'YYYY-MM-DD') AS "FECHA_CREACION_CRM",
          mv.asesor AS "ASESOR",
          TO_CHAR(mv.fecha_creacion_crm, 'HH24:MI:SS') AS "HORA_CREACION",
          ${EXPR_SUPERVISOR} AS "SUPERVISOR_ASIGNADO",
          TO_CHAR(mv.fecha_modificacion_crm, 'YYYY-MM-DD') AS "FECHA_MODIFICACION",
          TO_CHAR(mv.fecha_modificacion_crm, 'HH24:MI:SS') AS "HORA_MODIFICACION",
          mv.origen AS "ORIGEN",
          BTRIM(mv.id_crm::text) AS id_txt
        FROM ${MV}
        WHERE mv.fecha_creacion_crm::date BETWEEN $1::date AND $2::date ${filters}
      ),
      razones AS (
        SELECT DISTINCT ON (BTRIM(w.bitrix_id::text))
          BTRIM(w.bitrix_id::text) AS id_txt,
          NULLIF(BTRIM(w.razon_descarte), '') AS razon
        FROM public.bitrix_webhook_leads w
        WHERE w.empresa = 'velsa'
          AND BTRIM(w.bitrix_id::text) IN (SELECT id_txt FROM base)
        ORDER BY BTRIM(w.bitrix_id::text), (NULLIF(BTRIM(w.razon_descarte), '') IS NULL)
      )
      SELECT b."ID_CRM", b."ETAPA_CRM", b."FECHA_CREACION_CRM", b."ASESOR", b."HORA_CREACION",
             b."SUPERVISOR_ASIGNADO", b."FECHA_MODIFICACION", b."HORA_MODIFICACION", b."ORIGEN",
             r.razon AS "RAZON_DESCARTE"
      FROM base b
      LEFT JOIN razones r ON r.id_txt = b.id_txt
      ORDER BY b."FECHA_CREACION_CRM" DESC, b."HORA_CREACION" DESC
    `, values);

    console.log(`[DETALLE-CRM-VELSA] ${desde}~${hasta} | ${result.rowCount} registros`);
    const payload = { success: true, registros: result.rows, total: result.rowCount };
    setCacheVelsa(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    console.error('[DETALLE-CRM-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ACTIVAS
// ─────────────────────────────────────────────────────────────────────────────
async function getActivasVelsa(req, res) {
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;
    const values  = [desde, hasta];
    const filters = buildFilters(req.query, values);

    const result = await pool.query(`
      SELECT
        COALESCE(NULLIF(${normalizarAsesorSQL(EXPR_SUPERVISOR)}, ''), 'SIN ASIGNAR') AS supervisor,
        COALESCE(NULLIF(${normalizarAsesorSQL('mv.asesor')}, ''), 'SIN ASIGNAR') AS asesor,
        COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS activas,
        COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS venta_servicio,
        COUNT(*)::int AS total_jotform
      FROM ${MV}
      ${JOIN_JF_VELSA_MV}
      WHERE (mv.fecha_registro_jotform - INTERVAL '5 hours')::date BETWEEN $1::date AND $2::date ${filters}
      GROUP BY 1,2 ORDER BY activas DESC
    `, values);

    res.json({ success: true, registros: result.rows });
  } catch (error) {
    console.error('[ACTIVAS-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// BACKLOG
// ─────────────────────────────────────────────────────────────────────────────
async function getBacklogVelsa(req, res) {
  try {
    const hoy    = getFechaEcuador();
    const values = [req.query.fechaDesde || hoy];
    const filters = buildFilters(req.query, values);

    const result = await pool.query(`
      SELECT
        COALESCE(NULLIF(${normalizarAsesorSQL(EXPR_SUPERVISOR)}, ''), 'SIN ASIGNAR') AS supervisor,
        COALESCE(NULLIF(${normalizarAsesorSQL('mv.asesor')}, ''), 'SIN ASIGNAR') AS asesor,
        COUNT(DISTINCT mv.id_jotform)::int AS backlog
      FROM ${MV}
      WHERE mv.id_jotform IS NOT NULL
        AND mv.fecha_registro_jotform IS NOT NULL
        AND (mv.fecha_registro_jotform - INTERVAL '5 hours')::date < $1::date
        AND ${VENTA_SERVICIO_VELSA_MV}
        ${filters}
      GROUP BY 1,2 ORDER BY backlog DESC
    `, values);

    res.json({ success: true, registros: result.rows });
  } catch (error) {
    console.error('[BACKLOG-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ACTIVACIONES POR DÍA (endpoint independiente — solo usa fecha_activacion_date)
// No modifica ningún KPI ni cálculo existente del dashboard.
// ─────────────────────────────────────────────────────────────────────────────
async function getActivacionesPorDiaVelsa(req, res) {
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;
    const values = [desde, hasta];

    let filters = '';
    if (req.query.asesor)      { values.push(`%${req.query.asesor}%`);      filters += ` AND mv.asesor ILIKE $${values.length}`; }
    if (req.query.supervisor)  { values.push(`%${req.query.supervisor}%`);  filters += ` AND ${EXPR_SUPERVISOR} ILIKE $${values.length}`; }
    if (req.query.estadoVenta) { values.push(`%${req.query.estadoVenta}%`); filters += ` AND mv.estado_venta ILIKE $${values.length}`; }

    const result = await pool.query(`
      SELECT
        mv.fecha_activacion_date::date::text AS fecha,
        COUNT(*)::int AS activaciones
      FROM public.mv_indicadores_velsa_completo mv
      WHERE ${VENTA_SERVICIO_VELSA_MV}
        AND mv.fecha_activacion_date IS NOT NULL
        AND mv.fecha_activacion_date::date BETWEEN $1::date AND $2::date
        ${filters}
      GROUP BY mv.fecha_activacion_date::date
      ORDER BY mv.fecha_activacion_date::date ASC
    `, values);

    res.json({ success: true, rows: result.rows });
  } catch (error) {
    console.error('[ACTIVACIONES-DIA-VELSA]', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}


// ─────────────────────────────────────────────────────────────────────────────
// MAPA DE CALOR — REPORTE 180° (2026-12-18)
// ─────────────────────────────────────────────────────────────────────────────
// Antes getReporte180Velsa devolvía `mapaCalor: []` fijo y la sección salía
// siempre vacía. Ahora el mapa tiene su PROPIO endpoint para no encarecer el
// reporte: el frontend solo lo llama cuando el usuario abre la sección (ni al
// entrar a la pestaña ni en la precarga), y el resultado usa la misma caché de
// 10 minutos que el resto de Velsa.
//
//   vista=ciudad → filas: ciudad (top 15 + "OTRAS"), columnas: día del período
//   vista=hora   → filas: día de la semana (LUN..DOM), columnas: hora del día
//
// Cada celda trae ingresos (mismo criterio que la tarjeta "Ventas ingresos JOT")
// y activas (mismo criterio que "Ventas activas"). El % de activación se calcula
// en el frontend (activas ÷ ingresos).
//
// La ciudad viene de Jotform (mv.ciudad, ver VELSA_MV_WEBHOOK_V2.sql). El
// descarte y la efectividad de las tarjetas NO se pueden abrir por ciudad: se
// calculan sobre leads del CRM, y un lead que nunca llegó a Jotform no tiene
// ciudad.
//
// Rendimiento: el rango de fechas se escribe sobre la columna sin transformar
// (equivalente a "(fecha - 5h)::date BETWEEN desde AND hasta") para que use
// idx_mv_velsa_ts_jot, y la consulta devuelve solo los totales agrupados.
// ─────────────────────────────────────────────────────────────────────────────
const { armarMapaCalor, sqlCiudadNormalizada, FECHA_ISO } = require('../shared/mapaCalor');

async function getMapaCalorVelsa(req, res) {
  const vista = req.query.vista === 'hora' ? 'hora' : 'ciudad';
  const cacheKey = 'mapa-calor:' + JSON.stringify(req.query);
  const cached = getCacheVelsa(cacheKey);
  if (cached) return res.json(cached);
  try {
    const hoy   = getFechaEcuador();
    const desde = req.query.fechaDesde || hoy;
    const hasta = req.query.fechaHasta || hoy;
    if (!FECHA_ISO.test(desde) || !FECHA_ISO.test(hasta)) {
      return res.status(400).json({ success: false, error: 'Fechas inválidas' });
    }
    const values  = [desde, hasta];
    const { vista: _vista, ...filtrosQuery } = req.query;
    const filters = buildFilters(filtrosQuery, values);

    const TS = `(mv.fecha_registro_jotform - INTERVAL '5 hours')`;
    const exprFila = vista === 'ciudad'
      ? sqlCiudadNormalizada('mv.ciudad')
      : `EXTRACT(ISODOW FROM ${TS})::int::text`;
    const exprCol = vista === 'ciudad'
      ? `TO_CHAR(${TS}::date, 'YYYY-MM-DD')`
      : `EXTRACT(HOUR FROM ${TS})::int::text`;

    const { rows } = await pool.query(`
      SELECT ${exprFila} AS fila,
             ${exprCol}  AS col,
             COUNT(*)::int AS ingresos,
             COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VELSA_MV})::int AS activas
      FROM ${MV}
      WHERE mv.fecha_registro_jotform >= ($1::date + INTERVAL '5 hours')
        AND mv.fecha_registro_jotform <  ($2::date + INTERVAL '1 day 5 hours')
        ${filters}
      GROUP BY 1, 2
    `, values);

    const payload = armarMapaCalor({ rows, vista, desde, hasta });
    setCacheVelsa(cacheKey, payload);
    res.json(payload);
  } catch (error) {
    console.error('[MAPA-CALOR-VELSA] Error:', error);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// FORZAR REFRESH (LIVIANO) — botón "Forzar Refresh" del frontend.
// ⚠️ IMPORTANTE: NO ejecuta REFRESH MATERIALIZED VIEW. Ese refresh es pesado
// (>90 s, bloquea la MV y tumbó la BD en el pasado — por eso su cron está
// desactivado en server.js). La MV la refresca el pipeline de sincronización
// (Bitrix/GHL/JotForm) fuera de la app.
//
// Lo que SÍ hace este botón: vacía el caché en memoria del servidor para que la
// próxima consulta lea la MV al instante (saltándose la ventana de 10 min). Es
// una operación de milisegundos y no genera carga en la BD.
// ─────────────────────────────────────────────────────────────────────────────
async function forceRefreshVelsa(req, res) {
  try {
    const limpiadas = clearCacheVelsa();
    console.log(`[FORCE-REFRESH-VELSA] Caché limpiado (${limpiadas} entradas)`);
    res.json({ success: true, cacheLimpiado: limpiadas });
  } catch (error) {
    console.error('[FORCE-REFRESH-VELSA] ❌', error.message);
    res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
  }
}

module.exports = {
  getSupervisorExpr: () => EXPR_SUPERVISOR,
  normalizarAsesorSQL,
  getIndicadoresDashboardVelsa,
  getMonitoreoDiarioVelsa,
  getReporte180Velsa,
  getMapaCalorVelsa,
  getConsultaDescargaVelsa,
  getStatusMaterializedView,
  getDetalleCRMData,
  getActivasVelsa,
  getBacklogVelsa,
  getActivacionesPorDiaVelsa,
  forceRefreshVelsa,
};
