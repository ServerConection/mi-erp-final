const pool = require('../config/db');

function fechaIso(valor) { return /^\d{4}-\d{2}-\d{2}$/.test(String(valor || '')); }
function validarRangoOpcional(desde, hasta) {
  if (!desde && !hasta) return true;
  return fechaIso(desde) && fechaIso(hasta) && desde <= hasta;
}
function construirFiltrosFechas(query, values) {
  const defs = [
    ['telcosDesde', 'telcosHasta', 'public.parse_fecha_flex(e.fecha_ingreso_telcos::text)'],
    ['jotformDesde', 'jotformHasta', 'public.parse_fecha_flex(e.fecha_registro_sistema::text)'],
    ['activacionDesde', 'activacionHasta', 'public.parse_fecha_flex(e.fecha_activacion_netlife::text)'],
  ];
  const filtros = [];
  for (const [kd, kh, columna] of defs) {
    const desde = String(query[kd] || ''), hasta = String(query[kh] || '');
    if (!validarRangoOpcional(desde, hasta)) {
      const error = new Error(`El rango ${kd.replace('Desde', '')} no es valido.`);
      error.status = 400; throw error;
    }
    if (desde && hasta) {
      values.push(desde, hasta);
      filtros.push(`${columna} BETWEEN $${values.length - 1}::date AND $${values.length}::date`);
    }
  }
  return filtros;
}

// ── Catálogo de comisiones ───────────────────────────────────────────────────
// Regla de negocio: el número de servicios adicionales se cuenta por los "+".
// Vacío = 0, sin "+" = 1, un "+" = 2, dos "+" = 3.
function contarServicios(texto) {
  const s = String(texto ?? '').trim();
  if (!s) return 0;
  return s.split('+').length;
}
function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[$\s]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
const TIPOS = new Set(['HOME', 'TERCERA EDAD', 'PRO', 'PYME', 'GAMER']);
/** Valida una fila del Excel. Devuelve la fila limpia o null si no sirve. */
function normalizarFilaCatalogo(f) {
  const tipo = String(f?.tipo ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
  const velocidad = Math.round(numero(f?.velocidad) ?? 0);
  const comT1 = numero(f?.com_t1);
  if (!TIPOS.has(tipo) || !(velocidad > 0) || comT1 === null) return null;
  const servicios = String(f?.servicios ?? '').trim();
  return {
    tipo, velocidad, servicios, n_servicios: contarServicios(servicios),
    plan: String(f?.plan ?? '').trim() || null,
    nombre_erp: String(f?.nombre_erp ?? '').trim() || null,
    com_t1: comT1, com_t2: numero(f?.com_t2), com_t3: numero(f?.com_t3),
    impulso: numero(f?.impulso), bono_tc: numero(f?.bono_tc),
    categoria: categoriaDesdeTexto(f?.categoria),
  };
}
const mesValido = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));

// ── Modelo de pago (catálogo NOVONET, oct-2026) ─────────────────────────────
// Categoría de cada plan (columna "Consideración" del Excel):
//   TABLA     = "Suma a tabla": cuenta para llegar a las 35 del asegurado
//   PYME      = suma a tabla (regla especial >35 queda para la fase 2)
//   COMISION  = se paga por unidad y NO cuenta para el asegurado
//   NO_VENDER = no autorizado; se paga como comisión y se marca
const CATEGORIAS = new Set(['TABLA', 'PYME', 'COMISION', 'NO_VENDER']);
function categoriaDesdeTexto(texto) {
  const t = String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  if (!t) return null;
  if (CATEGORIAS.has(t)) return t;
  if (t.includes('NO VENDER')) return 'NO_VENDER';
  if (t.includes('TABLA') && t.includes('35')) return 'PYME';
  if (t.includes('TABLA')) return 'TABLA';
  if (t.includes('COMISION')) return 'COMISION';
  return null;
}
const REGLAS = {
  asegurado: 550, meta: 35, desdeTramo2: 41,
  // Bono al volumen: ventas que cuentan → USD (se toma el escalón más alto alcanzado)
  bonoVolumen: [[60, 80], [50, 60], [40, 40]],
  // Tercera edad: máximo 15% de las ventas del asesor; las que pasan ese % no se pagan
  topeTerceraEdad: 0.15,
};
const cuentaParaAsegurado = (cat) => !cat || cat === 'TABLA' || cat === 'PYME';
const esTerceraEdad = (v) => String(v.tipo || '').toUpperCase() === 'TERCERA EDAD';

/**
 * Valor de un conjunto de ventas de UN asesor.
 * ventas: [{ t1, t2, categoria }] (t1 = tabla "hasta 40", t2 = "41 en adelante"; null = sin tarifa)
 *  - N = ventas que suman a tabla (las de categoría COMISION / NO_VENDER no cuentan)
 *  - tramo del asesor: N >= 41 → "DESDE 41"; si no → "HASTA 40" (para planes de comisión y PYME bono)
 *  - N >= 35 → la parte de tabla nunca baja de $550 (asegurado garantizado)
 *  - las de comisión se suman aparte con el mismo tramo
 */
// Orden de las ventas (qué entra en las 35, 36–40 y 41+; y qué 3ra edad excede): fecha de INGRESO JOTFORM.
// Si falta, se usa la fecha de activación.
const ordenDe = (v) => String(v.fecha_orden || v.fecha_activacion || '');
const porOrden = (a, b) => ordenDe(a).localeCompare(ordenDe(b));

