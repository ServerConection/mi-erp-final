// Cliente del chat de regularizaciones (/api/regularizaciones).
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchConSesion } from "../../utils/sesion";
import { getSocketCompartido } from "../../utils/socketCompartido";

const API = import.meta.env.VITE_API_URL;
const BASE = `${API}/api/regularizaciones`;

async function pedir(url, { method = "GET", body, form } = {}) {
  const res = await fetchConSesion(url, {
    method,
    headers: form || !body ? undefined : { "Content-Type": "application/json" },
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) throw new Error(json.error || `Error ${res.status}`);
  return json;
}

export const regularizacionesApi = {
  casos: (empresa) => pedir(`${BASE}/casos?empresa=${encodeURIComponent(empresa || "")}`),
  tablero: (empresa) => pedir(`${BASE}/tablero?empresa=${encodeURIComponent(empresa || "")}`),
  conversacion: (id) => pedir(`${BASE}/${id}`).then((j) => j.data),
  enviar: (id, texto, archivos) => {
    const form = new FormData();
    form.append("texto", texto);
    archivos.forEach((a) => form.append("archivos", a));
    return pedir(`${BASE}/${id}/mensajes`, { method: "POST", form });
  },
  leido: (id, hasta, version) => pedir(`${BASE}/${id}/leido`, { method: "POST", body: { hasta, version } }),
  sigue: (id) => pedir(`${BASE}/${id}/sigue`, { method: "POST" }),
  // El estado se guarda con el MISMO endpoint de Backoffice de siempre; despues
  // solo se deja constancia en la conversacion.
  cambiarEstado: async (id, estado) => {
    await pedir(`${API}/api/backoffice/${id}`, { method: "PUT", body: { estatus_regularizacion: estado } });
    await pedir(`${BASE}/${id}/estado-cambiado`, { method: "POST" }).catch(() => {});
  },
  adjunto: async (id) => {
    const r = await fetchConSesion(`${BASE}/adjuntos/${id}`);
    if (!r.ok) throw new Error("No se pudo abrir el documento.");
    return r.blob();
  },
};

/** Refresca con los avisos en vivo y, como respaldo, cada minuto con la pestaña visible. */
export function useAvisosRegularizacion(alCambiar, id = null) {
  const ref = useRef(alCambiar);
  useEffect(() => { ref.current = alCambiar; }, [alCambiar]);
  useEffect(() => {
    let espera = null;
    const refrescar = () => {
      clearTimeout(espera);
      espera = setTimeout(() => ref.current(), 300);
    };
    const enVivo = (evento) => { if (!id || String(evento?.id) === String(id)) refrescar(); };
    const visible = () => { if (document.visibilityState === "visible") refrescar(); };
    const socket = getSocketCompartido();
    socket.on("regularizacion:actualizada", enVivo);
    document.addEventListener("visibilitychange", visible);
    const reloj = setInterval(visible, 60000);
    return () => {
      clearTimeout(espera);
      clearInterval(reloj);
      socket.off("regularizacion:actualizada", enVivo);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [id]);
}

/** Lista que se recarga sola. Si falla un refresco conserva lo que ya se veia. */
export function useListaRegularizaciones(tipo, empresa) {
  const [estado, setEstado] = useState({ datos: null, alcance: null, error: "" });
  const turno = useRef(0);
  const recargar = useCallback(async () => {
    const mio = ++turno.current;
    try {
      const j = await regularizacionesApi[tipo](empresa);
      if (mio === turno.current) setEstado({ datos: j.data, alcance: j.alcance || null, error: "" });
    } catch (e) {
      if (mio === turno.current) setEstado((s) => ({ ...s, error: e.message }));
    }
  }, [tipo, empresa]);
  useEffect(() => { recargar(); }, [recargar]);
  useAvisosRegularizacion(recargar);
  return { ...estado, recargar };
}

export const limpiar = (v) => String(v ?? "").replace(/[[\]"]/g, "").trim();

export const fechaCorta = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};

export const fechaHora = (v) => {
  const d = new Date(v);
  return !v || Number.isNaN(d.getTime()) ? "" : d.toLocaleString("es-EC", {
    timeZone: "America/Guayaquil", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
};

export const tiempoEspera = (v) => {
  const t = new Date(v).getTime();
  if (!v || Number.isNaN(t)) return "";
  const min = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} d`;
};
