/**
 * Números Bloqueados — líneas de WaBot que WhatsApp bloqueó (código 403). 2026-12-18
 *
 * Lee la tabla wa_bloqueos (ver services/waBloqueos.service.js).
 *
 * Alcance (misma regla que Mi Tablero WaBot):
 *   - ADMINISTRADOR: todas las empresas (o la que pida en ?empresa=)
 *   - Perfiles de mando WaBot: sus empresas visibles (o una de ellas)
 *   - Resto (asesores): solo sus propios bloqueos
 *
 * Filtros: ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&numero=0991...&empresa=NOVONET&asesor_id=12
 *
 * 2026-12-21: también los BLOQUEOS TEMPORALES (código 402, wa_bloqueos_temporales).
 * Comparten los filtros (mismas columnas, alias b). No suman en las tarjetas ni
 * en el gráfico por hora, que siguen siendo solo de bloqueos 403.
 */
const db = require('../config/db');
const { esMandoWabot, empresasVisiblesWabot, accesoTotalWabot } = require('../shared/waAccesoEmpresa');
const { asegurarTablaBloqueos } = require('../services/waBloqueos.service');

const ZONA = 'America/Guayaquil';
const RANGO_MAX_DIAS = 366;

const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const normalizar = (v) => String(v || '').trim().toUpperCase();
const soloDigitos = (v) => String(v || '').replace(/\D/g, '');

function alcance(req) {
  const perfil = normalizar(req.user?.perfil);
  const pedida = normalizar(req.query.empresa);
  if (perfil === 'ADMINISTRADOR' || accesoTotalWabot(req.user)) {
    return pedida ? { tipo: 'empresas', empresas: [pedida], visibles: null } : { tipo: 'todos', visibles: null };
  }
  if (esMandoWabot(req.user)) {
    const visibles = empresasVisiblesWabot(req.user);
    if (visibles.length) {
      const empresas = visibles.includes(pedida) ? [pedida] : visibles;
      return { tipo: 'empresas', empresas, visibles };
    }
  }
  return { tipo: 'propio' };
}

// Valida fechas y arma el WHERE común (alias b = wa_bloqueos).
// conAsesor=false en el detalle: ahí el asesor viene en la ruta (/asesor/:id).
function armarFiltros(req, scope, conAsesor = true) {
  const { desde, hasta } = req.query;
  if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) {
    return { error: 'Rango de fechas inválido' };
  }
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000;
  if (dias > RANGO_MAX_DIAS - 1) return { error: `El rango máximo es de ${RANGO_MAX_DIAS} días` };

  const params = [desde, hasta];
  let where = `
    b.bloqueado_en >= ($1::date)::timestamp AT TIME ZONE '${ZONA}'
    AND b.bloqueado_en <  ($2::date + 1)::timestamp AT TIME ZONE '${ZONA}'`;

  if (scope.tipo === 'empresas') {
    params.push(scope.empresas);
    where += ` AND b.empresa = ANY($${params.length}::text[])`;
  } else if (scope.tipo === 'propio') {
    params.push(req.user.id);
    where += ` AND b.asesor_id = $${params.length}`;
  }

  const numero = soloDigitos(req.query.numero);
  if (numero) {
    params.push(`%${numero}%`);
    where += ` AND b.numero LIKE $${params.length}`;
  }

  // Filtro por asesor. Se suma a la regla de alcance (no la reemplaza), así
  // que pedir un asesor de otra empresa simplemente no devuelve nada.
  const asesorId = Number.parseInt(req.query.asesor_id, 10);
  // Un asesor (alcance propio) solo ve lo suyo: para él este filtro no aplica.
  if (conAsesor && scope.tipo !== 'propio' && Number.isInteger(asesorId) && asesorId > 0) {
    params.push(asesorId);
    where += ` AND b.asesor_id = $${params.length}`;
  }
  return { params, where };
}

