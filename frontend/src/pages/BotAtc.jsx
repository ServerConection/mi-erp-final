// src/pages/BotAtc.jsx
// Bot ATC — pantalla ordenada por tareas (dic 2026):
//   1. Primer mensaje   el bot escribe a cada lead nuevo (Bolsa Leads / Contacto nuevo).
//   2. Seguimientos     retoma "Volver a llamar" y "Gestión diaria" cuando el asesor no avanzó.
//   3. Resultados       qué se envió, a quién y por qué.
//   4. Avanzado         clasificación ventas / servicio al cliente y líneas de escucha (piloto anterior).
// Solo ADMINISTRADOR y acceso total a WABOT (el backend lo valida).
// Dic 2026: rediseño — semáforo "¿está funcionando?", pasos numerados, vista previa y pregunta obligatoria 1/2.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Headset, Save, Loader2, RefreshCw, Smartphone, X, MessagesSquare, Send, RotateCcw, BarChart3, Settings2, ChevronDown, CheckCircle2, AlertTriangle, XCircle, Search, Clock, Users, Hash, Power } from "lucide-react";

const API = import.meta.env.VITE_API_URL;
const BASE = `${API}/api/bot-atc`;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}`, "Content-Type": "application/json" });

async function pedir(url, opciones = {}) {
  const r = await fetch(url, { headers: headers(), ...opciones });
  let j = {};
  try { j = await r.json(); } catch { /* sin JSON */ }
  if (!r.ok || j.success === false) throw new Error(j.error || `Error ${r.status}`);
  return j.data;
}
const fecha = (f) => (f ? new Date(f).toLocaleString("es-EC", { dateStyle: "short", timeStyle: "short" }) : "—");
const nVariantes = (t) => String(t || "").split(/^\s*---+\s*$/m).map((x) => x.trim()).filter(Boolean).length;

const ESTADOS = {
  ATC: { nombre: "Servicio al cliente", color: "bg-amber-100 text-amber-800" },
  VENTAS: { nombre: "Ventas", color: "bg-green-100 text-green-700" },
  NO_DETECTADO: { nombre: "No detectado", color: "bg-slate-200 text-slate-700" },
  PENDIENTE: { nombre: "Escuchando…", color: "bg-blue-100 text-blue-700" },
  EVALUANDO: { nombre: "Evaluando…", color: "bg-blue-100 text-blue-700" },
  POR_ENVIAR: { nombre: "En cola", color: "bg-slate-100 text-slate-600" },
  ENVIADO: { nombre: "Mensaje enviado", color: "bg-violet-100 text-violet-700" },
  OMITIDO: { nombre: "Omitido", color: "bg-slate-200 text-slate-700" },
  ESPERA: { nombre: "En espera", color: "bg-blue-100 text-blue-700" },
  ERROR: { nombre: "Error", color: "bg-red-100 text-red-700" },
};
const ETAPA_ESTADO = { hecho: "✅ Movido", pendiente: "⏳ Moviendo", sin_deal: "Sin deal", omitido: "No se movió", error: "❌ Error" };
const ESCENARIO_NOMBRE = { volver_a_llamar: "Volver a llamar", gestion_diaria: "Gestión diaria" };

const PESTANAS = [
  { id: "primer", nombre: "Primer mensaje", icono: Send },
  { id: "seguimientos", nombre: "Seguimientos", icono: RotateCcw },
  { id: "resultados", nombre: "Resultados", icono: BarChart3 },
  { id: "avanzado", nombre: "Avanzado", icono: Settings2 },
];

export default function BotAtc() {
  const [pestana, setPestana] = useState("primer");
  const [cfg, setCfg] = useState(null);
  const [original, setOriginal] = useState(null);
  const [lineas, setLineas] = useState([]);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(() => {
    pedir(`${BASE}/config`).then((c) => { setCfg(c); setOriginal(c); }).catch((e) => setError(e.message));
    pedir(`${BASE}/lineas`).then((l) => setLineas((l || []).filter((x) => x.status !== "deleted"))).catch(() => {});
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  // Estado en vivo del bot cada 30 s (sin tocar lo que se está editando).
  useEffect(() => {
    const t = setInterval(() => pedir(`${BASE}/config`).then((c) => setCfg((x) => (x ? { ...x, saliente_estado: c.saliente_estado } : x))).catch(() => {}), 30000);
    return () => clearInterval(t);
  }, []);

  const sinGuardar = useMemo(() => !!cfg && !!original && Object.keys(original).some((k) => k !== "saliente_estado" && String(cfg[k] ?? "") !== String(original[k] ?? "")), [cfg, original]);
  const cambiar = (k, v) => { setAviso(""); setCfg((c) => ({ ...c, [k]: v })); };
  const guardar = async () => {
    setGuardando(true); setError(""); setAviso("");
    try { await pedir(`${BASE}/config`, { method: "PUT", body: JSON.stringify(cfg) }); setAviso("Guardado. El bot aplica los cambios en menos de 30 segundos."); cargar(); }
    catch (e) { setError(e.message); }
    setGuardando(false);
  };
  const props = { cfg, cambiar, lineas, guardar, guardando, error, aviso, sinGuardar };

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shadow"><Headset className="w-6 h-6" /></div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-800 leading-tight">Bot ATC</h1>
            <p className="text-sm text-slate-500">Saluda a cada lead nuevo por WhatsApp y le pide elegir <b>1 Ventas</b> o <b>2 Servicio al cliente</b>.</p>
          </div>
        </div>
      </div>
      {cfg && <EstadoBot cfg={cfg} lineas={lineas} />}
      <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 mb-5">
        {PESTANAS.map((p) => (
          <button key={p.id} onClick={() => setPestana(p.id)}
            className={`flex items-center gap-1.5 px-4 py-1.5 text-sm font-semibold rounded-lg transition ${pestana === p.id ? "bg-white text-amber-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
            <p.icono className="w-4 h-4" /> {p.nombre}
          </button>
        ))}
      </div>
      {pestana === "resultados" ? <PestanaResultados /> : !cfg ? (error ? <Mensaje tipo="error" texto={error} /> : <Cargando />) : (
        <>
          {pestana === "primer" && <PestanaPrimer {...props} />}
          {pestana === "seguimientos" && <PestanaSeguimientos {...props} />}
          {pestana === "avanzado" && <PestanaAvanzado {...props} />}
        </>
      )}
    </div>
  );
}

