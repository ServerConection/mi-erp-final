// ─────────────────────────────────────────────────────────────────────────────
// REDES AGENCIA — vista "Resumen" estilo WinTracker, una agencia a la vez.
// ─────────────────────────────────────────────────────────────────────────────
// GET  /api/redes/agencia-wintracker?agencia=ARTS&fechaDesde=YYYY-MM-DD&fechaHasta=YYYY-MM-DD
// POST /api/redes/agencia-wintracker/objetivos
//
// Solo usa datos que ya existen en el ERP:
//   · Leads / etapas  → bitrix_webhook_leads (+ contactabilidad_leads para
//                       completar NOVONET, mismo criterio que redesWebhook).
//   · Inversión       → novonet_inversion_redes (ARTS, VIDIKA) /
//                       velsa_inversion_redes (VELSA). La sincroniza
//                       wintracker.service como total diario por agencia, por
//                       eso la inversión casi nunca trae plataforma.
//   · Datos ERP       → envios_ventas (provincia, forma de pago, estatus Telcos),
//                       cruzado por id_bitrix con los leads del período.
//   · Objetivos       → redes_agencia_objetivos (se crea sola, como
//                       velsa_redes_metas). Se leen para el mes de fechaHasta.
//
// El backend devuelve datos crudos por día y plataforma; los cálculos
// (proyección, semanas, eficiencia) los hace el front para no duplicar reglas.
// ─────────────────────────────────────────────────────────────────────────────
const pool = require('../config/db');
const { esLeadTotalExpr, esGestionableExpr } = require('../shared/etapas');
const { fechaWebhookExpr, etapaWebhookExpr } = require('../shared/webhookRedes');
const { normalizarOrigenSql, agenciaSql, canalOrigenSql } = require('../shared/origenesRedes');
const { resolverCanalInversion, resolverCanalRespaldo, normalizarFechaInversion } = require('../shared/inversionRedes');
const { asegurarInversionReciente } = require('../services/inversionFreshness.service');

const AGENCIAS = {
  ARTS:   { empresa: 'novonet', distribuidor: 'NOVONET', tablaInversion: 'novonet_inversion_redes', columnaOrigen: 'origen' },
  VIDIKA: { empresa: 'novonet', distribuidor: 'NOVONET', tablaInversion: 'novonet_inversion_redes', columnaOrigen: 'origen' },
  VELSA:  { empresa: 'velsa',   distribuidor: 'VELSA',   tablaInversion: 'velsa_inversion_redes',   columnaOrigen: 'canal_publicidad' },
};
const PLATAFORMAS = ['GOOGLE', 'META', 'TIKTOK'];
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

const FECHA = fechaWebhookExpr('w');
const ETAPA = etapaWebhookExpr('w');
const ORIGEN = normalizarOrigenSql('w.source');
const ORIGEN_CATALOGO = normalizarOrigenSql('lc.origen');
const ORIGEN_LEAD = normalizarOrigenSql("COALESCE(l.origen_nombre,l.origen_id,'')");

const NOMBRE_WEBHOOK = "COALESCE(NULLIF(BTRIM(w.raw_query->>'name'),''),NULLIF(BTRIM(w.raw_query->>'title'),''))";

// Plataforma deducida del texto de origen/UTM del lead. Lo que no coincide
// queda como OTROS ("sin plataforma identificada").
const plataformaSql = (texto) => `CASE
    WHEN ${texto} ~* 'TIK ?TOK' THEN 'TIKTOK'
    WHEN ${texto} ~* 'GOOGLE|ADWORDS|GCLID|YOUTUBE' THEN 'GOOGLE'
    WHEN ${texto} ~* 'FACEBOOK|META|INSTAGRAM|MESSENGER|(^|[^A-Z])(FB|IG)([^A-Z]|$)' THEN 'META'
    ELSE 'OTROS' END`;