async function empresasDisponibles(scope) {
  if (scope.tipo === 'propio') return [];
  if (scope.visibles) return scope.visibles;
  const { rows } = await db.query(`
    SELECT empresa FROM public.wa_bloqueos WHERE empresa IS NOT NULL
    UNION
    SELECT empresa FROM public.wa_bloqueos_temporales WHERE empresa IS NOT NULL
    ORDER BY 1
  `);
  return rows.map((r) => r.empresa);
}

// Asesores para el selector: los que tienen algún bloqueo dentro del alcance
// del usuario (sin filtrar por fecha, para que la lista no cambie al moverse
// de período). Los asesores (alcance propio) no usan este filtro.
async function asesoresDisponibles(scope) {
  if (scope.tipo === 'propio') return [];
  const params = [];
  let where = 'b.asesor_id IS NOT NULL';
  if (scope.tipo === 'empresas') {
    params.push(scope.empresas);
    where += ` AND b.empresa = ANY($1::text[])`;
  }
  const { rows } = await db.query(`
    SELECT b.asesor_id AS id, ${NOMBRE_ASESOR} AS nombre, MAX(b.empresa) AS empresa
    FROM (SELECT asesor_id, empresa FROM public.wa_bloqueos
          UNION ALL
          SELECT asesor_id, empresa FROM public.wa_bloqueos_temporales) b
    LEFT JOIN public.usuarios u ON u.id = b.asesor_id
    WHERE ${where}
    GROUP BY b.asesor_id, u.nombres, u.apellidos, u.usuario
    ORDER BY nombre`, params);
  return rows;
}

const NOMBRE_ASESOR = `COALESCE(NULLIF(BTRIM(COALESCE(u.nombres, '') || ' ' || COALESCE(u.apellidos, '')), ''), u.usuario)`;

// GET /api/wa/bloqueos — tarjetas, bloqueos por hora y tabla por asesor
async function resumen(req, res) {
  const scope = alcance(req);
  const f = armarFiltros(req, scope);
  if (f.error) return res.status(400).json({ success: false, error: f.error });

  try {
    await asegurarTablaBloqueos();
    const { params, where } = f;

    const [totales, porHora, porAsesor, empresas, asesores, temporales] = await Promise.all([
      db.query(`
        SELECT COUNT(*)::int                  AS bloqueos,
               COUNT(DISTINCT b.numero)::int  AS numeros,
               COUNT(DISTINCT b.asesor_id)::int AS asesores
        FROM public.wa_bloqueos b WHERE ${where}`, params),
      db.query(`
        SELECT EXTRACT(HOUR FROM b.bloqueado_en AT TIME ZONE '${ZONA}')::int AS hora,
               COUNT(*)::int AS bloqueos
        FROM public.wa_bloqueos b WHERE ${where}
        GROUP BY 1`, params),
      // Asesores con bloqueos 403 y/o temporales (402): así quien solo tuvo
      // bloqueos temporales también aparece y se puede abrir su historial.
      db.query(`
        WITH base AS (
          SELECT b.asesor_id, b.empresa, b.numero, b.bloqueado_en, 'B' AS tipo
            FROM public.wa_bloqueos b WHERE ${where}
          UNION ALL
          SELECT b.asesor_id, b.empresa, b.numero, b.bloqueado_en, 'T' AS tipo
            FROM public.wa_bloqueos_temporales b WHERE ${where}
        )
        SELECT x.asesor_id,
               ${NOMBRE_ASESOR} AS asesor,
               MAX(x.empresa) AS empresa,
               COUNT(DISTINCT x.numero) FILTER (WHERE x.tipo = 'B')::int AS numeros,
               COUNT(*) FILTER (WHERE x.tipo = 'B')::int AS bloqueos,
               COUNT(*) FILTER (WHERE x.tipo = 'T')::int AS temporales,
               MAX(x.bloqueado_en) FILTER (WHERE x.tipo = 'B') AS ultimo_en,
               (ARRAY_AGG(x.numero ORDER BY x.bloqueado_en DESC) FILTER (WHERE x.tipo = 'B'))[1] AS ultimo_numero,
               MAX(x.bloqueado_en) AS ultimo_evento
        FROM base x
        LEFT JOIN public.usuarios u ON u.id = x.asesor_id
        GROUP BY x.asesor_id, u.nombres, u.apellidos, u.usuario
        ORDER BY numeros DESC, temporales DESC, ultimo_evento DESC`, params),
      empresasDisponibles(scope),
      asesoresDisponibles(scope),
      // Tarjeta "Bloqueos temporales": números distintos, total y cuántos siguen vigentes.
      db.query(`
        SELECT COUNT(*)::int                                               AS n,
               COUNT(DISTINCT b.numero)::int                               AS numeros,
               COUNT(*) FILTER (WHERE b.hasta IS NOT NULL AND b.hasta > NOW())::int AS activos
        FROM public.wa_bloqueos_temporales b WHERE ${where}`, params),
    ]);

    const horas = Array.from({ length: 24 }, () => 0);
    for (const r of porHora.rows) horas[r.hora] = r.bloqueos;

    return res.json({
      success: true,
      data: {
        rango: { desde: req.query.desde, hasta: req.query.hasta },
        alcance: scope.tipo,
        empresas,
        asesores,
        totales: {
          ...totales.rows[0],
          temporales: temporales.rows[0]?.n || 0,
          temporales_numeros: temporales.rows[0]?.numeros || 0,
          temporales_activos: temporales.rows[0]?.activos || 0,
        },
        horas,
        filas: porAsesor.rows.map((r) => ({ ...r, asesor: r.asesor || 'Sin asesor asignado' })),
      },
    });
  } catch (error) {
    console.error('[wa-bloqueos]', error);
    return res.status(500).json({ success: false, error: 'No se pudo cargar el reporte de números bloqueados' });
  }
}

