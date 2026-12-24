import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import ChatRegularizacion from "./ChatRegularizacion";
import { fechaCorta, limpiar, useListaRegularizaciones } from "./regularizacionesApi";

/**
 * Pendientes por regularizar con chat, dentro de Vista Asesor.
 * `children` es la tabla anterior: se muestra mientras carga, si el servicio
 * falla o si el perfil no participa del chat. Asi nunca se pierde lo que ya habia.
 */
export default function RegularizacionesAsesor({ empresa, children }) {
  const { datos, alcance, error, recargar } = useListaRegularizaciones("casos", empresa);
  const [abierto, setAbierto] = useState(null);
  const [busqueda, setBusqueda] = useState("");

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return datos || [];
    return (datos || []).filter((c) =>
      [c.nombre_cliente_completo, c.id_bitrix, c.netlife_login, c.asesor].some((v) => String(v ?? "").toLowerCase().includes(q)));
  }, [datos, busqueda]);

  if (!datos || alcance === "ninguno") return children;

  const nuevos = datos.filter((c) => c.no_leidos > 0).length;
  const exportar = () => {
    const hoja = XLSX.utils.json_to_sheet(visibles.map((c) => ({
      "ID BITRIX": c.id_bitrix, CLIENTE: c.nombre_cliente_completo, LOGIN: c.netlife_login, ASESOR: c.asesor,
      "ESTADO NETLIFE": c.netlife_estatus_real, REGISTRO: fechaCorta(c.fecha_registro_sistema),
      MOTIVO: limpiar(c.detalle_regularizacion), "ULTIMO MENSAJE": c.ultimo_texto || "",
    })));
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, "Por regularizar");
    XLSX.writeFile(libro, `${empresa}_Por_Regularizar.xlsx`);
  };

  return (
    <div className="bg-white border border-red-200 rounded-2xl overflow-hidden shadow-sm mb-8">
      <div className="px-5 py-3 flex flex-wrap gap-3 justify-between items-center border-b border-red-100 bg-red-50">
        <div>
          <p className="text-sm font-black text-red-700 flex items-center gap-2">
            Por regularizar
            {nuevos > 0 && (
              <span aria-label={`${nuevos} con novedades`} className="inline-flex min-w-[22px] h-[22px] items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-black text-white">{nuevos}</span>
            )}
          </p>
          <p className="text-xs text-red-700">
            {datos.length} pendiente{datos.length === 1 ? "" : "s"} de todas las fechas, del más antiguo al más nuevo. Haz clic para ver el chat.
          </p>
          {error && <p className="text-xs font-semibold text-red-700">No se pudo actualizar: {error}</p>}
        </div>
        <div className="flex items-center gap-2">
          <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar cliente, Bitrix, login…"
            className="rounded-full border border-red-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none" />
          <button type="button" onClick={exportar} disabled={!visibles.length}
            className="text-xs bg-emerald-50 hover:bg-emerald-100 px-4 py-1.5 rounded-full font-black border border-emerald-200 text-emerald-700 disabled:opacity-40">⬇ Excel</button>
        </div>
      </div>
      {visibles.length === 0 ? (
        <div className="text-center py-10 text-slate-500 text-sm font-bold">{busqueda ? "Sin resultados" : "Sin pendientes por regularizar"}</div>
      ) : (
        <div className="overflow-auto max-h-96">
          <table className="text-xs w-full border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-red-50 text-red-700 font-black border-b border-red-100">
                {["", "Registro", "ID Bitrix", "Cliente", "Login", ...(alcance === "propio" ? [] : ["Asesor"]), "Estado Netlife", "Motivo", "Último mensaje"].map((h, i) => (
                  <th key={i} className="px-3 py-2 text-left whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => (
                <tr key={c.id} tabIndex={0} onClick={() => setAbierto(c.id)}
                  onKeyDown={(e) => { if (e.key === "Enter") setAbierto(c.id); }}
                  className={`border-b border-slate-100 hover:bg-red-50 cursor-pointer text-slate-700 ${c.no_leidos > 0 ? "font-bold" : ""}`}>
                  <td className="px-3 py-2">
                    {c.no_leidos > 0 && <span className="inline-flex min-w-[20px] h-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">{c.no_leidos}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{fechaCorta(c.fecha_registro_sistema)}</td>
                  <td className="px-3 py-2">{c.id_bitrix || "—"}</td>
                  <td className="px-3 py-2 truncate max-w-[200px]">{c.nombre_cliente_completo || "—"}</td>
                  <td className="px-3 py-2">{c.netlife_login || "—"}</td>
                  {alcance !== "propio" && <td className="px-3 py-2 truncate max-w-[180px]">{c.asesor || "—"}</td>}
                  <td className="px-3 py-2">{c.netlife_estatus_real || "—"}</td>
                  <td className="px-3 py-2 truncate max-w-[260px]" title={limpiar(c.detalle_regularizacion)}>{limpiar(c.detalle_regularizacion) || "—"}</td>
                  <td className="px-3 py-2 truncate max-w-[220px]">
                    {c.ultimo_lado ? `${c.ultimo_lado === "ATC" ? "Backoffice" : "Asesor"}: ${c.ultimo_texto || "📎 Documento"}` : "Sin respuesta"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {abierto && <ChatRegularizacion key={abierto} id={abierto} onCerrar={() => setAbierto(null)} onCambio={recargar} />}
    </div>
  );
}
