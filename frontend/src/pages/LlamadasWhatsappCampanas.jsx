/**
 * LlamadasWhatsappCampanas.jsx — campañas de llamadas por WhatsApp Desktop.
 *
 * Asesor: pulsa "Llamar siguiente", WhatsApp Desktop llama solo y él registra
 * qué pasó. La llamada automática usa el programa de /instalar-llamadas-whatsapp.bat
 * (enlace erpllamar:). Sin él, se abre el chat y el asesor pulsa el teléfono.
 * Supervisión: ve el avance en vivo y descarga la bitácora. Las campañas se
 * crean en Automarcador > Cargar base, eligiendo "Llamar por: WhatsApp".
 */
import { useState, useEffect, useCallback, useRef } from "react";
import { puedeAccederAutomarcador } from "../utils/accesoAutomarcador";
import { conEmpresa, empresaInicialAutomarcador } from "../utils/empresaAutomarcador";
import SelectorEmpresaAutomarcador from "../components/SelectorEmpresaAutomarcador";

const BASE = `${import.meta.env.VITE_API_URL || "http://localhost:3050"}/api/llamadas`;
const API = `${BASE}/whatsapp`;
const hoy = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });
const mmss = (s) => `${String(Math.floor((s || 0) / 60)).padStart(2, "0")}:${String((s || 0) % 60).padStart(2, "0")}`;
const RESULTADOS = { contestada: "Contestó", no_contesta: "No contestó", en_llamada: "En curso", omitida: "Saltada", fallida: "Fallida", abandonada: "Sin cerrar", pendiente: "Pendiente" };

