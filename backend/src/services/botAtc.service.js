// src/services/botAtc.service.js
// ============================================================
// BOT ATC (piloto) — en cada chat nuevo pregunta si el cliente quiere VENTAS o
// SERVICIO AL CLIENTE y escucha la conversacion durante N segundos (default 120).
// Al terminar, la IA lee TODO lo que escribio el cliente (texto, audio, imagen) —
// no se fia solo de que marque 1 o 2 — y recomienda:
//   ATC/SOPORTE      -> el cliente ya tiene servicio y busca soporte/facturacion/etc.
//   CONTACTO NUEVO   -> quiere contratar (o no se sabe): sigue el bot vendedor/asesor.
// Sin respuesta del cliente -> NO_DETECTADO (recomienda dejar en Contacto nuevo).
//
// Modos (modulo "Bot ATC"):
//   recomendar (default) -> solo registra la recomendacion. No envia plantilla,
//                           no mueve etapas y el reparto NO espera.
//   aplicar              -> si es ATC envia la plantilla de canales y mueve el
//                           deal a la etapa ATC; el reparto espera al bot.
// Durante la escucha el bot NO bloquea: el bot vendedor / asesor atiende normal.
// Nunca lanza errores hacia BaileysManager.
// ============================================================
'use strict';

const pool = require('../config/db');
const bot = require('./botVendedor.service');
const { bitrixCallNovonet } = require('./bitrix.service');
const poolErp = require('../config/dbErp');
const { lineasDeOtraInstancia } = require('../shared/waEstadoLineas');
const seguimientos = () => require('./botAtcSeguimientos.service');

const CATEGORIA = String(process.env.RECONCILIACION_BITRIX_CATEGORIA || '19');
const MAX_ANTIGUEDAD_MS = 5 * 60 * 1000;
const CACHE_MS = 30 * 1000;
const REENVIO_PLANTILLA_HORAS = 6;
const TARDE_MIN = 30; // tras NO_DETECTADO, aun se reconoce un ATC claro durante este tiempo

const CANALES_DEFECTO = `*CANALES DE ATENCIÓN NETLIFE*

*Línea Móvil:*
📲 0985970000
*Línea Fija:*
☎️ (02) 3920000
*Línea Whatsapp:*
🤳 0962992996 *ARA*
*Correo Electrónico:*
✉ soporte@netlife.ec
✉ atencionalcliente@netlife.ec
*Agendar Cita Virtual*
Agenda una cita para ser atendido por un asesor en línea 🧑🏻‍💻
https://www.netlife.ec/atencion-al-cliente/agendar-cita/`;

const DEFECTOS = {
  modo: 'recomendar',
  pregunta: '¡Hola! 👋 Gracias por escribir a *NETLIFE*.\nCuéntanos qué necesitas:\n\n*1* Quiero contratar internet (ventas)\n*2* Ya soy cliente (servicio al cliente)',
  plantilla: `Estimado cliente, este es un canal exclusivo de *ventas*. Para servicio al cliente comunícate por estos canales:\n\n${CANALES_DEFECTO}`,
  segundos: '120',
  reinicio_horas: '24',
  etapa_atc: 'ATC/SOPORTE',
  // Atencion a CONTACTO NUEVO: el bot escribe primero, desde su propia linea, a cada deal nuevo de NOVONET.
  // Escucha de chats que el cliente inicia (no escribe primero: no bloquea lineas).
  escucha_todas: 'false',   // true = todas las lineas de WABOT, no solo las encendidas en "Lineas"
  enviar_pregunta: 'true',  // false = no pregunta nada: solo lee lo que escribe el cliente y clasifica
  saliente_activo: 'false',
  // true = el bot SOLO envia el primer mensaje: no clasifica, no responde y no mueve
  // etapas. En las lineas salientes atiende una IA externa conectada a ese numero.
  solo_primer_mensaje: 'false',
  // Pregunta obligatoria "1 ventas / 2 servicio al cliente" (con Solo primer mensaje).
  // El cliente debe responder 1 o 2: con eso se activa el bot interno de esa línea y
  // este bot se calla con ese cliente por `silencio_dias`. Si responde otra cosa, se
  // le recuerda (máximo `recordatorios_max` veces).
  // Opciones y recordatorios: pools de versiones separadas por ---, siempre con 1 y 2.
  exigir_opcion: 'true',
  opciones_texto: `Responde solo con el número 👇
*1* Ventas – quiero contratar internet
*2* Servicio al cliente – ya soy cliente
---
Elige una opción y envíanos el número:
*1* Quiero contratar un plan
*2* Ya soy cliente y necesito ayuda
---
Para atenderte más rápido, escribe:
*1* si deseas contratar internet
*2* si ya tienes el servicio
---
¿En qué te ayudamos? Responde con el número 🙂
*1* Planes y contratación
*2* Soporte / servicio al cliente
---
Cuéntanos con un número:
*1* Ventas
*2* Servicio al cliente`,
  recordatorio_opcion: `¿Sigues ahí? 😊 Responde solo con el número:
*1* Ventas
*2* Servicio al cliente
---
Para ayudarte necesitamos que elijas una opción 👇
*1* Quiero contratar internet
*2* Ya soy cliente
---
Solo envíanos *1* o *2* y te atendemos enseguida:
*1* Contratar un plan
*2* Soporte de mi servicio
---
Te leemos 👀 ¿Qué necesitas?
*1* Ventas
*2* Servicio al cliente
---
Un último paso: escribe el número de tu opción.
*1* Planes nuevos
*2* Atención al cliente`,
  recordatorios_max: '4',   // veces que insiste
  recordatorio_seg: '30',   // segundos entre recordatorios sin respuesta
  ventana_min: '4',         // sin respuesta en estos minutos: silencio
  silencio_dias: '7',
  saliente_fuente: 'bolsa', // bolsa = pipeline Bolsa Leads | novonet = Contacto nuevo de NOVONET (recién creados) | contacto_nuevo = todos en Contacto nuevo de NOVONET y VELSA
  saliente_linea: '',
  saliente_inicio: '07:30',
  saliente_fin: '20:30',
  saliente_intervalo: '45',
  saliente_max: '600',
  saliente_pregunta: '¡Hola! 👋 Te escribimos de *NETLIFE* porque recibimos tu solicitud. ¿Buscas contratar internet o necesitas ayuda con un servicio que ya tienes? Cuéntanos en un mensaje 🙂',
  // Variaciones opcionales del primer mensaje, separadas por una linea con ---.
  // Si esta vacio se conserva saliente_pregunta para compatibilidad.
  saliente_variantes: `¡Hola! 👋 Te escribimos de *NETLIFE* porque recibimos tu solicitud. ¿Buscas contratar internet o necesitas ayuda con un servicio que ya tienes?
---
Hola 😊 Somos *NETLIFE*. Vimos que solicitaste información y queremos orientarte. ¿Deseas conocer nuestros planes o ya eres cliente y necesitas soporte?
---
¡Buen día! Te contactamos de *NETLIFE* por tu solicitud. Cuéntanos, ¿estás buscando un plan nuevo o necesitas ayuda con tu servicio actual?
---
Hola 👋 Gracias por tu interés en *NETLIFE*. Para ayudarte mejor, ¿quieres contratar internet o ya tienes el servicio y necesitas atención?
---
¡Hola! Recibimos tu solicitud en *NETLIFE*. ¿Te gustaría conocer opciones de internet o necesitas asistencia como cliente actual?
---
Hola, ¿cómo estás? 😊 Te escribimos de *NETLIFE*. Queremos saber si buscas contratar un servicio nuevo o si necesitas soporte con uno existente.
---
¡Hola! Somos del equipo de *NETLIFE*. Vimos tu solicitud y queremos ayudarte. ¿Buscas información para contratar o atención para tu servicio?
---
Buen día 👋 Te contactamos de *NETLIFE* por la solicitud que registraste. ¿Deseas un plan de internet o necesitas ayuda como cliente?
---
Hola 😊 Gracias por comunicarte con *NETLIFE*. ¿En qué podemos orientarte: contratación de internet o soporte para un servicio activo?
---
¡Hola! Te escribe el equipo de *NETLIFE*. Para dirigirte al área correcta, cuéntanos si buscas un plan nuevo o ayuda con tu servicio actual.
---
Hola 👋 Recibimos tu interés en *NETLIFE*. ¿Quieres conocer nuestros planes de internet o ya eres cliente y necesitas asistencia?
---
¡Buen día! Queremos atender tu solicitud de *NETLIFE*. ¿Se trata de una nueva contratación o de ayuda para un servicio que ya tienes?
---
Hola 😊 Te escribimos porque solicitaste información de *NETLIFE*. ¿Buscas internet para tu hogar o negocio, o necesitas soporte como cliente?
---
¡Hola! Gracias por interesarte en *NETLIFE*. Para continuar, indícanos si deseas contratar o si necesitas atención sobre un servicio activo.
---
Hola, te saludamos de *NETLIFE* 👋 Recibimos tu solicitud. ¿Quieres información de planes o necesitas ayuda con tu conexión actual?
---
¡Hola! 😊 Estamos revisando tu solicitud de *NETLIFE*. Cuéntanos brevemente si buscas contratar internet o resolver algo de tu servicio.
---
Buen día. Somos *NETLIFE* y queremos ayudarte con tu solicitud. ¿Te interesan nuestros planes o ya cuentas con el servicio y necesitas atención?
---
Hola 👋 Vimos tu solicitud de información. Para asignarte al equipo adecuado, ¿buscas contratar *NETLIFE* o necesitas soporte?
---
¡Hola! Te contactamos desde *NETLIFE*. ¿Tu consulta es para adquirir un plan nuevo o para recibir ayuda con un servicio existente?
---
Hola 😊 Nos llegó tu solicitud de *NETLIFE*. Dinos por favor si deseas conocer planes o si ya eres cliente y necesitas asistencia.
---
¡Buen día! Gracias por considerar *NETLIFE*. ¿Podrías contarnos si buscas una nueva instalación o ayuda con tu servicio actual?
---
Hola 👋 Queremos dar seguimiento a tu solicitud de *NETLIFE*. ¿Estás interesado en contratar internet o necesitas atención al cliente?
---
¡Hola! Somos del equipo de atención de *NETLIFE*. Para orientarte correctamente, ¿buscas un servicio nuevo o soporte para uno activo?
---
Hola 😊 Recibimos tus datos para brindarte información de *NETLIFE*. ¿Quieres contratar un plan o necesitas ayuda porque ya eres cliente?
---
¡Hola! Te escribimos por tu solicitud de internet con *NETLIFE*. ¿Deseas conocer una oferta nueva o atender un inconveniente de tu servicio?
---
Buen día 👋 Queremos ayudarte con tu consulta de *NETLIFE*. ¿Es sobre contratación de internet o sobre un servicio que ya utilizas?
---
Hola. Gracias por contactarnos 😊 Para continuar con tu solicitud de *NETLIFE*, cuéntanos si buscas contratar o necesitas soporte.
---
¡Hola! Nos comunicamos de *NETLIFE* para atender tu solicitud. ¿Te interesa instalar internet o necesitas asistencia con tu cuenta o servicio?
---
Hola 👋 Estamos listos para ayudarte con *NETLIFE*. ¿Tu consulta es por un plan nuevo o porque ya eres cliente y necesitas atención?
---
¡Buen día! Recibimos tu solicitud y queremos orientarte sin hacerte esperar. ¿Buscas contratar *NETLIFE* o necesitas ayuda con tu servicio actual?`,
  saliente_plantilla: 'true',
  confirmacion_ventas: '¡Genial! 😊 En breve un asesor de ventas te contacta para ayudarte con tu plan.',
  // Seguimientos automaticos (ver botAtcSeguimientos.service.js). Nacen apagados.
  seg_max: '100',
  seg_vl_activo: 'false',
  seg_vl_desde: 'asesor',
  seg_vl_etapas: 'VOLVER A LLAMAR',
  seg_vl_horas: '5',
  seg_vl_silencio_min: '60',
  seg_vl_mensajes: `Hola 👋 Te escribimos de *NETLIFE* para retomar tu consulta sobre internet. ¿Seguimos? Estamos listos para ayudarte 😊
---
¡Hola! Quedó pendiente tu solicitud de *NETLIFE*. ¿Te parece si la retomamos ahora? 🙂
---
Hola 😊 Queremos ayudarte a completar tu consulta de internet con *NETLIFE*. ¿Tienes un momento para continuar?`,
  seg_gd_activo: 'false',
  seg_gd_desde: 'asesor',
  seg_gd_etapas: 'GESTIÓN DIARIA',
  seg_gd_espera_min: '60',
  seg_gd_ventana_horas: '24',
  seg_gd_mensajes: `Hola 😊 Como quedamos, te escribimos de *NETLIFE* para retomar tu solicitud de internet. ¿Podemos continuar?
---
¡Hola! 👋 Te contactamos según lo acordado para seguir con tu plan de *NETLIFE*. ¿Es un buen momento?
---
Hola, ¿cómo estás? Retomamos lo que conversamos sobre tu servicio de *NETLIFE*. Cuéntanos cuándo te queda bien continuar 🙂`,
};

