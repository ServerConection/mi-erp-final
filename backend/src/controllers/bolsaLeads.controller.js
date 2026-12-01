/**
 * BOLSA LEADS — Bitrix24 NOVONET (pipeline "Bolsa Leads", categoría 43)
 *
 * Toda la pauta entra a "Bolsa Leads". Una automatización de Bitrix llama a
 *   /bitrix_webhook_bolsa_leads.php?token=...&id={{ID}}
 * y aquí se decide a qué empresa va según el patrón del ciclo (por defecto
 * 12 casillas: N V N N V N S N V N N V → 7 NOVONET / 4 VELSA / 1 SEMILLERO).
 * El deal se mueve al pipeline de esa empresa (NETLIFE NUEVO, VELSA o
 * SEMILLERO, etapa de entrada) y, si está activado, se le pasa al repartidor
 * de asesores de esa empresa (gestionablesWebhook.controller.js). SEMILLERO no
 * tiene repartidor: el lead queda con el responsable que le ponga Bitrix.
 *
 * - Bolsa APAGADA → no se toca el lead (se queda en Bolsa Leads).
 * - El ciclo solo avanza cuando la entrega a Bitrix salió bien.
 * - Un mismo lead nunca se entrega dos veces.
 * - Horario: el MISMO del reparto de gestionables NOVONET (por defecto 08:00:00 a
 *   22:15:59, se cambia desde ese panel). Fuera de horario el lead se queda en
 *   LECTOR LEAD y el cron de cada minuto lo reparte desde la hora de inicio,
 *   del más antiguo al más nuevo.
 * - Si la empresa de la casilla no tiene a NADIE conectado en Bitrix (jornada
 *   abierta), el lead pasa a la siguiente casilla cuya empresa sí tenga gente
 *   (opción "redirigir_sin_conectados", encendida por defecto). Solo mide
 *   conexión, no cupos: los cupos los sigue manejando el repartidor.
 */
const poolErp = require('../config/dbErp');
const { bitrixCallNovonet } = require('../services/bitrix.service');
const { EMPRESAS } = require('../shared/repartoEmpresas');
const { normalizarNombre, dentroDeHorario } = require('../shared/repartoGestionables');
const { elegirEntrega, resumenPatron, PATRON_DEFECTO } = require('../shared/bolsaLeadsPatron');
const { conectadosPorEmpresa } = require('../shared/bolsaLeadsConectados');

// Pipelines destino. NOVONET y VELSA usan la misma configuración que su
// repartidor de asesores (shared/repartoEmpresas.js). SEMILLERO es el pipeline
// 41 del mismo portal y no tiene repartidor de asesores.
const env = process.env;
const DESTINOS = {
  novonet: { ...EMPRESAS.novonet, repartidor: true },
  velsa: { ...EMPRESAS.velsa, repartidor: true },
  // SEMILLERO (pipeline 41) ya tiene repartidor de asesores; mientras esté
  // APAGADO en su panel, el lead queda con su responsable, igual que antes.
  semillero: {
    ...EMPRESAS.semillero,
    categoryId: env.BOLSA_SEMILLERO_CATEGORY_ID || EMPRESAS.semillero.categoryId,
    stageId: env.BOLSA_SEMILLERO_STAGE_ID || EMPRESAS.semillero.stageId,
    etapa: env.BOLSA_SEMILLERO_STAGE_NAME || EMPRESAS.semillero.etapa,
    etapaPrimeraSiNoExiste: true,   // si no hay "Contacto nuevo", la primera etapa del pipeline
    repartidor: true,
  },
};

const DEFAULT = {
  activo: false, modo: 'proporcion', patron: PATRON_DEFECTO, posicion: 0,
  encadenar_reparto: true, redirigir_sin_conectados: true, categoria_origen: 43, actualizado_por: null, actualizado_en: null,
};

// Bitrix saturado (QUERY_LIMIT_EXCEEDED): se espera y se reintenta
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const bx = async (method, params) => {
  for (let intento = 1; ; intento++) {
    try { return await bitrixCallNovonet(method, params); }
    catch (err) {
      if (!/QUERY_LIMIT_EXCEEDED|Too many requests/i.test(err?.message || '') || intento >= 5) throw err;
      await esperar(1000 * intento + Math.floor(Math.random() * 500));
    }
  }
};