async function pedir(url, cuerpo) {
  const r = await fetch(url, {
    method: cuerpo ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) throw new Error(j.error || "No se pudo conectar con el servidor");
  return j.data;
}

// Chrome pregunta la primera vez si puede abrir cada enlace.
function abrirEnlace(href) {
  const a = document.createElement("a");
  a.href = href;
  a.click();
}
const digitos = (t) => String(t).replace(/\D/g, "");
const abrirChat = (t) => abrirEnlace(`whatsapp://send?phone=${digitos(t)}`);
const llamarSolo = (t) => abrirEnlace(`erpllamar:${digitos(t)}`);
// Preferencia de esta PC: apagarla si no tiene instalado el programa.
const leerAuto = () => { try { return localStorage.getItem("llamadaWaAuto") !== "no"; } catch { return true; } };

// La hora en que contestó se guarda en el navegador para que el cronómetro siga si recarga la página.
const claveInicio = (it) => `llamadaWa_${it.id}_${it.ultimo_intento}`;
const leerInicio = (it) => { try { return Number(localStorage.getItem(claveInicio(it))) || null; } catch { return null; } };
const guardarInicio = (it, v) => { try { v ? localStorage.setItem(claveInicio(it), String(v)) : localStorage.removeItem(claveInicio(it)); } catch { /* sin almacenamiento */ } };

const tarjeta = "bg-white rounded-2xl border border-slate-200 p-4";
const lbl = "text-xs font-bold text-slate-500";
const inp = "w-full text-sm border border-slate-200 rounded-lg px-2 py-2 mt-1 bg-white";
const btn = "text-sm font-bold rounded-lg px-4 py-2 disabled:opacity-40";
const Aviso = ({ aviso }) => aviso ? (
  <div role="status" className={`rounded-xl border p-3 text-sm font-semibold ${aviso.mal ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-700"}`}>{aviso.texto}</div>
) : null;

// ── Asesor ──────────────────────────────────────────────────────────────────
function Llamar() {
  const [cola, setCola] = useState(null);
  const [actual, setActual] = useState(null);
  const [inicio, setInicio] = useState(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [descarte, setDescarte] = useState(null); // null | { opciones, lista }
  const [razon, setRazon] = useState("");
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [auto, setAuto] = useState(leerAuto);
  const cambiarAuto = (v) => { setAuto(v); try { localStorage.setItem("llamadaWaAuto", v ? "si" : "no"); } catch { /* sin almacenamiento */ } };

  const mostrar = (it) => { setActual(it); setInicio(it ? leerInicio(it) : null); setDescarte(null); setRazon(""); };
  const cargar = useCallback(async () => {
    const d = await pedir(`${API}/cola`);
    setCola(d); mostrar(d.actual);
  }, []);
  useEffect(() => { cargar().catch(e => setAviso({ mal: true, texto: e.message })); }, [cargar]);
  useEffect(() => {
    if (!inicio) return undefined;
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [inicio]);

  const hacer = async (fn) => {
    if (busy) return;
    setBusy(true); setAviso(null);
    try { await fn(); } catch (e) { setAviso({ mal: true, texto: e.message }); }
    finally { setBusy(false); }
  };

  const siguiente = () => hacer(async () => {
    const it = await pedir(`${API}/siguiente`, {});
    if (!it) { await cargar(); setAviso({ texto: "No tienes más llamadas pendientes." }); return; }
    mostrar(it);
    if (it.estado === "en_llamada") (auto ? llamarSolo : abrirChat)(it.telefono);
  });
  const contesto = () => { const t = Date.now(); guardarInicio(actual, t); setAhora(t); setInicio(t); };
  const cerrar = (estado) => hacer(async () => {
    const duracion = estado === "contestada" && inicio ? Math.round((Date.now() - inicio) / 1000) : 0;
    await pedir(`${API}/resultado`, { item_id: actual.id, estado, duracion });
    guardarInicio(actual, null);
    if (estado === "omitida") { await cargar(); return; }
    setInicio(null);
    setActual(a => ({ ...a, estado, duracion_seg: duracion }));
  });
  const tipificar = (tipificacion, razonDescarte) => hacer(async () => {
    const r = await pedir(`${API}/tipificar`, { item_id: actual.id, tipificacion, razon_descarte: razonDescarte || null });
    await cargar();
    setAviso({ mal: r.etapa_ok === false, texto: r.etapa_msg });
  });
  const elegir = (o) => {
    if (o.tipificacion !== "Descarte") { tipificar(o.tipificacion); return; }
    hacer(async () => setDescarte(await pedir(`${API}/razones`).catch(() => ({ lista: false, opciones: [] }))));
  };

  const enCurso = actual?.estado === "en_llamada";
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="grid grid-cols-3 gap-3">
        {[["Pendientes", cola?.pendientes], ["Contestaron hoy", cola?.contestadas_hoy], ["No contestaron hoy", cola?.no_contesta_hoy]].map(([t, v]) => (
          <div key={t} className={tarjeta}><div className="text-2xl font-bold text-slate-800 tabular-nums">{v ?? "–"}</div><div className="text-xs text-slate-500">{t}</div></div>
        ))}
      </div>
      <Aviso aviso={aviso} />

      {!actual && (
        <div className={`${tarjeta} text-center py-8`}>
          <button onClick={siguiente} disabled={busy || !cola?.pendientes} className={`${btn} bg-emerald-600 text-white text-base px-6 py-3`}>📞 Llamar siguiente</button>
          <p className="text-sm text-slate-500 mt-3">{cola && !cola.pendientes ? "No tienes llamadas pendientes." : auto ? "WhatsApp llama solo al cliente." : "Se abre el chat en WhatsApp. Pulsa ahí el ícono de llamada."}</p>
        </div>
      )}

      {actual && (
        <div className={`${tarjeta} space-y-4`}>
          <div>
            <div className="text-xl font-bold text-slate-800">{actual.nombre_cliente || "Cliente"}</div>
            <div className="text-lg text-slate-700 tabular-nums">+{actual.telefono}</div>
            {actual.deal_id && <div className="text-sm text-slate-500">Negociación #{actual.deal_id}</div>}
          </div>
          {enCurso && !inicio && (
            <div className="flex flex-wrap gap-2">
              <button onClick={contesto} disabled={busy} className={`${btn} bg-emerald-600 text-white`}>Contestó</button>
              <button onClick={() => cerrar("no_contesta")} disabled={busy} className={`${btn} bg-amber-500 text-white`}>No contestó</button>
              <button onClick={() => abrirChat(actual.telefono)} className={`${btn} border border-slate-300 text-slate-700`}>Abrir chat</button>
              <button onClick={() => cerrar("omitida")} disabled={busy} className={`${btn} border border-slate-300 text-slate-500`}>Saltar</button>
            </div>
          )}
          {enCurso && !inicio && <p className="text-sm text-slate-500">Si WhatsApp no llamó solo, pulsa "Abrir chat" y llama desde ahí.</p>}
          {enCurso && inicio && (
            <div className="flex items-center gap-4">
              <span className="text-3xl font-bold text-emerald-700 tabular-nums">{mmss(Math.max(0, Math.round((ahora - inicio) / 1000)))}</span>
              <button onClick={() => cerrar("contestada")} disabled={busy} className={`${btn} bg-red-600 text-white`}>Terminó la llamada</button>
            </div>
          )}
          {!enCurso && (
            <div className="space-y-3">
              <p className="text-sm font-bold text-slate-700">{RESULTADOS[actual.estado]}{actual.estado === "contestada" ? ` · ${mmss(actual.duracion_seg)}` : ""}. ¿A qué etapa pasa?</p>
              <div className="flex flex-wrap gap-2">
                {(cola?.etapas || []).map(o => (
                  <button key={o.etapa} onClick={() => elegir(o)} disabled={busy} className={`${btn} border border-slate-300 text-slate-700 hover:bg-slate-50`}>{o.etapa}</button>
                ))}
              </div>
              {descarte && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <p className="text-sm font-bold text-slate-700">Razón de descarte</p>
                  <div className="flex flex-wrap gap-2">
                    {(descarte.opciones || []).map(v => <button key={v} onClick={() => tipificar("Descarte", v)} disabled={busy} className={`${btn} bg-amber-50 border border-amber-200 text-amber-800`}>{v}</button>)}
                  </div>
                  {!(descarte.lista && descarte.opciones?.length) && (
                    <div className="flex gap-2">
                      <input aria-label="Razón de descarte" className={inp} maxLength={250} value={razon} onChange={e => setRazon(e.target.value)} />
                      <button onClick={() => tipificar("Descarte", razon.trim())} disabled={busy || !razon.trim()} className={`${btn} bg-slate-800 text-white`}>Guardar</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
        <label className="flex items-center gap-2"><input type="checkbox" checked={auto} onChange={e => cambiarAuto(e.target.checked)} />Llamada automática en esta PC</label>
        <a href="/instalar-llamadas-whatsapp.bat" download className="underline">Descargar programa para esta PC</a>
      </div>
    </div>
  );
}

function Tabla({ filas, cols, vacio }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-500 text-xs"><tr>{cols.map(([t], i) => <th key={i} className="px-3 py-2 text-left whitespace-nowrap">{t}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {!filas.length && <tr><td colSpan={cols.length} className="px-3 py-6 text-center text-slate-500">{vacio}</td></tr>}
          {filas.map((f, i) => <tr key={f.id ?? f.usuario_id ?? i}>{cols.map(([, v], j) => <td key={j} className="px-3 py-2 text-slate-700">{v(f) ?? "—"}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

// ── Supervisión: avance en vivo ─────────────────────────────────────────────
function Control({ empresa }) {
  const [d, setD] = useState({ asesores: [] });
  const [aviso, setAviso] = useState(null);
  useEffect(() => {
    const leer = () => pedir(conEmpresa(`${API}/admin/control`, empresa)).then(x => { setD(x); setAviso(null); }).catch(e => setAviso({ mal: true, texto: e.message }));
    leer(); const t = setInterval(leer, 15000);
    return () => clearInterval(t);
  }, [empresa]);
  return (<div className="space-y-4"><Aviso aviso={aviso} />
    <Tabla vacio="No hay campañas activas. Créalas en Automarcador, en Cargar base." filas={d.asesores} cols={[
      ["Asesor", a => a.asesor], ["Llamando a", a => a.en_llamada_con || (a.en_llamada_deal && `#${a.en_llamada_deal}`)], ["Llamadas hoy", a => a.llamadas_hoy],
      ["Contestaron", a => a.contestadas_hoy], ["Contactabilidad", a => a.llamadas_hoy ? `${Math.round((a.contestadas_hoy / a.llamadas_hoy) * 100)}%` : null],
      ["Sin tipificar", a => a.sin_tipificar_hoy], ["Pendientes", a => a.pendientes],
    ]} /></div>);
}

// ── Supervisión: bitácora por llamada ───────────────────────────────────────
const COLS = [["Hora", f => f.hora_llamada], ["Campaña", f => f.campana], ["Asesor", f => f.asesor], ["Cliente", f => f.nombre_cliente], ["Teléfono", f => f.telefono],
  ["ID Bitrix", f => f.deal_id], ["Intento", f => f.intento], ["Resultado", f => RESULTADOS[f.estado] || f.estado], ["Duración", f => mmss(f.duracion_seg)], ["Tipificación", f => f.tipificacion]];
// Un texto que empieza con = + - @ se ejecutaría como fórmula en Excel.
const celda = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
function Bitacora({ empresa }) {
  const [rango, setRango] = useState({ desde: hoy(), hasta: hoy() });
  const [filas, setFilas] = useState([]);
  const [aviso, setAviso] = useState(null);
  const pedido = useRef(0);
  useEffect(() => {
    const n = ++pedido.current;
    pedir(conEmpresa(`${API}/admin/historial?${new URLSearchParams(rango)}`, empresa))
      .then(x => { if (n === pedido.current) { setFilas(x); setAviso(null); } })
      .catch(e => { if (n === pedido.current) { setFilas([]); setAviso({ mal: true, texto: e.message }); } });
  }, [rango, empresa]);
  const descargar = () => {
    const csv = [COLS.map(c => celda(c[0])).join(";"), ...filas.map(f => COLS.map(c => celda(c[1](f))).join(";"))].join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `llamadas_whatsapp_${rango.desde}_${rango.hasta}.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const cerradas = filas.filter(f => ["contestada", "no_contesta"].includes(f.estado));
  const ok = cerradas.filter(f => f.estado === "contestada").length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {["desde", "hasta"].map(k => <label key={k} className={`${lbl} capitalize`}>{k}<input type="date" className={inp} value={rango[k]} onChange={e => setRango(r => ({ ...r, [k]: e.target.value }))} /></label>)}
        <button onClick={descargar} disabled={!filas.length} className={`${btn} bg-emerald-600 text-white`}>Descargar CSV</button>
        <span className="text-sm text-slate-600 pb-2">{cerradas.length} llamadas · {ok} contestaron{cerradas.length ? ` (${Math.round((ok / cerradas.length) * 100)}%)` : ""}</span>
      </div>
      <Aviso aviso={aviso} />
      <Tabla vacio="No hay llamadas en esas fechas." filas={filas.slice(0, 500)} cols={COLS} />
      {filas.length > 500 && <p className="text-sm text-slate-500">Se muestran las últimas 500; el CSV incluye las {filas.length}.</p>}
    </div>
  );
}

export default function LlamadasWhatsappCampanas() {
  let perfil = "";
  try { perfil = JSON.parse(localStorage.getItem("userProfile") || "{}").perfil || ""; } catch { /* sesión inválida */ }
  const manda = puedeAccederAutomarcador(perfil);
  const [tab, setTab] = useState(manda ? "control" : "llamar");
  const [empresa, setEmpresa] = useState(empresaInicialAutomarcador);
  const tabs = manda ? [["control", "En vivo"], ["bitacora", "Bitácora"]] : [["llamar", "Llamar"]];
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <h1 className="text-xl font-bold text-slate-800">Llamadas WhatsApp</h1>
      {manda && <SelectorEmpresaAutomarcador valor={empresa} onCambiar={setEmpresa} />}
      {tabs.length > 1 && <div className="flex gap-2">{tabs.map(([k, t]) => (
        <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`${btn} ${tab === k ? "bg-slate-800 text-white" : "border border-slate-300 text-slate-600"}`}>{t}</button>))}</div>}
      {tab === "llamar" && <Llamar />}
      {tab === "control" && <Control key={empresa || "propia"} empresa={empresa} />}
      {tab === "bitacora" && <Bitacora key={empresa || "propia"} empresa={empresa} />}
    </div>
  );
}
