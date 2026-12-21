/**
 * WaInbox.jsx — Bandeja de conversaciones WhatsApp en el ERP
 */
import { Fragment, useState, useEffect, useCallback, useRef } from "react";
import InboxAudioRecorder from "../components/InboxAudioRecorder";
import InboxPlantillasPicker, { rellenarPlantilla } from "../components/InboxPlantillasPicker";
import { getSocketCompartido } from "../utils/socketCompartido";
import { exportChatPDF } from "./WaRespaldos";
import { conversacionCoincideFiltros, crearParametrosInbox } from "../utils/waInboxFilters";
import {
  construirUrlNegociacionBitrix,
  decidirDestinoLlamadaBitrix,
  esAplicacionWabot,
} from "../utils/bitrixCallRouting";
import MapaCobertura, { LeyendaMapa } from "../components/MapaCobertura";

const ORIGIN = import.meta.env.VITE_API_URL;
const API = `${ORIGIN}/api/wa`;
const COVERAGE_API = `${ORIGIN}/api/coverage`;
const PILOTO_API = `${ORIGIN}/api/piloto-llamadas`; // Piloto Llamadas PC
const AGENTE_PC = "http://127.0.0.1:5005";            // agente en la PC del asesor piloto
// media_url relativo (/wa-uploads/...) → anteponer origen para mostrarlo
const mediaSrc = (url) => (!url ? url : /^https?:\/\//.test(url) ? url : `${ORIGIN}${url}`);
const MEDIA_SIN_ARCHIVO = { image: "📷 Imagen", sticker: "🏷️ Sticker", audio: "🎤 Audio", video: "🎬 Video", document: "📎 Documento" };
const isImage = (msg) => ["image", "sticker"].includes(msg.type) || /\.(jpe?g|png|gif|webp)$/i.test(msg.media_url || "");
// La implementación antigua guardaba un mensaje apenas enviaba una señal
// incompleta, aunque el teléfono nunca hubiese sonado. No mostrar esos falsos
// positivos; los eventos reales de WhatsApp no llevan source="erp".
const isLegacySyntheticCall = (msg) => msg?.type === "call" && msg?.direction === "out" && msg?.metadata?.source === "erp";

const authH = (json = true) => {
  const h = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
};

// Plantillas de mensaje: el asesor escribe la clave y pulsa "Plantilla".
// Para agregar otra, añade una línea más: CLAVE: "texto del mensaje".
const PLANTILLAS = {
  ATC: [
    `¡Hola! Esperamos que estés teniendo un excelente día.

Le saludamos del canal de ventas digitales de NETLIFE 🧡.

Le compartimos los números de Servicio al Cliente para que pueda consultar y dar seguimiento a su solicitud:

✅ Llame al celular 098 597 0000, línea directa de Servicio al Cliente para atender su requerimiento.

✅ Llame al 02 392 0000, línea de Servicio al Cliente para atender su requerimiento.

Si se trata de una venta nueva, por favor confírmenos para poder atenderle por este canal.

⚠️ Este es un mensaje automático. Por favor, no responda a este mensaje.`,

    `¡Hola! Esperamos que estés muy bien.

Le saludamos del canal de ventas digitales de NETLIFE 🧡.

Para poder ayudarle con su solicitud, puede comunicarse directamente con nuestro Servicio al Cliente a través de los siguientes números:

✅ Celular: 098 597 0000, línea directa de Servicio al Cliente.

✅ Teléfono: 02 392 0000, línea de Servicio al Cliente.

Si su requerimiento corresponde a una venta nueva, por favor indíquenos para poder atenderle por este medio.

⚠️ Este es un mensaje automático. Por favor, no responda a este mensaje.`,

    `¡Hola! Esperamos que se encuentre muy bien.

Le contactamos desde el canal de ventas digitales de NETLIFE 🧡.

Para revisar su solicitud o recibir asistencia, puede comunicarse con nuestro equipo de Servicio al Cliente:

✅ 098 597 0000 — línea celular directa de Servicio al Cliente.

✅ 02 392 0000 — línea de Servicio al Cliente.

Si desea realizar una venta nueva, por favor confírmenos para poder continuar con la atención por este canal.

⚠️ Este mensaje ha sido generado automáticamente. Por favor, no responda a este mensaje.`,

    `¡Hola! Que tenga un excelente día.

Le saludamos del canal de ventas digitales de NETLIFE 🧡.

Si necesita consultar o dar seguimiento a su solicitud, puede comunicarse con Servicio al Cliente mediante cualquiera de los siguientes números:

✅ 098 597 0000 — celular directo de Servicio al Cliente.

✅ 02 392 0000 — línea de Servicio al Cliente.

Si se trata de una venta nueva, por favor háganoslo saber para poder atenderle directamente por este canal.

⚠️ Este es un mensaje automático. Por favor, no responda a este mensaje.`,

    `¡Hola! Esperamos que estés teniendo un excelente día.

Le saludamos de parte del canal de ventas digitales de NETLIFE 🧡.

Para cualquier consulta relacionada con su solicitud, puede comunicarse con nuestro Servicio al Cliente:

✅ Puede llamar al 098 597 0000, línea celular directa de Servicio al Cliente.

✅ También puede comunicarse al 02 392 0000, línea de Servicio al Cliente.

Si lo que necesita es gestionar una venta nueva, por favor confírmenos para poder ayudarle por este canal.

⚠️ Este es un mensaje automático. Por favor, no responda a este mensaje.`
  ]
};


// Delegado al socket unico de la app (ver utils/socketCompartido.js):
// antes cada modulo abria el suyo y el backend veia 7 conexiones por usuario.
const getSocket = () => getSocketCompartido();

// Fondo del chat estilo WhatsApp Web (beige con patrón suave, sin imágenes externas)
const WA_FONDO = {
  backgroundColor: "#efeae2",
  backgroundImage: "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)",
  backgroundSize: "18px 18px",
};

const STATUS_BADGE = {
  active: "bg-green-100 text-green-700",
  human: "bg-blue-100 text-blue-700",
  human_takeover: "bg-blue-100 text-blue-700",
  closed: "bg-slate-100 text-slate-400",
  bot: "bg-purple-100 text-purple-600",
};
const STATUS_LABEL = { active: "Activa", human: "Humano", human_takeover: "Humano", closed: "Cerrada", bot: "Bot" };

const timeAgo = (ts) => {
  const diff = (Date.now() - new Date(ts).getTime()) / 1000;
  if (diff < 60) return `${Math.floor(diff)}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return new Date(ts).toLocaleDateString("es-GT", { day: "numeric", month: "short" });
};

// dealId (opcional): cuando WaInbox se abre embebido en la pestaña WABOT de
// una negociación de Bitrix (ver EmbedInbox.jsx), esta prop viene con el ID
// de esa negociación y el Inbox se acota a SU conversación — nunca a la
// bandeja completa. Sin dealId (uso normal en /whatsapp/inbox) el
// comportamiento es exactamente el de siempre.
export default function WaInbox({ dealId = null, fixedLineName = "", initialConversationId = null } = {}) {
  // Empresa del usuario (para construir el enlace correcto a Bitrix)
  const USER_PROFILE = (() => {
    try { return JSON.parse(localStorage.getItem("userProfile") || "{}"); }
    catch { return {}; }
  })();
  const USER_EMPRESA = (USER_PROFILE.empresa || "").toUpperCase();
  const USER_PERFIL = (USER_PROFILE.perfil || "").toUpperCase();
  const USER_ID = String(USER_PROFILE.id || "");
  const esDuenoConversacion = (conv) => Boolean(
    conv?.line_created_by && String(conv.line_created_by) === USER_ID
  );
  // Perfiles gerenciales (ven todos los chats/líneas de su empresa)
  const CAN_PICK_LINE = ["ADMINISTRADOR", "SUPERVISOR", "GERENCIA", "DATOS", "ANALISTA", "CAPACITACION_DE"].includes(USER_PERFIL);
  const IS_ADMIN = USER_PERFIL === "ADMINISTRADOR";

  // ── Piloto Llamadas PC: solo usuarios activados en el módulo "Piloto Llamadas" ──
  const [pilotoPc, setPilotoPc] = useState(false);
  const [llamadaPc, setLlamadaPc] = useState(null);   // { inicio } | null
  const [llamandoPc, setLlamandoPc] = useState(false);
  const [, setTickPc] = useState(0);
  useEffect(() => {
    fetch(`${PILOTO_API}/mi-estado`, { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } })
      .then(r => r.json()).then(d => setPilotoPc(!!d?.activo)).catch(() => setPilotoPc(false));
  }, []);
  useEffect(() => {
    if (!llamadaPc) return;
    const t = setInterval(() => setTickPc(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [llamadaPc]);
  const numVisible = (n) => (pilotoPc ? "Número oculto" : `+${n || ""}`);
  const bitrixDealUrl = (dealId) => construirUrlNegociacionBitrix(USER_EMPRESA, dealId);
  const singleDealConversation = Boolean(dealId) && !IS_ADMIN;

  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [coverageInput, setCoverageInput] = useState("");
  const [coverageCoords, setCoverageCoords] = useState(null);
  const [coverageResult, setCoverageResult] = useState(null);
  const [coverageBusy, setCoverageBusy] = useState(false);
  const [coverageError, setCoverageError] = useState("");
  const [coverageCopied, setCoverageCopied] = useState(false);
  const [coverageCopying, setCoverageCopying] = useState(false);
  const [accionesAbiertas, setAccionesAbiertas] = useState(false);
  const [messages, setMessages] = useState([]);
  const [newMsg, setNewMsg] = useState("");
  const [sending, setSending] = useState(false);
  const [verPlantillas, setVerPlantillas] = useState(false);
  const [enviandoPlantilla, setEnviandoPlantilla] = useState(false);
  const [returningToBot, setReturningToBot] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [internalImage, setInternalImage] = useState(null);
  const [internalImagePreview, setInternalImagePreview] = useState("");
  const [notificationPermission, setNotificationPermission] = useState(
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission)
  );
  const [filter, setFilter] = useState("all"); // all|active|human_takeover|closed
  const [search, setSearch] = useState("");
  const messagesEndRef = useRef(null);
  const coverageCaptureRef = useRef(null);
  const selectedRef = useRef(null);          // evita closure viejo en el socket
  const conversationsRef = useRef([]);
  const listRequest = useRef(0);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);
  useEffect(() => { setSelected(null); setMessages([]); setConversations([]); setLoading(true); }, [dealId]);

  // Bitrix: modal nueva conversación e ingreso de ID
  const [bitrixModal, setBitrixModal] = useState(null); // "new" | "add"
  const [bitrixId, setBitrixId] = useState("");
  const [bitrixBusy, setBitrixBusy] = useState(false);
  const [newMode, setNewMode] = useState("phone"); // "phone" | "bitrix" (en modal nueva)
  const [newPhone, setNewPhone] = useState("");
  const [newLineId, setNewLineId] = useState("");
  const [lines, setLines] = useState([]);      // TODAS las líneas visibles (admin/supervisor)
  const [lineFilter, setLineFilter] = useState("");      // filtro por línea/usuario en la lista

  const connectedLines = lines.filter(l => (l.rt_status || l.status) === "connected");

  useEffect(() => {
    if (!fixedLineName || !lines.length) return;
    const linea = lines.find((l) => String(l.name || "").trim().toUpperCase() === String(fixedLineName).trim().toUpperCase());
    if (linea && String(lineFilter) !== String(linea.id)) setLineFilter(String(linea.id));
  }, [fixedLineName, lines, lineFilter]);

  useEffect(() => {
    if (!initialConversationId || !conversations.length) return;
    const conversacion = conversations.find((c) => String(c.id) === String(initialConversationId));
    if (conversacion && String(selectedRef.current?.id) !== String(conversacion.id)) setSelected(conversacion);
  }, [initialConversationId, conversations]);

  // Cargar líneas visibles (para filtrar por usuario y elegir línea de envío)
  useEffect(() => {
    if (!CAN_PICK_LINE && !fixedLineName) return;
    (async () => {
      try {
        const r = await fetch(`${API}/lines`, { headers: authH(false) });
        const d = await r.json();
        setLines(Array.isArray(d?.data) ? d.data : []);
      } catch { /* ignore */ }
    })();
  }, [CAN_PICK_LINE, fixedLineName]);

  const asArray = (d) => (Array.isArray(d?.data) ? d.data : Array.isArray(d) ? d : []);

  const loadConvs = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const params = crearParametrosInbox({ dealId, search, lineFilter, filter });
      const qs = `?${params}`;
      const r = await fetch(`${API}/conversations${qs}`, { headers: authH(false) });
      const d = await r.json();
      if (request !== listRequest.current) return;
      const data = asArray(d);
      const scoped = dealId ? data.filter(c => String(c.bitrix_deal_id) === String(dealId)).slice(0, singleDealConversation ? 1 : undefined) : data;
      setConversations(scoped);
    } catch (e) {
      console.error("[WaInbox] Error cargando:", e);
    } finally {
      setLoading(false);
    }
  }, [dealId, search, lineFilter, filter, singleDealConversation]);

  // Recargar al cambiar el filtro de línea/usuario
  useEffect(() => {
    const timer = setTimeout(() => loadConvs(), 300);
    return () => clearTimeout(timer);
  }, [lineFilter, loadConvs]);

  const loadMessages = useCallback(async (convId, { scroll = true, apertura = false } = {}) => {
    try {
      // apertura=1 solo cuando el usuario abre el chat: alimenta el reporte
      // "Apertura de chats". Los refrescos y recargas no cuentan.
      const r = await fetch(`${API}/conversations/${convId}/messages${apertura ? "?apertura=1" : ""}`, { headers: authH(false) });
      const d = await r.json();
      if (selectedRef.current?.id === convId) setMessages(asArray(d).filter(msg => !isLegacySyntheticCall(msg)));
      if (scroll) setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    } catch (e) {
      console.error("[WaInbox] Error cargando mensajes:", e);
    }
  }, []);

  useEffect(() => {
    // La carga inicial la hace el efecto del filtro (lineFilter). Aquí solo el socket.
    const socket = getSocket();
    const onConversation = (conv) => {
      // En modo negociación, ignora conversaciones de otros Deals/clientes.
      if (dealId && String(conv.bitrix_deal_id || "") !== String(dealId)) return;
      setConversations(prev => {
        const existing = prev.find(c => c.id === conv.id);
        const next = [{ ...existing, ...conv }, ...prev.filter(c => c.id !== conv.id)];
        return singleDealConversation ? next.slice(0, 1) : next;
      });
    };
    // Chat unificado: una fila del inbox agrupa varias conversaciones (mismo
    // asesor + cliente por distintas líneas) en conversation_ids.
    const incluye = (c, convId) => !!c && (c.id === convId || (c.conversation_ids || []).includes(convId));
    const onMessage = (msg) => {
      if (isLegacySyntheticCall(msg)) return;
      if (dealId && !conversationsRef.current.some(c => incluye(c, msg.conversation_id))) return;
      if (msg.direction === "in" && typeof Notification !== "undefined" && Notification.permission === "granted"
        && (document.hidden || !incluye(selectedRef.current, msg.conversation_id))) {
        try {
          const conv = conversationsRef.current.find(c => incluye(c, msg.conversation_id));
          const notification = new Notification(conv?.contact_name || `WhatsApp ${numVisible(conv?.wa_number)}`, {
            body: msg.content || msg.text || (msg.media_url ? "Imagen recibida" : "Nuevo mensaje de WhatsApp"),
            icon: "/favicon.ico",
            tag: `wa-conversation-${msg.conversation_id}`,
          });
          notification.onclick = () => { window.focus(); notification.close(); };
        } catch (error) {
          console.warn("[WaInbox] No se pudo mostrar la notificación:", error);
        }
      }
      // El recargado va FUERA del updater: React puede invocar el updater dos
      // veces (StrictMode) y eso disparaba dos peticiones por cada mensaje.
      setConversations(prev => {
        if (msg.conversation_id && !prev.some(c => incluye(c, msg.conversation_id))) {
          queueMicrotask(() => loadConvs());   // conversación nueva → recargar con TODOS los filtros vigentes
        }
        return prev.map(c =>
          incluye(c, msg.conversation_id)
            ? {
              ...c, last_msg_at: msg.timestamp, last_message: msg.content || msg.text,
              unread_count: (c.unread_count || 0) + (
                msg.direction === "in"
                && (selectedRef.current?.id !== c.id || !esDuenoConversacion(c))
                  ? 1
                  : 0
              )
            }
            : c
        );
      });
      if (incluye(selectedRef.current, msg.conversation_id)) {
        setMessages(prev => {
          const normalized = { ...msg, content: msg.content || msg.text };
          const index = prev.findIndex(m => (normalized.id && m.id === normalized.id)
            || (normalized.wa_msg_id && m.wa_msg_id === normalized.wa_msg_id));
          return index < 0 ? [...prev, normalized]
            : prev.map((m, i) => i === index ? { ...m, ...normalized } : m);
        });
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    };
    // Actualiza ✓✓ (entregado/leído) en vivo
    const onStatus = ({ wa_msg_id, status }) => {
      setMessages(prev => prev.map(m => m.wa_msg_id === wa_msg_id ? { ...m, status } : m));
    };
    // Chat duplicado (LID) fusionado con el real → quitar el duplicado de la lista
    const onMerged = ({ from }) => {
      setConversations(prev => prev.filter(c => c.id !== from));
      setSelected(s => (s && s.id === from ? null : s));
    };
    const onConnect = () => loadConvs();
    socket.on("conversation:new", onConversation);
    socket.on("message:new", onMessage);
    socket.on("message:status", onStatus);
    socket.on("conversation:merged", onMerged);
    socket.on("connect", onConnect);
    return () => { socket.off("conversation:new", onConversation); socket.off("message:new", onMessage); socket.off("message:status", onStatus); socket.off("conversation:merged", onMerged); socket.off("connect", onConnect); };
  }, [dealId, loadConvs, singleDealConversation]);

  // Ultimo chat que se registro como abierto. Cambiar el estado del chat
  // (tomar, devolver al bot, vincular Bitrix) crea un objeto "selected" nuevo
  // con el mismo id: eso recarga los mensajes pero NO es una apertura nueva.
  const aperturaRef = useRef(null);
  useEffect(() => {
    if (!selected) { aperturaRef.current = null; return; }
    const esApertura = String(aperturaRef.current) !== String(selected.id);
    aperturaRef.current = selected.id;
    loadMessages(selected.id, { apertura: esApertura });
  }, [selected]);

  // Modo negociación: si hay exactamente una conversación (la única que se
  // muestra en este modo) y todavía no hay nada seleccionado, se abre sola —
  // en la pestaña de un Deal no tiene sentido obligar a un clic extra.
  useEffect(() => {
    if (!dealId || selected) return;
    if (conversations.length === 1) selectConv(conversations[0]);
  }, [dealId, conversations, selected]);

  // ── Respaldo en vivo: refresco automático cada 30s ──────────────────────
  // Garantiza que los vendedores vean la actividad con menos de 1 minuto de
  // retraso aunque el tiempo real por socket falle (p. ej. detrás del gateway).
  // No fuerza scroll para no interrumpir la lectura de una conversación.
  useEffect(() => {
    const id = setInterval(() => {
      loadConvs();
      if (selectedRef.current?.id) loadMessages(selectedRef.current.id, { scroll: false });
    }, 30000);
    return () => clearInterval(id);
  }, [loadConvs, loadMessages]);

  const selectConv = (conv) => {
    if (selectedRef.current?.id !== conv.id) clearInternalImage();
    setSelected(conv);
    // Observar una conversación ajena no consume la notificación. Solo el
    // propietario de la línea puede poner su contador en cero.
    if (esDuenoConversacion(conv)) {
      setConversations(prev => prev.map(c => c.id === conv.id ? { ...c, unread_count: 0 } : c));
    }
  };

  // ── Enlace directo por URL ──────────────────────────────────────────────
  // Abre/busca una conversación por número desde la URL. Ejemplos válidos:
  //   /whatsapp/inbox?num=0960288044   ?telefono=0960288044   ?q=0960288044
  //   /whatsapp/inbox?0960288044       (número suelto)
  const deepLinkRef = useRef(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let target = params.get("num") || params.get("telefono") || params.get("q");
    if (!target) {
      const raw = window.location.search.replace(/^\?/, "");
      if (raw && !raw.includes("=")) target = decodeURIComponent(raw);
    }
    if (target) {
      const digits = target.replace(/\D/g, "").replace(/^0+/, ""); // sin ceros iniciales
      if (digits) { deepLinkRef.current = digits; setSearch(digits); }
    }
  }, []);

  // Cuando cargan las conversaciones, si venimos por enlace directo, abre el chat
  useEffect(() => {
    if (!deepLinkRef.current || selected || conversations.length === 0) return;
    const d = deepLinkRef.current;
    const match = conversations.find(c => (c.wa_number || "").replace(/\D/g, "").includes(d));
    if (match) { selectConv(match); deepLinkRef.current = null; }
  }, [conversations, selected]);

  const send = async () => {
    if (!newMsg.trim() || !selected || sending) return;
    setSending(true);
    const text = newMsg.trim();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const r = await fetch(`${API}/conversations/${selected.id}/send`, {
        method: "POST", headers: authH(),
        body: JSON.stringify({ text }),   // el backend espera "text"
        signal: controller.signal,
      });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo enviar"); return; }
      setNewMsg("");
      loadMessages(selected.id);          // refresca para ver el mensaje enviado
    } catch (e) {
      if (e.name === "AbortError") {
        alert("El servidor no confirmó el envío en 30 segundos. Revisa el chat antes de volver a enviarlo para evitar duplicados.");
      } else {
        alert(e.message || "No se pudo enviar el mensaje");
      }
    } finally {
      clearTimeout(timeout);
      setSending(false);
    }
  };

  const selectInternalImage = (file) => {
    if (!file) return;
    if (!file.type?.startsWith("image/")) {
      alert("Solo se permiten imágenes en mensajes ocultos");
      return;
    }
    if (internalImagePreview) URL.revokeObjectURL(internalImagePreview);
    setInternalImage(file);
    setInternalImagePreview(URL.createObjectURL(file));
  };

  const clearInternalImage = () => {
    if (internalImagePreview) URL.revokeObjectURL(internalImagePreview);
    setInternalImage(null);
    setInternalImagePreview("");
  };

  const saveInternalNote = async () => {
    const file = internalImage;
    if ((!newMsg.trim() && !file) || !selected || sending || uploading) return;
    setSending(true);
    if (file) setUploading(true);
    const text = newMsg.trim();
    try {
      let media = {};
      if (file) {
        if (!file.type?.startsWith("image/")) throw new Error("Solo se permiten imágenes en mensajes ocultos");
        const fd = new FormData();
        fd.append("file", file);
        const rUp = await fetch(`${API}/upload`, {
          method: "POST",
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
          body: fd,
        });
        const dUp = await rUp.json();
        if (!rUp.ok || !dUp.success || !dUp.data) throw new Error(dUp.error || "No se pudo subir la imagen");
        media = { media_url: dUp.data.url, media_type: file.type, media_filename: file.name };
      }
      const r = await fetch(`${API}/conversations/${selected.id}/internal-note`, {
        method: "POST", headers: authH(), body: JSON.stringify({ text, ...media }),
      });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo guardar el mensaje oculto"); return; }
      if (file && !d.data?.media_url) {
        throw new Error("El servidor guardó el texto, pero no guardó la imagen. Reinicia o despliega el backend actualizado e intenta nuevamente.");
      }
      if (d.data) {
        setMessages(prev => prev.some(m => m.id === d.data.id) ? prev : [...prev, d.data]);
      }
      setNewMsg("");
      clearInternalImage();
      loadMessages(selected.id);
    } catch (e) { alert(e.message || "No se pudo guardar el mensaje oculto"); }
    finally { setSending(false); if (file) setUploading(false); }
  };

  const sendPlantilla = async () => {
    if (!selected || sending || uploading) return;

    const clave = newMsg.trim().toUpperCase();
    const plantillas = PLANTILLAS[clave];

    if (!plantillas || !Array.isArray(plantillas) || plantillas.length === 0) {
      alert(
        `Escribe el nombre de la plantilla y pulsa "Plantilla".\nDisponibles: ${Object.keys(PLANTILLAS).join(", ")}`
      );
      return;
    }

    // Seleccionar aleatoriamente una de las 5 variantes
    const indiceAleatorio = Math.floor(Math.random() * plantillas.length);
    const texto = plantillas[indiceAleatorio];

    setSending(true);

    try {
      const r = await fetch(
        `${API}/conversations/${selected.id}/send`,
        {
          method: "POST",
          headers: authH(),
          body: JSON.stringify({
            text: texto
          }),
        }
      );

      const d = await r.json();

      if (!d.success) {
        alert(d.error || "No se pudo enviar la plantilla");
        return;
      }

      // Limpiar el campo después del envío
      setNewMsg("");

      // Recargar mensajes
      loadMessages(selected.id);

    } catch (e) {
      alert(e.message || "No se pudo enviar la plantilla");
    } finally {
      setSending(false);
    }
  };

  const enableNotifications = async () => {
    if (typeof Notification === "undefined") return;
    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    if (permission === "granted") {
      new Notification("Notificaciones activadas", { body: "Recibirás avisos de nuevos mensajes de WhatsApp." });
    }
  };

  // Enviar imagen/PDF: sube el archivo y lo manda por WhatsApp
  const sendFile = async (file) => {
    if (!file || !selected || uploading) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const rUp = await fetch(`${API}/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        body: fd,
      });
      const uploadText = await rUp.text();
      let dUp = {};
      try { dUp = uploadText ? JSON.parse(uploadText) : {}; } catch { /* respuesta HTML del proxy */ }
      if (!rUp.ok || !dUp.success || !dUp.data) {
        const detalle = dUp.error
          || (rUp.status === 413 ? "El archivo es demasiado grande para el servidor" : "El servidor no devolvio una respuesta valida");
        throw new Error(`No se pudo subir el archivo (${rUp.status || "sin respuesta"}): ${detalle}`);
      }

      const r = await fetch(`${API}/conversations/${selected.id}/send`, {
        method: "POST", headers: authH(),
        body: JSON.stringify({
          text: newMsg.trim(),   // el texto escrito va como caption (opcional)
          media_url: dUp.data.url,
          media_type: dUp.data.mimetype?.startsWith("image/") ? "image" : dUp.data.mimetype?.startsWith("video/") ? "video" : dUp.data.mimetype?.startsWith("audio/") ? "audio" : "document",
          media_filename: dUp.data.originalname,
        }),
      });
      const sendText = await r.text();
      let d = {};
      try { d = sendText ? JSON.parse(sendText) : {}; } catch { /* respuesta HTML del proxy */ }
      if (!r.ok || !d.success) {
        const detalle = d.error || "El servidor no devolvio una respuesta valida";
        throw new Error(`El archivo se subio, pero no se pudo enviar (${r.status || "sin respuesta"}): ${detalle}`);
      }
      setNewMsg("");
      loadMessages(selected.id);
      return true;
    } catch (e) {
      console.error("[WaInbox] Error enviando archivo:", e);
      alert(e.message || "Error enviando el archivo");
    } finally { setUploading(false); }
  };

  // Plantillas predeterminadas (cargadas por supervisión): se envían tal cual,
  // con {{nombre}} reemplazado por el nombre del contacto.
  const enviarPlantillaPredeterminada = async (p) => {
    if (!selected || enviandoPlantilla) return;
    setEnviandoPlantilla(true);
    try {
      const r = await fetch(`${API}/conversations/${selected.id}/send`, {
        method: "POST", headers: authH(),
        body: JSON.stringify({
          text: rellenarPlantilla(p.texto, selected.contact_name),
          ...(p.media_url ? { media_url: p.media_url, media_type: p.media_type || "image", media_filename: p.media_filename } : {}),
        }),
      });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo enviar la plantilla"); return; }
      setVerPlantillas(false);
      loadMessages(selected.id);
    } catch (e) {
      console.error("[WaInbox] Error enviando plantilla:", e);
      alert("Error enviando la plantilla");
    } finally { setEnviandoPlantilla(false); }
  };

  // WhatsApp/Baileys no expone una API soportada para originar llamadas.
  // Abrimos el chat oficial del contacto: desde allí el asesor puede iniciar
  // voz o video y WhatsApp se encarga de todo el flujo multimedia.
  const openWhatsAppForCall = () => {
    const phone = String(selected?.wa_number || "").replace(/\D/g, "");
    if (!phone) {
      alert("La conversación no tiene un número de WhatsApp válido.");
      return;
    }
    const popup = window.open(`https://wa.me/${encodeURIComponent(phone)}`, "_blank");
    if (!popup) {
      alert("Permite las ventanas emergentes para abrir WhatsApp y realizar la llamada.");
      return;
    }
    popup.opener = null;
  };

  // ── Piloto Llamadas PC: el agente local pide el número al backend; aquí nunca se usa ──
  const agentePc = async (ruta, body) => {
    const r = await fetch(`${AGENTE_PC}${ruta}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    return r.json();
  };
  const llamarDesdePc = async () => {
    if (!selected?.id || llamandoPc) return;
    setLlamandoPc(true);
    try {
      const d = await agentePc("/llamar", {
        conversation_id: String(selected.id),
        token: localStorage.getItem("token"),
      });
      if (d.ok) setLlamadaPc({ inicio: Date.now() });
      else alert(d.error || "No se pudo iniciar la llamada");
    } catch {
      alert("El agente de llamadas no responde en esta PC. Usa el Inbox del ERP (no la pestaña de Bitrix) y avisa a Desarrollo.");
    } finally {
      setLlamandoPc(false);
    }
  };
  const colgarPc = async () => {
    try {
      const d = await agentePc("/colgar");
      if (!d.ok) alert("La llamada ya había terminado o no se pudo colgar.");
    } catch {
      alert("El agente de llamadas no responde en esta PC.");
    } finally {
      setLlamadaPc(null);
    }
  };
  const duracionPc = () => {
    if (!llamadaPc) return "00:00";
    const seg = Math.floor((Date.now() - llamadaPc.inicio) / 1000);
    return `${String(Math.floor(seg / 60)).padStart(2, "0")}:${String(seg % 60).padStart(2, "0")}`;
  };

  // En el APK abre la negociación en Bitrix24 Mobile para que el asesor llame
  // desde allí. En navegador conserva la cola del Automarcador de la PC.
  const [llamandoBitrix, setLlamandoBitrix] = useState(false);
  // En la APK de WABOT (Android) se abre la negociación en la app de Bitrix del
  // mismo celular; el asesor toca el ícono de teléfono y llama por Bitrix24.
  const esApkWabot = () => Boolean(window.Capacitor?.isNativePlatform?.())
    || (/Android/i.test(navigator.userAgent) && /; wv\)/.test(navigator.userAgent));
  // Llamar por WhatsApp Desktop de esta PC: abre el enlace erpllamar: que
  // atiende el programa de "Llamadas WhatsApp" (instalar-llamadas-whatsapp.bat).
  const llamarPorWhatsapp = () => {
    const numero = String(selected?.wa_number || "").replace(/\D/g, "");
    if (!numero) { alert("Esta conversación no tiene un número válido."); return; }
    const a = document.createElement("a");
    a.href = `erpllamar:${numero}`;
    a.click();
  };
  const llamarPorBitrix = async () => {
    if (!selected?.id || llamandoBitrix) return;
    const urlDeal = selected.bitrix_deal_id ? bitrixDealUrl(selected.bitrix_deal_id) : null;
    if (esApkWabot() && urlDeal) {
      // Fuera de allowNavigation, Capacitor lo abre con Android: entra a la app de Bitrix.
      window.location.href = urlDeal;
      return;
    }
    setLlamandoBitrix(true);
    try {
      const destino = decidirDestinoLlamadaBitrix({
        esApk: esAplicacionWabot(window.Capacitor),
        empresa: USER_EMPRESA,
        dealId: selected.bitrix_deal_id || dealId,
      });
      if (destino.tipo === "error") {
        alert(destino.mensaje);
        return;
      }
      if (destino.tipo === "abrir_negociacion") {
        const launcher = window.Capacitor?.Plugins?.BitrixLauncher;
        if (!launcher?.open) throw new Error("BitrixLauncher no disponible");
        const resultado = await launcher.open({ url: destino.url });
        if (!resultado?.opened) alert("No se pudo abrir la negociación en Bitrix24 Mobile. Verifica que la app esté instalada.");
        return;
      }
      const r = await fetch(`${API}/conversations/${selected.id}/llamar-bitrix`, { method: "POST", headers: authH(false) });
      const d = await r.json();
      if (d.success) alert("Llamada enviada. Contéstala en el Automarcador de Bitrix (PC). Debe estar abierto y en 'Iniciar'.");
      else alert(d.error || "No se pudo iniciar la llamada");
    } catch {
      alert(esAplicacionWabot(window.Capacitor)
        ? "No se pudo abrir Bitrix24 Mobile. Verifica que la app esté instalada."
        : "No se pudo conectar con el servidor.");
    } finally {
      setLlamandoBitrix(false);
    }
  };

  const takeOver = async () => {
    await fetch(`${API}/conversations/${selected.id}/takeover`, { method: "POST", headers: authH(false) });
    setSelected(s => ({ ...s, status: "human_takeover" }));
    setConversations(prev => prev.map(c => c.id === selected.id ? { ...c, status: "human_takeover" } : c));
  };

  const returnToBot = async () => {
    if (!selected?.id || returningToBot) return;
    setReturningToBot(true);
    try {
      const response = await fetch(`${API}/conversations/${selected.id}/return-to-bot`, { method: "POST", headers: authH(false) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) throw new Error(payload.error || "No se pudo regresar al bot");
      setSelected(s => ({ ...s, status: "active" }));
      setConversations(prev => prev.map(c => c.id === selected.id ? { ...c, status: "active" } : c));
    } catch (error) {
      alert(`${error.message}. La conversación continúa bajo control humano.`);
    } finally {
      setReturningToBot(false);
    }
  };

  // Eliminar chat (solo Administrador). Borra la conversación y sus mensajes.
  const deleteConv = async () => {
    if (!selected) return;
    if (!confirm(`¿Eliminar el chat con ${numVisible(selected.wa_number)}? Se borrarán todos sus mensajes. Esta acción no se puede deshacer.`)) return;
    try {
      const r = await fetch(`${API}/conversations/${selected.id}`, { method: "DELETE", headers: authH(false) });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo eliminar"); return; }
      setConversations(prev => prev.filter(c => c.id !== selected.id));
      setSelected(null);
    } catch { alert("No se pudo eliminar el chat"); }
  };

  // Iniciar conversación: por número directo o por ID de negociación
  const startConversation = async () => {
    if (bitrixBusy) return;
    const body = {};
    if (dealId) {
      body.bitrix_id = String(dealId);
    } else
      if (newMode === "phone") {
        if (!newPhone.trim()) return;
        body.phone = newPhone.trim();
        if (bitrixId.trim()) body.bitrix_id = bitrixId.trim(); // opcional
      } else {
        if (!bitrixId.trim()) return;
        body.bitrix_id = bitrixId.trim();
      }
    if (CAN_PICK_LINE && newLineId) body.line_id = newLineId;

    setBitrixBusy(true);
    try {
      const r = await fetch(`${API}/bitrix/start`, {
        method: "POST", headers: authH(),
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo iniciar la conversación"); return; }
      if (!dealId || String(d.data.bitrix_deal_id) === String(dealId)) setConversations(prev => [d.data, ...prev.filter(c => c.id !== d.data.id)].slice(0, singleDealConversation ? 1 : undefined));
      if (!dealId || String(d.data.bitrix_deal_id) === String(dealId)) setSelected(d.data);
      setBitrixModal(null); setBitrixId(""); setNewPhone("");
    } catch (e) {
      alert("Error al iniciar la conversación");
    } finally { setBitrixBusy(false); }
  };

  // Asociar un ID Bitrix a la conversación abierta
  const addBitrixId = async () => {
    const id = bitrixId.trim();
    if (!id || !selected || bitrixBusy) return;
    setBitrixBusy(true);
    try {
      const r = await fetch(`${API}/conversations/${selected.id}/bitrix`, {
        method: "PUT", headers: authH(),
        body: JSON.stringify({ bitrix_id: id }),
      });
      const d = await r.json();
      if (!d.success) { alert(d.error || "No se pudo guardar"); return; }
      setSelected(s => ({ ...s, bitrix_deal_id: id }));
      setConversations(prev => prev.map(c => c.id === selected.id ? { ...c, bitrix_deal_id: id } : c));
      setBitrixModal(null); setBitrixId("");
    } finally { setBitrixBusy(false); }
  };

  const cerrarCobertura = () => {
    setCoverageOpen(false); setCoverageInput(""); setCoverageCoords(null);
    setCoverageResult(null); setCoverageError(""); setCoverageCopied(false);
  };

  const abrirCobertura = (coords = null) => {
    setCoverageInput(coords ? `${coords.lat}, ${coords.lon}` : "");
    setCoverageCoords(coords); setCoverageResult(null); setCoverageError("");
    setCoverageCopied(false); setCoverageOpen(true);
  };

  const contextoCobertura = () => JSON.stringify({
    conversation_id: selected?.id,
    conversation_ids: selected?.conversation_ids || [selected?.id].filter(Boolean),
    bitrix_deal_id: String(selected?.bitrix_deal_id || dealId || ""),
    contact_name: selected?.contact_name || null,
    wa_number: selected?.wa_number || null,
    line_id: selected?.line_id || null,
    line_name: selected?.line_name || null,
  });

  const extraerCoordenadasCobertura = async () => {
    if (!coverageInput.trim()) return setCoverageError("Pega la ubicacion enviada por el cliente.");
    setCoverageBusy(true); setCoverageError(""); setCoverageResult(null);
    try {
      const parsed = await fetch(`${COVERAGE_API}/resolve-link`, {
        method: "POST", headers: authH(), body: JSON.stringify({ link: coverageInput.trim() }),
      });
      const data = await parsed.json();
      if (!parsed.ok) throw new Error(data.message || "No se pudieron extraer las coordenadas.");
      setCoverageCoords({ lat: data.lat, lon: data.lon });
    } catch (error) {
      setCoverageCoords(null);
      setCoverageError(error.message || "No se pudieron extraer las coordenadas.");
    } finally { setCoverageBusy(false); }
  };

  const consultarCobertura = async () => {
    const negociacion = String(selected?.bitrix_deal_id || dealId || "");
    setCoverageBusy(true); setCoverageError(""); setCoverageResult(null);
    try {
      const coords = coverageCoords;
      if (!coords) throw new Error("Primero extrae las coordenadas.");
      const qs = new URLSearchParams({
        lat: String(coords.lat), lon: String(coords.lon),
        negociacion_titulo: selected?.contact_name || "", chat: contextoCobertura(),
      });
      // La negociación sirve para auditoría, pero no es requisito para
      // comprobar un punto geográfico. Así los chats todavía no vinculados
      // también pueden consultar cobertura.
      if (negociacion) qs.set("negociacion_id", negociacion);
      const response = await fetch(`${COVERAGE_API}/check?${qs}`, { headers: authH(false) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "No se pudo consultar cobertura.");
      setCoverageResult(data);
    } catch (error) {
      setCoverageError(error.message || "No se pudo consultar cobertura.");
    } finally { setCoverageBusy(false); }
  };

  const copiarRespuestaCobertura = async () => {
    if (!coverageResult || !coverageCaptureRef.current || coverageCopying) return;
    setCoverageCopying(true);
    setCoverageCopied(false);
    setCoverageError("");
    try {
      if (!window.ClipboardItem || !navigator.clipboard?.write) {
        throw new Error("Este navegador no permite copiar imagenes al portapapeles.");
      }

      const crearPng = (async () => {
        if (!window.html2canvas) {
          await new Promise((resolve, reject) => {
            const existente = document.querySelector('script[data-html2canvas="coverage"]');
            if (existente) {
              existente.addEventListener("load", resolve, { once: true });
              existente.addEventListener("error", reject, { once: true });
              return;
            }
            const script = document.createElement("script");
            script.src = "https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js";
            script.dataset.html2canvas = "coverage";
            script.onload = resolve;
            script.onerror = () => reject(new Error("No se pudo cargar el generador de imagen."));
            document.head.appendChild(script);
          });
        }
        const canvas = await window.html2canvas(coverageCaptureRef.current, {
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          scale: 2,
          logging: false,
        });
        return new Promise((resolve, reject) => canvas.toBlob(
          (blob) => blob ? resolve(blob) : reject(new Error("No se pudo generar la imagen del mapa.")),
          "image/png",
        ));
      })();

      // La escritura se inicia dentro del clic para conservar el permiso del navegador.
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": crearPng })]);
      setCoverageCopied(true);
    } catch (error) {
      setCoverageError(error.message || "No se pudo copiar el mapa. Verifica los permisos del portapapeles.");
    } finally {
      setCoverageCopying(false);
    }
  };

  // Segunda barrera local: los eventos del socket pueden insertar/actualizar
  // conversaciones entre dos respuestas HTTP. Nunca deben saltarse los
  // filtros que el usuario ve activos en pantalla.
  const filtered = conversations.filter(c => conversacionCoincideFiltros(c, { search, lineFilter, filter }));

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-6 h-6 border-2 border-green-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  const accionesChat = selected ? (
    <>
              {/* Llamar por la telefonía de Bitrix (Automarcador) */}
              <button onClick={llamarPorBitrix} disabled={llamandoBitrix}
                title="Llamar a este contacto por la telefonía de Bitrix"
                className="text-xs bg-amber-50 border border-amber-200 text-amber-700 px-3 py-1.5 rounded-lg hover:bg-amber-100 transition-colors disabled:opacity-60 whitespace-nowrap">
                {llamandoBitrix ? "Enviando…" : "📞 Llamar (Bitrix)"}
              </button>
              {/* Llamar por WhatsApp Desktop (solo en PC; requiere el programa instalado) */}
              {!esApkWabot() && (
                <button onClick={llamarPorWhatsapp}
                  title="Llamar con el WhatsApp Desktop de esta PC (requiere el programa de Llamadas WhatsApp)"
                  className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-1.5 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap">
                  📱 Llamar (WhatsApp)
                </button>
              )}
              {/* Llamadas: solo por Bitrix (botón de arriba). Se retiran el piloto
                  de WhatsApp Desktop y el enlace wa.me para evitar confusión. */}
              {!dealId && (selected.bitrix_deal_id ? (
                <a href={bitrixDealUrl(selected.bitrix_deal_id) || "#"} target="_blank" rel="noopener noreferrer"
                  onClick={e => { if (!bitrixDealUrl(selected.bitrix_deal_id)) { e.preventDefault(); alert("Tu empresa no tiene enlace de Bitrix configurado."); } }}
                  title={`Abrir negociación ${selected.bitrix_deal_id} en Bitrix`}
                  className="text-xs bg-indigo-50 border border-indigo-200 text-indigo-700 px-3 py-1.5 rounded-lg hover:bg-indigo-100 transition-colors">
                  🔗 Bitrix #{selected.bitrix_deal_id}
                </a>
              ) : (
                <button onClick={() => { setBitrixId(""); setBitrixModal("add"); }}
                  title="Asociar un ID de negociación de Bitrix a esta conversación"
                  className="text-xs bg-indigo-50 border border-indigo-200 text-indigo-700 px-3 py-1.5 rounded-lg hover:bg-indigo-100 transition-colors">
                  + ID Bitrix
                </button>
              ))}
              {(selected.bitrix_deal_id || dealId) && (
                <button
                  onClick={() => abrirCobertura()}
                  title="Consultar cobertura para esta negociacion"
                  className="text-xs bg-cyan-50 border border-cyan-200 text-cyan-700 px-3 py-1.5 rounded-lg hover:bg-cyan-100 transition-colors"
                >
                  Consultar cobertura
                </button>
              )}
              {IS_ADMIN && (
                <button onClick={() => exportChatPDF({
                  wa_number: selected.wa_number,
                  contact_name: selected.contact_name,
                  line_name: selected.line_name,
                  messages,
                })}
                  title="Exportar conversación a PDF"
                  className="text-xs bg-slate-50 border border-slate-200 text-slate-600 px-3 py-1.5 rounded-lg hover:bg-slate-100 transition-colors">
                  📄 PDF
                </button>
              )}
              {!["human", "human_takeover"].includes(selected.status) ? (
                <button onClick={takeOver}
                  className="text-xs bg-blue-50 border border-blue-200 text-blue-700 px-3 py-1.5 rounded-lg hover:bg-blue-100 transition-colors">
                  👤 Tomar control
                </button>
              ) : (
                <button onClick={returnToBot} disabled={returningToBot}
                  title="Nexo IA analizará el chat, responderá y luego devolverá el control al bot"
                  className="text-xs bg-purple-50 border border-purple-200 text-purple-700 px-3 py-1.5 rounded-lg hover:bg-purple-100 transition-colors disabled:opacity-60 disabled:cursor-wait">
                  {returningToBot ? "✨ Nexo IA analizando…" : "🤖 Regresar a bot"}
                </button>
              )}
              {IS_ADMIN && (
                <button onClick={deleteConv}
                  title="Eliminar este chat (solo administrador)"
                  className="text-xs bg-red-50 border border-red-200 text-red-600 px-3 py-1.5 rounded-lg hover:bg-red-100 transition-colors">
                  🗑️ Eliminar
                </button>
              )}
    </>
  ) : null;


  return (
    <div className="flex h-[calc(100vh-120px)] gap-0 -mx-6 -mb-6">
      {/* Lista de conversaciones */}
      <div className={`flex flex-col border-r border-[#d1d7db] bg-white ${selected ? "hidden md:flex" : "flex"} w-full md:w-[380px] flex-shrink-0`}>
        <div className="px-3 pt-3 pb-2 bg-white">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xl font-bold text-[#111b21]">{dealId ? `💬 Negociación #${dealId}` : "💬 Inbox"}</h2>
            {!dealId && (
              <button onClick={() => { setBitrixId(""); setBitrixModal("new"); }}
                title="Iniciar conversación con un ID de negociación de Bitrix"
                className="text-xs bg-[#00a884] hover:bg-[#008f6f] text-white px-3 py-1.5 rounded-full font-medium transition-colors">
                + Nueva
              </button>
            )}
          </div>
          {!dealId && notificationPermission !== "granted" && notificationPermission !== "unsupported" && (
            <button type="button" onClick={enableNotifications}
              title={notificationPermission === "denied" ? "Habilita las notificaciones en los permisos del navegador" : "Permitir avisos de nuevos mensajes"}
              className="w-full mb-2 text-xs border border-amber-300 bg-amber-50 text-amber-800 px-3 py-1.5 rounded-lg font-medium">
              🔔 {notificationPermission === "denied" ? "Notificaciones bloqueadas por el navegador" : "Activar notificaciones"}
            </button>
          )}
          {/* Buscador, filtro por línea y filtro de estado: no aplican en modo
              negociación (acotado a un solo Deal), así que se ocultan. */}
          {!dealId && (
            <>
              <input type="text" placeholder="Nombre, teléfono o ID Bitrix…" value={search} onChange={e => setSearch(e.target.value)}
                className="w-full bg-[#f0f2f5] rounded-lg px-4 py-2 text-sm text-[#111b21] placeholder-[#667781] focus:outline-none focus:ring-1 focus:ring-[#00a884] mb-2" />

              {/* Filtro por usuario/línea (admin y supervisor) */}
              {CAN_PICK_LINE && lines.length > 0 && (
                <select value={lineFilter} onChange={e => setLineFilter(e.target.value)}
                  className="w-full bg-[#f0f2f5] rounded-lg px-3 py-2 text-sm text-[#111b21] focus:outline-none focus:ring-1 focus:ring-[#00a884] mb-2">
                  <option value="">👥 Todos los asesores / líneas</option>
                  {lines.map(l => (
                    <option key={l.id} value={l.id}>
                      {l.owner_username ? `${l.owner_username} — ` : ""}{l.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex gap-1">
                {[
                  { key: "all", label: "Todos" },
                  { key: "active", label: "Activos" },
                  { key: "human_takeover", label: "Humano" },
                  { key: "closed", label: "Cerrados" },
                ].map(f => (
                  <button key={f.key} onClick={() => setFilter(f.key)}
                    className={`text-[13px] px-3 py-1 rounded-full font-medium transition-colors ${filter === f.key ? "bg-[#d9fdd3] text-[#008069]" : "bg-[#f0f2f5] text-[#54656f] hover:bg-[#e9edef]"
                      }`}>
                    {f.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="text-center py-12 px-4 text-slate-400">
              <div className="text-3xl mb-2">💬</div>
              <div className="text-sm">
                {dealId ? `Esta negociación (#${dealId}) no tiene ningún chat de WhatsApp vinculado todavía.` : "No hay conversaciones"}
              </div>
              {dealId && (
                <button onClick={() => { setBitrixId(dealId); setNewMode("bitrix"); setBitrixModal("new"); }}
                  title="Vincular un chat de WhatsApp a esta negociación"
                  className="mt-3 text-xs bg-green-600 hover:bg-green-500 text-white px-3 py-1.5 rounded-lg font-medium transition-colors">
                  + Vincular esta negociación
                </button>
              )}
            </div>
          ) : filtered.map(conv => (
            <button key={conv.id} onClick={() => selectConv(conv)}
              className={`w-full text-left pl-3 pr-4 py-2.5 hover:bg-[#f5f6f6] transition-colors flex gap-3 items-center ${selected?.id === conv.id ? "bg-[#f0f2f5]" : ""
                }`}
            >
              <div className="w-12 h-12 rounded-full bg-[#dfe5e7] flex items-center justify-center text-[#54656f] font-semibold text-lg flex-shrink-0">
                {(conv.contact_name || (pilotoPc ? "" : conv.wa_number) || "?").charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0 border-b border-[#e9edef] pb-2.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[15px] text-[#111b21] truncate">
                    {conv.contact_name || numVisible(conv.wa_number)}
                  </span>
                  <span className={`text-xs flex-shrink-0 ${conv.unread_count > 0 ? "text-[#25d366] font-medium" : "text-[#667781]"}`}>{timeAgo(conv.last_msg_at)}</span>
                </div>
                {conv.last_message && (
                  <div className="text-sm text-[#667781] truncate mt-0.5">
                    {conv.last_direction === "out" ? "Tú: " : ""}{conv.last_message}
                  </div>
                )}
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${STATUS_BADGE[conv.status] || STATUS_BADGE.active}`}>
                    {STATUS_LABEL[conv.status] || conv.status}
                  </span>
                  {conv.line_name && (
                    <span className="text-xs text-[#667781] truncate">📱 {conv.line_name}</span>
                  )}
                  {conv.unread_count > 0 && (
                    <span className="ml-auto bg-[#25d366] text-white text-[11px] rounded-full min-w-[20px] h-5 px-1 flex items-center justify-center font-semibold flex-shrink-0">
                      {conv.unread_count > 9 ? "9+" : conv.unread_count}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Panel de chat */}
      {selected ? (
        <div className="flex-1 flex flex-col min-w-0 bg-[#efeae2]" style={WA_FONDO}>
          {/* Header */}
          <div className="bg-[#f0f2f5] border-b border-[#d1d7db] px-4 py-2.5 flex items-center gap-3">
            <button onClick={() => setSelected(null)} className="md:hidden text-slate-400 mr-1">←</button>
            <div className="w-10 h-10 rounded-full bg-[#dfe5e7] flex items-center justify-center text-[#54656f] font-semibold flex-shrink-0">
              {(selected.contact_name || (pilotoPc ? "" : selected.wa_number) || "?").charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[#111b21] text-base truncate">
                {selected.contact_name || numVisible(selected.wa_number)}
              </div>
              <div className="text-xs text-[#667781]">{numVisible(selected.wa_number)}</div>
            </div>
            <div className="hidden md:flex gap-2">{accionesChat}</div>
            <div className="md:hidden relative flex-shrink-0">
              <button onClick={() => setAccionesAbiertas(v => !v)} aria-label="Acciones"
                className="text-[#54656f] text-2xl leading-none px-2 py-1">⋮</button>
              {accionesAbiertas && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setAccionesAbiertas(false)} />
                  <div className="absolute right-0 top-full mt-1 z-40 flex flex-col items-stretch gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-lg min-w-[200px]"
                    onClick={() => setAccionesAbiertas(false)}>
                    {accionesChat}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Panel de llamada en curso (piloto) — siempre visible */}
                  {llamadaPc && (
                    <div className="fixed bottom-6 right-6 z-50 bg-white border border-emerald-200 shadow-xl rounded-xl px-4 py-3 flex items-center gap-3">
                      <span className="text-lg">📞</span>
                      <div className="text-sm">
                        <div className="font-semibold text-slate-700">Llamada en curso</div>
                        <div className="text-xs text-slate-500 tabular-nums">{duracionPc()}</div>
                      </div>
                      <button onClick={colgarPc}
                        className="ml-2 text-xs bg-red-600 text-white px-3 py-1.5 rounded-lg hover:bg-red-700 transition-colors">
                        Colgar
                      </button>
                    </div>
                  )}

          {/* Mensajes */}
          <div className="flex-1 overflow-y-auto px-4 md:px-16 py-4 space-y-1">
            {messages.length === 0 && (
              <div className="text-center py-12 text-slate-400 text-sm">Sin mensajes aún</div>
            )}
            {messages.map((msg, i) => (
              <Fragment key={msg.id || i}>
                {(i === 0 || new Date(msg.timestamp).toLocaleDateString("es-EC") !== new Date(messages[i - 1].timestamp).toLocaleDateString("es-EC")) &&
                  <div className="flex justify-center py-3"><time dateTime={msg.timestamp} className="rounded-lg bg-white px-3 py-1 text-xs text-[#54656f] shadow-sm">{new Date(msg.timestamp).toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric" })}</time></div>}
                <div className={`flex ${msg.type === "call" ? "justify-center" : msg.direction === "out" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[75%] rounded-lg px-2.5 pt-1.5 pb-1 text-[14.2px] leading-[19px] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] ${msg.type === "internal_note"
                    ? "bg-slate-700 text-white border border-slate-600 shadow-sm"
                    : msg.type === "call"
                      ? "bg-slate-100 text-slate-700 border border-slate-300 shadow-sm"
                      : msg.direction === "out"
                        ? "bg-[#d9fdd3] text-[#111b21] rounded-tr-none"
                        : "bg-white text-[#111b21] rounded-tl-none"
                    }`}>
                    {msg.type === "internal_note" && <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300">🔒 Mensaje oculto · {msg.metadata?.author || "Usuario"}</div>}
                    {msg.type === "call" && <div className="mb-1 font-semibold">{msg.metadata?.video ? "🎥" : "📞"} {msg.direction === "out" ? "Llamada del asesor" : "Llamada del cliente"}</div>}
                    {msg.type === "location" && msg.metadata?.latitude != null ? (
                      <div className="mb-1 rounded-lg bg-black/10 px-4 py-3">
                        <a href={`https://www.google.com/maps?q=${msg.metadata.latitude},${msg.metadata.longitude}`} target="_blank" rel="noopener noreferrer"
                          className="block font-medium underline">📍 Ver ubicación</a>
                        {(selected.bitrix_deal_id || dealId) && (
                          <button onClick={() => abrirCobertura({ lat: msg.metadata.latitude, lon: msg.metadata.longitude })}
                            className="mt-2 rounded-md bg-cyan-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-cyan-700">
                            Consultar cobertura
                          </button>
                        )}
                      </div>
                    ) : msg.media_url && isImage(msg) ? (
                      <a href={mediaSrc(msg.media_url)} target="_blank" rel="noopener noreferrer">
                        <img src={mediaSrc(msg.media_url)} alt="imagen"
                          className="rounded-lg max-h-48 mb-1 border border-black/10" />
                      </a>
                    ) : msg.media_url && msg.type === "audio" ? (
                      <audio controls src={mediaSrc(msg.media_url)} className="max-w-full mb-1" />
                    ) : msg.media_url && msg.type === "video" ? (
                      <video controls src={mediaSrc(msg.media_url)} className="max-w-full max-h-72 rounded-lg mb-1" />
                    ) : msg.media_url ? (
                      <a href={mediaSrc(msg.media_url)} target="_blank" rel="noopener noreferrer"
                        className="text-xs underline text-[#027eb5]">
                        📎 Ver archivo
                      </a>
                    ) : msg.metadata?.media_pending && ["image", "audio", "video", "document", "sticker"].includes(msg.type) ? (
                      <div className="mb-1 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
                        Recuperando {msg.type === "audio" ? "audio" : msg.type === "image" ? "imagen" : "archivo"} de WhatsApp…
                      </div>
                    ) : !msg.content && MEDIA_SIN_ARCHIVO[msg.type] ? (
                      <p className="text-xs italic text-[#667781]">{MEDIA_SIN_ARCHIVO[msg.type]} (no se pudo mostrar aquí; míralo en el teléfono)</p>
                    ) : null}
                    {msg.content && <p className="whitespace-pre-wrap">{msg.content}</p>}
                    <div className={`text-[11px] mt-0.5 text-right ${msg.type === "internal_note" ? "text-slate-300" : "text-[#667781]"}`}>
                      {(msg.line_phone || msg.line_name) && !["internal_note"].includes(msg.type) && (
                        <span title="Línea por la que salió/entró este mensaje" className="mr-1.5 rounded bg-black/5 px-1">
                          vía {msg.line_phone || msg.line_name}
                        </span>
                      )}
                      {new Date(msg.timestamp).toLocaleTimeString("es-GT", { hour: "2-digit", minute: "2-digit" })}
                      {msg.direction === "out" && !["internal_note", "call"].includes(msg.type) && (
                        <span title={msg.status === "read" ? "Leído" : msg.status === "delivered" ? "Entregado" : "Enviado"}
                          className={`ml-1 font-semibold ${msg.status === "read" ? "text-[#53bdeb]" : "text-[#667781]"}`}>
                          {msg.status === "read" || msg.status === "delivered" ? "✓✓" : "✓"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </Fragment>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="bg-[#f0f2f5] px-3 py-2 md:pr-24 flex flex-col gap-2">
            {internalImagePreview && (
              <div className="basis-full flex items-center gap-3 rounded-xl border border-slate-300 bg-slate-50 p-2">
                <img src={internalImagePreview} alt="Vista previa del mensaje oculto"
                  className="h-16 w-16 rounded-lg object-cover border border-slate-200" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-700">🔒 Imagen para mensaje oculto</div>
                  <div className="truncate text-xs text-slate-500">{internalImage?.name}</div>
                </div>
                <button type="button" onClick={clearInternalImage} disabled={sending || uploading}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
                  Quitar
                </button>
              </div>
            )}
            <div className="flex items-end gap-2">
            <label className={`cursor-pointer text-xl px-2 py-1.5 rounded-full hover:bg-[#e9edef] transition-colors ${uploading ? "opacity-40 pointer-events-none" : ""}`}
              title="Enviar imagen o PDF">
              {uploading ? "⏳" : "📎"}
              <input
                type="file" accept="image/*,video/*,audio/*,.pdf"
                className="hidden"
                disabled={uploading}
                onChange={e => { sendFile(e.target.files?.[0]); e.target.value = ""; }}
              />
            </label>
            <textarea
              rows={2}
              placeholder="Escribe un mensaje…"
              value={newMsg}
              disabled={sending}
              onChange={e => setNewMsg(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
              onPaste={e => {
                const items = e.clipboardData?.items;
                if (!items) return;
                for (const item of items) {
                  if (item.type && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) { e.preventDefault(); sendFile(file); }
                    break;
                  }
                }
              }}
              className="flex-1 min-w-0 max-h-40 resize-y bg-white rounded-lg px-4 py-2 text-[15px] leading-5 text-[#111b21] placeholder-[#667781] focus:outline-none whitespace-pre-wrap"
            />
            <InboxAudioRecorder key={selected.id} onSend={sendFile} disabled={uploading || sending} />
            <button onClick={send} disabled={sending || !newMsg.trim()}
              aria-label="Enviar" title="Enviar"
              className="bg-[#00a884] hover:bg-[#008f6f] disabled:bg-[#c5cbcf] text-white w-10 h-10 rounded-full flex items-center justify-center transition-colors text-lg">
              {sending ? "…" : "➤"}
            </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <button onClick={saveInternalNote} disabled={sending || uploading || (!newMsg.trim() && !internalImage)}
              title="Guardar solo en el ERP; no se envía al cliente"
              className="bg-white hover:bg-[#e9edef] disabled:opacity-40 text-[#54656f] px-3 py-1.5 rounded-full transition-colors text-xs font-medium">
              🔒 Oculto
            </button>
            <button type="button" onClick={() => setVerPlantillas(true)} disabled={sending || uploading}
              title="Plantillas predeterminadas de tu equipo (texto e imagen)"
              className="bg-white hover:bg-[#e9edef] disabled:opacity-40 text-[#008069] px-3 py-1.5 rounded-full transition-colors text-xs font-semibold">
              🗂️ Plantillas
            </button>
            {verPlantillas && (
              <InboxPlantillasPicker contacto={selected.contact_name} enviando={enviandoPlantilla}
                onClose={() => setVerPlantillas(false)}
                onEnviar={enviarPlantillaPredeterminada}
                onUsarTexto={(p) => { setNewMsg(rellenarPlantilla(p.texto, selected.contact_name)); setVerPlantillas(false); }} />
            )}
            <button onClick={sendPlantilla} disabled={sending || uploading || !newMsg.trim()}
              title="Escribe el nombre de la plantilla (ej. ATC) y pulsa para enviarla al cliente"
              className="bg-white hover:bg-[#e9edef] disabled:opacity-40 text-[#54656f] px-3 py-1.5 rounded-full transition-colors text-xs font-medium">
              📋 Plantilla
            </button>
            <label className={`cursor-pointer bg-white hover:bg-[#e9edef] text-[#54656f] px-3 py-1.5 rounded-full text-xs font-medium ${uploading || sending ? "opacity-40 pointer-events-none" : ""}`}
              title="Guardar una imagen solo en el ERP; no se envía al cliente">
              🔒🖼️
              <input type="file" accept="image/*" className="hidden" disabled={uploading || sending}
                onChange={e => { selectInternalImage(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            </div>
          </div>
        </div>
      ) : (
        <div className="hidden md:flex flex-1 items-center justify-center bg-[#f0f2f5] border-b-[6px] border-[#25d366]">
          <div className="text-center text-slate-400">
            <div className="text-6xl mb-3">💬</div>
            <div className="text-2xl font-light text-[#41525d]">Selecciona una conversación</div>
            <div className="text-sm mt-1">para ver los mensajes</div>
          </div>
        </div>
      )}

      {/* Modal: asociar ID Bitrix a conversación existente */}
      {coverageOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4">
              <div><h3 className="font-extrabold text-slate-800">Consultar cobertura</h3><p className="text-xs text-slate-500">{selected?.bitrix_deal_id || dealId ? `Negociacion #${selected?.bitrix_deal_id || dealId}` : "Consulta por ubicacion"}</p></div>
              <button onClick={cerrarCobertura} className="text-2xl leading-none text-slate-400 hover:text-slate-700">×</button>
            </div>
            <div className="space-y-4 p-5">
              {!coverageResult && <>
                <div>
                  <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-500">Ubicacion enviada por el cliente</label>
                  <textarea value={coverageInput} onChange={(e) => { setCoverageInput(e.target.value); setCoverageCoords(null); }}
                    placeholder="Pega aqui todo lo copiado desde WhatsApp: coordenadas, enlace o ambos..." rows={4} autoFocus
                    className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100" />
                  {coverageCoords && <div className="mt-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-800">
                    <p className="font-extrabold">Coordenadas exactas extraidas</p>
                    <p className="mt-1 font-mono">Lat: {coverageCoords.lat} &nbsp;|&nbsp; Lon: {coverageCoords.lon}</p>
                  </div>}
                </div>
                {coverageError && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{coverageError}</div>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <button onClick={extraerCoordenadasCobertura} disabled={coverageBusy || !coverageInput.trim()}
                    className="rounded-xl bg-slate-700 py-3 text-sm font-extrabold text-white hover:bg-slate-800 disabled:bg-slate-300">
                    {coverageBusy ? "Extrayendo..." : "Extraer coordenadas"}
                  </button>
                  <button onClick={consultarCobertura} disabled={coverageBusy || !coverageCoords}
                    className="rounded-xl bg-cyan-600 py-3 text-sm font-extrabold text-white hover:bg-cyan-700 disabled:bg-slate-300">
                    {coverageBusy ? "Consultando..." : "Consultar cobertura"}
                  </button>
                </div>
              </>}
              {coverageResult && <>
                <div ref={coverageCaptureRef} className="space-y-4 bg-white p-3">
                <div className={`rounded-xl border-2 px-4 py-4 ${coverageResult.hasCoverage ? "border-green-300 bg-green-50" : "border-red-300 bg-red-50"}`}>
                  <p className={`text-xl font-extrabold ${coverageResult.hasCoverage ? "text-green-700" : "text-red-700"}`}>
                    {coverageResult.hasCoverage ? "Si tiene cobertura" : "No tiene cobertura"}
                  </p>
                  {coverageResult.coberturaDetalle && <div className="mt-3 rounded-lg border border-slate-200 bg-white/80 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Por que</p>
                    <p className="mt-1 text-sm text-slate-700">{coverageResult.coberturaDetalle}</p>
                  </div>}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Latitud", Number(coverageResult.latitude).toFixed(6)],
                    ["Longitud", Number(coverageResult.longitude).toFixed(6)],
                    ["Zona", coverageResult.zoneName || "Sin zona"],
                    ["Seguridad", coverageResult.esZonaPeligrosa ? (coverageResult.peligroEtiqueta || "Zona restringida") : "Sin restriccion"],
                    ["Hora", new Date(coverageResult.timestamp).toLocaleString("es-EC")],
                  ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 px-3 py-2.5">
                    <p className="text-[10px] text-slate-500">{label}</p><p className="mt-0.5 break-words text-xs font-bold text-slate-800">{value}</p>
                  </div>)}
                </div>
                <div>
                  <p className="mb-2 text-xs font-bold text-slate-600">Ubicacion en el mapa</p>
                  <MapaCobertura lat={coverageResult.latitude} lon={coverageResult.longitude} modo="cliente" alto={260} zoom={16} interactivo />
                  <LeyendaMapa />
                  <a href={`https://maps.google.com/?q=${coverageResult.latitude},${coverageResult.longitude}`} target="_blank" rel="noopener noreferrer"
                    className="mt-2 inline-block text-xs font-semibold text-blue-600 hover:underline">Abrir en Google Maps</a>
                </div>
                </div>
                {coverageError && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{coverageError}</div>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <button onClick={copiarRespuestaCobertura} disabled={coverageCopying}
                    className="rounded-xl bg-emerald-600 py-3 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60">
                    {coverageCopying ? "Generando imagen..." : coverageCopied ? "Mapa copiado" : "Copiar mapa"}
                  </button>
                  <button onClick={() => { setCoverageInput(""); setCoverageCoords(null); setCoverageResult(null); setCoverageError(""); setCoverageCopied(false); }}
                    className="rounded-xl bg-slate-100 py-3 text-sm font-bold text-slate-700 hover:bg-slate-200">Nueva consulta</button>
                </div>
              </>}
            </div>
          </div>
        </div>
      )}

      {bitrixModal === "add" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
            <div className="p-5 border-b border-slate-100">
              <h3 className="font-bold text-slate-800">Asociar ID Bitrix</h3>
              <p className="text-xs text-slate-500 mt-1">
                Vincula el ID de negociación a la conversación con {numVisible(selected?.wa_number)}.
              </p>
            </div>
            <div className="p-5">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">ID de negociación (Bitrix)</label>
              <input
                type="text" inputMode="numeric" autoFocus placeholder="Ej. 56124"
                value={bitrixId} onChange={e => setBitrixId(e.target.value)}
                onKeyDown={e => e.key === "Enter" && addBitrixId()}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400"
              />
            </div>
            <div className="p-4 border-t border-slate-100 flex gap-3 justify-end">
              <button onClick={() => { setBitrixModal(null); setBitrixId(""); }}
                className="text-sm text-slate-500 px-4 py-2 hover:text-slate-700">Cancelar</button>
              <button onClick={addBitrixId} disabled={bitrixBusy || !bitrixId.trim()}
                className="bg-green-600 hover:bg-green-500 disabled:bg-slate-300 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors">
                {bitrixBusy ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: nueva conversación (por número o por ID Bitrix) */}
      {bitrixModal === "new" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
            <div className="p-5 border-b border-slate-100">
              <h3 className="font-bold text-slate-800">Nueva conversación</h3>
              <p className="text-xs text-slate-500 mt-1">Inicia un chat por número directo o por ID de negociación.</p>
            </div>
            <div className="p-5 space-y-4">
              {/* Selector de modo */}
              <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
                {[{ k: "phone", l: "📱 Por número" }, { k: "bitrix", l: "🔗 Por ID Bitrix" }].map(t => (
                  <button key={t.k} onClick={() => setNewMode(t.k)}
                    className={`flex-1 text-xs py-1.5 rounded-md font-medium transition-colors ${newMode === t.k ? "bg-white text-slate-800 shadow-sm" : "text-slate-500"}`}>
                    {t.l}
                  </button>
                ))}
              </div>

              {newMode === "phone" ? (
                <>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Número de teléfono</label>
                    <input type="text" inputMode="tel" autoFocus placeholder="Ej. 0987654321 o 593987654321"
                      value={newPhone} onChange={e => setNewPhone(e.target.value)}
                      className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">ID de negociación (opcional)</label>
                    <input type="text" inputMode="numeric" placeholder="Ej. 56124 — puedes dejarlo vacío"
                      value={bitrixId} onChange={e => setBitrixId(e.target.value)}
                      className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                  </div>
                </>
              ) : (
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">ID de negociación (Bitrix)</label>
                  <input type="text" inputMode="numeric" autoFocus placeholder="Ej. 56124"
                    value={bitrixId} onChange={e => setBitrixId(e.target.value)}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                  <p className="text-xs text-slate-400 mt-1">Traeremos el teléfono desde Bitrix ({USER_EMPRESA || "—"}).</p>
                </div>
              )}

              {/* Selector de línea (solo admin/supervisor) */}
              {CAN_PICK_LINE && !fixedLineName && (
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Responder desde la línea</label>
                  <select value={newLineId} onChange={e => setNewLineId(e.target.value)}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Automática (primera conectada)</option>
                    {connectedLines.map(l => <option key={l.id} value={l.id}>{l.name}{l.owner_username ? ` · ${l.owner_username}` : ""}</option>)}
                  </select>
                </div>
              )}
            </div>
            <div className="p-4 border-t border-slate-100 flex gap-3 justify-end">
              <button onClick={() => { setBitrixModal(null); setBitrixId(""); setNewPhone(""); }}
                className="text-sm text-slate-500 px-4 py-2 hover:text-slate-700">Cancelar</button>
              <button onClick={startConversation}
                disabled={bitrixBusy || (newMode === "phone" ? !newPhone.trim() : !bitrixId.trim())}
                className="bg-green-600 hover:bg-green-500 disabled:bg-slate-300 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors">
                {bitrixBusy ? "Iniciando…" : "Iniciar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