function calcularValor(ventas, reglas = REGLAS, registro = null) {
  // registro(venta, concepto, valor): opcional, deja el detalle de cómo se pagó cada venta
  const anotar = registro || (() => {});
  // "No vender": se pagan por comisión, pero NO cuentan como venta (ni tabla, ni 15%, ni bono volumen)
  const noVender = ventas.filter((v) => v.categoria === 'NO_VENDER');
  const cuentan = ventas.filter((v) => v.categoria !== 'NO_VENDER');

  // Tope tercera edad por asesor: solo se paga hasta el 15% de sus ventas; las más recientes quedan fuera
  const permitidasTE = Math.floor((reglas.topeTerceraEdad ?? 1) * cuentan.length + 1e-9);
  const te = cuentan.filter(esTerceraEdad)
    .sort(porOrden);
  const excedentes = new Set(te.slice(permitidasTE));
  const pagables = cuentan.filter((v) => !excedentes.has(v));

  // PYME: si llega a la meta (35) SIN las PYME, las PYME se pagan aparte como bono; si no, suman a tabla
  const base = pagables.filter((v) => cuentaParaAsegurado(v.categoria) && v.categoria !== 'PYME');
  const pymes = pagables.filter((v) => v.categoria === 'PYME');
  const pymeComoBono = base.length >= reglas.meta;
  const tabla = pymeComoBono ? base : [...base, ...pymes];
  const directas = pagables.filter((v) => !cuentaParaAsegurado(v.categoria));

  const n = tabla.length;
  // Las PYME SIEMPRE suman al total para elegir el tramo (aunque se paguen aparte como bono):
  // 39 a tabla + 2 PYME = 41 → todo lo que depende del tramo (PYME incluidas) va con la tabla "41 en adelante".
  const nTotal = pymeComoBono ? n + pymes.length : n;
  const tramo = nTotal >= reglas.desdeTramo2 ? 2 : 1;
  const valorDe = (v) => Number((tramo === 2 ? (v.t2 ?? v.t1) : v.t1) ?? 0);
  const t1De = (v) => Number(v.t1 ?? 0);
  const t2De = (v) => Number((v.t2 ?? v.t1) ?? 0);
  const aseguradoAplica = n >= reglas.meta;
  // Menos de 35: cada venta a la tabla "hasta 40".
  // Desde 35: $550 cubre las primeras 35 (por fecha de activación) y se SUMA cada venta extra:
  //   si llega a 41 (contando PYME), TODAS las extras desde la 36 van con "41 en adelante" (com_t2);
  //   si se queda en 36–40, las extras van con "hasta 40" (com_t1).
  let valorTabla;
  if (!aseguradoAplica) {
    valorTabla = tabla.reduce((a, v) => a + t1De(v), 0);
  } else {
    const ordenadas = [...tabla].sort(porOrden);
    valorTabla = reglas.asegurado + ordenadas.slice(reglas.meta)
      .reduce((a, v) => a + (tramo === 2 ? t2De(v) : t1De(v)), 0);
  }
  const valorDirecto = [...directas, ...noVender].reduce((a, v) => a + valorDe(v), 0);
  const valorPymeBono = pymeComoBono ? pymes.reduce((a, v) => a + valorDe(v), 0) : 0;

  if (registro) {
    const sinTarifa = (v) => (v.t1 === null || v.t1 === undefined ? ' · sin valor en catálogo' : '');
    noVender.forEach((v) => anotar(v, `No vender (se paga como comisión, no cuenta)${sinTarifa(v)}`, valorDe(v)));
    excedentes.forEach((v) => anotar(v, 'Tercera edad sobre el 15% (no se paga)', 0));
    directas.forEach((v) => anotar(v, `Plan de comisión${sinTarifa(v)}`, valorDe(v)));
    if (pymeComoBono) pymes.forEach((v) => anotar(v, `PYME como bono${sinTarifa(v)}`, valorDe(v)));
    const ordenadas = [...tabla].sort(porOrden);
    ordenadas.forEach((v, i) => {
      const num = i + 1;
      if (!aseguradoAplica) return anotar(v, `Venta a tabla “hasta 40” (venta ${num})${sinTarifa(v)}`, t1De(v));
      if (num <= reglas.meta) return anotar(v, `Asegurado (venta ${num} de ${reglas.meta})`, reglas.asegurado / reglas.meta);
      if (tramo === 2) return anotar(v, `Extra “41 en adelante” (venta ${num})${sinTarifa(v)}`, t2De(v));
      return anotar(v, `Extra “hasta 40” (venta ${num})${sinTarifa(v)}`, t1De(v));
    });
  }

  // Bono al volumen: cuentan todas las ventas pagables (sin "No vender" ni excedentes de 3ra edad)
  const escalon = (reglas.bonoVolumen || []).find(([desde]) => pagables.length >= desde);
  return {
    n_tabla: n, n_total: nTotal, tramo, asegurado_aplica: aseguradoAplica,
    // Referencia (contabilidad): $550 repartido entre las ventas que hizo. No cambia el pago.
    asegurado_por_venta: aseguradoAplica && nTotal ? reglas.asegurado / nTotal : 0,
    valor_tabla: valorTabla, valor_directo: valorDirecto, valor_pyme_bono: valorPymeBono,
    pyme_como_bono: pymeComoBono && pymes.length > 0,
    ventas_volumen: pagables.length, bono_volumen: escalon ? escalon[1] : 0,
    te_ventas: te.length, te_permitidas: Math.min(te.length, permitidasTE), te_excedentes: excedentes.size,
    valor: valorTabla + valorDirecto + valorPymeBono,
  };
}

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const bonoPorVentas = (n, reglas = REGLAS) => { const e = (reglas.bonoVolumen || []).find(([desde]) => n >= desde); return e ? e[1] : 0; };
const TRAMO_TXT = { 1: 'HASTA 40', 2: 'DESDE 41' };