// ─── Tablas ──────────────────────────────────────────────────────────────────
let tablasListas = null;
function asegurarTablas() {
  if (!tablasListas) {
    tablasListas = pool.query(`
      CREATE TABLE IF NOT EXISTS public.batc_config (
        clave TEXT PRIMARY KEY, valor TEXT, actualizado_por TEXT, actualizado_en TIMESTAMPTZ DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS public.batc_lineas (
        line_id UUID PRIMARY KEY, activo BOOLEAN NOT NULL DEFAULT FALSE,
        horario_inicio TEXT, horario_fin TEXT, actualizado_por TEXT, actualizado_en TIMESTAMPTZ DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS public.batc_sesiones (
        id BIGSERIAL PRIMARY KEY,
        conversation_id UUID NOT NULL,
        line_id UUID NOT NULL,
        telefono TEXT,
        estado TEXT NOT NULL DEFAULT 'PENDIENTE',   -- PENDIENTE | ATC | VENTAS | NO_DETECTADO
        metodo TEXT,                                -- numero | palabra | ia | tiempo
        respuesta TEXT,
        repreguntado BOOLEAN NOT NULL DEFAULT FALSE,
        bitrix_id TEXT,
        etapa_objetivo TEXT,
        etapa_anterior TEXT,
        etapa_estado TEXT,                          -- pendiente | hecho | sin_deal | omitido | error
        etapa_detalle TEXT,
        etapa_intentos INT NOT NULL DEFAULT 0,
        plantilla_en TIMESTAMPTZ,
        inicio TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resuelto_en TIMESTAMPTZ);
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS textos JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS recomendacion TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS confianza TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS motivo TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS modo TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS jid TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'entrante';
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS enviado_en TIMESTAMPTZ;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS ultimo_cliente_en TIMESTAMPTZ;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS respuesta_bot_en TIMESTAMPTZ;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS opcion TEXT;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS opcion_en TIMESTAMPTZ;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS recordatorios INT NOT NULL DEFAULT 0;
      ALTER TABLE public.batc_sesiones ADD COLUMN IF NOT EXISTS recordatorio_en TIMESTAMPTZ;
      ALTER TABLE public.batc_sesiones ALTER COLUMN conversation_id DROP NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS batc_sesiones_saliente_deal_idx ON public.batc_sesiones (bitrix_id) WHERE origen = 'saliente';
      CREATE UNIQUE INDEX IF NOT EXISTS batc_sesiones_bolsa_deal_idx ON public.batc_sesiones (bitrix_id) WHERE origen = 'bolsa';
      CREATE INDEX IF NOT EXISTS batc_sesiones_conv_idx ON public.batc_sesiones (conversation_id, inicio DESC);
      CREATE INDEX IF NOT EXISTS batc_sesiones_estado_idx ON public.batc_sesiones (estado, inicio);
    `).catch((e) => { tablasListas = null; throw e; });
  }
  return tablasListas;
}

// ─── Configuracion ───────────────────────────────────────────────────────────
let cfgCache = null; let cfgEn = 0;
async function leerConfig(sinCache = false) {
  if (!sinCache && cfgCache && Date.now() - cfgEn < CACHE_MS) return cfgCache;
  await asegurarTablas();
  const { rows } = await pool.query('SELECT clave, valor FROM public.batc_config');
  const cfg = { ...DEFECTOS };
  for (const r of rows) if (r.clave in DEFECTOS && r.valor !== null) cfg[r.clave] = r.valor;
  cfg.segundosN = Math.min(600, Math.max(30, parseInt(cfg.segundos, 10) || 90));
  cfg.aplicar = cfg.modo === 'aplicar';
  cfg.salienteActivo = cfg.saliente_activo === 'true';
  cfg.soloPrimero = cfg.salienteActivo && cfg.solo_primer_mensaje === 'true';
  cfg.escuchaTodas = cfg.escucha_todas === 'true';
  cfg.enviarPregunta = cfg.enviar_pregunta !== 'false';
  // Pausa por línea: 0 = sin pausa (envía apenas entra el lead). Antes el mínimo era 20 s.
  { const n = parseInt(cfg.saliente_intervalo, 10); cfg.salienteIntervalo = Math.min(600, Math.max(0, Number.isFinite(n) ? n : 45)); }
  cfg.salienteMax = Math.max(1, parseInt(cfg.saliente_max, 10) || 600);
  cfg.exigirOpcion = cfg.soloPrimero && cfg.exigir_opcion !== 'false';
  { const n = parseInt(cfg.recordatorios_max, 10); cfg.recordatoriosMax = Math.min(10, Math.max(0, Number.isFinite(n) ? n : 4)); }
  cfg.recordatorioSeg = Math.min(300, Math.max(15, parseInt(cfg.recordatorio_seg, 10) || 30));
  cfg.ventanaMin = Math.min(60, Math.max(1, parseInt(cfg.ventana_min, 10) || 4));
  cfg.silencioDias = Math.min(30, Math.max(1, parseInt(cfg.silencio_dias, 10) || 7));
  // Días en los que no se repite el primer mensaje a un mismo cliente.
  cfg.diasSinRepetir = cfg.soloPrimero ? cfg.silencioDias : 1;
  cfg.reinicioN = Math.min(24 * 30, Math.max(1, parseInt(cfg.reinicio_horas, 10) || 24));
  // saliente_linea admite varias lineas separadas por coma: el bot alterna entre ellas.
  cfg.salienteLineas = String(cfg.saliente_linea || '').split(',').map((x) => x.trim()).filter(Boolean);
  cfgCache = cfg; cfgEn = Date.now();
  return cfg;
}
async function guardarConfig(valores, usuario) {
  await asegurarTablas();
  for (const [clave, valor] of Object.entries(valores || {})) {
    if (!(clave in DEFECTOS)) continue;
    await pool.query(
      `INSERT INTO public.batc_config (clave, valor, actualizado_por, actualizado_en) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = NOW()`,
      [clave, String(valor ?? ''), usuario || null]);
  }
  cfgEn = 0;
}

// ─── Lineas activas ──────────────────────────────────────────────────────────
let lineas = new Map(); let lineasEn = 0;
async function lineaActiva(lineId) {
  if (Date.now() - lineasEn > CACHE_MS) {
    try {
      await asegurarTablas();
      const { rows } = await pool.query('SELECT line_id::text AS id, horario_inicio, horario_fin FROM public.batc_lineas WHERE activo = TRUE');
      lineas = new Map(rows.map((r) => [r.id, r]));
    } catch (e) { console.error('[BOT-ATC] no se pudieron leer las lineas:', e.message); }
    lineasEn = Date.now();
  }
  const l = lineas.get(String(lineId));
  return !!l && bot.enHorario(l.horario_inicio, l.horario_fin);
}
const hayLineasActivas = async () => { await lineaActiva('-'); return lineas.size > 0; };
function invalidarLineas() { lineasEn = 0; }

// ─── Clasificacion ───────────────────────────────────────────────────────────
const normalizar = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();

const RE_UNO = /^(1|uno|opcion 1|la 1|el 1|ventas?|1 ventas?)$/;
const RE_DOS = /^(2|dos|opcion 2|la 2|el 2|2 servicio al cliente|servicio al cliente)$/;
const RE_ATC = /\b(ya soy cliente|soy cliente|ya tengo (el |un |mi )?(servicio|internet|plan)|mi servicio|servicio al cliente|atencion al cliente|soporte|factura|facturacion|estado de cuenta|no tengo internet|sin internet|sin servicio|sin senal|no (me )?funciona|se fue el internet|se cayo|corte|cortaron|suspendid|reclamo|queja|visita tecnica|tecnico|cancelar (el |mi )?servicio|dar de baja|darme de baja|anular|traslado|mudanza|cambio de domicilio|contrasena|clave del wifi|reactivar|reconexion|intermitente|lentitud)\b/;
const RE_VENTAS = /\b(contratar|contrato nuevo|planes?|precios?|costos?|cuanto (cuesta|vale|sale|es)|informacion|info|instalar|instalacion|cobertura|promocion|promo|quiero internet|adquirir|nuevo servicio|me interesa)\b/;

// Devuelve 'ATC' | 'VENTAS' | null (no se sabe con palabras)
function clasificarRapido(texto) {
  const t = normalizar(texto);
  if (!t) return null;
  if (RE_UNO.test(t)) return { tipo: 'VENTAS', metodo: 'numero' };
  if (RE_DOS.test(t)) return { tipo: 'ATC', metodo: 'numero' };
  const atc = RE_ATC.test(t); const ven = RE_VENTAS.test(t);
  if (atc && !ven) return { tipo: 'ATC', metodo: 'palabra' };
  if (ven && !atc) return { tipo: 'VENTAS', metodo: 'palabra' };
  return null;
}

