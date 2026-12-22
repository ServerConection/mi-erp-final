import { useEffect, useState, useMemo, useRef } from "react";
import * as XLSX from "xlsx";
import { StripCard, BarProgress, PctKpiCard } from "../components/kpi";
import { fetchConSesion } from "../utils/sesion";
import RegularizacionesAsesor from "../components/regularizaciones/RegularizacionesAsesor";
import { registrarFiltrosModulo, usarAuditoriaModulo } from '../utils/registrarAccesoModulo.js';

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
const getFechaHoyEcuador = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });

const getPrimerDiaMes = () => {
  const d = new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Guayaquil" })
  );
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

const pct = (v, meta) =>
  Math.min(Math.round((Number(v || 0) / meta) * 100), 100);

const initials = (n) =>
  (n || "?")
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("");

// ─────────────────────────────────────────────────────────────────────────────
// METAS MENSUALES — ajusta según Velsa
// ─────────────────────────────────────────────────────────────────────────────
const METAS = {
  gestionables: 200,
  ingresos_crm: 80,
  ingresos_jot: 65,
  activas:       60,
};

// ─────────────────────────────────────────────────────────────────────────────
// PILL COLOR — estados Netlife Velsa
// ─────────────────────────────────────────────────────────────────────────────
const PILL_CONFIG = {
  ACTIVO:                  { bg: "#dcfce7", color: "#166534", border: "#86efac" },
  PRESERVICIO:             { bg: "#dbeafe", color: "#1e40af", border: "#93c5fd" },
  RECHAZADO:               { bg: "#fee2e2", color: "#991b1b", border: "#fca5a5" },
  ASIGNADO:                { bg: "#fef9c3", color: "#854d0e", border: "#fde047" },
  "FUERA DE COBERTURA":    { bg: "#f3f4f6", color: "#6b7280", border: "#d1d5db" },
  "DESISTE DEL SERVICIO":  { bg: "#fef9c3", color: "#92400e", border: "#fcd34d" },
  "SIN ESTADO":            { bg: "#f8fafc", color: "#94a3b8", border: "#e2e8f0" },
};
const pillStyle = (e) => PILL_CONFIG[e] || PILL_CONFIG["SIN ESTADO"];