/** Agrupa las ventas por asesor y calcula total (todas las activas) y disponible (solo REGULARIZADO). */
function calcularAsesores(ventas, reglas = REGLAS) {
  const grupos = new Map();
  for (const v of ventas) {
    if (!grupos.has(v.usuario)) grupos.set(v.usuario, []);
    grupos.get(v.usuario).push(v);
  }
  const filas = [];
  for (const [usuario, vs] of grupos) {
    const regularizadas = vs.filter((v) => v.reg === 'REGULARIZADO');
    // "SIN ASIGNAR" no es un asesor: nunca recibe asegurado ni tramo "desde 41".
    const sinAsesor = usuario === 'SIN ASIGNAR';
    const reglasGrupo = sinAsesor ? { ...reglas, meta: Infinity, desdeTramo2: Infinity } : reglas;
    const total = calcularValor(vs, reglasGrupo);
    const disp = calcularValor(regularizadas, reglasGrupo);
    const maxTxt = (k) => vs.reduce((m, v) => (v[k] && String(v[k]) > String(m || '') ? v[k] : m), null);
    filas.push({
      codigo_asesor: sinAsesor ? [...new Set(vs.map((v) => v.codigo).filter(Boolean))].join(', ') : maxTxt('codigo'), usuario, nombre_asesor: maxTxt('nombre_asesor'),
      ultima_fecha_ingreso_telcos: maxTxt('fecha_telcos'),
      ultima_fecha_activacion: maxTxt('fecha_activacion'),
      activas_por_regularizar: vs.length - regularizadas.length,
      activas_regularizadas: regularizadas.length,
      activas_totales: vs.length,
      ventas_tabla: disp.n_tabla,
      ventas_total_tramo: disp.n_total,
      asegurado_por_venta: r2(disp.asegurado_por_venta),
      tramo: TRAMO_TXT[disp.tramo],
      asegurado_aplicado: disp.asegurado_aplica,
      asegurado_total_aplicado: total.asegurado_aplica,
      valor_comision_directa: r2(disp.valor_directo),
      valor_pyme_bono: r2(disp.valor_pyme_bono),
      pyme_como_bono: disp.pyme_como_bono,
      // Impulso del mes (manual): se cuenta sobre TODAS las activas regularizadas, se paguen o no por comisión.
      bono_volumen: sinAsesor ? 0 : bonoPorVentas(regularizadas.length, reglas),
      ventas_volumen: regularizadas.length,
      te_ventas: disp.te_ventas,
      te_excedentes: disp.te_excedentes,
      valor_total: r2(total.valor),
      valor_disponible: r2(disp.valor),
      sin_valor: vs.filter((v) => v.t1 === null || v.t1 === undefined).length,
      no_vender: vs.filter((v) => v.categoria === 'NO_VENDER').length,
      logins_revisar: vs.filter((v) => v.revisar).length,
      logins_duplicados: vs.filter((v) => v.login_duplicado).length,
    });
  }
  filas.sort((a, b) => b.activas_regularizadas - a.activas_regularizadas
    || b.activas_totales - a.activas_totales || String(a.usuario).localeCompare(String(b.usuario)));
  return filas;
}

const tablaCatalogoExiste = async () => {
  const { rows } = await pool.query(`SELECT to_regclass('public.comisiones_catalogo') IS NOT NULL AS ok`);
  return rows[0].ok;
};

