/**
 * Mi Tablero WaBot — uso del chat de WhatsApp por asesor y por hora.
 *
 * Cuenta SOLO los mensajes escritos desde el chat del Inbox de WaBot y a
 * cuántos números distintos fueron, agrupados en las 24 franjas horarias de
 * Ecuador. El Inbox marca cada envío con metadata.source = 'wabot_inbox'
 * (wa_conversations.controller.js), así que quedan fuera los mensajes
 * escritos desde el celular / WhatsApp Web, campañas, chatbots, programados
 * y notas internas. El asesor es el dueño de la línea (lines.created_by).
 * Nota: los mensajes anteriores a que existiera esa marca no se cuentan.
 *
 * Alcance:
 *   - ADMINISTRADOR: todas las empresas (o la que pida en ?empresa=)
 *   - Perfiles de mando WaBot: las empresas que tienen visibles (o una de
 *     ellas con ?empresa=)
 *   - Resto (asesores): solo sus propias líneas
 */
const db = require('../config/db');
const { esMandoWabot, empresasVisiblesWabot, accesoTotalWabot } = require('../shared/waAccesoEmpresa');

const ZONA = 'America/Guayaquil';
const RANGO_MAX_DIAS = 93;

const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const normalizar = (v) => String(v || '').trim().toUpperCase();

// Devuelve { tipo: 'todos' | 'empresas' | 'propio', empresas?, visibles? }
// visibles = empresas que el usuario puede elegir en el filtro (null = todas).
function alcance(req) {
  const perfil = normalizar(req.user?.perfil);
  const pedida = normalizar(req.query.empresa);
  if (perfil === 'ADMINISTRADOR' || accesoTotalWabot(req.user)) {
    return pedida ? { tipo: 'empresas', empresas: [pedida], visibles: null } : { tipo: 'todos', visibles: null };
  }
  if (esMandoWabot(req.user)) {
    const visibles = empresasVisiblesWabot(req.user);
    if (visibles.length) {
      // Solo puede acotar a una de SUS empresas; cualquier otra se ignora.
      const empresas = visibles.includes(pedida) ? [pedida] : visibles;
      return { tipo: 'empresas', empresas, visibles };
    }
  }
  return { tipo: 'propio' };
}

// Empresas para el selector del filtro
async function empresasDisponibles(scope) {
  if (scope.tipo === 'propio') return [];
  if (scope.visibles) return scope.visibles;
  const { rows } = await db.query(`
    SELECT DISTINCT UPPER(BTRIM(u.empresa)) AS empresa
    FROM public.lines l
    JOIN public.usuarios u ON u.id = l.created_by
    WHERE NULLIF(BTRIM(u.empresa), '') IS NOT NULL
    ORDER BY 1
  `);
  return rows.map((r) => r.empresa);
}

// Arma el WHERE de alcance sobre usuarios (u) / líneas (l) a partir de $inicio
function filtroAlcance(scope, req, params) {
  if (scope.tipo === 'todos') return '';
  if (scope.tipo === 'empresas') {
    params.push(scope.empresas);
    return `AND UPPER(BTRIM(COALESCE(u.empresa, ''))) = ANY($${params.length}::text[])`;
  }
  params.push(req.user.id);
  return `AND l.created_by = $${params.length}`;
}

