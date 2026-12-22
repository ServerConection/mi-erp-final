/**
 * AutomarcadorCargaBitrix.jsx
 * "Cargar base" del Automarcador igual que en WABOT: etapa + responsable +
 * fechas de creación. Lee la data ya sincronizada de Bitrix (con teléfono),
 * así nadie tiene que descargar nada de Bitrix. El envío al Automarcador lo
 * hace el backend (/api/llamadas/bitrix/enviar).
 */
import { useState, useEffect, useRef } from "react";
import MultiSelectBuscable from "../components/MultiSelectBuscable";
import { conEmpresa } from "../utils/empresaAutomarcador";

const API = `${import.meta.env.VITE_API_URL || "http://localhost:3050"}/api/llamadas/bitrix`;
// Campañas de llamadas por WhatsApp Desktop: mismas rutas, tablas aparte.
const API_WA = API.replace(/\/bitrix$/, "/whatsapp/admin");
const COLS_WA = [["campana", "Campaña"], ["asesor", "Asesor"], ["deal_id", "ID Bitrix"], ["nombre_cliente", "Cliente"], ["hora_llamada", "Hora llamada"], ["duracion_seg", "Duración (s)"], ["estado", "Resultado"],
  ["tipificacion", "Tipificación"], ["intento", "Intento"]];
