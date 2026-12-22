/**
 * WaLineaHistorial.jsx — Ventana de historial de una línea WhatsApp (2026-12-21)
 * Conexión, desconexiones y actividad de mensajes. Solo para los usuarios de
 * USUARIOS_HISTORIAL_LINEAS (el backend aplica el mismo control).
 */
import { useEffect, useState } from "react";

const API = `${import.meta.env.VITE_API_URL}/api/wa`;

export const USUARIOS_HISTORIAL_LINEAS = ["kchala", "bpineda", "soporteti2"];
export const puedeVerHistorialLineas = (usuario) =>
  USUARIOS_HISTORIAL_LINEAS.includes(String(usuario || "").trim().toLowerCase());

const TZ = "America/Guayaquil";
const hora = (f) => (f ? new Date(f).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }) : "—");
const fechaCorta = (f) => (f ? new Date(f).toLocaleDateString("es-EC", { day: "2-digit", month: "2-digit", timeZone: TZ }) : "");
const fechaLarga = (f) => (f ? new Date(f).toLocaleDateString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ }) : "—");
const duracion = (seg) => {
  const s = Math.max(0, Math.round(Number(seg) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
};
const haceCuanto = (f) => {
  if (!f) return "";
  const m = Math.round((Date.now() - new Date(f).getTime()) / 60000);
  if (m < 1) return "hace un momento";
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} días`;
};

const ESTADOS = {
  connected:    { texto: "Conectada",     clase: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  connecting:   { texto: "Reconectando",  clase: "bg-amber-50 text-amber-700 border-amber-200" },
  qr_ready:     { texto: "Esperando QR",  clase: "bg-amber-50 text-amber-700 border-amber-200" },
  proxy_error:  { texto: "Error de proxy", clase: "bg-rose-50 text-rose-700 border-rose-200" },
  error:        { texto: "Error",         clase: "bg-rose-50 text-rose-700 border-rose-200" },
  logged_out:   { texto: "Sesión cerrada", clase: "bg-rose-50 text-rose-700 border-rose-200" },
  disconnected: { texto: "Desconectada",  clase: "bg-slate-100 text-slate-600 border-slate-200" },
};

// Barra de un día: verde = conectada, rojo = sin conexión, gris = todavía no llega.
function BarraDia({ inicio, eventos, etiqueta }) {
  const ini = new Date(inicio).getTime();
  const fin = ini + 86400000;
  const ahora = Date.now();
  const pct = (t) => `${((Math.min(Math.max(t, ini), fin) - ini) / 86400000) * 100}%`;
  const cortes = eventos
    .map((e) => ({ d: new Date(e.desde).getTime(), h: e.hasta ? new Date(e.hasta).getTime() : ahora }))
    .filter((e) => e.h > ini && e.d < fin);
  return (
    <div className="flex items-center gap-2">
      {etiqueta && <span className="w-12 shrink-0 text-[10px] text-slate-500">{etiqueta}</span>}
      <div className="relative h-5 flex-1 overflow-hidden rounded-md bg-emerald-500">
        {ahora < fin && <div className="absolute inset-y-0 right-0 bg-slate-200" style={{ left: pct(ahora) }} />}
        {cortes.map((c, i) => (
          <div key={i} className="absolute inset-y-0 bg-rose-500" title={`${hora(c.d)} – ${hora(c.h)}`}
            style={{ left: pct(c.d), width: `max(2px, calc(${pct(c.h)} - ${pct(c.d)}))` }} />
        ))}
      </div>
    </div>
  );
}

function Kpi({ titulo, valor, detalle, tono = "" }) {
  return (
    <div className={`rounded-xl border p-3 ${tono === "alerta" ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}>
      <div className={`text-[10px] font-bold tracking-wider ${tono === "alerta" ? "text-amber-700" : "text-slate-400"}`}>{titulo}</div>
      <div className={`mt-0.5 text-2xl font-black ${tono === "alerta" ? "text-amber-700" : tono === "malo" ? "text-rose-600" : tono === "medio" ? "text-amber-600" : "text-slate-800"}`}>{valor}</div>
      {detalle && <div className={`text-[11px] ${tono === "alerta" ? "text-amber-700" : "text-slate-500"}`}>{detalle}</div>}
    </div>
  );
}