// Misma lógica de agencia que redesWebhook.controller (catálogo origen → agencia).
const baseNovonet = `
  SELECT w.bitrix_id::text AS bitrix_id, ${FECHA} AS fecha, ${ETAPA} AS etapa, TRUE AS cuenta_lead,
         COALESCE(NULLIF(${agenciaSql('m.agencia')},''),NULLIF(BTRIM(w.source),''),'SIN ORIGEN') AS agencia,
         UPPER(CONCAT_WS(' ', w.source, w.utm_source, w.utm_campaign, ${canalOrigenSql('w.source')})) AS txt,
         w.created_at AS creado, ${NOMBRE_WEBHOOK} AS nombre, NULLIF(BTRIM(w.phone),'') AS telefono,
         NULLIF(BTRIM(w.source),'') AS origen, NULLIF(BTRIM(w.utm_campaign),'') AS utm_campaign,
         NULLIF(BTRIM(w.utm_term),'') AS utm_term, NULLIF(BTRIM(w.utm_content),'') AS utm_content
  FROM bitrix_webhook_leads w
  LEFT JOIN LATERAL (
    SELECT lc.agencia FROM novonet_lineas_canal lc WHERE ${ORIGEN_CATALOGO}=${ORIGEN}
    ORDER BY (BTRIM(lc.origen)=BTRIM(w.source)) DESC, lc.actualizado_en DESC NULLS LAST LIMIT 1
  ) m ON TRUE
  WHERE w.empresa='novonet'
    AND COALESCE(NULLIF(w.categoria_id,''),'19')='19'
    AND ${FECHA} BETWEEN $1::date AND $2::date
  UNION ALL
  SELECT l.id_bitrix::text, l.fecha_creacion::date, UPPER(BTRIM(COALESCE(l.etapa_nombre,l.etapa_id,''))), TRUE,
         COALESCE(NULLIF(${agenciaSql('ml.agencia')},''),NULLIF(BTRIM(COALESCE(l.origen_nombre,l.origen_id)),''),'SIN ORIGEN'),
         UPPER(CONCAT_WS(' ', COALESCE(l.origen_nombre,l.origen_id), ${canalOrigenSql("COALESCE(l.origen_nombre,l.origen_id,'')")})),
         l.fecha_creacion, NULLIF(BTRIM(l.nombre_cliente),''), NULL::text,
         NULLIF(BTRIM(COALESCE(l.origen_nombre,l.origen_id)),''), NULL::text, NULL::text, NULL::text
  FROM contactabilidad_leads l
  LEFT JOIN LATERAL (
    SELECT lc.agencia FROM novonet_lineas_canal lc WHERE ${ORIGEN_CATALOGO}=${ORIGEN_LEAD}
    ORDER BY (BTRIM(lc.origen)=BTRIM(COALESCE(l.origen_nombre,l.origen_id,''))) DESC, lc.actualizado_en DESC NULLS LAST LIMIT 1
  ) ml ON TRUE
  WHERE l.empresa='NOVONET'
    AND l.fecha_creacion::date BETWEEN $1::date AND $2::date
    AND NOT EXISTS (SELECT 1 FROM bitrix_webhook_leads w2 WHERE w2.empresa='novonet' AND BTRIM(w2.bitrix_id)=BTRIM(l.id_bitrix))`;

// Misma lógica que redesVelsaWebhook.controller (velsa_lineas_canal, por defecto VELSA).
const baseVelsa = `
  SELECT w.bitrix_id::text AS bitrix_id, ${FECHA} AS fecha, ${ETAPA} AS etapa, ${esLeadTotalExpr(ETAPA)} AS cuenta_lead,
         COALESCE((SELECT NULLIF(UPPER(BTRIM(m.agencia)),'') FROM velsa_lineas_canal m
                   WHERE UPPER(BTRIM(m.origen))=UPPER(BTRIM(w.source)) LIMIT 1),'VELSA') AS agencia,
         UPPER(CONCAT_WS(' ', w.source, w.utm_source, w.utm_campaign)) AS txt,
         w.created_at AS creado, ${NOMBRE_WEBHOOK} AS nombre, NULLIF(BTRIM(w.phone),'') AS telefono,
         NULLIF(BTRIM(w.source),'') AS origen, NULLIF(BTRIM(w.utm_campaign),'') AS utm_campaign,
         NULLIF(BTRIM(w.utm_term),'') AS utm_term, NULLIF(BTRIM(w.utm_content),'') AS utm_content
  FROM bitrix_webhook_leads w
  WHERE w.empresa='velsa' AND ${FECHA} BETWEEN $1::date AND $2::date`;