// Formatea celdas de las tablas genéricas (Ventas activas / Detalle Jotform /
// Por regularizar): fechas ISO (AAAA-MM-DD...) -> DD/MM/AAAA, y nombres de
// asesor/supervisor -> Formato Título, para que se vean consistentes con el
// resto del panel. No modifica el dato real, solo cómo se muestra en pantalla.
// Mismo helper que VistaAsesor.jsx (NOVONET).
const formatCellValue = (key, value) => {
  if (value === null || value === undefined || value === "") return "—";
  if (/FECHA/i.test(key) && typeof value === "string") {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  if ((key === "ASESOR" || key === "SUPERVISOR_ASIGNADO") && typeof value === "string") {
    return value
      .toLowerCase()
      .split(" ")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }
  return value;
};

// ─────────────────────────────────────────────────────────────────────────────
// MODAL DETALLE CLIENTE — campos de Velsa (queryJotform del controller)
// ─────────────────────────────────────────────────────────────────────────────
function ClienteModal({ cliente, onClose }) {
  if (!cliente) return null;

  const LABELS = {
    FECHA_CREACION_JOT:   "Fecha registro Jot",
    ID_CRM:               "ID CRM",
    ESTADO_NETLIFE:       "Estado Netlife",
    FECHA_ACTIVACION:     "Fecha activación",
    NOVEDADES_ATC:        "Cláusulas / Novedades",
    ESTADO_REGULARIZACION:"Estado regularización",
    MOTIVO_REGULARIZAR:   "Motivo regularización",
    FORMA_PAGO:           "Forma de pago",
    ASESOR:               "Asesor",
    SUPERVISOR_ASIGNADO:  "Supervisor",
    TELF:                 "Teléfono",
    LOGIN:                "Login Netlife",
    CIUDAD:               "Ciudad",
    TERCERA_EDAD:         "Aplica descuento",
    ETAPA_CRM:            "Etapa CRM",
  };

  const estadoStyle = pillStyle(cliente.ESTADO_NETLIFE || "SIN ESTADO");

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 1000,
        background: "rgba(15,23,42,0.55)",
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff", borderRadius: 20,
          border: "1px solid #e2e8f0",
          width: "100%", maxWidth: 540,
          maxHeight: "85vh", overflowY: "auto",
          boxShadow: "0 24px 60px rgba(0,0,0,.15)",
          animation: "modalIn .18s ease-out",
        }}
      >
        {/* Header */}
        <div style={{
          padding: "18px 20px 14px", borderBottom: "1px solid #f1f5f9",
          display: "flex", justifyContent: "space-between", alignItems: "center",
          position: "sticky", top: 0, background: "#fff", zIndex: 1,
          borderRadius: "20px 20px 0 0",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{
              width: 42, height: 42, borderRadius: "50%",
              background: "#fdf4ff", border: "2px solid #a855f7",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 14, fontWeight: 800, color: "#9333ea", flexShrink: 0,
            }}>
              {initials(cliente.ASESOR || cliente.ASESOR_RESPONSABLE_BITRIX || "?")}
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a",
                textTransform: "uppercase", letterSpacing: ".02em" }}>
                {cliente.ASESOR || cliente.ASESOR_RESPONSABLE_BITRIX || "—"}
              </div>
              <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>
                {cliente.SUPERVISOR_ASIGNADO || "Sin supervisor"}
                {cliente.CIUDAD ? ` · ${cliente.CIUDAD}` : ""}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{
              fontSize: 10, fontWeight: 700, padding: "4px 10px", borderRadius: 20,
              textTransform: "uppercase", letterSpacing: ".05em",
              background: estadoStyle.bg, color: estadoStyle.color,
              border: `1px solid ${estadoStyle.border}`,
            }}>
              {cliente.ESTADO_NETLIFE || "SIN ESTADO"}
            </span>
            <button
              onClick={onClose}
              style={{
                width: 30, height: 30, borderRadius: "50%",
                background: "#f8fafc", border: "1px solid #e2e8f0",
                cursor: "pointer", fontSize: 14, color: "#64748b",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontWeight: 700, transition: "background .15s",
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = "#fee2e2"}
              onMouseLeave={(e) => e.currentTarget.style.background = "#f8fafc"}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Cuerpo */}
        <div style={{ padding: "16px 20px 20px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {Object.entries(LABELS).map(([key, label]) => {
              const val = cliente[key];
              if (!val && val !== 0) return null;
              const fullWidth = ["NOVEDADES_ATC", "MOTIVO_REGULARIZAR", "TERCERA_EDAD"].includes(key);
              return (
                <div key={key} style={{
                  background: "#f8fafc", borderRadius: 10,
                  border: "1px solid #f1f5f9", padding: "10px 12px",
                  gridColumn: fullWidth ? "1 / -1" : "auto",
                }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8",
                    textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 4 }}>
                    {label}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a",
                    wordBreak: "break-word", lineHeight: 1.3 }}>
                    {String(val)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Campos extra no mapeados */}
          {Object.entries(cliente)
            .filter(([k]) => !Object.keys(LABELS).includes(k))
            .filter(([, v]) => v !== null && v !== undefined && v !== "")
            .length > 0 && (
            <div style={{ marginTop: 12, borderTop: "1px solid #f1f5f9", paddingTop: 12 }}>
              <div style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8",
                textTransform: "uppercase", letterSpacing: ".1em", marginBottom: 8 }}>
                Datos adicionales
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {Object.entries(cliente)
                  .filter(([k]) => !Object.keys(LABELS).includes(k))
                  .filter(([, v]) => v !== null && v !== undefined && v !== "")
                  .map(([k, v]) => (
                    <div key={k} style={{
                      background: "#f8fafc", borderRadius: 8,
                      border: "1px solid #f1f5f9", padding: "8px 10px",
                    }}>
                      <div style={{ fontSize: 8, fontWeight: 700, color: "#cbd5e1",
                        textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 3 }}>
                        {k}
                      </div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "#475569",
                        wordBreak: "break-word" }}>
                        {String(v)}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{
          padding: "12px 20px", borderTop: "1px solid #f1f5f9",
          display: "flex", justifyContent: "space-between", alignItems: "center",
          background: "#f8fafc", borderRadius: "0 0 20px 20px",
        }}>
          <span style={{ fontSize: 9, color: "#cbd5e1", fontWeight: 700,
            textTransform: "uppercase", letterSpacing: ".1em" }}>
            ID CRM: {cliente.ID_CRM || "—"}
          </span>
          <button
            onClick={onClose}
            style={{
              background: "#a855f7", color: "#fff", border: "none",
              borderRadius: 8, padding: "7px 18px", fontSize: 10,
              fontWeight: 800, cursor: "pointer", textTransform: "uppercase",
              letterSpacing: ".06em", transition: "background .15s",
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = "#9333ea"}
            onMouseLeave={(e) => e.currentTarget.style.background = "#a855f7"}
          >
            Cerrar
          </button>
        </div>
      </div>

      <style>{`
        @keyframes modalIn {
          from { opacity: 0; transform: scale(.96) translateY(8px); }
          to   { opacity: 1; transform: scale(1)  translateY(0); }
        }
      `}</style>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// RANK BADGE
// ─────────────────────────────────────────────────────────────────────────────
function RankBadge({ pos }) {
  const configs = [
    { bg: "#fdf4ff", color: "#7e22ce", border: "#d8b4fe", icon: "🥇" },
    { bg: "#f5f3ff", color: "#5b21b6", border: "#c4b5fd", icon: "🥈" },
    { bg: "#faf5ff", color: "#6d28d9", border: "#ddd6fe", icon: "🥉" },
  ];
  const c = configs[pos] || { bg: "#f8fafc", color: "#94a3b8", border: "#e2e8f0", icon: "" };
  return (
    <span style={{
      background: c.bg, color: c.color, border: `1px solid ${c.border}`,
      borderRadius: 20, padding: "3px 10px", fontWeight: 800, fontSize: 11,
      whiteSpace: "nowrap",
    }}>
      {c.icon ? `${c.icon} #${pos + 1}` : `#${pos + 1}`}
    </span>
  );
}

// BarProgress → importado desde components/kpi

// ─────────────────────────────────────────────────────────────────────────────
// TARJETA ASESOR VELSA
// ─────────────────────────────────────────────────────────────────────────────
function AsesorCard({ row, rank }) {
  const etapas = row.etapasJot || [];
  return (
    <div
      style={{
        background: "#fff", border: "1px solid #e2e8f0",
        borderRadius: 14, overflow: "hidden", width: "100%",
        transition: "transform .15s, box-shadow .15s",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateY(-2px)";
        e.currentTarget.style.boxShadow = "0 6px 24px #a855f715";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "";
        e.currentTarget.style.boxShadow = "";
      }}
    >
      {/* HEADER */}
      <div style={{
        padding: "12px 16px 10px", display: "flex",
        justifyContent: "space-between", alignItems: "center",
        borderBottom: "1px solid #f1f5f9",
        background: "linear-gradient(135deg, #fdf4ff 0%, #fff 60%)",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
          <div style={{
            width: 36, height: 36, borderRadius: "50%", flexShrink: 0,
            background: "#fdf4ff", border: "2px solid #a855f7",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 12, fontWeight: 800, color: "#9333ea",
          }}>
            {initials(row.nombre_grupo)}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{
              fontSize: 13, fontWeight: 800, color: "#0f172a", textTransform: "uppercase",
              letterSpacing: ".02em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            }}>
              {row.nombre_grupo}
            </div>
            <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 1 }}>
              {row.sup_nombre && row.sup_nombre !== "SIN ASIGNAR" ? row.sup_nombre : "Sin supervisor"}
            </div>
          </div>
        </div>
        <RankBadge pos={rank} />
      </div>

      {/* MÉTRICAS: Leads · CRM · Jot · Regularización */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 1, background: "#f1f5f9" }}>
        {[
          { label: "Leads Gest.", val: row.gestionables,    color: "#a855f7" },
          { label: "Ingr. CRM",   val: row.ventas_crm,       color: "#6366f1" },
          { label: "Ingr. Jot",   val: row.ingresos_reales,  color: "#10b981" },
          { label: "Regulariz.",  val: row.regularizacion,   color: "#f97316" },
        ].map(({ label, val, color }) => (
          <div key={label} style={{ background: "#fff", padding: "12px 14px" }}>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8",
              textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 3 }}>
              {label}
            </div>
            <div style={{ fontSize: 22, fontWeight: 900, color, lineHeight: 1 }}>
              {Number(val || 0)}
            </div>
          </div>
        ))}
      </div>

      {/* BARRAS + ETAPAS en fila horizontal */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 16, padding: "12px 16px 14px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <BarProgress label="Leads"   value={Number(row.gestionables || 0)}   meta={METAS.gestionables} color="#a855f7" />
          <BarProgress label="CRM"     value={Number(row.ventas_crm || 0)}      meta={METAS.ingresos_crm} color="#6366f1" />
          <BarProgress label="Jotform" value={Number(row.ingresos_reales || 0)} meta={METAS.ingresos_jot} color="#10b981" />
          <BarProgress label="Activas" value={Math.max(0, Number(row.real_mes || 0) - Number(row.backlog || 0))} meta={METAS.activas} color="#f59e0b" />
          <div style={{ fontSize: 10, color: "#94a3b8", paddingTop: 2 }}>
            Mes <strong style={{ color: "#f59e0b" }}>{Math.max(0, Number(row.real_mes || 0) - Number(row.backlog || 0))}</strong>
            {" · "}BL <strong style={{ color: "#60a5fa" }}>{Number(row.backlog || 0)}</strong>
            {" · "}Tot <strong style={{ color: "#0f172a" }}>{Number(row.real_mes || 0)}</strong>
            {" · "}Reg <strong style={{ color: "#f97316" }}>{Number(row.regularizacion || 0)}</strong>
          </div>
        </div>

        {/* Etapas Jotform a la derecha */}
        {etapas.length > 0 && (
          <div style={{
            display: "flex", flexDirection: "column", gap: 4,
            justifyContent: "flex-start", paddingTop: 2, minWidth: 150,
          }}>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8",
              textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 4 }}>
              Etapas Jot
            </div>
            {etapas.map(({ estado, total }) => {
              const s = pillStyle(estado);
              return (
                <span key={estado} style={{
                  fontSize: 9, fontWeight: 700, padding: "3px 8px", borderRadius: 20,
                  textTransform: "uppercase", letterSpacing: ".04em",
                  background: s.bg, color: s.color, border: `1px solid ${s.border}`,
                  whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: 5,
                }}>
                  {estado}
                  <span style={{ fontWeight: 900, fontSize: 11 }}>{total}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// StripCard → importado desde components/kpi

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENTE PRINCIPAL
// ─────────────────────────────────────────────────────────────────────────────
export default function VistaAsesorVelsa() {
  usarAuditoriaModulo('VISTA_ASESOR', useEffect, 'VELSA');
  const [loading, setLoading]                         = useState(false);
  const [asesores, setAsesores]                       = useState([]);
  const [estadosNetlife, setEstadosNetlife]           = useState([]);
  const [dataJotform, setDataJotform]                 = useState([]);
  const [ventasActivas, setVentasActivas]             = useState([]);
  const [regularizaciones, setRegularizaciones]       = useState([]);
  const [backlogDetalle, setBacklogDetalle]           = useState([]);
  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);
  const [visibleRanking, setVisibleRanking]           = useState(15);

  const [filtros, setFiltros] = useState({
    fechaDesde:           getPrimerDiaMes(),
    fechaHasta:           getFechaHoyEcuador(),
    asesor:               "",
    supervisor:           "",
    estadoNetlife:        "",
    estadoRegularizacion: "",
    etapaCRM:             "",
    etapaJotform:         "",
    idBitrix:             "",
    fechaActivacionDesde: "",
    fechaActivacionHasta: "",
  });

  // ── Fetch — endpoint Velsa ────────────────────────────────────────────────
  const fetchData = async (overrideFiltros) => {
    setLoading(true);
    setVisibleRanking(15);
    try {
      const f = overrideFiltros || filtros;
      const params = new URLSearchParams(
        Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ""))
      );
      // fetchConSesion agrega el Bearer del usuario logueado — el backend lo
      // necesita para saber QUIÉN pide los datos y, si es perfil ASESOR,
      // forzar el filtro a su propio nombre (ver indicadoresVelsaMaterialized.controller.js).
      const res    = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/dashboard?${params}`);
      const result = await res.json();
      if (result.success) {
        setAsesores(result.asesores || []);
        setEstadosNetlife(result.estadosNetlife || []);
        setDataJotform(result.dataNetlife || []);
        setVentasActivas(result.ventasActivas || []);
        setRegularizaciones(result.regularizaciones || []);
        setBacklogDetalle(result.backlogDetalle || []);
      }
    } catch (e) {
      console.error("Error VistaAsesorVelsa:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  // Auto-refresh cada 15 minutos (900000 ms)
  const fetchRef = useRef(fetchData);
  useEffect(() => { fetchRef.current = fetchData; }, [fetchData]);
  useEffect(() => {
    const intervalMs = 15 * 60 * 1000;
    const id = setInterval(() => { fetchRef.current(); }, intervalMs);
    return () => clearInterval(id);
  }, []);

  // ── Enriquecer asesores con etapas Jot — campo ESTADO_NETLIFE de Velsa ───
  const asesoresEnriquecidos = useMemo(() => {
    const lista = filtros.asesor
      ? asesores.filter(
          (a) => a.nombre_grupo?.trim().toUpperCase() === filtros.asesor.trim().toUpperCase()
        )
      : asesores;

    return [...lista]
      .sort((a, b) => Number(b.ingresos_reales || 0) - Number(a.ingresos_reales || 0))
      .map((a) => {
        // dataJotform de Velsa usa campo "ASESOR" (t1_assigned_to en el SELECT AS)
        const registros = dataJotform.filter(
          (r) => (r.ASESOR_RESPONSABLE_BITRIX || r.ASESOR || "").trim().toUpperCase() === (a.nombre_grupo || "").trim().toUpperCase()
        );
        const conteo = {};
        registros.forEach((r) => {
          const est = r.ESTADO_NETLIFE || "SIN ESTADO";
          conteo[est] = (conteo[est] || 0) + 1;
        });
        const etapasJot = Object.entries(conteo)
          .map(([estado, total]) => ({ estado, total }))
          .sort((a, b) => b.total - a.total);
        return { ...a, etapasJot };
      });
  }, [asesores, dataJotform, filtros.asesor]);

  // ── Totales strip ─────────────────────────────────────────────────────────
  const totales = useMemo(() => {
    const base = asesoresEnriquecidos;
    const n = base.length || 1;
    return {
      gestionables:    base.reduce((a, r) => a + Number(r.gestionables || 0), 0),
      ingresos_crm:    base.reduce((a, r) => a + Number(r.ventas_crm || 0), 0),
      ingresos_jot:    base.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0),
      ingresos_jot_acido: base.reduce((a, r) => a + Number(r.ingresos_jot_acido || 0), 0),
      // FIX 2026-08-18: "real_mes" YA incluye el backlog (activadas este mes sin
      // importar cuándo se registraron). "Activas mes" ahora muestra SOLO lo
      // activado Y registrado este mes (real_mes − backlog = activa_mes);
      // "Activas + backlog" muestra el total real_mes tal cual (activa_mes +
      // backlog), sin volver a sumarle el backlog encima (antes se contaba doble).
      activas_mes:     Math.max(0,
        base.reduce((a, r) => a + Number(r.real_mes || 0), 0) -
        base.reduce((a, r) => a + Number(r.backlog  || 0), 0)
      ),
      backlog:         base.reduce((a, r) => a + Number(r.backlog || 0), 0),
      activas_tot:     base.reduce((a, r) => a + Number(r.real_mes || 0), 0),
      regularizacion:  base.reduce((a, r) => a + Number(r.regularizacion || 0), 0),
      // Igual que la efectividad: total del equipo desde los totales, no
      // promediando porcentajes. descarte_base es el denominador exacto de la
      // fila; si el backend todavia no lo envia, se cae al promedio anterior.
      pct_descarte: (() => {
        const c = base.reduce((a, r) => a + Number(r.descarte_count || 0), 0);
        const b = base.reduce((a, r) => a + Number(r.descarte_base  || 0), 0);
        if (b > 0) return ((c / b) * 100).toFixed(1);
        return (base.reduce((a, r) => a + Number(r.descarte || 0), 0) / n).toFixed(1);
      })(),
      // FIX 2026-09-06: igual que en Vista Asesor Novonet — la efectividad
      // global sale de los TOTALES (ingresos Jotform / gestionables), no del
      // promedio de los porcentajes por asesor, que pesaba igual a un asesor
      // con 2 leads que a uno con 200 y no cuadraba con Reporte D-1.
      pct_efectividad: (() => {
        const tJot  = base.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0);
        const tGest = base.reduce((a, r) => a + Number(r.gestionables || 0), 0);
        return tGest > 0 ? ((tJot / tGest) * 100).toFixed(1) : "0.0";
      })(),
      pct_efectividad_efectiva: (() => {
        const num = base.reduce((a, r) => a + Number(r.ingresos_jot_efectivo || 0), 0);
        const den = base.reduce((a, r) => a + Number(r.gestionables || 0), 0);
        return den > 0 ? ((num / den) * 100).toFixed(1) : "0.0";
      })(),
      pct_efectividad_acida: (() => {
        const num = base.reduce((a, r) => a + Number(r.ingresos_jot_acido || 0), 0);
        const den = base.reduce((a, r) => a + Number(r.gestionables || 0), 0);
        return den > 0 ? ((num / den) * 100).toFixed(1) : "0.0";
      })(),
      pct_instalacion: (base.reduce((a, r) => a + Number(r.tasa_instalacion || 0), 0) / n).toFixed(1),
      pct_tarjeta:     (() => {
        const totalJot = base.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0);
        const totalTarj = base.reduce((a, r) => a + Number(r.tarjeta_credito || 0), 0);
        return totalJot > 0 ? ((totalTarj / totalJot) * 100).toFixed(1) : "0.0";
      })(),
    };
  }, [asesoresEnriquecidos]);

  // ── Dropdown nombres ──────────────────────────────────────────────────────
  // Dedup defensivo por nombre trim+upper (mismo fix que VistaAsesor.jsx de
  // NOVONET) — el fix real va en el backend (BTRIM/NULLIF en queryKPI), esto
  // es una segunda capa por si algún nombre llega con variantes de espacio.
  const nombresAsesores = useMemo(() => {
    const vistos = new Map();
    asesores.forEach((a) => {
      const clave = (a.nombre_grupo || "").trim().toUpperCase();
      if (clave && !vistos.has(clave)) vistos.set(clave, a);
    });
    return [...vistos.values()].sort((a, b) => (a.nombre_grupo > b.nombre_grupo ? 1 : -1));
  }, [asesores]);

  // ── Exportar Excel ────────────────────────────────────────────────────────
  const exportarTablaExcel = (datos, hoja, nombreArchivo) => {
    if (!datos.length) return;
    const ws = XLSX.utils.json_to_sheet(datos);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, hoja);
    XLSX.writeFile(wb, `${nombreArchivo}_${filtros.fechaDesde}_${filtros.fechaHasta}.xlsx`);
  };

  const exportarExcel = () => exportarTablaExcel(dataJotform, "Jotform_Velsa", "Velsa_Jotform");

  // Fullscreen toggle for this view (fullscreen only the content container so sidebar/menu is hidden)
  const [isFullscreen, setIsFullscreen] = useState(false);
  const contentRef = useRef(null);
  useEffect(() => {
    const onFull = () => setIsFullscreen(document.fullscreenElement === contentRef.current);
    document.addEventListener('fullscreenchange', onFull);
    return () => document.removeEventListener('fullscreenchange', onFull);
  }, []);
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      contentRef.current?.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const inputCls =
    "bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none focus:border-purple-400 focus:bg-white transition-colors uppercase";
  const labelCls =
    "text-[9px] font-black text-slate-400 uppercase tracking-widest";

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div ref={contentRef} className="min-h-screen bg-slate-50 text-slate-900 p-5 animate-in fade-in duration-500">

      {/* ── MODAL CLIENTE ── */}
      <ClienteModal
        cliente={clienteSeleccionado}
        onClose={() => setClienteSeleccionado(null)}
      />

      {/* ── HEADER ── */}
      <div className="flex justify-between items-center mb-6 flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <span className="bg-purple-500 text-white px-2 py-1 rounded text-[11px] font-black uppercase tracking-wider">
            VELSA
          </span>
          <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded text-[11px] font-black uppercase tracking-wider">
            ASESORES
          </span>
          <h1 className="text-2xl font-black text-slate-800 uppercase tracking-tight">
            Mi tablero de ventas
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={exportarExcel}
            className="bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 px-5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all"
          >
            ⬇ Exportar Jotform Excel
          </button>
          <button
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Salir pantalla completa' : 'Ver en pantalla completa'}
            className="bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all"
          >
            {isFullscreen ? '⤢ Salir' : '⤡ Pantalla completa'}
          </button>
        </div>
      </div>

      {/* ── FILTROS ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 mb-6 shadow-sm">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 items-end">
          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className={labelCls}>Período</label>
            <div className="flex bg-slate-50 border border-slate-200 rounded-xl p-1.5 focus-within:border-purple-400 transition-colors">
              <input type="date"
                className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaDesde}
                onChange={(e) => setFiltros({ ...filtros, fechaDesde: e.target.value })} />
              <span className="text-slate-300 px-1 self-center font-black">–</span>
              <input type="date"
                className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaHasta}
                onChange={(e) => setFiltros({ ...filtros, fechaHasta: e.target.value })} />
            </div>
          </div>

          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className="text-[9px] font-black text-orange-400 italic tracking-widest uppercase" title="Filtro opcional e independiente. Si lo dejas vacío no afecta nada (se sigue filtrando solo por fecha de creación). Si seleccionas un período aquí, se agrega como filtro adicional sobre la fecha en que se activó el servicio.">📅 FECHA ACTIVACIÓN (OPCIONAL)</label>
            <div className="flex bg-white border border-orange-300 rounded-xl p-1.5 shadow-inner">
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaActivacionDesde} onChange={(e) => setFiltros({ ...filtros, fechaActivacionDesde: e.target.value })} />
              <span className="text-slate-300 px-1 self-center font-black">–</span>
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaActivacionHasta} onChange={(e) => setFiltros({ ...filtros, fechaActivacionHasta: e.target.value })} />
              {(filtros.fechaActivacionDesde || filtros.fechaActivacionHasta) && (
                <button
                  title="Quitar filtro de fecha de activación"
                  onClick={() => { const f = { ...filtros, fechaActivacionDesde: "", fechaActivacionHasta: "" }; setFiltros(f); fetchData(f); }}
                  className="text-orange-400 hover:text-orange-600 font-black px-1"
                >✕</button>
              )}
            </div>
          </div>

          {/* Asesor dropdown — poblado desde el backend */}
          <div className="flex flex-col gap-2">
            <label className={labelCls}>Asesor</label>
            <select className={inputCls} value={filtros.asesor}
              onChange={(e) => setFiltros({ ...filtros, asesor: e.target.value })}>
              <option value="">Todos los asesores</option>
              {nombresAsesores.map((a) => (
                <option key={a.nombre_grupo} value={a.nombre_grupo}>{a.nombre_grupo}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <label className={labelCls}>Supervisor</label>
            <input type="text" placeholder="Buscar..." className={inputCls}
              value={filtros.supervisor}
              onChange={(e) => setFiltros({ ...filtros, supervisor: e.target.value })} />
          </div>

          {/* Estado Netlife — valores reales de Velsa */}
          <div className="flex flex-col gap-2">
            <label className={labelCls}>Estado Netlife</label>
            <select className={inputCls} value={filtros.estadoNetlife}
              onChange={(e) => setFiltros({ ...filtros, estadoNetlife: e.target.value })}>
              <option value="">Todos</option>
              <option value="ACTIVO">ACTIVO</option>
              <option value="RECHAZADO">RECHAZADO</option>
              <option value="PRESERVICIO">PRESERVICIO</option>
              <option value="FUERA DE COBERTURA">FUERA DE COBERTURA</option>
              <option value="DESISTE DEL SERVICIO">DESISTE DEL SERVICIO</option>
            </select>
          </div>

          {/* Regularización — campo t2_regularizado en Velsa */}
          <div className="flex flex-col gap-2">
            <label className={labelCls}>Regularización</label>
            <select className={inputCls} value={filtros.estadoRegularizacion}
              onChange={(e) => setFiltros({ ...filtros, estadoRegularizacion: e.target.value })}>
              <option value="">Todos</option>
              <option value="POR REGULARIZAR">POR REGULARIZAR</option>
              <option value="REGULARIZADO">REGULARIZADO</option>
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <label className={labelCls}>ID Bitrix</label>
            <input
              type="text"
              placeholder="Ej: 12345"
              className={inputCls}
              value={filtros.idBitrix}
              onChange={(e) => setFiltros({ ...filtros, idBitrix: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && fetchData()}
            />
          </div>

          <button onClick={() => { registrarFiltrosModulo('VISTA_ASESOR', filtros, 'Vista Asesor VELSA', 'VELSA'); fetchData(); }} data-audit-manual="true"
            className="bg-purple-500 hover:bg-purple-400 text-white h-[42px] rounded-xl text-[10px] font-black uppercase tracking-wider shadow-md shadow-purple-200 transition-all active:scale-95">
            {loading ? "CARGANDO..." : "APLICAR"}
          </button>
        </div>
      </div>

      {/* ── STRIP TOTALES ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-4">
        <StripCard index={0} variant="stone" label="Leads gestionables" value={totales.gestionables}  color="#a855f7" meta={METAS.gestionables * (asesoresEnriquecidos.length || 1)} />
        <StripCard index={1} variant="stone" label="Ingresos CRM"       value={totales.ingresos_crm}  color="#6366f1" meta={METAS.ingresos_crm  * (asesoresEnriquecidos.length || 1)} />
        <StripCard index={2} variant="stone" label="Ingresos Jotform"   value={totales.ingresos_jot}  color="#10b981" meta={METAS.ingresos_jot  * (asesoresEnriquecidos.length || 1)} />
        <StripCard index={7} variant="stone" label="Ingresos Jot Ácido" value={totales.ingresos_jot_acido} color="#dc2626" />
        <StripCard index={3} variant="stone" label="Activas mes"        value={totales.activas_mes}   color="#f59e0b" meta={METAS.activas        * (asesoresEnriquecidos.length || 1)} />
        <StripCard index={4} variant="stone" label="Backlog"            value={totales.backlog}       color="#64748b" />
        <StripCard index={5} variant="stone" label="Activas totales"    value={totales.activas_tot}   color="#0f172a" />
        <StripCard index={6} variant="stone" label="Regularización"     value={totales.regularizacion} color="#f97316" />
      </div>

      {/* ── KPIs PORCENTUALES ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <PctKpiCard index={0} variant="stone" label="% Descarte"         value={totales.pct_descarte}    hint="≤25% óptimo" okThreshold={25}  warnThreshold={35}  invert={true} />
        <PctKpiCard index={1} variant="stone" label="% Efectividad"      value={totales.pct_efectividad} hint="≥40% meta"   okThreshold={40}  warnThreshold={25} />
        <PctKpiCard index={4} variant="stone" label="% Efectividad efectiva" value={totales.pct_efectividad_efectiva} hint="JOT efectivo / gestionables" okThreshold={40} warnThreshold={25} />
        <PctKpiCard index={5} variant="stone" label="% Efectividad ácida" value={totales.pct_efectividad_acida} hint="Activo + Asignado + Preplanificado" okThreshold={40} warnThreshold={25} />
        <PctKpiCard index={2} variant="stone" label="% Tasa Instalación" value={totales.pct_instalacion} hint="≥80% meta"   okThreshold={80}  warnThreshold={50} />
        <PctKpiCard index={3} variant="stone" label="% Tarjeta Crédito"  value={totales.pct_tarjeta}     hint="≥50% meta"   okThreshold={50}  warnThreshold={30} />
      </div>

      {/* ── ETAPAS JOTFORM GLOBALES — clickeables ── */}
      {estadosNetlife.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 mb-6 shadow-sm">
          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2 flex-wrap">
            <span className="w-2 h-2 rounded-full bg-purple-400 inline-block" />
            Etapas Jotform — click para filtrar
            {filtros.etapaJotform && (
              <button
                onClick={() => { const f = { ...filtros, etapaJotform: "" }; setFiltros(f); fetchData(f); }}
                className="ml-2 bg-purple-50 text-purple-600 hover:bg-red-50 hover:text-red-500 border border-purple-200 px-2 py-0.5 rounded-full font-black transition-colors text-[8px]"
              >
                ✕ {filtros.etapaJotform}
              </button>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {estadosNetlife.map(({ estado, total }) => {
              const s      = pillStyle(estado);
              const activo = filtros.etapaJotform === estado;
              return (
                <button key={estado}
                  onClick={() => {
                    const nuevo = activo ? "" : estado;
                    const f = { ...filtros, etapaJotform: nuevo };
                    setFiltros(f); fetchData(f);
                  }}
                  style={{
                    background: activo ? s.color + "22" : s.bg,
                    color:      s.color,
                    border:     `1px solid ${activo ? s.color : s.border}`,
                    outline:    activo ? `2px solid ${s.color}33` : "none",
                  }}
                  className="px-3 py-2 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all hover:scale-105 active:scale-95 flex items-center gap-2"
                >
                  <span>{estado}</span>
                  <span className="font-black text-sm">{total}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── RANKING ASESORES — 1 por fila, scroll vertical ── */}
      <div className="mb-8">
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-purple-400 animate-pulse inline-block" />
            Ranking asesores
            <span className="text-slate-300 font-normal text-[10px] normal-case tracking-normal">
              ({asesoresEnriquecidos.length} {asesoresEnriquecidos.length === 1 ? "asesor" : "asesores"}) · ordenado por Ingresos Jotform
            </span>
          </p>
          {loading && (
            <span className="text-[9px] font-black text-purple-400 uppercase tracking-widest animate-pulse">
              ACTUALIZANDO...
            </span>
          )}
        </div>

        {asesoresEnriquecidos.length === 0 ? (
          <div className="text-center py-20 text-slate-300 text-[12px] font-black uppercase tracking-widest">
            SIN DATOS PARA EL PERÍODO SELECCIONADO
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {asesoresEnriquecidos.slice(0, visibleRanking).map((a, i) => (
                <AsesorCard key={a.nombre_grupo} row={a} rank={i} />
              ))}
            </div>
            {visibleRanking < asesoresEnriquecidos.length && (
              <div className="flex justify-center mt-4">
                <button
                  onClick={() => setVisibleRanking((v) => v + 15)}
                  className="text-[9px] bg-purple-50 hover:bg-purple-100 px-5 py-2 rounded-full font-black border border-purple-200 text-purple-700 uppercase tracking-wider transition-all"
                >
                  Mostrar más ({asesoresEnriquecidos.length - visibleRanking} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ── VENTAS ACTIVAS (período seleccionado, por fecha de activación) ── */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm mb-8">
        <div className="px-5 py-3 flex justify-between items-center border-b border-slate-100">
           <div>
            <p className="text-[10px] font-black text-slate-700 uppercase tracking-widest flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" />
              Ventas activas — período seleccionado
              <span className="text-slate-300 font-normal normal-case tracking-normal text-[9px]">
                — por fecha de activación, sin importar cuándo se creó el registro
              </span>
            </p>
            <p className="text-[8px] text-slate-400 mt-0.5 uppercase">
              {ventasActivas.length} venta{ventasActivas.length === 1 ? "" : "s"} activada{ventasActivas.length === 1 ? "" : "s"} en el período
             </p>
           </div>
           <button
             onClick={() => exportarTablaExcel(ventasActivas, "Ventas activas", "Velsa_Ventas_Activas")}
             className="text-[9px] bg-emerald-50 hover:bg-emerald-100 px-4 py-1.5 rounded-full font-black border border-emerald-200 text-emerald-700 uppercase tracking-wider transition-all"
           >
             ⬇ Excel
           </button>
         </div>
        {ventasActivas.length === 0 ? (
          <div className="text-center py-10 text-slate-300 text-[11px] font-black uppercase tracking-widest">
            Sin ventas activadas en el período seleccionado
          </div>
        ) : (
          <div className="overflow-auto max-h-64">
            <table className="text-[9px] w-full border-collapse font-mono">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 text-slate-400 font-black text-[8px] uppercase border-b border-slate-100">
                  {Object.keys(ventasActivas[0] || {}).map((h) => (
                    <th key={h} className="px-3 py-2 text-left border-r border-slate-100 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ventasActivas.map((row, i) => (
                  <tr key={i} onClick={() => setClienteSeleccionado(row)}
                    className="border-b border-slate-50 hover:bg-amber-50 transition-colors cursor-pointer group">
                    {Object.entries(row).map(([k, v], j) => (
                      <td key={j} className="px-3 py-1.5 border-r border-slate-50 truncate max-w-[140px] text-slate-600 group-hover:text-slate-900">
                        {formatCellValue(k, v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── BACKLOG — activadas en el período pero registradas antes ── */}
      <div className="bg-white border border-blue-200 rounded-2xl overflow-hidden shadow-sm mb-8">
        <div className="px-5 py-3 flex justify-between items-center border-b border-blue-100 bg-blue-50">
           <div>
            <p className="text-[10px] font-black text-blue-700 uppercase tracking-widest flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 inline-block" />
              Backlog
              <span className="text-blue-300 font-normal normal-case tracking-normal text-[9px]">
                — activadas en el período, pero registradas antes de su inicio
              </span>
            </p>
            <p className="text-[8px] text-blue-400 mt-0.5 uppercase">
              {backlogDetalle.length} venta{backlogDetalle.length === 1 ? "" : "s"} en backlog
             </p>
           </div>
           <button
             onClick={() => exportarTablaExcel(backlogDetalle, "Backlog", "Velsa_Backlog")}
             className="text-[9px] bg-emerald-50 hover:bg-emerald-100 px-4 py-1.5 rounded-full font-black border border-emerald-200 text-emerald-700 uppercase tracking-wider transition-all"
           >
             ⬇ Excel
           </button>
         </div>
        {backlogDetalle.length === 0 ? (
          <div className="text-center py-10 text-slate-300 text-[11px] font-black uppercase tracking-widest">
            Sin backlog en el período seleccionado
          </div>
        ) : (
          <div className="overflow-auto max-h-64">
            <table className="text-[9px] w-full border-collapse font-mono">
              <thead className="sticky top-0 z-10">
                <tr className="bg-blue-50 text-blue-400 font-black text-[8px] uppercase border-b border-blue-100">
                  {Object.keys(backlogDetalle[0] || {}).map((h) => (
                    <th key={h} className="px-3 py-2 text-left border-r border-blue-100 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {backlogDetalle.map((row, i) => (
                  <tr key={i} onClick={() => setClienteSeleccionado(row)}
                    className="border-b border-blue-50 hover:bg-blue-50 transition-colors cursor-pointer group">
                    {Object.entries(row).map(([k, v], j) => (
                      <td key={j} className="px-3 py-1.5 border-r border-blue-50 truncate max-w-[140px] text-slate-600 group-hover:text-slate-900">
                        {formatCellValue(k, v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── POR REGULARIZAR — período seleccionado ── */}
      {/* Con chat Backoffice-asesor; la tabla de abajo queda como respaldo. */}
      <RegularizacionesAsesor empresa="VELSA">
      <div className="bg-white border border-red-200 rounded-2xl overflow-hidden shadow-sm mb-8">
        <div className="px-5 py-3 flex justify-between items-center border-b border-red-100 bg-red-50">
           <div>
            <p className="text-[10px] font-black text-red-700 uppercase tracking-widest flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse inline-block" />
              Por regularizar — pendientes
              <span className="text-red-300 font-normal normal-case tracking-normal text-[9px]">
                — pendientes registrados en el período seleccionado
              </span>
            </p>
            <p className="text-[8px] text-red-400 mt-0.5 uppercase">
              {regularizaciones.length} pendiente{regularizaciones.length === 1 ? "" : "s"} por regularizar
             </p>
           </div>
           <button
             onClick={() => exportarTablaExcel(regularizaciones, "Por regularizar", "Velsa_Por_Regularizar")}
             className="text-[9px] bg-emerald-50 hover:bg-emerald-100 px-4 py-1.5 rounded-full font-black border border-emerald-200 text-emerald-700 uppercase tracking-wider transition-all"
           >
             ⬇ Excel
           </button>
         </div>
        {regularizaciones.length === 0 ? (
          <div className="text-center py-10 text-slate-300 text-[11px] font-black uppercase tracking-widest">
            Sin pendientes por regularizar
          </div>
        ) : (
          <div className="overflow-auto max-h-64">
            <table className="text-[9px] w-full border-collapse font-mono">
              <thead className="sticky top-0 z-10">
                <tr className="bg-red-50 text-red-400 font-black text-[8px] uppercase border-b border-red-100">
                  {Object.keys(regularizaciones[0] || {}).map((h) => (
                    <th key={h} className="px-3 py-2 text-left border-r border-red-100 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {regularizaciones.map((row, i) => (
                  <tr key={i} onClick={() => setClienteSeleccionado(row)}
                    className="border-b border-red-50 hover:bg-red-50 transition-colors cursor-pointer group">
                    {Object.entries(row).map(([k, v], j) => (
                      <td key={j} className="px-3 py-1.5 border-r border-red-50 truncate max-w-[140px] text-slate-600 group-hover:text-slate-900">
                        {formatCellValue(k, v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </RegularizacionesAsesor>

      {/* ── TABLA JOTFORM — click en fila abre modal cliente ── */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-5 py-3 flex justify-between items-center border-b border-slate-100">
            <div>
              <p className="text-[10px] font-black text-slate-700 uppercase tracking-widest flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-purple-400 inline-block" />
                Ingresos del período — detalle Jotform Velsa
                <span className="text-slate-300 font-normal normal-case tracking-normal text-[9px]">
                  — click en una fila para ver el detalle del cliente
                </span>
              </p>
              <p className="text-[8px] text-slate-400 mt-0.5 uppercase">
                Mostrando {Math.min(dataJotform.length, 50)} de {dataJotform.length} registros
              </p>
            </div>
            <button onClick={exportarExcel}
              className="text-[9px] bg-emerald-50 hover:bg-emerald-100 px-4 py-1.5 rounded-full font-black border border-emerald-200 text-emerald-700 uppercase tracking-wider transition-all">
              ⬇ Excel
            </button>
          </div>
          {dataJotform.length === 0 ? (
            <div className="text-center py-10 text-slate-300 text-[11px] font-black uppercase tracking-widest">
              Sin ingresos en el período seleccionado
            </div>
          ) : <div className="overflow-auto max-h-64">
            <table className="text-[9px] w-full border-collapse font-mono">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 text-slate-400 font-black text-[8px] uppercase border-b border-slate-100">
                  {Object.keys(dataJotform[0] || {}).map((h) => (
                    <th key={h} className="px-3 py-2 text-left border-r border-slate-100 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataJotform.slice(0, 50).map((row, i) => (
                  <tr
                    key={i}
                    onClick={() => setClienteSeleccionado(row)}
                    className="border-b border-slate-50 hover:bg-purple-50 transition-colors cursor-pointer group"
                    title="Click para ver detalle del cliente"
                  >
                    {Object.entries(row).map(([k, v], j) => (
                      <td key={j} className="px-3 py-1.5 border-r border-slate-50 truncate max-w-[140px] text-slate-600 group-hover:text-slate-900">
                        {formatCellValue(k, v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
      </div>
    </div>
  );
}