export default function WaLineaHistorial({ linea, onClose }) {
  const [periodo, setPeriodo] = useState("hoy");
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let vigente = true;
    setCargando(true);
    setError("");
    fetch(`${API}/lines/${linea.id}/historial?periodo=${periodo}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!vigente) return;
        if (!ok || !j.success) throw new Error(j.error || "No se pudo cargar el historial");
        setDatos(j.data);
      })
      .catch((e) => vigente && setError(e.message))
      .finally(() => vigente && setCargando(false));
    return () => { vigente = false; };
  }, [linea.id, periodo]);

  useEffect(() => {
    const f = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);

  const l = datos?.linea;
  const r = datos?.resumen;
  const a = datos?.actividad;
  const est = ESTADOS[l?.estado] || ESTADOS.disconnected;
  const esSemana = periodo === "7d";

  // Cada caída da dos filas: cuándo se desconectó y cuándo volvió.
  const filas = (datos?.eventos || []).flatMap((e) => [
    ...(e.hasta ? [{ t: e.hasta, tipo: "vuelve" }] : []),
    { t: e.desde, tipo: "cae", motivo: e.motivo, seg: e.segundos, abierta: e.abierta },
  ]).sort((x, y) => new Date(y.t) - new Date(x.t));

  const dias = datos
    ? Array.from({ length: esSemana ? 7 : 1 }, (_, i) => new Date(new Date(datos.inicio).getTime() + i * 86400000))
    : [];
  const disp = Number(r?.disponibilidad ?? 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="min-w-0">
            <div className="truncate text-lg font-bold text-slate-800">Historial · {l?.nombre || linea.name}</div>
            <div className="mt-1 text-xs text-slate-500">
              {l ? <>+{l.numero || "—"} · {l.empresa} · Asesor: {l.asesor || "—"} · Proxy: {l.proxy ? "Sí" : "No"} · Creada {fechaLarga(l.creada)}</> : "Cargando…"}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {l && (
              <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${est.clase}`}>
                ● {est.texto}{l.estado === "connected" && l.ultima_conexion ? ` ${haceCuanto(l.ultima_conexion)}` : ""}
                {l.estado !== "connected" && l.desconectada_desde ? ` ${haceCuanto(l.desconectada_desde)}` : ""}
              </span>
            )}
            <select value={periodo} onChange={(e) => setPeriodo(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
              <option value="hoy">Hoy</option>
              <option value="ayer">Ayer</option>
              <option value="7d">Últimos 7 días</option>
            </select>
            <button onClick={onClose} className="px-1 text-lg text-slate-400 hover:text-slate-600" aria-label="Cerrar">✕</button>
          </div>
        </div>

        <div className="space-y-5 overflow-y-auto p-6">
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
          {cargando && !datos && <div className="py-10 text-center text-sm text-slate-400">Cargando historial…</div>}

          {datos && (
            <>
              <div className={`grid grid-cols-2 gap-3 md:grid-cols-5 ${cargando ? "opacity-60" : ""}`}>
                <Kpi titulo={esSemana ? "DISPONIBILIDAD 7 DÍAS" : "DISPONIBILIDAD"} valor={`${disp}%`}
                  detalle={`${duracion(r.segundos_conectada)} conectada`} tono={disp >= 98 ? "" : disp >= 90 ? "medio" : "malo"} />
                <Kpi titulo="DESCONEXIONES" valor={r.desconexiones} tono={r.desconexiones ? "malo" : ""}
                  detalle={r.desconexiones ? `Corte más largo: ${duracion(r.corte_mas_largo)}` : "Sin cortes"} />
                <Kpi titulo="TIEMPO SIN CONEXIÓN" valor={duracion(r.segundos_sin_conexion)} />
                <Kpi titulo="ÚLTIMO RECIBIDO" valor={hora(r.ultimo_recibido)}
                  detalle={`${fechaCorta(r.ultimo_recibido)} · Enviado: ${hora(r.ultimo_enviado)}`} />
                <Kpi titulo="ENVIADOS FUERA DEL ERP" valor={a.enviados_otro} detalle="desde celular / WhatsApp Web"
                  tono={a.enviados_otro ? "alerta" : ""} />
              </div>

              <div>
                <div className="mb-2 text-xs font-bold text-slate-600">Conexión durante {esSemana ? "la semana" : "el día"}</div>
                <div className="space-y-1.5">
                  {dias.map((d) => (
                    <BarraDia key={d.toISOString()} inicio={d} eventos={datos.eventos} etiqueta={esSemana ? fechaCorta(d) : null} />
                  ))}
                </div>
                <div className={`mt-1 flex justify-between text-[10px] text-slate-400 ${esSemana ? "pl-14" : ""}`}>
                  {["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00", "24:00"].map((h) => <span key={h}>{h}</span>)}
                </div>
                <div className="mt-1 flex gap-4 text-[11px] text-slate-500">
                  <span><b className="text-emerald-500">■</b> Conectada</span>
                  <span><b className="text-rose-500">■</b> Sin conexión</span>
                  <span><b className="text-slate-300">■</b> Aún no llega</span>
                </div>
              </div>

              <div className="grid gap-5 md:grid-cols-5">
                <div className="md:col-span-3">
                  <div className="mb-2 text-xs font-bold text-slate-600">Eventos de conexión</div>
                  {filas.length === 0 ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
                      Sin desconexiones en este período.
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-slate-50 text-left text-slate-400">
                          <tr><th className="px-3 py-2">Hora</th><th>Evento</th><th>Motivo</th><th className="px-3 text-right">Sin servicio</th></tr>
                        </thead>
                        <tbody className="text-slate-700">
                          {filas.map((f, i) => (
                            <tr key={i} className={`border-t border-slate-100 ${f.tipo === "cae" ? "bg-rose-50/40" : ""}`}>
                              <td className="whitespace-nowrap px-3 py-1.5">{esSemana ? `${fechaCorta(f.t)} ` : ""}{hora(f.t)}</td>
                              <td className={`whitespace-nowrap font-semibold ${f.tipo === "cae" ? "text-rose-600" : "text-emerald-700"}`}>
                                ● {f.tipo === "cae" ? "Desconectada" : "Reconectada"}
                              </td>
                              <td className="pr-2">{f.tipo === "cae" ? f.motivo : "—"}</td>
                              <td className="whitespace-nowrap px-3 text-right font-semibold">
                                {f.tipo === "cae" ? (f.abierta ? `${duracion(f.seg)} (sigue)` : duracion(f.seg)) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="md:col-span-2">
                  <div className="mb-2 text-xs font-bold text-slate-600">Actividad {esSemana ? "de los 7 días" : periodo === "ayer" ? "de ayer" : "de hoy"}</div>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">
                    {[
                      ["Mensajes recibidos", a.recibidos],
                      ["Enviados desde el ERP", a.enviados_erp],
                      ["Enviados desde celular / Web", a.enviados_otro, "text-amber-700"],
                      ["Mensajes con error de envío", a.con_error, "text-rose-600"],
                      ["Conversaciones atendidas", a.conversaciones],
                      ["Llamadas perdidas", a.llamadas_perdidas],
                    ].map(([t, v, c]) => (
                      <div key={t} className="flex justify-between p-2">
                        <span className="text-slate-500">{t}</span>
                        <b className={v ? c || "" : ""}>{v}</b>
                      </div>
                    ))}
                  </div>
                  {r.enviados_fuera_durante_corte > 0 && (
                    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-relaxed text-amber-800">
                      ⚠ Se enviaron {r.enviados_fuera_durante_corte} mensaje(s) desde el celular o WhatsApp Web mientras la línea
                      estaba desconectada: otros enviados en ese rato pueden no aparecer en el Inbox.
                    </div>
                  )}
                  <div className="mt-2 text-[10px] leading-relaxed text-slate-400">
                    "Enviados desde celular / Web" se cuenta desde el 21/12/2026; antes de esa fecha se incluyen en "Enviados desde el ERP".
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
