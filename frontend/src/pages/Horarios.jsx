// src/pages/Horarios.jsx
// ============================================================================
// HORARIOS — turnos semanales de asesores, lunes a domingo.
//  - Admin / Gerencia: cargan el Excel de horarios (se lee aquí y se envía al backend).
//  - Admin / Gerencia: editan con selects de 30 min y guardan los cambios.
//  - Supervisor: consulta de solo lectura para su propia empresa.
//  - Todos ven la marcación de INGRESO de NOVONET ACCESS
//    contra la hora del turno (a tiempo / tarde / sin marcar).
//  - Asesor: solo ve su propio horario.
// Backend: /api/horarios (backend/src/routes/horarios.routes.js)
// ============================================================================

import { useState, useEffect, useMemo, useCallback } from "react";
import * as XLSX from "xlsx";

const API = import.meta.env.VITE_API_URL;
const empresaSesion = () => {
  try {
    const user = JSON.parse(localStorage.getItem("userProfile") || localStorage.getItem("user") || "{}");
    const empresa = String(user?.empresa || "").trim().toUpperCase();
    return empresa === "VELSA" ? "VELSA" : "NOVONET";
  } catch {
    return "NOVONET";
  }
};
const puedeVerReporteAtrasos = () => {
  try {
    const user = JSON.parse(localStorage.getItem("userProfile") || localStorage.getItem("user") || "{}");
    const perfil = sinTildes(user?.perfil);
    const usuario = String(user?.usuario || user?.username || "").trim().toLowerCase();
    return perfil === "ADMINISTRADOR" || usuario === "coordinadorth";
  } catch {
    return false;
  }
};
const puedeDescargarHorarios = () => {
  try {
    const user = JSON.parse(localStorage.getItem("userProfile") || localStorage.getItem("user") || "{}");
    const perfil = sinTildes(user?.perfil);
    const usuario = String(user?.usuario || user?.username || "").trim().toLowerCase();
    return perfil === "ADMINISTRADOR" || usuario === "coordinadorth";
  } catch {
    return false;
  }
};
// Admin / Gerencia pueden alternar entre NOVONET y VELSA; el supervisor queda fijo en su empresa.
const puedeElegirEmpresa = () => {
  try {
    const user = JSON.parse(localStorage.getItem("userProfile") || localStorage.getItem("user") || "{}");
    return !String(user?.perfil || "").trim().toUpperCase().startsWith("SUPERVISOR");
  } catch {
    return false;
  }
};
const O = "#FF6B00", OP = "#FFF3E8", OB = "#FFCBA0";
const DIAS_CORTOS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DIAS_EXCEL = ["LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO"];

// Horas cada 30 min: 06:00 ... 23:30
const HORAS = [];
for (let h = 6; h <= 23; h++) for (const m of ["00", "30"]) HORAS.push(`${String(h).padStart(2, "0")}:${m}`);

const MODALIDAD_UI = {
  "": { t: "Normal", c: "#374151", bg: "#F3F4F6" },
  OFICINA: { t: "Oficina", c: "#1E40AF", bg: "#DBEAFE" },
  TELECONEXION: { t: "Teleconexión", c: "#6D28D9", bg: "#EDE9FE" },
  HIBRIDO: { t: "Híbrido", c: "#0F766E", bg: "#CCFBF1" },
};

const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const aMin = (h) => { const [a, b] = String(h).split(":").map(Number); return a * 60 + b; };
const fmtFecha = (s) => { const [, m, d] = s.split("-"); return `${d}/${m}`; };
const sumarDias = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const lunesDe = (s) => { const d = new Date(`${s}T00:00:00Z`); return sumarDias(s, -((d.getUTCDay() + 6) % 7)); };
const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const textoTurno = (t) => {
  if (!t || t.tipo === "SIN_ASIGNAR") return "—";
  if (t.tipo === "LIBRE") return "LIBRE";
  let s = `${t.hora_inicio} – ${t.hora_fin}`;
  if (t.hora_inicio2) s += ` / ${t.hora_inicio2} – ${t.hora_fin2}`;
  return s;
};

// Estado de puntualidad de una celda (null = no aplica)
function puntualidad(t, fecha, hoy, tolerancia, conUsuario) {
  if (!t || t.tipo !== "TURNO" || !t.hora_inicio || fecha > hoy) return null;
  if (!conUsuario) return { k: "nouser", t: "Sin usuario ERP", c: "#6B7280", bg: "#F3F4F6" };
  const inicio = aMin(t.hora_inicio);
  if (t.ingreso) {
    const dif = aMin(t.ingreso) - inicio;
    return dif <= tolerancia
      ? { k: "ok", t: `✓ ${t.ingreso}`, c: "#065F46", bg: "#D1FAE5" }
      : { k: "tarde", t: `⚠ +${dif} min (${t.ingreso})`, c: "#92400E", bg: "#FEF3C7", dif };
  }
  if (fecha === hoy) {
    const ahora = new Date(); const minAhora = ahora.getHours() * 60 + ahora.getMinutes();
    if (minAhora <= inicio + tolerancia) return null;
  }
  return { k: "falta", t: "✗ Sin marcar", c: "#991B1B", bg: "#FEE2E2" };
}