// ─── ¿Está funcionando? ──────────────────────────────────────────────────────
// Lee el último estado que deja el bot (cada 10 s) y lo traduce a semáforo.
function tonoEstado(texto, activo) {
  const t = String(texto || "").toLowerCase();
  if (!activo || t.startsWith("apagado")) return "apagado";
  if (t.startsWith("trabajando")) return "ok";
  if (t.startsWith("en espera") || t.startsWith("tope")) return "espera";
  return "problema";
}
const TONOS = {
  ok: { caja: "bg-emerald-50 border-emerald-200", texto: "text-emerald-800", icono: CheckCircle2, titulo: "Funcionando" },
  espera: { caja: "bg-amber-50 border-amber-200", texto: "text-amber-800", icono: Clock, titulo: "En pausa" },
  problema: { caja: "bg-red-50 border-red-200", texto: "text-red-800", icono: XCircle, titulo: "Necesita atención" },
  apagado: { caja: "bg-slate-50 border-slate-200", texto: "text-slate-600", icono: Power, titulo: "Apagado" },
};
function EstadoBot({ cfg, lineas }) {
  const [hoy, setHoy] = useState(null);
  useEffect(() => {
    const leer = () => pedir(`${BASE}/sesiones?dias=1`).then((d) => setHoy(d?.resumen || null)).catch(() => {});
    leer(); const t = setInterval(leer, 30000); return () => clearInterval(t);
  }, []);
  const activo = cfg.saliente_activo === "true";
  const tono = TONOS[tonoEstado(cfg.saliente_estado?.valor, activo)];
  const sel = String(cfg.saliente_linea || "").split(",").filter(Boolean);
  const conectadas = lineas.filter((l) => sel.includes(String(l.id)) && l.status === "connected").length;
  const Dato = ({ valor, titulo, color }) => (
    <div className="text-center px-3"><div className={`text-xl font-extrabold ${color}`}>{valor ?? "—"}</div><div className="text-[11px] text-slate-500 leading-tight">{titulo}</div></div>
  );
  return (
    <div className={`rounded-2xl border p-4 mb-5 flex flex-wrap items-center gap-4 ${tono.caja}`}>
      <div className="flex items-start gap-3 flex-1 min-w-[240px]">
        <tono.icono className={`w-7 h-7 shrink-0 ${tono.texto}`} />
        <div>
          <div className={`font-bold ${tono.texto}`}>{tono.titulo}</div>
          <div className="text-sm text-slate-700">{activo ? (cfg.saliente_estado?.valor || "Esperando la primera vuelta del bot…") : "El primer mensaje está apagado."}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {conectadas}/{sel.length} línea(s) del bot conectada(s)
            {cfg.saliente_estado?.actualizado_en && <> · actualizado {fecha(cfg.saliente_estado.actualizado_en)}</>}
          </div>
        </div>
      </div>
      <div className="flex divide-x divide-slate-200 bg-white/70 rounded-xl py-2">
        <Dato valor={hoy?.ENVIADO} titulo="Enviados" color="text-violet-700" />
        <Dato valor={hoy?.OPCION_1} titulo="Eligieron 1 Ventas" color="text-emerald-700" />
        <Dato valor={hoy?.OPCION_2} titulo="Eligieron 2 ATC" color="text-amber-700" />
        <Dato valor={hoy?.POR_ENVIAR} titulo="En cola" color="text-slate-700" />
      </div>
    </div>
  );
}

