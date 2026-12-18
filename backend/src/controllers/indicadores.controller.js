const pool = require('../config/db');
const { armarMapaCalor, sqlCiudadNormalizada, FECHA_ISO } = require('../shared/mapaCalor');
const { esPagoTarjeta, esPagoTarjetaSql } = require('../shared/formaPago');

// Ejecutar muchos scans grandes a la vez hace que compitan por I/O y que cada
// uno alcance el query_timeout de 90 s. Este ejecutor conserva el orden de los
// resultados, limita la concurrencia y deja el nombre exacto en los logs.
async function ejecutarLoteDashboard(tareas, concurrencia = 4) {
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
                if (ms >= 5000) console.log(`[DASHBOARD SQL] ${tarea.nombre}: ${ms} ms`);
            } catch (error) {
                const ms = Date.now() - inicio;
                console.error(`[DASHBOARD SQL] ${tarea.nombre} fallo tras ${ms} ms:`, error.message);
                error.message = `${tarea.nombre}: ${error.message}`;
                throw error;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrencia, tareas.length) }, worker));
    return resultados;
}

// "3ra Edad %" = ventas ACTIVAS con descuento de tercera edad / total de
// ventas ACTIVAS (2026-12-16). Antes dividia para todos los ingresos y solo
// reconocia el texto exacto "SI POR TERCERA EDAD", dejando fuera las que
// vienen como "SÍ" (la mayoria): mostraba 0,8% cuando el real era ~11%.
// Mismo criterio de texto que calcularTerceraEdadProyectada.
function esDescuentoTerceraEdad(valor) {
    const v = String(valor || '').trim().toUpperCase();
    return v.includes('TERCERA EDAD') || v === 'SI' || v === 'SÍ';
}

function calcularMetasGlobalesDesdeDetalle(filas = []) {
    let totalTerceraEdad = 0;
    let totalActivas = 0;
    let totalTarjeta = 0;
    for (const fila of filas) {
        if (esPagoTarjeta(fila.FORMA_PAGO)) totalTarjeta += 1;
        const activo = String(fila.ESTADO_NETLIFE || '').trim().toUpperCase() === 'ACTIVO';
        if (!activo) continue;
        totalActivas += 1;
        if (esDescuentoTerceraEdad(fila.APLICA_DESCUENTO)) totalTerceraEdad += 1;
    }
    return { totalTerceraEdad, totalActivas, totalTarjeta, totalJotform: filas.length };
}
const { filtroOrigenBitrix, dealNovonet } = require('../shared/origenIndicadores');
const { fuenteJotNovonet } = require('../shared/fuenteJotNovonet');
const filtroOrigenNovonet = (values, origenes = [], alias = 'mb') => filtroOrigenBitrix({ empresa: 'novonet', deal: dealNovonet(alias), origenes, values });
const enPipelineNovonet = (alias = 'mb') => `EXISTS (
    SELECT 1
    FROM public.bitrix_webhook_leads pipeline_novonet
    WHERE pipeline_novonet.empresa = 'novonet'
      AND BTRIM(pipeline_novonet.bitrix_id::text) = ${dealNovonet(alias)}
      AND BTRIM(COALESCE(pipeline_novonet.categoria_id, '')) = '19'
)`;


// ─────────────────────────────────────────────────────────────────────────────
// TABLA OFICIAL DE ETAPAS (GESTIONABLE / DESCARTE / LEADS TOTALES)
// FUENTE ÚNICA DE VERDAD: backend/src/shared/etapas.js
// NO redefinir las listas aquí: si divergen, cada pantalla muestra un número
// distinto para el mismo indicador (fue exactamente lo que pasó con las etapas
// DUPLICADO / REMARKETING / REGULARIZACION).
// ─────────────────────────────────────────────────────────────────────────────
const {
    esLeadTotalExpr,
    esDescarteExpr,
    sumaReporteExpr,
    ETAPAS_NO_GESTIONABLES,
    esGestionableExpr: _esGestionableExpr,
    sqlListaUpper: _sqlListaUpper,
    esPorRegularizarExpr,
    descarteIndicadoresExpr,
    esDescarteExactoExpr,
    esEstadoIngresoJotformValidoExpr,
    esIngresoJotformExpr,
    esIngresoJotformAcidoExpr
} = require('../shared/etapas');
const { normalizarAsesorExpr } = require('../shared/normalizarAsesor');
const { fuenteDetalleJotform, columnasDetalleJotform, joinsDetalleJotform, calcularPlanesHasta600, calcularTerceraEdadProyectada, consultarDetalleJotform } = require('../shared/detalleJotformEnviosVentas');
const {
    enPeriodoSeleccionadoExpr,
    backlogEnPeriodoSeleccionadoExpr,
    asesorResueltoNormalizadoExpr,
} = require('../shared/vistaAsesorPeriodo');
// INNEGOCIABLE SÍ cuenta como gestionable (2026-10-05). La regla vive en
// shared/etapas.js, igual para todos los módulos.
const esGestionableExpr = (col) => _esGestionableExpr(col);
// ─────────────────────────────────────────────────────────────────────────────
// VENTA DE SERVICIO: misma condición de "venta activa" (estatus = ACTIVO) PERO
// solo cuenta si al menos uno de los campos de "plan" tiene datos reales. Si
// ninguna columna de plan tiene dato, es un servicio adicional (no una venta de
// producto) y por lo tanto NO se cuenta como venta_servicio.
//
// `mestra_bitrix` (mb) NO tiene las columnas plan_*, así que se hace un LEFT
// JOIN hacia `vista_analisis_novonet` (van) usando mb.j_id_bitrix = van.id_bitrix
// para poder evaluarlas, sin tocar el esquema de mestra_bitrix.
//
// FIX (2026-06-23): `vista_analisis_novonet` puede tener MÁS DE UNA fila por
// id_bitrix. Un LEFT JOIN directo multiplica las filas de mb que matchean,
// inflando todos los COUNT(*) de las queries que usan este JOIN (se detectó
// con "ingresos jotform" mostrando 910 cuando la descarga real de Jotform
// daba 858). Se deduplica primero con GROUP BY antes de unir, garantizando
// 1 fila de van por cada id_bitrix.
// ─────────────────────────────────────────────────────────────────────────────
const JOIN_VAN_NOVONET = `LEFT JOIN (
    SELECT
        id_bitrix,
        MAX(plan_casa)               AS plan_casa,
        MAX(plan_profesional)        AS plan_profesional,
        MAX(plan_pyme)                AS plan_pyme,
        MAX(plan_pyme_corp)          AS plan_pyme_corp,
        MAX(plan_hogar_adulto_mayor) AS plan_hogar_adulto_mayor,
        MAX(plan_centro_comercial)   AS plan_centro_comercial,
        MAX(NULLIF(TRIM(to_jsonb(van_src)->>'servicio_empaquetado'), '')) AS servicio_empaquetado,
        MAX(NULLIF(TRIM(to_jsonb(van_src)->>'servicio_adicional'), '')) AS servicio_adicional
    FROM public.vista_analisis_novonet van_src
    GROUP BY id_bitrix
) van ON mb.j_id_bitrix::text = van.id_bitrix::text`;

const HAS_PLAN_VAN = `(
    (van.plan_casa IS NOT NULL AND TRIM(van.plan_casa::text) <> '') OR
    (van.plan_profesional IS NOT NULL AND TRIM(van.plan_profesional::text) <> '') OR
    (van.plan_pyme IS NOT NULL AND TRIM(van.plan_pyme::text) <> '') OR
    (van.plan_pyme_corp IS NOT NULL AND TRIM(van.plan_pyme_corp::text) <> '') OR
    (van.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(van.plan_hogar_adulto_mayor::text) <> '') OR
    (van.plan_centro_comercial IS NOT NULL AND TRIM(van.plan_centro_comercial::text) <> '')
)`;
const VENTA_SERVICIO_VAN = `(UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO' AND ${HAS_PLAN_VAN})`;
// Solo Novonet: un servicio adicional sin ningún plan no es una activación.
// EXISTS evita multiplicar registros cuando JotForm tiene varias filas por ID.
const ACTIVACION_CON_PLAN = `(
    UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
    AND EXISTS (
        SELECT 1 FROM public.vista_analisis_novonet plan_validacion
        WHERE plan_validacion.id_bitrix::text = mb.j_id_bitrix::text
        AND ${HAS_PLAN_VAN.replaceAll('van.', 'plan_validacion.')}
    )
)`;

// ─────────────────────────────────────────────────────────────────────────────
// Caché de nivel módulo para consultas estáticas (etapas CRM / Jotform)
// Se refresca cada 5 minutos para no saturar el pool con queries repetitivas
// ─────────────────────────────────────────────────────────────────────────────
let _cacheEtapas    = null;
let _cacheEtapasTTL = 0;
const CACHE_TTL_MS  = 5 * 60 * 1000; // 5 minutos

// ─────────────────────────────────────────────────────────────────────────────
// Caché de resultados del dashboard (2 minutos por combinación de parámetros)
// Evita re-ejecutar las 11 queries cuando el usuario recarga con los mismos
// filtros, o cuando múltiples usuarios piden el mismo período simultáneamente.
// ─────────────────────────────────────────────────────────────────────────────
const _cacheDashboard = new Map();

// La data de Novonet llega por lotes (sync Bitrix/JotForm) y solo cambia en cada
// "corte" de ~10 min. En vez de un TTL rodante de 2 min, el caché vive hasta el
// próximo corte (minutos terminados en 1: :01,:11,:21,...). Así, dentro de la
// misma ventana de 10 min, toda consulta sale de caché = rápida y sin tocar la
// BD; y nunca se sirve data de un ciclo viejo.
const msHastaProximoCorte = () => {
    const now = new Date();
    const cut = new Date(now);
    cut.setSeconds(0, 0);
    do { cut.setMinutes(cut.getMinutes() + 1); } while (cut.getMinutes() % 10 !== 1);
    return cut.getTime() - now.getTime();
};

const getDashboardCache = (key) => {
    const entry = _cacheDashboard.get(key);
    if (entry && Date.now() < entry.ttl) return entry.data;
    _cacheDashboard.delete(key);
    return null;
};
const setDashboardCache = (key, data) => {
    _cacheDashboard.set(key, { data, ttl: Date.now() + msHastaProximoCorte() });
    // Purgar entradas expiradas si el mapa crece demasiado (máx 100 entradas)
    if (_cacheDashboard.size > 100) {
        const ahora = Date.now();
        for (const [k, v] of _cacheDashboard) if (ahora > v.ttl) _cacheDashboard.delete(k);
    }
};

const getEtapasCache = async () => {
  const ahora = Date.now();
  if (_cacheEtapas && ahora < _cacheEtapasTTL) return _cacheEtapas;

  const [resCRM, resJot, resOrigenes] = await Promise.all([
    pool.query(`SELECT DISTINCT mb.b_etapa_de_la_negociacion AS etapa
                FROM public.vw_mestra_novonet_live mb
                WHERE mb.b_etapa_de_la_negociacion IS NOT NULL
                  AND TRIM(mb.b_etapa_de_la_negociacion) <> ''
                ORDER BY etapa ASC`),
    pool.query(`SELECT DISTINCT COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') AS etapa
                FROM public.vw_mestra_novonet_live mb
                ORDER BY etapa ASC`),
    // Orígenes REALES presentes en la data (antes el filtro usaba una lista
    // hardcodeada de 6 canales que dejaba fuera la mayoría).
    // FIX (2026-08-27): antes leía de vw_bitrix_novonet, que hace FULL OUTER
    // JOIN con mestra_bitrix y puede repetir un mismo lead N veces (N ventas
    // Jotform enganchadas al mismo bitrix_id) -> el total salía inflado vs
    // Bitrix real. bitrix_webhook_leads es 1 fila por lead (UNIQUE empresa +
    // bitrix_id) y es la fuente viva del webhook: para un conteo puro de
    // origen/Bitrix no hace falta pasar por el JOIN con Jotform.
    pool.query(`SELECT source AS origen, COUNT(*)::int AS total
                FROM public.bitrix_webhook_leads
                WHERE empresa = 'novonet'

                  AND NULLIF(TRIM(source), '') IS NOT NULL
                  AND ${esLeadTotalExpr('etapa_bitrix')}
                GROUP BY 1
                ORDER BY total DESC, origen ASC`),
  ]);

  _cacheEtapas    = {
    etapasCRM: resCRM.rows.map(r => r.etapa),
    etapasJotform: resJot.rows.map(r => r.etapa),
    origenes: resOrigenes.rows.map(r => r.origen),
  };
  _cacheEtapasTTL = ahora + CACHE_TTL_MS;
  return _cacheEtapas;
};

const getFechaEcuador = () => {
    const ahora = new Date();
    return ahora.toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });
};

const getPrimerDiaMesEcuador = () => {
    const ahora = new Date();
    const fechaEcuador = new Date(ahora.toLocaleString('en-US', { timeZone: 'America/Guayaquil' }));
    return `${fechaEcuador.getFullYear()}-${String(fechaEcuador.getMonth() + 1).padStart(2, '0')}-01`;
};

// PERFORMANCE FIX (2026-07-22): antes esto emitía un CASE+regex+TO_DATE inline
// que NO es indexable (text::date y TO_DATE no son IMMUTABLE), forzando Seq Scan
// de mestra_bitrix en cada query → "Query read timeout" (90s) bajo carga.
// Ahora emite public.parse_fecha_flex(col::text): función IMMUTABLE con la MISMA
// lógica, respaldada por índices funcionales (ver fix_dashboard_performance.sql).
// La función se auto-provisiona al arrancar en config/db.js.
const parseFecha = (col) => `public.parse_fecha_flex(${col}::text)`;

// ─────────────────────────────────────────────────────────────────────────────
// JOIN LATERAL con fallback de mes:
// 1. Busca el mes exacto de la fecha del registro en empleados
// 2. Si no existe ese mes, usa el código de mes más alto disponible para ese asesor
// 3. Si el asesor no existe en empleados, el LEFT JOIN devuelve NULL (asesor igual aparece)
// Esto garantiza que TODOS los asesores aparecen aunque no tengan registro
// para el mes exacto (ej: solo existen codigo='3' y codigo='4')
// ─────────────────────────────────────────────────────────────────────────────
const joinEmpleadosDedup = `
LEFT JOIN LATERAL (
    SELECT e2.supervisor, e2.codigo, e2.nombre_completo
    FROM public.empleados e2
    WHERE e2.nombre_completo = mb.b_persona_responsable
    ORDER BY
        CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
            ${parseFecha('mb.b_cerrado')},
            ${parseFecha('mb.b_creado_el_fecha')}
        ))::text THEN 0 ELSE 1 END,
        e2.codigo::int DESC
    LIMIT 1
) e ON true`;