// Lee toda la conversacion de la ventana y recomienda la etapa.
// Devuelve { etapa: 'ATC/SOPORTE'|'CONTACTO NUEVO', confianza, motivo, modelo }.
async function evaluarIA(transcripcion) {
  const r = await bot.llamarClasificador([
    { role: 'system', content:
      'Auditas chats que llegan a la linea de VENTAS de NETLIFE (internet de fibra en Ecuador). ' +
      'Al inicio el bot le pregunto si busca contratar internet o si necesita ayuda con un servicio que ya tiene. ' +
      'NO te fies solo de un numero (1 o 2) o de una palabra suelta: juzga por lo que el cliente ESCRIBE o DICE en toda la conversacion.\n' +
      'ATC/SOPORTE = ya tiene el servicio y busca soporte tecnico, facturacion, pagos de su cuenta, fallas, cortes, reclamos, ' +
      'cambio de plan de su servicio actual, traslado, cancelacion o datos de su contrato.\n' +
      'CONTACTO NUEVO = quiere contratar, conocer planes, precios, cobertura o instalar un servicio nuevo, o no hay forma de saberlo.\n' +
      'Responde SOLO JSON: {"etapa":"ATC/SOPORTE" o "CONTACTO NUEVO","confianza":"alta"|"media"|"baja","motivo":"maximo 15 palabras en espanol"}' },
    { role: 'user', content: transcripcion.slice(-3500) },
  ]);
  const m = /\{[\s\S]*\}/.exec(r.texto || '');
  const j = m ? JSON.parse(m[0]) : {};
  const etapa = /ATC|SOPORTE/i.test(j.etapa || '') ? 'ATC/SOPORTE' : 'CONTACTO NUEVO';
  return { etapa, confianza: ['alta', 'media', 'baja'].includes(j.confianza) ? j.confianza : 'media', motivo: String(j.motivo || '').slice(0, 200), modelo: r.modelo };
}

// Texto del mensaje (transcribe audios y describe imagenes).
async function textoDelMensaje(manager, lineId, msg, text, msgType) {
  const m = msg.message?.ephemeralMessage?.message || msg.message?.viewOnceMessageV2?.message || msg.message || {};
  try {
    if (msgType === 'audio' && m.audioMessage) {
      return await bot.transcribirAudio(await manager._bajarMedia(lineId, msg), m.audioMessage.mimetype || 'audio/ogg') || '';
    }
    if (msgType === 'image' && m.imageMessage) {
      const cap = m.imageMessage.caption || '';
      const d = await bot.describirImagen(await manager._bajarMedia(lineId, msg), m.imageMessage.mimetype || 'image/jpeg', cap).catch(() => '');
      return `${cap} [imagen: ${d}]`.trim();
    }
  } catch (e) { console.error(`[BOT-ATC] linea ${lineId}: no pude procesar ${msgType}:`, e.message); }
  return String(text || '').trim();
}

