import { useMemo, useState } from "react";
import ChatRegularizacion from "./ChatRegularizacion";
import { limpiar, tiempoEspera, useListaRegularizaciones } from "./regularizacionesApi";

const COLUMNAS = [
  { id: "RESPUESTA_ASESOR", titulo: "Respuesta de asesor", color: "#1d4ed8", fondo: "#eff6ff", borde: "#bfdbfe" },
  { id: "SIGUE_POR_REGULARIZAR", titulo: "Sigue por regularizar", color: "#b45309", fondo: "#fffbeb", borde: "#fcd34d" },
  { id: "REGULARIZADO", titulo: "Regularizado", color: "#047857", fondo: "#f0fdf4", borde: "#86efac" },
];
const TANDA = 50;

function Tarjeta({ caso, color, onAbrir }) {
  return (
    <button type="button" onClick={onAbrir}
      className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-extrabold text-slate-900 break-words">{caso.nombre_cliente_completo || "Sin nombre"}</span>
        {caso.no_leidos > 0 && <span className="inline-flex min-w-[20px] h-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">{caso.no_leidos}</span>}
      </div>
      <p className="mt-0.5 text-xs text-slate-500">{caso.asesor || "Sin asesor"} · Bitrix {caso.id_bitrix || "—"} · {caso.empresa || "—"}</p>
      <p className="mt-2 text-xs text-slate-700 break-words">
        {caso.ultimo_lado
          ? <><b>{caso.ultimo_autor || (caso.ultimo_lado === "ATC" ? "Backoffice" : "Asesor")}:</b> {caso.ultimo_texto || "📎 Documento"}</>
          : (limpiar(caso.detalle_regularizacion).slice(0, 160) || "Sin motivo registrado")}
      </p>
      {caso.espera_desde && <p className="mt-2 text-xs font-bold" style={{ color }}>Hace {tiempoEspera(caso.espera_desde)}</p>}
    </button>
  );
}

export default function TableroRegularizaciones({ onVolver, empresa, filtroEmpresa }) {
  const { datos, error, recargar } = useListaRegularizaciones("tablero", empresa);
  const [abierto, setAbierto] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [limites, setLimites] = useState({});

  // El servidor ya entrega ordenado de lo mas antiguo a lo mas nuevo.
  const porColumna = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const grupos = Object.fromEntries(COLUMNAS.map((c) => [c.id, []]));
    for (const c of datos || []) {
      if (q && ![c.nombre_cliente_completo, c.id_bitrix, c.netlife_login, c.asesor].some((v) => String(v ?? "").toLowerCase().includes(q))) continue;
      grupos[c.etapa]?.push(c);
    }
    return grupos;
  }, [datos, busqueda]);

  return (
    <div className="min-h-screen bg-slate-100 p-4 text-slate-900">
      <div className="mb-4 rounded-2xl bg-white p-4 shadow-sm">
        <button type="button" onClick={onVolver} className="mb-2 rounded-full border border-slate-300 px-3.5 py-1.5 text-xs font-bold text-slate-600">← Volver a Backoffice</button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-black">Respuestas de regularización</h2>
            <p className="text-sm text-slate-500">De la más antigua a la más nueva. Haz clic en una tarjeta para conversar o cambiar su estado.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {filtroEmpresa}
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar cliente, asesor, Bitrix…" className="min-w-[230px] rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none" />
            <button type="button" onClick={recargar} className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-sm font-bold text-indigo-800">Refrescar</button>
          </div>
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      </div>
      {!datos && !error ? <p className="py-16 text-center text-sm text-slate-500">Cargando…</p> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {COLUMNAS.map((col) => {
            const lista = porColumna[col.id];
            const limite = limites[col.id] || TANDA;
            return (
              <section key={col.id} className="rounded-2xl border p-3" style={{ background: col.fondo, borderColor: col.borde }}>
                <h3 className="mb-3 flex items-center justify-between text-sm font-black" style={{ color: col.color }}>
                  {col.titulo}<span className="rounded-full bg-white px-2.5 py-0.5">{lista.length}</span>
                </h3>
                <div className="max-h-[70vh] space-y-2.5 overflow-y-auto">
                  {lista.slice(0, limite).map((c) => <Tarjeta key={c.id} caso={c} color={col.color} onAbrir={() => setAbierto(c.id)} />)}
                  {!lista.length && <p className="py-8 text-center text-sm text-slate-500">Sin casos</p>}
                  {lista.length > limite && (
                    <button type="button" onClick={() => setLimites((l) => ({ ...l, [col.id]: limite + TANDA }))} className="w-full rounded-xl border border-slate-300 bg-white py-2 text-xs font-bold text-slate-600">Mostrar más ({lista.length - limite})</button>
                  )}
                </div>
                {col.id === "REGULARIZADO" && <p className="mt-2 text-xs text-slate-500">Casos con conversación en los últimos 30 días.</p>}
              </section>
            );
          })}
        </div>
      )}
      {abierto && <ChatRegularizacion key={abierto} id={abierto} onCerrar={() => setAbierto(null)} onCambio={recargar} />}
    </div>
  );
}