// GET /api/wa/bloqueos/asesor/:id — todos los bloqueos de un asesor (id 0 = sin asesor)
async function detalleAsesor(req, res) {
  const scope = alcance(req);
  const f = armarFiltros(req, scope, false);
  if (f.error) return res.status(400).json({ success: false, error: f.error });

  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 0) return res.status(400).json({ success: false, error: 'Asesor inválido' });

  try {
    await asegurarTablaBloqueos();
    const { params } = f;
    let { where } = f;
    if (id === 0) {
      where += ' AND b.asesor_id IS NULL';
    } else {
      params.push(id);
      where += ` AND b.asesor_id = $${params.length}`;
    }

    const [bloqueos, temporales] = await Promise.all([
      db.query(`
        SELECT b.id, b.numero, b.bloqueado_en, b.origen, b.empresa,
               l.name AS linea
        FROM public.wa_bloqueos b
        LEFT JOIN public.lines l ON l.id = b.line_id
        WHERE ${where}
        ORDER BY b.bloqueado_en DESC
        LIMIT 1000`, params),
      // Bloqueos temporales (402): duración = hasta − inicio; "activo" si aún no vence.
      db.query(`
        SELECT b.id, b.numero, b.bloqueado_en, b.hasta, b.avisos, b.motivo_codigo,
               l.name AS linea,
               (b.hasta IS NOT NULL AND b.hasta > NOW()) AS activo,
               CASE WHEN b.hasta IS NOT NULL
                    THEN GREATEST(0, EXTRACT(EPOCH FROM (b.hasta - b.bloqueado_en)))::int END AS duracion_seg
        FROM public.wa_bloqueos_temporales b
        LEFT JOIN public.lines l ON l.id = b.line_id
        WHERE ${where}
        ORDER BY b.bloqueado_en DESC
        LIMIT 1000`, params),
    ]);

    return res.json({ success: true, data: bloqueos.rows, temporales: temporales.rows });
  } catch (error) {
    console.error('[wa-bloqueos/detalle]', error);
    return res.status(500).json({ success: false, error: 'No se pudo cargar el detalle del asesor' });
  }
}

module.exports = { resumen, detalleAsesor };