// ─── Bitrix ──────────────────────────────────────────────────────────────────
function normalizarTelefono(valor) {
  let d = String(valor || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '593' + d.slice(1);
  else if (d.length === 9 && d.startsWith('9')) d = '593' + d;
  return /^593\d{9}$/.test(d) ? d : null;
}

let etapasCache = null; let etapasEn = 0;
const etapasPorCat = new Map();
async function etapasBitrix(categoria = CATEGORIA) {
  const c = etapasPorCat.get(String(categoria));
  if (c && Date.now() - c.en < 10 * 60 * 1000) return c.lista;
  const r = await bitrixCallNovonet('crm.dealcategory.stage.list', { id: categoria });
  const lista = (r.result || []).map((e) => ({ id: e.STATUS_ID, nombre: e.NAME, orden: Number(e.SORT) || 0 }));
  etapasPorCat.set(String(categoria), { lista, en: Date.now() });
  return lista;
}
void etapasCache; void etapasEn;
const mismoNombre = (a, b) => normalizar(a) === normalizar(b);

// Deal reciente (3 dias) de NOVONET para ese telefono.
async function buscarDeal(telefono) {
  const local = '0' + telefono.slice(3);
  const r = await bitrixCallNovonet('crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'PHONE', values: [`+${telefono}`, telefono, local] });
  const contactos = r.result?.CONTACT || [];
  const desde = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  let mejor = null;
  for (const c of contactos.slice(0, 5)) {
    const d = await bitrixCallNovonet('crm.deal.list', {
      filter: { CONTACT_ID: c, '>=DATE_CREATE': desde },
      order: { ID: 'DESC' }, select: ['ID', 'STAGE_ID', 'CATEGORY_ID', 'DATE_CREATE'],
    });
    for (const deal of d.result || []) if (!mejor || Number(deal.ID) > Number(mejor.ID)) mejor = deal;
  }
  return mejor;
}

async function telefonoDelDeal(bitrixId) {
  const d = (await bitrixCallNovonet('crm.deal.get', { id: bitrixId })).result;
  if (!d?.CONTACT_ID) return null;
  const c = (await bitrixCallNovonet('crm.contact.get', { id: d.CONTACT_ID })).result;
  for (const p of c?.PHONE || []) { const t = normalizarTelefono(p.VALUE); if (t) return t; }
  return null;
}

// El webhook genérico de Bitrix ya guarda el teléfono del lead en PostgreSQL.
// La Bolsa lo reutiliza para no pedir crm.contact.get por cada lead; si el
// webhook aún no llegó o la tabla no está disponible, el flujo remoto sigue.
async function telefonoLocalBolsa(bitrixId, db = poolErp) {
  try {
    const { rows } = await db.query(
      `SELECT phone FROM bitrix_webhook_leads
        WHERE bitrix_id::text = $1 AND NULLIF(BTRIM(phone), '') IS NOT NULL
        ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
      [String(bitrixId)]
    );
    return normalizarTelefono(rows[0]?.phone) || null;
  } catch {
    return null;
  }
}

// Intenta mover el deal de la sesion a su etapa objetivo. Se reintenta desde el timer.
async function moverEtapa(sesionId) {
  const { rows } = await pool.query('SELECT * FROM public.batc_sesiones WHERE id = $1', [sesionId]);
  const s = rows[0];
  if (!s || s.etapa_estado !== 'pendiente') return;
  const fin = (estado, detalle, extra = {}) => pool.query(
    `UPDATE public.batc_sesiones SET etapa_estado = $2, etapa_detalle = $3, etapa_intentos = etapa_intentos + 1,
            bitrix_id = COALESCE($4, bitrix_id), etapa_anterior = COALESCE($5, etapa_anterior) WHERE id = $1`,
    [s.id, estado, String(detalle || '').slice(0, 300), extra.bitrixId || null, extra.anterior || null]);
  try {
    if (!s.telefono) return fin('sin_deal', 'El chat no tiene un teléfono válido');
    const deal = await buscarDeal(s.telefono);
    if (!deal) {
      // Bitrix puede tardar en crear el deal: se reintenta (hasta 5 veces, 1 por minuto).
      if (s.etapa_intentos + 1 < 5) return pool.query('UPDATE public.batc_sesiones SET etapa_intentos = etapa_intentos + 1, etapa_detalle = $2 WHERE id = $1', [s.id, 'Esperando que Bitrix cree el deal']);
      return fin('sin_deal', 'No se encontró un deal reciente con ese teléfono');
    }
    // Etapa ATC del pipeline donde esta el deal (NOVONET "ATC/SOPORTE", VELSA "ATC", ...).
    const etapas = await etapasBitrix(deal.CATEGORY_ID || CATEGORIA);
    const destino = etapas.find((e) => mismoNombre(e.nombre, s.etapa_objetivo)) || etapas.find((e) => /^atc\b/.test(normalizar(e.nombre)));
    if (!destino) return fin('error', `No existe la etapa "${s.etapa_objetivo}" en ese pipeline`, { bitrixId: deal.ID });
    const actual = etapas.find((e) => e.id === deal.STAGE_ID);
    const cfg = await leerConfig();
    const desdeValida = actual && (normalizar(actual.nombre).startsWith('contacto nuevo') || normalizar(actual.nombre).startsWith('lector lead'));
    if (actual?.id === destino.id) return fin('hecho', `Ya estaba en ${destino.nombre}`, { bitrixId: deal.ID, anterior: actual.nombre });
    if (!desdeValida) {
      return fin('omitido', `El deal ya estaba en ${actual?.nombre || deal.STAGE_ID}; no se movió`, { bitrixId: deal.ID, anterior: actual?.nombre });
    }
    await bitrixCallNovonet('crm.deal.update', { id: deal.ID, fields: { STAGE_ID: destino.id } });
    await bitrixCallNovonet('crm.timeline.comment.add', { fields: {
      ENTITY_ID: deal.ID, ENTITY_TYPE: 'deal',
      COMMENT: `🤖 Bot ATC: ${s.estado === 'ATC' ? 'el cliente pidió servicio al cliente; se le enviaron los canales de ATC' : `sin respuesta del cliente en ${cfg.segundosN} s`}. Etapa: ${destino.nombre}.` } }).catch(() => {});
    await fin('hecho', `Movido a ${destino.nombre}`, { bitrixId: deal.ID, anterior: actual.nombre });
    console.log(`[BOT-ATC] deal ${deal.ID} -> ${destino.nombre}`);
  } catch (e) {
    console.error(`[BOT-ATC] sesion ${s.id}: no se pudo mover la etapa:`, e.message);
    if (s.etapa_intentos + 1 >= 5) await fin('error', e.message);
    else await pool.query('UPDATE public.batc_sesiones SET etapa_intentos = etapa_intentos + 1, etapa_detalle = $2 WHERE id = $1', [s.id, e.message.slice(0, 300)]);
  }
}

// ─── WhatsApp ────────────────────────────────────────────────────────────────
async function enviar(manager, lineId, remoteJid, texto, extra = {}) {
  const r = await manager.sendText(lineId, remoteJid, texto);
  if (r?.key?.id) {
    await pool.query(`UPDATE messages SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb WHERE wa_msg_id = $1`, [r.key.id, JSON.stringify({ bot_atc: true, ...extra })]).catch(() => {});
  }
  return r;
}

// Cola por conversacion (un mensaje a la vez).
const colas = new Map();
function enCola(clave, tarea) {
  const sig = (colas.get(clave) || Promise.resolve()).then(tarea).catch((e) => console.error('[BOT-ATC]', e.message));
  colas.set(clave, sig);
  sig.finally(() => { if (colas.get(clave) === sig) colas.delete(clave); });
  return sig;
}

// Guarda lo que dijo el cliente (audio transcrito, imagen descrita) para evaluarlo al final.
async function guardarTexto(sesionId, ctx) {
  const t = await textoDelMensaje(ctx.manager, ctx.lineId, ctx.msg, ctx.text, ctx.msgType);
  const etiqueta = ctx.msgType === 'audio' ? '[audio] ' : (ctx.msgType === 'image' ? '[imagen] ' : '');
  if (!t) return;
  await pool.query(
    `UPDATE public.batc_sesiones SET textos = textos || $2::jsonb, ultimo_cliente_en = NOW() WHERE id = $1`,
    [sesionId, JSON.stringify([{ en: new Date().toISOString(), texto: (etiqueta + t).slice(0, 1000) }])]);
}

/**
 * Llamado por BaileysManager antes del bot vendedor. Devuelve true solo cuando el
 * bot ATC envia la pregunta inicial (ese mensaje no lo responde el bot vendedor).
 * Durante la escucha devuelve false: el bot vendedor / asesor atienden normal.
 */
// Una versión al azar de un pool separado por ---.
function alAzar(pool) {
  const v = String(pool || '').split(/^\s*---+\s*$/m).map((x) => x.trim()).filter(Boolean);
  return v.length ? v[Math.floor(Math.random() * v.length)] : '';
}

// "1" o "2" aunque venga con adornos: "1.", "*2*", "1️⃣", " 2 ".
function leerOpcion(texto) {
  const t = String(texto || '').replace(/[\uFE0F\u20E3*_.,;:)(\-\s]/g, '');
  return t === '1' || t === '2' ? t : null;
}

// Con la pregunta obligatoria: si el cliente responde 1 o 2 se registra y el bot se calla;
// si responde otra cosa se le recuerda que conteste con el número (con tope).
async function exigirOpcion(ctx, cfg) {
  const { lineId, conv, remoteJid } = ctx;
  const tel = normalizarTelefono(conv.wa_number);
  const { rows } = await pool.query(
    `SELECT id, opcion, recordatorios FROM public.batc_sesiones
      WHERE origen IN ('saliente', 'bolsa') AND enviado_en > NOW() - ($4 || ' days')::interval
        AND (conversation_id = $2 OR telefono = $3) AND (line_id = $1 OR $5::boolean)
      ORDER BY enviado_en DESC LIMIT 1`, [lineId, conv.id, tel, String(cfg.silencioDias), cfg.salienteLineas.length > 1]);
  const s = rows[0];
  if (!s || s.opcion) return; // sin mensaje del bot, o ya eligió: silencio
  const opcion = leerOpcion(ctx.text);
  if (opcion) {
    await pool.query(
      `UPDATE public.batc_sesiones SET opcion = $2, opcion_en = NOW(), conversation_id = COALESCE(conversation_id, $3), jid = COALESCE(jid, $4),
              etapa_detalle = $5 WHERE id = $1 AND opcion IS NULL`,
      [s.id, opcion, conv.id, remoteJid, opcion === '1' ? 'Respondió 1: ventas' : 'Respondió 2: servicio al cliente']);
    return;
  }
  if (s.recordatorios >= cfg.recordatoriosMax || !String(cfg.recordatorio_opcion || '').trim()) return;
  // Un solo recordatorio por ráfaga de mensajes (el cliente puede escribir varias líneas seguidas),
  // y solo dentro de la ventana: pasada, el bot ya se calló con este cliente.
  const { rows: toca } = await pool.query(
    `UPDATE public.batc_sesiones SET recordatorios = recordatorios + 1, recordatorio_en = NOW()
      WHERE id = $1 AND opcion IS NULL AND recordatorios < $2 AND enviado_en > NOW() - ($3 || ' minutes')::interval
        AND (recordatorio_en IS NULL OR recordatorio_en < NOW() - INTERVAL '20 seconds') RETURNING id`,
    [s.id, cfg.recordatoriosMax, String(cfg.ventanaMin)]);
  if (!toca.length) return;
  enCola(conv.id, () => enviar(ctx.manager, lineId, remoteJid, alAzar(cfg.recordatorio_opcion))
    .catch((e) => console.error('[BOT-ATC] no se pudo enviar el recordatorio 1/2:', e.message)));
}

// Primer mensaje + las opciones 1/2 cuando la pregunta es obligatoria
// (si la versión ya trae "*1*" y "*2*", no se repiten).
function conOpciones(texto, cfg) {
  const op = cfg.exigirOpcion ? alAzar(cfg.opciones_texto) : '';
  if (!op) return texto;
  if (/\*1\*/.test(texto) && /\*2\*/.test(texto)) return texto;
  return `${texto}\n\n${op}`;
}

// Sin respuesta: cada `recordatorioSeg` se le recuerda elegir 1 o 2, hasta `recordatoriosMax`
// veces y solo dentro de `ventanaMin`. Pasada la ventana el bot se calla con ese cliente por
// `silencio_dias` (no se le vuelve a escribir: ver diasSinRepetir).
async function recordatoriosTick(cfg) {
  if (!cfg.exigirOpcion || !cfg.recordatoriosMax || !String(cfg.recordatorio_opcion || '').trim()) return;
  const { rows } = await pool.query(
    `UPDATE public.batc_sesiones SET recordatorios = recordatorios + 1, recordatorio_en = NOW()
      WHERE id IN (
        SELECT id FROM public.batc_sesiones
         WHERE origen IN ('saliente', 'bolsa') AND estado = 'ENVIADO' AND opcion IS NULL
           AND enviado_en > NOW() - ($1 || ' minutes')::interval AND recordatorios < $2
           AND COALESCE(recordatorio_en, enviado_en) < NOW() - ($3 || ' seconds')::interval
           AND line_id::text = ANY($4::text[])
         ORDER BY enviado_en LIMIT 20 FOR UPDATE SKIP LOCKED)
      RETURNING id, line_id::text AS line_id, COALESCE(jid, telefono) AS destino, bitrix_id`,
    [String(cfg.ventanaMin), cfg.recordatoriosMax, String(cfg.recordatorioSeg), cfg.salienteLineas]);
  for (const s of rows) {
    if (!s.destino || gestor?.getStatus?.(s.line_id) !== 'connected') continue;
    try { await enviar(gestor, s.line_id, s.destino, alAzar(cfg.recordatorio_opcion)); }
    catch (e) { console.error(`[BOT-ATC] recordatorio 1/2 al deal ${s.bitrix_id}:`, e.message); }
  }
  // Quien no respondió en la ventana queda marcado: el bot ya no le escribe por silencio_dias.
  await pool.query(
    `UPDATE public.batc_sesiones SET etapa_detalle = $2
      WHERE origen IN ('saliente', 'bolsa') AND estado = 'ENVIADO' AND opcion IS NULL AND etapa_detalle IS NULL
        AND enviado_en < NOW() - ($1 || ' minutes')::interval AND enviado_en > NOW() - INTERVAL '1 day'`,
    [String(cfg.ventanaMin), `Sin respuesta 1/2 en ${cfg.ventanaMin} min: bot en silencio ${cfg.silencioDias} días`]).catch(() => {});
}

async function atenderSiAplica(ctx) {
  const { lineId, msg, conv, remoteJid } = ctx;
  try {
    // Conserva siempre el manager que realmente recibió el mensaje. En despliegues
    // con procesos separados evita que la evaluación tenga un gestor obsoleto.
    if (ctx.manager) gestor = ctx.manager;
    if (!conv?.id || !remoteJid || remoteJid.endsWith('@g.us') || remoteJid.endsWith('@broadcast')) return false;
    const ts = Number(msg?.messageTimestamp || 0) * 1000;
    if (ts && Date.now() - ts > MAX_ANTIGUEDAD_MS) return false;
    const cfg = await leerConfig();

    // Solo primer mensaje: en las lineas salientes responde la IA externa, asi que aqui
    // callan el bot vendedor y los flujos. En las demas lineas el bot ATC no interviene.
    if (cfg.soloPrimero) {
      if (!cfg.salienteLineas.includes(String(lineId))) return false;
      if (cfg.exigirOpcion) await exigirOpcion(ctx, cfg);
      return true;
    }

    // Respuesta a un mensaje que el bot envio a un deal de Contacto nuevo (linea saliente).
    if (cfg.salienteLineas.includes(String(lineId))) {
      const tel = normalizarTelefono(conv.wa_number);
      const { rows: sal } = await pool.query(
        `SELECT * FROM public.batc_sesiones
          WHERE origen IN ('saliente', 'bolsa') AND line_id = $1 AND enviado_en > NOW() - INTERVAL '24 hours'
            AND (conversation_id = $2 OR (conversation_id IS NULL AND telefono = $3))
          ORDER BY enviado_en DESC LIMIT 1`, [lineId, conv.id, tel]);
      const s = sal[0];
      if (s) {
        if (!s.conversation_id) await pool.query('UPDATE public.batc_sesiones SET conversation_id = $2, jid = $3 WHERE id = $1', [s.id, conv.id, remoteJid]);
        if (s.estado === 'PENDIENTE' || s.estado === 'NO_DETECTADO') {
          // Respuesta (aunque llegue tarde): se guarda y se evalua en cuanto el cliente termina de escribir.
          if (s.estado === 'NO_DETECTADO') await pool.query(`UPDATE public.batc_sesiones SET estado = 'PENDIENTE' WHERE id = $1 AND estado = 'NO_DETECTADO'`, [s.id]);
          enCola(conv.id, () => guardarTexto(s.id, ctx));
          return true;
        }
        if (s.estado === 'EVALUANDO') { enCola(conv.id, () => guardarTexto(s.id, ctx)); return true; }
        if (s.estado === 'ATC') {
          if (!s.plantilla_en || Date.now() - new Date(s.plantilla_en).getTime() > REENVIO_PLANTILLA_HORAS * 3600 * 1000) {
            enCola(conv.id, async () => {
              await enviar(ctx.manager, lineId, remoteJid, cfg.plantilla);
              await pool.query('UPDATE public.batc_sesiones SET plantilla_en = NOW() WHERE id = $1', [s.id]);
            });
          }
          return true;
        }
        return false; // VENTAS: sigue el bot vendedor de la linea (si lo tiene) o el asesor
      }
    }

    if (!(cfg.escuchaTodas ? true : await lineaActiva(lineId))) return false;

    const { rows } = await pool.query(
      `SELECT * FROM public.batc_sesiones WHERE conversation_id = $1 AND inicio > NOW() - ($2 || ' hours')::interval
        ORDER BY inicio DESC LIMIT 1`, [conv.id, String(cfg.reinicioN)]);
    const s = rows[0];

    if (s?.estado === 'PENDIENTE') { enCola(conv.id, () => guardarTexto(s.id, ctx)); return false; }
    if (s?.estado === 'ATC' && s.modo === 'aplicar') {
      // Cliente de ATC que sigue escribiendo: se le recuerda la plantilla (1 vez cada 6 h).
      if (!s.plantilla_en || Date.now() - new Date(s.plantilla_en).getTime() > REENVIO_PLANTILLA_HORAS * 3600 * 1000) {
        enCola(conv.id, async () => {
          await enviar(ctx.manager, lineId, remoteJid, cfg.plantilla);
          await pool.query('UPDATE public.batc_sesiones SET plantilla_en = NOW() WHERE id = $1', [s.id]);
        });
      }
      return true;
    }
    if (s) return false; // ya evaluado: no interviene

    // Sin sesion: ¿es un chat nuevo? (sin mensajes previos en las ultimas N horas)
    const prev = await pool.query(
      `SELECT 1 FROM messages WHERE conversation_id = $1 AND (wa_msg_id IS DISTINCT FROM $2)
          AND timestamp > NOW() - ($3 || ' hours')::interval LIMIT 1`,
      [conv.id, msg?.key?.id || null, String(cfg.reinicioN)]);
    if (prev.rows.length) return false; // chat en curso: el piloto no interviene

    const ins = await pool.query(
      `INSERT INTO public.batc_sesiones (conversation_id, line_id, telefono, modo, jid, origen) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [conv.id, lineId, normalizarTelefono(conv.wa_number), cfg.aplicar ? 'aplicar' : 'recomendar', remoteJid, cfg.enviarPregunta ? 'entrante' : 'escucha']);
    const nueva = ins.rows[0];
    if (!cfg.enviarPregunta) {
      // Modo escucha: no escribe nada; el asesor / bot vendedor atienden y el bot solo clasifica.
      enCola(conv.id, () => guardarTexto(nueva.id, ctx));
      return false;
    }
    enCola(conv.id, async () => {
      await guardarTexto(nueva.id, ctx);
      await enviar(ctx.manager, lineId, remoteJid, cfg.pregunta);
    });
    return true;
  } catch (e) {
    console.error(`[BOT-ATC] linea ${lineId}:`, e.message);
    return false;
  }
}

// Al vencer la ventana: evalua toda la conversacion y registra la recomendacion.
async function evaluar(s, cfg) {
  const { rows: tomada } = await pool.query(
    `UPDATE public.batc_sesiones SET estado = 'EVALUANDO' WHERE id = $1 AND estado = 'PENDIENTE' RETURNING textos`, [s.id]);
  if (!tomada.length) return;
  const textos = tomada[0].textos || [];
  // Lo que respondio el bot vendedor / asesor en la ventana (contexto para la IA).
  const { rows: salidas } = await pool.query(
    `SELECT content, timestamp, COALESCE(metadata->>'bot_atc', '') = 'true' AS atc FROM messages
      WHERE conversation_id = $1 AND direction = 'out' AND timestamp >= $2 ORDER BY timestamp LIMIT 20`,
    [s.conversation_id, s.inicio]);
  const lineas = [
    ...textos.map((t) => ({ en: new Date(t.en).getTime(), l: `Cliente: ${t.texto}` })),
    ...salidas.filter((m) => m.content).map((m) => ({ en: new Date(m.timestamp).getTime(), l: `${m.atc ? 'Bot' : 'Asesor/bot ventas'}: ${String(m.content).slice(0, 300)}` })),
  ].sort((a, b) => a.en - b.en).map((x) => x.l);
  const respuesta = textos.map((t) => t.texto).join(' | ');

  let estado; let rec;
  const saliente = s.origen === 'saliente' || s.origen === 'bolsa';
  const escucha = s.origen === 'escucha';
  // Escucha: no hubo pregunta, asi que basta con que el cliente diga algo util (no solo un saludo / texto del anuncio).
  const RE_VACIO = /^(hola|holi|buenas?|buen(os)? (dias|tardes|noches)|ok|si|gracias|saludos|info|informacion|quiero (mas )?informacion|hola quiero (mas )?informacion|me interesa|precio|precios)$/;
  const sinNada = escucha
    && textos.every((t) => !normalizar(t.texto) || RE_VACIO.test(normalizar(t.texto)))
    && clasificarRapido(respuesta)?.tipo !== 'ATC';
  if (saliente ? textos.length === 0 : (escucha ? sinNada : (textos.length <= 1 && clasificarRapido(respuesta)?.tipo !== 'ATC'))) {
    // Solo el primer mensaje (saludo o anuncio) y no respondio la pregunta.
    estado = 'NO_DETECTADO';
    rec = { etapa: 'CONTACTO NUEVO', confianza: 'baja', motivo: escucha ? 'Solo saludó o envió el texto del anuncio' : 'El cliente no respondió a la pregunta', metodo: 'tiempo' };
  } else {
    // 1) Palabras claras -> sin IA. 2) Solo saludo + numero -> el numero, sin IA.
    // 3) Si hay duda -> IA (Gemini Flash-Lite / Groq 8b). 4) IA caida -> numero o palabras.
    const RE_SALUDO = /^(hola|holi|buenas?|buen(os)? (dias|tardes|noches)|ok|si|gracias|info|informacion|saludos)$/;
    const numeros = textos.map((t) => clasificarRapido(t.texto)).filter((c) => c?.metodo === 'numero');
    const numero = numeros[numeros.length - 1] || null;
    const resto = textos.filter((t) => clasificarRapido(t.texto)?.metodo !== 'numero').map((t) => t.texto);
    const palabras = clasificarRapido(resto.join(' '));
    const soloSaludo = resto.every((t) => !normalizar(t) || RE_SALUDO.test(normalizar(t)));
    try {
      if (palabras?.metodo === 'palabra') {
        rec = { etapa: palabras.tipo === 'ATC' ? 'ATC/SOPORTE' : 'CONTACTO NUEVO', confianza: 'alta', motivo: 'Palabras claras del cliente', metodo: 'palabra' };
      } else if (numero && soloSaludo) {
        rec = { etapa: numero.tipo === 'ATC' ? 'ATC/SOPORTE' : 'CONTACTO NUEVO', confianza: 'media',
          motivo: `Eligió la opción ${numero.tipo === 'ATC' ? '2 (servicio al cliente)' : '1 (ventas)'} sin dar más detalle`, metodo: 'numero' };
      } else {
        rec = { ...(await evaluarIA(lineas.join('\n'))), metodo: 'ia' };
      }
    } catch (e) {
      console.error('[BOT-ATC] IA no disponible, uso reglas:', e.message);
      const c = palabras || numero;
      rec = { etapa: c?.tipo === 'ATC' ? 'ATC/SOPORTE' : 'CONTACTO NUEVO', confianza: 'baja', motivo: 'Evaluado por reglas (IA no disponible)', metodo: c?.metodo || 'palabra' };
    }
    estado = rec.etapa === 'ATC/SOPORTE' ? 'ATC' : 'VENTAS';
  }
  // Bolsa Leads pertenece a la categoria 43. Nunca se le aplica aqui la etapa
  // ATC configurada para el pipeline NOVONET.
  const mover = s.origen !== 'bolsa' && s.modo === 'aplicar' && estado === 'ATC' && cfg.etapa_atc;
  await pool.query(
    `UPDATE public.batc_sesiones SET estado = $2, metodo = $3, respuesta = $4, recomendacion = $5, confianza = $6, motivo = $7,
            resuelto_en = NOW(), etapa_objetivo = $8, etapa_intentos = 0, etapa_estado = $9
      WHERE id = $1`,
    [s.id, estado, rec.metodo, respuesta.slice(0, 1000), rec.etapa, rec.confianza, rec.motivo,
      mover ? cfg.etapa_atc : null, mover ? 'pendiente' : 'consulta']);
  console.log(`[BOT-ATC] conv ${s.conversation_id}: ${estado} -> recomienda ${rec.etapa} (${rec.confianza})`);

  if (saliente) {
    await responderResultado(s, cfg, estado);
    if (mover) await moverEtapa(s.id);
    if (s.origen === 'bolsa' && estado === 'ATC' && cfg.aplicar && s.bitrix_id) {
      try {
        const deal = (await bitrixCallNovonet('crm.deal.get', { id: s.bitrix_id })).result;
        if (deal) await moverDealAAtc(String(s.bitrix_id), deal, s.id);
      } catch (e) { console.error(`[BOT-ATC] deal ${s.bitrix_id}: no se pudo mover a ATC:`, e.message); }
    }
    return;
  }
  if (escucha) {
    // El cliente escribio primero (sin riesgo de bloqueo): si no es compra, se le envian los canales de ATC.
    if (estado === 'ATC' && gestor && s.jid && (mover || cfg.saliente_plantilla !== 'false')) {
      try {
        await enviar(gestor, s.line_id, s.jid, cfg.plantilla);
        await pool.query('UPDATE public.batc_sesiones SET plantilla_en = NOW() WHERE id = $1', [s.id]);
      } catch (e) { console.error('[BOT-ATC] no se pudo enviar la plantilla:', e.message); }
    }
    if (mover) await moverEtapa(s.id); else await identificarDeal(s.id);
    return;
  }
  if (mover) {
    if (gestor && s.jid) {
      try {
        await enviar(gestor, s.line_id, s.jid, cfg.plantilla);
        await pool.query('UPDATE public.batc_sesiones SET plantilla_en = NOW() WHERE id = $1', [s.id]);
      } catch (e) { console.error('[BOT-ATC] no se pudo enviar la plantilla:', e.message); }
    }
    await moverEtapa(s.id);
  } else {
    await identificarDeal(s.id);
  }
}

// Respuesta final fiable para los flujos donde el bot escribió primero. Se marca
// únicamente después de que WhatsApp confirma el envío; el timer puede reintentar
// si el manager no estaba disponible o el envío falló temporalmente.
async function responderResultado(s, cfg, estado = s.estado) {
  if (s.respuesta_bot_en) return true;
  const destino = s.jid || s.telefono;
  if (!gestor || !destino) return false;
  let texto = '';
  if (estado === 'ATC' && cfg.saliente_plantilla !== 'false') texto = cfg.plantilla;
  if (estado === 'VENTAS') texto = String(cfg.confirmacion_ventas || '').trim();
  if (!texto) return false;
  try {
    await enviar(gestor, s.line_id, destino, texto);
    await pool.query(
      `UPDATE public.batc_sesiones SET respuesta_bot_en = NOW(),
         plantilla_en = CASE WHEN $2 = 'ATC' THEN NOW() ELSE plantilla_en END WHERE id = $1`,
      [s.id, estado]);
    return true;
  } catch (e) {
    console.error('[BOT-ATC] no se pudo responder al deal', s.bitrix_id, e.message);
    return false;
  }
}

// Modo recomendar: solo anota el deal y su etapa actual (para revisar en el modulo).
async function identificarDeal(sesionId) {
  try {
    const { rows } = await pool.query('SELECT telefono FROM public.batc_sesiones WHERE id = $1', [sesionId]);
    if (!rows[0]?.telefono) return;
    const deal = await buscarDeal(rows[0].telefono);
    if (!deal) {
      await pool.query(`UPDATE public.batc_sesiones SET etapa_detalle = 'Sin deal reciente en Bitrix' WHERE id = $1`, [sesionId]);
      return;
    }
    const etapa = (await etapasBitrix(deal.CATEGORY_ID || CATEGORIA)).find((e) => e.id === deal.STAGE_ID);
    await pool.query('UPDATE public.batc_sesiones SET bitrix_id = $2, etapa_anterior = $3 WHERE id = $1',
      [sesionId, deal.ID, etapa?.nombre || deal.STAGE_ID]);
  } catch (e) { console.warn('[BOT-ATC] identificarDeal:', e.message); }
}

// ─── Timer: vencimiento de la ventana y reintentos de etapa ──────────────────
let timer = null; let ocupado = false; let ultimoReintento = 0; let gestor = null;
async function revisar() {
  if (ocupado) return; ocupado = true;
  try {
    const cfg = await leerConfig();
    // Seguimientos (volver a llamar / gestion diaria): independientes del primer mensaje.
    try { await seguimientos().tick(cfg, gestor, { etapasBitrix, enviar, enHorario: bot.enHorario }); }
    catch (e) { console.error('[BOT-ATC-SEG]', e.message); }
    if (cfg.soloPrimero) {
      // Cierra lo que quedo a medias al encender el interruptor: ya no se clasifica ni se responde.
      await pool.query(
        `UPDATE public.batc_sesiones SET estado = CASE WHEN origen IN ('saliente', 'bolsa') THEN 'ENVIADO' ELSE 'NO_DETECTADO' END,
                resuelto_en = NOW() WHERE estado IN ('PENDIENTE', 'EVALUANDO')`);
      await salienteTick(cfg);
      return;
    }
    // Sesiones que quedaron en EVALUANDO por un reinicio: se vuelven a evaluar.
    await pool.query(`UPDATE public.batc_sesiones SET estado = 'PENDIENTE' WHERE estado = 'EVALUANDO' AND inicio < NOW() - INTERVAL '10 minutes'`);
    const { rows } = await pool.query(
      `SELECT * FROM public.batc_sesiones WHERE estado = 'PENDIENTE' AND (
          (origen IN ('entrante', 'escucha') AND inicio < NOW() - ($1 || ' seconds')::interval)
           OR (origen IN ('saliente', 'bolsa') AND enviado_en IS NOT NULL AND (
                (jsonb_array_length(textos) = 0 AND enviado_en < NOW() - ($1 || ' seconds')::interval)
                OR ultimo_cliente_en < NOW() - INTERVAL '15 seconds'
                OR (ultimo_cliente_en IS NOT NULL AND enviado_en < NOW() - ($1 || ' seconds')::interval))))
        ORDER BY inicio LIMIT 20`, [String(cfg.segundosN)]);
    for (const s of rows) await evaluar(s, cfg);
    // Si la clasificación se guardó pero WhatsApp no pudo enviar la respuesta,
    // reintenta durante dos horas. SKIP LOCKED evita duplicados entre workers.
    if (cfg.salienteActivo) {
      const pendientesRespuesta = await pool.query(
        `SELECT * FROM public.batc_sesiones
          WHERE origen IN ('saliente', 'bolsa') AND estado IN ('ATC', 'VENTAS')
            AND respuesta_bot_en IS NULL AND resuelto_en > NOW() - INTERVAL '2 hours'
          ORDER BY resuelto_en LIMIT 10 FOR UPDATE SKIP LOCKED`);
      for (const s of pendientesRespuesta.rows) await responderResultado(s, cfg);
    }
    await salienteTick(cfg);
    if (Date.now() - ultimoReintento > 60 * 1000) {
      ultimoReintento = Date.now();
      const p = await pool.query(
        `SELECT id FROM public.batc_sesiones WHERE etapa_estado = 'pendiente' AND resuelto_en < NOW() - INTERVAL '50 seconds'
            AND resuelto_en > NOW() - INTERVAL '1 day' ORDER BY id LIMIT 20`);
      for (const r of p.rows) await moverEtapa(r.id);
    }
  } catch (e) { console.error('[BOT-ATC] revision:', e.message); }
  finally { ocupado = false; }
}
// ─── Atencion a CONTACTO NUEVO (el bot escribe primero) ──────────────────────
let ultimaDeteccion = 0; const ultimoEnvioLinea = new Map(); let ultimoEstadoSal = { msg: '', en: 0 };
async function estadoSaliente(msg) {
  if (msg === ultimoEstadoSal.msg && Date.now() - ultimoEstadoSal.en < 60 * 1000) return;
  ultimoEstadoSal = { msg, en: Date.now() };
  await pool.query(
    `INSERT INTO public.batc_config (clave, valor, actualizado_por, actualizado_en) VALUES ('saliente_estado', $1, 'wabot', NOW())
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = 'wabot', actualizado_en = NOW()`, [msg]).catch(() => {});
}

function variacionesSalientes(cfg) {
  const cargadas = String(cfg.saliente_variantes || '')
    .split(/^\s*---+\s*$/m)
    .map((texto) => texto.trim())
    .filter(Boolean);
  return cargadas.length ? cargadas : [String(cfg.saliente_pregunta || '').trim()].filter(Boolean);
}

// Distribución circular compartida: no repite una variante hasta recorrer todas.
async function mensajeSaliente(cfg) {
  const opciones = variacionesSalientes(cfg);
  if (!opciones.length) throw new Error('No hay un primer mensaje configurado');
  // Contador atómico compartido: recorre todas las variantes antes de repetir.
  // Funciona también si existen varios procesos WABOT sobre la misma base.
  const { rows } = await pool.query(
    `INSERT INTO public.batc_config (clave, valor, actualizado_por, actualizado_en)
       VALUES ('saliente_variante_pos', '0', 'wabot', NOW())
     ON CONFLICT (clave) DO UPDATE
       SET valor = (((COALESCE(NULLIF(public.batc_config.valor, ''), '0'))::int + 1) % $1)::text,
           actualizado_por = 'wabot', actualizado_en = NOW()
     RETURNING valor`, [opciones.length]);
  const indice = Math.max(0, Number.parseInt(rows[0]?.valor || '0', 10)) % opciones.length;
  return opciones[indice];
}

const CATEGORIA_BOLSA = String(process.env.BOLSA_LEADS_CATEGORY_ID || '43');

// Leads nuevos del pipeline Bolsa Leads (etapa Lector de leads): los que siguen ahi
// (Bitrix, ultimos 20 min) + los que la bolsa ya movio a NOVONET/VELSA/SEMILLERO.
async function candidatosBolsa(candidatos) {
  const desde = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  try {
    const r = await bitrixCallNovonet('crm.deal.list', {
      filter: { CATEGORY_ID: CATEGORIA_BOLSA, '>=DATE_CREATE': desde }, select: ['ID', 'DATE_CREATE'], order: { ID: 'DESC' } });
    for (const d of r.result || []) candidatos.set(String(d.ID), { creado: d.DATE_CREATE, phone: null });
  } catch (e) { console.error('[BOT-ATC] no se pudo leer Bolsa Leads en Bitrix:', e.message); }
  try {
    const e = await poolErp.query(
      `SELECT bitrix_deal_id::text AS bitrix_id, MIN(creado_en) AS creado FROM bolsa_leads_entregas
        WHERE creado_en > NOW() - INTERVAL '20 minutes' GROUP BY bitrix_deal_id`);
    for (const r of e.rows) if (!candidatos.has(r.bitrix_id)) candidatos.set(r.bitrix_id, { creado: r.creado, phone: null });
  } catch (e) { console.error('[BOT-ATC] no se pudo leer bolsa_leads_entregas:', e.message); }
}

// "Contacto nuevo" de NOVONET y VELSA: TODOS los deals que siguen en esa etapa,
// creados en los últimos días (también los que entraron sin asesores conectados).
const CATEGORIAS_CONTACTO_NUEVO = [CATEGORIA, String(process.env.VELSA_GESTIONABLES_CATEGORY_ID || '51')];
const DIAS_CONTACTO_NUEVO = Math.max(1, Math.min(15, Number(process.env.BOT_ATC_CONTACTO_NUEVO_DIAS) || 3));
async function candidatosContactoNuevo(candidatos) {
  const desde = new Date(Date.now() - DIAS_CONTACTO_NUEVO * 24 * 3600 * 1000).toISOString();
  for (const cat of CATEGORIAS_CONTACTO_NUEVO) {
    try {
      const etapa = (await etapasBitrix(cat)).find((e) => /^contacto nuevo$/.test(normalizar(e.nombre)));
      if (!etapa) { console.warn(`[BOT-ATC] el pipeline ${cat} no tiene etapa Contacto nuevo`); continue; }
      let start = 0;
      for (let pagina = 0; pagina < 4; pagina++) { // hasta 200 deals por pipeline
        const r = await bitrixCallNovonet('crm.deal.list', {
          filter: { CATEGORY_ID: cat, STAGE_ID: etapa.id, '>=DATE_CREATE': desde },
          select: ['ID', 'DATE_CREATE'], order: { ID: 'ASC' }, start });
        for (const d of r.result || []) candidatos.set(String(d.ID), { creado: d.DATE_CREATE, phone: null, pipeline: cat });
        if (r.next === undefined || r.next === null) break;
        start = r.next;
      }
    } catch (e) { console.error(`[BOT-ATC] no se pudo leer Contacto nuevo del pipeline ${cat}:`, e.message); }
  }
}

// Deals nuevos segun la fuente elegida: Bolsa Leads, "Contacto nuevo" de NOVONET (gestionables + bitrix_webhook_leads)
// o todos los de "Contacto nuevo" de NOVONET y VELSA.
async function detectarDeals(cfg) {
  const candidatos = new Map();
  const todosContactoNuevo = cfg.saliente_fuente === 'contacto_nuevo';
  if (cfg.saliente_fuente === 'bolsa') await candidatosBolsa(candidatos);
  else if (todosContactoNuevo) await candidatosContactoNuevo(candidatos);
  else try {
    const erp = await poolErp.query(
      `SELECT bitrix_id, MIN(creado_en) AS creado FROM (
         SELECT bitrix_deal_id::text AS bitrix_id, creado_en FROM gestionables_cola WHERE creado_en > NOW() - INTERVAL '20 minutes'
         UNION ALL
         SELECT bitrix_id::text, creado_en FROM gestionables_webhook_log
          WHERE creado_en > NOW() - INTERVAL '20 minutes' AND bitrix_id ~ '^[0-9]+$'
       ) x GROUP BY bitrix_id`);
    for (const r of erp.rows) candidatos.set(String(r.bitrix_id), { creado: r.creado, phone: null });
  } catch (e) { console.error('[BOT-ATC] no se pudo leer gestionables:', e.message); }
  const bwl = (cfg.saliente_fuente === 'bolsa' || todosContactoNuevo) ? { rows: [] } : await pool.query(
    `SELECT bitrix_id::text AS bitrix_id, phone, created_at FROM bitrix_webhook_leads
      WHERE empresa = 'novonet' AND created_at > NOW() - INTERVAL '20 minutes'`).catch(() => ({ rows: [] }));
  for (const r of bwl.rows) {
    const c = candidatos.get(r.bitrix_id);
    if (c) c.phone = c.phone || r.phone; else candidatos.set(r.bitrix_id, { creado: r.created_at, phone: r.phone });
  }
  const ids = [...candidatos.keys()];
  if (!ids.length) return 0;
  const ya = new Set((await pool.query(
    `SELECT bitrix_id FROM public.batc_sesiones WHERE origen IN ('saliente', 'bolsa') AND bitrix_id = ANY($1)`, [ids])).rows.map((r) => String(r.bitrix_id)));
  // El bot nocturno ya le escribio: no se le escribe dos veces.
  const noct = new Set((await pool.query('SELECT bitrix_id FROM public.bv_nocturno WHERE bitrix_id = ANY($1)', [ids])
    .catch(() => ({ rows: [] }))).rows.map((r) => String(r.bitrix_id)));
  let nuevos = 0;
  for (const id of ids.filter((x) => !ya.has(x) && !noct.has(x)).slice(0, 15)) {
    const c = candidatos.get(id);
    // Contacto nuevo (todos): se escribe aunque el lead haya entrado fuera de horario;
    // el envío igual respeta el horario del bot.
    if (!todosContactoNuevo && !bot.enHorario(cfg.saliente_inicio, cfg.saliente_fin, new Date(c.creado))) continue;
    let phone = c.phone; let detalle = null;
    try {
      const deal = (await bitrixCallNovonet('crm.deal.get', { id })).result;
      if (!deal) continue;
      if (todosContactoNuevo) { if (!CATEGORIAS_CONTACTO_NUEVO.includes(String(deal.CATEGORY_ID))) continue; } // NOVONET y VELSA
      else if (cfg.saliente_fuente !== 'bolsa' && String(deal.CATEGORY_ID) !== CATEGORIA) continue; // solo pipeline NOVONET
      if (!phone && deal.CONTACT_ID && deal.CONTACT_ID !== '0') {
        const ct = (await bitrixCallNovonet('crm.contact.get', { id: deal.CONTACT_ID })).result;
        phone = (ct?.PHONE || []).map((p) => p.VALUE).find((v) => normalizarTelefono(v)) || '';
      }
    } catch (e) { detalle = `Bitrix: ${String(e.message).slice(0, 150)}`; }
    const telefono = normalizarTelefono(phone);
    // Mismo cliente con otro deal (duplicado) en las ultimas 24 h: no se le escribe de nuevo.
    const dup = telefono ? await pool.query(
      `SELECT 1 FROM public.batc_sesiones WHERE origen IN ('saliente', 'bolsa') AND telefono = $1 AND inicio > NOW() - ($2 || ' days')::interval LIMIT 1`,
      [telefono, String(cfg.diasSinRepetir)]) : { rows: [] };
    if (dup.rows.length) {
      // Contacto nuevo (todos): se registra como omitido para no volver a consultarlo en cada vuelta.
      if (todosContactoNuevo) await pool.query(
        `INSERT INTO public.batc_sesiones (origen, bitrix_id, line_id, telefono, jid, estado, modo, etapa_detalle, resuelto_en)
         VALUES ('saliente', $1, $2, $3, $3, 'OMITIDO', 'recomendar', 'Ya se le escribió a este cliente hace pocos días', NOW()) ON CONFLICT DO NOTHING`,
        [id, cfg.salienteLineas[0], telefono]);
      continue;
    }
    await pool.query(
      `INSERT INTO public.batc_sesiones (origen, bitrix_id, line_id, telefono, jid, estado, modo, etapa_detalle)
       VALUES ('saliente', $1, $2, $3, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [id, cfg.salienteLineas[0], telefono, telefono ? 'POR_ENVIAR' : 'ERROR', cfg.aplicar ? 'aplicar' : 'recomendar',
        telefono ? null : (detalle || `Sin teléfono válido: ${phone || 'vacío'}`)]);
    nuevos++;
  }
  return nuevos;
}

// Registra un deal que todavía está en LECTOR LEAD (Bolsa Leads, categoría 43).
// La Bolsa consulta el resultado antes de repartir: ATC se retiene; VENTAS o
// NO_DETECTADO se liberan; los estados intermedios esperan la ventana configurada.
// Bolsa Leads + modo escucha. Devuelve la accion para la Bolsa:
//   esperar (con esperaMs) | retener (es ATC: se mueve a la etapa ATC de Bolsa Leads) | liberar (repartir).
async function prepararBolsaEscucha(id, dealRecibido, cfg, telefonoWebhook = null) {
  const deal = dealRecibido || (await bitrixCallNovonet('crm.deal.get', { id })).result;
  // 1) teléfono que mandó el webhook de Bitrix, 2) Postgres, 3) recién ahí Bitrix
  let telefono = normalizarTelefono(telefonoWebhook) || await telefonoLocalBolsa(id);
  if (!telefono && deal?.CONTACT_ID && deal.CONTACT_ID !== '0') {
    const ct = (await bitrixCallNovonet('crm.contact.get', { id: deal.CONTACT_ID })).result;
    telefono = (ct?.PHONE || []).map((p) => normalizarTelefono(p.VALUE)).find(Boolean) || null;
  }
  if (!telefono) return { aplica: true, accion: 'liberar', estado: 'SIN_TELEFONO', motivo: 'Sin teléfono: no se puede cruzar con el chat' };
  const { rows } = await pool.query(
    `SELECT * FROM public.batc_sesiones WHERE origen IN ('escucha', 'entrante') AND telefono = $1
        AND inicio > NOW() - INTERVAL '24 hours' ORDER BY inicio DESC LIMIT 1`, [telefono]);
  const s = rows[0];
  if (!s) return { aplica: true, accion: 'liberar', estado: 'SIN_CHAT', motivo: 'El cliente no escribió a una línea de WABOT' };
  if (!s.bitrix_id) await pool.query('UPDATE public.batc_sesiones SET bitrix_id = $2 WHERE id = $1', [s.id, id]).catch(() => {});
  if (s.estado === 'PENDIENTE' || s.estado === 'EVALUANDO') {
    const pasado = Date.now() - new Date(s.inicio).getTime();
    // Seguridad: si algo se trabo, el lead no se queda detenido.
    if (pasado > (cfg.segundosN + 180) * 1000) return { aplica: true, accion: 'liberar', estado: s.estado, motivo: 'Tiempo de espera del bot ATC agotado' };
    return { aplica: true, accion: 'esperar', estado: s.estado, esperaMs: Math.max(5000, cfg.segundosN * 1000 - pasado + 15000) };
  }
  if (s.estado === 'ATC') {
    await moverDealAAtc(id, deal, s.id);
    return { aplica: true, accion: 'retener', estado: 'ATC', motivo: s.motivo || 'Bot ATC: servicio al cliente' };
  }
  return { aplica: true, accion: 'liberar', estado: s.estado, motivo: s.motivo };
}

// Mueve el deal a la etapa ATC de su propio pipeline (en Bolsa Leads: "ATC").
async function moverDealAAtc(id, deal, sesionId) {
  try {
    const etapas = await etapasBitrix(deal.CATEGORY_ID);
    const destino = etapas.find((e) => /^atc\b/.test(normalizar(e.nombre)));
    if (!destino) throw new Error(`El pipeline ${deal.CATEGORY_ID} no tiene etapa ATC`);
    const actualNom = normalizar(etapas.find((e) => e.id === deal.STAGE_ID)?.nombre || '');
    if (deal.STAGE_ID !== destino.id && !/^(lector lead|contacto nuevo)/.test(actualNom)) {
      // Un asesor ya lo esta trabajando: no se toca.
      await pool.query(`UPDATE public.batc_sesiones SET bitrix_id = $2, etapa_estado = 'omitido', etapa_detalle = $3 WHERE id = $1`,
        [sesionId, id, `El deal ya estaba en ${actualNom || deal.STAGE_ID}; no se movió`]);
      return;
    }
    if (deal.STAGE_ID !== destino.id) {
      await bitrixCallNovonet('crm.deal.update', { id, fields: { STAGE_ID: destino.id } });
      await bitrixCallNovonet('crm.timeline.comment.add', { fields: { ENTITY_ID: id, ENTITY_TYPE: 'deal',
        COMMENT: '🤖 Bot ATC: el cliente busca servicio al cliente; se le enviaron los canales de ATC y no se reparte a ventas.' } }).catch(() => {});
    }
    const anterior = etapas.find((e) => e.id === deal.STAGE_ID)?.nombre || deal.STAGE_ID;
    await pool.query(`UPDATE public.batc_sesiones SET bitrix_id = $2, etapa_anterior = $3, etapa_objetivo = $4, etapa_estado = 'hecho', etapa_detalle = $5 WHERE id = $1`,
      [sesionId, id, anterior, destino.nombre, `Movido a ${destino.nombre}`]);
    console.log(`[BOT-ATC] deal ${id} -> ${destino.nombre} (Bolsa Leads)`);
  } catch (e) {
    console.error(`[BOT-ATC] no se pudo mover el deal ${id} a ATC:`, e.message);
    await pool.query(`UPDATE public.batc_sesiones SET etapa_estado = 'error', etapa_detalle = $2 WHERE id = $1`, [sesionId, String(e.message).slice(0, 300)]).catch(() => {});
  }
}

async function prepararDealBolsa(bitrixId, dealRecibido = null, telefonoWebhook = null) {
  await asegurarTablas();
  const cfg = await leerConfig();
  if (!cfg.salienteActivo) {
    // Modo escucha (el cliente escribe primero a una linea de WABOT): la Bolsa espera la clasificacion.
    if (cfg.escuchaTodas || await hayLineasActivas()) return prepararBolsaEscucha(String(bitrixId), dealRecibido, cfg, telefonoWebhook);
    return { aplica: false, estado: 'INACTIVO', detalle: 'Bot ATC apagado' };
  }
  if (!cfg.salienteLineas.length) return { aplica: false, estado: 'SIN_LINEA', detalle: 'Bot ATC sin línea configurada' };

  const id = String(bitrixId);
  let sesion = (await pool.query(
    `SELECT id, estado, recomendacion, motivo FROM public.batc_sesiones
      WHERE origen = 'bolsa' AND bitrix_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];

  if (!sesion) {
    const deal = dealRecibido || (await bitrixCallNovonet('crm.deal.get', { id })).result;
    let phone = (normalizarTelefono(telefonoWebhook) ? telefonoWebhook : null) || await telefonoLocalBolsa(id) || '';
    if (!phone && deal?.CONTACT_ID && deal.CONTACT_ID !== '0') {
      const contacto = (await bitrixCallNovonet('crm.contact.get', { id: deal.CONTACT_ID })).result;
      phone = (contacto?.PHONE || []).map((p) => p.VALUE).find((v) => normalizarTelefono(v)) || '';
    }
    const telefono = normalizarTelefono(phone);
    const estado = telefono ? 'POR_ENVIAR' : 'NO_DETECTADO';
    const motivo = telefono ? null : 'Sin teléfono válido para contactar; se deja como Contacto nuevo';
    const ins = await pool.query(
      `INSERT INTO public.batc_sesiones
         (origen, bitrix_id, line_id, telefono, jid, estado, modo, recomendacion, confianza, motivo, resuelto_en, etapa_detalle)
       VALUES ('bolsa', $1, $2, $3, $3, $4, 'recomendar', $5, $6, $7,
               CASE WHEN $4 = 'NO_DETECTADO' THEN NOW() ELSE NULL END, $7)
       ON CONFLICT DO NOTHING RETURNING id, estado, recomendacion, motivo`,
      [id, cfg.salienteLineas[0], telefono, estado,
        telefono ? null : 'CONTACTO NUEVO', telefono ? null : 'baja', motivo]);
    sesion = ins.rows[0] || (await pool.query(
      `SELECT id, estado, recomendacion, motivo FROM public.batc_sesiones
        WHERE origen = 'bolsa' AND bitrix_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
  }

  const estado = sesion?.estado || 'POR_ENVIAR';
  // Solo primer mensaje: no hay nada que esperar, el lead se reparte enseguida.
  if (cfg.soloPrimero && estado !== 'ATC') {
    return { aplica: true, accion: 'liberar', ...sesion, motivo: 'Bot ATC: solo envía el primer mensaje' };
  }
  if (estado === 'ATC') {
    if (cfg.aplicar) {
      const deal = dealRecibido || (await bitrixCallNovonet('crm.deal.get', { id })).result;
      if (deal) await moverDealAAtc(id, deal, sesion.id);
    }
    return { aplica: true, accion: 'retener', ...sesion };
  }
  if (['VENTAS', 'NO_DETECTADO', 'ERROR', 'ENVIADO', 'OMITIDO'].includes(estado)) return { aplica: true, accion: 'liberar', ...sesion };
  // Tope de espera: si el bot no clasificó a tiempo (línea caída, fuera de horario,
  // tope de mensajes…), el lead NO se queda trabado en LECTOR LEAD: se reparte.
  const maxMs = Number(process.env.BOT_ATC_MAX_ESPERA_SEG || 180) * 1000;
  const inicio = (await pool.query('SELECT inicio FROM public.batc_sesiones WHERE id = $1', [sesion?.id]).catch(() => ({ rows: [] }))).rows[0]?.inicio;
  if (!inicio || Date.now() - new Date(inicio).getTime() > maxMs) {
    return { aplica: true, accion: 'liberar', ...sesion, motivo: 'Bot ATC no clasificó a tiempo: se reparte' };
  }
  return { aplica: true, accion: 'esperar', ...sesion, esperaMs: Math.max(5000, maxMs - (Date.now() - new Date(inicio).getTime()) + 5000) };
}

async function salienteTick(cfg) {
  if (!gestor) return;
  if (!cfg.salienteActivo) return estadoSaliente('Apagado: la atención a Contacto nuevo no está activa.');
  if (!cfg.salienteLineas.length) return estadoSaliente('Falta elegir la línea desde la que escribe el bot.');
  if (!bot.enHorario(cfg.saliente_inicio, cfg.saliente_fin)) return estadoSaliente(`En espera: fuera del horario ${cfg.saliente_inicio} a ${cfg.saliente_fin}.`);
  const conectadas = cfg.salienteLineas.filter((l) => gestor.getStatus(l) === 'connected');
  if (!conectadas.length) {
    // Si otra instancia atiende alguna de estas lineas, el aviso lo da ella: este proceso no sabe si esta conectada.
    const ajenas = await lineasDeOtraInstancia();
    if (cfg.salienteLineas.some((l) => ajenas.has(l))) return;
  }
  if (!conectadas.length) return estadoSaliente(`Ninguna de las ${cfg.salienteLineas.length} línea(s) elegidas está conectada en WABOT.`);
  if (Date.now() - ultimaDeteccion > 15 * 1000) { // antes 60 s: el lead se detecta más rápido
    ultimaDeteccion = Date.now();
    try { const n = await detectarDeals(cfg); if (n) console.log(`[BOT-ATC] ${n} lead(s) nuevo(s) por escribir`); }
    catch (e) { console.error('[BOT-ATC] deteccion:', e.message); }
  }
  try { await recordatoriosTick(cfg); } catch (e) { console.error('[BOT-ATC] recordatorios 1/2:', e.message); }
  // Eficiencia: en cada vuelta (10 s) escribe a varios leads, uno por línea disponible,
  // en vez de un solo mensaje por vuelta. Con pausa 0 cada línea puede escribir en cada vuelta.
  for (let i = 0; i < conectadas.length * 3; i++) {
    if (!(await salienteEnviarUno(cfg, conectadas))) break;
  }
}

// Escribe a UN lead pendiente. Devuelve true si conviene seguir con el siguiente.
async function salienteEnviarUno(cfg, conectadas) {
  // Rotacion: usa la linea conectada que lleva mas tiempo sin enviar; cada linea
  // descansa "segundos entre mensajes" antes de volver a escribir.
  const linea = conectadas
    .filter((l) => Date.now() - (ultimoEnvioLinea.get(l) || 0) >= cfg.salienteIntervalo * 1000)
    .sort((a, b) => (ultimoEnvioLinea.get(a) || 0) - (ultimoEnvioLinea.get(b) || 0))[0];
  if (!linea) return false;
  const hoy = await pool.query(
    `SELECT COUNT(*)::int n FROM public.batc_sesiones WHERE (origen = 'saliente' OR ($1::boolean AND origen = 'bolsa')) AND enviado_en > date_trunc('day', NOW() AT TIME ZONE 'America/Guayaquil') AT TIME ZONE 'America/Guayaquil'`,
    [cfg.soloPrimero]);
  if (hoy.rows[0].n >= cfg.salienteMax) { await estadoSaliente(`Tope alcanzado: ${cfg.salienteMax} mensajes hoy.`); return false; }
  const { rows } = await pool.query(
    `UPDATE public.batc_sesiones SET estado = 'ENVIANDO' WHERE id = (
       SELECT id FROM public.batc_sesiones WHERE origen IN ('saliente', 'bolsa') AND estado = 'POR_ENVIAR' AND inicio > NOW() - INTERVAL '2 hours'
        ORDER BY inicio LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  const p = rows[0];
  if (!p) { await estadoSaliente('Trabajando: sin deals nuevos pendientes por escribir.'); return false; }
  if (cfg.soloPrimero) {
    // Un solo mensaje por lead, y uno por telefono cada 24 h (deals duplicados del mismo cliente).
    const ya = await pool.query(
      `SELECT 1 FROM public.batc_sesiones WHERE id <> $1 AND enviado_en IS NOT NULL
          AND (bitrix_id = $2 OR (telefono = $3 AND enviado_en > NOW() - ($4 || ' days')::interval)) LIMIT 1`,
      [p.id, p.bitrix_id, p.telefono, String(cfg.diasSinRepetir)]);
    if (ya.rows.length) {
      await pool.query(`UPDATE public.batc_sesiones SET estado = 'OMITIDO', resuelto_en = NOW(), etapa_detalle = $2 WHERE id = $1`,
        [p.id, `Ya se le había escrito a este cliente (últimos ${cfg.diasSinRepetir} día(s)): no se repite`]);
      return true;
    }
  }
  ultimoEnvioLinea.set(linea, Date.now());
  try {
    await enviar(gestor, linea, p.telefono, conOpciones(await mensajeSaliente(cfg), cfg));
    await pool.query(`UPDATE public.batc_sesiones SET estado = $3, line_id = $2, enviado_en = NOW(), inicio = NOW() WHERE id = $1`,
      [p.id, linea, cfg.soloPrimero ? 'ENVIADO' : 'PENDIENTE']);
    console.log(`[BOT-ATC] mensaje enviado al deal ${p.bitrix_id} por la línea ${linea}`);
    await estadoSaliente(`Trabajando: último mensaje enviado al deal ${p.bitrix_id}.`);
  } catch (e) {
    await pool.query(`UPDATE public.batc_sesiones SET estado = 'ERROR', etapa_detalle = $2 WHERE id = $1`, [p.id, String(e.message).slice(0, 300)]);
    console.error(`[BOT-ATC] no se pudo escribir al deal ${p.bitrix_id}:`, e.message);
    return false; // si falla el envío no se sigue en esta vuelta: se reintenta en la próxima
  }
  return true;
}

function iniciar(manager) {
  if (manager) gestor = manager;
  if (timer) return;
  asegurarTablas().catch((e) => console.error('[BOT-ATC] tablas:', e.message));
  timer = setInterval(revisar, 10 * 1000);
  timer.unref?.();
  console.log('[BOT-ATC] activo (revisa cada 10 s)');
}

/**
 * Para el reparto de gestionables (NOVONET): ms que debe esperar antes de repartir
 * este deal porque el bot ATC aun esta preguntando. 0 = repartir ya.
 */
async function msEsperaReparto(bitrixId) {
  try {
    if (!(await hayLineasActivas())) return 0;
    const cfg = await leerConfig();
    if (!cfg.aplicar) return 0; // modo recomendar: el reparto no espera
    const { rows } = await pool.query(
      `SELECT telefono, bitrix_id, inicio FROM public.batc_sesiones
        WHERE estado = 'PENDIENTE' AND inicio > NOW() - INTERVAL '10 minutes'`);
    if (!rows.length) return 0;
    let s = rows.find((r) => String(r.bitrix_id) === String(bitrixId));
    if (!s) {
      const tel = await telefonoDelDeal(bitrixId);
      s = tel && rows.find((r) => r.telefono === tel);
    }
    if (!s) return 0;
    const restante = cfg.segundosN * 1000 - (Date.now() - new Date(s.inicio).getTime()) + 15 * 1000;
    return Math.max(5000, restante);
  } catch (e) {
    console.warn('[BOT-ATC] msEsperaReparto:', e.message);
    return 0;
  }
}

module.exports = {
  asegurarTablas, leerConfig, guardarConfig, DEFECTOS, lineaActiva, invalidarLineas, atenderSiAplica,
  iniciar, msEsperaReparto, etapasBitrix, prepararDealBolsa,
  _clasificarRapido: clasificarRapido, _normalizarTelefono: normalizarTelefono,
  _telefonoLocalBolsa: telefonoLocalBolsa,
  _revisar: revisar,
  _variacionesSalientes: variacionesSalientes, _mensajeSaliente: mensajeSaliente, // pruebas
  _leerOpcion: leerOpcion, _conOpciones: conOpciones, _recordatoriosTick: recordatoriosTick, _alAzar: alAzar,
};