// ── Lectura del Excel ──────────────────────────────────────────────────────
function leerHoja(wb, nombre) {
  const ws = wb.Sheets[nombre];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: null });
  if (!filas.length) throw new Error("La hoja está vacía");
  const cab = filas[0].map((c) => sinTildes(c));
  const iAsesor = cab.findIndex((c) => c === "ASESOR");
  const iSup = cab.findIndex((c) => c === "SUPERVISOR");
  if (iAsesor < 0) throw new Error("No encuentro la columna ASESOR en la primera fila");
  const colsDia = cab.map((c, i) => (DIAS_EXCEL.some((d) => c.startsWith(d)) ? i : -1)).filter((i) => i >= 0);
  if (!colsDia.length) throw new Error("No encuentro columnas de días (LUNES 28, MARTES 29...)");
  if (!cab[colsDia[0]].startsWith("LUNES")) throw new Error("La primera columna de días debe ser un LUNES");
  const diaNum = parseInt((cab[colsDia[0]].match(/\d+/) || [])[0], 10);
  const asesores = filas.slice(1)
    .filter((f) => f[iAsesor] && String(f[iAsesor]).trim())
    .map((f) => ({
      asesor: String(f[iAsesor]).trim(),
      supervisor: iSup >= 0 && f[iSup] ? String(f[iSup]).trim() : "",
      celdas: colsDia.map((i) => (f[i] === null || f[i] === undefined ? null : String(f[i]).trim())),
    }));
  return { asesores, dias: colsDia.length, diaNum, primeraCab: filas[0][colsDia[0]] };
}

// Lunes cuyo día del mes = diaNum, el más cercano a hoy
function inferirLunes(diaNum) {
  if (!diaNum) return lunesDe(hoyLocal());
  const hoy = new Date(`${hoyLocal()}T00:00:00Z`);
  let mejor = null;
  for (let k = -26; k <= 8; k++) {
    const l = sumarDias(lunesDe(hoyLocal()), k * 7);
    if (Number(l.slice(8, 10)) !== diaNum) continue;
    const dist = Math.abs(new Date(`${l}T00:00:00Z`) - hoy);
    if (!mejor || dist < mejor.dist) mejor = { l, dist };
  }
  return mejor ? mejor.l : lunesDe(hoyLocal());
}

// ── Estilos ────────────────────────────────────────────────────────────────
const card = { background: "#fff", border: "1px solid #E5E7EB", borderRadius: 14, padding: 16, marginBottom: 16 };
const btn = (bg = O, c = "#fff") => ({ background: bg, color: c, border: "none", borderRadius: 8, padding: "8px 14px", fontWeight: 700, cursor: "pointer", fontSize: 13 });
const sel = { border: "1px solid #D1D5DB", borderRadius: 8, padding: "6px 8px", fontSize: 13, background: "#fff" };