// ─────────────────────────────────────────────────────────────────────────────
// RESPONSABLE (ASESOR) DESDE EL WEBHOOK DE BITRIX — 2026-08-13
// ─────────────────────────────────────────────────────────────────────────────
// PROBLEMA: en el detalle Jotform la columna ASESOR salía casi siempre como
// 'REVISAR'. Ese literal NO lo pone el backend: viene guardado tal cual en
// mestra_bitrix.b_persona_responsable (la carga histórica lo dejó así cuando no
// pudo resolver al dueño del lead). El responsable REAL sí existe, pero vive en
// public.bitrix_webhook_leads.responsible, que se actualiza con cada webhook.
//
// SOLUCIÓN: cruzar mestra_bitrix.j_id_bitrix con bitrix_webhook_leads.bitrix_id
// y preferir el responsable del webhook.
//
// ⚠ CRÍTICO — FILTRO POR EMPRESA:
// La llave única de bitrix_webhook_leads es COMPUESTA: (empresa, bitrix_id),
// NO bitrix_id solo. Novonet y Velsa son DOS cuentas Bitrix separadas y el
// mismo número de negociación existe en ambas (ver la cabecera de
// bitrixWebhook.controller.js y la migración, sección de llave compuesta).
//
// Sin "AND bwl.empresa = 'novonet'" pasan DOS cosas malas:
//   1) el detalle muestra el asesor de VELSA en una venta de NOVONET
//      (caso real: id 540625 salía con la asesora de Velsa en vez de la de
//       Novonet), y
//   2) si el id existe en las dos empresas, el LEFT JOIN devuelve 2 filas y
//      DUPLICA el registro en el detalle.
// Este controller es el de NOVONET (queryCRM lee public.vw_bitrix_novonet_v2),
// por eso se fija el literal 'novonet'. El equivalente de Velsa vive en
// indicadoresVelsa*.controller.js y debe usar 'velsa'.
//
// El historial (bitrix_webhook_leads_historial) NO se toca: ese sí tiene N
// filas por lead y rompería los totales.
//
// BTRIM en ambos lados: j_id_bitrix es numérico/texto según el origen y el
// webhook guarda VARCHAR; sin normalizar, el cruce falla en silencio.
const joinResponsableWebhook = `
LEFT JOIN public.bitrix_webhook_leads bwl
       ON BTRIM(bwl.bitrix_id::text) = BTRIM(mb.j_id_bitrix::text)
      AND bwl.empresa = 'novonet'`;

// Expresión del ASESOR ya resuelto. Orden de prioridad:
//   1) responsible del webhook (fuente viva)
//   2) b_persona_responsable de mestra_bitrix (histórico), si NO es 'REVISAR'
//   3) 'REVISAR' como último recurso (no hay dato en ninguna de las dos)
// Si algún día se quiere invertir la prioridad, basta con cambiar el orden de
// los dos primeros NULLIF de este COALESCE.
const ASESOR_RESUELTO = `
        COALESCE(
            NULLIF(BTRIM(bwl.responsible), ''),
            CASE WHEN UPPER(BTRIM(mb.b_persona_responsable)) = 'REVISAR'
                 THEN NULL
                 ELSE NULLIF(BTRIM(mb.b_persona_responsable), '')
            END,
            'REVISAR'
        )`;
const ASESOR_RESUELTO_NORMALIZADO = asesorResueltoNormalizadoExpr(ASESOR_RESUELTO);

// Supervisor recalculado a partir del asesor YA RESUELTO. Sin esto, el detalle
// mostraría el asesor real del webhook pero el supervisor del nombre viejo
// ('REVISAR'), que es justamente el desfase que se ve hoy en pantalla.
// Se deja e.supervisor como fallback para no perder filas ya correctas.
const joinSupervisorResuelto = `
LEFT JOIN LATERAL (
    SELECT e3.supervisor
    FROM public.empleados e3
    WHERE UPPER(BTRIM(e3.nombre_completo)) = UPPER(BTRIM(${ASESOR_RESUELTO_NORMALIZADO}))
    ORDER BY e3.codigo::int DESC
    LIMIT 1
) esup ON true`;

// ─────────────────────────────────────────────────────────────────────────────
// FILTRO supervisor con el mismo fallback para queries sin JOIN
// ─────────────────────────────────────────────────────────────────────────────
const supervisorExistsFilter = (paramIndex) =>
    `AND EXISTS (
        SELECT 1 FROM (
            SELECT e2.supervisor
            FROM public.empleados e2
            WHERE e2.nombre_completo = mb.b_persona_responsable
            ORDER BY
                CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
                    ${parseFecha('mb.b_cerrado')},
                    ${parseFecha('mb.b_creado_el_fecha')}
                ))::text THEN 0 ELSE 1 END,
                e2.codigo::int DESC
            LIMIT 1
        ) _sup
        WHERE _sup.supervisor ILIKE $${paramIndex}
    )`;

// Mapa canal → valores reales de mb.b_origen
const CANAL_ORIGENES_MAP = {
    "ARTS":              ["BASE 593-979083368"],
    "ARTS FACEBOOK":     ["BASE 593-995211968"],
    "ARTS GOOGLE":       ["BASE 593-992827793", "FORMULARIO LANDING 3", "LLAMADA LANDING 3"],
    "REMARKETING":       ["BASE 593-958993371", "BASE 593-984414273", "BASE 593-995967355", "WHATSAPP 593958993371"],
    "VIDIKA GOOGLE":     ["BASE 593-962881280", "BASE 593-987133635", "BASE API 593963463480", "FORMULARIO LANDING 4", "LLAMADA", "LLAMADA LANDING 4"],
    "POR RECOMENDACIÓN": ["POR RECOMENDACIÓN", "REFERIDO PERSONAL", "TIENDA ONLINE"],
};
const CANALES_DISPONIBLES = Object.keys(CANAL_ORIGENES_MAP);

