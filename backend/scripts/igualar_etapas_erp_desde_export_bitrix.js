/**
 * Iguala en el ERP las etapas de un export HTML de Bitrix guardado por Excel.
 *
 * Uso:
 *   node scripts/igualar_etapas_erp_desde_export_bitrix.js <carpeta_archivos>
 *   node scripts/igualar_etapas_erp_desde_export_bitrix.js <carpeta_archivos> --aplicar
 *
 * Sin --aplicar solo muestra el cambio. Con --aplicar actualiza exclusivamente
 * los IDs presentes en el export, registra historial y verifica el resultado.
 */

require('dotenv').config();
const path = require('path');
const XLSX = require('xlsx');
const pool = require('../src/config/db');
const { slugify } = require('../src/services/reconciliacionBitrix.service');
const { bitrixCallNovonet } = require('../src/services/bitrix.service');

const carpeta = process.argv[2];
const aplicar = process.argv.includes('--aplicar');
const empresa = 'novonet';

const normalizar = (valor) => String(valor ?? '').trim().toUpperCase();
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function leerFilas(archivo) {
  const libro = XLSX.readFile(archivo);
  const hoja = libro.Sheets[libro.SheetNames[0]];
  return XLSX.utils.sheet_to_json(hoja, { defval: null, raw: false });
}

async function leerEtapasVivas(ids) {
  const respuestaEtapas = await bitrixCallNovonet('crm.dealcategory.stage.list', { id: 19 });
  const nombres = new Map((respuestaEtapas.result || []).map((etapa) => [String(etapa.STATUS_ID), etapa.NAME]));
  const vivas = new Map();

  for (let inicio = 0; inicio < ids.length; inicio += 50) {
    const lote = ids.slice(inicio, inicio + 50);
    const respuesta = await bitrixCallNovonet('crm.deal.list', {
      filter: { ID: lote, CATEGORY_ID: 19 },
      select: ['ID', 'STAGE_ID', 'CATEGORY_ID', 'DATE_MODIFY'],
      order: { ID: 'ASC' },
    });
    for (const deal of respuesta.result || []) {
      const nombre = nombres.get(String(deal.STAGE_ID));
      if (!nombre) throw new Error(`Etapa ${deal.STAGE_ID} sin nombre para el deal ${deal.ID}.`);
      vivas.set(String(deal.ID), nombre);
    }
    if (inicio + 50 < ids.length) await esperar(550);
  }
  return vivas;
}

async function main() {
  if (!carpeta) throw new Error('Falta la carpeta *_archivos del export de Bitrix.');

  const filasBitrix = leerFilas(path.join(carpeta, 'sheet001.htm'));
  const fuentes = new Map();
  const duplicados = new Set();

  for (const fila of filasBitrix) {
    const id = String(fila.ID ?? '').trim();
    const etapa = String(fila.Etapa ?? '').trim();
    if (!id || !etapa) continue;
    if (fuentes.has(id)) duplicados.add(id);
    fuentes.set(id, etapa);
  }

  if (duplicados.size) {
    throw new Error(`El export contiene IDs duplicados: ${[...duplicados].join(', ')}`);
  }

  const ids = [...fuentes.keys()];
  const fuentesVivas = await leerEtapasVivas(ids);
  const ausentesEnBitrix = ids.filter((id) => !fuentesVivas.has(id));
  if (ausentesEnBitrix.length) {
    throw new Error(`Bitrix en vivo no devolvio ${ausentesEnBitrix.length} IDs del export: ${ausentesEnBitrix.slice(0, 25).join(', ')}`);
  }
  let variacionesDesdeExport = 0;
  for (const id of ids) {
    if (normalizar(fuentes.get(id)) !== normalizar(fuentesVivas.get(id))) variacionesDesdeExport++;
  }
  const { rows } = await pool.query(
    `SELECT bitrix_id, etapa, etapa_bitrix
       FROM public.bitrix_webhook_leads
      WHERE empresa = $1 AND bitrix_id = ANY($2::text[])`,
    [empresa, ids]
  );
  const actuales = new Map(rows.map((fila) => [String(fila.bitrix_id), fila]));
  const faltantes = ids.filter((id) => !actuales.has(id));
  if (faltantes.length) {
    throw new Error(`Faltan ${faltantes.length} IDs en el ERP: ${faltantes.slice(0, 25).join(', ')}`);
  }

  const cambios = ids.flatMap((id) => {
    const antes = actuales.get(id);
    const despues = fuentesVivas.get(id);
    const visibleAntes = String(antes.etapa_bitrix || antes.etapa || '').trim();
    if (normalizar(visibleAntes) === normalizar(despues)) return [];
    return [{
      bitrix_id: id,
      antes: visibleAntes,
      etapa: slugify(despues),
      etapa_bitrix: despues.toUpperCase(),
    }];
  });

  console.log(JSON.stringify({
    modo: aplicar ? 'APLICAR' : 'SOLO LECTURA',
    filas_export: fuentes.size,
    etapas_cambiadas_en_bitrix_desde_export: variacionesDesdeExport,
    encontradas_erp: actuales.size,
    cambios: cambios.length,
    detalle: cambios,
  }, null, 2));

  if (!aplicar || !cambios.length) return;

  const ejecutado = new Date().toISOString();
  await pool.transaction(async (client) => {
    await client.query(
      `WITH cambios AS (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           bitrix_id text, antes text, etapa text, etapa_bitrix text
         )
       )
       UPDATE public.bitrix_webhook_leads AS b
          SET etapa = c.etapa,
              etapa_bitrix = c.etapa_bitrix,
              event = 'reconciliacion_export_bitrix',
              raw_query = jsonb_build_object(
                'origen', 'export_bitrix',
                'ejecutado', $3::text,
                'etapa_anterior', c.antes
              ),
              updated_at = NOW()
         FROM cambios AS c
        WHERE b.empresa = $2 AND b.bitrix_id = c.bitrix_id`,
      [JSON.stringify(cambios), empresa, ejecutado]
    );

    await client.query(
      `WITH cambios AS (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           bitrix_id text, antes text, etapa text, etapa_bitrix text
         )
       )
       INSERT INTO public.bitrix_webhook_leads_historial
         (bitrix_id, empresa, etapa, event, etapa_bitrix, raw_query)
       SELECT bitrix_id, $2, etapa, 'reconciliacion_export_bitrix', etapa_bitrix,
              jsonb_build_object(
                'origen', 'export_bitrix',
                'ejecutado', $3::text,
                'etapa_anterior', antes
              )
         FROM cambios`,
      [JSON.stringify(cambios), empresa, ejecutado]
    );
  });

  const { rows: verificacion } = await pool.query(
    `SELECT COUNT(*)::int AS pendientes
       FROM public.bitrix_webhook_leads AS b
       JOIN jsonb_to_recordset($1::jsonb) AS x(bitrix_id text, etapa_bitrix text)
         ON x.bitrix_id = b.bitrix_id
      WHERE b.empresa = $2
        AND UPPER(BTRIM(COALESCE(b.etapa_bitrix, ''))) <> UPPER(BTRIM(x.etapa_bitrix))`,
    [JSON.stringify(cambios), empresa]
  );

  console.log(JSON.stringify({ actualizados: cambios.length, pendientes: verificacion[0].pendientes }, null, 2));
}

main()
  .then(() => pool.end())
  .catch(async (error) => {
    console.error(error.stack || error.message);
    await pool.end().catch(() => {});
    process.exit(1);
  });