// ─── Piezas de formulario ────────────────────────────────────────────────────
function Interruptor({ on, onClick, titulo }) {
  return (
    <button type="button" onClick={onClick} title={titulo}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${on ? "bg-amber-600" : "bg-slate-300"}`}>
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? "translate-x-5" : "translate-x-0.5"}`} />
    </button>
  );
}
function Tarjeta({ titulo, descripcion, derecha, paso, children }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {paso && <span className="w-7 h-7 shrink-0 rounded-full bg-amber-100 text-amber-700 font-bold text-sm flex items-center justify-center">{paso}</span>}
          <div><h2 className="font-bold text-slate-800">{titulo}</h2>{descripcion && <p className="text-sm text-slate-500 mt-0.5">{descripcion}</p>}</div>
        </div>
        {derecha}
      </div>
      {children}
    </section>
  );
}
function Campo({ etiqueta, ayuda, children }) {
  return (
    <label className="block text-sm">
      <span className="font-semibold text-slate-700">{etiqueta}</span>
      {ayuda && <span className="block text-xs text-slate-500 mb-1">{ayuda}</span>}
      <div className={ayuda ? "" : "mt-1"}>{children}</div>
    </label>
  );
}
const inputCls = "border border-slate-300 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-amber-400";
function Numero({ cfg, k, cambiar, min, max }) {
  return <input type="number" min={min} max={max} value={cfg[k] ?? ""} onChange={(e) => cambiar(k, e.target.value)} className={inputCls} />;
}
function Variantes({ cfg, k, cambiar, filas = 8 }) {
  return (
    <div>
      <textarea rows={filas} value={cfg[k] || ""} onChange={(e) => cambiar(k, e.target.value)} className="w-full border rounded-lg p-2 text-sm font-mono" />
      <div className="text-xs text-slate-500 mt-1">{nVariantes(cfg[k])} mensaje(s) distinto(s). Separa cada versión con una línea que diga <b>---</b>; el bot las va alternando para no repetir.</div>
    </div>
  );
}
function BarraGuardar({ guardar, guardando, error, aviso, sinGuardar }) {
  return (
    <div className="sticky bottom-3 z-10">
      <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 shadow-lg ${sinGuardar ? "bg-amber-50 border-amber-300" : "bg-white border-slate-200"}`}>
        <div className="flex-1 min-w-[200px] text-sm">
          {error ? <span className="text-red-700">{error}</span>
            : aviso ? <span className="text-emerald-700">{aviso}</span>
            : sinGuardar ? <span className="text-amber-800 font-semibold flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Tienes cambios sin guardar: el bot no los usa hasta que guardes.</span>
            : <span className="text-slate-500">Todo guardado.</span>}
        </div>
        <button onClick={guardar} disabled={guardando || !sinGuardar}
          className="flex items-center gap-2 px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold disabled:opacity-40">
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Guardar cambios
        </button>
      </div>
    </div>
  );
}

// ─── 1. Primer mensaje ───────────────────────────────────────────────────────
function SelectorLineas({ cfg, cambiar, lineas }) {
  const sel = String(cfg.saliente_linea || "").split(",").map((x) => x.trim()).filter(Boolean);
  const [filtro, setFiltro] = useState("");
  const visibles = lineas.filter((l) => !filtro || `${l.name} ${l.phone_number || ""}`.toLowerCase().includes(filtro.toLowerCase()))
    .sort((a, b) => (sel.includes(String(b.id)) - sel.includes(String(a.id))) || ((b.status === "connected") - (a.status === "connected")) || String(a.name).localeCompare(String(b.name)));
  const conectadasSel = lineas.filter((l) => sel.includes(String(l.id)) && l.status === "connected").length;
  const alternar = (id) => cambiar("saliente_linea", (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]).join(","));
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
        <input placeholder="Buscar línea por nombre o número…" value={filtro} onChange={(e) => setFiltro(e.target.value)} className={`${inputCls} pl-9`} />
      </div>
      <div className="grid sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
        {visibles.length === 0 && <div className="text-sm text-slate-400 p-2">No hay líneas con ese nombre.</div>}
        {visibles.map((l) => {
          const id = String(l.id); const marcada = sel.includes(id); const on = l.status === "connected";
          return (
            <button type="button" key={id} onClick={() => alternar(id)}
              className={`text-left rounded-xl border px-3 py-2 flex items-center gap-2 transition ${marcada ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500" : "border-slate-200 hover:bg-slate-50"}`}>
              <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${marcada ? "bg-amber-600 border-amber-600 text-white" : "border-slate-300"}`}>{marcada && <CheckCircle2 className="w-3 h-3" />}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-800 truncate">{l.name}</span>
                <span className="block text-xs text-slate-400">{l.phone_number || "sin número"}</span>
              </span>
              <span className={`flex items-center gap-1 text-[11px] font-semibold ${on ? "text-emerald-600" : "text-red-500"}`}>
                <span className={`w-2 h-2 rounded-full ${on ? "bg-emerald-500" : "bg-red-400"}`} /> {on ? "Conectada" : "Desconectada"}
              </span>
            </button>
          );
        })}
      </div>
      {sel.length > 0 && conectadasSel === 0
        ? <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Ninguna de las líneas elegidas está conectada: el bot no podrá escribir.</div>
        : <div className="text-xs text-slate-500">{sel.length} elegida(s), {conectadasSel} conectada(s). Los mensajes se reparten entre las conectadas. Usa líneas calentadas para evitar bloqueos.</div>}
    </div>
  );
}

const FUENTES = [
  ["contacto_nuevo", "Todos en Contacto nuevo", "NOVONET y VELSA, también los que entraron sin asesores (últimos 3 días).", Users],
  ["bolsa", "Leads de Bolsa Leads", "Cada lead de pauta apenas entra a Bolsa Leads.", Send],
  ["novonet", "Contacto nuevo NOVONET", "Solo los recién creados en el pipeline NOVONET.", Hash],
];

// Vista previa tipo WhatsApp del mensaje que recibirá el cliente.
function VistaPrevia({ cfg }) {
  const primera = String(cfg.saliente_variantes || cfg.saliente_pregunta || "").split(/^\s*---+\s*$/m).map((x) => x.trim()).filter(Boolean)[0] || "";
  const exigir = cfg.solo_primer_mensaje === "true" && cfg.exigir_opcion !== "false";
  const opcion = String(cfg.opciones_texto || "").split(/^\s*---+\s*$/m).map((x) => x.trim()).filter(Boolean)[0] || "";
  const conOp = exigir && opcion && !(/\*1\*/.test(primera) && /\*2\*/.test(primera)) ? `${primera}\n\n${opcion}` : primera;
  const negrita = (t) => t.split(/(\*[^*\n]+\*)/g).map((p, i) => (/^\*[^*]+\*$/.test(p) ? <b key={i}>{p.slice(1, -1)}</b> : p));
  return (
    <div className="rounded-2xl bg-[#e5ddd5] p-4 self-start lg:sticky lg:top-4">
      <div className="text-[11px] text-slate-600 mb-2 text-center">Así lo verá el cliente</div>
      <div className="max-w-sm ml-auto bg-[#dcf8c6] rounded-xl rounded-tr-sm px-3 py-2 text-sm text-slate-800 whitespace-pre-wrap shadow-sm">{conOp ? negrita(conOp) : <i className="text-slate-500">Escribe un mensaje abajo</i>}</div>
      {exigir && <div className="max-w-[60%] mt-2 bg-white rounded-xl rounded-tl-sm px-3 py-2 text-sm shadow-sm">1</div>}
      {exigir && <div className="text-[11px] text-slate-600 mt-2 space-y-1">
        <div>• Al responder <b>1</b> o <b>2</b> se activa el bot interno de la línea y este bot se calla con ese cliente por {cfg.silencio_dias || 7} días.</div>
        <div>• Si no responde, le recuerda cada {cfg.recordatorio_seg || 30} s, hasta {cfg.recordatorios_max || 4} veces. Si en {cfg.ventana_min || 4} min no elige, el bot se calla {cfg.silencio_dias || 7} días.</div>
      </div>}
    </div>
  );
}

function PestanaPrimer({ cfg, cambiar, lineas, ...rest }) {
  const on = cfg.saliente_activo === "true";
  const solo = cfg.solo_primer_mensaje === "true";
  const exigir = solo && cfg.exigir_opcion !== "false";
  const fuente = cfg.saliente_fuente || "bolsa";
  return (
    <div className="space-y-5">
      <Tarjeta paso="1" titulo="Encender el bot" descripcion="Cuando está encendido, el bot escribe a cada lead nuevo desde sus líneas."
        derecha={<Interruptor on={on} onClick={() => cambiar("saliente_activo", on ? "false" : "true")} titulo={on ? "Apagar" : "Encender"} />}>
        <label className="flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm cursor-pointer">
          <input type="checkbox" className="mt-1 accent-violet-600" checked={solo} onChange={(e) => cambiar("solo_primer_mensaje", e.target.checked ? "true" : "false")} />
          <span><b className="text-violet-800">Solo el primer mensaje (recomendado)</b>
            <span className="block text-xs text-violet-700">El bot saluda y no clasifica ni mueve etapas. Lo que siga lo atiende el bot interno de la línea.</span></span>
        </label>
      </Tarjeta>

      <Tarjeta paso="2" titulo="¿A quién le escribe?">
        <div className="grid md:grid-cols-3 gap-3">
          {FUENTES.map(([v, t, d, Icono]) => (
            <button type="button" key={v} onClick={() => cambiar("saliente_fuente", v)}
              className={`text-left rounded-xl border p-3 transition ${fuente === v ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500" : "border-slate-200 hover:bg-slate-50"}`}>
              <Icono className={`w-5 h-5 mb-1 ${fuente === v ? "text-amber-600" : "text-slate-400"}`} />
              <div className="font-semibold text-sm text-slate-800">{t}</div>
              <div className="text-xs text-slate-500">{d}</div>
            </button>
          ))}
        </div>
      </Tarjeta>

      <Tarjeta paso="3" titulo="Mensaje y pregunta 1 / 2" descripcion="El cliente debe responder 1 (Ventas) o 2 (Servicio al cliente).">
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-4">
            <Campo etiqueta="Saludos (varias versiones)" ayuda="Separa cada versión con una línea que diga --- ; el bot las alterna para evitar bloqueos.">
              <Variantes cfg={cfg} k="saliente_variantes" cambiar={cambiar} filas={7} />
            </Campo>
            <label className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${solo ? "" : "opacity-50"}`}>
              <span className="text-sm"><b className="text-slate-800">Obligar a responder 1 o 2</b>
                <span className="block text-xs text-slate-500">Se agregan las opciones al saludo y se insiste si responde otra cosa.</span></span>
              <Interruptor on={exigir} onClick={() => solo && cambiar("exigir_opcion", exigir ? "false" : "true")} titulo="Pregunta obligatoria" />
            </label>
            {exigir && (
              <div className="space-y-3">
                <Campo etiqueta="Pool de opciones 1 / 2" ayuda="Se agrega una al azar al saludo. Separa las versiones con ---.">
                  <Variantes cfg={cfg} k="opciones_texto" cambiar={cambiar} filas={5} />
                </Campo>
                <Campo etiqueta="Pool de recordatorios" ayuda="Si no responde 1 o 2 se envía uno al azar. Separa con ---.">
                  <Variantes cfg={cfg} k="recordatorio_opcion" cambiar={cambiar} filas={5} />
                </Campo>
                <div className="grid grid-cols-2 gap-3">
                  <Campo etiqueta="Recordatorios" ayuda="Veces que insiste (0 a 10)"><Numero cfg={cfg} k="recordatorios_max" cambiar={cambiar} min={0} max={10} /></Campo>
                  <Campo etiqueta="Cada (segundos)" ayuda="Entre recordatorios (15 a 300)"><Numero cfg={cfg} k="recordatorio_seg" cambiar={cambiar} min={15} max={300} /></Campo>
                  <Campo etiqueta="Ventana (minutos)" ayuda="Sin respuesta: se calla (1 a 60)"><Numero cfg={cfg} k="ventana_min" cambiar={cambiar} min={1} max={60} /></Campo>
                  <Campo etiqueta="Días en silencio" ayuda="Después de elegir o de la ventana"><Numero cfg={cfg} k="silencio_dias" cambiar={cambiar} min={1} max={30} /></Campo>
                </div>
              </div>
            )}
          </div>
          <VistaPrevia cfg={cfg} />
        </div>
      </Tarjeta>

      <Tarjeta paso="4" titulo="Líneas del bot" descripcion="Desde qué números escribe. Elige líneas conectadas.">
        <SelectorLineas cfg={cfg} cambiar={cambiar} lineas={lineas} />
      </Tarjeta>

      <Tarjeta paso="5" titulo="Horario y ritmo">
        <div className="grid md:grid-cols-3 gap-4">
          <Campo etiqueta="Horario de envío" ayuda="Fuera de este horario no escribe.">
            <div className="flex items-center gap-1">
              <input type="time" value={cfg.saliente_inicio || ""} onChange={(e) => cambiar("saliente_inicio", e.target.value)} className={inputCls} />
              <span className="text-slate-400">a</span>
              <input type="time" value={cfg.saliente_fin || ""} onChange={(e) => cambiar("saliente_fin", e.target.value)} className={inputCls} />
            </div>
          </Campo>
          <Campo etiqueta="Pausa por línea (segundos)" ayuda="0 = sin pausa. Máximo 600.">
            <Numero cfg={cfg} k="saliente_intervalo" cambiar={cambiar} min={0} max={600} />
          </Campo>
          <Campo etiqueta="Máximo de saludos por día" ayuda="Al llegar al tope espera al día siguiente.">
            <Numero cfg={cfg} k="saliente_max" cambiar={cambiar} min={1} max={5000} />
          </Campo>
        </div>
      </Tarjeta>
      <BarraGuardar {...rest} />
    </div>
  );
}

// ─── 2. Seguimientos ─────────────────────────────────────────────────────────
function Escenario({ cfg, cambiar, p, titulo, descripcion, children }) {
  const on = cfg[`${p}activo`] === "true";
  const desde = cfg[`${p}desde`] || "asesor";
  return (
    <Tarjeta titulo={titulo} descripcion={descripcion}
      derecha={<Interruptor on={on} onClick={() => cambiar(`${p}activo`, on ? "false" : "true")} titulo={on ? "Apagar" : "Encender"} />}>
      <Campo etiqueta="¿Desde qué línea sale el mensaje?">
        <div className="grid sm:grid-cols-2 gap-2">
          {[["asesor", "Línea del asesor", "El cliente le responde a su asesor, en el mismo chat."],
            ["bot", "Línea del bot", "Sale de las líneas del bot (Primer mensaje); responde la IA externa."]].map(([v, t, d]) => (
            <button type="button" key={v} onClick={() => cambiar(`${p}desde`, v)}
              className={`text-left border rounded-lg p-3 ${desde === v ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500" : "hover:bg-slate-50"}`}>
              <div className="font-semibold text-sm text-slate-800">{t}</div>
              <div className="text-xs text-slate-500">{d}</div>
            </button>
          ))}
        </div>
      </Campo>
      <div className="grid md:grid-cols-3 gap-4">
        <Campo etiqueta="Etapa(s) en Bitrix" ayuda="Nombre exacto; varias separadas por coma.">
          <input value={cfg[`${p}etapas`] || ""} onChange={(e) => cambiar(`${p}etapas`, e.target.value)} className={inputCls} />
        </Campo>
        {children}
      </div>
      <Campo etiqueta="Mensajes"><Variantes cfg={cfg} k={`${p}mensajes`} cambiar={cambiar} /></Campo>
    </Tarjeta>
  );
}