const authH = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` });
// El envío al Automarcador anterior (ngrok) queda oculto, no borrado.
const MOSTRAR_METODO_ANTERIOR = false;
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });
const formVacio = () => ({ stage_ids: [], responsible_ids: [], source_ids: [], date_from: hoy(), date_to: hoy(), name: "" });

export default function AutomarcadorCargaBitrix({ empresa }) {
  const [opciones, setOpciones] = useState(null);
  const [form, setForm] = useState(formVacio);
  // Popup breve (3 s) de éxito/error al crear la campaña
  const [popup, setPopup] = useState(null);
  const popupTimer = useRef(null);
  const mostrarPopup = (tipo, texto) => {
    clearTimeout(popupTimer.current);
    setPopup({ tipo, texto });
    popupTimer.current = setTimeout(() => setPopup(null), 3000);
  };
  useEffect(() => () => clearTimeout(popupTimer.current), []);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [enviado, setEnviado] = useState(null);
  // Automarcador por Bitrix: asesores que marcan desde su teléfono de Bitrix
  const [asesores, setAsesores] = useState([]);
  const [asesorIds, setAsesorIds] = useState([]);
  const [campanas, setCampanas] = useState([]);
  // Por dónde llaman los asesores: "bitrix" o "whatsapp"
  const [canal, setCanal] = useState("bitrix");
  const porWa = canal === "whatsapp";
  const base = porWa ? API_WA : API;
  const pedidoHist = useRef(0);
  const [creadaBx, setCreadaBx] = useState(null);
  const [rango, setRango] = useState({ desde: hoy(), hasta: hoy() });
  // Historial de campañas: filtro por fecha de creación y estado (vacío = todas)
  const [filtroHist, setFiltroHist] = useState({ desde: "", hasta: "", estado: "" });

  // Reporte de llamadas: hora, duración, resultado y tipificación (CSV para Excel)
  const descargarReporte = async () => {
    setError("");
    try {
      const qs = new URLSearchParams(rango).toString();
      const r = await fetch(conEmpresa(`${base}/${porWa ? "historial" : "reporte"}?${qs}`, empresa), { headers: authH() });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo generar el reporte");
      const cols = porWa ? COLS_WA : [["campana", "Campaña"], ["asesor", "Asesor"], ["deal_id", "ID Bitrix"], ["nombre_cliente", "Cliente"], ["hora_llamada", "Hora llamada"], ["duracion_seg", "Duración (s)"], ["estado", "Resultado"],
        ["tipificacion", "Tipificación"], ["hora_tipificacion", "Hora tipificación"], ["intentos", "Intentos"]];
      const celda = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const csv = [cols.map(c => celda(c[1])).join(";"), ...j.data.map(f => cols.map(c => celda(f[c[0]])).join(";"))].join("\r\n");
      const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = `reporte_${porWa ? "whatsapp" : "automarcador"}_${rango.desde}_${rango.hasta}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e.message); }
  };

  const cargarCampanas = (f = filtroHist) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const n = ++pedidoHist.current; // descarta la respuesta si ya se cambió de canal
    return fetch(conEmpresa(`${base}/campanas${qs ? `?${qs}` : ""}`, empresa), { headers: authH() })
      .then(r => r.json()).then(j => { if (n !== pedidoHist.current) return; if (j.success) setCampanas(j.data); else setError(j.error || "No se pudo cargar el historial"); })
      .catch(() => setError("No se pudo cargar el historial de campañas"));
  };

  useEffect(() => {
    fetch(conEmpresa(`${API}/asesores`, empresa), { headers: authH() })
      .then(r => r.json()).then(j => { if (j.success) setAsesores(j.data); }).catch(() => {});
  }, []);
  useEffect(() => { setCampanas([]); setError(""); cargarCampanas(); }, [canal]);

  const crearCampanaBitrix = async () => {
    setBusy(true); setError(""); setCreadaBx(null);
    try {
      const r = await fetch(conEmpresa(`${base}/campanas`, empresa), { method: "POST", headers: authH(), body: JSON.stringify({ ...form, asesor_ids: asesorIds }) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo crear la campaña");
      // Se limpia todo para que no se cree la misma campaña dos veces.
      setForm(formVacio()); setPreview(null); setAsesorIds([]); setCreadaBx(null);
      const extras = [
        j.data.pendientes_cerrados ? `${j.data.pendientes_cerrados} pendiente(s) de campañas anteriores de esos asesores se cerraron` : "",
        j.data.campanas_finalizadas?.length ? `campaña(s) finalizada(s): #${j.data.campanas_finalizadas.join(", #")}` : "",
        j.data.omitidos_en_otra_campana ? `${j.data.omitidos_en_otra_campana} número(s) omitido(s) porque ya están en cola de otro asesor` : "",
      ].filter(Boolean);
      mostrarPopup("ok", `Campaña #${j.data.campana_id} creada con ${j.data.total} número(s) para ${Object.keys(j.data.por_asesor || {}).length} asesor(es).${extras.length ? " " + extras.join(" · ") + "." : ""}`);
      cargarCampanas();
    } catch (e) { mostrarPopup("error", e.message || "No se pudo crear la campaña"); }
    finally { setBusy(false); }
  };

  const cambiarEstado = async (c) => {
    setError("");
    const estado = c.estado === "pausada" ? "activa" : "pausada";
    if (estado === "pausada" && !window.confirm(`¿Pausar "${c.nombre}"? Los asesores terminan la llamada en curso y no reciben más números de esta campaña.`)) return;
    try {
      const r = await fetch(conEmpresa(`${base}/campanas/${c.id}/estado`, empresa), { method: "POST", headers: authH(), body: JSON.stringify({ estado }) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo cambiar el estado");
      cargarCampanas();
    } catch (e) { setError(e.message); }
  };

  const finalizar = async (c) => {
    setError("");
    if (!window.confirm(`¿Finalizar "${c.nombre}"? Los asesores ya no recibirán números de esta campaña y NO se podrá reabrir. Seguirá visible en el historial y los reportes.`)) return;
    try {
      const r = await fetch(conEmpresa(`${base}/campanas/${c.id}/estado`, empresa), { method: "POST", headers: authH(), body: JSON.stringify({ estado: "finalizada" }) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo finalizar la campaña");
      cargarCampanas();
    } catch (e) { setError(e.message); }
  };

  const reintentar = async (id) => {
    setError("");
    try {
      const r = await fetch(conEmpresa(`${base}/campanas/${id}/reintentar`, empresa), { method: "POST", headers: authH() });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo reintentar");
      cargarCampanas();
    } catch (e) { setError(e.message); }
  };

  useEffect(() => {
    setBusy(true);
    fetch(conEmpresa(`${API}/opciones`, empresa), { headers: authH() })
      .then(r => r.json())
      .then(j => { if (!j.success) throw new Error(j.error || "No se pudieron cargar los filtros"); setOpciones(j.data); })
      .catch(e => setError(e.message))
      .finally(() => setBusy(false));
  }, []);

  const nombreAuto = (f) => {
    const resumen = (ids = [], opts = []) => ids.length === 0 ? "" : ids.length === 1
      ? (opts.find(o => String(o.id) === String(ids[0]))?.name || "") : `${ids.length} seleccionados`;
    const etapa = resumen(f.stage_ids, opciones?.stages);
    const resp = resumen(f.responsible_ids, opciones?.responsibles);
    const origen = resumen(f.source_ids, opciones?.sources);
    const fecha = f.date_from === f.date_to ? f.date_from : `${f.date_from} a ${f.date_to}`;
    return [etapa, origen, fecha, resp].filter(Boolean).join(" - ").toUpperCase();
  };

  const cambiar = (campo, valor) => {
    setPreview(null); setEnviado(null); setCreadaBx(null); setError("");
    setForm(prev => {
      const next = { ...prev, [campo]: valor };
      if (campo !== "name") next.name = nombreAuto(next);
      return next;
    });
  };

  const listo = form.date_from && form.date_to;

  const consultar = async () => {
    setBusy(true); setError(""); setPreview(null); setEnviado(null);
    try {
      const r = await fetch(conEmpresa(`${API}/consultar`, empresa), { method: "POST", headers: authH(), body: JSON.stringify(form) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo consultar");
      setPreview(j.data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const enviar = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch(conEmpresa(`${API}/enviar`, empresa), { method: "POST", headers: authH(), body: JSON.stringify(form) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error || "No se pudo enviar al Automarcador");
      setEnviado(j.data);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const lbl = "text-[9px] font-black text-slate-400 uppercase";
  const inp = "w-full text-[11px] border border-slate-200 rounded-lg px-2 py-1.5 mt-1 bg-white";

  return (
    <div className="flex-1 overflow-y-auto p-1 space-y-4">
      {popup && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center pointer-events-none">
          <div className={`pointer-events-auto max-w-sm mx-4 rounded-2xl shadow-2xl border px-5 py-4 text-[12px] font-bold text-center ${popup.tipo === "ok" ? "bg-emerald-50 border-emerald-300 text-emerald-800" : "bg-red-50 border-red-300 text-red-800"}`}>
            <div className="text-2xl mb-1">{popup.tipo === "ok" ? "✅" : "⚠️"}</div>
            {popup.tipo === "ok" ? popup.texto : `Error: ${popup.texto}`}
          </div>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div role="group" aria-label="Llamar por" className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black text-slate-700">Llamar por:</span>
          {[["bitrix", "☎ Bitrix"], ["whatsapp", "📲 WhatsApp"]].map(([k, t]) => (
            <button key={k} type="button" disabled={busy} aria-pressed={canal === k} onClick={() => setCanal(k)}
              className={`text-[11px] font-black rounded-lg px-4 py-2 border disabled:opacity-40 ${canal !== k ? "bg-white border-slate-300 text-slate-600" : k === "whatsapp" ? "bg-emerald-600 border-emerald-600 text-white" : "bg-blue-600 border-blue-600 text-white"}`}>{t}</button>
          ))}
        </div>
        <p className="text-[10px] text-slate-500">Empresa: <b>{opciones?.empresa || "cargando…"}</b> · Igual que en WABOT, sin descargar nada de Bitrix.</p>
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <div>
            <label className={lbl}>Etapas</label>
            <MultiSelectBuscable options={opciones?.stages || []} value={form.stage_ids} disabled={!opciones}
              onChange={v => cambiar("stage_ids", v)} placeholder="Buscar etapa…" todosLabel="Todas las etapas" />
          </div>
          <div>
            <label className={lbl}>Responsables</label>
            <MultiSelectBuscable options={opciones?.responsibles || []} value={form.responsible_ids} disabled={!opciones}
              onChange={v => cambiar("responsible_ids", v)} placeholder="Buscar responsable…" todosLabel="Todos los responsables" />
          </div>
          <div>
            <label className={lbl}>Orígenes</label>
            <MultiSelectBuscable options={opciones?.sources || []} value={form.source_ids} disabled={!opciones}
              onChange={v => cambiar("source_ids", v)} placeholder="Buscar origen…" todosLabel="Todos los orígenes" />
          </div>
          <div>
            <label className={lbl}>Creación desde</label>
            <input type="date" className={inp} value={form.date_from} onChange={e => cambiar("date_from", e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Creación hasta</label>
            <input type="date" className={inp} value={form.date_to} onChange={e => cambiar("date_to", e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-end">
          <div className="flex-1 min-w-[220px]">
            <label className={lbl}>Nombre de la campaña</label>
            <input className={inp} value={form.name} placeholder="Se genera al seleccionar los filtros" onChange={e => cambiar("name", e.target.value)} />
          </div>
          <button onClick={consultar} disabled={busy || !listo}
            className="text-[11px] font-black uppercase bg-slate-800 text-white rounded-lg px-4 py-2 disabled:opacity-40">
            {busy && !preview ? "Consultando…" : "🔍 Consultar"}
          </button>
          {MOSTRAR_METODO_ANTERIOR && (
          <button onClick={enviar} disabled={busy || !preview?.unique_contacts}
            className="text-[11px] font-black uppercase bg-pink-600 text-white rounded-lg px-4 py-2 disabled:opacity-40">
            {busy && preview ? "Enviando…" : `📲 Crear campaña en Automarcador${preview ? ` (${preview.unique_contacts})` : ""}`}
          </button>
          )}
        </div>
      </div>

      {preview?.unique_contacts > 0 && (
        <div className="bg-white rounded-2xl border border-blue-200 p-4 space-y-2">
          <p className="text-[11px] font-black text-slate-700">{porWa ? "📲 Llamar por WhatsApp (PC de cada asesor)" : "☎ Marcar por Bitrix (teléfono de cada asesor)"}</p>
          <p className="text-[10px] text-slate-500">Los {preview.unique_contacts} números se reparten entre los asesores elegidos. {porWa ? 'Cada uno llama desde el menú "Llamadas WhatsApp" del ERP.' : 'Cada uno los marca desde la app "Automarcador" en su Bitrix.'}</p>
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[220px]">
              <label className={lbl}>Asesores</label>
              <MultiSelectBuscable options={asesores} value={asesorIds} onChange={setAsesorIds}
                placeholder="Buscar asesor…" todosLabel="Selecciona asesores" />
            </div>
            <button onClick={crearCampanaBitrix} disabled={busy || !asesorIds.length}
              className={`text-[11px] font-black uppercase text-white rounded-lg px-4 py-2 disabled:opacity-40 ${porWa ? "bg-emerald-600" : "bg-blue-600"}`}>
              {porWa ? "📲 Crear campaña WhatsApp" : "☎ Crear campaña Bitrix"} ({asesorIds.length} asesor{asesorIds.length === 1 ? "" : "es"})
            </button>
          </div>
          {creadaBx && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-[11px] text-emerald-700 font-bold">
              ✅ Campaña #{creadaBx.campana_id} creada con {creadaBx.total} número(s) repartidos entre {Object.keys(creadaBx.por_asesor || {}).length} asesor(es).
            </div>
          )}
        </div>
      )}

      {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-[11px] text-red-700 font-bold">{error}</div>}

      {enviado && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-[11px] text-emerald-700 font-bold space-y-1">
          <div>✅ Campaña creada con {enviado.total} número(s){enviado.sin_telefono > 0 ? ` · ${enviado.sin_telefono} negocios sin teléfono omitidos` : ""}.</div>
          <a href={enviado.panel_url} target="_blank" rel="noopener noreferrer" className="underline">Abrir panel para asignar asesores y arrancar →</a>
        </div>
      )}

      {preview && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="grid grid-cols-3 gap-3 p-4 text-center border-b border-slate-100">
            <div><div className="text-xl font-bold text-slate-800">{preview.total_deals}</div><div className="text-[10px] text-slate-500">Negocios</div></div>
            <div><div className="text-xl font-bold text-green-700">{preview.unique_contacts}</div><div className="text-[10px] text-slate-500">Contactos únicos</div></div>
            <div><div className="text-xl font-bold text-amber-600">{preview.deals_without_phone}</div><div className="text-[10px] text-slate-500">Sin teléfono</div></div>
          </div>
          {preview.truncated && <p className="px-4 pt-2 text-[10px] text-amber-700">Se alcanzó el límite de 10.000 negocios. Reduce el rango de fechas.</p>}
          <div className="max-h-[380px] overflow-y-auto">
            <table className="w-full text-[10px]">
              <thead className="sticky top-0 bg-white border-b border-slate-200 text-slate-400 font-black uppercase">
                <tr><th className="px-3 py-2 text-left">ID Bitrix</th><th className="px-3 py-2 text-left">Cliente</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(preview.items || []).map((it, i) => (
                  <tr key={`${it.bitrix_id}-${i}`}>
                    <td className="px-3 py-2 font-bold text-slate-700">#{it.bitrix_id}</td>
                    <td className="px-3 py-2">{it.name || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!preview.items?.length && <div className="p-4 text-center text-[11px] text-slate-500">No se encontraron negociaciones con teléfono válido.</div>}
          </div>
          {preview.unique_contacts > (preview.items?.length || 0) && (
            <p className="px-4 py-2 text-[10px] text-slate-400">Se muestran {preview.items.length}; la campaña incluirá los {preview.unique_contacts} contactos.</p>
          )}
        </div>
      )}

      {(
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="flex flex-wrap items-end gap-2 px-4 pt-3">
            <p className="text-[11px] font-black text-slate-700 mr-auto">Campañas {porWa ? "WhatsApp" : "Bitrix"}</p>
            <label className="text-[9px] font-black text-slate-400 uppercase">Desde
              <input type="date" className={inp} value={rango.desde} onChange={e => setRango(x => ({ ...x, desde: e.target.value }))} />
            </label>
            <label className="text-[9px] font-black text-slate-400 uppercase">Hasta
              <input type="date" className={inp} value={rango.hasta} onChange={e => setRango(x => ({ ...x, hasta: e.target.value }))} />
            </label>
            <button onClick={descargarReporte}
              className="text-[11px] font-black uppercase bg-emerald-600 text-white rounded-lg px-4 py-2">⬇ Reporte de llamadas</button>
          </div>
          <div className="flex flex-wrap items-end gap-2 px-4 pt-3 mt-2 border-t border-slate-100">
            <p className="text-[10px] font-black text-slate-500 uppercase mr-auto">Historial · {campanas.length} campaña(s)</p>
            <label className="text-[9px] font-black text-slate-400 uppercase">Creada desde
              <input type="date" className={inp} value={filtroHist.desde} onChange={e => setFiltroHist(x => ({ ...x, desde: e.target.value }))} />
            </label>
            <label className="text-[9px] font-black text-slate-400 uppercase">Creada hasta
              <input type="date" className={inp} value={filtroHist.hasta} onChange={e => setFiltroHist(x => ({ ...x, hasta: e.target.value }))} />
            </label>
            <label className="text-[9px] font-black text-slate-400 uppercase">Estado
              <select className={inp} value={filtroHist.estado} onChange={e => setFiltroHist(x => ({ ...x, estado: e.target.value }))}>
                <option value="">Todas</option>
                <option value="activa">Activas</option>
                <option value="pausada">En pausa</option>
                <option value="finalizada">Finalizadas</option>
              </select>
            </label>
            <button onClick={() => cargarCampanas()}
              className="text-[11px] font-black uppercase bg-slate-800 text-white rounded-lg px-4 py-2">Buscar</button>
            <button onClick={() => { const v = { desde: "", hasta: "", estado: "" }; setFiltroHist(v); cargarCampanas(v); }}
              className="text-[11px] font-black uppercase border border-slate-300 text-slate-600 rounded-lg px-3 py-2">Limpiar</button>
          </div>
          {campanas.length === 0 && (
            <p className="px-4 py-4 text-[11px] text-slate-400">No hay campañas con esos filtros.</p>
          )}
          <table className="w-full text-[10px] mt-2">
            <thead className="bg-slate-50 text-slate-400 font-black uppercase">
              <tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Nombre</th><th className="px-3 py-2">Creada</th><th className="px-3 py-2">Total</th><th className="px-3 py-2">Pendientes</th><th className="px-3 py-2">Contestadas</th><th className="px-3 py-2">No contestan</th><th className="px-3 py-2"></th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campanas.map(c => (
                <tr key={c.id}>
                  <td className="px-3 py-2 font-bold">{c.id}</td>
                  <td className="px-3 py-2">
                    {c.nombre}
                    <span className={`ml-2 text-[8px] font-black uppercase px-1.5 py-0.5 rounded ${c.estado === "finalizada" ? "bg-slate-200 text-slate-600" : c.estado === "pausada" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                      {c.estado === "finalizada" ? "Finalizada" : c.estado === "pausada" ? "En pausa" : "Activa"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-center text-slate-500 whitespace-nowrap">{new Date(c.created_at).toLocaleDateString("es-EC", { timeZone: "America/Guayaquil" })}</td>
                  <td className="px-3 py-2 text-center">{c.total}</td>
                  <td className="px-3 py-2 text-center">{c.pendientes}</td>
                  <td className="px-3 py-2 text-center text-green-700 font-bold">{c.contestadas}</td>
                  <td className="px-3 py-2 text-center text-amber-600 font-bold">{c.no_contesta}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                    {c.estado === "finalizada" ? (
                      <span className="text-[9px] font-black text-slate-400 uppercase">Cerrada</span>
                    ) : (<>
                    <button onClick={() => cambiarEstado(c)}
                      className={`text-[9px] font-black px-2 py-1 rounded-lg border ${c.estado === "pausada" ? "border-emerald-300 text-emerald-700" : "border-amber-300 text-amber-700"}`}>
                      {c.estado === "pausada" ? "▶ Reanudar" : "⏸ Pausar"}
                    </button>
                    <button onClick={() => reintentar(c.id)} disabled={!c.no_contesta}
                      className="text-[9px] font-black px-2 py-1 rounded-lg border border-slate-300 disabled:opacity-40">↻ Reintentar no contestados</button>
                    <button onClick={() => finalizar(c)}
                      className="text-[9px] font-black px-2 py-1 rounded-lg border border-rose-300 text-rose-700">■ Finalizar</button>
                    </>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