// La columna "categoria" se agrega con COMISIONES_CATALOGO_V2.sql; sin ella todo cuenta como TABLA.
let columnaCategoria = false;
async function tieneCategoria(db = pool) {
  if (columnaCategoria) return true;
  const { rows } = await db.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'comisiones_catalogo' AND column_name = 'categoria') AS ok`);
  columnaCategoria = rows[0].ok === true;
  return columnaCategoria;
}

// Mes del catálogo a usar: el último cargado que no pase del mes consultado.
async function mesCatalogo(query) {
  if (!(await tablaCatalogoExiste())) return null;
  const ref = String(query.activacionHasta || query.telcosHasta || query.jotformHasta || '').slice(0, 7);
  const { rows } = await pool.query(`
    SELECT mes FROM public.comisiones_catalogo
     WHERE activo AND ($1 = '' OR mes <= $1)
     ORDER BY mes DESC LIMIT 1`, [mesValido(ref) ? ref : '']);
  return rows[0]?.mes || null;
}

// Las ventas "SOLO SERVICIO ADICIONAL" no son planes: no se pagan ni cuentan (asegurado, tramo, impulso).
const NO_ES_PLAN = `UPPER(COALESCE(e.plan_contratado, '') || ' ' || COALESCE(e.plan_contratado_final, '')) LIKE '%SOLO SERVICIO ADICIONAL%'`;
const ESTADO_ACTIVO = `REGEXP_REPLACE(TRANSLATE(UPPER(COALESCE(e.netlife_estatus_real, '')), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'), '[^A-Z]', '', 'g') = 'ACTIVO'`;
const REG_LIMPIO = `REGEXP_REPLACE(TRANSLATE(UPPER(COALESCE(e.estatus_regularizacion, '')), 'ÁÉÍÓÚÜÑ', 'AEIOUUN'), '[^A-Z]', '', 'g')`;
// VELSA trae "INGRESO REGULARIZADO" (a veces como ["INGRESO REGULARIZADO"]): también se paga.
const REG_NORM = `CASE WHEN ${REG_LIMPIO} = 'INGRESOREGULARIZADO' THEN 'REGULARIZADO' ELSE ${REG_LIMPIO} END`;

// Cómo se clasifica cada venta para cruzarla con el catálogo.
const PLAN_TXT = `UPPER(COALESCE(e.plan_contratado, '') || ' ' || COALESCE(e.plan_contratado_final, ''))`;
const TIPO_BASE = `UPPER(BTRIM(TRANSLATE(COALESCE(e.plan_contratado, ''), 'ÁÉÍÓÚ', 'AEIOU')))`;
const TIPO_VENTA = `CASE
      WHEN ${TIPO_BASE} IN ('HOME', 'TERCERA EDAD', 'PRO', 'PYME', 'GAMER') THEN ${TIPO_BASE}
      WHEN ${PLAN_TXT} LIKE '%GAMER%' THEN 'GAMER'
      WHEN ${PLAN_TXT} LIKE '%TERCERA%' OR ${PLAN_TXT} LIKE '%ADULTO%'
        OR UPPER(BTRIM(COALESCE(e.aplica_descuento_3ra_edad, ''))) LIKE 'SI%' THEN 'TERCERA EDAD'
      WHEN ${PLAN_TXT} LIKE '%PYME%' THEN 'PYME'
      WHEN UPPER(BTRIM(COALESCE(e.plan_contratado, ''))) LIKE 'PRO%' OR ${PLAN_TXT} LIKE '%PRO %MEGAS%' THEN 'PRO'
      ELSE 'HOME' END`;
const VEL_TXT = `UPPER(COALESCE(NULLIF(BTRIM(e.velocidad_plan), ''), '') || ' ' || COALESCE(e.plan_contratado_final, ''))`;
const VEL_MATCH = `REGEXP_MATCH(${VEL_TXT}, '(\\d+(?:[.,]\\d+)?)\\s*(MBPS|MEGAS|MB|GBPS|GB)')`;
const VELOCIDAD_VENTA = `COALESCE(
      CASE WHEN (${VEL_MATCH})[2] LIKE 'G%'
           THEN ROUND(REPLACE((${VEL_MATCH})[1], ',', '.')::numeric * 1000)
           ELSE ROUND(REPLACE((${VEL_MATCH})[1], ',', '.')::numeric) END,
      (REGEXP_MATCH(${VEL_TXT}, '(\\d{3,4})'))[1]::numeric)::int`;
const SERVICIOS_VENTA = `CASE WHEN NULLIF(BTRIM(e.servicios_digitales), '') IS NULL THEN 0
      ELSE LENGTH(e.servicios_digitales) - LENGTH(REPLACE(e.servicios_digitales, '+', '')) + 1 END`;

const error400 = (mensaje) => { const e = new Error(mensaje); e.status = 400; return e; };

/** % de tercera edad sobre las ventas regularizadas que cuentan (sin "No vender"). */
function pctTerceraEdad(ventas) {
  const cuentan = ventas.filter((v) => v.reg === 'REGULARIZADO' && v.categoria !== 'NO_VENDER');
  return cuentan.length ? (cuentan.filter(esTerceraEdad).length / cuentan.length) * 100 : 0;
}

/** Reglas del período: el tope del 15% de 3ra edad por asesor solo aplica si
 *  NOVONET + VELSA juntas superan el 15%. Si no, se paga toda la tercera edad. */
async function reglasDelPeriodo(query) {
  const base = { ...query, buscar: '', __soloVentas: true, __sinReglas: true };
  const [a, b] = await Promise.all(['NOVONET', 'VELSA'].map((empresa) => calcularComisiones({ ...base, empresa })));
  const pct = pctTerceraEdad([...a.ventas, ...b.ventas]);
  const aplica = pct > REGLAS.topeTerceraEdad * 100;
  return { ...REGLAS, topeTerceraEdad: aplica ? REGLAS.topeTerceraEdad : 1, te_pct_global: r2(pct), te_tope_aplica: aplica };
}

/** Login repetido = REVISAR. Si el mismo login se activó 2+ veces en el mes (en cualquier empresa),
 *  solo se paga la primera (por ingreso Jotform); las demás quedan en $0. Si ya se activó en un mes
 *  anterior, solo se marca para revisar (no se quita el pago). */
function marcarLoginsRepetidos(ventas) {
  for (const v of ventas) {
    const avisos = [];
    if (Number(v.login_veces_mes) > 1) avisos.push(`login repetido ${v.login_veces_mes} veces en el mes (${v.login_empresas || ''})`);
    if (v.login_activado_antes) avisos.push(`login ya activado el ${v.login_activado_antes}`);
    v.revisar = avisos.length ? avisos.join(' · ') : null;
    v.login_duplicado = Number(v.login_previas_mes) > 0;
    if (v.login_duplicado) { v.reg_original = v.reg; v.reg = 'LOGIN REPETIDO'; }
  }
  return ventas;
}

/** Cálculo de comisiones por asesor (lo usan Comisiones, Billetera y Rol de Pagos). */
async function calcularComisiones(query) {
    const empresa = String(query.empresa || '').trim().toUpperCase();
    if (!['NOVONET', 'VELSA'].includes(empresa)) throw error400('Empresa no valida.');

    const values = [empresa, `JOTFORM_${empresa}`];
    const filtrosFecha = construirFiltrosFechas(query, values);
    if (!filtrosFecha.length) throw error400('Selecciona al menos un rango de fechas.');

    const buscar = String(query.buscar || '').trim();
    let filtroGlobal = '';
    if (buscar) {
      values.push(`%${buscar}%`);
      filtroGlobal = `AND (to_jsonb(e)::text || ' ' || COALESCE(u.usuario, '') || ' ' || COALESCE(u.nombres, '') || ' ' || COALESCE(u.apellidos, '') || ' ' || COALESCE(u.codigo_vendedor, '')) ILIKE $${values.length}`;
    }

    // Tarifa = TIPO + VELOCIDAD (igual que el Excel). com_t1 = tabla "hasta 40", com_t2 = "41 en adelante".
    const mes = await mesCatalogo(query);
    let catalogo = `SELECT NULL::text AS tipo, NULL::int AS velocidad, NULL::numeric AS t1, NULL::numeric AS t2, NULL::text AS categoria WHERE false`;
    if (mes) {
      values.push(mes);
      const cat = (await tieneCategoria()) ? 'MAX(categoria)' : 'NULL::text';
      catalogo = `SELECT tipo, velocidad, MAX(com_t1) AS t1, MAX(com_t2) AS t2, ${cat} AS categoria
        FROM public.comisiones_catalogo WHERE activo AND mes = $${values.length}
        GROUP BY tipo, velocidad`;
    }

    const codigo = `COALESCE(NULLIF(BTRIM(u.codigo_vendedor), ''), NULLIF(BTRIM(e.codigo_asesor), ''), 'SIN CODIGO')`;
    // Ventas del histórico JotForm no traen usuario_id: se resuelve el asesor por su código de vendedor (uc).
    const usuario = `COALESCE(NULLIF(BTRIM(e.usuario), ''), NULLIF(BTRIM(u.usuario), ''), NULLIF(BTRIM(uc.usuario), ''),
      NULLIF(BTRIM(CONCAT_WS(' ', u.nombres, u.apellidos)), ''), NULLIF(BTRIM(CONCAT_WS(' ', uc.nombres, uc.apellidos)), ''),
      'COD ' || NULLIF(BTRIM(e.codigo_asesor), ''), 'SIN ASIGNAR')`;
    const { rows: ventas } = await pool.query(`
      WITH ventas AS (
        SELECT ${codigo} AS codigo, ${usuario} AS usuario,
          COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.nombres, u.apellidos)), ''), NULLIF(BTRIM(CONCAT_WS(' ', uc.nombres, uc.apellidos)), ''), ${usuario}) AS nombre_asesor,
          public.parse_fecha_flex(e.fecha_ingreso_telcos::text)::date AS fecha_telcos,
          public.parse_fecha_flex(e.fecha_activacion_netlife::text)::date AS fecha_activacion,
          CASE WHEN e.fecha_registro_sistema::text ~ '^\\d{4}-\\d{2}-\\d{2}' THEN LEFT(REPLACE(e.fecha_registro_sistema::text, 'T', ' '), 19)
               ELSE to_char(public.parse_fecha_flex(e.fecha_registro_sistema::text), 'YYYY-MM-DD') END AS fecha_orden,
          ${REG_NORM} AS reg,
          ${TIPO_VENTA} AS tipo,
          ${VELOCIDAD_VENTA} AS velocidad,
          NULLIF(BTRIM(e.id_bitrix::text), '') AS id_bitrix,
          NULLIF(BTRIM(e.netlife_login::text), '') AS login,
          LOWER(NULLIF(BTRIM(e.netlife_login::text), '')) AS login_norm, e.id AS id_envio,
          public.parse_fecha_flex(e.fecha_registro_sistema::text)::date AS jot_fecha,
          COALESCE(NULLIF(BTRIM(e.plan_contratado_final), ''), e.plan_contratado) AS plan,
          e.servicios_digitales AS servicios,
          e.estatus_regularizacion AS estado_reg,
          e.nombre_cliente_completo AS cliente
        FROM public.envios_ventas e
        LEFT JOIN public.usuarios u ON u.id = e.usuario_id
        LEFT JOIN LATERAL (
          SELECT u2.usuario, u2.nombres, u2.apellidos
            FROM public.usuarios u2
           WHERE u.id IS NULL
             AND NULLIF(BTRIM(e.codigo_asesor), '') IS NOT NULL
             AND UPPER(BTRIM(COALESCE(u2.codigo_vendedor, ''))) = UPPER(BTRIM(e.codigo_asesor))
             AND UPPER(COALESCE(u2.empresa, '')) LIKE '%' || $1 || '%'
           ORDER BY u2.activo DESC NULLS LAST, u2.id DESC
           LIMIT 1
        ) uc ON true
        WHERE UPPER(BTRIM(COALESCE(e.distribuidor_autorizado, ''))) = $1
          AND e.origen_dato IN ($2, 'ERP')
          AND e.estatus_envio IS DISTINCT FROM 'BORRADOR'
          AND ${ESTADO_ACTIVO}
          AND NOT (${NO_ES_PLAN})
          AND ${filtrosFecha.join('\n          AND ')}
          ${filtroGlobal}
      ), hist AS (
        -- Todas las activaciones (NOVONET y VELSA) de los logins de este cálculo: detecta logins repetidos.
        SELECT LOWER(BTRIM(h.netlife_login::text)) AS login_norm, h.id,
               public.parse_fecha_flex(h.fecha_activacion_netlife::text)::date AS act,
               COALESCE(public.parse_fecha_flex(h.fecha_registro_sistema::text)::date, DATE '9999-12-31') AS jot,
               UPPER(BTRIM(COALESCE(h.distribuidor_autorizado, ''))) AS empresa
          FROM public.envios_ventas h
         WHERE LOWER(BTRIM(h.netlife_login::text)) IN (SELECT login_norm FROM ventas WHERE login_norm IS NOT NULL)
           AND h.estatus_envio IS DISTINCT FROM 'BORRADOR'
           AND ${ESTADO_ACTIVO.replace(/\be\./g, 'h.')}
           AND NOT (${NO_ES_PLAN.replace(/\be\./g, 'h.')})
      ), cat AS (${catalogo})
      SELECT v.codigo, v.usuario, v.nombre_asesor, v.tipo, to_char(v.fecha_telcos, 'YYYY-MM-DD') AS fecha_telcos,
             to_char(v.fecha_activacion, 'YYYY-MM-DD') AS fecha_activacion, v.fecha_orden, v.reg,
             c.t1::float AS t1, c.t2::float AS t2, c.categoria,
             v.velocidad, v.id_bitrix, v.login, v.plan, v.servicios, v.estado_reg, v.cliente,
             (SELECT COUNT(*) FROM hist h WHERE h.login_norm = v.login_norm
                 AND date_trunc('month', h.act) = date_trunc('month', v.fecha_activacion))::int AS login_veces_mes,
             (SELECT COUNT(*) FROM hist h WHERE h.login_norm = v.login_norm
                 AND date_trunc('month', h.act) = date_trunc('month', v.fecha_activacion)
                 AND (h.jot, h.id) < (COALESCE(v.jot_fecha, DATE '9999-12-31'), v.id_envio))::int AS login_previas_mes,
             (SELECT to_char(MIN(h.act), 'YYYY-MM-DD') FROM hist h WHERE h.login_norm = v.login_norm
                 AND h.act < date_trunc('month', v.fecha_activacion)) AS login_activado_antes,
             (SELECT STRING_AGG(DISTINCT h.empresa, ', ') FROM hist h WHERE h.login_norm = v.login_norm) AS login_empresas
      FROM ventas v
      LEFT JOIN cat c ON c.tipo = v.tipo AND c.velocidad = v.velocidad
    `, values);

    marcarLoginsRepetidos(ventas);
    if (query.__soloVentas === true && query.__sinReglas === true) return { empresa, ventas, mes_catalogo: mes };
    const reglas = await reglasDelPeriodo(query);
    if (query.__soloVentas === true) return { empresa, ventas, mes_catalogo: mes, reglas };
    // Solo REGULARIZADO se paga (disponible); valor total = si todas sus activas se regularizan.
    const rows = calcularAsesores(ventas, reglas);
    const suma = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
    const totales = {
      activas_por_regularizar: suma('activas_por_regularizar'),
      activas_regularizadas: suma('activas_regularizadas'),
      activas_totales: suma('activas_totales'),
      valor_total: r2(suma('valor_total')),
      valor_disponible: r2(suma('valor_disponible')),
      sin_valor: suma('sin_valor'),
      no_vender: suma('no_vender'),
      con_asegurado: rows.filter((r) => r.asegurado_aplicado).length,
      bono_volumen: suma('bono_volumen'),
      te_excedentes: suma('te_excedentes'),
      logins_revisar: suma('logins_revisar'),
      logins_duplicados: suma('logins_duplicados'),
    };
    // Alerta global: % de tercera edad sobre las ventas regularizadas que cuentan (sin "No vender")
    totales.te_pct = r2(pctTerceraEdad(ventas));
    totales.te_pct_global = reglas.te_pct_global;
    totales.te_alerta = reglas.te_tope_aplica;
    return { empresa, filas: rows, totales, mes_catalogo: mes, reglas: { ...REGLAS, ...reglas, topeTerceraEdad: REGLAS.topeTerceraEdad }, filtros: query };
}

async function listar(req, res) {
  try {
    return res.json({ success: true, data: await calcularComisiones(req.query) });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, error: error.message });
    console.error('[comisiones.listar]', error);
    return res.status(500).json({ success: false, error: 'No se pudo calcular las comisiones.' });
  }
}