async function tablero(req, res) {
  const { desde, hasta } = req.query;
  if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) {
    return res.status(400).json({ success: false, error: 'Rango de fechas inválido' });
  }
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000;
  if (dias > RANGO_MAX_DIAS - 1) {
    return res.status(400).json({ success: false, error: `El rango máximo es de ${RANGO_MAX_DIAS} días` });
  }

  const scope = alcance(req);
  const asesorId = Number.parseInt(req.query.asesor_id, 10);

  try {
    // ── Asesores disponibles para el selector (dueños de líneas en el alcance)
    const pAsesores = [];
    const wAsesores = filtroAlcance(scope, req, pAsesores);
    const asesores = await db.query(`
      SELECT DISTINCT u.id,
             COALESCE(NULLIF(BTRIM(u.nombres || ' ' || u.apellidos), ''), u.usuario) AS nombre,
             UPPER(BTRIM(COALESCE(u.empresa, ''))) AS empresa
      FROM public.lines l
      JOIN public.usuarios u ON u.id = l.created_by
      WHERE TRUE ${wAsesores}
      ORDER BY nombre
    `, pAsesores);

    // ── Mensajes salientes del chat, por asesor y hora
    const params = [desde, hasta];
    let where = filtroAlcance(scope, req, params);
    if (Number.isInteger(asesorId) && asesorId > 0) {
      params.push(asesorId);
      where += ` AND l.created_by = $${params.length}`;
    }

    const base = `
      SELECT l.created_by AS asesor_id,
             EXTRACT(HOUR FROM m.timestamp AT TIME ZONE '${ZONA}')::int AS hora,
             m.wa_number
      FROM public.messages m
      JOIN public.lines l    ON l.id = m.line_id
      JOIN public.usuarios u ON u.id = l.created_by
      WHERE m.direction = 'out'
        AND m.metadata->>'source' = 'wabot_inbox'
        AND m.timestamp >= ($1::date)::timestamp AT TIME ZONE '${ZONA}'
        AND m.timestamp <  ($2::date + 1)::timestamp AT TIME ZONE '${ZONA}'
        ${where}
    `;

    const [porHora, porAsesor, porColumna, general, empresas] = await Promise.all([
      db.query(`SELECT asesor_id, hora, COUNT(*)::int AS mensajes,
                       COUNT(DISTINCT wa_number)::int AS numeros
                FROM (${base}) b GROUP BY 1, 2`, params),
      db.query(`SELECT asesor_id, COUNT(*)::int AS mensajes,
                       COUNT(DISTINCT wa_number)::int AS numeros
                FROM (${base}) b GROUP BY 1`, params),
      db.query(`SELECT hora, COUNT(*)::int AS mensajes,
                       COUNT(DISTINCT wa_number)::int AS numeros
                FROM (${base}) b GROUP BY 1`, params),
      db.query(`SELECT COUNT(*)::int AS mensajes,
                       COUNT(DISTINCT wa_number)::int AS numeros,
                       COUNT(DISTINCT asesor_id)::int AS asesores_activos
                FROM (${base}) b`, params),
      empresasDisponibles(scope),
    ]);

    // Armado de filas: un asesor por fila con sus 24 franjas
    const nombres = new Map(asesores.rows.map((a) => [a.id, a]));
    const filas = new Map();
    const vacio = () => Array.from({ length: 24 }, () => ({ mensajes: 0, numeros: 0 }));
    for (const r of porAsesor.rows) {
      const a = nombres.get(r.asesor_id) || {};
      filas.set(r.asesor_id, {
        asesor_id: r.asesor_id,
        asesor: a.nombre || `Usuario ${r.asesor_id}`,
        empresa: a.empresa || '',
        horas: vacio(),
        total: { mensajes: r.mensajes, numeros: r.numeros },
      });
    }
    for (const r of porHora.rows) {
      const f = filas.get(r.asesor_id);
      if (f) f.horas[r.hora] = { mensajes: r.mensajes, numeros: r.numeros };
    }
    const totalesHora = vacio();
    for (const r of porColumna.rows) totalesHora[r.hora] = { mensajes: r.mensajes, numeros: r.numeros };

    return res.json({
      success: true,
      data: {
        rango: { desde, hasta },
        alcance: scope.tipo,
        empresa: scope.tipo === 'empresas' && scope.empresas.length === 1 ? scope.empresas[0] : '',
        empresas,
        asesores: asesores.rows,
        filas: [...filas.values()].sort((a, b) => b.total.mensajes - a.total.mensajes),
        totales_hora: totalesHora,
        totales: general.rows[0],
      },
    });
  } catch (error) {
    console.error('[wa-tablero]', error);
    return res.status(500).json({ success: false, error: 'No se pudo generar el tablero de WaBot' });
  }
}

module.exports = { tablero };
