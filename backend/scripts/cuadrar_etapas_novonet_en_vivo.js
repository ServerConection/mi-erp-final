/**
 * Compara las etapas visibles de Bitrix contra bitrix_webhook_leads y corrige
 * solo diferencias reales de etapa. Por defecto no escribe.
 *
 * Uso:
 *   node scripts/cuadrar_etapas_novonet_en_vivo.js --desde=2026-12-01 --hasta=2026-12-14
 *   node scripts/cuadrar_etapas_novonet_en_vivo.js --desde=2026-12-01 --hasta=2026-12-14 --aplicar
 */
require('dotenv').config();
const pool = require('../src/config/db');
const { bitrixCallNovonet } = require('../src/services/bitrix.service');
const { slugify } = require('../src/services/reconciliacionBitrix.service');

const arg = (nombre, defecto) => process.argv.find((v) => v.startsWith(`--${nombre}=`))?.split('=')[1] || defecto;
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
const desde = arg('desde', `${hoy.slice(0, 7)}-01`);
const hasta = arg('hasta', hoy);
const aplicar = process.argv.includes('--aplicar');
const empresa = 'novonet';
const categoria = '19';
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (valor) => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');

async function cargarDeals() {
  const etapasResp = await bitrixCallNovonet('crm.dealcategory.stage.list', { id: categoria });
  const etapas = new Map((etapasResp.result || []).map((e) => [String(e.STATUS_ID), String(e.NAME || '').trim()]));
  const deals = [];
  let ultimoId = 0;
  for (let pagina = 0; pagina < 400; pagina++) {
    const resp = await bitrixCallNovonet('crm.deal.list', {
      filter: {
        CATEGORY_ID: categoria,
        '>=DATE_CREATE': `${desde}T00:00:00-05:00`,
        '<=DATE_CREATE': `${hasta}T23:59:59-05:00`,
        '>ID': ultimoId,
      },
      select: ['ID', 'STAGE_ID', 'CATEGORY_ID', 'DATE_CREATE', 'DATE_MODIFY'],
      order: { ID: 'ASC' },
      start: -1,
    });
    const lote = resp.result || [];
    for (const d of lote) {
      const nombre = etapas.get(String(d.STAGE_ID));
      if (!nombre) throw new Error(`Etapa ${d.STAGE_ID} sin nombre para deal ${d.ID}`);
      deals.push({ ...d, etapa_nombre: nombre, etapa_slug: slugify(nombre) });
    }
    if (lote.length < 50) break;
    ultimoId = Math.max(...lote.map((d) => Number(d.ID) || 0));
    await esperar(550);
  }
  return deals;
}

async function main() {
  const deals = await cargarDeals();
  const ids = deals.map((d) => String(d.ID));
  const { rows } = await pool.query(
    `SELECT bitrix_id, etapa, etapa_bitrix, categoria_id, event, raw_query, updated_at
       FROM public.bitrix_webhook_leads
      WHERE empresa = $1 AND bitrix_id = ANY($2::text[])`,
    [empresa, ids]
  );
  const erp = new Map(rows.map((r) => [String(r.bitrix_id), r]));
  const faltantes = [];
  const diferencias = [];
  const soloSlugInterno = [];
  for (const d of deals) {
    const id = String(d.ID);
    const fila = erp.get(id);
    if (!fila) {
      faltantes.push({ id, bitrix: d.etapa_nombre, stage_id: d.STAGE_ID, fecha: d.DATE_CREATE });
      continue;
    }
    const visibleErp = String(fila.etapa_bitrix || fila.etapa || '').trim();
    if (norm(visibleErp) !== norm(d.etapa_nombre)) {
      diferencias.push({ id, erp: visibleErp, bitrix: d.etapa_nombre, etapa: d.etapa_slug, stage_id: d.STAGE_ID });
    } else if (String(fila.etapa || '') !== d.etapa_slug) {
      soloSlugInterno.push(id);
    }
  }

  const resumen = {
    modo: aplicar ? 'APLICAR' : 'SOLO LECTURA',
    periodo: { desde, hasta },
    deals_bitrix: deals.length,
    encontrados_erp: rows.length,
    faltantes: faltantes.length,
    diferencias_visibles: diferencias.length,
    coincidencias_visibles_con_slug_interno_antiguo: soloSlugInterno.length,
    detalle_faltantes: faltantes,
    detalle_diferencias: diferencias,
  };
  console.log(JSON.stringify(resumen, null, 2));
  if (!aplicar || (!faltantes.length && !diferencias.length)) return;

  const ejecutado = new Date().toISOString();
  await pool.transaction(async (client) => {
    if (diferencias.length) {
      await client.query(
        `WITH cambios AS (
           SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
             id text, erp text, bitrix text, etapa text, stage_id text
           )
         )
         UPDATE public.bitrix_webhook_leads b
            SET etapa = c.etapa,
                etapa_bitrix = UPPER(c.bitrix),
                categoria_id = $3,
                pipeline = 'NOVONET',
                event = 'reconciliacion_bitrix_live',
                raw_query = jsonb_build_object('origen','reconciliacion_bitrix_live','ejecutado',$4::text,'stage_id',c.stage_id,'etapa_anterior',c.erp),
                updated_at = NOW()
           FROM cambios c
          WHERE b.empresa = $2 AND b.bitrix_id = c.id`,
        [JSON.stringify(diferencias), empresa, categoria, ejecutado]
      );
      await client.query(
        `WITH cambios AS (
           SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
             id text, erp text, bitrix text, etapa text, stage_id text
           )
         )
         INSERT INTO public.bitrix_webhook_leads_historial
           (bitrix_id, empresa, etapa, event, etapa_bitrix, raw_query)
         SELECT id, $2, etapa, 'reconciliacion_bitrix_live', UPPER(bitrix),
                jsonb_build_object('origen','reconciliacion_bitrix_live','ejecutado',$3::text,'stage_id',stage_id,'etapa_anterior',erp)
           FROM cambios`,
        [JSON.stringify(diferencias), empresa, ejecutado]
      );
    }
    for (const f of faltantes) {
      const d = deals.find((x) => String(x.ID) === f.id);
      await client.query(
        `INSERT INTO public.bitrix_webhook_leads
           (bitrix_id, empresa, etapa, event, etapa_bitrix, raw_query, created_at, categoria_id, pipeline)
         VALUES ($1,$2,$3,'reconciliacion_bitrix_live',$4,$5,COALESCE($6::timestamptz,NOW()),$7,'NOVONET')
         ON CONFLICT (empresa, bitrix_id) DO UPDATE SET
           etapa=EXCLUDED.etapa, etapa_bitrix=EXCLUDED.etapa_bitrix,
           categoria_id=EXCLUDED.categoria_id, pipeline='NOVONET',
           raw_query=EXCLUDED.raw_query, updated_at=NOW()`,
        [f.id, empresa, d.etapa_slug, d.etapa_nombre.toUpperCase(), JSON.stringify({ origen: 'reconciliacion_bitrix_live', ejecutado, stage_id: d.STAGE_ID }), d.DATE_CREATE, categoria]
      );
    }
  });
  console.log(JSON.stringify({ actualizados: diferencias.length, insertados: faltantes.length }, null, 2));
}

main().then(() => pool.end()).catch(async (error) => {
  console.error(error.stack || error.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