const leerConfig = async (db = poolErp) => {
  try {
    const r = await db.query('SELECT * FROM bolsa_leads_config WHERE id = 1');
    return { ...DEFAULT, ...(r.rows[0] || {}) };
  } catch (e) {
    console.warn('[bolsaLeads] Sin tabla de configuración (¿se corrió 20261029_bolsa_leads.sql?):', e.message);
    return { ...DEFAULT, sin_tabla: true };
  }
};

const registrar = async (db, f) => {
  try {
    await db.query(
      `INSERT INTO bolsa_leads_entregas (bitrix_deal_id, empresa, casilla, modo, estado, detalle, origen)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [f.dealId, f.empresa || null, f.casilla ?? null, f.modo || null, f.estado, f.detalle || null, f.origen || 'webhook']
    ).then((r) => (f.id = r.rows[0].id));
  } catch (e) {
    console.error('[bolsaLeads] No se pudo guardar el registro:', e.message);
  }
  return f.id || null;
};

// ── Pipeline + etapa "Contacto nuevo" de cada empresa (con caché) ───────────
const destinoCache = {};
const resolverDestino = async (empresa) => {
  if (destinoCache[empresa]) return destinoCache[empresa];
  const E = DESTINOS[empresa];
  if (!E) throw new Error(`Empresa destino desconocida: ${empresa}`);
  let categoria = E.categoryId ? String(E.categoryId) : (/^C(\d+):/.exec(E.stageId || '') || [])[1] || null;
  if (!categoria) {
    const res = await bx('crm.category.list', { entityTypeId: 2 });
    const cats = res.result?.categories || [];
    const cat = cats.find((c) => normalizarNombre(c.name) === normalizarNombre(E.pipeline));
    if (!cat) throw new Error(`No se encontró el pipeline ${E.pipeline} en Bitrix`);
    categoria = String(cat.id);
  }
  let etapa = E.stageId || null;
  if (!etapa) {
    const res = await bx('crm.dealcategory.stage.list', { id: categoria });
    const etapas = res.result || [];
    let st = etapas.find((s) => normalizarNombre(s.NAME) === normalizarNombre(E.etapa || 'CONTACTO NUEVO'));
    if (!st && E.etapaPrimeraSiNoExiste) st = [...etapas].sort((a, b) => Number(a.SORT) - Number(b.SORT))[0];
    if (!st) throw new Error(`No se encontró la etapa ${E.etapa} en el pipeline ${E.pipeline}`);
    etapa = st.STATUS_ID;
  }
  return (destinoCache[empresa] = { categoria, etapa, etiqueta: E.etiqueta, pipeline: E.pipeline, repartidor: E.repartidor });
};

// ── Etapa de entrada de Bolsa Leads ("LECTOR LEAD") ─────────────────────────
// Solo se reparte lo que está en esta etapa: las demás etapas del pipeline
// (BOLSA LEADS ARTS, VIDIKA, VELSA, CONTADOR GESTIONABLES…) no se tocan.
// BOLSA_LEADS_STAGE_ID fija el ID; si no, se busca por nombre y, si no existe,
// se usa la primera etapa del pipeline.
const etapaOrigenCache = {};
const resolverEtapaOrigen = async (categoria) => {
  if (env.BOLSA_LEADS_STAGE_ID) return env.BOLSA_LEADS_STAGE_ID;
  if (etapaOrigenCache[categoria]) return etapaOrigenCache[categoria];
  const res = await bx('crm.dealcategory.stage.list', { id: categoria });
  const etapas = res.result || [];
  const nombre = normalizarNombre(env.BOLSA_LEADS_STAGE_NAME || 'LECTOR LEAD');
  const st = etapas.find((e) => normalizarNombre(e.NAME) === nombre)
    || [...etapas].sort((a, b) => Number(a.SORT) - Number(b.SORT))[0];
  if (!st) throw new Error(`No se encontró la etapa de entrada del pipeline ${categoria}`);
  return (etapaOrigenCache[categoria] = st.STATUS_ID);
};

// ── Pasar el lead al repartidor de asesores de la empresa ───────────────────
const pasarAlRepartidor = async (empresa, dealId, bitrixDeal = null) => {
  const { reparto } = require('./gestionablesWebhook.controller');
  const out = { code: 200, body: '' };
  const res = {
    status(c) { out.code = c; return this; },
    send(b) { out.body = String(b ?? ''); return this; },
    json(b) { out.body = JSON.stringify(b); return this; },
  };
  await reparto(empresa).recibirGestionable(
    {
      query: { id: String(dealId), token: process.env.BITRIX_WEBHOOK_TOKEN || '', nombre_asesor: '' },
      // La Bolsa ya leyó y movió este deal. El repartidor puede reutilizarlo
      // para validar la etapa sin repetir crm.deal.get.
      bitrixDeal,
    }, res
  );
  if (out.code === 400 && /nombre_asesor/i.test(out.body)) return 'Reparto de asesores apagado: queda con su responsable actual';
  return out.code === 200 ? out.body : `Error del repartidor (${out.code}): ${out.body}`;
};

// ── Horario: el mismo del reparto de gestionables NOVONET ───────────────────
// ── Origen (campaña) del lead, directo de Bitrix: SOURCE_ID → nombre ───────
let cacheOrigenes = { ts: 0, mapa: null };
const nombresDeOrigen = async () => {
  if (cacheOrigenes.mapa && Date.now() - cacheOrigenes.ts < 30 * 60 * 1000) return cacheOrigenes.mapa;
  const mapa = new Map();
  let start = 0;
  for (let pagina = 0; pagina < 20; pagina++) {
    const json = await bx('crm.status.list', { filter: { ENTITY_ID: 'SOURCE' }, start });
    for (const s of json.result || []) mapa.set(String(s.STATUS_ID), String(s.NAME || s.STATUS_ID));
    if (!json.next) break;
    start = json.next;
  }
  cacheOrigenes = { ts: Date.now(), mapa };
  return mapa;
};
const guardarOrigen = (dealId, id, nombre) => poolErp.query(
  `UPDATE bolsa_leads_entregas SET origen_lead_id = $2, origen_lead = $3
    WHERE bitrix_deal_id = $1 AND estado = 'entregado'`, [String(dealId), id, nombre]
).catch(() => {});   // sin la migración 20261105 no se guarda, pero nada se rompe

/**
 * Origen de Bitrix de varios leads (de 50 en 50) → Map deal → { id, nombre }.
 * Lo que encuentra lo guarda en bolsa_leads_entregas para no volver a pedirlo.
 */
const origenesDesdeBitrix = async (ids, { max = 3000 } = {}) => {
  const out = new Map();
  const lista = [...new Set(ids.map(String))].slice(0, max);
  if (!lista.length) return out;
  const nombres = await nombresDeOrigen().catch(() => new Map());
  for (let i = 0; i < lista.length; i += 50) {
    const json = await bx('crm.deal.list', { filter: { ID: lista.slice(i, i + 50) }, select: ['ID', 'SOURCE_ID'] });
    for (const d of json.result || []) {
      if (!d.SOURCE_ID) continue;
      const o = { id: String(d.SOURCE_ID), nombre: nombres.get(String(d.SOURCE_ID)) || String(d.SOURCE_ID) };
      out.set(String(d.ID), o);
      await guardarOrigen(d.ID, o.id, o.nombre);
    }
  }
  return out;
};

const leerHorario = async () => {
  let cfg = {};
  try { cfg = await require('../shared/repartoEstado').leerConfig({ empresa: 'novonet' }); } catch { /* por defecto */ }
  const inicio = cfg.hora_inicio || '08:00:00';
  const fin = cfg.hora_fin || '22:15:59';
  return { inicio, fin, dentro: dentroDeHorario(new Date(), inicio, fin) };
};

// ── Entregar UN lead ─────────────────────────────────────────────────────────
// Devuelve { estado: 'entregado'|'omitido'|'error', empresa?, casilla?, detalle }
const reintentosAtc = new Set();
const distribuir = async (dealId, { origen = 'webhook', forzar = false, telefono = null } = {}) => {
  const cfg0 = await leerConfig();
  if (cfg0.sin_tabla) return { estado: 'error', detalle: 'Falta correr la migración 20261029_bolsa_leads.sql' };
  if (!cfg0.activo && !forzar) {
    await registrar(poolErp, { dealId, estado: 'omitido', detalle: 'Bolsa Leads apagada: el lead se queda en Bolsa Leads', origen });
    return { estado: 'omitido', detalle: 'Bolsa apagada' };
  }
  const horario = await leerHorario();
  if (!horario.dentro) {
    if (origen === 'webhook') {
      await registrar(poolErp, { dealId, estado: 'en_espera', detalle: `Fuera de horario: espera en LECTOR LEAD hasta las ${horario.inicio.slice(0, 5)}`, origen });
    }
    return { estado: 'en_espera', detalle: `Fuera de horario (${horario.inicio.slice(0, 5)}–${horario.fin.slice(0, 5)})` };
  }

  // ¿Sigue en Bolsa Leads? (Bitrix puede disparar 2 veces o alguien ya lo movió)
  const deal = (await bx('crm.deal.get', { id: dealId })).result;
  if (!deal) {
    await registrar(poolErp, { dealId, estado: 'omitido', detalle: 'El lead no existe en Bitrix', origen });
    return { estado: 'omitido', detalle: 'No existe' };
  }
  if (String(deal.CATEGORY_ID) !== String(cfg0.categoria_origen)) {
    return { estado: 'omitido', detalle: `Ya no está en Bolsa Leads (pipeline ${deal.CATEGORY_ID})` };
  }
  const etapaOrigen = await resolverEtapaOrigen(cfg0.categoria_origen);
  if (deal.STAGE_ID !== etapaOrigen) {
    return { estado: 'omitido', detalle: `No está en la etapa de entrada (${etapaOrigen}), está en ${deal.STAGE_ID}: no se toca` };
  }

  // El clasificador atiende primero al lead en categoría 43. La Bolsa solo lo
  // entrega cuando resulta venta o cuando vence la ventana sin poder detectar
  // ATC. Una recomendación ATC lo conserva en LECTOR LEAD.
  // Si el bot ATC falla (p. ej. Bitrix saturado), el lead NO se queda trabado: se reparte.
  let atc;
  try { atc = await require('../services/botAtc.service').prepararDealBolsa(dealId, deal, telefono); }
  catch (e) {
    console.warn(`[bolsaLeads] Deal ${dealId}: bot ATC falló (${e.message}); se reparte igual`);
    atc = { aplica: false };
  }
  if (atc.aplica && atc.accion === 'esperar') {
    // Se vuelve a intentar justo cuando el bot ATC termina de clasificar (≈ 90 s + margen),
    // sin esperar al cron de cada minuto.
    if (atc.esperaMs && !reintentosAtc.has(String(dealId))) {
      reintentosAtc.add(String(dealId));
      setTimeout(() => {
        reintentosAtc.delete(String(dealId));
        distribuir(dealId, { origen, telefono }).catch((e) => console.error('[bolsaLeads] reintento tras bot ATC:', e.message));
      }, atc.esperaMs).unref?.();
    }
    return { estado: 'en_espera_atc', detalle: `Bot ATC procesando (${atc.estado})` };
  }
  if (atc.aplica && atc.accion === 'retener') {
    return { estado: 'atc', detalle: atc.motivo || 'Bot ATC recomienda ATC/SOPORTE' };
  }

  // ¿Quién está conectado? (solo en modo ciclo y con la opción encendida)
  let conectados = null;
  if (cfg0.modo === 'proporcion' && cfg0.redirigir_sin_conectados !== false) {
    const c = await conectadosPorEmpresa();
    if (c && !c.sinDatos) conectados = { novonet: c.novonet.conectados, velsa: c.velsa.conectados, semillero: c.semillero.conectados };
  }

  const client = await poolErp.connect();
  let r;
  try {
    await client.query('BEGIN');
    // Candado: dos leads al mismo tiempo nunca toman la misma casilla del ciclo
    const cfg = { ...DEFAULT, ...(await client.query('SELECT * FROM bolsa_leads_config WHERE id = 1 FOR UPDATE')).rows[0] };
    const ya = await client.query(
      `SELECT empresa FROM bolsa_leads_entregas WHERE bitrix_deal_id = $1 AND estado = 'entregado' LIMIT 1`, [String(dealId)]
    );
    if (ya.rows.length) {
      await client.query('COMMIT');
      return { estado: 'omitido', empresa: ya.rows[0].empresa, detalle: 'Ya fue entregado antes' };
    }

    const sig = elegirEntrega({
      patron: cfg.patron, posicion: cfg.posicion, modo: cfg.modo,
      conectados, redirigir: cfg.redirigir_sin_conectados !== false,
    });
    const destino = await resolverDestino(sig.empresa);
    // crm.deal.update no permite cambiar de pipeline; crm.item.update sí
    const upd = await bx('crm.item.update', {
      entityTypeId: 2, id: dealId, fields: { categoryId: destino.categoria, stageId: destino.etapa },
    });
    const item = upd.result?.item;
    if (!item || String(item.categoryId) !== String(destino.categoria)) {
      throw new Error(`Bitrix no movió el lead al pipeline ${destino.pipeline}`);
    }

    await client.query('UPDATE bolsa_leads_config SET posicion = $1 WHERE id = 1', [sig.siguiente]);
    const salto = sig.saltadas.length
      ? ` — casilla ${sig.casillaOriginal} era ${DESTINOS[sig.saltadas[0].empresa].etiqueta} sin asesores conectados`
        + (sig.saltadas.length > 1 ? ` (se saltaron ${sig.saltadas.length} casillas)` : '')
      : (sig.sinConectados ? ' — ninguna empresa tenía asesores conectados' : '');
    const ins = await client.query(
      `INSERT INTO bolsa_leads_entregas (bitrix_deal_id, empresa, casilla, modo, estado, detalle, origen, conectados)
       VALUES ($1,$2,$3,$4,'entregado',$5,$6,$7) RETURNING id`,
      [String(dealId), sig.empresa, sig.slot, cfg.modo, `Movido a ${destino.pipeline} (${destino.etapa})${salto}`, origen,
        conectados ? JSON.stringify(conectados) : null]
    );
    await client.query('COMMIT');
    r = { estado: 'entregado', empresa: sig.empresa, casilla: sig.slot, id: ins.rows[0].id, encadenar: cfg.encadenar_reparto, repartidor: destino.repartidor };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`[bolsaLeads] Deal ${dealId} error:`, err.message);
    await registrar(poolErp, { dealId, estado: 'error', detalle: err.message, origen });
    return { estado: 'error', detalle: err.message };
  } finally {
    client.release();
  }

  if (deal.SOURCE_ID) {
    const nombres = await nombresDeOrigen().catch(() => new Map());
    await guardarOrigen(dealId, String(deal.SOURCE_ID), nombres.get(String(deal.SOURCE_ID)) || String(deal.SOURCE_ID));
  }
  console.log(`[bolsaLeads] Deal ${dealId} → ${DESTINOS[r.empresa].etiqueta}${r.casilla ? ` (casilla ${r.casilla})` : ''}`);
  if (r.encadenar) {
    let resultado;
    if (!r.repartidor) resultado = 'Sin repartidor de asesores: queda con su responsable de Bitrix';
    else {
      try {
        const destinoReparto = await resolverDestino(r.empresa); // ya está en caché
        resultado = await pasarAlRepartidor(r.empresa, dealId, {
          ...deal,
          CATEGORY_ID: String(destinoReparto.categoria),
          STAGE_ID: destinoReparto.etapa,
        });
      }
      catch (e) { resultado = `Error del repartidor: ${e.message}`; }
    }
    await poolErp.query('UPDATE bolsa_leads_entregas SET reparto_resultado = $2 WHERE id = $1', [r.id, resultado]).catch(() => {});
    r.reparto = resultado;
  }
  return r;
};

// ── Leads que se quedaron en Bolsa Leads (p. ej. mientras estaba apagada) ───
let pendientesEnCurso = false;
const distribuirPendientes = async ({ limite = 50 } = {}) => {
  if (pendientesEnCurso) return { procesados: 0, motivo: 'ya hay una pasada en curso' };
  pendientesEnCurso = true;
  try {
    const cfg = await leerConfig();
    if (!cfg.activo) return { procesados: 0, motivo: 'Bolsa Leads está apagada' };
    const horario = await leerHorario();
    if (!horario.dentro) return { procesados: 0, motivo: `Fuera de horario: se reparte de ${horario.inicio.slice(0, 5)} a ${horario.fin.slice(0, 5)}` };
    const json = await bx('crm.deal.list', {
      filter: { CATEGORY_ID: cfg.categoria_origen, STAGE_ID: await resolverEtapaOrigen(cfg.categoria_origen) },
      select: ['ID'], order: { DATE_CREATE: 'ASC' },
    });
    const ids = (json.result || []).slice(0, limite).map((d) => String(d.ID));
    const resumen = { procesados: 0, novonet: 0, velsa: 0, semillero: 0, errores: 0, total_en_bolsa: json.total ?? ids.length };
    for (const id of ids) {
      const r = await distribuir(id, { origen: 'pendientes' });
      resumen.procesados++;
      if (r.estado === 'entregado') resumen[r.empresa]++;
      if (r.estado === 'error') resumen.errores++;
    }
    return resumen;
  } finally {
    pendientesEnCurso = false;
  }
};

// ── Webhook de Bitrix ────────────────────────────────────────────────────────
const recibirBolsaLead = async (req, res) => {
  const dealId = String(req.query.id || req.body?.id || '').trim();
  const tokenEsperado = process.env.BITRIX_WEBHOOK_TOKEN;
  if (tokenEsperado && req.query.token !== tokenEsperado) return res.status(401).send('No autorizado');
  if (!/^\d+$/.test(dealId)) return res.status(400).send('Falta id');
  try {
    // Teléfono opcional en la URL del webhook (&phone={{...}}): evita crm.contact.get
    const telefono = String(req.query.phone || req.body?.phone || '').trim() || null;
    const r = await distribuir(dealId, { telefono });
    return res.status(200).send(r.estado === 'entregado' ? `OK → ${DESTINOS[r.empresa].etiqueta}` : `OK (${r.detalle})`);
  } catch (err) {
    console.error('[bolsaLeads] webhook error:', err.message);
    await registrar(poolErp, { dealId, estado: 'error', detalle: err.message });
    return res.status(500).send('Error interno');
  }
};

// ── Cron cada minuto: entrega lo que espera en LECTOR LEAD ──────────────────
// (lo que llegó fuera de horario, con la Bolsa apagada o si un webhook falló).
// distribuirPendientes ya no hace nada si está apagada o fuera de horario.
const initBolsaLeadsCron = () => {
  if (String(process.env.BOLSA_LEADS_COLA_WORKER || 'true').toLowerCase() === 'false') return null;
  const cron = require('node-cron');
  return cron.schedule('* * * * *', () => {
    distribuirPendientes({ limite: 30 })
      .then((r) => { if (r?.procesados) console.log(`[bolsaLeads] Cola: ${r.novonet} NOVONET, ${r.velsa} VELSA, ${r.semillero} SEMILLERO, ${r.errores} errores`); })
      .catch((e) => console.error('[bolsaLeads] cron cola:', e.message));
  }, { timezone: 'America/Guayaquil' });
};

// ── Para el análisis del piloto (Bitrix por lotes: hasta 50 consultas en 1 llamada) ──
// Antes cada consulta era una llamada a Bitrix (≈100 seguidas, más de un minuto).
// Con el método "batch" de Bitrix se mandan 50 juntas por POST.
const aQuery = (obj, prefijo = '') => {
  const partes = [];
  for (const [k, v] of Object.entries(obj)) {
    const clave = prefijo ? `${prefijo}[${k}]` : k;
    if (v !== null && typeof v === 'object') partes.push(aQuery(Array.isArray(v) ? Object.fromEntries(v.map((x, i) => [i, x])) : v, clave));
    else partes.push(`${encodeURIComponent(clave)}=${encodeURIComponent(v)}`);
  }
  return partes.filter(Boolean).join('&');
};
/**
 * comandos: { clave: [metodo, params] } → { clave: { result, total, next, error } }
 * Se parte en lotes de 50 y se reintenta si Bitrix está saturado.
 */
const bxLote = async (comandos) => {
  const url = (process.env.BITRIX_NOVONET_URL || '').replace(/\/+$/, '');
  if (!url) throw new Error('Webhook de Bitrix NOVONET no configurado');
  const claves = Object.keys(comandos);
  const out = {};
  for (let i = 0; i < claves.length; i += 50) {
    const lote = claves.slice(i, i + 50);
    const cmd = Object.fromEntries(lote.map((k) => [k, `${comandos[k][0]}?${aQuery(comandos[k][1] || {})}`]));
    let json;
    for (let intento = 1; ; intento++) {
      const res = await fetch(`${url}/batch.json`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ halt: 0, cmd }),
      });
      json = await res.json();
      const saturado = /QUERY_LIMIT_EXCEEDED|Too many requests/i.test(`${json.error || ''} ${JSON.stringify(json.result?.result_error || {})}`);
      if (!saturado || intento >= 5) break;
      await esperar(1000 * intento + Math.floor(Math.random() * 500));
    }
    if (json.error) throw new Error(`Bitrix [batch]: ${json.error} — ${json.error_description || ''}`);
    const r = json.result || {};
    for (const k of lote) {
      out[k] = { result: r.result?.[k], total: r.result_total?.[k], next: r.result_next?.[k], error: r.result_error?.[k] || null };
    }
  }
  return out;
};

const etapasCache = new Map();   // categoría → Map STATUS_ID → nombre
const cargarEtapas = async (categorias) => {
  const faltan = [...new Set(categorias.map(String))].filter((c) => !etapasCache.has(c));
  if (!faltan.length) return;
  const r = await bxLote(Object.fromEntries(faltan.map((c) => [`c${c}`, ['crm.dealcategory.stage.list', { id: c }]])));
  for (const c of faltan) {
    etapasCache.set(c, new Map((r[`c${c}`]?.result || []).map((e) => [String(e.STATUS_ID), String(e.NAME)])));
  }
};
const nombresEtapas = async (categoria) => { await cargarEtapas([categoria]); return etapasCache.get(String(categoria)) || new Map(); };

let usuariosCache = { ts: 0, mapa: new Map() };
const nombresUsuarios = async (idsBuscados) => {
  if (Date.now() - usuariosCache.ts > 30 * 60 * 1000) usuariosCache = { ts: Date.now(), mapa: new Map() };
  // Solo los responsables que aparecen, por ID (activos o no), en lotes
  const pedir = [...new Set(idsBuscados.map(String))].filter((id) => id && !usuariosCache.mapa.has(id));
  if (pedir.length) {
    const r = await bxLote(Object.fromEntries(pedir.map((id) => [`u${id}`, ['user.get', { ID: id }]])));
    for (const id of pedir) {
      const u = r[`u${id}`]?.result?.[0];
      usuariosCache.mapa.set(id, u ? `${u.NAME || ''} ${u.LAST_NAME || ''}`.trim() || `ID ${id}` : `ID ${id}`);
    }
  }
  return usuariosCache.mapa;
};

const trozos = (lista, n = 50) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

/** Map deal → { etapa (nombre), asesor (nombre), categoria } */
const infoDealsBitrix = async (ids, { max = 5000 } = {}) => {
  const grupos = trozos([...new Set(ids.map(String))].slice(0, max));
  const r = await bxLote(Object.fromEntries(grupos.map((g, i) => [`d${i}`, ['crm.deal.list', {
    filter: { ID: g }, select: ['ID', 'STAGE_ID', 'CATEGORY_ID', 'ASSIGNED_BY_ID'],
  }]])));
  const crudos = grupos.flatMap((_, i) => r[`d${i}`]?.result || []);
  await cargarEtapas(crudos.map((d) => String(d.CATEGORY_ID || 0)));
  const usuarios = await nombresUsuarios(crudos.map((d) => String(d.ASSIGNED_BY_ID)).filter(Boolean));
  const out = new Map();
  for (const d of crudos) {
    const etapas = etapasCache.get(String(d.CATEGORY_ID || 0)) || new Map();
    out.set(String(d.ID), {
      etapa: etapas.get(String(d.STAGE_ID)) || String(d.STAGE_ID || ''),
      asesor: usuarios.get(String(d.ASSIGNED_BY_ID)) || (d.ASSIGNED_BY_ID ? `ID ${d.ASSIGNED_BY_ID}` : null),
      categoria: String(d.CATEGORY_ID ?? ''),
    });
  }
  return out;
};

/**
 * Historial de etapas (crm.stagehistory.list) → Map deal → [{ etapa, categoria, t }].
 * Vuelta 1: las primeras 4 páginas (200 cambios) de cada grupo de 50 leads.
 * Vuelta 2: solo para los grupos con más de 200 cambios, el resto de páginas.
 * Todo en lotes de 50 consultas.
 */
const historialEtapas = async (ids, { max = 5000 } = {}) => {
  const grupos = trozos([...new Set(ids.map(String))].slice(0, max));
  const items = [];
  const totales = new Map();
  const pedir = async (paginas) => {
    const r = await bxLote(Object.fromEntries(paginas.map(({ gi, start }) => [`h${gi}_${start}`, ['crm.stagehistory.list', {
      entityTypeId: 2, filter: { OWNER_ID: grupos[gi] }, select: ['OWNER_ID', 'STAGE_ID', 'CATEGORY_ID', 'CREATED_TIME'], order: { ID: 'ASC' }, start,
    }]])));
    for (const { gi, start } of paginas) {
      const x = r[`h${gi}_${start}`];
      items.push(...(x?.result?.items || []));
      if (x?.total !== undefined) totales.set(gi, Number(x.total) || 0);
    }
  };
  await pedir(grupos.flatMap((_, gi) => [0, 50, 100, 150].map((start) => ({ gi, start }))));
  const resto = grupos.flatMap((_, gi) => {
    const paginas = [];
    for (let start = 200; start < (totales.get(gi) || 0) && start < 5000; start += 50) paginas.push({ gi, start });
    return paginas;
  });
  if (resto.length) await pedir(resto);

  await cargarEtapas(items.map((h) => String(h.CATEGORY_ID ?? 0)));
  const out = new Map();
  const vistos = new Set();
  for (const h of items) {
    const clave = `${h.OWNER_ID}|${h.STAGE_ID}|${h.CREATED_TIME}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    const cat = String(h.CATEGORY_ID ?? 0);
    const deal = String(h.OWNER_ID);
    if (!out.has(deal)) out.set(deal, []);
    out.get(deal).push({ etapa: (etapasCache.get(cat) || new Map()).get(String(h.STAGE_ID)) || String(h.STAGE_ID), categoria: cat, t: h.CREATED_TIME });
  }
  for (const h of out.values()) h.sort((a, b) => new Date(a.t) - new Date(b.t));
  return out;
};

/** Leads creados en el pipeline de cada empresa entre dos fechas (hora Ecuador), en 1 lote */
const leadsPorPipeline = async (desde, hasta) => {
  const empresas = Object.keys(DESTINOS);
  const cats = {};
  for (const e of empresas) cats[e] = (await resolverDestino(e)).categoria;
  const r = await bxLote(Object.fromEntries(empresas.map((e) => [`p${e}`, ['crm.deal.list', {
    filter: { CATEGORY_ID: cats[e], '>=DATE_CREATE': `${desde}T00:00:00-05:00`, '<=DATE_CREATE': `${hasta}T23:59:59-05:00` }, select: ['ID'],
  }]])));
  return Object.fromEntries(empresas.map((e) => [e, Number(r[`p${e}`]?.total ?? (r[`p${e}`]?.result || []).length) || 0]));
};

module.exports = { bxLote, infoDealsBitrix, leadsPorPipeline, historialEtapas, recibirBolsaLead, distribuir, distribuirPendientes, leerConfig, leerHorario, resumenPatron, DESTINOS, conectadosPorEmpresa, initBolsaLeadsCron, origenesDesdeBitrix };
