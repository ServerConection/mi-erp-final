// src/pages/AuditoriaBots.jsx
// Auditoría de Bots (dic 2026): revisar los chats donde intervino el Bot ATC
// (primer mensaje / seguimientos) o el Bot Vendedor IA, y calificarlos.
// Solo lectura sobre WhatsApp. Acceso: ADMINISTRADOR y ANALISTA (el backend lo valida).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ShieldCheck, Loader2, RefreshCw, Search, CheckCircle2, AlertTriangle, XCircle, ChevronLeft, ChevronRight, MessagesSquare, BarChart3, Inbox } from "lucide-react";

const API = import.meta.env.VITE_API_URL;
const BASE = `${API}/api/auditoria-bots`;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}`, "Content-Type": "application/json" });
async function pedir(url, opciones = {}) {
  const r = await fetch(url, { headers: headers(), ...opciones });
  let j = {};
  try { j = await r.json(); } catch { /* sin JSON */ }
  if (!r.ok || j.success === false) throw new Error(j.error || `Error ${r.status}`);
  return j.data;
}
const fecha = (f) => (f ? new Date(f).toLocaleString("es-EC", { dateStyle: "short", timeStyle: "short" }) : "—");
const hora = (f) => (f ? new Date(f).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" }) : "");

const CALIF = {
  correcto: { nombre: "Correcto", icono: CheckCircle2, chip: "bg-green-100 text-green-700", boton: "border-green-500 bg-green-50 text-green-800", tecla: "1" },
  mejorar: { nombre: "A mejorar", icono: AlertTriangle, chip: "bg-amber-100 text-amber-800", boton: "border-amber-500 bg-amber-50 text-amber-900", tecla: "2" },
  error: { nombre: "Error", icono: XCircle, chip: "bg-red-100 text-red-700", boton: "border-red-500 bg-red-50 text-red-800", tecla: "3" },
};
const AUTOR = {
  cliente: { nombre: "Cliente", burbuja: "bg-white border", lado: "izq" },
  bot_atc: { nombre: "Bot ATC · primer mensaje", burbuja: "bg-amber-100", lado: "der" },
  bot_atc_seguimiento: { nombre: "Bot ATC · seguimiento", burbuja: "bg-violet-100", lado: "der" },
  bot_vendedor: { nombre: "Bot Vendedor", burbuja: "bg-sky-100", lado: "der" },
  asesor: { nombre: "Asesor", burbuja: "bg-green-100", lado: "der" },
};
const CASO = { volver_a_llamar: "Volver a llamar", gestion_diaria: "Gestión diaria" };

function BotsChip({ c }) {
  return (
    <span className="flex flex-wrap gap-1">
      {c.atc && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">{c.seguimiento ? `ATC · ${CASO[c.caso] || "seguimiento"}` : "Bot ATC"}</span>}
      {c.vendedor && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">Bot Vendedor</span>}
    </span>
  );
}

export default function AuditoriaBots() {
  const [pestana, setPestana] = useState("revisar");
  const [abrir, setAbrir] = useState(null);
  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto">
      <div className="mb-4">
        <h1 className="text-2xl font-extrabold text-slate-800 flex items-center gap-2"><ShieldCheck className="w-7 h-7 text-amber-600" /> Auditoría de Bots</h1>
        <p className="text-sm text-slate-500">Revisa cómo conversan el Bot ATC y el Bot Vendedor con los clientes y califica cada chat. Aquí no se envía ni se cambia nada en WhatsApp.</p>
      </div>
      <div className="flex gap-1 border-b mb-4">
        {[["revisar", "Revisar chats", Inbox], ["resumen", "Resumen y hallazgos", BarChart3]].map(([id, nombre, Icono]) => (
          <button key={id} onClick={() => setPestana(id)}
            className={`flex items-center gap-1.5 px-4 py-2 text-sm font-semibold border-b-2 -mb-px ${pestana === id ? "border-amber-600 text-amber-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
            <Icono className="w-4 h-4" /> {nombre}
          </button>
        ))}
      </div>
      {pestana === "revisar" ? <Revisar abrir={abrir} /> : <Resumen onAbrir={(id) => { setAbrir(id); setPestana("revisar"); }} />}
    </div>
  );
}

