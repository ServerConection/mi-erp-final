import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fechaCorta, fechaHora, limpiar, regularizacionesApi as api, useAvisosRegularizacion } from "./regularizacionesApi";

const MAX_ARCHIVOS = 3;
const MAX_MB = 10;

function Adjunto({ adjunto }) {
  const [error, setError] = useState("");
  const abrir = async () => {
    // La pestaña se abre dentro del clic; si se abre despues, el navegador la bloquea.
    const visible = /^(image\/(png|jpeg|webp)|application\/pdf)$/.test(adjunto.tipo_mime || "");
    const ventana = visible ? window.open("", "_blank") : null;
    setError("");
    try {
      const url = URL.createObjectURL(await api.adjunto(adjunto.id));
      if (ventana) ventana.location.href = url;
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = adjunto.nombre || "documento";
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      ventana?.close();
      setError(e.message);
    }
  };
  return (
    <div>
      <button type="button" onClick={abrir}
        className="mt-1.5 max-w-full truncate rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
        📎 {adjunto.nombre || "Documento"}
      </button>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

function Burbuja({ mio, titulo, fecha, children }) {
  return (
    <div className={`flex ${mio ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${mio ? "bg-emerald-100" : "border border-slate-200 bg-white"}`}>
        <p className="text-[11px] font-bold text-slate-500">{titulo}</p>
        <div className="whitespace-pre-wrap break-words text-sm text-slate-800">{children}</div>
        {fecha && <p className="mt-1 text-right text-[10px] text-slate-500">{fecha}</p>}
      </div>
    </div>
  );
}

export default function ChatRegularizacion({ id, onCerrar, onCambio }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [texto, setTexto] = useState("");
  const [archivos, setArchivos] = useState([]);
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState(null);
  const finRef = useRef(null);
  const inputRef = useRef(null);
  const cambioRef = useRef(onCambio);
  useEffect(() => { cambioRef.current = onCambio; }, [onCambio]);

  const cargar = useCallback(async () => {
    try {
      const d = await api.conversacion(id);
      setData(d);
      setError("");
      if (d.miLado && d.caso.no_leidos > 0) {
        await api.leido(id, d.mensajes.at(-1)?.id || "0", d.caso.detalle_version);
        cambioRef.current?.();
      }
    } catch (e) { setError(e.message); }
  }, [id]);

  useEffect(() => { cargar(); }, [cargar]);
  useAvisosRegularizacion(cargar, id);

  const total = data?.mensajes.length ?? 0;
  useEffect(() => { finRef.current?.scrollIntoView({ block: "end" }); }, [total]);
  useEffect(() => {
    const tecla = (e) => { if (e.key === "Escape") onCerrar(); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);

  const ejecutar = async (accion) => {
    if (ocupado) return false;
    setOcupado(true);
    setError("");
    try {
      await accion();
      await cargar();
      cambioRef.current?.();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally { setOcupado(false); }
  };

  const enviar = async () => {
    if (!texto.trim() && !archivos.length) return;
    if (await ejecutar(() => api.enviar(id, texto.trim(), archivos))) {
      setTexto("");
      setArchivos([]);
    }
  };

  const elegir = (e) => {
    const nuevos = [...archivos, ...e.target.files];
    e.target.value = "";
    if (nuevos.length > MAX_ARCHIVOS) return setError(`Máximo ${MAX_ARCHIVOS} documentos por mensaje.`);
    if (nuevos.some((a) => a.size > MAX_MB * 1024 * 1024)) return setError(`Cada documento debe pesar máximo ${MAX_MB} MB.`);
    setError("");
    return setArchivos(nuevos);
  };

  const cambiarEstado = async (estado) => {
    if (await ejecutar(() => api.cambiarEstado(id, estado))) setConfirmar(null);
  };

  const caso = data?.caso;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/50 p-3" onClick={onCerrar}>
      <div role="dialog" aria-modal="true" aria-label="Conversación de regularización"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-base font-extrabold text-slate-900">{caso?.nombre_cliente_completo || "Regularización"}</p>
            {caso && (
              <p className="text-xs text-slate-500">
                Bitrix {caso.id_bitrix || "—"} · Login {caso.netlife_login || "—"} · {caso.asesor || "Sin asesor"} · {limpiar(caso.estatus_regularizacion) || "Sin revisar"}
              </p>
            )}
          </div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="rounded-lg px-2.5 py-1 text-lg text-slate-500 hover:bg-slate-100">✕</button>
        </div>

        {data?.puedeCambiarEstado && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
            {confirmar ? (
              <>
                <span className="text-xs font-semibold text-slate-700">¿Cambiar a «{confirmar}»?{confirmar === "REGULARIZADO" ? " Contará para comisiones." : ""}</span>
                <button type="button" disabled={ocupado} onClick={() => cambiarEstado(confirmar)} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Sí, cambiar</button>
                <button type="button" disabled={ocupado} onClick={() => setConfirmar(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600">Cancelar</button>
              </>
            ) : data.puedeResponder ? (
              <>
                <span className="text-xs font-bold text-slate-500">Cambiar estado:</span>
                <button type="button" disabled={ocupado} onClick={() => setConfirmar("REGULARIZADO")} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Regularizado</button>
                <button type="button" disabled={ocupado} onClick={() => setConfirmar("NO REQUIERE REGULARIZAR")} className="rounded-lg border border-violet-300 px-3 py-1.5 text-xs font-bold text-violet-700 disabled:opacity-50">No requiere</button>
                {caso.etapa === "RESPUESTA_ASESOR" && (
                  <button type="button" disabled={ocupado} onClick={() => ejecutar(() => api.sigue(id))} className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-bold text-amber-800 disabled:opacity-50">Sigue por regularizar</button>
                )}
              </>
            ) : (
              <button type="button" disabled={ocupado} onClick={() => setConfirmar("POR REGULARIZAR")} className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-bold text-amber-800 disabled:opacity-50">Devolver a por regularizar</button>
            )}
          </div>
        )}

        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {!data && !error && <p className="py-10 text-center text-sm text-slate-500">Cargando…</p>}
          {data && (
            <Burbuja mio={data.miLado === "ATC"} titulo="Backoffice · motivo de la regularización" fecha={caso.fecha_regularizacion_atc ? fechaCorta(caso.fecha_regularizacion_atc) : ""}>
              {limpiar(caso.detalle_regularizacion) || "Sin motivo registrado. Consulta a Backoffice por aquí."}
            </Burbuja>
          )}
          {data?.mensajes.map((m) => (m.tipo === "EVENTO" ? (
            <p key={m.id} className="text-center text-xs text-slate-500">{m.texto} — {m.autor_nombre}, {fechaHora(m.creado_en)}</p>
          ) : (
            <Burbuja key={m.id} mio={m.lado === data.miLado} titulo={`${m.lado === "ATC" ? "Backoffice" : "Asesor"} · ${m.autor_nombre || ""}`} fecha={fechaHora(m.creado_en)}>
              {m.texto}
              {m.adjuntos.map((a) => <Adjunto key={a.id} adjunto={a} />)}
            </Burbuja>
          )))}
          <div ref={finRef} />
        </div>

        {error && <p role="alert" className="border-t border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700">{error}</p>}

        {data?.puedeResponder ? (
          <div className="border-t border-slate-200 bg-white p-3">
            {archivos.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {archivos.map((a, i) => (
                  <button key={`${a.name}-${i}`} type="button" disabled={ocupado} title="Quitar" onClick={() => setArchivos(archivos.filter((_, j) => j !== i))}
                    className="max-w-[220px] truncate rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-700">📎 {a.name} ✕</button>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <input ref={inputRef} type="file" multiple hidden accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" onChange={elegir} />
              <button type="button" disabled={ocupado} aria-label="Adjuntar documento" title="Adjuntar imagen o PDF" onClick={() => inputRef.current?.click()} className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm hover:bg-slate-50">📎</button>
              <textarea value={texto} rows={2} maxLength={4000} aria-label="Mensaje" placeholder="Escribe tu respuesta…"
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); } }}
                className="flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-emerald-600" />
              <button type="button" disabled={ocupado || (!texto.trim() && !archivos.length)} onClick={enviar} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">{ocupado ? "Enviando…" : "Enviar"}</button>
            </div>
          </div>
        ) : data && (
          <p className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
            {data.miLado ? "Este caso ya no está por regularizar." : "Solo lectura: responden el asesor y Backoffice."}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}