function PestanaSeguimientos({ cfg, cambiar, ...rest }) {
  return (
    <div className="space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-900">
        El bot retoma la conversación <b>una sola vez por lead</b> en cada caso. Antes de enviar confirma en Bitrix que el deal sigue en esa etapa.
        Usa el mismo horario y la misma pausa por línea de <b>Primer mensaje</b>.
      </div>
      <Escenario cfg={cfg} cambiar={cambiar} p="seg_vl_" titulo="Volver a llamar"
        descripcion="Lead en esta etapa, creado hace varias horas, con un chat detenido: el cliente no respondió al asesor, o escribió y el asesor no contestó.">
        <Campo etiqueta="Horas desde la creación" ayuda="Mínimo para intervenir.">
          <Numero cfg={cfg} k="seg_vl_horas" cambiar={cambiar} min={1} max={720} />
        </Campo>
        <Campo etiqueta="Minutos con el chat quieto" ayuda="No interrumpe un chat que sigue activo.">
          <Numero cfg={cfg} k="seg_vl_silencio_min" cambiar={cambiar} min={0} max={10080} />
        </Campo>
      </Escenario>
      <Escenario cfg={cfg} cambiar={cambiar} p="seg_gd_" titulo="Gestión diaria"
        descripcion="Pasó la fecha y hora de concretar acordada y el asesor no escribió por WhatsApp: el bot retoma el acuerdo.">
        <Campo etiqueta="Minutos después de concretar" ayuda="Espera antes de intervenir.">
          <Numero cfg={cfg} k="seg_gd_espera_min" cambiar={cambiar} min={0} max={1440} />
        </Campo>
        <Campo etiqueta="Intentar hasta (horas)" ayuda="Pasado este plazo ya no escribe.">
          <Numero cfg={cfg} k="seg_gd_ventana_horas" cambiar={cambiar} min={1} max={168} />
        </Campo>
      </Escenario>
      <Tarjeta titulo="Límite diario de seguimientos" descripcion="Suma de ambos casos, para no saturar las líneas.">
        <div className="max-w-xs"><Numero cfg={cfg} k="seg_max" cambiar={cambiar} min={1} max={5000} /></div>
      </Tarjeta>
      <BarraGuardar {...rest} />
    </div>
  );
}