// ─── Revisar ─────────────────────────────────────────────────────────────────
function Revisar({ abrir }) {
  const [filtros, setFiltros] = useState({ dias: 7, bot: "", revision: "sin", q: "" });
  const [buscar, setBuscar] = useState("");
  const [chats, setChats] = useState(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState(abrir);
  const cargar = useCallback(async () => {
    setError("");
    const p = new URLSearchParams({ dias: filtros.dias, ...(filtros.bot && { bot: filtros.bot }), ...(filtros.revision && { revision: filtros.revision }), ...(filtros.q && { q: filtros.q }) });
    try { setChats(await pedir(`${BASE}/chats?${p}`)); } catch (e) { setError(e.message); }
  }, [filtros]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { const t = setTimeout(() => setFiltros((f) => ({ ...f, q: buscar.trim() })), 400); return () => clearTimeout(t); }, [buscar]);
  useEffect(() => { if (abrir) { setSel(abrir); setFiltros((f) => ({ ...f, revision: "" })); } }, [abrir]);

  const lista = chats || [];
  const idx = lista.findIndex((c) => c.id === sel);
  const mover = (d) => { const n = lista[idx + d]; if (n) setSel(n.id); };
  const alGuardar = (id, rev) => {
    setChats((cs) => (cs || []).map((c) => (c.id === id ? { ...c, ...rev } : c)));
    // En "Por revisar" el chat calificado sale de la lista y se abre el siguiente.
    if (filtros.revision === "sin") {
      const siguiente = lista[idx + 1] || lista[idx - 1];
      setChats((cs) => (cs || []).filter((c) => c.id !== id));
      setSel(siguiente && siguiente.id !== id ? siguiente.id : null);
    } else mover(1);
  };
  const f = (k, v) => setFiltros((x) => ({ ...x, [k]: v }));

  return (
    <div className="grid lg:grid-cols-[380px_1fr] gap-4 items-start">
      <div className={`bg-white rounded-xl border flex flex-col ${sel ? "hidden lg:flex" : "flex"}`} style={{ maxHeight: "calc(100vh - 210px)", minHeight: 420 }}>
        <div className="p-3 border-b space-y-2">
          <div className="inline-flex w-full rounded-lg border bg-slate-50 p-0.5 text-sm">
            {[["", "Todos"], ["atc", "Bot ATC"], ["vendedor", "Bot Vendedor"]].map(([v, t]) => (
              <button key={v} onClick={() => f("bot", v)} className={`flex-1 px-2 py-1 rounded-md font-semibold ${filtros.bot === v ? "bg-white shadow text-amber-700" : "text-slate-500"}`}>{t}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <select value={filtros.revision} onChange={(e) => f("revision", e.target.value)} className="border rounded-lg px-2 py-1 text-sm flex-1">
              <option value="sin">Por revisar</option>
              <option value="">Todos</option>
              <option value="correcto">Correctos</option>
              <option value="mejorar">A mejorar</option>
              <option value="error">Con error</option>
            </select>
            <select value={filtros.dias} onChange={(e) => f("dias", Number(e.target.value))} className="border rounded-lg px-2 py-1 text-sm">
              {[1, 7, 15, 30].map((d) => <option key={d} value={d}>{d === 1 ? "Hoy y ayer" : `${d} días`}</option>)}
            </select>
            <button onClick={cargar} title="Actualizar" className="px-2 rounded-lg border hover:bg-slate-50"><RefreshCw className="w-4 h-4 text-slate-500" /></button>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2 top-2" />
            <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Deal, línea o últimos 4 del teléfono" className="w-full border rounded-lg pl-8 pr-2 py-1.5 text-sm" />
          </div>
        </div>
        <div className="overflow-y-auto flex-1">
          {error && <div className="p-3"><Mensaje tipo="error" texto={error} /></div>}
          {!chats && !error && <Cargando />}
          {chats && !lista.length && (
            <div className="p-8 text-center text-sm text-slate-400">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-green-400" />
              {filtros.revision === "sin" ? "¡Todo revisado! No hay chats pendientes con estos filtros." : "No hay chats con estos filtros."}
            </div>
          )}
          {lista.map((c) => (
            <button key={c.id} onClick={() => setSel(c.id)}
              className={`w-full text-left px-3 py-2.5 border-b hover:bg-slate-50 ${c.id === sel ? "bg-amber-50 border-l-4 border-l-amber-500" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-slate-800 truncate">{c.bitrix_deal_id ? `Deal #${c.bitrix_deal_id}` : c.telefono || "Sin deal"}</span>
                <span className="text-[11px] text-slate-400 shrink-0">{fecha(c.ultimo)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1">
                <BotsChip c={c} />
                {c.calificacion ? <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${CALIF[c.calificacion].chip}`}>{CALIF[c.calificacion].nombre}</span> : <span className="text-[10px] text-slate-400">Sin revisar</span>}
              </div>
              <div className="text-xs text-slate-500 truncate mt-1"><span className="text-slate-400">{AUTOR[c.ultimo_autor]?.nombre.split(" ·")[0] || ""}:</span> {c.ultimo_mensaje}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">{c.linea} · {c.msgs_cliente} cliente · {c.msgs_bot} bot · {c.msgs_asesor} asesor</div>
            </button>
          ))}
        </div>
        {chats && <div className="px-3 py-2 border-t text-xs text-slate-500">{lista.length} chat(s){lista.length === 300 ? " (se muestran los 300 más recientes)" : ""}</div>}
      </div>

      <div className={sel ? "" : "hidden lg:block"}>
        {sel ? <DetalleChat key={sel} id={sel} onVolver={() => setSel(null)} onGuardado={alGuardar}
          onAnterior={idx > 0 ? () => mover(-1) : null} onSiguiente={idx >= 0 && idx < lista.length - 1 ? () => mover(1) : null} />
          : (
            <div className="bg-white rounded-xl border p-10 text-center text-slate-400">
              <MessagesSquare className="w-10 h-10 mx-auto mb-2" />
              Elige un chat de la lista para revisarlo.
              <div className="text-xs mt-2">Atajos: <b>1</b> correcto · <b>2</b> a mejorar · <b>3</b> error · <b>←/→</b> anterior / siguiente</div>
            </div>
          )}
      </div>
    </div>
  );
}

function DetalleChat({ id, onVolver, onGuardado, onAnterior, onSiguiente }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [calif, setCalif] = useState("");
  const [comentario, setComentario] = useState("");
  const [guardando, setGuardando] = useState(false);
  const fin = useRef(null);
  const texto = useRef(null);

  useEffect(() => {
    pedir(`${BASE}/chats/${id}`).then((d) => { setDatos(d); setCalif(d.chat.calificacion || ""); setComentario(d.chat.comentario || ""); })
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => { fin.current?.scrollIntoView({ block: "end" }); }, [datos]);

  const guardar = useCallback(async () => {
    if (!calif) { setError("Elige una calificación"); return; }
    setGuardando(true); setError("");
    try {
      await pedir(`${BASE}/chats/${id}/revision`, { method: "PUT", body: JSON.stringify({ calificacion: calif, comentario }) });
      onGuardado(id, { calificacion: calif, comentario });
    } catch (e) { setError(e.message); }
    setGuardando(false);
  }, [calif, comentario, id, onGuardado]);

  // Atajos de teclado (fuera del cuadro de comentario).
  useEffect(() => {
    const h = (e) => {
      if (["TEXTAREA", "INPUT", "SELECT"].includes(e.target.tagName)) {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) guardar();
        return;
      }
      const c = Object.keys(CALIF).find((k) => CALIF[k].tecla === e.key);
      if (c) { setCalif(c); if (c !== "correcto") setTimeout(() => texto.current?.focus(), 0); }
      if (e.key === "ArrowRight" && onSiguiente) onSiguiente();
      if (e.key === "ArrowLeft" && onAnterior) onAnterior();
      if (e.key === "Enter" && calif) guardar();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [calif, guardar, onAnterior, onSiguiente]);

  if (!datos) return <div className="bg-white rounded-xl border">{error ? <div className="p-3"><Mensaje tipo="error" texto={error} /></div> : <Cargando />}</div>;
  const c = datos.chat;
  const autores = [...new Set(datos.mensajes.map((m) => m.autor))];
  const necesitaComentario = calif && calif !== "correcto";

  return (
    <div className="bg-white rounded-xl border flex flex-col" style={{ maxHeight: "calc(100vh - 210px)", minHeight: 420 }}>
      <div className="flex items-center gap-2 p-3 border-b">
        <button onClick={onVolver} className="lg:hidden p-1 rounded hover:bg-slate-100"><ChevronLeft className="w-5 h-5" /></button>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-slate-800 truncate">{c.bitrix_deal_id ? `Deal #${c.bitrix_deal_id}` : "Sin deal"} <span className="text-sm font-normal text-slate-400">· {c.telefono}</span></div>
          <div className="text-xs text-slate-500">{c.linea}{c.revisado_por && <> · revisado por <b>{c.revisado_por}</b> el {fecha(c.revisado_en)}</>}</div>
        </div>
        <button disabled={!onAnterior} onClick={onAnterior} title="Anterior (←)" className="p-1.5 rounded border disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
        <button disabled={!onSiguiente} onClick={onSiguiente} title="Siguiente (→)" className="p-1.5 rounded border disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
      </div>
      <div className="px-3 py-1.5 border-b flex flex-wrap gap-2 text-[11px] text-slate-500">
        {autores.map((a) => <span key={a} className="flex items-center gap-1"><span className={`w-3 h-3 rounded ${AUTOR[a]?.burbuja}`} /> {AUTOR[a]?.nombre}</span>)}
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-slate-50">
        {datos.mensajes.map((m, i) => {
          const a = AUTOR[m.autor] || AUTOR.asesor;
          const nuevoDia = i === 0 || new Date(m.timestamp).toDateString() !== new Date(datos.mensajes[i - 1].timestamp).toDateString();
          return (
            <div key={m.id}>
              {nuevoDia && <div className="text-center text-[11px] text-slate-400 my-2">{new Date(m.timestamp).toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" })}</div>}
              <div className={`flex ${a.lado === "der" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${a.burbuja}`}>
                  <div className="text-[10px] font-bold text-slate-500 mb-0.5">{a.nombre}{m.accion ? ` · ${m.accion === "ESCALAR" ? "pasó a asesor" : m.accion}` : ""}</div>
                  {m.content || `[${m.type}]`}
                  <div className="text-[10px] text-slate-400 mt-1 text-right">{hora(m.timestamp)}</div>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={fin} />
      </div>
      <div className="p-3 border-t space-y-2">
        <div className="grid grid-cols-3 gap-2">
          {Object.entries(CALIF).map(([k, v]) => (
            <button key={k} onClick={() => { setCalif(k); if (k !== "correcto") setTimeout(() => texto.current?.focus(), 0); }}
              className={`flex items-center justify-center gap-1.5 border-2 rounded-lg py-2 text-sm font-semibold ${calif === k ? v.boton : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
              <v.icono className="w-4 h-4" /> {v.nombre} <span className="text-[10px] text-slate-400 font-normal">({v.tecla})</span>
            </button>
          ))}
        </div>
        <textarea ref={texto} rows={2} value={comentario} onChange={(e) => setComentario(e.target.value)}
          placeholder={necesitaComentario ? "¿Qué hizo mal o qué debe mejorar el bot? (obligatorio)" : "Comentario (opcional)"}
          className={`w-full border rounded-lg p-2 text-sm ${necesitaComentario && !comentario.trim() ? "border-amber-400" : ""}`} />
        {error && <Mensaje tipo="error" texto={error} />}
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-slate-400">Enter guarda · Ctrl+Enter desde el comentario</span>
          <button onClick={guardar} disabled={guardando || !calif || (necesitaComentario && !comentario.trim())}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 text-white font-semibold disabled:opacity-40">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Guardar revisión
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Resumen ─────────────────────────────────────────────────────────────────
function Resumen({ onAbrir }) {
  const [dias, setDias] = useState(7);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { setDatos(null); pedir(`${BASE}/resumen?dias=${dias}`).then(setDatos).catch((e) => setError(e.message)); }, [dias]);
  const tarjetas = useMemo(() => (datos ? [["atc", "Bot ATC", "text-amber-700"], ["vendedor", "Bot Vendedor", "text-sky-700"]] : []), [datos]);
  return (
    <div className="space-y-4">
      <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="border rounded-lg px-2 py-1 text-sm">
        {[1, 7, 15, 30].map((d) => <option key={d} value={d}>{d === 1 ? "Hoy y ayer" : `Últimos ${d} días`}</option>)}
      </select>
      {error && <Mensaje tipo="error" texto={error} />}
      {!datos && !error && <Cargando />}
      {datos && (
        <div className="grid md:grid-cols-2 gap-4">
          {tarjetas.map(([k, t, color]) => {
            const r = datos.porBot[k]; const rev = r.total - r.sin; const pct = r.total ? Math.round((rev / r.total) * 100) : 0;
            return (
              <div key={k} className="bg-white rounded-xl border p-4 space-y-3">
                <div className="flex items-center justify-between"><h2 className={`font-bold ${color}`}>{t}</h2><span className="text-sm text-slate-500">{r.total} chat(s)</span></div>
                <div>
                  <div className="flex justify-between text-xs text-slate-500 mb-1"><span>Revisados</span><span>{rev} de {r.total} ({pct}%)</span></div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-amber-500" style={{ width: `${pct}%` }} /></div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {Object.entries(CALIF).map(([c, v]) => (
                    <div key={c} className={`rounded-lg py-2 ${v.chip}`}><div className="text-xl font-extrabold">{r[c]}</div><div className="text-[11px] font-semibold">{v.nombre}</div></div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {datos && (
        <div className="bg-white rounded-xl border">
          <div className="p-3 border-b font-bold text-slate-800">Hallazgos para mejorar los bots</div>
          {!datos.hallazgos.length && <div className="p-6 text-center text-sm text-slate-400">Aún no hay chats marcados como "a mejorar" o "error".</div>}
          {datos.hallazgos.map((h) => (
            <button key={h.id} onClick={() => onAbrir(h.id)} className="w-full text-left px-3 py-2.5 border-b last:border-0 hover:bg-slate-50 flex gap-3">
              <span className={`h-fit text-[10px] font-bold px-1.5 py-0.5 rounded ${CALIF[h.calificacion].chip}`}>{CALIF[h.calificacion].nombre}</span>
              <span className="flex-1 min-w-0">
                <span className="text-sm text-slate-800">{h.comentario}</span>
                <span className="block text-[11px] text-slate-400">{h.bitrix_deal_id ? `Deal #${h.bitrix_deal_id} · ` : ""}{h.linea} · {h.revisado_por} · {fecha(h.revisado_en)}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-slate-300 self-center" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Cargando() {
  return <div className="flex items-center gap-2 text-slate-500 text-sm p-6"><Loader2 className="w-4 h-4 animate-spin" /> Cargando…</div>;
}
function Mensaje({ tipo, texto }) {
  return <div className={`text-sm rounded-lg px-3 py-2 ${tipo === "error" ? "bg-red-50 text-red-700 border border-red-200" : "bg-green-50 text-green-700 border border-green-200"}`}>{texto}</div>;
}