const baseCte = (empresa) => `WITH base AS (${empresa === 'velsa' ? baseVelsa : baseNovonet}),
  leads AS (SELECT b.*, ${plataformaSql('b.txt')} AS plataforma FROM base b WHERE b.agencia = $3)`;

const hoyEc = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
const sumarDias = (iso, dias) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const inicioMesAnterior = (iso) => { const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); };
const lunesDe = (iso) => { const d = new Date(`${iso}T12:00:00Z`); const dow = (d.getUTCDay() + 6) % 7; return sumarDias(iso, -dow); };
const plataformaInversion = (origen) => {
  const t = String(origen || '').toUpperCase();
  if (/TIK ?TOK/.test(t)) return 'TIKTOK';
  if (/GOOGLE|ADWORDS|YOUTUBE/.test(t)) return 'GOOGLE';
  if (/FACEBOOK|META|INSTAGRAM/.test(t)) return 'META';
  return null;
};

async function asegurarObjetivos() {
  await pool.query(`CREATE TABLE IF NOT EXISTS redes_agencia_objetivos (
    mes date NOT NULL,
    agencia text NOT NULL,
    plataforma text NOT NULL,
    presupuesto numeric(14,2) NOT NULL DEFAULT 0,
    leads integer NOT NULL DEFAULT 0,
    ventas integer NOT NULL DEFAULT 0,
    cpl_max numeric(10,2),
    efic_neg_obj numeric(6,2),
    pct_neg_obj numeric(6,2),
    atc_max numeric(6,2),
    fuera_cob_max numeric(6,2),
    innegociable_max numeric(6,2),
    tasa_activacion_obj numeric(6,2),
    actualizado_por text,
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mes, agencia, plataforma),
    CHECK (presupuesto >= 0 AND leads >= 0 AND ventas >= 0)
  )`);
}

const CAMPOS_CALIDAD = ['efic_neg_obj', 'pct_neg_obj', 'atc_max', 'fuera_cob_max', 'innegociable_max', 'tasa_activacion_obj'];

async function leerObjetivos(mes, agencia) {
  await asegurarObjetivos();
  const r = await pool.query('SELECT * FROM redes_agencia_objetivos WHERE mes=$1::date AND agencia=$2', [mes, agencia]);
  const plataformas = {};
  let calidad = Object.fromEntries(CAMPOS_CALIDAD.map((c) => [c, null]));
  for (const row of r.rows) {
    if (row.plataforma === 'TOTAL') {
      calidad = Object.fromEntries(CAMPOS_CALIDAD.map((c) => [c, row[c] == null ? null : Number(row[c])]));
    } else {
      plataformas[row.plataforma] = {
        presupuesto: Number(row.presupuesto || 0), leads: Number(row.leads || 0),
        ventas: Number(row.ventas || 0), cpl_max: row.cpl_max == null ? null : Number(row.cpl_max),
      };
    }
  }
  return { mes, plataformas, calidad };
}

