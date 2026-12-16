/**
 * WaCampanas.jsx — Gestión de campañas masivas WhatsApp en el ERP
 */
import { useState, useEffect, useCallback } from "react";
import { getSocketCompartido } from "../utils/socketCompartido";
import WaCreationDateFilter from "../components/WaCreationDateFilter";
import { matchesCreationDate, formatCreationDate } from "../utils/waCreationDate";
import { lineaEstaConectada } from "../utils/waLineStatus";
import ReporteUsoCampanas, { puedeVerReporteCampanas } from "../components/ReporteUsoCampanas";
import SelectorLineasCampana, { etiquetaModo } from "../components/SelectorLineasCampana";

const ORIGIN = import.meta.env.VITE_API_URL;
const API = `${ORIGIN}/api/wa`;
// media_url se guarda relativo (/wa-uploads/...) → para mostrarlo hay que anteponer el origen
const mediaSrc = (url) => (!url ? url : /^https?:\/\//.test(url) ? url : `${ORIGIN}${url}`);
const authH = (json = true) => {
  const h = { Authorization: `Bearer ${localStorage.getItem("token")}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
};
const usuarioActual = () => {
  try { return JSON.parse(localStorage.getItem("userProfile") || "{}"); } catch { return {}; }
};
const esAdministrador = () => String(usuarioActual().perfil || "").trim().toUpperCase() === "ADMINISTRADOR";
const fechaAuditoria = (value) => value ? new Intl.DateTimeFormat("es-EC", {
  timeZone: "America/Guayaquil", dateStyle: "short", timeStyle: "medium",
}).format(new Date(value)) : "—";

const STATUS_BADGE = {
  draft:     "bg-slate-100 text-slate-500",
  scheduled: "bg-purple-100 text-purple-600",
  running:   "bg-blue-100 text-blue-600",
  abierta:   "bg-teal-100 text-teal-700",
  paused:    "bg-yellow-100 text-yellow-600",
  finished:  "bg-green-100 text-green-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-500",
  failed:    "bg-red-100 text-red-600",
};
const STATUS_LABEL = {
  draft:     "Borrador", scheduled: "Programada", running: "Enviando",
  abierta:   "Abierta · midiendo respuestas",
  paused:    "Pausada",  finished:  "Finalizada", completed: "Finalizada",
  cancelled: "Cancelada", failed: "Error",
};

// Badges para el estado de cada destinatario en el detalle
const RCPT_BADGE = {
  pending:   "bg-slate-100 text-slate-500",
  sending:   "bg-blue-100 text-blue-600",
  sent:      "bg-sky-100 text-sky-600",
  delivered: "bg-green-100 text-green-700",
  read:      "bg-emerald-100 text-emerald-700",
  failed:    "bg-red-100 text-red-500",
  skipped:   "bg-amber-100 text-amber-700",
};
const RCPT_LABEL = {
  pending: "Pendiente", sending: "Enviando", sent: "Enviado",
  delivered: "Entregado", read: "Leído", failed: "Fallido", skipped: "Saltado",
};

// Días de la semana para el picker de horario de envío. Se muestran en
// orden Lun→Dom, pero el value sigue la convención de Date#getDay()
// (0=domingo ... 6=sábado) porque así los guarda el backend.
const DIAS_SEMANA = [
  { value: 1, label: "Lun" },
  { value: 2, label: "Mar" },
  { value: 3, label: "Mié" },
  { value: 4, label: "Jue" },
  { value: 5, label: "Vie" },
  { value: 6, label: "Sáb" },
  { value: 0, label: "Dom" },
];
// Jornada global de campañas: 07:00 a 21:00 (el backend la aplica a todas).
const HORAS_DIA = Array.from({ length: 15 }, (_, i) => i + 7);

// Preview de mensaje con variables de ejemplo
const PREVIEW_VARS = { nombre: "María", numero: "0999999999" };
const interpolate = (text) =>
  (text || "").replace(/\{\{(\w+)\}\}/g, (_, k) => PREVIEW_VARS[k] ?? `{{${k}}}`);

const emptyForm = {
  name: "", line_ids: [], modo_responsable: "libre", list_id: "",
  min_delay_secs: 8, max_delay_secs: 20,
  batch_size: 50, batch_pause_secs: 120,
  send_days: [], send_hour_from: "", send_hour_to: "",
  bot_id: "",
};

export default function WaCampanas() {
  const [campaigns, setCampaigns]   = useState([]);
  const [verReporte, setVerReporte] = useState(false);
  const PUEDE_VER_REPORTE = puedeVerReporteCampanas();
  const [lines, setLines]           = useState([]);
  const [lists, setLists]           = useState([]);
  const [bots, setBots]             = useState([]);
  const [loading, setLoading]       = useState(true);
  const [modal, setModal]           = useState(null); // "new" | campaign_id
  const [form, setForm]             = useState(emptyForm);
  const [variants, setVariants]     = useState([{ label: "Variante 1", message_text: "" }]);
  const [saving, setSaving]         = useState(false);
  const [detail, setDetail]         = useState(null); // campaign con variantes
  const [audit, setAudit]           = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const PUEDE_AUDITAR = esAdministrador();
  const [search, setSearch]         = useState("");
  const [creationDates, setCreationDates] = useState({ desde: "", hasta: "" });
  const [uploadingIdx, setUploadingIdx] = useState(null); // índice de variante subiendo imagen

  // Normaliza la respuesta de la API: SIEMPRE devuelve un array
  const asArray = (d) => (Array.isArray(d?.data) ? d.data : Array.isArray(d) ? d : []);

  const load = useCallback(async () => {
    try {
      const [rC, rL, rLists] = await Promise.all([
        fetch(`${API}/campaigns`, { headers: authH(false) }),
        fetch(`${API}/lines`,    { headers: authH(false) }),
        fetch(`${API}/lists`,    { headers: authH(false) }),
      ]);
      const [dC, dL, dLists] = await Promise.all([rC.json(), rL.json(), rLists.json()]);
      setCampaigns(asArray(dC));
      // /lines entrega el estado persistido y el estado en vivo. El módulo de
      // Líneas muestra el vivo, por lo que Campañas debe usar el mismo criterio
      // para no ocultar números que realmente están conectados.
      setLines(asArray(dL).filter(lineaEstaConectada));
      setLists(asArray(dLists));
      // Bots para "bot de la campaña" (si el perfil no puede listarlos, queda vacío).
      fetch(`${API}/bots`, { headers: authH(false) }).then(r => r.json())
        .then(d => setBots(asArray(d).filter(b => b.is_active !== false))).catch(() => setBots([]));
    } catch (e) {
      console.error("[WaCampanas] Error cargando:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, []);

  // ── Progreso en vivo por Socket.IO ──────────────────────────
  useEffect(() => {
    // Socket unico de la app. Este efecto depende de [load], asi que antes
    // creaba y destruia una conexion cada vez que cambiaba: parte del vaiven
    // "conectado -> desconectado" que se veia en los logs del backend.
    const s = getSocketCompartido();
    const handlers = {};

    // Actualiza contadores de una campaña sin recargar todo
    const patch = (campaignId, fn) =>
      setCampaigns(cs => cs.map(c => (c.id === campaignId ? fn(c) : c)));

    handlers["campaign:progress"] = ({ campaignId, sent, failed, total }) =>
      patch(campaignId, c => ({ ...c, sent_count: sent, failed_count: failed, total_recipients: total }));
    handlers["campaign:started"]   = ({ campaignId }) => patch(campaignId, c => ({ ...c, status: "running" }));
    handlers["campaign:paused"]    = ({ campaignId }) => patch(campaignId, c => ({ ...c, status: "paused" }));
    handlers["campaign:abierta"]   = ({ campaignId }) => { patch(campaignId, c => ({ ...c, status: "abierta" })); load(); };
    handlers["campaign:cancelled"] = ({ campaignId }) => patch(campaignId, c => ({ ...c, status: "cancelled" }));
    handlers["campaign:completed"] = ({ campaignId }) => {
      patch(campaignId, c => ({ ...c, status: "completed" }));
      load(); // refresca stats finales
    };
    handlers["campaign:delivered"] = ({ campaignId }) =>
      patch(campaignId, c => ({ ...c, delivered_count: (c.delivered_count || 0) + 1 }));

    for (const [evento, fn] of Object.entries(handlers)) s.on(evento, fn);

    // Solo se quitan LOS PROPIOS: la conexion es de toda la app.
    return () => { for (const [evento, fn] of Object.entries(handlers)) s.off(evento, fn); };
  }, [load]);

  const openNew = () => {
    setForm(emptyForm);
    setVariants([{ label: "Variante 1", message_text: "" }]);
    setModal("new");
  };

  // Duplicar: abre el modal de nueva campaña precargado con la config y
  // variantes de la original — solo eliges otra lista (otra base) y listo.
  const openDuplicate = async (camp) => {
    const r = await fetch(`${API}/campaigns/${camp.id}/messages`, { headers: authH(false) });
    const d = await r.json();
    const msgs = Array.isArray(d?.data) ? d.data : [];
    setForm({
      name: `${camp.name} (copia)`,
      line_ids: (camp.line_ids && camp.line_ids.length ? camp.line_ids : [camp.line_id]).filter(Boolean).map(String),
      modo_responsable: camp.modo_responsable || "libre",
      list_id: "",                       // el usuario elige la nueva base
      min_delay_secs: camp.min_delay_secs ?? 8,
      max_delay_secs: camp.max_delay_secs ?? 20,
      batch_size: camp.batch_size ?? 50,
      batch_pause_secs: camp.batch_pause_secs ?? 120,
      send_days: camp.send_days || [],
      send_hour_from: camp.send_hour_from ?? "",
      send_hour_to: camp.send_hour_to ?? "",
      bot_id: camp.bot_id || "",
    });
    setVariants(msgs.length
      ? msgs.map(m => ({
          label: m.label || "",
          message_text: m.message_text || "",
          media_url: m.media_url || null,
          media_type: m.media_type || null,
          media_filename: m.media_caption || null,
        }))
      : [{ label: "Variante 1", message_text: camp.body || "" }]);
    setModal("new");
  };

  // Editar configuración (delays, lotes, línea) de campañas pausadas/borrador
  const [editCamp, setEditCamp] = useState(null); // campaña en edición
  const [editForm, setEditForm] = useState({});
  const openEdit = (camp) => {
    setEditForm({
      min_delay_secs: camp.min_delay_secs ?? 8,
      max_delay_secs: camp.max_delay_secs ?? 20,
      batch_size: camp.batch_size ?? 50,
      batch_pause_secs: camp.batch_pause_secs ?? 120,
      line_ids: (camp.line_ids && camp.line_ids.length ? camp.line_ids : [camp.line_id]).filter(Boolean).map(String),
      modo_responsable: camp.modo_responsable || "libre",
      send_days: camp.send_days || [],
      send_hour_from: camp.send_hour_from ?? "",
      send_hour_to: camp.send_hour_to ?? "",
      bot_id: camp.bot_id || "",
    });
    setEditCamp(camp);
  };
  const saveEdit = async () => {
    if (!editCamp) return;
    const r = await fetch(`${API}/campaigns/${editCamp.id}`, {
      method: "PUT", headers: authH(),
      body: JSON.stringify({
        ...editForm,
        // preservar media/schedule actuales (el endpoint los setea directo)
        media_url: editCamp.media_url || null,
        media_type: editCamp.media_type || null,
        media_filename: editCamp.media_filename || null,
        scheduled_at: editCamp.scheduled_at || null,
      }),
    });
    const d = await r.json();
    if (!d.success) alert(d.error || "No se pudo guardar");
    setEditCamp(null);
    load();
  };

  // Sube una imagen/archivo para una variante y guarda su media_url
  const uploadImage = async (file, idx) => {
    if (!file) return;
    if (file.type?.startsWith("video/") && file.size > 16 * 1024 * 1024) {
      alert("El video pesa más de 16 MB. WhatsApp lo rechaza; comprímelo e inténtalo de nuevo.");
      return;
    }
    setUploadingIdx(idx);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch(`${API}/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }, // sin Content-Type: lo pone el browser con boundary
        body: fd,
      });
      const d = await r.json();
      if (d.success && d.data) {
        setVariants(vs => vs.map((x, j) => j === idx ? {
          ...x,
          media_url: d.data.url,
          media_type: d.data.mimetype?.startsWith("image/") ? "image"
            : d.data.mimetype?.startsWith("video/") ? "video" : "document",
          media_filename: d.data.originalname,
        } : x));
      } else {
        alert(d.error || "No se pudo subir la imagen");
      }
    } catch (e) {
      console.error("[WaCampanas] Error subiendo imagen:", e);
      alert("Error subiendo la imagen");
    } finally {
      setUploadingIdx(null);
    }
  };

  const removeImage = (idx) => {
    setVariants(vs => vs.map((x, j) => j === idx ? { ...x, media_url: null, media_type: null, media_filename: null } : x));
  };

  const save = async () => {
    if (!form.name || !form.line_ids.length || !form.list_id) return;
    if (variants.some(v => !v.message_text?.trim() && !v.media_url)) return;
    setSaving(true);
    try {
      const first = variants[0] || {};
      const r = await fetch(`${API}/campaigns`, {
        method: "POST", headers: authH(),
        body: JSON.stringify({
          ...form,
          body: first.message_text || "",
          media_url: first.media_url || null,
          media_type: first.media_type || null,
          media_filename: first.media_filename || null,
        }),
      });
      const d = await r.json();
      if (d.success && d.data) {
        const campId = d.data.id;
        // guardar variantes
        await Promise.all(variants.map((v, i) =>
          fetch(`${API}/campaigns/${campId}/messages`, {
            method: "POST", headers: authH(),
            body: JSON.stringify({ ...v, sort_order: i }),
          })
        ));
        setModal(null);
        load();
      } else {
        alert(d.error || "No se pudo crear la campaña");
      }
    } finally { setSaving(false); }
  };

  const action = async (id, act) => {
    const map = {
      start: "start", pause: "pause", resume: "resume",
      cancel: "cancel", "retry-failed": "retry-failed",
    };
    await fetch(`${API}/campaigns/${id}/${map[act]}`, { method: "POST", headers: authH(false) });
    load();
  };

  const openDetail = async (camp) => {
    // Trae variantes + destinatarios (getOne devuelve recipients y stats_by_status)
    const [rMsgs, rFull] = await Promise.all([
      fetch(`${API}/campaigns/${camp.id}/messages`, { headers: authH(false) }),
      fetch(`${API}/campaigns/${camp.id}`,          { headers: authH(false) }),
    ]);
    const [dMsgs, dFull] = await Promise.all([rMsgs.json(), rFull.json()]);
    const full = dFull?.data || {};
    setDetail({
      ...camp,
      ...full,
      messages:   Array.isArray(dMsgs?.data) ? dMsgs.data : [],
      recipients: Array.isArray(full.recipients) ? full.recipients : [],
    });
  };

  const openAudit = async (camp) => {
    setAuditLoading(true);
    try {
      const r = await fetch(`${API}/campaigns/${camp.id}/audit`, { headers: authH(false) });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || "No se pudo cargar la auditoría");
      setAudit(d.data);
    } catch (e) {
      alert(e.message || "No se pudo cargar la auditoría");
    } finally {
      setAuditLoading(false);
    }
  };

  const filtered = (Array.isArray(campaigns) ? campaigns : []).filter(c =>
    (c.name || "").toLowerCase().includes(search.toLowerCase()) && matchesCreationDate(c.created_at, creationDates)
  );

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-6 h-6 border-2 border-green-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-slate-800">📣 Campañas Masivas</h1>
          <p className="text-sm text-slate-500 mt-0.5">Envíos masivos con variantes de mensaje y throttling</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {PUEDE_VER_REPORTE && (
            <button onClick={() => setVerReporte(true)}
              className="border border-blue-600 text-blue-700 hover:bg-blue-50 px-4 py-2 rounded-lg text-sm font-medium transition-colors">
              📊 Reporte de campañas
            </button>
          )}
          <button onClick={openNew}
            className="bg-green-600 hover:bg-green-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
            + Nueva campaña
          </button>
        </div>
      </div>
      {verReporte && <ReporteUsoCampanas onClose={() => setVerReporte(false)} />}

      {/* Buscador */}
      <input
        type="text" placeholder="Buscar campaña…"
        value={search} onChange={e => setSearch(e.target.value)}
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:border-green-400"
      />

      {/* Lista */}
      <WaCreationDateFilter value={creationDates} onChange={setCreationDates} />
      <p className="text-xs text-slate-500 mb-3">{filtered.length} de {campaigns.length} campañas</p>
      {filtered.length === 0 ? (
        <div className="text-center py-16 text-slate-400">
          <div className="text-5xl mb-3">📣</div>
          <div className="font-medium text-slate-500">No hay campañas</div>
          <div className="text-sm mt-1">{campaigns.length ? "No hay campañas que coincidan con los filtros seleccionados." : "Crea una para empezar"}</div>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(camp => (
            <div key={camp.id} className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-800 truncate">{camp.name}</span>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_BADGE[camp.status] || STATUS_BADGE.draft}`}>
                      {STATUS_LABEL[camp.status] || camp.status}
                    </span>
                    <span className="text-xs bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">
                      👤 {camp.owner_username || "—"}
                    </span>
                    <span className="text-xs text-slate-500">Creación: {formatCreationDate(camp.created_at)}</span>
                  </div>
                  <div className="flex gap-4 mt-1 text-xs text-slate-500">
                    <span>📤 {camp.sent_count}/{camp.total_recipients}</span>
                    <span>✅ {camp.delivered_count} entregados</span>
                    {camp.failed_count > 0 && <span className="text-red-400">❌ {camp.failed_count} fallidos</span>}
                    {camp.skipped_count > 0 && <span className="text-amber-600">⏭ {camp.skipped_count} saltados</span>}
                    {camp.line_names?.length > 1 && <span title={camp.line_names.join(", ")}>📱 {camp.line_names.length} líneas</span>}
                    {camp.modo_responsable && camp.modo_responsable !== "libre" && <span>🔁 {etiquetaModo(camp.modo_responsable)}</span>}
                  </div>
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <button onClick={() => openDetail(camp)}
                    className="text-xs border border-slate-200 hover:border-blue-300 hover:text-blue-500 px-3 py-1.5 rounded-lg transition-colors">
                    Ver
                  </button>
                  {PUEDE_AUDITAR && (
                    <button onClick={() => openAudit(camp)} disabled={auditLoading}
                      title="Detalle administrativo para auditoría"
                      className="text-xs border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50">
                      🔎 Detalle
                    </button>
                  )}
                  <button onClick={() => openDuplicate(camp)} title="Duplicar con otra base"
                    className="text-xs border border-slate-200 hover:border-purple-300 hover:text-purple-500 px-3 py-1.5 rounded-lg transition-colors">
                    ⧉ Duplicar
                  </button>
                  {["draft", "paused", "scheduled"].includes(camp.status) && (
                    <button onClick={() => openEdit(camp)} title="Editar tiempos, lotes y línea"
                      className="text-xs border border-slate-200 hover:border-amber-300 hover:text-amber-600 px-3 py-1.5 rounded-lg transition-colors">
                      ⚙
                    </button>
                  )}
                  {camp.status === "draft" && (
                    <button onClick={() => action(camp.id, "start")}
                      className="text-xs bg-green-50 border border-green-200 text-green-700 hover:bg-green-100 px-3 py-1.5 rounded-lg transition-colors">
                      ▶ Iniciar
                    </button>
                  )}
                  {camp.status === "running" && (
                    <button onClick={() => action(camp.id, "pause")}
                      className="text-xs bg-yellow-50 border border-yellow-200 text-yellow-700 px-3 py-1.5 rounded-lg transition-colors">
                      ⏸ Pausar
                    </button>
                  )}
                  {camp.status === "paused" && (
                    <button onClick={() => action(camp.id, "resume")}
                      className="text-xs bg-blue-50 border border-blue-200 text-blue-700 px-3 py-1.5 rounded-lg transition-colors">
                      ▶ Reanudar
                    </button>
                  )}
                  {["draft","paused"].includes(camp.status) && (
                    <button onClick={() => action(camp.id, "cancel")}
                      className="text-xs text-slate-400 hover:text-red-400 px-2 py-1.5 rounded-lg transition-colors">
                      ✕
                    </button>
                  )}
                  {(camp.status === "failed" ||
                    (["completed", "finished"].includes(camp.status) && camp.failed_count > 0)) && (
                    <button onClick={() => action(camp.id, "retry-failed")}
                      className="text-xs border border-orange-200 text-orange-600 px-3 py-1.5 rounded-lg transition-colors">
                      🔄 Reintentar
                    </button>
                  )}
                </div>
              </div>

              {/* Barra progreso */}
              {camp.total_recipients > 0 && (
                <div className="mt-3 bg-slate-100 rounded-full h-1.5">
                  <div
                    className="h-1.5 rounded-full bg-green-500 transition-all"
                    style={{ width: `${Math.round((camp.sent_count / camp.total_recipients) * 100)}%` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Modal nueva campaña */}
      {modal === "new" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-slate-100">
              <h3 className="font-bold text-slate-800">Nueva campaña</h3>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Nombre</label>
                <input type="text" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="Promo Junio 2025"
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
              </div>
              <SelectorLineasCampana lines={lines} lineIds={form.line_ids}
                onLineIds={ids => setForm(f => ({ ...f, line_ids: ids }))}
                modo={form.modo_responsable} onModo={m => setForm(f => ({ ...f, modo_responsable: m }))} />
              <SelectorBotCampana bots={bots} value={form.bot_id} onChange={v => setForm(f => ({ ...f, bot_id: v }))} />
              <AvisoCierreCampana />
              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Lista</label>
                  <select value={form.list_id} onChange={e => setForm(f => ({ ...f, list_id: e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Seleccionar…</option>
                    {lists.map(l => (
                      <option key={l.id} value={l.id}>
                        {l.name}{l.contact_count != null ? ` (${l.contact_count})` : ""}
                      </option>
                    ))}
                  </select>
                  {form.list_id && (() => {
                    const sel = lists.find(l => l.id === form.list_id);
                    return sel?.contact_count != null ? (
                      <p className="text-xs text-slate-400 mt-1">👥 {sel.contact_count} destinatarios</p>
                    ) : null;
                  })()}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Delay mín (seg)</label>
                  <input type="number" value={form.min_delay_secs} onChange={e => setForm(f => ({ ...f, min_delay_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Delay máx (seg)</label>
                  <input type="number" value={form.max_delay_secs} onChange={e => setForm(f => ({ ...f, max_delay_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Lote (mensajes)</label>
                  <input type="number" value={form.batch_size} onChange={e => setForm(f => ({ ...f, batch_size: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Pausa lote (seg)</label>
                  <input type="number" value={form.batch_pause_secs} onChange={e => setForm(f => ({ ...f, batch_pause_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Días de envío (opcional)</label>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {DIAS_SEMANA.map(d => {
                    const activo = form.send_days.includes(d.value);
                    return (
                      <button key={d.value} type="button"
                        onClick={() => setForm(f => ({
                          ...f,
                          send_days: activo ? f.send_days.filter(v => v !== d.value) : [...f.send_days, d.value],
                        }))}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          activo ? "bg-green-600 border-green-600 text-white" : "border-slate-200 text-slate-500 hover:border-green-300"
                        }`}>
                        {d.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-400 mt-1">Sin seleccionar = todos los días</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Enviar desde</label>
                  <select value={form.send_hour_from}
                    onChange={e => setForm(f => ({ ...f, send_hour_from: e.target.value === "" ? "" : +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Jornada completa (07–21)</option>
                    {HORAS_DIA.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Enviar hasta</label>
                  <select value={form.send_hour_to}
                    onChange={e => setForm(f => ({ ...f, send_hour_to: e.target.value === "" ? "" : +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Jornada completa (07–21)</option>
                    {HORAS_DIA.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                </div>
              </div>

              {/* Variantes */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    Variantes de mensaje ({variants.length})
                  </label>
                  <button onClick={() => setVariants(v => [...v, { label: `Variante ${v.length + 1}`, message_text: "" }])}
                    className="text-xs text-green-600 hover:text-green-500 font-medium">
                    + Añadir variante
                  </button>
                </div>
                <div className="space-y-3">
                  {variants.map((v, i) => (
                    <div key={i} className="border border-slate-200 rounded-xl p-3">
                      <div className="flex items-center gap-2 mb-2">
                        <input
                          type="text" value={v.label} placeholder={`Variante ${i + 1}`}
                          onChange={e => setVariants(vs => vs.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                          className="flex-1 border border-slate-200 rounded-lg px-2 py-1 text-xs focus:outline-none focus:border-green-400"
                        />
                        {variants.length > 1 && (
                          <button onClick={() => setVariants(vs => vs.filter((_, j) => j !== i))}
                            className="text-slate-300 hover:text-red-400 text-sm">✕</button>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        placeholder={`Hola {{nombre}}, tenemos una promo para ti…`}
                        value={v.message_text}
                        onChange={e => setVariants(vs => vs.map((x, j) => j === i ? { ...x, message_text: e.target.value } : x))}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:border-green-400"
                      />
                      <p className="text-xs text-slate-400 mt-1">Variables: {`{{nombre}}, {{variable}}`}</p>

                      {/* Vista previa interpolada */}
                      {v.message_text?.trim() && (
                        <div className="mt-2 bg-green-50 border border-green-100 rounded-lg px-3 py-2">
                          <p className="text-[10px] font-semibold text-green-600 uppercase tracking-wide mb-0.5">Vista previa</p>
                          <p className="text-xs text-slate-700 whitespace-pre-wrap">{interpolate(v.message_text)}</p>
                        </div>
                      )}

                      {/* Adjuntar imagen */}
                      <div className="mt-2">
                        {v.media_url ? (
                          <div className="flex items-center gap-2">
                            {v.media_type === "image" ? (
                              <img src={mediaSrc(v.media_url)} alt={v.media_filename || "adjunto"}
                                className="w-14 h-14 object-cover rounded-lg border border-slate-200" />
                            ) : (
                              <div className="w-14 h-14 flex items-center justify-center bg-slate-50 border border-slate-200 rounded-lg text-xl">📎</div>
                            )}
                            <span className="text-xs text-slate-500 truncate max-w-[140px]">{v.media_filename}</span>
                            <button onClick={() => removeImage(i)}
                              className="text-xs text-slate-300 hover:text-red-400">✕ quitar</button>
                          </div>
                        ) : (
                          <label className="inline-flex items-center gap-1 text-xs text-green-600 hover:text-green-500 font-medium cursor-pointer">
                            {uploadingIdx === i ? "Subiendo…" : "📎 Adjuntar imagen o video"}
                            <input
                              type="file" accept="image/*,video/mp4,video/3gpp,.pdf"
                              className="hidden"
                              disabled={uploadingIdx === i}
                              onChange={e => { uploadImage(e.target.files?.[0], i); e.target.value = ""; }}
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="p-5 border-t border-slate-100 flex gap-3 justify-end">
              <button onClick={() => setModal(null)}
                className="text-sm text-slate-500 px-4 py-2 hover:text-slate-700">
                Cancelar
              </button>
              <button onClick={save} disabled={saving || !form.name || !form.line_ids.length || !form.list_id}
                className="bg-green-600 hover:bg-green-500 disabled:bg-slate-300 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors">
                {saving ? "Guardando…" : "Crear campaña"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal editar configuración (pausada/borrador/programada) */}
      {editCamp && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-slate-100">
              <h3 className="font-bold text-slate-800">⚙ Configuración: {editCamp.name}</h3>
              <p className="text-xs text-slate-400 mt-0.5">Los cambios aplican al reanudar el envío</p>
            </div>
            <div className="p-5 space-y-3">
              <div>
                <SelectorLineasCampana lines={lines} lineIds={editForm.line_ids}
                  onLineIds={ids => setEditForm(f => ({ ...f, line_ids: ids }))}
                  modo={editForm.modo_responsable} onModo={m => setEditForm(f => ({ ...f, modo_responsable: m }))} />
              </div>
              <SelectorBotCampana bots={bots} value={editForm.bot_id} onChange={v => setEditForm(f => ({ ...f, bot_id: v }))} />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Delay mín (seg)</label>
                  <input type="number" value={editForm.min_delay_secs}
                    onChange={e => setEditForm(f => ({ ...f, min_delay_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Delay máx (seg)</label>
                  <input type="number" value={editForm.max_delay_secs}
                    onChange={e => setEditForm(f => ({ ...f, max_delay_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Lote (mensajes)</label>
                  <input type="number" value={editForm.batch_size}
                    onChange={e => setEditForm(f => ({ ...f, batch_size: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Pausa lote (seg)</label>
                  <input type="number" value={editForm.batch_pause_secs}
                    onChange={e => setEditForm(f => ({ ...f, batch_pause_secs: +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400" />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Días de envío (opcional)</label>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {DIAS_SEMANA.map(d => {
                    const activo = editForm.send_days.includes(d.value);
                    return (
                      <button key={d.value} type="button"
                        onClick={() => setEditForm(f => ({
                          ...f,
                          send_days: activo ? f.send_days.filter(v => v !== d.value) : [...f.send_days, d.value],
                        }))}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          activo ? "bg-green-600 border-green-600 text-white" : "border-slate-200 text-slate-500 hover:border-green-300"
                        }`}>
                        {d.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-400 mt-1">Sin seleccionar = todos los días</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Enviar desde</label>
                  <select value={editForm.send_hour_from}
                    onChange={e => setEditForm(f => ({ ...f, send_hour_from: e.target.value === "" ? "" : +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Jornada completa (07–21)</option>
                    {HORAS_DIA.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Enviar hasta</label>
                  <select value={editForm.send_hour_to}
                    onChange={e => setEditForm(f => ({ ...f, send_hour_to: e.target.value === "" ? "" : +e.target.value }))}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
                    <option value="">Jornada completa (07–21)</option>
                    {HORAS_DIA.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                </div>
              </div>
            </div>
            <div className="p-4 border-t border-slate-100 flex gap-3 justify-end">
              <button onClick={() => setEditCamp(null)} className="text-sm text-slate-500 px-4 py-2 hover:text-slate-700">Cancelar</button>
              <button onClick={saveEdit}
                className="bg-green-600 hover:bg-green-500 text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors">
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal detalle */}
      {detail && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-slate-800">{detail.name}</h3>
              <button onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-4 gap-3 text-center">
                {[
                  { label: "Enviados",    val: detail.sent_count,       color: "text-blue-600" },
                  { label: "Entregados",  val: detail.delivered_count,  color: "text-green-600" },
                  { label: "Leídos",      val: detail.read_count ?? 0,  color: "text-emerald-600" },
                  { label: "Fallidos",    val: detail.failed_count,     color: "text-red-500" },
                ].map(({ label, val, color }) => (
                  <div key={label} className="bg-slate-50 rounded-xl p-3">
                    <div className={`text-2xl font-bold ${color}`}>{val}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{label}</div>
                  </div>
                ))}
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Variantes</p>
                <div className="space-y-2">
                  {detail.messages.map((m, i) => (
                    <div key={m.id} className="bg-slate-50 rounded-xl p-3">
                      <div className="text-xs font-semibold text-slate-500 mb-1">{m.label || `Variante ${i+1}`}</div>
                      {m.message_text && <div className="text-sm text-slate-700 whitespace-pre-wrap">{m.message_text}</div>}
                      {m.media_url && (
                        m.media_type === "image" ? (
                          <img src={mediaSrc(m.media_url)} alt={m.media_filename || "adjunto"}
                            className="mt-2 max-h-40 rounded-lg border border-slate-200" />
                        ) : (
                          <a href={mediaSrc(m.media_url)} target="_blank" rel="noopener noreferrer"
                            className="mt-2 inline-block text-xs text-blue-500 underline">📎 {m.media_filename || "Ver adjunto"}</a>
                        )
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Destinatarios */}
              {Array.isArray(detail.recipients) && detail.recipients.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
                    Destinatarios ({detail.recipients.length}{detail.total_recipients > detail.recipients.length ? ` de ${detail.total_recipients}` : ""})
                  </p>
                  <div className="max-h-64 overflow-y-auto border border-slate-100 rounded-xl">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 sticky top-0">
                        <tr className="text-left text-slate-500">
                          <th className="px-3 py-2 font-semibold">Número</th>
                          <th className="px-3 py-2 font-semibold">Nombre</th>
                          <th className="px-3 py-2 font-semibold">Estado</th>
                          <th className="px-3 py-2 font-semibold">Variante</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.recipients.map(r => {
                          const variant = (detail.messages || []).find(m => m.id === r.message_id);
                          return (
                            <tr key={r.id} className="border-t border-slate-100">
                              <td className="px-3 py-1.5 text-slate-700">+{r.wa_number}</td>
                              <td className="px-3 py-1.5 text-slate-500 truncate max-w-[100px]">{r.name || "—"}</td>
                              <td className="px-3 py-1.5">
                                <span className={`px-2 py-0.5 rounded-full font-medium ${RCPT_BADGE[r.status] || RCPT_BADGE.pending}`}
                                  title={r.error || ""}>
                                  {RCPT_LABEL[r.status] || r.status}
                                </span>
                                {r.error && <div className="text-red-400 mt-0.5 truncate max-w-[160px]" title={r.error}>{r.error}</div>}
                              </td>
                              <td className="px-3 py-1.5 text-slate-500">{variant?.label || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {audit && <CampaignAuditModal data={audit} onClose={() => setAudit(null)} />}
    </div>
  );
}

// Bot opcional: responde en las líneas de la campaña SOLO a los números de la
// campaña y solo mientras esté activa (hasta su cierre de 20:00–20:30).
function CampaignAuditModal({ data, onClose }) {
  const camp = data.campaign || {};
  const recipients = Array.isArray(data.recipients) ? data.recipients : [];
  const messages = Array.isArray(data.messages) ? data.messages : [];
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const q = text.trim().toLowerCase();
  const visible = recipients.filter(r => (!status || r.status === status) && (!q
    || String(r.wa_number || "").toLowerCase().includes(q)
    || String(r.name || "").toLowerCase().includes(q)));
  const estados = [...new Set(recipients.map(r => r.status).filter(Boolean))].sort();
  const count = key => Number((data.stats_by_status || []).find(x => x.status === key)?.count || 0);
  const envios = recipients.map(r => r.sent_at).filter(Boolean).map(Date.parse).filter(Number.isFinite);
  const limitesEnvio = envios.reduce((acc, ts) => [Math.min(acc[0], ts), Math.max(acc[1], ts)], [Infinity, -Infinity]);
  const primerEnvio = envios.length ? new Date(limitesEnvio[0]) : null;
  const ultimoEnvio = envios.length ? new Date(limitesEnvio[1]) : null;
  const dias = Array.isArray(camp.send_days) && camp.send_days.length
    ? camp.send_days.map(d => DIAS_SEMANA.find(x => x.value === d)?.label || d).join(", ") : "Todos";
  const ventana = camp.send_hour_from == null ? "Jornada general (07:00–21:00)"
    : `${String(camp.send_hour_from).padStart(2, "0")}:00–${String(camp.send_hour_to).padStart(2, "0")}:00`;
  const resumen = [
    ["Destinatarios", camp.total_recipients], ["Enviados", camp.sent_count],
    ["Entregados", camp.delivered_count], ["Leídos", camp.read_count],
    ["Fallidos", camp.failed_count], ["Pendientes", count("pending") + count("sending")],
    ["Saltados", count("skipped")],
  ];

  const exportCsv = () => {
    const safe = value => {
      let s = value == null ? "" : String(value);
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    const cols = [
      ["Número", "wa_number"], ["Nombre", "name"], ["Estado", "status"],
      ["Línea", "line_name"], ["Teléfono línea", "line_phone"], ["Variante", "variant_label"],
      ["Hora envío", "sent_at"], ["Hora entrega", "delivered_at"], ["Hora lectura", "read_at"],
      ["Intentos", "attempts"], ["Error", "error"], ["ID mensaje WhatsApp", "wa_msg_id"],
    ];
    const rows = recipients.map(r => cols.map(([, key]) => safe(key.endsWith("_at") ? fechaAuditoria(r[key]) : r[key])).join(";"));
    const csv = `\uFEFF${cols.map(([label]) => safe(label)).join(";")}\n${rows.join("\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `auditoria_${String(camp.name || camp.id).replace(/[^a-z0-9_-]+/gi, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-7xl max-h-[94vh] overflow-y-auto">
        <div className="sticky top-0 z-20 bg-white p-5 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Detalle administrativo de auditoría</div>
            <h3 className="text-lg font-bold text-slate-800 mt-1">{camp.name}</h3>
            <p className="text-xs text-slate-500 mt-1">ID: {camp.id}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={exportCsv} className="text-xs bg-slate-800 hover:bg-slate-700 text-white px-3 py-2 rounded-lg">⬇ Exportar CSV</button>
            <button onClick={onClose} className="text-slate-400 hover:text-slate-700 px-2">✕</button>
          </div>
        </div>
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {resumen.map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 border border-slate-100 p-3 text-center">
              <div className="text-xl font-bold text-slate-800">{Number(value || 0).toLocaleString("es-EC")}</div>
              <div className="text-xs text-slate-500">{label}</div>
            </div>)}
          </div>

          <section className="border border-slate-200 rounded-xl overflow-hidden">
            <h4 className="font-semibold text-sm text-slate-700 bg-slate-50 px-4 py-3">Trazabilidad de la campaña</h4>
            <dl className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-3 p-4 text-sm">
              <AuditField label="Estado" value={STATUS_LABEL[camp.status] || camp.status} />
              <AuditField label="Creada por" value={`${camp.owner_name || camp.owner_username || "—"}${camp.owner_company ? ` · ${camp.owner_company}` : ""}`} />
              <AuditField label="Fecha de creación" value={fechaAuditoria(camp.created_at)} />
              <AuditField label="Hora programada" value={fechaAuditoria(camp.scheduled_at)} />
              <AuditField label="Inicio real" value={fechaAuditoria(camp.started_at)} />
              <AuditField label="Finalización real" value={fechaAuditoria(camp.finished_at)} />
              <AuditField label="Primer envío" value={fechaAuditoria(primerEnvio)} />
              <AuditField label="Último envío" value={fechaAuditoria(ultimoEnvio)} />
              <AuditField label="Cierre de medición" value={fechaAuditoria(camp.cierre_at)} />
              <AuditField label="Lista/base" value={camp.list_name || "—"} />
              <AuditField label="Días permitidos" value={dias} />
              <AuditField label="Ventana de envío" value={ventana} />
              <AuditField label="Líneas" value={(camp.lines || []).map(l => `${l.name}${l.phone_number ? ` (${l.phone_number})` : ""}`).join(", ") || "—"} />
              <AuditField label="Modo de línea" value={etiquetaModo(camp.modo_responsable || "libre")} />
              <AuditField label="Retraso" value={`${camp.min_delay_secs ?? 0}–${camp.max_delay_secs ?? 0} segundos`} />
              <AuditField label="Lotes" value={`${camp.batch_size ?? 0} destinatarios / pausa ${camp.batch_pause_secs ?? 0} s`} />
              <AuditField label="Bot" value={camp.bot_name || "Sin bot"} />
              <AuditField label="Plantilla" value={camp.template_name || "—"} />
            </dl>
          </section>

          <section className="border border-slate-200 rounded-xl overflow-hidden">
            <h4 className="font-semibold text-sm text-slate-700 bg-slate-50 px-4 py-3">Variantes ({messages.length})</h4>
            <div className="grid md:grid-cols-2 gap-3 p-4">
              {messages.length ? messages.map((m, i) => <div key={m.id} className="rounded-lg border border-slate-200 p-3">
                <div className="text-xs font-semibold text-indigo-600 mb-1">{m.label || `Variante ${i + 1}`}</div>
                <div className="text-sm text-slate-700 whitespace-pre-wrap max-h-32 overflow-y-auto">{m.message_text || "Sin texto"}</div>
                {m.media_url && <div className="text-xs text-slate-500 mt-2">Adjunto: {m.media_caption || m.media_type || "archivo"}</div>}
              </div>) : <p className="text-sm text-slate-400">La campaña no registra variantes.</p>}
            </div>
          </section>

          <section className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div><h4 className="font-semibold text-sm text-slate-700">Auditoría por destinatario</h4>
                <p className="text-xs text-slate-500">{visible.length} de {recipients.length} registros · horas de Ecuador</p></div>
              <div className="flex gap-2">
                <input value={text} onChange={e => setText(e.target.value)} placeholder="Buscar número o nombre" className="border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white" />
                <select value={status} onChange={e => setStatus(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white">
                  <option value="">Todos los estados</option>{estados.map(x => <option key={x} value={x}>{RCPT_LABEL[x] || x}</option>)}
                </select>
              </div>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="sticky top-0 bg-white shadow-sm text-left text-slate-500"><tr>
                  {["Número / nombre", "Estado", "Línea", "Variante", "Hora de envío", "Entrega", "Lectura", "Intentos", "Error / ID WhatsApp"].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                </tr></thead>
                <tbody>{visible.map(r => <tr key={r.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2"><div className="font-medium text-slate-700">+{r.wa_number}</div><div className="text-slate-400">{r.name || "—"}</div></td>
                  <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full ${RCPT_BADGE[r.status] || RCPT_BADGE.pending}`}>{RCPT_LABEL[r.status] || r.status}</span></td>
                  <td className="px-3 py-2 text-slate-600"><div>{r.line_name || "—"}</div><div className="text-slate-400">{r.line_phone || ""}</div></td>
                  <td className="px-3 py-2 text-slate-600">{r.variant_label || "—"}</td>
                  <td className="px-3 py-2 text-slate-600">{fechaAuditoria(r.sent_at)}</td><td className="px-3 py-2 text-slate-600">{fechaAuditoria(r.delivered_at)}</td>
                  <td className="px-3 py-2 text-slate-600">{fechaAuditoria(r.read_at)}</td><td className="px-3 py-2 text-center text-slate-600">{r.attempts ?? 0}</td>
                  <td className="px-3 py-2 max-w-[260px] whitespace-normal"><div className="text-red-500">{r.error || ""}</div><div className="text-slate-400 break-all">{r.wa_msg_id || "—"}</div></td>
                </tr>)}</tbody>
              </table>
              {!visible.length && <div className="p-8 text-center text-sm text-slate-400">No hay registros para este filtro.</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function AuditField({ label, value }) {
  return <div><dt className="text-xs text-slate-400 mb-0.5">{label}</dt><dd className="text-slate-700 break-words">{value ?? "—"}</dd></div>;
}

function SelectorBotCampana({ bots, value, onChange }) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Bot de la campaña (opcional)</label>
      <select value={value || ""} onChange={e => onChange(e.target.value)}
        className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-green-400">
        <option value="">Sin bot</option>
        {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      {value && (
        <p className="mt-1 text-xs text-slate-500">
          🤖 Responde solo a los contactos de esta campaña que escriban a sus líneas, mientras la campaña esté activa.
          Otros números siguen el flujo normal.
        </p>
      )}
    </div>
  );
}

function AvisoCierreCampana() {
  return (
    <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800">
      🕖 Las campañas envían solo de <b>07:00 a 21:00</b>. Si a las 21:00 quedan pendientes, se pausa sola y sigue al día
      siguiente a las 07:00. Si termina antes, queda <b>abierta</b> midiendo lecturas y respuestas y se cierra sola entre las
      <b> 20:00 y 21:00</b> con un resumen. Antes del primer cliente se envía a los números de prueba de tu empresa.
    </div>
  );
}