export default function Horarios() {
  const token = localStorage.getItem("token");
  const [EMPRESA, setEmpresa] = useState(empresaSesion);
  const elegirEmpresa = useMemo(puedeElegirEmpresa, []);
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" }), [token]);

  const [lunes, setLunes] = useState(lunesDe(hoyLocal()));
  const [semanas, setSemanas] = useState([]);
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [filtroSup, setFiltroSup] = useState("");
  const [busca, setBusca] = useState("");
  const [cambios, setCambios] = useState({}); // "clave|fecha" -> turno editado
  const [editando, setEditando] = useState(null); // { fila, fecha, turno }
  const [guardando, setGuardando] = useState(false);
  const [verCarga, setVerCarga] = useState(false);
  const [verAtrasos, setVerAtrasos] = useState(false);
  const puedeVerAtrasos = useMemo(puedeVerReporteAtrasos, []);
  const puedeDescargar = useMemo(puedeDescargarHorarios, []);
  const [descargando, setDescargando] = useState(false);

  const cargarSemanas = useCallback(() => {
    fetch(`${API}/api/horarios/semanas?empresa=${EMPRESA}`, { headers })
      .then((r) => r.json()).then((j) => j.success && setSemanas(j.data)).catch(() => {});
  }, [headers, EMPRESA]);

  const cargarSemana = useCallback(async (l) => {
    setCargando(true); setError("");
    try {
      const r = await fetch(`${API}/api/horarios/semana?empresa=${EMPRESA}&lunes=${l}`, { headers });
      const j = await r.json();
      if (!j.success) throw new Error(j.error || "Error al cargar");
      setDatos(j.data); setCambios({});
    } catch (e) { setError(e.message); }
    finally { setCargando(false); }
  }, [headers, EMPRESA]);

  useEffect(() => { cargarSemanas(); }, [cargarSemanas]);
  useEffect(() => { cargarSemana(lunes); }, [lunes, cargarSemana]);

  const nCambios = Object.keys(cambios).length;
  const cambiarEmpresa = (e) => {
    if (e === EMPRESA) return;
    if (nCambios && !window.confirm("Tienes cambios sin guardar. ¿Descartarlos?")) return;
    setDatos(null); setSemanas([]); setFiltroSup(""); setVerCarga(false); setEmpresa(e);
  };
  const irSemana = (n) => {
    if (nCambios && !window.confirm("Tienes cambios sin guardar. ¿Descartarlos?")) return;
    setLunes(sumarDias(lunes, n * 7));
  };

  const turnoDe = (fila, fecha) => cambios[`${fila.asesor_clave}|${fecha}`] || fila.dias[fecha] || null;

  const supervisores = useMemo(() => [...new Set((datos?.filas || []).map((f) => f.supervisor).filter(Boolean))].sort(), [datos]);
  // Orden por hora de ingreso del día de referencia (hoy si cae en la semana, si no el lunes):
  // 08:00, 08:30, 10:30, tarde... y al final LIBRE y sin turno. Empate: por nombre.
  const diaOrden = datos ? (datos.dias.includes(datos.hoy) ? datos.hoy : datos.dias[0]) : null;
  const filas = useMemo(() => {
    const llave = (f) => {
      const t = f.dias[diaOrden];
      if (t?.tipo === "TURNO" && t.hora_inicio) return aMin(t.hora_inicio);
      return t?.tipo === "LIBRE" ? 10000 : 10001;
    };
    return (datos?.filas || [])
      .filter((f) => (!filtroSup || f.supervisor === filtroSup) && (!busca || sinTildes(f.asesor).includes(sinTildes(busca))))
      .sort((x, y) => llave(x) - llave(y) || x.asesor.localeCompare(y.asesor));
  }, [datos, filtroSup, busca, diaOrden]);

  // Alertas del día (solo quien ve a todos)
  const alertasHoy = useMemo(() => {
    if (!datos?.ve_todo || !datos.dias.includes(datos.hoy)) return null;
    const tarde = [], falta = [];
    for (const f of filas) {
      const p = puntualidad(f.dias[datos.hoy], datos.hoy, datos.hoy, datos.tolerancia_min, !!f.usuario_id);
      if (p?.k === "tarde") tarde.push({ f, p });
      if (p?.k === "falta") falta.push({ f, p });
    }
    return { tarde, falta };
  }, [datos, filas]);

  const guardar = async () => {
    setGuardando(true); setError(""); setAviso("");
    try {
      const lista = Object.entries(cambios).map(([k, t]) => {
        const [clave, fecha] = k.split("|");
        const fila = datos.filas.find((f) => f.asesor_clave === clave);
        return { asesor_clave: clave, asesor: fila?.asesor, supervisor: fila?.supervisor, fecha, ...t };
      });
      const r = await fetch(`${API}/api/horarios/cambios`, { method: "PUT", headers, body: JSON.stringify({ empresa: EMPRESA, cambios: lista }) });
      const j = await r.json();
      if (!j.success) throw new Error(j.error || "No se pudo guardar");
      setAviso(`✅ ${j.data.guardados} cambio(s) guardado(s)`);
      await cargarSemana(lunes);
    } catch (e) { setError(e.message); }
    finally { setGuardando(false); }
  };

  const descargarExcel = async () => {
    setDescargando(true); setError(""); setAviso("");
    try {
      const empresas = ["NOVONET", "VELSA"];
      const respuestas = await Promise.all(empresas.map(async (empresa) => {
        const respuesta = await fetch(`${API}/api/horarios/semana?empresa=${empresa}&lunes=${lunes}`, { headers });
        const json = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok || !json.success) throw new Error(json.error || `No se pudieron cargar los horarios de ${empresa}`);
        return json.data;
      }));

      const libro = XLSX.utils.book_new();
      respuestas.forEach((semana, indice) => {
        const filasExcel = (semana.filas || []).map((fila) => {
          const registro = { Asesor: fila.asesor, Supervisor: fila.supervisor || "" };
          semana.dias.forEach((fecha, diaIndice) => {
            const turno = fila.dias?.[fecha];
            const encabezado = `${DIAS_CORTOS[diaIndice]} ${fecha}`;
            registro[encabezado] = textoTurno(turno);
            registro[`${encabezado} · Modalidad`] = turno?.modalidad || "";
          });
          return registro;
        });
        const hoja = XLSX.utils.json_to_sheet(filasExcel);
        hoja["!cols"] = [
          { wch: 38 }, { wch: 24 },
          ...semana.dias.flatMap(() => [{ wch: 22 }, { wch: 16 }]),
        ];
        XLSX.utils.book_append_sheet(libro, hoja, empresas[indice]);
      });

      XLSX.writeFile(libro, `Horarios_NOVONET_VELSA_${lunes}_al_${sumarDias(lunes, 6)}.xlsx`);
      setAviso("✅ Excel de horarios NOVONET y VELSA generado correctamente");
    } catch (e) {
      setError(e.message || "No se pudo generar el Excel de horarios");
    } finally {
      setDescargando(false);
    }
  };

  return (
    <div style={{ padding: 16, maxWidth: 1400, margin: "0 auto", fontFamily: "inherit" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, color: "#111827" }}>⏰ Horarios {EMPRESA}</h1>
        {elegirEmpresa && ["NOVONET", "VELSA"].map((e) => (
          <button key={e} style={btn(EMPRESA === e ? O : OP, EMPRESA === e ? "#fff" : O)} onClick={() => cambiarEmpresa(e)}>{e}</button>
        ))}
        {datos?.puede_cargar && (
          <button style={btn(verCarga ? "#374151" : O)} onClick={() => setVerCarga((v) => !v)}>
            {verCarga ? "Cerrar carga" : "📤 Cargar Excel"}
          </button>
        )}
        {puedeDescargar && (
          <button style={btn("#047857")} onClick={descargarExcel} disabled={descargando}>
            {descargando ? "Generando Excel…" : "⬇ Descargar Excel"}
          </button>
        )}
        {puedeVerAtrasos && datos?.ve_todo && (
          <button style={btn(verAtrasos ? "#374151" : "#B45309")} onClick={() => setVerAtrasos((v) => !v)}>
            {verAtrasos ? "Cerrar reporte" : "📋 Reporte de atrasos"}
          </button>
        )}
      </div>

      {verCarga && datos?.puede_cargar && (
        <PanelCarga headers={headers} empresa={EMPRESA} onCargado={(desde) => { cargarSemanas(); setVerCarga(false); setLunes(desde); cargarSemana(desde); }} />
      )}

      {/* Navegación de semana */}
      <div style={{ ...card, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <button style={btn(OP, O)} onClick={() => irSemana(-1)}>◀</button>
        <div style={{ fontWeight: 800, fontSize: 15 }}>
          Semana {datos ? `${fmtFecha(datos.lunes)} al ${fmtFecha(datos.domingo)}` : "…"}
        </div>
        <button style={btn(OP, O)} onClick={() => irSemana(1)}>▶</button>
        <button style={btn("#F3F4F6", "#111827")} onClick={() => { if (!nCambios || window.confirm("¿Descartar cambios?")) setLunes(lunesDe(hoyLocal())); }}>Hoy</button>
        {semanas.length > 0 && (
          <select style={sel} value={semanas.includes(lunes) ? lunes : ""} onChange={(e) => e.target.value && (!nCambios || window.confirm("¿Descartar cambios?")) && setLunes(e.target.value)}>
            <option value="">Semanas cargadas…</option>
            {semanas.map((s) => <option key={s} value={s}>{fmtFecha(s)} al {fmtFecha(sumarDias(s, 6))} ({s.slice(0, 4)})</option>)}
          </select>
        )}
        {datos?.ve_todo && (
          <>
            <select style={sel} value={filtroSup} onChange={(e) => setFiltroSup(e.target.value)}>
              <option value="">Todos los supervisores</option>
              {supervisores.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input style={{ ...sel, minWidth: 160 }} placeholder="Buscar asesor…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </>
        )}
        <div style={{ flex: 1 }} />
        {datos?.puede_editar && (
          <>
            {nCambios > 0 && <button style={btn("#F3F4F6", "#111827")} onClick={() => setCambios({})}>Descartar</button>}
            <button style={{ ...btn(nCambios ? O : "#D1D5DB"), cursor: nCambios ? "pointer" : "default" }} disabled={!nCambios || guardando} onClick={guardar}>
              {guardando ? "Guardando…" : `💾 Guardar cambios${nCambios ? ` (${nCambios})` : ""}`}
            </button>
          </>
        )}
      </div>

      {error && <div style={{ ...card, background: "#FEE2E2", color: "#991B1B", borderColor: "#FCA5A5" }}>{error}</div>}
      {aviso && <div style={{ ...card, background: "#D1FAE5", color: "#065F46", borderColor: "#6EE7B7" }}>{aviso}</div>}

      {verAtrasos && puedeVerAtrasos && datos?.ve_todo && (
        <ReporteAtrasos datos={datos} filas={filas} empresa={EMPRESA} headers={headers} />
      )}

      {/* Alertas de hoy vs NOVONET ACCESS */}
      {alertasHoy && (alertasHoy.tarde.length > 0 || alertasHoy.falta.length > 0) && (
        <div style={{ ...card, borderColor: OB, background: OP }}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>
            🚨 Hoy vs NOVONET ACCESS: {alertasHoy.tarde.length} tarde · {alertasHoy.falta.length} sin marcar
            <span style={{ fontWeight: 400, fontSize: 12, color: "#6B7280" }}> (tolerancia {datos.tolerancia_min} min)</span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[...alertasHoy.falta, ...alertasHoy.tarde].map(({ f, p }) => (
              <span key={f.asesor_clave} style={{ background: p.bg, color: p.c, borderRadius: 999, padding: "3px 10px", fontSize: 12, fontWeight: 700 }}>
                {f.asesor} · {f.dias[datos.hoy].hora_inicio} · {p.t}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Grilla */}
      <div style={{ ...card, padding: 0, overflowX: "auto" }}>
        {cargando ? (
          <div style={{ padding: 30, textAlign: "center", color: "#6B7280" }}>Cargando…</div>
        ) : !filas.length ? (
          <div style={{ padding: 30, textAlign: "center", color: "#6B7280" }}>
            {datos?.ve_todo ? "No hay horarios cargados para esta semana." : "Aún no tienes horario asignado para esta semana."}
          </div>
        ) : (
          <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%", fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ position: "sticky", left: 0, zIndex: 2, background: "#111827", color: "#fff", padding: 10, textAlign: "left", minWidth: 190 }}>Asesor</th>
                {datos.dias.map((d, i) => (
                  <th key={d} style={{ background: d === datos.hoy ? O : "#111827", color: "#fff", padding: 10, minWidth: 128 }}>
                    {DIAS_CORTOS[i]} {fmtFecha(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((f, idx) => (
                <tr key={f.asesor_clave} style={{ background: idx % 2 ? "#FAFAFA" : "#fff" }}>
                  <td style={{ position: "sticky", left: 0, zIndex: 1, background: idx % 2 ? "#FAFAFA" : "#fff", padding: "8px 10px", borderBottom: "1px solid #F3F4F6", borderRight: "1px solid #E5E7EB" }}>
                    <div style={{ fontWeight: 700, color: "#111827" }}>{f.asesor}</div>
                    {f.supervisor && <div style={{ color: "#6B7280", fontSize: 11 }}>Sup. {f.supervisor}</div>}
                  </td>
                  {datos.dias.map((d) => {
                    const t = turnoDe(f, d);
                    const sucio = !!cambios[`${f.asesor_clave}|${d}`];
                    const mod = MODALIDAD_UI[t?.modalidad || ""] || MODALIDAD_UI[""];
                    const p = puntualidad(t, d, datos.hoy, datos.tolerancia_min, !!f.usuario_id);
                    return (
                      <td key={d}
                        onClick={() => datos.puede_editar && setEditando({ fila: f, fecha: d, turno: t })}
                        title={t?.texto_original ? `Excel: ${t.texto_original}` : ""}
                        style={{
                          padding: 6, borderBottom: "1px solid #F3F4F6", textAlign: "center", verticalAlign: "top",
                          cursor: datos.puede_editar ? "pointer" : "default",
                          background: sucio ? "#FFEDD5" : d === datos.hoy ? "#FFFBF5" : undefined,
                          outline: sucio ? `2px solid ${O}` : "none", outlineOffset: -2,
                        }}>
                        <div style={{ fontWeight: 700, color: t?.tipo === "LIBRE" ? "#9CA3AF" : "#111827" }}>{textoTurno(t)}</div>
                        {t?.tipo === "TURNO" && t.modalidad && (
                          <span style={{ display: "inline-block", marginTop: 3, background: mod.bg, color: mod.c, borderRadius: 999, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}>{mod.t}</span>
                        )}
                        {p && !sucio && (
                          <div style={{ marginTop: 4, background: p.bg, color: p.c, borderRadius: 6, padding: "2px 4px", fontSize: 10, fontWeight: 700 }}>{p.t}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {datos?.puede_editar && filas.length > 0 && (
        <div style={{ color: "#6B7280", fontSize: 12 }}>Toca una celda para cambiar el turno. Los cambios quedan en naranja hasta que pulses <b>Guardar cambios</b>.</div>
      )}

      {editando && (
        <EditorTurno
          {...editando}
          onCerrar={() => setEditando(null)}
          onAplicar={(t) => {
            setCambios((c) => ({ ...c, [`${editando.fila.asesor_clave}|${editando.fecha}`]: t }));
            setEditando(null); setAviso("");
          }}
        />
      )}
    </div>
  );
}

// ── Editor de una celda (modal) ────────────────────────────────────────────
function EditorTurno({ fila, fecha, turno, onCerrar, onAplicar }) {
  const [tipo, setTipo] = useState(turno?.tipo || "SIN_ASIGNAR");
  const [ini, setIni] = useState(turno?.hora_inicio || "08:00");
  const [fin, setFin] = useState(turno?.hora_fin || "15:00");
  const [dos, setDos] = useState(!!turno?.hora_inicio2);
  const [ini2, setIni2] = useState(turno?.hora_inicio2 || "17:00");
  const [fin2, setFin2] = useState(turno?.hora_fin2 || "20:00");
  const [modalidad, setModalidad] = useState(turno?.modalidad || "");

  // Si la hora vino del Excel fuera del corte de 30 min, se muestra igual
  const opciones = (v) => (HORAS.includes(v) ? HORAS : [v, ...HORAS]);
  let err = "";
  if (tipo === "TURNO") {
    if (aMin(fin) <= aMin(ini)) err = "La hora de fin debe ser mayor que la de inicio";
    else if (dos && (aMin(fin2) <= aMin(ini2) || aMin(ini2) < aMin(fin))) err = "El 2do bloque debe ir después del 1ro";
  }
  const aplicar = () => {
    if (err) return;
    onAplicar(tipo === "TURNO"
      ? { tipo, hora_inicio: ini, hora_fin: fin, hora_inicio2: dos ? ini2 : null, hora_fin2: dos ? fin2 : null, modalidad: modalidad || null }
      : { tipo, hora_inicio: null, hora_fin: null, hora_inicio2: null, hora_fin2: null, modalidad: null });
  };
  const fila2 = { display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" };

  return (
    <div onClick={onCerrar} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.4)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 14, padding: 18, width: "100%", maxWidth: 380 }}>
        <div style={{ fontWeight: 800, fontSize: 15 }}>{fila.asesor}</div>
        <div style={{ color: "#6B7280", fontSize: 12, marginBottom: 12 }}>
          {DIAS_CORTOS[(new Date(`${fecha}T00:00:00Z`).getUTCDay() + 6) % 7]} {fmtFecha(fecha)}
          {turno?.texto_original ? ` · Excel: ${turno.texto_original}` : ""}
        </div>

        <div style={fila2}>
          {[["TURNO", "Turno"], ["LIBRE", "Libre"], ["SIN_ASIGNAR", "Sin asignar"]].map(([k, t]) => (
            <button key={k} onClick={() => setTipo(k)} style={btn(tipo === k ? O : "#F3F4F6", tipo === k ? "#fff" : "#111827")}>{t}</button>
          ))}
        </div>

        {tipo === "TURNO" && (
          <>
            <div style={fila2}>
              <span style={{ width: 54, fontSize: 12 }}>Bloque 1</span>
              <select style={sel} value={ini} onChange={(e) => setIni(e.target.value)}>{opciones(ini).map((h) => <option key={h}>{h}</option>)}</select>
              <span>a</span>
              <select style={sel} value={fin} onChange={(e) => setFin(e.target.value)}>{opciones(fin).map((h) => <option key={h}>{h}</option>)}</select>
            </div>
            {dos ? (
              <div style={fila2}>
                <span style={{ width: 54, fontSize: 12 }}>Bloque 2</span>
                <select style={sel} value={ini2} onChange={(e) => setIni2(e.target.value)}>{opciones(ini2).map((h) => <option key={h}>{h}</option>)}</select>
                <span>a</span>
                <select style={sel} value={fin2} onChange={(e) => setFin2(e.target.value)}>{opciones(fin2).map((h) => <option key={h}>{h}</option>)}</select>
                <button style={btn("#F3F4F6", "#991B1B")} onClick={() => setDos(false)}>✕</button>
              </div>
            ) : (
              <button style={{ ...btn("#F3F4F6", "#111827"), marginBottom: 10 }} onClick={() => setDos(true)}>+ 2do bloque (turno partido)</button>
            )}
            <div style={fila2}>
              <span style={{ width: 54, fontSize: 12 }}>Modalidad</span>
              <select style={sel} value={modalidad} onChange={(e) => setModalidad(e.target.value)}>
                {Object.entries(MODALIDAD_UI).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}
              </select>
            </div>
          </>
        )}

        {err && <div style={{ color: "#991B1B", fontSize: 12, marginBottom: 8 }}>{err}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
          <button style={btn("#F3F4F6", "#111827")} onClick={onCerrar}>Cancelar</button>
          <button style={{ ...btn(err ? "#D1D5DB" : O), cursor: err ? "default" : "pointer" }} disabled={!!err} onClick={aplicar}>Aplicar</button>
        </div>
      </div>
    </div>
  );
}

// ── Carga del Excel ────────────────────────────────────────────────────────
function PanelCarga({ headers, empresa: EMPRESA, onCargado }) {
  const [wb, setWb] = useState(null);
  const [archivo, setArchivo] = useState("");
  const [hoja, setHoja] = useState("");
  const [info, setInfo] = useState(null);
  const [fechaInicio, setFechaInicio] = useState("");
  const [sobrescribir, setSobrescribir] = useState(false);
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);

  const elegirHoja = (libro, nombre) => {
    setHoja(nombre); setError(""); setInfo(null);
    try {
      const i = leerHoja(libro, nombre);
      setInfo(i); setFechaInicio(inferirLunes(i.diaNum));
    } catch (e) { setError(e.message); }
  };

  const abrir = async (file) => {
    if (!file) return;
    setArchivo(file.name); setResultado(null); setError("");
    try {
      const libro = XLSX.read(await file.arrayBuffer(), { type: "array" });
      setWb(libro);
      elegirHoja(libro, libro.SheetNames[libro.SheetNames.length - 1]); // la última suele ser la vigente
    } catch (e) { setError("No se pudo leer el archivo: " + e.message); }
  };

  const esLunes = fechaInicio && new Date(`${fechaInicio}T00:00:00Z`).getUTCDay() === 1;

  const enviar = async () => {
    setEnviando(true); setError("");
    try {
      const r = await fetch(`${API}/api/horarios/cargar`, {
        method: "POST", headers,
        body: JSON.stringify({ empresa: EMPRESA, fecha_inicio: fechaInicio, sobrescribir_manuales: sobrescribir, filas: info.asesores }),
      });
      const j = await r.json();
      if (!j.success) throw new Error(j.error || "Error al cargar");
      setResultado(j.data);
    } catch (e) { setError(e.message); }
    finally { setEnviando(false); }
  };

  return (
    <div style={{ ...card, borderColor: OB }}>
      <div style={{ fontWeight: 800, marginBottom: 10 }}>📤 Cargar Excel de horarios ({EMPRESA})</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <input type="file" accept=".xlsx,.xlsm,.xls" onChange={(e) => abrir(e.target.files?.[0])} />
        {wb && (
          <select style={sel} value={hoja} onChange={(e) => elegirHoja(wb, e.target.value)}>
            {wb.SheetNames.map((n) => <option key={n} value={n}>Hoja: {n}</option>)}
          </select>
        )}
      </div>

      {info && (
        <div style={{ marginTop: 12, fontSize: 13 }}>
          <div style={{ marginBottom: 8 }}>
            <b>{info.asesores.length}</b> asesores · <b>{info.dias}</b> días ({Math.ceil(info.dias / 7)} semana/s) en <i>{archivo}</i>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <label>La columna “{info.primeraCab}” es el lunes:</label>
            <input type="date" style={sel} value={fechaInicio} onChange={(e) => setFechaInicio(e.target.value)} />
            {fechaInicio && !esLunes && <span style={{ color: "#991B1B" }}>Esa fecha no es lunes</span>}
            {esLunes && <span style={{ color: "#6B7280" }}>→ hasta {fmtFecha(sumarDias(fechaInicio, info.dias - 1))}/{sumarDias(fechaInicio, info.dias - 1).slice(0, 4)}</span>}
          </div>
          <label style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
            <input type="checkbox" checked={sobrescribir} onChange={(e) => setSobrescribir(e.target.checked)} />
            Sobrescribir también los cambios manuales ya guardados
          </label>
          <button style={{ ...btn(esLunes ? O : "#D1D5DB"), marginTop: 10 }} disabled={!esLunes || enviando} onClick={enviar}>
            {enviando ? "Cargando…" : "Cargar horarios"}
          </button>
        </div>
      )}

      {error && <div style={{ marginTop: 10, color: "#991B1B" }}>{error}</div>}
      {resultado && (
        <div style={{ marginTop: 12, background: "#D1FAE5", color: "#065F46", borderRadius: 10, padding: 12, fontSize: 13 }}>
          ✅ {resultado.asesores} asesores · {resultado.registros} días guardados ({resultado.desde} a {resultado.hasta})
          {resultado.omitidos_por_cambio_manual > 0 && <div>Se respetaron {resultado.omitidos_por_cambio_manual} cambio(s) manual(es).</div>}
          {resultado.sin_usuario_erp.length > 0 && (
            <div style={{ color: "#92400E", marginTop: 6 }}>
              ⚠ Sin usuario en el ERP (no se podrá cruzar con NOVONET ACCESS): {resultado.sin_usuario_erp.join(", ")}
            </div>
          )}
          <button style={{ ...btn(), marginTop: 8 }} onClick={() => onCargado(resultado.desde)}>Ver horarios</button>
        </div>
      )}
    </div>
  );
}

// ── Reporte de atrasos (solo ADMINISTRADOR) ─────────────────────────────────
// Agrupa por hora de entrada: cada turno de la mañana en su propia sección
// (08:00, 08:30, 10:30...) y todo lo que entra desde las 12:00 en "Tarde".
const seccionDe = (hora) => (aMin(hora) >= 12 * 60 ? "TARDE" : hora);
const tituloSeccion = (k) => (k === "TARDE" ? "Tarde (desde 12:00)" : `Entrada ${k}`);

function ReporteAtrasos({ datos, filas, empresa, headers }) {
  const diasPasados = datos.dias.filter((d) => d <= datos.hoy);
  const [dia, setDia] = useState(diasPasados.includes(datos.hoy) ? datos.hoy : "TODOS");
  const [conSinMarcar, setConSinMarcar] = useState(true);
  const [mes, setMes] = useState(datos.lunes.slice(0, 7));
  const [exportandoMes, setExportandoMes] = useState(false);
  const [errorMes, setErrorMes] = useState("");

  const secciones = useMemo(() => {
    const items = [];
    const fechas = dia === "TODOS" ? diasPasados : [dia];
    for (const f of filas) {
      for (const fecha of fechas) {
        const t = f.dias[fecha];
        const p = puntualidad(t, fecha, datos.hoy, datos.tolerancia_min, !!f.usuario_id);
        if (!p || (p.k !== "tarde" && !(conSinMarcar && p.k === "falta"))) continue;
        items.push({ f, t, p, fecha, sec: seccionDe(t.hora_inicio) });
      }
    }
    const mapa = new Map();
    for (const it of items) {
      if (!mapa.has(it.sec)) mapa.set(it.sec, []);
      mapa.get(it.sec).push(it);
    }
    const orden = (k) => (k === "TARDE" ? 24 * 60 : aMin(k));
    return [...mapa.entries()]
      .sort(([a], [b]) => orden(a) - orden(b))
      .map(([k, lista]) => [k, lista.sort((a, b) =>
        a.fecha.localeCompare(b.fecha) || a.t.hora_inicio.localeCompare(b.t.hora_inicio) ||
        (b.p.dif ?? 9999) - (a.p.dif ?? 9999) || a.f.asesor.localeCompare(b.f.asesor))]);
  }, [filas, dia, conSinMarcar, datos]);

  const total = secciones.reduce((n, [, l]) => n + l.length, 0);

  const exportar = () => {
    const rows = [];
    for (const [k, lista] of secciones) {
      for (const { f, t, p, fecha } of lista) {
        rows.push({
          "Sección": tituloSeccion(k),
          Fecha: fmtFecha(fecha),
          Asesor: f.asesor,
          Supervisor: f.supervisor || "",
          "Hora entrada": t.hora_inicio,
          "Hora marcación": t.ingreso || "",
          "Minutos tarde": p.k === "tarde" ? p.dif : "",
          Estado: p.k === "tarde" ? "ATRASO" : "SIN MARCAR",
          Modalidad: t.modalidad || "",
        });
      }
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [{ wch: 20 }, { wch: 8 }, { wch: 36 }, { wch: 16 }, { wch: 12 }, { wch: 14 }, { wch: 13 }, { wch: 12 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Atrasos");
    const sufijo = dia === "TODOS" ? `${datos.lunes}_al_${datos.domingo}` : dia;
    XLSX.writeFile(wb, `Atrasos_${empresa}_${sufijo}.xlsx`);
  };

  const exportarMes = async () => {
    if (!/^\d{4}-\d{2}$/.test(mes)) return;
    setExportandoMes(true);
    setErrorMes("");
    try {
      const primerDia = `${mes}-01`;
      const [anio, numeroMes] = mes.split("-").map(Number);
      const ultimoDia = new Date(Date.UTC(anio, numeroMes, 0)).toISOString().slice(0, 10);
      const limite = ultimoDia < datos.hoy ? ultimoDia : datos.hoy;
      if (primerDia > datos.hoy) throw new Error("No se puede generar un reporte de un mes futuro");

      const lunes = [];
      for (let semana = lunesDe(primerDia); semana <= ultimoDia; semana = sumarDias(semana, 7)) lunes.push(semana);
      const semanas = await Promise.all(lunes.map(async (inicio) => {
        const respuesta = await fetch(`${API}/api/horarios/semana?empresa=${empresa}&lunes=${inicio}`, { headers });
        const json = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok || !json.success) throw new Error(json.error || `No se pudo consultar la semana del ${inicio}`);
        return json.data;
      }));

      const registros = [];
      for (const semana of semanas) {
        for (const f of semana.filas || []) {
          for (const fecha of semana.dias || []) {
            if (fecha < primerDia || fecha > limite) continue;
            const t = f.dias?.[fecha];
            const p = puntualidad(t, fecha, datos.hoy, semana.tolerancia_min ?? datos.tolerancia_min, !!f.usuario_id);
            if (!p || (p.k !== "tarde" && !(conSinMarcar && p.k === "falta"))) continue;
            registros.push({
              Fecha: fecha,
              "Día": new Date(`${fecha}T00:00:00Z`).toLocaleDateString("es-EC", { weekday: "long", timeZone: "UTC" }),
              Asesor: f.asesor,
              Supervisor: f.supervisor || "",
              "Hora entrada": t.hora_inicio,
              "Hora marcación": t.ingreso || "",
              "Minutos tarde": p.k === "tarde" ? p.dif : "",
              Estado: p.k === "tarde" ? "ATRASO" : "SIN MARCAR",
              Modalidad: t.modalidad || "",
              Empresa: empresa,
            });
          }
        }
      }
      registros.sort((a, b) => a.Fecha.localeCompare(b.Fecha) || a["Hora entrada"].localeCompare(b["Hora entrada"]) || a.Asesor.localeCompare(b.Asesor));
      const hoja = XLSX.utils.json_to_sheet(registros);
      hoja["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 36 }, { wch: 22 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 15 }, { wch: 12 }];
      const libro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(libro, hoja, "Atrasos del mes");
      XLSX.writeFile(libro, `Atrasos_${empresa}_${mes}.xlsx`);
    } catch (error) {
      setErrorMes(error.message || "No se pudo generar el reporte mensual");
    } finally {
      setExportandoMes(false);
    }
  };

  const th = { textAlign: "left", padding: "6px 10px", fontSize: 12, color: "#6B7280", borderBottom: "1px solid #E5E7EB" };
  const td = { padding: "6px 10px", fontSize: 13, borderBottom: "1px solid #F3F4F6" };

  return (
    <div style={{ ...card, borderColor: "#FCD34D" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>📋 Reporte de atrasos · {total}</div>
        <select style={sel} value={dia} onChange={(e) => setDia(e.target.value)}>
          <option value="TODOS">Toda la semana (hasta hoy)</option>
          {diasPasados.map((d, i) => <option key={d} value={d}>{DIAS_CORTOS[datos.dias.indexOf(d)] ?? i} {fmtFecha(d)}</option>)}
        </select>
        <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={conSinMarcar} onChange={(e) => setConSinMarcar(e.target.checked)} /> Incluir sin marcar
        </label>
        <button style={btn("#065F46")} onClick={exportar} disabled={!total}>⬇ Exportar Excel</button>
        <span style={{ width: 1, height: 28, background: "#E5E7EB" }} />
        <input type="month" style={sel} value={mes} max={datos.hoy.slice(0, 7)} onChange={(e) => setMes(e.target.value)} />
        <button style={btn("#1D4ED8")} onClick={exportarMes} disabled={exportandoMes || !mes}>
          {exportandoMes ? "Generando mes…" : "⬇ Descargar mes"}
        </button>
        <span style={{ fontSize: 12, color: "#6B7280" }}>Tolerancia {datos.tolerancia_min} min</span>
      </div>

      {errorMes && <div style={{ marginBottom: 10, color: "#991B1B", fontSize: 13, fontWeight: 600 }}>{errorMes}</div>}

      {!total && <div style={{ color: "#6B7280", fontSize: 13 }}>Sin atrasos para el periodo elegido. 🎉</div>}

      {secciones.map(([k, lista]) => (
        <div key={k} style={{ marginBottom: 14 }}>
          <div style={{ background: OP, color: O, fontWeight: 800, padding: "6px 10px", borderRadius: 8, marginBottom: 4 }}>
            {tituloSeccion(k)} · {lista.length}
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Fecha</th><th style={th}>Asesor</th><th style={th}>Supervisor</th>
                <th style={th}>Entrada</th><th style={th}>Marcó</th><th style={th}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {lista.map(({ f, t, p, fecha }) => (
                <tr key={`${f.asesor_clave}|${fecha}`}>
                  <td style={td}>{fmtFecha(fecha)}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{f.asesor}</td>
                  <td style={td}>{f.supervisor || "—"}</td>
                  <td style={td}>{t.hora_inicio}</td>
                  <td style={td}>{t.ingreso || "—"}</td>
                  <td style={td}>
                    <span style={{ background: p.bg, color: p.c, borderRadius: 999, padding: "2px 10px", fontSize: 12, fontWeight: 700 }}>
                      {p.k === "tarde" ? `+${p.dif} min` : "Sin marcar"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
