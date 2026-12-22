// ─────────────────────────────────────────────────────────────────────────────
// NÚMEROS BLOQUEADOS (2026-12-18)
// Líneas de WaBot que WhatsApp bloqueó (código 403), por asesor y por hora.
// Datos: GET /api/wa/bloqueos y /api/wa/bloqueos/asesor/:id
// 2026-12-21: también los BLOQUEOS TEMPORALES (código 402: WhatsApp restringe
// la cuenta por unas horas), con su duración, en el historial de cada asesor.
// Alcance (lo resuelve el backend): ADMINISTRADOR todo · mandos WaBot su
// empresa · asesores solo lo suyo.
// ─────────────────────────────────────────────────────────────────────────────
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { PhoneOff, Clock, Search, ChevronDown, X, Hourglass } from "lucide-react";
import { fetchConSesion } from "../utils/sesion";

const ZONA = "America/Guayaquil";
const API = `${import.meta.env.VITE_API_URL}/api/wa/bloqueos`;

const hoyEcuador = () => new Date().toLocaleDateString("en-CA", { timeZone: ZONA });
const inicioMesEcuador = () => `${hoyEcuador().slice(0, 8)}01`;

const titulo = (s = "") =>
  s.toLowerCase().split(" ").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

// 593991112222 → +593 99 111 2222 (cualquier otro formato se muestra tal cual)
const formatoNumero = (n) => {
  const d = String(n || "");
  if (!d) return "—";
  if (d.length === 12 && d.startsWith("593")) return `+593 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return d;
};

const formatoFecha = (iso) =>
  iso
    ? new Date(iso).toLocaleString("es-EC", {
        timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
      })
    : "—";

// Duración de un bloqueo temporal: 86400 s → "24 h", 5400 s → "1 h 30 min"
const formatoDuracion = (seg) => {
  if (seg == null) return "No informada";
  const min = Math.round(seg / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h >= 48 && m === 0 && h % 24 === 0) return `${h / 24} días`;
  return m ? `${h} h ${m} min` : `${h} h`;
};

const franja = (h) => `${String(h).padStart(2, "0")}:00 – ${String((h + 1) % 24).padStart(2, "0")}:00`;

// Estilos comunes (mismo criterio que Indicadores: títulos negros, campos blancos)
const labelCls = "text-[9px] font-black text-slate-900 uppercase tracking-widest";
const inputCls =
  "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[11px] font-bold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-400 transition-colors";

// Quita tildes y pasa a minúsculas para buscar "hilary" o "perez" sin importar la escritura
const sinTildes = (s = "") => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// ── Selector de asesor con buscador en el mismo campo (2026-12-18) ──
// Un solo asesor a la vez. Teclado: ↑ ↓ para moverse, Enter elige, Esc cierra.
function SelectorAsesor({ valor, opciones, onCambiar }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [activo, setActivo] = useState(0);
  const cajaRef = useRef(null);
  const listaRef = useRef(null);

  const elegido = opciones.find((a) => String(a.id) === String(valor));
  const filtradas = useMemo(() => {
    const q = sinTildes(texto.trim());
    return q ? opciones.filter((a) => sinTildes(a.nombre).includes(q)) : opciones;
  }, [opciones, texto]);

  // Cerrar al hacer clic fuera del campo
  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (e) => { if (!cajaRef.current?.contains(e.target)) { setAbierto(false); setTexto(""); } };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto]);

  // Mantener visible la opción activa al moverse con el teclado
  useEffect(() => {
    listaRef.current?.children[activo]?.scrollIntoView?.({ block: "nearest" });
  }, [activo]);

  const elegir = (id) => { onCambiar(id); setAbierto(false); setTexto(""); };

  // Índice 0 = "Todos los asesores"; luego las coincidencias
  const total = filtradas.length + 1;
  const alTeclear = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAbierto(true); setActivo((i) => Math.min(i + 1, total - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && abierto) {
      e.preventDefault(); // no enviar el formulario mientras se elige
      elegir(activo === 0 ? "" : String(filtradas[activo - 1]?.id ?? ""));
    } else if (e.key === "Escape") { setAbierto(false); setTexto(""); }
  };

  return (
    <div ref={cajaRef} className="relative">
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input
        type="text"
        role="combobox"
        aria-expanded={abierto}
        aria-autocomplete="list"
        className={`${inputCls} w-full pl-8 pr-8`}
        placeholder={elegido ? titulo(elegido.nombre) : "Todos los asesores"}
        value={abierto ? texto : (elegido ? titulo(elegido.nombre) : "")}
        onFocus={() => { setAbierto(true); setTexto(""); setActivo(0); }}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setActivo(e.target.value ? 1 : 0); }}
        onKeyDown={alTeclear}
      />
      {elegido && !abierto ? (
        <button type="button" aria-label="Quitar asesor" onClick={() => elegir("")}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500">
          <X size={14} />
        </button>
      ) : (
        <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      )}

      {abierto && (
        <ul ref={listaRef} role="listbox"
          className="absolute z-30 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg py-1">
          {[{ id: "", nombre: "Todos los asesores" }, ...filtradas].map((a, i) => (
            <li key={a.id || "todos"} role="option" aria-selected={String(a.id) === String(valor)}
              onMouseDown={(e) => { e.preventDefault(); elegir(String(a.id)); }}
              onMouseEnter={() => setActivo(i)}
              className={`px-3 py-2 text-[11px] font-bold cursor-pointer ${i === activo ? "bg-blue-50 text-[#13295a]" : "text-slate-700"} ${String(a.id) === String(valor) ? "font-black" : ""}`}>
              {i === 0 ? a.nombre : titulo(a.nombre)}
            </li>
          ))}
          {filtradas.length === 0 && (
            <li className="px-3 py-2 text-[11px] font-bold text-slate-400">Sin coincidencias</li>
          )}
        </ul>
      )}
    </div>
  );
}

export default function NumerosBloqueados() {
  const [filtros, setFiltros] = useState({ desde: inicioMesEcuador(), hasta: hoyEcuador(), numero: "", empresa: "", asesorId: "" });
  const [aplicados, setAplicados] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(null);         // asesor_id desplegado
  const [detalles, setDetalles] = useState({});         // asesor_id → { loading, filas, error }

  const set = (campo, valor) => setFiltros((p) => ({ ...p, [campo]: valor }));

  const parametros = (f) => {
    const p = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
    if (f.numero.trim()) p.set("numero", f.numero.trim());
    if (f.empresa) p.set("empresa", f.empresa);
    if (f.asesorId) p.set("asesor_id", f.asesorId);
    return p;
  };

  const cargar = async (f = filtros) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetchConSesion(`${API}?${parametros(f)}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Error al cargar");
      setData(json.data);
      setAplicados(f);
      setAbierto(null);
      setDetalles({}); // los detalles dependen de los filtros aplicados
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Botón "Ver": despliega los números del asesor (se piden una sola vez por filtro)
  const alternarDetalle = async (asesorId) => {
    const id = asesorId ?? 0;
    if (abierto === id) { setAbierto(null); return; }
    setAbierto(id);
    if (detalles[id]?.filas) return;
    setDetalles((p) => ({ ...p, [id]: { loading: true } }));
    try {
      const res = await fetchConSesion(`${API}/asesor/${id}?${parametros(aplicados || filtros)}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Error al cargar");
      setDetalles((p) => ({ ...p, [id]: { filas: json.data, temporales: json.temporales || [] } }));
    } catch (e) {
      setDetalles((p) => ({ ...p, [id]: { error: e.message } }));
    }
  };

  const totales = data?.totales || { bloqueos: 0, numeros: 0, asesores: 0, temporales: 0, temporales_numeros: 0, temporales_activos: 0 };
  const horas = data?.horas || Array(24).fill(0);
  const esPropio = data?.alcance === "propio";
  // Si hay empresa elegida en el filtro (aún sin aplicar), el selector muestra solo sus asesores
  const asesoresFiltro = (data?.asesores || []).filter((a) => !filtros.empresa || a.empresa === filtros.empresa);

  // Franjas con más bloqueos (top 3, solo las que tienen al menos uno)
  const topHoras = useMemo(
    () => horas.map((n, h) => ({ h, n })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.h - b.h).slice(0, 3),
    [horas]
  );
  const maxHora = Math.max(1, ...horas);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-5 animate-in fade-in duration-500">

      {/* ── ENCABEZADO ── */}
      <div className="flex items-center gap-3 mb-6">
        <span className="w-10 h-10 rounded-xl bg-[#6F8BC4] border border-[#5F7BB5] text-white flex items-center justify-center shadow-sm">
          <PhoneOff size={20} />
        </span>
        <div>
          <h1 className="text-2xl font-black text-slate-800 uppercase tracking-tight leading-none">Números bloqueados</h1>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Líneas de WaBot bloqueadas por WhatsApp</p>
        </div>
      </div>

      {/* ── FILTROS ── */}
      <form
        onSubmit={(e) => { e.preventDefault(); cargar(); }}
        className="bg-white border border-slate-200 rounded-2xl p-5 mb-6 shadow-sm"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4 items-end">
          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className={labelCls}>Fecha desde – hasta</label>
            <div className="flex bg-white border border-slate-300 rounded-xl p-1.5 focus-within:border-blue-400 transition-colors">
              <input type="date" className="bg-transparent text-slate-900 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.desde} max={filtros.hasta} onChange={(e) => set("desde", e.target.value)} />
              <span className="text-slate-300 px-1 self-center font-black">–</span>
              <input type="date" className="bg-transparent text-slate-900 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.hasta} min={filtros.desde} onChange={(e) => set("hasta", e.target.value)} />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label className={labelCls}>Buscar número</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input type="text" inputMode="numeric" placeholder="Ej. 0991112222" className={`${inputCls} w-full pl-8`}
                value={filtros.numero} onChange={(e) => set("numero", e.target.value)} />
            </div>
          </div>

          {(data?.empresas || []).length > 1 && (
            <div className="flex flex-col gap-2">
              <label className={labelCls}>Empresa</label>
              {/* Al cambiar de empresa se limpia el asesor: la lista de asesores cambia */}
              <select className={inputCls} value={filtros.empresa}
                onChange={(e) => setFiltros((p) => ({ ...p, empresa: e.target.value, asesorId: "" }))}>
                <option value="">Todas</option>
                {data.empresas.map((emp) => <option key={emp} value={emp}>{emp}</option>)}
              </select>
            </div>
          )}

          {!esPropio && (
            <div className="lg:col-span-2 flex flex-col gap-2">
              <label className={labelCls}>Asesor</label>
              <SelectorAsesor valor={filtros.asesorId} opciones={asesoresFiltro} onCambiar={(id) => set("asesorId", id)} />
            </div>
          )}

          <button type="submit"
            className="bg-[#13295a] hover:bg-[#1c3a7a] text-white h-[42px] rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm transition-all active:scale-95">
            {loading ? "Cargando..." : "Aplicar"}
          </button>
        </div>
        {error && <p className="mt-3 text-[11px] font-bold text-red-600">{error}</p>}
      </form>

      {/* ── TARJETAS ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Números bloqueados</span>
            <PhoneOff size={16} className="text-red-500" />
          </div>
          <div className="text-4xl font-black text-slate-900 mt-3 tabular-nums">{totales.numeros}</div>
          <div className="text-[10px] font-bold text-slate-400 mt-1">
            {totales.bloqueos} {totales.bloqueos === 1 ? "bloqueo" : "bloqueos"} · {totales.asesores} {totales.asesores === 1 ? "asesor" : "asesores"}
          </div>
        </div>

        {/* Bloqueos temporales (402) — 2026-12-21 */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Bloqueos temporales</span>
            <Hourglass size={16} className="text-amber-500" />
          </div>
          <div className="text-4xl font-black text-slate-900 mt-3 tabular-nums">{totales.temporales_numeros || 0}</div>
          <div className="text-[10px] font-bold text-slate-400 mt-1">
            {totales.temporales || 0} {totales.temporales === 1 ? "bloqueo" : "bloqueos"} ·{" "}
            <span className={totales.temporales_activos ? "text-amber-600 font-black" : ""}>
              {totales.temporales_activos || 0} {totales.temporales_activos === 1 ? "activo" : "activos"} ahora
            </span>
          </div>
        </div>

        <div className="sm:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Horas de mayor bloqueo</span>
            <Clock size={16} className="text-amber-500" />
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            {topHoras.length === 0 && <span className="text-lg font-black text-slate-300">Sin bloqueos en el período</span>}
            {topHoras.map(({ h, n }, i) => (
              <span key={h}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black tabular-nums ${i === 0 ? "bg-red-50 text-red-700 border border-red-200" : "bg-slate-100 text-slate-700 border border-slate-200"}`}>
                {franja(h)} · {n} {n === 1 ? "bloqueo" : "bloqueos"}
              </span>
            ))}
          </div>
          {/* Mini gráfica de las 24 horas */}
          <div className="flex items-end gap-[3px] h-16 mt-4" role="img" aria-label="Bloqueos por hora del día">
            {horas.map((n, h) => (
              <div key={h} className="flex-1 flex flex-col items-center justify-end h-full" title={`${franja(h)}: ${n}`}>
                <div
                  className={`w-full rounded-t ${n === 0 ? "bg-slate-100" : topHoras[0]?.h === h ? "bg-red-500" : "bg-[#6F8BC4]"}`}
                  style={{ height: `${n === 0 ? 6 : Math.max(12, (n / maxHora) * 100)}%` }}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-between text-[8px] font-bold text-slate-400 mt-1 tabular-nums">
            <span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>23h</span>
          </div>
        </div>
      </div>

      {/* ── TABLA POR ASESOR ── */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-[11px] font-black text-slate-700 uppercase tracking-widest">Bloqueos por asesor</h2>
          {aplicados && (
            <span className="text-[10px] font-bold text-slate-400">
              {aplicados.desde} a {aplicados.hasta}{aplicados.numero ? ` · número: ${aplicados.numero}` : ""}
              {aplicados.asesorId ? ` · asesor: ${titulo((data?.asesores || []).find((a) => String(a.id) === String(aplicados.asesorId))?.nombre || "")}` : ""}
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-[12px] border-collapse">
            <thead className="bg-slate-100">
              <tr className="text-[10px] font-black text-slate-600 uppercase tracking-wider">
                <th className="px-4 py-2.5 text-left">Asesor</th>
                {!esPropio && <th className="px-4 py-2.5 text-left">Empresa</th>}
                <th className="px-4 py-2.5 text-left">Último número bloqueado</th>
                <th className="px-4 py-2.5 text-center">Total números bloqueados</th>
                <th className="px-4 py-2.5 text-center">Bloqueos temporales</th>
                <th className="px-4 py-2.5 text-center w-28"> </th>
              </tr>
            </thead>
            <tbody>
              {!(data?.filas || []).length && (
                <tr><td colSpan={esPropio ? 5 : 6} className="text-center py-10 text-slate-400 font-bold">
                  {loading ? "Cargando..." : "No hay números bloqueados en el período seleccionado"}
                </td></tr>
              )}
              {(data?.filas || []).map((f) => {
                const id = f.asesor_id ?? 0;
                const open = abierto === id;
                const det = detalles[id];
                return (
                  <Fragment key={id}>
                    <tr className={`border-t border-slate-100 ${open ? "bg-blue-50/40" : "hover:bg-slate-50"}`}>
                      <td className="px-4 py-3 font-bold text-slate-900 whitespace-nowrap">{titulo(f.asesor)}</td>
                      {!esPropio && <td className="px-4 py-3 text-[10px] font-black text-slate-500">{f.empresa || "—"}</td>}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-black text-slate-900 tabular-nums">{formatoNumero(f.ultimo_numero)}</div>
                        <div className="text-[10px] font-bold text-slate-400">{f.ultimo_en ? formatoFecha(f.ultimo_en) : "Sin bloqueos definitivos"}</div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-block min-w-[36px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 font-black tabular-nums">
                          {f.numeros}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={`inline-block min-w-[36px] px-2 py-0.5 rounded-full border font-black tabular-nums ${
                          f.temporales ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-slate-50 text-slate-400 border-slate-200"}`}>
                          {f.temporales || 0}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button type="button" onClick={() => alternarDetalle(f.asesor_id)} aria-expanded={open}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[10px] font-black uppercase tracking-wider text-[#13295a] hover:bg-slate-50 transition-colors">
                          {open ? "Ocultar" : "Ver"}
                          <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
                        </button>
                      </td>
                    </tr>

                    {open && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={esPropio ? 5 : 6} className="px-4 pb-4 pt-1">
                          {det?.loading && <p className="py-4 text-center text-[11px] font-bold text-slate-400">Cargando números...</p>}
                          {det?.error && <p className="py-4 text-center text-[11px] font-bold text-red-600">{det.error}</p>}
                          {det?.filas && det.filas.length === 0 && (
                            <p className="py-3 text-center text-[11px] font-bold text-slate-400">Sin números bloqueados definitivamente en este período.</p>
                          )}
                          {det?.filas && det.filas.length > 0 && (
                            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
                              <table className="min-w-full text-[11px]">
                                <thead className="bg-slate-100 sticky top-0">
                                  <tr className="text-[9px] font-black text-slate-600 uppercase tracking-wider">
                                    <th className="px-3 py-2 text-left">#</th>
                                    <th className="px-3 py-2 text-left">Número bloqueado</th>
                                    <th className="px-3 py-2 text-left">Línea</th>
                                    <th className="px-3 py-2 text-left">Fecha de bloqueo</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {det.filas.map((d, i) => (
                                    <tr key={d.id} className="border-t border-slate-100">
                                      <td className="px-3 py-2 text-slate-400 font-bold tabular-nums">{i + 1}</td>
                                      <td className="px-3 py-2 font-black text-slate-900 tabular-nums">{formatoNumero(d.numero)}</td>
                                      <td className="px-3 py-2 font-bold text-slate-600">{d.linea || "—"}</td>
                                      <td className="px-3 py-2 font-bold text-slate-700 whitespace-nowrap">
                                        {formatoFecha(d.bloqueado_en)}
                                        {d.origen === "historico" && (
                                          <span title="Recuperado del historial de IPs retiradas: la fecha es aproximada"
                                            className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[8px] font-black uppercase">
                                            Histórico
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {/* Bloqueos temporales (402): WhatsApp restringe la cuenta por unas horas */}
                          {det?.temporales && (
                            <div className="mt-4">
                              <h3 className="flex items-center gap-2 text-[10px] font-black text-slate-800 uppercase tracking-widest mb-2">
                                <Hourglass size={13} className="text-amber-600" /> Bloqueos temporales
                                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[9px] tabular-nums">{det.temporales.length}</span>
                              </h3>
                              {det.temporales.length === 0 ? (
                                <p className="py-3 text-center text-[11px] font-bold text-slate-400">Sin bloqueos temporales en este período.</p>
                              ) : (
                                <div className="bg-white border border-amber-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
                                  <table className="min-w-full text-[11px]">
                                    <thead className="bg-amber-50 sticky top-0">
                                      <tr className="text-[9px] font-black text-amber-800 uppercase tracking-wider">
                                        <th className="px-3 py-2 text-left">#</th>
                                        <th className="px-3 py-2 text-left">Número</th>
                                        <th className="px-3 py-2 text-left">Línea</th>
                                        <th className="px-3 py-2 text-left">Inicio del bloqueo</th>
                                        <th className="px-3 py-2 text-left">Duración</th>
                                        <th className="px-3 py-2 text-left">Estado</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {det.temporales.map((t, i) => (
                                        <tr key={t.id} className="border-t border-amber-100">
                                          <td className="px-3 py-2 text-slate-400 font-bold tabular-nums">{i + 1}</td>
                                          <td className="px-3 py-2 font-black text-slate-900 tabular-nums">{formatoNumero(t.numero)}</td>
                                          <td className="px-3 py-2 font-bold text-slate-600">{t.linea || "—"}</td>
                                          <td className="px-3 py-2 font-bold text-slate-700 whitespace-nowrap">{formatoFecha(t.bloqueado_en)}</td>
                                          <td className="px-3 py-2 font-black text-slate-900 whitespace-nowrap tabular-nums"
                                            title={t.hasta ? `Hasta ${formatoFecha(t.hasta)}` : "WhatsApp no informó la hora de fin"}>
                                            {formatoDuracion(t.duracion_seg)}
                                          </td>
                                          <td className="px-3 py-2 whitespace-nowrap">
                                            {t.activo ? (
                                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-black uppercase">
                                                Activo hasta {formatoFecha(t.hasta)}
                                              </span>
                                            ) : t.hasta ? (
                                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-black uppercase">Vencido</span>
                                            ) : (
                                              <span className="px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 border border-slate-200 text-[9px] font-black uppercase">Sin hora de fin</span>
                                            )}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