const getIndicadoresDashboard = async (req, res) => {
    try {
        const { asesor, supervisor, fechaDesde, fechaHasta, estadoNetlife, estadoRegularizacion, etapaCRM, etapaJotform, canal, idBitrix, gestionables, fechaActivacionDesde, fechaActivacionHasta } = req.query;

        // ── FILTRO POR USUARIO LOGUEADO (seguridad) ─────────────────────────────
        // Si el usuario autenticado tiene perfil ASESOR, se IGNORA cualquier
        // "asesor" que venga en la query string (parámetro de URL o <select> del
        // frontend) y se fuerza su propio nombre. Así un asesor nunca puede ver
        // datos de otro asesor manipulando la URL o el filtro. Supervisores,
        // administradores, analistas y gerentes conservan el comportamiento
        // anterior (pueden filtrar libremente o ver a todos).
        const esPerfilAsesor = !!(req.user && req.user.perfil === 'ASESOR');
        const asesorQuery = esPerfilAsesor ? (req.user.nombreCompleto || '__SIN_NOMBRE__') : asesor;

        const hoy = getFechaEcuador();
        const desde = fechaDesde ? fechaDesde : hoy;
        const hasta = fechaHasta ? fechaHasta : hoy;

        // ── Caché de resultado: retorno inmediato si los mismos params ya fueron consultados ──
        // Se incluye el id del usuario cuando es ASESOR (esPerfilAsesor) para que
        // el caché nunca mezcle el resultado de un asesor con el de otro.
        const cacheKey = JSON.stringify({ asesorQuery, supervisor, desde, hasta, estadoNetlife, estadoRegularizacion, etapaCRM, etapaJotform, canal, idBitrix, gestionables, fechaActivacionDesde, fechaActivacionHasta, uid: esPerfilAsesor ? req.user.id : null });
        // El retorno desde caché se hace más abajo (antes del primer await):
        // el detalle Jotform (envios_ventas) se consulta SIEMPRE en vivo.
        const cached = getDashboardCache(cacheKey);

        let values = [desde, hasta];
        let filtersJoin = filtroOrigenNovonet(values);
        let filtersNoJoin = filtersJoin;

        // Filtro ASESOR: soporta multi-selección. Acepta '?asesor=A,B,C' (lista
        // separada por comas) o '?asesor=A&asesor=B' (array desde el frontend).
        // Match EXACTO (case-insensitive) en TODOS los casos — antes, cuando
        // llegaba un solo valor, se usaba ILIKE '%valor%' (coincidencia PARCIAL).
        // BUG: eso hacía que, al seleccionar un asesor, también aparecieran
        // registros de otro asesor cuyo nombre compartía una porción de texto
        // (ej. un apellido/nombre en común), mezclando datos entre asesores.
        // Ahora se usa el mismo match exacto que ya usaba la rama multi-selección.
        //
        // FIX 2026-08-18 — Hallazgo 5 del diagnóstico del equipo: este filtro
        // comparaba contra mb.b_persona_responsable (columna histórica del CRM),
        // que NO siempre coincide con el responsable real — ese solo vive en
        // bitrix_webhook_leads.responsible (ver ASESOR_RESUELTO arriba). Eso
        // dejaba fuera del detalle registros del asesor seleccionado cuyo dato
        // correcto solo llegó por el webhook (caso reportado: DIEGO REYES
        // PADILLA, ~7 registros de menos en "Ventas activas" y "Detalle Jotform").
        // Se guarda también la versión "resuelta" del fragmento (fragmentoAsesorResuelto)
        // para armar filtersJoinResuelto más abajo — SOLO se puede usar en queries
        // que ya hacen ${"$"}{joinResponsableWebhook} (alias "bwl" disponible), porque
        // ASESOR_RESUELTO depende de bwl.responsible. El resto del dashboard
        // (KPIs, backlog, embudo, etc.) sigue con filtersJoin/filtersNoJoin tal
        // cual, sin tocar, para no romperlas por falta de ese JOIN.
        let fragmentoAsesorViejo = "";
        let fragmentoAsesorResuelto = "";
        if (asesorQuery) {
            const listaAsesores = (Array.isArray(asesorQuery) ? asesorQuery : String(asesorQuery).split(','))
                .map(a => a.trim()).filter(Boolean);
            if (listaAsesores.length > 1) {
                const asesoresUpper = _sqlListaUpper(listaAsesores);
                fragmentoAsesorViejo    = ` AND UPPER(TRIM(${normalizarAsesorExpr('mb.b_persona_responsable')})) IN ${asesoresUpper}`;
                fragmentoAsesorResuelto = ` AND UPPER(TRIM(${ASESOR_RESUELTO_NORMALIZADO})) IN ${asesoresUpper}`;
            } else if (listaAsesores.length === 1) {
                values.push(listaAsesores[0]);
                fragmentoAsesorViejo    = ` AND UPPER(TRIM(${normalizarAsesorExpr('mb.b_persona_responsable')})) = UPPER(TRIM($${values.length}))`;
                fragmentoAsesorResuelto = ` AND UPPER(TRIM(${ASESOR_RESUELTO_NORMALIZADO})) = UPPER(TRIM($${values.length}))`;
            }
            filtersJoin   += fragmentoAsesorViejo;
            filtersNoJoin += fragmentoAsesorViejo;
        }
        if (supervisor) {
            values.push(`%${supervisor}%`);
            filtersJoin   += ` AND e.supervisor ILIKE $${values.length}`;
            filtersNoJoin += ` ${supervisorExistsFilter(values.length)}`;
        }
        if (estadoNetlife) {
            values.push(`%${estadoNetlife}%`);
            filtersJoin   += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
            filtersNoJoin += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
        }
        if (estadoRegularizacion) {
            values.push(`%${estadoRegularizacion}%`);
            filtersJoin   += ` AND mb.j_estatus_regularizacion ILIKE $${values.length}`;
            filtersNoJoin += ` AND mb.j_estatus_regularizacion ILIKE $${values.length}`;
        }
        // Filtro ETAPA CRM: soporta multi-selección. Acepta '?etapaCRM=A,B,C'
        // (lista separada por comas) o '?etapaCRM=A&etapaCRM=B' (array desde el
        // frontend). Match EXACTO (case-insensitive), no substring — para no
        // mezclar etapas distintas (ej. "POSTVENTA" vs "POSTVENTA NOVONET").
        if (etapaCRM) {
            const listaEtapas = (Array.isArray(etapaCRM) ? etapaCRM : String(etapaCRM).split(','))
                .map(e => e.trim()).filter(Boolean);
            if (listaEtapas.length) {
                const etapasUpper = _sqlListaUpper(listaEtapas);
                filtersJoin   += ` AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) IN ${etapasUpper}`;
                filtersNoJoin += ` AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) IN ${etapasUpper}`;
            }
        }
        if (etapaJotform) {
            values.push(`%${etapaJotform}%`);
            filtersJoin   += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
            filtersNoJoin += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
        }
        if (idBitrix) {
            values.push(idBitrix.toString());
            const bitrixFilter = `(mb.b_id::text = $${values.length} OR mb.j_id_bitrix::text = $${values.length})`;
            filtersJoin   += ` AND ${bitrixFilter}`;
            filtersNoJoin += ` AND ${bitrixFilter}`;
        }
        // Filtro GESTIONABLES: 'si' = solo gestionables, 'no' = solo NO gestionables
        if (gestionables === 'si') {
            const g = ` AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}`;
            filtersJoin   += g;
            filtersNoJoin += g;
        } else if (gestionables === 'no') {
            const g = ` AND NOT ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}`;
            filtersJoin   += g;
            filtersNoJoin += g;
        }
        // Filtro por canal de pauta → convierte a lista de b_origen
        // También incluye filas JOT cuyo j_id_bitrix apunta a un deal con ese b_origen,
        // para que los indicadores JOT no queden en 0 al filtrar por campaña.
        // Acepta DOS formas de valor:
        //   a) una agrupación de CANAL_ORIGENES_MAP  ("ARTS GOOGLE") → expande a sus orígenes
        //   b) un b_origen crudo                      ("API 484")     → se usa tal cual
        // Puede venir uno o varios separados por coma.
        if (canal) {
            const seleccion   = String(canal).split(',').map(s => s.trim()).filter(Boolean);
            const origenesSel = [...new Set(seleccion.flatMap(v => CANAL_ORIGENES_MAP[v] || [v]))];
            if (origenesSel.length) {
            const origenFilter = filtroOrigenNovonet(values, origenesSel);
            filtersJoin += origenFilter;
            filtersNoJoin += origenFilter;
            }
        }
        // Filtro FECHA DE ACTIVACIÓN (opcional, independiente del rango principal
        // que sigue siendo "fecha de creación" / fecha de registro Jotform).
        // Si NO se envía, no se toca filtersJoin/filtersNoJoin → cero impacto,
        // el dashboard se comporta exactamente igual que antes.
        // Si SE envía, se agrega como una restricción ADICIONAL (AND) sobre
        // mb.j_fecha_activacion_netlife, que se aplica a todas las queries que
        // ya reciben filtersJoin/filtersNoJoin (KPIs, backlog, embudo, etc.) —
        // es decir, "convive" con el filtro de creación en vez de remplazarlo.
        if (fechaActivacionDesde && fechaActivacionHasta) {
            values.push(fechaActivacionDesde, fechaActivacionHasta);
            const idxDesde = values.length - 1;
            const idxHasta = values.length;
            const actFilter = ` AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $${idxDesde}::date AND $${idxHasta}::date`;
            filtersJoin   += actFilter;
            filtersNoJoin += actFilter;
        }

        // filtersJoinResuelto: idéntico a filtersJoin, pero con el fragmento de
        // asesor reemplazado por la versión que compara contra ASESOR_RESUELTO
        // en vez de mb.b_persona_responsable (ver el bloque del filtro ASESOR
        // más arriba). Reemplazo por texto literal (no regex) porque conocemos
        // exactamente el fragmento que se insertó — es seguro y no ambiguo.
        // USAR SOLO en queries que ya hacen ${joinResponsableWebhook} (alias
        // "bwl" disponible en el FROM): hoy son queryJotform y
        // queryVentasActivasMes. El resto del dashboard sigue usando
        // filtersJoin/filtersNoJoin normales.
        const filtersJoinResuelto = fragmentoAsesorViejo
            ? filtersJoin.replace(fragmentoAsesorViejo, fragmentoAsesorResuelto)
            : filtersJoin;

        // ── FIX (2026-08-18): filtro para las queries "día" (VENTAS/INGRESOS
        // DEL DÍA — self-join mb_jot + mb_crm, ver más abajo) ───────────────────
        // Bug reportado: "Ingresos CRM día", "Ingresos Jot día" e "Ingresos Jot
        // Seg." (que se calcula a partir de "Ingresos CRM día") NO respetaban
        // NINGÚN filtro del dashboard — ni canal/origen, ni etapa, ni
        // regularización, ni gestionables, ni idBitrix, ni fecha de activación.
        // Solo usaban $1/$2 (rango de fecha) vía `dateValues`. Motivo: esas 4
        // queries NO usan un único alias "mb" como el resto del dashboard — el
        // lado CRM vive en `mb_crm` (vw_bitrix_novonet, columnas b_*) y el lado
        // Jotform en `mb_jot` (mestra_bitrix, columnas j_*), por el self-join
        // explicado en el comentario de queryVentasDiaAsesor. filtersJoin /
        // filtersJoinResuelto no sirven tal cual porque están armados con el
        // prefijo "mb." a secas.
        //
        // Se arma acá un fragmento EQUIVALENTE a filtersJoin (mismos filtros,
        // mismo criterio, valores propios en `valuesDia` para no acoplar el
        // conteo de placeholders al resto del dashboard), apuntando cada
        // columna a su alias real: b_* → mb_crm, j_* → mb_jot. El filtro de
        // asesor usa mb_crm.b_persona_responsable (igual que queryCRM/filtersJoin
        // — NO el ASESOR_RESUELTO de queryJotform, porque estas queries no
        // hacen JOIN al webhook de responsables).
        let valuesDia = [desde, hasta];
        let filtrosDia = ` AND ${esEstadoIngresoJotformValidoExpr('mb_jot.j_netlife_estatus_real')}`;
        if (asesorQuery) {
            const listaAsesoresDia = (Array.isArray(asesorQuery) ? asesorQuery : String(asesorQuery).split(','))
                .map(a => a.trim()).filter(Boolean);
            if (listaAsesoresDia.length > 1) {
                const asesoresUpperDia = _sqlListaUpper(listaAsesoresDia);
                filtrosDia += ` AND UPPER(TRIM(${normalizarAsesorExpr('mb_crm.b_persona_responsable')})) IN ${asesoresUpperDia}`;
            } else if (listaAsesoresDia.length === 1) {
                valuesDia.push(listaAsesoresDia[0]);
                filtrosDia += ` AND UPPER(TRIM(${normalizarAsesorExpr('mb_crm.b_persona_responsable')})) = UPPER(TRIM($${valuesDia.length}))`;
            }
        }
        if (supervisor) {
            valuesDia.push(`%${supervisor}%`);
            filtrosDia += ` AND e.supervisor ILIKE $${valuesDia.length}`;
        }
        if (estadoNetlife) {
            valuesDia.push(`%${estadoNetlife}%`);
            filtrosDia += ` AND mb_jot.j_netlife_estatus_real ILIKE $${valuesDia.length}`;
        }
        if (estadoRegularizacion) {
            valuesDia.push(`%${estadoRegularizacion}%`);
            filtrosDia += ` AND mb_jot.j_estatus_regularizacion ILIKE $${valuesDia.length}`;
        }
        if (etapaCRM) {
            const listaEtapasDia = (Array.isArray(etapaCRM) ? etapaCRM : String(etapaCRM).split(','))
                .map(e => e.trim()).filter(Boolean);
            if (listaEtapasDia.length) {
                const etapasUpperDia = _sqlListaUpper(listaEtapasDia);
                filtrosDia += ` AND UPPER(TRIM(mb_crm.b_etapa_de_la_negociacion)) IN ${etapasUpperDia}`;
            }
        }
        if (etapaJotform) {
            valuesDia.push(`%${etapaJotform}%`);
            filtrosDia += ` AND mb_jot.j_netlife_estatus_real ILIKE $${valuesDia.length}`;
        }
        if (idBitrix) {
            valuesDia.push(idBitrix.toString());
            filtrosDia += ` AND (mb_crm.b_id::text = $${valuesDia.length} OR mb_jot.j_id_bitrix::text = $${valuesDia.length})`;
        }
        if (gestionables === 'si') {
            filtrosDia += ` AND ${esGestionableExpr('mb_crm.b_etapa_de_la_negociacion')}`;
        } else if (gestionables === 'no') {
            filtrosDia += ` AND NOT ${esGestionableExpr('mb_crm.b_etapa_de_la_negociacion')}`;
        }
        if (canal) {
            const origenes = String(canal).split(',').flatMap(v => CANAL_ORIGENES_MAP[v.trim()] || [v.trim()]);
            filtrosDia += filtroOrigenNovonet(valuesDia, origenes, 'mb_jot');
        }

        if (fechaActivacionDesde && fechaActivacionHasta) {
            valuesDia.push(fechaActivacionDesde, fechaActivacionHasta);
            const idxDesdeDia = valuesDia.length - 1;
            const idxHastaDia = valuesDia.length;
            filtrosDia += ` AND public.parse_fecha_flex(mb_jot.j_fecha_activacion_netlife::text) BETWEEN $${idxDesdeDia}::date AND $${idxHastaDia}::date`;
        }

        // ── Optimización CTE MATERIALIZED ────────────────────────────────────────
        // parseFecha genera una expresión CASE+regex que antes se evaluaba 12-14
        // veces por fila (en cada FILTER clause). Con MATERIALIZED CTE se evalúa
        // exactamente 1 vez al construir _base; el SELECT exterior usa aliases.
        // Ahorro estimado: ~10x menos evaluaciones CASE por fila.
        const queryKPI = (columna) => {
            const groupCol     = columna === 'e.supervisor' ? 'supervisor' : 'b_persona_responsable';
            const esSupervisor = columna === 'e.supervisor';
            // Para asesores también devolvemos su supervisor (para agrupar en el frontend)
            const extraSelect  = esSupervisor ? '' : ", COALESCE(supervisor, 'SIN ASIGNAR') AS sup_nombre";
            const extraGroup   = esSupervisor ? '' : ', 2';
            return `
            WITH _base AS MATERIALIZED (
                SELECT
                    mb.b_id,
                    mb.b_persona_responsable,
                    mb.b_etapa_de_la_negociacion,
                    mb.j_netlife_estatus_real,
                    mb.j_estatus_regularizacion,
                    mb.j_forma_pago,
                    mb.j_aplica_descuento_3ra_edad,
                    mb.b_origen, 
                    e.supervisor,
                    -- Fechas pre-calculadas 1 vez por fila (evita CASE+regex repetido):
                    ${parseFecha('mb.b_creado_el_fecha')}        AS _bc_date,
                    public.parse_fecha_flex(mb.b_cerrado::text)                           AS _bcerrado_date,
                    public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)            AS _jf_date,
                    ${parseFecha('mb.j_fecha_registro_sistema')} AS _jf_parsed_date,
                    ${parseFecha('mb.b_modificado_el_fecha')}    AS _bmod_date,
                    public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)          AS _jfact_date,
                    ${VENTA_SERVICIO_VAN}                        AS _venta_servicio
                -- MIGRADA a vw_bitrix_novonet: el lado Bitrix sale del webhook
                -- (tiempo real) y el lado Jotform sigue viniendo de mestra_bitrix.
                -- La vista los une con FULL OUTER JOIN, así ninguno de los dos
                -- pierde registros. Motivo: el ETL de mestra_bitrix va atrasado
                -- (6 leads contra 279 del webhook para el mismo día).
                FROM public.vw_bitrix_novonet_v2 mb
                ${joinEmpleadosDedup}
                ${JOIN_VAN_NOVONET}
                WHERE (
                    ${parseFecha('mb.b_creado_el_fecha')} BETWEEN $1::date AND $2::date
                    OR public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    OR public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $1::date AND $2::date
                ) ${filtersJoin}
            )
            SELECT
                COALESCE(${normalizarAsesorExpr(groupCol)}, 'SIN ASIGNAR') AS nombre_grupo
                ${extraSelect},
                -- COUNT(DISTINCT b_id) y no COUNT(*): un lead puede aparecer en
                -- varias filas cuando tiene mas de una venta Jotform asociada
                -- (ej. un cliente con 5 servicios bajo la misma negociacion).
                -- Contar filas lo inflaria. Los conteos del lado Jotform SI usan
                -- COUNT(*), porque ahi cada fila es una venta distinta.
                COUNT(DISTINCT b_id) FILTER (
    -- LEADS TOTALES: excluye DUPLICADO / REMARKETING / REGULARIZACION.
    -- Antes la lista estaba hardcodeada aquí y no cubría las variantes reales
    -- de los datos ('DUPLLICADO', 'REGULARIZACIÓN' con tilde) ni hacía TRIM,
    -- por lo que esos registros seguían sumando e inflaban el total.
    -- Ahora usa esLeadTotalExpr() de shared/etapas.js (fuente única de verdad).
    WHERE _bc_date BETWEEN $1::date AND $2::date
    AND ${esLeadTotalExpr('b_etapa_de_la_negociacion')}
    AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
) AS leads_totales,
                COUNT(DISTINCT b_id) FILTER (
                    WHERE (b_etapa_de_la_negociacion ILIKE '%ATC%' OR b_etapa_de_la_negociacion ILIKE '%SOPORTE%')
                    AND _bc_date BETWEEN $1::date AND $2::date
                ) AS atc_soporte,
                COUNT(DISTINCT b_id) FILTER (
                    -- CAMBIO (2026-07-28): ventas del CRM por FECHA DE CREACION (_bc_date =
                    -- b_creado_el_fecha) en vez de fecha de cerrado (_bcerrado_date = b_cerrado),
                    -- segun definicion de negocio. Antes: WHERE _bcerrado_date BETWEEN ...
                    WHERE _bc_date BETWEEN $1::date AND $2::date
                    AND b_etapa_de_la_negociacion = 'VENTA SUBIDA'
                ) AS ventas_crm,
                0 AS ventas_del_dia, -- calculado por self-join externo (ver queryVentasDia*)
                ROUND( COALESCE(
                    COUNT(*) FILTER (WHERE _jf_date BETWEEN $1::date AND $2::date)::numeric
                    / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        -- CAMBIO (2026-07-28): denominador de efectividad por FECHA DE CREACION
                        -- (_bc_date) en vez de fecha de cerrado. Antes: WHERE _bcerrado_date BETWEEN ...
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS efectividad_realz,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date
                    AND ${esPorRegularizarExpr('j_estatus_regularizacion')}
                ) AS por_regularizar,
                COUNT(DISTINCT b_id) FILTER (
    -- FIX (2026-06-23): antes este FILTER usaba (_jf_parsed_date OR _bc_date) BETWEEN ...,
    -- una ventana de fecha MAS AMPLIA que la de "leads_totales" (que solo usa _bc_date).
    -- Eso permitia que "gestionables" contara leads cuyo registro Jotform cae en el rango
    -- pero cuya fecha de creacion CRM (_bc_date) NO cae en el rango, esos leads no
    -- entraban en leads_totales, y entonces gestionables > leads_totales (imposible).
    -- Ahora usa la MISMA base de fecha que leads_totales (_bc_date) para garantizar
    -- que gestionables sea siempre un subconjunto de leads_totales.
    WHERE _bc_date BETWEEN $1::date AND $2::date
    AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
    AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
) AS gestionables,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date
                ) AS ingresos_reales,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date
                    AND ${esIngresoJotformExpr('b_etapa_de_la_negociacion', 'j_netlife_estatus_real')}
                ) AS ingresos_jot_efectivo,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date
                    AND ${esIngresoJotformAcidoExpr('j_netlife_estatus_real')}
                ) AS ingresos_jot_acido,
                ROUND(COALESCE(
                    COUNT(*) FILTER (
                        WHERE _jf_date BETWEEN $1::date AND $2::date
                        AND ${esIngresoJotformExpr('b_etapa_de_la_negociacion', 'j_netlife_estatus_real')}
                    )::numeric / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0), 0) * 100, 2) AS efectividad_efectiva,
                ROUND(COALESCE(
                    COUNT(*) FILTER (
                        WHERE _jf_date BETWEEN $1::date AND $2::date
                        AND ${esIngresoJotformAcidoExpr('j_netlife_estatus_real')}
                    )::numeric / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0), 0) * 100, 2) AS efectividad_acida,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date AND _venta_servicio
                ) AS activas,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date AND _venta_servicio
                ) AS venta_servicio,
                -- ── ACTIVAS (definición de gerencia, 2026-08, ajustada 2026-08-13) ──
                -- real_mes  = ACTIVAS TOTALES: todo lo que se activó en el rango
                -- activa_mes= de esas, las que ADEMÁS se REGISTRARON EN JOTFORM
                --             dentro del mismo rango (antes comparaba con la fecha
                --             de creación en el CRM, no con el registro Jotform —
                --             eran fechas distintas y desalineaba el cálculo).
                -- backlog   = TOTALES − MES = activadas en el rango pero registradas
                --             en Jotform en un mes ANTERIOR (se deriva, ya no se
                --             consulta aparte).
                --
                -- OJO: antes el frontend hacía activas = real_mes + backlog, y
                -- como real_mes ya incluía el backlog, se contaba DOBLE.
                COUNT(*) FILTER (
                    WHERE _jfact_date IS NOT NULL
                    AND _jfact_date BETWEEN $1::date AND $2::date
                    AND _venta_servicio
                ) AS real_mes,
                COUNT(*) FILTER (
                    WHERE _jfact_date IS NOT NULL
                    AND _jfact_date BETWEEN $1::date AND $2::date
                    AND _venta_servicio
                    AND _jf_date BETWEEN $1::date AND $2::date
                ) AS activa_mes,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date AND _venta_servicio
                ) AS total_activas_calculada,
                0 AS crec_vs_ma,
                COUNT(*) FILTER (
                    WHERE ${esPagoTarjetaSql('j_forma_pago')}
                    AND _jf_date BETWEEN $1::date AND $2::date
                ) AS tarjeta_credito,
                COUNT(*) FILTER (
                    -- 3ra edad: "SI", "SÍ" o "...TERCERA EDAD" (2026-12-16)
                    WHERE (UPPER(BTRIM(COALESCE(j_aplica_descuento_3ra_edad, ''))) LIKE '%TERCERA EDAD%' OR UPPER(BTRIM(COALESCE(j_aplica_descuento_3ra_edad, ''))) IN ('SI', 'SÍ'))
                    AND _venta_servicio
                    AND _jf_date BETWEEN $1::date AND $2::date
                ) AS tercera_edad,
                COUNT(DISTINCT b_id) FILTER (
                    WHERE ${esDescarteExactoExpr('b_etapa_de_la_negociacion')}
                    AND _bc_date BETWEEN $1::date AND $2::date
                    AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                ) AS descarte_count,
                ${descarteIndicadoresExpr({
                    idCol: 'b_id',
                    etapaCol: 'b_etapa_de_la_negociacion',
                    fechaCol: '_bc_date',
                    origenCol: 'b_origen',
                })} AS descarte,
                -- Denominador EXACTO del % de descarte de esta misma fila. Se
                -- expone porque el total del equipo no puede salir de promediar
                -- los porcentajes de cada asesor (eso pesa igual a uno con 2
                -- leads que a uno con 200): la pantalla lo recalcula como
                -- SUM(descarte_count) / SUM(descarte_base), que es como lo hace
                -- Reporte D-1. Ojo: NO es lo mismo que la columna
                -- "gestionables" de la fila, que usa otra ventana de fecha.
                COUNT(DISTINCT b_id) FILTER (
                    WHERE _bc_date BETWEEN $1::date AND $2::date
                    AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                    AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                ) AS descarte_base,
                COUNT(*) FILTER (
                    WHERE _jf_date BETWEEN $1::date AND $2::date
                    AND j_netlife_estatus_real NOT IN ('FUERA DE COBERTURA','DESISTE DEL SERVICIO','RECHAZADO')
                    AND ${esPorRegularizarExpr('j_estatus_regularizacion')}
                ) AS regularizacion,
                ROUND( COALESCE(
                    -- Numerador = INGRESOS JOTFORM limpios (misma regla que ingresos_reales).
                    COUNT(*) FILTER (
                        WHERE _jf_date BETWEEN $1::date AND $2::date
                    )::numeric
                    / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS efectividad_real,
                ROUND(COALESCE(
                    COUNT(*) FILTER (WHERE _jf_date BETWEEN $1::date AND $2::date AND _venta_servicio)::numeric
                    -- Denominador = INGRESOS JOTFORM limpios (misma regla que ingresos_reales).
                    / NULLIF(COUNT(*) FILTER (
                        WHERE _jf_date BETWEEN $1::date AND $2::date
                    ), 0)
                , 0) * 100, 2) AS tasa_instalacion,
                ROUND(COALESCE(
                    COUNT(*) FILTER (WHERE _jf_date BETWEEN $1::date AND $2::date AND _venta_servicio)::numeric
                    / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS efectividad_activas_vs_pauta,
                ROUND( COALESCE(
                    -- FIX (2026-09-10): antes excluía solo PRESERVICIO/DESISTE DEL
                    -- SERVICIO (hardcodeado aquí). Ahora usa esIngresoJotformExpr()
                    -- de shared/etapas.js, que además excluye DUPLICADO y FIN DE
                    -- GESTION — misma regla que "ingresos_reales".
                    COUNT(*) FILTER (
                        WHERE _jf_date BETWEEN $1::date AND $2::date
                    )::numeric
                    / NULLIF(COUNT(DISTINCT b_id) FILTER (
                        WHERE _bc_date BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('b_origen', 'b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS eficiencia
            FROM _base
            GROUP BY 1${extraGroup}
            ORDER BY gestionables DESC
            `;
        };

        // ── VENTAS DEL DÍA: lead creado en Bitrix + VENTA SUBIDA + Jotform mismo día ──
        // Self-join sobre mestra_bitrix: filas CRM (b_*) + filas JOT (j_*)
        // FIX (2026-08-18): antes solo usaba $1/$2 (fecha_desde, fecha_hasta) y
        // NINGÚN otro filtro del dashboard (canal/origen, etapa, regularización,
        // gestionables, idBitrix, fecha de activación) se aplicaba acá — ver
        // ${"$"}{filtrosDia} más arriba. Se agrega también el JOIN a "empleados"
        // (alias e) que antes solo tenía la variante *Sup — hace falta para
        // poder filtrar por supervisor también en la variante *Asesor.
        const queryVentasDiaAsesor = `
            SELECT
                ${normalizarAsesorExpr('mb_crm.b_persona_responsable')} AS nombre_grupo,
                COUNT(DISTINCT mb_jot.j_id_bitrix)::int AS ventas_del_dia
            FROM ${fuenteJotNovonet()} mb_jot
            -- 2026-10-28: lado JOT lee directo de envios_ventas (antes mestra_bitrix).
            -- El lado CRM sale del WEBHOOK (vw_bitrix_novonet), no de
            -- mestra_bitrix: el ETL va atrasado y hoy tiene 6 leads contra
            -- 279 del webhook, por eso estas métricas daban 0.
            -- El lado JOT sigue en mestra_bitrix, que es su fuente.
            JOIN public.vw_bitrix_novonet_v2 mb_crm
                ON mb_crm.b_id::text = mb_jot.j_id_bitrix::text
            LEFT JOIN LATERAL (
                SELECT e2.supervisor FROM public.empleados e2
                WHERE e2.nombre_completo = mb_crm.b_persona_responsable
                ORDER BY e2.codigo::int DESC LIMIT 1
            ) e ON true
            WHERE public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            AND mb_crm.b_etapa_de_la_negociacion = 'VENTA SUBIDA'
            AND mb_crm.b_creado_el_fecha = public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text)
            AND mb_crm.b_persona_responsable IS NOT NULL
            ${filtrosDia}
            GROUP BY 1
        `;
        const queryVentasDiaSup = `
            SELECT
                COALESCE(e.supervisor, 'SIN ASIGNAR') AS nombre_grupo,
                COUNT(DISTINCT mb_jot.j_id_bitrix)::int AS ventas_del_dia
            FROM ${fuenteJotNovonet()} mb_jot
            -- 2026-10-28: lado JOT lee directo de envios_ventas (antes mestra_bitrix).
            -- El lado CRM sale del WEBHOOK (vw_bitrix_novonet), no de
            -- mestra_bitrix: el ETL va atrasado y hoy tiene 6 leads contra
            -- 279 del webhook, por eso estas métricas daban 0.
            -- El lado JOT sigue en mestra_bitrix, que es su fuente.
            JOIN public.vw_bitrix_novonet_v2 mb_crm
                ON mb_crm.b_id::text = mb_jot.j_id_bitrix::text
            LEFT JOIN LATERAL (
                SELECT e2.supervisor FROM public.empleados e2
                WHERE e2.nombre_completo = mb_crm.b_persona_responsable
                ORDER BY e2.codigo::int DESC LIMIT 1
            ) e ON true
            WHERE public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            AND mb_crm.b_etapa_de_la_negociacion = 'VENTA SUBIDA'
            AND mb_crm.b_creado_el_fecha = public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text)
            ${filtrosDia}
            GROUP BY 1
        `;

        // ── INGRESOS DEL DÍA: Jot registrado el MISMO día en que se creó el lead ──
        // (sin condición de etapa). VENTA SEGUIMIENTO = ingresos_reales − ingresos_del_dia
        // FIX (2026-08-18): mismo bug/mismo fix que queryVentasDia* arriba —
        // ver ${"$"}{filtrosDia}.
        const queryIngresosDiaAsesor = `
            SELECT
                ${normalizarAsesorExpr('mb_crm.b_persona_responsable')} AS nombre_grupo,
                COUNT(DISTINCT mb_jot.j_id_bitrix)::int AS ingresos_del_dia
            FROM ${fuenteJotNovonet()} mb_jot
            -- 2026-10-28: lado JOT lee directo de envios_ventas (antes mestra_bitrix).
            -- El lado CRM sale del WEBHOOK (vw_bitrix_novonet), no de
            -- mestra_bitrix: el ETL va atrasado y hoy tiene 6 leads contra
            -- 279 del webhook, por eso estas métricas daban 0.
            -- El lado JOT sigue en mestra_bitrix, que es su fuente.
            JOIN public.vw_bitrix_novonet_v2 mb_crm
                ON mb_crm.b_id::text = mb_jot.j_id_bitrix::text
            LEFT JOIN LATERAL (
                SELECT e2.supervisor FROM public.empleados e2
                WHERE e2.nombre_completo = mb_crm.b_persona_responsable
                ORDER BY e2.codigo::int DESC LIMIT 1
            ) e ON true
            WHERE public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            AND mb_crm.b_creado_el_fecha = public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text)
            AND mb_crm.b_persona_responsable IS NOT NULL
            ${filtrosDia}
            GROUP BY 1
        `;
        const queryIngresosDiaSup = `
            SELECT
                COALESCE(e.supervisor, 'SIN ASIGNAR') AS nombre_grupo,
                COUNT(DISTINCT mb_jot.j_id_bitrix)::int AS ingresos_del_dia
            FROM ${fuenteJotNovonet()} mb_jot
            -- 2026-10-28: lado JOT lee directo de envios_ventas (antes mestra_bitrix).
            -- El lado CRM sale del WEBHOOK (vw_bitrix_novonet), no de
            -- mestra_bitrix: el ETL va atrasado y hoy tiene 6 leads contra
            -- 279 del webhook, por eso estas métricas daban 0.
            -- El lado JOT sigue en mestra_bitrix, que es su fuente.
            JOIN public.vw_bitrix_novonet_v2 mb_crm
                ON mb_crm.b_id::text = mb_jot.j_id_bitrix::text
            LEFT JOIN LATERAL (
                SELECT e2.supervisor FROM public.empleados e2
                WHERE e2.nombre_completo = mb_crm.b_persona_responsable
                ORDER BY e2.codigo::int DESC LIMIT 1
            ) e ON true
            WHERE public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            AND mb_crm.b_creado_el_fecha = public.parse_fecha_flex(mb_jot.j_fecha_registro_sistema::text)
            ${filtrosDia}
            GROUP BY 1
        `;

        // Backlog = activaciones ACTIVO dentro del rango de fechas seleccionado,
        // PERO cuya orden fue registrada en JotForm ANTES del inicio del período (fecha_desde).
        // Esto garantiza que solo se cuentan órdenes pendientes pre-período que se activaron
        // durante [fecha_desde, fecha_hasta], evitando inflación con activaciones del mismo período.
        const queryBacklog = (columna) => `
            SELECT
                COALESCE(${normalizarAsesorExpr(columna)}, 'SIN ASIGNAR') AS nombre_grupo,
                COUNT(*)::int AS backlog
            FROM public.vw_mestra_novonet_live mb
            ${joinEmpleadosDedup}
            WHERE ${ACTIVACION_CON_PLAN}
            AND mb.j_fecha_activacion_netlife IS NOT NULL
            AND TRIM(mb.j_fecha_activacion_netlife::text) != ''
            AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) >= $1::date
            AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) <= $2::date
            AND public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) < $1::date
            ${filtersJoin}
            GROUP BY 1
        `;

        // FIX (2026-08-27, leads reales): vw_bitrix_novonet puede repetir un mismo
        // lead cuando tiene N filas de Jotform enganchadas al mismo bitrix_id
        // (reingreso, regularizacion, otra venta sobre el mismo deal). Esta query
        // no muestra NINGUNA columna de Jotform, asi que dos filas del mismo lead
        // son identicas en todo lo que se selecciona aqui -> DISTINCT las colapsa
        // en 1 sin tocar filtersJoin (compartido con las queries de Jotform de
        // esta misma funcion).
        const queryCRM = `
            SELECT DISTINCT
                mb.b_id AS "ID_CRM",
                mb.b_etapa_de_la_negociacion AS "ETAPA_CRM",
                TO_CHAR(mb.b_creado_el_fecha, 'YYYY-MM-DD') AS "FECHA_CREACION_CRM",
                mb.b_persona_responsable AS "ASESOR",
                mb.b_creado_el_hora AS "HORA_CREACION",
                e.supervisor AS "SUPERVISOR_ASIGNADO",
                TO_CHAR(mb.b_modificado_el_fecha, 'YYYY-MM-DD') AS "FECHA_MODIFICACION",
                mb.b_modificado_el_hora AS "HORA_MODIFICACION",
                mb.b_origen AS "ORIGEN",
                mb.b_razon_descarte AS "RAZON_DESCARTE"
            FROM public.vw_bitrix_novonet_v2 mb
            ${joinEmpleadosDedup}
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date ${filtersJoin}
            -- FIX (2026-08-27, data completa): se quita LIMIT 6000 a pedido -
            -- esta es la data CRM/Bitrix del export "Detalle CRM"; no debe
            -- truncarse silenciosamente en rangos de fecha grandes.
        `;

        // ── DETALLE BASE JOTFORM (NETLIFE) ──────────────────────────────────
        // Alimenta la tabla azul del reporte y su botón EXCEL (el frontend arma
        // las columnas con las claves de estas filas, así que lo que se agregue
        // acá aparece en la pantalla Y en el Excel).
        //
        // 2026-09-07: Velsa mostraba más columnas que Novonet en la misma tabla
        // (código de asesor, los planes, origen, etapa...), así que no se podían
        // comparar ni pegar las dos descargas. Se completan las que faltaban
        // usando los mismos nombres que Velsa.
        //
        // Dos detalles de implementación:
        //   · Los planes NO están en mestra_bitrix: vienen del JOIN con
        //     vista_analisis_novonet (van), el mismo que ya usa el resto del
        //     archivo para decidir si una venta lleva servicio.
        //   · Algunas columnas j_* se agregaron a mestra_bitrix en distintos
        //     momentos y no están garantizadas. Se leen con to_jsonb(mb)->>'...'
        //     en vez de mb.columna: si la columna no existe, esa celda sale
        //     vacía en lugar de tumbar TODO el reporte.
        //   · Novonet no trabaja con Telcos ni guarda la hora de llegada del
        //     payload; esas columnas van vacías para que el archivo sea igual.
        // 2026-10-06: lee DIRECTO de envios_ventas (sin vistas). Ver
        // shared/detalleJotformEnviosVentas.js. Los JOINs de asesor/supervisor
        // resuelto y filtersJoinResuelto se reutilizan tal cual porque la
        // subconsulta expone los mismos nombres mb.j_* / mb.b_*.
        const queryJotform = `
            SELECT
                ${columnasDetalleJotform('mb', {
                    asesorExpr: ASESOR_RESUELTO_NORMALIZADO,
                    supervisorExpr: 'COALESCE(esup.supervisor, ejot.supervisor, e.supervisor)',
                })}
            FROM ${fuenteDetalleJotform('novonet', 'mb')}
            ${joinEmpleadosDedup}
            ${joinResponsableWebhook}
            ${joinSupervisorResuelto}
            ${joinsDetalleJotform('mb', 'novonet')}
            WHERE mb.ts_local::date BETWEEN $1::date AND $2::date
            ${filtersJoinResuelto}
            ORDER BY mb.ts_local DESC
            LIMIT 6000
        `;

        // ── POR REGULARIZAR — PENDIENTES (worklist, VistaAsesor) ────────────────
        // Alimenta result.regularizaciones, que el frontend (VistaAsesor.jsx)
        // pinta en el bloque rojo "Por regularizar — pendientes". Antes ese
        // campo NUNCA llegaba desde el backend (el objeto `resultado` no lo
        // incluía) y el bloque quedaba siempre vacío.
        //
        // Reglas de esta query, tal como se pidió:
        //   1) SOLO entran filas con mb.j_estatus_regularizacion = 'POR
        //      REGULARIZAR' (match exacto, no ILIKE parcial) — usa
        //      esPorRegularizarExpr, la MISMA expresión que ya usan los
        //      contadores "por_regularizar" / "regularizacion" del resto del
        //      dashboard, para que el número de la tarjeta y el detalle
        //      siempre cuadren.
        //   2) Usa fecha de registro dentro del período seleccionado.
        //   3) Respeta los mismos filtros y el asesor resuelto por webhook.
        const queryRegularizaciones = `
            SELECT
                mb.j_fecha_registro_sistema AS "FECHA_CREACION_JOT",
                mb.j_id_bitrix AS "ID_CRM",
                COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
                mb.j_fecha_activacion_netlife AS "FECHA_ACTIVACION",
                mb.j_novedades_atc AS "NOVEDADES_ATC",
                mb.j_estatus_regularizacion AS "ESTADO_REGULARIZACION",
                mb.j_detalle_regularizacion AS "OBSERV_REGULARIZACION",
                mb.j_forma_pago AS "FORMA_PAGO",
                mb.j_netlife_login AS "LOGIN",
                mb.j_fecha_agenda AS "FECHA_AGENDA",
                ${ASESOR_RESUELTO_NORMALIZADO} AS "ASESOR",
                COALESCE(esup.supervisor, e.supervisor) AS "SUPERVISOR_ASIGNADO"
            FROM public.vw_mestra_novonet_live mb
            ${joinEmpleadosDedup}
            ${joinResponsableWebhook}
            ${joinSupervisorResuelto}
            WHERE ${esPorRegularizarExpr('mb.j_estatus_regularizacion')}
              AND ${enPeriodoSeleccionadoExpr("public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)")}
            ${filtersJoinResuelto}
            ORDER BY public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) DESC
            LIMIT 3000
        `;

        // ── UNIFICADO con ACTIVAS TOTAL (real_mes) — ajustado 2026-08-13 ──────
        // Antes el renglón "ACTIVO" de este panel se contaba por fecha de
        // REGISTRO en Jotform, mientras que la tarjeta "ACTIVAS TOTAL" cuenta
        // por fecha de ACTIVACIÓN. Eran dos bases de fecha distintas y por
        // eso los números no coincidían aunque ambos fueran correctos.
        // Ahora el renglón ACTIVO usa la MISMA base que real_mes (fecha de
        // activación); el resto de estados (DESCARTADO, PEND. ACTIVACION,
        // etc.) se mantiene por fecha de registro, que es lo que corresponde
        // para leads que todavía no se activaron.
        const queryEstados = `
            SELECT estado, SUM(total)::int AS total
            FROM (
                SELECT
                    COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') AS estado,
                    COUNT(*) AS total
                FROM public.vw_mestra_novonet_live mb
                WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                AND COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') <> 'ACTIVO'
                ${filtersNoJoin}
                GROUP BY 1

                UNION ALL

                SELECT
                    'ACTIVO' AS estado,
                    COUNT(*) AS total
                FROM public.vw_mestra_novonet_live mb
                WHERE ${ACTIVACION_CON_PLAN}
                AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $1::date AND $2::date
                ${filtersNoJoin}
            ) sub
            GROUP BY estado
            -- FIX (2026-08-18): la rama "ACTIVO" del UNION ALL siempre devuelve
            -- una fila (aunque el conteo sea 0, porque no tiene GROUP BY). Antes
            -- eso hacia que "Etapas Jotform" mostrara una tarjeta fantasma
            -- "ACTIVO: 0" en vez del estado vacio real cuando un filtro (ej.
            -- canal/origen) no tiene NINGUN dato Jotform en el rango — el
            -- HAVING la descarta para que el frontend muestre "SIN DATOS".
            HAVING SUM(total) > 0
            ORDER BY total DESC
        `;

        // MIGRADA a vw_bitrix_novonet (webhook Bitrix, tiempo real).
        // La vista ya trae la etapa normalizada y sin duplicados, y
        // b_creado_el_fecha es DATE — por eso se compara directo, sin
        // parse_fecha_flex(). Eso además permite usar el índice.
        // JotForm NO se toca: esta consulta solo usa columnas b_*.
        const queryEmbudo = `
            SELECT
                COALESCE(mb.b_etapa_de_la_negociacion, 'SIN ETAPA') AS etapa,
                COUNT(DISTINCT mb.b_id)::int AS total
            FROM public.vw_bitrix_novonet_v2 mb
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${enPipelineNovonet('mb')} ${filtersNoJoin}
            GROUP BY mb.b_etapa_de_la_negociacion
            ORDER BY total DESC
        `;

        // ── NUEVO: mismo embudo, desglosado por día + etapa (barra apilada) ─────
        // Mismo universo/filtros que queryEmbudo (misma tabla, mismo rango,
        // mismos filtersNoJoin) para que el total por día siempre cuadre con el
        // total general del embudo — solo cambia el GROUP BY (agrega la fecha).
        const queryEmbudoPorDia = `
            SELECT
                mb.b_creado_el_fecha AS fecha,
                COALESCE(mb.b_etapa_de_la_negociacion, 'SIN ETAPA') AS etapa,
                COUNT(DISTINCT mb.b_id)::int AS total
            FROM public.vw_bitrix_novonet_v2 mb
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${enPipelineNovonet('mb')} ${filtersNoJoin}
            GROUP BY mb.b_creado_el_fecha, mb.b_etapa_de_la_negociacion
            ORDER BY fecha ASC
        `;

        const queryOrigenesEtapasDia = `
            SELECT COALESCE(NULLIF(TRIM(origen_tabla.source), ''), NULLIF(TRIM(mb.b_origen), ''), 'SIN ORIGEN') AS origen,
                UPPER(COALESCE(NULLIF(TRIM(mb.b_etapa_de_la_negociacion), ''), 'SIN ETAPA')) AS etapa,
                mb.b_creado_el_fecha::date::text AS fecha,
                COUNT(DISTINCT mb.b_id)::int AS total
            FROM public.vw_bitrix_novonet_v2 mb
            LEFT JOIN public.bitrix_webhook_leads origen_tabla
              ON origen_tabla.empresa = 'novonet'
             AND BTRIM(origen_tabla.bitrix_id::text) = ${dealNovonet('mb')}
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${enPipelineNovonet('mb')} ${filtersNoJoin}
            GROUP BY 1, 2, 3
            ORDER BY 1, 3, 2
        `;

        const queryPorDia = `
            SELECT
                public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) AS fecha,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (
                    WHERE ${ACTIVACION_CON_PLAN}
                )::int AS activos
            FROM public.vw_mestra_novonet_live mb
            WHERE mb.j_fecha_registro_sistema IS NOT NULL
            AND public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            ${filtersNoJoin}
            GROUP BY 1
            ORDER BY fecha ASC
        `;

        // ── NUEVO: activaciones por día (j_fecha_activacion_netlife) ────────────
        // Solo cuenta cuando Netlife activa al cliente. No toca los cálculos
        // existentes ni cambia ningún KPI — es un indicador independiente.
        const queryActivacionesPorDia = `
            SELECT
                public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) AS fecha,
                COUNT(*)::int AS activaciones
            FROM public.vw_mestra_novonet_live mb
            WHERE ${ACTIVACION_CON_PLAN}
              AND mb.j_fecha_activacion_netlife IS NOT NULL
            AND TRIM(mb.j_fecha_activacion_netlife::text) != ''
            AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $1::date AND $2::date
            ${filtersNoJoin}
            GROUP BY 1
            ORDER BY fecha ASC
        `;

        // ── Optimización: TerceraEdad + Tarjeta en un solo scan de tabla ──────────────
        // Antes eran 2 queries separadas con el mismo WHERE → ahora 1 sola query
        // ── Lote 1: KPIs + agregaciones (6 queries) ─ Lote 2: tablas + backlogs ──
        // 2026-10-06 (a pedido): "DETALLE BASE JOTFORM" debe reflejar al
        // instante lo que se guarda/edita en envios_ventas. Si el resto del
        // dashboard está en caché, se reutiliza, pero el detalle se vuelve a
        // consultar en vivo (1 sola query, no el dashboard completo).
        if (cached) {
            const [resNetVivo, resEmbudoVivo, resEmbudoDiaVivo, resOrigenEtapasVivo] = await Promise.all([
                pool.query(queryJotform, values),
                pool.query(queryEmbudo, values),
                pool.query(queryEmbudoPorDia, values),
                pool.query(queryOrigenesEtapasDia, values),
            ]);
            const kpiPlanes = calcularPlanesHasta600(resNetVivo.rows);
            const metasVivas = calcularMetasGlobalesDesdeDetalle(resNetVivo.rows);
            const graficoEmbudoVivo = resEmbudoVivo.rows.map(r => ({
                name: r.etapa, value: Number(r.total || 0), etapa: r.etapa, total: Number(r.total || 0),
            }));
            const graficoEmbudoPorDiaVivo = resEmbudoDiaVivo.rows.map(r => ({
                fecha: r.fecha, etapa: r.etapa, total: Number(r.total || 0),
            }));
            console.log(`[DASHBOARD] Cache hit (Jotform + embudo CRM en vivo) → ${desde}~${hasta} asesor=${asesorQuery||''} sup=${supervisor||''}`);
            return res.json({
                ...cached,
                ...kpiPlanes,
                porcentajeTerceraEdad: metasVivas.totalActivas > 0
                    ? Number(((metasVivas.totalTerceraEdad / metasVivas.totalActivas) * 100).toFixed(2)) : 0,
                porcentajeTarjeta: metasVivas.totalJotform > 0
                    ? Number(((metasVivas.totalTarjeta / metasVivas.totalJotform) * 100).toFixed(2)) : 0,
                dataNetlife: resNetVivo.rows,
                graficoEmbudo: graficoEmbudoVivo,
                graficoEmbudoPorDia: graficoEmbudoPorDiaVivo,
                origenesEtapasDia: resOrigenEtapasVivo.rows,
            });
        }

        // Dividir en 2 lotes para no agotar el pool (max 15 conexiones).
        // queryMetasGlobales reemplaza a queryTerceraEdad + queryTarjeta (−1 query, −1 scan).
        const [etapasCache, [resSup, resAses, resEstados, resEmbudo, resEmbudoDia, resDia, resOrigenesEtapasDia]] = await Promise.all([
            getEtapasCache(),
            ejecutarLoteDashboard([
                { nombre: 'kpi-supervisores', sql: queryKPI('e.supervisor'), values },
                { nombre: 'kpi-asesores', sql: queryKPI('mb.b_persona_responsable'), values },
                { nombre: 'estados-netlife', sql: queryEstados, values },
                { nombre: 'embudo-crm', sql: queryEmbudo, values },
                { nombre: 'embudo-crm-dia', sql: queryEmbudoPorDia, values },
                { nombre: 'jotform-por-dia', sql: queryPorDia, values },
                { nombre: 'origenes-etapas-dia', sql: queryOrigenesEtapasDia, values },
            ], 4),
        ]);

        // Lote 2: tablas + backlogs + activaciones + ventas del día (self-join)
        // NOTA: las queries de "ventas/ingresos del día" ya NO usan un array de
        // valores propio solo-fecha — ver `valuesDia`/`filtrosDia` más arriba
        // (fix 2026-08-18: ahora respetan TODOS los filtros del dashboard).
        // ─────────────────────────────────────────────────────────────────────
        // PLANES POR CATEGORIA (Hogar / Pymes / Adulto Mayor) - ingresados vs activos
        // Misma definicion usada en Reporte180: Hogar=plan_casa, Pymes=plan_pyme/plan_pyme_corp,
        // Adulto Mayor=plan_hogar_adulto_mayor. "Activo" = estatus ACTIVO.
        // ─────────────────────────────────────────────────────────────────────
        const queryPlanesPorCategoria = `
            SELECT
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_casa IS NOT NULL AND TRIM(van.plan_casa::text) <> \'\'
                ) AS hogar_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND van.plan_casa IS NOT NULL AND TRIM(van.plan_casa::text) <> \'\'
                ) AS hogar_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND (
                        (van.plan_pyme IS NOT NULL AND TRIM(van.plan_pyme::text) <> \'\') OR
                        (van.plan_pyme_corp IS NOT NULL AND TRIM(van.plan_pyme_corp::text) <> \'\')
                    )
                ) AS pymes_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND (
                        (van.plan_pyme IS NOT NULL AND TRIM(van.plan_pyme::text) <> \'\') OR
                        (van.plan_pyme_corp IS NOT NULL AND TRIM(van.plan_pyme_corp::text) <> \'\')
                    )
                ) AS pymes_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(van.plan_hogar_adulto_mayor::text) <> \'\'
                ) AS adulto_mayor_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND van.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(van.plan_hogar_adulto_mayor::text) <> \'\'
                ) AS adulto_mayor_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_profesional IS NOT NULL AND TRIM(van.plan_profesional::text) <> ''
                ) AS profesional_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND van.plan_profesional IS NOT NULL AND TRIM(van.plan_profesional::text) <> ''
                ) AS profesional_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_centro_comercial IS NOT NULL AND TRIM(van.plan_centro_comercial::text) <> ''
                ) AS gamer_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND van.plan_centro_comercial IS NOT NULL AND TRIM(van.plan_centro_comercial::text) <> ''
                ) AS gamer_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND (
                        NULLIF(TRIM(van.servicio_empaquetado), '') IS NOT NULL OR
                        NULLIF(TRIM(van.servicio_adicional), '') IS NOT NULL
                    )
                ) AS servicios_adicionales_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND (
                        NULLIF(TRIM(van.servicio_empaquetado), '') IS NOT NULL OR
                        NULLIF(TRIM(van.servicio_adicional), '') IS NOT NULL
                    )
                ) AS servicios_adicionales_activos
            FROM public.vw_mestra_novonet_live mb
            ${JOIN_VAN_NOVONET}
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date ${filtersNoJoin}
        `;

        // ── VENTAS ACTIVAS (NUEVO) — mes en curso, por FECHA DE ACTIVACIÓN ──────
        // Detalle (no solo conteo) de las ventas cuya FECHA DE ACTIVACIÓN cae
        // dentro del mes calendario actual, sin importar cuándo se creó el
        // registro de la venta (fecha de creación/registro Jotform). Es un
        // filtro independiente del rango de fechas principal del dashboard.
        // Reutiliza filtersJoin (asesor/supervisor/estado/etc, ya calculados
        // arriba) y el mismo array `values`, para que respete la misma
        // selección de asesor (incluida la que se fuerza por sesión cuando el
        // usuario logueado es un ASESOR).
        const queryVentasActivasMes = `
            SELECT
                mb.j_id_bitrix AS "ID_CRM",
                -- ASESOR resuelto desde el webhook (mismo criterio que queryJotform)
                ${ASESOR_RESUELTO_NORMALIZADO} AS "ASESOR",
                COALESCE(esup.supervisor, e.supervisor) AS "SUPERVISOR_ASIGNADO",
                mb.j_fecha_registro_sistema AS "FECHA_CREACION_JOT",
                mb.j_fecha_activacion_netlife AS "FECHA_ACTIVACION",
                COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
                mb.j_forma_pago AS "FORMA_PAGO",
                mb.j_netlife_login AS "LOGIN",
                mb.j_estatus_regularizacion AS "ESTADO_REGULARIZACION"
            FROM public.vw_mestra_novonet_live mb
            ${joinEmpleadosDedup}
            ${joinResponsableWebhook}
            ${joinSupervisorResuelto}
            WHERE ${ACTIVACION_CON_PLAN}
              AND mb.j_fecha_activacion_netlife IS NOT NULL
              AND TRIM(mb.j_fecha_activacion_netlife::text) != ''
              AND ${enPeriodoSeleccionadoExpr("public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)")}
              ${filtersJoinResuelto}
            ORDER BY public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) DESC
            LIMIT 3000
        `;

        // ── BACKLOG (NUEVO, 2026-08-18) — detalle fila por fila ──────────────────
        // Mismo universo que queryVentasActivasMes (activada en el período, por fecha
        // de ACTIVACIÓN), pero SOLO la porción que la tarjeta KPI ya reporta como
        // "backlog": activada este mes, REGISTRADA en Jotform en un mes ANTERIOR
        // (ver mergeBacklog más abajo: backlog = real_mes − activa_mes). Antes ese
        // número solo existía como conteo agregado; esto agrega el detalle.
        // Reutiliza filtersJoinResuelto/values, igual que queryVentasActivasMes.
        const queryBacklogDetalle = `
            SELECT
                mb.j_id_bitrix AS "ID_CRM",
                ${ASESOR_RESUELTO_NORMALIZADO} AS "ASESOR",
                COALESCE(esup.supervisor, e.supervisor) AS "SUPERVISOR_ASIGNADO",
                mb.j_fecha_registro_sistema AS "FECHA_CREACION_JOT",
                mb.j_fecha_activacion_netlife AS "FECHA_ACTIVACION",
                COALESCE(NULLIF(TRIM(mb.j_netlife_estatus_real), ''), 'SIN ESTADO') AS "ESTADO_NETLIFE",
                mb.j_forma_pago AS "FORMA_PAGO",
                mb.j_netlife_login AS "LOGIN",
                mb.j_estatus_regularizacion AS "ESTADO_REGULARIZACION"
            FROM public.vw_mestra_novonet_live mb
            ${joinEmpleadosDedup}
            ${joinResponsableWebhook}
            ${joinSupervisorResuelto}
            WHERE ${ACTIVACION_CON_PLAN}
              AND mb.j_fecha_activacion_netlife IS NOT NULL
              AND TRIM(mb.j_fecha_activacion_netlife::text) != ''
              AND ${backlogEnPeriodoSeleccionadoExpr(
                  "public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text)",
                  "public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)"
              )}
              -- BACKLOG: registrada en Jotform ANTES del período seleccionado (si no hay
              -- fecha de registro parseable, no se puede saber si es backlog o no
              -- → se excluye, mismo criterio implícito que activa_mes/real_mes).
              ${filtersJoinResuelto}
            ORDER BY public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) DESC
            LIMIT 3000
        `;

        const [resCRM, resNet, resActivacionesDia, resVDASup, resVDAsesor, resIngDiaSup, resIngDiaAsesor, resPlanesDash, resVentasActivasMes, resRegularizaciones, resBacklogDetalle] = await ejecutarLoteDashboard([
            { nombre: 'detalle-crm', sql: queryCRM, values },
            { nombre: 'detalle-jotform', sql: queryJotform, values },
            { nombre: 'activaciones-dia', sql: queryActivacionesPorDia, values },
            { nombre: 'ventas-dia-supervisor', sql: queryVentasDiaSup, values: valuesDia },
            { nombre: 'ventas-dia-asesor', sql: queryVentasDiaAsesor, values: valuesDia },
            { nombre: 'ingresos-dia-supervisor', sql: queryIngresosDiaSup, values: valuesDia },
            { nombre: 'ingresos-dia-asesor', sql: queryIngresosDiaAsesor, values: valuesDia },
            { nombre: 'planes-categoria', sql: queryPlanesPorCategoria, values },
            { nombre: 'ventas-activas', sql: queryVentasActivasMes, values },
            { nombre: 'regularizaciones', sql: queryRegularizaciones, values },
            { nombre: 'backlog-detalle', sql: queryBacklogDetalle, values },
        ], 4);

        // BACKLOG derivado: ACTIVAS TOTALES − ACTIVA MES.
        // Ya no se usa queryBacklog: aquella consulta filtraba por fecha de
        // REGISTRO JOTFORM anterior al período, un criterio distinto que hacía
        // que Mes + Backlog no cuadrara con Totales.
        const mergeBacklog = (filas) => filas.map(row => {
            const totales = Number(row.real_mes  || 0);
            const mes     = Number(row.activa_mes || 0);
            return { ...row, backlog: Math.max(0, totales - mes) };
        });

        // Merge ventas del día (self-join) + calcular venta_seguimiento
        // VENTA SEGUIMIENTO = ingresos Jot − INGRESOS DEL DÍA (jot cuyo lead se creó el mismo día)
        const mergeVentasDia = (filas, vdRows, ingRows) => {
            // Evita buscar de nuevo en todos los resultados por cada fila (O(n²)).
            const ventasPorGrupo = new Map((vdRows || []).map(v => [v.nombre_grupo, v]));
            const ingresosPorGrupo = new Map((ingRows || []).map(v => [v.nombre_grupo, v]));
            return filas.map(row => {
            const vd  = ventasPorGrupo.get(row.nombre_grupo);
            const ing = ingresosPorGrupo.get(row.nombre_grupo);
            const ventas_del_dia_real = vd  ? Number(vd.ventas_del_dia)    : 0;
            const ingresos_del_dia    = ing ? Number(ing.ingresos_del_dia) : 0;
            return {
                ...row,
                ventas_del_dia:    ventas_del_dia_real,
                ventas_dia_form:   ventas_del_dia_real,
                ingresos_del_dia,
                // V. SEGUIMIENTO = INGRESOS JOT − VENTAS DEL DÍA
                venta_seguimiento: Math.max(0, Number(row.ingresos_reales ?? row.ingresos_jot ?? 0) - ventas_del_dia_real),
            };
            });
        };

        const supervisoresConBacklog = mergeVentasDia(mergeBacklog(resSup.rows),  resVDASup.rows,    resIngDiaSup.rows);
        const asesoresConBacklog     = mergeVentasDia(mergeBacklog(resAses.rows), resVDAsesor.rows, resIngDiaAsesor.rows);

        const estadosNetlife = resEstados.rows.map(r => ({
            estado: r.estado,
            total: Number(r.total || 0),
        }));

        const graficoEmbudo = resEmbudo.rows.map(r => ({
            name:  r.etapa,
            value: Number(r.total || 0),
            etapa: r.etapa,
            total: Number(r.total || 0),
        }));

        // NUEVO: mismas filas que graficoEmbudo pero desglosadas por día — el
        // frontend las pivotea para la barra apilada por día en /indicadores.
        const graficoEmbudoPorDia = resEmbudoDia.rows.map(r => ({
            fecha: r.fecha,
            etapa: r.etapa,
            total: Number(r.total || 0),
        }));

        // ── Desempaquetar la query consolidada de metas globales ────────────────
        const metasGlobales = calcularMetasGlobalesDesdeDetalle(resNet.rows);
        const totalTerceraEdad    = metasGlobales.totalTerceraEdad;
        const totalTarjeta        = metasGlobales.totalTarjeta;
        const totalJotformTarjeta = metasGlobales.totalJotform;

        // Todos los porcentajes comerciales usan Ingresos Tot. Jot como base.
        // 3ra Edad: base = ventas ACTIVAS (ver calcularMetasGlobalesDesdeDetalle).
        const porcentajeTerceraEdad = metasGlobales.totalActivas > 0
            ? Number(((totalTerceraEdad / metasGlobales.totalActivas) * 100).toFixed(2)) : 0;
        const porcentajeTarjeta = totalJotformTarjeta > 0
            ? Number(((totalTarjeta / totalJotformTarjeta) * 100).toFixed(2)) : 0;
        const { totalPlanesHasta600, porcentajePlanesHasta600 } = calcularPlanesHasta600(resNet.rows);
        const {
            totalBaseTerceraEdadProyectada,
            totalTerceraEdadProyectada,
            porcentajeTerceraEdadProyectada,
        } = calcularTerceraEdadProyectada(resNet.rows);

        const totalBacklogSup = supervisoresConBacklog.reduce((a, r) => a + Number(r.backlog || 0), 0);
        console.log(`[DASHBOARD] Supervisores: ${supervisoresConBacklog.length} | Asesores: ${asesoresConBacklog.length} | Barras: ${resDia.rows.length} | 3ra Edad: ${porcentajeTerceraEdad}% | Tarjeta: ${porcentajeTarjeta}% | Backlog Total: ${totalBacklogSup}`);

        const resultado = {
            success: true,
            supervisores: supervisoresConBacklog,
            asesores: asesoresConBacklog,
            dataCRM: resCRM.rows,
            dataNetlife: resNet.rows,
            estadosNetlife,
            graficoEmbudo,
            graficoEmbudoPorDia,
            origenesEtapasDia: resOrigenesEtapasDia.rows,
            periodoOrigenes: { desde, hasta },
            graficoBarrasDia: resDia.rows,
            graficoActivacionesDia: resActivacionesDia.rows, // NUEVO: activaciones por j_fecha_activacion_netlife
            etapasCRM: etapasCache.etapasCRM,
            etapasJotform: etapasCache.etapasJotform,
            porcentajeTerceraEdad,
            porcentajeTerceraEdadProyectada,
            totalTerceraEdadProyectada,
            totalBaseTerceraEdadProyectada,
            porcentajeTarjeta,
            porcentajePlanesHasta600,
            totalPlanesHasta600,
            // canales: agrupaciones fijas (ARTS, VIDIKA, REMARKETING...)
            canales: CANALES_DISPONIBLES,
            // origenes: TODOS los valores reales de b_origen presentes en la data
            origenes: etapasCache.origenes || [],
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
            // Detalle de ventas activas del período seleccionado (por fecha de
            // activación, no por fecha de creación) — ver queryVentasActivasMes.
            ventasActivas: resVentasActivasMes.rows,
            ventasActivasTotal: resVentasActivasMes.rowCount,
            // NUEVO: worklist "Por regularizar — pendientes" (VistaAsesor.jsx).
            // Antes este campo no existía en la respuesta y el bloque rojo
            // quedaba siempre vacío — ver queryRegularizaciones arriba.
            regularizaciones: resRegularizaciones.rows,
            // Detalle fila por fila del backlog (activada en el período, pero
            // registrada en Jotform antes de su inicio) — ver queryBacklogDetalle.
            backlogDetalle: resBacklogDetalle.rows,
            backlogDetalleTotal: resBacklogDetalle.rowCount,
        };

        // Guardar en caché para solicitudes idénticas en los próximos 2 minutos
        setDashboardCache(cacheKey, resultado);
        res.json(resultado);

    } catch (error) {
        console.error("ERROR DASHBOARD:", error);
        res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};

const getMonitoreoDiario = async (req, res) => {
    try {
        const { asesor, supervisor } = req.query;

        const hoy = getFechaEcuador();
        const iniciomes = getPrimerDiaMesEcuador();

        console.log(`[MONITOREO] Consultando desde ${iniciomes} hasta ${hoy}`);

        
        // JOIN con fallback igual que en dashboard
        const joinMonitoreo = `
LEFT JOIN LATERAL (
    SELECT e2.supervisor, e2.codigo, e2.nombre_completo
    FROM public.empleados e2
    WHERE e2.nombre_completo = mb.b_persona_responsable
    ORDER BY
        CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
            ${parseFecha('mb.b_cerrado')},
            ${parseFecha('mb.b_creado_el_fecha')}
        ))::text THEN 0 ELSE 1 END,
        e2.codigo::int DESC
    LIMIT 1
) e ON true`;

        let values = [iniciomes, hoy];
        let filtersJoin = filtroOrigenNovonet(values);
        let filtersNoJoin = filtersJoin;

        if (asesor) {
            const listaAsesoresMon = (Array.isArray(asesor) ? asesor : String(asesor).split(','))
                .map(a => a.trim()).filter(Boolean);
            if (listaAsesoresMon.length > 1) {
                const asesoresUpperMon = _sqlListaUpper(listaAsesoresMon);
                filtersJoin    += ` AND UPPER(TRIM(mb.b_persona_responsable)) IN ${asesoresUpperMon}`;
                filtersNoJoin  += ` AND UPPER(TRIM(mb.b_persona_responsable)) IN ${asesoresUpperMon}`;
            } else if (listaAsesoresMon.length === 1) {
                values.push(`%${listaAsesoresMon[0]}%`);
                filtersJoin    += ` AND mb.b_persona_responsable ILIKE $${values.length}`;
                filtersNoJoin  += ` AND mb.b_persona_responsable ILIKE $${values.length}`;
            }
        }
        if (supervisor) {
            values.push(`%${supervisor}%`);
            filtersJoin   += ` AND e.supervisor ILIKE $${values.length}`;
            filtersNoJoin += ` AND EXISTS (
                SELECT 1 FROM (
                    SELECT e2.supervisor
                    FROM public.empleados e2
                    WHERE e2.nombre_completo = mb.b_persona_responsable
                    ORDER BY
                        CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
                            ${parseFecha('mb.b_cerrado')},
                            ${parseFecha('mb.b_creado_el_fecha')}
                        ))::text THEN 0 ELSE 1 END,
                        e2.codigo::int DESC
                    LIMIT 1
                ) _sup
                WHERE _sup.supervisor ILIKE $${values.length}
            )`;
        }

        const queryMonitoreo = (columna) => `
            SELECT
                COALESCE(${normalizarAsesorExpr(columna)}, 'SIN ASIGNAR') AS nombre_grupo,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                ) AS real_mes_leads,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE ${parseFecha('mb.b_creado_el_fecha')} = $2::date
                    AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}
                ) AS real_dia_leads,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                ) AS crm_acumulado,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                ) AS crm_dia,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE ${parseFecha('mb.b_creado_el_fecha')} = $2::date
                    AND mb.b_etapa_de_la_negociacion = 'VENTA SUBIDA'
                ) AS v_subida_crm_hoy,
                ROUND(COALESCE(
                    COUNT(DISTINCT mb.b_id) FILTER (
                        WHERE public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                        AND ${esDescarteExpr('mb.b_etapa_de_la_negociacion')}
                    )::numeric
                    / NULLIF(COUNT(DISTINCT mb.b_id) FILTER (
                        WHERE public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS real_descarte,
                ROUND(COALESCE(
                    COUNT(DISTINCT mb.b_id) FILTER (
                        WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                        AND ${esPagoTarjetaSql('mb.j_forma_pago')}
                        AND ${ACTIVACION_CON_PLAN}
                    )::numeric
                    / NULLIF(COUNT(DISTINCT mb.b_id) FILTER (
                        WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    ), 0)
                , 0) * 100, 2) AS real_tarjeta,
                COUNT(DISTINCT mb.b_id) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND ${VENTA_SERVICIO_VAN}
                ) AS real_venta_servicio
            FROM public.vw_bitrix_novonet_v2 mb
            ${joinMonitoreo}
            ${JOIN_VAN_NOVONET}
            WHERE (
                public.parse_fecha_flex(mb.b_creado_el_fecha::text) BETWEEN $1::date AND $2::date
                OR ${parseFecha('mb.b_cerrado')} BETWEEN $1::date AND $2::date
            ) ${filtersJoin}
            GROUP BY 1
            ORDER BY real_mes_leads DESC
        `;

        const valuesJotHoy = [hoy];
        let filtersJotHoy = ` AND ${esEstadoIngresoJotformValidoExpr('mb.j_netlife_estatus_real')}` + filtroOrigenNovonet(valuesJotHoy);
        let jotHoyParamOffset = valuesJotHoy.length;

        if (asesor) {
            const listaAsesoresJotHoy = (Array.isArray(asesor) ? asesor : String(asesor).split(','))
                .map(a => a.trim()).filter(Boolean);
            if (listaAsesoresJotHoy.length > 1) {
                filtersJotHoy += ` AND UPPER(TRIM(mb.b_persona_responsable)) IN ${_sqlListaUpper(listaAsesoresJotHoy)}`;
            } else if (listaAsesoresJotHoy.length === 1) {
                valuesJotHoy.push(`%${listaAsesoresJotHoy[0]}%`);
                jotHoyParamOffset++;
                filtersJotHoy += ` AND mb.b_persona_responsable ILIKE $${jotHoyParamOffset}`;
            }
        }
        if (supervisor) {
            valuesJotHoy.push(`%${supervisor}%`);
            jotHoyParamOffset++;
            filtersJotHoy += ` AND e.supervisor ILIKE $${jotHoyParamOffset}`;
        }

        const queryJotHoy = (columna) => `
            SELECT
                COALESCE(${normalizarAsesorExpr(columna)}, 'SIN ASIGNAR') AS nombre_grupo,
                COUNT(*)::int AS v_subida_jot_hoy,
                COUNT(*) FILTER (WHERE ${ACTIVACION_CON_PLAN})::int AS activos_jot_hoy,
                COUNT(*) FILTER (WHERE ${VENTA_SERVICIO_VAN})::int AS venta_servicio_jot_hoy,
                ROUND(COALESCE(
                    COUNT(*) FILTER (WHERE ${esPagoTarjetaSql('mb.j_forma_pago')})::numeric
                    / NULLIF(COUNT(*), 0)
                , 0) * 100, 2) AS real_efectividad
            FROM public.vw_mestra_novonet_live mb
            ${joinMonitoreo}
            ${JOIN_VAN_NOVONET}
            WHERE mb.j_fecha_registro_sistema IS NOT NULL
            AND TRIM(mb.j_fecha_registro_sistema) != ''
            AND TRIM(mb.j_fecha_registro_sistema) = $1
            ${filtersJotHoy}
            GROUP BY 1
        `;

        const [resSup, resAses, resJotSupHoy, resJotAsesHoy] = await Promise.all([
            pool.query(queryMonitoreo('e.supervisor'), values),
            pool.query(queryMonitoreo('mb.b_persona_responsable'), values),
            pool.query(queryJotHoy('e.supervisor'), valuesJotHoy),
            pool.query(queryJotHoy('mb.b_persona_responsable'), valuesJotHoy),
        ]);

        const mergeJot = (filas, jotRows) => {
            return filas.map(row => {
                const jot = jotRows.find(j => j.nombre_grupo === row.nombre_grupo);
                return {
                    ...row,
                    v_subida_jot_hoy:      jot ? Number(jot.v_subida_jot_hoy)      : 0,
                    activos_jot_hoy:       jot ? Number(jot.activos_jot_hoy)       : 0,
                    venta_servicio_jot_hoy: jot ? Number(jot.venta_servicio_jot_hoy) : 0,
                    real_efectividad: Number(row.real_dia_leads) > 0 ? Number(jot?.v_subida_jot_hoy || 0) / Number(row.real_dia_leads) * 100 : 0,
                };
            });
        };

        const supervisoresFinal = mergeJot(resSup.rows, resJotSupHoy.rows);
        const asesoresFinal = mergeJot(resAses.rows, resJotAsesHoy.rows);

        console.log(`[MONITOREO] Supervisores: ${supervisoresFinal.length} | Asesores: ${asesoresFinal.length}`);
        console.log(`[MONITOREO DEBUG] Hoy: ${hoy} | Inicio mes: ${iniciomes}`);
        if (supervisoresFinal.length > 0) {
            console.log(`[MONITOREO DEBUG] Primer sup => real_dia_leads: ${supervisoresFinal[0].real_dia_leads} | v_subida_jot_hoy: ${supervisoresFinal[0].v_subida_jot_hoy}`);
        }

        res.json({
            success: true,
            supervisores: supervisoresFinal,
            asesores: asesoresFinal,
        });

    } catch (error) {
        console.error("ERROR MONITOREO:", error);
        res.status(500).json({ success: false, message: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// Filtros del Reporte 180° (2026-12-18): se sacaron de getReporte180 sin cambios
// para que el mapa de calor filtre EXACTAMENTE igual que el reporte.
// `values` debe traer ya [$1 = desde, $2 = hasta]; se le agregan los parámetros.
// ─────────────────────────────────────────────────────────────────────────────
function filtrosReporte180Novonet(query, values) {
    const { asesor, supervisor, estadoNetlife, estadoRegularizacion, etapaCRM, etapaJotform, canal, idBitrix, fechaActivacionDesde, fechaActivacionHasta } = query;
    let filtersNoJoin = filtroOrigenNovonet(values);

    if (asesor) {
        values.push(`%${asesor}%`);
        filtersNoJoin += ` AND mb.b_persona_responsable ILIKE $${values.length}`;
    }
    if (supervisor) {
        values.push(`%${supervisor}%`);
        filtersNoJoin += ` AND EXISTS (
            SELECT 1 FROM (
                SELECT e2.supervisor
                FROM public.empleados e2
                WHERE e2.nombre_completo = mb.b_persona_responsable
                ORDER BY
                    CASE WHEN e2.codigo = EXTRACT(MONTH FROM COALESCE(
                        ${parseFecha('mb.b_cerrado')},
                        ${parseFecha('mb.b_creado_el_fecha')}
                    ))::text THEN 0 ELSE 1 END,
                    e2.codigo::int DESC
                LIMIT 1
            ) _sup
            WHERE _sup.supervisor ILIKE $${values.length}
        )`;
    }
    if (estadoNetlife) {
        values.push(`%${estadoNetlife}%`);
        filtersNoJoin += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
    }
    if (estadoRegularizacion) {
        values.push(`%${estadoRegularizacion}%`);
        filtersNoJoin += ` AND mb.j_estatus_regularizacion ILIKE $${values.length}`;
    }
    // Filtro ETAPA CRM: soporta multi-selección (ver getIndicadoresDashboard).
    // Acepta '?etapaCRM=A,B,C' o '?etapaCRM=A&etapaCRM=B'. Match EXACTO
    // (case-insensitive), no substring.
    if (etapaCRM) {
        const listaEtapas180 = (Array.isArray(etapaCRM) ? etapaCRM : String(etapaCRM).split(','))
            .map(e => e.trim()).filter(Boolean);
        if (listaEtapas180.length) {
            filtersNoJoin += ` AND UPPER(TRIM(mb.b_etapa_de_la_negociacion)) IN ${_sqlListaUpper(listaEtapas180)}`;
        }
    }
    if (etapaJotform) {
        values.push(`%${etapaJotform}%`);
        filtersNoJoin += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
    }
    if (idBitrix) {
        values.push(idBitrix.toString());
        filtersNoJoin += ` AND (mb.b_id::text = $${values.length} OR mb.j_id_bitrix::text = $${values.length})`;
    }
    // Filtro por canal de pauta → convierte a lista de b_origen. Idéntico al
    // bloque de getIndicadoresDashboard (mismo CANAL_ORIGENES_MAP): también
    // incluye filas JOT cuyo j_id_bitrix apunta a un deal con ese b_origen,
    // para que embudoJotform/mapaCalor no queden en 0 al filtrar por canal.
    // FIX (2026-08-18): este endpoint alimenta "Detalle Base CRM" / "Detalle
    // Base Jotform" (TablaKpiComercial) y antes NO leía "canal" de la query
    // string, así que el filtro de origen no afectaba estos datos.
    if (canal) {
        const origenes = String(canal).split(',').flatMap(v => CANAL_ORIGENES_MAP[v.trim()] || [v.trim()]);
        filtersNoJoin += filtroOrigenNovonet(values, origenes);
    }
    if (fechaActivacionDesde && fechaActivacionHasta) {
        values.push(fechaActivacionDesde, fechaActivacionHasta);
        const idxDesde180 = values.length - 1;
        const idxHasta180 = values.length;
        filtersNoJoin += ` AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $${idxDesde180}::date AND $${idxHasta180}::date`;
    }
    return filtersNoJoin;
}

async function calcularReporte180Novonet(query) {
    {
        const { fechaDesde, fechaHasta } = query;

        const hoy = getFechaEcuador();
        const desde = fechaDesde ? fechaDesde : hoy;
        const hasta = fechaHasta ? fechaHasta : hoy;

        let values = [desde, hasta];
        let filtersNoJoin = filtrosReporte180Novonet(query, values);

        const queryKPIs = `
            SELECT
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                ) AS ingresos_jot,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND ${ACTIVACION_CON_PLAN}
                ) AS ventas_activas,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND ${VENTA_SERVICIO_VAN}
                ) AS ventas_servicio,
                ROUND(COALESCE(
                    COUNT(*) FILTER (
                        WHERE ${esDescarteExpr('mb.b_etapa_de_la_negociacion')}
                        AND ${parseFecha('mb.b_creado_el_fecha')} BETWEEN $1::date AND $2::date
                    )::numeric
                    / NULLIF(COUNT(*) FILTER (
                        WHERE (${parseFecha('mb.j_fecha_registro_sistema')} BETWEEN $1::date AND $2::date OR ${parseFecha('mb.b_creado_el_fecha')} BETWEEN $1::date AND $2::date)
                        AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}
                    ), 0)
                , 0) * 100, 2) AS pct_descarte,
                ROUND(COALESCE(
                    COUNT(*) FILTER (
                        WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    )::numeric / NULLIF(COUNT(DISTINCT mb.b_id) FILTER (
                        WHERE ${parseFecha('mb.b_creado_el_fecha')} BETWEEN $1::date AND $2::date
                        AND ${esGestionableExpr('mb.b_etapa_de_la_negociacion')}
                        AND ${sumaReporteExpr('mb.b_origen', 'mb.b_etapa_de_la_negociacion')}
                    ), 0), 0) * 100, 2) AS pct_efectividad,
                ROUND(COALESCE(
                    COUNT(*) FILTER (
                        WHERE (UPPER(BTRIM(COALESCE(mb.j_aplica_descuento_3ra_edad, ''))) LIKE '%TERCERA EDAD%' OR UPPER(BTRIM(COALESCE(mb.j_aplica_descuento_3ra_edad, ''))) IN ('SI', 'SÍ'))
                        AND ${ACTIVACION_CON_PLAN}
                        AND public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    )::numeric
                    / NULLIF(COUNT(*) FILTER (
                        WHERE ${ACTIVACION_CON_PLAN}
                        AND public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    ), 0)
                , 0) * 100, 2) AS pct_tercera_edad
            FROM public.vw_bitrix_novonet_v2 mb
            ${JOIN_VAN_NOVONET}
            WHERE (
                ${parseFecha('mb.b_creado_el_fecha')} BETWEEN $1::date AND $2::date
                OR public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
            ) ${filtersNoJoin}
        `;

        // MIGRADA a vw_bitrix_novonet — ver nota en queryEmbudo.
        const queryEmbudoCRM = `
            SELECT
                COALESCE(mb.b_etapa_de_la_negociacion, 'SIN ETAPA') AS etapa,
                COUNT(DISTINCT mb.b_id)::int AS total
            FROM public.vw_bitrix_novonet_v2 mb
            WHERE mb.b_creado_el_fecha BETWEEN $1::date AND $2::date
              AND ${enPipelineNovonet('mb')} ${filtersNoJoin}
            GROUP BY mb.b_etapa_de_la_negociacion
            ORDER BY total DESC
        `;

        const queryEmbudoJotform = `
            SELECT
                COALESCE(mb.j_netlife_estatus_real, 'SIN ESTADO') AS etapa,
                COUNT(*)::int AS total
            FROM public.vw_mestra_novonet_live mb
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date ${filtersNoJoin}
            GROUP BY mb.j_netlife_estatus_real
            ORDER BY total DESC
        `;

        // El mapa de calor ya no se calcula aquí (2026-12-18): tiene su propio
        // endpoint (/reporte180/mapa-calor) y solo se pide al abrir la sección.

        // ─────────────────────────────────────────────────────────────────────
        // PLANES POR CATEGORIA (Hogar / Pymes / Adulto Mayor) - ingresados vs activos
        // Hogar = plan_casa | Pymes = plan_pyme + plan_pyme_corp | Adulto Mayor = plan_hogar_adulto_mayor
        // Usa la misma columna de fecha que "ingresos_jot" (j_fecha_registro_sistema)
        // y la misma definicion de "activo" que VENTA_SERVICIO_VAN (estatus ACTIVO).
        // ─────────────────────────────────────────────────────────────────────
        const queryPlanesPorCategoria = `
            SELECT
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_casa IS NOT NULL AND TRIM(van.plan_casa::text) <> \'\'
                ) AS hogar_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND van.plan_casa IS NOT NULL AND TRIM(van.plan_casa::text) <> \'\'
                ) AS hogar_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND (
                        (van.plan_pyme IS NOT NULL AND TRIM(van.plan_pyme::text) <> \'\') OR
                        (van.plan_pyme_corp IS NOT NULL AND TRIM(van.plan_pyme_corp::text) <> \'\')
                    )
                ) AS pymes_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND (
                        (van.plan_pyme IS NOT NULL AND TRIM(van.plan_pyme::text) <> \'\') OR
                        (van.plan_pyme_corp IS NOT NULL AND TRIM(van.plan_pyme_corp::text) <> \'\')
                    )
                ) AS pymes_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(van.plan_hogar_adulto_mayor::text) <> \'\'
                ) AS adulto_mayor_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = \'ACTIVO\'
                    AND van.plan_hogar_adulto_mayor IS NOT NULL AND TRIM(van.plan_hogar_adulto_mayor::text) <> \'\'
                ) AS adulto_mayor_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_profesional IS NOT NULL AND TRIM(van.plan_profesional::text) <> ''
                ) AS profesional_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND van.plan_profesional IS NOT NULL AND TRIM(van.plan_profesional::text) <> ''
                ) AS profesional_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND van.plan_centro_comercial IS NOT NULL AND TRIM(van.plan_centro_comercial::text) <> ''
                ) AS gamer_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND van.plan_centro_comercial IS NOT NULL AND TRIM(van.plan_centro_comercial::text) <> ''
                ) AS gamer_activos,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND (
                        NULLIF(TRIM(van.servicio_empaquetado), '') IS NOT NULL OR
                        NULLIF(TRIM(van.servicio_adicional), '') IS NOT NULL
                    )
                ) AS servicios_adicionales_ingresados,
                COUNT(*) FILTER (
                    WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date
                    AND UPPER(TRIM(mb.j_netlife_estatus_real)) = 'ACTIVO'
                    AND (
                        NULLIF(TRIM(van.servicio_empaquetado), '') IS NOT NULL OR
                        NULLIF(TRIM(van.servicio_adicional), '') IS NOT NULL
                    )
                ) AS servicios_adicionales_activos
            FROM public.vw_mestra_novonet_live mb
            ${JOIN_VAN_NOVONET}
            WHERE public.parse_fecha_flex(mb.j_fecha_registro_sistema::text) BETWEEN $1::date AND $2::date ${filtersNoJoin}
        `;

        const [resKPIs, resEmbCRM, resEmbJot, resPlanes] = await Promise.all([
            pool.query(queryKPIs, values),
            pool.query(queryEmbudoCRM, values),
            pool.query(queryEmbudoJotform, values),
            pool.query(queryPlanesPorCategoria, values),
        ]);

        const kpis = resKPIs.rows[0] || {};

        const embudoCRM = resEmbCRM.rows.map(r => ({
            name:  r.etapa,
            value: Number(r.total || 0),
            etapa: r.etapa,
            total: Number(r.total || 0),
        }));

        const embudoJotform = resEmbJot.rows.map(r => ({
            name:  r.etapa,
            value: Number(r.total || 0),
            etapa: r.etapa,
            total: Number(r.total || 0),
        }));

        console.log(`[REPORTE180] Ejecutado desde ${desde} hasta ${hasta}`);

        return {
            success: true,
            kpis: {
                ingresos_jot:     Number(kpis.ingresos_jot || 0),
                ventas_activas:   Number(kpis.ventas_activas || 0),
                ventas_servicio:  Number(kpis.ventas_servicio || 0),
                pct_descarte:     Number(kpis.pct_descarte || 0),
                pct_efectividad:  Number(kpis.pct_efectividad || 0),
                pct_tercera_edad: Number(kpis.pct_tercera_edad || 0),
            },
            embudoCRM,
            embudoJotform,
            mapaCalor: [], // ver getMapaCalorNovonet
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
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// REPORTE 180° NOVONET — caché y consultas compartidas (2026-12-18)
// ─────────────────────────────────────────────────────────────────────────────
// Novonet lee de vistas EN VIVO (sin materializar) y el reporte lanza 4
// consultas pesadas en paralelo. Sin caché, cada apertura las repetía y podía
// pasar el statement_timeout (90 s) o quedarse sin conexión libre del pool
// mientras el dashboard seguía consultando. Ahora:
//   · el resultado queda en la caché del dashboard (hasta el próximo corte de
//     datos); "Forzar refresh" la limpia (forceRefreshNovonet → _cacheDashboard.clear()).
//   · si llegan dos pedidos iguales al mismo tiempo, comparten UNA sola
//     ejecución en lugar de lanzar 8 consultas pesadas.
//   · el error que ve el usuario dice si fue por tiempo o por servidor ocupado,
//     sin exponer el detalle técnico en producción.
// Las consultas y los números NO cambian (ver calcularReporte180Novonet).
// ─────────────────────────────────────────────────────────────────────────────
const _reporte180EnCurso = new Map();

const mensajeErrorReporte180 = (error) => {
    const msg = String(error && error.message || '');
    if (/statement timeout|canceling statement|Query read timeout/i.test(msg)) {
        return 'La consulta tardó demasiado (más de 90 s). Intenta con un período más corto o vuelve a intentarlo en un momento.';
    }
    if (/timeout exceeded when trying to connect|too many clients|remaining connection slots/i.test(msg)) {
        return 'El servidor está ocupado con otras consultas. Vuelve a intentarlo en unos segundos.';
    }
    return process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : msg;
};

const getReporte180 = async (req, res) => {
    const cacheKey = 'reporte180:' + JSON.stringify(req.query);
    const cached = getDashboardCache(cacheKey);
    if (cached) return res.json(cached);
    try {
        let tarea = _reporte180EnCurso.get(cacheKey);
        if (!tarea) {
            tarea = calcularReporte180Novonet(req.query).finally(() => _reporte180EnCurso.delete(cacheKey));
            _reporte180EnCurso.set(cacheKey, tarea);
        }
        const payload = await tarea;
        setDashboardCache(cacheKey, payload);
        res.json(payload);
    } catch (error) {
        console.error("ERROR REPORTE180:", error);
        res.status(500).json({ success: false, error: mensajeErrorReporte180(error) });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// MAPA DE CALOR — REPORTE 180° NOVONET (2026-12-18)
// ─────────────────────────────────────────────────────────────────────────────
// Antes se calculaba dentro de /reporte180 en cada carga, aunque nadie lo
// mirara. Ahora tiene su propio endpoint: el frontend lo pide solo al abrir la
// sección, y el resultado queda en la caché del dashboard (hasta el próximo
// corte de datos).
//
// Fuente: vw_mestra_novonet_live (la misma que usaba el mapa anterior), porque
// es la que trae la ciudad (j_ciudad). Las tarjetas usan vw_bitrix_novonet_v2,
// así que el total puede diferir un poco del de la tarjeta "Ventas ingresos JOT".
//   · ingresos = registros Jotform del período (por día, con parse_fecha_flex;
//     antes se agrupaba por el texto crudo de la fecha)
//   · activas  = mismo criterio que la tarjeta "Ventas activas" (ACTIVACION_CON_PLAN)
//   · las ventas sin ciudad ya no se descartan: van en "SIN CIUDAD"
//
// vista=hora: j_fecha_registro_sistema es texto. Se toma la hora solo si el
// texto trae "HH:MM" (con AM/PM si lo tiene). Si ningún registro trae hora se
// responde sinHora:true y el frontend lo avisa, en lugar de inventar datos.
// ─────────────────────────────────────────────────────────────────────────────
const getMapaCalorNovonet = async (req, res) => {
    const vista = req.query.vista === 'hora' ? 'hora' : 'ciudad';
    const cacheKey = 'mapa-calor-novonet:' + JSON.stringify(req.query);
    const cached = getDashboardCache(cacheKey);
    if (cached) return res.json(cached);
    try {
        const hoy   = getFechaEcuador();
        const desde = req.query.fechaDesde || hoy;
        const hasta = req.query.fechaHasta || hoy;
        if (!FECHA_ISO.test(desde) || !FECHA_ISO.test(hasta)) {
            return res.status(400).json({ success: false, error: 'Fechas inválidas' });
        }
        const values  = [desde, hasta];
        const filters = filtrosReporte180Novonet(req.query, values);

        const FECHA_JOT = `public.parse_fecha_flex(mb.j_fecha_registro_sistema::text)`;
        const TXT = `mb.j_fecha_registro_sistema::text`;
        // Hora en 0–23 a partir del texto; NULL si el texto no trae hora.
        const HORA = `(CASE
            WHEN substring(${TXT} from '(\\d{1,2}):\\d{2}') IS NULL THEN NULL
            WHEN ${TXT} ~* 'p\\.?\\s*m' AND substring(${TXT} from '(\\d{1,2}):\\d{2}')::int < 12
                THEN substring(${TXT} from '(\\d{1,2}):\\d{2}')::int + 12
            WHEN ${TXT} ~* 'a\\.?\\s*m' AND substring(${TXT} from '(\\d{1,2}):\\d{2}')::int = 12 THEN 0
            ELSE substring(${TXT} from '(\\d{1,2}):\\d{2}')::int
        END)`;

        const exprFila = vista === 'ciudad' ? sqlCiudadNormalizada('mb.j_ciudad') : `EXTRACT(ISODOW FROM ${FECHA_JOT})::int::text`;
        const exprCol  = vista === 'ciudad' ? `TO_CHAR(${FECHA_JOT}, 'YYYY-MM-DD')` : `${HORA}::text`;

        const { rows } = await pool.query(`
            SELECT ${exprFila} AS fila,
                   ${exprCol}  AS col,
                   COUNT(*)::int AS ingresos,
                   COUNT(*) FILTER (WHERE ${ACTIVACION_CON_PLAN})::int AS activas
            FROM public.vw_mestra_novonet_live mb
            WHERE ${FECHA_JOT} BETWEEN $1::date AND $2::date
            ${filters}
            GROUP BY 1, 2
        `, values);

        let payload;
        if (vista === 'hora') {
            const conHora = rows.filter(r => r.col !== null && Number(r.col) >= 0 && Number(r.col) <= 23);
            const sinHora = rows.filter(r => !conHora.includes(r)).reduce((a, r) => a + r.ingresos, 0);
            payload = { ...armarMapaCalor({ rows: conHora, vista, desde, hasta }), sinHora: conHora.length === 0, registrosSinHora: sinHora };
        } else {
            payload = armarMapaCalor({ rows, vista, desde, hasta });
        }
        setDashboardCache(cacheKey, payload);
        res.json(payload);
    } catch (error) {
        console.error('[MAPA-CALOR-NOVONET] Error:', error);
        res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};


// ─────────────────────────────────────────────────────────────────────────────
// CONSULTA Y DESCARGA — vista_analisis_novonet
// ─────────────────────────────────────────────────────────────────────────────
const getConsultaDescargaNovonet = async (req, res) => {
    try {
        const { fechaDesde, fechaHasta, asesor, loginNetlife, idBitrix, busquedaGeneral } = req.query;
        if (!fechaDesde || !fechaHasta) {
            return res.status(400).json({ success: false, error: 'Parámetros fechaDesde y fechaHasta requeridos' });
        }

        const filasDetalle = await consultarDetalleJotform(pool, 'novonet', req.query);
        return res.json({ success: true, total: filasDetalle.length, rows: filasDetalle, registros: filasDetalle });

        const values = [fechaDesde, fechaHasta];
        let filters = '';

        // Filtro ASESOR: soporta multi-selección (igual patrón que el dashboard).
        if (asesor) {
            const listaAsesores = (Array.isArray(asesor) ? asesor : String(asesor).split(','))
                .map(a => a.trim()).filter(Boolean);
            if (listaAsesores.length > 1) {
                filters += ` AND UPPER(TRIM(codigo_asesor)) IN ${_sqlListaUpper(listaAsesores)}`;
            } else if (listaAsesores.length === 1) {
                values.push(`%${listaAsesores[0]}%`);
                filters += ` AND codigo_asesor ILIKE $${values.length}`;
            }
        }
        if (loginNetlife) {
            values.push(`%${loginNetlife}%`);
            filters += ` AND login_netlife ILIKE $${values.length}`;
        }
        if (idBitrix) {
            values.push(`%${idBitrix}%`);
            filters += ` AND id_bitrix::text ILIKE $${values.length}`;
        }
        // BÚSQUEDA GENERAL: un solo término que busca en TODAS estas columnas a la vez
        // (asesor/código ejecutivo, login netlife, ID negociación/bitrix y estado netlife).
        // Es independiente de los filtros específicos de arriba: si el usuario llena
        // "Búsqueda general" Y algún filtro específico, se aplican ambos (AND).
        if (busquedaGeneral && String(busquedaGeneral).trim()) {
            values.push(`%${String(busquedaGeneral).trim()}%`);
            const idx = values.length;
            filters += ` AND (
                codigo_asesor ILIKE $${idx} OR
                login_netlife ILIKE $${idx} OR
                id_bitrix::text ILIKE $${idx} OR
                (CASE UPPER(TRIM(estatus_netlife))
                        WHEN 'PREPALNIFICADO' THEN 'PREPLANIFICADO'
                        WHEN 'VENTA PERDIDA / OTRO PROVEEDOR' THEN 'VENTA PERDIDA / OTRO VENDEDOR'
                        ELSE estatus_netlife END) ILIKE $${idx}
            )`;
        }

        // FECHA (fix 2026-09-23): created_at viene de la API de JotForm, que da la
        // hora en horario de Nueva York (EDT/EST), guardada como timestamp SIN zona.
        // Se convierte a hora Ecuador y se devuelve como texto ISO con -05:00 para
        // que el navegador no la vuelva a correr (antes: envíos de 00:00-04:59
        // salían con fecha del día anterior).
        const result = await pool.query(`
            SELECT
                to_char(created_at AT TIME ZONE 'America/New_York' AT TIME ZONE 'America/Guayaquil',
                        'YYYY-MM-DD"T"HH24:MI:SS') || '-05:00' AS created_at,
                id_bitrix,
                codigo_asesor,
                COALESCE((
                    SELECT NULLIF(TRIM(CONCAT_WS(' ', u.nombres, u.apellidos)), '')
                    FROM public.usuarios u
                    WHERE UPPER(TRIM(COALESCE(u.codigo_vendedor, ''))) =
                          UPPER(TRIM(COALESCE(vista_analisis_novonet.codigo_asesor, '')))
                       OR UPPER(TRIM(COALESCE(u.usuario, ''))) =
                          UPPER(TRIM(COALESCE(vista_analisis_novonet.codigo_asesor, '')))
                    ORDER BY u.id DESC
                    LIMIT 1
                ), '') AS nombre_completo_asesor,
                plan_casa,
                plan_profesional,
                plan_pyme,
                plan_pyme_corp,
                plan_hogar_adulto_mayor,
                plan_centro_comercial,
                plan_centro_comercial AS plan_gamer,
                descuento_3era_edad,
                servicio_empaquetado,
                login_netlife,
                -- ESTADOS (fix 2026-09-23): el sync externo guarda 2 textos distintos
                -- a JotForm. Se muestran igual que en JotForm; no toca otros módulos.
                CASE UPPER(TRIM(estatus_netlife))
                    WHEN 'PREPALNIFICADO' THEN 'PREPLANIFICADO'
                    WHEN 'VENTA PERDIDA / OTRO PROVEEDOR' THEN 'VENTA PERDIDA / OTRO VENDEDOR'
                    ELSE estatus_netlife END AS estatus_netlife,
                forma_pago,
                fecha_ingreso_telcos,
                fecha_activacion,
                provincia,
                ciudad,
                nombre_empresa,
                estado_regularizacion,
                novedades_atc,
                (
                    UPPER(TRIM(estatus_netlife)) = 'ACTIVO' AND (
                        (plan_casa IS NOT NULL AND TRIM(plan_casa::text) <> '') OR
                        (plan_profesional IS NOT NULL AND TRIM(plan_profesional::text) <> '') OR
                        (plan_pyme IS NOT NULL AND TRIM(plan_pyme::text) <> '') OR
                        (plan_pyme_corp IS NOT NULL AND TRIM(plan_pyme_corp::text) <> '') OR
                        (plan_hogar_adulto_mayor IS NOT NULL AND TRIM(plan_hogar_adulto_mayor::text) <> '') OR
                        (plan_centro_comercial IS NOT NULL AND TRIM(plan_centro_comercial::text) <> '')
                    )
                ) AS es_venta_servicio
            FROM vista_analisis_novonet
            WHERE (created_at AT TIME ZONE 'America/New_York' AT TIME ZONE 'America/Guayaquil')::date BETWEEN $1 AND $2
            ${filters}
            ORDER BY created_at ASC
            LIMIT 100000
        `, values);

        res.json({
            success: true,
            total: result.rows.length,
            rows: result.rows
        });
    } catch (error) {
        console.error("ERROR CONSULTA DESCARGA NOVONET:", error);
        res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// ACTIVACIONES POR DÍA — endpoint liviano solo para el gráfico de activaciones
// Filtros independientes: fechaDesde, fechaHasta, estadoVenta, asesor, supervisor
// No impacta ningún KPI ni cálculo existente.
// ─────────────────────────────────────────────────────────────────────────────
const getActivacionesPorDia = async (req, res) => {
    try {
        const hoy   = getFechaEcuador();
        const desde = req.query.fechaDesde || hoy;
        const hasta = req.query.fechaHasta || hoy;
        const values = [desde, hasta];
        let filters = filtroOrigenNovonet(values);

        if (req.query.asesor) {
            values.push(`%${req.query.asesor}%`);
            filters += ` AND mb.b_persona_responsable ILIKE $${values.length}`;
        }
        if (req.query.supervisor) {
            values.push(`%${req.query.supervisor}%`);
            filters += ` ${supervisorExistsFilter(values.length)}`;
        }
        if (req.query.estadoVenta) {
            values.push(`%${req.query.estadoVenta}%`);
            filters += ` AND mb.j_netlife_estatus_real ILIKE $${values.length}`;
        }

        const result = await pool.query(`
            SELECT
                public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) AS fecha,
                COUNT(*)::int AS activaciones
            FROM public.vw_mestra_novonet_live mb
            WHERE mb.j_fecha_activacion_netlife IS NOT NULL
              AND ${ACTIVACION_CON_PLAN}
              AND TRIM(mb.j_fecha_activacion_netlife::text) != ''
              AND public.parse_fecha_flex(mb.j_fecha_activacion_netlife::text) BETWEEN $1::date AND $2::date
              ${filters}
            GROUP BY 1
            ORDER BY fecha ASC
        `, values);

        res.json({ success: true, rows: result.rows });
    } catch (error) {
        console.error('[ACTIVACIONES-DIA-NOVONET]', error);
        res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// FORZAR REFRESH — Novonet no usa vista materializada: lee de tablas con un
// CACHÉ EN MEMORIA del servidor (_cacheDashboard, TTL 2 min + _cacheEtapas,
// TTL 5 min). Por eso Ctrl+Shift+R no trae datos frescos: recarga el navegador
// pero el servidor sigue devolviendo lo cacheado. Este endpoint (botón "Forzar
// Refresh") vacía esos cachés para que la próxima consulta vaya directo a la BD.
// ─────────────────────────────────────────────────────────────────────────────
const forceRefreshNovonet = async (req, res) => {
    try {
        const entradasDash = _cacheDashboard.size;
        _cacheDashboard.clear();
        _cacheEtapas    = null;
        _cacheEtapasTTL = 0;
        console.log(`[FORCE-REFRESH-NOVONET] Caché limpiado (${entradasDash} entradas dashboard + etapas)`);
        res.json({ success: true, cacheLimpiado: entradasDash });
    } catch (error) {
        console.error('[FORCE-REFRESH-NOVONET]', error);
        res.status(500).json({ success: false, error: (process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : error.message) });
    }
};

module.exports = {
    CANAL_ORIGENES_MAP,
    getIndicadoresDashboard,
    getMonitoreoDiario,
    getReporte180,
    getMapaCalorNovonet,
    getConsultaDescargaNovonet,
    getActivacionesPorDia,
    forceRefreshNovonet,
};