// ─── 3. Resultados ───────────────────────────────────────────────────────────
function PestanaResultados() {
  const [vista, setVista] = useState("primer");
  const [dias, setDias] = useState(1);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <div className="inline-flex rounded-lg border bg-white p-0.5">
          {[["primer", "Primer mensaje"], ["seguimientos", "Seguimientos"]].map(([v, t]) => (
            <button key={v} onClick={() => setVista(v)} className={`px-3 py-1 rounded-md font-semibold ${vista === v ? "bg-amber-600 text-white" : "text-slate-600"}`}>{t}</button>
          ))}
        </div>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="border rounded-lg px-2 py-1">
          {[1, 7, 15, 30].map((d) => <option key={d} value={d}>{d === 1 ? "Hoy y ayer" : `Últimos ${d} días`}</option>)}
        </select>
      </div>
      {vista === "primer" ? <ResultadosPrimer dias={dias} /> : <ResultadosSeguimientos dias={dias} />}
    </div>
  );
}

function ResultadosPrimer({ dias }) {
  const [estado, setEstado] = useState("");
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [viendo, setViendo] = useState(null);
  const cargar = useCallback(async () => {
    setError("");
    try { setDatos(await pedir(`${BASE}/sesiones?dias=${dias}${estado ? `&estado=${estado}` : ""}`)); }
    catch (e) { setError(e.message); }
  }, [dias, estado]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { const t = setInterval(cargar, 30000); return () => clearInterval(t); }, [cargar]);
  const r = datos?.resumen || {};
  const enviados = r.ENVIADO ?? 0;
  return (
    <div className="space-y-3">
      {error && <Mensaje tipo="error" texto={error} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi titulo="Mensaje enviado" valor={enviados} color="text-violet-700" />
        <Kpi titulo="Eligieron 1 · Ventas" valor={r.OPCION_1 ?? 0} color="text-emerald-700" />
        <Kpi titulo="Eligieron 2 · Servicio" valor={r.OPCION_2 ?? 0} color="text-amber-700" />
        <Kpi titulo="En cola / con error" valor={`${r.POR_ENVIAR ?? 0} / ${r.ERROR ?? 0}`} color="text-slate-700" />
      </div>
      <div className="flex items-center gap-2 text-sm">
        <select value={estado} onChange={(e) => setEstado(e.target.value)} className="border rounded-lg px-2 py-1">
          <option value="">Todos los estados</option>
          {["ENVIADO", "OMITIDO", "POR_ENVIAR", "ERROR", "ATC", "VENTAS", "NO_DETECTADO"].map((k) => <option key={k} value={k}>{ESTADOS[k].nombre}</option>)}
        </select>
        <button onClick={cargar} className="flex items-center gap-1 px-3 py-1 rounded-lg border bg-white hover:bg-slate-50"><RefreshCw className="w-4 h-4" /> Actualizar</button>
      </div>
      {!datos && !error ? <Cargando /> : (
        <Tabla cabeceras={["Fecha", "Cliente", "Línea", "Estado", "Lo que dijo el cliente", "Bitrix", ""]} vacio="Aún no hay leads en este periodo.">
          {(datos?.sesiones || []).map((s) => (
            <tr key={s.id} className="border-t align-top">
              <td className="py-2 px-3 text-xs text-slate-500 whitespace-nowrap">{fecha(s.enviado_en || s.inicio)}</td>
              <td className="py-2 px-3"><div className="font-medium text-slate-800">{s.cliente || "—"}</div><div className="text-xs text-slate-400">{s.telefono || "sin teléfono"}</div></td>
              <td className="py-2 px-3 text-xs">{s.linea || "—"}</td>
              <td className="py-2 px-3">
                <Chip estado={s.estado} />
                {s.opcion && <div className={`text-[11px] font-semibold mt-1 ${s.opcion === "1" ? "text-emerald-700" : "text-amber-700"}`}>Eligió {s.opcion === "1" ? "1 · Ventas" : "2 · Servicio al cliente"}</div>}
                {!s.opcion && s.recordatorios > 0 && <div className="text-[11px] text-slate-500 mt-1">Recordatorios: {s.recordatorios}</div>}
                {s.recomendacion && <div className={`text-[11px] font-semibold mt-1 ${s.recomendacion === "ATC/SOPORTE" ? "text-amber-700" : "text-green-700"}`}>{s.recomendacion === "ATC/SOPORTE" ? "Recomienda ATC/SOPORTE" : "Recomienda Contacto nuevo"}</div>}
                {(s.motivo || s.etapa_detalle) && <div className="text-[11px] text-slate-500 mt-0.5">{s.motivo || s.etapa_detalle}</div>}
              </td>
              <td className="py-2 px-3 text-xs text-slate-600 max-w-xs">{(s.textos || []).map((t, i) => <div key={i}>• {t.texto}</div>)}{!(s.textos || []).length && "—"}</td>
              <td className="py-2 px-3 text-xs">
                {s.bitrix_id ? <div className="font-semibold">#{s.bitrix_id}</div> : "—"}
                {ETAPA_ESTADO[s.etapa_estado] && <div title={s.etapa_detalle || ""}>{ETAPA_ESTADO[s.etapa_estado]} {s.etapa_objetivo}</div>}
              </td>
              <td className="py-2 px-3 text-right">
                <button onClick={() => setViendo(s)} className="text-amber-700 hover:underline text-xs flex items-center gap-1"><MessagesSquare className="w-4 h-4" /> Ver chat</button>
              </td>
            </tr>
          ))}
        </Tabla>
      )}
      {viendo && <VerChat sesion={viendo} onCerrar={() => setViendo(null)} />}
    </div>
  );
}

function ResultadosSeguimientos({ dias }) {
  const [escenario, setEscenario] = useState("");
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const cargar = useCallback(async () => {
    setError("");
    try { setDatos(await pedir(`${BASE}/seguimientos?dias=${dias}${escenario ? `&escenario=${escenario}` : ""}`)); }
    catch (e) { setError(e.message); }
  }, [dias, escenario]);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => { const t = setInterval(cargar, 30000); return () => clearInterval(t); }, [cargar]);
  const r = datos?.resumen || {};
  return (
    <div className="space-y-3">
      {error && <Mensaje tipo="error" texto={error} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi titulo="Mensaje enviado" valor={r.ENVIADO ?? "—"} color="text-violet-700" />
        <Kpi titulo="En cola / en espera" valor={(r.POR_ENVIAR || 0) + (r.ESPERA || 0)} color="text-slate-600" />
        <Kpi titulo="Omitidos" valor={r.OMITIDO ?? "—"} color="text-slate-600" />
        <Kpi titulo="Con error" valor={r.ERROR ?? "—"} color="text-red-600" />
      </div>
      <div className="flex items-center gap-2 text-sm">
        <select value={escenario} onChange={(e) => setEscenario(e.target.value)} className="border rounded-lg px-2 py-1">
          <option value="">Ambos casos</option>
          <option value="volver_a_llamar">Volver a llamar</option>
          <option value="gestion_diaria">Gestión diaria</option>
        </select>
        <button onClick={cargar} className="flex items-center gap-1 px-3 py-1 rounded-lg border bg-white hover:bg-slate-50"><RefreshCw className="w-4 h-4" /> Actualizar</button>
      </div>
      {!datos && !error ? <Cargando /> : (
        <Tabla cabeceras={["Fecha", "Caso", "Deal", "Asesor", "Sale desde", "Estado", "Motivo"]} vacio="Aún no hay seguimientos en este periodo.">
          {(datos?.filas || []).map((s) => (
            <tr key={s.id} className="border-t align-top">
              <td className="py-2 px-3 text-xs text-slate-500 whitespace-nowrap">{fecha(s.enviado_en || s.creado_en)}</td>
              <td className="py-2 px-3 text-xs font-semibold">{ESCENARIO_NOMBRE[s.escenario] || s.escenario}</td>
              <td className="py-2 px-3 text-xs"><div className="font-semibold">#{s.bitrix_id}</div><div className="text-slate-400">{s.empresa}</div></td>
              <td className="py-2 px-3 text-xs">{s.asesor || "—"}</td>
              <td className="py-2 px-3 text-xs">{s.desde === "bot" ? "Línea del bot" : "Línea del asesor"}{s.linea && <div className="text-slate-400">{s.linea}</div>}</td>
              <td className="py-2 px-3"><Chip estado={s.estado} /></td>
              <td className="py-2 px-3 text-xs text-slate-600 max-w-xs">{s.detalle || "—"}{s.mensaje && <div className="text-slate-400 mt-1 line-clamp-2" title={s.mensaje}>“{s.mensaje}”</div>}</td>
            </tr>
          ))}
        </Tabla>
      )}
    </div>
  );
}

function Tabla({ cabeceras, vacio, children }) {
  const filas = Array.isArray(children) ? children.flat().filter(Boolean) : children;
  return (
    <div className="bg-white rounded-xl border overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
          <tr>{cabeceras.map((c, i) => <th key={i} className="text-left py-2 px-3">{c}</th>)}</tr>
        </thead>
        <tbody>
          {(!filas || (Array.isArray(filas) && !filas.length)) && <tr><td colSpan={cabeceras.length} className="py-6 text-center text-slate-400">{vacio}</td></tr>}
          {filas}
        </tbody>
      </table>
    </div>
  );
}
function Chip({ estado }) {
  return <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${ESTADOS[estado]?.color || "bg-slate-100"}`}>{ESTADOS[estado]?.nombre || estado}</span>;
}

function VerChat({ sesion, onCerrar }) {
  const [msgs, setMsgs] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { pedir(`${BASE}/sesiones/${sesion.id}/mensajes`).then(setMsgs).catch((e) => setError(e.message)); }, [sesion.id]);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="bg-white rounded-xl w-full max-w-lg max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-3 border-b">
          <div className="font-semibold text-slate-800">{sesion.cliente || sesion.telefono} <span className="text-xs text-slate-400">· {sesion.linea}</span></div>
          <button onClick={onCerrar}><X className="w-5 h-5 text-slate-500" /></button>
        </div>
        <div className="p-3 overflow-y-auto space-y-2 bg-slate-50 flex-1">
          {error && <Mensaje tipo="error" texto={error} />}
          {!msgs && !error && <Cargando />}
          {msgs && !msgs.length && <div className="text-sm text-slate-400 text-center py-4">Aún no hay mensajes en este chat.</div>}
          {(msgs || []).map((m, i) => (
            <div key={i} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${m.direction === "out" ? (m.bot_atc ? "bg-amber-100" : "bg-green-100") : "bg-white border"}`}>
                {m.content || `[${m.type}]`}
                <div className="text-[10px] text-slate-400 mt-1">{m.direction === "out" ? (m.bot_atc ? "Bot ATC" : m.bot_vendedor ? "Bot vendedor" : "Asesor") : "Cliente"} · {fecha(m.timestamp)}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── 4. Avanzado (clasificación del piloto anterior) ─────────────────────────
function PestanaAvanzado({ cfg, cambiar, ...rest }) {
  const [etapas, setEtapas] = useState([]);
  const [verLineas, setVerLineas] = useState(false);
  useEffect(() => { pedir(`${BASE}/etapas`).then(setEtapas).catch(() => setEtapas([])); }, []);
  return (
    <div className="space-y-4">
      <div className="bg-slate-100 border rounded-xl p-3 text-sm text-slate-600">
        Opciones del piloto de clasificación (ventas o servicio al cliente). <b>No las necesitas</b> si usas "Solo el primer mensaje".
      </div>
      <Tarjeta titulo="Clasificación" descripcion="Qué hace el bot con lo que responde el cliente cuando no está en modo Solo el primer mensaje.">
        <Campo etiqueta="Modo">
          <select value={cfg.modo} onChange={(e) => cambiar("modo", e.target.value)} className={inputCls}>
            <option value="recomendar">Solo recomendar: no envía plantilla ni mueve etapas</option>
            <option value="aplicar">Aplicar: si es servicio al cliente envía la plantilla y mueve el deal</option>
          </select>
        </Campo>
        <div className="grid md:grid-cols-3 gap-4">
          <Campo etiqueta="Etapa ATC en Bitrix">
            <select value={cfg.etapa_atc || ""} onChange={(e) => cambiar("etapa_atc", e.target.value)} className={inputCls}>
              <option value="">No mover el deal</option>
              {cfg.etapa_atc && !etapas.some((e) => e.nombre === cfg.etapa_atc) && <option value={cfg.etapa_atc}>{cfg.etapa_atc}</option>}
              {etapas.map((e) => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
            </select>
          </Campo>
          <Campo etiqueta="Segundos que escucha"><Numero cfg={cfg} k="segundos" cambiar={cambiar} min={30} max={600} /></Campo>
          <Campo etiqueta="Chat nuevo tras (horas sin mensajes)"><Numero cfg={cfg} k="reinicio_horas" cambiar={cambiar} min={1} max={720} /></Campo>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cfg.saliente_plantilla !== "false"} onChange={(e) => cambiar("saliente_plantilla", e.target.checked ? "true" : "false")} />
          Enviar la plantilla de ATC cuando no sea intención de compra</label>
        <Campo etiqueta="Respuesta si es venta">
          <textarea rows={2} value={cfg.confirmacion_ventas || ""} onChange={(e) => cambiar("confirmacion_ventas", e.target.value)} className="w-full border rounded-lg p-2 text-sm font-mono" />
        </Campo>
        <Campo etiqueta="Plantilla de servicio al cliente (canales de ATC)">
          <textarea rows={10} value={cfg.plantilla || ""} onChange={(e) => cambiar("plantilla", e.target.value)} className="w-full border rounded-lg p-2 text-sm font-mono" />
        </Campo>
      </Tarjeta>
      <Tarjeta titulo="Chats que inicia el cliente" descripcion="Escucha en líneas de WABOT los chats nuevos que abre el cliente.">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cfg.escucha_todas === "true"} onChange={(e) => cambiar("escucha_todas", e.target.checked ? "true" : "false")} />
          Escuchar <b>todas</b> las líneas de WABOT (si no, solo las encendidas abajo)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cfg.enviar_pregunta !== "false"} onChange={(e) => cambiar("enviar_pregunta", e.target.checked ? "true" : "false")} />
          Hacer la pregunta "ventas o servicio al cliente"</label>
        <Campo etiqueta="Pregunta">
          <textarea rows={5} value={cfg.pregunta || ""} onChange={(e) => cambiar("pregunta", e.target.value)} className="w-full border rounded-lg p-2 text-sm font-mono" />
        </Campo>
        <button type="button" onClick={() => setVerLineas((v) => !v)} className="flex items-center gap-1 text-sm font-semibold text-amber-700">
          <ChevronDown className={`w-4 h-4 transition ${verLineas ? "rotate-180" : ""}`} /> Líneas de escucha
        </button>
        {verLineas && <LineasEscucha />}
      </Tarjeta>
      <BarraGuardar {...rest} />
    </div>
  );
}

function LineasEscucha() {
  const [lineas, setLineas] = useState(null);
  const [error, setError] = useState("");
  const [cambiando, setCambiando] = useState(null);
  const cargar = useCallback(async () => {
    setError("");
    try { setLineas(await pedir(`${BASE}/lineas`)); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  const guardar = async (l, cambios) => {
    setCambiando(l.id); setError("");
    try {
      await pedir(`${BASE}/lineas/${l.id}`, { method: "PUT", body: JSON.stringify({ activo: l.bot_activo, horario_inicio: l.horario_inicio || "", horario_fin: l.horario_fin || "", ...cambios }) });
      await cargar();
    } catch (e) { setError(e.message); }
    setCambiando(null);
  };
  const alternar = (l) => {
    if (!l.bot_activo && !window.confirm(`¿Escuchar los chats nuevos de "${l.name}"?`)) return;
    guardar(l, { activo: !l.bot_activo });
  };
  if (!lineas) return error ? <Mensaje tipo="error" texto={error} /> : <Cargando />;
  return (
    <div className="space-y-2">
      {error && <Mensaje tipo="error" texto={error} />}
      <Tabla cabeceras={["Línea", "WhatsApp", "Horario (vacío = todo el día)", "Escucha"]} vacio="No hay líneas.">
        {lineas.filter((l) => l.status !== "deleted").map((l) => (
          <tr key={l.id} className="border-t">
            <td className="py-2 px-3"><div className="flex items-center gap-2 font-medium text-slate-800"><Smartphone className="w-4 h-4 text-green-600 shrink-0" /> {l.name}</div><div className="text-xs text-slate-400">{l.phone_number || "sin número"}</div></td>
            <td className="py-2 px-3"><span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${l.status === "connected" ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"}`}>{l.status === "connected" ? "Conectada" : (l.status || "desconectada")}</span></td>
            <td className="py-2 px-3"><Horario linea={l} deshabilitado={cambiando === l.id} onGuardar={(ini, fin) => guardar(l, { horario_inicio: ini, horario_fin: fin })} /></td>
            <td className="py-2 px-3 text-right"><Interruptor on={!!l.bot_activo} onClick={() => cambiando !== l.id && alternar(l)} titulo={l.bot_activo ? "Desactivar" : "Activar"} /></td>
          </tr>
        ))}
      </Tabla>
    </div>
  );
}

function Horario({ linea, deshabilitado, onGuardar }) {
  const [ini, setIni] = useState(linea.horario_inicio || "");
  const [fin, setFin] = useState(linea.horario_fin || "");
  const cambiado = ini !== (linea.horario_inicio || "") || fin !== (linea.horario_fin || "");
  return (
    <div className="flex items-center gap-1 text-xs">
      <input type="time" value={ini} onChange={(e) => setIni(e.target.value)} className="border rounded px-1 py-0.5" />
      <span className="text-slate-400">a</span>
      <input type="time" value={fin} onChange={(e) => setFin(e.target.value)} className="border rounded px-1 py-0.5" />
      {cambiado && <button disabled={deshabilitado} onClick={() => onGuardar(ini, fin)} className="ml-1 px-2 py-0.5 rounded bg-amber-600 text-white font-semibold disabled:opacity-50">Guardar</button>}
    </div>
  );
}

function Kpi({ titulo, valor, color = "text-slate-800" }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
      <div className="text-xs text-slate-500">{titulo}</div>
      <div className={`text-2xl font-extrabold ${color}`}>{valor}</div>
    </div>
  );
}
function Cargando() {
  return <div className="flex items-center gap-2 text-slate-500 text-sm p-6"><Loader2 className="w-4 h-4 animate-spin" /> Cargando…</div>;
}
function Mensaje({ tipo, texto }) {
  return <div className={`text-sm rounded-lg px-3 py-2 ${tipo === "error" ? "bg-red-50 text-red-700 border border-red-200" : "bg-green-50 text-green-700 border border-green-200"}`}>{texto}</div>;
}