// GET /api/comisiones/catalogo -> meses cargados
async function catalogoResumen(req, res) {
  try {
    if (!(await tablaCatalogoExiste())) return res.json({ success: true, data: { tabla: false, meses: [] } });
    const { rows } = await pool.query(`
      SELECT mes, COUNT(*)::int AS filas, MAX(cargado_por) AS cargado_por, MAX(cargado_en) AS cargado_en
        FROM public.comisiones_catalogo WHERE activo GROUP BY mes ORDER BY mes DESC LIMIT 12`);
    return res.json({ success: true, data: { tabla: true, meses: rows } });
  } catch (error) {
    console.error('[comisiones.catalogoResumen]', error);
    return res.status(500).json({ success: false, error: 'No se pudo leer el catálogo.' });
  }
}

// POST /api/comisiones/catalogo { mes: 'YYYY-MM', filas: [...] }
// No borra nada: lo anterior del mismo mes queda activo = false.
async function catalogoCargar(req, res) {
  const mes = String(req.body?.mes || '');
  if (!mesValido(mes)) return res.status(400).json({ success: false, error: 'Mes no valido (formato AAAA-MM).' });
  const entrada = Array.isArray(req.body?.filas) ? req.body.filas : [];
  if (!entrada.length || entrada.length > 5000) return res.status(400).json({ success: false, error: 'El archivo no trae filas validas.' });
  const filas = entrada.map(normalizarFilaCatalogo).filter(Boolean);
  if (!filas.length) return res.status(400).json({ success: false, error: 'Ninguna fila tiene TIPO, VELOCIDAD y valor de comisión.' });
  if (!(await tablaCatalogoExiste().catch(() => false))) {
    return res.status(409).json({ success: false, error: 'Falta crear la tabla comisiones_catalogo (ejecutar COMISIONES_CATALOGO.sql).' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE public.comisiones_catalogo SET activo = false WHERE mes = $1 AND activo', [mes]);
    const usuario = req.user?.usuario || null;
    const conCategoria = await tieneCategoria(client);
    for (const f of filas) {
      const cols = ['mes', 'tipo', 'velocidad', 'n_servicios', 'plan', 'servicios', 'nombre_erp', 'com_t1', 'com_t2', 'com_t3', 'impulso', 'bono_tc', 'cargado_por'];
      const vals = [mes, f.tipo, f.velocidad, f.n_servicios, f.plan, f.servicios, f.nombre_erp, f.com_t1, f.com_t2, f.com_t3, f.impulso, f.bono_tc, usuario];
      if (conCategoria) { cols.push('categoria'); vals.push(f.categoria); }
      await client.query(
        `INSERT INTO public.comisiones_catalogo (${cols.join(', ')}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(',')})`,
        vals);
    }
    await client.query('COMMIT');
    return res.json({ success: true, data: { mes, cargadas: filas.length, omitidas: entrada.length - filas.length } });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[comisiones.catalogoCargar]', error);
    return res.status(500).json({ success: false, error: 'No se pudo guardar el catálogo.' });
  } finally {
    client.release();
  }
}


// ── Rol de pagos (formato "FORMATO DE ROL DE COMISIONES" del Excel) ─────────
// Conceptos AUTO se calculan; el resto se ingresa en el módulo y se guarda en
// public.rol_pagos_ajustes (ROL_PAGOS_AJUSTES.sql). Un ajuste guardado sobre un
// concepto AUTO lo reemplaza; borrar el valor vuelve al cálculo automático.
const ROL_CONCEPTOS = [
  // Ingresos (manual de contabilidad, oct-2026)
  { clave: 'asegurado',             lado: 'ingreso',   etiqueta: 'Asegurado',                               auto: true },
  { clave: 'comision_total',        lado: 'ingreso',   etiqueta: 'Comisión (con asegurado: desde la venta 36)', auto: true },
  { clave: 'servicios_adicionales', lado: 'ingreso',   etiqueta: 'Servicios adicionales' },
  { clave: 'incentivos',            lado: 'ingreso',   etiqueta: 'Impulso del mes',                         auto: true },
  { clave: 'tc_recaudadas',         lado: 'ingreso',   etiqueta: 'Tarjetas de crédito recaudadas',          unidad: 'cantidad' },
  { clave: 'bono_tc',               lado: 'ingreso',   etiqueta: 'Pago TC recaudadas (monto manual)',       soloSiHay: true },
  { clave: 'ajustes_favor',         lado: 'ingreso',   etiqueta: 'Ajustes a favor' },
  { clave: 'devolucion_8',          lado: 'ingreso',   etiqueta: 'Devolución del 8% (mes 14)' },
  // Egresos
  { clave: 'retencion_asegurado',   lado: 'descuento', etiqueta: 'Retención 14 meses 8% asegurado',         auto: true },
  { clave: 'retencion',             lado: 'descuento', etiqueta: 'Retención 14 meses 8% comisión',          auto: true },
  { clave: 'chargeback',            lado: 'descuento', etiqueta: 'Chargeback' },
  { clave: 'atrasos',               lado: 'descuento', etiqueta: 'Atrasos' },
  { clave: 'no_asistencias',        lado: 'descuento', etiqueta: 'No asistencias' },
  { clave: 'calidad_venta',         lado: 'descuento', etiqueta: 'Descuentos (calidad / Netlife)' },
  { clave: 'plan_celular',          lado: 'descuento', etiqueta: 'Plan celular',                            auto: true },
  // Anticipos ya pagados
  { clave: 'asegurado_pagado',      lado: 'descuento', etiqueta: 'Asegurado pagado (factura 1)',            auto: true },
  { clave: 'adelantos',             lado: 'descuento', etiqueta: 'Anticipos' },
  { clave: 'anticipo_40',           lado: 'descuento', etiqueta: '40% pagado',                              auto: true },
];
const ROL_CLAVES = new Set(ROL_CONCEPTOS.map((c) => c.clave));
const ROL_REGLAS = { anticipo: 0.4, retencion: 0.08 };
// Diferencias por empresa (manual de contabilidad):
//  - VELSA retiene 8% del asegurado y de la comisión; NOVONET solo de la comisión.
//  - Tarjeta de crédito recaudada: VELSA $3, NOVONET $5.
const ROL_EMPRESA = {
  NOVONET: { tarifa_tc: 5, plan_celular: 8.4, retiene_asegurado: false },
  VELSA:   { tarifa_tc: 3, plan_celular: 8.63, retiene_asegurado: true },
};

/** Arma el rol de un asesor a partir de su fila de comisiones y sus ajustes { clave: monto }. */
function armarRol(fila, ajustes = {}, reglas = REGLAS, empresa = 'NOVONET') {
  const emp = ROL_EMPRESA[String(empresa || '').toUpperCase()] || ROL_EMPRESA.NOVONET;
  // Con asegurado, los $550 cubren las primeras 35 ventas: la comisión del rol es solo
  // lo que va encima (venta 36 en adelante + planes de comisión + PYME bono).
  const asegurado = fila.asegurado_aplicado ? reglas.asegurado : 0;
  const comision = r2(Math.max(0, Number(fila.valor_disponible || 0) - asegurado));
  const tarjetas = Number(ajustes.tc_recaudadas ?? 0) || 0;
  const auto = {
    asegurado,
    comision_total: comision,
    incentivos: Number(fila.bono_volumen || 0),
    retencion_asegurado: emp.retiene_asegurado ? r2(asegurado * ROL_REGLAS.retencion) : 0,
    retencion: r2(comision * ROL_REGLAS.retencion),
    plan_celular: emp.plan_celular,
    asegurado_pagado: asegurado,
    anticipo_40: r2(comision * ROL_REGLAS.anticipo),
  };
  const conceptos = ROL_CONCEPTOS.filter((c) => !c.soloSiHay || (ajustes[c.clave] !== undefined && ajustes[c.clave] !== null)).map((c) => {
    if (c.unidad === 'cantidad') {
      return { ...c, cantidad: tarjetas, tarifa: emp.tarifa_tc, valor: r2(tarjetas * emp.tarifa_tc), automatico: false, ajustado: tarjetas !== 0 };
    }
    const manual = ajustes[c.clave];
    const tieneManual = manual !== undefined && manual !== null;
    const valor = tieneManual ? Number(manual) : (c.auto ? auto[c.clave] : 0);
    return { ...c, valor: r2(valor), automatico: c.auto && !tieneManual, ajustado: tieneManual };
  });
  const total = (lado) => r2(conceptos.filter((c) => c.lado === lado).reduce((a, c) => a + c.valor, 0));
  const ingresos = total('ingreso'), descuentos = total('descuento');
  return {
    usuario: fila.usuario, nombre_asesor: fila.nombre_asesor, codigo_asesor: fila.codigo_asesor,
    ventas_activas: fila.activas_regularizadas, activas_totales: fila.activas_totales,
    tramo: fila.tramo, asegurado_aplicado: fila.asegurado_aplicado,
    conceptos, total_ingresos: ingresos, total_descuentos: descuentos, valor_a_pagar: r2(ingresos - descuentos),
  };
}

const tablaRolExiste = async () => {
  const { rows } = await pool.query(`SELECT to_regclass('public.rol_pagos_ajustes') IS NOT NULL AS ok`);
  return rows[0].ok;
};
const rangoDeMes = (mes) => {
  const [y, m] = mes.split('-').map(Number);
  const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Guayaquil' }));
  const fin = (hoy.getFullYear() === y && hoy.getMonth() + 1 === m) ? hoy.getDate() : new Date(y, m, 0).getDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(fin).padStart(2, '0')}` };
};

// GET /api/comisiones/rol?empresa=NOVONET&mes=2026-10
async function rolListar(req, res) {
  try {
    const mes = String(req.query.mes || '');
    if (!mesValido(mes)) return res.status(400).json({ success: false, error: 'Mes no valido (formato AAAA-MM).' });
    const r = rangoDeMes(mes);
    const data = await calcularComisiones({ empresa: req.query.empresa, activacionDesde: r.desde, activacionHasta: r.hasta });
    const tabla = await tablaRolExiste().catch(() => false);
    const ajustes = new Map();
    if (tabla) {
      const { rows } = await pool.query(
        `SELECT usuario, concepto, monto::float AS monto FROM public.rol_pagos_ajustes WHERE empresa = $1 AND mes = $2`,
        [data.empresa, mes]);
      for (const a of rows) {
        if (!ajustes.has(a.usuario)) ajustes.set(a.usuario, {});
        ajustes.get(a.usuario)[a.concepto] = a.monto;
      }
    }
    const roles = data.filas
      .filter((f) => f.usuario !== 'SIN ASIGNAR')
      .map((f) => armarRol(f, ajustes.get(f.usuario), data.reglas, data.empresa));
    const suma = (k) => r2(roles.reduce((a, x) => a + x[k], 0));
    return res.json({ success: true, data: {
      empresa: data.empresa, mes, tabla_ajustes: tabla, mes_catalogo: data.mes_catalogo,
      roles, totales: { total_ingresos: suma('total_ingresos'), total_descuentos: suma('total_descuentos'), valor_a_pagar: suma('valor_a_pagar') },
    } });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, error: error.message });
    console.error('[comisiones.rolListar]', error);
    return res.status(500).json({ success: false, error: 'No se pudo armar el rol de pagos.' });
  }
}

// PUT /api/comisiones/rol/ajuste { empresa, mes, usuario, concepto, monto }  (monto null = volver a automático)
async function rolAjuste(req, res) {
  try {
    const empresa = String(req.body?.empresa || '').trim().toUpperCase();
    const mes = String(req.body?.mes || '');
    const usuario = String(req.body?.usuario || '').trim();
    const concepto = String(req.body?.concepto || '');
    if (!['NOVONET', 'VELSA'].includes(empresa) || !mesValido(mes) || !usuario || !ROL_CLAVES.has(concepto)) {
      return res.status(400).json({ success: false, error: 'Datos del ajuste no validos.' });
    }
    const crudo = req.body?.monto;
    const monto = crudo === null || crudo === undefined || crudo === '' ? null : numero(crudo);
    if (crudo !== null && crudo !== undefined && crudo !== '' && monto === null) {
      return res.status(400).json({ success: false, error: 'El monto no es un número.' });
    }
    if (!(await tablaRolExiste().catch(() => false))) {
      return res.status(409).json({ success: false, error: 'Falta crear la tabla rol_pagos_ajustes (ejecutar ROL_PAGOS_AJUSTES.sql).' });
    }
    await pool.query(`
      INSERT INTO public.rol_pagos_ajustes (empresa, mes, usuario, concepto, monto, actualizado_por, actualizado_en)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (empresa, mes, usuario, concepto)
      DO UPDATE SET monto = EXCLUDED.monto, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = NOW()`,
      [empresa, mes, usuario, concepto, monto, req.user?.usuario || null]);
    return res.json({ success: true, data: { empresa, mes, usuario, concepto, monto } });
  } catch (error) {
    console.error('[comisiones.rolAjuste]', error);
    return res.status(500).json({ success: false, error: 'No se pudo guardar el ajuste.' });
  }
}


/** Detalle venta por venta de un asesor: cómo se paga cada una (solo REGULARIZADO suma al disponible). */
function detalleAsesor(vs, usuario, reglas = REGLAS) {
  const sinAsesor = usuario === 'SIN ASIGNAR';
  const reglasGrupo = sinAsesor ? { ...reglas, meta: Infinity, desdeTramo2: Infinity } : reglas;
  const conceptos = new Map();
  calcularValor(vs.filter((v) => v.reg === 'REGULARIZADO'), reglasGrupo, (v, concepto, valor) => conceptos.set(v, { concepto, valor }));
  const items = vs.map((v) => {
    const c = conceptos.get(v);
    const pagada = Boolean(c);
    return {
      id_bitrix: v.id_bitrix, login: v.login, cliente: v.cliente, plan: v.plan, servicios: v.servicios,
      tipo: v.tipo, velocidad: v.velocidad, categoria: v.categoria || (v.t1 == null ? null : 'TABLA'),
      fecha_activacion: v.fecha_activacion, fecha_ingreso_jot: v.fecha_orden || null, fecha_telcos: v.fecha_telcos,
      estado_regularizacion: v.estado_reg || 'SIN ESTADO',
      regularizada: v.reg === 'REGULARIZADO',
      login_duplicado: Boolean(v.login_duplicado),
      concepto: pagada ? c.concepto : (v.login_duplicado ? 'Login repetido: ya se paga en otra venta (no se paga)' : 'Por regularizar (no se paga todavía)'),
      revisar: v.revisar || null,
      valor_pagado: pagada ? r2(c.valor) : 0,
      valor_si_regulariza: pagada ? r2(c.valor) : (v.login_duplicado ? 0 : r2(v.t1 ?? 0)),
      tarifa_hasta_41: v.t1, tarifa_desde_42: v.t2,
    };
  }).sort((a, b) => Number(b.regularizada) - Number(a.regularizada)
    || String(a.fecha_ingreso_jot || a.fecha_activacion || '').localeCompare(String(b.fecha_ingreso_jot || b.fecha_activacion || '')));
  const totalCrudo = [...conceptos.values()].reduce((a, c) => a + Number(c.valor || 0), 0);
  return { items, total_pagado: r2(totalCrudo) };
}

// GET /api/comisiones/detalle?empresa=&usuario=&activacionDesde=&activacionHasta=
async function detalle(req, res) {
  try {
    const usuario = String(req.query.usuario || '').trim();
    if (!usuario) return res.status(400).json({ success: false, error: 'Falta el asesor.' });
    const { empresa, ventas, mes_catalogo, reglas } = await calcularComisiones({ ...req.query, __soloVentas: true });
    const vs = ventas.filter((v) => v.usuario === usuario);
    const d = detalleAsesor(vs, usuario, reglas);
    return res.json({ success: true, data: { empresa, usuario, mes_catalogo, ...d } });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, error: error.message });
    console.error('[comisiones.detalle]', error);
    return res.status(500).json({ success: false, error: 'No se pudo armar el detalle.' });
  }
}

module.exports = {
  listar, detalle, catalogoResumen, catalogoCargar, rolListar, rolAjuste,
  _test: { detalleAsesor, fechaIso, validarRangoOpcional, construirFiltrosFechas, contarServicios, normalizarFilaCatalogo, mesValido,
    categoriaDesdeTexto, calcularValor, calcularAsesores, REGLAS, armarRol, ROL_CONCEPTOS, ROL_EMPRESA, marcarLoginsRepetidos },
};