async function getAgenciaWintracker(req, res) {
  try {
    const agencia = String(req.query.agencia || '').trim().toUpperCase();
    const cfg = AGENCIAS[agencia];
    if (!cfg) return res.status(400).json({ success: false, message: 'Agencia no válida' });
    const hoy = hoyEc();
    const desde = req.query.fechaDesde || `${hoy.slice(0, 7)}-01`;
    const hasta = req.query.fechaHasta || hoy;
    if (!RE_FECHA.test(desde) || !RE_FECHA.test(hasta) || desde > hasta) {
      return res.status(400).json({ success: false, message: 'Rango de fechas inválido' });
    }

    await asegurarInversionReciente();

    // Se trae desde el inicio del mes anterior (comparativa "vs mes ant.") o
    // desde 4 semanas atrás (evolución semanal), lo que sea más antiguo.
    const minimo = [desde, inicioMesAnterior(hasta), sumarDias(lunesDe(hasta), -21), sumarDias(hasta, -29)].sort()[0];
    const cte = baseCte(cfg.empresa);

    // Evolución mensual: los 6 meses que terminan en el mes de "hasta".
    const inicioSeisMeses = (() => { const d = new Date(`${hasta.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 5); return d.toISOString().slice(0, 10); })();

    const [diario, inversion, erp, objetivos, mensual, inversionMensual] = await Promise.all([
      pool.query(`${cte}
        SELECT to_char(fecha,'YYYY-MM-DD') AS fecha, plataforma,
          COUNT(*) FILTER (WHERE cuenta_lead)::int AS leads,
          COUNT(*) FILTER (WHERE ${esGestionableExpr('etapa')})::int AS negociables,
          COUNT(*) FILTER (WHERE etapa ~* 'ATC|SOPORTE')::int AS atc,
          COUNT(*) FILTER (WHERE etapa ~* 'FUERA DE COBERTURA')::int AS fuera_cobertura,
          COUNT(*) FILTER (WHERE etapa ~* 'INNEGOCIABLE')::int AS innegociable,
          COUNT(*) FILTER (WHERE etapa ~* 'VENTA SUBIDA')::int AS ventas
        FROM leads GROUP BY 1,2 ORDER BY 1,2`, [minimo, hasta, agencia]),
      pool.query(`SELECT fecha, ${cfg.columnaOrigen} AS origen, monto_usd
        FROM ${cfg.tablaInversion} WHERE fecha BETWEEN $1::date AND $2::date`, [minimo, hasta]),
      pool.query(`${cte},
        periodo AS (SELECT DISTINCT bitrix_id FROM leads WHERE fecha BETWEEN $4::date AND $5::date AND cuenta_lead)
        SELECT (SELECT COUNT(*) FROM periodo)::int AS total_leads, x.*
        FROM (
          SELECT DISTINCT ON (p.bitrix_id) p.bitrix_id,
            NULLIF(UPPER(BTRIM(e.provincia)),'') AS provincia,
            NULLIF(BTRIM(e.forma_pago),'') AS forma_pago,
            NULLIF(BTRIM(e.netlife_estatus_real),'') AS estatus
          FROM periodo p
          JOIN public.envios_ventas e
            ON BTRIM(e.id_bitrix::text) = BTRIM(p.bitrix_id)
           AND UPPER(BTRIM(COALESCE(e.distribuidor_autorizado,''))) = $6
           AND e.estatus_envio IS DISTINCT FROM 'BORRADOR'
          ORDER BY p.bitrix_id, e.id DESC
        ) x
        RIGHT JOIN (SELECT 1) uno ON TRUE`, [minimo, hasta, agencia, desde, hasta, cfg.distribuidor]),
      leerObjetivos(`${hasta.slice(0, 7)}-01`, agencia),
      pool.query(`${cte}
        SELECT to_char(date_trunc('month', fecha),'YYYY-MM') AS mes,
          COUNT(*) FILTER (WHERE cuenta_lead)::int AS leads,
          COUNT(*) FILTER (WHERE ${esGestionableExpr('etapa')})::int AS negociables,
          COUNT(*) FILTER (WHERE etapa ~* 'VENTA SUBIDA')::int AS ventas
        FROM leads GROUP BY 1 ORDER BY 1`, [inicioSeisMeses, hasta, agencia]),
      pool.query(`SELECT fecha, ${cfg.columnaOrigen} AS origen, monto_usd
        FROM ${cfg.tablaInversion} WHERE fecha BETWEEN $1::date AND $2::date`, [inicioSeisMeses, hasta]),
    ]);

    // Inversión: solo filas de esta agencia. Las sintéticas de WinTracker
    // (__WINTRACKER_ARTS__ ...) no traen plataforma → plataforma null.
    const inversionRows = [];
    for (const row of inversion.rows) {
      const canal = resolverCanalRespaldo(resolverCanalInversion(row.origen));
      if (canal !== agencia && !canal.startsWith(`${agencia} `)) continue;
      inversionRows.push({ fecha: normalizarFechaInversion(row.fecha), plataforma: plataformaInversion(row.origen), monto: Number(row.monto_usd || 0) });
    }

    const invMes = {};
    for (const row of inversionMensual.rows) {
      const canal = resolverCanalRespaldo(resolverCanalInversion(row.origen));
      if (canal !== agencia && !canal.startsWith(`${agencia} `)) continue;
      const mes = normalizarFechaInversion(row.fecha).slice(0, 7);
      invMes[mes] = (invMes[mes] || 0) + Number(row.monto_usd || 0);
    }
    const porMes = Object.fromEntries(mensual.rows.map((r) => [r.mes, r]));
    const meses = [...new Set([...Object.keys(porMes), ...Object.keys(invMes)])].sort().map((mes) => ({
      mes, leads: 0, negociables: 0, ventas: 0, ...(porMes[mes] || {}), inversion: Number((invMes[mes] || 0).toFixed(2)),
    }));

    // Datos ERP agregados.
    const filasErp = erp.rows.filter((r) => r.bitrix_id);
    const contar = (campo, vacio) => Object.entries(filasErp.reduce((acc, r) => {
      const k = r[campo] || vacio; acc[k] = (acc[k] || 0) + 1; return acc;
    }, {})).map(([nombre, n]) => ({ nombre, n })).sort((a, b) => b.n - a.n);
    const esActivo = (r) => /^ACTIVO$/i.test(String(r.estatus || '').trim());
    const provincias = Object.values(filasErp.reduce((acc, r) => {
      const k = r.provincia || 'SIN PROVINCIA';
      acc[k] ||= { provincia: k, leads: 0, activos: 0 };
      acc[k].leads += 1; if (esActivo(r)) acc[k].activos += 1;
      return acc;
    }, {})).sort((a, b) => b.leads - a.leads);

    res.json({
      success: true,
      agencia, desde, hasta, hoy, minimo,
      diario: diario.rows,
      inversion: inversionRows,
      erp: {
        total_leads: Number(erp.rows[0]?.total_leads || 0),
        con_dato: filasErp.length,
        activas: filasErp.filter(esActivo).length,
        provincias,
        forma_pago: contar('forma_pago', 'SIN DATO'),
        estatus: contar('estatus', 'SIN ESTATUS'),
      },
      objetivos,
      mensual: meses,
    });
  } catch (e) {
    console.error('Error Redes Agencia WinTracker:', e);
    res.status(500).json({ success: false, message: 'Error al obtener el resumen de la agencia',
      error: process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : e.message });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/redes/agencia-wintracker/detalle — un registro por lead del período.
// Alimenta Campañas, Calidad, Insights Google Ads e Insights Meta: el front
// agrupa y filtra (plataforma / campaña) sin volver a consultar.
// Tiempos de respuesta y de cierre salen de contactabilidad_leads (sync de
// Bitrix): primera respuesta del asesor y fecha de ingreso a VENTA SUBIDA.
// ─────────────────────────────────────────────────────────────────────────────
const MAX_LEADS_DETALLE = 30000;

async function getAgenciaWintrackerDetalle(req, res) {
  try {
    const agencia = String(req.query.agencia || '').trim().toUpperCase();
    const cfg = AGENCIAS[agencia];
    if (!cfg) return res.status(400).json({ success: false, message: 'Agencia no válida' });
    const hoy = hoyEc();
    const desde = req.query.fechaDesde || `${hoy.slice(0, 7)}-01`;
    const hasta = req.query.fechaHasta || hoy;
    if (!RE_FECHA.test(desde) || !RE_FECHA.test(hasta) || desde > hasta) {
      return res.status(400).json({ success: false, message: 'Rango de fechas inválido' });
    }
    const r = await pool.query(`${baseCte(cfg.empresa)}
      SELECT l.bitrix_id AS id,
        to_char(l.fecha,'YYYY-MM-DD') AS fecha,
        to_char(l.creado AT TIME ZONE 'America/Guayaquil','YYYY-MM-DD"T"HH24:MI:SS') AS creado,
        l.plataforma, l.origen, l.utm_campaign AS campana, l.utm_term AS termino, l.utm_content AS conjunto,
        l.nombre, l.telefono, l.etapa, l.cuenta_lead AS cl,
        (${esGestionableExpr('l.etapa')}) AS neg,
        (l.etapa ~* 'ATC|SOPORTE') AS atc,
        (l.etapa ~* 'FUERA DE COBERTURA') AS fc,
        (l.etapa ~* 'INNEGOCIABLE') AS inn,
        (l.etapa ~* 'VENTA SUBIDA') AS v,
        c.tiempo_primera_respuesta_seg AS tpr,
        CASE WHEN c.etapa_nombre ~* 'VENTA SUBIDA'
             THEN to_char(c.etapa_ingreso_at AT TIME ZONE 'America/Guayaquil','YYYY-MM-DD"T"HH24:MI:SS') END AS cierre
      FROM leads l
      LEFT JOIN contactabilidad_leads c
        ON c.empresa = $4 AND BTRIM(c.id_bitrix) = BTRIM(l.bitrix_id)
      WHERE l.fecha BETWEEN $1::date AND $2::date
      ORDER BY l.creado DESC NULLS LAST
      LIMIT ${MAX_LEADS_DETALLE + 1}`, [desde, hasta, agencia, cfg.distribuidor]);
    const truncado = r.rows.length > MAX_LEADS_DETALLE;
    res.json({ success: true, agencia, desde, hasta, truncado, data: truncado ? r.rows.slice(0, MAX_LEADS_DETALLE) : r.rows });
  } catch (e) {
    console.error('Error Redes Agencia detalle:', e);
    res.status(500).json({ success: false, message: 'Error al obtener el detalle de leads',
      error: process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : e.message });
  }
}

const numOpcional = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

async function upsertObjetivosAgencia(req, res) {
  const client = await pool.connect();
  try {
    const { mes, agencia: ag, plataformas = {}, calidad = {} } = req.body || {};
    const agencia = String(ag || '').trim().toUpperCase();
    if (!AGENCIAS[agencia] || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(String(mes))) {
      return res.status(400).json({ success: false, message: 'Mes o agencia inválidos' });
    }
    const filas = [];
    for (const p of PLATAFORMAS) {
      const x = plataformas[p] || {};
      const fila = { presupuesto: Number(x.presupuesto || 0), leads: Number(x.leads || 0), ventas: Number(x.ventas || 0), cpl_max: numOpcional(x.cpl_max) };
      if ([fila.presupuesto, fila.leads, fila.ventas].some((v) => !Number.isFinite(v) || v < 0)
        || !Number.isInteger(fila.leads) || !Number.isInteger(fila.ventas)
        || (fila.cpl_max !== null && (!Number.isFinite(fila.cpl_max) || fila.cpl_max < 0))) {
        return res.status(400).json({ success: false, message: `Objetivo inválido para ${p}` });
      }
      filas.push([p, fila]);
    }
    const cal = Object.fromEntries(CAMPOS_CALIDAD.map((c) => [c, numOpcional(calidad[c])]));
    if (Object.values(cal).some((v) => v !== null && (!Number.isFinite(v) || v < 0 || v > 100))) {
      return res.status(400).json({ success: false, message: 'Los objetivos de calidad deben estar entre 0 y 100' });
    }

    await asegurarObjetivos();
    const usuario = req.user?.usuario || 'desconocido';
    await client.query('BEGIN');
    for (const [p, f] of filas) {
      await client.query(`INSERT INTO redes_agencia_objetivos (mes, agencia, plataforma, presupuesto, leads, ventas, cpl_max, actualizado_por, actualizado_en)
        VALUES ($1::date,$2,$3,$4,$5,$6,$7,$8,now())
        ON CONFLICT (mes, agencia, plataforma) DO UPDATE SET presupuesto=EXCLUDED.presupuesto, leads=EXCLUDED.leads,
          ventas=EXCLUDED.ventas, cpl_max=EXCLUDED.cpl_max, actualizado_por=EXCLUDED.actualizado_por, actualizado_en=now()`,
      [mes, agencia, p, f.presupuesto, f.leads, f.ventas, f.cpl_max, usuario]);
    }
    await client.query(`INSERT INTO redes_agencia_objetivos (mes, agencia, plataforma, ${CAMPOS_CALIDAD.join(', ')}, actualizado_por, actualizado_en)
      VALUES ($1::date,$2,'TOTAL',$3,$4,$5,$6,$7,$8,$9,now())
      ON CONFLICT (mes, agencia, plataforma) DO UPDATE SET ${CAMPOS_CALIDAD.map((c) => `${c}=EXCLUDED.${c}`).join(', ')},
        actualizado_por=EXCLUDED.actualizado_por, actualizado_en=now()`,
    [mes, agencia, ...CAMPOS_CALIDAD.map((c) => cal[c]), usuario]);
    await client.query('COMMIT');
    res.json({ success: true, data: await leerObjetivos(mes, agencia) });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error guardando objetivos Redes Agencia:', e);
    res.status(500).json({ success: false, message: 'Error al guardar los objetivos' });
  } finally {
    client.release();
  }
}

module.exports = { getAgenciaWintracker, getAgenciaWintrackerDetalle, upsertObjetivosAgencia, plataformaInversion };
