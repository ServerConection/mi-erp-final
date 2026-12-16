import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { StripCard } from "../components/kpi";
import { fetchConSesion } from "../utils/sesion";

const hoyEcuador = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });
const horaActualEcuador = () =>
  Number(new Date().toLocaleString("en-US", { timeZone: "America/Guayaquil", hour: "2-digit", hour12: false })) % 24;
const REFRESCO_EN_VIVO_MS = 60000; // la tabla del día se actualiza sola cada minuto

const HORAS = Array.from({ length: 24 }, (_, h) => ({
  h,
  label: `${String(h).padStart(2, "0")}:00 - ${String(h + 1).padStart(2, "0")}:00`,
}));

const titulo = (s = "") =>
  s.toLowerCase().split(" ").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

// Intensidad del fondo según cantidad de mensajes (mapa de calor suave)
const fondoCelda = (n, max) => {
  if (!n) return "transparent";
  const t = Math.max(0.12, n / (max || 1));
  return `rgba(14, 165, 233, ${(t * 0.55).toFixed(2)})`;
};

export default function WaMiTablero() {
  // Al abrir, el período es SIEMPRE el día de hoy
  const [filtros, setFiltros] = useState({ desde: hoyEcuador(), hasta: hoyEcuador(), empresa: "", asesorId: "", buscar: "" });
  const [aplicados, setAplicados] = useState(null); // filtros con los que se cargó la tabla
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actualizado, setActualizado] = useState(null);

  // silencioso = refresco automático (sin mostrar "CARGANDO...")
  const cargar = async (f = filtros, silencioso = false) => {
    if (!silencioso) setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
      if (f.empresa) params.set("empresa", f.empresa);
      if (f.asesorId) params.set("asesor_id", f.asesorId);
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/wa/tablero?${params}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Error al cargar");
      setData(json.data);
      setAplicados(f);
      setActualizado(new Date().toLocaleTimeString("es-EC", { timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit" }));
    } catch (e) {
      if (!silencioso) setError(e.message);
    } finally {
      if (!silencioso) setLoading(false);
    }
  };

  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // "En vivo": el período aplicado es solo el día de hoy
  const enVivo = !!aplicados && aplicados.desde === hoyEcuador() && aplicados.hasta === hoyEcuador();

  useEffect(() => {
    if (!enVivo) return undefined;
    const id = setInterval(() => cargar(aplicados, true), REFRESCO_EN_VIVO_MS);
    return () => clearInterval(id);
  }, [enVivo, aplicados]); // eslint-disable-line react-hooks/exhaustive-deps

  // Columnas de hora visibles:
  //  - Hoy: desde la primera hora con uso hasta la hora actual (van apareciendo
  //    conforme se registran los usos). La hora actual va siempre primera,
  //    junto al nombre del asesor, para control en tiempo real; después siguen
  //    las demás en orden desde la primera conexión del día.
  //  - Cualquier otro período (ej. un mes): las 24 horas completas, 00 → 23.
  const horasVisibles = useMemo(() => {
    if (!enVivo) return HORAS;
    const ahora = horaActualEcuador();
    const conUso = (data?.totales_hora || []).findIndex((c) => c.mensajes > 0);
    const inicio = conUso >= 0 && conUso <= ahora ? conUso : ahora;
    return [HORAS[ahora], ...HORAS.slice(inicio, ahora)];
  }, [enVivo, data]);

  // Hora en curso (solo en vivo) para resaltar su columna
  const horaEnCurso = enVivo ? horaActualEcuador() : null;
  const esEnCurso = (h) => h === horaEnCurso;

  const filas = useMemo(() => {
    const q = filtros.buscar.trim().toUpperCase();
    return (data?.filas || []).filter((f) => !q || f.asesor.toUpperCase().includes(q));
  }, [data, filtros.buscar]);

  const maxCelda = useMemo(
    () => Math.max(1, ...filas.flatMap((f) => f.horas.map((c) => c.mensajes))),
    [filas]
  );

  const horaPico = useMemo(() => {
    const t = data?.totales_hora || [];
    let mejor = -1;
    t.forEach((c, i) => { if (c.mensajes > (t[mejor]?.mensajes || 0)) mejor = i; });
    return mejor >= 0 ? HORAS[mejor].label : "—";
  }, [data]);

  // Pantalla completa (mismo patrón que Vista Asesor)
  const contentRef = useRef(null);
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) contentRef.current?.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  };

  const exportarExcel = () => {
    if (!filas.length) return;
    const hoja = filas.map((f) => {
      const fila = { ASESOR: titulo(f.asesor), EMPRESA: f.empresa };
      horasVisibles.forEach(({ h, label }) => { fila[label] = `${f.horas[h].mensajes}/${f.horas[h].numeros}`; });
      fila.TOTAL = `${f.total.mensajes}/${f.total.numeros}`;
      return fila;
    });
    const ws = XLSX.utils.json_to_sheet(hoja);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "WaBot por hora");
    XLSX.writeFile(wb, `Tablero_WaBot_${filtros.desde}_${filtros.hasta}.xlsx`);
  };

  const set = (campo, valor) => setFiltros((p) => ({ ...p, [campo]: valor }));

  const inputCls =
    "bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none focus:border-sky-400 focus:bg-white transition-colors uppercase";
  const labelCls = "text-[9px] font-black text-slate-400 uppercase tracking-widest";
  const totales = data?.totales || { mensajes: 0, numeros: 0, asesores_activos: 0 };
  const esPropio = data?.alcance === "propio";

  return (
    <div ref={contentRef} className="min-h-screen bg-slate-50 text-slate-900 p-5 animate-in fade-in duration-500">

      {/* ── HEADER ── */}
      <div className="flex justify-between items-center mb-6 flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <span className="bg-sky-500 text-white px-2 py-1 rounded text-[11px] font-black uppercase tracking-wider">WABOT</span>
          <h1 className="text-2xl font-black text-slate-800 uppercase tracking-tight">Mi Tablero de WaBot</h1>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={exportarExcel}
            className="bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 px-5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all">
            ⬇ Exportar Excel
          </button>
          <button onClick={toggleFullscreen}
            className="bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all">
            ⤡ Pantalla completa
          </button>
        </div>
      </div>

      {/* ── FILTROS ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 mb-6 shadow-sm">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 items-end">
          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className={labelCls}>Período</label>
            <div className="flex bg-slate-50 border border-slate-200 rounded-xl p-1.5 focus-within:border-sky-400 transition-colors">
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.desde} onChange={(e) => set("desde", e.target.value)} />
              <span className="text-slate-300 px-1 self-center font-black">–</span>
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.hasta} onChange={(e) => set("hasta", e.target.value)} />
            </div>
          </div>

          {(data?.empresas || []).length > 1 && (
            <div className="flex flex-col gap-2">
              <label className={labelCls}>Empresa</label>
              {/* Al cambiar de empresa se limpia el asesor: la lista de asesores cambia */}
              <select className={inputCls} value={filtros.empresa}
                onChange={(e) => setFiltros((p) => ({ ...p, empresa: e.target.value, asesorId: "" }))}>
                <option value="">Todas las empresas</option>
                {data.empresas.map((emp) => <option key={emp} value={emp}>{emp}</option>)}
              </select>
            </div>
          )}

          {!esPropio && (
            <div className="flex flex-col gap-2">
              <label className={labelCls}>Asesor</label>
              <select className={inputCls} value={filtros.asesorId} onChange={(e) => set("asesorId", e.target.value)}>
                <option value="">Todos los asesores</option>
                {(data?.asesores || []).map((a) => (
                  <option key={a.id} value={a.id}>{titulo(a.nombre)}</option>
                ))}
              </select>
            </div>
          )}

          {!esPropio && (
            <div className="flex flex-col gap-2">
              <label className={labelCls}>Buscar</label>
              <input type="text" placeholder="Nombre del asesor..." className={inputCls}
                value={filtros.buscar} onChange={(e) => set("buscar", e.target.value)} />
            </div>
          )}

          <button onClick={() => cargar()}
            className="bg-sky-500 hover:bg-sky-400 text-white h-[42px] rounded-xl text-[10px] font-black uppercase tracking-wider shadow-md shadow-sky-200 transition-all active:scale-95">
            {loading ? "CARGANDO..." : "APLICAR"}
          </button>
        </div>
        {error && <p className="mt-3 text-[11px] font-bold text-red-600">{error}</p>}
      </div>

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StripCard index={0} label="Mensajes enviados" value={totales.mensajes} color="#0ea5e9" />
        <StripCard index={1} label="Números contactados" value={totales.numeros} color="#8b5cf6" />
        <StripCard index={2} label="Asesores activos" value={totales.asesores_activos} color="#10b981" />
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Hora pico</div>
          <div className="text-xl font-black text-amber-500 mt-2">{horaPico}</div>
        </div>
      </div>

      {/* ── TABLA POR HORAS ── */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-[11px] font-black text-slate-700 uppercase tracking-widest">Uso del chat por hora</h2>
            {enVivo && (
              <span className="flex items-center gap-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                En vivo · actualizado {actualizado}
              </span>
            )}
          </div>
          <span className="text-[10px] font-bold text-slate-400">Formato: mensajes / números · solo mensajes escritos desde Inbox de WaBot</span>
        </div>
        <div className="overflow-auto max-h-[65vh]">
          <table className="min-w-full text-[10px] border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100">
              <tr>
                <th className="sticky left-0 z-30 bg-slate-100 px-3 py-2 text-left font-black text-slate-500 uppercase tracking-wider min-w-[200px]">Asesor</th>
                {horasVisibles.map(({ h, label }) => (
                  <th key={h} className={`px-2 py-2 font-black whitespace-nowrap text-center ${esEnCurso(h) ? "bg-emerald-100 text-emerald-800 border-x-2 border-emerald-400" : "text-slate-500"}`}>
                    {esEnCurso(h) && <div className="text-[8px] tracking-widest"></div>}
                    {label}
                  </th>
                ))}
                <th className="sticky right-0 z-30 bg-slate-200 px-3 py-2 font-black text-slate-700 uppercase text-center">Total</th>
              </tr>
            </thead>
            <tbody>
              {!filas.length && (
                <tr><td colSpan={horasVisibles.length + 2} className="text-center py-10 text-slate-400 font-bold">
                  {loading ? "Cargando..." : "Sin mensajes en el período seleccionado"}
                </td></tr>
              )}
              {filas.map((f) => (
                <tr key={f.asesor_id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2 font-bold text-slate-800 whitespace-nowrap">
                    {titulo(f.asesor)}
                    {f.empresa && <span className="ml-2 text-[8px] font-black text-slate-400">{f.empresa}</span>}
                  </td>
                  {horasVisibles.map(({ h }) => f.horas[h]).map((c, i) => (
                    <td key={horasVisibles[i].h}
                      className={`px-2 py-2 text-center font-bold whitespace-nowrap ${esEnCurso(horasVisibles[i].h) ? "border-x-2 border-emerald-400" : ""}`}
                      style={{ background: fondoCelda(c.mensajes, maxCelda), color: c.mensajes ? "#0f172a" : "#cbd5e1" }}>
                      {c.mensajes ? `${c.mensajes}/${c.numeros}` : "–"}
                    </td>
                  ))}
                  <td className="sticky right-0 z-10 bg-slate-50 px-3 py-2 text-center font-black text-sky-700 whitespace-nowrap">
                    {f.total.mensajes}/{f.total.numeros}
                  </td>
                </tr>
              ))}
            </tbody>
            {filas.length > 1 && !filtros.buscar && (
              <tfoot className="sticky bottom-0 z-20 bg-slate-100">
                <tr className="border-t-2 border-slate-300">
                  <td className="sticky left-0 z-30 bg-slate-100 px-3 py-2 font-black text-slate-700 uppercase">Total</td>
                  {horasVisibles.map(({ h }) => (data?.totales_hora || [])[h] || { mensajes: 0, numeros: 0 }).map((c, i) => (
                    <td key={horasVisibles[i].h} className="px-2 py-2 text-center font-black text-slate-700 whitespace-nowrap">
                      {c.mensajes ? `${c.mensajes}/${c.numeros}` : "–"}
                    </td>
                  ))}
                  <td className="sticky right-0 z-30 bg-slate-200 px-3 py-2 text-center font-black text-sky-800 whitespace-nowrap">
                    {totales.mensajes}/{totales.numeros}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
